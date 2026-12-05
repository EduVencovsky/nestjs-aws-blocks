# Implementation Prompt: Build `nestjs-aws-blocks`

## Your role and objective

You are an expert TypeScript, NestJS, AWS Blocks, TypeScript compiler tooling, and open-source library engineer.

Your task is to **design, implement, test, document, and prepare for publication a production-quality npm library named `nestjs-aws-blocks`**.

This is a full implementation task, not a proof of concept.

The library must allow developers to create an entire NestJS application using standard NestJS modules, controllers, services, dependency injection, guards, pipes, interceptors, and exception handling, then automatically expose its RPC controller methods through the existing AWS Blocks `ApiNamespace`.

The developer must retain the existing AWS Blocks frontend experience:

```ts
import { api } from "aws-blocks";

const reports = await api.listReports();

const report = await api.createReport({
  title: "My Report",
});
```

The frontend must retain full compile-time type safety, including method names, parameters, and return types.

**The library must not implement a separate HTTP server, Lambda function, API Gateway, database system, or frontend RPC client.**

AWS Blocks must remain responsible for infrastructure, its existing JSON-RPC transport, local development, deployment, resource registration, and the generated frontend integration.

NestJS must be responsible for application architecture, dependency injection, controllers, services, and the supported execution pipeline.

The integration must be automatic, requiring no manually maintained mapping between individual NestJS controllers and AWS Blocks handlers.

---

# Part I — Product requirements and developer experience

## 1. Core philosophy

The library is an RPC-native integration.

NestJS normally provides HTTP routing using decorators such as:

- `@Get()`
- `@Post()`
- `@Put()`
- `@Delete()`
- `@Patch()`

AWS Blocks `ApiNamespace`, however, exposes callable methods through JSON-RPC.

Therefore, **do not attempt to convert HTTP routes into RPC methods as the main design**.

Instead, introduce an RPC method decorator:

```ts
@RpcMethod()
```

Developers continue using normal NestJS controllers, modules, services, and dependency injection, but mark the methods they want exposed through AWS Blocks using `@RpcMethod()`.

A developer should not need to know how AWS Blocks handles JSON-RPC requests or how NestJS controllers are discovered internally.

The library should hide those implementation details behind a small, intuitive API.

## 2. Desired controller experience

The application developer writes:

```ts
import { Controller, UseGuards } from "@nestjs/common";

import { RpcMethod } from "nestjs-aws-blocks";

@Controller("reports")
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @RpcMethod()
  async listReports() {
    return this.reportsService.findAll();
  }

  @RpcMethod()
  async getReport(id: string) {
    return this.reportsService.findById(id);
  }

  @RpcMethod()
  @UseGuards(AuthGuard, AdminGuard)
  async createReport(input: CreateReportDto) {
    return this.reportsService.create(input);
  }

  @RpcMethod()
  @UseGuards(AuthGuard)
  async listMyReports() {
    return this.reportsService.findForCurrentUser();
  }
}
```

All of these methods should be exposed automatically.

The frontend should use:

```ts
import { api } from "aws-blocks";

await api.listReports();

await api.getReport("123");

await api.createReport({
  title: "My first report",
});

await api.listMyReports();
```

The TypeScript compiler must reject invalid calls:

```ts
// @ts-expect-error - Method doesn't exist
await api.unknownMethod();

// @ts-expect-error - Incorrect input
await api.createReport({ wrongProperty: true });

// @ts-expect-error - Missing argument
await api.getReport();
```

Requirements:

1. No manual controller registration.
2. No manual RPC handler mapping.
3. No manually maintained frontend interfaces.
4. Automatic controller and method discovery.
5. Correct NestJS dependency injection.
6. Full compatibility with the existing `ApiNamespace`.
7. Type-safe frontend calls.
8. Proper RPC lifecycle execution.

## 3. Method naming convention

By default, each `@RpcMethod()` maps to the corresponding method name.

For example:

```ts
@Controller("reports")
export class ReportsController {
  @RpcMethod()
  listReports() {}

  @RpcMethod()
  createReport() {}
}
```

Produces:

```ts
api.listReports();
api.createReport();
```

The string passed to `@Controller('reports')` is organizational metadata and must not automatically become an HTTP route.

An explicit name override must also be supported:

```ts
@RpcMethod('publishReport')
async publish() {}
```

Produces:

```ts
api.publishReport();
```

All method names in an `ApiNamespace` are flat.

Two different controllers exposing the same RPC method name must cause a generation error.

For example:

```text
Duplicate RPC method: "listReports"

ReportsController.listReports
AnalyticsController.listReports
```

Include file paths and line numbers in diagnostics.

Do not silently rename methods or select one implementation.

## 4. Only explicitly decorated methods are public

A controller may have internal methods:

```ts
@Controller("reports")
export class ReportsController {
  @RpcMethod()
  async listReports() {}

  async calculateInternalScore() {}
}
```

Only `listReports()` should be accessible through the API.

The library must never expose:

- Undecorated methods.
- Constructor methods.
- NestJS lifecycle hooks.
- Object prototype methods.
- Private helper methods.
- Internal framework methods.
- Services or providers merely because they are injectable.

Exposure through `@RpcMethod()` must be explicit.

Note that exposure does not automatically mean authorization. By default, AWS Blocks RPC methods are publicly callable unless guarded.

---

# Part II — Desired application integration

## 5. AWS Blocks integration

The primary API should preserve an explicit `ApiNamespace` constructor.

The desired application setup is:

```ts
// aws-blocks/index.ts

import { Scope, ApiNamespace } from "@aws-blocks/blocks";

import { createNestHandlers } from "nestjs-aws-blocks";

import { rpcManifest } from "../src/generated/nest-blocks.js";

import { createResources } from "./resources.js";

const scope = new Scope("startup-on");

const resources = createResources(scope);

export const api = new ApiNamespace(
  scope,
  "api",
  createNestHandlers({
    manifest: rpcManifest,

    module: async () => {
      const { AppModule } = await import("../src/app.module.js");

      return AppModule.register(resources);
    },
  }),
);
```

This is a proposed public API that must be implemented and validated against the installed AWS Blocks version.

The generated manifest and handler registry must preserve the correct TypeScript types.

The lazy module factory ensures that constructing the `ApiNamespace` does not bootstrap the NestJS application.

The `module` option should accept an appropriate synchronous or asynchronous module factory, with a well-defined TypeScript contract.

A convenient shorthand may also be supported:

```ts
createNestHandlers({
  module: () => AppModule.register(resources),
  manifest: rpcManifest,
});
```

Use the lazy-import approach when necessary to avoid synthesis-time evaluation of server-only code.

### Optional convenience function

If technically feasible, also support:

```ts
export const api = createNestApiNamespace(scope, "api", {
  manifest: rpcManifest,
  module: () => AppModule.register(resources),
});
```

However, **the explicit `new ApiNamespace(...)` integration is the first priority**.

Only publish the convenience function if it demonstrably preserves:

- AWS Blocks type inference.
- Namespace discovery.
- Conditional exports.
- CDK synthesis.
- OpenRPC specification generation.
- Local and deployed execution.

Do not implement an attractive shorthand at the expense of compatibility.

## 6. Full NestJS application

The application should use ordinary modules:

```ts
@Module({
  imports: [ReportsModule, ArticlesModule, BillingModule],
})
export class AppModule {
  static register(resources: AppResources): DynamicModule {
    return {
      module: AppModule,
      imports: [BlocksResourcesModule.register(resources)],
    };
  }
}
```

And feature modules:

```ts
@Module({
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
```

Do not require:

```ts
createNestHandlers({
  controllers: [ReportsController, ArticlesController],
});
```

This would defeat automatic discovery.

The root module should be sufficient, alongside any generated metadata required for static typing.

---

# Part III — Research and feasibility

## 7. Inspect the actual AWS Blocks implementation first

Before implementing the adapter, study the installed AWS Blocks package and the upstream repository.

Primary sources:

- https://github.com/aws-devtools-labs/aws-blocks
- https://github.com/aws-devtools-labs/aws-blocks/blob/main/packages/core/src/api.ts
- https://github.com/aws-devtools-labs/aws-blocks/blob/main/packages/core/README.md
- https://github.com/aws-devtools-labs/aws-blocks/blob/main/packages/blocks/README.md
- https://github.com/aws-devtools-labs/aws-blocks/blob/main/AGENTS.md

Focus specifically on:

1. `ApiNamespace`.
2. `ApiHandler<T>`.
3. `AsyncAPI<T>`.
4. `API_NAMESPACE_MARKER`.
5. Namespace discovery.
6. Runtime handler invocation.
7. Conditional package exports.
8. CDK synthesis.
9. Frontend type inference.
10. JSON-RPC serialization.
11. API specification generation.
12. Resource initialization.
13. Lambda packaging and bundling.

At the time of this specification, the AWS Blocks source uses an API contract approximately like:

```ts
export type ApiHandler<T extends Record<string, (...args: any[]) => any>> = (
  context: BlocksContext,
) => T;
```

And:

```ts
type AsyncAPI<T> = {
  [K in keyof T]: T[K] extends (...args: infer Args) => infer R
    ? (...args: Args) => Promise<Awaited<R>>
    : never;
};
```

The `ApiNamespace` constructor returns a marked handler factory.

Verify the exact installed implementation before relying on these details.

The primary architectural opportunity is to generate a correctly typed handler factory that can be passed directly to the existing `ApiNamespace`.

Avoid creating or replacing the transport.

## 8. Inspect NestJS internals

Research the actual supported NestJS APIs for:

- `NestFactory.createApplicationContext()`
- `DiscoveryService`
- `DiscoveryModule`
- `MetadataScanner`
- `ModuleRef`
- `ContextIdFactory`
- `Reflector`
- `ExecutionContext`
- `ArgumentsHost`
- `CanActivate`
- `PipeTransform`
- `NestInterceptor`
- `ExceptionFilter`
- `APP_GUARD`
- `APP_PIPE`
- `APP_INTERCEPTOR`
- `APP_FILTER`

Official sources:

- https://docs.nestjs.com/fundamentals/discovery-service
- https://docs.nestjs.com/fundamentals/dynamic-modules
- https://docs.nestjs.com/fundamentals/module-ref
- https://docs.nestjs.com/fundamentals/execution-context
- https://docs.nestjs.com/fundamentals/injection-scopes
- https://docs.nestjs.com/guards
- https://docs.nestjs.com/pipes
- https://docs.nestjs.com/interceptors
- https://docs.nestjs.com/exception-filters

Important: creating a NestJS application context does not automatically install an HTTP routing pipeline.

The adapter must explicitly implement the supported RPC pipeline or reuse stable NestJS APIs that provide equivalent behavior.

Do not claim arbitrary HTTP-framework compatibility merely because controller decorators can be discovered.

## 9. Mandatory feasibility gate

Before building the full library, create a minimal working integration proving:

1. A generated handler registry can be passed to `ApiNamespace`.
2. The namespace is discovered by AWS Blocks.
3. A generated method can be called through the real local JSON-RPC transport.
4. Frontend TypeScript inference works through `import { api } from 'aws-blocks'`.
5. The registry can be created without initializing NestJS.
6. A real NestJS application context can be initialized on the first request.
7. A discovered controller can execute through the handler.
8. AWS Blocks resources retain their local mock behavior.
9. CDK synthesis can process the application.
10. API specification generation can process the generated API.

Write these as automated tests or reproducible fixtures.

Do not proceed with complex interceptors, validation, or publishing infrastructure until the central integration works.

If any aspect fails, identify the exact compatibility issue and solve it while retaining the existing AWS Blocks `ApiNamespace` model.

---

# Part IV — Repository setup

## 10. Repository name and tooling

Create:

**GitHub repository name:** `nestjs-aws-blocks`

**npm package name:** `nestjs-aws-blocks`

**License:** MIT

**Description:**

"Use NestJS controllers, dependency injection, and RPC decorators with AWS Blocks ApiNamespace while preserving end-to-end TypeScript type safety."

Prefer the open-source TypeScript library template:

https://github.com/antfu/starter-ts

This template already provides a useful starting point for TypeScript library tooling.

Use or adapt:

- TypeScript with strict mode.
- pnpm.
- tsdown.
- Vitest.
- ESLint.
- GitHub Actions.
- Type declaration generation.
- npm package validation.
- npm Trusted Publishing.

Use Node.js 22+ as the baseline, and test on additional supported active versions.

Use the current stable NestJS version compatible with the tested adapter, initially targeting NestJS 11.

Support the latest verified compatible AWS Blocks version, rather than assuming all versions work.

Check the actual versions during implementation and document the compatibility matrix.

## 11. Suggested repository structure

```text
nestjs-aws-blocks/
├── .github/
│   ├── workflows/
│   │   ├── ci.yml
│   │   └── release.yml
│   ├── ISSUE_TEMPLATE/
│   └── pull_request_template.md
│
├── src/
│   ├── index.ts
│   ├── config.ts
│   │
│   ├── decorators/
│   │   ├── rpc-method.decorator.ts
│   │   ├── rpc-context.decorator.ts
│   │   └── public-rpc.decorator.ts
│   │
│   ├── adapter/
│   │   ├── create-nest-handlers.ts
│   │   ├── create-nest-api-namespace.ts
│   │   └── handler-registry.ts
│   │
│   ├── runtime/
│   │   ├── application-manager.ts
│   │   ├── controller-resolver.ts
│   │   ├── rpc-executor.ts
│   │   ├── rpc-execution-context.ts
│   │   ├── argument-resolver.ts
│   │   ├── guard-executor.ts
│   │   ├── pipe-executor.ts
│   │   ├── interceptor-executor.ts
│   │   ├── exception-handler.ts
│   │   └── request-context.ts
│   │
│   ├── discovery/
│   │   ├── runtime-discovery.ts
│   │   ├── method-metadata.ts
│   │   └── manifest-validator.ts
│   │
│   ├── generator/
│   │   ├── project-loader.ts
│   │   ├── module-graph.ts
│   │   ├── controller-analyzer.ts
│   │   ├── method-analyzer.ts
│   │   ├── type-generator.ts
│   │   ├── manifest-generator.ts
│   │   └── diagnostics.ts
│   │
│   ├── cli/
│   │   └── index.ts
│   │
│   └── types/
│       ├── rpc-types.ts
│       └── configuration.ts
│
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── types/
│   ├── packaging/
│   └── fixtures/
│
├── examples/
│   └── fullstack/
│       ├── aws-blocks/
│       ├── src/
│       ├── package.json
│       └── README.md
│
├── docs/
│   ├── architecture.md
│   ├── getting-started.md
│   ├── controllers.md
│   ├── dependency-injection.md
│   ├── guards.md
│   ├── pipes-and-interceptors.md
│   ├── code-generation.md
│   ├── resource-injection.md
│   ├── deployment.md
│   ├── troubleshooting.md
│   └── limitations.md
│
├── AGENTS.md
├── README.md
├── CONTRIBUTING.md
├── SECURITY.md
├── CHANGELOG.md
├── LICENSE
├── package.json
├── pnpm-lock.yaml
├── tsconfig.json
├── tsdown.config.ts
└── vitest.config.ts
```

This layout is indicative.

Avoid introducing unnecessary files or abstractions.

The repository should remain easy for other maintainers to understand.

---

# Part V — RPC decorators

## 12. Implement `@RpcMethod()`

Provide:

```ts
@RpcMethod()
```

And:

```ts
@RpcMethod('customName')
```

Prefer a typed options form that can evolve:

```ts
@RpcMethod({
  name: 'customName',
})
```

The decorator should:

- Attach RPC exposure metadata.
- Store the optional RPC name.
- Work with ordinary NestJS controllers.
- Support both instance methods and inherited methods where safe.
- Avoid executing application code.
- Not register infrastructure.
- Not instantiate services.

Define a stable internal metadata key, preferably using a symbol or appropriately namespaced constant.

Support standard NestJS/TypeScript legacy decorators.

Configure and document:

```json
{
  "compilerOptions": {
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true
  }
}
```

Do not assume the newer standard TypeScript decorators have identical runtime semantics.

## 13. `@RpcContext()` parameter decorator

Provide:

```ts
@RpcContext()
```

Example:

```ts
@RpcMethod()
async getCurrentUser(
  @RpcContext() context: BlocksContext,
) {
  return this.auth.requireAuth(context);
}
```

The frontend must see:

```ts
await api.getCurrentUser();
```

Not:

```ts
await api.getCurrentUser(context);
```

The generated method signature must remove server-injected parameters while preserving the original order of client-provided arguments.

For example:

```ts
@RpcMethod()
async updateReport(
  id: string,
  @RpcContext() context: BlocksContext,
  input: UpdateReportDto,
) {}
```

Must become:

```ts
api.updateReport(id, input);
```

At runtime, the adapter reconstructs the controller argument list:

```ts
[id, context, input];
```

Implement strict consistency between the code generator and runtime argument resolver.

Require parameter decorators and generated metadata to identify injection positions.

Do not infer server-only parameters merely from their TypeScript type names.

## 14. RPC argument model

AWS Blocks uses JSON-RPC positional arguments.

Therefore, support a simple model:

```ts
@RpcMethod()
async calculate(
  first: number,
  second: number,
) {
  return first + second;
}
```

Frontend:

```ts
await api.calculate(2, 3);
```

Also support DTO inputs:

```ts
@RpcMethod()
async createReport(input: CreateReportDto) {}
```

Frontend:

```ts
await api.createReport({
  title: "Example",
});
```

No `@Body()`, `@Param()`, or `@Query()` decorators are necessary.

Do not treat RPC method parameters as HTTP request elements.

Support optional arguments only when their ordering and JSON-RPC serialization are unambiguous.

Reject or document unsupported patterns such as ambiguous overloads, rest parameters, unsupported generic method signatures, or non-serializable arguments.

---

# Part VI — Automatic discovery

## 15. Automatic build-time controller discovery

The library must automatically inspect the root NestJS application module and discover controllers throughout imported modules.

For example:

```ts
@Module({
  imports: [ReportsModule, ArticlesModule, BillingModule],
})
export class AppModule {}
```

The generator should find all applicable controllers without requiring their names to be supplied manually.

Use the TypeScript Compiler API or ts-morph.

Research which approach offers the best support for:

- Decorators.
- Compiler type inference.
- TypeScript project references.
- Path aliases.
- Re-exports.
- Imported modules.
- Nested module graphs.
- Method signatures.
- Source diagnostics.

The generator must analyze source files statically by default.

Do not execute arbitrary application code during build-time discovery.

That is particularly important because imported application code may initialize databases, credentials, file operations, or AWS Blocks infrastructure.

## 16. NestJS module graph analysis

Support normal statically declared modules:

```ts
@Module({
  imports: [ReportsModule],
})
export class AppModule {}
```

Follow imports recursively.

Discover controllers declared in each module:

```ts
@Module({
  controllers: [ReportsController],
})
export class ReportsModule {}
```

Support:

- Nested modules.
- Shared modules.
- Re-exported modules.
- Imported controller classes.
- Aliased imports.
- Common barrel exports.
- Statically analyzable array spreads.
- Circular module graphs where resolvable.

Use canonical module identities to prevent repeated traversal.

Do not create duplicate RPC methods merely because a shared module appears through multiple import paths.

### Dynamic modules

Dynamic modules require special care.

For example:

```ts
AppModule.register(resources);
```

May return a different module definition depending on its arguments.

The code generator should analyze the statically declared module graph wherever possible.

At runtime, verify the generated manifest against the real initialized NestJS module graph.

If a controller is registered only through an arbitrary runtime condition and cannot be discovered statically, fail with a useful diagnostic.

Do not silently omit dynamically registered controllers.

An explicit, opt-in metadata resolver may be introduced for unusual module graphs, but do not make manual per-controller registration the default.

## 17. Runtime controller discovery

After the NestJS application context is initialized, discover actual controller providers using the appropriate NestJS APIs.

Investigate `DiscoveryService` and `MetadataScanner`.

Do not use only:

```ts
Object.keys(controller);
```

because class methods usually reside on the prototype.

Validate that each generated manifest entry corresponds to an actual runtime controller method with valid RPC metadata.

Store sufficient identity information to resolve controllers correctly, including when identical controller classes appear in multiple module contexts.

Do not rely solely on class names, which can be duplicated or changed by minification.

Resolve controller instances through NestJS dependency injection.

Do not instantiate them manually.

---

# Part VII — Type-safe code generation

## 18. Why generation is necessary

Runtime reflection alone cannot give TypeScript a precise list of RPC methods.

Consider:

```ts
function createNestHandlers() {
  return {
    [dynamicMethodName]: handler,
  };
}
```

This cannot reliably produce the full literal method names and argument signatures that AWS Blocks expects for frontend inference.

Therefore, the library must implement a build-time generator.

This is not optional.

## 19. Generator CLI

Provide a binary named:

```bash
nestjs-aws-blocks
```

Support commands:

```bash
nestjs-aws-blocks generate
nestjs-aws-blocks check
nestjs-aws-blocks watch
```

Behavior:

**generate**

- Loads project configuration.
- Analyzes the NestJS module graph.
- Discovers RPC methods.
- Generates type-safe RPC definitions.
- Generates the runtime manifest.
- Reports errors.
- Writes files deterministically.

**check**

- Analyzes the current project.
- Verifies the generated output is up to date.
- Exits nonzero if generation is needed.
- Never modifies files.

**watch**

- Watches relevant controller and module files.
- Regenerates output when necessary.
- Handles file deletions and renames.
- Avoids overlapping generation processes.
- Reports errors immediately.

Provide help text and useful exit codes.

## 20. Generator configuration

Support:

```ts
// nestjs-blocks.config.ts

import { defineConfig } from "nestjs-aws-blocks/config";

export default defineConfig({
  rootModule: "./src/app.module.ts#AppModule",

  tsconfig: "./tsconfig.json",

  output: "./src/generated/nest-blocks.ts",
});
```

The `rootModule` reference identifies a source file and exported class.

The generator should resolve it using TypeScript, not by bootstrapping the application.

Consider supporting configuration through `package.json` if useful, but do not unnecessarily multiply configuration formats.

## 21. Generated types and runtime manifest

An example generated contract could resemble:

```ts
// AUTO-GENERATED - DO NOT EDIT

import type { ReportsController } from "../reports/reports.controller.js";

import type { ArticlesController } from "../articles/articles.controller.js";

export type GeneratedRpcHandlers = {
  listReports: ReportsController["listReports"];

  getReport: ReportsController["getReport"];

  createReport: ReportsController["createReport"];

  listArticles: ArticlesController["listArticles"];
};
```

This demonstrates the intended type relationship, but the actual generator must also remove server-only parameters such as `@RpcContext()`.

The generated manifest should contain identifiers sufficient for runtime resolution.

For example, it may contain:

```ts
export const rpcManifest = {
  version: 1,
  methods: {
    listReports: {
      controllerId: "...",
      methodName: "listReports",
      parameters: [],
    },
  },
} as const;
```

Do not use unstable controller IDs based only on source line numbers or constructor names.

The manifest must also carry or be associated with the generated TypeScript contract.

It must be possible to pass that manifest to `createNestHandlers()` and preserve precise method signatures.

A plain untyped `Record<string, Function>` is not acceptable as the public-facing result.

## 22. Type transformation

Implement appropriate compile-time transformation to remove injected parameters.

Preserve:

- Required arguments.
- Optional arguments.
- Tuples where supported.
- Literal types.
- Union types.
- Promise return types.
- Inferred return types.
- DTO structural types.
- Nested objects.
- Nullable values.

Handle or explicitly reject:

- Generic controller methods.
- Overloaded controller methods.
- Unbounded rest parameters.
- Non-serializable public types.
- Unresolved imported types.
- Function-valued arguments.
- Types that depend on server-only SDK internals.

If the generator cannot describe a method safely, produce an actionable error instead of generating `any`.

Avoid duplicating DTO definitions.

Prefer referring to the original TypeScript types through type-only imports.

## 23. Generated output stability

Requirements:

- Deterministic output.
- Stable ordering.
- No timestamps that change every generation.
- Consistent formatting.
- Atomic file writes.
- Idempotent generation.
- Versioned manifest schema.
- Proper path resolution.
- Clear compiler diagnostics.
- No unnecessary rewrites.
- Generated file excluded from manual editing.

Running generation twice without source changes must produce identical output.

## 24. Preserve AWS Blocks client typing

Verify a real consuming frontend can call:

```ts
import { api } from "aws-blocks";
```

The generated factory must preserve the correct generic type through:

```ts
new ApiNamespace(scope, "api", generatedHandlerFactory);
```

Test all of the following:

```ts
const reports = await api.listReports();

const report = await api.getReport("123");

const created = await api.createReport({
  title: "Example",
});
```

Use compile-time assertions to verify each return type.

Do not create a parallel client such as:

```ts
import { nestApi } from "nestjs-aws-blocks/client";
```

That would miss the goal.

### Browser bundle safety

Verify that the frontend does not bundle:

- NestJS runtime.
- Controller implementations.
- AWS SDK clients.
- CDK packages.
- Server-only resource constructors.

Generated runtime metadata and generated type declarations must be arranged to work correctly with AWS Blocks' existing conditional exports and frontend aliasing.

A type-only controller reference is acceptable where supported.

A runtime import that unexpectedly pulls all NestJS controllers into the frontend is not.

## 25. OpenRPC generation compatibility

Investigate how the installed AWS Blocks specification generator discovers methods and extracts their types.

Use the actual supported generator rather than inventing a replacement.

Test that it sees the generated NestJS-backed API methods.

If it relies on static AST patterns, account for that in the generation design.

Do not assume correct TypeScript autocomplete guarantees correct specification generation.

If necessary, generate source code that retains an ordinary, statically discoverable `ApiNamespace` definition.

Do not solve the problem by implementing a second, independent OpenRPC specification that disagrees with AWS Blocks.

The existing AWS Blocks generator should remain the source of truth wherever possible.

---

# Part VIII — Inject AWS Blocks resources into NestJS

## 26. Resource declaration

The developer must continue creating resources normally:

```ts
// aws-blocks/resources.ts

import { Scope, DistributedTable } from "@aws-blocks/blocks";

import { reportSchema } from "../src/models/report.js";

export function createResources(scope: Scope) {
  return {
    reportsTable: new DistributedTable(scope, "reports", {
      schema: reportSchema,
      key: {
        partitionKey: "id",
      },
    }),
  };
}

export type AppResources = ReturnType<typeof createResources>;
```

The exact constructor configuration and table operations must be verified against the installed AWS Blocks version.

The main requirement is preserving the actual Blocks resource object and its inferred TypeScript type.

Do not substitute it with an AWS SDK client.

Do not introduce a separate database access layer unless the application developer explicitly wants one.

## 27. Resource injection tokens

The developer should be able to register resources through NestJS providers.

Example:

```ts
export const REPORTS_TABLE = Symbol("REPORTS_TABLE");
```

Provide a dynamic module:

```ts
@Global()
@Module({})
export class BlocksResourcesModule {
  static register(resources: AppResources): DynamicModule {
    return {
      module: BlocksResourcesModule,
      global: true,

      providers: [
        {
          provide: REPORTS_TABLE,
          useValue: resources.reportsTable,
        },
      ],

      exports: [REPORTS_TABLE],
    };
  }
}
```

The example uses standard NestJS dynamic module capabilities.

The library should work with this approach without requiring a special table wrapper.

Investigate offering optional helpers for registering resource maps as providers.

Such helpers should remain optional and must not hide the original Blocks resource types.

Avoid forcing all resources to be global providers.

## 28. Resource consumption

A service should work like:

```ts
@Injectable()
export class ReportsService {
  constructor(
    @Inject(REPORTS_TABLE)
    private readonly reportsTable: AppResources["reportsTable"],
  ) {}

  async findById(id: string) {
    return this.reportsTable.get({ id });
  }
}
```

Benefits that must be preserved:

- AWS Blocks mock implementations locally.
- AWS Blocks runtime implementations in Lambda.
- Existing infrastructure synthesis.
- Resource identity and configuration.
- Resource type inference.
- Existing AWS Blocks permissions and deployment behavior.

Test resource operations through a real local Blocks resource.

Do not merely mock the table in the primary integration test.

Also verify behavior under AWS runtime and CDK conditions.

## 29. Resource lifecycle and synthesis

Resource construction occurs as part of the ordinary AWS Blocks application definition.

NestJS initialization must not cause duplicate resource construction.

Avoid importing the AWS Blocks entry point back into application modules at runtime, as this can create circular imports and infrastructure side effects.

Prefer a shared resource type declaration and dependency injection tokens.

Verify that resource provider factories are not invoked unexpectedly during CDK synthesis.

A dynamic module factory should normally describe providers without executing application services.

---

# Part IX — NestJS initialization and lifecycle

## 30. Lazy application initialization

The `ApiNamespace` handler registry must be available synchronously.

However, NestJS should initialize only when an RPC method is executed.

Conceptually:

```ts
const handlers = createNestHandlers({
  manifest,
  module: moduleFactory,
});
```

Should register callable handlers immediately.

Internally, invoking one of those handlers should initialize or reuse the NestJS application context.

Use:

```ts
NestFactory.createApplicationContext(...)
```

Do not call:

```ts
app.listen(...)
```

Do not create an Express or Fastify HTTP adapter unless you establish that a specific feature genuinely needs it, and even then do not expose another server.

## 31. Initialization caching

Implement promise caching.

The design must handle concurrent requests:

```text
Request A ─┐
           ├── one NestJS initialization
Request B ─┘
```

Requirements:

- One application context per adapter instance.
- Concurrent initialization sharing.
- No duplicate module lifecycle execution.
- Failed initialization is logged and surfaced.
- Retry or failure handling has a documented policy.
- No unhandled promise rejections.
- No request data stored in global singleton variables.
- No interference between multiple independent adapters.
- Proper cleanup during test shutdown.

Implement an internal application manager rather than duplicating initialization logic across handlers.

## 32. CDK synthesis behavior

During synthesis:

- Register resources.
- Register the namespace.
- Expose static handler metadata.
- Do not initialize NestJS.
- Do not execute controller methods.
- Do not invoke database methods.
- Do not execute `onModuleInit`.
- Do not start background jobs.

During runtime:

- Receive a Blocks RPC invocation.
- Locate the method in the generated registry.
- Initialize NestJS if needed.
- Resolve the controller.
- Execute the RPC pipeline.
- Return the result.

Test the distinction explicitly.

---

# Part X — RPC execution pipeline

## 33. Controller execution

The adapter must dispatch methods through NestJS-resolved instances.

Do not execute:

```ts
new ReportsController(...)
```

And do not use a hardcoded controller switch statement.

Use the generated manifest to select the intended controller provider and method.

Resolve providers through NestJS.

Call the controller method with its correct `this` binding.

Support asynchronous results.

Support observables only if they can be safely resolved using the established NestJS/RxJS conventions.

Validate runtime discovery against generated metadata before serving RPC methods.

## 34. RPC execution context

Implement a coherent RPC execution context compatible with NestJS `ExecutionContext`.

It should provide:

- The controller class.
- The controller handler.
- The RPC method name.
- The supplied RPC arguments.
- The underlying `BlocksContext`.
- Request-scoped metadata.

`getType()` should correctly indicate RPC execution.

`getClass()` should return the controller class.

`getHandler()` should return the decorated controller method.

Define `switchToRpc()` semantics that are consistent with the context passed to guards and interceptors.

Do not pretend RPC requests are Express HTTP requests.

Expose a helper such as:

```ts
getBlocksContext(executionContext);
```

This should return the original AWS Blocks `BlocksContext`.

Document which standard NestJS HTTP-oriented guards and decorators are incompatible.

## 35. Guard execution

Support:

```ts
@UseGuards(AuthGuard)
```

Support multiple guards:

```ts
@UseGuards(
  AuthGuard,
  AdminGuard,
  SubscriptionGuard,
)
```

Support controller-level guards:

```ts
@Controller("reports")
@UseGuards(AuthGuard)
export class ReportsController {}
```

Guard behavior must include:

- Correct discovery from metadata.
- Correct class/controller/method precedence.
- Correct execution order.
- Dependency injection.
- Async guards.
- Observable guards.
- Short-circuiting upon denial.
- Error propagation.
- Correct execution context.
- Request-scoped guard instances.

Investigate `APP_GUARD` global registration.

Do not silently ignore global guards.

If the chosen architecture cannot support a NestJS global enhancer, report the limitation clearly or reject unsupported registrations.

The method body must never execute after a failed guard.

## 36. AWS Blocks authentication guards

Provide an example using a real AWS Blocks auth resource.

For example:

```ts
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(AUTH_RESOURCE)
    private readonly auth: AuthResource,
  ) {}

  async canActivate(context: ExecutionContext) {
    const blocksContext = getBlocksContext(context);

    await this.auth.requireAuth(blocksContext);

    return true;
  }
}
```

The type names and auth methods must match the installed AWS Blocks implementation.

Provide examples for authentication and role checks, including:

```ts
@UseGuards(AuthGuard, AdminGuard)
```

The original Blocks context must be used so that auth resources can access the request and update response headers or cookies where supported.

Do not duplicate AWS Blocks' authentication system.

### Secure-by-default option

Consider supporting a strict configuration mode:

```ts
createNestHandlers({
  manifest,
  module,
  requireExplicitAccess: true,
});
```

In strict mode, each `@RpcMethod()` must have either:

- An accepted authentication/authorization policy.
- An explicit `@PublicRpc()` marker.

This mode should be implemented only if policy detection can be made correct and understandable.

It must not falsely claim that the mere presence of any guard guarantees authentication.

Document that AWS Blocks methods are public unless properly protected.

## 37. Pipes and validation

Support RPC-compatible NestJS pipes.

Example:

```ts
@RpcMethod()
@UsePipes(new ValidationPipe({
  transform: true,
  whitelist: true,
}))
async createReport(input: CreateReportDto) {
  return this.reportsService.create(input);
}
```

The adapter should support:

- Method-level pipes.
- Parameter transformation.
- Validation errors.
- Async pipes.
- DTO validation.
- Supported global pipes.
- Correct order of execution.

A DTO sent over JSON-RPC arrives as JSON data.

Do not assume it is already an instance of its TypeScript class.

When using `class-validator` and `class-transformer`, transform and validate appropriately.

If metadata is insufficient for validation, document the required DTO class and compiler settings.

Do not promise runtime validation of interfaces, as TypeScript interfaces do not exist at runtime.

## 38. Interceptors

Support standard RPC-compatible NestJS interceptors.

Example:

```ts
@RpcMethod()
@UseInterceptors(LoggingInterceptor)
async listReports() {
  return this.reportsService.findAll();
}
```

Requirements:

- Correct interceptor ordering.
- Dependency-injected interceptors.
- Async execution.
- Observable handling.
- Result transformation.
- Error interception.
- Controller-level interceptors.
- Method-level interceptors.
- Supported global interceptors.

Implement the proper `CallHandler` contract.

Do not merely execute the interceptor's method without composing its observable pipeline.

## 39. Exception handling

Preserve AWS Blocks' normal JSON-RPC error behavior.

Investigate:

- AWS Blocks `ApiError`.
- NestJS `HttpException`.
- NestJS `BadRequestException`.
- NestJS `UnauthorizedException`.
- NestJS `ForbiddenException`.
- NestJS `NotFoundException`.
- Application-defined exceptions.

Define predictable mappings.

A NestJS authorization failure should become an appropriate Blocks RPC error.

Do not assume JSON-RPC errors use ordinary per-method HTTP status codes.

AWS Blocks may return transport HTTP 200 with an RPC error in the response body.

Preserve framework-defined RPC errors where appropriate.

Avoid exposing internal stack traces or sensitive implementation details.

Investigate `@UseFilters()` and global exception filters.

Support them where a correct RPC execution context can be provided.

Do not silently ignore them.

## 40. Framework execution order

Follow the documented NestJS behavior as closely as practical:

```text
RPC invocation
    │
    ▼
Resolve request context
    │
    ▼
Resolve controller/provider scope
    │
    ▼
Guards
    │
    ▼
Interceptors (before)
    │
    ▼
Pipes and argument transformation
    │
    ▼
Controller method
    │
    ▼
Interceptors (after)
    │
    ▼
Response / error conversion
```

Exception filters apply to appropriate failures.

Verify actual NestJS ordering and test it.

Do not silently modify standard NestJS enhancer precedence.

---

# Part XI — Provider scopes and concurrency

## 41. Dependency injection scopes

Support the normal NestJS provider model:

- Singleton providers.
- Transient providers.
- Request-scoped providers.

Request scoping requires particular attention because this application does not use the NestJS HTTP server.

Investigate:

```ts
ContextIdFactory.create();
```

And:

```ts
ModuleRef.resolve(...)
```

Use the appropriate request-context registration mechanisms.

A request-scoped service must receive a unique context for each RPC invocation.

A singleton service must not accidentally retain one user's authentication context and expose it to another user.

Support dependency scope bubbling where NestJS requires it.

Correctly handle request-scoped controllers.

## 42. Request context injection

Provide a documented way for request-scoped providers to access the underlying Blocks context.

Consider an explicit injection token:

```ts
BLOCKS_RPC_CONTEXT;
```

Example:

```ts
@Injectable({
  scope: Scope.REQUEST,
})
export class CurrentUserService {
  constructor(
    @Inject(BLOCKS_RPC_CONTEXT)
    private readonly context: BlocksContext,
  ) {}
}
```

Use the actual NestJS request scope machinery to register the context.

Do not store the current context in a module-global variable.

Avoid using `AsyncLocalStorage` unless necessary, and document it clearly if introduced.

Test concurrent requests with different users.

## 43. Multiple adapters

The library should not use one global application singleton for all configurations.

For example, two separate handler factories may use different:

- Root modules.
- Resources.
- RPC manifests.
- Namespace configurations.
- Testing contexts.

Their application instances and cached controllers must remain isolated.

Support multiple API namespaces at the AWS Blocks level when feasible, without changing the single-namespace default developer experience.

---

# Part XII — Serialization and return values

## 44. JSON-RPC compatibility

AWS Blocks controls the RPC transport.

The adapter must preserve the established serialization behavior.

Support ordinary JSON-compatible data:

- Strings.
- Numbers.
- Booleans.
- Null.
- Arrays.
- Plain objects.
- Nested DTO values.

Investigate and document:

- Undefined values.
- Dates.
- BigInt.
- Circular references.
- Classes with custom serialization.
- Observable return values.
- Promise return values.
- Void methods.

Do not introduce incompatible or unexpected serialization.

AWS Blocks may support special transferable values through its own mechanisms.

Preserve that capability rather than converting every result to JSON prematurely.

Do not serialize NestJS application contexts or resource instances into client responses.

## 45. Safe public API contracts

Generated RPC methods should have client-safe signatures.

Avoid leaking:

- AWS SDK client types.
- CDK constructs.
- Database connection objects.
- Internal NestJS application types.
- Server-only contexts.
- Secret values.

Warn or fail when an RPC signature is clearly incompatible with the transport.

---

# Part XIII — Developer workflow

## 46. Development commands

The consuming application should have a straightforward workflow.

Example scripts:

```json
{
  "scripts": {
    "rpc:generate": "nestjs-aws-blocks generate",
    "rpc:check": "nestjs-aws-blocks check",
    "rpc:watch": "nestjs-aws-blocks watch"
  }
}
```

Provide reliable integration with the consuming AWS Blocks application's existing `dev`, `build`, `sandbox`, and deployment commands.

Ensure generation runs before TypeScript needs to resolve the generated manifest.

Watch mode should run during development, either through documented concurrent processes or an appropriate integration.

Do not require developers to manually register or regenerate each new controller method.

## 47. Error diagnostics

Provide helpful errors for:

- Root module not found.
- Controller not exported.
- Invalid `@RpcMethod()` use.
- Duplicate RPC method names.
- Unsupported method signature.
- Unresolvable TypeScript type.
- Invalid generator configuration.
- Dynamic module that cannot be analyzed.
- Missing generated file.
- Stale generated file.
- Manifest/runtime mismatch.
- Missing dependency injection provider.
- Controller resolution failure.
- NestJS bootstrap failure.
- Unsupported guard or pipe usage.

Messages should identify affected files, classes, and methods wherever possible.

Avoid vague errors such as:

```text
Cannot read properties of undefined
```

When a meaningful adapter-specific diagnostic is available.

---

# Part XIV — Example application

## 48. Full example

Provide a complete example application using an official AWS Blocks starter.

Include:

```text
examples/fullstack/
├── aws-blocks/
│   ├── index.ts
│   └── resources.ts
│
├── src/
│   ├── app.module.ts
│   ├── blocks-resources.module.ts
│   │
│   ├── reports/
│   │   ├── reports.module.ts
│   │   ├── reports.controller.ts
│   │   ├── reports.service.ts
│   │   ├── reports.tokens.ts
│   │   └── dto/
│   │
│   ├── articles/
│   │   ├── articles.module.ts
│   │   ├── articles.controller.ts
│   │   └── articles.service.ts
│   │
│   ├── auth/
│   │   ├── auth.guard.ts
│   │   ├── admin.guard.ts
│   │   └── current-user.service.ts
│   │
│   └── generated/
│       └── nest-blocks.ts
│
└── README.md
```

The example should expose:

```ts
api.listReports();
api.getReport("123");
api.createReport({ title: "Test" });
api.listArticles();
api.createArticle({ title: "Hello" });
```

The example must demonstrate:

- Multiple NestJS controllers.
- Multiple NestJS modules.
- Automatic discovery.
- Resource injection.
- A real AWS Blocks table.
- A protected RPC method.
- Multiple guards.
- Request context access.
- Validation.
- An interceptor.
- Typed frontend calls.
- Local development without AWS credentials.
- Optional documented AWS sandbox deployment.

The example must use the published package's actual public API, not internal imports.

---

# Part XV — Tests

## 49. Unit tests

Test:

- `@RpcMethod()` metadata.
- Explicit names.
- Default names.
- `@RpcContext()` positions.
- Generated type transformations.
- Duplicate detection.
- Module graph traversal.
- Manifest generation.
- Runtime manifest validation.
- Lazy initialization.
- Failed initialization.
- Method dispatch.
- Error translation.
- Serialization behavior.

## 50. NestJS integration tests

Use real NestJS application contexts.

Cover:

- Controller discovery.
- Constructor dependency injection.
- Dynamic modules.
- Shared modules.
- Multiple controllers.
- Injected resources.
- Method-level guards.
- Controller-level guards.
- Multiple guards.
- Async guards.
- Observable guards.
- Rejected requests.
- DTO validation.
- Pipes.
- Interceptors.
- Filters.
- Request-scoped providers.
- Transient providers.
- Concurrent requests.
- Duplicate provider registrations.
- Initialization failure recovery.

## 51. Type tests

Use TypeScript compiler assertions or dedicated type-testing tools.

Test:

- Correct RPC method names.
- Correct argument types.
- Correct return types.
- Required and optional parameters.
- Context parameter exclusion.
- DTO types.
- Invalid calls.
- Generated declaration imports.
- No unexpected `any`.

Verify the packed package's declarations, not only the source tree.

## 52. Real AWS Blocks tests

Do not rely solely on mocked AWS Blocks APIs.

Create real fixtures using the installed AWS Blocks packages.

Verify:

1. Real `ApiNamespace` registration.
2. Local JSON-RPC requests.
3. Real namespace discovery.
4. Correct generated client types.
5. Correct controller dispatch.
6. Blocks resource injection.
7. Local mock storage.
8. Auth context forwarding.
9. CDK synthesis compatibility.
10. Existing API specification generation.
11. No additional HTTP API.
12. No additional Lambda.
13. No NestJS bootstrap during synthesis.
14. Correct behavior under supported conditional exports.

Where cloud deployment is required for full verification, provide optional credential-dependent integration tests and explicitly document what is not covered by credential-free CI.

Do not claim production deployment was verified unless it actually was.

## 53. End-to-end test

Create an automated test for this complete flow:

```text
Frontend API client
        │
        ▼
AWS Blocks JSON-RPC
        │
        ▼
Generated handler registry
        │
        ▼
NestJS RPC execution context
        │
        ▼
Authentication/authorization guard
        │
        ▼
ReportsController
        │
        ▼
ReportsService
        │
        ▼
Injected DistributedTable
        │
        ▼
Typed result returned to client
```

At least one end-to-end test must prove that a rejected guard prevents a database write.

At least one test must prove that a request with valid authorization reaches the service and returns a correctly typed result.

## 54. Generator tests

Test the generator against fixtures containing:

- Simple controllers.
- Nested modules.
- Shared modules.
- Aliased imports.
- Re-exported controllers.
- Imported DTOs.
- Method name overrides.
- Duplicate method names.
- Parameter decorators.
- Multiple method arguments.
- Unresolvable types.
- Unsupported signatures.
- Dynamic modules.
- Circular module imports.
- Inherited controller methods.
- Stale generated output.

Use snapshot tests where useful, but do not rely on snapshots alone to validate semantic correctness.

## 55. Packaging tests

Build the actual npm package and test the resulting tarball in a separate consumer project.

Verify:

- Package exports.
- CLI executable.
- ESM compatibility.
- TypeScript declarations.
- Peer dependency behavior.
- No accidental NestJS duplication.
- No server-only dependencies in browser bundles.
- No unresolved internal file paths.
- No missing generated files.

Use tools such as `publint` and Are the Types Wrong where appropriate.

---

# Part XVI — Security, performance, and observability

## 56. Security

Treat each exposed RPC method as an internet-accessible operation.

Requirements:

- Only decorated methods are exposed.
- Authorization happens before the controller method.
- Guards cannot be accidentally skipped.
- No request context leakage.
- No authentication bypass on initialization failures.
- No sensitive stack traces in production responses.
- No secrets logged.
- No exposure of internal provider methods.
- No unsafe reliance on client-provided roles.
- Proper error mapping.
- Correct cookie/header propagation where supported.

Provide security documentation explaining how to protect sensitive RPC methods.

## 57. Performance

Avoid unnecessary overhead.

Requirements:

- No application bootstrap during synthesis.
- One lazy initialization per application instance.
- Cached warm-start context.
- No repeated whole-application controller discovery per request.
- Efficient manifest lookup.
- Efficient provider resolution.
- No unnecessary serialization layer.
- No duplicate resource initialization.
- No process-global request mutable state.

Create small benchmarks for:

- Cold initialization.
- Warm dispatch.
- Guard execution overhead.
- Interceptor overhead.
- Request-scoped provider overhead.

Do not invent performance claims.

## 58. Logging and observability

Integrate with NestJS logging where practical.

Provide useful diagnostics for:

- Application initialization.
- Manifest validation failure.
- Handler resolution failure.
- Guard rejection.
- Unhandled RPC exceptions.

Do not log request bodies by default.

Avoid logging personally identifiable information or authentication tokens.

Preserve AWS Blocks observability capabilities rather than replacing them with a separate required framework.

Optional hooks may allow developers to integrate their own logger or tracing solution.

---

# Part XVII — Package architecture

## 59. Public package exports

Keep the public API small.

Expected exports:

```ts
import {
  createNestHandlers,
  RpcMethod,
  RpcContext,
  getBlocksContext,
} from "nestjs-aws-blocks";
```

Potential optional exports:

```ts
import { createNestApiNamespace, PublicRpc } from "nestjs-aws-blocks";
```

Configuration export:

```ts
import { defineConfig } from "nestjs-aws-blocks/config";
```

Expose only public, stable APIs.

Do not expose internal compiler utilities or low-level container implementation details unnecessarily.

## 60. Dependencies and bundling

Prefer peer dependencies for:

- `@nestjs/common`.
- `@nestjs/core`.
- AWS Blocks packages consumed by the public integration.

Use a single compatible copy of NestJS packages within the consuming application.

Evaluate whether `rxjs` and `reflect-metadata` should be direct or peer dependencies based on actual use and compatibility.

Keep TypeScript compiler tooling out of the runtime dependency path where practical.

Consider a separate CLI entry point so the runtime adapter does not load the compiler unnecessarily.

Do not bundle AWS Blocks or the NestJS framework into the published adapter.

Ensure the package is compatible with AWS Blocks' conditional export environments.

Test the exact exported JS and declarations.

## 61. Version support

Document and test the supported combinations of:

- Node.js.
- TypeScript.
- NestJS.
- AWS Blocks.

Use an explicit compatibility matrix.

Do not set extremely broad peer dependency ranges without testing them.

AWS Blocks is evolving, and changes to its handler discovery or type inference can affect this library.

Add integration tests that detect upstream compatibility regressions.

---

# Part XVIII — Documentation

## 62. README

Write a comprehensive README with:

- Project introduction.
- Motivation.
- Architecture.
- Installation.
- Compatibility table.
- Quick start.
- Controller example.
- `@RpcMethod()`.
- `@RpcContext()`.
- Automatic discovery.
- Generated types.
- Resource injection.
- NestJS guards.
- Authentication.
- DTO validation.
- Development workflow.
- Build and deployment.
- Supported features.
- Unsupported NestJS HTTP features.
- Troubleshooting.
- Contributing.
- License.

Clearly explain why the library uses RPC rather than HTTP decorators.

Explain that:

```ts
@Controller('reports')
```

does not create an HTTP endpoint by itself.

Explain that:

```ts
@RpcMethod()
```

creates an entry in the AWS Blocks RPC namespace.

Explain that the client uses:

```ts
import { api } from "aws-blocks";
```

## 63. Architecture documentation

Provide architecture diagrams for:

- Build-time code generation.
- Runtime request execution.
- AWS Blocks resource injection.
- NestJS application initialization.
- Type inference.
- Guard execution.

Document important trade-offs.

Particularly explain:

- Why generated metadata is required.
- Why NestJS initialization is lazy.
- Why HTTP decorators are not supported as the main routing model.
- Why the adapter uses the existing AWS Blocks transport.
- Why request scoping requires special handling.
- Why some dynamic module structures are harder to analyze statically.

## 64. Limitations

Maintain an explicit limitations document.

Do not claim complete support for all NestJS features.

The library targets RPC-compatible functionality.

HTTP-specific features may be unsupported, including:

- `@Req()`.
- `@Res()`.
- `@Body()`.
- `@Param()`.
- `@Query()`.
- `@HttpCode()`.
- HTTP middleware.
- HTTP-specific Passport integrations.
- File upload interceptors designed for HTTP.
- REST route matching.

These should be clearly distinguished from compatible features such as dependency injection, guards, pipes, and application modules.

If some RPC enhancer feature is not yet implemented, document it instead of pretending that NestJS automatically handles it.

---

# Part XIX — GitHub and npm publishing

## 65. GitHub repository setup

Prepare:

- MIT license.
- README.
- CONTRIBUTING.md.
- SECURITY.md.
- CHANGELOG.md.
- AGENTS.md.
- Issue templates.
- Pull request template.
- GitHub Actions CI.
- Release workflow.
- Dependency update configuration.

`AGENTS.md` should be useful for future autonomous coding agents working on the repository.

Include project architecture, coding conventions, test commands, and compatibility requirements.

Do not create a repository under an organization or publish externally without explicit authorization.

## 66. CI pipeline

GitHub Actions should run:

1. Install dependencies from the lockfile.
2. Verify formatting.
3. Run linting.
4. Run TypeScript type checking.
5. Run unit tests.
6. Run NestJS integration tests.
7. Run type tests.
8. Run AWS Blocks local integration tests.
9. Run code generation.
10. Verify generated files are current.
11. Build the package.
12. Validate exports.
13. Pack the package.
14. Run package consumer tests.

Where feasible, test across supported Node.js versions.

Keep expensive AWS credential-dependent tests separate from ordinary pull request CI.

## 67. npm publishing

Prepare for npm Trusted Publishing using GitHub Actions and OIDC.

Reference:

https://docs.npmjs.com/trusted-publishers/

Requirements:

- Secure release workflow.
- No hardcoded npm token when trusted publishing is supported.
- Build and tests before publish.
- Package integrity checks.
- Provenance where supported.
- Semantic versioning.
- Changelog generation.
- Clear release instructions.
- No accidental publishing from pull requests.

A release process based on Changesets is acceptable.

The first publication may require manual npm package setup and trusted publisher configuration.

Do not execute a public release without authorization.

---

# Part XX — Implementation order

## 68. Phase 1: Repository and feasibility

Create the repository from the chosen template.

Configure TypeScript, build tooling, tests, and peer dependencies.

Create the smallest real AWS Blocks fixture.

Prove that a generated handler factory works with `ApiNamespace`, local JSON-RPC, frontend types, and synthesis.

This is the most important phase.

## 69. Phase 2: RPC decorators and generator

Implement:

- `@RpcMethod()`.
- `@RpcContext()`.
- Static module graph discovery.
- Controller discovery.
- Method type extraction.
- Generated handler interfaces.
- Runtime manifest.
- Duplicate detection.
- Generator CLI.
- Check command.

Demonstrate that adding a new controller automatically updates the API.

## 70. Phase 3: NestJS runtime adapter

Implement:

- Lazy application manager.
- Application context initialization.
- Runtime discovery.
- Manifest validation.
- Controller resolution.
- RPC argument reconstruction.
- Async controller dispatch.
- Context injection.

Make the real end-to-end application work without guards first.

## 71. Phase 4: NestJS execution pipeline

Implement:

- Execution context.
- Dependency-injected guards.
- Multiple guards.
- Request scoping.
- Pipes.
- Validation.
- Interceptors.
- Exception handling.
- Supported global enhancers.

Test each feature thoroughly.

Do not implement all of them as unverified placeholders.

## 72. Phase 5: AWS Blocks resources

Integrate real Blocks resource objects through NestJS providers.

Verify:

- Local mock operations.
- Correct types.
- Runtime resource access.
- Authentication context.
- No synthesis-time side effects.
- CDK compatibility.

Use actual Blocks resources for integration tests.

## 73. Phase 6: Complete example

Create the complete sample application with Reports and Articles.

Ensure it demonstrates all primary features.

Write an end-to-end test including an actual injected table and a guarded method.

Verify frontend type safety.

## 74. Phase 7: Production hardening

Finish:

- Concurrency handling.
- Clear diagnostics.
- Manifest stability.
- Browser bundle safety.
- Packaging tests.
- Compatibility tests.
- Security review.
- Performance benchmarks.
- Documentation.
- CI.
- Release setup.

---

# Part XXI — Definition of done

## 75. Mandatory acceptance criteria

The implementation is complete only if all of these are true:

### Application integration

- A developer can pass a complete NestJS root module to the adapter.
- Normal NestJS modules and services work.
- Controllers are automatically discovered.
- Methods marked with `@RpcMethod()` are automatically exposed.
- No method-by-method mapping is required.
- Undecorated methods are not exposed.
- Method name collisions produce clear errors.
- NestJS services receive dependencies through the normal DI container.

### AWS Blocks compatibility

- The existing `ApiNamespace` is used.
- No custom API Gateway is created.
- No second Lambda is created.
- No separate HTTP server is started.
- Existing local development continues to work.
- AWS Blocks resources retain their behavior.
- CDK synthesis is compatible.
- The existing frontend `aws-blocks` import works.
- RPC specification generation is tested.

### Type safety

- Frontend methods are automatically inferred.
- Parameter types are correct.
- Return types are correct.
- Invalid calls cause compile-time errors.
- `@RpcContext()` parameters do not appear in frontend calls.
- Public API types do not collapse to `any`.
- The generated registry is deterministic.
- Stale generated output is detected.

### NestJS execution

- Controllers are resolved through NestJS DI.
- Initialization happens lazily.
- Concurrent initialization is safe.
- Guards work.
- Multiple guards work.
- Authorization failures prevent execution.
- Request-scoped providers work.
- Supported pipes work.
- Supported interceptors work.
- Supported exception handling works.
- Request contexts do not leak.
- Manifest mismatches cause clear failures.

### Library readiness

- Source code builds successfully.
- Unit tests pass.
- Integration tests pass.
- Type tests pass.
- Real AWS Blocks tests pass.
- Package consumer tests pass.
- Documentation is complete.
- CI configuration is functional.
- npm publishing workflow is prepared.
- Known limitations are documented.

Do not mark an item complete if it has not actually been verified.

---

# Part XXII — Explicit non-goals

Do not build:

- A NestJS Express HTTP server.
- A NestJS Fastify HTTP server.
- A separate NestJS Lambda deployment.
- A new API Gateway.
- A custom REST routing layer.
- An HTTP-to-RPC route converter as the primary implementation.
- A separate frontend RPC client.
- A replacement for AWS Blocks `ApiNamespace`.
- A separate database abstraction.
- A custom AWS infrastructure framework.
- A complete reimplementation of NestJS.
- An AWS Blocks fork without a demonstrated blocker.

Do not manually register every controller or handler.

Do not hardcode example controller names into the production adapter.

Do not claim unsupported NestJS features work automatically.

---

# Part XXIII — Engineering guidelines

## 76. Code quality

Use strict TypeScript.

Prefer:

- Small cohesive modules.
- Clear internal interfaces.
- Precise generics.
- Minimal dependencies.
- Functional separation between build-time and runtime.
- Deterministic generation.
- Explicit errors.
- Automated tests.
- Stable NestJS APIs.
- Stable AWS Blocks contracts.

Avoid:

- Giant files.
- Excessive `any`.
- Unsafe reflection.
- Hidden global state.
- String-based controller lookup where more stable identity is available.
- Broad catch-and-ignore blocks.
- Silent fallbacks.
- Duplicating NestJS DI logic.
- Unnecessary code generation.
- Accidental runtime imports of compiler tooling.
- Private framework internals without tests and justification.

Prefer reusing stable APIs from NestJS and AWS Blocks over reproducing their implementation.

Where framework internals are unavoidable, isolate them behind a narrow compatibility layer.

## 77. Decision-making rules

If the implementation has multiple possible approaches:

1. Prefer the one that preserves AWS Blocks compatibility.
2. Prefer stable public framework APIs.
3. Prefer correct typing over clever runtime reflection.
4. Prefer explicit failure over silent misbehavior.
5. Prefer a small reliable API over many incomplete features.
6. Prefer tests using real packages over mocked simulations.
7. Prefer code generation over manually maintained registries.
8. Prefer existing tooling over custom infrastructure.

Do not change the core architecture to make implementation easier.

A working custom Lambda is not a solution to this task.

An untyped RPC adapter is not a complete solution.

A manually maintained controller registry is not a complete solution.

## 78. Handling genuine framework limitations

If you discover a fundamental upstream incompatibility:

- Identify the exact source code responsible.
- Write a minimal reproduction.
- Explain the impact.
- Determine whether the issue can be solved within this library.
- Prefer a backward-compatible adapter or generated-code solution.
- Consider an upstream pull request only when genuinely necessary.
- Document any remaining limitation.

Do not hide compatibility failures.

Do not claim to support a feature merely because the code compiles.

---

# Part XXIV — Final verification and delivery

## 79. Final verification checklist

Before declaring completion:

1. Perform a clean dependency installation.
2. Run formatting checks.
3. Run linting.
4. Run TypeScript checks.
5. Run unit tests.
6. Run NestJS integration tests.
7. Run type tests.
8. Run AWS Blocks integration tests.
9. Run the example locally.
10. Invoke several RPC methods using the real transport.
11. Verify guarded methods.
12. Verify actual Blocks resource operations.
13. Verify frontend types.
14. Verify generated manifest stability.
15. Verify the check command catches stale output.
16. Verify no NestJS initialization occurs during synthesis.
17. Verify conditional export compatibility.
18. Verify CDK synthesis.
19. Verify RPC specification generation.
20. Build the npm package.
21. Produce an npm tarball.
22. Install the tarball into an isolated consumer project.
23. Validate runtime imports and declarations.
24. Verify browser bundle safety.
25. Verify documentation examples.
26. Review security and compatibility risks.

Record test results accurately.

If cloud credentials are unavailable, do not pretend an AWS deployment was tested.

Clearly distinguish tests that were executed from those requiring an AWS environment.

## 80. Final response requirements

When the implementation is complete, provide:

**Architecture summary**

Explain the final integration between NestJS and AWS Blocks.

**Repository structure**

Show the relevant files and their responsibilities.

**Public API**

Show the final supported developer experience.

**Implementation decisions**

Explain why the library uses the chosen discovery, generation, DI, and execution strategies.

**Supported NestJS features**

Specify exactly which decorators and framework features work.

**Compatibility**

List tested NestJS, TypeScript, Node.js, and AWS Blocks versions.

**Tests**

List commands executed and their results.

**Limitations**

Document anything unsupported or unverified.

**Developer commands**

Show how to install dependencies, generate bindings, develop, test, and build.

**Publishing**

Explain how to create the GitHub repository and publish the initial npm release, without publishing automatically.

## Final instruction

Build the actual implementation.

Do not stop at scaffolding, architectural diagrams, or example-only code.

The central requirement is:

**A developer writes a normal NestJS application, exposes controller methods using `@RpcMethod()`, automatically discovers and generates the RPC registry, injects AWS Blocks resources through NestJS, and calls those methods with complete TypeScript type safety using `import { api } from 'aws-blocks'`.**

Everything must continue working through the existing AWS Blocks infrastructure and `ApiNamespace`.

That is the product being built.
