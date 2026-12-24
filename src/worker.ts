export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface Env {
  ASSETS: {
    fetch: (request: Request | string) => Promise<Response>;
  };
  IMAGES?: {
    input(body: unknown): {
      transform(options: { segment: 'foreground' }): {
        output(options: { format: string; quality?: number }): Promise<{
          response(): Promise<Response>;
        }>;
      };
    };
  };
}

const HF_UPSTREAM = 'https://huggingface.co';
const ORT_UPSTREAM =
  'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist';

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx?: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);

    // 1. CORS Preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Max-Age': '86400',
        },
      });
    }

    // 2. /api/health
    if (url.pathname === '/api/health') {
      return Response.json(
        { ok: true, images: Boolean(env.IMAGES) },
        {
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store',
          },
        }
      );
    }

    // 3. /api/remove (Cloudflare Images background removal)
    if (url.pathname === '/api/remove') {
      if (request.method !== 'POST') {
        return Response.json({ error: 'Method not allowed' }, { status: 405 });
      }
      if (!env.IMAGES) {
        return Response.json(
          { error: 'Cloudflare Images binding (IMAGES) is not configured' },
          { status: 501 }
        );
      }

      try {
        const contentLength = Number(request.headers.get('content-length') || 0);
        if (contentLength > 12 * 1024 * 1024) {
          return Response.json(
            { error: 'File size exceeds 12MB limit' },
            { status: 413 }
          );
        }

        const contentType = request.headers.get('content-type') || '';
        let imageStream: unknown = request.body;

        if (contentType.includes('multipart/form-data')) {
          const form = await request.formData();
          const uploaded = form.get('file') ?? form.get('image');
          if (!(uploaded instanceof File)) {
            return Response.json({ error: 'Missing image file' }, { status: 400 });
          }
          if (uploaded.size > 12 * 1024 * 1024) {
            return Response.json({ error: 'File size exceeds 12MB limit' }, { status: 413 });
          }
          imageStream = uploaded.stream();
        } else if (!imageStream) {
          return Response.json({ error: 'Empty request body' }, { status: 400 });
        }

        const result = await env.IMAGES.input(imageStream)
          .transform({ segment: 'foreground' })
          .output({ format: 'image/webp', quality: 95 });
        const cfResponse = await result.response();

        const headers = new Headers(cfResponse.headers);
        headers.set('Access-Control-Allow-Origin', '*');
        headers.set('Cache-Control', 'no-store');

        return new Response(cfResponse.body, {
          status: cfResponse.status,
          statusText: cfResponse.statusText,
          headers,
        });
      } catch (err) {
        return Response.json(
          {
            error: 'Cloudflare Images background removal failed',
            detail: err instanceof Error ? err.message : String(err),
          },
          {
            status: 502,
            headers: {
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': 'no-store',
            },
          }
        );
      }
    }

    // 4. Proxied AI model weights & ONNX wasm runtimes
    if (url.pathname.startsWith('/hf/') || url.pathname.startsWith('/ort/')) {
      const isHf = url.pathname.startsWith('/hf/');
      const targetUrl = isHf
        ? `${HF_UPSTREAM}${url.pathname.slice(3)}${url.search}`
        : `${ORT_UPSTREAM}${url.pathname.slice(4)}${url.search}`;

      const cache =
        typeof caches !== 'undefined' && 'default' in caches
          ? (caches as { default: Cache }).default
          : null;

      const cacheKey = new Request(url.toString(), {
        method: request.method === 'HEAD' ? 'HEAD' : 'GET',
      });

      if (cache && (request.method === 'GET' || request.method === 'HEAD')) {
        try {
          const cached = await cache.match(cacheKey);
          if (cached) {
            return cached;
          }
        } catch {
          // Ignore cache read failures
        }
      }

      const forwardHeaders = new Headers();
      const accept = request.headers.get('Accept');
      if (accept) forwardHeaders.set('Accept', accept);
      const range = request.headers.get('Range');
      if (range) forwardHeaders.set('Range', range);

      try {
        const upstream = await fetch(targetUrl, {
          method: request.method,
          headers: forwardHeaders,
          redirect: 'follow',
        });

        const headers = new Headers(upstream.headers);
        headers.set('Access-Control-Allow-Origin', '*');
        headers.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        headers.set('Access-Control-Allow-Headers', '*');
        headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
        headers.set('Cache-Control', 'public, max-age=31536000, immutable');

        const response = new Response(upstream.body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers,
        });

        if (
          cache &&
          request.method === 'GET' &&
          upstream.status === 200 &&
          !range
        ) {
          ctx?.waitUntil?.(cache.put(cacheKey, response.clone()).catch(() => {}));
        }

        return response;
      } catch (err) {
        return new Response(
          `Proxy fetch failed: ${err instanceof Error ? err.message : String(err)}`,
          {
            status: 502,
            headers: {
              'Content-Type': 'text/plain',
              'Access-Control-Allow-Origin': '*',
              'Cross-Origin-Resource-Policy': 'cross-origin',
            },
          }
        );
      }
    }

    // 5. Fallback to Cloudflare Workers static assets binding (dist/ SPA)
    const assetResponse = await env.ASSETS.fetch(request);
    if (
      assetResponse.status === 404 &&
      (request.method === 'GET' || request.method === 'HEAD') &&
      !url.pathname.includes('.') &&
      !url.pathname.startsWith('/api/') &&
      !url.pathname.startsWith('/hf/') &&
      !url.pathname.startsWith('/ort/')
    ) {
      return env.ASSETS.fetch(new Request(new URL('/index.html', url.origin), request));
    }
    return assetResponse;
  },
};
