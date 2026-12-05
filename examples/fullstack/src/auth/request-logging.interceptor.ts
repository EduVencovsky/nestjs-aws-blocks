import { type CallHandler, type ExecutionContext, Injectable, Logger, type NestInterceptor } from '@nestjs/common';
import type { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';

@Injectable()
export class RequestLoggingInterceptor implements NestInterceptor {
    private readonly logger = new Logger(RequestLoggingInterceptor.name);

    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
        const method = context.getHandler().name;
        this.logger.debug(`RPC ${method} started`);
        return next.handle().pipe(tap(() => this.logger.debug(`RPC ${method} completed`)));
    }
}
