import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        manualChunks: { three: ['three'] },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 12000,
    strictPort: false,
    // the workspace proxy forwards the public hostname; vite 6 blocks unknown hosts by default
    allowedHosts: ['.prod-runtime.all-hands.dev', 'localhost', '127.0.0.1'],
  },
});
