const json = (res, status, body) => {

  res.status(status).setHeader(
    "Content-Type",
    "application/json; charset=utf-8"
  );

  res.setHeader("Cache-Control", "no-store");

  return res.end(JSON.stringify(body));

};

const INTERVALS = new Set([
  "1min",
  "5min",
  "15min",
  "30min",
  "1h",
  "4h"
]);

function ema(values, period) {

  if (values.length < period) return null;

  const k = 2 / (period + 1);

  let value =
    values.slice(0, period)
      .reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < values.length; i++) {

    value =
      values[i] * k + value * (1 - k);

  }

  return value;

}

function rsi(values, period = 14) {

  if (values.length <= period) return null;

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {

    const d = values[i] - values[i - 1];

    if (d > 0) gains += d;
    else losses -= d;

  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < values.length; i++) {

    const d = values[i] - values[i - 1];

    avgGain =
      (avgGain * (period - 1) +
        Math.max(d, 0)) / period;

    avgLoss =
      (avgLoss * (period - 1) +
        Math.max(-d, 0)) / period;

  }

  if (avgLoss === 0) return 100;

  return 100 - 100 / (1 + avgGain / avgLoss);

}

function atr(candles, period = 14) {

  if (candles.length <= period) return null;

  const trs = [];

  for (let i = 1; i < candles.length; i++) {

    const c = candles[i];
    const p = candles[i - 1];

    trs.push(
      Math.max(
        c.high - c.low,
        Math.abs(c.high - p.close),
        Math.abs(c.low - p.close)
      )
    );

  }

  return trs.slice(-period)
    .reduce((a, b) => a + b, 0) / period;

}

export default async function handler(req, res) {

  if (req.method !== "GET") {

    return json(res, 405, {
      error: "Method not allowed"
    });

  }

  const apiKey = process.env.TWELVE_DATA_API_KEY;

  if (!apiKey) {

    return json(res, 503, {
      error: "TWELVE_DATA_API_KEY is not configured."
    });

  }

  const interval = String(
    req.query.interval || "15min"
  );

  if (!INTERVALS.has(interval)) {

    return json(res, 400, {
      error: "Unsupported interval."
    });

  }

  const symbol =
    String(process.env.MARKET_SYMBOL || "XAU/USD");

  const outputsize = Math.min(
    500,
    Math.max(
      60,
      Number(process.env.MARKET_OUTPUTSIZE || 200)
    )
  );

  try {

    const url = new URL(
      "https://api.twelvedata.com/time_series"
    );

    url.search = new URLSearchParams({

      symbol,

      interval,

      outputsize: String(outputsize),

      apikey: apiKey,

      format: "JSON",

      order: "ASC"

    }).toString();

    const upstream = await fetch(url, {

      signal: AbortSignal.timeout(12000)

    });

    const data = await upstream.json();

    if (
      !upstream.ok ||
      data.status === "error" ||
      !Array.isArray(data.values)
    ) {

      const message =
        data.message ||
        `Market provider returned HTTP ${upstream.status}`;

      return json(res, 502, {
        error: message,
        provider: "Twelve Data"
      });

    }

    const candles = data.values.map(v => ({

      time: v.datetime,

      open: Number(v.open),

      high: Number(v.high),

      low: Number(v.low),

      close: Number(v.close),

      volume:
        v.volume == null
          ? null
          : Number(v.volume)

    })).filter(c =>
      [
        c.open,
        c.high,
        c.low,
        c.close
      ].every(Number.isFinite)
    );

    if (candles.length < 30) {

      return json(res, 502, {
        error: "Not enough candles returned."
      });

    }

    const closes = candles.map(c => c.close);

    const last = candles[candles.length - 1];

    const previous = candles[candles.length - 2];

    const metrics = {

      price: last.close,

      previousClose: previous.close,

      change: last.close - previous.close,

      ema9: ema(closes, 9),

      ema21: ema(closes, 21),

      ema50: ema(closes, 50),

      rsi14: rsi(closes, 14),

      atr14: atr(candles, 14),

      lastCandleTime: last.time

    };

    return json(res, 200, {

      symbol,

      interval,

      candles,

      metrics,

      provider: "Twelve Data",

      receivedAt: new Date().toISOString()

    });

  } catch (error) {

    return json(res, 502, {

      error:
        error.name === "TimeoutError"
          ? "Market data request timed out."
          : "Unable to retrieve market data.",

      detail: error.message

    });

  }

  }
