import { Controller, UseGuards, UseInterceptors, UsePipes, ValidationPipe } from '@nestjs/common';
import { IsString, Length } from 'class-validator';
import { RpcMethod } from 'nestjs-aws-blocks';
import { AuthGuard } from '../auth/auth.guard.js';
import { RequestLoggingInterceptor } from '../auth/request-logging.interceptor.js';
import { ArticlesService } from './articles.service.js';

class CreateArticleDto {
    @IsString()
    @Length(1, 160)
    title!: string;

    @IsString()
    body!: string;
}

@Controller('articles')
@UseInterceptors(RequestLoggingInterceptor)
export class ArticlesController {
    constructor(private readonly articles: ArticlesService) {}

    @RpcMethod()
    listArticles() {
        return this.articles.listArticles();
    }

    @RpcMethod()
    @UseGuards(AuthGuard)
    @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
    createArticle(input: CreateArticleDto) {
        return this.articles.createArticle(input);
    }
}
