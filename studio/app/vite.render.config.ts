// The render worker's page (render.html + the song runtime), built apart from the app into dist-render:
// `vite build -c vite.render.config.ts`. Same plugins as the app (the runtime frame needs its inline-import
// rewrite), minus the public site's prerender, analytics and build stamp. studio/render-service serves it.
import type { Plugin, PluginOption, UserConfig } from 'vite';
import base from './vite.config';

const SKIP = new Set(['shawarma-prerender-public-site', 'shawarma-analytics', 'shawarma-build-stamp', 'shawarma-preview-public-site']);
const flat = (p: PluginOption | PluginOption[]): Plugin[] => (Array.isArray(p) ? p.flatMap(flat) : p && typeof p === 'object' && 'name' in p ? [p as Plugin] : []);
const app = base as UserConfig;

export default {
  ...app,
  plugins: flat(app.plugins ?? []).filter((p) => !SKIP.has(p.name)),
  // the drum kits (/kits) and learn audio stay out: the worker serves /kits from the app's public/ itself
  publicDir: false,
  build: {
    ...app.build,
    outDir: 'dist-render',
    emptyOutDir: true,
    rollupOptions: { input: { render: 'render.html', runtime: 'runtime.html' } },
  },
} satisfies UserConfig;
