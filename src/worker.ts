export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface Env {
  ASSETS: {
    fetch: (request: Request | string) => Promise<Response>;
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
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Max-Age': '86400',
        },
      });
    }

    // 2. Proxied AI model weights & ONNX wasm runtimes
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

    // 3. Fallback to Cloudflare Workers static assets binding (dist/ SPA)
    return env.ASSETS.fetch(request);
  },
};
