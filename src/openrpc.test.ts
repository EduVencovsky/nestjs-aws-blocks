import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { writeSpec } from '@aws-blocks/core/scripts';
import ts from 'typescript';
import { generate } from './generator.js';

const tsconfig = {
    compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        strict: true,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        esModuleInterop: true,
        skipLibCheck: true,
        noEmit: true,
    },
    include: ['./**/*.ts'],
};

// The same shape as examples/fullstack/aws-blocks/index.ts: the namespace is bound to a const and passed through
// a typed helper, which keeps the generated positional parameter names in the OpenRPC document.
const files: Record<string, string> = {
    'app/reports.controller.ts': `import { Controller } from '@nestjs/common';
import type { BlocksContext } from 'nestjs-aws-blocks';
import { RpcContext, RpcMethod } from 'nestjs-aws-blocks';

@Controller()
export class ReportsController {
    @RpcMethod()
    listReports(): string[] {
        return [];
    }

    @RpcMethod()
    getReport(id: string): Promise<{ id: string }> {
        return Promise.resolve({ id });
    }

    @RpcMethod()
    whoAmI(@RpcContext() context: BlocksContext): string {
        return context.request.url.href;
    }
}
`,
    'app/app.module.ts': `import { Module } from '@nestjs/common';
import { ReportsController } from './reports.controller.js';

@Module({ controllers: [ReportsController] })
export class AppModule {}
`,
    'aws-blocks/index.ts': `import { ApiNamespace, Scope } from '@aws-blocks/blocks';
import { createNestHandlers } from 'nestjs-aws-blocks';
import { type GeneratedRpcClient, rpcManifest } from '../app/generated.js';

const asGeneratedClient = <Client>(client: Client): Client => client;
const nestApi = new ApiNamespace(
    new Scope('openrpc-test'),
    'api',
    createNestHandlers({
        manifest: rpcManifest,
        module: async () => (await import('../app/app.module.js')).AppModule,
    }),
);

export const api = asGeneratedClient<GeneratedRpcClient>(nestApi);
`,
};

/**
 * Builds a temporary project with the generated manifest and an AWS Blocks entry point. The package name
 * `nestjs-aws-blocks` points at the compiled test output, so the test does not need `npm run build`.
 */
async function withOpenRpcFixture(run: (dir: string) => Promise<void>): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), 'nestjs-aws-blocks-openrpc-'));
    try {
        const nodeModules = join(dir, 'node_modules');
        await mkdir(nodeModules);
        for (const entry of await readdir(join(process.cwd(), 'node_modules'))) {
            await symlink(join(process.cwd(), 'node_modules', entry), join(nodeModules, entry));
        }
        const adapter = join(nodeModules, 'nestjs-aws-blocks');
        await mkdir(adapter);
        const testDist = resolve(process.cwd(), 'test-dist');
        await writeFile(
            join(adapter, 'package.json'),
            JSON.stringify({
                name: 'nestjs-aws-blocks',
                type: 'module',
                exports: { '.': './index.js', './manifest': './manifest.js' },
            }),
        );
        await writeFile(
            join(adapter, 'index.js'),
            `export * from ${JSON.stringify(pathToFileURL(join(testDist, 'index.js')).href)};\n`,
        );
        await writeFile(
            join(adapter, 'manifest.js'),
            `export * from ${JSON.stringify(pathToFileURL(join(testDist, 'manifest.js')).href)};\n`,
        );
        await writeFile(join(dir, 'tsconfig.json'), JSON.stringify(tsconfig));
        for (const [file, text] of Object.entries(files)) {
            await mkdir(dirname(join(dir, file)), { recursive: true });
            await writeFile(join(dir, file), text);
        }
        await run(dir);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

/** Compiles every project TypeScript file to JavaScript beside it, so the entry point can be imported. */
async function compileProject(dir: string, directory = dir): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (entry.name === 'node_modules') continue;
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            await compileProject(dir, path);
        } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
            const { outputText } = ts.transpileModule(await readFile(path, 'utf8'), {
                fileName: path,
                compilerOptions: {
                    target: ts.ScriptTarget.ES2022,
                    module: ts.ModuleKind.ESNext,
                    experimentalDecorators: true,
                    emitDecoratorMetadata: true,
                },
            });
            await writeFile(path.replace(/\.ts$/, '.js'), outputText);
        }
    }
}

describe('OpenRPC generation', () => {
    it('writes an OpenRPC document for the generated Nest RPC methods with positional parameters', async () => {
        await withOpenRpcFixture(async (dir) => {
            const generated = await generate(
                {
                    rootModule: './app/app.module.ts#AppModule',
                    tsconfig: './tsconfig.json',
                    output: './app/generated.ts',
                },
                dir,
            );
            assert.deepEqual(generated.methods, ['getReport', 'listReports', 'whoAmI']);
            await compileProject(dir);
            const specPath = join(dir, 'openrpc.json');
            await writeSpec(
                join(dir, 'aws-blocks', 'index.ts'),
                specPath,
                () => import(pathToFileURL(join(dir, 'aws-blocks', 'index.js')).href),
            );
            const spec = JSON.parse(await readFile(specPath, 'utf8')) as {
                openrpc: string;
                methods: Array<{ name: string; params: Array<{ name: string; required: boolean; schema: unknown }> }>;
            };
            assert.match(spec.openrpc, /^1\./);
            assert.deepEqual(
                spec.methods.map(({ name }) => name).filter((name) => name.startsWith('api.')),
                ['api.getReport', 'api.listReports', 'api.whoAmI'],
            );
            const method = (name: string) => spec.methods.find((candidate) => candidate.name === name);
            assert.deepEqual(method('api.getReport')?.params, [
                { name: 'id', required: true, schema: { type: 'string' } },
            ]);
            assert.deepEqual(
                method('api.whoAmI')?.params,
                [],
                'the injected @RpcContext() parameter is not in the spec',
            );
        });
    });
});
