import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { oneKitVitePlugin } from 'getonekit/vite';

// OneKit docs site: Vite + Tailwind CSS v4. The UI framework is OneKit
// itself (getonekit) and every component is a .okjs single-file
// component compiled by oneKitVitePlugin — no React/Vue/Svelte.
// The plugin lazy-loads TypeScript for the .okjs transform, so
// typescript stays a devDependency of this package.

// `npm run build` prerenders a static index.html per route into dist/
// (scripts/prerender.mjs). Vercel serves those files before the SPA
// rewrite in vercel.json, but `vite preview`'s SPA fallback would
// answer every route with the root index.html — so serve the
// prerendered file first here too, mirroring production. Unknown
// routes still fall through to the SPA fallback.
function prerenderPreview(): Plugin {
  return {
    name: 'onekit-docs-prerender-preview',
    configurePreviewServer(server) {
      const dist = path.resolve(server.config.root, server.config.build.outDir);
      server.middlewares.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        let pathname: string;
        try {
          pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://preview').pathname);
        } catch {
          return next();
        }
        if (pathname === '/' || path.extname(pathname)) return next();
        const file = path.resolve(dist, `.${pathname}`, 'index.html');
        if (!file.startsWith(dist + path.sep) || !existsSync(file)) return next();
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        if (req.method === 'HEAD') return res.end();
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [oneKitVitePlugin(), tailwindcss(), prerenderPreview()],
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
