import { Plugin } from "@opencode/plugin"
import { searchWeb } from "./client.ts"
import { readApiKey, readOptions } from "./options.ts"
import { createStaanProvider } from "./provider.ts"

export const StaanPlugin = Plugin.define({
  id: "opencode-staan-websearch",
  async setup(ctx) {
    const apiKey = readApiKey(ctx.options)
    // Without a key there is no provider and no selection change.
    if (!apiKey) return

    const options = readOptions(ctx.options)
    const provider = createStaanProvider((query, signal) =>
      searchWeb(query, signal, {
        apiKey,
        options,
      }),
    )
    const registration = await ctx.websearch.transform((editor) => {
      editor.add(provider)
    })

    if (options.debug) console.debug("[staan]", "Provider registriert", { provider: "staan" })
    return async () => {
      await registration.dispose()
    }
  },
})

export default StaanPlugin
