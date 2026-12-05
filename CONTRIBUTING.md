# Contributing

Use Node.js 22+ and npm. Run `npm ci`, formatting, lint, type checks, unit and Blocks tests, `npm run test:cdk`, build, `npm run lint:package`, `npm run lint:types`, `npm run test:package`, then the fullstack example's `rpc:check`, `typecheck`, `rpc:spec`, and `e2e:local` scripts before proposing changes.

Record user-visible changes with `npm run changeset` (see [docs/publishing.md](docs/publishing.md)). Pnpm, tsdown and Vitest are not used; the repository keeps npm, `tsc` and `node:test`. Changes should include focused tests. AWS Blocks compatibility changes need fixtures using the actual upstream packages and must document the versions exercised. Keep generated manifests stable and do not weaken public types to `any` to silence compiler errors.
