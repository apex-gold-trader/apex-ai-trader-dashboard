const json = (res, status, body) => {
  res.status(status);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.end(JSON.stringify(body));
};

const clamp = (n, min, max) =>
  Math.min(max, Math.max(min, n));

const round = (n, digits = 2) =>
  Number(Number(n).toFixed(digits));

function average(values) {
  if (!values.length) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function calculateATR(candles, period = 14) {
  if (candles.length < period + 2) return null;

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

function calculateEMA(values, period) {
  if (values.length < period) return null;

  const multiplier = 2 / (period + 1);

  let result = average(values.slice(0, period));

  for (let i = period; i < values.length; i++) {
    result =
      values[i] * multiplier +
      result * (1 - multiplier);
  }

  return result;
}

function getMarketStructure(candles, lookback = 20) {
  const recent = candles.slice(-lookback);

  return {
    high: Math.max(...recent.map(c => c.high)),
    low: Math.min(...recent.map(c => c.low)),
    candles: recent
  };
}

function calculateLiquidityLevels(candles, direction) {
  const recent = candles.slice(-20);

  const highs = recent.map(c => c.high);
  const lows = recent.map(c => c.low);

  if (direction === "BUY") {
    return {
      level: Math.min(...lows),
      description: "Recent swing low / liquidity area"
    };
  }

  return {
    level: Math.max(...highs),
    description: "Recent swing high / liquidity area"
  };
}


// تصنيف حجم اللوت النسبي.
// لا يحسب حجماً مطلقاً ولا يعتمد على رصيد الحساب.
function calculateLotGuidance(confidence, atr, referenceATR, mode) {
  let tier;
  let multiplier;

  if (confidence >= 85) {
    tier = "مرتفع";
    multiplier = 1.00;
  } else if (confidence >= 70) {
    tier = "متوسط";
    multiplier = 0.75;
  } else {
    tier = "صغير";
    multiplier = 0.50;
  }

  // تخفيض المعامل في حالة التذبذب المرتفع.
  const volatilityRatio =
    referenceATR > 0
      ? atr / referenceATR
      : 1;

  if (volatilityRatio > 1.5) {
    multiplier *= 0.70;
  } else if (volatilityRatio > 1.2) {
    multiplier *= 0.85;
  }

  // السكالبينج أكثر حساسية للتذبذب.
  if (mode === "SCALPING" && volatilityRatio > 1.1) {
    multiplier *= 0.90;
  }

  multiplier = round(clamp(multiplier, 0.25, 1), 2);

  if (multiplier < 0.65) {
    tier = "صغير";
  } else if (multiplier < 0.90) {
    tier = "متوسط";
  } else {
    tier = "مرتفع";
  }

  return {
    tier,
    multiplier,
    unit: "relative",
    note:
      "معامل نسبي إرشادي وليس حجم لوت مطلقاً. اختر الحجم النهائي يدوياً وفق حسابك ومواصفات وسيطك."
  };
}


// بناء خطة الصفقة ديناميكياً.
function calculatePlan(candles, mode, direction, confidence) {
  const closes = candles.map(c => c.close);

  const last = candles[candles.length - 1];

  const atr = calculateATR(candles, 14);

  if (!atr || atr <= 0) {
    throw new Error("Unable to calculate ATR.");
  }

  const structure = getMarketStructure(candles, 20);

  const liquidity = calculateLiquidityLevels(
    candles,
    direction
  );

  const referenceATRs = [];

  for (let i = 35; i < candles.length; i += 5) {
    const sample = calculateATR(candles.slice(0, i), 14);
    if (sample) referenceATRs.push(sample);
  }

  const referenceATR =
    average(referenceATRs.slice(-6)) || atr;

  const entry = last.close;

  const isScalping = mode === "SCALPING";

  const minStopATR = isScalping ? 0.85 : 1.15;
  const stopBufferATR = isScalping ? 0.15 : 0.25;

  let stopLoss;
  let riskDistance;

  if (direction === "BUY") {
    const liquidityStop =
      liquidity.level - atr * stopBufferATR;

    const minimumStop =
      entry - atr * minStopATR;

    stopLoss = Math.min(
      liquidityStop,
      minimumStop
    );

    riskDistance = entry - stopLoss;

  } else {
    const liquidityStop =
      liquidity.level + atr * stopBufferATR;

    const minimumStop =
      entry + atr * minStopATR;

    stopLoss = Math.max(
      liquidityStop,
      minimumStop
    );

    riskDistance = stopLoss - entry;
  }

  if (!Number.isFinite(riskDistance) || riskDistance <= 0) {
    throw new Error("Invalid stop loss distance.");
  }

  // أهداف مختلفة تماماً بين النظامين.
  const targets = isScalping
    ? [0.65, 1.05, 1.50]
    : [1.00, 1.65, 2.30];

  const takeProfits = targets.map((multiple, index) => {
    const price =
      direction === "BUY"
        ? entry + riskDistance * multiple
        : entry - riskDistance * multiple;

    return {
      name: `TP${index + 1}`,
      price: round(price),
      rewardRisk: multiple
    };
  });

  // مستوى الوصول الذي يمكن عنده نقل الوقف يدوياً إلى الدخول.
  const breakevenTrigger = isScalping
    ? 0.55
    : 0.75;

  const breakevenPrice =
    direction === "BUY"
      ? entry + riskDistance * breakevenTrigger
      : entry - riskDistance * breakevenTrigger;

  const lotGuidance = calculateLotGuidance(
    confidence,
    atr,
    referenceATR,
    mode
  );

  return {
    entry: round(entry),
    stopLoss: round(stopLoss),

    riskDistance: round(riskDistance),

    takeProfits,

    breakeven: {
      triggerPrice: round(breakevenPrice),
      moveStopTo: round(entry),
      instruction:
        "عند وصول السعر إلى مستوى التأمين لصالح الصفقة، يمكنك نقل وقف الخسارة يدوياً إلى سعر الدخول. لا يتم أي تحريك تلقائي."
    },

    lotGuidance,

    marketRisk: {
      atr: round(atr),
      referenceATR: round(referenceATR),
      volatility:
        atr > referenceATR * 1.2
          ? "HIGH"
          : atr < referenceATR * 0.8
            ? "LOW"
            : "NORMAL"
    },

    strategy: isScalping
      ? "SCALPING_M1"
      : "MAIN",

    liquidityReference: round(liquidity.level)
  };
}


function extractInteractionText(data) {
  const steps = Array.isArray(data.steps)
    ? data.steps
    : [];

  const outputSteps = steps.filter(
    step => step.type === "model_output"
  );

  return outputSteps
    .flatMap(step => step.content || [])
    .map(item => item.text || "")
    .join("\n")
    .trim();
}


function parseJSON(text) {
  const cleaned = text
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");

  if (start === -1 || end === -1) {
    throw new Error("AI returned invalid JSON.");
  }

  return JSON.parse(cleaned.slice(start, end + 1));
}


async function askGemini(apiKey, model, input) {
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

        input,

        store: false,

        generation_config: {
          thinking_level: "low",
          max_output_tokens: 700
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
                type: "integer"
              },
              rationale: {
                type: "string"
              },
              risks: {
                type: "string"
              },
              directionEvidence: {
                type: "string"
              }
            },
            required: [
              "decision",
              "confidence",
              "rationale",
              "risks",
              "directionEvidence"
            ]
          }
        }
      }),

      signal: AbortSignal.timeout(25000)
    }
  );

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.error?.message ||
      `Gemini returned HTTP ${response.status}`
    );
  }

  if (data.status && data.status !== "completed") {
    throw new Error(
      `Gemini interaction status: ${data.status}`
    );
  }

  const text = extractInteractionText(data);

  if (!text) {
    throw new Error("Gemini returned an empty response.");
  }

  return parseJSON(text);
}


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

  try {
    const body = req.body || {};

    const candles = body.candles;

    const mode =
      body.mode === "SCALPING"
        ? "SCALPING"
        : "MAIN";

    const interval = String(
      body.interval || (mode === "SCALPING" ? "1min" : "15min")
    );

    const symbol = String(body.symbol || "XAU/USD");

    if (!Array.isArray(candles) || candles.length < 60) {
      return json(res, 400, {
        error: "At least 60 valid candles are required."
      });
    }

    const validCandles = candles.filter(c =>
      [c.open, c.high, c.low, c.close].every(
        n => Number.isFinite(Number(n))
      )
    ).map(c => ({
      time: c.time,
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close)
    }));

    if (validCandles.length < 60) {
      return json(res, 400, {
        error: "Insufficient valid candles."
      });
    }

    const closes = validCandles.map(c => c.close);

    const last = validCandles[validCandles.length - 1];

    const atr = calculateATR(validCandles, 14);

    const ema9 = calculateEMA(closes, 9);
    const ema21 = calculateEMA(closes, 21);
    const ema50 = calculateEMA(closes, 50);

    const recent = validCandles.slice(-8);

    const momentum =
      recent[recent.length - 1].close -
      recent[0].close;

    const directionBias =
      ema9 > ema21 && ema21 > ema50 && momentum > 0
        ? "BULLISH"
        : ema9 < ema21 && ema21 < ema50 && momentum < 0
          ? "BEARISH"
          : "MIXED";

    const marketData = {
      symbol,
      mode,
      interval,
      price: last.close,
      atr,
      ema9,
      ema21,
      ema50,
      rsi14: body.metrics?.rsi14 ?? null,
      momentum,
      directionBias,
      recentCandles: validCandles.slice(-25)
    };

    const prompt = `
You are a professional XAU/USD technical market analyst.

Analyze the supplied market data and return JSON only.

SYSTEM:
${JSON.stringify(marketData)}

IMPORTANT DECISION RULES:

1. The available decisions are BUY, SELL, WAIT.
2. Do not use WAIT merely because confidence is below 80.
3. A valid directional setup can be considered from confidence 50% upward.
4. Consider EMA alignment, momentum, RSI, ATR, candle structure and liquidity.
5. Prefer BUY when bullish evidence is dominant.
6. Prefer SELL when bearish evidence is dominant.
7. Use WAIT only when:
   - Directional evidence is genuinely conflicting.
   - There is no meaningful directional momentum.
   - Market conditions are unusually unstable.
   - The available data does not justify a directional recommendation.
8. Do not invent price levels.
9. Confidence must be an integer between 50 and 99 for BUY/SELL.
10. If decision is WAIT, confidence may be between 0 and 99.
11. Confidence is an analytical score, not a statistically verified probability.
12. This system gives recommendations only. It never executes trades.

For MAIN:
Focus on a move that may last approximately 30 to 60 minutes.

For SCALPING:
Focus on short-term M1 movement. Avoid distant targets and oversized stops.

Return:
{
  "decision": "BUY | SELL | WAIT",
  "confidence": 70,
  "rationale": "Concise explanation",
  "risks": "Main market risk",
  "directionEvidence": "Evidence supporting the direction"
}
`;

    const primaryModel =
      process.env.GEMINI_MODEL || "gemini-3.8-flash";

    const fallbackModel =
      process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite";

    let ai;

    try {
      ai = await askGemini(apiKey, primaryModel, prompt);
    } catch (primaryError) {
      if (!fallbackModel || fallbackModel === primaryModel) {
        throw primaryError;
      }

      ai = await askGemini(apiKey, fallbackModel, prompt);
    }

    let decision = ["BUY", "SELL", "WAIT"].includes(
      String(ai.decision).toUpperCase()
    )
      ? String(ai.decision).toUpperCase()
      : "WAIT";

    let confidence = clamp(
      Number(ai.confidence) || 0,
      0,
      99
    );

    // لا نسمح بإشارة شراء أو بيع بثقة أقل من 50.
    if (decision !== "WAIT" && confidence < 50) {
      decision = "WAIT";
    }

    let plan = null;

    if (decision === "BUY" || decision === "SELL") {
      plan = calculatePlan(
        validCandles,
        mode,
        decision,
        confidence
      );
    }

    return json(res, 200, {
      decision,
      confidence,

      rationale: String(ai.rationale || ""),
      risks: String(ai.risks || ""),
      directionEvidence: String(
        ai.directionEvidence || ""
      ),

      plan,

      mode,
      interval,
      symbol,

      generatedAt: new Date().toISOString(),

      disclaimer:
        "تحليل فني تقديري وليس ضماناً للربح. جميع التوصيات والخطط إرشادية فقط، ولا يتم تنفيذ أو إدارة أي صفقة تلقائياً."
    });

  } catch (error) {
    return json(res, 502, {
      error: error.message || "Analysis failed."
    });
  }
      }
