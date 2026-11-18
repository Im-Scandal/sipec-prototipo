import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// La app se sirve bajo /v2/ desde el gateway (web/v2). En desarrollo, el proxy manda
// /api y /internal al gateway en el puerto 8080 para probar contra el backend real.
export default defineConfig({
  base: '/v2/',
  plugins: [react()],
  build: {
    outDir: '../web/v2',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8080',
      '/internal': 'http://localhost:8080',
    },
  },
});
