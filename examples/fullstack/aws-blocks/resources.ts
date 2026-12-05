import { AuthCognito, DistributedTable, type Scope } from '@aws-blocks/blocks';
import { z } from 'zod';

export const reportSchema = z.object({
    id: z.string(),
    owner: z.string(),
    title: z.string().min(1).max(160),
});

export const articleSchema = z.object({
    id: z.string(),
    title: z.string().min(1).max(160),
    body: z.string(),
});

export function createResources(scope: Scope) {
    return {
        auth: new AuthCognito(scope, 'auth', { groups: ['admins', 'members'] }),
        reportsTable: new DistributedTable(scope, 'reports', {
            schema: reportSchema,
            key: { partitionKey: 'id' },
        }),
        articlesTable: new DistributedTable(scope, 'articles', {
            schema: articleSchema,
            key: { partitionKey: 'id' },
        }),
    };
}

export type AppResources = ReturnType<typeof createResources>;
