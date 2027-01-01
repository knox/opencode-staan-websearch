# Staan Web Search for OpenCode

[![Unit Tests](https://github.com/knox/opencode-staan-websearch/actions/workflows/unit-tests.yml/badge.svg)](https://github.com/knox/opencode-staan-websearch/actions/workflows/unit-tests.yml)

Use [Staan](https://staan.ai/products/web-search-for-ai) web search for AI, built and hosted in Europe, with the built-in `websearch` tool in
[OpenCode v2](https://opencode.ai/).

Both `websearch` and the standalone `staan_search` tool return up to 10 results
with source links and search previews by default. Both can request scored
passages; the provider for `websearch` can also request full pages in Markdown
or HTML. The plugin does not manage Staan usage or API keys. See the
[roadmap](ROADMAP.md) for open work.

## Installation

You need OpenCode v2 and a [Staan API key](https://staan.ai/).

### From GitHub

Install the plugin globally from `knox/opencode-staan-websearch` with the
[OpenCode CLI](https://opencode.ai/docs/plugins/#manage):

```sh
opencode plugin add github:knox/opencode-staan-websearch
```

### From a local checkout

From the checkout directory, install its dependencies:

```sh
npm install
```

Then add the checkout directory to `plugins` in your `opencode.json(c)`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["./opencode-staan-websearch"]
}
```

The path is relative to the config file. OpenCode also discovers checkouts
under `~/.config/opencode/plugins/` or a project's `.opencode/plugins/`
automatically, so those don't need a `plugins` entry.

## Set up the API key

Do not put the API key directly in `opencode.json(c)`. OpenCode supports
`{env:…}` and `{file:…}` references in config strings. For example, store the
key in `~/.secrets/staan-api-key` with permissions `600` and reference it in
the plugin options:

```jsonc
{
  "plugins": [
    {
      "package": "github:knox/opencode-staan-websearch",
      "options": { "apiKey": "{file:~/.secrets/staan-api-key}" }
    }
  ]
}
```

OpenCode reads the file when loading the config, so the key is not written to
the config. Alternatively, use `"{env:STAAN_API_KEY}"` and set that variable on
the OpenCode **server**. If `apiKey` is omitted, the plugin still reads
`STAAN_API_KEY` from the server environment.

## Use Staan

Ask OpenCode to search the web and choose **Staan Web Search** when prompted for a
provider. To select Staan explicitly, merge this setting into `opencode.json(c)`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "websearch": { "provider": "staan" }
}
```

If you use the background server, you can also check for `staan` from your
shell:

```sh
opencode api websearch.providers
```

### Standalone search tool

With an API key configured, the plugin registers the standalone `staan_search`
tool by default alongside the built-in provider. To disable only the standalone
tool, set the plugin option `searchTool` to `false` alongside your existing API key:

```jsonc
{
  "plugins": [{
    "package": "github:knox/opencode-staan-websearch",
    "options": {
      "apiKey": "{file:~/.secrets/staan-api-key}",
      "searchTool": false
    }
  }]
}
```

Use the tool for a Staan search with per-request options: `query` is required;
`market`, `extraSnippets`, `maxSnippets`, and `minScore` are optional.
Set `extraSnippets` to `true` to include scored passages separately from the
result previews. The tool marks truncated output.

Use `site:` or `-site:` in the query to include or exclude a domain with either
search tool.

Before sending a query, the tool checks the `websearch` permission using the
query as the resource. Existing `websearch` approvals and denials apply to it,
including saved approvals.

**Important:** `staan_search` is independent of the built-in websearch provider.
Setting `websearch` to `false` or denying Staan via a `websearch.use` provider
policy does **not** disable this standalone tool. To disable it, set
`searchTool` to `false` as above, deny the `staan_search` permission action for
all resources, or disable the plugin. The built-in provider continues to use its
existing settings.

```json
{
  "permissions": [{ "action": "staan_search", "resource": "*", "effect": "deny" }]
}
```

## Configuration

### Plugin options

Use the object form of a plugin entry and put Staan's settings in `options`
([OpenCode plugin configuration](https://opencode.ai/docs/plugins/#configure)).
This works for both installed packages and local checkouts.

After installing from GitHub with `opencode plugin add`, replace the string entry
it added with the following object in the same configuration file:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "github:knox/opencode-staan-websearch",
      "options": {
        "apiKey": "{file:~/.secrets/staan-api-key}",
        "market": "en-gb",
        "extraSnippets": true,
        "fullContent": "markdown",
        "maxSnippets": 5,
        "minScore": 0.1,
        "timeoutMs": 15000
      }
    }
  ]
}
```

For a local checkout, use `"package": "./opencode-staan-websearch"` instead of
the GitHub specifier. Relative paths are resolved from the config file. For an
npm installation, use the package name and optional version in `package`.
The supported options are:

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `apiKey` | string | — | API key reference such as `{file:~/.secrets/staan-api-key}` or `{env:STAAN_API_KEY}`; never a raw key in config |
| `searchTool` | boolean | `true` | Register the standalone `staan_search` tool; set to `false` to disable it |
| `market` | string | `en-gb` | Search market; see the supported markets below |
| `extraSnippets` | boolean | `false` | Request scored passages from each result |
| `fullContent` | `false`, `"markdown"`, or `"html"` | `false` | Request full pages as `markdown` or `html`; `false` disables full-page content |
| `maxSnippets` | integer | `5` | Maximum passages per result, from 1 to 10; applies when `extraSnippets` is enabled |
| `minScore` | number | `0.1` | Minimum passage relevance score, from 0 to 1; applies when `extraSnippets` is enabled |
| `timeoutMs` | integer | `15000` | Total timeout in milliseconds, including one retry on HTTP 429; from 1 to 120000 |

The multiword option names also accept `snake_case`: `api_key`,
`extra_snippets`, `full_content`, `max_snippets`, `min_score`, and `timeout_ms`.
Plugin options take precedence over their corresponding environment variables,
which in turn take precedence over the defaults. If `apiKey` is omitted,
`STAAN_API_KEY` is read from the server environment; debug logging remains
environment-only via `STAAN_DEBUG=1`.

### Environment variables

| Environment variable | Default | Description |
| --- | --- | --- |
| `STAAN_API_KEY` | — | Fallback API key when the plugin option `apiKey` is not configured |
| `STAAN_MARKET` | `en-gb` | Search market, for example `en-gb`, `de-de`, or `fr-fr` |
| `STAAN_EXTRA_SNIPPETS` | `false` | Request scored passages from each result |
| `STAAN_FULL_CONTENT` | `false` | Request full pages as `markdown` or `html`, or use `false` to disable |
| `STAAN_MAX_SNIPPETS` | `5` | Maximum passages per result, from 1 to 10 |
| `STAAN_MIN_SCORE` | `0.1` | Minimum passage relevance score, from 0 to 1 |
| `STAAN_TIMEOUT_MS` | `15000` | Total timeout in milliseconds, including one retry on HTTP 429; from 1 to 120000 |
| `STAAN_DEBUG` | off | Set to `1` for metadata-only debug logs |
| `STAAN_ENRICH_MODE` | `none` | Shorthand for enrichment: `none`, `snippets`, `markdown`, `html`, or `full` (an alias for `markdown`) |

`STAAN_ENRICH_MODE` sets defaults for passages and full pages when those
settings are not specified individually through plugin options or their
corresponding environment variables.

### Supported markets

The plugin supports the 12 markets listed in the [Staan API reference](https://docs.staan.ai/api):
`fr-fr`, `de-de`, `en-us`, `en-gb`, `en-fr`, `en-ca`, `en-au`, `en-in`, `en-ie`,
`en-nz`, `en-za`, and `en-sg`.

## Data flow

OpenCode sends search queries and search options directly to
`https://api.staan.ai/v2/search/web`. HTTP redirects are rejected so queries and
credentials are not forwarded to another host. Staan may fetch and process result
pages when enrichment is enabled. Debug logs omit queries, response bodies,
headers, and API keys.

See the [Staan API docs](https://docs.staan.ai/docs/web-for-ai) for enrichment
details. Staan may offer a free allowance; current usage limits are set by the
provider.

## Development

From the repository root:

```sh
npm install
npm test
npm run typecheck
```

The default test run uses fixtures and mocked requests. To opt in to a live
test that makes a potentially billable API request:

```sh
STAAN_E2E=1 npm test
```

The live test also requires `STAAN_API_KEY` in the environment.

## License

[MIT](LICENSE)
