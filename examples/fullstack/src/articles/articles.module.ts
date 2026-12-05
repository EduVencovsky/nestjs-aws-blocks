import { Module } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { RequestLoggingInterceptor } from '../auth/request-logging.interceptor.js';
import { ArticlesController } from './articles.controller.js';
import { ArticlesService } from './articles.service.js';

@Module({
    controllers: [ArticlesController],
    providers: [ArticlesService, AuthGuard, RequestLoggingInterceptor],
})
export class ArticlesModule {}
