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

  return Math.max(
    min,
    Math.min(max, value)
  );

}


function roundPrice(value) {

  return Number(
    Number(value).toFixed(2)
  );

}


function average(values) {

  if (!values.length) return 0;

  return values.reduce(
    (a, b) => a + b,
    0
  ) / values.length;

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

  if (trs.length < period) {
    return null;
  }

  return average(
    trs.slice(-period)
  );

}


// ==================================================
// تحليل الاتجاه الفني
// ==================================================

function technicalDirection(candles, metrics) {

  const last = candles[candles.length - 1];

  const previous = candles[candles.length - 2];

  const ema9 = Number(metrics.ema9);

  const ema21 = Number(metrics.ema21);

  const ema50 = Number(metrics.ema50);

  const rsi = Number(metrics.rsi14);

  let buyScore = 0;

  let sellScore = 0;


  // ترتيب المتوسطات
  if (ema9 > ema21) buyScore++;

  if (ema9 < ema21) sellScore++;

  if (ema21 > ema50) buyScore++;

  if (ema21 < ema50) sellScore++;


  // الزخم
  if (rsi >= 52 && rsi <= 72) {
    buyScore++;
  }

  if (rsi <= 48 && rsi >= 28) {
    sellScore++;
  }


  // موقع السعر من المتوسطات
  const price = Number(metrics.price);

  if (price > ema9 && price > ema21) {
    buyScore++;
  }

  if (price < ema9 && price < ema21) {
    sellScore++;
  }


  // حركة آخر شمعة مكتملة
  if (last.close > previous.close) {
    buyScore++;
  }

  if (last.close < previous.close) {
    sellScore++;
  }


  // الشموع الخمس الأخيرة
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
// مناطق القمم والقيعان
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
// تصنيف اللوت
// ==================================================

function calculateLotGuidance(
  confidence,
  technical,
  atr,
  price,
  riskDistance
) {

  const volatilityRatio =
    price > 0
      ? atr / price
      : 0;


  const directionScore = Math.max(
    technical.buyScore,
    technical.sellScore
  );


  let multiplier = 0.5;

  let tier = "SMALL";


  // الثقة وجودة الاتجاه والتذبذب
  if (
    confidence >= 90 &&
    directionScore >= 6 &&
    volatilityRatio < 0.003 &&
    riskDistance > 0
  ) {

    multiplier = 2.0;

    tier = "VERY_HIGH";

  } else if (
    confidence >= 80 &&
    directionScore >= 5 &&
    volatilityRatio < 0.004
  ) {

    multiplier = 1.5;

    tier = "HIGH";

  } else if (
    confidence >= 65 &&
    directionScore >= 4 &&
    volatilityRatio < 0.005
  ) {

    multiplier = 1.0;

    tier = "MEDIUM";

  } else if (
    confidence >= 50 &&
    directionScore >= 4
  ) {

    multiplier = 0.75;

    tier = "SMALL";

  }


  const referenceLot = 0.01;

  const suggestedLot = Number(
    (referenceLot * multiplier).toFixed(3)
  );


  return {

    tier,

    multiplier,

    referenceLot,

    suggestedLot,

    note:
      "حجم إرشادي تجريبي محسوب حول 0.01 لوت وفق الثقة وقوة الاتجاه والتذبذب. ليس حساباً مضموناً للمخاطرة، ويجب التحقق من الهامش وقيمة النقطة ومواصفات عقد الوسيط قبل التنفيذ."

  };

}


// ==================================================
// حساب خطة السكالبينج
// ==================================================

function calculatePlan(
  candles,
  metrics,
  direction,
  confidence,
  technical
) {

  const atr = calculateATR(
    candles,
    14
  );


  if (
    !Number.isFinite(atr) ||
    atr <= 0
  ) {

    throw new Error(
      "Invalid M1 ATR."
    );

  }


  // سعر الدخول من السعر المباشر
  const entry = Number(metrics.price);


  if (
    !Number.isFinite(entry) ||
    entry <= 0
  ) {

    throw new Error(
      "Invalid live entry price."
    );

  }


  const liquidity = calculateLiquidity(candles);


  // ==================================================
  // مسافة وقف الخسارة
  // ==================================================

  const buffer = atr * 0.12;

  let structuralDistance;


  if (direction === "BUY") {

    structuralDistance =
      entry - (liquidity.swingLow - buffer);

  } else {

    structuralDistance =
      (liquidity.swingHigh + buffer) - entry;

  }


  // الحد الأدنى والحد الأعلى للمخاطرة
  const minimumRisk = atr * 0.75;

  const maximumRisk = atr * 1.50;


  const riskDistance = clamp(

    Math.max(
      minimumRisk,
      structuralDistance
    ),

    minimumRisk,

    maximumRisk

  );


  const stopLoss = direction === "BUY"

    ? entry - riskDistance

    : entry + riskDistance;


  // ==================================================
  // أهداف السكالبينج
  // ==================================================

  const targetMultipliers = [
    0.90,
    1.30,
    1.80
  ];


  const takeProfits = targetMultipliers.map(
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


  // ==================================================
  // سعر تفعيل التأمين الثابت
  // ==================================================

  // لا يتغير بعد إصدار التوصية
  // ولا يحرّك وقف الخسارة تلقائياً

  const breakevenDistance = Math.max(

    atr * 0.90,

    riskDistance * 0.80

  );


  const breakevenTrigger = direction === "BUY"

    ? entry + breakevenDistance

    : entry - breakevenDistance;


  // نقل وقف الخسارة يدوياً إلى الدخول
  const moveStopTo = entry;


  // ==================================================
  // اللوت الإرشادي
  // ==================================================

  const lotGuidance = calculateLotGuidance(

    confidence,

    technical,

    atr,

    entry,

    riskDistance

  );


  // ==================================================
  // حالة التذبذب
  // ==================================================

  const volatilityRatio = atr / entry;

  let volatility = "NORMAL";

  if (volatilityRatio >= 0.004) {

    volatility = "HIGH";

  } else if (volatilityRatio < 0.001) {

    volatility = "LOW";

  }


  // ==================================================
  // مرجع السيولة
  // ==================================================

  const liquidityReference = direction === "BUY"

    ? liquidity.swingHigh

    : liquidity.swingLow;


  return {

    entry: roundPrice(entry),

    stopLoss: roundPrice(stopLoss),

    takeProfits,

    riskDistance: roundPrice(riskDistance),

    atr: roundPrice(atr),


    breakeven: {

      triggerPrice: roundPrice(
        breakevenTrigger
      ),

      moveStopTo: roundPrice(
        moveStopTo
      ),

      instruction:
        `عندما يصل سعر السوق إلى ${roundPrice(breakevenTrigger)}، قم يدوياً بنقل وقف الخسارة إلى سعر الدخول ${roundPrice(entry)}. لا يتم تحريك وقف الخسارة تلقائياً.`

    },


    lotGuidance,


    marketRisk: {

      volatility,

      atr: roundPrice(atr),

      referenceATR: roundPrice(
        atr
      )

    },


    liquidityReference: roundPrice(
      liquidityReference
    ),


    liquidity: {

      swingHigh: roundPrice(
        liquidity.swingHigh
      ),

      swingLow: roundPrice(
        liquidity.swingLow
      )

    },


    modeDetails: {

      mode: "SCALPING",

      interval: "1min",

      description:
        "خطة سكالبينج مبنية على ATR M1 وبنية الشموع المكتملة والسعر المباشر."

    }

  };

}


// ==================================================
// استخراج نص Gemini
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

    .filter(
      step => step.type === "model_output"
    )

    .flatMap(
      step => step.content || []
    )

    .filter(
      item => item.type === "text"
    )

    .map(
      item => item.text || ""
    )

    .join("");

}


// ==================================================
// الانتظار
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

                enum: [
                  "BUY",
                  "SELL",
                  "WAIT"
                ]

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
        `Gemini HTTP ${response.status}`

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
        800 + Math.random() * 700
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
      error: "Method not allowed."
    });

  }


  const apiKey = process.env.GEMINI_API_KEY;


  if (!apiKey) {

    return json(res, 503, {

      error:
        "GEMINI_API_KEY is not configured."

    });

  }


  const {

    candles,

    metrics,

    mode = "SCALPING",

    interval = "1min",

    symbol = "XAU/USD"

  } = req.body || {};


  // ==================================================
  // التحقق من البيانات
  // ==================================================

  if (

    !Array.isArray(candles) ||

    candles.length < 60 ||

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

      error:
        "Market candles contain invalid prices."

    });

  }


  // ==================================================
  // التحقق من السعر والمؤشرات
  // ==================================================

  const livePrice = Number(metrics.price);


  if (
    !Number.isFinite(livePrice) ||
    livePrice <= 0
  ) {

    return json(res, 400, {

      error:
        "Invalid live market price."

    });

  }


  const atr = calculateATR(candles, 14);


  if (
    !Number.isFinite(atr) ||
    atr <= 0
  ) {

    return json(res, 400, {

      error:
        "Invalid ATR data."

    });

  }


  const technicalMetrics = {

    price: livePrice,

    previousClose: Number(metrics.previousClose),

    change: Number(metrics.change),

    ema9: Number(metrics.ema9),

    ema21: Number(metrics.ema21),

    ema50: Number(metrics.ema50),

    rsi14: Number(metrics.rsi14),

    atr14: atr,

    lastCandleTime: metrics.lastCandleTime,

    priceIsLive: metrics.priceIsLive !== false

  };


  // ==================================================
  // التحليل الفني
  // ==================================================

  const technical = technicalDirection(

    candles,

    technicalMetrics

  );


  // ==================================================
  // إرسال البيانات إلى Gemini
  // ==================================================

  const recentCandles = candles
    .slice(-60)
    .map(c => ({

      o: Number(c.open),

      h: Number(c.high),

      l: Number(c.low),

      c: Number(c.close)

    }));


  const prompt = `

You are a professional XAU/USD GOLD M1 scalping analyst.

Analyze the CURRENT market carefully.

MARKET:
Symbol: ${symbol}
Timeframe: M1
Mode: SCALPING

LIVE PRICE:
${livePrice}

ATR M1:
${atr}

TECHNICAL INDICATORS:
${JSON.stringify(technicalMetrics)}

TECHNICAL SCORES:
BUY: ${technical.buyScore}
SELL: ${technical.sellScore}
Technical direction: ${technical.direction}

RECENT COMPLETED CANDLES:
${JSON.stringify(recentCandles)}

Analyze:

1. Short-term trend.
2. EMA alignment.
3. RSI momentum.
4. ATR volatility.
5. Recent candle structure.
6. Bullish and bearish pressure.
7. Whether the live price confirms the candle direction.
8. Whether the market is suitable for a quick M1 scalp.

IMPORTANT RULES:

- This is M1 scalping only.
- Do not invent market prices.
- Do not invent indicators.
- Do not guarantee profits.
- Confidence is an estimate, not a real statistical probability.
- Do not issue BUY or SELL only because confidence is high.
- Prefer WAIT when market direction is unclear.
- Do not force a trade in sideways conditions.
- Avoid signals when technical evidence is contradictory.
- A clear opportunity can be considered from 55 confidence and above.
- Explain the actual reason for BUY, SELL or WAIT.

Return ONLY valid JSON:

{
  "decision": "WAIT",
  "confidence": 60,
  "rationale": "Explanation",
  "risks": "Risks"
}

Allowed decisions:
BUY
SELL
WAIT

`;


  try {

    let ai;

    let usedModel = "gemini-3.8-flash";


    // ==================================================
    // النموذج الأساسي
    // ==================================================

    try {

      ai = await analyzeWithRetry({

        apiKey,

        model: usedModel,

        prompt

      });

    } catch (primaryError) {

      if (!primaryError.retryable) {
        throw primaryError;
      }


      usedModel = "gemini-3.5-flash-lite";


      ai = await requestGemini({

        apiKey,

        model: usedModel,

        prompt,

        timeout: 10000

      });

    }


    // ==================================================
    // القرار والثقة
    // ==================================================

    const confidence = clamp(

      Math.round(
        Number(ai.confidence) || 0
      ),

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


    // ==================================================
    // بوابة التأكيد الفني
    // ==================================================

    if (confidence < 55) {

      decision = "WAIT";

      decisionReason =
        "الثقة التقديرية أقل من الحد الأدنى المطلوب لفرصة سكالبينج.";

    }


    if (

      decision !== "WAIT" &&

      technical.direction !== "WAIT" &&

      decision !== technical.direction

    ) {

      decision = "WAIT";

      decisionReason =
        "اتجاه النموذج يتعارض مع تأكيد المؤشرات الفنية.";

    }


    // ==================================================
    // منع الدخول عند غياب التأكيد
    // ==================================================

    if (

      decision !== "WAIT" &&

      technical.direction === "WAIT"

    ) {

      decision = "WAIT";

      decisionReason =
        "المؤشرات الفنية لا تؤكد اتجاهاً واضحاً حتى الآن.";

    }


    // ==================================================
    // خطة الصفقة
    // ==================================================

    let plan = null;


    if (decision !== "WAIT") {

      plan = calculatePlan(

        candles,

        technicalMetrics,

        decision,

        confidence,

        technical

      );

    }


    // ==================================================
    // النتيجة النهائية
    // ==================================================

    const result = {

      symbol,

      mode: "SCALPING",

      interval: "1min",

      decision,

      confidence,


      rationale: String(

        ai.rationale ||
        "No rationale supplied."

      ),


      risks: String(

        ai.risks ||
        "Market conditions may change rapidly."

      ),


      decisionReason,


      technicalConfirmation: {

        direction: technical.direction,

        buyScore: technical.buyScore,

        sellScore: technical.sellScore

      },


      plan,


      generatedAt: new Date().toISOString(),


      marketSnapshot: {

        price: roundPrice(livePrice),

        atr: roundPrice(atr),

        lastCandleTime: metrics.lastCandleTime,

        priceIsLive: metrics.priceIsLive !== false

      },


      model: usedModel,


      automaticExecution: false,


      disclaimer:
        "M1 AI analysis only. Entry, stop loss, targets and breakeven are fixed when the signal is generated. All trading and breakeven actions are manual. Confidence is an estimate and does not guarantee profit."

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
