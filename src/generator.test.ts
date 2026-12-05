import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import ts from 'typescript';
import { generate } from './generator.js';

const defaultTsconfig = JSON.stringify({
    compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        skipLibCheck: true,
    },
    include: ['src/**/*.ts'],
});

describe('RPC manifest generator', () => {
    it('follows circular shared modules, spreads, re-exports, factories, and inherited RPC methods', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'nestjs-aws-blocks-module-graph-'));
        try {
            await mkdir(join(dir, 'src', 'feature'), { recursive: true });
            await symlink(join(process.cwd(), 'node_modules'), join(dir, 'node_modules'), 'dir');
            await writeFile(
                join(dir, 'tsconfig.json'),
                JSON.stringify({
                    compilerOptions: {
                        target: 'ES2022',
                        module: 'NodeNext',
                        moduleResolution: 'NodeNext',
                        experimentalDecorators: true,
                        emitDecoratorMetadata: true,
                        skipLibCheck: true,
                    },
                    include: ['src/**/*.ts'],
                }),
            );
            await writeFile(
                join(dir, 'src', 'app.module.ts'),
                "import { Module, forwardRef } from '@nestjs/common'; import { FeatureModule } from './feature/feature.module.js'; const baseMetadata = { imports: [forwardRef(() => FeatureModule.register())] }; const appMetadata = { ...baseMetadata }; @Module(appMetadata) export class AppModule {}\n",
            );
            await writeFile(
                join(dir, 'src', 'feature', 'feature.module.ts'),
                "import { Global, Module } from '@nestjs/common'; import { FeatureController as ControllerAlias } from './index.js'; import { SharedModule } from '../shared.module.js'; const featureImports = [SharedModule]; const featureControllers = [ControllerAlias] as const; @Global() @Module({ imports: featureImports, controllers: [...featureControllers] }) export class FeatureModule { static register() { return { module: FeatureModule }; } }\n",
            );
            await writeFile(
                join(dir, 'src', 'feature', 'index.ts'),
                "export { FeatureController } from './feature.controller.js';\n",
            );
            await writeFile(
                join(dir, 'src', 'feature', 'base.controller.ts'),
                "import { RpcMethod } from 'nestjs-aws-blocks'; export class BaseController { @RpcMethod() inherited(): string { return 'base'; } }\n",
            );
            await writeFile(
                join(dir, 'src', 'feature', 'feature.controller.ts'),
                "import { Controller } from '@nestjs/common'; import { RpcMethod } from 'nestjs-aws-blocks'; import { BaseController } from './base.controller.js'; @Controller() export class FeatureController extends BaseController { @RpcMethod('featureRpc') feature(): string { return 'feature'; } }\n",
            );
            await writeFile(
                join(dir, 'src', 'shared.controller.ts'),
                "import { Controller } from '@nestjs/common'; import { RpcMethod } from 'nestjs-aws-blocks'; @Controller() export class SharedController { @RpcMethod() shared(): string { return 'shared'; } }\n",
            );
            await writeFile(
                join(dir, 'src', 'shared.module.ts'),
                "import { Module, forwardRef } from '@nestjs/common'; import { FeatureModule } from './feature/feature.module.js'; import { SharedController } from './shared.controller.js'; @Module({ imports: [forwardRef(() => FeatureModule)], controllers: [SharedController] }) export class SharedModule {}\n",
            );

            const result = await generate(
                {
                    rootModule: './src/app.module.ts#AppModule',
                    tsconfig: './tsconfig.json',
                    output: './src/generated/nest-blocks.ts',
                },
                dir,
            );
            assert.deepEqual(result.methods, ['featureRpc', 'inherited', 'shared']);
            const generated = await readFile(result.output, 'utf8');
            assert.equal((generated.match(/resolveController:/g) ?? []).length, 3);
            assert.match(
                generated,
                /\["inherited"\]: \{ resolveController: \(\) => import\("\.\.\/feature\/feature\.controller\.js"\)\.then\(\(module\) => module\.FeatureController\)/,
            );
            assert.match(generated, /\["featureRpc"\]: \{ resolveController:/);
            await writeFile(
                join(dir, 'src', 'app.module.ts'),
                "import { Module, forwardRef } from '@nestjs/common'; import { FeatureModule } from './feature/feature.module.js'; @Module({ imports: [forwardRef(() => { if (process.env.FEATURE) return FeatureModule; return FeatureModule; })] }) export class AppModule {}\n",
            );
            await assert.rejects(
                generate(
                    {
                        rootModule: './src/app.module.ts#AppModule',
                        tsconfig: './tsconfig.json',
                        output: './src/generated/nest-blocks.ts',
                    },
                    dir,
                ),
                /Cannot resolve imports entry "forwardRef/,
            );
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it('rejects reserved RPC names with the source location', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'nestjs-aws-blocks-reserved-'));
        try {
            await mkdir(join(dir, 'src'), { recursive: true });
            await symlink(join(process.cwd(), 'node_modules'), join(dir, 'node_modules'), 'dir');
            await writeFile(
                join(dir, 'tsconfig.json'),
                JSON.stringify({
                    compilerOptions: {
                        target: 'ES2022',
                        module: 'NodeNext',
                        moduleResolution: 'NodeNext',
                        experimentalDecorators: true,
                        emitDecoratorMetadata: true,
                        skipLibCheck: true,
                    },
                    include: ['src/**/*.ts'],
                }),
            );
            await writeFile(
                join(dir, 'src', 'app.module.ts'),
                "import { Module } from '@nestjs/common'; import { ReservedController } from './reserved.controller.js'; @Module({ controllers: [ReservedController] }) export class AppModule {}\n",
            );
            await writeFile(
                join(dir, 'src', 'reserved.controller.ts'),
                "import { Controller } from '@nestjs/common';\nimport { RpcMethod } from 'nestjs-aws-blocks';\n@Controller() export class ReservedController {\n    @RpcMethod('then') run(): string { return 'x'; }\n}\n",
            );
            await assert.rejects(
                generate(
                    {
                        rootModule: './src/app.module.ts#AppModule',
                        tsconfig: './tsconfig.json',
                        output: './src/generated/nest-blocks.ts',
                    },
                    dir,
                ),
                /RPC method name "then" is reserved .*src[\\/]reserved\.controller\.ts:4/,
            );
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it('treats third-party modules as opaque and still lists project controllers', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'nestjs-aws-blocks-third-party-'));
        try {
            await mkdir(join(dir, 'src', 'vendor'), { recursive: true });
            await symlink(join(process.cwd(), 'node_modules'), join(dir, 'node_modules'), 'dir');
            await writeFile(
                join(dir, 'tsconfig.json'),
                JSON.stringify({
                    compilerOptions: {
                        target: 'ES2022',
                        module: 'NodeNext',
                        moduleResolution: 'NodeNext',
                        experimentalDecorators: true,
                        emitDecoratorMetadata: true,
                        skipLibCheck: true,
                    },
                    include: ['src/**/*.ts'],
                }),
            );
            await writeFile(
                join(dir, 'src', 'app.module.ts'),
                "import { Module } from '@nestjs/common'; import { DiscoveryModule } from '@nestjs/core'; import { ConfigModule } from './vendor/fake-config.js'; import { FeatureModule } from './feature.module.js'; @Module({ imports: [DiscoveryModule, ConfigModule.forRoot({ isGlobal: true }), FeatureModule] }) export class AppModule {}\n",
            );
            await writeFile(
                join(dir, 'src', 'vendor', 'fake-config.d.ts'),
                'export declare class ConfigModule { static forRoot(options?: { isGlobal?: boolean }): unknown; }\n',
            );
            await writeFile(
                join(dir, 'src', 'feature.module.ts'),
                "import { Module } from '@nestjs/common'; import { FeatureController } from './feature.controller.js'; @Module({ controllers: [FeatureController] }) export class FeatureModule {}\n",
            );
            await writeFile(
                join(dir, 'src', 'feature.controller.ts'),
                "import { Controller } from '@nestjs/common'; import { RpcMethod } from 'nestjs-aws-blocks'; @Controller() export class FeatureController { @RpcMethod() listFeatures(): string[] { return []; } }\n",
            );

            const result = await generate(
                {
                    rootModule: './src/app.module.ts#AppModule',
                    tsconfig: './tsconfig.json',
                    output: './src/generated/nest-blocks.ts',
                },
                dir,
            );
            assert.deepEqual(result.methods, ['listFeatures']);
            const generated = await readFile(result.output, 'utf8');
            assert.match(generated, /FeatureController/);
            assert.doesNotMatch(generated, /DiscoveryModule|ConfigModule/);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it('includes controllers from statically analyzable dynamic module literals', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'nestjs-aws-blocks-dynamic-'));
        try {
            await mkdir(join(dir, 'src'), { recursive: true });
            await symlink(join(process.cwd(), 'node_modules'), join(dir, 'node_modules'), 'dir');
            await writeFile(join(dir, 'tsconfig.json'), defaultTsconfig);
            await writeFile(
                join(dir, 'src', 'app.module.ts'),
                "import { Module } from '@nestjs/common'; import { DynModule } from './dyn.module.js'; @Module({ imports: [DynModule.register()] }) export class AppModule {}\n",
            );
            await writeFile(
                join(dir, 'src', 'dyn.module.ts'),
                "import { Module } from '@nestjs/common'; import { DynController } from './dyn.controller.js'; @Module({}) export class DynModule { static register() { return { module: DynModule, controllers: [DynController] }; } }\n",
            );
            await writeFile(
                join(dir, 'src', 'dyn.controller.ts'),
                "import { Controller } from '@nestjs/common'; import { RpcMethod } from 'nestjs-aws-blocks'; @Controller() export class DynController { @RpcMethod() dynamicRpc(): string { return 'dyn'; } }\n",
            );
            const result = await generate(
                {
                    rootModule: './src/app.module.ts#AppModule',
                    tsconfig: './tsconfig.json',
                    output: './src/generated/nest-blocks.ts',
                },
                dir,
            );
            assert.deepEqual(result.methods, ['dynamicRpc']);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it('fails generation with a location when a dynamic module cannot be analyzed', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'nestjs-aws-blocks-dynamic-'));
        try {
            await mkdir(join(dir, 'src'), { recursive: true });
            await symlink(join(process.cwd(), 'node_modules'), join(dir, 'node_modules'), 'dir');
            await writeFile(join(dir, 'tsconfig.json'), defaultTsconfig);
            await writeFile(
                join(dir, 'src', 'app.module.ts'),
                "import { Module } from '@nestjs/common';\nimport { DynModule } from './dyn.module.js';\n@Module({ imports: [DynModule.register()] }) export class AppModule {}\n",
            );
            await writeFile(
                join(dir, 'src', 'dyn.module.ts'),
                "import { Module } from '@nestjs/common'; @Module({}) export class DynModule { static register() { return buildModule(); } }\nfunction buildModule() { return { module: DynModule, controllers: [] }; }\n",
            );
            await assert.rejects(
                generate(
                    {
                        rootModule: './src/app.module.ts#AppModule',
                        tsconfig: './tsconfig.json',
                        output: './src/generated/nest-blocks.ts',
                    },
                    dir,
                ),
                /Cannot statically analyze dynamic module DynModule\.register\(\).* src[\\/]app\.module\.ts:3/,
            );
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it('discovers nested modules and writes deterministic typed manifests', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'nestjs-aws-blocks-'));
        try {
            await mkdir(join(dir, 'src'), { recursive: true });
            await symlink(join(process.cwd(), 'node_modules'), join(dir, 'node_modules'), 'dir');
            await writeFile(
                join(dir, 'tsconfig.json'),
                JSON.stringify({
                    compilerOptions: {
                        target: 'ES2022',
                        module: 'NodeNext',
                        moduleResolution: 'NodeNext',
                        experimentalDecorators: true,
                        emitDecoratorMetadata: true,
                        skipLibCheck: true,
                    },
                    include: ['src/**/*.ts', 'aws-blocks/**/*.ts', 'frontend-types.test.ts'],
                }),
            );
            await writeFile(
                join(dir, 'src', 'app.module.ts'),
                "import { Module } from '@nestjs/common'; import { ReportsModule } from './reports.module.js'; @Module({ imports: [ReportsModule] }) export class AppModule {}\n",
            );
            await writeFile(
                join(dir, 'src', 'reports.module.ts'),
                "import { Module } from '@nestjs/common'; import { ReportsController } from './reports.controller.js'; @Module({ controllers: [ReportsController] }) export class ReportsModule {}\n",
            );
            await writeFile(
                join(dir, 'src', 'reports.controller.ts'),
                "import { Controller, UseGuards } from '@nestjs/common'; import { RpcContext as ServerContext, RpcMethod as Expose } from 'nestjs-aws-blocks'; import * as NestBlocks from 'nestjs-aws-blocks'; import type { BlocksContext } from 'nestjs-aws-blocks'; import { of, type Observable } from 'rxjs'; @Controller() export class ReportsController { @Expose() listReports(): string[] { return []; } @Expose() stream(): Observable<string> { return of('value'); } @UseGuards() @NestBlocks.RpcMethod({ name: 'details' }) getDetails(id: string, @ServerContext() context: BlocksContext, mode = 'summary'): string { return id + context.request.url.href + mode; } private helper(): void {} }\n",
            );
            const config = {
                rootModule: './src/app.module.ts#AppModule',
                tsconfig: './tsconfig.json',
                output: './src/generated/nest-blocks.ts',
            };
            const first = await generate(config, dir);
            const written = await readFile(first.output, 'utf8');
            assert.deepEqual(first.methods, ['details', 'listReports', 'stream']);
            assert.match(written, /contextParameters: \[1\]/);
            assert.match(written, /resolveController: \(\) => import/);
            assert.match(written, /import type \{ ReportsController/);
            assert.match(written, /defineRpcManifest<GeneratedRpcContract>/);
            assert.match(written, /Parameters<typeof RpcController\d+\.prototype\["getDetails"\]>\[0\]/);
            assert.doesNotMatch(written, /helper/);
            await mkdir(join(dir, 'aws-blocks'), { recursive: true });
            await writeFile(
                join(dir, 'aws-blocks', 'index.ts'),
                "import { ApiNamespace, Scope } from '@aws-blocks/blocks'; import { createNestHandlers } from 'nestjs-aws-blocks'; import type { GeneratedRpcClient } from '../src/generated/nest-blocks.js'; import { rpcManifest } from '../src/generated/nest-blocks.js'; const namespace = new ApiNamespace(new Scope('type-test'), 'api', createNestHandlers({ manifest: rpcManifest, module: async () => (await import('../src/app.module.js')).AppModule })); export const api: GeneratedRpcClient = namespace as unknown as GeneratedRpcClient;\n",
            );
            await writeFile(
                join(dir, 'frontend-types.test.ts'),
                "import { api } from 'aws-blocks'; const list: Promise<string[]> = api.listReports(); const stream: Promise<string> = api.stream(); const details: Promise<string> = api.details('id'); const detailed: Promise<string> = api.details('id', 'full'); void list; void stream; void details; void detailed; // @ts-expect-error unknown RPC names are rejected\napi.unknownMethod(); // @ts-expect-error injected context is removed from the client contract\napi.details('id', {}); // @ts-expect-error required argument is preserved\napi.details(); // @ts-expect-error internal methods stay private\napi.helper();\n",
            );
            const parsed = ts.parseJsonConfigFileContent(
                ts.readConfigFile(join(dir, 'tsconfig.json'), ts.sys.readFile).config,
                ts.sys,
                dir,
            );
            const program = ts.createProgram(parsed.fileNames, {
                ...parsed.options,
                baseUrl: dir,
                paths: {
                    'nestjs-aws-blocks': [join(process.cwd(), 'src/index.ts')],
                    'nestjs-aws-blocks/manifest': [join(process.cwd(), 'src/manifest.ts')],
                    'aws-blocks': ['aws-blocks/index.ts'],
                },
            });
            const diagnostics = ts.getPreEmitDiagnostics(program);
            assert.deepEqual(
                diagnostics.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
                [],
            );
            assert.equal((await generate(config, dir)).changed, false);
            await writeFile(first.output, `${written}// stale\n`);
            await assert.rejects(generate(config, dir, true), /manifest is stale/);
            await writeFile(
                join(dir, 'src', 'articles.module.ts'),
                "import { Module } from '@nestjs/common'; import { ArticlesController } from './articles.controller.js'; @Module({ controllers: [ArticlesController] }) export class ArticlesModule {}\n",
            );
            await writeFile(
                join(dir, 'src', 'articles.controller.ts'),
                "import { Controller } from '@nestjs/common'; import { RpcMethod } from 'nestjs-aws-blocks'; @Controller() export class ArticlesController { @RpcMethod() listReports(): string[] { return []; } }\n",
            );
            await writeFile(
                join(dir, 'src', 'app.module.ts'),
                "import { Module } from '@nestjs/common'; import { ReportsModule } from './reports.module.js'; import { ArticlesModule } from './articles.module.js'; @Module({ imports: [ReportsModule, ArticlesModule] }) export class AppModule {}\n",
            );
            await assert.rejects(
                generate(config, dir),
                /Duplicate RPC method: "listReports"[\s\S]*reports.controller.ts:1[\s\S]*articles.controller.ts:1/,
            );
            await writeFile(
                join(dir, 'src', 'articles.controller.ts'),
                "import { Controller } from '@nestjs/common'; import { RpcMethod } from 'nestjs-aws-blocks'; @Controller() export class ArticlesController { @RpcMethod() unsafe(input: { value: any }): string { return String(input.value); } }\n",
            );
            await assert.rejects(generate(config, dir), /RPC argument "input" contains any/);
            await writeFile(
                join(dir, 'src', 'articles.controller.ts'),
                "import { Controller } from '@nestjs/common'; import { RpcMethod } from 'nestjs-aws-blocks'; const dynamicName = 'runtimeName'; @Controller() export class ArticlesController { @RpcMethod(dynamicName) method(): string { return 'unsafe'; } }\n",
            );
            await assert.rejects(
                generate(config, dir),
                /RPC method name must be statically known: method at .*articles.controller.ts:1/,
            );
            await writeFile(
                join(dir, 'src', 'articles.controller.ts'),
                "import { Controller } from '@nestjs/common'; import { RpcMethod } from 'nestjs-aws-blocks'; const methodName = 'dynamic'; @Controller() export class ArticlesController { @RpcMethod() [methodName](): string { return 'unsafe'; } }\n",
            );
            await assert.rejects(generate(config, dir), /Computed method names cannot be exposed through @RpcMethod/);
            await writeFile(
                join(dir, 'src', 'articles.controller.ts'),
                "import { Controller } from '@nestjs/common'; import { RpcMethod } from 'nestjs-aws-blocks'; @Controller() export class ArticlesController { @RpcMethod() unsafe(input: Date): Promise<bigint> { return Promise.resolve(BigInt(input.getTime())); } }\n",
            );
            await assert.rejects(generate(config, dir), /RPC argument "input" uses non-JSON type Date/);
            await writeFile(
                join(dir, 'src', 'articles.controller.ts'),
                "import { Controller } from '@nestjs/common'; import { RpcMethod } from 'nestjs-aws-blocks'; @Controller() export class ArticlesController { @RpcMethod() unsafe(input: string): Promise<bigint> { return Promise.resolve(BigInt(input)); } }\n",
            );
            await assert.rejects(generate(config, dir), /RPC return value uses non-JSON type bigint/);
            await writeFile(
                join(dir, 'src', 'articles.controller.ts'),
                "import { Controller } from '@nestjs/common'; import { RpcMethod } from 'nestjs-aws-blocks'; @Controller() export class ArticlesController { @RpcMethod() unsafeSdk(): import('@aws-sdk/client-s3').GetObjectCommandOutput { throw new Error('not used'); } }\n",
            );
            await assert.rejects(generate(config, dir), /server-only dependency type GetObjectCommandOutput/);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});
