import { defineConfig } from 'vitest/config';

const resolveFromRoot = (rel: string): string =>
  decodeURIComponent(new URL(rel, import.meta.url).pathname);

export default defineConfig({
  base: './',
  resolve: {
    alias: {
      '@hakki/harmony': resolveFromRoot('../../shared/libs/harmony/index.ts'),
      '@hakki/piano': resolveFromRoot('../../shared/libs/piano/index.ts'),
    },
  },
  server: {
    fs: {
      allow: [resolveFromRoot('../..')],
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
