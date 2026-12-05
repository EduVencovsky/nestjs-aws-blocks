# AWS Blocks resource injection

Construct resources in the AWS Blocks entry point so Blocks retains ownership of local mocks, runtime bindings, permissions, and synthesis. Pass the original objects to a Nest dynamic module with `useValue`:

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

Inject the original inferred resource type into an ordinary service:

```ts
@Injectable()
export class ReportsService {
  constructor(
    @Inject(REPORTS_TABLE)
    private readonly table: AppResources['reportsTable'],
  ) {}

  get(id: string) {
    return this.table.get({ id });
  }
}
```

The adapter does not instantiate resources or wrap them. Use the root Nest dynamic module to make providers available to feature modules. Avoid importing the Blocks infrastructure entry point from feature modules, which can create a cycle and cause synthesis side effects. Request scoped providers can inject `BLOCKS_RPC_CONTEXT` to access the current invocation; the token is registered per RPC call, never in shared mutable state.
