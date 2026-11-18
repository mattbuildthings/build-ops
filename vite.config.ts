import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'path';
import fs from 'fs';

function localApiPlugin() {
  return {
    name: 'local-api-handler',
    configureServer(server: any) {
      server.middlewares.use(async (req: any, res: any, next: any) => {
        if (!req.url?.startsWith('/api/')) {
          return next();
        }

        const urlObj = new URL(req.url, 'http://localhost:5173');
        const routeName = urlObj.pathname.replace(/^\/api\//, '').split('/')[0];
        const apiFilePath = path.resolve(process.cwd(), `api/${routeName}.ts`);

        if (!fs.existsSync(apiFilePath)) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: `API route /api/${routeName} not found` }));
          return;
        }

        try {
          // Collect request body
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
          }
          const rawBody = Buffer.concat(chunks).toString('utf8');
          let bodyData: any = {};
          if (rawBody) {
            try {
              bodyData = JSON.parse(rawBody);
            } catch {
              bodyData = rawBody;
            }
          }

          req.query = Object.fromEntries(urlObj.searchParams);
          req.body = bodyData;

          res.status = function (code: number) {
            res.statusCode = code;
            return res;
          };
          res.json = function (data: any) {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(data));
            return res;
          };

          // Ensure env variables from .env / .env.local are populated into process.env
          const env = loadEnv(server.config.mode || 'development', process.cwd(), '');
          Object.assign(process.env, env);

          const mod = await server.ssrLoadModule(apiFilePath);
          const handler = mod.default || mod;
          await handler(req, res);
        } catch (err: any) {
          console.error(`[local-api] Error handling ${req.url}:`, err);
          if (!res.writableEnded) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err.message || 'Internal error executing API route' }));
          }
        }
      });
    }
  };
}

export default defineConfig({
  plugins: [
    localApiPlugin(),
    react(),
    tailwindcss(),
    VitePWA({
      // 'prompt', not 'autoUpdate', and registered by hand in
      // src/components/UpdatePrompt.tsx rather than by the injected script.
      //
      // 'autoUpdate' reloads the page the moment a new worker takes over, which
      // would discard an unsaved capture -- a recording made but not yet
      // filed, or a transcript someone just corrected. It also never actually
      // checked for updates: on the 2026-09-16 deploy the app kept serving the
      // previous bundle from cache until update() was called explicitly.
      // UpdatePrompt does the polling and lets the user choose the moment.
      registerType: 'prompt',
      injectRegister: null,
      includeAssets: [
        'favicon.svg',
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'pwa-maskable-512x512.png'
      ],
      manifest: {
        name: 'Build Ops — Nhật ký & chi phí công trình',
        short_name: 'Build Ops',
        description: 'Nhật ký hiện trường bằng giọng nói và sổ chi phí từ ảnh hóa đơn',
        // vite-plugin-pwa defaults this to 'en'. The app opens in Vietnamese
        // on every device with no browser-language sniffing, so the install
        // prompt and launcher entry should match.
        lang: 'vi',
        dir: 'ltr',
        theme_color: '#faf9f4',
        background_color: '#faf9f4',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        // `maskable` is a SEPARATE file, not the same one tagged twice.
        // Android crops a maskable icon to a circle or squircle, so its
        // artwork is scaled into the central 80% safe zone. Declaring the
        // full-bleed icon as `any maskable`, as this used to, means the
        // launcher crops the edges off the mark.
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // Keep the xlsx chunk OUT of the precache.
        //
        // expenseExport.ts imports xlsx dynamically so it is not in the main
        // bundle, but generateSW precaches every build output by default,
        // which put all 414KB of it back on the critical path -- the install
        // went from 661KB to 1087KB, a 64% increase, for a library used only
        // when someone taps Excel. On a jobsite phone on 3G that is most of
        // the install budget spent on a feature most users never touch.
        //
        // Excluded here and fetched on demand instead. The one tradeoff:
        // Excel export needs a connection the first time. CSV and the Sheets
        // copy are plain strings and keep working fully offline, so there is
        // still an offline path to getting the data out.
        globIgnores: ['**/xlsx-*.js'],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/xlsx-.*\.js$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'xlsx-lib',
              expiration: { maxEntries: 2, maxAgeSeconds: 60 * 60 * 24 * 90 }
            }
          }
        ]
      }
    })
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  }
});
