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

Guards execute in global, controller, then method order. A guard may return a boolean, a promise, or an Observable. A false result raises a forbidden error, and a thrown Nest `HttpException` becomes an AWS Blocks `ApiError` with the same status and safe message.

`ExecutionContext.getType()` returns `'rpc'`; `getClass()` and `getHandler()` identify the controller and method. `switchToRpc().getData()` returns the reconstructed arguments and `getContext()` returns the original `BlocksContext`. Use `getBlocksContext(executionContext)` in guards and interceptors when you need Blocks auth, request headers, or response headers/cookies.

## Pipes and DTOs

RPC values arrive as JSON. Class DTO validation needs legacy decorators, `emitDecoratorMetadata`, `class-validator`, and `class-transformer` where transformation is required. The adapter passes each client argument through supported global, controller, and method pipes with Nest argument metadata configured for RPC payload values. Interfaces have no runtime metadata and cannot be validated by `ValidationPipe`.

## Interceptors and filters

Interceptors receive an observable `CallHandler` and compose in Nest's global, controller, method order. Promise and Observable results are resolved before they return through AWS Blocks. RPC exception filters may return a value to handle an error. A filter that writes to an HTTP response is unsupported because this adapter does not create an HTTP execution host.

`APP_GUARD`, `APP_PIPE`, `APP_INTERCEPTOR`, and `APP_FILTER` registrations are read from Nest's application config. See [limitations](./limitations.md) for HTTP-only Nest features.
