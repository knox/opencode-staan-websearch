import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { toWebResults } from "../mapping.ts"

const fixture = JSON.parse(readFileSync(new URL("../fixtures/staan-search.json", import.meta.url), "utf8"))

test("mappt das dokumentierte web.results-Format und begrenzt auf zehn Treffer", () => {
  const results = toWebResults(fixture)
  assert.equal(results.length, 10)
  assert.equal(results[0]?.content, "# Volltext\n\nDer vollständige Inhalt.")
  assert.equal(results[0]?.time.published, Date.parse("2024-08-25T15:00:00Z"))
  assert.equal(results[1]?.title, "chunks.example")
  assert.equal(results[1]?.content, "Erster relevanter Abschnitt\n\nZweiter relevanter Abschnitt")
  assert.equal(results[2]?.content, "Der Preview-Text")
  assert.equal(results[3]?.title, "url-fallback.example")
  assert.equal(results.some((result) => result.url === "" || result.url.startsWith("javascript:")), false)
})

test("filtert ungültige URLs vor dem Limit", () => {
  const results = toWebResults(fixture, 4)
  assert.deepEqual(results.map((result) => result.url), [
    "https://example.com/full",
    "https://example.org/chunks",
    "https://example.net/snippet",
    "https://url-fallback.example/path",
  ])
})

test("erkennt eine Antwort ohne web.results-Array", () => {
  assert.throws(() => toWebResults({ web: {} }), /web\.results/)
  assert.throws(() => toWebResults(null), /web\.results/)
})
