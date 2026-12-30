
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
// الإعدادات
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

function safeNumber(value, fallback = 0) {
  const number = Number(value);

  return Number.isFinite(number)
    ? number
    : fallback;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ==================================================
// EMA
// ==================================================

function calculateEMA(values, period) {
  if (
    !Array.isArray(values) ||
    values.length < period
  ) {
    return null;
  }

  const multiplier = 2 / (period + 1);

  let ema = average(values.slice(0, period));

  for (let i = period; i < values.length; i++) {
    ema =
      values[i] * multiplier +
      ema * (1 - multiplier);
  }

  return ema;
}

// ==================================================
// ATR
// ==================================================

function calculateTrueRanges(candles) {
  const ranges = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    ranges.push(
      Math.max(
        current.high - current.low,
        Math.abs(current.high - previous.close),
        Math.abs(current.low - previous.close)
      )
    );
  }

  return ranges;
}

function calculateATR(candles, period = 14) {
  const ranges = calculateTrueRanges(candles);

  if (ranges.length < period) return 0;

  return average(ranges.slice(-period));
}

// ==================================================
// كفاءة حركة السعر
// ==================================================

function calculateEfficiencyRatio(candles, period = 8) {
  if (candles.length < period + 1) return 0;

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

  return totalMove > 0
    ? netMove / totalMove
    : 0;
}

// ==================================================
// تحليل بنية السعر
// ==================================================

function analyzePriceStructure(candles) {
  const last = candles[candles.length - 1];

  const previousRange = candles.slice(-13, -1);

  const recentHigh = Math.max(
    ...previousRange.map(c => c.high)
  );

  const recentLow = Math.min(
    ...previousRange.map(c => c.low)
  );

  const candleRange = Math.max(
    last.high - last.low,
    0.000001
  );

  const body = Math.abs(last.close - last.open);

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
    bearishBreak
  };
}

// ==================================================
// التحليل الفني
// ==================================================

function technicalDirection(candles, metrics) {
  const closes = candles.map(c => c.close);

  const structure = analyzePriceStructure(candles);

  const last = candles[candles.length - 1];

  const ema9 =
    safeNumber(metrics.ema9) ||
    calculateEMA(closes, 9);

  const ema21 =
    safeNumber(metrics.ema21) ||
    calculateEMA(closes, 21);

  const ema50 =
    safeNumber(metrics.ema50) ||
    calculateEMA(closes, 50);

  const rsi = safeNumber(metrics.rsi14);

  const previousEMA21 = calculateEMA(
    closes.slice(0, -3),
    21
  );

  let buyScore = 0;
  let sellScore = 0;

  const buyReasons = [];
  const sellReasons = [];

  // 1. اتجاه EMA9 و EMA21

  if (ema9 && ema21 && ema9 > ema21) {
    buyScore += 1;
    buyReasons.push("EMA9 أعلى من EMA21");
  }

  if (ema9 && ema21 && ema9 < ema21) {
    sellScore += 1;
    sellReasons.push("EMA9 أسفل EMA21");
  }

  // 2. الاتجاه المتوسط

  if (ema21 && ema50 && ema21 > ema50) {
    buyScore += 1;
    buyReasons.push("الاتجاه المتوسط صاعد");
  }

  if (ema21 && ema50 && ema21 < ema50) {
    sellScore += 1;
    sellReasons.push("الاتجاه المتوسط هابط");
  }

  // 3. ميل EMA21

  if (
    ema21 &&
    previousEMA21 &&
    ema21 > previousEMA21
  ) {
    buyScore += 1;
    buyReasons.push("ميل EMA21 إيجابي");
  }

  if (
    ema21 &&
    previousEMA21 &&
    ema21 < previousEMA21
  ) {
    sellScore += 1;
    sellReasons.push("ميل EMA21 سلبي");
  }

  // 4. RSI

  if (rsi >= 52 && rsi <= 70) {
    buyScore += 1;
    buyReasons.push("RSI يدعم الزخم الصاعد");
  }

  if (rsi <= 48 && rsi >= 30) {
    sellScore += 1;
    sellReasons.push("RSI يدعم الزخم الهابط");
  }

  // 5. الزخم السعري

  const reference = candles[candles.length - 4];

  if (reference) {
    const momentum = last.close - reference.close;

    if (momentum > 0) {
      buyScore += 1;
      buyReasons.push("الزخم الأخير صاعد");
    }

    if (momentum < 0) {
      sellScore += 1;
      sellReasons.push("الزخم الأخير هابط");
    }
  }

  // 6. بنية السوق والسيولة

  if (structure.bullishBreak) {
    buyScore += 2;
    buyReasons.push("اختراق قمة قصيرة");
  } else if (structure.bullishSweep) {
    buyScore += 2;
    buyReasons.push("سحب سيولة واستعادة المستوى");
  }

  if (structure.bearishBreak) {
    sellScore += 2;
    sellReasons.push("كسر قاع قصير");
  } else if (structure.bearishSweep) {
    sellScore += 2;
    sellReasons.push("سحب سيولة ورفض المستوى");
  }

  // 7. قوة الشمعة

  if (
    structure.bullish &&
    structure.bodyRatio >= 0.55
  ) {
    buyScore += 1;
    buyReasons.push("شمعة صاعدة قوية");
  }

  if (
    structure.bearish &&
    structure.bodyRatio >= 0.55
  ) {
    sellScore += 1;
    sellReasons.push("شمعة هابطة قوية");
  }

  // 8. اتجاه مبدئي

  const difference = Math.abs(buyScore - sellScore);

  let direction = "WAIT";

  if (
    buyScore >= 4 &&
    buyScore >= sellScore + 2
  ) {
    direction = "BUY";
  } else if (
    sellScore >= 4 &&
    sellScore >= buyScore + 2
  ) {
    direction = "SELL";
  }

  const winningScore = Math.max(buyScore, sellScore);

  // هذه درجة تقييم فني وليست احتمال ربح إحصائياً.
  let strength = clamp(
    42 + winningScore * 5 + difference * 3,
    35,
    88
  );

  if (direction === "WAIT") {
    strength = clamp(
      35 + winningScore * 4 + difference * 2,
      35,
      65
    );
  }

  return {
    direction,
    buyScore,
    sellScore,
    scoreDifference: difference,
    winningScore,
    strength,
    buyReasons,
    sellReasons,
    structure
  };
}

// ==================================================
// جودة السوق
// ==================================================

function evaluateMarketQuality(candles) {
  const atr14 = calculateATR(candles, 14);

  const ranges = calculateTrueRanges(candles);

  const baselineRanges = ranges.slice(-50);

  const atrBaseline = average(baselineRanges);

  const efficiency = calculateEfficiencyRatio(
    candles,
    8
  );

  const last = candles[candles.length - 1];

  const lastRange = last.high - last.low;

  const volatilityRatio =
    atrBaseline > 0
      ? atr14 / atrBaseline
      : 1;

  const reasons = [];

  let acceptable = true;

  // رفض الحالات المتطرفة فقط

  if (atr14 <= 0) {
    acceptable = false;
    reasons.push("تعذر حساب ATR صالح.");
  }

  if (volatilityRatio < 0.35) {
    acceptable = false;
    reasons.push("التذبذب منخفض للغاية.");
  }

  if (volatilityRatio > 2.50) {
    acceptable = false;
    reasons.push("التذبذب مرتفع بصورة استثنائية.");
  }

  if (
    atr14 > 0 &&
    lastRange > atr14 * 2.8
  ) {
    acceptable = false;
    reasons.push("آخر شمعة ذات مدى استثنائي.");
  }

  // السوق المتداخل تحذير وليس رفضاً منفرداً

  if (efficiency < 0.12) {
    reasons.push("كفاءة الحركة منخفضة والسوق متداخل.");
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
// تقييم امتداد السعر
// ==================================================

function evaluateExtension(
  candles,
  currentPrice,
  atr
) {
  const closes = candles.map(c => c.close);

  const ema9 = calculateEMA(closes, 9);

  if (!ema9 || !atr || atr <= 0) {
    return {
      extended: false,
      distance: 0,
      ratio: 0
    };
  }

  const distance = Math.abs(currentPrice - ema9);

  const ratio = distance / atr;

  return {
    extended: ratio > 1.25,
    distance,
    ratio
  };
}

// ==================================================
// مناطق السيولة
// ==================================================

function calculateLiquidity(candles) {
  const recent = candles.slice(-12);

  return {
    swingHigh: Math.max(...recent.map(c => c.high)),
    swingLow: Math.min(...recent.map(c => c.low))
  };
}

// ==================================================
// اللوت الإرشادي
// ==================================================

function calculateLotTier(
  confidence,
  volatilityRatio,
  technicalScore
) {
  let numericValue = 0.01;

  if (confidence >= 85 && technicalScore >= 7) {
    numericValue = 0.03;
  } else if (
    confidence >= 75 &&
    technicalScore >= 6
  ) {
    numericValue = 0.02;
  }

  if (volatilityRatio > 1.50) {
    numericValue = Math.max(
      0.01,
      numericValue - 0.01
    );
  }

  let tier = "SMALL";
  let label = "صغير";

  if (numericValue >= 0.03) {
    tier = "HIGH";
    label = "مرتفع";
  } else if (numericValue >= 0.02) {
    tier = "MEDIUM";
    label = "متوسط";
  }

  return {
    tier,
    label,
    numericValue,

    reason:
      "قيمة إرشادية مرتبطة بدرجة التقييم الفني والثقة والتذبذب.",

    note:
      "هذا الرقم ليس حساباً للمخاطرة ولا يراعي رصيد الحساب أو مواصفات عقد الوسيط. تحقق من الخسارة المحتملة ومسافة الوقف وقيمة النقطة قبل استخدام أي حجم. لا يوجد تنفيذ تلقائي."
  };
}

// ==================================================
// خطة الصفقة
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

  const entry =
    livePrice > 0 ? livePrice : lastClose;

  const atr = market.atr14;

  if (!Number.isFinite(atr) || atr <= 0) {
    return {
      valid: false,
      reason: "تعذر حساب ATR صالح."
    };
  }

  // لا نطارد سعراً ابتعد كثيراً عن آخر شمعة

  const entryGap = Math.abs(entry - lastClose);

  if (entryGap > atr * 1.10) {
    return {
      valid: false,
      reason:
        "السعر ابتعد كثيراً عن آخر شمعة مكتملة؛ لا نطارد الحركة."
    };
  }

  const recent = candles.slice(-9);

  const recentHigh = Math.max(
    ...recent.map(c => c.high)
  );

  const recentLow = Math.min(
    ...recent.map(c => c.low)
  );

  const liquidity = calculateLiquidity(candles);

  const structureBuffer = atr * 0.12;

  const minimumRisk = atr * 0.65;
  const maximumRisk = atr * 1.65;

  let structuralStop;
  let structuralRisk;
  let stopLoss;

  if (direction === "BUY") {
    structuralStop = recentLow - structureBuffer;
    structuralRisk = entry - structuralStop;

    if (structuralRisk <= 0) {
      return {
        valid: false,
        reason: "بنية وقف الشراء غير صالحة."
      };
    }

    if (structuralRisk > maximumRisk) {
      return {
        valid: false,
        reason:
          "الوقف الهيكلي بعيد جداً بالنسبة إلى تذبذب السوق."
      };
    }

    const riskDistance = Math.max(
      minimumRisk,
      structuralRisk
    );

    stopLoss = entry - riskDistance;

  } else {
    structuralStop = recentHigh + structureBuffer;
    structuralRisk = structuralStop - entry;

    if (structuralRisk <= 0) {
      return {
        valid: false,
        reason: "بنية وقف البيع غير صالحة."
      };
    }

    if (structuralRisk > maximumRisk) {
      return {
        valid: false,
        reason:
          "الوقف الهيكلي بعيد جداً بالنسبة إلى تذبذب السوق."
      };
    }

    const riskDistance = Math.max(
      minimumRisk,
      structuralRisk
    );

    stopLoss = entry + riskDistance;
  }

  const riskDistance = Math.abs(entry - stopLoss);

  if (!Number.isFinite(riskDistance) || riskDistance <= 0) {
    return {
      valid: false,
      reason: "مسافة وقف الخسارة غير صالحة."
    };
  }

  // الأهداف

  const strengthFactor = clamp(
    0.96 + (technical.strength - 65) / 300,
    0.90,
    1.08
  );

  const volatilityFactor = clamp(
    1 / Math.sqrt(Math.max(market.volatilityRatio, 0.5)),
    0.85,
    1.10
  );

  const dynamicFactor =
    strengthFactor * volatilityFactor;

  // TP1 قريب من 1R، وليس 0.68R

  const multipliers = [
    1.00,
    1.45,
    1.90
  ].map(value => value * dynamicFactor);

  const takeProfits = multipliers.map(
    (multiplier, index) => {
      const distance = riskDistance * multiplier;

      const price =
        direction === "BUY"
          ? entry + distance
          : entry - distance;

      return {
        name: `TP${index + 1}`,
        price: roundPrice(price),
        riskReward: Number(multiplier.toFixed(2))
      };
    }
  );

  // فحص العائق المقابل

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
    obstacleDistance < atr * 0.20
  ) {
    return {
      valid: false,
      reason:
        "توجد سيولة معاكسة قريبة جداً من الدخول."
    };
  }

  // التأمين اليدوي

  const firstTargetDistance = Math.abs(
    takeProfits[0].price - entry
  );

  const breakevenTriggerDistance =
    firstTargetDistance * 0.72;

  const breakevenTrigger =
    direction === "BUY"
      ? entry + breakevenTriggerDistance
      : entry - breakevenTriggerDistance;

  const lot = calculateLotTier(
    confidence,
    market.volatilityRatio,
    technical.winningScore
  );

  return {
    valid: true,

    entry: roundPrice(entry),

    stopLoss: roundPrice(stopLoss),

    takeProfits,

    riskDistance: roundPrice(riskDistance),

    riskReward: multipliers.map(
      value => Number(value.toFixed(2))
    ),

    atr: roundPrice(atr),

    liquidityReference: roundPrice(
      direction === "BUY"
        ? liquidity.swingHigh
        : liquidity.swingLow
    ),

    liquidity: {
      swingHigh: roundPrice(liquidity.swingHigh),
      swingLow: roundPrice(liquidity.swingLow)
    },

    lot,

    lotSize: lot.label,

    marketRisk: {
      volatility:
        market.volatilityRatio > 1.5
          ? "مرتفع"
          : market.volatilityRatio < 0.65
            ? "منخفض"
            : "معتدل",

      atr: roundPrice(atr),

      referenceATR: roundPrice(market.atrBaseline)
    },

    breakeven: {
      triggerPrice: roundPrice(breakevenTrigger),

      stopPrice: roundPrice(entry),

      instruction:
        "عند وصول السعر إلى مستوى التفعيل، يمكنك نقل وقف الخسارة يدوياً إلى سعر الدخول. لا يتم أي تحريك تلقائي."
    },

    modeDetails: {
      mode: MODE,
      description:
        "خطة سكالبينج M1 تعتمد على بنية السعر والتذبذب والسيولة."
    }
  };
}

// ==================================================
// Gemini: استخراج النص
// ==================================================

function extractOutputText(data) {
  if (
    typeof data.output_text === "string" &&
    data.output_text.length
  ) {
    return data.output_text;
  }

  if (Array.isArray(data.steps)) {
    const result = data.steps
      .filter(step => step.type === "model_output")
      .flatMap(step => step.content || [])
      .filter(item => item.type === "text")
      .map(item => item.text || "")
      .join("");

    if (result) return result;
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
// Gemini API
// ==================================================

async function requestGemini({
  apiKey,
  model,
  prompt,
  timeout = 18000
}) {
  const endpoint =
    "https://generativelanguage.googleapis.com/v1beta/interactions";

  const controller = new AbortController();

  const timeoutId = setTimeout(
    () => controller.abort(),
    timeout
  );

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

      error.modelUnavailable = [
        400,
        404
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
// إعادة المحاولة والتحويل للنموذج الاحتياطي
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
        timeout: 18000
      });

    } catch (error) {
      lastError = error;

      if (!error.retryable || attempt === 2) {
        break;
      }

      await sleep(900);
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
      [open, high, low, close].every(Number.isFinite) &&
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
// النتيجة المساعدة
// ==================================================

function buildTechnicalConfirmation(technical) {
  return {
    direction: technical.direction,
    buyScore: technical.buyScore,
    sellScore: technical.sellScore,
    scoreDifference: technical.scoreDifference,
    winningScore: technical.winningScore,
    strength: technical.strength,
    buyReasons: technical.buyReasons,
    sellReasons: technical.sellReasons
  };
}

function buildMarketQuality(market) {
  return {
    acceptable: market.acceptable,
    atr: roundPrice(market.atr14),
    referenceATR: roundPrice(market.atrBaseline),
    volatilityRatio: Number(
      market.volatilityRatio.toFixed(2)
    ),
    efficiency: Number(
      market.efficiency.toFixed(2)
    ),
    reasons: market.reasons
  };
}

// ==================================================
// المعالج الرئيسي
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
    mode = MODE,
    interval = INTERVAL,
    symbol = "XAU/USD"
  } = req.body || {};

  if (mode !== MODE || interval !== INTERVAL) {
    return json(res, 400, {
      error:
        "This analysis engine supports SCALPING M1 only."
    });
  }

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

    previousClose: safeNumber(metrics.previousClose),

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
  // التحليل الفني وجودة السوق
  // ----------------------------------------------

  const technical = technicalDirection(
    normalizedCandles,
    technicalMetrics
  );

  const market = evaluateMarketQuality(
    normalizedCandles
  );

  const closes = normalizedCandles.map(c => c.close);

  const currentPrice =
    technicalMetrics.price > 0
      ? technicalMetrics.price
      : closes[closes.length - 1];

  const extension = evaluateExtension(
    normalizedCandles,
    currentPrice,
    market.atr14
  );

  const technicalConfirmation =
    buildTechnicalConfirmation(technical);

  const marketQuality =
    buildMarketQuality(market);

  // ----------------------------------------------
  // الثقة الأساسية
  // ----------------------------------------------

  let confidence = technical.strength;

  if (extension.extended) {
    confidence -= 8;
  }

  if (market.efficiency < 0.12) {
    confidence -= 8;
  }

  if (!market.acceptable) {
    confidence -= 15;
  }

  confidence = clamp(
    Math.round(confidence),
    25,
    88
  );

  // ----------------------------------------------
  // أسباب الانتظار
  // ----------------------------------------------

  const preliminaryReasons = [
    ...market.reasons
  ];

  if (technical.direction === "WAIT") {
    preliminaryReasons.push(
      "الاتجاه الفني لم يصل إلى الحد المطلوب لتحديد شراء أو بيع."
    );
  }

  if (extension.extended) {
    preliminaryReasons.push(
      "السعر ممتد عن EMA9؛ يلزم انتظار تراجع أو إعادة اختبار."
    );
  }

  // ----------------------------------------------
  // السوق غير صالح بصورة استثنائية
  // ----------------------------------------------

  if (!market.acceptable) {
    return json(res, 200, {
      symbol,
      mode: MODE,
      interval: INTERVAL,

      decision: "WAIT",
      confidence,

      rationale:
        "تم إيقاف إصدار التوصية بسبب ظروف سوق غير مناسبة حالياً.",

      risks: preliminaryReasons.join(" "),

      decisionReason: preliminaryReasons.join(" "),

      directionEvidence: [
        ...technical.buyReasons,
        ...technical.sellReasons
      ].join("؛ "),

      technicalConfirmation,
      marketQuality,

      extension: {
        extended: extension.extended,
        distance: roundPrice(extension.distance),
        atrRatio: Number(extension.ratio.toFixed(2))
      },

      plan: null,

      generatedAt: new Date().toISOString(),

      model: null,

      automaticExecution: false,

      disclaimer:
        "تحليل آلي مساعد فقط. لا يوجد تنفيذ تلقائي ولا ضمان للربح."
    });
  }

  // ----------------------------------------------
  // الاتجاه غير مؤكد
  // ----------------------------------------------

  if (technical.direction === "WAIT") {
    return json(res, 200, {
      symbol,
      mode: MODE,
      interval: INTERVAL,

      decision: "WAIT",
      confidence,

      rationale:
        "الحركة الحالية لا تقدم تفوقاً فنياً كافياً للشراء أو البيع. الانتظار أفضل من الدخول دون تأكيد.",

      risks: preliminaryReasons.join(" "),

      decisionReason: preliminaryReasons.join(" "),

      directionEvidence: [
        ...technical.buyReasons,
        ...technical.sellReasons
      ].join("؛ "),

      technicalConfirmation,
      marketQuality,

      extension: {
        extended: extension.extended,
        distance: roundPrice(extension.distance),
        atrRatio: Number(extension.ratio.toFixed(2))
      },

      plan: null,

      generatedAt: new Date().toISOString(),

      model: null,

      automaticExecution: false,

      disclaimer:
        "الثقة درجة تقييم فني وليست احتمال نجاح إحصائياً."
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
You are a disciplined professional XAU/USD GOLD M1 scalping analyst.

Analyze only the supplied market data.

The deterministic technical engine has selected:

Direction: ${technical.direction}
Buy score: ${technical.buyScore}
Sell score: ${technical.sellScore}
Technical strength: ${technical.strength}

Market:
Symbol: ${symbol}
Timeframe: M1
Current price: ${currentPrice}

RSI: ${technicalMetrics.rsi14}
EMA9: ${technicalMetrics.ema9}
EMA21: ${technicalMetrics.ema21}
EMA50: ${technicalMetrics.ema50}
ATR: ${market.atr14}

Volatility ratio: ${market.volatilityRatio}
Efficiency ratio: ${market.efficiency}

Price extension ratio from EMA9:
${extension.ratio}

Buy evidence:
${JSON.stringify(technical.buyReasons)}

Sell evidence:
${JSON.stringify(technical.sellReasons)}

Recent candles:
${JSON.stringify(recentCandles)}

Evaluate:

1. Whether the selected direction is supported by the candles.
2. Whether the latest movement is a genuine breakout or a liquidity sweep.
3. Whether momentum agrees with the selected direction.
4. Whether the entry is late or still reasonable.
5. Whether a pullback or retest is preferable.
6. Whether the market is too choppy or unstable.
7. Whether a short-term M1 opportunity is actually present.

STRICT RULES:

- Do not invent data or prices.
- Do not invent higher timeframe information.
- Do not reverse the technical direction.
- If the technical direction is BUY, only BUY or WAIT is allowed.
- If the technical direction is SELL, only SELL or WAIT is allowed.
- Do not approve a weak setup merely to produce a trade.
- A liquidity sweep requires evidence of rejection or reclaim.
- Do not treat distance from EMA9 alone as proof that a trade is invalid.
- Reject late entries when the candle structure and price extension indicate chasing.
- Confidence is an estimate, not a statistical probability.
- Be conservative.

Return only the required JSON.
`;

  // ----------------------------------------------
  // Gemini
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
      const canUseFallback =
        primaryError.retryable ||
        primaryError.modelUnavailable;

      if (
        !canUseFallback ||
        FALLBACK_MODEL === PRIMARY_MODEL
      ) {
        throw primaryError;
      }

      usedModel = FALLBACK_MODEL;

      ai = await requestGemini({
        apiKey,
        model: FALLBACK_MODEL,
        prompt,
        timeout: 18000
      });
    }

    // --------------------------------------------
    // التحقق من استجابة Gemini
    // --------------------------------------------

    const aiConfidence = clamp(
      Math.round(safeNumber(ai.confidence)),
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

    // --------------------------------------------
    // دمج التقييم الفني مع Gemini
    // --------------------------------------------

    confidence = clamp(
      Math.round(
        technical.strength * 0.60 +
        aiConfidence * 0.40 -
        (extension.extended ? 5 : 0) -
        (market.efficiency < 0.12 ? 5 : 0)
      ),
      25,
      92
    );

    let decision = "WAIT";
    let decisionReason = "";

    if (aiDecision === "WAIT") {
      decisionReason =
        "Gemini لم يؤكد جودة فرصة الدخول؛ تم اختيار الانتظار.";

    } else if (aiDecision !== technical.direction) {
      decisionReason =
        "لم يتوافق قرار النموذج مع الاتجاه الفني؛ تم إلغاء الدخول.";

    } else if (aiConfidence < 55) {
      decisionReason =
        "تقييم النموذج أقل من الحد المطلوب للتأكيد.";

    } else if (
      extension.extended &&
      extension.ratio > 1.60
    ) {
      decisionReason =
        "السعر بعيد جداً عن EMA9؛ ننتظر إعادة اختبار قبل الدخول.";

    } else {
      decision = technical.direction;
      decisionReason =
        "اتفق التقييم الفني مع تأكيد النموذج.";
    }

    // --------------------------------------------
    // خطة الصفقة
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
        decisionReason = calculatedPlan.reason;
      }
    }

    // --------------------------------------------
    // النتيجة النهائية
    // --------------------------------------------

    const reasons = [
      ...market.reasons
    ];

    if (extension.extended) {
      reasons.push(
        "يوجد امتداد عن EMA9 ويجب الحذر من مطاردة السعر."
      );
    }

    if (decisionReason) {
      reasons.push(decisionReason);
    }

    const result = {
      symbol,
      mode: MODE,
      interval: INTERVAL,

      decision,

      confidence,

      rationale: String(
        ai.rationale ||
        "تم تقييم الحركة الفنية والزخم وبنية السعر."
      ),

      risks: String(
        ai.risks ||
        "تظل مخاطر الانعكاس السريع والتذبذب قائمة."
      ),

      decisionReason,

      directionEvidence: [
        ...technical.buyReasons,
        ...technical.sellReasons
      ].join("؛ "),

      technicalConfirmation,

      marketQuality,

      extension: {
        extended: extension.extended,
        distance: roundPrice(extension.distance),
        atrRatio: Number(extension.ratio.toFixed(2))
      },

      plan,

      generatedAt: new Date().toISOString(),

      model: usedModel,

      automaticExecution: false,

      disclaimer:
        "تحليل مساعد فقط. الثقة تقديرية وليست احتمال نجاح إحصائياً. اللوت إرشادي فقط. لا يوجد تنفيذ تلقائي أو تأمين تلقائي."
    };

    return json(res, 200, result);

  } catch (error) {
    let message = error.message;

    let status = error.status || 502;

    if (error.name === "AbortError") {
      message = "Gemini request timed out.";
      status = 504;
    }

    if (status === 503 || status === 429) {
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
