# Architecture

## Contract generation

```mermaid
flowchart LR
  A[Root Nest module source] --> B[TypeScript Compiler API]
  B --> C[Generated contract types]
  B --> D[Versioned RPC manifest]
  D --> E[Lazy controller import resolvers]
```

The generator follows statically declared Nest `@Module()` imports and controller arrays. It does not import the application. Type-only references preserve controller method signatures, while async resolver functions delay runtime imports until an RPC call. A manifest helper carries the contract type through generic inference without adding controller runtime imports to the frontend contract.

## Runtime call

```mermaid
sequenceDiagram
  participant Blocks as AWS Blocks ApiNamespace
  participant Adapter as Nest handler factory
  participant Nest as Nest application context
  participant Guard as Nest class/method guards
  participant Controller
  Blocks->>Adapter: BlocksContext + positional args
  Adapter->>Nest: initialize once on first call
  Adapter->>Nest: discover controllers and validate manifest
  Adapter->>Guard: RPC ExecutionContext
  Guard-->>Adapter: allow or reject
  Adapter->>Controller: invoke with reconstructed arguments
  Controller-->>Blocks: result or error
```

The AWS Blocks handler factory exists synchronously. `NestFactory.createApplicationContext()` runs only when a method is invoked. Each adapter instance caches its own initialization promise. The adapter starts no server and constructs no AWS resource.

## Resource injection

AWS Blocks resources remain constructed by the AWS Blocks application entry point. Applications can pass references to normal Nest dynamic module providers (`useValue`) and inject them into services. The adapter does not wrap or replace resource implementations. Verify specific resources against the selected AWS Blocks mock and runtime exports.

## Type inference

`GeneratedRpcContract` removes `@RpcContext()` parameter positions while preserving other method parameter and return types. `defineRpcManifest<GeneratedRpcContract>()` makes that type recoverable by `createNestHandlers()` and then by the existing `ApiNamespace` constructor. `createNestHandlers()` types its handler as `RpcClientContract<T>`, which maps every method to a Promise of the unwrapped value, so Observable-returning methods reach the frontend as `Promise<T>` without a cast. The generated `GeneratedRpcClient` type is checked against the namespace in `aws-blocks/index.ts`. The frontend continues importing the namespace from `aws-blocks`.

## Trade-offs

Static analysis avoids executing arbitrary app code during generation. Runtime manifest validation catches source/runtime drift. Dynamic modules are only discoverable when the static module class can be identified; arbitrary conditional module composition cannot be inferred.
