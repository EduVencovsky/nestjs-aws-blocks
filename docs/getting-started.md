# Getting started

Install `nestjs-aws-blocks` beside the same NestJS and AWS Blocks packages used by the application. The generator uses the consuming TypeScript project, so install TypeScript as a development dependency if it is not already present. Enable Nest's legacy decorators and design metadata:

```json
{
  "compilerOptions": {
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true
  }
}
```

Create ordinary Nest modules, providers, and controllers. Add `@RpcMethod()` to each public RPC method. Use `@RpcContext()` only for a server supplied Blocks context. The root module's static module graph is sufficient for discovery; do not maintain a separate list of controllers.

Add `nestjs-blocks.config.ts`:

```ts
import { defineConfig } from 'nestjs-aws-blocks/config';

export default defineConfig({
  rootModule: './src/app.module.ts#AppModule',
  tsconfig: './tsconfig.json',
  output: './src/generated/nest-blocks.ts',
});
```

Generate the manifest before the AWS Blocks backend is compiled:

```sh
npx nestjs-aws-blocks generate
```

Pass that manifest and a lazy root module factory to the existing AWS Blocks namespace:

```ts
export const api = new ApiNamespace(scope, 'api', createNestHandlers({
  manifest: rpcManifest,
  module: async () => (await import('../src/app.module.js')).AppModule,
}));
```

Frontend code continues to import `api` from `aws-blocks`. The repository's `examples/fullstack` application demonstrates resources, auth, validation, and local Blocks development.
