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
// True Range و ATR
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
// تحليل بنية السعر والسيولة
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
// التحليل الفني المحسّن
// ==================================================

function technicalDirection(candles, metrics) {
  const closes = candles.map(c => c.close);

  const last = candles[candles.length - 1];
  const structure = analyzePriceStructure(candles);

  const ema9 =
    safeNumber(metrics.ema9) ||
    calculateEMA(closes, 9);

  const ema21 =
    safeNumber(metrics.ema21) ||
    calculateEMA(closes, 21);

  const ema50 =
    safeNumber(metrics.ema50) ||
    calculateEMA(closes, 50);

  const rsi = safeNumber(metrics.rsi14, 50);

  const ema21Previous = calculateEMA(
    closes.slice(0, -3),
    21
  );

  const atr = calculateATR(candles, 14);

  let buyScore = 0;
  let sellScore = 0;

  const buyReasons = [];
  const sellReasons = [];

  // 1. اتجاه المتوسطات
  if (ema9 && ema21 && ema9 > ema21) {
    buyScore += 2;
    buyReasons.push("EMA9 أعلى من EMA21");
  } else if (ema9 && ema21 && ema9 < ema21) {
    sellScore += 2;
    sellReasons.push("EMA9 أسفل EMA21");
  }

  if (ema21 && ema50 && ema21 > ema50) {
    buyScore += 1;
    buyReasons.push("EMA21 أعلى من EMA50");
  } else if (ema21 && ema50 && ema21 < ema50) {
    sellScore += 1;
    sellReasons.push("EMA21 أسفل EMA50");
  }

  // 2. ميل EMA21
  if (ema21 && ema21Previous && atr > 0) {
    const slope = ema21 - ema21Previous;

    if (slope > atr * 0.025) {
      buyScore += 1;
      buyReasons.push("ميل EMA21 يدعم الصعود");
    } else if (slope < -atr * 0.025) {
      sellScore += 1;
      sellReasons.push("ميل EMA21 يدعم الهبوط");
    }
  }

  // 3. RSI: نتجنب اعتبار التشبع وحده إشارة عكسية
  if (rsi >= 52 && rsi <= 72) {
    buyScore += 1;
    buyReasons.push("زخم RSI يميل للصعود");
  } else if (rsi <= 48 && rsi >= 28) {
    sellScore += 1;
    sellReasons.push("زخم RSI يميل للهبوط");
  }

  // 4. موقع السعر من EMA9
  // نقطة مساعدة وليست دليلاً مستقلاً كافياً
  if (ema9 && last.close > ema9) {
    buyScore += 1;
    buyReasons.push("السعر أعلى EMA9");
  } else if (ema9 && last.close < ema9) {
    sellScore += 1;
    sellReasons.push("السعر أسفل EMA9");
  }

  // 5. زخم آخر ثلاث شموع
  const momentumReference =
    candles[candles.length - 4];

  if (momentumReference && atr > 0) {
    const momentum =
      last.close - momentumReference.close;

    if (momentum > atr * 0.12) {
      buyScore += 1;
      buyReasons.push("زخم آخر الشموع صاعد");
    } else if (momentum < -atr * 0.12) {
      sellScore += 1;
      sellReasons.push("زخم آخر الشموع هابط");
    }
  }

  // 6. اختراق أو سحب سيولة
  if (structure.bullishBreak) {
    buyScore += 2;
    buyReasons.push("اختراق قمة قصيرة وإغلاق فوقها");
  } else if (structure.bullishSweep) {
    buyScore += 2;
    buyReasons.push("سحب سيولة سفلية واستعادة المستوى");
  }

  if (structure.bearishBreak) {
    sellScore += 2;
    sellReasons.push("كسر قاع قصير وإغلاق تحته");
  } else if (structure.bearishSweep) {
    sellScore += 2;
    sellReasons.push("سحب سيولة علوية ورفض المستوى");
  }

  // 7. قوة جسم الشمعة
  if (
    structure.bullish &&
    structure.bodyRatio >= 0.55
  ) {
    buyScore += 1;
    buyReasons.push("شمعة صاعدة بجسم واضح");
  }

  if (
    structure.bearish &&
    structure.bodyRatio >= 0.55
  ) {
    sellScore += 1;
    sellReasons.push("شمعة هابطة بجسم واضح");
  }

  // 8. رفض الدخول عند وجود شمعة معاكسة قوية
  const strongBullishRejection =
    structure.bullish &&
    structure.bodyRatio >= 0.72;

  const strongBearishRejection =
    structure.bearish &&
    structure.bodyRatio >= 0.72;

  let direction = "WAIT";

  const scoreDifference = Math.abs(
    buyScore - sellScore
  );

  // عتبة أقل من النسخة السابقة، مع اشتراط فارق واضح
  if (
    buyScore >= 6 &&
    buyScore >= sellScore + 2 &&
    !strongBearishRejection
  ) {
    direction = "BUY";
  } else if (
    sellScore >= 6 &&
    sellScore >= buyScore + 2 &&
    !strongBullishRejection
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
    48 + winningScore * 4.5 +
    Math.min(scoreDifference, 4) * 2,
    0,
    94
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
    structure,
    ema9,
    ema21,
    ema50,
    rsi
  };
}


// ==================================================
// تقييم جودة السوق
// ==================================================

function evaluateMarketQuality(candles) {
  const ranges = calculateTrueRanges(candles);

  const atr14 = average(ranges.slice(-14));

  const baselineRanges = ranges.slice(-50, -14);

  const atrBaseline = average(baselineRanges);

  const efficiency = calculateEfficiencyRatio(
    candles,
    8
  );

  const last = candles[candles.length - 1];

  const volatilityRatio =
    atrBaseline > 0
      ? atr14 / atrBaseline
      : 1;

  const lastRange = last.high - last.low;

  const reasons = [];

  let acceptable = true;

  if (volatilityRatio < 0.55) {
    acceptable = false;
    reasons.push("التذبذب منخفض مقارنة بالفترة السابقة.");
  }

  if (volatilityRatio > 1.90) {
    acceptable = false;
    reasons.push("التذبذب مرتفع بصورة قد تجعل الدخول غير مستقر.");
  }

  if (efficiency < 0.12) {
    acceptable = false;
    reasons.push("حركة السعر متداخلة وجانبية بصورة واضحة.");
  }

  if (
    atr14 > 0 &&
    lastRange > atr14 * 2.8
  ) {
    acceptable = false;
    reasons.push("آخر شمعة واسعة بصورة استثنائية.");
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
// فحص امتداد السعر عن EMA9
// ==================================================

function evaluateExtension(
  price,
  ema9,
  atr,
  direction,
  structure
) {
  if (!ema9 || !atr || atr <= 0) {
    return {
      extended: false,
      severe: false,
      distanceATR: 0,
      reason: ""
    };
  }

  const distanceATR = Math.abs(price - ema9) / atr;

  // الابتعاد البسيط لا يرفض الصفقة
  const extended = distanceATR > 0.95;

  // الرفض الشديد يحتاج امتداداً كبيراً مع حركة مستمرة
  const sameDirectionImpulse =
    direction === "BUY"
      ? structure.bullish && structure.bodyRatio > 0.70
      : direction === "SELL"
        ? structure.bearish && structure.bodyRatio > 0.70
        : false;

  const severe =
    distanceATR > 1.75 &&
    sameDirectionImpulse;

  let reason = "";

  if (extended) {
    reason =
      "السعر بعيد نسبياً عن EMA9؛ يجب الحذر من مطاردة الحركة.";
  }

  if (severe) {
    reason =
      "السعر ممتد بقوة عن EMA9 مع شمعة اندفاعية؛ احتمال الدخول المتأخر مرتفع.";
  }

  return {
    extended,
    severe,
    distanceATR: Number(distanceATR.toFixed(2)),
    reason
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

  if (confidence >= 85) {
    numericValue = 0.03;
  } else if (confidence >= 75) {
    numericValue = 0.02;
  }

  if (volatilityRatio > 1.30) {
    numericValue = Math.max(
      0.01,
      numericValue - 0.01
    );
  }

  if (technicalScore < 7) {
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
      "تصنيف إرشادي مبني على الثقة والتأكيد الفني والتذبذب.",

    note:
      "هذا الرقم ليس حساباً للمخاطرة ولا يرتبط برصيد ثابت. تحقق من مواصفات عقد الذهب لدى وسيطك والخسارة المحتملة قبل استخدام أي حجم. لا يوجد تنفيذ تلقائي."
  };
}


// ==================================================
// إنشاء خطة الصفقة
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
    livePrice > 0
      ? livePrice
      : lastClose;

  const atr = market.atr14;

  if (!Number.isFinite(atr) || atr <= 0) {
    return {
      valid: false,
      reason: "تعذر حساب ATR صالح."
    };
  }

  // السماح بفارق أكبر قليلاً من النسخة السابقة
  if (Math.abs(entry - lastClose) > atr * 1.10) {
    return {
      valid: false,
      reason:
        "السعر الحالي ابتعد عن آخر شمعة مكتملة بصورة لا تسمح بدخول منضبط."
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

  const minimumRisk = atr * 0.62;
  const maximumRisk = atr * 1.45;
  const structureBuffer = atr * 0.10;

  let structuralRisk;
  let stopLoss;

  if (direction === "BUY") {
    const structuralStop =
      recentLow - structureBuffer;

    structuralRisk = entry - structuralStop;

    if (structuralRisk <= 0) {
      return {
        valid: false,
        reason: "بنية وقف خسارة الشراء غير صالحة."
      };
    }

    if (structuralRisk > maximumRisk) {
      return {
        valid: false,
        reason:
          "وقف الخسارة الهيكلي بعيد جداً عن نقطة الدخول."
      };
    }

    stopLoss = entry - Math.max(
      minimumRisk,
      structuralRisk
    );

  } else {
    const structuralStop =
      recentHigh + structureBuffer;

    structuralRisk = structuralStop - entry;

    if (structuralRisk <= 0) {
      return {
        valid: false,
        reason: "بنية وقف خسارة البيع غير صالحة."
      };
    }

    if (structuralRisk > maximumRisk) {
      return {
        valid: false,
        reason:
          "وقف الخسارة الهيكلي بعيد جداً عن نقطة الدخول."
      };
    }

    stopLoss = entry + Math.max(
      minimumRisk,
      structuralRisk
    );
  }

  const riskDistance = Math.abs(entry - stopLoss);

  if (!Number.isFinite(riskDistance) || riskDistance <= 0) {
    return {
      valid: false,
      reason: "مسافة وقف الخسارة غير صالحة."
    };
  }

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
    obstacleDistance < atr * 0.25
  ) {
    return {
      valid: false,
      reason:
        "توجد سيولة معاكسة قريبة جداً من الدخول ولا توجد مساحة حركة كافية."
    };
  }

  // التأمين اليدوي فقط
  const firstTargetDistance =
    Math.abs(takeProfits[0].price - entry);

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

    riskReward: targetMultipliers.map(
      value => Number(value.toFixed(2))
    ),

    atr: roundPrice(atr),

    marketRisk: {
      atr: roundPrice(atr),
      referenceATR: roundPrice(market.atrBaseline),
      volatility: market.volatilityRatio > 1.30
        ? "مرتفع"
        : market.volatilityRatio < 0.75
          ? "منخفض"
          : "معتدل"
    },

    liquidityReference:
      roundPrice(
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

    breakeven: {
      triggerPrice: roundPrice(breakevenTrigger),

      stopPrice: roundPrice(entry),

      instruction:
        "عند وصول السعر إلى مستوى التفعيل، يمكنك نقل وقف الخسارة يدوياً إلى سعر الدخول. لا يتم أي تحريك تلقائي."
    },

    modeDetails: {
      mode: "SCALPING",
      description:
        "خطة سكالبينج M1 مبنية على ATR وبنية السعر والسيولة وقوة الإشارة."
    }
  };
}


// ==================================================
// استخراج رد Gemini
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
  timeout = 15000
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
        408, 429, 500, 502, 503, 504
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
        timeout: 15000
      });

    } catch (error) {
      lastError = error;

      if (!error.retryable || attempt === 2) {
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
// بناء بيانات التأكيد الفني
// ==================================================

function buildTechnicalConfirmation(technical) {
  return {
    direction: technical.direction,

    buyScore: technical.buyScore,
    sellScore: technical.sellScore,

    scoreDifference: technical.scoreDifference,

    strength: technical.strength,

    buyReasons: technical.buyReasons,
    sellReasons: technical.sellReasons
  };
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

  if (
    mode !== MODE ||
    interval !== INTERVAL
  ) {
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
    currentPrice,
    technical.ema9,
    market.atr14,
    technical.direction,
    technical.structure
  );

  const technicalConfirmation =
    buildTechnicalConfirmation(technical);

  // ------------------------------------------------
  // رفض السوق غير المناسب فقط
  // ------------------------------------------------

  if (!market.acceptable) {
    const reasons = [...market.reasons];

    return json(res, 200, {
      symbol,
      mode: MODE,
      interval: INTERVAL,

      decision: "WAIT",

      confidence: Math.round(
        technical.strength * 0.75
      ),

      rationale:
        "الاتجاه الفني قيد التقييم، لكن ظروف السوق الحالية لا توفر جودة مناسبة للدخول.",

      risks: reasons.join(" "),

      decisionReason:
        reasons.join(" "),

      directionEvidence:
        technical.direction === "BUY"
          ? technical.buyReasons.join("، ")
          : technical.direction === "SELL"
            ? technical.sellReasons.join("، ")
            : "لا يوجد اتجاه فني حاسم حالياً.",

      technicalConfirmation,

      marketQuality: {
        acceptable: false,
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

  // ------------------------------------------------
  // لا توجد جهة فنية واضحة
  // ------------------------------------------------

  if (technical.direction === "WAIT") {
    const reasons = [
      "لم يصل فارق الأدلة الفنية إلى الحد المطلوب لتحديد اتجاه واضح."
    ];

    if (extension.reason) {
      reasons.push(extension.reason);
    }

    return json(res, 200, {
      symbol,
      mode: MODE,
      interval: INTERVAL,

      decision: "WAIT",

      confidence: Math.round(
        technical.strength * 0.75
      ),

      rationale:
        "توجد إشارات فنية جزئية، لكنها لا تتفق بما يكفي لتأكيد شراء أو بيع.",

      risks: reasons.join(" "),

      decisionReason:
        reasons.join(" "),

      directionEvidence:
        `BUY ${technical.buyScore} / SELL ${technical.sellScore}. ` +
        `أدلة الشراء: ${technical.buyReasons.join("، ") || "لا يوجد"}. ` +
        `أدلة البيع: ${technical.sellReasons.join("، ") || "لا يوجد"}.`,

      technicalConfirmation,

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
        "Confidence is an estimate, not a statistical probability. No automatic trade execution."
    });
  }

  // ------------------------------------------------
  // امتداد السعر الشديد فقط يمنع الدخول
  // ------------------------------------------------

  if (extension.severe) {
    return json(res, 200, {
      symbol,
      mode: MODE,
      interval: INTERVAL,

      decision: "WAIT",

      confidence: Math.round(
        technical.strength * 0.80
      ),

      rationale:
        "الاتجاه الفني واضح، لكن السعر اندفع بعيداً عن متوسطه السريع؛ تجنبنا مطاردة الحركة.",

      risks: extension.reason,

      decisionReason: extension.reason,

      directionEvidence:
        technical.direction === "BUY"
          ? technical.buyReasons.join("، ")
          : technical.sellReasons.join("، "),

      technicalConfirmation,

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
        "No automatic trade execution."
    });
  }

  // ------------------------------------------------
  // تجهيز بيانات Gemini
  // ------------------------------------------------

  const recentCandles = normalizedCandles
    .slice(-60)
    .map(c => ({
      o: c.open,
      h: c.high,
      l: c.low,
      c: c.close
    }));

  const prompt = `
You are an independent professional XAU/USD GOLD M1 scalping analyst.

Analyze only the supplied market data.

The deterministic technical engine has identified:

Technical direction: ${technical.direction}
Buy score: ${technical.buyScore}
Sell score: ${technical.sellScore}
Score difference: ${technical.scoreDifference}
Technical strength: ${technical.strength}

Market volatility ratio: ${market.volatilityRatio}
Market efficiency ratio: ${market.efficiency}

EMA9: ${technical.ema9}
EMA21: ${technical.ema21}
EMA50: ${technical.ema50}
RSI14: ${technical.rsi}

Price distance from EMA9 in ATR units:
${extension.distanceATR}

Buy evidence:
${JSON.stringify(technical.buyReasons)}

Sell evidence:
${JSON.stringify(technical.sellReasons)}

Market structure:
${JSON.stringify(technical.structure)}

Your task:

1. Check whether the technical direction is supported by the candles.
2. Check whether momentum agrees with the direction.
3. Check for a strong opposite candle or clear reversal.
4. Distinguish a normal pullback from a genuine loss of trend.
5. Check whether price is too extended for a fresh entry.
6. Assess whether the market is choppy or directional.

Important decision rules:

- Do not reject a direction merely because price is slightly away from EMA9.
- A pullback toward EMA9 is not automatically a reversal.
- Do not treat RSI near 40 as an automatic reason to reject SELL.
- Do not treat RSI near 60 as an automatic reason to reject BUY.
- Do not invent prices or indicators.
- Do not force a trade when evidence is contradictory.
- Return the supplied technical direction if the candle evidence supports it.
- Return WAIT when there is a clear opposing signal, a strong reversal candle, or genuinely choppy price action.
- Confidence is an estimate, not a statistical probability.
- Never guarantee profits.

Return only valid JSON with:
decision, confidence, rationale, risks.

MARKET METRICS:
${JSON.stringify(technicalMetrics)}

RECENT CANDLES:
${JSON.stringify(recentCandles)}
`;

  // ------------------------------------------------
  // طلب Gemini
  // ------------------------------------------------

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
        timeout: 15000
      });
    }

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

    let decision = "WAIT";
    let decisionReason = "";

    // ------------------------------------------------
    // دمج التحليل الفني مع Gemini
    // ------------------------------------------------

    if (aiDecision === technical.direction) {
      if (aiConfidence >= 50) {
        decision = technical.direction;

        decisionReason =
          "اتفق التأكيد الفني مع تحليل Gemini على اتجاه السوق.";
      } else {
        decisionReason =
          "الاتجاه الفني واضح، لكن ثقة تحليل Gemini منخفضة؛ تم الانتظار.";
      }

    } else if (aiDecision === "WAIT") {
      // لا نلغي الاتجاه الفني القوي بسبب WAIT عام فقط.
      const strongTechnicalSetup =
        technical.strength >= 78 &&
        technical.scoreDifference >= 3 &&
        market.efficiency >= 0.20 &&
        !extension.severe;

      if (strongTechnicalSetup) {
        decision = technical.direction;

        decisionReason =
          "Gemini لم يؤكد الدخول بشكل كامل، لكن الأدلة الفنية المستقلة قوية ومتوافقة؛ تم اعتماد الاتجاه الفني مع خفض الثقة.";

      } else {
        decisionReason =
          "تحليل Gemini لم يؤكد فرصة الدخول، والتأكيد الفني لا يكفي لتجاوز الانتظار.";
      }

    } else {
      // تعارض صريح بين اتجاهين مختلفين
      decisionReason =
        "يوجد تعارض مباشر بين اتجاه التحليل الفني ورأي Gemini؛ تم تجنب الدخول.";
    }

    // ------------------------------------------------
    // الثقة المركبة
    // ------------------------------------------------

    let confidence;

    if (aiDecision === technical.direction) {
      confidence = clamp(
        Math.round(
          technical.strength * 0.65 +
          aiConfidence * 0.35
        ),
        45,
        95
      );

    } else if (
      decision === technical.direction &&
      aiDecision === "WAIT"
    ) {
      confidence = clamp(
        Math.round(
          technical.strength * 0.78 +
          aiConfidence * 0.22 -
          5
        ),
        45,
        88
      );

    } else {
      confidence = clamp(
        Math.round(
          technical.strength * 0.70 +
          aiConfidence * 0.30
        ),
        35,
        90
      );
    }

    // تحذير امتداد السعر دون رفض تلقائي
    if (extension.extended) {
      confidence = Math.max(
        40,
        confidence - 5
      );

      decisionReason +=
        " يوجد تحذير من امتداد السعر عن EMA9.";
    }

    // ------------------------------------------------
    // إنشاء خطة الصفقة
    // ------------------------------------------------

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

    // ------------------------------------------------
    // أسباب الاتجاه
    // ------------------------------------------------

    const directionEvidence =
      technical.direction === "BUY"
        ? technical.buyReasons.join("، ")
        : technical.direction === "SELL"
          ? technical.sellReasons.join("، ")
          : "لا يوجد اتجاه فني واضح.";

    // ------------------------------------------------
    // النتيجة النهائية
    // ------------------------------------------------

    return json(res, 200, {
      symbol,
      mode: MODE,
      interval: INTERVAL,

      decision,

      confidence,

      rationale: String(
        ai.rationale ||
        "تم تقييم السوق باستخدام التحليل الفني والتأكيد الذكي."
      ),

      risks: String(
        ai.risks ||
        "تظل مخاطر التذبذب السريع والانعكاسات قائمة."
      ),

      decisionReason,

      directionEvidence,

      technicalConfirmation,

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

      extension: {
        extended: extension.extended,
        severe: extension.severe,
        distanceATR: extension.distanceATR,
        reason: extension.reason
      },

      plan,

      generatedAt: new Date().toISOString(),

      model: usedModel,

      automaticExecution: false,

      disclaimer:
        "AI-assisted analysis only. Confidence is an estimate, not a statistical probability. No automatic trade execution. Breakeven management is manual only. Lot size is indicative only."
    });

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
