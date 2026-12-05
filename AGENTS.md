# Repository guidance

- This library adapts NestJS to AWS Blocks `ApiNamespace`; do not add a second HTTP server, Lambda, API Gateway, or RPC client.
- Keep runtime package entry points free from TypeScript compiler imports. Generator code belongs behind the CLI.
- Use strict TypeScript, ESM imports with `.js` suffixes, and legacy Nest decorators (`experimentalDecorators` and `emitDecoratorMetadata`).
- Only `@RpcMethod()` methods enter the RPC manifest. Preserve flat method names and diagnose collisions with source locations.
- Never initialize the Nest application while constructing the AWS Blocks namespace. Initialize lazily on first call, with one cached promise per adapter.
- Use Nest dependency injection for controllers and providers. Never call controller constructors directly.
- Generated output must be deterministic and checkable without mutation.
- Do not claim a Nest feature or AWS Blocks compatibility path is supported until exercised using the installed upstream package.
- Commands: `npm run typecheck`, `npm test`, `npm run test:cdk`, `npm run test:package`, `npm run build`; `npm run bench` prints local runtime measurements.
