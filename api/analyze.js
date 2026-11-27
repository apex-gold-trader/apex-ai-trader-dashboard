const json = (res, status, body) => {
  res.status(status).setHeader(
    "Content-Type",
    "application/json; charset=utf-8"
  );

  res.setHeader("Cache-Control", "no-store");

  return res.end(JSON.stringify(body));
};


// حساب خطة الدخول ووقف الخسارة والأهداف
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

  const atr =
    tr.slice(-14).reduce((a, b) => a + b, 0) /
    Math.max(1, Math.min(14, tr.length));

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


// استخراج النص من استجابة Interactions API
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


// الدالة الرئيسية للتحليل
export default async function handler(req, res) {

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


  // بيانات السوق القادمة من الواجهة
  const {
    candles,
    metrics,
    mode = "MAIN",
    interval = "15min",
    symbol = "XAU/USD"
  } = req.body || {};


  // التحقق من البيانات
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


  // النموذج الجديد
  const model = "gemini-3.8-flash";


  // آخر 60 شمعة للتحليل
  const recentCandles = candles.slice(-60).map(c => ({

    o: c.open,

    h: c.high,

    l: c.low,

    c: c.close

  }));


  // تعليمات التحليل
  const prompt = `

You are an advanced and cautious technical market analyst specializing in XAU/USD GOLD.

Your task is to analyze the supplied market data and identify high-quality trading opportunities.

Analyze:

Symbol: ${symbol}

Timeframe: ${interval}

Trading Mode: ${mode}


IMPORTANT DECISION RULES:

1. Analyze both bullish and bearish scenarios.

2. Evaluate market direction, momentum, volatility, candle structure and price behavior.

3. Use only the supplied market data.

4. Never invent prices, indicators or market information.

5. Do not force a BUY or SELL signal.

6. If the market is unclear, conflicting, weak or unsuitable, choose WAIT.

7. Avoid low-quality and uncertain trading opportunities.

8. Confidence must be an integer between 0 and 100.

9. Confidence is an analytical estimate, NOT a guaranteed probability of profit.

10. Do not claim that a trade is guaranteed to succeed.


TRADING MODE:

For MAIN mode:
Focus on medium-term opportunities and broader market direction.

For SCALPING mode:
Focus on short-term momentum, quick price movements and immediate market structure.


RESPONSE REQUIREMENTS:

Return a valid JSON object only.

The JSON must contain exactly these fields:

{
  "decision": "BUY",
  "confidence": 85,
  "rationale": "Brief explanation of the analysis.",
  "risks": "Brief explanation of the main risks."
}

The decision must be exactly one of:

BUY
SELL
WAIT


TECHNICAL METRICS:

${JSON.stringify(metrics)}


RECENT OHLC CANDLES:

${JSON.stringify(recentCandles)}


Final instruction:

Be selective.

If there is no convincing trading opportunity, return WAIT.

Return JSON only.

`;


  try {

    // الاتصال بـ Gemini Interactions API
    const endpoint =
      "https://generativelanguage.googleapis.com/v1beta/interactions";


    const upstream = await fetch(endpoint, {

      method: "POST",

      headers: {

        "Content-Type": "application/json",

        "x-goog-api-key": apiKey

      },

      body: JSON.stringify({

        model: model,

        input: prompt,

        store: false,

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

      signal: AbortSignal.timeout(30000)

    });


    // قراءة استجابة Google
    const data = await upstream.json();


    // معالجة أخطاء Google
    if (!upstream.ok) {

      const msg =
        data.error?.message ||
        `Gemini returned HTTP ${upstream.status}`;

      return json(res, 502, {

        error: msg,

        provider: "Gemini",

        status: upstream.status

      });

    }


    // التأكد من اكتمال التحليل
    if (
      data.status &&
      data.status !== "completed"
    ) {

      return json(res, 502, {

        error: "Gemini analysis did not complete successfully.",

        provider: "Gemini",

        status: data.status

      });

    }


    // استخراج نتيجة النموذج
    const raw = extractOutputText(data);


    if (!raw) {

      return json(res, 502, {

        error: "Gemini returned an empty response."

      });

    }


    // تحويل JSON إلى كائن
    let ai;

    try {

      ai = JSON.parse(raw);

    } catch {

      return json(res, 502, {

        error: "Gemini returned invalid JSON."

      });

    }


    // التحقق من القرار
    const decision = [

      "BUY",

      "SELL",

      "WAIT"

    ].includes(ai.decision)

      ? ai.decision

      : "WAIT";


    // ضبط الثقة بين 0 و100
    const confidence = Math.max(

      0,

      Math.min(

        100,

        Math.round(Number(ai.confidence) || 0)

      )

    );


    // تجهيز النتيجة النهائية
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


    return json(res, 502, {

      error:

        error.name === "TimeoutError"

          ? "Gemini request timed out."

          : "Unable to contact Gemini.",

      detail: error.message

    });

  }

}
