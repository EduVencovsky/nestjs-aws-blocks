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
        module: async () => {
            const { AppModule } = await import('../src/app.module.js');
            return AppModule.register(resources);
        },
    }),
);

// This type-only view makes the generated positional parameter declarations
// visible to AWS Blocks' OpenRPC extractor. The runtime value remains the same
// marker-bearing ApiNamespace handler returned above.
export const api: GeneratedRpcClient = nestApi as unknown as GeneratedRpcClient;
