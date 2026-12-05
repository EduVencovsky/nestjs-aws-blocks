import { Inject, Injectable } from '@nestjs/common';
import type { AppResources } from '../../aws-blocks/resources.js';
import { ARTICLES_TABLE } from '../blocks-resources.module.js';

@Injectable()
export class ArticlesService {
    constructor(@Inject(ARTICLES_TABLE) private readonly table: AppResources['articlesTable']) {}

    async listArticles() {
        return Array.fromAsync(this.table.scan());
    }

    async createArticle(input: { title: string; body: string }) {
        const article = { ...input, id: crypto.randomUUID() };
        await this.table.put(article);
        return article;
    }
}
