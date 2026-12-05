import 'reflect-metadata';
import type { PipeTransform, Type } from '@nestjs/common';
import type { BlocksContext } from './types.js';

export const RPC_METHOD_METADATA = Symbol.for('nestjs-aws-blocks:rpc-method');
export const RPC_CONTEXT_PARAMS = Symbol.for('nestjs-aws-blocks:rpc-context-params');
export const RPC_ARG_PIPES = Symbol.for('nestjs-aws-blocks:rpc-arg-pipes');
export const RPC_PUBLIC_METHOD = Symbol.for('nestjs-aws-blocks:rpc-public-method');

export interface RpcMethodOptions {
    name?: string;
}
export interface RpcMethodMetadata {
    name: string;
}
type AnyMethod = (...args: never[]) => unknown;

/**
 * Names that would make the RPC client look like a promise or shadow object protocol members.
 * Every own property of Object.prototype is included.
 */
const RESERVED_RPC_NAMES: ReadonlySet<string> = new Set([
    'then',
    'prototype',
    'toJSON',
    ...Object.getOwnPropertyNames(Object.prototype),
]);

/** True when an RPC method name cannot be exposed (see RESERVED_RPC_NAMES). */
export function isReservedRpcName(name: string): boolean {
    return RESERVED_RPC_NAMES.has(name);
}

/** Marks a controller method for exposure in an AWS Blocks ApiNamespace. */
export function RpcMethod(): MethodDecorator;
export function RpcMethod(name: string): MethodDecorator;
export function RpcMethod(options: RpcMethodOptions): MethodDecorator;
export function RpcMethod(input?: string | RpcMethodOptions): MethodDecorator {
    return (target, propertyKey, descriptor) => {
        if (typeof propertyKey !== 'string' || !descriptor?.value || typeof descriptor.value !== 'function') {
            throw new TypeError('@RpcMethod() can only decorate an instance method.');
        }
        if (typeof target === 'function') {
            throw new TypeError(`@RpcMethod() cannot expose static method "${propertyKey}".`);
        }
        if (
            [
                'onModuleInit',
                'onApplicationBootstrap',
                'onModuleDestroy',
                'beforeApplicationShutdown',
                'onApplicationShutdown',
            ].includes(propertyKey)
        ) {
            throw new TypeError(`Nest lifecycle hook "${propertyKey}" cannot be exposed with @RpcMethod().`);
        }
        const name = typeof input === 'string' ? input : (input?.name ?? propertyKey);
        if (!name.trim()) throw new TypeError('An RPC method name cannot be empty.');
        if (isReservedRpcName(name))
            throw new TypeError(`RPC method name "${name}" is reserved and cannot be exposed.`);
        Reflect.defineMetadata(RPC_METHOD_METADATA, { name } satisfies RpcMethodMetadata, descriptor.value);
    };
}

/**
 * Marks an RPC method as intentionally callable without a guard. With `requireExplicitAccess: true`, every
 * RPC method needs a guard or this marker. The marker does not add any access control.
 */
export function PublicRpc(): MethodDecorator {
    return (target, propertyKey, descriptor) => {
        if (typeof propertyKey !== 'string' || typeof descriptor?.value !== 'function') {
            throw new TypeError('@PublicRpc() can only decorate an instance method.');
        }
        if (typeof target === 'function') {
            throw new TypeError(`@PublicRpc() cannot mark static method "${propertyKey}".`);
        }
        Reflect.defineMetadata(RPC_PUBLIC_METHOD, true, descriptor.value);
    };
}

/** True when the handler carries @PublicRpc(). */
export function isPublicRpcMethod(handler: AnyMethod): boolean {
    return Reflect.getMetadata(RPC_PUBLIC_METHOD, handler) === true;
}

/** Injects the original AWS Blocks request context at this parameter position. */
export function RpcContext(): ParameterDecorator {
    return (target, propertyKey, parameterIndex) => {
        if (propertyKey === undefined) throw new TypeError('@RpcContext() is only supported on methods.');
        const candidate = (target as Record<string | symbol, unknown>)[propertyKey];
        if (typeof candidate !== 'function') throw new TypeError('@RpcContext() must decorate a method parameter.');
        const fn = candidate;
        const indices = Reflect.getMetadata(RPC_CONTEXT_PARAMS, fn) as number[] | undefined;
        Reflect.defineMetadata(RPC_CONTEXT_PARAMS, [...(indices ?? []), parameterIndex], fn);
    };
}

/**
 * Runs pipes on one RPC argument, after the global, controller and method pipes. Pipes can be classes or
 * instances. Class pipes are resolved from the controller's host module, so list them in its providers.
 */
export function RpcArg(...pipes: (Type<PipeTransform> | PipeTransform)[]): ParameterDecorator {
    return (target, propertyKey, parameterIndex) => {
        if (propertyKey === undefined) throw new TypeError('@RpcArg() is only supported on methods.');
        const candidate = (target as Record<string | symbol, unknown>)[propertyKey];
        if (typeof candidate !== 'function') throw new TypeError('@RpcArg() must decorate a method parameter.');
        const fn = candidate;
        const existing = Reflect.getMetadata(RPC_ARG_PIPES, fn) as
            | Map<number, readonly (Type<PipeTransform> | PipeTransform)[]>
            | undefined;
        const pipesByIndex = new Map(existing ?? []);
        pipesByIndex.set(parameterIndex, [...(pipesByIndex.get(parameterIndex) ?? []), ...pipes]);
        Reflect.defineMetadata(RPC_ARG_PIPES, pipesByIndex, fn);
    };
}

export function getRpcArgPipes(
    handler: AnyMethod,
): ReadonlyMap<number, readonly (Type<PipeTransform> | PipeTransform)[]> {
    return (
        (Reflect.getMetadata(RPC_ARG_PIPES, handler) as
            | Map<number, readonly (Type<PipeTransform> | PipeTransform)[]>
            | undefined) ?? new Map()
    );
}

export function getRpcMethodMetadata(handler: AnyMethod): RpcMethodMetadata | undefined {
    return Reflect.getMetadata(RPC_METHOD_METADATA, handler) as RpcMethodMetadata | undefined;
}

export function getRpcContextParameters(handler: AnyMethod): readonly number[] {
    return [...((Reflect.getMetadata(RPC_CONTEXT_PARAMS, handler) as number[] | undefined) ?? [])].sort(
        (left, right) => left - right,
    );
}

export type { BlocksContext };
