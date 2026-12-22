import { fetchOptionChain, SYMBOLS } from '../../yahoo.mjs';

const CACHE_SECONDS = 60;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': `public, max-age=${CACHE_SECONDS}`,
      ...extraHeaders
    }
  });
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const symbol = String(url.searchParams.get('symbol') || '').toUpperCase();
  const expiration = url.searchParams.get('expiration');

  if (!SYMBOLS.has(symbol)) {
    return json({ ok: false, error: 'Choose F, PFE, or T.' }, 400);
  }
  if (expiration && !/^\d{4}-\d{2}-\d{2}$/.test(expiration)) {
    return json({ ok: false, error: 'Expiration must be YYYY-MM-DD.' }, 400);
  }

  const cache = caches.default;
  const cacheKey = new Request(url.toString(), { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  try {
    const payload = await fetchOptionChain(symbol, expiration || null);
    const response = json(payload);
    context.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  } catch (error) {
    return json(
      {
        ok: false,
        error: 'Could not load listed put quotes.',
        detail: String(error && error.message ? error.message : error)
      },
      502,
      { 'cache-control': 'no-store' }
    );
  }
}
