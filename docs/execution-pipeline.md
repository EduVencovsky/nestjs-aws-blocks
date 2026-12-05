# RPC execution pipeline

Each request follows this path:

```mermaid
flowchart TD
  A[AWS Blocks RPC invocation] --> B[Request scoped DI context]
  B --> C[Global, controller, and method guards]
  C --> D[Global, controller, and method interceptors]
  D --> E[Global, controller, and method pipes]
  E --> F[Controller method]
  F --> G[Interceptor result chain]
  G --> H[AWS Blocks result or RPC error]
```

## Guards and context

Guards execute in global, controller, then method order. A guard may return a boolean, a promise, or an Observable. Any truthy result allows the call, as Nest does. A falsy result (`false`, `0`, `null`, `undefined`, `''`) raises a forbidden error, and a thrown Nest `HttpException` becomes an AWS Blocks `ApiError` with the same status and safe message. See [guards](./guards.md).

`ExecutionContext.getType()` returns `'rpc'`; `getClass()` and `getHandler()` identify the controller and method. `switchToRpc().getData()` returns the reconstructed arguments and `getContext()` returns the original `BlocksContext`. Use `getBlocksContext(executionContext)` in guards and interceptors when you need Blocks auth, request headers, or response headers/cookies.

## Pipes and DTOs

RPC values arrive as JSON. Class DTO validation needs legacy decorators, `emitDecoratorMetadata`, `class-validator`, and `class-transformer` where transformation is required. The adapter passes each client argument through supported global, controller, and method pipes with Nest argument metadata configured for RPC payload values. Interfaces have no runtime metadata and cannot be validated by `ValidationPipe`.

## Interceptors and filters

Interceptors receive an observable `CallHandler` and compose in Nest's global, controller, method order. Promise and Observable results are resolved before they return through AWS Blocks. RPC exception filters run in method, controller, then global order, matching Nest's innermost-first order. Only filters whose `@Catch()` types match the exception are considered. The first matching filter decides the outcome: its return value becomes the RPC result, including `undefined`, and later filters do not run. A filter that throws propagates its error. If no filter matches, a Nest `HttpException` becomes an `ApiError` with the same status and a client-safe message, and any other error is rethrown.

Filters extending Nest's `BaseExceptionFilter` are not called. Its `catch()` writes to an HTTP response through an `HttpAdapter`, which this adapter does not have. For those filters the default `HttpException` mapping applies instead. A filter that writes to an HTTP response is unsupported for the same reason.

The pipeline is hand-written in `src/runtime.ts` rather than delegated to Nest's `ExternalContextCreator`. It follows Nest's guard, interceptor, pipe and filter order and semantics as tested in `src/runtime.test.ts`. Other Nest enhancer behaviors that are not tested there are not claimed as supported.

`APP_GUARD`, `APP_PIPE`, `APP_INTERCEPTOR`, and `APP_FILTER` registrations are read from Nest's application config. See [limitations](./limitations.md) for HTTP-only Nest features.
