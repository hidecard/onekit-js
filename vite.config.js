import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  resolve: {
    alias: {
      'getonekit': resolve(__dirname, './dist/onekit.esm.js')
    }
  }
});
