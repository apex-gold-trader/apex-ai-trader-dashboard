const json = (res, status, body) => {
  res.status(status).setHeader(
    "Content-Type",
    "application/json; charset=utf-8"
  );

  res.setHeader("Cache-Control", "no-store");

  return res.end(JSON.stringify(body));
};


// جميع الفريمات المدعومة من Twelve Data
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


// تحويل أسماء الفريمات المختلفة إلى الصيغة الرسمية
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


// حساب المتوسط المتحرك EMA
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


// حساب مؤشر القوة النسبية RSI
function rsi(values, period = 14) {

  if (values.length <= period) {
    return null;
  }

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {

    const d = values[i] - values[i - 1];

    if (d > 0) {
      gains += d;
    } else {
      losses -= d;
    }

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


// حساب متوسط المدى الحقيقي ATR
function atr(candles, period = 14) {

  if (candles.length <= period) {
    return null;
  }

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

  const recent = trs.slice(-period);

  if (recent.length < period) {
    return null;
  }

  return recent.reduce((a, b) => a + b, 0) / period;

}


// الدالة الرئيسية
export default async function handler(req, res) {

  // السماح بطلب GET فقط
  if (req.method !== "GET") {

    return json(res, 405, {
      error: "Method not allowed"
    });

  }


  // التحقق من مفتاح Twelve Data
  const apiKey = process.env.TWELVE_DATA_API_KEY;

  if (!apiKey) {

    return json(res, 503, {
      error: "TWELVE_DATA_API_KEY is not configured."
    });

  }


  // قراءة الفريم القادم من الواجهة
  const requestedInterval = Array.isArray(req.query.interval)
    ? req.query.interval[0]
    : req.query.interval;

  const interval = normalizeInterval(requestedInterval);


  // التحقق من صحة الفريم
  if (!interval) {

    return json(res, 400, {

      error: "Unsupported interval.",

      receivedInterval: String(
        requestedInterval || ""
      ),

      supportedIntervals: Array.from(INTERVALS)

    });

  }


  // رمز الذهب
  const symbol = String(
    process.env.MARKET_SYMBOL || "XAU/USD"
  ).trim();


  // عدد الشموع المطلوبة
  const requestedOutputsize = Number(
    process.env.MARKET_OUTPUTSIZE || 200
  );

  const outputsize = Number.isFinite(requestedOutputsize)
    ? Math.min(500, Math.max(60, Math.floor(requestedOutputsize)))
    : 200;


  try {

    // إنشاء رابط Twelve Data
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


    // إرسال الطلب
    const upstream = await fetch(url, {

      signal: AbortSignal.timeout(15000)

    });


    // قراءة استجابة مزود البيانات
    const data = await upstream.json();


    // معالجة أخطاء Twelve Data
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

        provider: "Twelve Data",

        status: upstream.status

      });

    }


    // تحويل الشموع إلى أرقام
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


    // التأكد من وجود بيانات كافية
    if (candles.length < 60) {

      return json(res, 502, {

        error: "Not enough valid candles returned.",

        receivedCandles: candles.length,

        requiredCandles: 60,

        provider: "Twelve Data"

      });

    }


    // استخراج أسعار الإغلاق
    const closes = candles.map(c => c.close);


    // آخر شمعة
    const last = candles[candles.length - 1];


    // الشمعة السابقة
    const previous = candles[candles.length - 2];


    // حساب المؤشرات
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


    // إرسال البيانات إلى الواجهة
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
