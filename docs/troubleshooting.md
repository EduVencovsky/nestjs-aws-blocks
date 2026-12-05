# Troubleshooting

## The generated file is missing or stale

Run `nestjs-aws-blocks generate` from the consuming project root. Add `nestjs-aws-blocks check` to CI and ensure generation runs before AWS Blocks compiles its backend.

## A controller or method is not in the API

Confirm the controller is present in the root module's statically declared imports/controllers graph, is a named export, and marks the method with `@RpcMethod()`. Runtime-only conditional controller registration cannot be inferred. The adapter now reports a runtime-only decorated method as a manifest mismatch; make the registration statically discoverable or use a statically analyzable module graph.

## Nest cannot resolve a constructor dependency

Compile the Nest application with TypeScript settings that emit decorator metadata. Register each dependency in the owning module and export it if another module needs it. For AWS Blocks resources, provide the original resource object through a Nest provider. Do not use an esbuild-only TypeScript runner if it erases `design:paramtypes`.

## The RPC call fails with "decorator metadata is missing"

The bundler dropped `design:paramtypes` for a method with parameters. Compile the backend with `tsc` or SWC and `emitDecoratorMetadata` enabled. The adapter refuses to run rather than skip DTO validation. A "now has N parameter(s)" error means the compiled method signature differs from the manifest; run `npm run rpc:generate`.

## DTO validation does not transform or validate input

Use a DTO class with class-validator decorators, enable `emitDecoratorMetadata`, and pass `ValidationPipe` through `@UsePipes()` or `APP_PIPE`. TypeScript interfaces disappear at runtime and cannot be transformed or validated this way.

## A manifest mismatch reports missing context positions

Regenerate after adding, moving, or removing `@RpcContext()` parameters. Only explicitly decorated parameters are server injected; matching a type name such as `BlocksContext` is not enough.

## A guard denies an RPC call

AWS Blocks methods are public unless guarded. Use `getBlocksContext(context)` inside guards to access the original request and auth resource. A false guard result maps to a forbidden RPC error; thrown Nest `HttpException` values map to AWS Blocks `ApiError` responses.

## The frontend method name or signature is wrong

Import the API from `aws-blocks`, not from this adapter. Check the generated `GeneratedRpcClient`, confirm generated output is current, and invoke `rpc:spec` to run AWS Blocks' own OpenRPC generator. Do not export server controller implementations through browser modules.

## `@Get()` does not add a client method

HTTP route decorators do not define this RPC namespace. Add `@RpcMethod()` and use positional RPC arguments. `@Controller()` remains organizational Nest metadata.
