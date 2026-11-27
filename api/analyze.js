const json = (res, status, body) => {
  res.status(status).setHeader(
    "Content-Type",
    "application/json; charset=utf-8"
  );

  res.setHeader("Cache-Control", "no-store");

  return res.end(JSON.stringify(body));
};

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

  const model =
    process.env.GEMINI_MODEL || "gemini-2.5-flash";

  const recentCandles = candles.slice(-60).map(c => ({
    o: c.open,
    h: c.high,
    l: c.low,
    c: c.close
  }));

  const prompt = `
You are a cautious technical market analyst.

Analyze ${symbol} on ${interval}
for ${mode} trading.

Return ONLY valid JSON with these keys:

decision: BUY, SELL, or WAIT
confidence: integer from 0 to 100
rationale: brief explanation
risks: brief risk explanation

Rules:

1. Use only the supplied market data.
2. Never invent prices or indicators.
3. If evidence is weak or mixed, choose WAIT.
4. Evaluate bullish and bearish scenarios.
5. Do not force a BUY or SELL signal.
6. Confidence is an estimate, not a guaranteed probability.

Technical metrics:

${JSON.stringify(metrics)}

Recent OHLC candles:

${JSON.stringify(recentCandles)}
`;

  try {

    const endpoint =
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const upstream = await fetch(endpoint, {

      method: "POST",

      headers: {
        "Content-Type": "application/json"
      },

      body: JSON.stringify({

        contents: [
          {
            parts: [
              {
                text: prompt
              }
            ]
          }
        ],

        generationConfig: {
          temperature: 0.15,
          responseMimeType: "application/json"
        }

      }),

      signal: AbortSignal.timeout(20000)

    });

    const data = await upstream.json();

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

    const raw =
      data.candidates?.[0]?.content?.parts
        ?.map(p => p.text || "")
        .join("") || "";

    let ai;

    try {

      ai = JSON.parse(raw);

    } catch {

      return json(res, 502, {
        error: "Gemini returned invalid JSON.",
        raw: raw.slice(0, 500)
      });

    }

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
