import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { oneKitVitePlugin } from 'getonekit/vite';

// OneKit docs site: Vite + Tailwind CSS v4. The UI framework is OneKit
// itself (getonekit) and every component is a .okjs single-file
// component compiled by oneKitVitePlugin — no React/Vue/Svelte.
// The plugin lazy-loads TypeScript for the .okjs transform, so
// typescript stays a devDependency of this package.
export default defineConfig({
  plugins: [oneKitVitePlugin(), tailwindcss()],
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
