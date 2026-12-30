import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// dev: the engine, the rooms and the licenses come from the Docker server
const SERVER = 'http://localhost:8080';

/** the server refuses pages from another build: in dev, take its own id */
const devBuildId: Plugin = {
  name: 'dev-build-id',
  apply: 'serve',
  async transformIndexHtml(html) {
    const served = await fetch(SERVER).then((r) => r.text());
    return html.replace('__BUILD__', served.match(/name="build" content="(\w+)"/)?.[1] ?? '');
  },
};

export default defineConfig({
  root: 'web',
  base: './', // works under a sub-path
  plugins: [vue(), tailwindcss(), devBuildId],
  server: {
    proxy: {
      '/ctr_web': SERVER,
      '/licenses': SERVER,
      '/ws': { target: SERVER, ws: true },
    },
  },
  test: { environment: 'jsdom' },
  build: { outDir: '../dist', emptyOutDir: true },
});
