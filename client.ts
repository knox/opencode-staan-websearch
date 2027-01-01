import { HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http"
import { requestBody, type StaanOptions } from "./options.ts"

export const STAAN_ENDPOINT = "https://api.staan.ai/v2/search/web"
export const RESULT_LIMIT = 10

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>
export type SleepLike = (milliseconds: number, signal: AbortSignal) => Promise<void>

export type SearchClientOptions = {
  apiKey: string
  options: StaanOptions
  fetch?: FetchLike
  sleep?: SleepLike
  now?: () => number
}

export class StaanRequestError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "StaanRequestError"
  }
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("Der Vorgang wurde abgebrochen.", "AbortError")
}

/** Starts work only after checking the signal and handles its rejection even if abort wins the race. */
function raceWithAbort<T>(start: () => Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortReason(signal))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal))
    signal.addEventListener("abort", onAbort, { once: true })
    let promise: Promise<T>
    try {
      promise = start()
    } catch (error) {
      signal.removeEventListener("abort", onAbort)
      reject(error)
      return
    }
    void promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener("abort", onAbort)
        reject(error)
      },
    )
  })
}

function defaultSleep(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortReason(signal))
  if (milliseconds <= 0) return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortReason(signal))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort)
      resolve()
    }, milliseconds)
    signal.addEventListener("abort", onAbort, { once: true })
  })
}

/** Returns a delay in milliseconds; missing or invalid values use a conservative one second. */
export function retryAfterMilliseconds(value: string | null, now = Date.now()): number {
  if (!value?.trim()) return 1_000
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000
  const date = Date.parse(value)
  return Number.isFinite(date) ? Math.max(0, date - now) : 1_000
}

function rateLimitMessage(reason: "retry" | "budget"): string {
  if (reason === "budget") {
    return "Staan: HTTP 429 Too Many Requests. Retry-After passt nicht mehr in das verbleibende Timeout."
  }
  return "Staan: HTTP 429 Too Many Requests nach dem einen Retry."
}

/** Keeps only the status and retry hint needed by OpenCode; never retain the response body or credentials. */
function httpError(response: Response, reason: "retry" | "budget" = "retry") {
  const description = response.status === 401
    ? "Staan: HTTP 401 Unauthorized. Der konfigurierte API-Key ist ungültig oder nicht freigeschaltet."
    : response.status === 429
      ? rateLimitMessage(reason)
      : `Staan: HTTP ${response.status}.`
  const retryAfter = response.status === 429 ? response.headers.get("retry-after") : null
  const request = HttpClientRequest.post(STAAN_ENDPOINT)
  const errorResponse = HttpClientResponse.fromWeb(
    request,
    new Response(null, {
      status: response.status,
      headers: retryAfter === null ? {} : { "retry-after": retryAfter },
    }),
  )
  return new HttpClientError.HttpClientError({
    reason: new HttpClientError.StatusCodeError({ request, response: errorResponse, description }),
  })
}

/** Starts cancellation without delaying the known HTTP result or leaking a rejection. */
function cancelResponseBody(response: Response): void {
  try {
    const cancellation = response.body?.cancel()
    if (cancellation) void cancellation.catch(() => {})
  } catch {
    // A locked or already cancelled body must not hide the HTTP status.
  }
}

function timeoutError(timeoutMs: number): StaanRequestError {
  return new StaanRequestError(`Staan: Timeout nach ${timeoutMs} ms.`)
}

function debug(options: StaanOptions, message: string, details?: Record<string, unknown>): void {
  if (!options.debug) return
  // Deliberately log metadata only: never the query, response body, headers or API key.
  console.debug("[staan]", message, details ?? {})
}

/**
 * Executes one Staan search. The caller's signal and one overall timeout cover
 * both the HTTP request and the optional single 429 retry.
 */
export async function searchWeb(query: string, signal: AbortSignal, config: SearchClientOptions): Promise<unknown> {
  if (signal.aborted) throw abortReason(signal)
  if (!config.apiKey) throw new StaanRequestError("Staan: Es ist kein API-Key konfiguriert.")
  const fetchImpl = config.fetch ?? globalThis.fetch
  if (!fetchImpl) throw new StaanRequestError("Staan: fetch ist in dieser Laufzeit nicht verfügbar.")
  const sleep = config.sleep ?? defaultSleep
  const now = config.now ?? Date.now
  const startedAt = now()
  const body = requestBody(query, config.options)
  const controller = new AbortController()
  let timedOut = false
  const forwardAbort = () => controller.abort(abortReason(signal))
  if (signal.aborted) forwardAbort()
  else signal.addEventListener("abort", forwardAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new DOMException(timeoutError(config.options.timeoutMs).message, "TimeoutError"))
  }, config.options.timeoutMs)

  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const started = now()
      const response = await raceWithAbort(
        () =>
          fetchImpl(STAAN_ENDPOINT, {
            method: "POST",
            redirect: "error",
            headers: {
              Accept: "application/json",
              Authorization: `Bearer ${config.apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          }),
        controller.signal,
      )
      debug(config.options, "Antwort erhalten", { attempt: attempt + 1, status: response.status, durationMs: now() - started })
      if (!response.ok) cancelResponseBody(response)

      if (response.status === 429 && attempt === 0) {
        const delay = retryAfterMilliseconds(response.headers.get("retry-after"), now())
        const remaining = config.options.timeoutMs - (now() - startedAt)
        if (remaining <= 0) throw timeoutError(config.options.timeoutMs)
        if (delay >= remaining) throw httpError(response, "budget")
        debug(config.options, "429: ein Retry wird geplant", {
          retryAfterMs: delay,
          retryDelayMs: delay,
          remainingMs: remaining,
        })
        await raceWithAbort(() => sleep(delay, controller.signal), controller.signal)
        if (signal.aborted) throw abortReason(signal)
        if (now() - startedAt >= config.options.timeoutMs) {
          throw timeoutError(config.options.timeoutMs)
        }
        continue
      }
      if (!response.ok) throw httpError(response)

      try {
        return await raceWithAbort(() => response.json(), controller.signal)
      } catch {
        throw new StaanRequestError("Staan: Die API-Antwort war kein gültiges JSON.")
      }
    }
    throw new StaanRequestError("Staan: Unerwarteter Fehler nach dem Retry.")
  } catch (error) {
    if (signal.aborted) throw abortReason(signal)
    if (timedOut) throw timeoutError(config.options.timeoutMs)
    if (HttpClientError.isHttpClientError(error)) throw error
    if (error instanceof StaanRequestError) throw error
    // Do not include a native fetch error or response body: either could contain request metadata.
    throw new StaanRequestError("Staan: Netzwerkfehler beim Search-Request.")
  } finally {
    clearTimeout(timer)
    signal.removeEventListener("abort", forwardAbort)
  }
}
