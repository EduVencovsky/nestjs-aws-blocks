import { Controller, Inject, UseGuards, UseInterceptors, UsePipes, ValidationPipe } from '@nestjs/common';
import type { BlocksContext } from 'nestjs-aws-blocks';
import { RpcContext, RpcMethod } from 'nestjs-aws-blocks';
import type { AppResources } from '../../aws-blocks/resources.js';
import { AdminGuard } from '../auth/admin.guard.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { RequestLoggingInterceptor } from '../auth/request-logging.interceptor.js';
import { AUTH_RESOURCE } from '../blocks-resources.module.js';
import type { CreateReportDto } from './dto/create-report.dto.js';
import { ReportsService } from './reports.service.js';

@Controller('reports')
@UseInterceptors(RequestLoggingInterceptor)
export class ReportsController {
    constructor(
        private readonly reports: ReportsService,
        @Inject(AUTH_RESOURCE) private readonly auth: AppResources['auth'],
    ) {}

    @RpcMethod()
    @UseGuards(AuthGuard)
    listReports() {
        return this.reports.listReports();
    }

    @RpcMethod()
    @UseGuards(AuthGuard)
    getReport(id: string) {
        return this.reports.getReport(id);
    }

    @RpcMethod()
    @UseGuards(AuthGuard, AdminGuard)
    @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
    async createReport(input: CreateReportDto, @RpcContext() context: BlocksContext) {
        const user = await this.auth.requireAuth(context);
        return this.reports.createReport(input.title, user.username);
    }

    @RpcMethod()
    @UseGuards(AuthGuard)
    async listMyReports(@RpcContext() context: BlocksContext) {
        const user = await this.auth.requireAuth(context);
        return this.reports.listMyReports(user.username);
    }
}
