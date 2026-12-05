import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = await mkdtemp(path.join(os.tmpdir(), 'nestjs-aws-blocks-consumer-'));
const packageDir = path.join(temp, 'node_modules', 'nestjs-aws-blocks');
const tarballs = path.join(temp, 'tarballs');

try {
    await mkdir(tarballs, { recursive: true });
    execFileSync('npm', ['pack', '--pack-destination', tarballs], {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env, npm_config_cache: path.join(temp, 'npm-cache') },
    });
    const [packedFile] = await readdir(tarballs);
    const tarball = packedFile ? path.join(tarballs, packedFile) : undefined;
    assert.ok(tarball, 'npm pack did not produce a tarball');
    await writeFile(
        path.join(temp, 'package.json'),
        JSON.stringify({
            name: 'nestjs-aws-blocks-consumer',
            private: true,
            type: 'module',
            devDependencies: { typescript: `file:${path.join(root, 'node_modules/typescript')}` },
        }),
    );
    execFileSync(
        'npm',
        ['install', '--offline', '--legacy-peer-deps', '--ignore-scripts', '--no-save', '--package-lock=false', tarball],
        {
            cwd: temp,
            stdio: 'inherit',
            env: { ...process.env, npm_config_cache: path.join(temp, 'npm-cache') },
        },
    );
    for (const dependency of ['@aws-blocks', '@nestjs', 'reflect-metadata', 'rxjs']) {
        const target = path.join(temp, 'node_modules', dependency);
        await mkdir(path.dirname(target), { recursive: true });
        await symlink(path.join(root, 'node_modules', dependency), target, 'dir');
    }

    const packageJson = JSON.parse(await readFile(path.join(packageDir, 'package.json'), 'utf8'));
    assert.equal(packageJson.name, 'nestjs-aws-blocks');
    assert.equal(packageJson.dependencies?.typescript, undefined, 'TypeScript must stay out of adapter runtime dependencies');
    assert.doesNotMatch(await readFile(path.join(packageDir, 'dist/index.js'), 'utf8'), /generator\.js|typescript/);
    assert.ok(packageJson.peerDependencies?.typescript, 'typescript must be declared as a peer dependency');
    assert.equal(packageJson.peerDependenciesMeta?.typescript?.optional, true, 'typescript peer must be optional');
    for (const file of await readdir(path.join(packageDir, 'dist'))) {
        if (!file.endsWith('.js')) continue;
        assert.doesNotMatch(
            await readFile(path.join(packageDir, 'dist', file), 'utf8'),
            /sourceMappingURL/,
            `dist/${file} references a source map that is not published`,
        );
    }
    assert.ok(await readFile(path.join(packageDir, 'docs', 'limitations.md'), 'utf8'));
    assert.ok(await readFile(path.join(packageDir, 'SECURITY.md'), 'utf8'));
    await writeFile(
        path.join(temp, 'consumer.mts'),
        `import 'reflect-metadata';
import { Controller } from '@nestjs/common';
import { ApiNamespace, Scope } from '@aws-blocks/core';
import { RpcContext, RpcMethod, createNestHandlers, defineRpcManifest, type BlocksContext } from 'nestjs-aws-blocks';

@Controller()
class ExampleController {
  @RpcMethod() getReport(id: string): Promise<{ id: string; title: string }> { throw new Error(id); }
  @RpcMethod() current(@RpcContext() _context: BlocksContext): string { return 'user'; }
}
type Contract = { getReport: (id: string) => Promise<{ id: string; title: string }>; current: () => string };
const manifest = defineRpcManifest<Contract>({ version: 1, methods: {
  getReport: { resolveController: async () => ExampleController, methodName: 'getReport', parameterCount: 1, requiredArguments: 1 },
  current: { resolveController: async () => ExampleController, methodName: 'current', contextParameters: [0], parameterCount: 1, requiredArguments: 0 },
} });
const handlers = createNestHandlers({ manifest, module: () => class ConsumerModule {} });
const namespace = new ApiNamespace(new Scope('consumer'), 'api', handlers);
const result: Promise<{ id: string; title: string }> = namespace.getReport('r-1');
const current: Promise<string> = namespace.current();
void result; void current;
// @ts-expect-error invalid argument type
namespace.getReport(123);
// @ts-expect-error required argument is missing
namespace.getReport();
// @ts-expect-error context is injected on the server
namespace.current({} as BlocksContext);
// @ts-expect-error unknown method
namespace.notARealMethod();
`,
    );
    await writeFile(
        path.join(temp, 'tsconfig.json'),
        JSON.stringify({
            compilerOptions: {
                target: 'ES2022',
                module: 'NodeNext',
                moduleResolution: 'NodeNext',
                strict: true,
                experimentalDecorators: true,
                emitDecoratorMetadata: true,
                skipLibCheck: true,
                noEmit: true,
            },
            files: ['./consumer.mts'],
        }),
    );
    execFileSync(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', path.join(temp, 'tsconfig.json')], {
        cwd: temp,
        stdio: 'inherit',
    });
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      const lib = await import(${JSON.stringify(path.join(packageDir, 'dist/index.js'))});
      const config = await import(${JSON.stringify(path.join(packageDir, 'dist/config.js'))});
      const manifest = await import(${JSON.stringify(path.join(packageDir, 'dist/manifest.js'))});
      if (typeof lib.createNestHandlers !== 'function' || typeof config.defineConfig !== 'function' || typeof manifest.defineRpcManifest !== 'function') process.exit(1);
    `], { cwd: temp, stdio: 'inherit' });
    const help = execFileSync(process.execPath, [path.join(packageDir, 'dist/cli.js'), '--help'], {
        cwd: temp,
        encoding: 'utf8',
    });
    assert.match(help, /Usage: nestjs-aws-blocks <generate\|check\|watch>/);
    console.log('Packed consumer declarations and runtime exports verified.');
} finally {
    await rm(temp, { recursive: true, force: true });
}
