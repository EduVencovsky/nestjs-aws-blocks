import { type DynamicModule, Global, Module } from '@nestjs/common';
import type { AppResources } from '../aws-blocks/resources.js';

export const AUTH_RESOURCE = Symbol.for('example:AUTH_RESOURCE');
export const REPORTS_TABLE = Symbol.for('example:REPORTS_TABLE');
export const ARTICLES_TABLE = Symbol.for('example:ARTICLES_TABLE');

@Global()
@Module({})
export class BlocksResourcesModule {
    static register(resources: AppResources): DynamicModule {
        return {
            module: BlocksResourcesModule,
            global: true,
            providers: [
                { provide: AUTH_RESOURCE, useValue: resources.auth },
                { provide: REPORTS_TABLE, useValue: resources.reportsTable },
                { provide: ARTICLES_TABLE, useValue: resources.articlesTable },
            ],
            exports: [AUTH_RESOURCE, REPORTS_TABLE, ARTICLES_TABLE],
        };
    }
}
