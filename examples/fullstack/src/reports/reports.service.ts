import { Inject, Injectable } from '@nestjs/common';
import type { AppResources } from '../../aws-blocks/resources.js';
import { REPORTS_TABLE } from './reports.tokens.js';

@Injectable()
export class ReportsService {
    constructor(@Inject(REPORTS_TABLE) private readonly table: AppResources['reportsTable']) {}

    async listReports() {
        return Array.fromAsync(this.table.scan());
    }

    getReport(id: string) {
        return this.table.get({ id });
    }

    async createReport(title: string, owner: string) {
        const report = { id: crypto.randomUUID(), owner, title };
        await this.table.put(report);
        return report;
    }

    async listMyReports(owner: string) {
        const reports = await Array.fromAsync(this.table.scan());
        return reports.filter((report) => report.owner === owner);
    }
}
