# Build and deployment

AWS Blocks remains responsible for local development, generated frontend bindings, Lambda packaging, permissions, API Gateway, resource registration, and deployment. This package only supplies a typed handler factory to the existing `ApiNamespace`.

Before building an AWS Blocks backend, run the manifest generator. The generated manifest has runtime dynamic imports of discovered controller modules; they are bundled into the ordinary Blocks backend with the rest of the application. Do not create another Lambda or start `app.listen()`.

```sh
npm run rpc:generate
npm run build
npm run rpc:check
```

For local development, the fullstack example compiles its Nest application with `tsc` before starting Blocks. This preserves `design:paramtypes` metadata used by Nest dependency injection and DTO validation; a TS runner based on esbuild may erase that metadata.

The adapter reads `design:paramtypes` when it first initializes controllers. If a method with parameters has no such metadata, the first RPC call fails with `decorator metadata is missing` instead of running without validation. Deployment bundlers that drop decorator metadata (such as esbuild in `NodejsFunction`) therefore cannot ship a backend that silently skips DTO validation; use a tsc or SWC build for the backend.

The synthesis integration test uses AWS Blocks' real CDK stack and compares it to a plain `ApiNamespace` stack. It verifies Nest is not bootstrapped during synthesis and the adapter does not add a Lambda or API Gateway. Cloud deployment has not been verified with credentials; deploy through the consuming project's normal AWS Blocks sandbox workflow.
