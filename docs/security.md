# Security

Each `@RpcMethod()` is an externally callable operation through the AWS Blocks API. Undecorated methods are not exposed, but exposure alone does not authenticate or authorize a caller. Protect every sensitive method with guards that validate the request using a trusted AWS Blocks auth resource.

```ts
@RpcMethod()
@UseGuards(AuthGuard, AdminGuard)
createReport(input: CreateReportDto) {
  return this.reports.create(input);
}
```

Use `getBlocksContext(executionContext)` from a guard to obtain the original Blocks request, or `@RpcContext()` in the method. Do not trust roles, user IDs, or authorization flags supplied in RPC arguments. A rejected guard runs before pipes, interceptors, and the controller method. If a guard throws a Nest `HttpException`, the adapter returns it through AWS Blocks' normal RPC error path.

The adapter does not infer that an arbitrary guard enforces authentication. Set `requireExplicitAccess: true` in `createNestHandlers()` to fail on any RPC method that has no guard (global, controller or method) and no `@PublicRpc()` marker. The marker records that a method is meant to be public; it adds no access control. Review each exposed method's policy, because the check only confirms that a guard exists. See [guards](./guards.md). Avoid logging request bodies or credentials, and do not return server-only resource objects or secrets.

Report security issues privately using the contact details in [SECURITY.md](../SECURITY.md).
