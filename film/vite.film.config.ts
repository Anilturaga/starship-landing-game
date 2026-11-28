import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// The film's render page as one self-contained file, so rendering needs no server.
export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: { outDir: '../film-dist', emptyOutDir: true, target: 'es2022', rollupOptions: { input: 'film/index.html' } },
});
