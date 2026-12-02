/* שולחן עגול – תיבת חיפוש שנפתחת כלפי מטה (combobox) לכל האפליקציה. אפי 02/12: "תיבות חיפוש נפתחות כלפי מטה".
   שימוש:
     UISearch.combo(input, {
       source: [...] | (q) => [...] | async (q) => [...],   // מחרוזות, או {label, sub?, value?, data?}
       onPick: item => {},          // אחרי בחירה (התיבה כבר מקבלת את value/label, ונשלחים input+change)
       max: 50,                     // כמה תוצאות לכל היותר
       minChars: 0,                 // מאיזה אורך להתחיל להציע (0 = גם בתיבה ריקה, בפוקוס)
       match: (item, q) => bool,    // ברירת מחדל: מכיל בשם/בשורה המשנית, מספר – מתחיל ב-
       filtered: false,             // true = source(q) כבר מסנן (למשל חיפוש בשרת) – לא לסנן שוב
       keepText: false,             // true = לא לשים את הבחירה בתיבה (למשל חיפוש שמנווט למסך אחר)
       empty: "לא נמצא",            // טקסט כשאין תוצאות (null = לסגור)
       minWidth: 260,               // רוחב מינימלי לרשימה (תיבה צרה בטבלה) – יוצאת מהתא, לא נחתכת בקצה המסך
     }) → {close(), refresh(), destroy()}
   בנוסף: כל <input list="..."> (datalist) באפליקציה הופך לבד לתיבה כזו – אותן אפשרויות, נפתחת למטה.
   לבטל לשדה מסוים: data-native-list. הרכיב לא נוגע בתיבות חיפוש שמסננות רשימה שכבר מוצגת מתחת לתיבה. */
"use strict";
(function () {
  const CSS = `
.uis-pop{position:fixed;z-index:70;background:var(--card,#fff);color:var(--ink,#111);border:1.5px solid var(--ink,#111);border-top-width:1px;border-radius:0 0 var(--r,2px) var(--r,2px);
  overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;margin:0;padding:0;list-style:none;font:16px/1.35 var(--f-b,sans-serif);direction:rtl}
.uis-opt{display:grid;gap:1px;padding:11px 12px;min-height:48px;border-bottom:1px solid var(--rule-2,#1111110c);cursor:pointer;text-align:start}
.uis-opt:last-child{border-bottom:0}
.uis-opt[aria-selected="true"],.uis-opt:hover{background:#e8a31726}
.uis-opt mark{background:none;color:inherit;font-weight:700;text-decoration:underline;text-decoration-color:var(--amber,#e8a317);text-decoration-thickness:2px}
.uis-sub{font-size:13px;color:var(--ink-2,#62625e)}
.uis-none{padding:12px;color:var(--ink-2,#62625e);font-size:14px}
.uis-pop.uis-wide{border-top-width:1.5px;border-radius:var(--r,2px)}
input.uis-open{border-color:var(--ink,#111);border-bottom-left-radius:0;border-bottom-right-radius:0}`;
  let styled = false, uid = 0;
  const addCss = () => { if (styled) return; styled = true; const s = document.createElement("style"); s.textContent = CSS; document.head.appendChild(s); };
  const escH = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const norm = x => typeof x === "string" ? {label: x, value: x} : Object.assign({value: x.label}, x);
  // השוואה בלי ניקוד, רווחים כפולים ורישיות
  const fold = s => String(s ?? "").replace(/[֑-ׇ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  const defMatch = (it, q) => {
    const f = fold(q); if (!f) return true;
    const l = fold(it.label), s = fold(it.sub);
    if (/^\d+$/.test(f)) return l.includes(f) || s.includes(f) || String(it.value ?? "").startsWith(f);
    return f.split(" ").every(w => l.includes(w) || s.includes(w));
  };
  const hi = (text, q) => {
    const f = fold(q), t = String(text ?? "");
    if (!f || f.includes(" ")) return escH(t);
    const i = fold(t).indexOf(f);       // מקום משוער (ניקוד יכול להזיז – אז בלי הדגשה)
    return i < 0 || fold(t.slice(i, i + f.length)) !== f ? escH(t) : escH(t.slice(0, i)) + "<mark>" + escH(t.slice(i, i + f.length)) + "</mark>" + escH(t.slice(i + f.length));
  };

  function combo(input, opt) {
    if (!input || input._uis) return input && input._uis;
    addCss();
    const o = Object.assign({max: 50, minChars: 0, empty: "לא נמצא", keepText: false, match: defMatch, minWidth: 260}, opt || {});
    const id = "uis" + (++uid);
    const pop = document.createElement("ul");
    pop.className = "uis-pop"; pop.id = id; pop.setAttribute("role", "listbox"); pop.hidden = true;
    input.setAttribute("role", "combobox"); input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false"); input.setAttribute("aria-controls", id);
    input.setAttribute("autocomplete", "off");
    let items = [], act = -1, seq = 0, open = false;

    const place = () => {
      if (!open) return;
      const r = input.getBoundingClientRect(), vv = window.visualViewport;
      const vh = vv ? vv.height + vv.offsetTop : window.innerHeight;
      const bottomBar = document.querySelector(".tabs:not([hidden])") && getComputedStyle(document.querySelector(".tabs")).display !== "none" && !input.closest(".sheet") ? 64 : 0;
      const room = Math.max(120, vh - r.bottom - bottomBar - 8);
      // רוחב: לפחות minWidth (תא צר בטבלה), לא יותר מהמסך. מיושר לצד ימין של התיבה (RTL) ולא נחתך בקצוות
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const w = Math.min(Math.max(r.width, o.minWidth), vw - 16);
      const left = Math.min(Math.max(8, r.right - w), vw - w - 8);
      pop.style.top = r.bottom + "px"; pop.style.left = left + "px"; pop.style.width = w + "px";
      pop.classList.toggle("uis-wide", w > r.width + 1);
      pop.style.maxHeight = Math.min(room, 360) + "px";
      if (r.bottom < 0 || r.top > vh) close();
    };
    // מקום למטה: אם התיבה נמוכה במסך (מקלדת פתוחה) – גוללים אותה למעלה, כדי שהרשימה תיפתח כלפי מטה ולא תוסתר
    const makeRoom = () => {
      const r = input.getBoundingClientRect(), vv = window.visualViewport, vh = vv ? vv.height : window.innerHeight;
      if (vh - r.bottom < 200) {
        const sc = input.closest(".sheet-in");
        const top = document.querySelector(".top"); const head = sc ? 0 : (top ? top.getBoundingClientRect().height : 0);
        const dy = r.top - head - 12;
        if (dy > 0) { if (sc) sc.scrollBy({top: dy, behavior: "smooth"}); else window.scrollBy({top: dy, behavior: "smooth"}); }
      }
    };
    const render = () => {
      const q = input.value;
      pop.innerHTML = items.length ? items.map((it, i) => `<li class="uis-opt" role="option" id="${id}-${i}" data-i="${i}" aria-selected="${i === act}">
          <span>${hi(it.label, q)}</span>${it.sub ? `<span class="uis-sub">${hi(it.sub, q)}</span>` : ""}</li>`).join("")
        : (o.empty ? `<li class="uis-none" role="presentation">${escH(o.empty)}</li>` : "");
      input.setAttribute("aria-activedescendant", act >= 0 ? `${id}-${act}` : "");
      if (!items.length && !o.empty) return close();
      show();
    };
    const show = () => {
      if (!pop.isConnected) document.body.appendChild(pop);
      open = true; pop.hidden = false; input.classList.add("uis-open"); input.setAttribute("aria-expanded", "true"); place();
    };
    const close = () => {
      open = false; pop.hidden = true; act = -1; input.classList.remove("uis-open");
      input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant");
    };
    const refresh = async () => {
      const q = input.value, my = ++seq;
      if (q.trim().length < o.minChars) { items = []; return close(); }
      let src = o.source;
      try { src = typeof src === "function" ? await src(q) : src; } catch (_) { src = []; }
      if (my !== seq || document.activeElement !== input) return;
      const all = (src || []).map(norm);
      items = (typeof o.source === "function" && o.filtered ? all : all.filter(it => o.match(it, q))).slice(0, o.max);
      act = items.length && q.trim() ? 0 : -1;
      render();
    };
    const pick = i => {
      const it = items[i]; if (!it) return;
      if (!o.keepText) {
        input.value = it.value ?? it.label;
        input.dispatchEvent(new Event("input", {bubbles: true}));
        input.dispatchEvent(new Event("change", {bubbles: true}));
      }
      close();
      if (o.onPick) o.onPick(it);
    };
    const onInput = e => { if (e.isTrusted !== false) refresh(); };
    const onFocus = () => { makeRoom(); setTimeout(refresh, 0); };
    const onKey = e => {
      if (e.key === "ArrowDown") { e.preventDefault(); if (!open) return refresh(); act = Math.min(items.length - 1, act + 1); render(); scrollAct(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); act = Math.max(0, act - 1); render(); scrollAct(); }
      else if (e.key === "Enter" && open && act >= 0) { e.preventDefault(); pick(act); }
      else if (e.key === "Escape" && open) { e.preventDefault(); close(); }
    };
    const scrollAct = () => { const el = pop.querySelector(`[data-i="${act}"]`); if (el) el.scrollIntoView({block: "nearest"}); };
    const onBlur = () => setTimeout(() => { if (document.activeElement !== input) close(); }, 150);
    pop.addEventListener("pointerdown", e => e.preventDefault());        // לא לאבד פוקוס לפני הבחירה
    pop.addEventListener("click", e => { const li = e.target.closest("[data-i]"); if (li) pick(+li.dataset.i); });
    input.addEventListener("input", onInput); input.addEventListener("focus", onFocus);
    input.addEventListener("keydown", onKey); input.addEventListener("blur", onBlur);
    const onMove = () => place();
    addEventListener("scroll", onMove, true); addEventListener("resize", onMove);
    if (window.visualViewport) visualViewport.addEventListener("resize", onMove);
    // התיבה יצאה מהדף (מעבר מסך) – מנקים
    const gone = setInterval(() => { if (!input.isConnected) api.destroy(); }, 2000);
    const api = {
      close, refresh,
      destroy() {
        clearInterval(gone); close(); pop.remove();
        input.removeEventListener("input", onInput); input.removeEventListener("focus", onFocus);
        input.removeEventListener("keydown", onKey); input.removeEventListener("blur", onBlur);
        removeEventListener("scroll", onMove, true); removeEventListener("resize", onMove);
        if (window.visualViewport) visualViewport.removeEventListener("resize", onMove);
        delete input._uis;
      },
    };
    input._uis = api;
    if (document.activeElement === input) onFocus();
    return api;
  }

  /* datalist → תיבה נפתחת למטה. האפשרויות נקראות בכל פתיחה (יש מסכים שממלאים את ה-datalist אחר כך) */
  function upgrade(input) {
    if (input._uis || input.hasAttribute("data-native-list")) return;
    const lid = input.getAttribute("list"); if (!lid) return;
    input.setAttribute("data-uis-list", lid); input.removeAttribute("list");     // בלי הרשימה של הדפדפן (שנפתחת למעלה/מעל המקלדת)
    combo(input, {empty: null, max: 60, source: () => {
      const dl = document.getElementById(lid); if (!dl) return [];
      return [...dl.querySelectorAll("option")].map(op => {
        const v = op.value || op.textContent, t = op.label && op.label !== v ? op.label : (op.textContent && op.textContent !== v ? op.textContent : "");
        return {label: v, sub: t || "", value: v};
      }).filter(x => x.label);
    }});
  }
  const scan = root => { (root.querySelectorAll ? root : document).querySelectorAll("input[list]").forEach(upgrade); };
  function auto() {
    scan(document);
    new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches && n.matches("input[list]")) upgrade(n); else if (n.querySelector && n.querySelector("input[list]")) scan(n); } })
      .observe(document.body, {childList: true, subtree: true});
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", auto); else auto();

  window.UISearch = {combo, upgrade, match: defMatch};
})();
