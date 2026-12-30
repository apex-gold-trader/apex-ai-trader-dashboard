
const json = (res, status, body) => {
  res.status(status).setHeader(
    "Content-Type",
    "application/json; charset=utf-8"
  );
  res.setHeader("Cache-Control", "no-store");
  return res.end(JSON.stringify(body));
};

const MODE = "SCALPING";
const INTERVAL = "1min";
const MIN_CANDLES = 60;

const PRIMARY_MODEL =
  process.env.GEMINI_MODEL || "gemini-3.8-flash";

const FALLBACK_MODEL =
  process.env.GEMINI_FALLBACK_MODEL ||
  "gemini-3.5-flash-lite";

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function average(values) {
  if (!values.length) return 0;
  return values.reduce((a, b) => a + b, 0) /
    values.length;
}

function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function roundPrice(value) {
  return Number(Number(value).toFixed(2));
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ==================================================
// EMA
// ==================================================

function calculateEMA(values, period) {
  if (!Array.isArray(values) || values.length < period) {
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

    ranges.push(Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close)
    ));
  }

  return ranges;
}

function calculateATR(candles, period = 14) {
  const ranges = calculateTrueRanges(candles);

  if (ranges.length < period) return 0;

  return average(ranges.slice(-period));
}

// ==================================================
// كفاءة الحركة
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

  return totalMove > 0 ? netMove / totalMove : 0;
}

// ==================================================
// بنية السعر والسيولة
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

  const bullishBreak = last.close > recentHigh;
  const bearishBreak = last.close < recentLow;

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

  const rsi = safeNumber(metrics.rsi14);

  const previousEma21 = calculateEMA(
    closes.slice(0, -3),
    21
  );

  let buyScore = 0;
  let sellScore = 0;

  const buyReasons = [];
  const sellReasons = [];

  // ترتيب المتوسطات
  if (ema9 && ema21 && ema9 > ema21) {
    buyScore += 2;
    buyReasons.push("EMA9 أعلى من EMA21");
  } else if (ema9 && ema21 && ema9 < ema21) {
    sellScore += 2;
    sellReasons.push("EMA9 أسفل EMA21");
  }

  // الاتجاه المتوسط
  if (ema21 && ema50 && ema21 > ema50) {
    buyScore += 1;
    buyReasons.push("EMA21 أعلى من EMA50");
  } else if (ema21 && ema50 && ema21 < ema50) {
    sellScore += 1;
    sellReasons.push("EMA21 أسفل EMA50");
  }

  // ميل EMA21
  if (ema21 && previousEma21) {
    const slope = ema21 - previousEma21;

    if (slope > 0) {
      buyScore += 1;
      buyReasons.push("ميل EMA21 صاعد");
    } else if (slope < 0) {
      sellScore += 1;
      sellReasons.push("ميل EMA21 هابط");
    }
  }

  // RSI
  if (rsi >= 52 && rsi <= 72) {
    buyScore += 1;
    buyReasons.push("زخم RSI إيجابي");
  } else if (rsi > 72) {
    buyReasons.push("RSI مرتفع؛ احتمال تراجع قصير");
  }

  if (rsi >= 28 && rsi <= 48) {
    sellScore += 1;
    sellReasons.push("زخم RSI سلبي");
  } else if (rsi < 28) {
    sellReasons.push("RSI منخفض؛ احتمال ارتداد قصير");
  }

  // موقع السعر من EMA9
  if (ema9 && last.close > ema9) {
    buyScore += 1;
    buyReasons.push("السعر أعلى EMA9");
  } else if (ema9 && last.close < ema9) {
    sellScore += 1;
    sellReasons.push("السعر أسفل EMA9");
  }

  // الزخم القصير
  const reference = candles[candles.length - 4];

  if (reference) {
    const momentum = last.close - reference.close;

    if (momentum > 0) {
      buyScore += 1;
      buyReasons.push("الزخم القصير صاعد");
    } else if (momentum < 0) {
      sellScore += 1;
      sellReasons.push("الزخم القصير هابط");
    }
  }

  // الاختراق وسحب السيولة
  if (structure.bullishBreak || structure.bullishSweep) {
    buyScore += 2;
    buyReasons.push(
      structure.bullishBreak
        ? "اختراق قمة قصيرة"
        : "استعادة مستوى بعد سحب سيولة"
    );
  }

  if (structure.bearishBreak || structure.bearishSweep) {
    sellScore += 2;
    sellReasons.push(
      structure.bearishBreak
        ? "كسر قاع قصير"
        : "رفض مستوى بعد سحب سيولة"
    );
  }

  // قوة الشمعة
  if (structure.bullish && structure.bodyRatio >= 0.55) {
    buyScore += 1;
    buyReasons.push("شمعة صاعدة قوية");
  }

  if (structure.bearish && structure.bodyRatio >= 0.55) {
    sellScore += 1;
    sellReasons.push("شمعة هابطة قوية");
  }

  let direction = "WAIT";

  // تخفيف التشدد مع الاحتفاظ بفارق واضح
  if (buyScore >= 6 && buyScore >= sellScore + 2) {
    direction = "BUY";
  } else if (
    sellScore >= 6 &&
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
    42 + winningScore * 6,
    0,
    100
  );

  return {
    direction,
    buyScore,
    sellScore,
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

  const baseline = average(ranges.slice(-50));

  const efficiency = calculateEfficiencyRatio(
    candles,
    8
  );

  const last = candles[candles.length - 1];

  const volatilityRatio =
    baseline > 0 ? atr14 / baseline : 1;

  const lastRange = last.high - last.low;

  const reasons = [];

  let acceptable = true;

  if (atr14 <= 0) {
    acceptable = false;
    reasons.push("تعذر حساب ATR صالح.");
  }

  if (volatilityRatio < 0.45) {
    acceptable = false;
    reasons.push("التذبذب منخفض جداً.");
  }

  if (volatilityRatio > 2.00) {
    acceptable = false;
    reasons.push("التذبذب مرتفع بشكل غير مستقر.");
  }

  if (efficiency < 0.12) {
    acceptable = false;
    reasons.push("الحركة متداخلة وجانبية بشكل واضح.");
  }

  if (atr14 > 0 && lastRange > atr14 * 2.8) {
    acceptable = false;
    reasons.push("آخر شمعة استثنائية الاتساع.");
  }

  return {
    acceptable,
    atr14,
    baseline,
    volatilityRatio,
    efficiency,
    lastRange,
    reasons
  };
}

// ==================================================
// السيولة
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
  } else if (confidence >= 65) {
    numericValue = 0.02;
  }

  if (volatilityRatio > 1.40) {
    numericValue = Math.max(0.01, numericValue - 0.01);
  }

  if (technicalScore < 7) {
    numericValue = Math.max(0.01, numericValue - 0.01);
  }

  const tier =
    numericValue >= 0.03
      ? "HIGH"
      : numericValue >= 0.02
        ? "MEDIUM"
        : "SMALL";

  const label =
    tier === "HIGH"
      ? "مرتفع"
      : tier === "MEDIUM"
        ? "متوسط"
        : "صغير";

  return {
    tier,
    label,
    numericValue,
    reason:
      "رقم إرشادي مبني على تقييم الثقة والتأكيد الفني والتذبذب.",
    note:
      "ليس حساباً للمخاطرة ولا يرتبط برصيد ثابت. تحقق من مواصفات عقد الذهب لدى وسيطك والخسارة المحتملة قبل استخدامه."
  };
}

// ==================================================
// خطة الصفقة الديناميكية
// ==================================================

function calculatePlan(
  candles,
  metrics,
  direction,
  confidence,
  technical,
  market,
  warnings
) {
  const last = candles[candles.length - 1];

  const lastClose = last.close;

  const livePrice = safeNumber(metrics.price);

  const entry =
    livePrice > 0 ? livePrice : lastClose;

  const atr = market.atr14;

  if (!Number.isFinite(atr) || atr <= 0) {
    return {
      valid: false,
      reason: "تعذر حساب ATR صالح لإنشاء خطة الصفقة."
    };
  }

  // اختلاف السعر عن آخر شمعة أصبح تحذيراً
  const liveGap = Math.abs(entry - lastClose);

  if (liveGap > atr * 0.70) {
    warnings.push(
      "السعر الحالي ابتعد عن إغلاق آخر شمعة؛ راقب التنفيذ ولا تطارد الحركة."
    );
  }

  const liquidity = calculateLiquidity(candles);

  const recent = candles.slice(-9);

  const recentHigh = Math.max(...recent.map(c => c.high));
  const recentLow = Math.min(...recent.map(c => c.low));

  const structureBuffer = atr * 0.10;

  const minimumRisk = atr * 0.65;
  const maximumRisk = atr * 1.80;

  let structuralRisk;
  let structuralStop;

  if (direction === "BUY") {
    structuralStop = recentLow - structureBuffer;
    structuralRisk = entry - structuralStop;
  } else {
    structuralStop = recentHigh + structureBuffer;
    structuralRisk = structuralStop - entry;
  }

  if (structuralRisk <= 0) {
    return {
      valid: false,
      reason:
        "البنية السعرية الحالية لا تسمح بوقف خسارة صالح في اتجاه الصفقة."
    };
  }

  // بدلاً من رفض الصفقة، نضبط الوقف ضمن حدود ATR
  const riskDistance = clamp(
    structuralRisk,
    minimumRisk,
    maximumRisk
  );

  const stopAdjusted =
    Math.abs(riskDistance - structuralRisk) > 0.000001;

  if (stopAdjusted) {
    warnings.push(
      structuralRisk > maximumRisk
        ? "الوقف الهيكلي بعيد؛ تم تحديد وقف أقرب وفق الحد الأعلى للتذبذب. قد يكون الوقف قبل مستوى الإبطال الهيكلي."
        : "تم توسيع الوقف إلى الحد الأدنى المناسب للتذبذب."
    );
  }

  const stopLoss =
    direction === "BUY"
      ? entry - riskDistance
      : entry + riskDistance;

  // أهداف مرتبطة بمخاطرة الوقف
  const strengthFactor = clamp(
    0.92 + (technical.strength - 65) / 300,
    0.90,
    1.12
  );

  const volatilityFactor = clamp(
    1 / Math.sqrt(Math.max(market.volatilityRatio, 0.5)),
    0.85,
    1.15
  );

  const dynamicFactor =
    strengthFactor * volatilityFactor;

  const multipliers = [
    0.90,
    1.30,
    1.75
  ].map(value => value * dynamicFactor);

  const takeProfits = multipliers.map(
    (multiplier, index) => ({
      name: `TP${index + 1}`,

      price: roundPrice(
        direction === "BUY"
          ? entry + riskDistance * multiplier
          : entry - riskDistance * multiplier
      ),

      riskReward: Number(multiplier.toFixed(2))
    })
  );

  // فحص السيولة المعاكسة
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
    warnings.push(
      "توجد سيولة معاكسة قريبة؛ راقب TP1 لاحتمال تباطؤ الحركة."
    );
  }

  // Breakeven يدوي
  const firstTargetDistance =
    Math.abs(takeProfits[0].price - entry);

  const breakevenDistance =
    firstTargetDistance * 0.72;

  const breakevenTrigger =
    direction === "BUY"
      ? entry + breakevenDistance
      : entry - breakevenDistance;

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

    marketRisk: {
      volatility:
        market.volatilityRatio > 1.35
          ? "مرتفع"
          : market.volatilityRatio < 0.75
            ? "منخفض"
            : "متوسط",

      atr: roundPrice(atr),

      referenceATR: roundPrice(market.baseline)
    },

    lot,

    lotSize: lot.label,

    breakeven: {
      triggerPrice: roundPrice(breakevenTrigger),

      stopPrice: roundPrice(entry),

      instruction:
        "عند وصول السعر إلى مستوى التفعيل، يمكنك نقل وقف الخسارة يدوياً إلى سعر الدخول. لا يتم أي تحريك تلقائي."
    },

    warnings,

    modeDetails: {
      mode: "SCALPING",
      description:
        "خطة M1 ديناميكية تعتمد على ATR وبنية السعر والسيولة."
    }
  };
}

// ==================================================
// استخراج نص Gemini
// ==================================================

function extractOutputText(data) {
  if (
    typeof data.output_text === "string" &&
    data.output_text.length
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
      data = responseText ? JSON.parse(responseText) : {};
    } catch {
      throw new Error("Gemini returned unreadable JSON.");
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

    if (data.status && data.status !== "completed") {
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

    try {
      return JSON.parse(raw);
    } catch {
      const error = new Error(
        "Gemini returned invalid JSON."
      );

      error.status = 502;
      error.retryable = false;

      throw error;
    }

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
  let lastError;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return await requestGemini({
        apiKey,
        model,
        prompt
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

  if (mode !== MODE || interval !== INTERVAL) {
    return json(res, 400, {
      error: "This analysis engine supports SCALPING M1 only."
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
    lastCandleTime: metrics.lastCandleTime || null
  };

  const technical = technicalDirection(
    normalizedCandles,
    technicalMetrics
  );

  const market = evaluateMarketQuality(
    normalizedCandles
  );

  const closes = normalizedCandles.map(c => c.close);

  const calculatedEma9 = calculateEMA(closes, 9);

  const currentPrice =
    technicalMetrics.price > 0
      ? technicalMetrics.price
      : closes[closes.length - 1];

  const warnings = [];

  // الابتعاد عن EMA9 تحذير وليس رفضاً تلقائياً
  if (calculatedEma9 && market.atr14 > 0) {
    const emaDistance = Math.abs(
      currentPrice - calculatedEma9
    );

    if (emaDistance > market.atr14 * 0.85) {
      warnings.push(
        "السعر ممتد عن EMA9؛ قد يحدث تراجع قصير قبل استمرار الاتجاه."
      );
    }
  }

  if (technical.direction === "BUY" &&
      technicalMetrics.rsi14 > 75) {
    warnings.push(
      "RSI مرتفع؛ يجب الحذر من شراء متأخر بعد اندفاع سعري."
    );
  }

  if (technical.direction === "SELL" &&
      technicalMetrics.rsi14 < 25) {
    warnings.push(
      "RSI منخفض؛ يجب الحذر من بيع متأخر بعد اندفاع هابط."
    );
  }

  // WAIT هنا بسبب غياب اتجاه فني أو سوء جودة السوق فقط
  if (
    !market.acceptable ||
    technical.direction === "WAIT"
  ) {
    const reasons = [
      ...market.reasons
    ];

    if (technical.direction === "WAIT") {
      reasons.push(
        "لم يظهر تفوق فني كافٍ لتحديد اتجاه واضح."
      );
    }

    return json(res, 200, {
      symbol,
      mode: MODE,
      interval: INTERVAL,

      decision: "WAIT",

      confidence: technical.strength,

      rationale:
        "لم تتوافر حالياً شروط اتجاه فني وجودة سوق كافية لإصدار توصية.",

      risks: [
        ...reasons,
        ...warnings
      ].join(" "),

      decisionReason: reasons.join(" "),

      directionEvidence: [
        ...technical.buyReasons,
        ...technical.sellReasons
      ].join(" — "),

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
        "Confidence is an internal technical score, not a statistical probability."
    });
  }

  // تجهيز بيانات Gemini
  const recentCandles = normalizedCandles
    .slice(-60)
    .map(c => ({
      o: c.open,
      h: c.high,
      l: c.low,
      c: c.close
    }));

  const prompt = `
You are a professional XAU/USD GOLD M1 scalping analyst.

Analyze only the supplied data.

TECHNICAL ENGINE:
Direction: ${technical.direction}
Buy score: ${technical.buyScore}
Sell score: ${technical.sellScore}
Technical strength: ${technical.strength}

MARKET:
Symbol: ${symbol}
Timeframe: M1
Price: ${currentPrice}
RSI: ${technicalMetrics.rsi14}
EMA9: ${technicalMetrics.ema9}
EMA21: ${technicalMetrics.ema21}
EMA50: ${technicalMetrics.ema50}
ATR: ${market.atr14}
Volatility ratio: ${market.volatilityRatio}
Efficiency ratio: ${market.efficiency}

BUY EVIDENCE:
${JSON.stringify(technical.buyReasons)}

SELL EVIDENCE:
${JSON.stringify(technical.sellReasons)}

RECENT CANDLES:
${JSON.stringify(recentCandles)}

RULES:

1. Independently evaluate the supplied candles and indicators.
2. The technical engine direction is ${technical.direction}.
3. Never reverse the technical direction.
4. If the technical evidence supports the direction, evaluate whether the current M1 entry is still reasonable.
5. EMA9 extension alone is not an automatic rejection. Consider momentum, candle structure and pullback risk.
6. RSI above 70 or below 30 is a warning, not an automatic rejection.
7. Reject only when there is meaningful contradictory evidence, exhausted momentum, unclear structure or poor entry quality.
8. Do not invent prices or indicators.
9. Confidence is an analytical score, not a statistical probability.
10. Do not guarantee profits.

Return BUY only if the supplied technical direction is BUY and the candle evidence supports it.
Return SELL only if the supplied technical direction is SELL and the candle evidence supports it.
Otherwise return WAIT.

Return only valid JSON with:
decision, confidence, rationale, risks.
`;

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
        prompt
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

    const confidence = clamp(
      Math.round(
        technical.strength * 0.65 +
        aiConfidence * 0.35
      ),
      0,
      100
    );

    let decision = "WAIT";
    let decisionReason = "";

    if (
      aiDecision === technical.direction &&
      aiConfidence >= 55 &&
      confidence >= 60
    ) {
      decision = technical.direction;

    } else if (aiDecision === "WAIT") {
      decisionReason =
        "Gemini لم يؤكد الدخول رغم وجود اتجاه فني؛ تم انتظار تأكيد إضافي.";

    } else if (aiDecision !== technical.direction) {
      decisionReason =
        "يوجد تعارض بين تقييم Gemini والاتجاه الفني.";

    } else {
      decisionReason =
        "الثقة المركبة أقل من الحد المطلوب لإصدار توصية.";
    }

    let plan = null;

    if (decision !== "WAIT") {
      const calculatedPlan = calculatePlan(
        normalizedCandles,
        technicalMetrics,
        decision,
        confidence,
        technical,
        market,
        warnings
      );

      if (calculatedPlan.valid) {
        plan = calculatedPlan;
      } else {
        decision = "WAIT";
        decisionReason = calculatedPlan.reason;
      }
    }

    const allRisks = [
      String(ai.risks || ""),
      ...warnings
    ].filter(Boolean);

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

      risks: allRisks.join(" "),

      decisionReason,

      directionEvidence: [
        ...technical.buyReasons,
        ...technical.sellReasons
      ].join(" — "),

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
        "AI-assisted analysis only. No automatic trade execution. Confidence is an analytical score, not a probability or guarantee. Lot size is indicative only."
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
