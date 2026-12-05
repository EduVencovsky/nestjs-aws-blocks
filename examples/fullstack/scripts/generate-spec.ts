import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { writeSpec } from '@aws-blocks/blocks/scripts';

const specPath = resolve('aws-blocks/blocks.spec.json');
await writeSpec(resolve('aws-blocks/index.ts'), specPath);
const spec = JSON.parse(await readFile(specPath, 'utf8')) as {
    methods: Array<{ name: string; params: Array<{ name: string; schema: { type?: string; $ref?: string } }> }>;
};
const apiMethods = spec.methods.filter(({ name }) => name.startsWith('api.'));
assert.deepEqual(
    apiMethods.map(({ name }) => name),
    [
        'api.createArticle',
        'api.createReport',
        'api.getReport',
        'api.listArticles',
        'api.listMyReports',
        'api.listReports',
    ],
    'AWS Blocks OpenRPC generation must discover every generated Nest RPC method.',
);
assert.deepEqual(spec.methods.find(({ name }) => name === 'api.getReport')?.params, [
    { name: 'id', required: true, schema: { type: 'string' } },
]);
assert.equal(spec.methods.find(({ name }) => name === 'api.createReport')?.params.length, 1);
