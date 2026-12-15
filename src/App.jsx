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
  const mode = "SCALPING";
  const selectedInterval = "1min";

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


  // جلب بيانات السوق - M1 فقط
  async function loadMarket(showSpinner = false) {
    if (showSpinner) {
      setLoadingMarket(true);
    }

    try {
      const response = await fetch(
        `/api/market?interval=1min`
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


  // تحميل بيانات السوق عند فتح الموقع
  useEffect(() => {
    loadMarket(true);
  }, []);


  // تحديث بيانات السوق كل 15 ثانية
  useEffect(() => {
    const id = window.setInterval(() => {
      loadMarket(false);
    }, 15000);

    return () => window.clearInterval(id);
  }, []);


  // حفظ السجل
  useEffect(() => {
    localStorage.setItem(
      STORE,
      JSON.stringify(history.slice(0, 100))
    );
  }, [history]);


  // بدء تحليل السكالبينج M1
  async function analyze() {
    if (!market || analyzing) return;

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
            mode: "SCALPING",
            interval: "1min",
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
            mode: "SCALPING",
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


  // إحصائيات سجل الإشارات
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


  // توافق مع أسماء الحقول الجديدة والقديمة
  const plan = signal?.plan;

  const breakevenTrigger =
    plan?.breakeven?.triggerPrice;

  const breakevenStop =
    plan?.breakeven?.stopPrice ??
    plan?.breakeven?.moveStopTo;

  const breakevenInstruction =
    plan?.breakeven?.instruction ||
    "عند وصول السعر إلى سعر التأمين، قم يدوياً بنقل وقف الخسارة إلى سعر الدخول.";

  const lotTier =
    plan?.lot?.tier ||
    plan?.lotGuidance?.tier ||
    "—";

  const lotLabel =
    plan?.lot?.label ||
    plan?.lotSize ||
    "تصنيف إرشادي فقط";

  const lotReason =
    plan?.lot?.reason ||
    plan?.lotGuidance?.note ||
    "لا يمثل هذا التصنيف حجماً رقمياً مضموناً أو آمناً.";

  const takeProfits =
    Array.isArray(plan?.takeProfits)
      ? plan.takeProfits
      : [];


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
            نظام سكالبينج ذكي ومتخصص لتحليل الذهب على فريم الدقيقة M1.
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
                SCALPING ENGINE
              </p>

              <h2>
                إعداد التحليل
              </h2>

            </div>

            <span className="tag">
              AI POWERED
            </span>

          </div>


          <div className="fixed-interval">

            نظام التداول:

            <b>
              SCALPING M1 — دقيقة واحدة
            </b>

          </div>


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
              M1 LIVE ANALYSIS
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
                اضغط على زر ابدأ التحليل الذكي للحصول على توصية سكالبينج M1.
              </p>

            </div>

          ) : (

            <div className="signal-result">

              <div className="signal-top">

                <span className={
                  `decision ${(signal.decision || "WAIT").toLowerCase()}`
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


              {plan && (

                <>

                  <div className="levels-grid">

                    <Level
                      label="ENTRY"
                      value={plan.entry}
                    />

                    <Level
                      label="STOP LOSS"
                      value={plan.stopLoss}
                    />

                    {takeProfits.map(tp => (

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
                      value={breakevenTrigger}
                    />

                    <Level
                      label="MOVE SL TO"
                      value={breakevenStop}
                    />

                  </div>


                  <div className="risk-note">

                    <b>
                      تأمين الصفقة يدوياً:
                    </b>

                    <p>
                      {breakevenInstruction}
                    </p>

                    <small>
                      سعر التأمين هو مستوى تنبيه فقط؛ لا يتم تحريك وقف الخسارة تلقائياً.
                    </small>

                  </div>


                  <div className="risk-note">

                    <b>
                      حجم اللوت الإرشادي:
                    </b>

                    <p>
                      تصنيف الحجم:{" "}
                      {lotTier}
                    </p>

                    <p>
                      التوصية:{" "}
                      {lotLabel}
                    </p>

                    <small>
                      {lotReason}
                    </small>

                    <small>
                      لا يُعرض رقم لوت فعلي لأن الثقة وحدها لا تحدد حجم مخاطرة آمن.
                    </small>

                  </div>


                  <div className="risk-note">

                    <b>
                      حالة التذبذب:
                    </b>

                    <p>
                      {plan.marketRisk?.volatility || "—"}
                    </p>

                    <p>
                      ATR:{" "}
                      {fmt(plan.marketRisk?.atr)}
                    </p>

                    <p>
                      مرجع ATR:{" "}
                      {fmt(plan.marketRisk?.referenceATR)}
                    </p>

                  </div>


                  <div className="risk-note">

                    <b>
                      مرجع السيولة:
                    </b>

                    <p>
                      {fmt(plan.liquidityReference)}
                    </p>

                    {plan.liquidity && (

                      <>
                        <p>
                          أعلى نطاق:{" "}
                          {fmt(plan.liquidity.swingHigh)}
                        </p>

                        <p>
                          أدنى نطاق:{" "}
                          {fmt(plan.liquidity.swingLow)}
                        </p>
                      </>

                    )}

                  </div>

                </>

              )}


              <div className="risk-note">

                <b>
                  مخاطر:
                </b>

                <p>
                  {signal.risks || "—"}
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


              {signal.decisionReason && (

                <div className="risk-note">

                  <b>
                    سبب القرار:
                  </b>

                  <p>
                    {signal.decisionReason}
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
                      {item.generatedAt
                        ? new Date(
                            item.generatedAt
                          ).toLocaleString("ar")
                        : "—"}
                    </td>

                    <td>
                      {item.mode === "SCALPING"
                        ? "سكالبينج M1"
                        : "سجل سابق"}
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
          السجلات السابقة محفوظة ولا يتم حذفها.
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
