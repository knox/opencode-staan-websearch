import assert from "node:assert/strict"
import test from "node:test"
import { searchWeb } from "../client.ts"
import { toWebResults } from "../mapping.ts"
import { DEFAULT_OPTIONS } from "../options.ts"

// Explicitly opt in: this test makes a real, billable Staan request.
const enabled = process.env.STAAN_E2E === "1"

test("live Staan-Suche mit maximal zehn gemappten Results", { skip: !enabled }, async () => {
  const apiKey = process.env.STAAN_API_KEY
  assert.ok(apiKey, "STAAN_API_KEY ist für STAAN_E2E=1 erforderlich")
  const response = await searchWeb("OpenCode", new AbortController().signal, {
    apiKey,
    options: { ...DEFAULT_OPTIONS, extraSnippets: false, fullContent: false },
  })
  const results = toWebResults(response)
  assert.ok(results.length > 0)
  assert.ok(results.length <= 10)
})
