# Guards

Guards decide whether an RPC method runs. They use the same Nest `CanActivate` interface as HTTP guards, with an RPC `ExecutionContext`.

## Order

Guards run in this order, and the first denial stops the call:

1. Global guards, from `APP_GUARD` providers. Request-scoped `APP_GUARD` providers run after singleton ones.
2. Controller guards, from `@UseGuards()` on the controller class.
3. Method guards, from `@UseGuards()` on the RPC method.

Guards at the same level run in the order they are listed.

## Result semantics

A guard may return a boolean, a Promise of a boolean, or an Observable. The adapter accepts any truthy result, as Nest does. Falsy results (`false`, `0`, `null`, `undefined`, `''`) reject the call with an `ApiError` whose status is 403. A guard that throws an `HttpException` returns that status and a client-safe message through the AWS Blocks error path.

A rejected guard stops the call before pipes, interceptors and the controller method run.

## Reading the AWS Blocks context

Use `getBlocksContext(executionContext)` in a guard or interceptor to read the original AWS Blocks request, its headers, and the response object. Request-scoped providers can inject the same context with `@Inject(BLOCKS_RPC_CONTEXT)`. The example's `CurrentUserService` in `examples/fullstack/src/auth/current-user.service.ts` shows this pattern.

```ts
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(AUTH_RESOURCE) private readonly auth: AppResources['auth']) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await this.auth.requireAuth(getBlocksContext(context));
    return true;
  }
}
```

## Explicit access

Every RPC method is callable by anyone who can reach the AWS Blocks endpoint, unless it is protected. Set `requireExplicitAccess: true` in `createNestHandlers()` to make a method without a guard fail before its first call. Such a method must carry `@PublicRpc()` to be accepted.

```ts
createNestHandlers({
  manifest: rpcManifest,
  module: () => AppModule,
  requireExplicitAccess: true,
});

@RpcMethod()
@PublicRpc()
listArticles() {
  return this.articles.listArticles();
}
```

The check looks for a guard. A global guard, a controller guard or a method guard all count, and `@PublicRpc()` counts as an explicit choice. The check does not inspect what a guard does, so a guard that always returns `true` passes. Review the policy of each method. See [security](./security.md).
