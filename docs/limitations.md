# Limitations

This adapter supports the RPC compatible parts of NestJS. `@RpcMethod()` is the exposure boundary; HTTP routes and HTTP request decorators do not define RPC methods.

## Unsupported HTTP features

- HTTP routing and route decorators such as `@Get()` and `@Post()`.
- HTTP request and response decorators such as `@Req()`, `@Res()`, `@Body()`, `@Param()`, and `@Query()`.
- Middleware that expects an Express or Fastify request pipeline.
- HTTP response filters, file upload interceptors, and HTTP-only Passport integrations.

Use `@RpcContext()` to receive the AWS Blocks context as a method parameter, or `getBlocksContext()` from an RPC guard/interceptor. Request-scoped providers can inject `BLOCKS_RPC_CONTEXT`.

## Static generation constraints

The generator analyzes the static Nest module graph without evaluating project code. Controllers must be named exports reachable from the root module's statically declared module/controller metadata. Dynamic module factories are followed to their module class, but runtime conditional controller registration cannot be predicted. Such a controller causes a runtime manifest mismatch with instructions to regenerate or make its registration statically discoverable.

Overloads, generic methods, rest parameters, explicit `this` parameters, computed RPC names, server-only AWS SDK/CDK/Nest/AWS Blocks implementation types, and obvious non-JSON types such as `Date`, `Map`, `bigint`, and `symbol` are rejected. RPC arguments use positional JSON-RPC values. The generator removes only parameters marked with `@RpcContext()`; it does not infer injection from parameter types. Ensure public argument and result types can be represented by AWS Blocks' type/spec tooling and JSON transport.

## Module identity

Controllers, and the class guards, pipes, interceptors and filters declared on them, resolve in the module that hosts the controller. Two modules that provide the same class each get their own instance. A controller class registered in several modules is resolved once, in the first host module discovered; the other registrations are ignored. Controllers of dynamic modules cannot be selected by class, so they resolve from the application context. Global `APP_*` enhancers are shared by the whole application, as Nest defines them.

## Shutdown

`close()` waits for RPC calls that are already running, then closes the Nest application. Calls made while `close()` is pending wait for it and then start a new application. An RPC handler that starts another RPC call through the same factory after `close()` has begun waits for that close, so the handler waits for itself. Avoid nested calls to the same factory during shutdown.

## Convenience namespace

`createNestApiNamespace()` is not provided. The AWS Blocks OpenRPC extractor (`@aws-blocks/core` 0.6.0) reads method types from the application's own `new ApiNamespace(...)` call and from identifiers bound to other initializers. A helper in this package would construct the namespace inside the library, and its return type is the namespace type `AsyncAPI<T>`. Running `rpc:spec` on an export that held that type reported every parameter as `args: object` instead of the generated names, so the explicit `new ApiNamespace(...)` form stays the supported path. The example binds it to `nestApi` and passes it through a typed helper that names the generated client.

## Execution pipeline

Guards execute before pipes/interceptors and prevent the controller method from running when access is denied. Guards, pipes, and interceptors registered through class, method, and supported global Nest enhancer APIs are handled by the adapter. RPC exception filters can return a value to handle an exception; filters that write to an HTTP response do not apply. Nest `HttpException` values are translated to AWS Blocks `ApiError` with the Nest status and response message.

Runtime integration has been verified against NestJS 11.2.7, AWS Blocks 0.7.0/0.6.0, Node 22.22.0, and TypeScript 5.9.3. Other major versions are not claimed as supported. Cloud deployment has not been tested with credentials.

## Serialization

AWS Blocks owns JSON-RPC serialization. Use JSON-compatible arguments and results, or values explicitly supported by the installed Blocks transport. Object properties with `undefined` are omitted by JSON serialization; top-level `undefined`/`void` may omit the JSON-RPC `result` field. `Date` values arrive as ISO strings, so declare a client-facing string or convert them explicitly. `BigInt` and circular object graphs cannot be JSON-stringified and fail in the transport. TypeScript cannot detect circular values or runtime values that differ from their declared types. Keep server-only clients, constructs, and secrets out of method signatures and results.
