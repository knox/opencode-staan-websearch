import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import { DEFAULT_OPTIONS } from "../options.ts"
import { executeSearch, formatSearchResponse, MAX_OUTPUT_BYTES, validateSearchInput } from "../search-tool.ts"

const fixture = JSON.parse(readFileSync(new URL("../fixtures/staan-search.json", import.meta.url), "utf8"))

test("validates and normalizes search input", () => {
  assert.deepEqual(validateSearchInput({ query: "  test  ", market: "de-de", extraSnippets: true, maxSnippets: 10, minScore: 0 }), {
    query: "test", market: "de-de", extraSnippets: true, maxSnippets: 10, minScore: 0,
  })
})

test("validates Unicode queries by code point", () => {
  assert.equal(validateSearchInput({ query: "😀".repeat(400) }).query, "😀".repeat(400))
  assert.throws(() => validateSearchInput({ query: "😀".repeat(401) }))
})

test("rejects unknown and invalid search input", () => {
  for (const value of [
    null, [], {}, { query: " " }, { query: "x".repeat(401) },
    { query: "x", unknown: true }, { query: "x", market: "xx" },
    { query: "x", extraSnippets: "true" }, { query: "x", maxSnippets: 0 },
    { query: "x", maxSnippets: 1.5 }, { query: "x", minScore: NaN },
    { query: "x", minScore: 1.1 },
  ]) assert.throws(() => validateSearchInput(value))
})

test("keeps sources, previews and scored passages separately and marks result truncation", () => {
  const result = JSON.parse(formatSearchResponse({
    ...fixture,
    web: { results: [...fixture.web.results, { url: "https://example.com/extra" }] },
  }))
  assert.equal(result.search_id, "fixture-only")
  assert.equal(result.results.length, 10)
  assert.equal(result.truncated, true)
  assert.deepEqual(result.results[0], {
    url: "https://example.com/full",
    title: "Volltext hat Vorrang",
    preview: "Original-Snippet",
    passages: [{ text: "Chunk, der nicht verwendet wird", score: 0.9 }],
  })
})

test("marks long text and excess passages as truncated", () => {
  const result = JSON.parse(formatSearchResponse({
    search_id: "a".repeat(300),
    web: { results: [{ url: "https://example.org", snippet: "a".repeat(1300), extra_snippets:
      Array.from({ length: 11 }, () => ({ chunk: "b", score: 0.5 })) }] },
  }))
  assert.equal(result.truncated, true)
  assert.equal(result.search_id.length, 256)
  assert.equal(result.results[0].preview.length, 1200)
  assert.equal(result.results[0].passages.length, 10)
})

test("keeps oversized UTF-8 and escaped output valid JSON within its byte budget", () => {
  for (const text of ["x", "😀", "\u0001", "\""]) {
    const passages = Array.from({ length: 10 }, () => ({ chunk: text.repeat(1200), score: 0.9 }))
    const content = formatSearchResponse({
      search_id: "id",
      web: { results: Array.from({ length: 10 }, (_, index) => ({
        url: `https://example.com/${index}`, snippet: text.repeat(1200), extra_snippets: passages,
      })) },
    })
    const result = JSON.parse(content)
    assert.ok(Buffer.byteLength(content, "utf8") <= MAX_OUTPUT_BYTES)
    assert.equal(result.truncated, true)
    assert.equal(result.search_id, "id")
    assert.ok(result.results.length > 0)
    assert.equal(result.results[0].url, "https://example.com/0")
  }
})

test("preserves sources and distributes passages across results when over budget", () => {
  const content = formatSearchResponse({
    search_id: "id",
    web: { results: Array.from({ length: 10 }, (_, index) => ({
      url: `https://example.com/${index}`,
      title: `Title ${index}`,
      snippet: "preview",
      extra_snippets: Array.from({ length: 5 }, (_, passage) => ({
        chunk: `${index}-${passage}:` + "x".repeat(1190), score: 0.9,
      })),
    })) },
  })
  const result = JSON.parse(content)
  assert.ok(Buffer.byteLength(content) <= MAX_OUTPUT_BYTES)
  assert.equal(result.truncated, true)
  assert.equal(result.results.length, 10)
  for (const [index, item] of result.results.entries()) {
    assert.equal(item.url, `https://example.com/${index}`)
    assert.equal(item.title, `Title ${index}`)
    assert.equal(item.preview, "preview")
    assert.match(item.passages[0].text, new RegExp(`^${index}-0:`))
  }
})

test("truncates text on code point boundaries", () => {
  const result = JSON.parse(formatSearchResponse({
    web: { results: [{ url: "https://example.com", snippet: "a".repeat(1199) + "😀b" }] },
  }))
  assert.equal(result.results[0].preview, "a".repeat(1199) + "😀")
  assert.equal(result.truncated, true)
})

test("keeps duplicate source entries distinct when limiting output", () => {
  const result = JSON.parse(formatSearchResponse({
    web: { results: Array.from({ length: 10 }, (_, index) => ({
      url: "https://example.com/same", title: `Title ${index}`,
      extra_snippets: Array.from({ length: 10 }, () => ({ chunk: "x".repeat(1200), score: 0.8 })),
    })) },
  }))
  assert.equal(result.results.length, 10)
  assert.deepEqual(result.results.map((item: { title: string }) => item.title),
    Array.from({ length: 10 }, (_, index) => `Title ${index}`))
})

test("authorizes before sending and uses request-specific options", async () => {
  let requests = 0
  const config = {
    apiKey: "test-key",
    options: DEFAULT_OPTIONS,
    fetch: async (_input: string | URL | Request, init?: RequestInit) => {
      requests++
      assert.deepEqual(JSON.parse(String(init?.body)), {
        q: "test", market: "de-de", extra_snippets: true, max_snippets: 2, min_score: 0.8,
      })
      return Response.json(fixture)
    },
  }
  const input = { query: " test ", market: "de-de", extraSnippets: true, maxSnippets: 2, minScore: 0.8 }
  await assert.rejects(executeSearch(input, new AbortController().signal, config, async () => {
    throw new Error("denied")
  }), /denied/)
  assert.equal(requests, 0)
  const result = JSON.parse(await executeSearch(input, new AbortController().signal, config, async (query) => {
    assert.equal(query, "test")
  }))
  assert.equal(requests, 1)
  assert.equal(result.search_id, "fixture-only")
})

test("defaults to fast search without full content", async () => {
  await executeSearch({ query: "test" }, new AbortController().signal, {
    apiKey: "test",
    options: { ...DEFAULT_OPTIONS, fullContent: "html" },
    fetch: async (_input, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)), { q: "test", market: "en-gb", extra_snippets: false })
      return Response.json(fixture)
    },
  }, async () => {})
})
