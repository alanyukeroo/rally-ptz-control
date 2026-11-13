import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Relative asset paths so the build works from any sub-path (GitHub Pages, S3, etc.).
  base: './',
  server: {
    // getUserMedia needs a secure context; http://localhost counts as one.
    host: 'localhost',
    port: 5173,
  },
});
