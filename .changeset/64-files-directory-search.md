---
"@zhin.js/host-http": patch
"zhin.js": patch
---

`files:tree` accepts an optional `path` (one allowed directory's subtree, three levels deep, so the Console can open folders the initial tree cuts off) and `query` (case-insensitive file-name search across the allowed paths, at most 200 matches, with `truncated`, which is also set when a directory is skipped as too deep or unreadable). A tree or listing looks at no more than 5000 entries; directories past that come back as cut off (`children: []`), like at the depth limit, and the Console lists them when opened. Blocked, dot and escaping paths stay hidden; refusals carry `files_directory_invalid` / `files_query_invalid`.
