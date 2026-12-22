'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Market = require('../market.js');

describe('local calendar dates', () => {
  it('parses YYYY-MM-DD as a local calendar date, not UTC midnight', () => {
    const d = Market.parseYmd('2026-12-18');
    assert.equal(d.getFullYear(), 2026);
    assert.equal(d.getMonth(), 11);
    assert.equal(d.getDate(), 18);
    assert.equal(d.getHours(), 0);
  });

  it('formats a local date as YYYY-MM-DD', () => {
    assert.equal(Market.formatYmd(new Date(2027, 0, 15)), '2027-01-15');
  });

  it('counts calendar days without UTC off-by-one', () => {
    const from = Market.parseYmd('2026-12-22');
    const to = Market.parseYmd('2027-01-15');
    assert.equal(Market.calendarDaysBetween(from, to), 24);
  });

  it('reads Yahoo expiration timestamps as the UTC calendar date', () => {
    // 2027-01-15 00:00:00 UTC
    assert.equal(Market.expirationTsToYmd(1799971200), '2027-01-15');
    // 2027-06-17 00:00:00 UTC (Juneteenth Thursday shift)
    assert.equal(Market.expirationTsToYmd(1813190400), '2027-06-17');
  });
});

describe('monthly expiration and rollover', () => {
  const listed = [
    '2026-12-18',
    '2026-12-24',
    '2026-12-31',
    '2027-01-08',
    '2027-01-15',
    '2027-01-22',
    '2027-02-19',
    '2027-06-17'
  ];

  it('treats the listed expiration nearest the third Friday as the monthly', () => {
    assert.equal(Market.monthlyExpirationForMonth(listed, 2026, 12), '2026-12-18');
    assert.equal(Market.monthlyExpirationForMonth(listed, 2027, 1), '2027-01-15');
    assert.equal(Market.monthlyExpirationForMonth(listed, 2027, 6), '2027-06-17');
    assert.equal(Market.monthlyExpirationForMonth(['2026-12-24', '2026-12-31'], 2026, 12), null);
  });

  it('defaults to the next monthly that has not expired', () => {
    const now = new Date('2026-12-22T14:35:00Z'); // 8:35 AM CT
    assert.equal(Market.nextOpenMonthly(listed, now), '2027-01-15');
  });

  it('does not treat a later weekly as the monthly after the third Friday expires', () => {
    const afterMonthly = ['2026-12-24', '2026-12-31', '2027-01-08', '2027-01-15'];
    assert.equal(Market.monthlyExpirationForMonth(afterMonthly, 2026, 12), null);
    const now = new Date('2026-12-22T14:35:00Z');
    assert.equal(Market.nextOpenMonthly(afterMonthly, now), '2027-01-15');
  });

  it('keeps the monthly on expiration Friday before 3:00 PM Central', () => {
    const listedJan = ['2027-01-15', '2027-02-19'];
    const before = Market.zonedTimeToUtc('2027-01-15', 14, 59, 'America/Chicago');
    assert.equal(Market.nextOpenMonthly(listedJan, before), '2027-01-15');
  });

  it('rolls to the following monthly after 3:00 PM Central on expiration Friday', () => {
    const listedJan = ['2027-01-15', '2027-02-19'];
    const after = Market.zonedTimeToUtc('2027-01-15', 15, 0, 'America/Chicago');
    assert.equal(Market.nextOpenMonthly(listedJan, after), '2027-02-19');
  });

  it('never returns an already expired monthly', () => {
    const now = new Date('2026-12-22T14:35:00Z');
    const next = Market.nextOpenMonthly(listed, now);
    assert.notEqual(next, '2026-12-18');
    assert.equal(Market.isExpirationOpen('2026-12-18', now), false);
  });
});

describe('nearest listed expiration', () => {
  const listed = ['2027-01-08', '2027-01-15', '2027-01-22', '2027-02-19'];
  const now = new Date('2026-12-22T14:35:00Z');

  it('returns the same date when it is listed', () => {
    const result = Market.nearestListedExpiration(listed, '2027-01-15', now);
    assert.equal(result.expiration, '2027-01-15');
    assert.equal(result.snapped, false);
  });

  it('snaps a non-expiration date to the nearest listed expiration', () => {
    const result = Market.nearestListedExpiration(listed, '2027-01-13', now);
    assert.equal(result.expiration, '2027-01-15');
    assert.equal(result.snapped, true);
  });

  it('does not snap onto an expired contract', () => {
    const result = Market.nearestListedExpiration(
      ['2026-12-18', '2027-01-15'],
      '2026-12-18',
      now
    );
    assert.equal(result.expiration, '2027-01-15');
    assert.equal(result.snapped, true);
  });
});

describe('strike and quotes', () => {
  it('picks the listed put strike nearest 5% below the current price', () => {
    const strikes = [11, 11.5, 11.85, 12, 13];
    assert.equal(Market.defaultPutStrike(12.435, strikes), 11.85);
  });

  it('rejects zero, missing, or crossed bid/ask', () => {
    assert.equal(Market.usableBidAsk(0, 0.2), false);
    assert.equal(Market.usableBidAsk(0.1, 0), false);
    assert.equal(Market.usableBidAsk(null, 0.2), false);
    assert.equal(Market.usableBidAsk(0.3, 0.2), false);
    assert.equal(Market.usableBidAsk(0.1, 0.3), true);
  });

  it('uses mid when bid/ask are usable and last trade only as a labeled fallback', () => {
    const mid = Market.putPremium({ bid: 0.1, ask: 0.3, lastPrice: 0.18 });
    assert.equal(mid.kind, 'mid');
    assert.equal(mid.price, 0.2);

    const last = Market.putPremium({ bid: 0, ask: 0, lastPrice: 0.36, lastTradeDate: 1797884367 });
    assert.equal(last.kind, 'last');
    assert.equal(last.price, 0.36);

    const none = Market.putPremium({ bid: 0, ask: 0, lastPrice: 0 });
    assert.equal(none, null);
  });

  it('computes break even as strike minus premium', () => {
    assert.equal(Market.breakEven(26, 0.65), 25.35);
  });
});

describe('Black-Scholes implied volatility', () => {
  it('backs volatility out of a put mid and matches a known price', () => {
    const S = 25.79;
    const K = 26;
    const T = 28 / 365.25;
    const r = 0.043;
    const sigma = 0.2051;
    const price = Market.blackScholesPut(S, K, T, r, sigma);
    const iv = Market.impliedVolPut(price, S, K, T, r);
    assert.ok(Math.abs(iv - sigma) < 1e-4);
  });

  it('returns null when the premium cannot produce a real volatility', () => {
    assert.equal(Market.impliedVolPut(0, 25, 26, 28 / 365.25, 0.043), null);
    assert.equal(Market.impliedVolPut(30, 25, 26, 28 / 365.25, 0.043), null);
  });
});

describe('probability math', () => {
  it('keeps the existing lognormal sigma formula', () => {
    const sigma = Market.lognormalSigma(20.51, 28);
    const expected = 0.2051 * Math.sqrt(28 / 365.25);
    assert.ok(Math.abs(sigma - expected) < 1e-12);
  });
});
