import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import { oneKitVitePlugin } from 'onekitjs/vite';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [oneKitVitePlugin()],
});
