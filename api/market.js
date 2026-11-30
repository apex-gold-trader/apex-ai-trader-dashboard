const json = (res, status, body) => {
  res.status(status).setHeader(
    "Content-Type",
    "application/json; charset=utf-8"
  );

  res.setHeader("Cache-Control", "no-store, max-age=0");

  return res.end(JSON.stringify(body));
};


// جميع الفريمات المدعومة
const INTERVALS = new Set([
  "1min",
  "5min",
  "15min",
  "30min",
  "45min",
  "1h",
  "2h",
  "4h",
  "8h",
  "1day",
  "1week",
  "1month"
]);


// توحيد أسماء الفريمات
function normalizeInterval(value) {
  const original = String(value || "15min")
    .trim()
    .toLowerCase();

  const key = original
    .replace(/\s+/g, "")
    .replace(/دقيقة|دقائق/g, "min")
    .replace(/ساعة|ساعات/g, "h")
    .replace(/يوم|أيام/g, "day")
    .replace(/أسبوع|اسبوع|أسابيع/g, "week")
    .replace(/شهر|أشهر/g, "month");

  const aliases = {
    "1m": "1min",
    "1min": "1min",
    "1minute": "1min",

    "5m": "5min",
    "5min": "5min",
    "5minutes": "5min",

    "15m": "15min",
    "15min": "15min",
    "15minutes": "15min",

    "30m": "30min",
    "30min": "30min",
    "30minutes": "30min",

    "45m": "45min",
    "45min": "45min",

    "1h": "1h",
    "1hr": "1h",
    "1hour": "1h",

    "2h": "2h",
    "2hr": "2h",
    "2hours": "2h",

    "4h": "4h",
    "4hr": "4h",
    "4hours": "4h",

    "8h": "8h",
    "8hr": "8h",
    "8hours": "8h",

    "1d": "1day",
    "1day": "1day",
    "1daily": "1day",

    "1w": "1week",
    "1week": "1week",

    "1mo": "1month",
    "1month": "1month"
  };

  const normalized = aliases[key] || key;

  return INTERVALS.has(normalized)
    ? normalized
    : null;
}


// حساب EMA
function ema(values, period) {
  if (values.length < period) {
    return null;
  }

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


// حساب RSI
function rsi(values, period = 14) {
  if (values.length <= period) {
    return null;
  }

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {
    const difference = values[i] - values[i - 1];

    if (difference > 0) {
      gains += difference;
    } else {
      losses -= difference;
    }
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < values.length; i++) {
    const difference = values[i] - values[i - 1];

    avgGain =
      (avgGain * (period - 1) +
        Math.max(difference, 0)) / period;

    avgLoss =
      (avgLoss * (period - 1) +
        Math.max(-difference, 0)) / period;
  }

  if (avgLoss === 0 && avgGain === 0) {
    return 50;
  }

  if (avgLoss === 0) {
    return 100;
  }

  if (avgGain === 0) {
    return 0;
  }

  return 100 - 100 / (1 + avgGain / avgLoss);
}


// حساب ATR
function atr(candles, period = 14) {
  if (candles.length <= period) {
    return null;
  }

  const trs = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    trs.push(
      Math.max(
        current.high - current.low,
        Math.abs(current.high - previous.close),
        Math.abs(current.low - previous.close)
      )
    );
  }

  const recent = trs.slice(-period);

  if (recent.length < period) {
    return null;
  }

  return recent.reduce((a, b) => a + b, 0) / period;
}


// إنشاء رابط Twelve Data
function createUrl(endpoint, params) {
  const url = new URL(
    `https://api.twelvedata.com/${endpoint}`
  );

  url.search = new URLSearchParams(params).toString();

  return url;
}


// تنفيذ طلب إلى Twelve Data
async function fetchTwelveData(endpoint, params, apiKey) {
  const url = createUrl(endpoint, {
    ...params,
    apikey: apiKey,
    format: "JSON"
  });

  const response = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(15000)
  });

  let data;

  try {
    data = await response.json();
  } catch {
    throw new Error(
      `Invalid response from Twelve Data (${endpoint}).`
    );
  }

  if (!response.ok || data.status === "error" || data.code) {
    throw new Error(
      data.message ||
      data.msg ||
      `Twelve Data ${endpoint} request failed: HTTP ${response.status}`
    );
  }

  return data;
}


// قراءة السعر الأحدث
async function getLatestPrice(symbol, apiKey) {
  const data = await fetchTwelveData(
    "price",
    { symbol },
    apiKey
  );

  const price = Number(data.price);

  if (!Number.isFinite(price) || price <= 0) {
    throw new Error("Invalid latest market price.");
  }

  return price;
}


// قراءة الشموع
async function getCandles(symbol, interval, outputsize, apiKey) {
  const data = await fetchTwelveData(
    "time_series",
    {
      symbol,
      interval,
      outputsize: String(outputsize),
      order: "ASC",
      timezone: "UTC"
    },
    apiKey
  );

  if (!Array.isArray(data.values)) {
    throw new Error(
      "Twelve Data did not return valid candle data."
    );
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
  })).filter(c => {
    const validNumbers = [
      c.open,
      c.high,
      c.low,
      c.close
    ].every(Number.isFinite);

    const validPrices =
      c.high >= c.low &&
      c.high >= c.open &&
      c.high >= c.close &&
      c.low <= c.open &&
      c.low <= c.close;

    return validNumbers && validPrices;
  });

  if (candles.length < 60) {
    throw new Error(
      `Not enough valid candles. Received ${candles.length}; at least 60 are required.`
    );
  }

  return candles;
}


// الدالة الرئيسية
export default async function handler(req, res) {
  if (req.method !== "GET") {
    return json(res, 405, {
      error: "Method not allowed."
    });
  }

  const apiKey = process.env.TWELVE_DATA_API_KEY;

  if (!apiKey) {
    return json(res, 503, {
      error: "TWELVE_DATA_API_KEY is not configured."
    });
  }

  const requestedInterval = Array.isArray(req.query.interval)
    ? req.query.interval[0]
    : req.query.interval;

  const interval = normalizeInterval(requestedInterval);

  if (!interval) {
    return json(res, 400, {
      error: "Unsupported interval.",
      receivedInterval: String(requestedInterval || ""),
      supportedIntervals: Array.from(INTERVALS)
    });
  }

  const symbol = String(
    process.env.MARKET_SYMBOL || "XAU/USD"
  ).trim();

  const requestedOutputsize = Number(
    process.env.MARKET_OUTPUTSIZE || 200
  );

  const outputsize = Number.isFinite(requestedOutputsize)
    ? Math.min(
        500,
        Math.max(60, Math.floor(requestedOutputsize))
      )
    : 200;

  try {
    // جلب السعر والشموع بالتوازي
    const [priceResult, candlesResult] = await Promise.allSettled([
      getLatestPrice(symbol, apiKey),
      getCandles(symbol, interval, outputsize, apiKey)
    ]);

    // الشموع ضرورية للتحليل
    if (candlesResult.status === "rejected") {
      throw candlesResult.reason;
    }

    const candles = candlesResult.value;

    const last = candles[candles.length - 1];
    const previous = candles[candles.length - 2];

    // السعر المباشر من endpoint /price
    // في حال تعذر جلبه نستخدم إغلاق آخر شمعة
    const livePrice =
      priceResult.status === "fulfilled"
        ? priceResult.value
        : last.close;

    const priceSource =
      priceResult.status === "fulfilled"
        ? "Twelve Data Real-Time Price"
        : "Latest Candle Close (Fallback)";

    const priceIsLive =
      priceResult.status === "fulfilled";

    const closes = candles.map(c => c.close);

    // المؤشرات الفنية
    const metrics = {
      price: livePrice,

      candleClose: last.close,

      previousClose: previous.close,

      change: livePrice - previous.close,

      candleChange: last.close - previous.close,

      ema9: ema(closes, 9),

      ema21: ema(closes, 21),

      ema50: ema(closes, 50),

      rsi14: rsi(closes, 14),

      atr14: atr(candles, 14),

      lastCandleTime: last.time,

      priceSource,

      priceIsLive
    };

    return json(res, 200, {
      symbol,

      interval,

      candles,

      metrics,

      currentPrice: livePrice,

      priceSource,

      priceIsLive,

      provider: "Twelve Data",

      receivedAt: new Date().toISOString(),

      warnings:
        priceIsLive
          ? []
          : [
              "Latest price endpoint unavailable. Displaying the latest candle close instead."
            ]
    });

  } catch (error) {
    return json(res, 502, {
      error:
        error.name === "TimeoutError"
          ? "Market data request timed out."
          : error.message || "Unable to retrieve market data.",

      provider: "Twelve Data"
    });
  }
      }
