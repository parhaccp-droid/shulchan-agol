/* שולחן עגול – עורך המדבקות (key: labels). שלב 1א (09/12): מכונות האריזה – צפייה ועריכה, בלי שליחה.
   ממשק כמו באופיס (אפי 09/12): למעלה סרגל כלים עם לשוניות (בית / סידור / תצוגה) ואייקונים מוכרים,
   מתחת – המדבקה על "שולחן" אפור עם סרגלי מ"מ, ובתחתית שורת מצב. נוגעים בפריט → מסגרת עם ריבועים קטנים;
   גוררים ריבוע = גודל, גוררים את הפריט (או לחיצה ארוכה על פריט אחר) = הזזה. במחשב: חצים, Ctrl+Z / Ctrl+Y, Delete.
   המדבקה מתעדכנת מיד בהערכה (חיתוך מהתמונה), ואחרי רגע – התמונה האמיתית מהחנות + החסימות לכל המוצרים שעל הפורמט.
   שום דבר לא נשלח למכונה מכאן (labels_preview = רק תצוגה, 0350). משקלים ותגים – בשלבים הבאים. */
"use strict";
(() => {
  const T = s => (window.I18N && I18N.t ? I18N.t(s) : s);
  const S = {pk: null, machine: null, fmt: null, item: null, layout: null, before: null, after: null, afterKey: "",
             edits: {}, hist: [], fut: [], sel: null, checks: null, checks0: null, busy: false, live: false, err: "", note: "",
             rot: null, zoom: 1, orig: false, angGuess: 0, seq: 0, timer: 0, tab: "home", rulers: true, grid: false,
             design: null, savedKey: "{}", fonts: [], prof: null, calRes: null, calBusy: "", stock: {shape: "rect", r: 0},
             dev: "packer", sc: null, tg: null, names: {}};
  /* 10/12: שלושה סוגי מכשירים באותו עורך. packer = מכונות אריזה (labels_preview, 0350);
     scale = משקלים (labels_preview_dev → scale_preview, סוכן 1.1.89; מ"מ, y מתחתית – כמו במכונות);
     esl = תגים (labels_preview_dev → esl_preview layout; נקודות התג → מ"מ ב-EU). */
  const DEVS = [["packer", "מכונות אריזה"], ["scale", "משקלים"], ["esl", "תגים"]];
  const EU = 0.25;                                              // מ"מ לנקודה בתג (בערך – לתצוגה ולסרגלים)
  const DW = {packer: {m: "מכונה", f: "פורמט", i: "פריט לדוגמה", dev: "מכונה"},
              scale: {m: "משקל", f: "פורמט", i: "מוצר לדוגמה", dev: "משקל"},
              esl: {m: "סוג תג", f: "עיצוב", i: "מוצר לדוגמה", dev: "שרת התגים"}};
  const W_ = k => DW[S.dev][k];
  const owner = () => typeof ROLE !== "undefined" && ROLE === "owner" && !(window.TEAM && TEAM.kiosk && TEAM.kiosk());
  const png = b64 => (b64 ? `data:image/png;base64,${b64}` : "");
  const num = v => `<span class="num">${esc(String(v))}</span>`;
  const r1 = v => Math.round(v * 10) / 10;
  const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
  const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3, 4];

  /* אייקונים – קו פשוט, כמו באופיס */
  const P = {
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
    reset: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    grow: '<path d="M2 21 8.5 4 15 21M4.6 15h7.8"/><path d="m16.5 9 3.25-4L23 9"/>',
    shrink: '<path d="M3 21 7.5 9 12 21M4.8 16.5h5.4"/><path d="m16.5 5 3.25 4L23 5"/>',
    bold: '<path d="M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8"/>',
    ar: '<path d="M21 6H3"/><path d="M21 12H9"/><path d="M21 18H7"/>',
    ac: '<path d="M21 6H3"/><path d="M17 12H7"/><path d="M19 18H5"/>',
    al: '<path d="M3 6h18"/><path d="M3 12h12"/><path d="M3 18h14"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/>',
    up: '<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>',
    down: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
    left: '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
    right: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    zin: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/><path d="M11 8v6"/><path d="M8 11h6"/>',
    zout: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/><path d="M8 11h6"/>',
    fit: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
    rot: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
    cmp: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M12 4v16"/><path d="M6 9h3M6 13h3M15 9h3M15 13h3"/>',
    ruler: '<path d="M3 8h18v8H3z"/><path d="M7 8v3M11 8v4M15 8v3M19 8v4"/>',
    grid: '<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
    next: '<path d="M4 4l7 17 2.5-7.5L21 11z"/>',
    revert: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 8v4l3 2"/>',
    save: '<path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v6h8V3"/><path d="M7 21v-7h10v7"/>',
    open: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    send: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>',
    camera: '<path d="M3 8a2 2 0 0 1 2-2h2.5l1.5-2h6l1.5 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="4"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="1"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
    font: '<path d="M4 20 10 4h1l6 16"/><path d="M6.5 14h8"/><path d="M17 9h4M19 7v4"/>',
    srect: '<rect x="4" y="5" width="16" height="14"/>',
    sround: '<rect x="4" y="5" width="16" height="14" rx="4"/>',
    scircle: '<circle cx="12" cy="12" r="8.5"/>',
    label: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M7 9h10M7 13h6"/>'
  };
  const ico = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;

  function reportJson(r) {
    try { const b = r && r.body; return b && typeof b.text === "string" ? JSON.parse(b.text) : b && typeof b === "object" ? b : null; }
    catch (_) { return null; }
  }
  async function loadPk() {
    const {data, error} = await sb.from("agent_reports").select("kind,body,at").eq("store_id", STORE.id).like("kind", "report:packers_%");
    if (error) throw error;
    const pk = {};
    for (const r of data || []) {
      const m = /^report:packers_([0-9A-Za-z-]+)$/.exec(r.kind), j = m && reportJson(r);
      if (j && j.machine) (pk[m[1]] = pk[m[1]] || {items: []}).meta = Object.assign(j, {sent: r.at});
    }
    for (const r of data || []) {
      const m = /^report:packers_([0-9A-Za-z-]+)_(\d+)$/.exec(r.kind), j = m && pk[m[1]] && reportJson(r);
      if (Array.isArray(j)) pk[m[1]].items.push(...j);
    }
    return pk;
  }
  async function loadSc() {
    const {data, error} = await sb.from("agent_reports").select("kind,body,at").eq("store_id", STORE.id).like("kind", "report:scales_%");
    if (error) throw error;
    const sc = {};
    for (const r of data || []) {
      const m = /^report:scales_([0-9A-Za-z-]+)$/.exec(r.kind), j = m && reportJson(r);
      if (j && j.formats) sc[m[1]] = j;
    }
    return sc;
  }
  async function loadTg() {
    const {data, error} = await sb.from("agent_reports").select("body").eq("store_id", STORE.id).eq("kind", "report:tags").maybeSingle();
    if (error) throw error;
    return (data && reportJson(data)) || {};
  }
  async function loadNames(plus) {                             // שמות מוצרים לתגים (product_copy)
    const need = [...new Set(plus.map(String))].filter(p => /^\d{1,13}$/.test(p) && !(p in S.names));
    for (let i = 0; i < need.length; i += 200) {
      const {data} = await sb.from("product_copy").select("plu,store").eq("store_id", STORE.id).in("plu", need.slice(i, i + 200));
      for (const r of data || []) S.names[String(r.plu)] = ((r.store || {}).name || "").trim();
    }
    for (const p of need) if (!(p in S.names)) S.names[p] = "";
  }
  async function loadDev() {                                    // הנתונים של סוג המכשיר שנבחר (פעם אחת)
    if (S.dev === "packer" && !S.pk) S.pk = await loadPk();
    if (S.dev === "scale" && !S.sc) S.sc = await loadSc();
    if (S.dev === "esl" && !S.tg) { S.tg = await loadTg(); await loadNames(Object.values(S.tg.tagmap || {})).catch(() => {}); }
    if (!S.machine && machines().length) {
      const ms = machines();
      S.machine = S.dev === "packer" && ms.includes("012") ? "012" : S.dev === "scale" && ms.includes("203") ? "203" : ms[0];
    }
  }
  /* תג: רכיבי העיצוב בנקודות (y מלמעלה) → פריטים במ"מ כמו במכונות האריזה (y מתחתית) */
  const ESL_FIELD = {itemname: "שם המוצר", ordprice: "מחיר", unitprice: "מחיר ליחידה", unitname: "יחידה", ean: "ברקוד"};
  const ESL_TYPE = {2: "ברקוד", 4: "קו", 6: "פס צבע", 8: "תמונת מוצר", 9: "לוגו"};
  function eslLayout(L) {
    const [Wp, Hp] = L.size && L.size[0] ? L.size : [296, 128];
    const items = (L.items || []).map(c => {
      const bar = +c.type === 2, w = bar ? 95 * (+c.narrowbarwidth || 2) : +c.width, h = +c.height;
      const it = {code: String(c.i), angle: 0, x: r1(+c.x * EU), y: r1((Hp - +c.y - h) * EU), w: r1(w * EU), h: r1(h * EU), etype: +c.type,
                  what: ESL_FIELD[c.fieldname] || (c.staticstring ? `${T("טקסט")} "${String(c.staticstring).slice(0, 16)}"` : ESL_TYPE[c.type] || T("רכיב")) };
      if (bar) it.fixed = true;
      if ((+c.type === 1 || +c.type === 5) && +c.fontsize > 0) { it.size = +c.fontsize; it.bold = (+c.fontstyle & 2) ? 1 : 0; }
      if (+c.type === 1 && c.alignment != null) it.align = +c.alignment;
      return it;
    });
    return {label_mm: [r1(Wp * EU), r1(Hp * EU)], items, px: [Wp, Hp]};
  }
  async function previewDev(edits) {
    const plu = String(S.item);
    const p = S.dev === "scale" ? Object.assign({machine: S.machine, plu, format: "F" + S.fmt}, edits && Object.keys(edits).length ? {format_edits: edits} : {})
                                : {tag_type: String(S.machine), design: String(S.fmt), ean: plu};
    const {data, error} = await sb.rpc("labels_preview_dev", {p_store: STORE.id, p_kind: S.dev, p_payload: p});
    if (error) throw new Error(/labels_preview_dev/.test(error.message) ? T("העורך למשקלים ולתגים עוד לא הופעל בענן") : error.message);
    const r = await waitTask(data.id, 120);
    if (r.state === "waiting") throw new Error(T("המחשב בחנות לא ענה – לנסות שוב בעוד רגע"));
    const res = r.result || {};
    if (r.state === "failed" || res.error) throw new Error(res.error || T("החנות לא הצליחה להכין תצוגה"));
    if (!res.layout) throw new Error(T("המחשב בחנות צריך עדכון תוכנה (1.1.89) כדי לערוך כאן משקלים ותגים"));
    if (S.dev === "scale") return res;
    if (!res.png_b64) throw new Error(res.warning || T("שרת התגים לא צייר את העיצוב"));
    return {before_png_b64: res.png_b64, layout: eslLayout(res.layout), label_check: [], note: res.warning || ""};
  }
  async function waitTask(tid, secs) {
    if (window.saTaskWait) {
      const r = await window.saTaskWait(tid, {secs});
      return r && ["done", "reported", "failed", "rejected"].includes(r.state) ? r : {state: "waiting", result: {}};
    }
    for (let i = 0; i < secs / 2; i++) {
      const {data} = await sb.from("agent_tasks").select("state,result").eq("id", tid).maybeSingle();
      if (data && ["done", "reported", "failed", "rejected"].includes(data.state)) return data;
      await new Promise(ok => setTimeout(ok, 2000));
    }
    return {state: "waiting", result: {}};
  }
  async function preview(edits) {
    if (S.dev !== "packer") return previewDev(edits);
    const payload = {machine: S.machine, item: +S.item};
    if (edits && !S.fonts.length) {                            // חנות לפני 1.1.88 – לא מכירה גופן בעריכה
      edits = JSON.parse(JSON.stringify(edits));
      for (const c of Object.keys(edits)) { delete edits[c].font; if (!Object.keys(edits[c]).length) delete edits[c]; }
    }
    if (edits && Object.keys(edits).length) payload.format_edits = edits;
    const {data, error} = await sb.rpc("labels_preview", {p_store: STORE.id, p_payload: payload});
    if (error) throw new Error(error.message);
    const r = await waitTask(data.id, 90);
    if (r.state === "waiting") throw new Error(T("המחשב בחנות לא ענה – לנסות שוב בעוד רגע"));
    const res = r.result || {};
    if (r.state === "failed" || res.error) throw new Error(res.error || T("החנות לא הצליחה להכין תצוגה"));
    return res;
  }

  /* ---------- בחירה ---------- */
  const TAGSZ = {56: "2.9", 77: "2.9", 109: "3.5", 36: "2.7", 29: "4.2", 111: "7.5", 72: "7.5", 73: "7.5"};
  function eslTags(type, design) {                              // תגים מסוג/עיצוב מסוים → המוצרים שהם מציגים
    const tg = S.tg || {}, td = tg.tag_designs || {}, tm = tg.tagmap || {}, out = {};
    for (const [tag, v] of Object.entries(td)) {
      if (!Array.isArray(v) || String(v[0]) !== String(type) || (design != null && +v[1] !== +design)) continue;
      const plu = tm[tag]; if (plu == null || plu === "") continue;
      (out[plu] = out[plu] || []).push(tag);
    }
    return out;
  }
  function machines() {
    if (S.dev === "scale") return Object.keys(S.sc || {}).sort();
    if (S.dev === "esl") return [...new Set(Object.values((S.tg || {}).tag_designs || {}).map(v => String(v[0])))].filter(t => Object.keys(eslTags(t)).length).sort((a, b) => a - b);
    return Object.keys(S.pk || {}).sort();
  }
  function machineLabel(m) {
    if (S.dev === "scale") return `${m} · ${((S.sc[m] || {}).label) || ""}`.replace(/ · $/, "");
    if (S.dev === "esl") return `${T("סוג")} ${m}${TAGSZ[m] ? ` · ${TAGSZ[m]}"` : ""}`;
    return ((S.pk[m].meta || {}).label) || m;
  }
  function formats() {
    if (S.dev === "scale") {
      const fs = (S.sc[S.machine] || {}).formats || {};
      return Object.entries(fs).map(([k, f]) => ({no: +k.slice(1), name: f.name || "", items: itemsOf(+k.slice(1)).length})).filter(f => f.items > 0).sort((a, b) => a.no - b.no);
    }
    if (S.dev === "esl") {
      const by = {};
      for (const v of Object.values((S.tg || {}).tag_designs || {})) if (String(v[0]) === String(S.machine)) by[+v[1]] = 1;
      return Object.keys(by).map(d => ({no: +d, name: "", items: itemsOf(+d).length})).filter(f => f.items > 0).sort((a, b) => a.no - b.no);
    }
    return (((S.pk[S.machine] || {}).meta || {}).formats || []).filter(f => +f.items > 0).sort((a, b) => a.no - b.no);
  }
  function itemsOf(no) {
    if (S.dev === "scale") return ((S.sc[S.machine] || {}).products || []).filter(p => String(p[1]).toUpperCase() === "F" + no).map(p => ({i: p[0], nm: p[4]})).sort((a, b) => a.i - b.i);
    if (S.dev === "esl") return Object.entries(eslTags(S.machine, no)).map(([plu, tags]) => ({i: plu, nm: S.names[plu] || "", tags})).sort((a, b) => a.i - b.i);
    return ((S.pk[S.machine] || {}).items || []).filter(i => +i.f === +no).sort((a, b) => a.i - b.i);
  }
  const itemName = i => (i.nm != null ? (i.nm || `${T("מוצר")} ${i.i}`) : ((i.n || []).join(" ") || (i.t || []).join(" ") || `${T("פריט")} ${i.i}`));

  /* ---------- גאומטריה: x,y = הפינה השמאלית-תחתונה, y מתחתית המדבקה; זווית 270 = הטקסט נקרא מלמטה למעלה
     (כמו core/aw_label.region_px). "תיבה" = המלבן שהפריט תופס בתמונה, במ"מ מלמעלה-משמאל. ---------- */
  const LBL0 = () => (S.layout && S.layout.label_mm) || [80, 100];
  /* גודל המדבקה: מהפורמט, או מה שהמשתמש הזין (S.edits._label – נשמר בעיצוב, בביטול/חזרה, ונשלח בפרסום כ-label_size).
     המכונה מודדת פריטים מהפינה השמאלית-תחתונה, אז בשינוי גובה הכול נשאר צמוד לתחתית. */
  const sizeEd = () => { const s = S.edits._label, [w0, h0] = LBL0(); return s && (+s.w !== +w0 || +s.h !== +h0) ? {w: +s.w, h: +s.h} : null; };
  const LBL = () => { const s = sizeEd(); return s ? [s.w, s.h] : LBL0(); };
  const OY = () => LBL()[1] - LBL0()[1];                       // כמה מ"מ התמונה מהחנות (בגודל הישן) יורדת
  /* הצורה של הגליל (label_stocks, 0356) – רק לתצוגה, לאזהרה ולמסגרת במצלמת הכיול */
  function inShape(x, y) {                                     // נקודה במ"מ (מלמעלה-משמאל) – בתוך המדבקה?
    const [W, H] = LBL(), e = 0.3, st = S.stock || {};
    if (x < -e || y < -e || x > W + e || y > H + e) return false;
    if (st.shape === "round") { const dx = (x - W / 2) / (W / 2), dy = (y - H / 2) / (H / 2); return dx * dx + dy * dy <= 1.02; }
    if (st.shape === "rounded" && +st.r > 0) {
      const r = Math.min(+st.r, W / 2, H / 2), cx = Math.max(r, Math.min(W - r, x)), cy = Math.max(r, Math.min(H - r, y));
      return Math.hypot(x - cx, y - cy) <= r + e;
    }
    return true;
  }
  function outsideOf(it) {                                     // "size" = יוצא מהגודל (חוסם), "shape" = מהפינה/העיגול (אזהרה)
    const b = boxOf(it), [W, H] = LBL(), e = 0.3;
    if (b.l < -e || b.t < -e || b.l + b.w > W + e || b.t + b.h > H + e) return "size";
    const pts = [[b.l, b.t], [b.l + b.w, b.t], [b.l, b.t + b.h], [b.l + b.w, b.t + b.h]];
    return pts.every(([x, y]) => inShape(x, y)) ? "" : "shape";
  }
  function localChecks() {
    const out = [];
    for (const it0 of items()) {
      if ((S.edits[it0.code] || {}).print === 0) continue;
      const o = outsideOf(eff(it0));
      if (o === "size" && !S.edits[it0.code] && !sizeEd()) continue;   // רק בעיה חדשה חוסמת (פריט שלא נגעו בו וגודל שלא השתנה)
      if (o === "size") out.push({level: "block", local: true, code: String(it0.code), where: `${it0.what || T("פריט")} (${T("פריט")} ${it0.code})`,
        msg: T("יוצא מגבולות המדבקה בגודל החדש"), fix: T("להזיז או להקטין את הפריט, או להגדיל את המדבקה")});
      else if (o === "shape") out.push({level: "warn", local: true, code: String(it0.code), where: `${it0.what || T("פריט")} (${T("פריט")} ${it0.code})`,
        msg: T(S.stock.shape === "round" ? "פינה של הפריט יוצאת מהמדבקה העגולה" : "פינה של הפריט בתוך הפינה המעוגלת"),
        fix: T("אם יש שם דיו – להזיז פנימה")});
    }
    return out;
  }
  const shapeCss = () => { const st = S.stock || {}; return st.shape === "round" ? "50%" : st.shape === "rounded" ? `${Math.min(+st.r || 0, LBL()[0] / 2, LBL()[1] / 2) * K}px` : "0"; };
  const items = () => (S.layout || {}).items || [];
  const orig = code => items().find(i => String(i.code) === String(code));
  const eff = it => Object.assign({}, it, S.edits[it.code] || {});
  const ang = it => (it.angle != null ? (+it.angle % 360) : S.angGuess);
  const fixedSize = it => !!it.fixed || !(+it.w > 0 && +it.h > 0);   // ברקוד/תמונה – רק הזזה
  const isText = it => +it.size > 0;
  function boxOf(it) {
    const H = LBL()[1], w = +it.w || 30, h = +it.h || 6, x = +it.x, y = +it.y;
    switch (ang(it)) {
      case 90: return {l: x, t: H - y, w: h, h: w};
      case 270: return {l: x - h, t: H - y - w, w: h, h: w};
      case 180: return {l: x - w, t: H - y, w, h};
      default: return {l: x, t: H - y - h, w, h};
    }
  }
  function fromBox(b, it) {
    const H = LBL()[1]; let o;
    switch (ang(it)) {
      case 90: o = {x: b.l, y: H - b.t, w: b.h, h: b.w}; break;
      case 270: o = {x: b.l + b.w, y: H - b.t - b.h, w: b.h, h: b.w}; break;
      case 180: o = {x: b.l + b.w, y: H - b.t, w: b.w, h: b.h}; break;
      default: o = {x: b.l, y: H - b.t - b.h, w: b.w, h: b.h};
    }
    for (const k in o) o[k] = r1(o[k]);
    if (fixedSize(it)) { delete o.w; delete o.h; }
    return o;
  }
  function guessAngle() {                                      // סוכן לפני 1.1.88 לא שולח זווית
    const [W, H] = LBL(), its = items().filter(i => +i.w > 0 && +i.h > 0);
    if (!its.length || its.some(i => i.angle != null)) return 0;
    const fits = (it, a) => { S.angGuess = a; const b = boxOf(it); return b.l >= -1 && b.t >= -1 && b.l + b.w <= W + 1 && b.t + b.h <= H + 1; };
    const r = its.some(i => !fits(i, 0)) && its.every(i => fits(i, 270)) ? 270 : 0;
    S.angGuess = 0; return r;
  }
  function viewRot() {                                          // מסובבים את התצוגה כך שהשם נקרא ישר
    if (S.rot != null) return S.rot;
    const its = items();
    const main = its.find(i => [1, 3, 2].includes(+i.code)) || its[0];
    const a = main ? ang(main) : 0;
    return a === 270 ? 90 : a === 90 ? 270 : 0;
  }
  /* תיבה על המדבקה ↔ תיבה כפי שרואים אותה על המסך (אחרי סיבוב התצוגה) */
  const VDIM = () => { const [W, H] = LBL(); return ROT === 90 || ROT === 270 ? [H, W] : [W, H]; };
  function toView(b) {
    const [W, H] = LBL();
    if (ROT === 90) return {l: H - b.t - b.h, t: b.l, w: b.h, h: b.w};
    if (ROT === 270) return {l: b.t, t: W - b.l - b.w, w: b.h, h: b.w};
    if (ROT === 180) return {l: W - b.l - b.w, t: H - b.t - b.h, w: b.w, h: b.h};
    return Object.assign({}, b);
  }
  function fromView(v) {
    const [W, H] = LBL();
    if (ROT === 90) return {l: v.t, t: H - v.l - v.w, w: v.h, h: v.w};
    if (ROT === 270) return {l: W - v.t - v.h, t: v.l, w: v.h, h: v.w};
    if (ROT === 180) return {l: W - v.l - v.w, t: H - v.t - v.h, w: v.w, h: v.h};
    return Object.assign({}, v);
  }
  function clampView(v) {
    const [VW, VH] = VDIM();
    v.w = Math.max(1.5, Math.min(VW, v.w)); v.h = Math.max(1.5, Math.min(VH, v.h));
    v.l = Math.max(0, Math.min(VW - v.w, v.l)); v.t = Math.max(0, Math.min(VH - v.h, v.t));
    return v;
  }

  /* ---------- עריכות ---------- */
  function cleanEdits() {
    const out = {};
    for (const [code, e] of Object.entries(S.edits)) {
      const it = orig(code); if (!it) continue;
      const d = {};
      for (const [k, v] of Object.entries(e)) {
        if (k === "print") { if (v === 0) d.remove = 1; continue; }
        if (k === "bold") { if (!!v !== !!it.bold) d.bold = v ? 1 : 0; continue; }
        if (k === "font") { if (v && v !== (it.font || "")) d.font = v; continue; }
        if (v !== "" && v != null && Math.abs(+v - +it[k]) > 0.05) d[k] = +v;
      }
      if (d.remove) { out[code] = {remove: 1}; continue; }
      if (Object.keys(d).length) out[code] = d;
    }
    return out;
  }
  function snap() { S.hist.push(JSON.stringify(S.edits)); if (S.hist.length > 80) S.hist.shift(); S.fut = []; }
  function change(code, patch) {
    snap();
    S.edits[code] = Object.assign({}, S.edits[code] || {}, patch);
    afterChange();
  }
  function undo() { if (!S.hist.length) return; S.fut.push(JSON.stringify(S.edits)); S.edits = JSON.parse(S.hist.pop()); afterChange(); }
  function redo() { if (!S.fut.length) return; S.hist.push(JSON.stringify(S.edits)); S.edits = JSON.parse(S.fut.pop()); afterChange(); }
  function afterChange() {
    const key = JSON.stringify(cleanEdits());
    if (key !== S.afterKey) S.after = null;
    refresh();
    clearTimeout(S.timer);
    S.timer = setTimeout(livePreview, 1200);
  }
  function refresh() { drawStage(); drawRibbon(); drawStatus(); drawRest(); }
  async function livePreview() {
    const ed = cleanEdits(), key = JSON.stringify(ed), seq = ++S.seq;
    if (!Object.keys(ed).length) { S.after = null; S.afterKey = ""; S.checks = S.checks0; S.live = false; drawStage(); drawStatus(); drawRest(); return; }
    if (key === S.afterKey && S.after) return;
    if (S.dev === "esl") { S.after = null; S.afterKey = ""; drawStage(); drawStatus(); drawRest(); return; }   // שרת התגים מצייר רק עיצוב שמור
    S.live = true; S.err = ""; drawStatus();
    try {
      const r = await preview(ed);
      if (seq !== S.seq) return;
      S.after = r.after_png_b64 || null; S.afterKey = key; S.checks = r.label_check || "old";
    } catch (e) { if (seq === S.seq) S.err = e.message || String(e); }
    if (seq !== S.seq) return;
    S.live = false; drawStage(); drawStatus(); drawRest();
  }

  function reset() {
    S.layout = S.before = S.after = S.checks = S.checks0 = null; S.edits = {}; S.hist = []; S.fut = []; S.sel = null;
    S.err = S.note = ""; S.afterKey = ""; S.rot = null; S.seq++; clearTimeout(S.timer);
  }
  async function open() {
    if (!S.machine || !S.fmt || !S.item) return draw();
    reset(); S.busy = true; draw();
    try {
      const r = await preview(null);
      S.before = r.before_png_b64 || r.preview_png_b64 || null;
      S.layout = r.layout || null;
      S.fonts = Array.isArray(r.fonts) ? r.fonts : [];
      S.note = r.note || "";
      S.angGuess = guessAngle();
      await loadStock().catch(() => {});
      const first = items()[0];
      if (S.dev !== "packer") S.checks0 = S.checks = Array.isArray(r.label_check) ? r.label_check : "old";
      else if (first) {                                         // הבדיקות לפורמט כמו שהוא (מודפס = 1 – בלי שינוי)
        const c = await preview({[first.code]: {print: 1}}).catch(() => null);
        S.checks0 = S.checks = c && c.label_check ? c.label_check : c ? "old" : null;
      }
    } catch (e) { S.err = e.message || String(e); }
    S.busy = false; draw();
  }

  /* ---------- ציור ---------- */
  const blockedCodes = () => {
    const out = new Set();
    if (Array.isArray(S.checks)) for (const c of S.checks) if (c.level === "block") for (const m of String(c.where || "").matchAll(/פריט (\d+)/g)) out.add(m[1]);
    for (const c of localChecks()) if (c.level === "block") out.add(c.code);
    return out;
  };
  const warnCodes = () => new Set(localChecks().filter(c => c.level !== "block").map(c => c.code));
  function checksHtml() {
    const loc = localChecks();
    if (S.checks === "old" && !loc.length) return `<p class="mut">${esc(T("המחשב בחנות עוד בגרסה בלי בדיקות (לפני 1.1.87)"))}</p>`;
    const all = (Array.isArray(S.checks) ? S.checks : []).concat(loc);
    if (!Array.isArray(S.checks) && !loc.length) return "";
    if (!all.length) return `<div class="lb-ok">✓ ${esc(T("אין בעיות במדבקה"))}</div>`;
    const b = all.filter(x => x.level === "block"), w = all.filter(x => x.level !== "block");
    return `<div class="lb-checks">
      ${b.length ? `<div class="lb-stop">${esc(T("לא יישלח למכונה"))} – ${b.length === 1 ? esc(T("חסימה אחת")) : num(b.length) + " " + esc(T("חסימות"))}</div>` : `<div class="lb-ok">✓ ${esc(T("אין חסימות"))}</div>`}
      <ul>${b.concat(w).map(x => `<li class="${x.level === "block" ? "blk" : "wrn"}"><b>${esc(x.level === "block" ? T("חסום") : T("אזהרה"))}</b>
        <span>${esc(x.where || "")}: ${esc(x.msg || "")}</span><span class="mut">${esc(x.fix || "")}</span></li>`).join("")}</ul></div>`;
  }

  function draw() {
    const v = $("#v"); if (!v) return;
    const ms = machines(), fs = S.machine ? formats() : [], its = S.fmt ? itemsOf(S.fmt) : [];
    v.innerHTML = `<div class="lb"><h2>${esc(T("עיצוב מדבקות ותגים"))}</h2>
      <div class="lb-tabs" role="tablist">${DEVS.map(([k, n]) => `<button type="button" role="tab" data-dev="${k}" class="${S.dev === k ? "on" : ""}" aria-selected="${S.dev === k}">${esc(T(n))}</button>`).join("")}</div>
      ${!ms.length ? `<p class="mut">${esc(T(S.dev === "esl" ? "אין עדיין נתונים משרת התגים בחנות." : S.dev === "scale" ? "אין עדיין נתונים מהמשקלים בחנות." : "אין עדיין נתונים ממכונות האריזה בחנות."))}</p>` : `
      <div class="lb-pick">
        <label>${esc(T(W_("m")))}<select id="lbM"><option value="">—</option>${ms.map(m => `<option value="${esc(m)}"${m === S.machine ? " selected" : ""}>${esc(machineLabel(m))}</option>`).join("")}</select></label>
        <label>${esc(T(W_("f")))}<select id="lbF" ${S.machine ? "" : "disabled"}><option value="">—</option>${fs.map(f => `<option value="${f.no}"${+f.no === +S.fmt ? " selected" : ""}>${S.dev === "scale" ? "F" : ""}${f.no}${f.name ? " · " + esc(f.name) : ""} (${f.items} ${esc(T(S.dev === "packer" ? "פריטים" : "מוצרים"))})</option>`).join("")}</select></label>
        <label>${esc(T(W_("i")))}<select id="lbI" ${S.fmt ? "" : "disabled"}><option value="">—</option>${its.map(i => `<option value="${esc(String(i.i))}"${String(i.i) === String(S.item) ? " selected" : ""}>${esc(String(i.i))} · ${esc(itemName(i))}</option>`).join("")}</select></label>
      </div>
      ${S.dev === "esl" ? `<p class="mut lb-devnote">${esc(T("תגים: מזיזים ומשנים גודל וגופן. התמונה מתעדכנת כהערכה – התמונה האמיתית מגיעה כשהעיצוב נשמר (בכרטיס לבעלים), כעיצוב חדש שאף תג לא משתמש בו עדיין."))}</p>`
        : S.dev === "scale" ? `<p class="mut lb-devnote">${esc(T("משקלים: מזיזים, משנים גודל תיבה, מספר שורות ומסתירים. גודל הגופן – לפי הפורמט. פרסום = קודם ניסיון על מוצר אחד, ואחרי הדפסה טובה – לכל המוצרים על הפורמט."))}</p>` : ""}`}
      ${S.busy ? `<p class="lb-busy">${esc(T("מבקש מהמחשב בחנות…"))}</p>` : ""}
      ${S.layout && S.before ? `
        <div class="lb-office">
          <div class="lb-ribbon" id="lbRibbon"></div>
          <div class="lb-desk" id="lbStageBox"></div>
          <div class="lb-statusbar" id="lbStatus"></div>
        </div>
        <div id="lbRest"></div>
        ${S.note ? `<details class="lb-note"><summary>${esc(T("הערות לתצוגה"))}</summary><p class="mut">${esc(S.note)}</p></details>` : ""}
        ` : `<div id="lbRest"></div>`}</div>`;
    bindTop();
    drawRibbon(); drawStage(); drawStatus(); drawRest();
  }
  function drawRest() {
    const el = $("#lbRest"); if (!el) return;
    const n = Object.keys(cleanEdits()).length;
    const sz = sizeEd(), [w0, h0] = LBL0();
    el.innerHTML = `${S.err ? `<p class="lb-err">${esc(S.err)}</p>` : ""}
      ${sz ? `<p class="lb-sizenote">${esc(T("גודל המדבקה ישתנה"))}: ${num(w0 + "×" + h0)} → <b>${num(sz.w + "×" + sz.h)}</b> ${esc(T("מ\"מ"))}. ${esc(T("צריך גליל בגודל הזה במכונה. נשלח רק כ\"לכל המוצרים על הפורמט\"."))}</p>` : ""}
      ${S.dev === "esl" && n ? `<p class="mut lb-wait">${esc(T("בדיקת הצבעים והטקסט הארוך – בחנות, כשהעיצוב נשמר."))}</p>${checksHtml()}`
        : !n || (S.after && JSON.stringify(cleanEdits()) === S.afterKey) ? checksHtml() : `<p class="mut lb-wait">${esc(T("הבדיקות לכל המוצרים – יופיעו כשהתמונה מהחנות תגיע"))}</p>`}`;
  }

  /* ---------- סרגל הכלים (Ribbon) ---------- */
  const btn = (a, icon, label, o = {}) => `<button type="button" class="lb-rb${o.on ? " on" : ""}${o.big ? " big" : ""}" data-a="${a}"${o.off ? " disabled" : ""}${o.on != null ? ` aria-pressed="${!!o.on}"` : ""} title="${esc(T(o.tip || label))}">${ico(icon)}<span>${esc(T(label))}</span></button>`;
  const grp = (label, inner) => `<div class="lb-grp" role="group" aria-label="${esc(T(label))}"><div class="lb-grp-in">${inner}</div><div class="lb-grp-l">${esc(T(label))}</div></div>`;
  const field = (k, label, val, off) => `<label class="lb-fld"><span>${esc(T(label))}</span><input type="number" inputmode="decimal" step="0.5" data-f="${k}" value="${off ? "" : esc(String(val))}"${off ? " disabled" : ""}><i>${esc(T("מ\"מ"))}</i></label>`;
  function drawRibbon() {
    const el = $("#lbRibbon"); if (!el) return;
    const it0 = S.sel != null ? orig(S.sel) : null, it = it0 ? eff(it0) : null, e = it0 ? (S.edits[it0.code] || {}) : {};
    const none = !it0, hidden = e.print === 0, txt = it0 && isText(it0) && !hidden, al = it ? (+it.align === 4 ? 3 : +it.align) : 0;
    const alOk = txt && (S.dev !== "esl" || it0.align != null);
    const anyEd = Object.keys(S.edits).length > 0;
    const tabs = [["home", "בית"], ["image", "תמונה"], ["label", "מדבקה"], ["arrange", "סידור"], ["view", "תצוגה"], ["calib", "כיול"]].filter(([k]) => S.dev === "packer" || (S.dev === "scale" ? true : k !== "calib" && k !== "label"));
    if (!tabs.some(([k]) => k === S.tab)) S.tab = "home";
    const fontOk = txt && S.fonts.length && it0.font != null && it0.font !== "";
    const fontSel = `<label class="lb-fontsel" title="${esc(T(fontOk ? "הגופן של הפריט – רק גופנים שהמכונה מכירה" : S.fonts.length ? "בחרו פריט טקסט" : "בחירת גופן תיפתח אחרי עדכון התוכנה במחשב בחנות"))}">
        <select id="lbFont" ${fontOk ? "" : "disabled"} aria-label="${esc(T("גופן"))}">${fontOk ? S.fonts.map(f => `<option${f === (it.font || it0.font) ? " selected" : ""}>${esc(f)}</option>`).join("") : `<option>${esc(T(S.fonts.length || !txt || S.dev !== "packer" ? "גופן" : "גופן – בקרוב"))}</option>`}</select></label>`;
    let body = "";
    if (S.tab === "home") {
      const lnOk = S.dev === "scale" && it0 && it0.lines != null && !hidden, ln = lnOk ? +(it.lines || it0.lines) : 0;
      body = grp("פעולות", btn("undo", "undo", "בטל", {off: !S.hist.length, tip: "בטל (Ctrl+Z)"}) + btn("redo", "redo", "בצע שוב", {off: !S.fut.length, tip: "בצע שוב (Ctrl+Y)"}) + btn("resetall", "reset", "התחל מחדש", {off: !anyEd}))
        + (S.dev === "scale" ? grp("שורות", `<div class="lb-fontrow">${btn("ln+", "grow", "עוד שורה", {off: !lnOk || ln >= 9, tip: "עוד שורה לטקסט"})}<div class="lb-size" title="${esc(T("כמה שורות המשקל מדפיס בטקסט הזה"))}">${lnOk ? num(ln) : "—"}</div>${btn("ln-", "shrink", "פחות", {off: !lnOk || ln <= 1, tip: "שורה אחת פחות"})}</div>`) : "")
        + grp("גופן", `<div class="lb-fontbox">${fontSel}<div class="lb-fontrow">${btn("fs+", "grow", "הגדל", {off: !txt, tip: "הגדל גופן"})}<div class="lb-size" title="${esc(T("גודל גופן"))}">${txt ? num(it.size) : "—"}</div>${btn("fs-", "shrink", "הקטן", {off: !txt, tip: "הקטן גופן"})}${btn("bold", "bold", "מודגש", {off: !txt, on: txt && !!it.bold})}</div></div>`)
        + grp("יישור", btn("al3", "ar", "ימין", {off: !alOk, on: alOk && al === 3, tip: "יישור לימין"}) + btn("al2", "ac", "מרכז", {off: !alOk, on: alOk && al === 2, tip: "מרכוז"}) + btn("al1", "al", "שמאל", {off: !alOk, on: alOk && al === 1, tip: "יישור לשמאל"}))
        + grp("פריט", (hidden ? btn("show", "eye", "הצג", {tip: "החזר למדבקה"}) : btn("hide", "eyeoff", "הסתר", {off: none, tip: "הסתר מהמדבקה (Delete)"})) + btn("undo1", "revert", "כמו שהיה", {off: none || !S.edits[it0.code], tip: "החזר את הפריט כמו שהיה"}) + btn("next", "next", "הפריט הבא", {tip: "בחר את הפריט הבא"}));
    } else if (S.tab === "image") {
      body = imgRibbon();
    } else if (S.tab === "label") {
      const [W, H] = LBL(), [w0, h0] = LBL0(), st = S.stock || {};
      const ifld = (k, label, val, o = {}) => `<label class="lb-fld"><span>${esc(T(label))}</span><input type="number" inputmode="numeric" step="${o.step || 1}" min="${o.min}" max="${o.max}" data-f="${k}" value="${esc(String(val))}"${o.off ? " disabled" : ""}><i>${esc(T("מ\"מ"))}</i></label>`;
      body = (S.dev === "packer" ? grp("גודל המדבקה", ifld("lw", "רוחב", W, {min: 10, max: 120}) + ifld("lh", "גובה", H, {min: 10, max: 200})
          + btn("size0", "revert", "כמו בפורמט", {off: !sizeEd(), tip: `${T("הגודל שבפורמט היום")}: ${w0}×${h0} ${T("מ\"מ")}`}))
          : grp("גודל המדבקה", `<p class="lb-caltip">${num(w0 + "×" + h0)} ${esc(T("מ\"מ – במשקל הגודל נקבע בפורמט"))}</p>`))
        + grp("צורה", btn("sh-rect", "srect", "מרובעת", {on: !st.shape || st.shape === "rect", tip: "פינות חדות"})
          + btn("sh-rounded", "sround", "פינות מעוגלות", {on: st.shape === "rounded"})
          + btn("sh-round", "scircle", "עגולה", {on: st.shape === "round", tip: "עגולה או אליפסה – לפי הרוחב והגובה"})
          + (st.shape === "rounded" ? ifld("rad", "רדיוס פינה", st.r || 3, {min: 0.5, max: 30, step: 0.5}) : ""))
        + grp("מה זה עושה", `<p class="lb-caltip">${esc(T("הגודל נכתב לפורמט במכונה (רק בפרסום, באישור). הצורה – של הגליל: לתצוגה, לאזהרה על פריט שיוצא מהמדבקה, ולמסגרת במצלמת הכיול."))}</p>`);
    } else if (S.tab === "arrange") {
      const v = it0 && !hidden ? toView(boxOf(it)) : null, [VW] = VDIM(), fx = !it0 || fixedSize(it0) || hidden;
      body = grp("הזזה", `<div class="lb-arrows">${btn("mv-u", "up", "למעלה")}${btn("mv-r", "right", "ימינה")}${btn("mv-l", "left", "שמאלה")}${btn("mv-d", "down", "למטה")}</div>`.replace(/<button/g, none || hidden ? "<button disabled" : "<button"))
        + grp("מיקום", field("r", "מימין", v ? r1(VW - v.l - v.w) : "", !v) + field("t", "מלמעלה", v ? r1(v.t) : "", !v))
        + grp("גודל", field("w", "רוחב", v ? r1(v.w) : "", fx) + field("h", "גובה", v ? r1(v.h) : "", fx))
        + grp("בחירה", btn("next", "next", "הפריט הבא") + btn("desel", "fit", "בטל בחירה", {off: none}));
    } else if (S.tab === "calib") {
      const pr = S.prof, st = !pr ? "estimated" : pr.status;
      const stHe = {estimated: "משוערת – עוד לא כוילה", background: "יש רקע של הגליל, בלי כיול", calibrated: "מכוילת לפי צילום"}[st] || st;
      const when = pr && pr.calib && pr.calib.at ? new Date(pr.calib.at).toLocaleDateString("he-IL") : "";
      body = grp("מצב", `<div class="lb-calst ${esc(st)}"><b>${esc(T(stHe))}</b>${when ? `<span class="mut">${esc(T("כיול אחרון"))} ${num(when)}</span>` : ""}${pr && pr.calib && pr.calib.score != null ? `<span class="mut">${esc(T("התאמה"))} ${num(Math.round(pr.calib.score * 100) + "%")}</span>` : ""}</div>`)
        + grp("כיול", btn("cal-print", "camera", "צלם מדבקה מודפסת", {off: !!S.calBusy, tip: "מצלמים מדבקה שהמכונה הדפיסה – התצוגה מתיישרת לפיה"}) + btn("cal-bg", "image", "צלם גליל ריק", {off: !!S.calBusy, tip: "מצלמים מדבקה ריקה מהגליל – הרקע המודפס מראש נכנס לתצוגה"}))
        + grp("עזרה", `<p class="lb-caltip">${esc(T("מדבקה אחת שטוחה, ישר מלמעלה, כל המדבקה בתמונה, אור אחיד. כיול – בעלים או מנהל."))}</p>`);
    } else {
      body = grp("זום", btn("z-", "zout", "הקטן", {off: S.zoom <= ZOOMS[0]}) + `<div class="lb-size">${num(Math.round(S.zoom * 100) + "%")}</div>` + btn("z+", "zin", "הגדל", {off: S.zoom >= ZOOMS[ZOOMS.length - 1]}) + btn("zfit", "fit", "התאם", {tip: "התאם לרוחב המסך"}))
        + grp("תצוגה", btn("rot", "rot", "סובב") + btn("orig", "cmp", "המקור", {tip: "החזק כדי לראות את המדבקה המקורית"}))
        + grp("הצג", btn("rulers", "ruler", "סרגלים", {on: S.rulers}) + btn("grid", "grid", "קווי רשת", {on: S.grid}));
    }
    el.innerHTML = `<div class="lb-docline"><span class="lb-docname">${S.design ? esc(S.design.name) : esc(T("עיצוב חדש – לא נשמר"))}${dirty() ? ` <b class="lb-dirty">● ${esc(T("שינויים שלא נשמרו"))}</b>` : S.design ? ` <span class="mut">✓ ${esc(T("נשמר"))}</span>` : ""}</span>
        <span class="lb-qa">
          <button type="button" class="lb-qb" data-a="open" title="${esc(T("פתח עיצוב שמור"))}">${ico("open")}<span>${esc(T("פתח"))}</span></button>
          <button type="button" class="lb-qb${dirty() ? " dirty" : ""}" data-a="save" title="${esc(T("שמור את העיצוב (Ctrl+S)"))}">${ico("save")}<span>${esc(T("שמור"))}</span></button>
          <button type="button" class="lb-qb pub" data-a="publish" ${Object.keys(cleanEdits()).length || sizeEd() || (S.imgs || []).length || (S.dev === "scale" && scaleTrial()) ? "" : "disabled"} title="${esc(T(S.dev === "esl" ? "שמירת העיצוב בשרת התגים – באישור הבעלים" : S.dev === "scale" ? "ניסיון על מוצר אחד או כל הפורמט – באישור הבעלים" : "שליחת הפורמט למכונה – באישור הבעלים"))}">${ico("send")}<span>${esc(T("פרסם"))}</span></button>
        </span></div>
      <div class="lb-rtabs" role="tablist">${tabs.map(([k, n]) => `<button type="button" role="tab" class="${S.tab === k ? "on" : ""}" aria-selected="${S.tab === k}" data-tab="${k}">${esc(T(n))}</button>`).join("")}</div>
      <div class="lb-rbody">${body}</div>`;
    el.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { S.tab = b.dataset.tab; drawRibbon(); if (S.tab === "calib") loadProfile(); });
    const fs = el.querySelector("#lbFont");
    if (fs && !fs.disabled) fs.onchange = () => { const c = orig(S.sel); if (c) change(c.code, {font: fs.value}); };
    el.querySelectorAll("[data-a]").forEach(b => { if (b.dataset.a !== "orig") b.onclick = () => act(b.dataset.a); });
    el.querySelectorAll("input[data-f]").forEach(inp => inp.onchange = () => { if (inp.value !== "") setField(inp.dataset.f, +inp.value); });
    const o = el.querySelector('[data-a="orig"]');
    if (o) {
      const set = v => { if (S.orig !== v) { S.orig = v; drawStage(); o.classList.toggle("on", v); } };
      o.onpointerdown = ev => { ev.preventDefault(); set(true); };
      ["pointerup", "pointerleave", "pointercancel"].forEach(t => o.addEventListener(t, () => set(false)));
    }
  }
  function setField(k, val) {
    if (k === "lw" || k === "lh") return setSize(k === "lw" ? val : null, k === "lh" ? val : null);
    if (k === "rad") return setShape("rounded", Math.max(0.5, Math.min(30, Math.round(val * 2) / 2)));
    const it0 = orig(S.sel); if (!it0) return;
    const it = eff(it0), v = toView(boxOf(it)), [VW] = VDIM();
    if (k === "r") v.l = VW - val - v.w; else if (k === "t") v.t = val; else if (k === "w") { const r = v.l + v.w; v.w = val; v.l = r - val; } else if (k === "h") v.h = val;
    change(it0.code, fromBox(fromView(clampView(v)), it));
  }
  function setSize(w, h) {
    const [W, H] = LBL(), [w0, h0] = LBL0();
    w = Math.round(w == null ? W : w); h = Math.round(h == null ? H : h);
    if (!(w >= 10 && w <= 120 && h >= 10 && h <= 200)) { toast(T("גודל לא סביר – רוחב 10–120, גובה 10–200 מ\"מ")); return drawRibbon(); }
    snap();
    if (w === +w0 && h === +h0) delete S.edits._label; else S.edits._label = {w, h};
    afterChange();
    if (localChecks().some(c => c.level === "block")) toast(T("יש פריטים שיוצאים מהמדבקה – מסומנים באדום"));
  }
  async function setShape(shape, r) {
    S.stock = {shape, r: shape === "rounded" ? (r != null ? r : (S.stock.shape === "rounded" && +S.stock.r) || 3) : 0};
    refresh();
    const {error} = await sb.from("label_stocks").upsert({tenant_id: STORE.tenant_id, store_id: STORE.id, device_kind: S.dev,
      machine: S.machine, format: String(S.fmt), shape: S.stock.shape, radius_mm: S.stock.r}, {onConflict: "store_id,device_kind,machine,format"});
    toast(error ? T("הצורה לא נשמרה: ") + error.message : T("צורת הגליל נשמרה לפורמט הזה"));
  }
  async function loadStock() {
    S.stock = {shape: "rect", r: 0};
    const {data} = await sb.from("label_stocks").select("format,shape,radius_mm").eq("store_id", STORE.id)
      .eq("device_kind", S.dev).eq("machine", S.machine).in("format", [String(S.fmt), "*"]);
    const row =(data || []).find(r => r.format === String(S.fmt)) || (data || []).find(r => r.format === "*");
    if (row) S.stock = {shape: row.shape, r: +row.radius_mm || 0};
  }
  function select(code) { S.sel = code; drawStage(); drawRibbon(); drawStatus(); }
  function act(a) {
    if (a === "save") return saveDesign(false);
    if (a === "open") return openDesigns();
    if (a === "publish") return publishDlg();
    if (a === "cal-print" || a === "cal-bg") return calibrate(a === "cal-print" ? "calibrate" : "background");
    if (a === "size0") { if (!S.edits._label) return; snap(); delete S.edits._label; return afterChange(); }
    if (a.startsWith("sh-")) return setShape(a.slice(3));
    if (a.startsWith("img-")) return imgAct(a);
    if (a === "undo") return undo();
    if (a === "redo") return redo();
    if (a === "resetall") { if (!Object.keys(S.edits).length) return; snap(); S.edits = {}; return afterChange(); }
    if (a === "next") { const its = items(); if (!its.length) return; const i = its.findIndex(x => String(x.code) === String(S.sel)); return select(its[(i + 1) % its.length].code); }
    if (a === "desel") return select(null);
    if (a === "z+" || a === "z-") { const i = ZOOMS.findIndex(z => z >= S.zoom - 0.01); S.zoom = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + (a === "z+" ? 1 : -1)))]; drawStage(); drawRibbon(); drawStatus(); return; }
    if (a === "zfit") { S.zoom = 1; drawStage(); drawRibbon(); drawStatus(); return; }
    if (a === "rot") { S.rot = (viewRot() + 90) % 360; drawStage(); drawRibbon(); return; }
    if (a === "rulers") { S.rulers = !S.rulers; drawStage(); drawRibbon(); return; }
    if (a === "grid") { S.grid = !S.grid; drawStage(); drawRibbon(); return; }
    const it0 = orig(S.sel); if (!it0) return;
    const it = eff(it0), code = it0.code;
    if (a === "show") return change(code, {print: 1});
    if (a === "hide") return change(code, {print: 0});
    if (a === "bold") return change(code, {bold: it.bold ? 0 : 1});
    if (a === "ln-" || a === "ln+") return change(code, {lines: Math.max(1, Math.min(9, Math.round(+(it.lines || it0.lines || 1)) + (a === "ln+" ? 1 : -1)))});
    if (a === "fs-" || a === "fs+") return change(code, {size: Math.max(5, Math.min(72, Math.round(+it.size) + (a === "fs+" ? 1 : -1)))});
    if (/^al\d$/.test(a)) return change(code, {align: +a.slice(2)});
    if (a === "undo1") { if (!S.edits[code]) return; snap(); delete S.edits[code]; return afterChange(); }
    if (a.startsWith("mv-")) return nudge(a.slice(3), 0.5);
  }
  function nudge(dir, st) {
    const it0 = orig(S.sel); if (!it0 || (S.edits[it0.code] || {}).print === 0) return;
    const it = eff(it0), v = toView(boxOf(it));
    const [dx, dy] = ({r: [st, 0], l: [-st, 0], u: [0, -st], d: [0, st]})[dir];
    v.l += dx; v.t += dy;
    change(it0.code, fromBox(fromView(clampView(v)), it));
  }

  /* ---------- חלון (dialog) ---------- */
  function dlg(html, wire) {
    let d = $("#lbDlg");
    if (!d) { d = document.createElement("dialog"); d.id = "lbDlg"; d.className = "lb-dlg"; document.body.appendChild(d); }
    d.innerHTML = `<button type="button" class="lb-x" data-close aria-label="${esc(T("סגור"))}">✕</button>${html}`;
    d.querySelectorAll("[data-close]").forEach(b => b.onclick = () => d.close());
    if (!d.open) { try { d.showModal(); } catch (_) { d.setAttribute("open", ""); } }
    if (wire) wire(d);
    return d;
  }
  const closeDlg = () => { const d = $("#lbDlg"); if (d && d.open) d.close(); };
  const say = (d, msg, cls) => { const b = d.querySelector(".lb-dmsg"); if (b) { b.className = "lb-dmsg " + (cls || ""); b.textContent = msg; } };

  /* ---------- שמירה ופתיחה של עיצובים (label_designs, 0355) ---------- */
  const dirty = () => JSON.stringify(S.edits) !== S.savedKey;
  function saveDesign(asNew) {
    if (S.design && !asNew) return writeDesign(S.design.name, S.design.id);
    const f = formats().find(x => +x.no === +S.fmt);
    const def = `${T("פורמט")} ${S.fmt}${f && f.name ? " " + f.name : ""} – ${new Date().toLocaleDateString("he-IL")}`;
    dlg(`<h3>${esc(T("שמירת העיצוב"))}</h3>
      <p class="mut">${esc(T("העיצוב נשמר בענן – אפשר לחזור אליו, להמשיך לערוך ולפרסם אחר כך. שום דבר לא נשלח למכונה."))}</p>
      <label class="lb-dfield">${esc(T("שם"))}<input id="lbDName" maxlength="60" value="${esc(S.design && asNew ? S.design.name + " " + T("(עותק)") : def)}"></label>
      <p class="lb-dmsg"></p>
      <div class="lb-dbtns"><button type="button" class="btn" data-close>${esc(T("ביטול"))}</button><button type="button" class="btn amber" id="lbDSave">${esc(T("שמור"))}</button></div>`,
      d => { const i = d.querySelector("#lbDName"); i.focus(); i.select();
        d.querySelector("#lbDSave").onclick = async () => { const n = i.value.trim(); if (!n) return say(d, T("צריך שם"), "bad"); await writeDesign(n, null, d); }; });
  }
  async function writeDesign(name, id, d) {
    const row = {machine: S.machine, format: String(S.fmt), item: S.item != null ? String(S.item) : null, name, edits: S.edits};
    try {
      let r;
      if (id) r = await sb.from("label_designs").update(row).eq("id", id).select("id,name").single();
      else r = await sb.from("label_designs").insert(Object.assign({tenant_id: STORE.tenant_id, store_id: STORE.id, device_kind: S.dev}, row)).select("id,name").single();
      if (r.error) throw new Error(r.error.message);
      S.design = {id: r.data.id, name: r.data.name}; S.savedKey = JSON.stringify(S.edits);
      if (d) d.close();
      drawRibbon(); toast(T("העיצוב נשמר"));
    } catch (e) { if (d) say(d, T("לא נשמר: ") + (e.message || e), "bad"); else toast(T("לא נשמר: ") + (e.message || e)); }
  }
  function toast(msg) {
    const el = $("#lbStatus"); if (!el) return;
    let t = el.querySelector(".lb-toast"); if (!t) { t = document.createElement("span"); t.className = "lb-toast"; el.prepend(t); }
    t.textContent = msg; clearTimeout(toast.t); toast.t = setTimeout(() => t.remove(), 3500);
  }
  async function openDesigns() {
    const d = dlg(`<h3>${esc(T("עיצובים שמורים"))}</h3><p class="mut">${esc(T("טוען…"))}</p>`);
    const {data, error} = await sb.from("label_designs").select("id,name,format,item,edits,updated_at,action_id")
      .eq("store_id", STORE.id).eq("device_kind", S.dev).eq("machine", S.machine).order("updated_at", {ascending: false}).limit(60);
    if (!d.open) return;
    const rows = data || [];
    dlg(`<h3>${esc(T("עיצובים שמורים"))} – ${esc(T(W_("m")))} ${num(S.machine)}</h3>
      ${error ? `<p class="lb-err">${esc(error.message)}</p>` : !rows.length ? `<p class="mut">${esc(T("עוד אין עיצובים שמורים. עורכים מדבקה ולוחצים \"שמור\"."))}</p>` : `
      <ul class="lb-dlist">${rows.map(r => `<li><button type="button" class="lb-dopen" data-id="${esc(r.id)}">
          <b>${esc(r.name)}</b><span class="mut">${esc(T("פורמט"))} ${num(r.format)} · ${num(Object.keys(r.edits || {}).length)} ${esc(T("פריטים שונו"))} · ${num(new Date(r.updated_at).toLocaleString("he-IL", {dateStyle: "short", timeStyle: "short"}))}${r.action_id ? " · " + esc(T("נשלח לפרסום")) : ""}</span></button>
          <button type="button" class="lb-ddel" data-del="${esc(r.id)}" aria-label="${esc(T("מחק"))} ${esc(r.name)}" title="${esc(T("מחק"))}">✕</button></li>`).join("")}</ul>`}
      <p class="lb-dmsg"></p>
      ${S.design ? `<div class="lb-dbtns"><button type="button" class="btn" id="lbSaveAs">${esc(T("שמור עותק בשם אחר"))}</button></div>` : ""}`, d2 => {
        d2.querySelectorAll("[data-id]").forEach(b => b.onclick = () => { const r = rows.find(x => x.id === b.dataset.id); d2.close(); loadDesign(r); });
        d2.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
          const r = rows.find(x => x.id === b.dataset.del);
          if (!confirm(T("למחוק את העיצוב") + ` "${r.name}"?`)) return;
          const {error: e2} = await sb.from("label_designs").delete().eq("id", r.id);
          if (e2) return say(d2, e2.message, "bad");
          if (S.design && S.design.id === r.id) { S.design = null; drawRibbon(); }
          openDesigns();
        });
        const sa = d2.querySelector("#lbSaveAs"); if (sa) sa.onclick = () => saveDesign(true);
      });
  }
  async function loadDesign(r) {
    if (dirty() && Object.keys(S.edits).length && !confirm(T("יש שינויים שלא נשמרו. לפתוח בכל זאת?"))) return;
    S.fmt = r.format; const its = itemsOf(S.fmt);
    S.item = r.item && its.some(i => String(i.i) === String(r.item)) ? r.item : (its[0] || {}).i;
    await open();
    S.design = {id: r.id, name: r.name};
    S.edits = JSON.parse(JSON.stringify(r.edits || {})); S.savedKey = JSON.stringify(S.edits); S.hist = []; S.fut = [];
    const lost = Object.keys(S.edits).filter(c => c !== "_label" && !orig(c));
    lost.forEach(c => delete S.edits[c]);
    afterChange();
    if (lost.length) toast(T("פריטים שכבר לא בפורמט לא נטענו: ") + lost.join(", "));
  }

  /* ---------- פרסום: כרטיס "מה ישתנה" לבעלים (packer_change) ---------- */
  const KEY_HE = {x: "מיקום x", y: "מיקום y", w: "רוחב", h: "גובה", size: "גודל גופן", bold: "מודגש", align: "יישור", font: "גופן", lines: "שורות", remove: "מוסתר"};
  const showVal = (k, v) => k === "bold" || k === "remove" ? (v ? "כן" : "לא") : k === "align" ? ({1: "שמאל", 2: "מרכז", 3: "ימין", 4: "ימין"}[+v] || v) : String(v);
  function changeRows(ed, where0) {
    return Object.entries(ed).map(([code, e]) => {
      const it = orig(code) || {};
      const keys = Object.keys(e);
      return {where: `${where0} · ${it.what || T("פריט")} (${code})`, field: keys.map(k => KEY_HE[k] || k).join(", "),
              from: e.remove ? "מודפס" : keys.map(k => showVal(k, k === "bold" ? !!it.bold : it[k] == null ? "" : it[k])).join(", "),
              to: e.remove ? "לא מודפס" : keys.map(k => showVal(k, e[k])).join(", ")};
    });
  }
  async function publishDlg() {
    if (S.dev === "scale") { const sc = await loadSc().catch(() => null); if (sc && sc[S.machine]) S.sc = sc; }   // מצב הפורמט הזמני – עדכני
    const ed = cleanEdits(), n = Object.keys(ed).length, sz = sizeEd(), ni = (S.imgs || []).length;
    if (!n && !sz && !ni && !(S.dev === "scale" && scaleTrial())) return;
    if (S.dev === "packer" && ni && !n && !sz) return toast(T("תמונה במכונות האריזה – עוד לא נשלחת מהעורך (במשקלים ובתגים – כן)"));
    if (S.dev !== "packer") return publishDevDlg(ed);
    const fresh = !n || (S.after && JSON.stringify(ed) === S.afterKey);
    const blocks = (fresh && Array.isArray(S.checks) ? S.checks.filter(c => c.level === "block").length : 0)
      + localChecks().filter(c => c.level === "block").length;
    const its = itemsOf(S.fmt), sample = its.find(i => String(i.i) === String(S.item));
    const hasFont = Object.values(ed).some(e => e.font);
    const own = owner();
    dlg(`<h3>${esc(T("פרסום הפורמט למכונה"))}</h3>
      <p>${esc(T("מכונה"))} ${num(S.machine)} · ${esc(T("פורמט"))} ${num(S.fmt)}${n ? ` · ${num(n)} ${esc(T(n === 1 ? "פריט שונה" : "פריטים שונו"))}` : ""}${sz ? ` · ${esc(T("גודל"))} ${num(LBL0().join("×"))} → ${num(sz.w + "×" + sz.h)} ${esc(T("מ\"מ"))}` : ""}</p>
      ${sz ? `<p class="lb-sizenote">${esc(T("שינוי גודל – רק לכל המוצרים על הפורמט, ורק כשיש במכונה גליל בגודל החדש. המכונה עוצרת אם פריט יוצא מהגודל."))}</p>` : ""}
      ${!fresh ? `<p class="lb-err">${esc(T("הבדיקות מהחנות עוד לא הגיעו לעיצוב הזה – מחכים רגע ומנסים שוב."))}</p>` : blocks ? `<p class="lb-err">${esc(T("יש חסימה במדבקה – לא נשלח למכונה. לתקן קודם (הפריט במסגרת אדומה)."))}</p>` : ""}
      ${hasFont && !S.fonts.length ? `<p class="lb-err">${esc(T("שינוי גופן ייתמך אחרי עדכון התוכנה בחנות."))}</p>` : ""}
      <fieldset class="lb-dchoice"><legend>${esc(T("איך לפרסם"))}</legend>
        <label${sz ? ` class="off" title="${esc(T("שינוי גודל – לא בניסיון"))}"` : ""}><input type="radio" name="lbHow" value="trial"${sz ? " disabled" : " checked"}> <b>${esc(T("ניסיון על מוצר אחד"))}</b>
          <span class="mut">${esc(sample ? itemName(sample) : "")} – ${esc(T("פורמט זמני רק למוצר הזה. מדפיסים מדבקה, בודקים, ואז מחליטים."))}</span></label>
        <label><input type="radio" name="lbHow" value="all"${sz ? " checked" : ""}> <b>${esc(T("לכל המוצרים על הפורמט"))}</b>
          <span class="mut">${num(its.length)} ${esc(T("מוצרים במכונה על פורמט"))} ${num(S.fmt)} ${esc(T("ישתנו."))}</span></label>
      </fieldset>
      <label class="lb-dcheck" id="lbAtM"><input type="checkbox" id="lbAtMachine"> ${esc(T("אני ליד המכונה, ואף אחד לא מדפיס עכשיו את המוצר הזה"))}</label>
      <p class="mut">${esc(T("בחנות תמיד: גיבוי → כתיבה → קריאה חוזרת ואימות. החסימות נבדקות שוב לפני הכתיבה."))} ${own ? "" : esc(T("הבקשה תגיע לבעלים לאישור."))}</p>
      <p class="lb-dmsg"></p>
      <div class="lb-dbtns"><button type="button" class="btn" data-close>${esc(T("ביטול"))}</button>
        <button type="button" class="btn amber" id="lbPub" ${!fresh || blocks ? "disabled" : ""}>${esc(T(own ? "פרסם עכשיו" : "שלח לאישור הבעלים"))}</button></div>`, d => {
      const how = () => d.querySelector("input[name=lbHow]:checked").value;
      const sync = () => { d.querySelector("#lbAtM").hidden = how() !== "trial"; };
      d.querySelectorAll("input[name=lbHow]").forEach(r => r.onchange = sync); sync();
      d.querySelector("#lbPub").onclick = () => doPublish(d, how(), ed);
    });
  }
  /* ---------- פרסום למשקל ולתג (10/12) ----------
     משקל: כרטיס scale_format, op=temp_create – פורמט זמני עם השינויים, רק למוצר לדוגמה (ניסיון; ב"חבר": להשאיר / להחזיר).
       השינויים נשלחים כמו ב-SF.edit_elements: נקודות (8 לכל מ"מ), top מלמעלה, visible, lines.
     תג: כרטיס esl_design, action=edit – העיצוב הקיים + השינויים נשמר במשבצת פנויה. אף תג לא משתנה. */
  function scaleElements(ed) {
    const H8 = Math.round(LBL0()[1] * 8), out = {};
    for (const [code, e] of Object.entries(ed)) {
      const it = orig(code) || {};
      if (e.remove) { out[code] = {visible: false}; continue; }
      const c = {};
      if (e.x != null) c.x = Math.round(+e.x * 8);
      if (e.w != null) c.w = Math.round(+e.w * 8);
      if (e.h != null) c.h = Math.round(+e.h * 8);
      if (e.y != null || e.h != null) c.top = H8 - Math.round((e.y != null ? +e.y : +it.y) * 8) - Math.round((e.h != null ? +e.h : +it.h) * 8);
      if (e.lines != null) c.lines = +e.lines;
      if (Object.keys(c).length) out[code] = c;
    }
    return out;
  }
  function eslEdits(ed) {
    const Hp = (S.layout.px || [0, 128])[1], out = {};
    for (const [code, e] of Object.entries(ed)) {
      const it = orig(code) || {};
      if (e.remove) { out[code] = {remove: 1}; continue; }
      const c = {};
      if (e.x != null) c.x = Math.round(+e.x / EU);
      if (e.w != null && !it.fixed) c.width = Math.max(1, Math.round(+e.w / EU));
      if (e.h != null) c.height = Math.max(1, Math.round(+e.h / EU));
      if (e.y != null || e.h != null) c.y = Math.round(Hp - ((e.y != null ? +e.y : +it.y) + (e.h != null ? +e.h : +it.h)) / EU);
      if (e.size != null) c.fontsize = Math.round(+e.size);
      if (e.bold != null) c.fontstyle = e.bold ? 2 : 0;
      if (e.align != null && it.align != null) c.alignment = +e.align;
      if (Object.keys(c).length) out[code] = c;
    }
    return out;
  }
  /* משקל – "לכל המוצרים על הפורמט": אחרי ניסיון מוצלח. הפורמט הזמני (העיצוב שנוסה והודפס) נשאר (keep),
     ושאר המוצרים שעל הפורמט המקורי עוברים אליו (assign, עד 50 בכרטיס; בחנות: ניסיון על מוצר אחד → השאר → אימות).
     הפורמט המקורי עצמו לא משתנה – להחזרה: unassign / restore. */
  function scaleTrial() {
    const sc = (S.sc || {})[S.machine] || {}, src = "F" + S.fmt, t = sc.temp;
    if (t && t.slot && !t.restored && !t.failed && String(t.source || t.orig_fmt || "").toUpperCase() === src) return {slot: t.slot, plu: t.plu, kept: false};
    const k = (sc.kept || []).slice().reverse().find(x => String(x.orig_fmt || "").toUpperCase() === src);
    return k ? {slot: k.slot, plu: k.plu, kept: true} : null;
  }
  function publishDevDlg(ed) {
    const n = Object.keys(ed).length, own = owner(), scale = S.dev === "scale", ni = (S.imgs || []).length;
    const its = itemsOf(S.fmt), sample = its.find(i => String(i.i) === String(S.item));
    const fresh = !scale || !n || (S.after && JSON.stringify(ed) === S.afterKey);
    const blocks = (fresh && Array.isArray(S.checks) ? S.checks.filter(c => c.level === "block").length : 0) + localChecks().filter(c => c.level === "block").length;
    const tr = scale ? scaleTrial() : null, rest = tr ? its.filter(i => String(i.i) !== String(tr.plu)) : [];
    dlg(`<h3>${esc(T(scale ? "פרסום הפורמט למשקל" : "שמירת עיצוב התג"))}</h3>
      <p>${esc(T(W_("m")))} ${num(S.machine)} · ${esc(T(W_("f")))} ${num((scale ? "F" : "") + S.fmt)} · ${num(n)} ${esc(T(n === 1 ? "פריט שונה" : "פריטים שונו"))}${ni ? ` · ${num(ni)} ${esc(T(ni === 1 ? "תמונה" : "תמונות"))}` : ""}</p>
      ${ni ? `<p class="mut">${esc(T(scale ? "התמונה נשלחת בדיוק כמו בעורך – בנקודות של המשקל, במשבצת תמונה פנויה בפורמט הזמני." : "התמונה נשלחת בדיוק כמו בעורך – קובץ לכל צבע, ברכיב לוגו בעיצוב החדש."))}${scale && ni > 1 ? " " + esc(T("במשקל – תמונה אחת בכל פרסום (הראשונה).")) : ""}</p>` : ""}
      ${scale ? `<fieldset class="lb-dchoice"><legend>${esc(T("איך לפרסם"))}</legend>
        <label><input type="radio" name="lbHow" value="trial" checked> <b>${esc(T("ניסיון על מוצר אחד"))}</b>
          <span class="mut">${num(S.item)} ${esc(sample ? itemName(sample) : "")} – ${esc(T("פורמט זמני עם העיצוב רק למוצר הזה. שאר המוצרים לא משתנים. מדפיסים מדבקה ובודקים."))}</span></label>
        <label${tr ? "" : ` class="off"`}><input type="radio" name="lbHow" value="all"${tr && rest.length ? "" : " disabled"}> <b>${esc(T("לכל המוצרים על הפורמט"))}</b>
          <span class="mut">${tr ? `${num(rest.length)} ${esc(T("מוצרים על"))} F${num(S.fmt)} ${esc(T("יעברו לפורמט"))} ${num(tr.slot)} – ${esc(T("העיצוב שנוסה על מוצר"))} ${num(tr.plu)}. ${esc(T("רק אחרי שהמדבקה שלו הודפסה ונראית טוב. העריכות שבמסך עכשיו לא נכנסות – רק מה שנוסה."))}`
            : esc(T("קודם ניסיון על מוצר אחד והדפסת מדבקה. אחרי שהיא טובה – חוזרים לכאן ובוחרים באפשרות הזו."))}</span></label>
      </fieldset>`
        : `<p>${esc(T("העיצוב"))} ${num(S.fmt)} ${esc(T("+ השינויים נשמר בשרת התגים כעיצוב חדש, במשבצת פנויה."))}</p>
      <fieldset class="lb-dchoice"><legend>${esc(T("ואחרי השמירה"))}</legend>
        <label><input type="radio" name="lbHow" value="save" checked> <b>${esc(T("רק לשמור"))}</b> <span class="mut">${esc(T("אף תג לא משתנה. רואים את התמונה האמיתית ומחליטים."))}</span></label>
        <label${own ? "" : ` class="off"`}><input type="radio" name="lbHow" value="apply"${own && its.length ? "" : " disabled"}> <b>${esc(T("לשמור ולהחליף בתגים"))}</b>
          <span class="mut">${num(its.length)} ${esc(T("מוצרים שמוצגים היום בעיצוב"))} ${num(S.fmt)} ${esc(T("יעברו לעיצוב החדש – כרטיס נפרד אחרי השמירה. מוצר שיש לו גם תג מסוג אחר – מדולג."))}${own ? "" : " " + esc(T("(רק לבעלים)"))}</span></label>
      </fieldset>`}
      ${!fresh ? `<p class="lb-err">${esc(T("הבדיקות מהחנות עוד לא הגיעו לעיצוב הזה – מחכים רגע ומנסים שוב."))}</p>` : blocks ? `<p class="lb-err">${esc(T("יש חסימה במדבקה – לתקן קודם (הפריט במסגרת אדומה)."))}</p>` : ""}
      ${scale ? `<label class="lb-dcheck"><input type="checkbox" id="lbAtMachine"> ${esc(T("אני ליד המשקל, ואף אחד לא שוקל עכשיו את המוצרים האלה"))}</label>` : ""}
      <p class="mut">${esc(T(scale ? "בחנות תמיד: גיבוי → ניסיון על מוצר אחד → קריאה חוזרת ואימות. החסימות נבדקות שוב לפני הכתיבה." : "בחנות: רק משבצת פנויה, גיבוי, קריאה חוזרת ותמונה אמיתית מהשרת."))} ${own ? "" : esc(T("הבקשה תגיע לבעלים לאישור."))}</p>
      <div class="lb-pubimg"></div>
      <p class="lb-dmsg"></p>
      <div class="lb-dbtns"><button type="button" class="btn" data-close>${esc(T("ביטול"))}</button>
        <button type="button" class="btn amber" id="lbPub" ${(!fresh || blocks) ? "disabled" : ""}>${esc(T(own ? (scale ? "שלח למשקל" : "שמור בשרת התגים") : "שלח לאישור הבעלים"))}</button></div>`,
      d => {
        const how = () => (d.querySelector("input[name=lbHow]:checked") || {}).value;
        const b = d.querySelector("#lbPub");
        if (scale && !n && tr && rest.length) d.querySelector("input[value=all]").checked = true;
        const sync = () => { if (scale) b.disabled = how() === "all" ? false : (!fresh || !!blocks || (!n && !ni)); };
        d.querySelectorAll("input[name=lbHow]").forEach(r => r.onchange = sync); sync();
        b.onclick = () => scale && how() === "all" ? doScaleAll(d, tr, rest) : doPublishDev(d, ed, how());
      });
  }
  /* כרטיס לבעלים + אישור (בעלים) + המתנה לתוצאה מהחנות. מחזיר {state, result} או {pending:true} */
  async function sendCard(kind, title, changes, payload) {
    const {data: ins, error} = await sb.from("friend_actions").insert({tenant_id: STORE.tenant_id, store_id: STORE.id, kind,
      title: title.slice(0, 200), summary: T("מעורך המדבקות") + (S.design ? `: ${S.design.name}` : ""), changes, payload}).select("id").single();
    if (error) throw new Error(error.message);
    if (!owner()) return {pending: true, id: ins.id};
    const {data: dd, error: e2} = await sb.rpc("friend_decide", {p_action: ins.id, p_approve: true});
    if (e2) throw new Error(e2.message);
    if (!dd || dd.status !== "applied") throw new Error((dd && dd.error) || T("לא בוצע"));
    return Object.assign(await waitTask(dd.result && dd.result.task_id, 600), {id: ins.id});
  }
  async function doScaleAll(d, tr, rest) {
    if (!d.querySelector("#lbAtMachine").checked) return say(d, T("קודם לאשר שאתם ליד המשקל"), "bad");
    const b = d.querySelector("#lbPub"); b.disabled = true;
    const label = `${T("משקל")} ${S.machine}`, src = "F" + S.fmt;
    const chunks = []; for (let i = 0; i < rest.length; i += 50) chunks.push(rest.slice(i, i + 50));
    try {
      if (!tr.kept) {
        say(d, T("שלב 1: הפורמט הזמני נשאר למוצר הניסיון…"));
        const r = await sendCard("scale_format", `${label}: ${T("להשאיר את")} ${tr.slot} ${T("למוצר")} ${tr.plu} (${T("לפני מעבר כל הפורמט")})`,
          [{where: `${label} · ${T("מוצר")} ${tr.plu}`, field: T("פורמט"), from: tr.slot + " " + T("(זמני)"), to: tr.slot + " " + T("(קבוע)")}],
          {op: "keep", machine: S.machine});
        if (!r.pending && r.state !== "done") throw new Error(T("השלב הראשון לא בוצע: ") + ((r.result || {}).error || (r.result || {}).note || r.state));
      }
      for (let i = 0; i < chunks.length; i++) {
        const part = chunks[i], items = {};
        part.forEach(x => items[String(x.i)] = tr.slot);
        say(d, `${T("מעביר מוצרים לפורמט")} ${tr.slot}… (${i + 1}/${chunks.length})`);
        const r = await sendCard("scale_format", `${label}: ${part.length} ${T("מוצרים")} ${src} → ${tr.slot}${chunks.length > 1 ? ` (${i + 1}/${chunks.length})` : ""}`,
          part.map(x => ({where: `${label} · ${T("מוצר")} ${x.i} ${itemName(x)}`, field: T("פורמט"), from: src, to: tr.slot})).concat([
            {where: T("בחנות"), field: T("איך"), from: null, to: T("גיבוי → ניסיון על מוצר אחד → השאר → קריאה חוזרת ואימות")}]),
          {op: "assign", machine: S.machine, items});
        if (r.pending) continue;
        const res = r.result || {};
        if (r.state === "reported") throw new Error(T("הוכן בחנות במצב בדיקה – לא נכתב. ") + (res.note || ""));
        if (r.state !== "done") throw new Error(T("לא בוצע: ") + (res.error || (res.problems || []).join(" · ") || res.note || r.state));
      }
      b.remove();
      say(d, owner() ? `✓ ${rest.length} ${T("מוצרים עברו לפורמט")} ${tr.slot} ${T("ואומתו. להחזרה – בחבר: \"להחזיר מוצרים לפורמט מהכללים\".")}`
                     : T("נשלח לבעלים – הכרטיסים יופיעו אצלו ב\"ממתין לאישור\" (קודם \"להשאיר\", אחר כך המעבר)."), "ok");
      S.sc = null; loadDev().catch(() => {});
    } catch (e) { b.disabled = false; say(d, e.message || String(e), "bad"); }
  }
  async function doPublishDev(d, ed, how) {
    const scale = S.dev === "scale";
    if (scale && !d.querySelector("#lbAtMachine").checked) return say(d, T("קודם לאשר שאתם ליד המשקל"), "bad");
    const b = d.querySelector("#lbPub"); b.disabled = true; say(d, T("שולח…"));
    const its = itemsOf(S.fmt), sample = its.find(i => String(i.i) === String(S.item));
    const label = scale ? `${T("משקל")} ${S.machine}` : `${T("תג סוג")} ${S.machine}`;
    const where0 = `${label} · ${T(W_("f"))} ${scale ? "F" : ""}${S.fmt}`;
    const changes = changeRows(ed, where0).concat([scale
      ? {where: `${label} · ${T("מוצר")} ${S.item} ${sample ? itemName(sample) : ""}`.trim(), field: T("פורמט"), from: `F${S.fmt}`, to: T("פורמט זמני עם העיצוב – רק למוצר הזה")}
      : {where: label, field: T("עיצוב חדש"), from: null, to: T("משבצת פנויה – אף תג לא משתנה")},
      {where: T("בחנות"), field: T("איך"), from: null, to: scale ? T("גיבוי → פורמט זמני → קריאה חוזרת → הדפסת ניסיון") : T("גיבוי → שמירה במשבצת פנויה → קריאה חוזרת → תמונה")}]);
    const payload = scale ? {op: "temp_create", machine: S.machine, plu: String(S.item), source: "F" + S.fmt, elements: scaleElements(ed)}
                          : {action: "edit", tag_type: +S.machine, src_type: +S.machine, src_design: +S.fmt, ean: String(S.item), edits: eslEdits(ed)};
    /* תמונות מהעורך (0358, סוכן 1.1.90) */
    const imgs = S.imgs || [];
    if (imgs.length && scale) {
      const m = imgs[0], L = imgLayers(m).find(x => x.color === "black");
      if (L) {
        Object.assign(payload, {placement: "box", style: "ready", image_b64: L.b64,
          box: {x: r1(m.l), y: r1(LBL()[1] - m.t - m.h), w: r1(m.w), h: r1(m.h)}});
        changes.splice(changes.length - 2, 0, {where: where0, field: T("תמונה"), from: null, to: `${r1(m.w)}×${r1(m.h)} ${T("מ\"מ")} – ${T("מימין")} ${r1(LBL()[0] - m.l - m.w)}, ${T("מלמעלה")} ${r1(m.t)}`});
      }
    } else if (imgs.length) {
      const [Wp, Hp] = S.layout.px || [296, 128];
      payload.add = [];
      for (const m of imgs) {
        const x = Math.max(0, Math.round(m.l / EU)), y = Math.max(0, Math.round(m.t / EU));
        const w = Math.min(m.px[0], Wp - x), h = Math.min(m.px[1], Hp - y);
        for (const L of imgLayers(m)) payload.add.push({kind: "logo", x, y, w, h, color: L.color, png_b64: L.b64});
        changes.splice(changes.length - 2, 0, {where: where0, field: T("תמונה"), from: null, to: `${m.px[0]}×${m.px[1]} ${T("נקודות")}, ${T("צבעים")}: ${imgLayers(m).map(L => T(INK_HE[L.color])).join(", ")}`});
      }
      payload.add = payload.add.slice(0, 8);
    }
    const title = `${label}: ${T("עיצוב")} ${scale ? "F" : ""}${S.fmt}${S.design ? " – " + S.design.name : ""} (${T(scale ? "ניסיון על מוצר אחד" : "עיצוב חדש לתגים")})`.slice(0, 200);
    try {
      const {data: ins, error} = await sb.from("friend_actions").insert({tenant_id: STORE.tenant_id, store_id: STORE.id, kind: scale ? "scale_format" : "esl_design",
        title, summary: T("מעורך המדבקות") + (S.design ? `: ${S.design.name}` : ""), changes, payload}).select("id").single();
      if (error) throw new Error(error.message);
      if (S.design) await sb.from("label_designs").update({action_id: ins.id}).eq("id", S.design.id);
      if (!owner()) { say(d, T("נשלח לבעלים – יופיע אצלו ב\"ממתין לאישור\"."), "ok"); b.remove(); return; }
      const {data: dd, error: e2} = await sb.rpc("friend_decide", {p_action: ins.id, p_approve: true});
      if (e2) throw new Error(e2.message);
      if (!dd || dd.status !== "applied") throw new Error((dd && dd.error) || T("לא בוצע"));
      b.remove(); say(d, T(scale ? "נשלח למחשב בחנות – גיבוי, פורמט זמני ובדיקה…" : "נשלח למחשב בחנות – שמירה בשרת התגים…"));
      const r = await waitTask(dd.result && dd.result.task_id, 600);
      const res = r.result || {};
      const pic = res.preview_png_b64 || res.after_png_b64;
      if (pic) d.querySelector(".lb-pubimg").innerHTML = `<img class="lb-pubpng" alt="${esc(T("התוצאה"))}" src="${png(pic)}">`;
      if (r.state === "done" && !scale && how === "apply" && res.design) return applyEsl(d, +res.design, its);
      if (r.state === "done") say(d, `✓ ${T(scale ? "הפורמט הזמני במשקל ואומת. להדפיס מדבקה ולבדוק. אחרי שהמדבקה טובה – \"פרסם\" שוב ו\"לכל המוצרים על הפורמט\"." : "העיצוב נשמר בשרת התגים.")} ${res.note || ""}`, "ok");
      else if (r.state === "reported") say(d, T("הוכן בחנות במצב בדיקה – לא נכתב. ") + (res.why || res.note || ""), "bad");
      else if (r.state === "waiting") say(d, T("המחשב בחנות עוד עובד – התוצאה תופיע בכרטיס אצל החבר."));
      else say(d, T("לא בוצע: ") + (res.error || (res.blocked_he || []).join?.(" · ") || res.note || r.state), "bad");
    } catch (e) { b.disabled = false; say(d, e.message || String(e), "bad"); }
  }
  /* תג – אחרי שהעיצוב נשמר: המוצרים שמוצגים היום בעיצוב המקור עוברים לעיצוב החדש (esl_item_design, 0325):
     בחנות – "מה ישתנה", יומן לשחזור, ניסיון על מוצר אחד, קריאה חוזרת. admin.esl_item_design.mode=report → רק "מה ישתנה". */
  async function applyEsl(d, design, its) {
    const label = `${T("תג סוג")} ${S.machine}`, items = its.map(x => String(x.i)).slice(0, 300);
    say(d, `${T("העיצוב נשמר כעיצוב")} ${design}. ${T("מחליף בתגים…")}`);
    try {
      const r = await sendCard("esl_item_design", `${label}: ${items.length} ${T("מוצרים מעיצוב")} ${S.fmt} → ${design}`,
        its.slice(0, 300).map(x => ({where: `${T("מוצר")} ${x.i} ${itemName(x)}`, field: T("עיצוב התג"), from: String(S.fmt), to: String(design)})).concat([
          {where: T("בחנות"), field: T("איך"), from: null, to: T("יומן לשחזור → ניסיון על מוצר אחד → קריאה חוזרת → השאר")}]),
        {action: "apply", design, items});
      const res = r.result || {};
      if (r.state === "done") say(d, `✓ ${T("התגים עברו לעיצוב")} ${design}. ${res.note || ""}`, "ok");
      else if (r.state === "reported") say(d, `${T("העיצוב נשמר כעיצוב")} ${design}. ${T("ההחלפה בתגים הוכנה במצב בדיקה – לא נשלחה לתגים (מחכה להפעלה בחנות).")} ${res.note || ""}`, "bad");
      else if (r.state === "waiting") say(d, T("המחשב בחנות עוד עובד – התוצאה תופיע בכרטיס אצל החבר."));
      else say(d, `${T("העיצוב נשמר, ההחלפה בתגים לא בוצעה: ")}${res.error || res.note || r.state}`, "bad");
    } catch (e) { say(d, `${T("העיצוב נשמר כעיצוב")} ${design}. ${T("ההחלפה בתגים לא נשלחה: ")}${e.message || e}`, "bad"); }
  }
  async function doPublish(d, how, ed) {
    if (how === "trial" && !d.querySelector("#lbAtMachine").checked) return say(d, T("קודם לאשר שאתם ליד המכונה"), "bad");
    const b = d.querySelector("#lbPub"); b.disabled = true; say(d, T("שולח…"));
    const label = `${T("מכונת אריזה")} ${S.machine}`, its = itemsOf(S.fmt), sample = its.find(i => String(i.i) === String(S.item));
    const trial = how === "trial";
    const where0 = `${label} · ${T("פורמט")} ${S.fmt}`;
    const sz = sizeEd();
    if (sz && trial) return say(d, T("שינוי גודל – רק לכל המוצרים על הפורמט"), "bad");
    const changes = changeRows(ed, trial ? `${label} · ${T("פורמט זמני")}` : where0).concat(sz ? [{where: where0, field: T("גודל המדבקה"),
      from: `${LBL0().join("×")} ${T("מ\"מ")}`, to: `${sz.w}×${sz.h} ${T("מ\"מ")}`}] : []).concat([trial
      ? {where: `${label} · ${T("פריט")} ${S.item} ${sample ? itemName(sample) : ""}`.trim(), field: T("פורמט"), from: `${S.fmt}`, to: T("פורמט זמני עם העיצוב – רק למוצר הזה")}
      : {where: where0, field: T("מוצרים שישתנו"), from: null, to: `${its.length} ${T("מוצרים על הפורמט")}`},
      {where: T("בחנות"), field: T("איך"), from: null, to: trial ? T("גיבוי → פורמט זמני לפריט אחד → קריאה חוזרת → הדפסת ניסיון") : T("גיבוי → כתיבת הפורמט → קריאה חוזרת ואימות")}]);
    const payload = trial ? {machine: S.machine, action: "temp_format", item: +S.item, format_edits: ed, at_machine: true}
                          : Object.assign({machine: S.machine, action: "format_bulk", formats: {[String(S.fmt)]: ed}},
                                          sz ? {label_size: {[String(S.fmt)]: {w: sz.w, h: sz.h}}} : {});
    const title = `${label}: ${T("עיצוב פורמט")} ${S.fmt}${S.design ? " – " + S.design.name : ""} (${trial ? T("ניסיון על מוצר אחד") : T("כל המוצרים")})`.slice(0, 200);
    try {
      const {data: ins, error} = await sb.from("friend_actions").insert({tenant_id: STORE.tenant_id, store_id: STORE.id, kind: "packer_change",
        title, summary: T("מעורך המדבקות") + (S.design ? `: ${S.design.name}` : ""), changes, payload}).select("id").single();
      if (error) throw new Error(error.message);
      if (S.design) await sb.from("label_designs").update({action_id: ins.id}).eq("id", S.design.id);
      if (!owner()) { say(d, T("נשלח לבעלים – יופיע אצלו ב\"ממתין לאישור\"."), "ok"); b.remove(); return; }
      const {data: dd, error: e2} = await sb.rpc("friend_decide", {p_action: ins.id, p_approve: true});
      if (e2) throw new Error(e2.message);
      if (!dd || dd.status !== "applied") throw new Error((dd && dd.error) || T("לא בוצע"));
      b.remove(); say(d, T("נשלח למחשב בחנות – גיבוי, כתיבה ובדיקה…"));
      const r = await waitTask(dd.result && dd.result.task_id, 600);
      const res = r.result || {};
      if (r.state === "done") say(d, `✓ ${T(trial ? "הפורמט הזמני במכונה ואומת. להדפיס מדבקה ולבדוק." : "הפורמט נכתב למכונה ואומת.")} ${res.note || ""}`, "ok");
      else if (r.state === "reported") say(d, T("הוכן בחנות במצב דיווח – לא נכתב למכונה. ") + (res.why || res.note || ""), "bad");
      else if (r.state === "waiting") say(d, T("המחשב בחנות עוד עובד – התוצאה תופיע בכרטיס אצל החבר."));
      else say(d, T("לא בוצע: ") + (res.error || res.blocked_he || res.note || r.state), "bad");
    } catch (e) { b.disabled = false; say(d, e.message || String(e), "bad"); }
  }

  /* ---------- כיול: צילום מדבקה מודפסת / גליל ריק (label_profile, 0101) ---------- */
  async function reopenKeep() {                                // תצוגה חדשה מהחנות (אחרי כיול) בלי לאבד את העריכות
    const keep = {edits: S.edits, hist: S.hist, fut: S.fut, sel: S.sel, tab: S.tab};
    await open();
    Object.assign(S, keep); afterChange();
  }
  const profFmt = () => S.dev === "scale" ? "F" + S.fmt : String(S.fmt);   // משקל: פרופיל לכל פורמט (F7); מכונת אריזה: לכל המכונה (*)
  async function loadProfile() {
    const f = profFmt();
    const {data} = await sb.from("label_profiles").select("status,calib,format,updated_at").eq("store_id", STORE.id)
      .eq("device_kind", S.dev).eq("machine", S.machine).in("format", [f, "*"]);
    const rows = data || [];
    S.prof = rows.find(r => r.format === f) || rows.find(r => r.format === "*") || null;
    if (S.tab === "calib") drawRibbon();
  }
  function pickPhoto() {
    return new Promise(ok => {
      const i = document.createElement("input"); i.type = "file"; i.accept = "image/*"; i.setAttribute("capture", "environment");
      i.onchange = () => ok(i.files && i.files[0]); i.click();
    });
  }
  async function shrink(file, max = 2000) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => { const m = new Image(); m.onload = () => ok(m); m.onerror = no; m.src = url; });
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", 0.9).split(",")[1];
    } finally { URL.revokeObjectURL(url); }
  }
  /* לפני הצילום: מה להכין (רקע כהה!), ואז מסך המצלמה – או תמונה קיימת */
  function calibrate(action) {
    const cam = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    const what = action === "calibrate" ? T("מדבקה שהמכונה הדפיסה") : T("מדבקה ריקה מהגליל (לפני הדפסה)");
    dlg(`<h3>${esc(T(action === "calibrate" ? "כיול לפי מדבקה מודפסת" : "צילום הגליל הריק"))}</h3>
      <ol class="lb-steps">
        <li><b>${esc(T("רקע כהה"))}</b> – ${esc(what)} ${esc(T("מודבקת על משטח כהה: קרטון שחור, שולחן כהה, ניילון שחור. בלי רקע כהה המצלמה לא תמצא את קצוות המדבקה."))}</li>
        <li><b>${esc(T("שטוחה ושלמה"))}</b> – ${esc(T("בלי קיפול, בלי בועות, כל המדבקה גלויה."))}</li>
        <li><b>${esc(T("אור אחיד"))}</b> – ${esc(T("בלי השתקפות של מנורה ובלי צל של הטלפון."))}</li>
        <li><b>${esc(T("ישר מלמעלה"))}</b> – ${esc(T("מכניסים את המדבקה למסגרת ומיישרים את הטלפון עד שהבועה ירוקה. המצלמה מצלמת לבד."))}</li>
      </ol>
      <p class="lb-dmsg"></p>
      <div class="lb-dbtns">${cam ? "" : `<span class="mut">${esc(T("המצלמה לא זמינה בדפדפן הזה"))}</span>`}
        <button type="button" class="btn" id="lbCalFile">${esc(T("בחר תמונה קיימת"))}</button>
        ${cam ? `<button type="button" class="btn amber" id="lbCalCam">${ico("camera")} ${esc(T("פתח מצלמה"))}</button>` : ""}</div>`, d => {
      d.querySelector("#lbCalFile").onclick = async () => { const f = await pickPhoto(); if (f) sendCalib(action, await shrink(f)); };
      const c = d.querySelector("#lbCalCam");
      if (c) c.onclick = async () => {
        await askTilt();                                         // אייפון: הרשאה לחיישן – רק מתוך לחיצה
        d.close();
        const b64 = await camShoot(action);
        if (b64) sendCalib(action, b64);
      };
    });
  }
  async function askTilt() {
    try { if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === "function") await DeviceOrientationEvent.requestPermission(); }
    catch (_) {}
  }

  /* ---------- מסך המצלמה: מסגרת בצורת המדבקה, כל השאר שחור, פלס עם בועה, צילום אוטומטי ----------
     בודקים כ-6 פעמים בשנייה (בתמונה מוקטנת): פס צר בתוך המסגרת בהיר ופס צר מחוצה לה כהה, מסביב לכל הקו
     = המדבקה ממלאת את המסגרת; הטלפון ישר (פלס ±2.5°); התמונה יציבה וחדה. הכול תקין שנייה ברצף → צילום
     ברזולוציה מלאה, חיתוך המסגרת + שוליים, JPEG. */
  const CAM = {need: 6, tilt: 2.5};
  function camGeom(sw, sh) {
    const [a, b] = VDIM(), top = 96, bot = 132;
    const aw = sw * 0.84, ah = Math.max(120, sh - top - bot) * 0.94;
    const s1 = Math.min(aw / a, ah / b), s2 = Math.min(aw / b, ah / a), turn = s2 > s1 * 1.08;
    const s = turn ? s2 : s1, fw = (turn ? b : a) * s, fh = (turn ? a : b) * s;
    return {turn, fw, fh, cx: sw / 2, cy: top + (sh - top - bot) / 2};
  }
  function outline(g, n) {                                     // נקודות על קו המסגרת (בלי הפינות במלבן – גם בפינה מעוגלת)
    const pts = [], hw = g.fw / 2, hh = g.fh / 2;
    if (S.stock.shape === "round") {
      for (let i = 0; i < n; i++) { const t = i / n * 2 * Math.PI; pts.push([g.cx + hw * Math.cos(t), g.cy + hh * Math.sin(t)]); }
      return pts;
    }
    const per = n / 4;
    for (let i = 0; i < per; i++) {
      const f = 0.14 + 0.72 * i / (per - 1);
      pts.push([g.cx - hw + g.fw * f, g.cy - hh], [g.cx - hw + g.fw * f, g.cy + hh], [g.cx - hw, g.cy - hh + g.fh * f], [g.cx + hw, g.cy - hh + g.fh * f]);
    }
    return pts;
  }
  function camShoot(action) {
    return new Promise(done => {
      const ov = document.createElement("div");
      ov.className = "lb-cam"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-label", T("מצלמת כיול"));
      const radius = S.stock.shape === "round" ? "50%" : S.stock.shape === "rounded" ? "var(--lbr)" : "2px";
      ov.innerHTML = `<video playsinline muted autoplay></video>
        <div class="lb-cam-frame" style="border-radius:${radius}"><i class="lb-cam-prog"></i></div>
        <div class="lb-cam-top"><div class="lb-cam-title">${esc(T(action === "calibrate" ? "מדבקה מודפסת" : "גליל ריק"))}</div>
          <div class="lb-cam-hint" aria-live="polite">${esc(T("מפעיל מצלמה…"))}</div></div>
        <div class="lb-level" aria-hidden="true"><i class="lb-level-ring"></i><i class="lb-bubble"></i></div>
        <div class="lb-cam-bot">
          <button type="button" class="lb-cam-x">${esc(T("ביטול"))}</button>
          <button type="button" class="lb-cam-shot" aria-label="${esc(T("צלם עכשיו"))}" title="${esc(T("צלם עכשיו (בלי לחכות)"))}"></button>
          <span class="lb-cam-auto">${esc(T("מצלם לבד"))}</span></div>
        <div class="lb-cam-flash"></div>`;
      document.body.appendChild(ov);
      const video = ov.querySelector("video"), frame = ov.querySelector(".lb-cam-frame"), hint = ov.querySelector(".lb-cam-hint");
      const bubble = ov.querySelector(".lb-bubble"), lvl = ov.querySelector(".lb-level"), prog = ov.querySelector(".lb-cam-prog");
      const cv = document.createElement("canvas"), cx = cv.getContext("2d", {willReadFrequently: true});
      let stream = null, timer = 0, good = 0, last = null, tilt = null, tiltSeen = 0, g = null, finished = false, sharpMax = 0;
      const onTilt = e => { if (e.beta == null) return; tilt = [e.beta, e.gamma]; tiltSeen = Date.now(); };
      window.addEventListener("deviceorientation", onTilt);
      const finish = b64 => {
        if (finished) return; finished = true;
        clearInterval(timer); window.removeEventListener("deviceorientation", onTilt); window.removeEventListener("resize", place);
        if (stream) stream.getTracks().forEach(t => t.stop());
        ov.remove(); done(b64 || null);
      };
      ov.querySelector(".lb-cam-x").onclick = () => finish(null);
      ov.querySelector(".lb-cam-shot").onclick = () => shoot();
      function place() {
        g = camGeom(ov.clientWidth, ov.clientHeight);
        Object.assign(frame.style, {width: g.fw + "px", height: g.fh + "px", left: g.cx - g.fw / 2 + "px", top: g.cy - g.fh / 2 + "px"});
        const st = S.stock || {};
        if (st.shape === "rounded") frame.style.setProperty("--lbr", Math.min(+st.r || 3, LBL()[0] / 2, LBL()[1] / 2) * g.fw / (g.turn ? VDIM()[1] : VDIM()[0]) + "px");
      }
      window.addEventListener("resize", place);
      function vmap() {                                        // נקודת מסך → פיקסל בוידאו (object-fit: cover)
        const vw = video.videoWidth, vh = video.videoHeight, sw = ov.clientWidth, sh = ov.clientHeight;
        const k = Math.max(sw / vw, sh / vh), ox = (sw - vw * k) / 2, oy = (sh - vh * k) / 2;
        return {k, ox, oy, vw, vh, to: (x, y) => [(x - ox) / k, (y - oy) / k]};
      }
      function setHint(s, ok) { hint.textContent = s; ov.classList.toggle("ok", !!ok); }
      function analyse() {
        if (!video.videoWidth || !g) return;
        const m = vmap(), q = 320 / m.vw;
        cv.width = 320; cv.height = Math.round(m.vh * q);
        cx.drawImage(video, 0, 0, cv.width, cv.height);
        const img = cx.getImageData(0, 0, cv.width, cv.height).data, W = cv.width, H = cv.height;
        const lum = (sx, sy) => { const [vx, vy] = m.to(sx, sy), x = Math.round(vx * q), y = Math.round(vy * q);
          if (x < 0 || y < 0 || x >= W || y >= H) return null; const i = (y * W + x) * 4; return 0.3 * img[i] + 0.59 * img[i + 1] + 0.11 * img[i + 2]; };
        const pts = outline(g, 64), inn = [], out = [], far = [];
        for (const [x, y] of pts) {
          const dx = x - g.cx, dy = y - g.cy;
          const a = lum(g.cx + dx * 0.93, g.cy + dy * 0.93), b = lum(g.cx + dx * 1.07, g.cy + dy * 1.07), c = lum(g.cx + dx * 1.3, g.cy + dy * 1.3);
          if (a != null) inn.push(a); if (b != null) out.push(b); if (c != null) far.push(c);
        }
        const mean = a => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
        const mi = mean(inn), mo = mean(out), mf = mean(far), thr = (mi + mo) / 2;
        const fin = inn.filter(v => v > thr).length / Math.max(1, inn.length), fout = out.filter(v => v < thr).length / Math.max(1, out.length);
        // חדות ותזוזה – במרכז המסגרת
        let lap = 0, nl = 0, diff = 0, cs = 0, cn = 0; const cur = [];
        for (let j = -6; j <= 6; j++) for (let i = -6; i <= 6; i++) {
          const x = g.cx + i * g.fw / 15, y = g.cy + j * g.fh / 15, v = lum(x, y), s = 1.2 / q * m.k;
          const l = lum(x - s, y), r = lum(x + s, y), u = lum(x, y - s), dn = lum(x, y + s);
          if (v == null || l == null || r == null || u == null || dn == null) continue;
          lap += Math.abs(4 * v - l - r - u - dn); nl++; cur.push(v);
          if (Math.abs(i) <= 3 && Math.abs(j) <= 3) { cs += v; cn++; }
        }
        lap /= Math.max(1, nl);
        if (last && last.length === cur.length) diff = cur.reduce((s, v, i) => s + Math.abs(v - last[i]), 0) / cur.length;
        last = cur; sharpMax = Math.max(sharpMax * 0.995, lap);
        const hasTilt = tilt && Date.now() - tiltSeen < 1500, tlt = hasTilt ? Math.hypot(tilt[0], tilt[1]) : 0;
        if (hasTilt) {
          const R = lvl.clientWidth / 2 - 9, f = v => Math.max(-1, Math.min(1, v / 12));
          bubble.style.transform = `translate(${-f(tilt[1]) * R}px,${-f(tilt[0]) * R}px)`;
        }
        lvl.classList.toggle("ok", hasTilt && tlt <= CAM.tilt); lvl.classList.toggle("none", !hasTilt);
        let msg = "", ok = false;
        const contrast = mi - mo;
        const mc = cs / Math.max(1, cn);
        if (mi < 90 && mo < 90) msg = mc > 120 ? T("קרבו את הטלפון – המדבקה קטנה מהמסגרת") : T("הכניסו את המדבקה למסגרת");
        else if (contrast < 40 && mf > 120) msg = T("הרקע בהיר מדי – להניח את המדבקה על משטח כהה");
        else if (fout < 0.85 && mo > thr) msg = T("הרחיקו את הטלפון – המדבקה גדולה מהמסגרת");
        else if (fin < 0.88) msg = fout > 0.9 ? T("קרבו את הטלפון – המדבקה קטנה מהמסגרת") : T("הזיזו את הטלפון עד שהמדבקה בדיוק במסגרת");
        else if (fout < 0.85) msg = T("יישרו – קצה המדבקה צריך לשבת על קו המסגרת");
        else if (hasTilt && tlt > CAM.tilt) msg = T("יישרו את הטלפון – הבועה באמצע");
        else if (diff > 7) msg = T("החזיקו יציב…");
        else if (lap < 6 || lap < sharpMax * 0.55) msg = T("התמונה לא חדה – רגע…");
        else { ok = true; msg = hasTilt ? T("מצוין – לא לזוז") : T("מצוין – לא לזוז (אין חיישן פלס – יישרו בעין)"); }
        good = ok ? good + 1 : 0;
        frame.classList.toggle("ok", ok); prog.style.transform = `scaleX(${Math.min(1, good / CAM.need)})`;
        setHint(msg, ok);
        if (good >= CAM.need) shoot();
      }
      function shoot() {
        if (finished || !video.videoWidth || !g) return;
        const m = vmap(), pad = 0.1;
        const [x0, y0] = m.to(g.cx - g.fw / 2 * (1 + pad * 2), g.cy - g.fh / 2 * (1 + pad * 2));
        const [x1, y1] = m.to(g.cx + g.fw / 2 * (1 + pad * 2), g.cy + g.fh / 2 * (1 + pad * 2));
        const sx = Math.max(0, x0), sy = Math.max(0, y0), sw = Math.min(m.vw, x1) - sx, sh = Math.min(m.vh, y1) - sy;
        const k = Math.min(1, 2000 / Math.max(sw, sh)), c = document.createElement("canvas");
        c.width = Math.round(sw * k); c.height = Math.round(sh * k);
        c.getContext("2d").drawImage(video, sx, sy, sw, sh, 0, 0, c.width, c.height);
        ov.querySelector(".lb-cam-flash").classList.add("on");
        if (navigator.vibrate) try { navigator.vibrate(40); } catch (_) {}
        const b64 = c.toDataURL("image/jpeg", 0.92).split(",")[1];
        setTimeout(() => finish(b64), 260);
      }
      window.LB_CAM = {analyse: () => analyse(), state: () => ({good, hint: hint.textContent, g})};   // לבדיקות
      (async () => {
        try {
          stream = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: "environment"}, width: {ideal: 1920}, height: {ideal: 1080}}});
          if (finished) { stream.getTracks().forEach(t => t.stop()); return; }
          video.srcObject = stream; await video.play().catch(() => {});
          place(); setHint(T("הכניסו את כל המדבקה למסגרת"));
          timer = setInterval(analyse, 160);
        } catch (e) {
          setHint(T("אין גישה למצלמה – לאשר מצלמה לאתר בהגדרות הדפדפן, או לבחור תמונה קיימת"));
          ov.classList.add("err");
        }
      })();
    });
  }

  async function sendCalib(action, b64) {
    const d = dlg(`<h3>${esc(T(action === "calibrate" ? "כיול לפי מדבקה מודפסת" : "רקע הגליל"))}</h3><p class="lb-dmsg">${esc(T("מכין את התמונה…"))}</p><div id="lbCalOut"></div>`);
    S.calBusy = action; drawRibbon();
    try {
      say(d, T("שולח למחשב בחנות – משווה לתצוגה…"));
      const {data, error} = await sb.rpc("friend_label_profile_task", {p_store: STORE.id, p_payload:
        {action, kind: S.dev, machine: S.machine, format: S.dev === "scale" ? profFmt() : "*", item: String(S.item), image_b64: b64, source: "photo"}});
      if (error) throw new Error(/הרשאה/.test(error.message) ? T("כיול – רק בעלים או מנהל") : error.message);
      const r = await waitTask(data.id, 150), res = r.result || {};
      if (r.state === "waiting") throw new Error(T("המחשב בחנות לא ענה – לנסות שוב בעוד רגע"));
      if (r.state !== "done" || res.error) throw new Error(res.error || T("החנות לא הצליחה"));
      const img = res.overlay_png_b64 || res.preview_png_b64 || res.background_png_b64;
      d.querySelector("#lbCalOut").innerHTML = img ? `<img class="lb-calimg" alt="${esc(T("תוצאת הכיול"))}" src="${png(img)}">` : "";
      const okCal = action === "background" || res.calibrated;
      say(d, (okCal ? "✓ " : "") + (res.note || res.reason || ""), okCal ? "ok" : "bad");
      if (okCal) { await sb.rpc("friend_label_profile_store", {p_store: STORE.id, p_task: data.id}).catch(() => null); await loadProfile(); reopenKeep(); }
    } catch (e) { say(d, e.message || String(e), "bad"); }
    S.calBusy = ""; drawRibbon();
  }

  /* ---------- שורת מצב ---------- */
  function drawStatus() {
    const el = $("#lbStatus"); if (!el) return;
    const n = Object.keys(cleanEdits()).length, it0 = S.sel != null ? orig(S.sel) : null;
    let pos = "";
    if (it0) { const v = toView(boxOf(eff(it0))), [VW] = VDIM(); pos = `<b>${esc(it0.what || T("פריט"))}</b> · ${esc(T("מימין"))} ${num(r1(VW - v.l - v.w))} · ${esc(T("מלמעלה"))} ${num(r1(v.t))} · ${num(r1(v.w))}×${num(r1(v.h))} ${esc(T("מ\"מ"))}`; }
    const st = !n ? esc(T("בלי שינויים")) : S.live ? esc(T("מעדכן מהחנות…")) : S.after && JSON.stringify(cleanEdits()) === S.afterKey ? `✓ ${esc(T("מהחנות"))}` : esc(T("הערכה"));
    el.innerHTML = `<span>${n ? `${num(n)} ${esc(T(n === 1 ? "פריט שונה" : "פריטים שונו"))} · ` : ""}${st}</span>
      ${pos ? `<span class="lb-pos">${pos}</span>` : ""}
      <span class="lb-zoom"><button type="button" data-z="-" aria-label="${esc(T("הקטן"))}">−</button>${num(Math.round(S.zoom * 100) + "%")}<button type="button" data-z="+" aria-label="${esc(T("הגדל"))}">+</button></span>`;
    el.querySelectorAll("[data-z]").forEach(b => b.onclick = () => act("z" + b.dataset.z));
  }

  /* ---------- הוספת תמונה (10/12, אפי): תמונה → כמה המרות לבחירה, הלבן שקוף.
     מדבקות (מכונות אריזה ומשקלים) – רק שחור. תגים – לפי הצבעים של סוג התג (שחור/לבן, + אדום, + צהוב),
     צבע לתמונה, רקע (פס צבע כמו בעיצוב התגים בשרת) וניגודיות אוטומטית: על רקע כהה הדיו הופך ללבן.
     העיבוד כולו בדפדפן, ברזולוציה של המכשיר (מדבקה 8 נק'/מ"מ, תג 4 נק'/מ"מ) – רואים בדיוק את הנקודות שיודפסו. ---------- */
  const TAG_COLORS = {56: ["black", "red"], 77: ["black"], 109: ["black", "red", "yellow"], 36: ["black"], 29: ["black", "red"],
                      111: ["black", "red", "yellow"], 72: ["black", "red"], 73: ["black", "red"]};
  const INK = {black: "#111111", white: "#ffffff", red: "#c8102e", yellow: "#f2c200"};
  const INK_HE = {black: "שחור", white: "לבן", red: "אדום", yellow: "צהוב", none: "שקוף"};
  const MODES = {bw: ["black"], bwr: ["black", "red"], bwry: ["black", "red", "yellow"]};
  const MODE_HE = {bw: "שחור-לבן", bwr: "שחור-לבן-אדום", bwry: "שחור-לבן-אדום-צהוב"};
  const DPM = () => (S.dev === "esl" ? 1 / EU : 8);           // נקודות למ"מ במכשיר
  const tagMode = () => { const c = TAG_COLORS[+S.machine] || ["black"]; return c.includes("yellow") ? "bwry" : c.includes("red") ? "bwr" : "bw"; };
  const colorsOf = mode => (S.dev === "esl" ? MODES[mode || tagMode()] : ["black"]);
  const IMGV = [
    {k: "otsu", he: "קווים חדים", tip: "סף אוטומטי – ללוגו ולציור"},
    {k: "dark", he: "קווים עבים", tip: "יותר שחור – לפרטים דקים"},
    {k: "light", he: "קווים דקים", tip: "פחות שחור – לתמונה כהה"},
    {k: "fs", he: "צילום – נקודות", tip: "פיזור נקודות (Floyd–Steinberg) – לצילום"},
    {k: "atk", he: "צילום – עדין", tip: "פיזור עדין (Atkinson) – בהיר ונקי יותר"},
    {k: "bayer", he: "רשת נקודות", tip: "כמו בעיתון – אחיד ויציב בהדפסה"},
    {k: "edge", he: "קו מתאר", tip: "רק קווי המתאר – חסכוני וברור"},
    {k: "tones", he: "בגוונים של התג", tip: "כהה → שחור, בינוני → אדום, בהיר → צהוב", color: true}];
  let IMGSEQ = 0;
  const selImg = () => (S.imgs || []).find(m => m.id === S.selImg);

  function imgGray(m, tw, th) {                                // התמונה (אחרי חיתוך) → גווני אפור בגודל tw×th, עם ניגודיות
    const c = document.createElement("canvas"); c.width = tw; c.height = th;
    const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, tw, th);
    x.imageSmoothingQuality = "high";
    const cr = m.crop; x.drawImage(m.src, cr.x, cr.y, cr.w, cr.h, 0, 0, tw, th);
    const d = x.getImageData(0, 0, tw, th).data, g = new Float32Array(tw * th), hist = new Uint32Array(256);
    for (let i = 0; i < g.length; i++) { const v = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; g[i] = v; hist[v | 0]++; }
    let lo = 0, hi = 255, acc = 0; const n = g.length;                  // מתיחה אוטומטית (1%–99%)
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc > n * 0.01) { lo = i; break; } }
    acc = 0; for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc > n * 0.01) { hi = i; break; } }
    const sp = Math.max(30, hi - lo), cf = 1 + (+m.contrast || 0) / 100, br = (+m.bright || 0) * 1.28;
    for (let i = 0; i < n; i++) {
      let v = (g[i] - lo) * 255 / sp; v = (v - 128) * cf + 128 + br;
      if (m.invert) v = 255 - v;
      g[i] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
    return g;
  }
  function otsu(g) {
    const h = new Float64Array(256); for (const v of g) h[v | 0]++;
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * h[i];
    let wB = 0, sB = 0, best = 0, t = 128; const n = g.length;
    for (let i = 0; i < 256; i++) {
      wB += h[i]; if (!wB) continue; const wF = n - wB; if (!wF) break;
      sB += i * h[i]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; t = i; }
    }
    return t;
  }
  /* מסכה: 0 = שקוף (לבן), 1 = דיו ראשי, 2 = צבע שני (אדום), 3 = צבע שלישי (צהוב) */
  function imgMask(g, w, h, kind, ncol) {
    const o = new Uint8Array(w * h), t = otsu(g);
    if (kind === "otsu" || kind === "dark" || kind === "light") {
      const tt = t + (kind === "dark" ? 35 : kind === "light" ? -35 : 0);
      for (let i = 0; i < o.length; i++) o[i] = g[i] < tt ? 1 : 0;
    } else if (kind === "fs" || kind === "atk") {
      const e = Float32Array.from(g);
      const spread = kind === "fs" ? [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]]
                                   : [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, v = e[i], nv = v < 128 ? 0 : 255, er = v - nv; o[i] = nv ? 0 : 1;
        for (const [dx, dy, f] of spread) { const xx = x + dx, yy = y + dy; if (xx >= 0 && xx < w && yy < h) e[yy * w + xx] += er * f; }
      }
    } else if (kind === "bayer") {
      const B = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
                 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; o[i] = g[i] < (B[(y & 7) * 8 + (x & 7)] + 0.5) * 4 ? 1 : 0; }
    } else if (kind === "edge") {
      const mg = new Float32Array(w * h); let mx = 1;
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const p = (dx, dy) => g[(y + dy) * w + x + dx];
        const gx = -p(-1, -1) - 2 * p(-1, 0) - p(-1, 1) + p(1, -1) + 2 * p(1, 0) + p(1, 1);
        const gy = -p(-1, -1) - 2 * p(0, -1) - p(1, -1) + p(-1, 1) + 2 * p(0, 1) + p(1, 1);
        const v = Math.hypot(gx, gy); mg[y * w + x] = v; if (v > mx) mx = v;
      }
      for (let i = 0; i < o.length; i++) o[i] = mg[i] > mx * 0.22 ? 1 : 0;
    } else if (kind === "tones") {                               // לפי עוצמת הכהות – כמה צבעים שיש בתג
      const t1 = t * 0.55, t2 = t, t3 = t + (255 - t) * 0.45;
      for (let i = 0; i < o.length; i++) { const v = g[i]; o[i] = v < t1 ? 1 : v < t2 ? (ncol > 1 ? 2 : 1) : (ncol > 2 && v < t3) ? 3 : 0; }
    }
    return o;
  }
  /* צבעים בפועל: ניגודיות אוטומטית – דיו שחור על רקע שחור/אדום → לבן; צהוב על צהוב → שחור */
  function imgInks(m) {
    let ink = S.dev === "esl" ? (m.ink || "black") : "black";
    const bg = S.dev === "esl" ? (m.bg || "none") : "none";
    if (m.auto !== false && bg !== "none") {
      if (bg === ink) ink = bg === "black" || bg === "red" ? "white" : "black";
      else if (ink === "black" && (bg === "black" || bg === "red")) ink = "white";
    }
    // בגוונים: צבע שזהה לרקע נעלם – מחליפים אותו בצבע שבולט עליו
    const t2 = bg === "red" ? (ink === "black" ? "white" : "black") : "red";
    const t3 = bg === "yellow" ? (ink === "black" ? "red" : "black") : "yellow";
    return {ink, bg, t2, t3};
  }
  function imgRender(m, tw, th, kind) {                         // → dataURL (שקוף איפה שלבן)
    const g = imgGray(m, tw, th), cols = colorsOf(m.mode), mk = imgMask(g, tw, th, kind || m.kind, cols.length);
    const c = document.createElement("canvas"); c.width = tw; c.height = th;
    const x = c.getContext("2d"), id = x.createImageData(tw, th), {ink, t2, t3} = imgInks(m);
    const rgb = s => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
    const pal = [null, rgb(INK[ink]), rgb(INK[t2]), rgb(INK[t3])];
    let ink1 = 0;
    for (let i = 0; i < mk.length; i++) { const p = pal[mk[i]]; if (!p) continue; id.data.set(p, i * 4); id.data[i * 4 + 3] = 255; if (mk[i] === 1) ink1++; }
    x.putImageData(id, 0, 0);
    return {url: c.toDataURL("image/png"), cover: ink1 / mk.length};
  }
  /* לשליחה למכשיר: התמונה כמו שהיא על המדבקה (כולל הרקע), בנקודות של המכשיר → שכבה לכל צבע (שחור על שקוף).
     לבן = נייר – לא נשלח (דיו לבן על רקע = חור ברקע). משקל/מכונה: שכבה שחורה אחת. */
  function imgLayers(m) {
    const [tw, th] = m.px, g = imgGray(m, tw, th), cols = colorsOf(m.mode), mk = imgMask(g, tw, th, m.kind, cols.length);
    const {ink, bg, t2, t3} = imgInks(m), pal = [S.dev === "esl" ? bg : "none", ink, t2, t3], by = {};
    for (let i = 0; i < mk.length; i++) {
      const c = pal[mk[i]]; if (!c || c === "none" || c === "white") continue;
      (by[c] = by[c] || new Uint8Array(mk.length))[i] = 1;
    }
    return Object.entries(by).map(([color, a]) => {
      const c = document.createElement("canvas"); c.width = tw; c.height = th;
      const x = c.getContext("2d"), id = x.createImageData(tw, th);
      for (let i = 0; i < a.length; i++) if (a[i]) id.data[i * 4 + 3] = 255;   // שחור אטום; השאר שקוף
      x.putImageData(id, 0, 0);
      return {color, b64: c.toDataURL("image/png").split(",")[1]};
    });
  }
  function imgTrim(src) {                                       // חיתוך שוליים לבנים/שקופים
    const s = Math.min(1, 400 / Math.max(src.width, src.height)), w = Math.max(1, Math.round(src.width * s)), h = Math.max(1, Math.round(src.height * s));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.drawImage(src, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data; let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) {
      const i = (y * w + xx) * 4; if (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] < 232) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) return {x: 0, y: 0, w: src.width, h: src.height};
    const pad = 2; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
    return {x: x0 / s, y: y0 / s, w: (x1 - x0 + 1) / s, h: (y1 - y0 + 1) / s};
  }
  function imgPaint(m) {                                        // מצייר את התמונה בגודל שלה על המדבקה, ברזולוציית המכשיר
    const tw = Math.max(4, Math.round(m.w * DPM())), th = Math.max(4, Math.round(m.h * DPM()));
    const r = imgRender(m, tw, th); m.url = r.url; m.px = [tw, th];
  }
  function pickImage() {
    const f = document.createElement("input"); f.type = "file"; f.accept = "image/*";
    f.onchange = () => {
      const file = f.files && f.files[0]; if (!file) return;
      const url = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        const crop = imgTrim(im), [W, H] = LBL(), ar = crop.h / crop.w;
        let w = W * 0.4, h = w * ar; if (h > H * 0.6) { h = H * 0.6; w = h / ar; }
        const m = {id: "img" + (++IMGSEQ), src: im, name: file.name, crop, kind: "otsu", contrast: 0, bright: 0, invert: false,
                   mode: tagMode(), ink: "black", bg: "none", auto: true, w: r1(w), h: r1(h), l: r1((W - w) / 2), t: r1((H - h) / 2), isNew: true};
        imgDlg(m);
      };
      im.onerror = () => toast(T("לא הצלחתי לפתוח את התמונה – נסו קובץ JPG או PNG"));
      im.src = url;
    };
    f.click();
  }
  function imgDlg(m) {
    const esl = S.dev === "esl", cols = () => colorsOf(m.mode);
    const VW_ = 150, vh = Math.max(40, Math.min(150, Math.round(VW_ * m.h / m.w)));
    const chips = (name, list, cur) => list.map(c => `<button type="button" class="lb-chip${c === cur ? " on" : ""}" data-${name}="${c}" aria-pressed="${c === cur}"><i style="background:${c === "none" ? "transparent" : INK[c]}"></i>${esc(T(INK_HE[c]))}</button>`).join("");
    const body = () => {
      const tw = Math.max(4, Math.round(m.w * DPM())), th = Math.max(4, Math.round(m.h * DPM()));
      const vs = IMGV.filter(v => !v.color || (esl && cols().length > 1));
      const bgList = esl ? ["none", "white", ...cols()] : [];
      const inkList = esl ? ["black", "white", ...cols().filter(c => c !== "black")] : [];
      const {ink} = imgInks(m);
      return `<h3>${esc(T("הוספת תמונה"))}</h3>
        <p class="mut">${esc(T(esl ? `תג ${S.machine ? "מסוג " + S.machine + " – " : ""}צבעים: ${cols().map(c => INK_HE[c]).join(", ")} על לבן. הלבן בתמונה שקוף.` : "מדבקה – מודפסת רק בשחור. הלבן בתמונה שקוף – רואים דרכו את המדבקה."))}
          ${esc(T("כל גרסה מוצגת בנקודות האמיתיות של המכשיר"))} (${num(tw + "×" + th)} ${esc(T("נקודות"))}).</p>
        ${esl ? `<div class="lb-imgrow"><b>${esc(T("להציג כמו תג"))}</b>${Object.keys(MODES).map(k => `<button type="button" class="lb-chip${m.mode === k ? " on" : ""}" data-mode="${k}">${esc(T(MODE_HE[k]))}${k === tagMode() ? ` <span class="mut">(${esc(T("התג הזה"))})</span>` : ""}</button>`).join("")}</div>` : ""}
        <div class="lb-imgvars">${vs.map(v => { const r = imgRender(m, tw, th, v.k); return `<button type="button" class="lb-imgvar${m.kind === v.k ? " on" : ""}" data-kind="${v.k}" title="${esc(T(v.tip))}">
            <span class="lb-imgbg" style="width:${VW_}px;height:${vh}px;${m.bg !== "none" && esl ? `background:${INK[m.bg]}` : ""}"><img src="${r.url}" alt="" style="width:${VW_}px;height:${vh}px"></span>
            <b>${esc(T(v.he))}</b><span class="mut">${esc(T(v.tip))}</span>${r.cover > 0.6 ? `<span class="lb-imgwarn">${esc(T("כמעט הכול שחור"))}</span>` : ""}</button>`; }).join("")}</div>
        <div class="lb-imgctl">
          <label>${esc(T("ניגודיות"))}<input type="range" min="-60" max="100" step="5" data-r="contrast" value="${m.contrast}"></label>
          <label>${esc(T("בהירות"))}<input type="range" min="-60" max="60" step="5" data-r="bright" value="${m.bright}"></label>
          <label class="lb-imgck"><input type="checkbox" data-c="invert"${m.invert ? " checked" : ""}>${esc(T("הפוך (לבן על שחור)"))}</label>
        </div>
        ${esl ? `<div class="lb-imgrow"><b>${esc(T("צבע התמונה"))}</b>${chips("ink", inkList, m.ink)}</div>
          <div class="lb-imgrow"><b>${esc(T("רקע"))}</b>${chips("bg", bgList, m.bg)}</div>
          <div class="lb-imgrow"><label class="lb-imgck"><input type="checkbox" data-c="auto"${m.auto !== false ? " checked" : ""}>${esc(T("ניגודיות אוטומטית – על רקע כהה התמונה נצבעת לבן"))}</label>
            ${ink !== m.ink ? `<span class="lb-imgnote">${esc(T("התמונה תוצג ב"))}${esc(T(INK_HE[ink]))}</span>` : ""}</div>` : ""}
        <div class="lb-dbtns"><button type="button" class="btn amber" data-ok>${esc(T(m.isNew ? "הוסף למדבקה" : "עדכן"))}</button>
          <button type="button" class="btn" data-close>${esc(T("ביטול"))}</button></div>`;
    };
    const wire = d => {
      d.querySelectorAll("[data-kind]").forEach(b => b.onclick = () => { m.kind = b.dataset.kind; again(); });
      d.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => { m.mode = b.dataset.mode; if (!["none", "white", ...cols()].includes(m.bg)) m.bg = "none"; if (!["black", "white", ...cols()].includes(m.ink)) m.ink = "black"; if (m.kind === "tones" && cols().length < 2) m.kind = "otsu"; again(); });
      d.querySelectorAll("[data-ink]").forEach(b => b.onclick = () => { m.ink = b.dataset.ink; again(); });
      d.querySelectorAll("[data-bg]").forEach(b => b.onclick = () => { m.bg = b.dataset.bg; again(); });
      d.querySelectorAll("[data-r]").forEach(r => r.onchange = () => { m[r.dataset.r] = +r.value; again(); });
      d.querySelectorAll("[data-c]").forEach(c => c.onchange = () => { m[c.dataset.c] = c.checked; again(); });
      d.querySelector("[data-ok]").onclick = () => {
        imgPaint(m);
        if (m.isNew) { delete m.isNew; S.imgs = (S.imgs || []).concat(m); }
        S.selImg = m.id; S.sel = null; d.close(); S.tab = "image"; refresh();
      };
    };
    const again = () => { const d = $("#lbDlg"), y = d ? d.scrollTop : 0; dlg(body(), wire); const d2 = $("#lbDlg"); if (d2) d2.scrollTop = y; };
    dlg(body(), wire);
  }
  function imgAct(a) {
    const m = selImg();
    if (a === "img-add") return pickImage();
    if (!m) return;
    if (a === "img-edit") return imgDlg(m);
    if (a === "img-del") { S.imgs = S.imgs.filter(x => x !== m); S.selImg = null; return refresh(); }
    if (a.startsWith("img-ink-")) { m.ink = a.slice(8); imgPaint(m); return refresh(); }
    if (a.startsWith("img-bg-")) { m.bg = a.slice(7); imgPaint(m); return refresh(); }
  }
  function imgRibbon() {
    const m = selImg(), esl = S.dev === "esl", cols = colorsOf(m && m.mode);
    const chip = (a, c, on) => `<button type="button" class="lb-chip${on ? " on" : ""}" data-a="${a}"${m ? "" : " disabled"}><i style="background:${c === "none" ? "transparent" : INK[c]}"></i>${esc(T(INK_HE[c]))}</button>`;
    return grp("תמונה", btn("img-add", "image", "הוסף תמונה", {big: true, tip: "תמונה מהטלפון או מהמחשב – לוגו, כשרות, איור"})
        + btn("img-edit", "cmp", "סגנון ההמרה", {off: !m, tip: "בחירה מחדש בין גרסאות השחור-לבן"}) + btn("img-del", "eyeoff", "מחק", {off: !m}))
      + (esl ? grp("צבע התמונה", `<div class="lb-chips">${["black", "white", ...cols.filter(c => c !== "black")].map(c => chip("img-ink-" + c, c, m && m.ink === c)).join("")}</div>`)
             + grp("רקע", `<div class="lb-chips">${["none", "white", ...cols].map(c => chip("img-bg-" + c, c, m && (m.bg || "none") === c)).join("")}</div>`)
        : grp("הדפסה", `<p class="lb-caltip">${esc(T("מדבקה מודפסת רק בשחור. הלבן בתמונה שקוף."))}</p>`))
      + grp("מה זה עושה", `<p class="lb-caltip">${m ? `${num(m.px[0] + "×" + m.px[1])} ${esc(T("נקודות. גוררים להזזה, הפינה – לגודל."))}` : esc(T("מוסיפים תמונה ובוחרים איך היא תיראה בשחור-לבן."))}</p>`);
  }

  /* ---------- הבמה: "נייר" בגודל המדבקה על שולחן אפור, עם סרגלי מ"מ (0 מימין, כמו באופיס בעברית) ---------- */
  let K = 4, PW = 0, PH = 0, ROT = 0;
  const RS = 22;                                                // עובי הסרגל
  function toPaper(ev) {                                       // נקודת מסך → מ"מ על המדבקה
    const st = $("#lbStage").getBoundingClientRect(), sx = ev.clientX - st.left, sy = ev.clientY - st.top;
    let px, py;
    if (ROT === 90) { px = sy; py = PH - sx; } else if (ROT === 270) { px = PW - sy; py = sx; } else if (ROT === 180) { px = PW - sx; py = PH - sy; } else { px = sx; py = sy; }
    return [px / K, py / K];
  }
  function rulerSvg(len, horiz, hl) {
    const L = len * K, pts = [], step = K >= 3 ? 1 : 5, every = K * 10 >= 22 ? 10 : 20;
    for (let m = 0; m <= len + 0.01; m += step) {
      const p = horiz ? (len - m) * K : m * K, t = m % 10 === 0 ? 10 : m % 5 === 0 ? 7 : 4;
      pts.push(horiz ? `M${p.toFixed(1)} ${RS}v-${t}` : `M${RS} ${p.toFixed(1)}h-${t}`);
    }
    let lab = "";
    for (let m = every; m < len; m += every) {
      const p = horiz ? (len - m) * K : m * K;
      lab += horiz ? `<text x="${p.toFixed(1)}" y="10" text-anchor="middle">${m}</text>` : `<text x="9" y="${p.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" transform="rotate(-90 9 ${p.toFixed(1)})">${m}</text>`;
    }
    const hi = hl ? (horiz ? `<rect class="hl" x="${hl[0] * K}" y="0" width="${hl[1] * K}" height="${RS}"/>` : `<rect class="hl" x="0" y="${hl[0] * K}" width="${RS}" height="${hl[1] * K}"/>`) : "";
    return `<svg width="${horiz ? L : RS}" height="${horiz ? RS : L}" aria-hidden="true">${hi}<path d="${pts.join("")}"/>${lab}</svg>`;
  }
  function drawStage() {
    const box = $("#lbStageBox"); if (!box || !S.layout) return;
    const [W, H] = LBL(); ROT = viewRot();
    const [VW, VH] = VDIM();
    const avail = Math.max(200, (box.clientWidth || 320) - 24 - (S.rulers ? RS : 0)) * S.zoom;
    K = avail / VW; PW = W * K; PH = H * K;
    const SW = VW * K, SH = VH * K;
    const tf = ROT === 90 ? `translate(${PH}px,0) rotate(90deg)` : ROT === 270 ? `translate(0,${PW}px) rotate(-90deg)` : ROT === 180 ? `translate(${PW}px,${PH}px) rotate(180deg)` : "none";
    const key = JSON.stringify(cleanEdits()), real = S.after && key === S.afterKey && !S.orig;
    const base = S.orig ? S.before : real ? S.after : S.before;
    const blk = blockedCodes(), wrn = warnCodes(), [W0, H0] = LBL0(), oy = OY();
    const px = b => `left:${b.l * K}px;top:${b.t * K}px;width:${b.w * K}px;height:${b.h * K}px`;
    const crop = b => `background-size:${W0 * K}px ${H0 * K}px;background-position:${-b.l * K}px ${-(b.t - oy) * K}px`;
    let holes = "", ghosts = "", boxes = "", selV = null;
    for (const it0 of items()) {
      const it = eff(it0), e = S.edits[it0.code] || {}, b0 = boxOf(it0), b = boxOf(it);
      const moved = Math.abs(b.l - b0.l) + Math.abs(b.t - b0.t) + Math.abs(b.w - b0.w) + Math.abs(b.h - b0.h) > 0.05;
      const restyled = (e.size != null && +e.size !== +it0.size) || (e.bold != null && !!e.bold !== !!it0.bold) || (e.align != null && +e.align !== +it0.align);
      const hidden = e.print === 0;
      if (!real && !S.orig && (moved || restyled || hidden)) {
        holes += `<div class="lb-hole" style="${px(b0)}"></div>`;
        if (!hidden) {
          const sc = +it0.size > 0 && +it.size > 0 ? (+it.size / +it0.size) : 1;
          ghosts += `<div class="lb-ghost" style="${px(b)}"><div style="width:${b0.w * K}px;height:${b0.h * K}px;transform:scale(${sc});
            background-image:url(${png(S.before)});${crop(b0)}"></div></div>`;
        }
      }
      if (S.orig) continue;
      const sel = String(S.sel) === String(it0.code);
      if (sel) selV = toView(b);
      boxes += `<div class="lb-box${sel ? " sel" : ""}${hidden ? " off" : ""}${blk.has(String(it0.code)) ? " blk" : wrn.has(String(it0.code)) ? " wrn" : ""}" data-code="${it0.code}" style="${px(b)}">
        ${sel && !fixedSize(it0) && !hidden ? HANDLES.map(h => `<i class="lb-h" data-h="${h}"></i>`).join("") : ""}</div>`;
    }
    let adds = "";
    if (!S.orig) for (const m of S.imgs || []) {
      const sel = m.id === S.selImg, bg = S.dev === "esl" && m.bg && m.bg !== "none" ? `background:${INK[m.bg]};` : "";
      adds += `<div class="lb-addimg${sel ? " sel" : ""}" data-img="${m.id}" style="${px(m)};${bg}"><img src="${m.url}" alt="" draggable="false">${sel ? `<i class="lb-h" data-h="se"></i><i class="lb-h" data-h="nw"></i>` : ""}</div>`;
    }
    const grid = S.grid ? `<div class="lb-gridl" style="background-size:${5 * K}px ${5 * K}px"></div>` : "";
    const stage = `<div class="lb-stage" id="lbStage" style="width:${SW}px;height:${SH}px">
      <div class="lb-paper${S.stock.shape && S.stock.shape !== "rect" ? " shaped" : ""}" id="lbPaper" style="width:${PW}px;height:${PH}px;transform:${tf}">
        <div class="lb-clip" style="border-radius:${shapeCss()}"><img src="${png(base)}" alt="${esc(T("המדבקה"))}" draggable="false"
          style="left:0;top:${oy * K}px;width:${W0 * K}px;height:${H0 * K}px">${grid}${holes}${ghosts}</div>${boxes}${adds}</div></div>`;
    const keepX = box.scrollLeft, keepY = box.scrollTop;
    box.classList.toggle("zoom", S.zoom > 1);
    box.innerHTML = S.rulers ? `<div class="lb-sheet" style="grid-template-columns:${SW}px ${RS}px;grid-template-rows:${RS}px ${SH}px">
        <div class="lb-hr">${rulerSvg(VW, true, selV ? [selV.l, selV.w] : null)}</div><div class="lb-corner"></div>
        ${stage}<div class="lb-vr">${rulerSvg(VH, false, selV ? [selV.t, selV.h] : null)}</div></div>`
      : `<div class="lb-sheet" style="grid-template-columns:${SW}px;grid-template-rows:${SH}px">${stage}</div>`;
    box.scrollLeft = keepX; box.scrollTop = keepY;
    bindStage();
  }

  /* ---------- מגע ועכבר ---------- */
  let D = null;                                                 // גרירה פעילה
  function bindStage() {
    const paper = $("#lbPaper"); if (!paper) return;
    paper.onpointerdown = ev => {
      if (ev.button > 0) return;
      const h = ev.target.closest(".lb-h"), bx = ev.target.closest(".lb-box");
      const [mx, my] = toPaper(ev);
      const ai = ev.target.closest(".lb-addimg");                // תמונה שהוספנו: נגיעה = בחירה, גרירה = הזזה, פינה = גודל (באותו יחס)
      if (ai) {
        ev.preventDefault();
        const m = (S.imgs || []).find(x => x.id === ai.dataset.img); if (!m) return;
        if (S.selImg !== m.id || S.sel != null) { S.selImg = m.id; S.sel = null; if (S.tab !== "image") S.tab = "image"; drawStage(); drawRibbon(); }
        const el = document.querySelector(`.lb-addimg[data-img="${m.id}"]`) || ai, b0 = {l: m.l, t: m.t, w: m.w, h: m.h}, hd = h ? h.dataset.h : null, [W, H] = LBL();
        try { $("#lbPaper").setPointerCapture(ev.pointerId); } catch (_) {}
        const mv = e2 => {
          if (e2.pointerId !== ev.pointerId) return;
          const [x2, y2] = toPaper(e2), dx = x2 - mx, dy = y2 - my;
          if (hd) {
            const ar = b0.h / b0.w; let w = Math.max(3, b0.w + (hd === "se" ? dx : -dx)); w = Math.min(w, W, H / ar);
            m.w = r1(w); m.h = r1(w * ar); if (hd === "nw") { m.l = r1(b0.l + b0.w - m.w); m.t = r1(b0.t + b0.h - m.h); }
          } else { m.l = r1(Math.max(0, Math.min(W - m.w, b0.l + dx))); m.t = r1(Math.max(0, Math.min(H - m.h, b0.t + dy))); }
          Object.assign(el.style, {left: m.l * K + "px", top: m.t * K + "px", width: m.w * K + "px", height: m.h * K + "px"});
        };
        const up = e2 => {
          if (e2.pointerId !== ev.pointerId) return;
          document.removeEventListener("pointermove", mv); document.removeEventListener("pointerup", up);
          if (hd) imgPaint(m);                                       // גודל חדש → נקודות חדשות
          drawStage(); drawRibbon();
        };
        document.addEventListener("pointermove", mv); document.addEventListener("pointerup", up);
        return;
      }
      if (S.selImg) { S.selImg = null; if (!bx) { drawStage(); drawRibbon(); } }
      if (h && bx) return startDrag(ev, bx.dataset.code, "resize", h.dataset.h, mx, my);
      if (bx && String(bx.dataset.code) === String(S.sel)) return startDrag(ev, bx.dataset.code, "move", null, mx, my);
      // פריט אחר / רקע: נגיעה = בחירה; לחיצה ארוכה = בחירה + גרירה (בעכבר – גרירה מיד)
      const p0 = {x: ev.clientX, y: ev.clientY, id: ev.pointerId, mx, my, t: Date.now()};
      if (bx && ev.pointerType === "mouse") { select(bx.dataset.code); return startDrag(ev, bx.dataset.code, "move", null, mx, my); }
      D = {pending: true, p0, code: bx ? bx.dataset.code : null, timer: bx ? setTimeout(() => {
        if (!D || !D.pending) return;
        select(D.code);
        if (navigator.vibrate) try { navigator.vibrate(15); } catch (_) {}
        startDrag(null, D.code, "move", null, p0.mx, p0.my, p0.id);
      }, 380) : 0};
    };
  }
  function startDrag(ev, code, kind, handle, mx, my, pid) {
    if (D && D.timer) clearTimeout(D.timer);
    const it = eff(orig(code));
    D = {code, kind, handle, mx, my, b0: boxOf(it), it, id: ev ? ev.pointerId : pid, moved: false};
    if (ev) { ev.preventDefault(); try { $("#lbPaper").setPointerCapture(ev.pointerId); } catch (_) {} }
  }
  function onMove(ev) {
    if (!D) return;
    if (D.pending) {
      if (Math.hypot(ev.clientX - D.p0.x, ev.clientY - D.p0.y) > 8) { clearTimeout(D.timer); D = null; }   // זו גלילה
      return;
    }
    if (ev.pointerId !== D.id) return;
    const [mx, my] = toPaper(ev), [W, H] = LBL();
    let dx = mx - D.mx, dy = my - D.my;
    if (!D.moved && Math.hypot(dx, dy) * K < 3) return;
    D.moved = true;
    const b = Object.assign({}, D.b0), MIN = 1.5;
    if (D.kind === "move") {
      b.l = Math.max(0, Math.min(W - b.w, b.l + dx)); b.t = Math.max(0, Math.min(H - b.h, b.t + dy));
    } else {
      const h = D.handle;
      if (h.includes("w")) { const l = Math.max(0, Math.min(b.l + b.w - MIN, b.l + dx)); b.w += b.l - l; b.l = l; }
      if (h.includes("e")) b.w = Math.max(MIN, Math.min(W - b.l, b.w + dx));
      if (h.includes("n")) { const t = Math.max(0, Math.min(b.t + b.h - MIN, b.t + dy)); b.h += b.t - t; b.t = t; }
      if (h.includes("s")) b.h = Math.max(MIN, Math.min(H - b.t, b.h + dy));
    }
    D.b = b;
    const el = document.querySelector(`.lb-box[data-code="${CSS.escape(String(D.code))}"]`);
    if (el) Object.assign(el.style, {left: b.l * K + "px", top: b.t * K + "px", width: b.w * K + "px", height: b.h * K + "px"});
    ev.preventDefault();
  }
  function onUp(ev) {
    if (!D) return;
    if (D.pending) {                                            // נגיעה קצרה = בחירה
      clearTimeout(D.timer);
      const code = D.code; D = null;
      if (code == null) { if (S.sel != null) select(null); return; }
      select(code); return;
    }
    if (ev && ev.pointerId !== D.id) return;
    const d = D; D = null;
    if (d.moved && d.b) change(d.code, fromBox(d.b, d.it));
  }
  document.addEventListener("pointermove", onMove, {passive: false});
  document.addEventListener("pointerup", onUp);
  document.addEventListener("pointercancel", ev => { if (D && D.pending) { clearTimeout(D.timer); D = null; } else if (D && ev.pointerId === D.id) onUp(ev); });
  document.addEventListener("touchmove", ev => { if (D && !D.pending) ev.preventDefault(); }, {passive: false});   // בזמן גרירה – בלי גלילה

  /* מקלדת (במחשב): חצים = הזזה (Shift = 2 מ"מ), Ctrl+Z / Ctrl+Y, Delete = הסתר, Esc = בטל בחירה */
  document.addEventListener("keydown", ev => {
    if (!$("#lbStage") || /^(INPUT|SELECT|TEXTAREA)$/.test((ev.target || {}).tagName || "")) return;
    const dl = $("#lbDlg"); if (dl && dl.open) return;
    const k = ev.key, c = ev.ctrlKey || ev.metaKey;
    if (c && (k === "s" || k === "S")) { ev.preventDefault(); return saveDesign(false); }
    if (c && (k === "z" || k === "Z")) { ev.preventDefault(); return ev.shiftKey ? redo() : undo(); }
    if (c && (k === "y" || k === "Y")) { ev.preventDefault(); return redo(); }
    if (S.selImg && (k === "Delete" || k === "Backspace")) { ev.preventDefault(); return imgAct("img-del"); }
    if (S.sel == null) return;
    const dir = {ArrowUp: "u", ArrowDown: "d", ArrowLeft: "l", ArrowRight: "r"}[k];
    if (dir) { ev.preventDefault(); return nudge(dir, ev.shiftKey ? 2 : 0.5); }
    if (k === "Delete" || k === "Backspace") { ev.preventDefault(); return act("hide"); }
    if (k === "Escape") return select(null);
  });

  function bindTop() {
    const m = $("#lbM"), f = $("#lbF"), i = $("#lbI");
    const leave = () => !(dirty() && Object.keys(S.edits).length) || confirm(T("יש שינויים שלא נשמרו. להמשיך בלי לשמור?"));
    const fresh = () => { S.design = null; S.savedKey = "{}"; S.prof = null; S.imgs = []; S.selImg = null; };
    document.querySelectorAll(".lb-tabs [data-dev]").forEach(b => b.onclick = async () => {
      if (b.dataset.dev === S.dev || !leave()) return;
      S.dev = b.dataset.dev; S.machine = S.fmt = S.item = null; fresh(); reset(); S.tab = "home"; S.busy = true; draw();
      try { await loadDev(); } catch (e) { S.err = e.message || String(e); }
      S.busy = false; draw();
    });
    if (m) m.onchange = () => { if (!leave()) return draw(); S.machine = m.value || null; S.fmt = S.item = null; fresh(); reset(); draw(); };
    if (f) f.onchange = () => { if (!leave()) return draw(); S.fmt = f.value || null; const its = S.fmt ? itemsOf(S.fmt) : []; S.item = its.length ? its[0].i : null; fresh(); open().then(loadProfile); };
    if (i) i.onchange = () => {                                 // פריט לדוגמה אחר – אותו עיצוב, תמונה אחרת
      S.item = i.value || null;
      reopenKeep();
    };
  }

  let rz = 0;
  window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if ($("#lbStageBox")) drawStage(); }, 200); });

  async function view() {
    $("#v").innerHTML = `<h2>${esc(T("עיצוב מדבקות ותגים"))}</h2><p class="mut">${esc(T("טוען…"))}</p>`;
    try { await loadDev(); } catch (e) { if (S.dev === "packer") S.pk = S.pk || {}; S.err = e.message || String(e); }
    draw();
  }
  registerModule({key: "labels", title: "עיצוב מדבקות ותגים", desc: "מדבקות מכונות האריזה, המשקלים והתגים – עריכה כמו באופיס: סרגל כלים למעלה, המדבקה למטה, בדיקה לפני כל פרסום.", view});
})();
