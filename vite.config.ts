import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const ORT_WEB_VERSION = (() => {
  try {
    const pkgPath = path.resolve(__dirname, 'node_modules/onnxruntime-web/package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {version?: string};
    return pkg.version || '1.31.0-dev.20260914-8d85527a0';
  } catch {
    return '1.31.0-dev.20260914-8d85527a0';
  }
})();

const ORT_CDN_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_WEB_VERSION}/dist/`;

/**
 * Prevents Vite from copying the 26 MiB ONNX Runtime .wasm binaries into dist/
 * (Cloudflare Workers enforces a 25 MiB per-asset limit). Any static
 * `new URL("ort-wasm-*.wasm", import.meta.url)` reference is rewritten to the
 * exact matching jsDelivr CDN URL so runtime loading stays 100% CDN-backed.
 */
function externalizeOrtWasmToCdn(): Plugin {
  const rewriteWasmAssetUrls = (code: string): string => {
    return code.replace(
      /new URL\(\s*["']([^"']*ort-wasm[^"']*\.wasm)["']\s*,\s*(?:""\s*\+\s*)?import\.meta\.url\s*\)/g,
      (_match, relName: string) => {
        const cleanFile = path.posix.basename(relName.replace(/-[A-Za-z0-9_-]{8}(?=\.wasm$)/, ''));
        return `new URL("${ORT_CDN_BASE}${cleanFile}")`;
      }
    );
  };

  return {
    name: 'externalize-ort-wasm-to-cdn',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      if (
        (id.includes('onnxruntime-web') || id.includes('@huggingface/transformers')) &&
        code.includes('.wasm')
      ) {
        const rewritten = rewriteWasmAssetUrls(code);
        if (rewritten !== code) {
          return {code: rewritten, map: null};
        }
      }
      return null;
    },
    generateBundle(_options, bundle) {
      for (const [fileName, output] of Object.entries(bundle)) {
        if (fileName.endsWith('.wasm')) {
          delete bundle[fileName];
          continue;
        }
        if (output.type === 'chunk' && output.code.includes('ort-wasm')) {
          output.code = rewriteWasmAssetUrls(output.code);
        }
      }
    },
  };
}

function devModelProxyPlugin(): Plugin {
  const handler = async (req: any, res: any, next: any) => {
    const url = req.url || '';
    if (url.startsWith('/hf/') || url.startsWith('/ort/')) {
      try {
        const isHf = url.startsWith('/hf/');
        const targetUrl = isHf
          ? `https://huggingface.co${url.slice(3)}`
          : `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_WEB_VERSION}/dist${url.slice(4)}`;

        const forwardHeaders: Record<string, string> = {
          Accept: req.headers['accept'] || '*/*',
        };
        if (req.headers['range']) {
          forwardHeaders['Range'] = req.headers['range'] as string;
        }

        const upstream = await fetch(targetUrl, {
          headers: forwardHeaders,
          redirect: 'follow',
        });

        res.statusCode = upstream.status;
        upstream.headers.forEach((val, key) => {
          if (key.toLowerCase() !== 'content-encoding') {
            res.setHeader(key, val);
          }
        });
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', '*');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

        if (req.method === 'HEAD' || upstream.status === 204) {
          res.end();
          return;
        }

        const arrayBuffer = await upstream.arrayBuffer();
        res.end(Buffer.from(arrayBuffer));
        return;
      } catch (err) {
        console.error('Dev model proxy error:', err);
        res.statusCode = 502;
        res.end('Proxy error');
        return;
      }
    }
    next();
  };

  return {
    name: 'dev-model-proxy',
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}

export default defineConfig(() => {
  const ortWasmPlugin = externalizeOrtWasmToCdn();
  return {
    plugins: [
      react(),
      tailwindcss(),
      ortWasmPlugin,
      devModelProxyPlugin(),
      VitePWA({
        registerType: 'autoUpdate',
        manifestFilename: 'manifest.webmanifest',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: '/',
          name: 'BG Remove — AI Background & 4K Converter',
          short_name: 'BG Remove',
          description: 'Aap ki photo aap ke mobile/browser mein hi process hoti hai, server par upload nahi hoti.',
          theme_color: '#ffffff',
          background_color: '#ffffff',
          display: 'standalone',
          orientation: 'portrait-primary',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,jpg}'],
          globIgnores: ['**/*.wasm', '**/*ort-wasm*'],
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [
            /^\/api\//,
            /^\/assets\//,
            /^\/hf\//,
            /^\/ort\//,
            /^https?:\/\/cdn\.jsdelivr\.net\//i,
            /^https?:\/\/huggingface\.co\//i,
            /^https?:\/\/[^/]*\.hf\.co\//i,
          ],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    worker: {
      format: 'es' as const,
      plugins: () => [externalizeOrtWasmToCdn()],
    },
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
      exclude: ['@huggingface/transformers'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
