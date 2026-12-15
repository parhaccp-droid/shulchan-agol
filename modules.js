/* טעינת המודולים של שולחן עגול. כל מודול: mod_<key>.js (+ mod_<key>.css אם יש), וקורא ל-registerModule.
   קובץ שעוד לא קיים – מדלגים בשקט. הרשימה כאן בלבד (לא לגעת ב-index.html כדי להוסיף מודול).
   הגרסה נקראת מ-version.json בלי מטמון, כך שעדכון מגיע לטלפון מיד (ולא אחרי שעה). */
"use strict";
(async function () {
  const KEYS = ["friend", "receiving", "recipes", "production", "inventory", "safety", "profit", "team", "catalog", "events", "msg", "carton", "cooling", "scalevid", "labels", "devreq", "siteorders"];
  let v = String(Date.now() >> 22);
  try { const j = await (await fetch("version.json", { cache: "no-store" })).json(); if (j && j.v) v = String(j.v); } catch (_) {}
  window.SA_VERSION = v;
  for (const k of KEYS) {
    const s = document.createElement("script");
    s.src = `mod_${k}.js?v=${encodeURIComponent(v)}`;
    s.onload = () => {
      const l = document.createElement("link");
      l.rel = "stylesheet"; l.href = `mod_${k}.css?v=${encodeURIComponent(v)}`; l.onerror = () => l.remove();
      document.head.appendChild(l);
    };
    s.onerror = () => s.remove();
    document.body.appendChild(s);
  }

  /* "יש עדכון" (אפי 06/12): אפליקציה שנשארה פתוחה ברקע ימים שלמים רצה על קוד ישן (כרטיס 702336 בלי תמונת התג).
     כשחוזרים לאפליקציה / כל 5 דקות – בודקים את version.json; גרסה אחרת → פס ענבר "לחיצה לרענון".
     לא מרעננים לבד – אולי באמצע טופס או קבלה; המשתמש מחליט מתי. */
  let lastCheck = 0, shown = false;
  async function checkUpdate(force) {
    if (shown || (!force && Date.now() - lastCheck < 60000)) return;
    lastCheck = Date.now();
    let nv = "";
    try { const j = await (await fetch("version.json", { cache: "no-store" })).json(); nv = j && j.v ? String(j.v) : ""; } catch (_) { return; }
    if (!nv || nv === v) return;
    shown = true;
    const st = document.createElement("style");
    st.textContent = `#saUpd{position:fixed;inset-inline:0;bottom:calc(70px + env(safe-area-inset-bottom));z-index:50;display:flex;justify-content:center;padding:0 16px;pointer-events:none}
#saUpd button{pointer-events:auto;width:min(520px,100%);min-height:52px;border:1.5px solid var(--ink,#111);border-radius:var(--r,2px);background:var(--amber,#e8a317);color:var(--amber-ink,#111);font:600 16px/1.3 var(--f-b,inherit);cursor:pointer;padding:10px 16px}
#saUpd small{display:block;font-weight:400;font-size:13px}`;
    document.head.appendChild(st);
    const d = document.createElement("div");
    d.id = "saUpd"; d.setAttribute("role", "status");
    d.innerHTML = `<button type="button">יש גרסה חדשה של האפליקציה – לחיצה לרענון<small>באמצע טופס? אפשר לסיים קודם ולרענן אחר כך</small></button>`;
    d.querySelector("button").onclick = () => location.reload();
    document.body.appendChild(d);
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkUpdate(); });
  window.addEventListener("focus", () => checkUpdate());
  window.addEventListener("online", () => checkUpdate(true));
  setInterval(() => { if (document.visibilityState === "visible") checkUpdate(true); }, 300000);
  window.SA_CHECK_UPDATE = checkUpdate;              // לבדיקות

  /* מסך דלוק (אפי 07/12): בטלפון ובמסופון המסך נכבה באמצע ייצור.
     כל עוד האפליקציה פתוחה ומשתמשים בה – המסך לא נכבה (Screen Wake Lock).
     30 דקות בלי שום מגע → משחררים, והמסך נכבה כרגיל (שלא תתרוקן סוללה במכשיר שנשכח פתוח); מגע מחזיר.
     הדפדפן משחרר כשהאפליקציה ברקע – בחזרה מבקשים שוב. דפדפן בלי תמיכה – מדלגים בשקט.
     מסכים שמחזיקים נעילה משלהם (למשל ייצור) לא מושפעים – לכל בקשה נעילה נפרדת. */
  const AWAKE_IDLE_MS = 30 * 60 * 1000;
  let lock = null, asking = false, lastTouch = Date.now();
  const awakeWanted = () => document.visibilityState === "visible" && Date.now() - lastTouch < AWAKE_IDLE_MS;
  async function holdAwake() {
    if (!("wakeLock" in navigator) || lock || asking || !awakeWanted()) return;
    asking = true;
    try {
      lock = await navigator.wakeLock.request("screen");
      lock.addEventListener("release", () => { lock = null; });
    } catch (_) { lock = null; }                     // אין הרשאה / סוללה חלשה – לא שוברים כלום
    asking = false;
  }
  function dropAwake() { const l = lock; lock = null; if (l) l.release().catch(() => {}); }
  function touched() { lastTouch = Date.now(); if (!lock) holdAwake(); }
  ["pointerdown", "keydown", "touchstart"].forEach(e => addEventListener(e, touched, { passive: true, capture: true }));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { lastTouch = Date.now(); holdAwake(); } });
  setInterval(() => { if (lock && !awakeWanted()) dropAwake(); }, 60000);
  holdAwake();
  window.SA_AWAKE = { state: () => ({ supported: "wakeLock" in navigator, held: !!lock, idleMin: Math.round((Date.now() - lastTouch) / 60000) }) };   // לבדיקות
})();
