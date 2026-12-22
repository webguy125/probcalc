# Options Probability Calculator

Single-page calculator for example Ford, Pfizer, and AT&T listed puts.

The page loads delayed Yahoo Finance option quotes through `/api/quotes`. If that live request fails, it reads `data/chains.json`.

Refresh the saved file with:

```bash
node scripts/refresh-chains.mjs
```

Run the date, quote, and volatility tests with:

```bash
node --test tests/market.test.js
```

The weekly pivot job should keep editing the hidden `*_pivHigh`, `*_pivLow`, and `*_pivClose` inputs. Prices, volatility, strikes, and expirations now fill from listed puts.
