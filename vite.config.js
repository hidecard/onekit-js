import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  resolve: {
    alias: {
      'onekitjs': resolve(__dirname, './dist/onekit.esm.js')
    }
  }
});
