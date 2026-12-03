/* שולחן עגול – תרגום הממשק לשפת העובד (אפי 03/12).
   השפה = השפה בכרטיס העובד (מודול הצוות, employees.language). במכשיר המשותף – של העובד שנכנס בקוד.
   עברית (ברירת מחדל, בעלים ומנהלים) – לא משתנה כלום: הקובץ לא עושה דבר והמילון לא נטען.
   שפה אחרת (th / si):
     • המילון (i18n_dict.js – קובץ אחד, עברית → {th, si}) נטען פעם אחת;
     • כל טקסט שמופיע במסך (טקסט, placeholder, title, aria-label, alert/confirm) ושיש לו תרגום במילון – מוחלף;
     • הכיוון משמאל לימין, גופן שתומך בכתב.
   שמות מוצרים ומתכונים לא נמצאים במילון → נשארים בעברית. אזור שלא מתרגמים: data-noi18n.
   למודולים: I18N.t("טקסט בעברית", [ערכים]) → התרגום (או המקור), I18N.lang, I18N.on (שפה לא עברית פעילה),
   אירוע "sa-lang" על window כשהשפה מתחלפת. */
(function () {
  "use strict";
  const LANGS = {th: {font: "IBM+Plex+Sans+Thai:wght@400;600;700", fam: '"IBM Plex Sans Thai"'},
                 si: {font: "Noto+Sans+Sinhala:wght@400;600;700", fam: '"Noto Sans Sinhala"'}};
  const HEB = /[א-ת]/;
  const ATTRS = ["placeholder", "title", "aria-label"];
  const SKIP = {SCRIPT: 1, STYLE: 1, TEXTAREA: 1, NOSCRIPT: 1, svg: 1, SVG: 1};
  const LS = "sa_lang";
  const I = window.I18N = {lang: "he", on: false, dict: null};
  let D = null, PAT = null, cache = new Map(), obs = null, loading = null;
  const VER = (document.currentScript && document.currentScript.dataset.v) || "1";   // גרסת המילון (data-v בתג הסקריפט)

  // ---------------------------------------------------------------- מילון
  function loadDict() {
    if (D) return Promise.resolve(D);
    if (window.I18N_DICT) return Promise.resolve(build(window.I18N_DICT));
    if (loading) return loading;
    loading = new Promise(async res => {
      // כמו modules.js: הגרסה מ-version.json בלי מטמון – תיקון במילון מגיע לטלפון מיד
      let v = window.SA_VERSION;
      if (!v) { try { const j = await (await fetch("version.json", {cache: "no-store"})).json(); v = j && j.v; } catch (_) { /* */ } }
      const s = document.createElement("script");
      s.src = "i18n_dict.js?v=" + encodeURIComponent(v || VER + "." + (Date.now() >> 22));
      s.onload = () => res(build(window.I18N_DICT || {}));
      s.onerror = () => { loading = null; res(null); };
      document.head.appendChild(s);
    });
    return loading;
  }
  const norm = s => String(s).replace(/\s+/g, " ").trim();
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function build(raw) {
    D = new Map(); PAT = new Map();
    for (const [k0, v] of Object.entries(raw)) {
      if (!v) continue;
      const k = norm(k0);
      D.set(k, v);
      if (/\{\d+\}/.test(k)) {
        // תבנית עם ערכים: "{0} מוצרים" → /^(.+?) מוצרים$/ ; מאונדקס לפי המילה העברית הארוכה בה
        const parts = k.split(/(\{\d+\})/);
        const order = [];
        const rx = "^" + parts.map(p => { const m = /^\{(\d+)\}$/.exec(p); if (m) { order.push(+m[1]); return "(.+?)"; } return reEsc(p); }).join("") + "$";
        const words = k.replace(/\{\d+\}/g, " ").split(/\s+/).filter(w => HEB.test(w)).sort((a, b) => b.length - a.length);
        if (!words.length) continue;
        const w = words[0];
        if (!PAT.has(w)) PAT.set(w, []);
        PAT.get(w).push({rx: new RegExp(rx), order, v});
      }
    }
    I.dict = D; cache = new Map();
    return D;
  }
  function pick(v) { return v && typeof v[I.lang] === "string" && v[I.lang] ? v[I.lang] : null; }
  function fill(s, vals) { return s.replace(/\{(\d+)\}/g, (_, n) => { const x = vals[+n]; return x == null ? "" : (tr(x) || x); }); }

  // תרגום מחרוזת אחת; null = אין תרגום
  function tr(s) {
    if (!D || !s || !HEB.test(s)) return null;
    if (cache.has(s)) return cache.get(s);
    let out = null;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
    const body = m[2];
    const r = core(body);
    if (r != null) out = m[1] + r + m[3];
    if (cache.size > 20000) cache = new Map();
    cache.set(s, out);
    return out;
  }
  function core(body) {
    const b = norm(body);
    let x = pick(D.get(b));
    if (x) return x;
    // סימנים בהתחלה/בסוף: "← חזרה", "שם:", "(3)", "✓ נשמר"
    const p = /^([\s←→‹›«»·•✓✔✗✖✕*:\-–—()\[\]"'׳״!?.,…+#%\d₪]*)([\s\S]*?)([\s:.!?…)\]"'׳״*\-–—]*)$/.exec(b);
    if (p && p[2] && p[2] !== b && HEB.test(p[2])) {
      x = pick(D.get(norm(p[2])));
      if (x) return p[1] + x + p[3];
      x = pat(norm(p[2]));
      if (x) return p[1] + x + p[3];
    }
    x = pat(b);
    if (x) return x;
    // חלקים: "א · ב", "כותרת: ערך", "א – ב"
    for (const sep of [" · ", " | ", ": ", " – ", " — ", "\n"]) {
      if (!b.includes(sep)) continue;
      const parts = b.split(sep);
      let any = false;
      const outp = parts.map(q => { const t = q.trim() ? tr(q) : null; if (t != null) any = true; return t != null ? t : q; });
      if (any) return outp.join(sep);
    }
    // כמה משפטים ברצף: "משפט א. משפט ב."
    const sent = b.split(/(?<=[.!?])\s+/);
    if (sent.length > 1) {
      let any = false;
      const outp = sent.map(q => { const t = tr(q); if (t != null) any = true; return t != null ? t : q; });
      if (any) return outp.join(" ");
    }
    return null;
  }
  function pat(b) {
    if (!PAT) return null;
    const words = b.split(/[\s,.:;()"'׳״!?]+/).filter(w => HEB.test(w));
    const seen = new Set();
    for (const w of words) {
      const list = PAT.get(w) || PAT.get(w.replace(/^[והבלמכש]/, ""));
      if (!list) continue;
      for (const e of list) {
        if (seen.has(e)) continue; seen.add(e);
        const m = e.rx.exec(b);
        if (!m) continue;
        const t = pick(e.v);
        if (!t) continue;
        const vals = []; e.order.forEach((n, i) => { vals[n] = m[i + 1]; });
        return fill(t, vals);
      }
    }
    return null;
  }

  // ---------------------------------------------------------------- החלה על המסך
  function skipEl(el) {
    for (let e = el; e && e.nodeType === 1; e = e.parentNode) {
      if (SKIP[e.nodeName] || e.isContentEditable) return true;
      if (e.hasAttribute && e.hasAttribute("data-noi18n")) return true;
    }
    return false;
  }
  function doText(n) {
    const v = n.nodeValue;
    if (!v || !HEB.test(v) || n.__i18nOut === v) return;
    if (skipEl(n.parentNode)) return;
    const t = tr(v);
    if (t == null) return;
    n.__i18n = v; n.__i18nOut = t; n.nodeValue = t;
  }
  function doAttrs(el) {
    if (!el.getAttribute) return;
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (!v || !HEB.test(v)) continue;
      const o = el.__i18nA || (el.__i18nA = {});
      if (o[a] && o[a].out === v) continue;
      if (skipEl(el)) return;
      const t = tr(v);
      if (t == null) continue;
      o[a] = {src: v, out: t}; el.setAttribute(a, t);
    }
    if (el.nodeName === "INPUT" && (el.type === "button" || el.type === "submit") && HEB.test(el.value || "")) {
      const t = tr(el.value); if (t != null) { el.__i18nV = el.value; el.value = t; }
    }
  }
  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) { if (SKIP[root.nodeName]) return; doAttrs(root); }
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: n => (n.nodeType === 1 && (SKIP[n.nodeName] || (n.hasAttribute && n.hasAttribute("data-noi18n"))) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)});
    for (let n = w.nextNode(); n; n = w.nextNode()) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
  }
  function restore() {
    const w = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 3) { if (n.__i18n != null && n.nodeValue === n.__i18nOut) n.nodeValue = n.__i18n; n.__i18n = n.__i18nOut = undefined; continue; }
      if (n.__i18nA) { for (const [a, o] of Object.entries(n.__i18nA)) if (n.getAttribute(a) === o.out) n.setAttribute(a, o.src); n.__i18nA = undefined; }
      if (n.__i18nV != null) { n.value = n.__i18nV; n.__i18nV = undefined; }
    }
  }
  function startObs() {
    if (obs) return;
    obs = new MutationObserver(list => {
      for (const m of list) {
        if (m.type === "childList") m.addedNodes.forEach(walk);
        else if (m.type === "characterData") doText(m.target);
        else if (m.type === "attributes") doAttrs(m.target);
      }
    });
    obs.observe(document.documentElement, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS.concat(["value"])});
  }
  function stopObs() { if (obs) { obs.disconnect(); obs = null; } }

  // alert / confirm / prompt – גם ההודעות האלה בשפת העובד
  const nat = {alert: window.alert, confirm: window.confirm, prompt: window.prompt};
  const trMsg = m => (I.on && typeof m === "string" ? m.split("\n").map(l => tr(l) || l).join("\n") : m);
  window.alert = function (m) { return nat.alert.call(window, trMsg(m)); };
  window.confirm = function (m) { return nat.confirm.call(window, trMsg(m)); };
  window.prompt = function (m, d) { return nat.prompt.call(window, trMsg(m), d); };

  // ---------------------------------------------------------------- כיוון וגופן
  let fontLinks = {};
  function style() {
    if (document.getElementById("i18nCss")) return;
    const st = document.createElement("style");
    st.id = "i18nCss";
    st.textContent = `
html[data-i18n] body{direction:ltr}
html[data-i18n="th"]{--f-b:${LANGS.th.fam},"IBM Plex Sans Hebrew",Arial,sans-serif;--f-d:${LANGS.th.fam},"IBM Plex Sans Hebrew",sans-serif}
html[data-i18n="si"]{--f-b:${LANGS.si.fam},"IBM Plex Sans Hebrew",Arial,sans-serif;--f-d:${LANGS.si.fam},"IBM Plex Sans Hebrew",sans-serif}
html[data-i18n] h2{font-size:30px;line-height:1.15;font-weight:700}
html[data-i18n] .login h1{font-size:44px}
html[data-i18n] .tabs a{font-size:12px;line-height:1.15;word-break:break-word}
html[data-i18n] .top .brand{font-family:"Karantina","IBM Plex Sans Hebrew",sans-serif;white-space:nowrap}
html[data-i18n] .top .site{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
html[data-i18n] .top #out{white-space:nowrap;font-size:14px}`;
    document.head.appendChild(st);
  }
  function font(l) {
    if (!LANGS[l] || fontLinks[l]) return;
    const k = document.createElement("link");
    k.rel = "stylesheet"; k.href = `https://fonts.googleapis.com/css2?family=${LANGS[l].font}&display=swap`;
    document.head.appendChild(k); fontLinks[l] = k;
  }

  // ---------------------------------------------------------------- החלפת שפה
  I.supported = l => !!LANGS[l];
  I.t = (s, vals) => { if (!I.on || !D) return vals ? s.replace(/\{(\d+)\}/g, (_, n) => vals[+n] ?? "") : s;
    const k = norm(s), v = pick(D.get(k)); if (v) return vals ? fill(v, vals) : v; return tr(s) || (vals ? s.replace(/\{(\d+)\}/g, (_, n) => vals[+n] ?? "") : s); };
  I.setLang = async function (l) {
    l = LANGS[l] ? l : "he";
    try { localStorage.setItem(LS, l); } catch (_) { /* */ }
    if (l === I.lang && (l === "he" || D)) return;
    const prev = I.lang;
    I.lang = l;
    const html = document.documentElement;
    if (l === "he") {
      I.on = false; stopObs(); restore();
      html.removeAttribute("data-i18n"); html.lang = "he"; html.dir = "rtl";
    } else {
      style(); font(l);
      html.setAttribute("data-i18n", l); html.lang = l; html.dir = "ltr";
      await loadDict();
      if (I.lang !== l) return;                       // התחלפה שוב בזמן הטעינה
      cache = new Map();
      if (prev !== "he") restore();                   // th → si: מתחילים מהעברית
      I.on = true;
      walk(document.body); startObs();
    }
    try { window.dispatchEvent(new CustomEvent("sa-lang", {detail: {lang: l}})); } catch (_) { /* */ }
  };
  // השפה מהשרת: team_me (במכשיר המשותף – של העובד שנכנס, דרך x-team-session)
  I.sync = async function () {
    try {
      if (typeof sb === "undefined" || typeof STORE === "undefined" || !STORE) return;
      const {data} = await sb.rpc("team_me", {p_tenant: STORE.tenant_id});
      if (data && data.ok) await I.setLang(data.language || "he");
      else await I.setLang("he");
    } catch (_) { /* מודול הצוות לא בענן – נשארים במה שיש */ }
  };
  window.addEventListener("team-actor", ev => {
    const d = ev.detail || {};
    if (d.language !== undefined) I.setLang(d.language || "he"); else I.sync();
  });

  // בפתיחה – השפה האחרונה במכשיר הזה (בלי הבהוב של עברית), ואחרי הכניסה – מהשרת
  let first = "he";
  try { first = localStorage.getItem(LS) || "he"; } catch (_) { /* */ }
  if (LANGS[first]) {
    // עד שהמילון נטען – המסך מוסתר (עד 2.5 שניות), כדי שהעובד לא יראה הבהוב של עברית
    const hide = document.createElement("style");
    hide.textContent = "body{visibility:hidden}";
    document.head.appendChild(hide);
    const show = () => hide.remove();
    setTimeout(show, 2500);
    const go = () => I.setLang(first).then(show, show);
    if (document.body) go(); else document.addEventListener("DOMContentLoaded", go);
  }
})();
