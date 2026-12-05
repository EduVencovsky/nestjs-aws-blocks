import { ApiNamespace, Scope } from '@aws-blocks/blocks';
import { createNestHandlers } from 'nestjs-aws-blocks';
import { type GeneratedRpcClient, rpcManifest } from '../src/generated/nest-blocks.js';
import { createResources } from './resources.js';

const scope = new Scope('nestjs-aws-blocks-example');
const resources = createResources(scope);

export const authApi = resources.auth.createApi();

const nestApi = new ApiNamespace(
    scope,
    'api',
    createNestHandlers({
        manifest: rpcManifest,
        requireExplicitAccess: true,
        module: async () => {
            const { AppModule } = await import('../src/app.module.js');
            return AppModule.register(resources);
        },
    }),
);

/**
 * Passes the namespace through a checked type argument. The compiler verifies that it matches the generated
 * client, with no cast. The call's declared type is also what AWS Blocks' OpenRPC extractor reads, which keeps
 * the generated positional parameter names in the spec.
 */
const asGeneratedClient = <Client>(client: Client): Client => client;

export const api = asGeneratedClient<GeneratedRpcClient>(nestApi);
