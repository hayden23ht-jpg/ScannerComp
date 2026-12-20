import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  test: { globals: true, environment: 'node', testTimeout: 120000 },
} as any);
