import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApiNamespace, DistributedTable, Scope } from '@aws-blocks/blocks';
import { createLambdaHandler } from '@aws-blocks/blocks/lambda-handler';
import type { CanActivate, DynamicModule, ExecutionContext } from '@nestjs/common';
import {
    Controller,
    Inject,
    Injectable,
    Module,
    UnauthorizedException,
    UseGuards,
    UsePipes,
    ValidationPipe,
} from '@nestjs/common';
import { IsString } from 'class-validator';
import { z } from 'zod';
import { RpcContext, RpcMethod } from './decorators.js';
import { defineRpcManifest } from './manifest.js';
import { createNestHandlers, getBlocksContext } from './runtime.js';
import type { BlocksContext } from './types.js';

const reportSchema = z.object({ id: z.string(), title: z.string() });
const reportsTable = new DistributedTable(new Scope('nestjs-aws-blocks-integration'), 'reports', {
    schema: reportSchema,
    key: { partitionKey: 'id' },
});
const REPORTS_TABLE = Symbol('REPORTS_TABLE');

class CreateReportDto {
    @IsString()
    id!: string;

    @IsString()
    title!: string;
}

@Injectable()
class ReportsService {
    constructor(@Inject(REPORTS_TABLE) private readonly table: typeof reportsTable) {}

    async create(input: z.infer<typeof reportSchema>) {
        await this.table.put(input);
        return input;
    }

    find(id: string) {
        return this.table.get({ id });
    }
}

@Injectable()
class IntegrationAuthGuard implements CanActivate {
    async canActivate(context: ExecutionContext): Promise<boolean> {
        const blocksContext = getBlocksContext(context);
        if (blocksContext.request.headers.get('authorization') !== 'Bearer valid-test-token') {
            throw new UnauthorizedException();
        }
        return true;
    }
}

@Controller('reports')
class IntegrationReportsController {
    constructor(private readonly reports: ReportsService) {}

    @RpcMethod()
    @UseGuards(IntegrationAuthGuard)
    @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
    createReport(input: CreateReportDto) {
        return this.reports.create(input);
    }

    @RpcMethod()
    @UseGuards(IntegrationAuthGuard)
    getReport(id: string) {
        return this.reports.find(id);
    }

    @RpcMethod()
    requestUrl(@RpcContext() context: BlocksContext) {
        return context.request.url.href;
    }
}

@Module({
    controllers: [IntegrationReportsController],
    providers: [ReportsService, IntegrationAuthGuard],
})
class IntegrationAppModule {
    static register(): DynamicModule {
        return {
            module: IntegrationAppModule,
            providers: [{ provide: REPORTS_TABLE, useValue: reportsTable }],
        };
    }
}

type IntegrationApi = {
    createReport: (input: CreateReportDto) => Promise<z.infer<typeof reportSchema>>;
    getReport: (id: string) => Promise<z.infer<typeof reportSchema> | null>;
    requestUrl: () => Promise<string>;
};

const rpcManifest = defineRpcManifest<IntegrationApi>({
    version: 1,
    methods: {
        createReport: {
            resolveController: async () => IntegrationReportsController,
            methodName: 'createReport',
            parameterCount: 1,
            requiredArguments: 1,
        },
        getReport: {
            resolveController: async () => IntegrationReportsController,
            methodName: 'getReport',
            parameterCount: 1,
            requiredArguments: 1,
        },
        requestUrl: {
            resolveController: async () => IntegrationReportsController,
            methodName: 'requestUrl',
            contextParameters: [0],
            parameterCount: 1,
            requiredArguments: 0,
        },
    },
});

const apiHandler = new ApiNamespace(
    new Scope('nestjs-aws-blocks-api'),
    'api',
    createNestHandlers({ manifest: rpcManifest, module: () => IntegrationAppModule.register() }),
);
const lambda = createLambdaHandler(async () => ({ api: apiHandler }));

async function call(method: string, args: unknown[], authorization?: string) {
    const response = await lambda({
        httpMethod: 'POST',
        path: '/aws-blocks/api',
        headers: {
            host: 'localhost:3000',
            ...(authorization ? { authorization } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', method: `api.${method}`, params: args, id: 1 }),
    });
    return { statusCode: response.statusCode, body: JSON.parse(response.body) as Record<string, unknown> };
}

describe('real AWS Blocks transport and resources', () => {
    it('invokes Nest through the AWS Blocks JSON-RPC Lambda handler and local table mock', async () => {
        for (const method of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
            const unregistered = await call(method, []);
            assert.equal(
                (unregistered.body.error as { code: number }).code,
                -32601,
                `Object prototype member "${method}" must not be exposed as an RPC method`,
            );
        }

        const id = `report-${crypto.randomUUID()}`;
        const denied = await call('createReport', [{ id, title: 'must not be written' }]);
        assert.equal(denied.statusCode, 200, 'Blocks carries RPC errors in a successful HTTP response');
        assert.equal((denied.body.error as { code: number }).code, 401);
        assert.equal(await reportsTable.get({ id }), null, 'a rejected guard must prevent a table write');

        const invalid = await call('createReport', [{ id: 42, title: 'invalid' }], 'Bearer valid-test-token');
        assert.equal((invalid.body.error as { code: number }).code, 400);
        assert.equal(await reportsTable.get({ id: '42' }), null, 'validation must prevent invalid writes');

        const accepted = await call(
            'createReport',
            [{ id, title: 'authorized', internal: 'stripped' }],
            'Bearer valid-test-token',
        );
        assert.equal(accepted.statusCode, 200);
        assert.deepEqual(accepted.body.result, { id, title: 'authorized' });

        const read = await call('getReport', [id], 'Bearer valid-test-token');
        assert.deepEqual(read.body.result, { id, title: 'authorized' });

        const contextResult = await call('requestUrl', []);
        assert.equal(contextResult.body.result, 'https://localhost:3000/aws-blocks/api');
    });
});
