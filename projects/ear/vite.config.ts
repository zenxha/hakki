import { defineConfig } from 'vitest/config';

const resolveRel = (rel: string) => decodeURIComponent(new URL(rel, import.meta.url).pathname);

export default defineConfig({
  base: './',
  resolve: {
    alias: {
      '@hakki/harmony': resolveRel('../../shared/libs/harmony/index.ts'),
      '@hakki/piano': resolveRel('../../shared/libs/piano/index.ts'),
    },
  },
  server: {
    fs: {
      allow: [resolveRel('../..')],
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
