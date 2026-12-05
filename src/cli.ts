#!/usr/bin/env node
import { type FSWatcher, watch as fsWatch } from 'node:fs';
import { readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { NestBlocksConfig } from './config.js';

async function loadTypeScript(): Promise<typeof import('typescript')> {
    try {
        return await import('typescript');
    } catch (cause) {
        throw new Error(
            'The manifest generator requires TypeScript. Install it in your application with "npm install --save-dev typescript".',
            { cause },
        );
    }
}

const args = process.argv.slice(2);
const command = args[0] ?? 'help';
const configIndex = args.indexOf('--config');
const configArg = configIndex >= 0 ? args[configIndex + 1] : 'nestjs-blocks.config.ts';
if (configIndex >= 0 && !configArg) throw new Error('--config requires a path.');
const configPath = resolve(configArg ?? 'nestjs-blocks.config.ts');

async function loadConfig(): Promise<NestBlocksConfig> {
    let loaded: { default?: NestBlocksConfig };
    if (/\.tsx?$/.test(configPath)) {
        const ts = await loadTypeScript();
        const source = await readFile(configPath, 'utf8');
        const compiled = ts.transpileModule(source, {
            compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        }).outputText;
        const temporary = resolve(dirname(configPath), `.nestjs-blocks-config-${process.pid}.mjs`);
        await writeFile(temporary, compiled, 'utf8');
        try {
            loaded = await import(pathToFileURL(temporary).href);
        } finally {
            await unlink(temporary).catch(() => undefined);
        }
    } else {
        loaded = await import(pathToFileURL(configPath).href);
    }
    if (!loaded.default || typeof loaded.default.rootModule !== 'string')
        throw new Error(`Invalid config ${configPath}: expected a default export with rootModule.`);
    return loaded.default;
}

async function run(): Promise<void> {
    if (command === 'help' || command === '--help' || command === '-h') {
        process.stdout.write('Usage: nestjs-aws-blocks <generate|check|watch> [--config path]\n');
        return;
    }
    if (!['generate', 'check', 'watch'].includes(command)) throw new Error(`Unknown command "${command}".`);
    let config = await loadConfig();
    await loadTypeScript();
    const { generate } = await import('./generator.js');
    if (command !== 'watch') {
        const result = await generate(config, process.cwd(), command === 'check');
        process.stdout.write(
            command === 'check'
                ? `RPC manifest is current (${result.methods.length} methods).\n`
                : `${result.changed ? 'Generated' : 'Up to date'} ${result.output} (${result.methods.length} methods).\n`,
        );
        return;
    }
    let running = false;
    let pending = false;
    let stopped = false;
    const execute = async (): Promise<void> => {
        if (stopped) return;
        if (running) {
            pending = true;
            return;
        }
        running = true;
        do {
            pending = false;
            try {
                config = await loadConfig();
                const result = await generate(config);
                process.stdout.write(`Generated ${result.output} (${result.methods.length} methods).\n`);
            } catch (error) {
                process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
            }
        } while (pending && !stopped);
        running = false;
    };
    await execute();
    const root = process.cwd();
    const watchers = new Map<string, FSWatcher>();
    let debounce: NodeJS.Timeout | undefined;
    let refreshPromise: Promise<void> | undefined;
    const collectDirectories = async (directory: string, found: Set<string>): Promise<void> => {
        found.add(directory);
        const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
            if (
                !entry.isDirectory() ||
                ['node_modules', '.git', 'dist', 'test-dist', 'coverage', '.cache', '.turbo', 'cdk.out'].includes(
                    entry.name,
                )
            )
                continue;
            await collectDirectories(resolve(directory, entry.name), found);
        }
    };
    const refreshWatchers = (): Promise<void> => {
        if (stopped) return Promise.resolve();
        if (refreshPromise) return refreshPromise;
        refreshPromise = (async () => {
            const directories = new Set<string>();
            await collectDirectories(root, directories);
            for (const [directory, watcher] of watchers) {
                if (!directories.has(directory)) {
                    watcher.close();
                    watchers.delete(directory);
                }
            }
            if (stopped) return;
            for (const directory of directories) {
                if (stopped) return;
                if (watchers.has(directory)) continue;
                try {
                    watchers.set(
                        directory,
                        fsWatch(directory, (event, file) => {
                            if (stopped) return;
                            const relevantFile =
                                !file || /\.[cm]?[jt]sx?$/.test(file.toString()) || file.toString().endsWith('.json');
                            if (!relevantFile && event !== 'rename') return;
                            clearTimeout(debounce);
                            debounce = setTimeout(() => {
                                if (stopped) return;
                                void refreshWatchers();
                                if (relevantFile || event === 'rename') void execute();
                            }, 80);
                        }),
                    );
                } catch {
                    /* directory may have been removed between scan and watch */
                }
            }
        })().finally(() => {
            refreshPromise = undefined;
        });
        return refreshPromise;
    };
    await refreshWatchers();
    const closeWatchers = (): void => {
        stopped = true;
        clearTimeout(debounce);
        for (const watcher of watchers.values()) watcher.close();
        watchers.clear();
    };
    process.once('SIGINT', closeWatchers);
    process.once('SIGTERM', closeWatchers);
    process.stdout.write('Watching TypeScript sources. Press Ctrl+C to stop.\n');
}

run().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
});
