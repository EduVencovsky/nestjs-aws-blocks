import { defineConfig } from 'nestjs-aws-blocks/config';

export default defineConfig({
    rootModule: './src/app.module.ts#AppModule',
    tsconfig: './tsconfig.json',
    output: './src/generated/nest-blocks.ts',
});
