
const json = (res, status, body) => {
  res.status(status).setHeader(
    "Content-Type",
    "application/json; charset=utf-8"
  );

  res.setHeader("Cache-Control", "no-store");

  return res.end(JSON.stringify(body));
};


// ==================================================
// SETTINGS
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
// HELPERS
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
// TRUE RANGE AND ATR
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
// RSI
// ==================================================

function calculateRSI(candles, period = 14) {
  if (candles.length < period + 1) return null;

  const closes = candles.map(c => c.close);

  let gains = 0;
  let losses = 0;

  for (
    let i = closes.length - period;
    i < closes.length;
    i++
  ) {
    const change = closes[i] - closes[i - 1];

    if (change > 0) gains += change;
    else losses += Math.abs(change);
  }

  if (losses === 0) return 100;
  if (gains === 0) return 0;

  const rs = gains / losses;

  return 100 - 100 / (1 + rs);
}


// ==================================================
// EFFICIENCY RATIO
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
// MARKET STRUCTURE
// ==================================================

function analyzePriceStructure(candles) {
  const last = candles[candles.length - 1];

  const previous = candles[candles.length - 2];

  const reference = candles.slice(-13, -1);

  const recentHigh = Math.max(
    ...reference.map(c => c.high)
  );

  const recentLow = Math.min(
    ...reference.map(c => c.low)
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

  const closeNearHigh =
    (last.high - last.close) / candleRange <= 0.25;

  const closeNearLow =
    (last.close - last.low) / candleRange <= 0.25;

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
    closeNearHigh,
    closeNearLow,
    previousClose: previous.close
  };
}


// ==================================================
// TECHNICAL DIRECTION
// ==================================================

function technicalDirection(candles, metrics) {
  const closes = candles.map(c => c.close);

  const last = candles[candles.length - 1];

  const structure = analyzePriceStructure(candles);

  const calculatedEma9 = calculateEMA(closes, 9);
  const calculatedEma21 = calculateEMA(closes, 21);
  const calculatedEma50 = calculateEMA(closes, 50);

  const ema9 =
    safeNumber(metrics.ema9) > 0
      ? safeNumber(metrics.ema9)
      : calculatedEma9;

  const ema21 =
    safeNumber(metrics.ema21) > 0
      ? safeNumber(metrics.ema21)
      : calculatedEma21;

  const ema50 =
    safeNumber(metrics.ema50) > 0
      ? safeNumber(metrics.ema50)
      : calculatedEma50;

  const previousEma21 = calculateEMA(
    closes.slice(0, -3),
    21
  );

  const rsi =
    safeNumber(metrics.rsi14, calculateRSI(candles));

  let buyScore = 0;
  let sellScore = 0;

  const buyReasons = [];
  const sellReasons = [];

  // EMA alignment

  if (ema9 > ema21 && ema21 > ema50) {
    buyScore += 3;
    buyReasons.push("ترتيب EMA صاعد ومتوافق");
  } else if (ema9 > ema21) {
    buyScore += 2;
    buyReasons.push("EMA9 أعلى من EMA21");
  }

  if (ema9 < ema21 && ema21 < ema50) {
    sellScore += 3;
    sellReasons.push("ترتيب EMA هابط ومتوافق");
  } else if (ema9 < ema21) {
    sellScore += 2;
    sellReasons.push("EMA9 أسفل EMA21");
  }

  // EMA21 slope

  if (
    previousEma21 !== null &&
    ema21 > previousEma21
  ) {
    buyScore += 1;
    buyReasons.push("ميل EMA21 صاعد");
  }

  if (
    previousEma21 !== null &&
    ema21 < previousEma21
  ) {
    sellScore += 1;
    sellReasons.push("ميل EMA21 هابط");
  }

  // RSI momentum

  if (rsi >= 52 && rsi <= 72) {
    buyScore += 1;
    buyReasons.push("زخم RSI إيجابي");
  }

  if (rsi >= 28 && rsi <= 48) {
    sellScore += 1;
    sellReasons.push("زخم RSI سلبي");
  }

  // Price position

  if (last.close > ema9) {
    buyScore += 1;
    buyReasons.push("السعر أعلى EMA9");
  }

  if (last.close < ema9) {
    sellScore += 1;
    sellReasons.push("السعر أسفل EMA9");
  }

  // Recent momentum

  const reference = candles[candles.length - 4];

  if (reference) {
    const momentum = last.close - reference.close;

    if (momentum > 0) {
      buyScore += 1;
      buyReasons.push("زخم سعري صاعد");
    }

    if (momentum < 0) {
      sellScore += 1;
      sellReasons.push("زخم سعري هابط");
    }
  }

  // Structure and liquidity

  if (structure.bullishBreak || structure.bullishSweep) {
    buyScore += 2;
    buyReasons.push(
      structure.bullishBreak
        ? "اختراق قمة قصيرة"
        : "سحب سيولة واستعادة المستوى"
    );
  }

  if (structure.bearishBreak || structure.bearishSweep) {
    sellScore += 2;
    sellReasons.push(
      structure.bearishBreak
        ? "كسر قاع قصير"
        : "سحب سيولة ورفض المستوى"
    );
  }

  // Candle strength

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

  let direction = "WAIT";

  if (
    buyScore >= 6 &&
    buyScore >= sellScore + 2
  ) {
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
    45 + winningScore * 4,
    0,
    90
  );

  return {
    direction,
    buyScore,
    sellScore,
    winningScore,
    strength,
    buyReasons,
    sellReasons,
    structure,
    rsi,
    ema9,
    ema21,
    ema50
  };
}


// ==================================================
// MARKET QUALITY
// ==================================================

function evaluateMarketQuality(candles) {
  const atr14 = calculateATR(candles, 14);

  const ranges = calculateTrueRanges(candles);

  // Compare recent ATR with an earlier baseline.
  const baselineValues = ranges.slice(-50, -14);

  const atrBaseline =
    baselineValues.length > 0
      ? average(baselineValues)
      : average(ranges);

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

  if (atr14 <= 0) {
    acceptable = false;
    reasons.push("تعذر حساب ATR صالح.");
  }

  if (volatilityRatio < 0.45) {
    acceptable = false;
    reasons.push("التذبذب منخفض جداً.");
  }

  if (volatilityRatio > 2.10) {
    acceptable = false;
    reasons.push("التذبذب مرتفع وغير مستقر.");
  }

  if (efficiency < 0.10) {
    acceptable = false;
    reasons.push("حركة السعر متداخلة وجانبية.");
  }

  if (
    atr14 > 0 &&
    lastRange > atr14 * 2.8
  ) {
    acceptable = false;
    reasons.push("آخر شمعة استثنائية الاتساع.");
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
// ENTRY QUALITY AND EXHAUSTION
// ==================================================

function evaluateEntryQuality(
  candles,
  technical,
  market,
  currentPrice
) {
  const reasons = [];

  const atr = market.atr14;

  const last = candles[candles.length - 1];

  const ema9 = technical.ema9;

  const extension = Math.abs(
    currentPrice - ema9
  );

  const extensionATR =
    atr > 0 ? extension / atr : 0;

  const rsi = technical.rsi;

  const structure = technical.structure;

  let acceptable = true;

  const direction = technical.direction;

  // Avoid selling into severe oversold exhaustion.

  if (
    direction === "SELL" &&
    rsi <= 25
  ) {
    const continuation =
      structure.bearishBreak &&
      structure.bearish &&
      structure.bodyRatio >= 0.60 &&
      structure.closeNearLow;

    if (!continuation) {
      acceptable = false;
      reasons.push(
        "تشبع بيعي حاد دون شمعة استمرار قوية؛ احتمال الارتداد مرتفع."
      );
    }
  }

  // Avoid buying into severe overbought exhaustion.

  if (
    direction === "BUY" &&
    rsi >= 75
  ) {
    const continuation =
      structure.bullishBreak &&
      structure.bullish &&
      structure.bodyRatio >= 0.60 &&
      structure.closeNearHigh;

    if (!continuation) {
      acceptable = false;
      reasons.push(
        "تشبع شرائي حاد دون شمعة استمرار قوية؛ احتمال التصحيح مرتفع."
      );
    }
  }

  // EMA9 extension is a warning, not an automatic rejection.

  if (extensionATR > 1.35) {
    reasons.push(
      "السعر ممتد عن EMA9؛ يجب الحذر من مطاردة الحركة."
    );
  }

  if (
    extensionATR > 1.85 &&
    structure.bodyRatio < 0.60
  ) {
    acceptable = false;
    reasons.push(
      "امتداد سعري كبير دون زخم شمعة كافٍ."
    );
  }

  // Avoid entering against a strong opposite candle.

  if (
    direction === "BUY" &&
    structure.bearish &&
    structure.bodyRatio >= 0.75
  ) {
    acceptable = false;
    reasons.push(
      "ظهرت شمعة هابطة قوية تعاكس دخول الشراء."
    );
  }

  if (
    direction === "SELL" &&
    structure.bullish &&
    structure.bodyRatio >= 0.75
  ) {
    acceptable = false;
    reasons.push(
      "ظهرت شمعة صاعدة قوية تعاكس دخول البيع."
    );
  }

  return {
    acceptable,
    extensionATR: Number(extensionATR.toFixed(2)),
    reasons
  };
}


// ==================================================
// LIQUIDITY REFERENCE
// ==================================================

function calculateLiquidity(candles) {
  // Exclude the latest candle from the reference range.
  const recent = candles.slice(-21, -1);

  return {
    swingHigh: Math.max(...recent.map(c => c.high)),
    swingLow: Math.min(...recent.map(c => c.low))
  };
}


// ==================================================
// NUMERIC LOT GUIDANCE
// ==================================================

function calculateLotTier(confidence) {
  let numericValue = 0.01;

  if (confidence >= 85) {
    numericValue = 0.03;
  } else if (confidence >= 70) {
    numericValue = 0.02;
  } else if (confidence >= 60) {
    numericValue = 0.01;
  }

  const numericLabel = numericValue.toFixed(2);

  return {
    tier: numericLabel,
    label: numericLabel,
    numericValue,
    reason:
      "قيمة إرشادية متدرجة حسب درجة الثقة التحليلية فقط.",
    note:
      "هذا الرقم ليس حساباً للمخاطرة أو ضماناً لملاءمة حجم العقد. تحقق من مواصفات عقد الذهب والحد الأدنى للوت والخسارة المحتملة لدى وسيطك. لا يوجد تنفيذ تلقائي."
  };
}


// ==================================================
// DYNAMIC TRADE PLAN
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
      reason: "تعذر حساب ATR صالح لخطة الصفقة."
    };
  }

  // Reject stale entries that have moved too far
  // from the last completed candle.

  const entryDrift = Math.abs(entry - lastClose);

  if (entryDrift > atr * 0.85) {
    return {
      valid: false,
      reason:
        "السعر ابتعد عن آخر شمعة مكتملة؛ لا نطارد الحركة."
    };
  }

  const liquidity = calculateLiquidity(candles);

  const structureBuffer = atr * 0.15;

  // Minimum stop distance and maximum acceptable
  // structural distance for an M1 setup.

  const minimumRisk = atr * 0.90;
  const maximumRisk = atr * 2.80;

  let stopLoss;

  if (direction === "BUY") {
    // Stop must remain below the prior structural low.

    const structuralStop =
      liquidity.swingLow - structureBuffer;

    stopLoss = Math.min(
      entry - minimumRisk,
      structuralStop
    );

  } else {
    // Stop must remain above the prior structural high.

    const structuralStop =
      liquidity.swingHigh + structureBuffer;

    stopLoss = Math.max(
      entry + minimumRisk,
      structuralStop
    );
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

  // Never pull the stop inside the structural invalidation level.

  if (riskDistance > maximumRisk) {
    return {
      valid: false,
      reason:
        "مستوى الإبطال الهيكلي بعيد جداً بالنسبة إلى نطاق سكالبينج M1؛ تم رفض الصفقة بدلاً من وضع وقف ضيق وغير آمن."
    };
  }

  // Dynamic reward targets.

  const strengthFactor = clamp(
    0.95 + (technical.strength - 65) / 300,
    0.90,
    1.08
  );

  const volatilityFactor = clamp(
    market.volatilityRatio,
    0.85,
    1.15
  );

  const dynamicFactor =
    strengthFactor * volatilityFactor;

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

  // Check available room before opposing liquidity.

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
    obstacleDistance < riskDistance * 0.75
  ) {
    return {
      valid: false,
      reason:
        "السيولة المعاكسة قريبة جداً من الدخول ولا توفر مساحة كافية حتى الهدف الأول."
    };
  }

  // Manual breakeven only.

  const firstTargetDistance =
    Math.abs(takeProfits[0].price - entry);

  const breakevenTriggerDistance =
    firstTargetDistance * 0.72;

  const breakevenTrigger =
    direction === "BUY"
      ? entry + breakevenTriggerDistance
      : entry - breakevenTriggerDistance;

  const lot = calculateLotTier(confidence);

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

    liquidity: {
      swingHigh: roundPrice(liquidity.swingHigh),
      swingLow: roundPrice(liquidity.swingLow)
    },

    lot,

    lotSize: lot.numericValue.toFixed(2),

    breakeven: {
      triggerPrice: roundPrice(breakevenTrigger),

      stopPrice: roundPrice(entry),

      instruction:
        "عند وصول السعر إلى مستوى التفعيل، يمكنك نقل وقف الخسارة يدوياً إلى سعر الدخول. لا يتم أي تحريك تلقائي."
    },

    modeDetails: {
      mode: "SCALPING",
      description:
        "خطة M1 ديناميكية تعتمد على ATR والبنية الهيكلية والسيولة."
    }
  };
}


// ==================================================
// GEMINI OUTPUT EXTRACTION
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
// GEMINI REQUEST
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
// RETRY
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

      await sleep(900);
    }
  }

  throw lastError;
}


// ==================================================
// CANDLE VALIDATION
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
// RESPONSE HELPER
// ==================================================

function waitResponse({
  symbol,
  technical,
  market,
  entryQuality,
  confidence,
  reason,
  rationale,
  model = null
}) {
  const reasons = [
    ...(market.reasons || []),
    ...(entryQuality?.reasons || [])
  ];

  if (reason) reasons.push(reason);

  if (technical.direction === "WAIT") {
    reasons.push(
      "التأكيد الفني غير كافٍ لتحديد اتجاه دخول واضح."
    );
  }

  return {
    symbol,
    mode: MODE,
    interval: INTERVAL,

    decision: "WAIT",

    confidence,

    rationale:
      rationale ||
      "لم تكتمل شروط الدخول المطلوبة. تم الاحتفاظ بدرجة التقييم الفني بدلاً من تصفيرها.",

    risks: reasons.join(" "),

    decisionReason: reasons.join(" "),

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

    entryQuality,

    plan: null,

    generatedAt: new Date().toISOString(),

    model,

    automaticExecution: false,

    disclaimer:
      "AI-assisted analysis only. No automatic trade execution. Confidence is an analytical score, not a probability of profit."
  };
}


// ==================================================
// MAIN HANDLER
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

  const currentPrice =
    technicalMetrics.price > 0
      ? technicalMetrics.price
      : closes[closes.length - 1];

  const entryQuality = evaluateEntryQuality(
    normalizedCandles,
    technical,
    market,
    currentPrice
  );

  // A preliminary confidence score is retained for WAIT results.
  // It is not a statistical probability.

  let preliminaryConfidence = clamp(
    Math.round(technical.strength),
    0,
    90
  );

  if (!market.acceptable) {
    preliminaryConfidence = Math.max(
      0,
      preliminaryConfidence - 10
    );
  }

  if (!entryQuality.acceptable) {
    preliminaryConfidence = Math.max(
      0,
      preliminaryConfidence - 12
    );
  }

  if (
    !market.acceptable ||
    technical.direction === "WAIT" ||
    !entryQuality.acceptable
  ) {
    return json(
      res,
      200,
      waitResponse({
        symbol,
        technical,
        market,
        entryQuality,
        confidence: preliminaryConfidence
      })
    );
  }

  // ----------------------------------------------
  // GEMINI PROMPT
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
You are a conservative professional XAU/USD M1 scalping analyst.

Analyze only the supplied market data.

The deterministic engine has selected:
${technical.direction}

Technical strength:
${technical.strength}

Buy score:
${technical.buyScore}

Sell score:
${technical.sellScore}

RSI:
${technical.rsi}

EMA9:
${technical.ema9}

EMA21:
${technical.ema21}

EMA50:
${technical.ema50}

Market volatility ratio:
${market.volatilityRatio}

Market efficiency:
${market.efficiency}

Distance from EMA9 in ATR:
${entryQuality.extensionATR}

Technical BUY evidence:
${JSON.stringify(technical.buyReasons)}

Technical SELL evidence:
${JSON.stringify(technical.sellReasons)}

Entry warnings:
${JSON.stringify(entryQuality.reasons)}

Recent candles:
${JSON.stringify(recentCandles)}

Rules:

1. Confirm whether the selected direction is supported by the actual candles.
2. Do not invent prices or indicators.
3. Do not enter SELL into severe oversold exhaustion unless there is strong bearish continuation.
4. Do not enter BUY into severe overbought exhaustion unless there is strong bullish continuation.
5. Do not mistake a pullback for a confirmed reversal.
6. Reject weak, late, contradictory or unclear entries.
7. Never return the opposite direction from the deterministic engine.
8. Return WAIT if the candles contradict the selected direction.
9. Confidence is an analytical score, not a statistical probability.
10. Be conservative. Do not inflate confidence to force a trade.

Return ONLY valid JSON with:
decision, confidence, rationale, risks.
`;

  // ----------------------------------------------
  // GEMINI REQUEST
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

    // Combine technical and AI assessments.
    let confidence = clamp(
      Math.round(
        technical.strength * 0.60 +
        aiConfidence * 0.40
      ),
      0,
      95
    );

    if (!market.acceptable) {
      confidence = Math.max(0, confidence - 10);
    }

    if (!entryQuality.acceptable) {
      confidence = Math.max(0, confidence - 12);
    }

    // Gemini may confirm or veto, but cannot reverse the direction.

    if (
      aiDecision !== technical.direction ||
      aiConfidence < 55
    ) {
      const reason =
        aiDecision === "WAIT"
          ? "Gemini لم يؤكد فرصة الدخول."
          : "تقييم Gemini لا يتوافق مع الاتجاه الفني أو أن ثقته غير كافية.";

      return json(
        res,
        200,
        waitResponse({
          symbol,
          technical,
          market,
          entryQuality,
          confidence,
          reason,
          rationale: String(
            ai.rationale ||
            "تم رفض الدخول لعدم اكتمال التأكيد."
          ),
          model: usedModel
        })
      );
    }

    // Require a minimum combined score.

    if (confidence < 60) {
      return json(
        res,
        200,
        waitResponse({
          symbol,
          technical,
          market,
          entryQuality,
          confidence,
          reason:
            "درجة التأكيد المركبة أقل من الحد الأدنى للدخول.",
          rationale: String(
            ai.rationale ||
            "التأكيد الحالي غير كافٍ."
          ),
          model: usedModel
        })
      );
    }

    // --------------------------------------------
    // BUILD TRADE PLAN
    // --------------------------------------------

    const plan = calculatePlan(
      normalizedCandles,
      technicalMetrics,
      technical.direction,
      confidence,
      technical,
      market
    );

    if (!plan.valid) {
      return json(
        res,
        200,
        waitResponse({
          symbol,
          technical,
          market,
          entryQuality,
          confidence,
          reason: plan.reason,
          rationale: String(
            ai.rationale ||
            "الاتجاه مدعوم، لكن شروط الوقف أو المساحة المتاحة لا تسمح بخطة دخول مناسبة."
          ),
          model: usedModel
        })
      );
    }

    // --------------------------------------------
    // FINAL RESULT
    // --------------------------------------------

    return json(res, 200, {
      symbol,

      mode: MODE,

      interval: INTERVAL,

      decision: technical.direction,

      confidence,

      rationale: String(
        ai.rationale ||
        "تم تأكيد الاتجاه من خلال التحليل الفني وبنية الشموع."
      ),

      risks: String(
        ai.risks ||
        "تبقى مخاطر الانعكاس والتذبذب السريع قائمة."
      ),

      decisionReason:
        "توافق الاتجاه الفني مع تقييم Gemini واجتياز فحوصات جودة الدخول والوقف.",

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

      entryQuality,

      plan,

      generatedAt: new Date().toISOString(),

      model: usedModel,

      automaticExecution: false,

      disclaimer:
        "AI-assisted analysis only. No automatic trade execution. Confidence is an analytical score, not a probability of profit. Lot size is indicative only."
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
