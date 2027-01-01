import { MARKETS, requestBody, type Market, type StaanOptions } from "./options.ts"
import { searchWeb, type SearchClientOptions } from "./client.ts"

export type SearchInput = {
  query: string
  market?: Market
  extraSnippets?: boolean
  maxSnippets?: number
  minScore?: number
}

export function validateSearchInput(value: unknown): SearchInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object.")
  const input = value as Record<string, unknown>
  const allowed = ["query", "market", "extraSnippets", "maxSnippets", "minScore"]
  if (Object.keys(input).some((key) => !allowed.includes(key))) throw new Error("Unknown search input field.")
  if (typeof input.query !== "string" || !input.query.trim() || [...input.query.trim()].length > 400) {
    throw new Error("query must contain 1–400 characters.")
  }
  if (input.market !== undefined && !MARKETS.includes(input.market as Market)) throw new Error("Invalid market.")
  if (input.extraSnippets !== undefined && typeof input.extraSnippets !== "boolean") {
    throw new Error("extraSnippets must be a boolean.")
  }
  if (input.maxSnippets !== undefined && (typeof input.maxSnippets !== "number" ||
    !Number.isInteger(input.maxSnippets) || input.maxSnippets < 1 || input.maxSnippets > 10)) {
    throw new Error("maxSnippets must be an integer from 1 to 10.")
  }
  if (input.minScore !== undefined && (typeof input.minScore !== "number" ||
    !Number.isFinite(input.minScore) || input.minScore < 0 || input.minScore > 1)) {
    throw new Error("minScore must be a number from 0 to 1.")
  }
  return { ...input, query: input.query.trim() } as SearchInput
}

export const SEARCH_INPUT_SCHEMA = {
  type: "object",
  properties: {
    query: { type: "string", minLength: 1, maxLength: 400, description: "Search query" },
    market: { type: "string", enum: [...MARKETS] },
    extraSnippets: { type: "boolean", description: "Request semantically scored passages" },
    maxSnippets: { type: "integer", minimum: 1, maximum: 10 },
    minScore: { type: "number", minimum: 0, maximum: 1 },
  },
  required: ["query"],
  additionalProperties: false,
} as const

type JsonRecord = Record<string, unknown>
function record(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : undefined
}

const MAX_RESULTS = 10
const MAX_TEXT = 1200
const MAX_PASSAGES = 10
const MAX_URL = 2048
const MAX_ID = 256
export const MAX_OUTPUT_BYTES = 40 * 1024

function bounded(value: unknown, limit: number): { text: string; truncated: boolean } | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined
  const text = value.trim()
  const characters = [...text]
  return { text: characters.slice(0, limit).join(""), truncated: characters.length > limit }
}

/** Returns bounded JSON while preserving previews, passage scores and their source URLs separately. */
export function formatSearchResponse(value: unknown): string {
  const root = record(value)
  const results = record(root?.web)?.results
  if (!Array.isArray(results)) throw new Error("Staan: response has no web.results array.")
  let truncated = false
  const searchId = bounded(root?.search_id, MAX_ID)
  if (searchId?.truncated) truncated = true
  const output: JsonRecord[] = []
  for (const item of results) {
    const result = record(item)
    if (!result || typeof result.url !== "string" || result.url.length > MAX_URL) {
      if (result && typeof result.url === "string" && result.url.length > MAX_URL) truncated = true
      continue
    }
    let url: URL
    try { url = new URL(result.url) } catch { continue }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue
    if (output.length === MAX_RESULTS) {
      truncated = true
      break
    }
    const title = bounded(result.title, MAX_TEXT)
    const preview = bounded(result.snippet, MAX_TEXT)
    if (title?.truncated || preview?.truncated) truncated = true
    const passages: JsonRecord[] = []
    if (Array.isArray(result.extra_snippets)) {
      for (const item of result.extra_snippets) {
        const passage = record(item)
        const chunk = bounded(passage?.chunk, MAX_TEXT)
        if (!chunk) continue
        if (passages.length === MAX_PASSAGES) { truncated = true; break }
        if (chunk.truncated) truncated = true
        passages.push({
          text: chunk.text,
          ...(typeof passage?.score === "number" && Number.isFinite(passage.score) ? { score: passage.score } : {}),
        })
      }
    }
    output.push({
      url: result.url,
      ...(title ? { title: title.text } : {}),
      ...(preview ? { preview: preview.text } : {}),
      ...(passages.length ? { passages } : {}),
    })
  }
  const serialize = (results: JsonRecord[], isTruncated: boolean) =>
    JSON.stringify({ ...(searchId ? { search_id: searchId.text } : {}), results, truncated: isTruncated })
  const encoder = new TextEncoder()
  const fits = (results: JsonRecord[]) => encoder.encode(serialize(results, true)).length <= MAX_OUTPUT_BYTES
  const content = serialize(output, truncated)
  if (encoder.encode(content).length <= MAX_OUTPUT_BYTES) return content

  // Reserve space for sources first, then titles and previews, then passages
  // round-robin, so a verbose early result cannot crowd out later sources.
  const limited: JsonRecord[] = []
  const sources: JsonRecord[] = []
  for (const result of output) {
    limited.push({ url: result.url })
    if (!fits(limited)) limited.pop()
    else sources.push(result)
  }
  for (const field of ["title", "preview"] as const) {
    for (const [index, entry] of limited.entries()) {
      const source = sources[index]
      if (source?.[field] === undefined) continue
      entry[field] = source[field]
      if (!fits(limited)) delete entry[field]
    }
  }
  for (let index = 0; index < MAX_PASSAGES; index++) {
    for (const [sourceIndex, entry] of limited.entries()) {
      const source = sources[sourceIndex]
      const passages = source?.passages
      if (!Array.isArray(passages) || index >= passages.length) continue
      const selected = (entry.passages ??= []) as JsonRecord[]
      selected.push(passages[index])
      if (!fits(limited)) {
        selected.pop()
        if (selected.length === 0) delete entry.passages
      }
    }
  }
  return serialize(limited, true)
}

export type SearchAuthorization = (query: string) => Promise<void>

/** The caller authorizes the search query before any request is sent. */
export async function executeSearch(
  input: unknown,
  signal: AbortSignal,
  config: SearchClientOptions,
  authorize: SearchAuthorization,
): Promise<string> {
  const parsed = validateSearchInput(input)
  const options: StaanOptions = {
    ...config.options,
    market: parsed.market ?? config.options.market,
    extraSnippets: parsed.extraSnippets ?? false,
    maxSnippets: parsed.maxSnippets ?? config.options.maxSnippets,
    minScore: parsed.minScore ?? config.options.minScore,
    fullContent: false,
  }
  requestBody(parsed.query, options)
  await authorize(parsed.query)
  return formatSearchResponse(await searchWeb(parsed.query, signal, { ...config, options }))
}
