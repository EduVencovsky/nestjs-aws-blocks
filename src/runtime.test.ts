import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApiError, ApiNamespace, Scope } from '@aws-blocks/core';
import {
    type ArgumentMetadata,
    type CallHandler,
    type CanActivate,
    Controller,
    type DynamicModule,
    type ExceptionFilter,
    Catch,
    type ExecutionContext,
    Inject,
    Injectable,
    BadRequestException,
    InternalServerErrorException,
    Logger,
    Module,
    ParseIntPipe,
    NotFoundException,
    type NestInterceptor,
    type OnModuleDestroy,
    type PipeTransform,
    type Provider,
    type Type,
    Scope as ProviderScope,
    UseGuards,
    UseFilters,
    UseInterceptors,
    UsePipes,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE, BaseExceptionFilter } from '@nestjs/core';
import { of, throwError } from 'rxjs';
import { catchError, map, tap } from 'rxjs/operators';
import { PublicRpc, RpcArg, RpcContext, RpcMethod } from './decorators.js';
import { defineRpcManifest } from './manifest.js';
import { createNestHandlers } from './runtime.js';
import { BLOCKS_RPC_CONTEXT, type BlocksContext } from './types.js';

@Injectable()
class GreetingService {
    static writes = 0;
    greet(name: string): string {
        return `hello ${name}`;
    }
    write(): string {
        GreetingService.writes++;
        return 'written';
    }
}

@Injectable()
class RejectGuard implements CanActivate {
    canActivate(_context: ExecutionContext): boolean {
        return false;
    }
}

@Injectable()
class PassingGuard implements CanActivate {
    static readonly trace: string[] = [];

    canActivate(): boolean {
        PassingGuard.trace.push('passing');
        return true;
    }
}

@Injectable()
class ObservableGuard implements CanActivate {
    static readonly trace: string[] = [];

    canActivate(): import('rxjs').Observable<boolean> {
        ObservableGuard.trace.push('observable');
        return of(true);
    }
}

class HandlerFailure extends Error {}
class GlobalFailure extends Error {}
class ControllerFailure extends Error {}

@Catch(HandlerFailure)
@Injectable()
class RpcFailureFilter implements ExceptionFilter {
    catch(exception: HandlerFailure) {
        return { handled: true, message: exception.message };
    }
}

@Catch(GlobalFailure)
@Injectable()
class GlobalRpcFailureFilter implements ExceptionFilter {
    catch(exception: GlobalFailure) {
        return { global: true, message: exception.message };
    }
}

@Catch(ControllerFailure)
@Injectable()
class ControllerRpcFailureFilter implements ExceptionFilter {
    catch(exception: ControllerFailure) {
        return { controller: true, message: exception.message };
    }
}

@Injectable()
class ControllerPipe implements PipeTransform {
    static calls = 0;

    transform(value: unknown): unknown {
        ControllerPipe.calls++;
        return value;
    }
}

@Injectable()
class ControllerInterceptor implements NestInterceptor {
    static calls = 0;

    intercept(_context: ExecutionContext, next: { handle(): import('rxjs').Observable<unknown> }) {
        ControllerInterceptor.calls++;
        return next.handle();
    }
}

@Injectable()
class GlobalPipe implements PipeTransform {
    static calls = 0;

    transform(value: unknown): unknown {
        GlobalPipe.calls++;
        return value;
    }
}

@Injectable()
class GlobalInterceptor implements NestInterceptor {
    static calls = 0;

    intercept(_context: ExecutionContext, next: { handle(): import('rxjs').Observable<unknown> }) {
        GlobalInterceptor.calls++;
        return next.handle();
    }
}

@Injectable()
class GlobalRpcGuard implements CanActivate {
    static calls = 0;
    canActivate(context: ExecutionContext): boolean {
        assert.equal(context.getType(), 'rpc');
        GlobalRpcGuard.calls++;
        return true;
    }
}

@Injectable({ scope: ProviderScope.REQUEST })
class RequestDataService {
    constructor(@Inject(BLOCKS_RPC_CONTEXT) private readonly context: BlocksContext) {}
    requestUrl(): string {
        return this.context.request.url.toString();
    }
}

@Injectable()
class UppercasePipe implements PipeTransform {
    transform(value: unknown): unknown {
        return String(value).toUpperCase();
    }
}

@Injectable()
class PrefixInterceptor implements NestInterceptor {
    intercept(_context: ExecutionContext, next: { handle(): import('rxjs').Observable<unknown> }) {
        return next.handle().pipe(map((value) => `wrapped:${String(value)}`));
    }
}

@Controller()
@UseGuards(PassingGuard)
@UsePipes(ControllerPipe)
@UseInterceptors(ControllerInterceptor)
@UseFilters(ControllerRpcFailureFilter)
class GreetingController {
    constructor(
        private readonly service: GreetingService,
        private readonly requestData: RequestDataService,
    ) {}

    @RpcMethod()
    greet(name: string): string {
        return this.service.greet(name);
    }

    @RpcMethod('requestUrl')
    url(@RpcContext() context: BlocksContext): string {
        return context.request.url.toString();
    }

    @RpcMethod()
    middleContext(id: string, @RpcContext() context: BlocksContext, suffix: string): string {
        return `${id}:${context.request.url.hostname}:${suffix}`;
    }

    @RpcMethod()
    @UseGuards(RejectGuard)
    write(): string {
        return this.service.write();
    }

    @RpcMethod()
    contextUrl(): string {
        return this.requestData.requestUrl();
    }

    @RpcMethod()
    optionalContext(@RpcContext() context: BlocksContext, suffix = 'default'): string {
        return `${context.request.url.hostname}:${suffix}`;
    }

    @RpcMethod()
    @UsePipes(UppercasePipe)
    @UseInterceptors(PrefixInterceptor)
    transform(value: string): string {
        return value;
    }

    @RpcMethod()
    stream(): import('rxjs').Observable<string> {
        return of('emitted');
    }

    @RpcMethod()
    @UseFilters(RpcFailureFilter)
    failHandled(): never {
        throw new HandlerFailure('handled');
    }

    @RpcMethod()
    globalFail(): never {
        throw new GlobalFailure('handled globally');
    }

    @RpcMethod()
    controllerFail(): never {
        throw new ControllerFailure('handled by controller filter');
    }

    @RpcMethod()
    @UseGuards(PassingGuard, ObservableGuard)
    observableGuarded(): string {
        return 'observable-guarded';
    }

    hidden(): string {
        return 'not public';
    }
}

@Controller({ scope: ProviderScope.TRANSIENT })
class TransientController {
    private callCount = 0;

    @RpcMethod()
    nextCall(): number {
        return ++this.callCount;
    }
}

@Injectable({ scope: ProviderScope.TRANSIENT })
class TransientService {
    static nextInstance = 0;
    readonly instance = ++TransientService.nextInstance;
}

@Controller({ scope: ProviderScope.REQUEST })
class RequestScopedController {
    constructor(private readonly transientService: TransientService) {}

    @RpcMethod()
    transientInstance(): number {
        return this.transientService.instance;
    }
}

@Controller()
class RuntimeOnlyController {
    @RpcMethod()
    runtimeOnly(): string {
        return 'not generated';
    }
}

@Module({
    controllers: [GreetingController, TransientController, RequestScopedController],
    providers: [
        GreetingService,
        TransientService,
        RejectGuard,
        PassingGuard,
        ObservableGuard,
        RequestDataService,
        UppercasePipe,
        PrefixInterceptor,
        RpcFailureFilter,
        ControllerRpcFailureFilter,
        ControllerPipe,
        ControllerInterceptor,
        { provide: APP_GUARD, useClass: GlobalRpcGuard },
        { provide: APP_PIPE, useClass: GlobalPipe },
        { provide: APP_INTERCEPTOR, useClass: GlobalInterceptor },
        { provide: APP_FILTER, useClass: GlobalRpcFailureFilter },
    ],
})
class TestModule {}

@Module({ imports: [TestModule], controllers: [RuntimeOnlyController] })
class DynamicDriftModule {}

type Contract = {
    greet: (name: string) => string;
    requestUrl: () => string;
    middleContext: (id: string, suffix: string) => string;
    write: () => string;
    contextUrl: () => string;
    optionalContext: (suffix?: string) => string;
    transform: (value: string) => string;
    stream: () => string;
    failHandled: () => { handled: true; message: string };
    globalFail: () => { global: true; message: string };
    controllerFail: () => { controller: true; message: string };
    observableGuarded: () => string;
    nextCall: () => number;
    transientInstance: () => number;
};

const manifest = defineRpcManifest<Contract>({
    version: 1,
    methods: {
        greet: {
            resolveController: async () => GreetingController,
            methodName: 'greet',
            parameterCount: 1,
            requiredArguments: 1,
        },
        requestUrl: {
            resolveController: async () => GreetingController,
            methodName: 'url',
            contextParameters: [0],
            parameterCount: 1,
            requiredArguments: 0,
        },
        middleContext: {
            resolveController: async () => GreetingController,
            methodName: 'middleContext',
            contextParameters: [1],
            parameterCount: 3,
            requiredArguments: 2,
        },
        write: {
            resolveController: async () => GreetingController,
            methodName: 'write',
            parameterCount: 0,
            requiredArguments: 0,
        },
        contextUrl: {
            resolveController: async () => GreetingController,
            methodName: 'contextUrl',
            parameterCount: 0,
            requiredArguments: 0,
        },
        optionalContext: {
            resolveController: async () => GreetingController,
            methodName: 'optionalContext',
            contextParameters: [0],
            parameterCount: 2,
            requiredArguments: 0,
        },
        transform: {
            resolveController: async () => GreetingController,
            methodName: 'transform',
            parameterCount: 1,
            requiredArguments: 1,
        },
        stream: {
            resolveController: async () => GreetingController,
            methodName: 'stream',
            parameterCount: 0,
            requiredArguments: 0,
        },
        failHandled: {
            resolveController: async () => GreetingController,
            methodName: 'failHandled',
            parameterCount: 0,
            requiredArguments: 0,
        },
        globalFail: {
            resolveController: async () => GreetingController,
            methodName: 'globalFail',
            parameterCount: 0,
            requiredArguments: 0,
        },
        controllerFail: {
            resolveController: async () => GreetingController,
            methodName: 'controllerFail',
            parameterCount: 0,
            requiredArguments: 0,
        },
        observableGuarded: {
            resolveController: async () => GreetingController,
            methodName: 'observableGuarded',
            parameterCount: 0,
            requiredArguments: 0,
        },
        nextCall: {
            resolveController: async () => TransientController,
            methodName: 'nextCall',
            parameterCount: 0,
            requiredArguments: 0,
        },
        transientInstance: {
            resolveController: async () => RequestScopedController,
            methodName: 'transientInstance',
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
        url: new URL('https://example.test/rpc'),
        params: {},
    },
    response: { headers: new Headers(), status: 200, send: () => undefined },
};

/**
 * Calls a controller registered with the given global enhancer providers. `ping` runs the
 * guard, interceptor and pipe; `fail` throws ScopedFailure so the filter runs.
 */
async function callScopedEnhancers(providers: Provider[], trace: string[]): Promise<void> {
    class ScopedFailure extends Error {}
    @Controller()
    class ScopedEnhancerController {
        @RpcMethod()
        ping(value: string): string {
            return value;
        }

        @RpcMethod()
        fail(): never {
            throw new ScopedFailure('scoped');
        }
    }
    @Module({ controllers: [ScopedEnhancerController], providers })
    class ScopedEnhancerModule {}
    const scopedManifest = defineRpcManifest<{ ping: (value: string) => string; fail: () => unknown }>({
        version: 1,
        methods: {
            ping: {
                resolveController: async () => ScopedEnhancerController,
                methodName: 'ping',
                parameterCount: 1,
                requiredArguments: 1,
            },
            fail: {
                resolveController: async () => ScopedEnhancerController,
                methodName: 'fail',
                parameterCount: 0,
                requiredArguments: 0,
            },
        },
    });
    const handler = createNestHandlers({ manifest: scopedManifest, module: () => ScopedEnhancerModule });
    try {
        const client = handler(context);
        assert.equal(await client.ping('hi'), 'hi');
        assert.deepEqual(trace.splice(0), ['guard', 'interceptor', 'pipe']);
        assert.deepEqual(await client.fail(), { handled: 'scoped' });
        assert.deepEqual(trace.splice(0), ['guard', 'interceptor', 'filter']);
    } finally {
        await handler.close();
    }
}

describe('AWS Blocks handler adapter', () => {
    it('rejects static RPC methods and Nest lifecycle hooks at decoration time', () => {
        assert.throws(() => {
            class StaticRpcController {
                readonly instanceMarker = true;

                @RpcMethod()
                static hidden(): string {
                    return 'hidden';
                }
            }
            return StaticRpcController;
        }, /cannot expose static method "hidden"/);
        assert.throws(() => {
            class LifecycleRpcController {
                @RpcMethod()
                onModuleInit(): void {}
            }
            return LifecycleRpcController;
        }, /lifecycle hook "onModuleInit" cannot be exposed/);
    });

    it('rejects reserved RPC names at decoration time', () => {
        for (const name of ['then', 'constructor', '__proto__', 'toString', 'toJSON', 'prototype']) {
            assert.throws(
                () => {
                    class ReservedController {
                        @RpcMethod(name)
                        run(): string {
                            return name;
                        }
                    }
                    return ReservedController;
                },
                new RegExp(`RPC method name "${name}" is reserved`),
            );
        }
    });

    it('returns a client object that is not thenable and rejects reserved names in the manifest', async () => {
        @Controller()
        class PlainRpcController {
            @RpcMethod()
            plain(): string {
                return 'plain';
            }
        }
        @Module({ controllers: [PlainRpcController] })
        class PlainRpcModule {}
        const plainManifest = defineRpcManifest<{ plain: () => string }>({
            version: 1,
            methods: {
                plain: {
                    resolveController: async () => PlainRpcController,
                    methodName: 'plain',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
            },
        });
        const handler = createNestHandlers({ manifest: plainManifest, module: () => PlainRpcModule });
        const client = handler(context);
        assert.equal((client as unknown as { then?: unknown }).then, undefined);
        assert.equal(await Promise.resolve(client), client);
        assert.equal(await client.plain(), 'plain');
        await handler.close();

        const reservedManifest = {
            version: 1,
            methods: Object.fromEntries([
                [
                    'then',
                    {
                        resolveController: async () => PlainRpcController,
                        methodName: 'plain',
                        parameterCount: 0,
                        requiredArguments: 0,
                    },
                ],
            ]),
        };
        assert.throws(
            () =>
                createNestHandlers<{ plain: () => string }>({
                    manifest: reservedManifest as never,
                    module: () => PlainRpcModule,
                }),
            /entry "then": RPC method name is reserved/,
        );
    });

    it('rejects runtime-only decorated methods and invalid manifest schemas', async () => {
        const drifted = createNestHandlers({ manifest, module: () => DynamicDriftModule });
        await assert.rejects(
            drifted(context).greet('no') as unknown as Promise<unknown>,
            /decorated method RuntimeOnlyController\.runtimeOnly.*missing/,
        );
        await drifted.close();
        assert.throws(
            () =>
                createNestHandlers({
                    manifest: { ...manifest, version: 2 } as unknown as typeof manifest,
                    module: () => TestModule,
                }),
            /Unsupported RPC manifest/,
        );
    });

    it('runs request-scoped global enhancers registered as APP_* class providers', async () => {
        const trace: string[] = [];
        @Injectable()
        class ClassScopedGuard implements CanActivate {
            canActivate(): boolean {
                trace.push('guard');
                return true;
            }
        }
        @Injectable()
        class ClassScopedPipe implements PipeTransform {
            transform(value: unknown): unknown {
                trace.push('pipe');
                return value;
            }
        }
        @Injectable()
        class ClassScopedInterceptor implements NestInterceptor {
            intercept(_context: ExecutionContext, next: { handle(): import('rxjs').Observable<unknown> }) {
                trace.push('interceptor');
                return next.handle();
            }
        }
        @Catch()
        @Injectable()
        class ClassScopedFilter implements ExceptionFilter {
            catch(exception: Error) {
                trace.push('filter');
                return { handled: exception.message };
            }
        }
        await callScopedEnhancers(
            [
                { provide: APP_GUARD, useClass: ClassScopedGuard, scope: ProviderScope.REQUEST },
                { provide: APP_INTERCEPTOR, useClass: ClassScopedInterceptor, scope: ProviderScope.REQUEST },
                { provide: APP_PIPE, useClass: ClassScopedPipe, scope: ProviderScope.REQUEST },
                { provide: APP_FILTER, useClass: ClassScopedFilter, scope: ProviderScope.REQUEST },
            ],
            trace,
        );
    });

    it('runs request-scoped global enhancers registered as APP_* factory providers', async () => {
        const trace: string[] = [];
        await callScopedEnhancers(
            [
                {
                    provide: APP_GUARD,
                    useFactory: () => ({
                        canActivate: () => {
                            trace.push('guard');
                            return true;
                        },
                    }),
                    scope: ProviderScope.REQUEST,
                },
                {
                    provide: APP_INTERCEPTOR,
                    useFactory: () => ({
                        intercept: (
                            _context: ExecutionContext,
                            next: { handle(): import('rxjs').Observable<unknown> },
                        ) => {
                            trace.push('interceptor');
                            return next.handle();
                        },
                    }),
                    scope: ProviderScope.REQUEST,
                },
                {
                    provide: APP_PIPE,
                    useFactory: () => ({
                        transform: (value: unknown) => {
                            trace.push('pipe');
                            return value;
                        },
                    }),
                    scope: ProviderScope.REQUEST,
                },
                {
                    provide: APP_FILTER,
                    useFactory: () => ({
                        catch: (exception: Error) => {
                            trace.push('filter');
                            return { handled: exception.message };
                        },
                    }),
                    scope: ProviderScope.REQUEST,
                },
            ],
            trace,
        );
    });

    it('lets the first matching exception filter decide the outcome, even when it returns undefined', async () => {
        const trace: string[] = [];
        class SilentFailure extends Error {}
        class OtherFailure extends Error {}
        @Catch(SilentFailure)
        @Injectable()
        class SilentFilter implements ExceptionFilter {
            catch(): undefined {
                trace.push('method');
                return undefined;
            }
        }
        @Catch(SilentFailure)
        @Injectable()
        class FollowingFilter implements ExceptionFilter {
            catch(): string {
                trace.push('class');
                return 'following';
            }
        }
        @Controller()
        @UseFilters(FollowingFilter)
        class FilterOrderController {
            @RpcMethod()
            @UseFilters(SilentFilter)
            silent(): never {
                throw new SilentFailure('silent');
            }

            @RpcMethod()
            @UseFilters(SilentFilter)
            other(): never {
                throw new OtherFailure('other');
            }
        }
        @Module({ controllers: [FilterOrderController], providers: [SilentFilter, FollowingFilter] })
        class FilterOrderModule {}
        const filterManifest = defineRpcManifest<{ silent: () => unknown; other: () => unknown }>({
            version: 1,
            methods: {
                silent: {
                    resolveController: async () => FilterOrderController,
                    methodName: 'silent',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
                other: {
                    resolveController: async () => FilterOrderController,
                    methodName: 'other',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
            },
        });
        const filterOrder = createNestHandlers({ manifest: filterManifest, module: () => FilterOrderModule });
        try {
            const client = filterOrder(context);
            assert.equal(await client.silent(), undefined, 'the first matching filter returns the outcome');
            assert.deepEqual(trace, ['method'], 'later filters must not run after a matching filter');
            await assert.rejects(
                client.other() as Promise<unknown>,
                (error: unknown) => error instanceof OtherFailure && error.message === 'other',
                'a filter whose @Catch() type does not match must be skipped and the original error rethrown',
            );
            assert.deepEqual(trace, ['method'], 'a mismatched @Catch() type must not invoke any filter');
        } finally {
            await filterOrder.close();
        }
    });

    it('maps HttpException for BaseExceptionFilter subclasses without calling their catch()', async () => {
        @Injectable()
        class PlainBaseFilter extends BaseExceptionFilter {}
        @Controller()
        class BaseFilterController {
            @RpcMethod()
            @UseFilters(PlainBaseFilter)
            missing(): never {
                throw new NotFoundException('missing item');
            }
        }
        @Module({ controllers: [BaseFilterController], providers: [PlainBaseFilter] })
        class BaseFilterModule {}
        const baseManifest = defineRpcManifest<{ missing: () => unknown }>({
            version: 1,
            methods: {
                missing: {
                    resolveController: async () => BaseFilterController,
                    methodName: 'missing',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
            },
        });
        const baseFilter = createNestHandlers({ manifest: baseManifest, module: () => BaseFilterModule });
        try {
            await assert.rejects(
                baseFilter(context).missing() as Promise<unknown>,
                (error: unknown) =>
                    error instanceof ApiError && error.status === 404 && error.message === 'missing item',
            );
        } finally {
            await baseFilter.close();
        }
    });

    it('rejects wrong client argument counts as 400 before creating a controller instance', async () => {
        let constructed = 0;
        @Controller({ scope: ProviderScope.REQUEST })
        class CountedController {
            constructor() {
                constructed++;
            }

            @RpcMethod()
            echo(value: string): string {
                return value;
            }
        }
        @Module({ controllers: [CountedController] })
        class CountedModule {}
        const countedManifest = defineRpcManifest<{ echo: (value: string) => string }>({
            version: 1,
            methods: {
                echo: {
                    resolveController: async () => CountedController,
                    methodName: 'echo',
                    parameterCount: 1,
                    requiredArguments: 1,
                },
            },
        });
        const counted = createNestHandlers({ manifest: countedManifest, module: () => CountedModule });
        try {
            const client = counted(context) as unknown as { echo: (...args: unknown[]) => Promise<string> };
            await assert.rejects(
                client.echo(),
                (error: unknown) =>
                    error instanceof ApiError &&
                    error.status === 400 &&
                    /expects 1 client argument\(s\), received 0/.test(error.message),
            );
            await assert.rejects(
                client.echo('a', 'b'),
                (error: unknown) =>
                    error instanceof ApiError && error.status === 400 && /received 2/.test(error.message),
            );
            assert.equal(constructed, 0, 'argument validation must run before the controller is created');
            assert.equal(await client.echo('ok'), 'ok');
            assert.equal(constructed, 1);
        } finally {
            await counted.close();
        }
    });

    it('hides server error details and HttpException causes from RPC clients', async () => {
        @Controller()
        class ErrorDetailController {
            @RpcMethod()
            failInternal(): never {
                throw new InternalServerErrorException('db detail: password=secret');
            }

            @RpcMethod()
            failBadRequest(): never {
                throw new BadRequestException('x');
            }
        }
        @Module({ controllers: [ErrorDetailController] })
        class ErrorDetailModule {}
        const errorManifest = defineRpcManifest<{ failInternal: () => unknown; failBadRequest: () => unknown }>({
            version: 1,
            methods: {
                failInternal: {
                    resolveController: async () => ErrorDetailController,
                    methodName: 'failInternal',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
                failBadRequest: {
                    resolveController: async () => ErrorDetailController,
                    methodName: 'failBadRequest',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
            },
        });
        const errorDetails = createNestHandlers({ manifest: errorManifest, module: () => ErrorDetailModule });
        try {
            const client = errorDetails(context);
            await assert.rejects(client.failInternal() as Promise<unknown>, (error: unknown) => {
                assert.ok(error instanceof ApiError);
                assert.equal(error.status, 500);
                assert.equal(error.message, 'Internal server error');
                assert.equal(error.cause, undefined, 'the HttpException must not be attached to the RPC error');
                assert.ok(!error.message.includes('db detail'));
                return true;
            });
            await assert.rejects(client.failBadRequest() as Promise<unknown>, (error: unknown) => {
                assert.ok(error instanceof ApiError);
                assert.equal(error.status, 400);
                assert.equal(error.message, 'x');
                assert.equal(error.cause, undefined);
                return true;
            });
        } finally {
            await errorDetails.close();
        }
    });

    it('logs failures through Nest Logger without arguments, bodies or headers', async () => {
        const entries: { level: 'error' | 'warn'; message: string; stack?: string }[] = [];
        Logger.overrideLogger({
            log: () => undefined,
            debug: () => undefined,
            verbose: () => undefined,
            fatal: () => undefined,
            error: (message: unknown, stack?: unknown) =>
                entries.push({
                    level: 'error',
                    message: String(message),
                    stack: typeof stack === 'string' ? stack : undefined,
                }),
            warn: (message: unknown) => entries.push({ level: 'warn', message: String(message) }),
        });
        const secret = 'hunter2-secret-argument';
        const bearer = 'Bearer super-secret-token';
        @Controller()
        class LoggedController {
            @RpcMethod()
            @UseGuards(RejectGuard)
            login(_password: string): string {
                return 'never';
            }

            @RpcMethod()
            boom(_password: string): never {
                throw new Error('boom');
            }
        }
        @Module({ controllers: [LoggedController] })
        class LoggedModule {}
        const loggedManifest = defineRpcManifest<{
            login: (password: string) => string;
            boom: (password: string) => never;
        }>({
            version: 1,
            methods: {
                login: {
                    resolveController: async () => LoggedController,
                    methodName: 'login',
                    parameterCount: 1,
                    requiredArguments: 1,
                },
                boom: {
                    resolveController: async () => LoggedController,
                    methodName: 'boom',
                    parameterCount: 1,
                    requiredArguments: 1,
                },
            },
        });
        const logged = createNestHandlers({ manifest: loggedManifest, module: () => LoggedModule });
        const authContext: BlocksContext = {
            ...context,
            request: { ...context.request, headers: new Headers({ Authorization: bearer }) },
        };
        try {
            await assert.rejects(logged(authContext).login(secret) as unknown as Promise<unknown>, ApiError);
            assert.deepEqual(
                entries.splice(0).map((entry) => [entry.level, entry.message]),
                [['warn', 'RPC method "login" was rejected by a guard.']],
                'a guard rejection is logged once with the RPC method name',
            );

            await assert.rejects(logged(authContext).boom(secret) as unknown as Promise<unknown>, (error: unknown) => {
                assert.ok(error instanceof Error && !(error instanceof ApiError));
                return true;
            });
            const unhandled = entries.splice(0);
            assert.equal(unhandled.length, 1, 'an unhandled error is logged once');
            assert.equal(unhandled[0]?.level, 'error');
            assert.match(unhandled[0]?.message ?? '', /boom/);
            assert.match(unhandled[0]?.stack ?? '', /Error: boom/);
        } finally {
            await logged.close();
        }

        const failing = createNestHandlers({
            manifest,
            module: () => {
                throw new Error('module exploded');
            },
        });
        await assert.rejects(failing(context).greet('x') as unknown as Promise<unknown>, /Failed to initialize/);
        const initFailure = entries.splice(0);
        assert.equal(initFailure.length, 1, 'an initialization failure is logged once');
        assert.match(initFailure[0]?.message ?? '', /Failed to initialize.*module exploded/);

        const drifted = createNestHandlers({ manifest, module: () => DynamicDriftModule });
        await assert.rejects(drifted(context).greet('no') as unknown as Promise<unknown>, /missing/);
        await drifted.close();
        const mismatch = entries.splice(0);
        assert.equal(mismatch.length, 1, 'a manifest mismatch is logged once');
        assert.match(mismatch[0]?.message ?? '', /RPC manifest mismatch|missing from the generated manifest/);

        const serialized = JSON.stringify([...mismatch, ...initFailure]);
        assert.ok(!serialized.includes(secret) && !serialized.includes('super-secret-token'));
        Logger.overrideLogger(new Logger());
    });

    it('resolves controllers and class enhancers in their own host module', async () => {
        const trace: string[] = [];
        @Injectable()
        class LabelGuard implements CanActivate {
            constructor(@Inject('MODULE_LABEL') private readonly label: string) {}
            canActivate(): boolean {
                trace.push(this.label);
                return true;
            }
        }
        @Controller()
        @UseGuards(LabelGuard)
        class FirstController {
            @RpcMethod()
            first(): string {
                return 'first';
            }
        }
        @Module({
            controllers: [FirstController],
            providers: [LabelGuard, { provide: 'MODULE_LABEL', useValue: 'first-module' }],
        })
        class FirstModule {}
        @Controller()
        @UseGuards(LabelGuard)
        class SecondController {
            @RpcMethod()
            second(): string {
                return 'second';
            }
        }
        @Module({
            controllers: [SecondController],
            providers: [LabelGuard, { provide: 'MODULE_LABEL', useValue: 'second-module' }],
        })
        class SecondModule {}
        @Controller()
        class SharedController {
            constructor(@Inject('MODULE_LABEL') private readonly label: string) {}
            @RpcMethod()
            shared(): string {
                return this.label;
            }
        }
        @Module({
            controllers: [SharedController],
            providers: [{ provide: 'MODULE_LABEL', useValue: 'shared-first' }],
        })
        class SharedFirstModule {}
        @Module({
            controllers: [SharedController],
            providers: [{ provide: 'MODULE_LABEL', useValue: 'shared-second' }],
        })
        class SharedSecondModule {}
        @Module({})
        class DynamicHostModule {
            static register(label: string): DynamicModule {
                @Controller()
                class DynamicController {
                    @RpcMethod()
                    dynamic(): string {
                        return label;
                    }
                }
                return { module: DynamicHostModule, controllers: [DynamicController] };
            }
        }
        const dynamicHost = DynamicHostModule.register('dynamic');
        @Module({
            imports: [FirstModule, SecondModule, SharedFirstModule, SharedSecondModule, dynamicHost],
        })
        class SplitRootModule {}
        const splitManifest = defineRpcManifest<{
            first: () => string;
            second: () => string;
            shared: () => string;
            dynamic: () => string;
        }>({
            version: 1,
            methods: {
                first: {
                    resolveController: async () => FirstController,
                    methodName: 'first',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
                second: {
                    resolveController: async () => SecondController,
                    methodName: 'second',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
                shared: {
                    resolveController: async () => SharedController,
                    methodName: 'shared',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
                dynamic: {
                    resolveController: async () => dynamicHost.controllers?.[0] as Type<unknown>,
                    methodName: 'dynamic',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
            },
        });
        const split = createNestHandlers({ manifest: splitManifest, module: () => SplitRootModule });
        try {
            const client = split(context);
            assert.equal(await client.first(), 'first');
            assert.equal(await client.second(), 'second');
            assert.deepEqual(
                trace.splice(0),
                ['first-module', 'second-module'],
                'each module guard sees its own provider',
            );
            assert.equal(
                await client.shared(),
                'shared-first',
                'a controller class in two modules resolves in the first host module',
            );
        } finally {
            await split.close();
        }
    });

    it('runs per-parameter pipes for one argument, by class or instance', async () => {
        @Controller()
        class ArgPipeController {
            @RpcMethod()
            pick(@RpcArg(ParseIntPipe) id: number, label: string): string {
                return `${typeof id}:${id}:${label}`;
            }

            @RpcMethod()
            pickInstance(@RpcArg(new ParseIntPipe()) id: number): string {
                return `${typeof id}:${id}`;
            }
        }
        @Module({ controllers: [ArgPipeController], providers: [ParseIntPipe] })
        class ArgPipeModule {}
        const argManifest = defineRpcManifest<{
            pick: (id: string, label: string) => string;
            pickInstance: (id: string) => string;
        }>({
            version: 1,
            methods: {
                pick: {
                    resolveController: async () => ArgPipeController,
                    methodName: 'pick',
                    parameterCount: 2,
                    requiredArguments: 2,
                },
                pickInstance: {
                    resolveController: async () => ArgPipeController,
                    methodName: 'pickInstance',
                    parameterCount: 1,
                    requiredArguments: 1,
                },
            },
        });
        const argPipes = createNestHandlers({ manifest: argManifest, module: () => ArgPipeModule });
        try {
            const client = argPipes(context);
            assert.equal(await client.pick('5', '05'), 'number:5:05', 'only the decorated argument is converted');
            assert.equal(await client.pickInstance('7'), 'number:7');
            await assert.rejects(
                client.pick('abc', 'x') as unknown as Promise<unknown>,
                (error: unknown) => error instanceof ApiError && error.status === 400,
            );
        } finally {
            await argPipes.close();
        }
    });

    it('resolves each controller once for repeated calls', async () => {
        let resolverCalls = 0;
        @Controller()
        class PrecomputedController {
            @RpcMethod()
            ping(): string {
                return 'pong';
            }
        }
        @Module({ controllers: [PrecomputedController] })
        class PrecomputedModule {}
        const precomputedManifest = defineRpcManifest<{ ping: () => string }>({
            version: 1,
            methods: {
                ping: {
                    resolveController: async () => {
                        resolverCalls++;
                        return PrecomputedController;
                    },
                    methodName: 'ping',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
            },
        });
        const precomputed = createNestHandlers({ manifest: precomputedManifest, module: () => PrecomputedModule });
        try {
            const client = precomputed(context);
            for (let call = 0; call < 5; call++) assert.equal(await client.ping(), 'pong');
            assert.equal(resolverCalls, 1, 'controller resolution is computed once per application');
        } finally {
            await precomputed.close();
        }
    });

    it('closes the application only after in-flight calls settle, and starts a fresh one for later calls', async () => {
        const trace: string[] = [];
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let markStarted!: () => void;
        const started = new Promise<void>((resolve) => {
            markStarted = resolve;
        });
        @Injectable()
        class DestroyProbe implements OnModuleDestroy {
            onModuleDestroy(): void {
                trace.push('destroy');
            }
        }
        @Controller()
        class SlowController {
            @RpcMethod()
            async slow(): Promise<string> {
                markStarted();
                await gate;
                await new Promise((resolve) => setTimeout(resolve, 20));
                trace.push('finished');
                return 'done';
            }
        }
        @Module({ controllers: [SlowController], providers: [DestroyProbe] })
        class SlowModule {}
        const slowManifest = defineRpcManifest<{ slow: () => Promise<string> }>({
            version: 1,
            methods: {
                slow: {
                    resolveController: async () => SlowController,
                    methodName: 'slow',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
            },
        });
        let moduleFactoryCalls = 0;
        const slow = createNestHandlers({
            manifest: slowManifest,
            module: () => {
                moduleFactoryCalls++;
                return SlowModule;
            },
        });
        const inFlight = slow(context).slow();
        await started;
        const closing = slow.close();
        release();
        assert.equal(await inFlight, 'done', 'a call holding the application completes before it is closed');
        await closing;
        assert.deepEqual(trace, ['finished', 'destroy']);

        const duringClose = slow.close();
        const waited = slow(context).slow();
        await duringClose;
        assert.equal(await waited, 'done', 'a call made during close waits and then uses a fresh application');
        assert.equal(moduleFactoryCalls, 2, 'a fresh application is created after close');
        await slow.close();
    });

    it('allows truthy guard results and rejects falsy ones with 403', async () => {
        @Injectable()
        class ToggleGuard implements CanActivate {
            static result: unknown = true;
            canActivate(): boolean {
                return ToggleGuard.result as boolean;
            }
        }
        @Controller()
        class ToggleController {
            @RpcMethod()
            @UseGuards(ToggleGuard)
            guarded(): string {
                return 'allowed';
            }
        }
        @Module({ controllers: [ToggleController], providers: [ToggleGuard] })
        class ToggleModule {}
        const toggleManifest = defineRpcManifest<{ guarded: () => string }>({
            version: 1,
            methods: {
                guarded: {
                    resolveController: async () => ToggleController,
                    methodName: 'guarded',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
            },
        });
        const toggle = createNestHandlers({ manifest: toggleManifest, module: () => ToggleModule });
        try {
            for (const value of [1, 'ok', {}]) {
                ToggleGuard.result = value;
                assert.equal(await toggle(context).guarded(), 'allowed', `truthy guard result ${String(value)}`);
            }
            for (const value of [false, 0, null, undefined, '']) {
                ToggleGuard.result = value;
                await assert.rejects(
                    toggle(context).guarded() as unknown as Promise<unknown>,
                    (error: unknown) => error instanceof ApiError && error.status === 403,
                    `falsy guard result ${String(value)}`,
                );
            }
        } finally {
            await toggle.close();
        }
    });

    it('requires a guard or @PublicRpc() on every RPC method when requireExplicitAccess is set', async () => {
        @Controller()
        class AccessController {
            @RpcMethod()
            @UseGuards(PassingGuard)
            guarded(): string {
                return 'guarded';
            }
            @RpcMethod()
            @PublicRpc()
            open(): string {
                return 'open';
            }
        }
        @Controller()
        class UnprotectedController {
            @RpcMethod()
            unprotected(): string {
                return 'unprotected';
            }
        }
        @Module({ controllers: [AccessController], providers: [PassingGuard] })
        class AccessModule {}
        @Module({ controllers: [AccessController, UnprotectedController], providers: [PassingGuard] })
        class MixedModule {}
        @Module({
            controllers: [AccessController, UnprotectedController],
            providers: [{ provide: APP_GUARD, useClass: PassingGuard }],
        })
        class GlobalGuardModule {}
        const method = (controller: Type<unknown>, methodName: string) => ({
            resolveController: async () => controller,
            methodName,
            parameterCount: 0,
            requiredArguments: 0,
        });
        const accessManifest = defineRpcManifest<{ guarded: () => string; open: () => string }>({
            version: 1,
            methods: {
                guarded: method(AccessController, 'guarded'),
                open: method(AccessController, 'open'),
            },
        });
        const mixedManifest = defineRpcManifest<{
            guarded: () => string;
            open: () => string;
            unprotected: () => string;
        }>({
            version: 1,
            methods: {
                guarded: method(AccessController, 'guarded'),
                open: method(AccessController, 'open'),
                unprotected: method(UnprotectedController, 'unprotected'),
            },
        });

        const strict = createNestHandlers({
            manifest: accessManifest,
            module: () => AccessModule,
            requireExplicitAccess: true,
        });
        try {
            assert.equal(await strict(context).guarded(), 'guarded');
            assert.equal(await strict(context).open(), 'open');
        } finally {
            await strict.close();
        }

        const rejecting = createNestHandlers({
            manifest: mixedManifest,
            module: () => MixedModule,
            requireExplicitAccess: true,
        });
        try {
            await assert.rejects(
                rejecting(context).guarded() as unknown as Promise<unknown>,
                /RPC method "unprotected" has no guard and is not marked @PublicRpc\(\); requireExplicitAccess/,
            );
        } finally {
            await rejecting.close();
        }

        const globallyGuarded = createNestHandlers({
            manifest: mixedManifest,
            module: () => GlobalGuardModule,
            requireExplicitAccess: true,
        });
        try {
            assert.equal(await globallyGuarded(context).unprotected(), 'unprotected');
        } finally {
            await globallyGuarded.close();
        }

        const lax = createNestHandlers({ manifest: mixedManifest, module: () => MixedModule });
        try {
            assert.equal(await lax(context).unprotected(), 'unprotected');
        } finally {
            await lax.close();
        }
    });

    it('runs guards, interceptors and pipes in Nest order, with filters innermost first', async () => {
        const order: string[] = [];
        const tagGuard = (tag: string): CanActivate => ({
            canActivate: () => {
                order.push(`guard:${tag}`);
                return true;
            },
        });
        const tagPipe = (tag: string): PipeTransform => ({
            transform: (value: unknown) => {
                order.push(`pipe:${tag}`);
                return value;
            },
        });
        const tagInterceptor = (tag: string): NestInterceptor => ({
            intercept: (_context, next) => {
                order.push(`in:${tag}`);
                return next.handle().pipe(tap(() => order.push(`out:${tag}`)));
            },
        });
        @Catch(TypeError)
        class MethodTypeErrorFilter implements ExceptionFilter {
            catch(): string {
                order.push('filter:method');
                return 'method';
            }
        }
        @Catch(Error)
        class ClassErrorFilter implements ExceptionFilter {
            catch(): string {
                order.push('filter:class');
                return 'class';
            }
        }
        @Catch()
        class GlobalAnyFilter implements ExceptionFilter {
            catch(): string {
                order.push('filter:global');
                return 'global';
            }
        }
        @Controller()
        @UseGuards(tagGuard('class'))
        @UsePipes(tagPipe('class'))
        @UseInterceptors(tagInterceptor('class'))
        @UseFilters(ClassErrorFilter)
        class OrderController {
            @RpcMethod()
            @UseGuards(tagGuard('method'))
            @UsePipes(tagPipe('method'))
            @UseInterceptors(tagInterceptor('method'))
            @UseFilters(MethodTypeErrorFilter)
            run(value: string): string {
                order.push('handler');
                return value;
            }
            @RpcMethod()
            fail(): string {
                throw new RangeError('boom');
            }
        }
        @Module({
            controllers: [OrderController],
            providers: [
                ClassErrorFilter,
                MethodTypeErrorFilter,
                GlobalAnyFilter,
                { provide: APP_GUARD, useValue: tagGuard('global') },
                { provide: APP_PIPE, useValue: tagPipe('global') },
                { provide: APP_INTERCEPTOR, useValue: tagInterceptor('global') },
                { provide: APP_FILTER, useClass: GlobalAnyFilter },
            ],
        })
        class OrderModule {}
        const orderManifest = defineRpcManifest<{ run: (value: string) => string; fail: () => string }>({
            version: 1,
            methods: {
                run: {
                    resolveController: async () => OrderController,
                    methodName: 'run',
                    parameterCount: 1,
                    requiredArguments: 1,
                },
                fail: {
                    resolveController: async () => OrderController,
                    methodName: 'fail',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
            },
        });
        const ordered = createNestHandlers({ manifest: orderManifest, module: () => OrderModule });
        try {
            assert.equal(await ordered(context).run('value'), 'value');
            assert.deepEqual(order, [
                'guard:global',
                'guard:class',
                'guard:method',
                'in:global',
                'in:class',
                'in:method',
                'pipe:global',
                'pipe:class',
                'pipe:method',
                'handler',
                'out:method',
                'out:class',
                'out:global',
            ]);
            order.length = 0;
            // The method filter does not match a RangeError, so the class filter handles it and the global
            // filter never runs.
            assert.equal(await ordered(context).fail(), 'class');
            assert.deepEqual(order, ['guard:global', 'guard:class', 'in:global', 'in:class', 'filter:class']);
        } finally {
            await ordered.close();
        }
    });

    it('lets interceptors observe and rethrow handler errors, or recover from them', async () => {
        const seen: string[] = [];
        class BoomError extends Error {}
        @Injectable()
        class RethrowInterceptor implements NestInterceptor {
            intercept(_context: ExecutionContext, next: CallHandler) {
                return next.handle().pipe(
                    catchError((error: unknown) => {
                        seen.push((error as Error).message);
                        return throwError(() => error);
                    }),
                );
            }
        }
        @Injectable()
        class RecoverInterceptor implements NestInterceptor {
            intercept(_context: ExecutionContext, next: CallHandler) {
                return next.handle().pipe(catchError(() => of('recovered')));
            }
        }
        @Controller()
        class FailingController {
            @RpcMethod()
            @UseInterceptors(RethrowInterceptor)
            rethrow(): string {
                throw new BoomError('handler failed');
            }
            @RpcMethod()
            @UseInterceptors(RecoverInterceptor)
            recover(): string {
                throw new BoomError('recoverable');
            }
        }
        @Module({ controllers: [FailingController], providers: [RethrowInterceptor, RecoverInterceptor] })
        class FailingModule {}
        const failingManifest = defineRpcManifest<{ rethrow: () => string; recover: () => string }>({
            version: 1,
            methods: {
                rethrow: {
                    resolveController: async () => FailingController,
                    methodName: 'rethrow',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
                recover: {
                    resolveController: async () => FailingController,
                    methodName: 'recover',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
            },
        });
        const failing = createNestHandlers({ manifest: failingManifest, module: () => FailingModule });
        try {
            await assert.rejects(
                failing(context).rethrow() as unknown as Promise<unknown>,
                (error: unknown) => error instanceof BoomError && error.message === 'handler failed',
            );
            assert.deepEqual(seen, ['handler failed']);
            assert.equal(await failing(context).recover(), 'recovered');
        } finally {
            await failing.close();
        }
    });

    it('recovers after a failed initialization and then reuses the application it built', async () => {
        @Controller()
        class RecoveryController {
            @RpcMethod()
            ping(): string {
                return 'pong';
            }
        }
        @Module({ controllers: [RecoveryController] })
        class RecoveryModule {}
        const recoveryManifest = defineRpcManifest<{ ping: () => string }>({
            version: 1,
            methods: {
                ping: {
                    resolveController: async () => RecoveryController,
                    methodName: 'ping',
                    parameterCount: 0,
                    requiredArguments: 0,
                },
            },
        });
        let attempts = 0;
        let healthy = false;
        const recovering = createNestHandlers({
            manifest: recoveryManifest,
            module: () => {
                attempts++;
                if (!healthy) throw new Error('database unavailable');
                return RecoveryModule;
            },
        });
        try {
            await assert.rejects(recovering(context).ping() as unknown as Promise<unknown>, /Failed to initialize/);
            healthy = true;
            assert.equal(await recovering(context).ping(), 'pong');
            assert.equal(await recovering(context).ping(), 'pong');
            assert.equal(
                attempts,
                2,
                'the successful application is cached, so the module factory is not called again',
            );
        } finally {
            await recovering.close();
        }
    });

    it('fails loudly when decorator metadata is missing for a method with parameters', async () => {
        const seenMetatypes: unknown[] = [];
        @Injectable()
        class RecordingPipe implements PipeTransform {
            transform(value: unknown, metadata: ArgumentMetadata): unknown {
                seenMetatypes.push(metadata.metatype);
                return value;
            }
        }
        @Controller()
        class MetadataController {
            @RpcMethod()
            @UsePipes(RecordingPipe)
            echo(value: string): string {
                return value;
            }
        }
        @Module({ controllers: [MetadataController], providers: [RecordingPipe] })
        class MetadataModule {}
        const metadataManifest = defineRpcManifest<{ echo: (value: string) => string }>({
            version: 1,
            methods: {
                echo: {
                    resolveController: async () => MetadataController,
                    methodName: 'echo',
                    parameterCount: 1,
                    requiredArguments: 1,
                },
            },
        });
        const prototype = MetadataController.prototype as object;
        Reflect.deleteMetadata('design:paramtypes', prototype, 'echo');
        const missing = createNestHandlers({ manifest: metadataManifest, module: () => MetadataModule });
        await assert.rejects(
            missing(context).echo('hi') as unknown as Promise<unknown>,
            /decorator metadata is missing; compile with emitDecoratorMetadata/,
        );
        await missing.close();
        assert.deepEqual(seenMetatypes, [], 'validation pipes must not run without parameter metadata');

        Reflect.defineMetadata('design:paramtypes', [String, String], prototype, 'echo');
        const mismatched = createNestHandlers({ manifest: metadataManifest, module: () => MetadataModule });
        await assert.rejects(
            mismatched(context).echo('hi') as unknown as Promise<unknown>,
            /now has 2 parameter\(s\), but the manifest records 1/,
        );
        await mismatched.close();
    });

    it('uses ApiNamespace handler factory shape and lazily dispatches through Nest DI', async () => {
        GreetingService.writes = 0;
        TransientService.nextInstance = 0;
        GlobalRpcGuard.calls = 0;
        let bootstrapped = false;
        const handler = createNestHandlers({
            manifest,
            module: () => {
                bootstrapped = true;
                return TestModule;
            },
        });
        const namespace = new ApiNamespace(new Scope('test'), 'test', handler);
        type Api = typeof namespace;
        const typedResult: Awaited<ReturnType<Api['greet']>> = 'result';
        void typedResult;
        const assertTypes = (api: Api): void => {
            // @ts-expect-error unknown RPC names are rejected at compile time
            api.unknownMethod();
            // @ts-expect-error required RPC arguments are preserved
            api.greet();
        };
        void assertTypes;
        if (bootstrapped) throw new Error('Nest initialized while constructing the namespace.');
        const calls = handler(context);
        if (bootstrapped) throw new Error('Nest initialized while registering methods.');
        const greet = await calls.greet('Ada');
        const url = await calls.requestUrl();
        const middleContext = await calls.middleContext('report', 'summary');
        const requestScopedUrl = await calls.contextUrl();
        const optional = await calls.optionalContext();
        const transformed = await calls.transform('hello');
        const streamed = await calls.stream();
        const filtered = await calls.failHandled();
        const globallyFiltered = await calls.globalFail();
        const controllerFiltered = await calls.controllerFail();
        const observableGuarded = await calls.observableGuarded();
        const transientFirst = await calls.nextCall();
        const transientSecond = await calls.nextCall();
        const transientProviderFirst = await calls.transientInstance();
        const transientProviderSecond = await calls.transientInstance();
        await assert.rejects((calls.write as unknown as () => Promise<string>)(), (error: unknown) => {
            assert.ok(error instanceof ApiError);
            assert.equal(error.status, 403);
            return true;
        });
        assert.equal(GreetingService.writes, 0, 'guard rejection must prevent the controller method');
        const secondContext: BlocksContext = {
            ...context,
            request: { ...context.request, url: new URL('https://second.test/rpc') },
        };
        const secondCalls = handler(secondContext);
        const secondScopedUrl = await secondCalls.contextUrl();
        const concurrentContexts = await Promise.all(
            ['first.concurrent.test', 'second.concurrent.test'].map((hostname) => {
                const requestContext: BlocksContext = {
                    ...context,
                    request: { ...context.request, url: new URL(`https://${hostname}/rpc`) },
                };
                return handler(requestContext).contextUrl();
            }),
        );
        if (greet !== 'hello Ada') throw new Error(`Unexpected response: ${greet}`);
        if (url !== 'https://example.test/rpc') throw new Error(`Unexpected context URL: ${url}`);
        assert.equal(middleContext, 'report:example.test:summary');
        assert.equal(requestScopedUrl, 'https://example.test/rpc');
        assert.equal(optional, 'example.test:default');
        assert.equal(transformed, 'wrapped:HELLO');
        assert.equal(streamed, 'emitted', 'Observable results must resolve to their emitted RPC value');
        assert.deepEqual(filtered, { handled: true, message: 'handled' });
        assert.deepEqual(globallyFiltered, { global: true, message: 'handled globally' });
        assert.deepEqual(controllerFiltered, { controller: true, message: 'handled by controller filter' });
        assert.equal(observableGuarded, 'observable-guarded');
        assert.deepEqual(PassingGuard.trace.slice(-2), ['passing', 'passing']);
        assert.deepEqual(ObservableGuard.trace.slice(-1), ['observable']);
        assert.equal(transientFirst, 1);
        assert.equal(transientSecond, 1, 'transient controllers resolve independently for each RPC context');
        assert.equal(transientProviderFirst, 1);
        assert.equal(transientProviderSecond, 2, 'transient providers resolve independently in request contexts');
        assert.equal(secondScopedUrl, 'https://second.test/rpc', 'request context must be isolated between calls');
        assert.deepEqual(concurrentContexts, [
            'https://first.concurrent.test/rpc',
            'https://second.concurrent.test/rpc',
        ]);
        assert.ok(GlobalRpcGuard.calls >= 5, 'global guards must run for all invocations including rejected methods');
        assert.ok(GlobalPipe.calls > 0, 'APP_PIPE must execute for RPC arguments');
        assert.ok(GlobalInterceptor.calls > 0, 'APP_INTERCEPTOR must execute for RPC calls');
        assert.ok(ControllerPipe.calls > 0, 'controller-level UsePipes must execute');
        assert.ok(ControllerInterceptor.calls > 0, 'controller-level UseInterceptors must execute');
        await handler.close();
        assert.equal(await calls.greet('Grace'), 'hello Grace', 'a closed adapter can initialize a fresh context');
        await handler.close();
    });

    it('shares one lazy bootstrap among concurrent first calls and isolates adapter instances', async () => {
        let firstModuleFactoryCalls = 0;
        let secondModuleFactoryCalls = 0;
        const first = createNestHandlers({
            manifest,
            module: async () => {
                firstModuleFactoryCalls++;
                await new Promise((resolve) => setTimeout(resolve, 10));
                return TestModule;
            },
        });
        const second = createNestHandlers({
            manifest,
            module: () => {
                secondModuleFactoryCalls++;
                return TestModule;
            },
        });
        const firstCalls = first(context);
        const results = await Promise.all([firstCalls.greet('one'), firstCalls.greet('two')]);
        assert.deepEqual(results, ['hello one', 'hello two']);
        assert.equal(firstModuleFactoryCalls, 1);
        assert.equal(await second(context).greet('separate'), 'hello separate');
        assert.equal(secondModuleFactoryCalls, 1);
        await Promise.all([first.close(), second.close()]);
    });
});
