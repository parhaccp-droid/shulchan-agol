/* טעינת המודולים של שולחן עגול. כל מודול: mod_<key>.js (+ mod_<key>.css אם יש), וקורא ל-registerModule.
   קובץ שעוד לא קיים – מדלגים בשקט. הרשימה כאן בלבד (לא לגעת ב-index.html כדי להוסיף מודול).
   הגרסה נקראת מ-version.json בלי מטמון, כך שעדכון מגיע לטלפון מיד (ולא אחרי שעה). */
"use strict";
(async function () {
  const KEYS = ["friend", "receiving", "recipes", "production", "inventory", "safety", "profit", "team", "catalog", "events", "msg", "carton", "cooling"];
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
})();
