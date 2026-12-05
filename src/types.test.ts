import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApiNamespace, Scope } from '@aws-blocks/core';
import { type Observable, of } from 'rxjs';
import { createNestHandlers } from './runtime.js';
import { defineRpcManifest } from './manifest.js';
import type { RpcClientContract } from './types.js';

type Equal<Left, Right> =
    (<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2 ? true : false;
/** Compiles only when the argument type is `true`. */
const assertType = <_Check extends true>(): void => undefined;

type Contract = {
    find: (id: string) => Observable<{ id: string }>;
    greet: (name: string) => Promise<string>;
    later: (value: number) => Promise<Observable<number>>;
};
type Client = RpcClientContract<Contract>;

describe('RPC client typings', () => {
    it('types Observable results as the awaited value and keeps argument types', () => {
        assertType<Equal<ReturnType<Client['find']>, Promise<{ id: string }>>>();
        assertType<Equal<ReturnType<Client['later']>, Promise<number>>>();
        assertType<Equal<ReturnType<Client['greet']>, Promise<string>>>();
        assertType<Equal<Parameters<Client['find']>, [id: string]>>();
        // Observable-returning methods are typed as Promise-returning at the client.
        // @ts-expect-error an Observable is not a Promise
        const observable: Promise<{ id: string }> = of({ id: 'x' });
        void observable;
    });

    it('rejects wrong argument types on the generated client', () => {
        const check = (client: Client): void => {
            // @ts-expect-error the id must be a string
            client.find(1);
            // @ts-expect-error the required argument is preserved
            client.greet();
        };
        assert.equal(typeof check, 'function');
    });

    it('infers the namespace client from createNestHandlers without a cast', () => {
        const manifest = defineRpcManifest<Contract>({
            version: 1,
            methods: {
                find: {
                    resolveController: async () => class {},
                    methodName: 'find',
                    parameterCount: 1,
                    requiredArguments: 1,
                },
                greet: {
                    resolveController: async () => class {},
                    methodName: 'greet',
                    parameterCount: 1,
                    requiredArguments: 1,
                },
                later: {
                    resolveController: async () => class {},
                    methodName: 'later',
                    parameterCount: 1,
                    requiredArguments: 1,
                },
            },
        });
        const namespace = new ApiNamespace(
            new Scope('types-test'),
            'api',
            createNestHandlers({
                manifest,
                module: () => class {},
            }),
        );
        assertType<Equal<ReturnType<typeof namespace.find>, Promise<{ id: string }>>>();
        const checkClient = (api: typeof namespace): void => {
            // @ts-expect-error the namespace checks argument types against the contract
            api.greet(1);
        };
        assert.equal(typeof checkClient, 'function');
    });
});
