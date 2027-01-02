import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

// OneKit docs site: Vite + Tailwind CSS v4. The UI framework is OneKit
// itself (getonekit) — no React/Vue/Svelte anywhere in this app.
export default defineConfig({
  plugins: [tailwindcss()],
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
