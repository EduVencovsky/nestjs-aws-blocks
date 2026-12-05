export interface BlocksContext {
    request: {
        headers: Headers;
        body: ReadableStream<Uint8Array> | null;
        json: () => Promise<unknown>;
        text: () => Promise<string>;
        url: URL;
        params: Record<string, string>;
        signal?: AbortSignal;
    };
    response: { headers: Headers; status: number; send: (body: unknown) => void };
}

/** Injection token for AWS Blocks context in request-scoped Nest providers. */
export const BLOCKS_RPC_CONTEXT = Symbol.for('nestjs-aws-blocks:context');

export type RpcFunction = (...args: never[]) => unknown;
export interface RpcMethodManifest {
    /** Resolves the controller token lazily so generated files do not import app code during synth. */
    readonly resolveController: () => Promise<import('@nestjs/common').Type<unknown>>;
    readonly methodName: string;
    readonly contextParameters?: readonly number[];
    readonly parameterCount: number;
    readonly requiredArguments: number;
}
export type RpcManifest<T extends Record<string, (...args: never[]) => unknown>> = {
    readonly version: 1;
    readonly methods: { readonly [K in keyof T]: RpcMethodManifest };
    /** Type-only inference channel connecting a manifest to its generated contract. */
    readonly __rpcContract?: T;
};
