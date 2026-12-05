import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { getBlocksContext } from 'nestjs-aws-blocks';
import type { AppResources } from '../../aws-blocks/resources.js';
import { AUTH_RESOURCE } from '../blocks-resources.module.js';

@Injectable()
export class AdminGuard implements CanActivate {
    constructor(@Inject(AUTH_RESOURCE) private readonly auth: AppResources['auth']) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        await this.auth.requireRole(getBlocksContext(context), 'admins');
        return true;
    }
}
