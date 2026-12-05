import { api } from 'aws-blocks';

const reportList: Promise<Array<{ id: string; owner: string; title: string }>> = api.listReports();
const report: Promise<{ id: string; owner: string; title: string } | null> = api.getReport('report-1');
const createdReport: Promise<{ id: string; owner: string; title: string }> = api.createReport({ title: 'A report' });
const articleList: Promise<Array<{ id: string; title: string; body: string }>> = api.listArticles();
const createdArticle: Promise<{ id: string; title: string; body: string }> = api.createArticle({
    title: 'An article',
    body: 'Text',
});
void [reportList, report, createdReport, articleList, createdArticle];

// @ts-expect-error Unknown RPC methods are rejected.
api.missingMethod();
// @ts-expect-error The report DTO requires a string title.
api.createReport({ title: 42 });
// @ts-expect-error The server-injected BlocksContext is not a client argument.
api.createReport({ title: 'A report' }, {});
// @ts-expect-error Required positional arguments are preserved.
api.getReport();
