const SYMBOLS = new Set(['F', 'PFE', 'T']);
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function cookieHeaderFrom(response) {
  const cookies = [];
  if (typeof response.headers.getSetCookie === 'function') {
    cookies.push(...response.headers.getSetCookie());
  } else {
    const single = response.headers.get('set-cookie');
    if (single) cookies.push(single);
  }
  return cookies
    .map((cookie) => cookie.split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
}

function yahooHeaders(cookie) {
  const headers = {
    'User-Agent': UA,
    Accept: 'application/json,text/plain,*/*'
  };
  if (cookie) headers.Cookie = cookie;
  return headers;
}

async function yahooFetch(url, cookie) {
  return fetch(url, {
    headers: yahooHeaders(cookie),
    redirect: 'manual'
  });
}

export async function openYahooSession() {
  const cookieResponse = await yahooFetch('https://fc.yahoo.com');
  const cookie = cookieHeaderFrom(cookieResponse);
  if (!cookie) throw new Error('Yahoo did not return a session cookie');

  const crumbResponse = await yahooFetch(
    'https://query1.finance.yahoo.com/v1/test/getcrumb',
    cookie
  );
  const crumb = (await crumbResponse.text()).trim();
  if (!crumbResponse.ok || !crumb || crumb.includes('<')) {
    throw new Error('Yahoo did not return a crumb');
  }
  return { cookie, crumb };
}

function expirationTsToYmd(ts) {
  const d = new Date(Number(ts) * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function ymdToExpirationTs(ymd, expirationDates) {
  for (const ts of expirationDates || []) {
    if (expirationTsToYmd(ts) === ymd) return ts;
  }
  return null;
}

function normalizePut(put) {
  return {
    contractSymbol: put.contractSymbol || null,
    strike: put.strike,
    bid: put.bid ?? null,
    ask: put.ask ?? null,
    lastPrice: put.lastPrice ?? null,
    lastTradeDate: put.lastTradeDate ?? null,
    impliedVolatility: put.impliedVolatility ?? null
  };
}

async function fetchYahooJson(session, symbol, expirationTs) {
  const params = new URLSearchParams({ crumb: session.crumb });
  if (expirationTs) params.set('date', String(expirationTs));
  const url = `https://query1.finance.yahoo.com/v7/finance/options/${encodeURIComponent(symbol)}?${params}`;
  const response = await yahooFetch(url, session.cookie);
  if (response.status === 401) {
    const error = new Error('Yahoo crumb expired');
    error.code = 401;
    throw error;
  }
  if (!response.ok) {
    throw new Error(`Yahoo options request failed (${response.status})`);
  }
  const data = await response.json();
  const result = data?.optionChain?.result?.[0];
  if (!result) throw new Error('Yahoo returned no option chain');
  return result;
}

export async function fetchOptionChain(symbol, expirationYmd, session) {
  if (!SYMBOLS.has(symbol)) throw new Error('Unsupported symbol');
  let active = session || (await openYahooSession());
  let result;
  try {
    result = await fetchYahooJson(active, symbol);
  } catch (error) {
    if (error.code !== 401) throw error;
    active = await openYahooSession();
    result = await fetchYahooJson(active, symbol);
  }

  const quote = result.quote || {};
  const price = Number(quote.regularMarketPrice);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error('Yahoo returned no usable underlying price');
  }

  const expirationDates = result.expirationDates || [];
  const expirations = expirationDates.map(expirationTsToYmd);
  let chosen = expirationYmd;
  if (!chosen || !expirations.includes(chosen)) {
    chosen = expirations[0] || null;
  }

  if (chosen) {
    const ts = ymdToExpirationTs(chosen, expirationDates);
    const firstExpiry = result.options?.[0]?.expirationDate;
    if (ts && firstExpiry !== ts) {
      result = await fetchYahooJson(active, symbol, ts);
    }
  }

  const puts = (result.options?.[0]?.puts || []).map(normalizePut);
  return {
    ok: true,
    source: 'yahoo',
    delayed: true,
    symbol,
    price,
    priceTime: quote.regularMarketTime || null,
    delayMinutes: quote.exchangeDataDelayedBy ?? null,
    quoteSourceName: quote.quoteSourceName || null,
    marketState: quote.marketState || null,
    expirations,
    expiration: chosen,
    puts,
    fetchedAt: new Date().toISOString()
  };
}

export async function fetchAllChains(symbol, session) {
  const first = await fetchOptionChain(symbol, null, session);
  const chains = {};
  chains[first.expiration] = first.puts;
  for (const expiration of first.expirations) {
    if (chains[expiration]) continue;
    const chain = await fetchOptionChain(symbol, expiration, session);
    chains[expiration] = chain.puts;
  }
  return {
    symbol,
    price: first.price,
    priceTime: first.priceTime,
    delayMinutes: first.delayMinutes,
    quoteSourceName: first.quoteSourceName,
    expirations: first.expirations,
    chains
  };
}

export { SYMBOLS };
