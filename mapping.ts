export type WebSearchResult = {
  url: string
  title: string
  content?: string
  time: { published?: number }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function text(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function httpUrl(value: unknown): string | undefined {
  const url = text(value)
  if (!url) return undefined
  try {
    const parsed = new URL(url)
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? url : undefined
  } catch {
    return undefined
  }
}

function hostname(url: string): string | undefined {
  try {
    return new URL(url).hostname || undefined
  } catch {
    return undefined
  }
}

function content(result: Record<string, unknown>): string | undefined {
  const full = record(result.full_content)
  const fullText = text(full?.text)
  if (fullText) return fullText

  const chunks = Array.isArray(result.extra_snippets)
    ? result.extra_snippets
        .map((chunk) => text(record(chunk)?.chunk))
        .filter((chunk): chunk is string => chunk !== undefined)
    : []
  if (chunks.length > 0) return chunks.join("\n\n")

  return text(result.snippet)
}

function published(value: unknown): { published?: number } {
  const date = text(value)
  if (!date) return {}
  const milliseconds = Date.parse(date)
  return Number.isFinite(milliseconds) ? { published: milliseconds } : {}
}

/**
 * Maps the documented Staan response (`web.results`) to OpenCode's result schema.
 * Invalid URLs are removed before the limit is applied.
 */
export function toWebResults(response: unknown, limit = 10): WebSearchResult[] {
  if (!Number.isInteger(limit) || limit < 0) throw new Error("Staan: Limit muss eine nichtnegative ganze Zahl sein.")
  const web = record(record(response)?.web)
  if (!web || !Array.isArray(web.results)) {
    throw new Error("Staan: Antwort enthält kein web.results-Array.")
  }

  return web.results
    .map((value): WebSearchResult | undefined => {
      const result = record(value)
      const url = httpUrl(result?.url)
      if (!result || !url) return undefined
      const title = text(result.title) ?? text(result.hostname) ?? hostname(url) ?? url
      const body = content(result)
      return {
        url,
        title,
        ...(body ? { content: body } : {}),
        time: published(result.published_date),
      }
    })
    .filter((result): result is WebSearchResult => result !== undefined)
    .slice(0, limit)
}
