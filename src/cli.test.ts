import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { loadConfig } from './cli.js';

const cliPath = fileURLToPath(new URL('./cli.js', import.meta.url));

describe('nestjs-aws-blocks CLI', () => {
    it('reports --config without a path as a short error with exit code 1', () => {
        const result = spawnSync(process.execPath, [cliPath, 'generate', '--config'], { encoding: 'utf8' });
        assert.equal(result.status, 1);
        assert.match(result.stderr, /--config requires a path\./);
        assert.doesNotMatch(result.stderr, /^\s+at /m, 'the error must not print a stack trace');
    });

    it('reloads an edited JavaScript config file in the same process', async () => {
        const dir = mkdtempSync(path.join(os.tmpdir(), 'nestjs-aws-blocks-cli-'));
        try {
            const file = path.join(dir, 'nestjs-blocks.config.mjs');
            writeFileSync(
                file,
                "export default { rootModule: './src/app.module.ts#AppModule', output: 'first.ts' };\n",
            );
            assert.equal((await loadConfig(file)).output, 'first.ts');
            writeFileSync(
                file,
                "export default { rootModule: './src/app.module.ts#AppModule', output: 'second.ts' };\n",
            );
            assert.equal((await loadConfig(file)).output, 'second.ts');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('reloads an edited TypeScript config file and removes its temporary file', async () => {
        const dir = mkdtempSync(path.join(os.tmpdir(), 'nestjs-aws-blocks-cli-'));
        try {
            const file = path.join(dir, 'nestjs-blocks.config.ts');
            writeFileSync(
                file,
                "export default { rootModule: './src/app.module.ts#AppModule', output: 'first.ts' };\n",
            );
            assert.equal((await loadConfig(file)).output, 'first.ts');
            writeFileSync(
                file,
                "export default { rootModule: './src/app.module.ts#AppModule', output: 'second.ts' };\n",
            );
            assert.equal((await loadConfig(file)).output, 'second.ts');
            assert.deepEqual(readdirSync(dir), ['nestjs-blocks.config.ts']);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
