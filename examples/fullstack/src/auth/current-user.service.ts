import { Inject, Injectable, Scope } from '@nestjs/common';
import type { BlocksContext } from 'nestjs-aws-blocks';
import { BLOCKS_RPC_CONTEXT } from 'nestjs-aws-blocks';
import type { AppResources } from '../../aws-blocks/resources.js';
import { AUTH_RESOURCE } from '../blocks-resources.module.js';

/**
 * Request-scoped access to the signed-in user. Nest creates one instance per RPC call, and that instance holds
 * only the AWS Blocks context of its own call, so concurrent calls for different users stay separate.
 */
@Injectable({ scope: Scope.REQUEST })
export class CurrentUserService {
    constructor(
        @Inject(BLOCKS_RPC_CONTEXT) private readonly context: BlocksContext,
        @Inject(AUTH_RESOURCE) private readonly auth: AppResources['auth'],
    ) {}

    /** Returns the signed-in user, or rejects with the AWS Blocks auth error when no valid session exists. */
    requireUser() {
        return this.auth.requireAuth(this.context);
    }
}
