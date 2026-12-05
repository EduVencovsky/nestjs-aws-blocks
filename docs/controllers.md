# RPC controllers

## Expose methods

Add `@RpcMethod()` to public instance methods on controllers in the root module's import graph. The method name is the flat AWS Blocks RPC name by default. Use `@RpcMethod('publishReport')` or `@RpcMethod({ name: 'publishReport' })` to override it. `@Controller('reports')` remains organizational metadata; it does not create an HTTP route.

Only marked methods are exposed. Undecorated helpers remain internal. Names must be unique across the entire namespace; the generator reports both controller source locations when they collide.

## Arguments and context

AWS Blocks sends positional JSON-RPC arguments. Ordinary typed method parameters appear in the same order on the frontend. The generator preserves required/optional trailing parameters and rejects rest parameters, overloads, generic methods, and an optional argument before a later required argument.

Mark server-injected context explicitly:

```ts
@RpcMethod()
async getCurrentReport(id: string, @RpcContext() context: BlocksContext) {
  // Client call is api.getCurrentReport(id); context is supplied by the adapter.
}
```

The generator removes only `@RpcContext()` parameters from the client signature. It never guesses injection from a type name. The runtime verifies the generated positions against decorator metadata.

## Generate

Configure `rootModule`, `tsconfig`, and `output` in `nestjs-blocks.config.ts`. Run `nestjs-aws-blocks generate` before the AWS Blocks bundler compiles the backend; `check` detects stale output. `watch` is available during development. The checked in fullstack example runs `rpc:generate`, `rpc:check`, and compiler assertions against `import { api } from 'aws-blocks'`.

Controllers must be named exports. See [limitations](./limitations.md) for static graph and method signature constraints.
