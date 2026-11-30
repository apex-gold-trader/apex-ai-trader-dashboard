import {
  useEffect,
  useMemo,
  useState
} from "react";

const fmt = (n) =>
  Number.isFinite(Number(n))
    ? Number(n).toFixed(2)
    : "—";

const STORE = "apex_signal_history_v1";

export default function App() {
  const [mode, setMode] = useState("MAIN");

  const [interval, setSelectedInterval] = useState("15min");

  const [market, setMarket] = useState(null);

  const [signal, setSignal] = useState(null);

  const [history, setHistory] = useState(() => {
    try {
      return JSON.parse(
        localStorage.getItem(STORE) || "[]"
      );
    } catch {
      return [];
    }
  });

  const [loadingMarket, setLoadingMarket] =
    useState(false);

  const [analyzing, setAnalyzing] =
    useState(false);

  const [error, setError] = useState("");

  const [lastUpdated, setLastUpdated] =
    useState(null);

  const selectedInterval =
    mode === "SCALPING"
      ? "1min"
      : interval;


  // جلب بيانات السوق
  async function loadMarket(showSpinner = false) {
    if (showSpinner) {
      setLoadingMarket(true);
    }

    try {
      const response = await fetch(
        `/api/market?interval=${encodeURIComponent(selectedInterval)}`
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || "Market request failed"
        );
      }

      setMarket(data);
      setLastUpdated(new Date());
      setError("");

    } catch (e) {
      setError(e.message);

    } finally {
      if (showSpinner) {
        setLoadingMarket(false);
      }
    }
  }


  useEffect(() => {
    loadMarket(true);
  }, [selectedInterval]);


  // تحديث بيانات السوق كل 15 ثانية
  useEffect(() => {
    const id = window.setInterval(() => {
      loadMarket(false);
    }, 15000);

    return () => window.clearInterval(id);
  }, [selectedInterval]);


  // حفظ السجل
  useEffect(() => {
    localStorage.setItem(
      STORE,
      JSON.stringify(history.slice(0, 100))
    );
  }, [history]);


  // بدء التحليل
  async function analyze() {
    if (!market) return;

    setAnalyzing(true);
    setError("");
    setSignal(null);

    try {
      const response = await fetch(
        "/api/analyze",
        {
          method: "POST",

          headers: {
            "Content-Type": "application/json"
          },

          body: JSON.stringify({
            candles: market.candles,
            metrics: market.metrics,
            mode,
            interval: selectedInterval,
            symbol: market.symbol
          })
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || "Analysis failed"
        );
      }

      setSignal(data);

      if (
        data.decision === "BUY" ||
        data.decision === "SELL"
      ) {
        setHistory(prev => [
          {
            ...data,
            id: `${Date.now()}`,
            status: "OPEN"
          },
          ...prev
        ].slice(0, 100));
      }

    } catch (e) {
      setError(e.message);

    } finally {
      setAnalyzing(false);
    }
  }


  // تحديث نتيجة الإشارة يدوياً
  function markResult(id, status) {
    setHistory(prev =>
      prev.map(item =>
        item.id === id
          ? { ...item, status }
          : item
      )
    );
  }


  const stats = useMemo(() => {
    const closed = history.filter(x =>
      x.status === "WIN" ||
      x.status === "LOSS"
    );

    const wins = closed.filter(
      x => x.status === "WIN"
    ).length;

    return {
      total: history.length,
      closed: closed.length,
      winRate: closed.length
        ? Math.round(wins / closed.length * 100)
        : 0
    };
  }, [history]);


  return (
    <main className="app-shell">

      <header className="topbar">

        <div className="brand">

          <div className="brand-mark">
            A
          </div>

          <div>
            <strong>
              APEX <span>AI TRADER</span>
            </strong>

            <small>
              INTELLIGENT MARKET ANALYSIS
            </small>
          </div>

        </div>

        <div className="live-pill">

          <i />

          MARKET FEED

          {market
            ? "CONNECTED"
            : "CONNECTING"}

        </div>

      </header>


      <section className="hero">

        <div>

          <p className="eyebrow">
            GOLD • XAU/USD
          </p>

          <h1>
            لوحة تحليل السوق الذكية
          </h1>

          <p className="muted">
            تحليل فني مدعوم بالذكاء الاصطناعي وإدارة مخاطر ديناميكية.
          </p>

        </div>

        <div className="price-box">

          <small>
            آخر سعر متاح من مزود البيانات
          </small>

          <strong>
            {fmt(market?.metrics?.price)}
          </strong>

          <span>

            {market?.symbol || "XAU/USD"}

            <b className={
              market?.metrics?.change >= 0
                ? "positive"
                : "negative"
            }>

              {market
                ? `${market.metrics.change >= 0 ? "+" : ""}${fmt(market.metrics.change)}`
                : ""}

            </b>

          </span>

        </div>

      </section>


      {error && (
        <div className="error-banner">
          ⚠ {error}
        </div>
      )}


      <section className="metrics-grid">

        <Metric
          label="RSI (14)"
          value={fmt(market?.metrics?.rsi14)}
        />

        <Metric
          label="EMA 9"
          value={fmt(market?.metrics?.ema9)}
        />

        <Metric
          label="EMA 21"
          value={fmt(market?.metrics?.ema21)}
        />

        <Metric
          label="EMA 50"
          value={fmt(market?.metrics?.ema50)}
        />

        <Metric
          label="ATR (14)"
          value={fmt(market?.metrics?.atr14)}
        />

      </section>


      <section className="workspace">

        <div className="panel controls-panel">

          <div className="panel-heading">

            <div>

              <p className="eyebrow">
                ANALYSIS ENGINE
              </p>

              <h2>
                إعداد التحليل
              </h2>

            </div>

            <span className="tag">
              AI POWERED
            </span>

          </div>


          <div className="mode-switch">

            <button
              className={
                mode === "MAIN"
                  ? "active"
                  : ""
              }
              onClick={() => setMode("MAIN")}
            >
              التحليل الرئيسي
            </button>

            <button
              className={
                mode === "SCALPING"
                  ? "active"
                  : ""
              }
              onClick={() => setMode("SCALPING")}
            >
              سكالبينج M1
            </button>

          </div>


          {mode === "MAIN" && (

            <label className="field-label">

              الإطار الزمني

              <select
                value={interval}
                onChange={e =>
                  setSelectedInterval(e.target.value)
                }
              >

                <option value="15min">
                  15 دقيقة
                </option>

                <option value="30min">
                  30 دقيقة
                </option>

                <option value="1h">
                  ساعة
                </option>

                <option value="4h">
                  4 ساعات
                </option>

              </select>

            </label>

          )}


          {mode === "SCALPING" && (

            <div className="fixed-interval">

              الإطار الزمني:

              <b>
                M1 — دقيقة واحدة
              </b>

            </div>

          )}


          <div className="feed-row">

            <span>
              حالة بيانات السوق
            </span>

            <b className={
              market
                ? "positive"
                : "negative"
            }>
              {market
                ? "متصل"
                : "غير متصل"}
            </b>

          </div>


          <div className="feed-row">

            <span>
              آخر تحديث
            </span>

            <b>
              {lastUpdated
                ? lastUpdated.toLocaleTimeString("ar")
                : "—"}
            </b>

          </div>


          <button
            className="primary-btn"
            disabled={!market || analyzing}
            onClick={analyze}
          >

            {analyzing
              ? <>
                  <span className="spinner" />
                  جارٍ التحليل...
                </>
              : "✦ ابدأ التحليل الذكي"
            }

          </button>


          <button
            className="secondary-btn"
            onClick={() => loadMarket(true)}
            disabled={loadingMarket}
          >

            {loadingMarket
              ? "جارٍ تحديث السوق..."
              : "تحديث بيانات السوق"}

          </button>


          <p className="hint">
            يتم تحديث البيانات تلقائياً كل 15 ثانية.
            سرعة التحديث الفعلية تعتمد على مزود البيانات وحدود خطته.
          </p>

        </div>


        <div className="panel result-panel">

          <div className="panel-heading">

            <div>

              <p className="eyebrow">
                LATEST SIGNAL
              </p>

              <h2>
                نتيجة التحليل
              </h2>

            </div>

            <span className="tag">
              LIVE ANALYSIS
            </span>

          </div>


          {!signal ? (

            <div className="empty-state">

              <div className="empty-icon">
                ⌁
              </div>

              <h3>
                لا توجد نتيجة تحليل بعد
              </h3>

              <p>
                اختر وضع التحليل ثم اضغط على زر ابدأ التحليل الذكي.
              </p>

            </div>

          ) : (

            <div className="signal-result">

              <div className="signal-top">

                <span className={
                  `decision ${signal.decision.toLowerCase()}`
                }>
                  {signal.decision}
                </span>

                <div>

                  <small>
                    درجة الثقة التقديرية
                  </small>

                  <strong>
                    {signal.confidence}%
                  </strong>

                </div>

              </div>


              <p className="rationale">
                {signal.rationale}
              </p>


              {signal.plan && (

                <>

                  <div className="levels-grid">

                    <Level
                      label="ENTRY"
                      value={signal.plan.entry}
                    />

                    <Level
                      label="STOP LOSS"
                      value={signal.plan.stopLoss}
                    />

                    {signal.plan.takeProfits.map(tp => (

                      <Level
                        key={tp.name}
                        label={tp.name}
                        value={tp.price}
                      />

                    ))}

                  </div>


                  <div className="levels-grid">

                    <Level
                      label="BREAKEVEN TRIGGER"
                      value={signal.plan.breakeven?.triggerPrice}
                    />

                    <Level
                      label="MOVE SL TO"
                      value={signal.plan.breakeven?.moveStopTo}
                    />

                  </div>


                  <div className="risk-note">

                    <b>
                      تأمين الصفقة يدوياً:
                    </b>

                    <p>
                      {signal.plan.breakeven?.instruction}
                    </p>

                  </div>


                  <div className="risk-note">

                    <b>
                      حجم اللوت الإرشادي:
                    </b>

                    <p>
                      التصنيف:{" "}
                      {signal.plan.lotGuidance?.tier || "—"}
                    </p>

                    <p>
                      معامل الحجم:{" "}
                      {signal.plan.lotGuidance?.multiplier ?? "—"}
                      ×
                    </p>

                    <small>
                      {signal.plan.lotGuidance?.note}
                    </small>

                  </div>


                  <div className="risk-note">

                    <b>
                      حالة التذبذب:
                    </b>

                    <p>
                      {signal.plan.marketRisk?.volatility || "—"}
                    </p>

                    <p>
                      ATR:{" "}
                      {fmt(signal.plan.marketRisk?.atr)}
                    </p>

                    <p>
                      مرجع ATR:{" "}
                      {fmt(signal.plan.marketRisk?.referenceATR)}
                    </p>

                  </div>


                  <div className="risk-note">

                    <b>
                      مرجع السيولة:
                    </b>

                    <p>
                      {fmt(signal.plan.liquidityReference)}
                    </p>

                  </div>

                </>

              )}


              <div className="risk-note">

                <b>
                  مخاطر:
                </b>

                <p>
                  {signal.risks}
                </p>

              </div>


              {signal.directionEvidence && (

                <div className="risk-note">

                  <b>
                    أسباب الاتجاه:
                  </b>

                  <p>
                    {signal.directionEvidence}
                  </p>

                </div>

              )}


              <small className="disclaimer">
                {signal.disclaimer}
              </small>

            </div>

          )}

        </div>

      </section>


      <section className="panel history-panel">

        <div className="panel-heading">

          <div>

            <p className="eyebrow">
              TRACK RECORD
            </p>

            <h2>
              سجل الإشارات والأداء
            </h2>

          </div>

          <div className="stats">

            <span>
              الإشارات <b>{stats.total}</b>
            </span>

            <span>
              المغلقة <b>{stats.closed}</b>
            </span>

            <span>
              نسبة الفوز <b>{stats.winRate}%</b>
            </span>

          </div>

        </div>


        <div className="table-wrap">

          <table>

            <thead>

              <tr>

                <th>الوقت</th>
                <th>النظام</th>
                <th>الإشارة</th>
                <th>الثقة</th>
                <th>الدخول</th>
                <th>وقف الخسارة</th>
                <th>TP1</th>
                <th>الحالة</th>
                <th>تحديث النتيجة</th>

              </tr>

            </thead>


            <tbody>

              {history.length === 0 ? (

                <tr>

                  <td
                    colSpan="9"
                    className="no-data"
                  >
                    لا توجد إشارات محفوظة حتى الآن.
                  </td>

                </tr>

              ) : (

                history.map(item => (

                  <tr key={item.id}>

                    <td>
                      {new Date(
                        item.generatedAt
                      ).toLocaleString("ar")}
                    </td>

                    <td>
                      {item.mode}
                    </td>

                    <td>

                      <b className={
                        item.decision === "BUY"
                          ? "positive"
                          : "negative"
                      }>
                        {item.decision}
                      </b>

                    </td>

                    <td>
                      {item.confidence}%
                    </td>

                    <td>
                      {fmt(item.plan?.entry)}
                    </td>

                    <td>
                      {fmt(item.plan?.stopLoss)}
                    </td>

                    <td>
                      {fmt(
                        item.plan?.takeProfits?.[0]?.price
                      )}
                    </td>

                    <td>

                      <span className="status">
                        {item.status}
                      </span>

                    </td>

                    <td>

                      {item.status === "OPEN" ? (

                        <>

                          <button
                            className="mini win"
                            onClick={() =>
                              markResult(item.id, "WIN")
                            }
                          >
                            ربح
                          </button>

                          <button
                            className="mini loss"
                            onClick={() =>
                              markResult(item.id, "LOSS")
                            }
                          >
                            خسارة
                          </button>

                        </>

                      ) : "—"}

                    </td>

                  </tr>

                ))

              )}

            </tbody>

          </table>

        </div>


        <p className="hint">
          السجل محفوظ محلياً في هذا المتصفح.
          تحديث WIN/LOSS يدوي للتوثيق فقط.
        </p>

      </section>


      <footer>

        APEX AI TRADER

        <span> • </span>

        أداة تحليل وتوصيات فقط؛ لا تنفذ الصفقات تلقائياً ولا تضمن الربح.

      </footer>

    </main>
  );
}


// بطاقة المؤشر
function Metric({ label, value }) {
  return (
    <div className="metric-card">

      <span>
        {label}
      </span>

      <strong>
        {value}
      </strong>

    </div>
  );
}


// بطاقة مستويات الصفقة
function Level({ label, value }) {
  return (
    <div className="level">

      <span>
        {label}
      </span>

      <b>
        {fmt(value)}
      </b>

    </div>
  );
    }
