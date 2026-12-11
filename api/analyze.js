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
// ATR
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

  return average(trs.slice(-period));
}


// ==================================================
// التحليل الفني M1
// ==================================================

function technicalDirection(candles, metrics) {
  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const recent = candles.slice(-8);

  const ema9 = Number(metrics.ema9);
  const ema21 = Number(metrics.ema21);
  const ema50 = Number(metrics.ema50);
  const rsi = Number(metrics.rsi14);

  let buyScore = 0;
  let sellScore = 0;

  // ترتيب المتوسطات
  if (ema9 > ema21 && ema21 > ema50) {
    buyScore += 2;
  }

  if (ema9 < ema21 && ema21 < ema50) {
    sellScore += 2;
  }

  // موقع السعر
  if (last.close > ema9 && last.close > ema21) {
    buyScore++;
  }

  if (last.close < ema9 && last.close < ema21) {
    sellScore++;
  }

  // الزخم
  if (rsi >= 53 && rsi <= 70) {
    buyScore += 2;
  }

  if (rsi <= 47 && rsi >= 30) {
    sellScore += 2;
  }

  // حركة الشمعة الأخيرة
  const body = last.close - last.open;

  if (body > 0) buyScore++;
  if (body < 0) sellScore++;

  // اتجاه آخر الشموع
  const bullish = recent.filter(
    c => c.close > c.open
  ).length;

  const bearish = recent.filter(
    c => c.close < c.open
  ).length;

  if (bullish >= 6) buyScore += 2;
  if (bearish >= 6) sellScore += 2;

  // اختراق نطاق الشموع السابقة
  const previousRange = candles.slice(-7, -1);

  const rangeHigh = Math.max(
    ...previousRange.map(c => c.high)
  );

  const rangeLow = Math.min(
    ...previousRange.map(c => c.low)
  );

  if (last.close > rangeHigh) {
    buyScore += 2;
  }

  if (last.close < rangeLow) {
    sellScore += 2;
  }

  let direction = "WAIT";

  if (
    buyScore >= 6 &&
    buyScore >= sellScore + 2
  ) {
    direction = "BUY";
  }

  if (
    sellScore >= 6 &&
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
// بنية السوق
// ==================================================

function calculateLiquidity(candles) {
  const recent = candles.slice(-12);

  return {
    swingHigh: Math.max(
      ...recent.map(c => c.high)
    ),

    swingLow: Math.min(
      ...recent.map(c => c.low)
    )
  };
}


// ==================================================
// جودة الفرصة
// ==================================================

function calculateQuality(
  confidence,
  technical,
  atr,
  price,
  riskDistance
) {
  const volatilityRatio = atr / price;

  const scoreDifference = Math.abs(
    technical.buyScore - technical.sellScore
  );

  let quality = 0;

  quality += confidence * 0.45;

  quality += Math.min(
    scoreDifference * 5,
    20
  );

  if (volatilityRatio < 0.002) {
    quality += 15;
  } else if (volatilityRatio < 0.004) {
    quality += 10;
  } else if (volatilityRatio < 0.006) {
    quality += 5;
  }

  if (
    riskDistance >= atr * 0.65 &&
    riskDistance <= atr * 1.25
  ) {
    quality += 10;
  }

  return clamp(Math.round(quality), 0, 100);
}


// ==================================================
// حساب اللوت المقترح
// ==================================================

function calculateLot(
  confidence,
  quality,
  atr,
  price,
  riskDistance
) {
  const volatilityRatio = atr / price;

  let multiplier = 1;

  // الثقة
  if (confidence >= 90) {
    multiplier += 0.50;
  } else if (confidence >= 80) {
    multiplier += 0.30;
  } else if (confidence >= 70) {
    multiplier += 0.15;
  } else if (confidence < 60) {
    multiplier -= 0.30;
  }

  // جودة التحليل
  if (quality >= 85) {
    multiplier += 0.25;
  } else if (quality < 60) {
    multiplier -= 0.25;
  }

  // التذبذب
  if (volatilityRatio > 0.006) {
    multiplier -= 0.40;
  } else if (volatilityRatio > 0.004) {
    multiplier -= 0.20;
  }

  // وقف خسارة واسع
  if (riskDistance > atr * 1.15) {
    multiplier -= 0.20;
  }

  multiplier = clamp(multiplier, 0.5, 2);

  // 0.01 هو الحجم المرجعي
  const rawLot = 0.01 * multiplier;

  // تقريب إلى خطوات 0.005
  const lot = Math.round(rawLot / 0.005) * 0.005;

  const finalLot = clamp(lot, 0.005, 0.02);

  let tier = "SMALL";
  let label = "صغير";

  if (finalLot >= 0.015) {
    tier = "HIGH";
    label = "مرتفع";
  } else if (finalLot >= 0.01) {
    tier = "MEDIUM";
    label = "متوسط";
  }

  return {
    value: Number(finalLot.toFixed(3)),
    tier,
    label,
    multiplier: Number(multiplier.toFixed(2)),
    baseLot: 0.01,

    reason:
      "تم تقدير اللوت وفق الثقة وجودة الإشارة والتذبذب ومسافة وقف الخسارة.",

    note:
      "حجم إرشادي فقط. تحقق من الحد الأدنى وخطوة اللوت لدى وسيطك قبل التنفيذ."
  };
}


// ==================================================
// خطة سكالبينج M1
// ==================================================

function calculatePlan(
  candles,
  direction,
  confidence,
  technical
) {
  const last = candles[candles.length - 1];

  const entry = last.close;

  const atr = calculateATR(candles, 14);

  if (!Number.isFinite(atr) || atr <= 0) {
    throw new Error("Unable to calculate valid ATR.");
  }

  const liquidity = calculateLiquidity(candles);

  const buffer = atr * 0.12;

  let stopDistance;

  if (direction === "BUY") {
    const structureDistance =
      entry - (liquidity.swingLow - buffer);

    stopDistance = clamp(
      Math.max(atr * 0.75, structureDistance),
      atr * 0.75,
      atr * 1.25
    );
  } else {
    const structureDistance =
      (liquidity.swingHigh + buffer) - entry;

    stopDistance = clamp(
      Math.max(atr * 0.75, structureDistance),
      atr * 0.75,
      atr * 1.25
    );
  }

  const stopLoss = direction === "BUY"
    ? entry - stopDistance
    : entry + stopDistance;

  // أهداف سكالبينج قصيرة وديناميكية
  const multipliers = [0.80, 1.25, 1.80];

  const takeProfits = multipliers.map(
    (multiplier, index) => {
      const price = direction === "BUY"
        ? entry + stopDistance * multiplier
        : entry - stopDistance * multiplier;

      return {
        name: `TP${index + 1}`,
        price: roundPrice(price),
        riskReward: multiplier
      };
    }
  );

  // سعر تأمين ثابت وقت إصدار التوصية
  const breakevenDistance = Math.max(
    atr * 0.65,
    stopDistance * 0.55
  );

  const breakevenTrigger = direction === "BUY"
    ? entry + breakevenDistance
    : entry - breakevenDistance;

  const quality = calculateQuality(
    confidence,
    technical,
    atr,
    entry,
    stopDistance
  );

  const lot = calculateLot(
    confidence,
    quality,
    atr,
    entry,
    stopDistance
  );

  return {
    entry: roundPrice(entry),

    stopLoss: roundPrice(stopLoss),

    riskDistance: roundPrice(stopDistance),

    atr: roundPrice(atr),

    takeProfits,

    lot,

    lotSize: lot.value,

    quality,

    breakeven: {
      triggerPrice: roundPrice(breakevenTrigger),

      stopPrice: roundPrice(entry),

      moveStopTo: roundPrice(entry),

      instruction:
        "عندما يصل سعر السوق إلى سعر التأمين المحدد، انقل وقف الخسارة يدوياً إلى سعر الدخول. جميع المستويات ثابتة ولا يوجد تحريك تلقائي."
    },

    liquidity: {
      swingHigh: roundPrice(liquidity.swingHigh),
      swingLow: roundPrice(liquidity.swingLow)
    },

    modeDetails: {
      mode: "SCALPING",
      description: "تحليل سكالبينج سريع على فريم M1."
    }
  };
}


// ==================================================
// Gemini
// ==================================================

function extractOutputText(data) {
  if (
    typeof data.output_text === "string" &&
    data.output_text.length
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


function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}


async function requestGemini({
  apiKey,
  model,
  prompt,
  timeout = 10000
}) {
  const controller = new AbortController();

  const timeoutId = setTimeout(
    () => controller.abort(),
    timeout
  );

  try {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/interactions",
      {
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
      }
    );

    const text = await response.text();

    let data = {};

    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error("Gemini returned unreadable JSON.");
    }

    if (!response.ok) {
      const error = new Error(
        data.error?.message ||
        `Gemini HTTP ${response.status}`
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
      throw new Error("Gemini returned an empty response.");
    }

    let result;

    try {
      result = JSON.parse(raw);
    } catch {
      throw new Error("Gemini returned invalid JSON.");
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
        prompt,
        timeout: 10000
      });

    } catch (error) {
      lastError = error;

      if (!error.retryable || attempt === 2) {
        break;
      }

      await sleep(1000);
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
      error: "GEMINI_API_KEY is not configured."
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
    !Array.isArray(candles) ||
    candles.length < 30 ||
    !metrics
  ) {
    return json(res, 400, {
      error: "Invalid analysis payload."
    });
  }

  // النظام الوحيد هو M1
  if (
    mode !== "SCALPING" ||
    interval !== "1min"
  ) {
    return json(res, 400, {
      error: "Only SCALPING M1 analysis is supported."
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

  const technicalMetrics = {
    price: Number(metrics.price),
    change: Number(metrics.change),
    ema9: Number(metrics.ema9),
    ema21: Number(metrics.ema21),
    ema50: Number(metrics.ema50),
    rsi14: Number(metrics.rsi14),
    atr14: Number(metrics.atr14)
  };

  const technical = technicalDirection(
    candles,
    technicalMetrics
  );

  const recentCandles = candles.slice(-60).map(c => ({
    o: Number(c.open),
    h: Number(c.high),
    l: Number(c.low),
    c: Number(c.close)
  }));

  const prompt = `
You are an advanced professional XAU/USD GOLD M1 scalping analyst.

Analyze ONLY the one-minute timeframe.

Do not analyze medium-term trades.

Evaluate:
- EMA 9, EMA 21 and EMA 50 alignment.
- RSI momentum and possible exhaustion.
- ATR volatility.
- Recent candle strength.
- Short-term market structure.
- Breakouts and false breakouts.
- Liquidity sweeps when supported by candle data.
- Immediate bullish and bearish scenarios.
- Whether the entry is already extended.
- Whether current conditions are suitable for fast scalping.

IMPORTANT RULES:

1. Prefer high-quality M1 opportunities.
2. Avoid chasing candles after an excessive move.
3. Avoid signals when indicators strongly contradict each other.
4. Use WAIT when the market is unclear or unsuitable.
5. Do not invent prices or indicators.
6. Confidence is an estimate, not a statistical probability.
7. Never guarantee profit.
8. Do not assume that every candle movement is a trend.
9. Consider the possibility of spread and slippage.

Return ONLY JSON:

{
  "decision": "BUY",
  "confidence": 75,
  "rationale": "Explanation",
  "risks": "Risks"
}

Allowed decisions:
BUY, SELL, WAIT

METRICS:
${JSON.stringify(technicalMetrics)}

RECENT M1 CANDLES:
${JSON.stringify(recentCandles)}

Return JSON only.
`;

  try {
    const primaryModel = "gemini-3.8-flash";
    const fallbackModel = "gemini-3.5-flash-lite";

    let ai;
    let usedModel = primaryModel;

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

      usedModel = fallbackModel;

      ai = await requestGemini({
        apiKey,
        model: fallbackModel,
        prompt,
        timeout: 10000
      });
    }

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

    let decisionReason = "";

    // الحد الأدنى للثقة
    if (confidence < 55) {
      decision = "WAIT";

      decisionReason =
        "الثقة أقل من الحد الأدنى المعتمد لسكالبينج M1.";
    }

    // اعتماد الاتجاه الفني عند وجود توافق واضح
    if (
      decision === "WAIT" &&
      confidence >= 65 &&
      technical.direction !== "WAIT"
    ) {
      decision = technical.direction;

      decisionReason =
        "المؤشرات الفنية أظهرت توافقاً واضحاً مع الاتجاه.";
    }

    // تجنب تعارض الاتجاهات
    if (
      decision !== "WAIT" &&
      technical.direction !== "WAIT" &&
      decision !== technical.direction
    ) {
      decision = "WAIT";

      decisionReason =
        "تم إلغاء التوصية بسبب تعارض اتجاه الذكاء الاصطناعي مع المؤشرات الفنية.";
    }

    // اشتراط وجود تأكيد فني
    if (
      decision !== "WAIT" &&
      technical.direction === "WAIT"
    ) {
      decision = "WAIT";

      decisionReason =
        "لم تحصل التوصية على تأكيد فني كافٍ.";
    }

    let plan = null;

    if (decision !== "WAIT") {
      plan = calculatePlan(
        candles.map(c => ({
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close)
        })),
        decision,
        confidence,
        technical
      );
    }

    const result = {
      symbol,
      mode: "SCALPING",
      interval: "1min",

      decision,
      confidence,

      rationale: String(
        ai.rationale || "No rationale supplied."
      ),

      risks: String(
        ai.risks || "Market conditions may change rapidly."
      ),

      decisionReason,

      technicalConfirmation: {
        direction: technical.direction,
        buyScore: technical.buyScore,
        sellScore: technical.sellScore
      },

      plan,

      generatedAt: new Date().toISOString(),

      model: usedModel,

      automaticExecution: false,

      disclaimer:
        "M1 AI analysis only. All trading and breakeven actions are manual. Confidence is an estimate and does not guarantee profit."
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
