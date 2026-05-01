---
"reliable-node-utils": patch
---

Fix `ERR_REQUIRE_ESM` in the published CJS bundle.

`@faker-js/faker` v10 is ESM-only, but `dist/index.cjs` was emitting
`require('@faker-js/faker')`, which Node refuses at runtime. Any
consumer that hit the `identity` module via `require("reliable-node-utils")`
crashed immediately.

The fix marks `@faker-js/faker` as `noExternal` in `tsup.config.ts` so
both the ESM and CJS bundles are self-contained. Caught by the new
`tests/distSmoke/smoke.test.ts` ESM/CJS smoke suite, which now runs in
CI.
