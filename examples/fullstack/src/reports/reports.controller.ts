import { Controller, UseGuards, UseInterceptors, UsePipes, ValidationPipe } from '@nestjs/common';
import { RpcMethod } from 'nestjs-aws-blocks';
import { AdminGuard } from '../auth/admin.guard.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentUserService } from '../auth/current-user.service.js';
import { RequestLoggingInterceptor } from '../auth/request-logging.interceptor.js';
import type { CreateReportDto } from './dto/create-report.dto.js';
import { ReportsService } from './reports.service.js';

@Controller('reports')
@UseInterceptors(RequestLoggingInterceptor)
export class ReportsController {
    constructor(
        private readonly reports: ReportsService,
        private readonly currentUser: CurrentUserService,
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
    @UseGuards(AdminGuard)
    @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
    async createReport(input: CreateReportDto) {
        const user = await this.currentUser.requireUser();
        return this.reports.createReport(input.title, user.username);
    }

    @RpcMethod()
    @UseGuards(AuthGuard)
    async listMyReports() {
        const user = await this.currentUser.requireUser();
        return this.reports.listMyReports(user.username);
    }
}
