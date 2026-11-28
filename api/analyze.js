const json = (res, status, body) => {

  res.status(status).setHeader(
    "Content-Type",
    "application/json; charset=utf-8"
  );

  res.setHeader("Cache-Control", "no-store");

  return res.end(JSON.stringify(body));

};


// ==================================================
// حساب خطة الدخول ووقف الخسارة والأهداف
// ==================================================

function calculatePlan(candles, mode, direction) {

  const last = candles[candles.length - 1];

  const recent = candles.slice(-20);

  const tr = [];

  for (let i = 1; i < candles.length; i++) {

    const c = candles[i];
    const p = candles[i - 1];

    tr.push(
      Math.max(
        c.high - c.low,
        Math.abs(c.high - p.close),
        Math.abs(c.low - p.close)
      )
    );

  }

  const recentTR = tr.slice(-14);

  const atr =
    recentTR.reduce((a, b) => a + b, 0) /
    Math.max(1, recentTR.length);

  const swingLow = Math.min(
    ...recent.map(c => c.low)
  );

  const swingHigh = Math.max(
    ...recent.map(c => c.high)
  );

  const scalp = mode === "SCALPING";

  const buffer = Math.max(
    atr * (scalp ? 0.18 : 0.25),
    last.close * 0.00015
  );

  let sl;
  let risk;

  if (direction === "BUY") {

    sl = Math.min(
      swingLow - buffer,
      last.close - atr * (scalp ? 1.0 : 1.5)
    );

    risk = last.close - sl;

  } else {

    sl = Math.max(
      swingHigh + buffer,
      last.close + atr * (scalp ? 1.0 : 1.5)
    );

    risk = sl - last.close;

  }

  const multipliers = scalp
    ? [0.8, 1.25, 1.8]
    : [1.0, 1.8, 2.7];

  const targets = multipliers.map(m =>

    direction === "BUY"
      ? last.close + risk * m
      : last.close - risk * m

  );

  return {

    entry: last.close,

    stopLoss: sl,

    takeProfits: targets.map((price, i) => ({

      name: `TP${i + 1}`,

      price

    })),

    riskDistance: risk,

    riskReward: multipliers

  };

}


// ==================================================
// استخراج النص من استجابة Interactions API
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

  return new Promise(resolve =>

    setTimeout(resolve, ms)

  );

}


// ==================================================
// إنشاء طلب Gemini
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


    const text = await response.text();

    let data = {};

    try {

      data = text ? JSON.parse(text) : {};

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
// محاولة التحليل مع إعادة المحاولة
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


      // انتظار تدريجي قبل المحاولة الثانية
      const delay = 1000 + Math.random() * 1000;

      await sleep(delay);

    }

  }


  // إرجاع الخطأ إلى مرحلة النموذج الاحتياطي
  throw lastError;

}


// ==================================================
// الدالة الرئيسية للتحليل
// ==================================================

export default async function handler(req, res) {


  // السماح بطلب POST فقط
  if (req.method !== "POST") {

    return json(res, 405, {

      error: "Method not allowed"

    });

  }


  // مفتاح Gemini
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {

    return json(res, 503, {

      error: "GEMINI_API_KEY is not configured on the server."

    });

  }


  // بيانات السوق
  const {

    candles,

    metrics,

    mode = "MAIN",

    interval = "15min",

    symbol = "XAU/USD"

  } = req.body || {};


  // التحقق من صحة البيانات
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


  // التحقق من سلامة الشموع
  const validCandles = candles.every(c =>

    [

      c.open,
      c.high,
      c.low,
      c.close

    ].every(value =>

      Number.isFinite(Number(value))

    )

  );


  if (!validCandles) {

    return json(res, 400, {

      error: "Market candles contain invalid prices."

    });

  }


  // النموذج الأساسي والاحتياطي
  const primaryModel = "gemini-3.8-flash";

  const fallbackModel = "gemini-3.5-flash-lite";


  // آخر 60 شمعة
  const recentCandles = candles.slice(-60).map(c => ({

    o: Number(c.open),

    h: Number(c.high),

    l: Number(c.low),

    c: Number(c.close)

  }));


  // تقليل البيانات غير الضرورية
  const technicalMetrics = {

    price: metrics.price,

    previousClose: metrics.previousClose,

    change: metrics.change,

    ema9: metrics.ema9,

    ema21: metrics.ema21,

    ema50: metrics.ema50,

    rsi14: metrics.rsi14,

    atr14: metrics.atr14,

    lastCandleTime: metrics.lastCandleTime

  };


  // تعليمات التحليل
  const prompt = `

You are a professional and cautious XAU/USD GOLD technical market analyst.

Analyze the supplied market data and identify whether a valid trading opportunity exists.

MARKET:

Symbol: ${symbol}

Timeframe: ${interval}

Mode: ${mode}


ANALYSIS REQUIREMENTS:

1. Evaluate both bullish and bearish scenarios.

2. Examine market direction and trend.

3. Evaluate EMA alignment and momentum.

4. Evaluate RSI and ATR.

5. Examine recent candle structure and price behavior.

6. Consider volatility and market uncertainty.

7. Use ONLY the supplied data.

8. Never invent prices or indicators.

9. Never force a trading signal.

10. If evidence is weak, conflicting or unclear, choose WAIT.

11. Avoid low-quality trading opportunities.

12. Confidence must be an integer from 0 to 100.

13. Confidence is an estimate, not a probability guarantee.


TRADING MODE:

MAIN:
Focus on medium-term opportunities and broader market direction.

SCALPING:
Focus on short-term momentum and immediate price structure.


RESPONSE FORMAT:

Return ONLY a valid JSON object containing:

{
  "decision": "BUY",
  "confidence": 85,
  "rationale": "Brief explanation.",
  "risks": "Brief explanation of risks."
}

The decision must be exactly:

BUY
SELL
WAIT


TECHNICAL METRICS:

${JSON.stringify(technicalMetrics)}


RECENT OHLC CANDLES:

${JSON.stringify(recentCandles)}


Be selective.

If there is no convincing opportunity, choose WAIT.

Return JSON only.

`;


  try {

    let ai;

    let usedModel = primaryModel;


    // ==========================================
    // المحاولة بالنموذج الأساسي
    // ==========================================

    try {

      ai = await analyzeWithRetry({

        apiKey,

        model: primaryModel,

        prompt

      });


    } catch (primaryError) {


      // ========================================
      // النموذج الاحتياطي عند فشل الأساسي
      // ========================================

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


    // ==========================================
    // التحقق من نتيجة الذكاء الاصطناعي
    // ==========================================

    const decision = [

      "BUY",

      "SELL",

      "WAIT"

    ].includes(ai.decision)

      ? ai.decision

      : "WAIT";


    const confidence = Math.max(

      0,

      Math.min(

        100,

        Math.round(Number(ai.confidence) || 0)

      )

    );


    // ==========================================
    // تجهيز النتيجة النهائية
    // ==========================================

    const result = {

      symbol,

      mode,

      interval,

      decision,

      confidence,

      rationale: String(

        ai.rationale || "No rationale supplied."

      ),

      risks: String(

        ai.risks || "Market conditions may change rapidly."

      ),

      plan:

        decision === "WAIT"

          ? null

          : calculatePlan(candles, mode, decision),


      generatedAt: new Date().toISOString(),


      disclaimer:

        "AI-assisted technical analysis. Not a guarantee of profit."

    };


    // إرسال النتيجة إلى الواجهة
    return json(res, 200, result);


  } catch (error) {


    // ==========================================
    // معالجة الأخطاء النهائية
    // ==========================================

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
