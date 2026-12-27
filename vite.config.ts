import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 8080,
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
  },
});
