export const MARKETS = [
  "fr-fr",
  "de-de",
  "en-us",
  "en-gb",
  "en-fr",
  "en-ca",
  "en-au",
  "en-in",
  "en-ie",
  "en-nz",
  "en-za",
  "en-sg",
] as const

export type Market = (typeof MARKETS)[number]
export type FullContent = false | "markdown" | "html"

export type StaanOptions = {
  market: Market
  extraSnippets: boolean
  fullContent: FullContent
  maxSnippets: number
  minScore: number
  timeoutMs: number
  debug: boolean
}

export const DEFAULT_OPTIONS: StaanOptions = {
  market: "en-gb",
  extraSnippets: false,
  fullContent: false,
  maxSnippets: 5,
  minScore: 0.1,
  timeoutMs: 15_000,
  debug: false,
}

type Environment = Record<string, string | undefined>
type EnrichMode = "none" | "snippets" | "markdown" | "html" | "full"
type ModeDefaults = { extraSnippets: boolean; fullContent: FullContent }

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/** The standalone tool can be disabled independently of the built-in provider. */
export function readSearchToolEnabled(pluginOptions: unknown): boolean {
  const value = record(pluginOptions).searchTool
  if (value === undefined) return true
  if (typeof value !== "boolean") throw new Error("Staan: searchTool muss true oder false sein.")
  return value
}

function booleanValue(value: unknown, name: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value === "boolean") return value
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase()
    if (["1", "true", "yes", "on"].includes(normalized)) return true
    if (["0", "false", "no", "off"].includes(normalized)) return false
  }
  throw new Error(`${name} muss true oder false sein.`)
}

function marketValue(value: unknown, name: string): Market {
  const market = typeof value === "string" ? value.trim() : value
  if (typeof market === "string" && MARKETS.includes(market as Market)) return market as Market
  throw new Error(`${name} muss eines von ${MARKETS.join(", ")} sein.`)
}

function fullContentValue(value: unknown, name: string): FullContent | undefined {
  if (value === undefined) return undefined
  if (value === false) return false
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase()
    if (["false", "none", "off"].includes(normalized)) return false
    if (normalized === "markdown" || normalized === "html") return normalized
  }
  throw new Error(`${name} muss false, markdown oder html sein.`)
}

function numberValue(value: unknown, name: string, minimum: number, maximum: number, integer = false): number {
  if (typeof value === "string" && value.trim() === "") {
    throw new Error(`${name} darf nicht leer sein.`)
  }
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN
  if (!Number.isFinite(number) || number < minimum || number > maximum || (integer && !Number.isInteger(number))) {
    throw new Error(`${name} muss ${integer ? "eine ganze Zahl" : "eine Zahl"} zwischen ${minimum} und ${maximum} sein.`)
  }
  return number
}

function firstDefined(...values: unknown[]): unknown {
  return values.find((value) => value !== undefined)
}

/** Reads an already-substituted plugin option, with the server environment as fallback. */
export function readApiKey(pluginOptions: unknown, env: Environment = process.env): string | undefined {
  const options = record(pluginOptions)
  const configured = firstDefined(options.apiKey, options.api_key)
  const value = configured ?? env.STAAN_API_KEY
  if (value === undefined) return undefined
  if (typeof value !== "string") throw new Error("Staan: apiKey muss ein String sein.")

  const apiKey = value.trim()
  if (!apiKey) return undefined
  // OpenCode resolves these references before passing plugin options. Never
  // send an unresolved placeholder to Staan as though it were a credential.
  if (apiKey.startsWith("{env:") || apiKey.startsWith("{file:")) {
    throw new Error("Staan: Die API-Key-Referenz wurde nicht aufgelöst.")
  }
  return apiKey
}

function enrichmentDefaults(value: unknown): ModeDefaults {
  const mode = typeof value === "string" ? value.trim().toLowerCase() : value
  if (mode === undefined || mode === "") {
    return { extraSnippets: DEFAULT_OPTIONS.extraSnippets, fullContent: DEFAULT_OPTIONS.fullContent }
  }
  if (!["none", "snippets", "markdown", "html", "full"].includes(mode as EnrichMode)) {
    throw new Error("STAAN_ENRICH_MODE muss none, snippets, markdown, html oder full sein.")
  }
  const normalized = mode as EnrichMode
  return {
    extraSnippets: normalized !== "none",
    fullContent: normalized === "html" ? "html" : normalized === "markdown" || normalized === "full" ? "markdown" : false,
  }
}

/** Plugin options win over environment variables; environment variables win over defaults. */
export function readOptions(pluginOptions: unknown, env: Environment = process.env): StaanOptions {
  const options = record(pluginOptions)
  let modeDefaults: ModeDefaults | undefined
  const defaults = (): ModeDefaults => {
    modeDefaults ??= enrichmentDefaults(env.STAAN_ENRICH_MODE)
    return modeDefaults
  }

  const pluginExtraSnippets = firstDefined(options.extraSnippets, options.extra_snippets)
  const pluginFullContent = firstDefined(options.fullContent, options.full_content)
  const extraValue = firstDefined(pluginExtraSnippets, env.STAAN_EXTRA_SNIPPETS)
  const extraName = pluginExtraSnippets !== undefined ? "extraSnippets" : "STAAN_EXTRA_SNIPPETS"
  const fullValue = firstDefined(pluginFullContent, env.STAAN_FULL_CONTENT)
  const fullName = pluginFullContent !== undefined ? "fullContent" : "STAAN_FULL_CONTENT"

  // Resolve each field before parsing it. Invalid environment values that are
  // overridden by plugin options must not prevent the plugin from starting.
  const extraSnippets = booleanValue(extraValue, extraName) ?? defaults().extraSnippets
  const fullContent = fullContentValue(fullValue, fullName) ?? defaults().fullContent
  const market = marketValue(firstDefined(options.market, env.STAAN_MARKET) ?? DEFAULT_OPTIONS.market, "STAAN_MARKET")
  const maxSnippets = numberValue(
    firstDefined(options.maxSnippets, options.max_snippets, env.STAAN_MAX_SNIPPETS) ?? DEFAULT_OPTIONS.maxSnippets,
    "maxSnippets",
    1,
    10,
    true,
  )
  const minScore = numberValue(
    firstDefined(options.minScore, options.min_score, env.STAAN_MIN_SCORE) ?? DEFAULT_OPTIONS.minScore,
    "minScore",
    0,
    1,
  )
  const pluginTimeout = firstDefined(options.timeoutMs, options.timeout_ms)
  const timeoutName = pluginTimeout !== undefined ? "timeoutMs" : "STAAN_TIMEOUT_MS"
  const timeoutMs = numberValue(
    firstDefined(pluginTimeout, env.STAAN_TIMEOUT_MS) ?? DEFAULT_OPTIONS.timeoutMs,
    timeoutName,
    1,
    120_000,
    true,
  )

  return {
    market,
    extraSnippets,
    fullContent,
    maxSnippets,
    minScore,
    timeoutMs,
    // Debug output is opt-in exclusively through the server environment.
    debug: env.STAAN_DEBUG === "1",
  }
}

export function requestBody(query: string, options: StaanOptions): Record<string, unknown> {
  const q = query.trim()
  if (!q) throw new Error("Staan: Die Suchanfrage darf nicht leer sein.")
  if ([...q].length > 400) throw new Error("Staan: Die Suchanfrage ist auf 400 Zeichen begrenzt.")
  return {
    q,
    market: options.market,
    extra_snippets: options.extraSnippets,
    ...(options.fullContent ? { full_content: options.fullContent } : {}),
    ...(options.extraSnippets
      ? { max_snippets: options.maxSnippets, min_score: options.minScore }
      : {}),
  }
}
