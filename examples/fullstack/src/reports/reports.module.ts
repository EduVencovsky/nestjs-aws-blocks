import { Module } from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentUserService } from '../auth/current-user.service.js';
import { RequestLoggingInterceptor } from '../auth/request-logging.interceptor.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

@Module({
    controllers: [ReportsController],
    providers: [ReportsService, CurrentUserService, AuthGuard, AdminGuard, RequestLoggingInterceptor],
})
export class ReportsModule {}
