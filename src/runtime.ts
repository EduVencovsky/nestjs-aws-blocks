import { ApiError, type ApiHandler } from '@aws-blocks/core';
import type { ApplicationConfig } from '@nestjs/core';
import type {
    ArgumentMetadata,
    ArgumentsHost,
    DynamicModule,
    ExceptionFilter,
    ExecutionContext,
    INestApplicationContext,
    NestInterceptor,
    PipeTransform,
    Type,
} from '@nestjs/common';
import { defer, from, isObservable, lastValueFrom, of } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import {
    getRpcArgPipes,
    getRpcContextParameters,
    getRpcMethodMetadata,
    isPublicRpcMethod,
    isReservedRpcName,
} from './decorators.js';
import { getApplicationConfig } from './nest-compat.js';
import { BLOCKS_RPC_CONTEXT, type BlocksContext, type RpcClientContract, type RpcManifest } from './types.js';

const blocksContexts = new WeakMap<ExecutionContext, BlocksContext>();
type AnyMethod = (...args: never[]) => unknown;

interface NestRuntime {
    common: typeof import('@nestjs/common');
    core: typeof import('@nestjs/core');
    constants: typeof import('@nestjs/common/constants.js');
}
let nestRuntimePromise: Promise<NestRuntime> | undefined;
let loadedNest: NestRuntime | undefined;
const LOGGER_CONTEXT = 'NestjsAwsBlocks';

/**
 * Loads NestJS on first use so that importing this package does not load Nest.
 * The promise is cached; a failed load is retried on the next call.
 */
function loadNest(): Promise<NestRuntime> {
    nestRuntimePromise ??= Promise.all([
        import('@nestjs/common'),
        import('@nestjs/core'),
        import('@nestjs/common/constants.js'),
    ])
        .then(([common, core, constants]) => {
            loadedNest = { common, core, constants };
            return loadedNest;
        })
        .catch((error: unknown) => {
            nestRuntimePromise = undefined;
            throw error;
        });
    return nestRuntimePromise;
}

/**
 * Writes an adapter diagnostic through Nest's Logger. Only the message and stack are written; callers
 * never pass RPC arguments, request bodies, headers or tokens. Nothing is written before Nest loads.
 */
function writeLog(level: 'error' | 'warn', message: string, stack?: string): void {
    if (!loadedNest) return;
    const logger = new loadedNest.common.Logger(LOGGER_CONTEXT);
    if (level === 'error') logger.error(message, stack);
    else logger.warn(message);
}

function describeError(error: unknown): { message: string; stack?: string } {
    return error instanceof Error ? { message: error.message, stack: error.stack } : { message: String(error) };
}

/**
 * Selects a module context by class. Nest throws UnknownModuleException for dynamic module
 * classes (their token includes the module metadata), so any failure here means "no static host".
 */
function selectHostModule(
    app: INestApplicationContext,
    host: Type<unknown> | undefined,
): INestApplicationContext | undefined {
    if (!host) return undefined;
    try {
        return app.select(host);
    } catch {
        return undefined;
    }
}

/** Returns the AWS Blocks context passed to a Nest RPC guard or interceptor. */
export function getBlocksContext(context: ExecutionContext): BlocksContext {
    const blocksContext = blocksContexts.get(context);
    if (!blocksContext) throw new TypeError('ExecutionContext was not created by nestjs-aws-blocks.');
    return blocksContext;
}

export interface CreateNestHandlersOptions<T extends Record<string, (...args: never[]) => unknown>> {
    manifest: RpcManifest<T>;
    module: () => Type<unknown> | DynamicModule | Promise<Type<unknown> | DynamicModule>;
    /** `true` enables Nest's full default logger. By default only Nest errors and warnings are written. */
    logger?: boolean;
    /**
     * `true` fails initialization when an RPC method has no guard (global, controller or method) and no
     * `@PublicRpc()` marker. A guard is checked for presence only; this option does not verify what it enforces.
     */
    requireExplicitAccess?: boolean;
}

export type NestHandlerFactory<T extends Record<string, (...args: never[]) => unknown>> = ApiHandler<
    RpcClientContract<T>
> & {
    /** Closes the lazily created Nest context and permits a later invocation to initialize a fresh one. */
    close(): Promise<void>;
};

class RpcExecutionContext implements ExecutionContext {
    constructor(
        private readonly controller: Type<unknown>,
        private readonly handler: AnyMethod,
        private readonly args: readonly unknown[],
        private readonly blocksContext: BlocksContext,
        private readonly rpcName: string,
    ) {}
    getClass<T = unknown>(): Type<T> {
        return this.controller as Type<T>;
    }
    getHandler(): AnyMethod {
        return this.handler;
    }
    getType<TContext extends string = 'rpc'>(): TContext {
        return 'rpc' as TContext;
    }
    getArgs<T extends readonly unknown[] = readonly unknown[]>(): T {
        return this.args as T;
    }
    getArgByIndex<T = unknown>(index: number): T {
        return this.args[index] as T;
    }
    switchToRpc() {
        return {
            getData: <T = unknown>() => this.args as T,
            getContext: <T = unknown>() => this.blocksContext as T,
        };
    }
    switchToHttp(): ReturnType<ArgumentsHost['switchToHttp']> {
        throw new Error('HTTP arguments are unavailable for an RPC execution context.');
    }
    switchToWs(): ReturnType<ArgumentsHost['switchToWs']> {
        throw new Error('WebSocket arguments are unavailable for an RPC execution context.');
    }
    getRpcMethodName(): string {
        return this.rpcName;
    }
}

interface EnhancerMetadata {
    readonly guards: readonly (Type<unknown> | { canActivate: AnyMethod })[];
    readonly pipes: readonly (Type<PipeTransform> | PipeTransform)[];
    readonly interceptors: readonly (Type<NestInterceptor> | NestInterceptor)[];
    readonly filters: readonly (Type<ExceptionFilter> | ExceptionFilter)[];
}

interface PreparedMethod {
    readonly token: Type<unknown>;
    readonly methodName: string;
    /** Module context that hosts the controller; undefined for dynamic-module hosts. */
    readonly hostModule: INestApplicationContext | undefined;
    readonly contextPositions: readonly number[];
    readonly maxClientArgs: number;
    readonly paramTypes: readonly unknown[];
    readonly classEnhancers: EnhancerMetadata;
    readonly methodEnhancers: EnhancerMetadata;
    readonly argumentPipes: ReadonlyMap<number, readonly unknown[]>;
    readonly isPublic: boolean;
}

interface RpcRuntime {
    readonly app: INestApplicationContext;
    readonly applicationConfig: ApplicationConfig;
    readonly methods: ReadonlyMap<string, PreparedMethod>;
}

function readEnhancerMetadata(target: object, constants: NestRuntime['constants']): EnhancerMetadata {
    const read = <T>(key: string): readonly T[] => (Reflect.getMetadata(key, target) as T[] | undefined) ?? [];
    return {
        guards: read(constants.GUARDS_METADATA),
        pipes: read(constants.PIPES_METADATA),
        interceptors: read(constants.INTERCEPTORS_METADATA),
        filters: read(constants.EXCEPTION_FILTERS_METADATA),
    };
}

/** Creates a synchronous AWS Blocks handler factory; Nest starts on first RPC call. */
export function createNestHandlers<T extends Record<string, (...args: never[]) => unknown>>(
    options: CreateNestHandlersOptions<T>,
): NestHandlerFactory<T> {
    const manifest = options?.manifest;
    if (manifest?.version !== 1 || !manifest.methods || typeof manifest.methods !== 'object') {
        throw new TypeError('Unsupported RPC manifest; expected manifest version 1 with a methods object.');
    }
    for (const [name, descriptor] of Object.entries(manifest.methods)) {
        if (!descriptor || typeof descriptor !== 'object') {
            throw new TypeError(`Invalid RPC manifest entry "${name}": expected an object descriptor.`);
        }
        const positions = descriptor.contextParameters ?? [];
        if (
            !Number.isInteger(descriptor.parameterCount) ||
            descriptor.parameterCount < 0 ||
            !Number.isInteger(descriptor.requiredArguments) ||
            descriptor.requiredArguments < 0 ||
            !Array.isArray(positions) ||
            descriptor.requiredArguments > descriptor.parameterCount - positions.length ||
            positions.some(
                (position, index) =>
                    !Number.isInteger(position) ||
                    position < 0 ||
                    position >= descriptor.parameterCount ||
                    (index > 0 && position <= (positions[index - 1] ?? -1)),
            )
        ) {
            throw new TypeError(`Invalid RPC manifest entry "${name}": argument metadata is inconsistent.`);
        }
        if (isReservedRpcName(name)) {
            throw new TypeError(`Invalid RPC manifest entry "${name}": RPC method name is reserved.`);
        }
        if (
            typeof descriptor.methodName !== 'string' ||
            !descriptor.methodName ||
            typeof descriptor.resolveController !== 'function'
        ) {
            throw new TypeError(`Invalid RPC manifest entry "${name}": controller and method resolver are required.`);
        }
    }
    let appPromise: Promise<INestApplicationContext> | undefined;
    let runtimePromise: Promise<RpcRuntime> | undefined;
    /** Calls that hold the application; close() waits for them before closing it. */
    const inFlight = new Set<Promise<unknown>>();
    let closing: Promise<void> | undefined;

    const getApp = (): Promise<INestApplicationContext> => {
        if (!appPromise) {
            appPromise = Promise.resolve()
                .then(async () => {
                    const { common, core } = await loadNest();
                    const root = await options.module();
                    class RpcRootModule {}
                    common.Module({
                        imports: [root, core.DiscoveryModule],
                        providers: [
                            {
                                provide: BLOCKS_RPC_CONTEXT,
                                scope: common.Scope.REQUEST,
                                inject: [core.REQUEST],
                                useFactory: (request: { blocksContext: BlocksContext }) => request.blocksContext,
                            },
                        ],
                        exports: [BLOCKS_RPC_CONTEXT],
                    })(RpcRootModule);
                    common.Global()(RpcRootModule);
                    const app = await core.NestFactory.createApplicationContext(RpcRootModule, {
                        logger: options.logger ? undefined : ['error', 'warn'],
                    });
                    await app.init();
                    return app;
                })
                .catch((error: unknown) => {
                    appPromise = undefined;
                    const failure = describeError(error);
                    writeLog(
                        'error',
                        `Failed to initialize the NestJS RPC application context: ${failure.message}`,
                        failure.stack,
                    );
                    throw new Error('Failed to initialize the NestJS RPC application context.', { cause: error });
                });
        }
        return appPromise;
    };

    /**
     * Validates the manifest against the discovered controllers and precomputes what every call needs:
     * the controller class, its host module, parameter types, and the enhancer metadata lists.
     * A class registered in several modules keeps the first host discovered. The host is undefined when Nest
     * cannot select it by class (dynamic modules); those controllers resolve from the application context.
     */
    const prepareRuntime = async (app: INestApplicationContext): Promise<RpcRuntime> => {
        const { core, constants } = await loadNest();
        const discovery = app.get(core.DiscoveryService, { strict: false });
        const found = new Map<Type<unknown>, INestApplicationContext | undefined>();
        for (const wrapper of discovery.getControllers()) {
            if (!wrapper.metatype) continue;
            const controller = wrapper.metatype as Type<unknown>;
            if (found.has(controller)) continue;
            found.set(controller, selectHostModule(app, wrapper.host?.metatype));
        }
        const methodsByController = new Map<Type<unknown>, Map<string, string>>();
        const methods = new Map<string, PreparedMethod>();
        for (const [rpcName, descriptor] of Object.entries(options.manifest.methods)) {
            const token = await descriptor.resolveController();
            if (typeof token !== 'function') {
                throw new Error(
                    `RPC manifest mismatch: controller resolver for "${rpcName}" did not return a class token.`,
                );
            }
            if (!found.has(token))
                throw new Error(
                    `RPC manifest mismatch: controller "${token.name}" for "${rpcName}" was not discovered.`,
                );
            const handler = (token.prototype as Record<string, unknown>)[descriptor.methodName];
            if (typeof handler !== 'function')
                throw new Error(
                    `RPC manifest mismatch: ${token.name}.${descriptor.methodName} is not a runtime method.`,
                );
            const metadata = getRpcMethodMetadata(handler as AnyMethod);
            if (!metadata || metadata.name !== rpcName)
                throw new Error(
                    `RPC manifest mismatch: ${token.name}.${descriptor.methodName} is not decorated as "${rpcName}".`,
                );
            const designParamTypes = Reflect.getMetadata(
                constants.PARAMTYPES_METADATA,
                token.prototype,
                descriptor.methodName,
            ) as unknown;
            if (descriptor.parameterCount > 0 && !Array.isArray(designParamTypes)) {
                throw new Error(
                    `RPC manifest mismatch: ${token.name}.${descriptor.methodName} decorator metadata is missing; compile with emitDecoratorMetadata (esbuild drops it; use a tsc/SWC build).`,
                );
            }
            if (Array.isArray(designParamTypes) && designParamTypes.length !== descriptor.parameterCount) {
                throw new Error(
                    `RPC manifest mismatch: ${token.name}.${descriptor.methodName} now has ${designParamTypes.length} parameter(s), but the manifest records ${descriptor.parameterCount}; regenerate the manifest.`,
                );
            }
            const contextParameters = getRpcContextParameters(handler as AnyMethod);
            if (JSON.stringify(contextParameters) !== JSON.stringify(descriptor.contextParameters ?? [])) {
                throw new Error(
                    `RPC manifest mismatch: @RpcContext() positions changed for ${token.name}.${descriptor.methodName}; regenerate the manifest.`,
                );
            }
            const methodsOfController = methodsByController.get(token) ?? new Map<string, string>();
            if (methodsOfController.has(descriptor.methodName)) {
                throw new Error(
                    `RPC manifest mismatch: ${token.name}.${descriptor.methodName} is registered more than once.`,
                );
            }
            methodsOfController.set(descriptor.methodName, rpcName);
            methodsByController.set(token, methodsOfController);
            const contextPositions = descriptor.contextParameters ?? [];
            methods.set(rpcName, {
                token,
                methodName: descriptor.methodName,
                hostModule: found.get(token),
                contextPositions,
                maxClientArgs: descriptor.parameterCount - contextPositions.length,
                paramTypes: Array.isArray(designParamTypes) ? designParamTypes : [],
                classEnhancers: readEnhancerMetadata(token, constants),
                methodEnhancers: readEnhancerMetadata(handler as AnyMethod, constants),
                argumentPipes: getRpcArgPipes(handler as AnyMethod),
                isPublic: isPublicRpcMethod(handler as AnyMethod),
            });
        }
        const applicationConfig = getApplicationConfig(app);
        if (options.requireExplicitAccess) {
            const hasGlobalGuard =
                applicationConfig.getGlobalGuards().length > 0 || applicationConfig.getGlobalRequestGuards().length > 0;
            for (const [rpcName, method] of methods) {
                const guarded =
                    hasGlobalGuard ||
                    method.classEnhancers.guards.length > 0 ||
                    method.methodEnhancers.guards.length > 0;
                if (!guarded && !method.isPublic) {
                    throw new Error(
                        `RPC method "${rpcName}" has no guard and is not marked @PublicRpc(); requireExplicitAccess is enabled.`,
                    );
                }
            }
        }

        const publicMethods = new Map<string, { controller: Type<unknown>; method: string }>();
        for (const controller of found.keys()) {
            const visited = new Set<string>();
            let prototype: object | null = controller.prototype;
            while (prototype && prototype !== Object.prototype) {
                for (const methodName of Object.getOwnPropertyNames(prototype)) {
                    if (methodName === 'constructor' || visited.has(methodName)) continue;
                    visited.add(methodName);
                    const method = Object.getOwnPropertyDescriptor(prototype, methodName)?.value;
                    if (typeof method !== 'function') continue;
                    const metadata = getRpcMethodMetadata(method as AnyMethod);
                    if (!metadata) continue;
                    const manifestName = methodsByController.get(controller)?.get(methodName);
                    if (manifestName !== metadata.name) {
                        throw new Error(
                            `RPC manifest mismatch: decorated method ${controller.name}.${methodName} ("${metadata.name}") is missing from the generated manifest; regenerate it.`,
                        );
                    }
                    const duplicate = publicMethods.get(metadata.name);
                    if (duplicate && (duplicate.controller !== controller || duplicate.method !== methodName)) {
                        throw new Error(
                            `Duplicate RPC method: "${metadata.name}" (${duplicate.controller.name}.${duplicate.method} and ${controller.name}.${methodName}).`,
                        );
                    }
                    publicMethods.set(metadata.name, { controller, method: methodName });
                }
                prototype = Object.getPrototypeOf(prototype) as object | null;
            }
        }
        return { app, applicationConfig, methods };
    };

    const getRuntime = (): Promise<RpcRuntime> => {
        if (!runtimePromise) {
            runtimePromise = getApp()
                .then((app) =>
                    prepareRuntime(app).catch((error: unknown) => {
                        const failure = describeError(error);
                        writeLog('error', failure.message, failure.stack);
                        throw error;
                    }),
                )
                .catch((error: unknown) => {
                    runtimePromise = undefined;
                    throw error;
                });
        }
        return runtimePromise;
    };

    /** Runs one RPC call. A call waits while close() is running, then starts on a fresh application. */
    const track = async <R>(work: () => Promise<R>): Promise<R> => {
        while (closing) await closing;
        const task = work();
        inFlight.add(task);
        try {
            return await task;
        } finally {
            inFlight.delete(task);
        }
    };

    const invokeRpc = async (name: string, context: BlocksContext, clientArgs: unknown[]): Promise<unknown> => {
        const descriptor = options.manifest.methods[name];
        if (!descriptor) throw new Error(`RPC method "${name}" is not in the manifest.`);
        const contextPositions = descriptor.contextParameters ?? [];
        const maxClientArgs = descriptor.parameterCount - contextPositions.length;
        if (clientArgs.length < descriptor.requiredArguments || clientArgs.length > maxClientArgs) {
            throw new ApiError(
                `RPC method "${name}" expects ${descriptor.requiredArguments}${descriptor.requiredArguments === maxClientArgs ? '' : ` to ${maxClientArgs}`} client argument(s), received ${clientArgs.length}.`,
                400,
                { name: 'BadRequest' },
            );
        }
        const { common, core, constants } = await loadNest();
        const runtime = await getRuntime();
        const prepared = runtime.methods.get(name);
        if (!prepared) throw new Error(`RPC method "${name}" has no prepared controller.`);
        const { app, applicationConfig } = runtime;
        const { token, hostModule } = prepared;
        const contextId = core.ContextIdFactory.create();
        const requestScope = {
            blocksContext: context,
            request: context.request,
            response: context.response,
        };
        app.registerRequestByContextId(requestScope, contextId);
        // Request-scoped APP_* enhancers are registered under generated tokens, not their classes.
        const resolveRequestScoped = <Instance>(wrappers: readonly { token: unknown }[]): Promise<Instance[]> =>
            Promise.all(
                wrappers.map((wrapper) =>
                    app.resolve<Instance>(wrapper.token as Type<Instance>, contextId, { strict: false }),
                ),
            );
        // Controllers and class or method enhancers resolve in their host module, so two modules that provide
        // the same class keep their own instances. Only dynamic-module hosts fall back to the application context.
        const resolveInHost = <Instance>(type: Type<Instance>): Promise<Instance> =>
            hostModule
                ? hostModule.resolve(type, contextId, { strict: true })
                : app.resolve(type, contextId, { strict: false });
        const controllerInstance = await resolveInHost(token);
        const method = (controllerInstance as Record<string, (...args: unknown[]) => unknown>)[prepared.methodName];
        const args = new Array<unknown>(descriptor.parameterCount);
        let clientIndex = 0;
        for (let index = 0; index < descriptor.parameterCount; index++) {
            args[index] = contextPositions.includes(index) ? context : clientArgs[clientIndex++];
        }
        const executionContext = new RpcExecutionContext(token, method, args, context, name);
        blocksContexts.set(executionContext, context);
        try {
            const scopedGuards = await resolveRequestScoped<{ canActivate: AnyMethod }>(
                applicationConfig.getGlobalRequestGuards(),
            );
            for (const guardToken of [
                ...applicationConfig.getGlobalGuards(),
                ...scopedGuards,
                ...prepared.classEnhancers.guards,
                ...prepared.methodEnhancers.guards,
            ]) {
                const guardType =
                    typeof guardToken === 'function'
                        ? (guardToken as Type<unknown>)
                        : (guardToken.constructor as Type<unknown>);
                const guard = (typeof guardToken === 'function' ? await resolveInHost(guardType) : guardToken) as {
                    canActivate: (
                        context: ExecutionContext,
                    ) => boolean | Promise<boolean> | import('rxjs').Observable<boolean>;
                };
                const allowed = guard.canActivate(executionContext);
                const result = isObservable(allowed) ? await lastValueFrom(allowed) : await allowed;
                if (!result) {
                    writeLog('warn', `RPC method "${name}" was rejected by a guard.`);
                    throw new common.ForbiddenException();
                }
            }
            const scopedPipes = await resolveRequestScoped<PipeTransform>(applicationConfig.getGlobalRequestPipes());
            const pipes = await Promise.all(
                [
                    ...applicationConfig.getGlobalPipes(),
                    ...scopedPipes,
                    ...prepared.classEnhancers.pipes,
                    ...prepared.methodEnhancers.pipes,
                ].map((pipe) => (typeof pipe === 'function' ? resolveInHost(pipe as Type<PipeTransform>) : pipe)),
            );
            const argumentPipes = new Map<number, PipeTransform[]>();
            for (const [index, entries] of prepared.argumentPipes) {
                argumentPipes.set(
                    index,
                    await Promise.all(
                        entries.map((pipe) =>
                            typeof pipe === 'function' ? resolveInHost(pipe as Type<PipeTransform>) : pipe,
                        ) as Promise<PipeTransform>[],
                    ),
                );
            }
            const invoke = async (): Promise<unknown> => {
                for (let index = 0; index < args.length; index++) {
                    if (contextPositions.includes(index)) continue;
                    const metadata: ArgumentMetadata = {
                        // RPC parameters are JSON payload values. `body` activates
                        // Nest's ValidationPipe for class DTOs without creating an
                        // HTTP request/route abstraction.
                        type: 'body',
                        metatype: prepared.paramTypes[index] as Type<unknown> | undefined,
                        data: undefined,
                    };
                    for (const pipe of pipes) args[index] = await pipe.transform(args[index], metadata);
                    for (const pipe of argumentPipes.get(index) ?? []) {
                        args[index] = await pipe.transform(args[index], metadata);
                    }
                }
                const result = await method.apply(controllerInstance, args);
                return isObservable(result) ? await lastValueFrom(result) : result;
            };
            const scopedInterceptors = await resolveRequestScoped<NestInterceptor>(
                applicationConfig.getGlobalRequestInterceptors(),
            );
            const interceptors = await Promise.all(
                [
                    ...applicationConfig.getGlobalInterceptors(),
                    ...scopedInterceptors,
                    ...prepared.classEnhancers.interceptors,
                    ...prepared.methodEnhancers.interceptors,
                ].map((interceptor) =>
                    typeof interceptor === 'function'
                        ? resolveInHost(interceptor as Type<NestInterceptor>)
                        : interceptor,
                ),
            );
            const invokeWithInterceptor = async (index: number): Promise<unknown> => {
                if (index >= interceptors.length) return invoke();
                const interceptor = interceptors[index];
                if (!interceptor) throw new Error(`Missing interceptor at index ${index}.`);
                const next = {
                    handle: () =>
                        defer(() => from(invokeWithInterceptor(index + 1))).pipe(
                            switchMap((result) => (isObservable(result) ? result : of(result))),
                        ),
                };
                const output = interceptor.intercept(executionContext, next);
                return isObservable(output) ? lastValueFrom(output) : await output;
            };
            return await invokeWithInterceptor(0);
        } catch (exception) {
            const scopedFilters = await resolveRequestScoped<ExceptionFilter>(
                applicationConfig.getGlobalRequestFilters(),
            );
            const filters = await Promise.all(
                [
                    ...prepared.methodEnhancers.filters,
                    ...prepared.classEnhancers.filters,
                    ...scopedFilters,
                    ...applicationConfig.getGlobalFilters(),
                ].map((filter) =>
                    typeof filter === 'function' ? resolveInHost(filter as Type<ExceptionFilter>) : filter,
                ),
            );
            for (const filter of filters) {
                const filterType = filter.constructor as Type<ExceptionFilter>;
                const caughtTypes = Reflect.getMetadata(constants.FILTER_CATCH_EXCEPTIONS, filterType) as
                    | readonly (new (
                          ...args: never[]
                      ) => Error)[]
                    | undefined;
                if (caughtTypes?.length && !caughtTypes.some((errorType) => exception instanceof errorType)) continue;
                // BaseExceptionFilter.catch() needs an HttpAdapter this adapter does not have, so
                // it is replaced by the default HttpException mapping below.
                if (filter instanceof core.BaseExceptionFilter) break;
                const handled = filter.catch(exception, executionContext);
                return isObservable(handled) ? await lastValueFrom(handled) : await handled;
            }
            if (exception instanceof common.HttpException) {
                const status = exception.getStatus();
                // Server error details can leak internals, so the client gets a generic message and no cause.
                if (status >= 500) {
                    writeLog(
                        'error',
                        `RPC method "${name}" failed with HTTP ${status}: ${exception.message}`,
                        exception.stack,
                    );
                    throw new ApiError('Internal server error', status, { name: exception.name });
                }
                const response = exception.getResponse();
                const message =
                    typeof response === 'string'
                        ? response
                        : typeof response === 'object' && response !== null && 'message' in response
                          ? Array.isArray(response.message)
                              ? response.message.join(', ')
                              : String(response.message)
                          : exception.message;
                throw new ApiError(message, status, { name: exception.name });
            }
            const failure = describeError(exception);
            writeLog('error', `RPC method "${name}" failed: ${failure.message}`, failure.stack);
            throw exception;
        }
    };

    const handlerFactory = (context: BlocksContext) => {
        const methods = Object.create(null) as RpcClientContract<T>;
        for (const name of Object.keys(options.manifest.methods)) {
            Object.defineProperty(methods, name, {
                enumerable: true,
                value: (...clientArgs: unknown[]) => track(() => invokeRpc(name, context, clientArgs)),
            });
        }
        return methods;
    };
    const close = async (): Promise<void> => {
        while (closing) await closing;
        const closeTask = (async () => {
            await Promise.allSettled([...inFlight]);
            const app = appPromise ? await appPromise.catch(() => undefined) : undefined;
            appPromise = undefined;
            runtimePromise = undefined;
            if (app) await app.close();
        })();
        closing = closeTask;
        try {
            await closeTask;
        } finally {
            if (closing === closeTask) closing = undefined;
        }
    };
    Object.defineProperty(handlerFactory, 'close', { value: close, enumerable: false });
    return handlerFactory as NestHandlerFactory<T>;
}
