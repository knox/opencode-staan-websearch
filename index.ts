import { Plugin } from "@opencode/plugin"
import { searchWeb } from "./client.ts"
import { readApiKey, readOptions, readSearchToolEnabled } from "./options.ts"
import { createStaanProvider } from "./provider.ts"
import { executeSearch, SEARCH_INPUT_SCHEMA } from "./search-tool.ts"

export const StaanPlugin = Plugin.define({
  id: "opencode-staan-websearch",
  async setup(ctx) {
    const apiKey = readApiKey(ctx.options)
    // Without a key there is no provider and no selection change.
    if (!apiKey) return

    const options = readOptions(ctx.options)
    const searchToolEnabled = readSearchToolEnabled(ctx.options)
    const provider = createStaanProvider((query, signal) =>
      searchWeb(query, signal, {
        apiKey,
        options,
      }),
    )
    const registration = await ctx.websearch.transform((editor) => {
      editor.add(provider)
    })

    let toolRegistration: Awaited<ReturnType<typeof ctx.tool.transform>> | undefined
    try {
      if (searchToolEnabled) toolRegistration = await ctx.tool.transform((editor) => {
        editor.add({
          name: "staan_search",
          description: "Search the web with Staan, optionally returning semantically scored passages.",
          input: SEARCH_INPUT_SCHEMA,
          async execute(input, context) {
            const content = await executeSearch(input, context.signal, { apiKey, options }, (query) =>
              ctx.permission.assert({
                sessionID: context.sessionID,
                agent: context.agent,
                source: { type: "tool", messageID: context.messageID, id: context.id },
                action: "websearch",
                resources: [query],
                save: ["*"],
              }),
            )
            return { content }
          },
        })
      })
    } catch (error) {
      await registration.dispose()
      throw error
    }

    if (options.debug) console.debug("[staan]", "Provider registriert", { provider: "staan" })
    return async () => {
      await toolRegistration?.dispose()
      await registration.dispose()
    }
  },
})

export default StaanPlugin
