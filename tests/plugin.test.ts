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
