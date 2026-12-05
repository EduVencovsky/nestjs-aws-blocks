# nestjs-aws-blocks

Use NestJS controllers, dependency injection, and RPC decorators with AWS Blocks `ApiNamespace` while preserving end-to-end TypeScript types.

This package integrates NestJS with the existing AWS Blocks JSON-RPC handler factory. It starts a Nest application context lazily on the first invocation; it does not start an HTTP server or create infrastructure.

## Status

The runtime adapter, static manifest generator, lazy initialization, Nest DI, RPC guards, request-scoped context, pipes, interceptors, and error handling are implemented. The integration suite invokes methods through AWS Blocks' real JSON-RPC Lambda handler and a real locally mocked `DistributedTable`; CDK synthesis, AWS Blocks' OpenRPC generator, frontend type checking, and a packed-tarball consumer fixture are also verified. A cloud deployment has not been run. Treat methods as publicly callable unless your application enforces authorization.

| Dependency | Intended support | Verification |
| --- | --- | --- |
| Node.js | 22+ | tested on 22.22.0 |
| NestJS | 11.x | tested with `@nestjs/common` and `@nestjs/core` 11.2.7 |
| AWS Blocks | `@aws-blocks/blocks` 0.7.0 / `@aws-blocks/core` 0.6.0 | real ApiNamespace, Lambda JSON-RPC handler, resources, CDK synth, and OpenRPC generator |
| TypeScript | 5.8+ | tested with 5.9.3 |

## Install

```sh
npm install nestjs-aws-blocks @nestjs/common @nestjs/core reflect-metadata rxjs @aws-blocks/blocks @aws-blocks/core
npm install --save-dev typescript
```

TypeScript is a development dependency of the manifest generator, not a runtime dependency of the adapter.

Enable Nest's legacy decorators and metadata in the consuming `tsconfig.json`:

```json
{
  "compilerOptions": {
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true
  }
}
```

## Controller and API

```ts
import { Controller, Injectable, Module } from '@nestjs/common';
import { RpcMethod, RpcContext } from 'nestjs-aws-blocks';
import type { BlocksContext } from 'nestjs-aws-blocks';

@Injectable()
class ReportsService {
  list() { return [{ id: 'r1', title: 'Example' }]; }
}

@Controller('reports')
class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @RpcMethod()
  listReports() { return this.reports.list(); }

  @RpcMethod('whoAmI')
  who(contextHint: string, @RpcContext() context: BlocksContext) {
    return { contextHint, url: context.request.url.toString() };
  }

  calculateInternalScore() { return 42; }
}

@Module({ controllers: [ReportsController], providers: [ReportsService] })
export class ReportsModule {}

@Module({ imports: [ReportsModule] })
export class AppModule {}
```

The generator emits `rpcManifest` and `GeneratedRpcContract` from the statically declared Nest module graph. Keep the generated file backend-only:

```ts
import { Scope, ApiNamespace } from '@aws-blocks/blocks';
import { createNestHandlers } from 'nestjs-aws-blocks';
import { rpcManifest } from '../src/generated/nest-blocks.js';

const scope = new Scope('example');
export const api = new ApiNamespace(scope, 'api', createNestHandlers({
  manifest: rpcManifest,
  module: async () => (await import('../src/app.module.js')).AppModule,
}));
```

Frontend code continues to use AWS Blocks:

```ts
import { api } from 'aws-blocks';
await api.listReports();
await api.whoAmI('browser');
```

`@Controller('reports')` is organizational metadata; it does not create an HTTP route. `@RpcMethod()` exposes an RPC method, and undecorated methods stay private. AWS Blocks uses positional JSON-RPC parameters.

## Protect methods

Methods are callable by clients unless a guard enforces authorization. Use normal Nest guards and obtain the original Blocks context with `getBlocksContext()`:

```ts
@RpcMethod()
@UseGuards(AuthGuard, AdminGuard)
async createReport(input: CreateReportDto, @RpcContext() context: BlocksContext) {
  const user = await this.auth.requireAuth(context);
  return this.reports.create(input, user.username);
}
```

The method call remains `api.createReport(input)`; the context is never sent by the frontend. The repository's `examples/fullstack` application shows Blocks auth and table resources injected through Nest providers.

## Generate the manifest

Create `nestjs-blocks.config.ts`:

```ts
import { defineConfig } from 'nestjs-aws-blocks/config';

export default defineConfig({
  rootModule: './src/app.module.ts#AppModule',
  tsconfig: './tsconfig.json',
  output: './src/generated/nest-blocks.ts',
});
```

Commands:

```sh
npx nestjs-aws-blocks generate
npx nestjs-aws-blocks check
npx nestjs-aws-blocks watch
```

The generator traverses statically declared `@Module()` imports and controller arrays, including identifier-backed arrays and spreads. It does not execute application modules. Generated controller references are type-only; a dynamic import resolver loads controller code only after the first RPC call, avoiding application imports during namespace construction/synthesis. The generated contract helper uses the lightweight `nestjs-aws-blocks/manifest` entry point so it does not load NestJS runtime code. Controllers must be named exports. Dynamic modules are followed to their module class, but arbitrary conditional controller registration cannot be predicted; runtime discovery reports any decorated method missing from the manifest instead of silently omitting it. Duplicate flat RPC names include source locations.

## Runtime behavior and limitations

The handler factory is synchronous and does not initialize Nest. The first RPC call initializes one application context per adapter instance; simultaneous first calls share the initialization promise. Bootstrap failure clears the cache so a later call can retry. The context is kept warm for the life of the process. The returned factory exposes `close()` for tests and controlled shutdown. Nest `HttpException` values become Blocks `ApiError` errors with the same status and a safe message; unrecognized thrown errors are allowed to reach AWS Blocks' own generic error handling. By default the adapter writes Nest errors and warnings through Nest's `Logger` (context `NestjsAwsBlocks`): initialization failures, manifest mismatches, guard rejections, and unhandled or 5xx errors with their stack. Set `logger: true` in `createNestHandlers()` to enable Nest's full default logger. Request arguments, bodies, headers and tokens are never logged by the adapter.

At runtime the manifest uses controller class tokens and the Nest `DiscoveryService`; mismatched controllers, methods, decorator names, context parameter positions, manifest versions, or additional runtime-only decorated methods fail explicitly. Controllers are not instantiated outside Nest DI.

The executor resolves singleton, transient, and request-scoped controllers and providers through Nest DI. It registers a fresh request context for each call; request-scoped providers can inject `BLOCKS_RPC_CONTEXT`. Class, method, and global guards run before interceptors and pipes. Guards receive an `ExecutionContext` of type `rpc`; `switchToRpc().getData()` returns the reconstructed argument list and `getContext()` returns the Blocks context. Use `getBlocksContext(context)` in a guard or interceptor to access AWS Blocks request/response data. Class, method, and global pipes run per client parameter; interceptors use an observable `CallHandler` chain. RPC-compatible exception filters may return a value to handle an exception. HTTP response filters and HTTP-specific decorators such as `@Req()`, `@Res()`, `@Body()`, `@Param()`, and `@Query()` are not supported.

Return JSON-compatible values or AWS Blocks supported transferable values. Avoid leaking server-only types, secrets, or framework objects through RPC return values. `npm test` exercises the AWS Blocks Lambda handler, JSON-RPC payloads, Nest execution, validation, authorization, and local table mock. `npm run test:cdk` synthesizes the AWS Blocks stack without bootstrapping Nest. The full example's `rpc:spec` invokes AWS Blocks' own OpenRPC generator, and its type check validates `import { api } from 'aws-blocks'`. `npm run test:package` extracts the actual tarball into an isolated consumer fixture and checks declarations and runtime exports. No cloud credentials or deployed environment were used.

See the [getting started guide](./docs/getting-started.md), [controller contracts](./docs/controllers.md), [code generation](./docs/code-generation.md), [resource injection](./docs/resource-injection.md), [pipes and interceptors](./docs/pipes-and-interceptors.md), [dependency injection](./docs/dependency-injection.md), [execution pipeline](./docs/execution-pipeline.md), [guards](./docs/guards.md), [security](./docs/security.md), [deployment](./docs/deployment.md), [troubleshooting](./docs/troubleshooting.md), and [limitations](./docs/limitations.md) for implementation details.

## Development

```sh
npm ci
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
npm run test:package
```

Run the opt-in local dispatch benchmark with `npm run bench`. It reports cold initialization and warm dispatch measurements for plain, guarded, intercepted, and request-scoped calls; results depend on the host and are not performance guarantees.

The npm package is prepared for GitHub Actions Trusted Publishing with OIDC. Follow [the release setup](./docs/publishing.md) before creating a GitHub Release; this repository has not published to npm.

MIT licensed. See [LICENSE](./LICENSE).
