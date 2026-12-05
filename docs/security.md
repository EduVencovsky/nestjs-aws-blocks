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

The adapter does not currently infer that an arbitrary guard enforces authentication and does not offer a misleading `requireExplicitAccess` mode. Review each exposed method's policy. Avoid logging request bodies or credentials, and do not return server-only resource objects or secrets.

Report security issues privately using the contact details in [SECURITY.md](../SECURITY.md).
