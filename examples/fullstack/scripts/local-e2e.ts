import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { build } from 'esbuild';
import { createServer } from 'node:net';
import { resolve } from 'node:path';

const portServer = createServer();
portServer.listen(0, '127.0.0.1');
await once(portServer, 'listening');
const address = portServer.address();
if (!address || typeof address === 'string') throw new Error('Could not allocate a local test port.');
const port = address.port;
await new Promise<void>((resolveClose, rejectClose) =>
    portServer.close((error) => (error ? rejectClose(error) : resolveClose())),
);

const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/dev.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), BLOCKS_DEV_QUIET: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    logs += chunk;
});
child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    logs += chunk;
});

try {
    await new Promise<void>((resolveStartup, rejectStartup) => {
        const timeout = setTimeout(() => rejectStartup(new Error(`Local server timed out.\n${logs}`)), 90_000);
        const checkReady = (): void => {
            if (logs.includes(`AWS Blocks local server running on http://localhost:${port}`)) {
                clearTimeout(timeout);
                resolveStartup();
            }
        };
        child.stdout.on('data', checkReady);
        child.stderr.on('data', checkReady);
        child.once('error', rejectStartup);
        child.once('exit', (code) => {
            clearTimeout(timeout);
            rejectStartup(new Error(`Local server exited before becoming ready (${code}).\n${logs}`));
        });
        checkReady();
    });

    // Bundle the browser client the way a frontend build would, then check the modules that were included.
    const browserBundle = await build({
        entryPoints: [resolve('aws-blocks/client.js')],
        bundle: true,
        write: false,
        metafile: true,
        platform: 'browser',
        format: 'esm',
        logLevel: 'silent',
    });
    const bundledInputs = Object.keys(browserBundle.metafile.inputs);
    assert.ok(bundledInputs.length > 0, 'The browser bundle contains no modules.');
    for (const serverOnlyPackage of ['@nestjs/', 'reflect-metadata/', 'nestjs-aws-blocks/', 'aws-sdk/', 'aws-cdk-lib/']) {
        const included = bundledInputs.find((input) => input.includes(`node_modules/${serverOnlyPackage}`));
        assert.equal(included, undefined, `Browser bundle includes server-only package: ${serverOnlyPackage}`);
    }

    const response = await fetch(`http://127.0.0.1:${port}/aws-blocks/api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'api.listArticles', params: [], id: 1 }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { jsonrpc: '2.0', result: [], id: 1 });
    process.stdout.write('AWS Blocks local JSON-RPC dispatched api.listArticles through Nest successfully.\n');

    // listReports is guarded by the real AuthCognito guard. Without a session cookie the call must fail.
    const unauthenticated = await fetch(`http://127.0.0.1:${port}/aws-blocks/api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'api.listReports', params: [], id: 2 }),
    });
    const unauthenticatedBody = (await unauthenticated.json()) as {
        result?: unknown;
        error?: { code?: unknown; message?: unknown };
    };
    assert.equal(unauthenticatedBody.result, undefined, 'An unauthenticated call to a guarded method returned a result.');
    assert.equal(unauthenticatedBody.error?.code, 401, 'The guard must reject an unauthenticated call with 401.');
    assert.equal(unauthenticatedBody.error?.message, 'Authentication required');
    process.stdout.write('AWS Blocks local JSON-RPC rejected an unauthenticated api.listReports call.\n');
} finally {
    child.kill('SIGTERM');
    await once(child, 'exit');
}
