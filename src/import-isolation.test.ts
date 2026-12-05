import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';

describe('package import isolation', () => {
    it('does not load NestJS modules when the runtime entry point is imported', () => {
        const dir = mkdtempSync(path.join(os.tmpdir(), 'nestjs-aws-blocks-import-'));
        try {
            const logFile = path.join(dir, 'nest-imports.log');
            const hookFile = path.join(dir, 'hooks.mjs');
            const registerFile = path.join(dir, 'register.mjs');
            writeFileSync(
                hookFile,
                `import { appendFileSync } from 'node:fs';
export async function resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@nestjs/')) appendFileSync(process.env.NEST_IMPORT_LOG, specifier + '\\n');
    return nextResolve(specifier, context);
}
`,
            );
            writeFileSync(
                registerFile,
                `import { register } from 'node:module';
register(${JSON.stringify(pathToFileURL(hookFile).href)});
`,
            );
            const entry = new URL('./index.js', import.meta.url).href;
            execFileSync(
                process.execPath,
                [
                    '--conditions=cdk',
                    '--import',
                    pathToFileURL(registerFile).href,
                    '--input-type=module',
                    '-e',
                    `await import(${JSON.stringify(entry)});`,
                ],
                { env: { ...process.env, NEST_IMPORT_LOG: logFile }, stdio: 'pipe' },
            );
            const loaded = readLog(logFile);
            assert.deepEqual(loaded, [], `NestJS modules were loaded at import time: ${loaded.join(', ')}`);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

function readLog(file: string): string[] {
    try {
        return readFileSync(file, 'utf8')
            .split('\n')
            .filter((line) => line.length > 0);
    } catch {
        return [];
    }
}
