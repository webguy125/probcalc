(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Market = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const RISK_FREE_RATE = 0.043;
  const CLOSE_HOUR_CT = 15;
  const CLOSE_ZONE = 'America/Chicago';

  function parseYmd(ymd) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function formatYmd(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function calendarDaysBetween(from, to) {
    const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
    const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
    return Math.round((b - a) / 86400000);
  }

  function expirationTsToYmd(ts) {
    const d = new Date(Number(ts) * 1000);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function tzParts(date, timeZone) {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    });
    const parts = {};
    fmt.formatToParts(date).forEach(function (p) {
      if (p.type !== 'literal') parts[p.type] = p.value;
    });
    return {
      year: Number(parts.year),
      month: Number(parts.month),
      day: Number(parts.day),
      hour: Number(parts.hour),
      minute: Number(parts.minute),
      second: Number(parts.second)
    };
  }

  function zonedTimeToUtc(ymd, hour, minute, timeZone) {
    const parsed = parseYmd(ymd);
    if (!parsed) return null;
    const wanted = Date.UTC(
      parsed.getFullYear(),
      parsed.getMonth(),
      parsed.getDate(),
      hour,
      minute,
      0
    );
    let utc = wanted;
    for (let i = 0; i < 4; i++) {
      const parts = tzParts(new Date(utc), timeZone);
      const asIf = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
      utc += wanted - asIf;
    }
    return new Date(utc);
  }

  function expirationCloseUtc(ymd) {
    return zonedTimeToUtc(ymd, CLOSE_HOUR_CT, 0, CLOSE_ZONE);
  }

  function isExpirationOpen(ymd, now) {
    const close = expirationCloseUtc(ymd);
    return !!(close && now < close);
  }

  function thirdFriday(year, month) {
    const first = new Date(year, month - 1, 1);
    const firstFridayOffset = (5 - first.getDay() + 7) % 7;
    return new Date(year, month - 1, 1 + firstFridayOffset + 14);
  }

  function monthlyExpirationForMonth(listed, year, month) {
    const friday = thirdFriday(year, month);
    const fridayYmd = formatYmd(friday);
    if (listed.indexOf(fridayYmd) !== -1) return fridayYmd;
    // Holiday shift: monthly is the listed session on or just before the third Friday.
    for (let back = 1; back <= 3; back++) {
      const shifted = new Date(friday.getFullYear(), friday.getMonth(), friday.getDate() - back);
      const ymd = formatYmd(shifted);
      if (listed.indexOf(ymd) !== -1) return ymd;
    }
    return null;
  }

  function monthlyExpirations(listed) {
    const months = {};
    listed.forEach(function (ymd) {
      const d = parseYmd(ymd);
      if (!d) return;
      months[d.getFullYear() + '-' + (d.getMonth() + 1)] = {
        year: d.getFullYear(),
        month: d.getMonth() + 1
      };
    });
    return Object.keys(months)
      .map(function (key) {
        const info = months[key];
        return monthlyExpirationForMonth(listed, info.year, info.month);
      })
      .filter(Boolean)
      .sort();
  }

  function nextOpenMonthly(listed, now) {
    const monthlies = monthlyExpirations(listed);
    for (let i = 0; i < monthlies.length; i++) {
      if (isExpirationOpen(monthlies[i], now)) return monthlies[i];
    }
    return null;
  }

  function openListed(listed, now) {
    return listed.filter(function (ymd) {
      return isExpirationOpen(ymd, now);
    });
  }

  function nearestListedExpiration(listed, wantedYmd, now) {
    const open = openListed(listed, now);
    if (!open.length) return { expiration: null, snapped: true };
    if (open.indexOf(wantedYmd) !== -1) {
      return { expiration: wantedYmd, snapped: false };
    }
    const wanted = parseYmd(wantedYmd) || now;
    let best = open[0];
    let bestDist = Infinity;
    open.forEach(function (ymd) {
      const dist = Math.abs(calendarDaysBetween(wanted, parseYmd(ymd)));
      if (dist < bestDist || (dist === bestDist && ymd > best)) {
        best = ymd;
        bestDist = dist;
      }
    });
    return { expiration: best, snapped: true };
  }

  function defaultPutStrike(price, strikes) {
    if (!strikes || !strikes.length || !(price > 0)) return null;
    const target = price * 0.95;
    let best = strikes[0];
    let bestDist = Math.abs(strikes[0] - target);
    for (let i = 1; i < strikes.length; i++) {
      const dist = Math.abs(strikes[i] - target);
      if (dist < bestDist || (dist === bestDist && strikes[i] < best)) {
        best = strikes[i];
        bestDist = dist;
      }
    }
    return best;
  }

  function usableBidAsk(bid, ask) {
    const b = Number(bid);
    const a = Number(ask);
    return Number.isFinite(b) && Number.isFinite(a) && b > 0 && a > 0 && a >= b;
  }

  function putPremium(put) {
    if (!put) return null;
    if (usableBidAsk(put.bid, put.ask)) {
      return { kind: 'mid', price: (Number(put.bid) + Number(put.ask)) / 2 };
    }
    const last = Number(put.lastPrice);
    if (Number.isFinite(last) && last > 0) {
      return {
        kind: 'last',
        price: last,
        lastTradeDate: put.lastTradeDate || null
      };
    }
    return null;
  }

  function breakEven(strike, premium) {
    return Number(strike) - Number(premium);
  }

  function erf(x) {
    const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741;
    const a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
    const sign = x < 0 ? -1 : 1;
    x = Math.abs(x);
    const t = 1.0 / (1.0 + p * x);
    const y = 1.0 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x));
    return sign * y;
  }

  function normalCDF(x) {
    return 0.5 * (1 + erf(x / Math.sqrt(2)));
  }

  function blackScholesPut(S, K, T, r, sigma) {
    if (!(T > 0) || !(sigma > 0)) return Math.max(K - S, 0);
    const sqrtT = Math.sqrt(T);
    const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
    const d2 = d1 - sigma * sqrtT;
    return K * Math.exp(-r * T) * normalCDF(-d2) - S * normalCDF(-d1);
  }

  function impliedVolPut(price, S, K, T, r) {
    if (!(price > 0) || !(S > 0) || !(K > 0) || !(T > 0)) return null;
    const discK = K * Math.exp(-r * T);
    const lower = Math.max(discK - S, 0);
    const upper = discK;
    if (price <= lower + 1e-10 || price >= upper - 1e-10) return null;
    let lo = 1e-4;
    let hi = 5;
    for (let i = 0; i < 12 && blackScholesPut(S, K, T, r, hi) < price; i++) hi *= 1.5;
    if (blackScholesPut(S, K, T, r, hi) < price) return null;
    for (let i = 0; i < 80; i++) {
      const mid = 0.5 * (lo + hi);
      if (blackScholesPut(S, K, T, r, mid) > price) hi = mid;
      else lo = mid;
    }
    const iv = 0.5 * (lo + hi);
    return Number.isFinite(iv) && iv > 0 ? iv : null;
  }

  function yearFraction(days) {
    return Math.max(Number(days), 0) / 365.25;
  }

  function lognormalSigma(volPercent, days) {
    return (volPercent / 100) * Math.sqrt(days / 365.25);
  }

  function findPut(puts, strike) {
    if (!puts) return null;
    const target = Number(strike);
    for (let i = 0; i < puts.length; i++) {
      if (Math.abs(Number(puts[i].strike) - target) < 1e-8) return puts[i];
    }
    return null;
  }

  function formatMonthDay(ymd) {
    const d = parseYmd(ymd);
    if (!d) return ymd;
    return d.toLocaleString('en-US', { month: 'short', day: 'numeric' });
  }

  function formatCentral(date) {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: CLOSE_ZONE,
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    }).format(date) + ' CT';
  }

  function formatCentralDate(date) {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: CLOSE_ZONE,
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    }).format(date);
  }

  return {
    RISK_FREE_RATE: RISK_FREE_RATE,
    parseYmd: parseYmd,
    formatYmd: formatYmd,
    calendarDaysBetween: calendarDaysBetween,
    expirationTsToYmd: expirationTsToYmd,
    zonedTimeToUtc: zonedTimeToUtc,
    expirationCloseUtc: expirationCloseUtc,
    isExpirationOpen: isExpirationOpen,
    thirdFriday: thirdFriday,
    monthlyExpirationForMonth: monthlyExpirationForMonth,
    monthlyExpirations: monthlyExpirations,
    nextOpenMonthly: nextOpenMonthly,
    nearestListedExpiration: nearestListedExpiration,
    defaultPutStrike: defaultPutStrike,
    usableBidAsk: usableBidAsk,
    putPremium: putPremium,
    breakEven: breakEven,
    normalCDF: normalCDF,
    blackScholesPut: blackScholesPut,
    impliedVolPut: impliedVolPut,
    yearFraction: yearFraction,
    lognormalSigma: lognormalSigma,
    findPut: findPut,
    formatMonthDay: formatMonthDay,
    formatCentral: formatCentral,
    formatCentralDate: formatCentralDate
  };
});
