# Roadmap

These items are open and will be addressed as needed. None is scheduled.
See the [README](README.md) for current features and configuration.

- **Additional `staan_search` parameters:** Consider exposing `offset`,
  structured domain filters, Safe Search and full content per request when
  needed. The [Staan web search API](https://docs.staan.ai/docs/web-search)
  allows up to 20 entries per structured filter list and does not allow
  `include_domains` and `exclude_domains` together.
- **`staan_fetch`:** After [Staan Fetch](https://docs.staan.ai/docs/fetch)
  beta access is granted, consider an optional tool
  if needed. Its advantages over `webfetch` are batch fetching, configurable
  cache freshness and text extraction from PDF and DOCX. For an initial version,
  1–10 known URLs, Markdown or text, `max_age`, and per-URL results or errors
  are sufficient. Check `webfetch` permission for the URLs before sending.
  Align a separate timeout with the documented 20 seconds per live fetch.
  Staan charges per successfully returned URL. Defer raw HTML and images.
