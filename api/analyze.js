//+------------------------------------------------------------------+
//| APEX AI TRADER - SCALPING M1                                    |
//| Dynamic Technical Analysis Engine                               |
//| No automatic trading or order execution                         |
//+------------------------------------------------------------------+

const MODEL_DEFAULT = "gemini-3.8-flash";
const GEMINI_TIMEOUT_MS = 8000;

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

function json(res, status, data) {
  res.status(status);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  return res.send(JSON.stringify(data));
}

function number(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function average(values) {
  const valid = values.filter(Number.isFinite);
  if (!valid.length) return 0;
  return valid.reduce((sum, value) => sum + value, 0) / valid.length;
}

function roundPrice(value, digits = 2) {
  if (!Number.isFinite(value)) return null;
  return Number(value.toFixed(digits));
}

function normalizeCandle(raw) {
  if (!raw || typeof raw !== "object") return null;

  const open = number(raw.open);
  const high = number(raw.high);
  const low = number(raw.low);
  const close = number(raw.close);

  if (
    open === null ||
    high === null ||
    low === null ||
    close === null ||
    high < low ||
    high < open ||
    high < close ||
    low > open ||
    low > close
  ) {
    return null;
  }

  return {
    time: raw.datetime ?? raw.time ?? raw.timestamp ?? raw.date ?? null,
    open,
    high,
    low,
    close,
    volume: number(raw.volume) ?? 0,
  };
}

function emaSeries(values, period) {
  if (values.length < period) return [];

  const result = new Array(values.length).fill(null);
  const multiplier = 2 / (period + 1);

  let previous = average(values.slice(0, period));
  result[period - 1] = previous;

  for (let i = period; i < values.length; i++) {
    previous = (values[i] - previous) * multiplier + previous;
    result[i] = previous;
  }

  return result;
}

function rsiValue(values, period = 14) {
  if (values.length <= period) return 50;

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1];

    if (change > 0) gains += change;
    else losses += Math.abs(change);
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];

    const gain = Math.max(change, 0);
    const loss = Math.max(-change, 0);

    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0) return 100;
  if (avgGain === 0) return 0;

  const rs = avgGain / avgLoss;

  return 100 - 100 / (1 + rs);
}

function trueRanges(candles) {
  return candles.map((candle, i) => {
    if (i === 0) return candle.high - candle.low;

    const previousClose = candles[i - 1].close;

    return Math.max(
      candle.high - candle.low,
      Math.abs(candle.high - previousClose),
      Math.abs(candle.low - previousClose)
    );
  });
}

function atrSeries(candles, period = 14) {
  const ranges = trueRanges(candles);
  const result = new Array(ranges.length).fill(null);

  if (ranges.length < period) return result;

  let current = average(ranges.slice(0, period));

  result[period - 1] = current;

  for (let i = period; i < ranges.length; i++) {
    current = (current * (period - 1) + ranges[i]) / period;
    result[i] = current;
  }

  return result;
}

function adxValue(candles, period = 14) {
  if (candles.length < period * 2 + 1) return 0;

  const plusDM = [];
  const minusDM = [];
  const ranges = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    const upMove = current.high - previous.high;
    const downMove = previous.low - current.low;

    plusDM.push(
      upMove > downMove && upMove > 0 ? upMove : 0
    );

    minusDM.push(
      downMove > upMove && downMove > 0 ? downMove : 0
    );

    ranges.push(
      Math.max(
        current.high - current.low,
        Math.abs(current.high - previous.close),
        Math.abs(current.low - previous.close)
      )
    );
  }

  const start = Math.max(0, ranges.length - period);

  const tr = average(ranges.slice(start));
  const plus = average(plusDM.slice(start));
  const minus = average(minusDM.slice(start));

  if (tr <= 0) return 0;

  const plusDI = (plus / tr) * 100;
  const minusDI = (minus / tr) * 100;

  const denominator = plusDI + minusDI;

  if (denominator <= 0) return 0;

  return Math.abs(plusDI - minusDI) / denominator * 100;
}

function getPriceDigits(price) {
  const text = String(price);

  const decimals = text.includes(".")
    ? text.split(".")[1].length
    : 2;

  return clamp(decimals, 2, 4);
}

function getRecentLevels(candles, lookback = 20) {
  const end = Math.max(0, candles.length - 2);
  const start = Math.max(0, end - lookback);

  const window = candles.slice(start, end);

  if (!window.length) {
    return { high: null, low: null };
  }

  return {
    high: Math.max(...window.map(c => c.high)),
    low: Math.min(...window.map(c => c.low)),
  };
}

//+------------------------------------------------------------------+
//| MARKET ANALYSIS                                                  |
//+------------------------------------------------------------------+

function analyzeMarket(candles) {
  const closes = candles.map(c => c.close);

  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const ema9 = emaSeries(closes, 9);
  const ema21 = emaSeries(closes, 21);
  const ema50 = emaSeries(closes, 50);
  const ema200 = emaSeries(closes, 200);

  const atrs = atrSeries(candles, 14);

  const index = candles.length - 1;

  const atr = atrs[index] || 0;
  const rsi = rsiValue(closes, 14);
  const adx = adxValue(candles, 14);

  const e9 = ema9[index];
  const e21 = ema21[index];
  const e50 = ema50[index];

  // EMA200 fallback:
  // If EMA200 is unavailable, use EMA50 as context.
  const e200 = ema200[index] ?? null;

  const priorEma21 = ema21[Math.max(0, index - 8)];

  const recentTR = trueRanges(candles).slice(-14);
  const previousTR = trueRanges(candles).slice(-42, -14);

  const recentVolatility = average(recentTR);
  const previousVolatility =
    average(previousTR) || recentVolatility;

  const volatilityRatio = previousVolatility > 0
    ? recentVolatility / previousVolatility
    : 1;

  const levels = getRecentLevels(candles, 20);
  const structureLevels = getRecentLevels(candles, 10);

  const bullishSweep =
    levels.low !== null &&
    last.low < levels.low &&
    last.close > levels.low &&
    last.close > last.open;

  const bearishSweep =
    levels.high !== null &&
    last.high > levels.high &&
    last.close < levels.high &&
    last.close < last.open;

  const bullishBreak =
    structureLevels.high !== null &&
    last.close > structureLevels.high;

  const bearishBreak =
    structureLevels.low !== null &&
    last.close < structureLevels.low;

  const bullishTrend =
    e9 > e21 &&
    e21 > e50 &&
    last.close > e50;

  const bearishTrend =
    e9 < e21 &&
    e21 < e50 &&
    last.close < e50;

  // EMA200 is preferred; EMA50 is the fallback.
  const bullishLongContext = e200 !== null
    ? last.close > e200
    : last.close > e50;

  const bearishLongContext = e200 !== null
    ? last.close < e200
    : last.close < e50;

  const emaSlopeUp =
    priorEma21 !== null && e21 > priorEma21;

  const emaSlopeDown =
    priorEma21 !== null && e21 < priorEma21;

  const candleRange = Math.max(
    last.high - last.low,
    0.000001
  );

  const candleBody = Math.abs(last.close - last.open);
  const bodyRatio = candleBody / candleRange;

  const closePosition =
    (last.close - last.low) / candleRange;

  const bullishCandle =
    last.close > last.open &&
    bodyRatio >= 0.42 &&
    closePosition >= 0.65;

  const bearishCandle =
    last.close < last.open &&
    bodyRatio >= 0.42 &&
    closePosition <= 0.35;

  const distanceFromEma21 = Math.abs(last.close - e21);

  const notOverextended =
    atr > 0 && distanceFromEma21 <= atr * 1.35;

  const bullishPullback =
    bullishTrend &&
    previous.low <= e21 + atr * 0.25 &&
    last.close > previous.high &&
    last.close > e9;

  const bearishPullback =
    bearishTrend &&
    previous.high >= e21 - atr * 0.25 &&
    last.close < previous.low &&
    last.close < e9;

  const volatilityHealthy =
    atr > 0 &&
    volatilityRatio >= 0.60 &&
    volatilityRatio <= 1.85 &&
    candleRange <= atr * 1.85;

  const volatilityTooLow = volatilityRatio < 0.55;

  const volatilityTooHigh =
    volatilityRatio > 2.10 ||
    (atr > 0 && candleRange > atr * 2.25);

  const qualityCandle =
    candleRange <= atr * 1.75 &&
    bodyRatio >= 0.30;

  const bullishMomentum =
    bullishCandle &&
    last.close > e9 &&
    rsi >= 51 &&
    rsi <= 74;

  const bearishMomentum =
    bearishCandle &&
    last.close < e9 &&
    rsi <= 49 &&
    rsi >= 26;

  return {
    last,
    previous,
    atr,
    rsi,
    adx,

    ema9: e9,
    ema21: e21,
    ema50: e50,
    ema200: e200,

    levels,
    structureLevels,

    bullishSweep,
    bearishSweep,

    bullishBreak,
    bearishBreak,

    bullishTrend,
    bearishTrend,

    bullishLongContext,
    bearishLongContext,

    emaSlopeUp,
    emaSlopeDown,

    bullishCandle,
    bearishCandle,

    bullishPullback,
    bearishPullback,

    bullishMomentum,
    bearishMomentum,

    notOverextended,

    volatilityHealthy,
    volatilityTooLow,
    volatilityTooHigh,

    qualityCandle,
    volatilityRatio,
    bodyRatio,
    candleRange,
  };
}

//+------------------------------------------------------------------+
//| DIRECTION SCORING                                                |
//+------------------------------------------------------------------+

function scoreDirection(market, direction) {
  const isBuy = direction === "BUY";

  let trend = 0;
  let liquidity = 0;
  let structure = 0;
  let entry = 0;
  let momentum = 0;
  let volatility = 0;
  let execution = 0;
  let session = 3;

  const alignedTrend = isBuy
    ? market.bullishTrend
    : market.bearishTrend;

  const longContext = isBuy
    ? market.bullishLongContext
    : market.bearishLongContext;

  const slope = isBuy
    ? market.emaSlopeUp
    : market.emaSlopeDown;

  const sweep = isBuy
    ? market.bullishSweep
    : market.bearishSweep;

  const brokenStructure = isBuy
    ? market.bullishBreak
    : market.bearishBreak;

  const pullback = isBuy
    ? market.bullishPullback
    : market.bearishPullback;

  const candle = isBuy
    ? market.bullishCandle
    : market.bearishCandle;

  const momentumSignal = isBuy
    ? market.bullishMomentum
    : market.bearishMomentum;

  if (alignedTrend) trend += 12;
  if (longContext) trend += 5;
  if (slope) trend += 3;

  if (sweep) liquidity = 20;
  else if (brokenStructure) liquidity = 10;
  else if (pullback) liquidity = 8;

  if (brokenStructure) structure += 10;
  if (pullback) structure += 8;
  if (alignedTrend && slope) structure += 3;

  if (candle && market.notOverextended) entry += 10;
  if (pullback && market.notOverextended) entry += 5;

  if (momentumSignal) momentum = 10;
  else if (candle) momentum = 5;

  if (market.volatilityHealthy) volatility = 8;
  else if (
    !market.volatilityTooLow &&
    !market.volatilityTooHigh
  ) {
    volatility = 4;
  }

  if (market.qualityCandle) execution += 4;

  if (market.adx >= 16 && market.adx <= 42) {
    execution += 3;
  }

  const total =
    trend +
    liquidity +
    structure +
    entry +
    momentum +
    volatility +
    execution +
    session;

  return {
    total,
    components: {
      trend,
      liquidity,
      structure,
      entry,
      momentum,
      volatility,
      execution,
      session,
    },
  };
}

//+------------------------------------------------------------------+
//| DECISION ENGINE                                                  |
//+------------------------------------------------------------------+

function chooseDecision(market) {
  const buy = scoreDirection(market, "BUY");
  const sell = scoreDirection(market, "SELL");

  const difference = Math.abs(
    buy.total - sell.total
  );

  let decision = "WAIT";
  let selected = null;
  let selectedScore = 0;

  if (
    buy.total >= 72 &&
    buy.total - sell.total >= 10 &&
    market.bullishTrend &&
    (
      market.bullishSweep ||
      market.bullishBreak ||
      market.bullishPullback
    ) &&
    market.bullishMomentum &&
    market.volatilityHealthy &&
    !market.volatilityTooHigh
  ) {
    decision = "BUY";
    selected = buy;
    selectedScore = buy.total;
  }

  if (
    sell.total >= 72 &&
    sell.total - buy.total >= 10 &&
    market.bearishTrend &&
    (
      market.bearishSweep ||
      market.bearishBreak ||
      market.bearishPullback
    ) &&
    market.bearishMomentum &&
    market.volatilityHealthy &&
    !market.volatilityTooHigh
  ) {
    decision = "SELL";
    selected = sell;
    selectedScore = sell.total;
  }

  if (
    market.volatilityTooLow ||
    market.volatilityTooHigh
  ) {
    decision = "WAIT";
    selected = null;
  }

  const confidence = decision === "WAIT"
    ? Math.round(
        Math.max(buy.total, sell.total) * 0.72
      )
    : Math.round(
        clamp(selectedScore, 72, 88)
      );

  return {
    decision,
    confidence,
    buyScore: buy.total,
    sellScore: sell.total,
    scoreComponents: selected?.components ?? null,
    scoreDifference: difference,
  };
}

//+------------------------------------------------------------------+
//| OPPOSING LIQUIDITY                                               |
//+------------------------------------------------------------------+

function nearestOpposingLiquidity(
  candles,
  entry,
  direction
) {
  const start = Math.max(0, candles.length - 42);
  const end = Math.max(start, candles.length - 2);

  const window = candles.slice(start, end);
  const candidates = [];

  for (let i = 2; i < window.length - 2; i++) {
    const current = window[i];

    const isLocalHigh =
      current.high > window[i - 1].high &&
      current.high > window[i - 2].high &&
      current.high >= window[i + 1].high &&
      current.high >= window[i + 2].high;

    const isLocalLow =
      current.low < window[i - 1].low &&
      current.low < window[i - 2].low &&
      current.low <= window[i + 1].low &&
      current.low <= window[i + 2].low;

    if (
      direction === "BUY" &&
      isLocalHigh &&
      current.high > entry
    ) {
      candidates.push(current.high);
    }

    if (
      direction === "SELL" &&
      isLocalLow &&
      current.low < entry
    ) {
      candidates.push(current.low);
    }
  }

  if (!candidates.length) return null;

  return direction === "BUY"
    ? Math.min(...candidates)
    : Math.max(...candidates);
}

//+------------------------------------------------------------------+
//| GUIDANCE LOT                                                     |
//+------------------------------------------------------------------+

function calculateLot(confidence) {
  if (confidence >= 85) {
    return {
      tier: "HIGH",
      numericValue: 0.03,
      label: "0.03 لوت — HIGH",
      reason:
        "تقييم فني مرتفع. الرقم إرشادي فقط وليس محسوباً من رصيد الحساب.",
    };
  }

  if (confidence >= 78) {
    return {
      tier: "MEDIUM",
      numericValue: 0.02,
      label: "0.02 لوت — MEDIUM",
      reason:
        "تقييم فني متوسط إلى مرتفع. الرقم إرشادي فقط وليس محسوباً من رصيد الحساب.",
    };
  }

  if (confidence >= 72) {
    return {
      tier: "SMALL",
      numericValue: 0.01,
      label: "0.01 لوت — SMALL",
      reason:
        "تقييم فني مقبول للمتابعة الحذرة. الرقم إرشادي فقط وليس محسوباً من رصيد الحساب.",
    };
  }

  return {
    tier: "NONE",
    numericValue: null,
    label: "لا يوجد — انتظار",
    reason: "درجة الإشارة لا تسمح باقتراح حجم لوت.",
  };
}

//+------------------------------------------------------------------+
//| DYNAMIC STOP LOSS AND TAKE PROFITS                               |
//+------------------------------------------------------------------+

function calculatePlan(
  candles,
  market,
  decision,
  confidence
) {
  if (decision === "WAIT") return null;

  const direction = decision;
  const entry = market.last.close;
  const atr = market.atr;

  const digits = getPriceDigits(entry);

  if (!Number.isFinite(atr) || atr <= 0) {
    return null;
  }

  const swingLow = market.levels.low;
  const swingHigh = market.levels.high;

  const buffer = atr * 0.18;

  const minimumRisk = atr * 0.85;
  const maximumRisk = atr * 1.65;

  let stopLoss;

  if (direction === "BUY") {
    // Corrected BUY structure stop:
    // Include the current candle low and previous swing low.
    const structureStop = swingLow !== null
      ? Math.min(swingLow, market.last.low) - buffer
      : market.last.low - buffer;

    stopLoss = Math.min(
      entry - minimumRisk,
      structureStop
    );
  } else {
    // Corrected SELL structure stop:
    // Include the current candle high and previous swing high.
    const structureStop = swingHigh !== null
      ? Math.max(swingHigh, market.last.high) + buffer
      : market.last.high + buffer;

    stopLoss = Math.max(
      entry + minimumRisk,
      structureStop
    );
  }

  const riskDistance = Math.abs(
    entry - stopLoss
  );

  // Reject excessive or invalid stop distances.
  if (
    riskDistance < minimumRisk * 0.98 ||
    riskDistance > maximumRisk
  ) {
    return null;
  }

  const opposingLiquidity = nearestOpposingLiquidity(
    candles,
    entry,
    direction
  );

  const liquidityDistance = opposingLiquidity === null
    ? null
    : Math.abs(opposingLiquidity - entry);

  if (
    liquidityDistance !== null &&
    liquidityDistance < riskDistance * 1.12
  ) {
    return null;
  }

  const volatilityFactor = clamp(
    market.volatilityRatio,
    0.75,
    1.35
  );

  const qualityFactor = clamp(
    (confidence - 70) / 100,
    0.02,
    0.18
  );

  const tp1R = 1.00 + qualityFactor;
  const tp2R = tp1R + 0.35 * volatilityFactor;
  const tp3R = tp2R + 0.40 * volatilityFactor;

  let tp1Distance = riskDistance * tp1R;
  let tp2Distance = riskDistance * tp2R;
  let tp3Distance = riskDistance * tp3R;

  // Keep targets before opposing liquidity.
  if (liquidityDistance !== null) {
    const safeLiquidityDistance =
      liquidityDistance * 0.86;

    tp1Distance = Math.min(
      tp1Distance,
      safeLiquidityDistance
    );

    tp2Distance = Math.min(
      tp2Distance,
      safeLiquidityDistance
    );

    tp3Distance = Math.min(
      tp3Distance,
      safeLiquidityDistance
    );
  }

  if (tp1Distance < riskDistance * 0.98) {
    return null;
  }

  tp2Distance = Math.max(
    tp2Distance,
    tp1Distance + riskDistance * 0.20
  );

  tp3Distance = Math.max(
    tp3Distance,
    tp2Distance + riskDistance * 0.20
  );

  if (liquidityDistance !== null) {
    const safeLimit = liquidityDistance * 0.86;

    if (tp2Distance > safeLimit) {
      tp2Distance = safeLimit;
    }

    if (tp3Distance > safeLimit) {
      tp3Distance = safeLimit;
    }
  }

  if (
    tp2Distance <= tp1Distance ||
    tp3Distance <= tp2Distance
  ) {
    return null;
  }

  const sign = direction === "BUY" ? 1 : -1;

  const tp1 = entry + sign * tp1Distance;
  const tp2 = entry + sign * tp2Distance;
  const tp3 = entry + sign * tp3Distance;

  const breakevenDistance = Math.min(
    riskDistance * 0.60,
    tp1Distance * 0.65
  );

  const triggerPrice =
    entry + sign * breakevenDistance;

  const lot = calculateLot(confidence);

  return {
    entry: roundPrice(entry, digits),

    stopLoss: roundPrice(stopLoss, digits),

    takeProfits: [
      {
        label: "TP1",
        price: roundPrice(tp1, digits),
        distance: roundPrice(tp1Distance, digits),
        rMultiple: roundPrice(
          tp1Distance / riskDistance,
          2
        ),
      },
      {
        label: "TP2",
        price: roundPrice(tp2, digits),
        distance: roundPrice(tp2Distance, digits),
        rMultiple: roundPrice(
          tp2Distance / riskDistance,
          2
        ),
      },
      {
        label: "TP3",
        price: roundPrice(tp3, digits),
        distance: roundPrice(tp3Distance, digits),
        rMultiple: roundPrice(
          tp3Distance / riskDistance,
          2
        ),
      },
    ],

    riskDistance: roundPrice(
      riskDistance,
      digits
    ),

    riskReward: {
      tp1: roundPrice(
        tp1Distance / riskDistance,
        2
      ),
      tp2: roundPrice(
        tp2Distance / riskDistance,
        2
      ),
      tp3: roundPrice(
        tp3Distance / riskDistance,
        2
      ),
    },

    breakeven: {
      triggerPrice: roundPrice(
        triggerPrice,
        digits
      ),

      stopPrice: roundPrice(
        entry,
        digits
      ),

      manualOnly: true,

      instruction:
        "عند وصول السعر إلى سعر التأمين، انقل وقف الخسارة يدوياً إلى سعر الدخول. لا يوجد تنفيذ آلي.",
    },

    lot,
    lotSize: lot.label,

    liquidity: {
      swingHigh: swingHigh === null
        ? null
        : roundPrice(swingHigh, digits),

      swingLow: swingLow === null
        ? null
        : roundPrice(swingLow, digits),

      opposingLevel: opposingLiquidity === null
        ? null
        : roundPrice(opposingLiquidity, digits),
    },

    dynamic: true,

    calculationBasis:
      "ATR + recent market structure + opposing liquidity + risk distance",
  };
}

//+------------------------------------------------------------------+
//| TECHNICAL EVIDENCE                                               |
//+------------------------------------------------------------------+

function buildTechnicalEvidence(market, decision) {
  const evidence = [];

  if (decision === "BUY") {
    if (market.bullishTrend) {
      evidence.push("اتجاه EMA القصير والمتوسط صاعد");
    }

    if (market.bullishLongContext) {
      evidence.push("السعر أعلى متوسط الاتجاه المرجعي");
    }

    if (market.bullishSweep) {
      evidence.push("سحب سيولة هابطة ثم استرداد المستوى");
    }

    if (market.bullishBreak) {
      evidence.push("كسر بنية سعرية صاعدة");
    }

    if (market.bullishPullback) {
      evidence.push("ارتداد من منطقة المتوسطات");
    }

    if (market.bullishMomentum) {
      evidence.push("زخم شمعة صاعدة مؤكد");
    }
  }

  if (decision === "SELL") {
    if (market.bearishTrend) {
      evidence.push("اتجاه EMA القصير والمتوسط هابط");
    }

    if (market.bearishLongContext) {
      evidence.push("السعر أسفل متوسط الاتجاه المرجعي");
    }

    if (market.bearishSweep) {
      evidence.push("سحب سيولة صاعدة ثم رفض المستوى");
    }

    if (market.bearishBreak) {
      evidence.push("كسر بنية سعرية هابطة");
    }

    if (market.bearishPullback) {
      evidence.push("رفض سعري من منطقة المتوسطات");
    }

    if (market.bearishMomentum) {
      evidence.push("زخم شمعة هابطة مؤكد");
    }
  }

  if (decision === "WAIT") {
    if (market.volatilityTooLow) {
      evidence.push("التذبذب منخفض ولا يوفر حركة كافية");
    }

    if (market.volatilityTooHigh) {
      evidence.push("التذبذب مرتفع بشكل غير مناسب للدخول الحذر");
    }

    if (
      !market.bullishTrend &&
      !market.bearishTrend
    ) {
      evidence.push("الاتجاه غير واضح أو المتوسطات متداخلة");
    }

    if (
      !market.bullishSweep &&
      !market.bearishSweep &&
      !market.bullishBreak &&
      !market.bearishBreak
    ) {
      evidence.push("لا يوجد تأكيد كافٍ من السيولة أو كسر البنية");
    }
  }

  return evidence;
}

//+------------------------------------------------------------------+
//| FALLBACK EXPLANATION                                             |
//+------------------------------------------------------------------+

function fallbackRationale(decision) {
  if (decision === "BUY") {
    return "توافقت شروط الاتجاه والزخم والبنية السعرية والسيولة بدرجة كافية لإصدار إشارة شراء. راقب التنفيذ يدوياً ولا تطارد السعر إذا ابتعد عن منطقة الدخول.";
  }

  if (decision === "SELL") {
    return "توافقت شروط الاتجاه والزخم والبنية السعرية والسيولة بدرجة كافية لإصدار إشارة بيع. راقب التنفيذ يدوياً ولا تطارد السعر إذا ابتعد عن منطقة الدخول.";
  }

  return "لم تجتمع شروط الدخول الصارمة على فريم الدقيقة. الانتظار أفضل من الدخول في حركة غير واضحة أو تذبذب غير مناسب.";
}

function fallbackRisks(market, decision) {
  const risks = [];

  if (market.adx < 16) {
    risks.push(
      "قوة الاتجاه محدودة وقد تحدث حركة عرضية."
    );
  }

  if (market.rsi >= 70) {
    risks.push(
      "RSI مرتفع؛ احتمال امتداد الحركة أو حدوث تصحيح."
    );
  } else if (market.rsi <= 30) {
    risks.push(
      "RSI منخفض؛ احتمال ارتداد أو تصحيح صاعد."
    );
  }

  if (market.volatilityTooHigh) {
    risks.push(
      "التذبذب الحالي مرتفع وقد يوسع الحركة العكسية."
    );
  }

  if (market.volatilityTooLow) {
    risks.push(
      "التذبذب الحالي منخفض وقد يتأخر وصول السعر إلى الأهداف."
    );
  }

  if (decision !== "WAIT") {
    risks.push(
      "السبريد والانزلاق السعري غير متاحين ضمن بيانات الشموع؛ تحقق منهما في MT5 قبل التنفيذ."
    );
  }

  if (!risks.length) {
    risks.push(
      "قد تتغير ظروف السوق بسرعة على فريم الدقيقة."
    );

    risks.push(
      "الأهداف والوقف مستويات تحليلية وليست ضماناً لوصول السعر إليها."
    );
  }

  return risks.slice(0, 4);
}

//+------------------------------------------------------------------+
//| GEMINI REVIEW                                                    |
//+------------------------------------------------------------------+

function extractGeminiText(data) {
  if (typeof data?.output_text === "string") {
    return data.output_text;
  }

  const steps = Array.isArray(data?.steps)
    ? data.steps
    : [];

  return steps
    .filter(step => step.type === "model_output")
    .flatMap(step =>
      Array.isArray(step.content) ? step.content : []
    )
    .filter(
      item =>
        item.type === "text" &&
        typeof item.text === "string"
    )
    .map(item => item.text)
    .join("\n")
    .trim();
}

function parseJsonText(text) {
  if (!text) return null;

  const cleaned = text
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const first = cleaned.indexOf("{");
    const last = cleaned.lastIndexOf("}");

    if (first < 0 || last <= first) {
      return null;
    }

    try {
      return JSON.parse(
        cleaned.slice(first, last + 1)
      );
    } catch {
      return null;
    }
  }
}

async function getGeminiReview(
  technical,
  market,
  decision
) {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) return null;

  const model =
    process.env.GEMINI_MODEL || MODEL_DEFAULT;

  const prompt = {
    task:
      "راجع نتيجة محرك التحليل الفني لذهب XAU/USD على فريم M1. لا تصدر قرار تداول جديداً ولا تغير القرار الفني. مهمتك فقط كتابة rationale مختصر بالعربية و risks واقعية.",

    technicalDecision: decision,

    technicalConfidence: technical.confidence,

    scores: {
      buy: technical.buyScore,
      sell: technical.sellScore,
      difference: technical.scoreDifference,
    },

    indicators: {
      rsi: Number(market.rsi.toFixed(2)),
      adx: Number(market.adx.toFixed(2)),
      atr: Number(market.atr.toFixed(4)),

      ema9: Number(market.ema9.toFixed(4)),
      ema21: Number(market.ema21.toFixed(4)),
      ema50: Number(market.ema50.toFixed(4)),

      ema200: market.ema200 === null
        ? null
        : Number(market.ema200.toFixed(4)),
    },

    rules: [
      "لا تغير technicalDecision مطلقاً.",
      "لا تخترع أسعاراً أو أهدافاً أو مستويات.",
      "لا تدّعِ أن confidence هو احتمال نجاح إحصائي.",
      "إذا كانت البيانات غير كافية، اذكر ذلك.",
      "أعد JSON فقط بالشكل: {\"rationale\":\"...\",\"risks\":[\"...\",\"...\"]}",
      "اجعل rationale قصيراً ومباشراً.",
    ],
  };

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    GEMINI_TIMEOUT_MS
  );

  try {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/interactions",
      {
        method: "POST",

        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },

        body: JSON.stringify({
          model,
          input: JSON.stringify(prompt),
          store: false,
        }),

        signal: controller.signal,
      }
    );

    if (!response.ok) return null;

    const data = await response.json();

    const text = extractGeminiText(data);
    const parsed = parseJsonText(text);

    if (!parsed || typeof parsed !== "object") {
      return null;
    }

    const rationale =
      typeof parsed.rationale === "string"
        ? parsed.rationale.trim().slice(0, 700)
        : null;

    const risks = Array.isArray(parsed.risks)
      ? parsed.risks
          .filter(item => typeof item === "string")
          .map(item => item.trim().slice(0, 220))
          .filter(Boolean)
          .slice(0, 4)
      : [];

    return {
      rationale: rationale || null,
      risks,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

//+------------------------------------------------------------------+
//| MAIN API HANDLER                                                 |
//+------------------------------------------------------------------+

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");

    return json(res, 405, {
      error: "Method not allowed",
    });
  }

  try {
    const body = req.body || {};

    const interval = String(
      body.interval || "1min"
    ).toLowerCase();

    const mode = String(
      body.mode || "SCALPING"
    ).toUpperCase();

    const symbol = String(
      body.symbol || "XAU/USD"
    );

    if (
      interval !== "1min" &&
      interval !== "1m"
    ) {
      return json(res, 400, {
        error:
          "Unsupported interval. This engine supports M1 only.",
      });
    }

    if (mode !== "SCALPING") {
      return json(res, 400, {
        error:
          "This engine supports SCALPING mode only.",
      });
    }

    if (!Array.isArray(body.candles)) {
      return json(res, 400, {
        error: "Candles must be an array.",
      });
    }

    const candles = body.candles
      .map(normalizeCandle)
      .filter(Boolean)
      .slice(-250);

    // Corrected minimum: 100 valid candles.
    if (candles.length < 100) {
      return json(res, 400, {
        error:
          "Insufficient completed M1 candles. At least 100 valid candles are required.",
        received: candles.length,
      });
    }

    // Sort candles chronologically when timestamps are available.
    candles.sort((a, b) => {
      const ta = Date.parse(a.time);
      const tb = Date.parse(b.time);

      if (
        Number.isFinite(ta) &&
        Number.isFinite(tb)
      ) {
        return ta - tb;
      }

      return 0;
    });

    const market = analyzeMarket(candles);

    if (
      !market.last ||
      !Number.isFinite(market.atr) ||
      market.atr <= 0 ||
      !Number.isFinite(market.ema50)
    ) {
      return json(res, 422, {
        error:
          "Unable to calculate reliable M1 indicators.",
      });
    }

    const technical = chooseDecision(market);

    let decision = technical.decision;
    let confidence = technical.confidence;

    let plan = calculatePlan(
      candles,
      market,
      decision,
      confidence
    );

    // Never force a trade when the stop/target structure is unsuitable.
    if (decision !== "WAIT" && !plan) {
      decision = "WAIT";
      confidence = Math.min(confidence, 69);
    }

    const directionEvidence = buildTechnicalEvidence(
      market,
      decision
    );

    const gemini = await getGeminiReview(
      technical,
      market,
      decision
    );

    const rationale =
      gemini?.rationale ||
      fallbackRationale(decision);

    const risks = [
      ...new Set([
        ...fallbackRisks(market, decision),
        ...(gemini?.risks || []),
      ]),
    ].slice(0, 5);

    const metrics = {
      rsi: Number(market.rsi.toFixed(2)),

      ema9: roundPrice(market.ema9, 4),
      ema21: roundPrice(market.ema21, 4),
      ema50: roundPrice(market.ema50, 4),

      ema200: market.ema200 === null
        ? null
        : roundPrice(market.ema200, 4),

      atr: roundPrice(market.atr, 4),

      adx: Number(market.adx.toFixed(2)),

      volatilityRatio: Number(
        market.volatilityRatio.toFixed(2)
      ),
    };

    return json(res, 200, {
      symbol,

      mode: "SCALPING",
      interval: "1min",

      decision,
      confidence,

      rationale,
      risks,
      directionEvidence,

      decisionReason: decision === "WAIT"
        ? "لم تستوفِ الحركة جميع شروط الدخول المطلوبة، أو أن مسافة الوقف والسيولة لا تناسب السكالبينج."
        : "اجتازت الإشارة شروط الاتجاه والبنية والزخم والتذبذب، كما اجتازت خطة الوقف والأهداف فلاتر المسافة والسيولة.",

      technicalScore: {
        buy: technical.buyScore,
        sell: technical.sellScore,
        difference: technical.scoreDifference,
        components: technical.scoreComponents,
      },

      metrics,

      plan,

      generatedAt: new Date().toISOString(),

      disclaimer:
        "تحليل فني آلي وليس ضماناً للربح. درجة الثقة تقييم فني وليست احتمال نجاح إحصائياً. اللوت إرشادي وغير محسوب من رصيد الحساب أو مواصفات عقد الوسيط. لا يوجد تنفيذ آلي؛ جميع أوامر الدخول والخروج وتأمين الصفقة يدوية.",
    });
  } catch (error) {
    console.error("APEX analyze error:", error);

    return json(res, 500, {
      error: "Analysis failed. Please try again.",

      details:
        process.env.NODE_ENV === "development"
          ? String(error?.message || error)
          : undefined,
    });
  }
}
