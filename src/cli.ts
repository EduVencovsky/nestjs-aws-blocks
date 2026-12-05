#!/usr/bin/env node
import { type FSWatcher, watch as fsWatch } from 'node:fs';
import { realpathSync } from 'node:fs';
import { readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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

/** Temporary files written next to a TypeScript config start with this prefix; the watcher ignores them. */
const TEMPORARY_CONFIG_PREFIX = '.nestjs-aws-blocks-config-';
let configLoadCount = 0;

/**
 * Loads a config file. Every call imports a new module instance: TypeScript configs are
 * transpiled to a uniquely named temporary file and JavaScript configs get a unique URL
 * query, because Node caches ES modules by URL.
 */
export async function loadConfig(configPath: string): Promise<NestBlocksConfig> {
    const loadId = ++configLoadCount;
    let loaded: { default?: NestBlocksConfig };
    if (/\.tsx?$/.test(configPath)) {
        const ts = await loadTypeScript();
        const source = await readFile(configPath, 'utf8');
        const compiled = ts.transpileModule(source, {
            compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        }).outputText;
        const temporary = resolve(dirname(configPath), `${TEMPORARY_CONFIG_PREFIX}${process.pid}-${loadId}.mjs`);
        await writeFile(temporary, compiled, 'utf8');
        try {
            loaded = await import(`${pathToFileURL(temporary).href}?load=${loadId}`);
        } finally {
            await unlink(temporary).catch(() => undefined);
        }
    } else {
        loaded = await import(`${pathToFileURL(configPath).href}?load=${loadId}`);
    }
    if (!loaded.default || typeof loaded.default.rootModule !== 'string')
        throw new Error(`Invalid config ${configPath}: expected a default export with rootModule.`);
    return loaded.default;
}

async function run(): Promise<void> {
    const args = process.argv.slice(2);
    const command = args[0] ?? 'help';
    const configIndex = args.indexOf('--config');
    const configArg = configIndex >= 0 ? args[configIndex + 1] : undefined;
    if (configIndex >= 0 && !configArg) throw new Error('--config requires a path.');
    const configPath = resolve(configArg ?? 'nestjs-blocks.config.ts');
    if (command === 'help' || command === '--help' || command === '-h') {
        process.stdout.write('Usage: nestjs-aws-blocks <generate|check|watch> [--config path]\n');
        return;
    }
    if (!['generate', 'check', 'watch'].includes(command)) throw new Error(`Unknown command "${command}".`);
    let config = await loadConfig(configPath);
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
    // The program from the previous generation is passed back to TypeScript as `oldProgram`.
    let previousProgram: import('typescript').Program | undefined;
    // Absolute path of the generated file; the watcher ignores its own writes to it.
    let generatedOutput: string | undefined;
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
                config = await loadConfig(configPath);
                const result = await generate(config, process.cwd(), false, { oldProgram: previousProgram });
                previousProgram = result.program;
                generatedOutput = result.output;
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
                [
                    'node_modules',
                    '.git',
                    'dist',
                    'test-dist',
                    'coverage',
                    '.cache',
                    '.turbo',
                    'cdk.out',
                    '.build',
                    '.blocks',
                    '.blocks-sandbox',
                ].includes(entry.name)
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
                            const changedPath = file ? resolve(directory, file.toString()) : undefined;
                            // Ignore the generator's own writes and the temporary config file this process writes.
                            if (
                                changedPath &&
                                (isGeneratorTemporary(generatedOutput, changedPath) ||
                                    basename(changedPath).startsWith(TEMPORARY_CONFIG_PREFIX))
                            )
                                return;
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

/** True for the generated file and the temporary file the generator writes before renaming it. */
function isGeneratorTemporary(output: string | undefined, changedPath: string): boolean {
    return output !== undefined && (changedPath === output || changedPath.startsWith(`${output}.tmp-`));
}

function isMainModule(): boolean {
    const entry = process.argv[1];
    if (!entry) return false;
    try {
        // The package bin is a symlink, so compare resolved paths.
        return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
    } catch {
        return false;
    }
}

if (isMainModule()) {
    run().catch((error: unknown) => {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 1;
    });
}
