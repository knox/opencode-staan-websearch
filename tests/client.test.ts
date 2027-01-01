import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { Effect } from "effect"
import { HttpClientError } from "effect/http"
import { searchWeb } from "../client.ts"
import { DEFAULT_OPTIONS } from "../options.ts"

const fixture = JSON.parse(readFileSync(new URL("../fixtures/staan-search.json", import.meta.url), "utf8"))
const options = { ...DEFAULT_OPTIONS, extraSnippets: true, timeoutMs: 100 }

function assertHttpError(
  error: unknown,
  status: number,
  retryAfter?: string,
): asserts error is HttpClientError.HttpClientError {
  assert.ok(HttpClientError.isHttpClientError(error))
  assert.equal(error.response?.status, status)
  assert.equal(error.response?.headers["retry-after"], retryAfter)
  assert.match(error.message, new RegExp(`HTTP ${status}`))
}

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } })
}

function errorResponse(status: number, headers: Record<string, string>, onCancel: () => void | Promise<void>): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("error"))
    },
    cancel() {
      return onCancel()
    },
  })
  return new Response(body, { status, headers: { "Content-Type": "application/json", ...headers } })
}

test("sendet q und Bearer-Authentifizierung, ohne den Key in Fehlern zu nennen", async () => {
  const apiKey = "test-key-must-not-leak"
  let request: { input: string | URL | Request; init?: RequestInit } | undefined
  const result = await searchWeb("OpenCode", new AbortController().signal, {
    apiKey,
    options,
    fetch: async (input, init) => {
      request = { input, init }
      return jsonResponse(fixture)
    },
  })
  assert.deepEqual(result, fixture)
  assert.equal(request?.input, "https://api.staan.ai/v2/search/web")
  assert.equal(request?.init?.method, "POST")
  assert.equal(request?.init?.headers && new Headers(request.init.headers).get("authorization"), `Bearer ${apiKey}`)
  assert.deepEqual(JSON.parse(String(request?.init?.body)), {
    q: "OpenCode",
    market: "en-gb",
    extra_snippets: true,
    max_snippets: 5,
    min_score: 0.1,
  })
})

test("meldet 401 sofort und ohne API-Key im Fehler", async () => {
  const apiKey = "test-key-must-not-leak"
  let calls = 0
  await assert.rejects(
    searchWeb("Test", new AbortController().signal, {
      apiKey,
      options,
      fetch: async () => {
        calls += 1
        return new Response("Unauthorized", { status: 401 })
      },
    }),
    (error: unknown) => {
      assertHttpError(error, 401)
      assert.equal(error.message.includes(apiKey), false)
      assert.equal(JSON.stringify(error).includes(apiKey), false)
      return true
    },
  )
  assert.equal(calls, 1)
})

test("gibt auch bei anderen HTTP-Fehlern weder Key noch Statustext weiter", async () => {
  const apiKey = "test-key-must-not-leak"
  await assert.rejects(
    searchWeb("Test", new AbortController().signal, {
      apiKey,
      options,
      fetch: async () => new Response("error", { status: 500, statusText: `key ${apiKey}` }),
    }),
    (error: unknown) => {
      assertHttpError(error, 500)
      assert.equal(error.message.includes(apiKey), false)
      assert.equal(JSON.stringify(error).includes(apiKey), false)
      return true
    },
  )
})

test("wiederholt 429 höchstens einmal und beachtet Retry-After", async () => {
  let calls = 0
  const delays: number[] = []
  const result = await searchWeb("Test", new AbortController().signal, {
    apiKey: "test-key",
    options,
    fetch: async () => {
      calls += 1
      return calls === 1
        ? jsonResponse({ message: "rate limited" }, 429, { "Retry-After": "0" })
        : jsonResponse(fixture)
    },
    sleep: async (milliseconds) => {
      delays.push(milliseconds)
    },
  })
  assert.deepEqual(result, fixture)
  assert.equal(calls, 2)
  assert.deepEqual(delays, [0])

  calls = 0
  await assert.rejects(
    searchWeb("Test", new AbortController().signal, {
      apiKey: "test-key",
      options,
      fetch: async () => {
        calls += 1
        return jsonResponse({ message: "rate limited" }, 429, { "Retry-After": "0" })
      },
      sleep: async () => {},
    }),
    /429/,
  )
  assert.equal(calls, 2)
})

test("bricht den Antwortstream vor einem 429-Retry ab", async () => {
  let calls = 0
  let cancelled = false
  const result = await searchWeb("Test", new AbortController().signal, {
    apiKey: "test-key",
    options,
    fetch: async () => {
      calls += 1
      return calls === 1
        ? errorResponse(429, { "Retry-After": "0" }, () => { cancelled = true })
        : jsonResponse(fixture)
    },
    sleep: async () => {},
  })
  assert.deepEqual(result, fixture)
  assert.equal(calls, 2)
  assert.equal(cancelled, true)
})

test("bricht den Antwortstream vor einem anderen HTTP-Fehler ab", async () => {
  let cancelled = false
  await assert.rejects(
    searchWeb("Test", new AbortController().signal, {
      apiKey: "test-key",
      options,
      fetch: async () => errorResponse(503, {}, () => { cancelled = true }),
    }),
    /503/,
  )
  assert.equal(cancelled, true)
})

test("meldet HTTP-Fehler auch bei hängendem Stream-Abbruch sofort", async () => {
  for (const status of [401, 429]) {
    let calls = 0
    await assert.rejects(
      searchWeb("Test", new AbortController().signal, {
        apiKey: "test-key",
        options: { ...options, timeoutMs: 100 },
        fetch: async () => {
          calls += 1
          return errorResponse(
            status,
            status === 429 ? { "Retry-After": "0" } : {},
            () => new Promise<void>(() => {}),
          )
        },
        sleep: async () => {},
      }),
      (error: unknown) => {
        assertHttpError(error, status, status === 429 ? "0" : undefined)
        return true
      },
    )
    assert.equal(calls, status === 429 ? 2 : 1)
  }
})

test("startet bei bereits abgebrochenem Signal keinen Request", async () => {
  const controller = new AbortController()
  const reason = new DOMException("bereits gestoppt", "AbortError")
  controller.abort(reason)
  let calls = 0
  const unhandled: unknown[] = []
  const onUnhandled = (error: unknown) => { unhandled.push(error) }
  process.on("unhandledRejection", onUnhandled)
  try {
    await assert.rejects(
      searchWeb("Test", controller.signal, {
        apiKey: "test-key",
        options,
        fetch: async () => {
          calls += 1
          throw new Error("fetch must not be called")
        },
      }),
      (error: unknown) => error === reason,
    )
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(calls, 0)
    assert.deepEqual(unhandled, [])
  } finally {
    process.off("unhandledRejection", onUnhandled)
  }
})

test("behandelt eine späte Fetch-Ablehnung nach einem Abbruch", async () => {
  const controller = new AbortController()
  const reason = new DOMException("gestoppt", "AbortError")
  let rejectFetch!: (error: Error) => void
  const unhandled: unknown[] = []
  const onUnhandled = (error: unknown) => { unhandled.push(error) }
  process.on("unhandledRejection", onUnhandled)
  try {
    const pending = searchWeb("Test", controller.signal, {
      apiKey: "test-key",
      options,
      fetch: () => new Promise<Response>((_resolve, reject) => { rejectFetch = reject }),
    })
    controller.abort(reason)
    await assert.rejects(pending, (error: unknown) => error === reason)
    rejectFetch(new Error("late failure"))
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.deepEqual(unhandled, [])
  } finally {
    process.off("unhandledRejection", onUnhandled)
  }
})

test("bricht mit 429 ab, wenn Retry-After das Timeout übersteigt", async () => {
  let calls = 0
  let cancelled = false
  let currentTime = 0
  const delays: number[] = []
  await assert.rejects(
    searchWeb("Test", new AbortController().signal, {
      apiKey: "test-key",
      options: { ...options, timeoutMs: 100 },
      now: () => currentTime,
      fetch: async () => {
        calls += 1
        return errorResponse(429, { "Retry-After": "60" }, () => { cancelled = true })
      },
      sleep: async (milliseconds) => {
        delays.push(milliseconds)
        currentTime += milliseconds
      },
    }),
    (error: unknown) => {
      assertHttpError(error, 429, "60")
      assert.match(error.message, /Retry-After/)
      return true
    },
  )
  assert.equal(calls, 1)
  assert.equal(cancelled, true)
  assert.deepEqual(delays, [])
})

test("überschreitet das Timeout nicht und erhält Abbruchsignale", async () => {
  await assert.rejects(
    searchWeb("Test", new AbortController().signal, {
      apiKey: "test-key",
      options: { ...options, timeoutMs: 20 },
      fetch: async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true })
        }),
    }),
    /Timeout/,
  )

  const controller = new AbortController()
  const reason = new DOMException("gestoppt", "AbortError")
  const pending = searchWeb("Test", controller.signal, {
    apiKey: "test-key",
    options,
    fetch: async (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true })
      }),
  })
  controller.abort(reason)
  await assert.rejects(pending, (error: unknown) => error === reason)
})

test("preserves final HTTP 429 metadata for OpenCode failover", async () => {
  let calls = 0
  let failure: unknown
  const authorizationMarker = "authorization-marker-must-not-leak"
  const responseBodyMarker = "response-body-marker-must-not-leak"
  const responseHeaderMarker = "response-header-marker-must-not-leak"
  await assert.rejects(
    searchWeb("Test", new AbortController().signal, {
      apiKey: authorizationMarker,
      options,
      fetch: async () => {
        calls += 1
        return jsonResponse(
          { message: responseBodyMarker },
          429,
          {
            "Retry-After": calls === 1 ? "0" : "60",
            "X-Response-Secret": responseHeaderMarker,
          },
        )
      },
      sleep: async () => {},
    }),
    (error: unknown) => {
      failure = error
      return true
    },
  )
  assert.equal(calls, 2)
  assertHttpError(failure, 429, "60")
  assert.equal(
    Object.values(failure.request.headers).some((value) => value.includes(authorizationMarker)),
    false,
  )
  const response = failure.response
  assert.ok(response)
  assert.equal(response.headers["x-response-secret"], undefined)
  assert.deepEqual({ ...response.headers }, { "retry-after": "60" })
  const responseBody = await Effect.runPromise(response.text)
  assert.equal(responseBody, "")
  for (const marker of [authorizationMarker, responseBodyMarker, responseHeaderMarker]) {
    assert.equal(failure.message.includes(marker), false)
  }
})

test("rejects redirects without forwarding credentials", async () => {
  const apiKey = "test-key-must-not-leak"
  let calls = 0
  let redirect: RequestInit["redirect"]
  await assert.rejects(
    searchWeb("Test", new AbortController().signal, {
      apiKey,
      options,
      fetch: async (_input, init) => {
        calls += 1
        redirect = init?.redirect
        throw new TypeError("redirect rejected")
      },
    }),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error.message.includes(apiKey), false)
      return true
    },
  )
  assert.equal(calls, 1)
  assert.equal(redirect, "error")
})
