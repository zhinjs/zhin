---
"@zhin.js/adapter": patch
"@zhin.js/core": patch
"zhin.js": patch
"@zhin.js/adapter-icqq": patch
---

feat(adapter,core,zhin,adapter-icqq): expose explicit non-blocking `warmProfiles()` called from Console endpoint list/get routes (keeping `AdapterIndex.describe()` side-effect-free) so Dashboard Overview displays real platform bot avatars across all adapters, and expose QQ avatar URL synchronously on ICQQ `selfProfile.current`
