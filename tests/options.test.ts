import assert from "node:assert/strict"
import test from "node:test"
import { DEFAULT_OPTIONS, MARKETS, readApiKey, readOptions, requestBody } from "../options.ts"

test("verwendet die vereinbarten Standardwerte", () => {
  const options = readOptions({}, {})
  assert.equal(options.market, "en-gb")
  assert.equal(options.extraSnippets, false)
  assert.equal(options.fullContent, false)
  assert.equal(options.maxSnippets, 5)
  assert.equal(options.minScore, 0.1)
  assert.equal(options.timeoutMs, 15_000)
  assert.equal(options.debug, false)
  assert.deepEqual(requestBody("  OpenCode  ", options), {
    q: "OpenCode",
    market: "en-gb",
    extra_snippets: false,
  })
})

test("Anreicherung bleibt ausdrücklich wählbar", () => {
  for (const options of [
    readOptions({ extraSnippets: true }, {}),
    readOptions({}, { STAAN_EXTRA_SNIPPETS: "true" }),
    readOptions({}, { STAAN_ENRICH_MODE: "snippets" }),
  ]) {
    assert.equal(options.extraSnippets, true)
    assert.deepEqual(requestBody("Test", options), {
      q: "Test", market: "en-gb", extra_snippets: true, max_snippets: 5, min_score: 0.1,
    })
  }
  assert.equal(readOptions({}, { STAAN_ENRICH_MODE: "" }).extraSnippets, false)
  assert.equal(readOptions({}, { STAAN_ENRICH_MODE: "markdown" }).fullContent, "markdown")
  assert.equal(readOptions({}, { STAAN_ENRICH_MODE: "markdown" }).extraSnippets, true)
})

test("liest den API-Key aus Plugin-Options vor der Environment", () => {
  assert.equal(readApiKey({ apiKey: " config-key " }, { STAAN_API_KEY: "env-key" }), "config-key")
  assert.equal(readApiKey({ api_key: "snake-key" }, {}), "snake-key")
  assert.equal(readApiKey({}, { STAAN_API_KEY: " env-key " }), "env-key")
  assert.equal(readApiKey({ apiKey: " " }, { STAAN_API_KEY: "env-key" }), undefined)
  assert.equal(readApiKey({}, {}), undefined)
  assert.throws(() => readApiKey({ apiKey: 42 }, {}), /apiKey/)
  assert.throws(() => readApiKey({ apiKey: "{env:STAAN_API_KEY}" }, {}), /Referenz/)
})

test("liest ENV und lässt Plugin-Optionen Vorrang haben", () => {
  const options = readOptions(
    { market: "en-us", extra_snippets: false, full_content: "markdown", max_snippets: 2, min_score: 0.4 },
    {
      STAAN_MARKET: "fr-fr",
      STAAN_EXTRA_SNIPPETS: "true",
      STAAN_FULL_CONTENT: "html",
      STAAN_MAX_SNIPPETS: "8",
      STAAN_MIN_SCORE: "0.8",
      STAAN_DEBUG: "1",
    },
  )
  assert.equal(options.market, "en-us")
  assert.equal(options.extraSnippets, false)
  assert.equal(options.fullContent, "markdown")
  assert.equal(options.maxSnippets, 2)
  assert.equal(options.minScore, 0.4)
  assert.equal(options.debug, true)
  assert.deepEqual(requestBody("Test", options), { q: "Test", market: "en-us", extra_snippets: false, full_content: "markdown" })
})

test("ignoriert ungültige ENV-Werte, wenn wirksame Plugin-Optionen sie überschreiben", () => {
  const options = readOptions(
    {
      market: "en-us",
      extraSnippets: false,
      fullContent: "markdown",
      maxSnippets: 2,
      minScore: 0.4,
      timeoutMs: 250,
    },
    {
      STAAN_ENRICH_MODE: "invalid",
      STAAN_MARKET: "xx-xx",
      STAAN_EXTRA_SNIPPETS: "invalid",
      STAAN_FULL_CONTENT: "invalid",
      STAAN_MAX_SNIPPETS: "0",
      STAAN_MIN_SCORE: "2",
      STAAN_TIMEOUT_MS: "0",
    },
  )
  assert.equal(options.market, "en-us")
  assert.equal(options.extraSnippets, false)
  assert.equal(options.fullContent, "markdown")
  assert.equal(options.maxSnippets, 2)
  assert.equal(options.minScore, 0.4)
  assert.equal(options.timeoutMs, 250)
})

test("validiert weiterhin ungültige effektive ENV-Werte", () => {
  assert.throws(() => readOptions({}, { STAAN_EXTRA_SNIPPETS: "invalid" }), /STAAN_EXTRA_SNIPPETS/)
  assert.throws(() => readOptions({}, { STAAN_TIMEOUT_MS: "0" }), /STAAN_TIMEOUT_MS/)
  assert.throws(() => readOptions({}, { STAAN_ENRICH_MODE: "invalid" }), /STAAN_ENRICH_MODE/)
})

test("aktiviert Debug-Logging nur über STAAN_DEBUG=1", () => {
  assert.equal(readOptions({ debug: true }, {}).debug, false)
  assert.equal(readOptions({}, { STAAN_DEBUG: "1" }).debug, true)
  assert.equal(readOptions({}, { STAAN_DEBUG: "true" }).debug, false)
})

test("lehnt ungültige Optionen und leere Anfragen ab", () => {
  assert.throws(() => readOptions({ market: "xx-xx" }, {}), /MARKET/)
  assert.throws(() => readOptions({ max_snippets: 0 }, {}), /maxSnippets/)
  assert.throws(() => requestBody("  ", DEFAULT_OPTIONS), /leer/)
})

test("begrenzt Suchanfragen auf 400 Unicode-Codepunkte", () => {
  assert.equal(requestBody("😀".repeat(400), DEFAULT_OPTIONS).q, "😀".repeat(400))
  assert.throws(() => requestBody("😀".repeat(401), DEFAULT_OPTIONS), /400/)
})

test("accepts all markets documented by Staan", () => {
  assert.deepEqual(MARKETS, [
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
  ])
  for (const market of MARKETS) {
    assert.equal(readOptions({ market }, {}).market, market)
  }
})
