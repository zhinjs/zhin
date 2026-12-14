---
"@zhin.js/adapter-github": patch
---

fix(adapter-github): use @zhin.js/client apiFetch without credentials:include to avoid cross-origin CORS failures on /api/console/request, resolve webhook preview against getApiBase(), and avoid false database-not-ready banner when workbench payload has not loaded
