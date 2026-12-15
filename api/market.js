const json = (res, status, body) => {
  res.status(status).setHeader(
    "Content-Type",
    "application/json; charset=utf-8"
  );

  res.setHeader(
    "Cache-Control",
    "no-store, max-age=0"
  );

  return res.end(JSON.stringify(body));
};


// النظام يعتمد على فريم الدقيقة فقط
const INTERVAL = "1min";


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
    const difference =
      values[i] - values[i - 1];

    if (difference > 0) {
      gains += difference;
    } else {
      losses -= difference;
    }
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (
    let i = period + 1;
    i < values.length;
    i++
  ) {
    const difference =
      values[i] - values[i - 1];

    avgGain =
      (
        avgGain * (period - 1) +
        Math.max(difference, 0)
      ) / period;

    avgLoss =
      (
        avgLoss * (period - 1) +
        Math.max(-difference, 0)
      ) / period;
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
        Math.abs(
          current.high - previous.close
        ),
        Math.abs(
          current.low - previous.close
        )
      )
    );
  }

  const recent = trs.slice(-period);

  if (recent.length < period) {
    return null;
  }

  return recent.reduce(
    (a, b) => a + b,
    0
  ) / period;
}


// تحويل وقت الشمعة إلى توقيت UTC
function parseCandleTime(value) {
  if (!value) {
    return NaN;
  }

  const text = String(value).trim();

  // إذا كان الوقت يحتوي على منطقة زمنية بالفعل
  if (
    /Z$|[+-]\d{2}:\d{2}$/.test(text)
  ) {
    return Date.parse(text);
  }

  // Twelve Data يعيد الوقت بصيغة UTC
  return Date.parse(
    `${text.replace(" ", "T")}Z`
  );
}


// التحقق من اكتمال شمعة الدقيقة
function isClosedCandle(candle, now) {
  const timestamp = parseCandleTime(
    candle.time
  );

  // لا نستبعد الشمعة إذا تعذر تفسير وقتها
  if (!Number.isFinite(timestamp)) {
    return true;
  }

  const candleDuration = 60 * 1000;

  return (
    timestamp + candleDuration <= now
  );
}


// إنشاء رابط Twelve Data
function createUrl(endpoint, params) {
  const url = new URL(
    `https://api.twelvedata.com/${endpoint}`
  );

  url.search = new URLSearchParams(
    params
  ).toString();

  return url;
}


// تنفيذ طلب Twelve Data
async function fetchTwelveData(
  endpoint,
  params,
  apiKey
) {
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

  if (
    !response.ok ||
    data.status === "error" ||
    data.code
  ) {
    throw new Error(
      data.message ||
      data.msg ||
      `Twelve Data ${endpoint} request failed: HTTP ${response.status}`
    );
  }

  return data;
}


// جلب السعر المباشر
async function getLatestPrice(
  symbol,
  apiKey
) {
  const data = await fetchTwelveData(
    "price",
    {
      symbol
    },
    apiKey
  );

  const price = Number(data.price);

  if (
    !Number.isFinite(price) ||
    price <= 0
  ) {
    throw new Error(
      "Invalid latest market price."
    );
  }

  return price;
}


// جلب شموع M1
async function getCandles(
  symbol,
  outputsize,
  apiKey
) {
  const data = await fetchTwelveData(
    "time_series",
    {
      symbol,
      interval: INTERVAL,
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

    return (
      validNumbers &&
      validPrices &&
      c.open > 0 &&
      c.close > 0
    );
  });


  // ترتيب الشموع من الأقدم إلى الأحدث
  candles.sort((a, b) => {
    return (
      parseCandleTime(a.time) -
      parseCandleTime(b.time)
    );
  });


  // استبعاد شمعة الدقيقة غير المكتملة
  const now = Date.now();

  const closedCandles = candles.filter(
    candle => isClosedCandle(candle, now)
  );


  if (closedCandles.length < 60) {
    throw new Error(
      `Not enough completed M1 candles. Received ${closedCandles.length}; at least 60 are required.`
    );
  }

  return closedCandles;
}


// الدالة الرئيسية
export default async function handler(req, res) {

  if (req.method !== "GET") {
    return json(res, 405, {
      error: "Method not allowed."
    });
  }


  const apiKey =
    process.env.TWELVE_DATA_API_KEY;

  if (!apiKey) {
    return json(res, 503, {
      error: "TWELVE_DATA_API_KEY is not configured."
    });
  }


  // تثبيت النظام على M1
  const requestedInterval =
    Array.isArray(req.query.interval)
      ? req.query.interval[0]
      : req.query.interval;

  if (
    requestedInterval &&
    !["1min", "1m"].includes(
      String(requestedInterval)
        .trim()
        .toLowerCase()
    )
  ) {
    return json(res, 400, {
      error: "This platform supports M1 scalping only.",
      requestedInterval,
      supportedInterval: "1min"
    });
  }


  const symbol = String(
    process.env.MARKET_SYMBOL ||
    "XAU/USD"
  ).trim();


  const requestedOutputsize = Number(
    process.env.MARKET_OUTPUTSIZE || 200
  );

  const outputsize =
    Number.isFinite(requestedOutputsize)
      ? Math.min(
          500,
          Math.max(
            100,
            Math.floor(requestedOutputsize)
          )
        )
      : 200;


  try {

    // جلب السعر المباشر والشموع بالتوازي
    const [
      priceResult,
      candlesResult
    ] = await Promise.allSettled([

      getLatestPrice(
        symbol,
        apiKey
      ),

      getCandles(
        symbol,
        outputsize,
        apiKey
      )

    ]);


    // الشموع ضرورية للتحليل
    if (
      candlesResult.status === "rejected"
    ) {
      throw candlesResult.reason;
    }


    const candles = candlesResult.value;

    const last =
      candles[candles.length - 1];

    const previous =
      candles[candles.length - 2];


    // السعر المباشر
    const priceIsLive =
      priceResult.status === "fulfilled";

    const livePrice =
      priceIsLive
        ? priceResult.value
        : last.close;


    const priceSource =
      priceIsLive
        ? "Twelve Data Real-Time Price"
        : "Latest Completed M1 Candle Close";


    const closes = candles.map(
      candle => candle.close
    );


    // المؤشرات الفنية
    const metrics = {

      price: livePrice,

      candleClose: last.close,

      previousClose: previous.close,

      change:
        livePrice - previous.close,

      candleChange:
        last.close - previous.close,

      ema9: ema(closes, 9),

      ema21: ema(closes, 21),

      ema50: ema(closes, 50),

      rsi14: rsi(closes, 14),

      atr14: atr(candles, 14),

      lastCandleTime: last.time,

      previousCandleTime: previous.time,

      priceSource,

      priceIsLive,

      interval: "1min",

      candleCount: candles.length,

      candlesAreClosed: true
    };


    return json(res, 200, {

      symbol,

      interval: "1min",

      timeframe: "M1",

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
              "Latest price endpoint unavailable. Displaying the latest completed candle close instead."
            ]

    });

  } catch (error) {

    return json(res, 502, {

      error:
        error.name === "TimeoutError"
          ? "Market data request timed out."
          : error.message ||
            "Unable to retrieve market data.",

      provider: "Twelve Data",

      interval: "1min"

    });

  }
}
