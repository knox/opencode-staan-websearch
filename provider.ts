import { RESULT_LIMIT } from "./client.ts"
import { toWebResults } from "./mapping.ts"

export type StaanSearch = (query: string, signal: AbortSignal) => Promise<unknown>

/** Keeps the OpenCode provider thin so mapping and transport can be tested separately. */
export function createStaanProvider(search: StaanSearch, limit = RESULT_LIMIT) {
  return {
    id: "staan" as const,
    name: "Staan Web Search",
    async execute({ query }: { query: string }, context: { signal: AbortSignal }) {
      const response = await search(query, context.signal)
      return toWebResults(response, limit)
    },
  }
}
