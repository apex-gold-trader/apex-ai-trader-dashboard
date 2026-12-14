const json = (res, status, body) => {
  res.status(status).setHeader(
    "Content-Type",
    "application/json; charset=utf-8"
  );

  res.setHeader("Cache-Control", "no-store, max-age=0");

  return res.end(JSON.stringify(body));
};


// ==================================================
// الفريمات المدعومة
// ==================================================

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


// ==================================================
// مدة كل فريم بالمللي ثانية
// ==================================================

const INTERVAL_MS = {
  "1min": 60 * 1000,
  "5min": 5 * 60 * 1000,
  "15min": 15 * 60 * 1000,
  "30min": 30 * 60 * 1000,
  "45min": 45 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  "2h": 2 * 60 * 60 * 1000,
  "4h": 4 * 60 * 60 * 1000,
  "8h": 8 * 60 * 60 * 1000,
  "1day": 24 * 60 * 60 * 1000
};


// ==================================================
// توحيد أسماء الفريمات
// ==================================================

function normalizeInterval(value) {

  const original = String(value || "1min")
    .trim()
    .toLowerCase();

  const aliases = {
    "1m": "1min",
    "1min": "1min",
    "1minute": "1min",

    "5m": "5min",
    "5min": "5min",

    "15m": "15min",
    "15min": "15min",

    "30m": "30min",
    "30min": "30min",

    "45m": "45min",
    "45min": "45min",

    "1h": "1h",
    "1hr": "1h",
    "1hour": "1h",

    "2h": "2h",
    "2hr": "2h",

    "4h": "4h",
    "4hr": "4h",

    "8h": "8h",
    "8hr": "8h",

    "1d": "1day",
    "1day": "1day",

    "1w": "1week",
    "1week": "1week",

    "1mo": "1month",
    "1month": "1month"
  };

  const normalized = aliases[original] || original;

  return INTERVALS.has(normalized)
    ? normalized
    : null;
}


// ==================================================
// حساب EMA
// ==================================================

function ema(values, period) {

  if (values.length < period) {
    return null;
  }

  const multiplier = 2 / (period + 1);

  let result =
    values.slice(0, period)
      .reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < values.length; i++) {

    result =
      values[i] * multiplier +
      result * (1 - multiplier);

  }

  return result;
}


// ==================================================
// حساب RSI بطريقة Wilder
// ==================================================

function rsi(values, period = 14) {

  if (values.length <= period) {
    return null;
  }

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {

    const change = values[i] - values[i - 1];

    gains += Math.max(change, 0);
    losses += Math.max(-change, 0);

  }

  let averageGain = gains / period;
  let averageLoss = losses / period;

  for (let i = period + 1; i < values.length; i++) {

    const change = values[i] - values[i - 1];

    averageGain =
      (averageGain * (period - 1) +
        Math.max(change, 0)) / period;

    averageLoss =
      (averageLoss * (period - 1) +
        Math.max(-change, 0)) / period;

  }

  if (averageGain === 0 && averageLoss === 0) {
    return 50;
  }

  if (averageLoss === 0) {
    return 100;
  }

  if (averageGain === 0) {
    return 0;
  }

  const rs = averageGain / averageLoss;

  return 100 - 100 / (1 + rs);
}


// ==================================================
// حساب ATR بطريقة Wilder
// ==================================================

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

  if (trs.length < period) {
    return null;
  }

  let result = trs
    .slice(0, period)
    .reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < trs.length; i++) {

    result =
      (result * (period - 1) + trs[i]) / period;

  }

  return result;
}


// ==================================================
// إنشاء رابط Twelve Data
// ==================================================

function createUrl(endpoint, params) {

  const url = new URL(
    `https://api.twelvedata.com/${endpoint}`
  );

  url.search = new URLSearchParams(params).toString();

  return url;
}


// ==================================================
// طلب بيانات Twelve Data
// ==================================================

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
      `Invalid Twelve Data response: ${endpoint}`
    );

  }

  if (
    !response.ok ||
    data.status === "error" ||
    data.code
  ) {

    throw new Error(
      data.message ||
      data.msg ||
      `Twelve Data HTTP ${response.status}`
    );

  }

  return data;
}


// ==================================================
// السعر المباشر
// ==================================================

async function getLatestPrice(symbol, apiKey) {

  const data = await fetchTwelveData(
    "price",
    { symbol },
    apiKey
  );

  const price = Number(data.price);

  if (
    !Number.isFinite(price) ||
    price <= 0
  ) {

    throw new Error(
      "Invalid live market price."
    );

  }

  return price;
}


// ==================================================
// التحقق من وقت الشمعة
// ==================================================

function parseCandleTime(value) {

  const text = String(value || "").trim();

  // Twelve Data يرجع الوقت بصيغة UTC عند تحديد timezone=UTC
  const normalized = text.includes("T")
    ? text
    : text.replace(" ", "T");

  const hasTimezone =
    /Z$|[+-]\d{2}:\d{2}$/.test(normalized);

  const date = new Date(
    hasTimezone
      ? normalized
      : `${normalized}Z`
  );

  return date.getTime();
}


// ==================================================
// قراءة الشموع وترتيبها
// ==================================================

async function getCandles(
  symbol,
  interval,
  outputsize,
  apiKey
) {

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
      "Twelve Data did not return candle values."
    );

  }

  const candles = data.values.map(v => ({

    time: v.datetime,

    timestamp: parseCandleTime(v.datetime),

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
      c.close,
      c.timestamp
    ].every(Number.isFinite);

    const validPrices =
      c.high >= c.low &&
      c.high >= c.open &&
      c.high >= c.close &&
      c.low <= c.open &&
      c.low <= c.close;

    return validNumbers && validPrices;

  });


  // ترتيب زمني من الأقدم إلى الأحدث
  candles.sort(
    (a, b) => a.timestamp - b.timestamp
  );


  // حذف الشموع المكررة
  const unique = [];

  const seen = new Set();

  for (const candle of candles) {

    if (seen.has(candle.timestamp)) {
      continue;
    }

    seen.add(candle.timestamp);

    unique.push(candle);

  }


  // استبعاد الشمعة التي لم تغلق بعد
  const duration = INTERVAL_MS[interval];

  const now = Date.now();

  const closedCandles = unique.filter(c => {

    if (!duration) {
      return true;
    }

    return c.timestamp + duration <= now;

  });


  if (closedCandles.length < 60) {

    throw new Error(
      `Not enough completed candles. Received ${closedCandles.length}.`
    );

  }

  return closedCandles;

}


// ==================================================
// الدالة الرئيسية
// ==================================================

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


  const requestedInterval =
    Array.isArray(req.query.interval)
      ? req.query.interval[0]
      : req.query.interval;


  const interval = normalizeInterval(
    requestedInterval
  );


  if (!interval) {

    return json(res, 400, {

      error: "Unsupported interval.",

      receivedInterval: String(
        requestedInterval || ""
      )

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
        Math.max(100, Math.floor(requestedOutputsize))
      )

    : 200;


  try {

    const [
      priceResult,
      candlesResult
    ] = await Promise.allSettled([

      getLatestPrice(symbol, apiKey),

      getCandles(
        symbol,
        interval,
        outputsize,
        apiKey
      )

    ]);


    if (candlesResult.status === "rejected") {
      throw candlesResult.reason;
    }


    const candles = candlesResult.value;

    const last = candles[candles.length - 1];

    const previous = candles[candles.length - 2];


    const priceIsLive =
      priceResult.status === "fulfilled";


    const livePrice = priceIsLive
      ? priceResult.value
      : last.close;


    const priceSource = priceIsLive
      ? "Twelve Data Real-Time Price"
      : "Latest Completed Candle Close";


    const closes = candles.map(c => c.close);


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

      lastCandleTimestamp: last.timestamp,

      lastCandleClosed: true,

      priceSource,

      priceIsLive,

      interval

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

      warnings: priceIsLive
        ? []
        : [
            "Live price unavailable. Using latest completed candle close."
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
