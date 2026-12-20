---
'@zhin.js/cli': patch
'@zhin.js/gateway': patch
'@zhin.js/adapter-icqq': patch
'@zhin.js/adapter-ipad-wechat': patch
---

feat(cli): `zhin vendor` packs private-registry dependencies (`@icqqjs/*`, `@wchats/*` on GitHub Packages) with their private dependency closure into the project's `vendor/`, points `package.json` at the tarballs and writes the package-manager overrides, so a bot delivered to someone else's server installs without the registry token. pnpm projects get the native binaries for the target platforms only (`--platform`, default `linux-x64`). `zhin vendor --check` verifies a project offline. A Console install of a package listed in `vendor/zhin-vendor.json` installs the tarball instead of asking the private registry.
