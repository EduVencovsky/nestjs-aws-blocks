# Dependency injection and AWS Blocks resources

The adapter creates a Nest application context lazily on the first RPC call. Nest constructs controllers and providers through its normal dependency injection container. Singleton, transient, and request scoped providers resolve through Nest APIs; every RPC call receives its own Nest context ID.

Create AWS Blocks resources in the usual Blocks entry point and pass their original objects into a dynamic Nest module with `useValue`:

```ts
export const REPORTS_TABLE = Symbol('REPORTS_TABLE');

@Global()
@Module({})
export class BlocksResourcesModule {
  static register(resources: AppResources): DynamicModule {
    return {
      module: BlocksResourcesModule,
      global: true,
      providers: [{ provide: REPORTS_TABLE, useValue: resources.reportsTable }],
      exports: [REPORTS_TABLE],
    };
  }
}
```

Inject the original inferred resource type into the service:

```ts
@Injectable()
export class ReportsService {
  constructor(
    @Inject(REPORTS_TABLE)
    private readonly table: AppResources['reportsTable'],
  ) {}
}
```

The adapter does not wrap the resource or replace Blocks local mocks, runtime clients, IAM permissions, or infrastructure synthesis. Avoid importing the Blocks application entry point back into feature modules; pass resource values through the root dynamic module to avoid circular imports.

Request scoped services can inject `BLOCKS_RPC_CONTEXT` to access the current Blocks request and response. Alternatively, method parameters marked with `@RpcContext()` receive the same object. Do not store the current request in a singleton or global variable.
