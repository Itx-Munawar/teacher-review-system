import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { injectPrecache } from './scripts/precache-sw.mjs';

// After the bundle (and the public/ copy) is written, stamp the hashed
// JS/CSS list into build/sw.js so the service worker precaches them on
// install. Without this an offline repeat visit after only one online
// visit rendered a blank page: the shell was cached, its assets were not.
function precacheServiceWorker(): Plugin {
  let outDir = 'build';
  let root = process.cwd();
  return {
    name: 'precache-service-worker',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      outDir = config.build.outDir;
    },
    closeBundle() {
      const { urls, version } = injectPrecache(resolve(root, outDir));
      console.log(`[precache-sw] sw.js precaches ${urls.length} hashed assets (version ${version})`);
    },
  };
}

export default defineConfig({
  plugins: [react(), precacheServiceWorker()],
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: process.env.VITE_API_BASE || 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'build',
    sourcemap: true,
    rollupOptions: {
      output: {
        // React, the router and axios change far less often than the app
        // code. In their own chunk they stay in the browser cache across
        // deploys, so a returning visitor only re-downloads the app part.
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|axios)\//.test(id)) return 'vendor';
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    globals: true,
  },
});
