const json = (res, status, body) => {
  res.status(status).setHeader(
    "Content-Type",
    "application/json; charset=utf-8"
  );

  res.setHeader("Cache-Control", "no-store");

  return res.end(JSON.stringify(body));
};


// ==================================================
// أدوات مساعدة
// ==================================================

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}


function roundPrice(value) {
  return Number(Number(value).toFixed(2));
}


function average(values) {
  if (!values.length) return 0;

  return values.reduce((a, b) => a + b, 0) / values.length;
}


// ==================================================
// حساب ATR
// ==================================================

function calculateATR(candles, period = 14) {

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

  return average(recent);
}


// ==================================================
// تحليل الاتجاه الفني
// ==================================================

function technicalDirection(candles, metrics) {

  const closes = candles.map(c => c.close);

  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const ema9 = Number(metrics.ema9);
  const ema21 = Number(metrics.ema21);
  const ema50 = Number(metrics.ema50);
  const rsi = Number(metrics.rsi14);

  let buyScore = 0;
  let sellScore = 0;

  // ترتيب المتوسطات المتحركة
  if (
    Number.isFinite(ema9) &&
    Number.isFinite(ema21) &&
    ema9 > ema21
  ) {
    buyScore++;
  }

  if (
    Number.isFinite(ema9) &&
    Number.isFinite(ema21) &&
    ema9 < ema21
  ) {
    sellScore++;
  }

  // الاتجاه العام
  if (
    Number.isFinite(ema21) &&
    Number.isFinite(ema50) &&
    ema21 > ema50
  ) {
    buyScore++;
  }

  if (
    Number.isFinite(ema21) &&
    Number.isFinite(ema50) &&
    ema21 < ema50
  ) {
    sellScore++;
  }

  // الزخم
  if (Number.isFinite(rsi)) {

    if (rsi >= 52 && rsi <= 72) {
      buyScore++;
    }

    if (rsi <= 48 && rsi >= 28) {
      sellScore++;
    }
  }

  // حركة السعر
  if (last.close > previous.close) {
    buyScore++;
  }

  if (last.close < previous.close) {
    sellScore++;
  }

  // اتجاه الشموع الأخيرة
  const recent = candles.slice(-5);

  const bullish = recent.filter(
    c => c.close > c.open
  ).length;

  const bearish = recent.filter(
    c => c.close < c.open
  ).length;

  if (bullish >= 4) buyScore++;
  if (bearish >= 4) sellScore++;

  let direction = "WAIT";

  if (
    buyScore >= 4 &&
    buyScore >= sellScore + 2
  ) {
    direction = "BUY";
  }

  if (
    sellScore >= 4 &&
    sellScore >= buyScore + 2
  ) {
    direction = "SELL";
  }

  return {
    direction,
    buyScore,
    sellScore
  };
}


// ==================================================
// حساب السيولة ومناطق القمم والقيعان
// ==================================================

function calculateLiquidity(candles, mode) {

  const lookback = mode === "SCALPING" ? 12 : 20;

  const recent = candles.slice(-lookback);

  const highs = recent.map(c => c.high);
  const lows = recent.map(c => c.low);

  return {
    swingHigh: Math.max(...highs),
    swingLow: Math.min(...lows)
  };
}


// ==================================================
// حساب حجم اللوت المقترح
// ==================================================

function calculateLotTier(confidence, atr, price, riskDistance) {

  const volatilityRatio =
    price > 0 ? atr / price : 0;

  let tier = "SMALL";
  let label = "صغير";

  let reason =
    "درجة الثقة أو ظروف التذبذب لا تسمح بتصنيف أعلى.";

  // تصنيف الثقة مع مراعاة التذبذب
  if (
    confidence >= 85 &&
    volatilityRatio < 0.003 &&
    riskDistance > 0
  ) {

    tier = "HIGH";
    label = "مرتفع";

    reason =
      "ثقة مرتفعة وتذبذب نسبي مناسب.";

  } else if (
    confidence >= 65 &&
    volatilityRatio < 0.005 &&
    riskDistance > 0
  ) {

    tier = "MEDIUM";
    label = "متوسط";

    reason =
      "ثقة متوسطة إلى مرتفعة مع ظروف سوق مقبولة.";

  }

  return {
    tier,
    label,
    reason,
    numericValue: null,
    note:
      "التصنيف إرشادي وليس حجماً رقمياً للوت. تحديد اللوت الفعلي يتطلب معرفة رصيد الحساب ومواصفات عقد الوسيط وحد المخاطرة."
  };
}


// ==================================================
// حساب الدخول ووقف الخسارة والأهداف والتأمين
// ==================================================

function calculatePlan(
  candles,
  mode,
  direction,
  confidence
) {

  const last = candles[candles.length - 1];

  const entry = last.close;

  const scalp = mode === "SCALPING";

  const atr = calculateATR(
    candles,
    14
  );

  if (!Number.isFinite(atr) || atr <= 0) {
    throw new Error("Unable to calculate valid ATR.");
  }

  const liquidity = calculateLiquidity(
    candles,
    mode
  );

  const buffer = Math.max(
    atr * (scalp ? 0.12 : 0.20),
    entry * 0.00005
  );

  let stopLoss;
  let riskDistance;

  // ==========================================
  // وقف الخسارة BUY
  // ==========================================

  if (direction === "BUY") {

    const structureStop =
      liquidity.swingLow - buffer;

    const atrStop =
      entry - atr * (scalp ? 0.85 : 1.25);

    stopLoss = Math.min(
      structureStop,
      atrStop
    );

    riskDistance = entry - stopLoss;

  }

  // ==========================================
  // وقف الخسارة SELL
  // ==========================================

  else {

    const structureStop =
      liquidity.swingHigh + buffer;

    const atrStop =
      entry + atr * (scalp ? 0.85 : 1.25);

    stopLoss = Math.max(
      structureStop,
      atrStop
    );

    riskDistance = stopLoss - entry;

  }

  if (
    !Number.isFinite(riskDistance) ||
    riskDistance <= 0
  ) {
    throw new Error("Invalid stop loss distance.");
  }


  // ==========================================
  // مضاعفات الأهداف حسب النظام
  // ==========================================

  const multipliers = scalp
    ? [0.65, 1.05, 1.50]
    : [0.85, 1.45, 2.10];


  // ==========================================
  // الأهداف الثلاثة
  // ==========================================

  const takeProfits = multipliers.map(
    (multiplier, index) => {

      const price = direction === "BUY"

        ? entry + riskDistance * multiplier

        : entry - riskDistance * multiplier;

      return {
        name: `TP${index + 1}`,
        price: roundPrice(price),
        riskReward: multiplier
      };

    }
  );


  // ==========================================
  // سعر تفعيل تأمين الصفقة
  // ==========================================

  const breakevenTriggerDistance =
    riskDistance * (scalp ? 0.55 : 0.65);

  const breakevenTrigger =
    direction === "BUY"

      ? entry + breakevenTriggerDistance

      : entry - breakevenTriggerDistance;


  // السعر الذي تنقل إليه وقف الخسارة يدوياً
  const breakevenStop = entry;


  // ==========================================
  // تصنيف اللوت
  // ==========================================

  const lot = calculateLotTier(
    confidence,
    atr,
    entry,
    riskDistance
  );


  // ==========================================
  // النتيجة
  // ==========================================

  return {

    entry: roundPrice(entry),

    stopLoss: roundPrice(stopLoss),

    takeProfits,

    riskDistance: roundPrice(riskDistance),

    riskReward: multipliers,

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

      mode: scalp ? "SCALPING" : "MAIN",

      description: scalp
        ? "خطة سكالبينج سريعة مبنية على ATR وبنية السوق القصيرة."
        : "خطة متوسطة مبنية على ATR وبنية السوق ومناطق السيولة."

    }

  };

}


// ==================================================
// استخراج النص من Gemini Interactions API
// ==================================================

function extractOutputText(data) {

  if (
    typeof data.output_text === "string" &&
    data.output_text.length > 0
  ) {
    return data.output_text;
  }

  if (!Array.isArray(data.steps)) {
    return "";
  }

  return data.steps

    .filter(step => step.type === "model_output")

    .flatMap(step => step.content || [])

    .filter(item => item.type === "text")

    .map(item => item.text || "")

    .join("");

}


// ==================================================
// الانتظار قبل إعادة المحاولة
// ==================================================

function sleep(ms) {

  return new Promise(resolve => {
    setTimeout(resolve, ms);
  });

}


// ==================================================
// طلب Gemini
// ==================================================

async function requestGemini({

  apiKey,
  model,
  prompt,
  timeout = 10000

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
// إعادة محاولة Gemini
// ==================================================

async function analyzeWithRetry({

  apiKey,
  model,
  prompt

}) {

  let lastError = null;

  const maxAttempts = 2;

  for (
    let attempt = 1;
    attempt <= maxAttempts;
    attempt++
  ) {

    try {

      return await requestGemini({

        apiKey,
        model,
        prompt,
        timeout: 10000

      });

    } catch (error) {

      lastError = error;

      if (
        !error.retryable ||
        attempt === maxAttempts
      ) {
        break;
      }

      await sleep(
        1000 + Math.random() * 1000
      );

    }

  }

  throw lastError;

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
      error: "GEMINI_API_KEY is not configured on the server."
    });

  }


  const {

    candles,

    metrics,

    mode = "MAIN",

    interval = "15min",

    symbol = "XAU/USD"

  } = req.body || {};


  // ==========================================
  // التحقق من البيانات
  // ==========================================

  if (

    !Array.isArray(candles) ||

    candles.length < 30 ||

    !metrics ||

    !["MAIN", "SCALPING"].includes(mode)

  ) {

    return json(res, 400, {
      error: "Invalid analysis payload."
    });

  }


  const validCandles = candles.every(c => {

    const values = [
      Number(c.open),
      Number(c.high),
      Number(c.low),
      Number(c.close)
    ];

    return (
      values.every(Number.isFinite) &&
      Number(c.high) >= Number(c.low) &&
      Number(c.high) >= Number(c.open) &&
      Number(c.high) >= Number(c.close) &&
      Number(c.low) <= Number(c.open) &&
      Number(c.low) <= Number(c.close)
    );

  });


  if (!validCandles) {

    return json(res, 400, {
      error: "Market candles contain invalid prices."
    });

  }


  // ==========================================
  // النماذج
  // ==========================================

  const primaryModel = "gemini-3.8-flash";

  const fallbackModel = "gemini-3.5-flash-lite";


  // ==========================================
  // بيانات التحليل
  // ==========================================

  const recentCandles = candles.slice(-60).map(c => ({

    o: Number(c.open),
    h: Number(c.high),
    l: Number(c.low),
    c: Number(c.close)

  }));


  const technicalMetrics = {

    price: Number(metrics.price),

    previousClose: Number(metrics.previousClose),

    change: Number(metrics.change),

    ema9: Number(metrics.ema9),

    ema21: Number(metrics.ema21),

    ema50: Number(metrics.ema50),

    rsi14: Number(metrics.rsi14),

    atr14: Number(metrics.atr14),

    lastCandleTime: metrics.lastCandleTime

  };


  // ==========================================
  // التحليل الفني من المؤشرات
  // ==========================================

  const technical = technicalDirection(
    candles,
    technicalMetrics
  );


  // ==========================================
  // تعليمات Gemini
  // ==========================================

  const prompt = `

You are a professional XAU/USD GOLD technical analyst.

Analyze the supplied market data carefully.

MARKET:
Symbol: ${symbol}
Timeframe: ${interval}
Mode: ${mode}

Evaluate:

1. EMA 9, EMA 21 and EMA 50 alignment.
2. RSI momentum.
3. ATR volatility.
4. Recent candle structure.
5. Bullish and bearish scenarios.
6. Trend strength.
7. Liquidity and nearby price structure.
8. Risk and market uncertainty.

IMPORTANT:

Do not invent prices or indicators.

Do not guarantee profits.

Do not treat confidence as a real statistical probability.

A trading opportunity may be valid when confidence is 50 or higher,
provided the market direction and technical evidence are sufficiently clear.

Use WAIT when the market is genuinely unclear,
sideways, contradictory or unsuitable.

MAIN MODE:
Focus on medium-term opportunities on the selected timeframe.

SCALPING MODE:
Focus on short-term M1 momentum and immediate price structure.

Return ONLY valid JSON:

{
  "decision": "BUY",
  "confidence": 75,
  "rationale": "Explanation",
  "risks": "Risks"
}

Allowed decisions:
BUY
SELL
WAIT

TECHNICAL METRICS:
${JSON.stringify(technicalMetrics)}

RECENT CANDLES:
${JSON.stringify(recentCandles)}

Return JSON only.

`;


  try {

    let ai;

    let usedModel = primaryModel;


    // ========================================
    // النموذج الأساسي
    // ========================================

    try {

      ai = await analyzeWithRetry({

        apiKey,
        model: primaryModel,
        prompt

      });

    } catch (primaryError) {

      if (!primaryError.retryable) {
        throw primaryError;
      }

      // النموذج الاحتياطي
      usedModel = fallbackModel;

      ai = await requestGemini({

        apiKey,
        model: fallbackModel,
        prompt,
        timeout: 10000

      });

    }


    // ========================================
    // التحقق من الثقة والقرار
    // ========================================

    const confidence = clamp(
      Math.round(Number(ai.confidence) || 0),
      0,
      100
    );


    let decision = [
      "BUY",
      "SELL",
      "WAIT"
    ].includes(ai.decision)
      ? ai.decision
      : "WAIT";


    // ========================================
    // تحسين قاعدة WAIT
    // ========================================

    const technicalSignal = technical.direction;

    let decisionReason = "";

    if (
      decision === "WAIT" &&
      confidence >= 50 &&
      technicalSignal !== "WAIT"
    ) {

      decision = technicalSignal;

      decisionReason =
        "تم اعتماد اتجاه فني واضح رغم أن النموذج أعاد WAIT، لأن الثقة بلغت 50% أو أكثر والمؤشرات الفنية متوافقة.";

    }


    // لا نعتمد إشارة ضعيفة الثقة
    if (confidence < 50) {

      decision = "WAIT";

      decisionReason =
        "الثقة أقل من الحد الأدنى المعتمد وهو 50%.";

    }


    // إذا كان اتجاه Gemini يعاكس الاتجاه الفني بوضوح
    if (
      decision !== "WAIT" &&
      technicalSignal !== "WAIT" &&
      decision !== technicalSignal
    ) {

      decision = "WAIT";

      decisionReason =
        "يوجد تعارض بين اتجاه النموذج والمؤشرات الفنية، لذلك تم تجنب إصدار توصية متعارضة.";

    }


    // ========================================
    // حساب خطة الصفقة
    // ========================================

    let plan = null;

    if (decision !== "WAIT") {

      plan = calculatePlan(
        candles.map(c => ({
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close)
        })),
        mode,
        decision,
        confidence
      );

    }


    // ========================================
    // النتيجة النهائية
    // ========================================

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
