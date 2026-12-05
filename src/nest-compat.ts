import type { INestApplicationContext } from '@nestjs/common';
import type { ApplicationConfig } from '@nestjs/core';

/** Isolated Nest 11 bridge for global enhancers configured during application bootstrap. */
export function getApplicationConfig(app: INestApplicationContext): ApplicationConfig {
    const container = (app as unknown as { container?: { applicationConfig?: ApplicationConfig } }).container;
    if (!container?.applicationConfig)
        throw new Error('Nest application configuration is unavailable; this adapter requires NestJS 11.');
    return container.applicationConfig;
}
