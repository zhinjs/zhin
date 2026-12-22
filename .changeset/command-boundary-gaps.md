---
"@zhin.js/agent": patch
---

Shell checks for the Agent's `bash` tool cover more spellings: `curl` / `wget` / `dig` options whose target or file reads the URL check cannot see are refused, a sensitive path still needs confirmation when written with quotes, escapes, braces or globs, and dumping the process environment through `/proc`, `jq` or `awk` is refused like `printenv`. Ordinary requests and reads need no extra confirmation.
