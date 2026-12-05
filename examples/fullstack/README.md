# Fullstack example

This example keeps AWS Blocks in charge of the API namespace, JSON-RPC transport, local mocks, and infrastructure. NestJS owns controller discovery, dependency injection, guards, validation, and interceptors.

## Run locally

Install the repository package and example dependencies, then start the Blocks local server. The dev script first compiles the Nest application with `tsc`, because esbuild based TS runners erase decorator parameter type metadata Nest uses for constructor injection and DTO validation.

```sh
npm install
npm install --prefix examples/fullstack
npm run typecheck --prefix examples/fullstack
npm run dev --prefix examples/fullstack
```

The local server uses AWS Blocks mocks; it does not need AWS credentials. The API namespace is exported from `aws-blocks/index.ts`. Reports and articles are discovered from `AppModule` by `nestjs-aws-blocks generate`; there is no controller-to-handler list.

The frontend in a Blocks starter app calls the generated `api` namespace with the ordinary import:

```ts
import { api } from 'aws-blocks';

const reports = await api.listReports();
const report = await api.getReport('report-id');
const created = await api.createReport({ title: 'Typed report' });
const articles = await api.listArticles();
const article = await api.createArticle({ title: 'Hello', body: 'Article text' });
```

`createReport` requires an authenticated Cognito user in the `admins` group. `createArticle` requires authentication. DTOs use Nest's `ValidationPipe`, while the controllers receive the original Blocks context through `@RpcContext()` for auth checks. The interceptor logs method names only.

## Generate and inspect the API contract

```sh
npm run rpc:generate --prefix examples/fullstack
npm run rpc:check --prefix examples/fullstack
npm run rpc:spec --prefix examples/fullstack
```

`rpc:spec` calls AWS Blocks' own OpenRPC generator against the normal backend module. Generated `blocks.spec.json` is ignored as a build artifact. Arbitrary cloud deployment is intentionally not part of local development; deploy through the application's ordinary AWS Blocks sandbox after configuring credentials.
