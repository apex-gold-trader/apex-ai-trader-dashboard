// api/analyze.js

const json = (res, status, body) => {
  res.status(status).setHeader(
    "Content-Type",
    "application/json; charset=utf-8"
  );

  res.setHeader("Cache-Control", "no-store");

  return res.end(JSON.stringify(body));
};


// ==================================================
// الإعدادات العامة
// ==================================================

const MODE = "SCALPING";
const INTERVAL = "1min";

const MIN_CANDLES = 60;

const PRIMARY_MODEL =
  process.env.GEMINI_MODEL || "gemini-3.8-flash";

const FALLBACK_MODEL =
  process.env.GEMINI_FALLBACK_MODEL ||
  "gemini-3.5-flash-lite";


// ==================================================
// أدوات مساعدة
// ==================================================

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}


function average(values) {
  if (!values.length) return 0;

  return values.reduce((a, b) => a + b, 0) /
    values.length;
}


function roundPrice(value) {
  return Number(Number(value).toFixed(2));
}


function validNumber(value) {
  const number = Number(value);

  return Number.isFinite(number);
}


function safeNumber(value, fallback = 0) {
  const number = Number(value);

  return Number.isFinite(number)
    ? number
    : fallback;
}


function sleep(ms) {
  return new Promise(resolve => {
    setTimeout(resolve, ms);
  });
}


// ==================================================
// المتوسط المتحرك EMA
// ==================================================

function calculateEMA(values, period) {
  if (
    !Array.isArray(values) ||
    values.length < period
  ) {
    return null;
  }

  const multiplier = 2 / (period + 1);

  let ema = average(
    values.slice(0, period)
  );

  for (
    let i = period;
    i < values.length;
    i++
  ) {
    ema =
      values[i] * multiplier +
      ema * (1 - multiplier);
  }

  return ema;
}


// ==================================================
// حساب True Range
// ==================================================

function calculateTrueRanges(candles) {
  const ranges = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    const tr = Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close)
    );

    ranges.push(tr);
  }

  return ranges;
}


// ==================================================
// حساب ATR
// ==================================================

function calculateATR(candles, period = 14) {
  const ranges = calculateTrueRanges(candles);

  if (ranges.length < period) {
    return 0;
  }

  return average(
    ranges.slice(-period)
  );
}


// ==================================================
// حساب مؤشر كفاءة حركة السعر
// ==================================================

function calculateEfficiencyRatio(
  candles,
  period = 8
) {
  if (candles.length < period + 1) {
    return 0;
  }

  const recent = candles.slice(-(period + 1));

  const netMove = Math.abs(
    recent[recent.length - 1].close -
    recent[0].close
  );

  let totalMove = 0;

  for (let i = 1; i < recent.length; i++) {
    totalMove += Math.abs(
      recent[i].close - recent[i - 1].close
    );
  }

  if (totalMove <= 0) return 0;

  return netMove / totalMove;
}


// ==================================================
// تحليل الشموع والسيولة
// ==================================================

function analyzePriceStructure(candles) {
  const last = candles[candles.length - 1];

  const previous = candles[candles.length - 2];

  const previousRange = candles.slice(-13, -1);

  const highs = previousRange.map(c => c.high);
  const lows = previousRange.map(c => c.low);

  const recentHigh = Math.max(...highs);
  const recentLow = Math.min(...lows);

  const candleRange = Math.max(
    last.high - last.low,
    0.000001
  );

  const body = Math.abs(
    last.close - last.open
  );

  const bodyRatio = body / candleRange;

  const upperWick =
    last.high - Math.max(last.open, last.close);

  const lowerWick =
    Math.min(last.open, last.close) - last.low;

  const bullish = last.close > last.open;
  const bearish = last.close < last.open;

  const bullishSweep =
    last.low < recentLow &&
    last.close > recentLow;

  const bearishSweep =
    last.high > recentHigh &&
    last.close < recentHigh;

  const bullishBreak =
    last.close > recentHigh;

  const bearishBreak =
    last.close < recentLow;

  return {
    recentHigh,
    recentLow,

    candleRange,
    body,
    bodyRatio,

    upperWick,
    lowerWick,

    bullish,
    bearish,

    bullishSweep,
    bearishSweep,

    bullishBreak,
    bearishBreak,

    previousClose: previous.close
  };
}


// ==================================================
// التحليل الفني المتقدم
// ==================================================

function technicalDirection(candles, metrics) {
  const closes = candles.map(c => c.close);

  const last = candles[candles.length - 1];

  const structure = analyzePriceStructure(candles);

  const ema9 = safeNumber(metrics.ema9);
  const ema21 = safeNumber(metrics.ema21);
  const ema50 = safeNumber(metrics.ema50);

  const rsi = safeNumber(metrics.rsi14);

  const calculatedEma9 = calculateEMA(closes, 9);
  const calculatedEma21 = calculateEMA(closes, 21);
  const calculatedEma50 = calculateEMA(closes, 50);

  const ema9Value =
    ema9 > 0 ? ema9 : calculatedEma9;

  const ema21Value =
    ema21 > 0 ? ema21 : calculatedEma21;

  const ema50Value =
    ema50 > 0 ? ema50 : calculatedEma50;

  const ema21Previous = calculateEMA(
    closes.slice(0, -3),
    21
  );

  let buyScore = 0;
  let sellScore = 0;

  const buyReasons = [];
  const sellReasons = [];

  // ----------------------------------------------
  // 1. ترتيب المتوسطات السريعة
  // ----------------------------------------------

  if (
    ema9Value &&
    ema21Value &&
    ema9Value > ema21Value
  ) {
    buyScore += 2;
    buyReasons.push("EMA9 أعلى من EMA21");
  }

  if (
    ema9Value &&
    ema21Value &&
    ema9Value < ema21Value
  ) {
    sellScore += 2;
    sellReasons.push("EMA9 أسفل EMA21");
  }

  // ----------------------------------------------
  // 2. الاتجاه العام
  // ----------------------------------------------

  if (
    ema21Value &&
    ema50Value &&
    ema21Value > ema50Value
  ) {
    buyScore += 1;
    buyReasons.push("EMA21 أعلى من EMA50");
  }

  if (
    ema21Value &&
    ema50Value &&
    ema21Value < ema50Value
  ) {
    sellScore += 1;
    sellReasons.push("EMA21 أسفل EMA50");
  }

  // ----------------------------------------------
  // 3. ميل EMA21
  // ----------------------------------------------

  if (
    ema21Value &&
    ema21Previous &&
    ema21Value > ema21Previous
  ) {
    buyScore += 1;
    buyReasons.push("ميل EMA21 صاعد");
  }

  if (
    ema21Value &&
    ema21Previous &&
    ema21Value < ema21Previous
  ) {
    sellScore += 1;
    sellReasons.push("ميل EMA21 هابط");
  }

  // ----------------------------------------------
  // 4. RSI
  // ----------------------------------------------

  if (rsi >= 52 && rsi <= 70) {
    buyScore += 1;
    buyReasons.push("زخم RSI إيجابي");
  }

  if (rsi <= 48 && rsi >= 30) {
    sellScore += 1;
    sellReasons.push("زخم RSI سلبي");
  }

  // ----------------------------------------------
  // 5. موقع السعر من EMA9
  // ----------------------------------------------

  if (
    ema9Value &&
    last.close > ema9Value
  ) {
    buyScore += 1;
    buyReasons.push("السعر أعلى EMA9");
  }

  if (
    ema9Value &&
    last.close < ema9Value
  ) {
    sellScore += 1;
    sellReasons.push("السعر أسفل EMA9");
  }

  // ----------------------------------------------
  // 6. زخم آخر ثلاث شموع
  // ----------------------------------------------

  const momentumReference =
    candles[candles.length - 4];

  if (momentumReference) {
    const momentum =
      last.close - momentumReference.close;

    if (momentum > 0) {
      buyScore += 1;
      buyReasons.push("زخم سعري صاعد");
    }

    if (momentum < 0) {
      sellScore += 1;
      sellReasons.push("زخم سعري هابط");
    }
  }

  // ----------------------------------------------
  // 7. بنية السوق والسيولة
  // ----------------------------------------------

  if (
    structure.bullishBreak ||
    structure.bullishSweep
  ) {
    buyScore += 2;
    buyReasons.push(
      structure.bullishBreak
        ? "اختراق قمة قصيرة"
        : "استعادة مستوى بعد سحب سيولة"
    );
  }

  if (
    structure.bearishBreak ||
    structure.bearishSweep
  ) {
    sellScore += 2;
    sellReasons.push(
      structure.bearishBreak
        ? "كسر قاع قصير"
        : "رفض مستوى بعد سحب سيولة"
    );
  }

  // ----------------------------------------------
  // 8. قوة الشمعة
  // ----------------------------------------------

  if (
    structure.bullish &&
    structure.bodyRatio >= 0.55
  ) {
    buyScore += 1;
    buyReasons.push("شمعة صاعدة بجسم قوي");
  }

  if (
    structure.bearish &&
    structure.bodyRatio >= 0.55
  ) {
    sellScore += 1;
    sellReasons.push("شمعة هابطة بجسم قوي");
  }

  // ----------------------------------------------
  // القرار الفني
  // ----------------------------------------------

  let direction = "WAIT";

  const scoreDifference =
    Math.abs(buyScore - sellScore);

  if (
    buyScore >= 7 &&
    buyScore >= sellScore + 2
  ) {
    direction = "BUY";
  }

  if (
    sellScore >= 7 &&
    sellScore >= buyScore + 2
  ) {
    direction = "SELL";
  }

  const winningScore =
    direction === "BUY"
      ? buyScore
      : direction === "SELL"
        ? sellScore
        : Math.max(buyScore, sellScore);

  const strength = clamp(
    45 + winningScore * 5,
    0,
    100
  );

  return {
    direction,

    buyScore,
    sellScore,

    scoreDifference,

    winningScore,

    strength,

    buyReasons,
    sellReasons,

    structure
  };
}


// ==================================================
// تقييم جودة السوق
// ==================================================

function evaluateMarketQuality(candles) {
  const atr14 = calculateATR(candles, 14);

  const ranges = calculateTrueRanges(candles);

  const atrBaseline = average(
    ranges.slice(-50)
  );

  const efficiency = calculateEfficiencyRatio(
    candles,
    8
  );

  const last = candles[candles.length - 1];

  const volatilityRatio =
    atrBaseline > 0
      ? atr14 / atrBaseline
      : 1;

  const lastRange =
    last.high - last.low;

  const reasons = [];

  let acceptable = true;

  // لا نتداول في سوق شديد الهدوء
  if (volatilityRatio < 0.55) {
    acceptable = false;
    reasons.push("التذبذب منخفض جداً");
  }

  // لا نتداول في حركة شديدة الاضطراب
  if (volatilityRatio > 1.65) {
    acceptable = false;
    reasons.push("التذبذب مرتفع وغير مستقر");
  }

  // تجنب السوق العرضي
  if (efficiency < 0.18) {
    acceptable = false;
    reasons.push("حركة السعر جانبية أو متداخلة");
  }

  // تجنب شمعة شديدة الاتساع
  if (
    atr14 > 0 &&
    lastRange > atr14 * 2.2
  ) {
    acceptable = false;
    reasons.push("آخر شمعة ذات حركة استثنائية");
  }

  return {
    acceptable,

    atr14,

    atrBaseline,

    volatilityRatio,

    efficiency,

    lastRange,

    reasons
  };
}


// ==================================================
// حساب مناطق السيولة القريبة
// ==================================================

function calculateLiquidity(candles) {
  const recent = candles.slice(-12);

  const highs = recent.map(c => c.high);
  const lows = recent.map(c => c.low);

  return {
    swingHigh: Math.max(...highs),
    swingLow: Math.min(...lows)
  };
}


// ==================================================
// حساب اللوت الإرشادي
// ==================================================

function calculateLotTier(
  confidence,
  volatilityRatio,
  technicalScore
) {
  let numericValue = 0.01;

  let tier = "SMALL";
  let label = "صغير";

  if (confidence >= 85) {
    numericValue = 0.03;
    tier = "HIGH";
    label = "مرتفع";
  } else if (confidence >= 75) {
    numericValue = 0.02;
    tier = "MEDIUM";
    label = "متوسط";
  } else if (confidence >= 70) {
    numericValue = 0.02;
    tier = "MEDIUM";
    label = "متوسط";
  } else {
    numericValue = 0.01;
    tier = "SMALL";
    label = "صغير";
  }

  // تخفيض اللوت عند ارتفاع التذبذب
  if (volatilityRatio > 1.30) {
    numericValue = Math.max(
      0.01,
      numericValue - 0.01
    );
  }

  // تخفيض اللوت إذا كان التأكيد الفني أقل
  if (technicalScore < 8) {
    numericValue = Math.max(
      0.01,
      numericValue - 0.01
    );
  }

  if (numericValue <= 0.01) {
    tier = "SMALL";
    label = "صغير";
  } else if (numericValue <= 0.02) {
    tier = "MEDIUM";
    label = "متوسط";
  } else {
    tier = "HIGH";
    label = "مرتفع";
  }

  return {
    tier,

    label,

    numericValue,

    reason:
      "تم تحديد الرقم الإرشادي حسب درجة الثقة والتأكيد الفني والتذبذب.",

    note:
      "اللوت رقم إرشادي فقط وليس حساباً للمخاطرة أو ربطاً برصيد ثابت. تحقق من مواصفات عقد الذهب لدى وسيطك ومن الخسارة المحتملة قبل استخدامه. لا يوجد تنفيذ تلقائي."
  };
}


// ==================================================
// إنشاء خطة الصفقة الديناميكية
// ==================================================

function calculatePlan(
  candles,
  metrics,
  direction,
  confidence,
  technical,
  market
) {
  const last = candles[candles.length - 1];

  const lastClose = last.close;

  const livePrice = safeNumber(
    metrics.price,
    lastClose
  );

  // استخدام السعر الحالي إن كان صالحاً
  const entry =
    livePrice > 0
      ? livePrice
      : lastClose;

  const atr = market.atr14;

  if (
    !Number.isFinite(atr) ||
    atr <= 0
  ) {
    return {
      valid: false,
      reason: "تعذر حساب ATR صالح."
    };
  }

  // منع الدخول إذا ابتعد السعر كثيراً
  // عن آخر شمعة مكتملة
  if (
    Math.abs(entry - lastClose) >
    atr * 0.70
  ) {
    return {
      valid: false,
      reason:
        "السعر الحالي ابتعد كثيراً عن آخر شمعة مكتملة؛ تجنبنا مطاردة الحركة."
    };
  }

  const liquidity = calculateLiquidity(candles);

  const recent = candles.slice(-9);

  const recentHigh = Math.max(
    ...recent.map(c => c.high)
  );

  const recentLow = Math.min(
    ...recent.map(c => c.low)
  );

  // حدود الوقف مرتبطة بالتذبذب
  const minimumRisk = atr * 0.62;
  const maximumRisk = atr * 1.35;

  const structureBuffer = atr * 0.10;

  let structuralRisk;
  let stopLoss;

  if (direction === "BUY") {
    const structuralStop =
      recentLow - structureBuffer;

    structuralRisk =
      entry - structuralStop;

    if (structuralRisk > maximumRisk) {
      return {
        valid: false,
        reason:
          "منطقة إبطال الشراء بعيدة جداً؛ الوقف الهيكلي يتجاوز الحد المقبول."
      };
    }

    const riskDistance = Math.max(
      minimumRisk,
      structuralRisk
    );

    stopLoss = entry - riskDistance;

  } else {
    const structuralStop =
      recentHigh + structureBuffer;

    structuralRisk =
      structuralStop - entry;

    if (structuralRisk > maximumRisk) {
      return {
        valid: false,
        reason:
          "منطقة إبطال البيع بعيدة جداً؛ الوقف الهيكلي يتجاوز الحد المقبول."
      };
    }

    const riskDistance = Math.max(
      minimumRisk,
      structuralRisk
    );

    stopLoss = entry + riskDistance;
  }

  const riskDistance = Math.abs(
    entry - stopLoss
  );

  if (
    !Number.isFinite(riskDistance) ||
    riskDistance <= 0
  ) {
    return {
      valid: false,
      reason: "مسافة وقف الخسارة غير صالحة."
    };
  }

  // ----------------------------------------------
  // تعديل الأهداف حسب قوة الإشارة والتذبذب
  // ----------------------------------------------

  const strengthFactor = clamp(
    0.94 + (technical.strength - 70) / 250,
    0.90,
    1.10
  );

  const volatilityFactor = clamp(
    market.volatilityRatio,
    0.80,
    1.20
  );

  const dynamicFactor =
    strengthFactor * volatilityFactor;

  const targetMultipliers = [
    0.68,
    1.08,
    1.48
  ].map(value => value * dynamicFactor);

  const takeProfits = targetMultipliers.map(
    (multiplier, index) => {
      const distance =
        riskDistance * multiplier;

      const price =
        direction === "BUY"
          ? entry + distance
          : entry - distance;

      return {
        name: `TP${index + 1}`,

        price: roundPrice(price),

        riskReward: Number(
          multiplier.toFixed(2)
        )
      };
    }
  );

  // ----------------------------------------------
  // فحص وجود عائق سيولة قريب جداً
  // ----------------------------------------------

  const opposingLiquidity =
    direction === "BUY"
      ? liquidity.swingHigh
      : liquidity.swingLow;

  const obstacleDistance =
    direction === "BUY"
      ? opposingLiquidity - entry
      : entry - opposingLiquidity;

  if (
    obstacleDistance > 0 &&
    obstacleDistance < atr * 0.35
  ) {
    return {
      valid: false,
      reason:
        "توجد منطقة سيولة معاكسة قريبة جداً من الدخول؛ مساحة الحركة غير كافية."
    };
  }

  // ----------------------------------------------
  // تأمين الصفقة اليدوي
  // ----------------------------------------------

  const firstTargetDistance =
    Math.abs(takeProfits[0].price - entry);

  const breakevenTriggerDistance =
    firstTargetDistance * 0.72;

  const breakevenTrigger =
    direction === "BUY"
      ? entry + breakevenTriggerDistance
      : entry - breakevenTriggerDistance;

  const breakevenStop = entry;

  // ----------------------------------------------
  // اللوت الإرشادي
  // ----------------------------------------------

  const lot = calculateLotTier(
    confidence,
    market.volatilityRatio,
    technical.winningScore
  );

  // ----------------------------------------------
  // النتيجة
  // ----------------------------------------------

  return {
    valid: true,

    entry: roundPrice(entry),

    stopLoss: roundPrice(stopLoss),

    takeProfits,

    riskDistance: roundPrice(riskDistance),

    riskReward: targetMultipliers.map(
      value => Number(value.toFixed(2))
    ),

    atr: roundPrice(atr),

    liquidity: {
      swingHigh: roundPrice(liquidity.swingHigh),
      swingLow: roundPrice(liquidity.swingLow)
    },

    lot,

    lotSize: lot.label,

    breakeven: {
      triggerPrice: roundPrice(
        breakevenTrigger
      ),

      stopPrice: roundPrice(
        breakevenStop
      ),

      instruction:
        "عند وصول السعر إلى مستوى التفعيل، يمكنك نقل وقف الخسارة يدوياً إلى سعر الدخول. لا يتم أي تحريك تلقائي."
    },

    modeDetails: {
      mode: "SCALPING",

      description:
        "خطة سكالبينج M1 ديناميكية مبنية على ATR وبنية السعر والسيولة وقوة الإشارة."
    }
  };
}


// ==================================================
// استخراج النص من Gemini
// ==================================================

function extractOutputText(data) {
  if (
    typeof data.output_text === "string" &&
    data.output_text.length > 0
  ) {
    return data.output_text;
  }

  if (Array.isArray(data.steps)) {
    const text = data.steps
      .filter(step => step.type === "model_output")
      .flatMap(step => step.content || [])
      .filter(item => item.type === "text")
      .map(item => item.text || "")
      .join("");

    if (text) return text;
  }

  if (Array.isArray(data.output)) {
    return data.output
      .flatMap(item => item.content || [])
      .filter(item => item.type === "text")
      .map(item => item.text || "")
      .join("");
  }

  return "";
}


// ==================================================
// طلب Gemini
// ==================================================

async function requestGemini({
  apiKey,
  model,
  prompt,
  timeout = 12000
}) {
  const endpoint =
    "https://generativelanguage.googleapis.com/v1beta/interactions";

  const controller = new AbortController();

  const timeoutId = setTimeout(() => {
    controller.abort();
  }, timeout);

  try {
    const response = await fetch(endpoint, {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },

      body: JSON.stringify({
        model,

        input: prompt,

        store: false,

        generation_config: {
          thinking_level: "low",
          max_output_tokens: 512
        },

        response_format: {
          type: "text",
          mime_type: "application/json",

          schema: {
            type: "object",

            properties: {
              decision: {
                type: "string",
                enum: ["BUY", "SELL", "WAIT"]
              },

              confidence: {
                type: "integer",
                minimum: 0,
                maximum: 100
              },

              rationale: {
                type: "string"
              },

              risks: {
                type: "string"
              }
            },

            required: [
              "decision",
              "confidence",
              "rationale",
              "risks"
            ]
          }
        }
      }),

      signal: controller.signal
    });

    const responseText = await response.text();

    let data = {};

    try {
      data = responseText
        ? JSON.parse(responseText)
        : {};
    } catch {
      throw new Error(
        "Gemini returned an unreadable response."
      );
    }

    if (!response.ok) {
      const error = new Error(
        data.error?.message ||
        `Gemini returned HTTP ${response.status}`
      );

      error.status = response.status;

      error.retryable = [
        408,
        429,
        500,
        502,
        503,
        504
      ].includes(response.status);

      throw error;
    }

    if (
      data.status &&
      data.status !== "completed"
    ) {
      const error = new Error(
        `Gemini interaction status: ${data.status}`
      );

      error.status = 502;
      error.retryable = false;

      throw error;
    }

    const raw = extractOutputText(data);

    if (!raw) {
      const error = new Error(
        "Gemini returned an empty response."
      );

      error.status = 502;
      error.retryable = false;

      throw error;
    }

    let result;

    try {
      result = JSON.parse(raw);
    } catch {
      const error = new Error(
        "Gemini returned invalid JSON."
      );

      error.status = 502;
      error.retryable = false;

      throw error;
    }

    return result;

  } catch (error) {
    if (error.name === "AbortError") {
      const timeoutError = new Error(
        "Gemini request timed out."
      );

      timeoutError.status = 408;
      timeoutError.retryable = true;

      throw timeoutError;
    }

    throw error;

  } finally {
    clearTimeout(timeoutId);
  }
}


// ==================================================
// إعادة المحاولة
// ==================================================

async function analyzeWithRetry({
  apiKey,
  model,
  prompt
}) {
  let lastError = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return await requestGemini({
        apiKey,
        model,
        prompt,
        timeout: 12000
      });

    } catch (error) {
      lastError = error;

      if (
        !error.retryable ||
        attempt === 2
      ) {
        break;
      }

      await sleep(800);
    }
  }

  throw lastError;
}


// ==================================================
// التحقق من الشموع
// ==================================================

function validateCandles(candles) {
  if (
    !Array.isArray(candles) ||
    candles.length < MIN_CANDLES
  ) {
    return false;
  }

  return candles.every(c => {
    const open = Number(c.open);
    const high = Number(c.high);
    const low = Number(c.low);
    const close = Number(c.close);

    return (
      [
        open,
        high,
        low,
        close
      ].every(Number.isFinite) &&

      high >= low &&

      high >= open &&
      high >= close &&

      low <= open &&
      low <= close &&

      open > 0 &&
      close > 0
    );
  });
}


// ==================================================
// الدالة الرئيسية
// ==================================================

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return json(res, 405, {
      error: "Method not allowed"
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return json(res, 503, {
      error:
        "GEMINI_API_KEY is not configured on the server."
    });
  }

  const {
    candles,
    metrics,
    mode = "SCALPING",
    interval = "1min",
    symbol = "XAU/USD"
  } = req.body || {};

  // ----------------------------------------------
  // M1 فقط
  // ----------------------------------------------

  if (
    mode !== MODE ||
    interval !== INTERVAL
  ) {
    return json(res, 400, {
      error:
        "This analysis engine supports SCALPING M1 only."
    });
  }

  // ----------------------------------------------
  // التحقق من البيانات
  // ----------------------------------------------

  if (
    !validateCandles(candles) ||
    !metrics ||
    typeof metrics !== "object"
  ) {
    return json(res, 400, {
      error: "Invalid market analysis payload."
    });
  }

  const normalizedCandles = candles.map(c => ({
    open: Number(c.open),
    high: Number(c.high),
    low: Number(c.low),
    close: Number(c.close)
  }));

  const technicalMetrics = {
    price: safeNumber(metrics.price),

    previousClose: safeNumber(
      metrics.previousClose
    ),

    change: safeNumber(metrics.change),

    ema9: safeNumber(metrics.ema9),

    ema21: safeNumber(metrics.ema21),

    ema50: safeNumber(metrics.ema50),

    rsi14: safeNumber(metrics.rsi14),

    atr14: safeNumber(metrics.atr14),

    lastCandleTime:
      metrics.lastCandleTime || null
  };

  // ----------------------------------------------
  // التحليل الفني
  // ----------------------------------------------

  const technical = technicalDirection(
    normalizedCandles,
    technicalMetrics
  );

  const market = evaluateMarketQuality(
    normalizedCandles
  );

  // ----------------------------------------------
  // فحص امتداد السعر عن EMA9
  // ----------------------------------------------

  const closes = normalizedCandles.map(
    c => c.close
  );

  const calculatedEma9 = calculateEMA(
    closes,
    9
  );

  const currentPrice =
    technicalMetrics.price > 0
      ? technicalMetrics.price
      : closes[closes.length - 1];

  let extensionTooLarge = false;

  if (calculatedEma9 && market.atr14 > 0) {
    extensionTooLarge =
      Math.abs(currentPrice - calculatedEma9) >
      market.atr14 * 0.85;
  }

  // ----------------------------------------------
  // لا نرسل طلباً للنموذج إذا كانت السوق غير مناسبة
  // ----------------------------------------------

  if (
    !market.acceptable ||
    technical.direction === "WAIT" ||
    extensionTooLarge
  ) {
    const reasons = [
      ...market.reasons
    ];

    if (technical.direction === "WAIT") {
      reasons.push(
        "التأكيد الفني غير كافٍ أو الاتجاه غير واضح."
      );
    }

    if (extensionTooLarge) {
      reasons.push(
        "السعر ممتد بعيداً عن EMA9؛ تجنب الدخول المتأخر."
      );
    }

    return json(res, 200, {
      symbol,

      mode: MODE,

      interval: INTERVAL,

      decision: "WAIT",

      confidence: 0,

      rationale:
        "لم تتحقق شروط جودة السوق والتأكيد الفني المطلوبة لإصدار توصية.",

      risks: reasons.join(" "),

      decisionReason:
        reasons.join(" "),

      technicalConfirmation: {
        direction: technical.direction,

        buyScore: technical.buyScore,

        sellScore: technical.sellScore,

        strength: technical.strength,

        buyReasons: technical.buyReasons,

        sellReasons: technical.sellReasons
      },

      marketQuality: {
        acceptable: market.acceptable,

        atr: roundPrice(market.atr14),

        volatilityRatio: Number(
          market.volatilityRatio.toFixed(2)
        ),

        efficiency: Number(
          market.efficiency.toFixed(2)
        )
      },

      plan: null,

      generatedAt: new Date().toISOString(),

      model: null,

      automaticExecution: false,

      disclaimer:
        "AI-assisted analysis only. No automatic trade execution."
    });
  }

  // ----------------------------------------------
  // تجهيز بيانات Gemini
  // ----------------------------------------------

  const recentCandles = normalizedCandles
    .slice(-60)
    .map(c => ({
      o: c.open,
      h: c.high,
      l: c.low,
      c: c.close
    }));

  const prompt = `
You are a strict professional XAU/USD GOLD M1 scalping analyst.

Analyze only the supplied data.

MARKET:
Symbol: ${symbol}
Timeframe: M1
Mode: SCALPING

The deterministic technical engine has produced:

Technical direction: ${technical.direction}
Buy score: ${technical.buyScore}
Sell score: ${technical.sellScore}
Technical strength: ${technical.strength}

Market volatility ratio:
${market.volatilityRatio}

Market efficiency ratio:
${market.efficiency}

Technical buy evidence:
${JSON.stringify(technical.buyReasons)}

Technical sell evidence:
${JSON.stringify(technical.sellReasons)}

Evaluate independently:

1. EMA alignment and slope.
2. RSI momentum.
3. Recent candle structure.
4. Short-term price momentum.
5. Liquidity sweep or breakout.
6. Trend quality.
7. Whether the proposed direction is already extended.
8. Whether market conditions support a fast M1 scalp.

STRICT RULES:

- Do not invent prices or indicators.
- Do not guarantee profits.
- Confidence is an estimate, not a statistical probability.
- Be conservative.
- Reject weak, late, contradictory or unclear entries.
- Do not force a BUY or SELL.
- If the supplied technical direction is not supported by the candles, return WAIT.
- If the technical direction is BUY, do not return SELL.
- If the technical direction is SELL, do not return BUY.
- A WAIT decision is preferred over a weak trade.

Return ONLY valid JSON.

TECHNICAL METRICS:
${JSON.stringify(technicalMetrics)}

RECENT CANDLES:
${JSON.stringify(recentCandles)}
`;

  // ----------------------------------------------
  // طلب Gemini
  // ----------------------------------------------

  try {
    let ai;

    let usedModel = PRIMARY_MODEL;

    try {
      ai = await analyzeWithRetry({
        apiKey,
        model: PRIMARY_MODEL,
        prompt
      });

    } catch (primaryError) {
      if (!primaryError.retryable) {
        throw primaryError;
      }

      usedModel = FALLBACK_MODEL;

      ai = await requestGemini({
        apiKey,
        model: FALLBACK_MODEL,
        prompt,
        timeout: 12000
      });
    }

    // --------------------------------------------
    // التحقق من رد Gemini
    // --------------------------------------------

    const aiConfidence = clamp(
      Math.round(
        safeNumber(ai.confidence)
      ),
      0,
      100
    );

    const aiDecision = [
      "BUY",
      "SELL",
      "WAIT"
    ].includes(ai.decision)
      ? ai.decision
      : "WAIT";

    let decision = "WAIT";

    let decisionReason = "";

    // --------------------------------------------
    // لا نقبل إلا توافق الاتجاهين
    // --------------------------------------------

    if (
      aiDecision === technical.direction &&
      aiConfidence >= 55
    ) {
      decision = technical.direction;

    } else if (aiDecision === "WAIT") {
      decisionReason =
        "النموذج لم يؤكد فرصة التداول؛ تم تجنب الدخول.";

    } else if (
      aiDecision !== technical.direction
    ) {
      decisionReason =
        "يوجد تعارض بين تحليل Gemini والتأكيد الفني؛ تم إلغاء التوصية.";

    } else {
      decisionReason =
        "ثقة النموذج أقل من الحد المطلوب؛ تم تجنب الدخول.";
    }

    // --------------------------------------------
    // حساب الثقة المركبة
    // --------------------------------------------

    const confidence = clamp(
      Math.round(
        technical.strength * 0.65 +
        aiConfidence * 0.35
      ),
      0,
      100
    );

    // --------------------------------------------
    // إنشاء خطة الصفقة
    // --------------------------------------------

    let plan = null;

    if (decision !== "WAIT") {
      const calculatedPlan = calculatePlan(
        normalizedCandles,
        technicalMetrics,
        decision,
        confidence,
        technical,
        market
      );

      if (calculatedPlan.valid) {
        plan = calculatedPlan;

      } else {
        decision = "WAIT";

        decisionReason =
          calculatedPlan.reason;
      }
    }

    // --------------------------------------------
    // النتيجة النهائية
    // --------------------------------------------

    const result = {
      symbol,

      mode: MODE,

      interval: INTERVAL,

      decision,

      confidence:
        decision === "WAIT"
          ? confidence
          : confidence,

      rationale: String(
        ai.rationale ||
        "تم تقييم السوق باستخدام التحليل الفني والتأكيد الذكي."
      ),

      risks: String(
        ai.risks ||
        "تظل مخاطر التذبذب السريع والانعكاسات قائمة."
      ),

      decisionReason,

      technicalConfirmation: {
        direction: technical.direction,

        buyScore: technical.buyScore,

        sellScore: technical.sellScore,

        strength: technical.strength,

        buyReasons: technical.buyReasons,

        sellReasons: technical.sellReasons
      },

      marketQuality: {
        acceptable: market.acceptable,

        atr: roundPrice(market.atr14),

        volatilityRatio: Number(
          market.volatilityRatio.toFixed(2)
        ),

        efficiency: Number(
          market.efficiency.toFixed(2)
        )
      },

      plan,

      generatedAt: new Date().toISOString(),

      model: usedModel,

      automaticExecution: false,

      disclaimer:
        "AI-assisted analysis only. No automatic trade execution. Confidence is an estimate, not a guarantee of profit. Lot size is indicative only."
    };

    return json(res, 200, result);

  } catch (error) {
    let message = error.message;

    let status = error.status || 502;

    if (error.name === "AbortError") {
      message = "Gemini request timed out.";
      status = 504;
    }

    if (
      status === 503 ||
      status === 429
    ) {
      message =
        "Gemini is temporarily overloaded. Please try again later.";
    }

    return json(res, status, {
      error: message,

      provider: "Gemini",

      status,

      retryable: Boolean(error.retryable),

      generatedAt: new Date().toISOString()
    });
  }
}
