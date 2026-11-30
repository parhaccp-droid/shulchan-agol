/* טעינת המודולים של שולחן עגול. כל מודול: mod_<key>.js (+ mod_<key>.css אם יש), וקורא ל-registerModule.
   קובץ שעוד לא קיים – מדלגים בשקט. הרשימה כאן בלבד (לא לגעת ב-index.html כדי להוסיף מודול). */
"use strict";
(function () {
  const KEYS = ["friend", "receiving", "recipes", "production", "inventory", "safety", "profit", "team", "catalog"];
  for (const k of KEYS) {
    const s = document.createElement("script");
    s.src = `mod_${k}.js?v=${Date.now() >> 22}`;
    s.onload = () => {
      const l = document.createElement("link");
      l.rel = "stylesheet"; l.href = `mod_${k}.css?v=${Date.now() >> 22}`; l.onerror = () => l.remove();
      document.head.appendChild(l);
    };
    s.onerror = () => s.remove();
    document.body.appendChild(s);
  }
})();
