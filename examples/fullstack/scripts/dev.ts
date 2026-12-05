import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { startDevServer } from '@aws-blocks/blocks/scripts';

// esbuild-based TS runners erase TypeScript's design:paramtypes metadata.
// Compile the application with tsc so Nest can resolve constructor tokens and
// ValidationPipe can recover DTO classes from method parameter metadata.
execFileSync(process.execPath, [resolve('node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'], {
    stdio: 'inherit',
});

await startDevServer({
    backendPath: resolve('.build/aws-blocks/index.js'),
    port: Number(process.env.PORT ?? 3000),
});
