import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { createStaanProvider } from "../provider.ts"

const fixture = JSON.parse(readFileSync(new URL("../fixtures/staan-search.json", import.meta.url), "utf8"))

test("stellt den Signal an den Search-Client durch und mappt die Antwort", async () => {
  const controller = new AbortController()
  const provider = createStaanProvider(async (query, signal) => {
    assert.equal(query, "OpenCode")
    assert.equal(signal, controller.signal)
    return fixture
  })
  const results = await provider.execute({ query: "OpenCode" }, { signal: controller.signal })
  assert.equal(provider.id, "staan")
  assert.equal(provider.name, "Staan Web Search")
  assert.equal(results.length, 10)
  assert.equal(results[0]?.url, "https://example.com/full")
})
