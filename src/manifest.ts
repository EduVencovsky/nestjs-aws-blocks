import type { RpcManifest } from './types.js';

/** Associates a generated method contract with its runtime manifest without adding runtime data. */
export function defineRpcManifest<T extends Record<string, (...args: never[]) => unknown>>(
    manifest: Omit<RpcManifest<T>, '__rpcContract'>,
): RpcManifest<T> {
    return manifest;
}

export type { RpcClientContract, RpcManifest, RpcMethodManifest } from './types.js';
