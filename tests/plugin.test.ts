import assert from "node:assert/strict"
import test from "node:test"
import { StaanPlugin } from "../index.ts"

type Editor = {
  add: (provider: unknown) => void
  default: { set: (selection: string) => void }
}

async function withApiKey(value: string | undefined, run: () => Promise<void>): Promise<void> {
  const previous = process.env.STAAN_API_KEY
  if (value === undefined) delete process.env.STAAN_API_KEY
  else process.env.STAAN_API_KEY = value
  try {
    await run()
  } finally {
    if (previous === undefined) delete process.env.STAAN_API_KEY
    else process.env.STAAN_API_KEY = previous
  }
}

function context(
  editor: Editor,
  onTransform: () => void = () => {},
  onDispose: () => void = () => {},
  options: Record<string, unknown> = {},
): never {
  return {
    options,
    tool: {
      transform: async (callback: (input: { add: (tool: unknown) => void }) => void) => {
        callback({ add: () => {} })
        return { dispose: async () => {} }
      },
    },
    websearch: {
      transform: async (callback: (input: Editor) => void) => {
        callback(editor)
        onTransform()
        return { dispose: async () => onDispose() }
      },
    },
  } as never
}

test("does not register a provider or change selection without STAAN_API_KEY", async () => {
  await withApiKey(undefined, async () => {
    let transforms = 0
    const selections: string[] = []
    const editor: Editor = {
      add: () => assert.fail("provider must not be added"),
      default: { set: (value) => selections.push(value) },
    }
    await StaanPlugin.setup(context(editor, () => { transforms += 1 }))
    assert.equal(transforms, 0)
    assert.deepEqual(selections, [])
  })
})

test("registers Staan with an API key from plugin options", async () => {
  await withApiKey(undefined, async () => {
    const added: unknown[] = []
    let disposed = false
    const editor: Editor = {
      add: (provider) => added.push(provider),
      default: { set: () => {} },
    }
    const cleanup = await StaanPlugin.setup(context(
      editor,
      () => {},
      () => { disposed = true },
      { apiKey: "config-key" },
    ))
    assert.equal(added.length, 1)
    await cleanup?.()
    assert.equal(disposed, true)
  })
})

test("registers Staan Web Search without selecting a default provider", async () => {
  await withApiKey("dummy-unit-key", async () => {
    const added: unknown[] = []
    const selections: string[] = []
    let transforms = 0
    let disposed = false
    const editor: Editor = {
      add: (provider) => added.push(provider),
      default: { set: (value) => selections.push(value) },
    }
    const cleanup = await StaanPlugin.setup(context(
      editor,
      () => { transforms += 1 },
      () => { disposed = true },
    ))
    assert.equal(added.length, 1)
    assert.deepEqual({ id: (added[0] as { id: string }).id, name: (added[0] as { name: string }).name }, {
      id: "staan",
      name: "Staan Web Search",
    })
    assert.equal(transforms, 1)
    assert.deepEqual(selections, [])
    await cleanup?.()
    assert.equal(disposed, true)
  })
})

test("leaves a later Kagi default selection untouched", async () => {
  await withApiKey("dummy-unit-key", async () => {
    const selections: string[] = []
    const editor: Editor = {
      add: () => {},
      default: { set: (value) => selections.push(value) },
    }
    const cleanup = await StaanPlugin.setup(context(editor))
    editor.default.set("kagi")
    assert.deepEqual(selections, ["kagi"])
    await cleanup?.()
  })
})

test("standalone tool checks websearch permission before requesting Staan", async () => {
  const tools: Array<{
    name: string
    execute: (input: unknown, context: unknown) => Promise<{ content: string }>
  }> = []
  const checks: unknown[] = []
  const denial = new Error("search denied")
  let requests = 0
  let toolDisposed = false
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => {
    requests++
    return Response.json({ search_id: "id", web: { results: [] } })
  }
  try {
    const cleanup = await StaanPlugin.setup({
      options: { apiKey: "test-key", searchTool: true },
      websearch: { transform: async (callback: (editor: unknown) => void) => {
        callback({ add: () => {} })
        return { dispose: async () => {} }
      } },
      tool: { transform: async (callback: (editor: unknown) => void) => {
        callback({ add: (tool: typeof tools[number]) => tools.push(tool) })
        return { dispose: async () => { toolDisposed = true } }
      } },
      permission: { assert: async (input: unknown) => { checks.push(input); throw denial } },
    } as never)
    assert.equal(tools.length, 1)
    assert.equal(tools[0].name, "staan_search")
    const context = {
      sessionID: "ses_test", agent: "build", messageID: "msg_test",
      id: "call_test", signal: new AbortController().signal,
    }
    await assert.rejects(tools[0].execute({ query: " test " }, context), (error) => error === denial)
    assert.equal(requests, 0)
    assert.deepEqual(checks, [{
      sessionID: "ses_test", agent: "build",
      source: { type: "tool", messageID: "msg_test", id: "call_test" },
      action: "websearch", resources: ["test"], save: ["*"],
    }])
    await cleanup?.()
    assert.equal(toolDisposed, true)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("standalone tool is enabled by default and does not change provider registration", async () => {
  for (const searchTool of [undefined, false, true]) {
    let providerCount = 0
    let toolCount = 0
    let toolDisposed = 0
    const cleanup = await StaanPlugin.setup({
      options: { apiKey: "test-key", searchTool },
      websearch: { transform: async (callback: (editor: unknown) => void) => {
        callback({ add: () => { providerCount++ } })
        return { dispose: async () => {} }
      } },
      tool: { transform: async (callback: (editor: unknown) => void) => {
        callback({ add: () => { toolCount++ } })
        return { dispose: async () => { toolDisposed++ } }
      } },
    } as never)
    assert.equal(providerCount, 1)
    assert.equal(toolCount, searchTool === false ? 0 : 1)
    await cleanup?.()
    assert.equal(toolDisposed, searchTool === false ? 0 : 1)
  }
})

test("invalid searchTool option is rejected before registration", async () => {
  let transforms = 0
  await assert.rejects(async () => StaanPlugin.setup({
    options: { apiKey: "test-key", searchTool: "true" },
    websearch: { transform: async () => { transforms++; return { dispose: async () => {} } } },
  } as never), /searchTool/)
  assert.equal(transforms, 0)
})

test("without an API key registers neither tool nor provider", async () => {
  await withApiKey(undefined, async () => {
    let transforms = 0
    await StaanPlugin.setup({
      options: { searchTool: true },
      tool: { transform: async () => { transforms++ } },
      websearch: { transform: async () => { transforms++ } },
    } as never)
    assert.equal(transforms, 0)
  })
})
