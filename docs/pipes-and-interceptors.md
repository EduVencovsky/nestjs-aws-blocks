# Pipes and interceptors

The adapter runs RPC-compatible Nest enhancers using the RPC `ExecutionContext`. Global (`APP_PIPE` and `APP_INTERCEPTOR`), controller, and method enhancers are resolved through Nest DI. The order is global, controller, then method. Guards run first; pipes transform each client argument before the controller is invoked.

Use `ValidationPipe` with DTO classes and class-validator decorators:

```ts
@RpcMethod()
@UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
createReport(input: CreateReportDto) {
  return this.reports.create(input);
}
```

JSON input is plain data. Legacy TypeScript metadata must be enabled so Nest can identify DTO classes; interfaces have no runtime metadata and cannot be validated by `ValidationPipe`. Each RPC client parameter receives Nest argument metadata with type `body`, but no HTTP request or route is created.

Interceptors receive Nest's `CallHandler` observable and may map results or errors using normal RxJS operators. Promise and Observable controller results are resolved before AWS Blocks serializes the response. An interceptor can use `getBlocksContext(executionContext)` to inspect or update Blocks request/response metadata.

RPC exception filters receive the adapter's `ExecutionContext`. A filter may return a value (or Observable value) to handle the exception. Filters that write to Express/Fastify responses are not applicable. See [limitations](./limitations.md) for HTTP-only features.
