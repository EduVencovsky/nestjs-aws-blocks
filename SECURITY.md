# Security policy

Every exposed AWS Blocks RPC method is callable by the public unless the application enforces authorization. Decorate only intended methods with `@RpcMethod()` and gate sensitive operations using trusted AWS Blocks authentication resources or verified Nest authorization.

Do not trust client-provided identity or role values. Do not return secrets, credentials, provider instances, or internal error details. The adapter runs class, method, and `APP_GUARD` guards, but every method remains public if no effective guard is attached. Use AWS Blocks auth resources through the original `BlocksContext` when that is your application's auth mechanism.

Report vulnerabilities privately to the repository maintainers. Do not open a public issue containing exploit details.
