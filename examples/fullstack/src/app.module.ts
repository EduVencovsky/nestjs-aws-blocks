import { type DynamicModule, Module } from '@nestjs/common';
import type { AppResources } from '../aws-blocks/resources.js';
import { ArticlesModule } from './articles/articles.module.js';
import { BlocksResourcesModule } from './blocks-resources.module.js';
import { ReportsModule } from './reports/reports.module.js';

@Module({ imports: [ReportsModule, ArticlesModule] })
export class AppModule {
    static register(resources: AppResources): DynamicModule {
        return {
            module: AppModule,
            imports: [BlocksResourcesModule.register(resources)],
        };
    }
}
