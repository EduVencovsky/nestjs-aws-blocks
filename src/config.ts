export interface NestBlocksConfig {
    rootModule: string;
    tsconfig?: string;
    output?: string;
}

export function defineConfig(config: NestBlocksConfig): NestBlocksConfig {
    return config;
}
