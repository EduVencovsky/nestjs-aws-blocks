import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { BlocksPresets, BlocksStack } from '@aws-blocks/blocks/cdk';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';

describe('AWS Blocks CDK synthesis', () => {
    it('synthesizes the namespace and resource without initializing Nest', async () => {
        const directory = await mkdtemp(join(process.cwd(), '.cdk-fixture-'));
        const backendPath = join(directory, 'backend.mjs');
        const baselinePath = join(directory, 'baseline.mjs');
        const handlerPath = join(directory, 'handler.mjs');
        try {
            await writeFile(handlerPath, 'export const handler = async () => ({ statusCode: 200, body: "{}" });\n');
            await writeFile(
                backendPath,
                [
                    "import { ApiNamespace, DistributedTable, Scope } from '@aws-blocks/blocks';",
                    "import { createNestHandlers } from 'nestjs-aws-blocks';",
                    "import { z } from 'zod';",
                    'globalThis.__NEST_BLOCKS_BOOT_COUNT__ = 0;',
                    "const scope = new Scope('synth-test');",
                    "new DistributedTable(scope, 'records', { schema: z.object({ id: z.string() }), key: { partitionKey: 'id' } });",
                    "export const api = new ApiNamespace(scope, 'api', createNestHandlers({ manifest: { version: 1, methods: {} }, module: () => { globalThis.__NEST_BLOCKS_BOOT_COUNT__++; throw new Error('must not bootstrap during synthesis'); } }));",
                    '',
                ].join('\n'),
            );
            await writeFile(
                baselinePath,
                [
                    "import { ApiNamespace, DistributedTable, Scope } from '@aws-blocks/blocks';",
                    "import { z } from 'zod';",
                    "const scope = new Scope('synth-baseline');",
                    "new DistributedTable(scope, 'records', { schema: z.object({ id: z.string() }), key: { partitionKey: 'id' } });",
                    "export const api = new ApiNamespace(scope, 'api', () => ({ ping: async () => 'pong' }));",
                    '',
                ].join('\n'),
            );
            const app = new App();
            const baseline = await BlocksStack.create(app, 'BlocksBaseline', {
                backendHandlerPath: handlerPath,
                backendCDKPath: baselinePath,
                defaults: BlocksPresets.production,
            });
            const stack = await BlocksStack.create(app, 'NestBlocksSynthesis', {
                backendHandlerPath: handlerPath,
                backendCDKPath: backendPath,
                defaults: BlocksPresets.production,
            });
            assert.equal(
                (globalThis as typeof globalThis & { __NEST_BLOCKS_BOOT_COUNT__?: number }).__NEST_BLOCKS_BOOT_COUNT__,
                0,
            );
            const baselineTemplate = Template.fromStack(baseline);
            const template = Template.fromStack(stack);
            template.resourceCountIs('AWS::ApiGateway::RestApi', 1);
            // BlocksPresets.production provisions its standard supporting functions
            // alongside the single backend function. The adapter contributes none.
            template.resourceCountIs('AWS::Lambda::Function', 3);
            template.resourceCountIs('AWS::DynamoDB::Table', 1);
            assert.equal(
                Object.keys(template.findResources('AWS::Lambda::Function')).length,
                Object.keys(baselineTemplate.findResources('AWS::Lambda::Function')).length,
                'Nest adapter must not add a Lambda beyond the ordinary Blocks API baseline',
            );
            assert.equal(
                Object.keys(template.findResources('AWS::ApiGateway::RestApi')).length,
                Object.keys(baselineTemplate.findResources('AWS::ApiGateway::RestApi')).length,
                'Nest adapter must use Blocks API Gateway resources without adding an API',
            );
        } finally {
            await rm(directory, { recursive: true, force: true });
            delete (globalThis as typeof globalThis & { __NEST_BLOCKS_BOOT_COUNT__?: number })
                .__NEST_BLOCKS_BOOT_COUNT__;
        }
    });

    it('synthesizes the namespace with a non-empty RPC manifest without resolving controllers', async () => {
        const directory = await mkdtemp(join(process.cwd(), '.cdk-fixture-'));
        const backendPath = join(directory, 'backend.mjs');
        const handlerPath = join(directory, 'handler.mjs');
        const controllerPath = join(directory, 'reports.controller.mjs');
        const counters = globalThis as typeof globalThis & {
            __NEST_BLOCKS_BOOT_COUNT__?: number;
            __NEST_BLOCKS_RESOLVE_COUNT__?: number;
        };
        try {
            await writeFile(handlerPath, 'export const handler = async () => ({ statusCode: 200, body: "{}" });\n');
            await writeFile(
                controllerPath,
                'export class ReportsController { listReports() { return []; } getReport(id) { return id; } }\n',
            );
            // The manifest has the shape of generated output: one entry per RPC method, with a lazy controller
            // resolver and the argument metadata the runtime validates when it starts.
            await writeFile(
                backendPath,
                [
                    "import { ApiNamespace, DistributedTable, Scope } from '@aws-blocks/blocks';",
                    "import { createNestHandlers } from 'nestjs-aws-blocks';",
                    "import { z } from 'zod';",
                    'globalThis.__NEST_BLOCKS_BOOT_COUNT__ = 0;',
                    'globalThis.__NEST_BLOCKS_RESOLVE_COUNT__ = 0;',
                    "const scope = new Scope('synth-generated');",
                    "new DistributedTable(scope, 'records', { schema: z.object({ id: z.string() }), key: { partitionKey: 'id' } });",
                    'const resolveController = async () => {',
                    '  globalThis.__NEST_BLOCKS_RESOLVE_COUNT__++;',
                    "  return (await import('./reports.controller.mjs')).ReportsController;",
                    '};',
                    'const manifest = { version: 1, methods: {',
                    "  listReports: { resolveController, methodName: 'listReports', contextParameters: [], parameterCount: 0, requiredArguments: 0 },",
                    "  getReport: { resolveController, methodName: 'getReport', contextParameters: [], parameterCount: 1, requiredArguments: 1 },",
                    '} };',
                    "export const api = new ApiNamespace(scope, 'api', createNestHandlers({ manifest, module: () => { globalThis.__NEST_BLOCKS_BOOT_COUNT__++; throw new Error('must not bootstrap during synthesis'); } }));",
                    '',
                ].join('\n'),
            );
            const app = new App();
            const stack = await BlocksStack.create(app, 'NestBlocksGeneratedSynthesis', {
                backendHandlerPath: handlerPath,
                backendCDKPath: backendPath,
                defaults: BlocksPresets.production,
            });
            assert.equal(counters.__NEST_BLOCKS_BOOT_COUNT__, 0, 'synthesis must not initialize Nest');
            assert.equal(counters.__NEST_BLOCKS_RESOLVE_COUNT__, 0, 'synthesis must not resolve controllers');
            const template = Template.fromStack(stack);
            template.resourceCountIs('AWS::ApiGateway::RestApi', 1);
            template.resourceCountIs('AWS::Lambda::Function', 3);
        } finally {
            await rm(directory, { recursive: true, force: true });
            delete counters.__NEST_BLOCKS_BOOT_COUNT__;
            delete counters.__NEST_BLOCKS_RESOLVE_COUNT__;
        }
    });
});
