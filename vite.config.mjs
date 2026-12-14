import { defineConfig } from 'vite';
export default defineConfig({
  base: '/ip/',
  publicDir: false,
  build: { outDir: 'dist/client/ip', emptyOutDir: true, assetsInlineLimit: 0 },
});
