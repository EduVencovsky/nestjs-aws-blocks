# Code generation

Runtime reflection cannot give TypeScript a literal list of RPC names and signatures. The CLI therefore uses the TypeScript Compiler API to statically analyze the root module's `@Module()` graph and generate a versioned manifest plus a contract that refers to the original controller method types.

The generator does not import or execute application modules. Controllers need named exports so the manifest can create deferred dynamic imports. `generate` writes deterministic output atomically, `check` reports stale output without writing, and `watch` re-runs generation for TypeScript/config changes, additions, renames, and deletions.

```sh
npx nestjs-aws-blocks generate
npx nestjs-aws-blocks check
npx nestjs-aws-blocks watch
```

The generator follows normal module references, re-exports, statically declared arrays, and module factory calls whose target module class is statically resolvable. It rejects dynamic arrays and computed RPC names. Runtime-only module conditions cannot be predicted statically; runtime discovery compares the initialized Nest graph against the generated manifest and throws if it finds an additional decorated RPC method. Duplicate flat names report both source locations.

RPC methods must have a statically resolvable, serializable contract. Generic and overloaded methods, explicit `this`, rest parameters, unsupported optional argument ordering, `any`, function-valued arguments or results, computed RPC names, server-only AWS SDK/CDK/Nest/AWS Blocks implementation types, and obvious non-JSON values such as `Date`, `Map`, `bigint`, and `symbol` are rejected with source diagnostics. `@RpcContext()` is the only mechanism for excluding an argument from the client contract.

Keep the generated manifest in the backend entry point. It uses type-only controller references for contract extraction and dynamic imports for runtime controller resolution; do not export it from browser code. The generated `GeneratedRpcClient` type allows the existing AWS Blocks OpenRPC extractor to see positional signatures while the runtime export stays the marked `ApiNamespace` handler.
