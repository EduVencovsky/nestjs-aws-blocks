import 'reflect-metadata';
import { performance } from 'node:perf_hooks';
import { Controller, Inject, Injectable, Module, Scope, UseGuards, UseInterceptors } from '@nestjs/common';
import type { CanActivate, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { map } from 'rxjs/operators';
import { RpcMethod } from './decorators.js';
import { defineRpcManifest } from './manifest.js';
import { createNestHandlers } from './runtime.js';
import { BLOCKS_RPC_CONTEXT, type BlocksContext } from './types.js';

@Injectable()
class BenchmarkGuard implements CanActivate {
    canActivate(_context: ExecutionContext): boolean {
        return true;
    }
}

@Injectable()
class BenchmarkInterceptor implements NestInterceptor {
    intercept(_context: ExecutionContext, next: { handle(): import('rxjs').Observable<unknown> }) {
        return next.handle().pipe(map((value) => value));
    }
}

@Injectable({ scope: Scope.REQUEST })
class RequestProvider {
    constructor(@Inject(BLOCKS_RPC_CONTEXT) readonly context: BlocksContext) {}
    value(): string {
        return this.context.request.url.hostname;
    }
}

@Controller()
class BenchmarkController {
    constructor(private readonly requestProvider: RequestProvider) {}

    @RpcMethod()
    plain(): string {
        return 'ok';
    }

    @RpcMethod()
    @UseGuards(BenchmarkGuard)
    guarded(): string {
        return 'ok';
    }

    @RpcMethod()
    @UseInterceptors(BenchmarkInterceptor)
    intercepted(): string {
        return 'ok';
    }

    @RpcMethod()
    requestScoped(): string {
        return this.requestProvider.value();
    }
}

@Module({
    controllers: [BenchmarkController],
    providers: [BenchmarkGuard, BenchmarkInterceptor, RequestProvider],
})
class BenchmarkModule {}

type Contract = {
    plain: () => string;
    guarded: () => string;
    intercepted: () => string;
    requestScoped: () => string;
};

const manifest = defineRpcManifest<Contract>({
    version: 1,
    methods: {
        plain: {
            resolveController: async () => BenchmarkController,
            methodName: 'plain',
            parameterCount: 0,
            requiredArguments: 0,
        },
        guarded: {
            resolveController: async () => BenchmarkController,
            methodName: 'guarded',
            parameterCount: 0,
            requiredArguments: 0,
        },
        intercepted: {
            resolveController: async () => BenchmarkController,
            methodName: 'intercepted',
            parameterCount: 0,
            requiredArguments: 0,
        },
        requestScoped: {
            resolveController: async () => BenchmarkController,
            methodName: 'requestScoped',
            parameterCount: 0,
            requiredArguments: 0,
        },
    },
});

const context: BlocksContext = {
    request: {
        headers: new Headers(),
        body: null,
        json: async () => ({}),
        text: async () => '',
        url: new URL('https://benchmark.local/rpc'),
        params: {},
    },
    response: { headers: new Headers(), status: 200, send: () => undefined },
};

function measure(label: string, durationMs: number, iterations: number): void {
    const meanUs = (durationMs * 1000) / iterations;
    process.stdout.write(`${label}: ${meanUs.toFixed(2)} µs/call (${iterations} calls)\n`);
}

const handlers = createNestHandlers({ manifest, module: () => BenchmarkModule, logger: false });
const coldStart = performance.now();
const calls = handlers(context);
await calls.plain();
measure('Cold initialization + first dispatch', performance.now() - coldStart, 1);

const iterations = Number(process.env.BENCH_ITERATIONS ?? 1000);
for (const method of ['plain', 'guarded', 'intercepted', 'requestScoped'] as const) {
    const start = performance.now();
    for (let index = 0; index < iterations; index++) await calls[method]();
    measure(`Warm ${method}`, performance.now() - start, iterations);
}
await handlers.close();
