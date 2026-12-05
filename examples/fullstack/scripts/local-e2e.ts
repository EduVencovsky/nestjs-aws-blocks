import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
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

    const browserClient = await readFile(resolve('aws-blocks/client.js'), 'utf8');
    for (const serverOnlyImport of ['@nestjs/', 'nestjs-aws-blocks', 'aws-sdk', 'aws-cdk-lib']) {
        assert.ok(!browserClient.includes(serverOnlyImport), `Browser client contains server-only import: ${serverOnlyImport}`);
    }

    const response = await fetch(`http://127.0.0.1:${port}/aws-blocks/api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'api.listArticles', params: [], id: 1 }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { jsonrpc: '2.0', result: [], id: 1 });
    process.stdout.write('AWS Blocks local JSON-RPC dispatched api.listArticles through Nest successfully.\n');
} finally {
    child.kill('SIGTERM');
    await once(child, 'exit');
}
