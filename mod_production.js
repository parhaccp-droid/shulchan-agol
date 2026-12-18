/* שולחן עגול – מודול ייצור (key: production) – כמו באפליקציה של פר בקר (אפי 02/12: "להעתיק קומפלט").
   תפריט "ייצור" → טחונים (תחנת תבלינים, עמדות טחינה/עירבול/אריזה, כל השלבים במסך אחד) · תכנון ייצור · מסך מנה.
   השרת: 0135_production_like_app.sql (prod_*). כל כתיבה נכנסת לתור בטלפון ונשלחת ברקע – עובד גם בלי רשת.
   PC – חישובים טהורים (גם של 0030), נבדקים ב-node: cloud/tests/recipes_production_calc.test.js. */
"use strict";

const PC = (function () {
  const num = v => (v === null || v === undefined || v === "" || isNaN(+v)) ? null : +v;
  const r3 = v => v == null ? null : Math.round(v * 1000) / 1000;
  const r2 = v => v == null ? null : Math.round(v * 100) / 100;

  /* צפי לאצווה: מתכון – המשקל שנכנס × תפוקה בתהליך; פירוק – לכל חלק אחוז תקני (כמו batch_open ב-SQL) */
  function expected(kind, plannedKg, opts) {
    if (kind === "breakdown") return (opts.yields || []).map(y => ({plu: y.plu ?? null, waste_kind: y.waste_kind ?? null, name: y.name,
      std_pct: num(y.std_pct), kg: r3(plannedKg * num(y.std_pct) / 100)}));
    return [{plu: opts.plu, name: opts.name, kg: r3(plannedKg * (num(opts.yield_pct) || 100) / 100)}];
  }

  /* סיכום אצווה (כמו batch_close ב-SQL): נכנס, יצא, פחת, חסר, תפוקה */
  function summary(inputs, outputs) {
    const live = x => x.status !== "removed";
    const inKg = inputs.filter(live).reduce((a, x) => a + (num(x.kg) || 0), 0);
    const outKg = outputs.filter(o => live(o) && o.plu != null).reduce((a, x) => a + (num(x.kg) || 0), 0);
    const waste = outputs.filter(o => live(o) && o.waste_kind).reduce((a, x) => a + (num(x.kg) || 0), 0);
    return {in_kg: r3(inKg), out_kg: r3(outKg), waste_kg: r3(waste), missing_kg: r3(inKg - outKg - waste),
      yield_pct: inKg > 0 ? r2(outKg / inKg * 100) : null};
  }

  /* צפוי מול בפועל, לכל מוצר/סוג פחת. הצפי מוקטן/מוגדל לפי מה שנכנס בפועל (אם נכנס יותר מהמתוכנן – מצפים ליותר) */
  function compare(expectedRows, outputs, plannedKg, inKg) {
    const f = num(plannedKg) && num(inKg) ? inKg / plannedKg : 1;
    const key = o => o.plu != null ? "p" + o.plu : "w" + o.waste_kind;
    const act = {};
    outputs.filter(o => o.status !== "removed").forEach(o => { act[key(o)] = (act[key(o)] || 0) + (num(o.kg) || 0); });
    const rows = (expectedRows || []).map(e => {
      const exp = r3((num(e.kg) || 0) * f), a = r3(act[key(e)] || 0);
      delete act[key(e)];
      return {key: key(e), plu: e.plu ?? null, waste_kind: e.waste_kind ?? null, name: e.name, expected: exp, actual: a,
        diff: r3(a - exp), pct: exp ? r2(a / exp * 100) : null};
    });
    Object.entries(act).forEach(([k, a]) => rows.push({key: k, plu: k[0] === "p" ? +k.slice(1) : null, waste_kind: k[0] === "w" ? k.slice(1) : null,
      name: null, expected: 0, actual: r3(a), diff: r3(a), pct: null}));
    return rows;
  }

  /* פירוק: עלות הכניסה מתחלקת לפי שווי המכירה (ק"ג × מחיר). שומן/עצם/פחת בלי שווי. כמו breakdown_costs ב-SQL */
  function breakdownAlloc(inputCost, parts) {
    const val = parts.reduce((a, p) => a + (num(p.kg) || 0) * (num(p.price) || 0), 0);
    const f = val > 0 ? inputCost / val : null;
    return {sale_value: r2(val), factor: f == null ? null : Math.round(f * 1e4) / 1e4,
      parts: parts.map(p => ({plu: p.plu, kg: p.kg, price: p.price, cost_per_kg: f == null || p.price == null ? null : r2(p.price * f)}))};
  }

  /* התחנה הבאה באצווה */
  function nextStep(steps) { return (steps || []).find(s => s.status === "pending" || s.status === "claimed") || null; }

  /* ---------- תור פעולות במכשיר ---------- */
  function qAdd(queue, action, newId, now) {
    return queue.concat([Object.assign({id: newId(), at: now || new Date().toISOString()}, action)]);
  }
  /* תשובת השרת: ok (כולל "already") → יוצא מהתור; שגיאה → לרשימת "לא נקלט" שהעובד/המנהל רואה ומחליט.
     פעולה שלא קיבלה תשובה (נקטע באמצע) נשארת בתור. */
  function qApply(queue, results) {
    const by = {}; (results || []).forEach(r => { by[r.id] = r; });
    const keep = [], failed = [], done = [];
    queue.forEach(a => { const r = by[a.id]; if (!r) keep.push(a); else if (r.ok) done.push(Object.assign({}, a, {result: r})); else failed.push(Object.assign({}, a, {error: r.msg || r.status})); });
    return {queue: keep, failed, done};
  }
  /* תצוגה מקומית: מה שבתור עוד לא בשרת – מוצג כ"ממתין" על האצוות */
  function overlay(batches, queue) {
    const out = (batches || []).map(b => Object.assign({}, b, {inputs: (b.inputs || []).slice(), outputs: (b.outputs || []).slice(), steps: (b.steps || []).map(s => Object.assign({}, s))}));
    const find = ref => out.find(b => b.id === ref || b.client_id === ref);
    (queue || []).forEach(a => {
      if (a.type === "open_batch" && !find(a.client_batch || a.id)) {
        out.push({id: a.client_batch || a.id, client_id: a.client_batch || a.id, batch_no: "ממתין", pending: true, kind: a.kind || "recipe",
          plu: a.plu ?? null, name: a.name || "", planned_kg: a.planned_kg, expected: a.expected || [], inputs: [], outputs: [], steps: a.steps || [], opened_at: a.at});
        return;
      }
      if (a.type === "remove") {                       // ביטול לא יודע באיזו אצווה – מחפשים בכולן
        out.forEach(x => {
          x.inputs = x.inputs.filter(i => i.client_id !== a.target && i.id !== a.target);
          x.outputs = x.outputs.filter(i => i.client_id !== a.target && i.id !== a.target);
        });
        return;
      }
      const b = find(a.batch);
      if (!b) return;
      if (a.type === "add_input") b.inputs.push({client_id: a.id, kg: a.kg, lot: a.lot, carton_barcode: a.carton_barcode, status: "ממתין", pending: true, at: a.at});
      if (a.type === "add_output") b.outputs.push({client_id: a.id, plu: a.plu ?? null, waste_kind: a.waste_kind ?? null, kg: a.kg, units: a.units, pending: true, at: a.at});
      if (a.type === "step") { const s = b.steps.find(x => x.pos === a.pos); if (s) { s.status = a.action === "done" ? "done" : "claimed"; s.pending = true; } }
      if (a.type === "close") b.closing = true;
    });
    return out;
  }

  return {expected, summary, compare, breakdownAlloc, nextStep, qAdd, qApply, overlay};
})();

if (typeof module !== "undefined" && module.exports) module.exports = PC;

/* ===================== חישובים טהורים למסכים כמו באפליקציה (נבדקים ב-node) ===================== */
Object.assign(PC, (function () {
  const r3 = v => Math.round(v * 1000) / 1000;
  const isFat = p => /שומן/.test(p.name || "");
  /* חלוקת הרכיבים לסעיפי המנה – כמו batchRender באפליקציה:
     טחינה = בשר (בלי שומן, מהגדול לקטן) → שומן → מה שמסומן "נטחן"; חיתוך בשווארמה בתוך הטחינה;
     עירבול = ירק שלא נטחן, נוזלים ושאר; עיצוב = מה שמסומן "נכנס בעיצוב" */
  function sections(info) {
    const parts = (info && info.parts) || [];
    const shape = parts.filter(p => p.shape);
    const rest = parts.filter(p => !p.shape);
    const grind = rest.filter(p => p.kind === "meat" || p.grind || p.cut);
    const meat = grind.filter(p => p.kind === "meat" && !isFat(p)).sort((a, b) => b.kg - a.kg);
    const fat = grind.filter(p => isFat(p));
    const grVeg = grind.filter(p => p.kind !== "meat" && !isFat(p));
    const mixOnly = rest.filter(p => !(p.kind === "meat" || p.grind || p.cut));
    return {
      grind: meat.concat(fat, grVeg), cut: grind.some(p => p.cut),
      groundKg: r3(grind.reduce((a, p) => a + (+p.kg || 0), 0)),
      mixVeg: mixOnly.filter(p => p.kind !== "liquid" && p.kind !== "other"),
      liquids: mixOnly.filter(p => p.kind === "liquid"), others: mixOnly.filter(p => p.kind === "other"),
      shape: shape.concat((info && info.side) || []), casing: (info && info.casing) || []
    };
  }
  /* מצב מנה בעמדה – כמו stState: fin / wait / ready + הטקסט */
  function stState(st, l, hasSpices) {
    if (st === "grind") {
      if (l.grind) return ["fin", "נטחנה ✓"];
      if (hasSpices && l.bag !== "מוכנה") return ["wait", "ממתינה לתבלינים"];
      return ["ready", l.status === "בייצור" ? "בטחינה" : "מוכנה לטחינה"];
    }
    if (st === "mix") {
      if (l.mix && !l.nomix) return ["fin", "עורבלה ✓"];
      if (!l.grind) return ["wait", "ממתינה לטחינה"];
      return ["ready", "מוכנה לעירבול"];
    }
    if (l.status === "הסתיימה") return ["fin", "נארזה ✓"];
    if (!l.mix) return ["wait", "ממתינה לעירבול"];
    return ["ready", "מוכנה לאריזה"];
  }
  /* שורת תכנון: גודל מנה בפועל וסה"כ, וכמות לכל רכיב – כמו pmRender */
  function planRow(prod, row) {
    const full = +(prod && prod.full_kg) || 0, pct = +(row.pct || 100), n = +(row.batches || 0);
    const act = r3(full * pct / 100), tot = r3(act * n), f = full ? tot / full : 0;
    const q = {}; ((prod && prod.parts) || []).forEach(p => { q[p.id] = r3((q[p.id] || 0) + p.q * f); });
    return {act, tot, q, spice: r3(((prod && prod.spice_q) || 0) * f)};
  }
  /* שעון ערבול m:ss */
  const mmss = s => s == null ? "--:--" : `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, "0")}`;
  return {sections, stState, planRow, mmss};
})());

/* ===================== מסך "סריקה" והוצאת בשר – לוגיקה טהורה (נבדקת ב-node: cloud/tests/production_scan_logic.test.js) =====================
   מועתק מהאפליקציה (קוד מערכת 01/12): parseLabel / ruleParse / bestCode / findProduct / prodChoose / crateKey / msGroups / moGuess / FIFO. */
const PX = (function () {
  const clean = c => String(c == null ? "" : c).replace(/^'/, "").replace(/^\][A-Za-z]\d?/, "");
  const digits = c => clean(c).replace(/\D/g, "");
  const pad = n => String(n).padStart(2, "0");
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const mk = (y, m, d) => { const x = new Date(y, m - 1, d, 12); return (x.getMonth() === m - 1 && x.getDate() === d) ? iso(x) : null; };
  const addDays = (s, n) => { if (!s) return ""; const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + (+n || 0)); return iso(d); };
  const dmy = s => s ? `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}` : "";
  const daysTo = (s, today) => s ? Math.round((new Date(s + "T12:00:00") - new Date((today || iso(new Date())) + "T12:00:00")) / 864e5) : null;
  /* יום בשנה → תאריך. בלי ספרת שנה: השנה הנוכחית, ואם יוצא יותר מ-20 יום קדימה – שנה קודמת.
     עם ספרת שנה: העשור הנוכחי, ואם יוצא אחרי השנה הבאה – עשור קודם. */
  function doyDate(doy, yearDigit, today) {
    const now = today ? new Date(today + "T12:00:00") : new Date();
    doy = +doy; if (!(doy >= 1 && doy <= 366)) return null;
    let y;
    if (yearDigit == null || yearDigit === "") { y = now.getFullYear(); const d = new Date(y, 0, doy, 12); if (d - now > 20 * 864e5) y--; }
    else { y = now.getFullYear() - (now.getFullYear() % 10) + (+yearDigit); if (y > now.getFullYear() + 1) y -= 10; }
    return iso(new Date(y, 0, doy, 12));
  }
  function byFmt(s, fmt) {
    if (!s) return null;
    const f = String(fmt || "ddmmyy").toLowerCase();
    let y, m, d;
    if (f === "yyyymmdd") { y = +s.slice(0, 4); m = +s.slice(4, 6); d = +s.slice(6, 8); }
    else if (f === "yymmdd") { y = 2000 + +s.slice(0, 2); m = +s.slice(2, 4); d = +s.slice(4, 6); }
    else if (f === "ddmmyyyy") { d = +s.slice(0, 2); m = +s.slice(2, 4); y = +s.slice(4, 8); }
    else { d = +s.slice(0, 2); m = +s.slice(2, 4); y = 2000 + +s.slice(4, 6); }
    if (y < 2015 || y > 2045) return null;
    return mk(y, m, d);
  }
  const fmtLen = (fmt, len) => fmt ? (String(fmt).toLowerCase().length) : (len || 6);

  /* ---------- מוצר לפי קוד (findProduct) ----------
     C = {products:[{code,name,sup,type,days,opts}], recv:[{c,name,sup}]} */
  function findProduct(C, p) {
    if (!p) return null;
    const list = (C.products || []), item = String(p.item || ""), ean = String(p.ean || "");
    if (item) { const x = list.find(q => q.code === item); if (x) return x; }
    if (item.length >= 6) { const x = list.find(q => q.code.length > item.length && q.code.endsWith(item)); if (x) return x; }
    if (ean) { const x = list.find(q => q.code === ean); if (x) return x; }
    // מהתעודות: מוצר מזוהה בלי אפשרויות
    const recv = C.recv || [];
    const r = (ean && recv.find(q => q.c === ean)) || (item.length === 13 && recv.find(q => q.c === item))
           || (item.length >= 7 && recv.find(q => q.c.length > item.length && q.c.endsWith(item)))
           || (item.length >= 7 && recv.find(q => q.c === item));
    if (r) return {code: r.c, name: r.name, sup: r.sup, days: 0, opts: [], fromRecv: true, type: ""};
    return supItem(C, item);
  }
  /* 11/12: מדבקת עוף עוז "שווארמה קצרה" (612386) ו"פ. מצונן מס' 2" (611624) – הברקוד נקרא, אבל הקוד קיים רק בפריט הספק
     (ברקוד בן 6 ספרות, מחוץ ל-recv). כאן: הקוד שבברקוד = אחד הקודים של פריט ספק (pscan_recv_items) →
     מוצר הסריקה של אותו פריט ספק, או של פריט ספק אחר עם אותו חומר גלם (אותו ספק קודם) – עם האפשרויות שלו;
     אחרת – פריט הספק עצמו. התוקף לא נלקח מימי המוצר הדומה (שווארמה קצרה = 5 ימים, שווארמה = 7): needExp – העובד מקליד מהמדבקה. */
  function supItem(C, item) {
    item = String(item || "");
    if (!/^\d{6,13}$/.test(item)) return null;
    const ri = C.ri || [], list = C.products || [];
    const r = ri.find(x => (x.codes || []).some(z => digits(z) === item));
    if (!r) return null;
    const via = {name: r.name, sup: r.sup, item};
    const prodOf = x => { for (const z of (x.codes || [])) { const p = list.find(q => q.code === String(z)); if (p) return p; } return null; };
    let p = prodOf(r);
    if (!p && r.raw) {
      const sibs = ri.filter(x => x !== r && x.raw === r.raw).sort((a, b) => (b.sup === r.sup) - (a.sup === r.sup));
      for (const x of sibs) { p = prodOf(x); if (p) break; }
    }
    if (p) return Object.assign({}, p, {via, needExp: true});
    const code = (r.codes || []).map(String).filter(z => digits(z) !== item).sort((a, b) => b.length - a.length)[0] || item;
    return {code, name: r.name, sup: r.sup, days: 0, opts: [], fromRecv: true, type: "", via, needExp: true};
  }

  /* שם מוצר מהמדבקה ↔ השם בפריט הספק / ברשימה: "פ. מצונן מספר 2" ≈ "פטם טרי מוכשר מס. 2 בפלסטון".
     קיצורים של הספקים, מילים נרדפות, בלי ה/ו/ב בתחילת מילה ובלי סיומות רבים. */
  const ABBR = {"פ": "פטם", "ה": "הודו", "נ": "נקבה", "ז": "זכר", "ט": "טרי", "ע": "עוף", "מס": "מספר", "תפז": "תפזורת", "תפ": "תפזורת", "פלסט": "פלסטון"};
  const SYN = {"מצונן": "טרי", "מקורר": "טרי", "צונן": "טרי", "עוף": "פטם", "תרנגולת": "פטם", "נקבה": "נקבה"};
  const STOP = new Set(["בפלסטון", "פלסטון", "מוכשר", "תפזורת", "בתפזורת", "קטן", "גדול", "של"]);
  function nameWords(s) {
    return String(s || "").replace(/['"׳״`]/g, "").replace(/\.(?=\S)/g, ". ").split(/[\s,\-–()\/*]+/).map(w => {
      const dot = /\.$/.test(w); w = w.replace(/\./g, "");
      if (ABBR[w] && (dot || w.length === 1 || w === "מס")) w = ABBR[w];
      w = SYN[w] || w;
      if (w.length > 3) w = w.replace(/^[הוב](?=...)/, "").replace(/(ים|ות|יים)$/, "");
      return w;
    }).filter(w => w && !STOP.has(w) && !STOP.has("ב" + w));
  }
  /* כמה ממילות השאלה נמצאות בשם (התחלת מילה בכל כיוון; מספר – רק מספר זהה). 0..1 */
  function nameScore(q, name) {
    const qw = nameWords(q), nw = nameWords(name);
    if (!qw.length || !nw.length) return 0;
    const hit = w => nw.some(z => /^\d+$/.test(w) || /^\d+$/.test(z) ? z === w : (z.startsWith(w) || (w.length >= 3 && w.startsWith(z) && z.length >= 3)));
    return qw.filter(hit).length / qw.length;
  }
  const known = (C, item, ean) => !!findProduct(C, {item, ean});

  /* ---------- כלל מדבקה (ruleParse) – חל רק אם קוד המוצר מוכר ----------
     כלל שנלמד לפריט מסוים (itemCode) חל רק על הפריט הזה: 06/12 כלל של מאסטרפוד (188142) "חטף" מדבקת כרעיים של עוף עוז
     (611518 – מוכר, באותו מקום) וקרא 44.5 ק"ג במקום 14.45. */
  function ruleParse(C, d) {
    for (const r of (C.rules || [])) {
      if (!r || r.len !== d.length || r.itemPos == null) continue;
      const item = d.substr(r.itemPos, r.itemLen);
      const want = String(r.itemCode || r.code || "").replace(/\D/g, "");
      const fits = want && (want === item || want.endsWith(item.replace(/^0+/, "")) && item.replace(/^0+/, "").length >= 4);
      if (r.itemCode != null && String(r.itemCode).replace(/\D/g, "") && !fits) continue;
      if (!known(C, item) && !fits) continue;
      const out = {item, raw: d, rule: true};
      if (want && !known(C, item) && known(C, want)) out.item = want;
      if (r.kgPos != null) { const k = +d.substr(r.kgPos, r.kgLen) / (r.kgDiv || Math.pow(10, r.kgDec == null ? 2 : r.kgDec)); if (k > 0 && k < 100) out.kg = Math.round(k * 1000) / 1000; }
      if (r.lotPos != null) out.lot = d.substr(r.lotPos, r.lotLen);
      if (r.expPos != null) out.exp = byFmt(d.substr(r.expPos, fmtLen(r.expFmt, r.expLen)), r.expFmt || (r.expLen === 8 ? "ddmmyyyy" : "ddmmyy"));
      if (r.prodPos != null) out.prod = byFmt(d.substr(r.prodPos, fmtLen(r.prodFmt, r.prodLen)), r.prodFmt || (r.prodLen === 8 ? "ddmmyyyy" : "ddmmyy"));
      (r.dates || []).forEach(x => {
        const v = byFmt(d.substr(x.pos, x.len || fmtLen(x.fmt)), x.fmt);
        if (!v) return;
        const role = x.role === "slaughter" ? "slaughter" : x.role === "frozen" ? "frozen" : x.role === "prod" ? "prod" : "exp";
        out[role] = v;
      });
      if (r.dayPos != null) out.slaughter = out.slaughter || doyDate(d.substr(r.dayPos, 3), r.yearPos != null ? d[r.yearPos] : null, C.today);
      if (out.prod && !out.exp && !out.slaughter) out.slaughter = out.prod;
      out.dated = !!(out.prod || out.exp || out.slaughter);
      return out;
    }
    return null;
  }

  /* ---------- פענוח ברקוד אחד (parseLabel) ---------- */
  function parseLabel(C, raw) {
    const d = digits(raw);
    if (!d) return null;
    let m;
    // ברקת: ddmmyy | פריט 6 | משקל 5 | קרטון 2
    if ((m = /^(\d{2})(\d{2})(\d{2})(\d{6})(\d{5})(\d{2})$/.exec(d)) && known(C, m[4])) {
      const sl = mk(2000 + +m[3], +m[2], +m[1]), kg = +m[5] / 100;
      if (sl && kg > 0) return {item: m[4], kg, lot: m[1] + m[2] + m[3] + m[6], slaughter: sl, dated: true, raw: d, fmt: "bareket19"};
    }
    // קורניש חן / עוף עוז: קידומת 2 | CID 4 | יום בשנה 3 | פריט 6 | משקל 4 | ביקורת
    if ((m = /^(\d{2})(\d{4})(\d{3})(\d{6})(\d{4})(\d)$/.exec(d)) && known(C, m[4])) {
      const sl = doyDate(m[3], null, C.today);
      if (sl) return {item: m[4], cid: m[2], lot: m[2], kg: +m[5] / 100, slaughter: sl, dated: true, raw: d, fmt: "cornish20"};
      // "יום בשנה" לא תקין (06/12: 390): קודם כלל שנלמד לפריט הזה; אחרת מבנה עוף עוז בלי תאריך – העובד משלים
      const rr = ruleParse(C, d);
      if (rr) return rr;
      return {item: m[4], cid: m[2], lot: m[2], kg: +m[5] / 100, dated: false, badDay: m[3], raw: d, fmt: "cornish20"};
    }
    // מילועוף (ריבוע): 1 | אצווה 5 | יום 3 | שנה 1 | פריט 7 | משקל 4 | ביקורת
    if ((m = /^1(\d{5})(\d{3})(\d)(\d{7})(\d{4})(\d)$/.exec(d)) && known(C, m[4])) {
      const sl = doyDate(m[2], m[3], C.today);
      if (sl) return {item: m[4], lot: m[1], kg: +m[5] / 100, slaughter: sl, dated: true, raw: d, fmt: "milo22"};
    }
    // GS1 אמיתי (אם מודול הקבלה טעון): GTIN + משקל + תאריכים
    if (typeof RCV !== "undefined" && RCV.parseGs1) {
      const g = RCV.parseGs1(raw);
      if (g && g.gtin) {
        const gt = g.gtin.replace(/^0+/, "");
        if (known(C, g.gtin) || known(C, gt) || known(C, gt.slice(-13)))
          return {item: known(C, g.gtin) ? g.gtin : known(C, gt) ? gt : gt.slice(-13), ean: gt.slice(-13), kg: g.kg, lot: g.lot, exp: g.expires, prod: g.produced, dated: !!(g.expires || g.produced), raw: d, fmt: "gs1"};
      }
    }
    // יבואן ישראלי: 729 + 10 ספרות + משקל 5
    if ((m = /^(729\d{10})(\d{5})$/.exec(d))) return {item: m[1].slice(6), ean: m[1], kg: +m[2] / 100, dated: false, raw: d, fmt: "ean729"};
    const r = ruleParse(C, d);
    if (r) return r;
    // 11/12: המבנה מוכר (עוז/קורניש 20, מילועוף 22) והמוצר לא – לא זורקים את המשקל, המספר ותאריך הייצור שבברקוד:
    // "מדבקה לא מוכרת" עם הנתונים, העובד רק בוחר מוצר (ההצעות לפי מה שהתקבל)
    if ((m = /^(\d{2})(\d{4})(\d{3})(\d{6})(\d{4})(\d)$/.exec(d))) {
      const sl = doyDate(m[3], null, C.today), kg = +m[5] / 100;
      if (sl && kg > 0 && kg < 60) return {kind: "unknown", struct: true, item: m[4], lot: m[2], kg, slaughter: sl, raw: d, fmt: "cornish20"};
    }
    if ((m = /^1(\d{5})(\d{3})(\d)(\d{7})(\d{4})(\d)$/.exec(d))) {
      const sl = doyDate(m[2], m[3], C.today), kg = +m[5] / 100;
      if (sl && kg > 0 && kg < 60) return {kind: "unknown", struct: true, item: m[4], lot: m[1], kg, slaughter: sl, raw: d, fmt: "milo22"};
    }
    if (d.length >= 6) return {kind: "unknown", item: d, raw: d};
    return null;
  }

  /* ---------- כמה ברקודים מאותה מדבקה (bestCode) ---------- */
  function bestCode(C, codes) {
    const ps = (codes || []).map(c => parseLabel(C, c)).filter(Boolean);
    if (!ps.length) return null;
    const kn = p => p.kind !== "unknown" && !!findProduct(C, p);
    const best = ps.find(p => p.dated && kn(p)) || ps.find(p => p.kind !== "unknown" && kn(p)) || ps.find(kn)
              || ps.find(p => p.dated) || ps.find(p => p.kind !== "unknown") || ps.find(p => p.struct) || ps[0];
    const bp = findProduct(C, best);
    ps.forEach(p => {
      if (p === best || p.kind === "unknown") return;
      const pp = findProduct(C, p);
      if (!(p.item === best.item || (pp && bp && pp.name === bp.name))) return;
      ["kg", "slaughter", "lot", "exp", "prod", "frozen", "cid"].forEach(k => { if ((best[k] == null || best[k] === "") && p[k] != null && p[k] !== "") best[k] = p[k]; });
    });
    best.all = (codes || []).slice();
    return best;
  }

  /* ---------- הרשומה של קרטון (prodChoose) ---------- */
  function record(C, p) {
    const prod = findProduct(C, p);
    if (!prod) return null;
    const days = prod.days != null && prod.days !== "" ? +prod.days : ((C.default_days || {})[prod.type] != null ? +(C.default_days || {})[prod.type] : null);
    const base = p.slaughter || p.prod || "";
    const out = {sup: prod.sup || p.sup || "", code: prod.code || p.item, name: prod.name, kg: p.kg == null ? "" : p.kg,
      slaughter: p.slaughter || "", made: p.prod || "", frozen: p.frozen || "",
      expiry: p.exp || (base && days && !prod.needExp ? addDays(base, days) : ""), lot: p.lot || p.cid || "", raw: p.raw || "", cid: p.cid || "",
      fromRecv: !!prod.fromRecv, type: prod.type || ""};
    // זוהה דרך פריט ספק: התוקף מהמדבקה (העובד מקליד), והשם שעל המדבקה נשמר בהערה
    if (prod.via) { out.via = prod.via; out.note = `זוהה לפי פריט הספק: ${prod.via.name} (${prod.via.item})`; if (!out.expiry) out.needExp = true; }
    return out;
  }

  /* מדבקת מגש של המכונה: 2 | PLU 6 | מחיר באגורות 5 | ביקורת */
  function tray(codes) {
    for (const c of codes || []) { const m = /^2(\d{6})(\d{5})\d$/.exec(digits(c)); if (m) return {plu: String(+m[1]), price: +m[2] / 100, raw: digits(c)}; }
    return null;
  }

  /* אותו קרטון לא פעמיים: קוד | אצווה בלי אפסים | ק"ג */
  const crateKey = r => (r && r.code && r.lot && r.kg !== "" && r.kg != null) ? `${r.code}|${String(r.lot).replace(/^0+/, "")}|${(+r.kg).toFixed(2)}` : "";

  /* שני ברקודים של אותו קרטון (תוך 30 שניות): המשקל של המוכר (באגורות) מופיע בספרות של הלא-מוכר */
  function sameCarton(prev, unkDigits, now) {
    if (!prev || prev.kind !== "ok" || !prev.at || now - prev.at > 30000) return false;
    const kg = +prev.rec.kg; if (!(kg > 0)) return false;
    const c = String(Math.round(kg * 100));
    return c.length >= 3 && c.length <= 5 && String(unkDigits).includes(c) && !String(prev.rec.raw || "").includes(unkDigits);
  }

  /* קבוצות לפי מוצר; לא מזוהים עם אותו צילום – קבוצה אחת */
  function groups(items, nameOf) {
    const g = {}, order = [];
    items.forEach((it, i) => {
      const k = it.rec.code ? "c:" + it.rec.code : it.photoKey ? "p:" + it.photoKey : "x:" + it.id;
      if (!g[k]) { g[k] = {key: k, code: it.rec.code, name: nameOf(it), sup: it.rec.sup, items: [], kg: 0}; order.push(k); }
      g[k].items.push(i); g[k].kg += +it.rec.kg || 0;
    });
    return order.map(k => g[k]);
  }

  /* "יש פלסטון ישן יותר בפנים": קליטה של אותו קוד, שהתקבלה לפני יום השחיטה של הנסרק, ועוד יש ממנה */
  function fifoOlder(fifo, rec, fam) {
    if (!rec || !rec.code || !rec.slaughter) return [];
    return (fifo || []).filter(x => (x.fam ? x.fam === fam : x.key === rec.code) && +x.left > 0 && String(x.got).slice(0, 10) < rec.slaughter);
  }
  /* משפחת מוצר ('משפחות עופות'): הראשונה שאחת המילים שלה בשם; משפחות "הודו" קודם (כמו private.px_family) */
  function family(families, name) {
    const nm = String(name || ""); if (!nm) return null;
    const fs = (families || []).slice().sort((a, b) => (/הודו/.test(b.name) ? 1 : 0) - (/הודו/.test(a.name) ? 1 : 0));
    const f = fs.find(x => (x.words || []).some(w => w && nm.includes(w)));
    return f ? f.name : null;
  }

  /* הוצאת בשר: איזה בשר זה? – בחירה ידנית → קישור נלמד לפי קוד → לפי שם → התאמת מילים מול חומרי התוכנית */
  const cleanName = s => String(s || "").replace(/[^֐-׿a-zA-Z0-9 ]/g, "").replace(/\s+/g, " ").trim();
  function guessMat(g, picked, map, needs) {
    if (picked) return picked;
    if (g.code && map[g.code]) return map[g.code];
    const cn = cleanName(g.name);
    if (cn && map[cn]) return map[cn];
    if (!g.name || !g.code) return "";
    let best = "", bs = 0;
    (needs || []).forEach(n => {
      const w = cleanName(n.name).split(" ").filter(x => x.length > 1); if (!w.length) return;
      let s = 0; w.forEach((x, i) => { if (cn.includes(x)) s += i === 0 ? 2 : 1; });
      if (s === w.length + 1 && s >= 2 && s > bs) { bs = s; best = n.id; }
    });
    return best;
  }
  const matKey = g => g.code || cleanName(g.name);

  /* "[סכין] לנקות: שוקיים (101), פרגיות (107)" ↔ {icon, name, out:[{name, plu}]} – לעריכה במסך "מוצרי הסריקה" */
  const ICON_HE = {tray: "מגש", knife: "סכין", skewer: "שיפוד", spice: "תבלין", shop: "חנות"};
  const ICON_KEY = Object.fromEntries(Object.entries(ICON_HE).map(([k, v]) => [v, k]));
  function optsParse(text) {
    return String(text || "").split(/\n/).map(s => s.trim()).filter(Boolean).map(line => {
      let icon = ""; const m = /^\[([^\]]+)\]\s*/.exec(line); if (m) { icon = ICON_KEY[m[1].trim()] || m[1].trim(); line = line.slice(m[0].length); }
      const i = line.indexOf(":"), name = (i >= 0 ? line.slice(0, i) : line).trim();
      const outs = (i >= 0 ? line.slice(i + 1).split(/[,،]/) : [line]).map(s => s.trim()).filter(Boolean)
        .map(o => { const rm = /\(rm:\s*([^)\s]+)\)\s*$/i.exec(o); if (rm) return {name: o, plu: null, rm: rm[1]};   // 0149k: תוצר שהוא חומר גלם
          const pm = /\((\d{1,7})\)\s*$/.exec(o); return {name: o, plu: pm ? +pm[1] : null}; });
      return {icon, name, out: outs};
    });
  }
  const optsText = opts => (opts || []).map(o => `${o.icon ? `[${ICON_HE[o.icon] || o.icon}] ` : ""}${o.name}: ${(o.out || []).map(x => x.name).join(", ")}`).join("\n");
  /* סוג ייצור ↔ מתכון לפי התחנות (recipes.route) */
  const routeOk = (route, any, none) => !route ? true : ((!(any || []).length || (any || []).some(x => route.includes(x))) && !(none || []).some(x => route.includes(x)));

  /* "מוצר בלי מדבקה" (0133): מה מבדיל בין מוצרים דומים – כשרות מהשם, חומר הגלם שלנו, קרטון ממוצע, קבלה אחרונה */
  function kosherTag(name) {
    const ws = String(name || "").match(/בעדני|בד"?ץ|מהדרין|חלק/g) || [];
    return [...new Set(ws.map(w => w === "בעדני" ? "בעדני (בד\"ץ)" : w === "בדץ" ? "בד\"ץ" : w))].join(" ");
  }
  function riSub(x) {
    const dm = d => d ? String(d).slice(8, 10) + "/" + String(d).slice(5, 7) : "";
    return [x.sup || "", kosherTag(x.name), x.raw || "", x.kg ? `~${x.kg} ק"ג לקרטון` : "", x.last ? "קבלה אחרונה " + dm(x.last) : ""].filter(Boolean).join(" · ");
  }
  /* קרטונים שהתקבלו ועוד לא יצאו – של המוצר שנבחר, בלי מה שכבר ברשימה עכשיו */
  function riCartons(ri, sup, name, used) {
    const u = new Set((used || []).filter(Boolean));
    return ((ri && ri.cartons) || []).filter(c => c.sup === sup && c.name === name && !(c.bc && u.has(c.bc)));
  }

  return {clean, digits, doyDate, byFmt, findProduct, supItem, nameWords, nameScore, parseLabel, ruleParse, bestCode, record, tray, crateKey, sameCarton, groups, fifoOlder, family,
          guessMat, matKey, cleanName, optsParse, optsText, routeOk, addDays, dmy, daysTo, iso, kosherTag, riSub, riCartons};
})();
if (typeof module !== "undefined" && module.exports) module.exports.PX = PX;

/* =============================== המסכים – כמו באפליקציה של פר בקר =============================== */
if (typeof registerModule === "function") (function () {
  const ST_NAME = {grind: "עמדת טחינה/חיתוך", mix: "עמדת עירבול", pack: "עמדת עיצוב ואריזה"};
  const ST_SHORT = {grind: "טחינה/חיתוך", mix: "עירבול", pack: "עיצוב ואריזה"};
  const DOW = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
  const DOW_L = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
  let ME = null;
  const LSK = k => `sa_pl_${k}_${STORE.id}`;
  const lsGet = (k, d) => { try { const v = localStorage.getItem(LSK(k)); return v ? JSON.parse(v) : d; } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(LSK(k), JSON.stringify(v)); } catch { /* מצב פרטי */ } };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)));
  const kg = v => v == null ? "—" : `${qn(v)} ק"ג`;
  const iso = d => d.toLocaleDateString("sv-SE");
  const addDays = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return iso(d); };
  const dayLabel = s => { const t = ME ? ME.today : iso(new Date()); if (s === t) return "היום"; if (s === addDays(t, 1)) return "מחר";
    const d = new Date(s + "T12:00:00"); return `יום ${DOW[d.getDay()]} ${s.slice(8, 10)}/${s.slice(5, 7)}`; };
  const dayLong = s => { const d = new Date(s + "T12:00:00"); return `יום ${DOW_L[d.getDay()]} ${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`; };
  const rpc = async (fn, args) => { const {data, error} = await sb.rpc(fn, args); if (error) throw new Error(error.message); return data; };
  const head = (title, back) => `<div class="pl">${back !== false ? `<p class="pl-back"><a class="link" href="${back || "#production"}">← חזרה</a></p>` : ""}<h2>${title}</h2><p id="pl-q" class="pl-q" hidden></p>`;

  /* ---------- תור שליחה ברקע (bgSend): עובד גם בלי רשת ---------- */
  const Q = () => lsGet("queue", []);
  let qBusy = false;
  function bg(fn, args, title) { lsSet("queue", Q().concat([{id: uuid(), fn, args, title, at: Date.now(), tries: 0}])); qDraw(); qFlush(); }
  async function qFlush() {
    if (qBusy || !navigator.onLine) return qDraw();
    qBusy = true;
    try {
      for (;;) {
        const q = Q(); if (!q.length) break;
        const it = q[0];
        try { await rpc(it.fn, it.args); lsSet("queue", Q().filter(x => x.id !== it.id)); }
        catch (e) {
          if (/Failed to fetch|NetworkError|network/i.test(e.message)) break;          // אין רשת – ננסה אחר כך
          lsSet("queue", Q().filter(x => x.id !== it.id)); lsSet("failed", lsGet("failed", []).concat([Object.assign(it, {error: e.message})]));
          toast(`${it.title || "פעולה"} – לא נשמרה בשרת: ${e.message}`);
        }
      }
    } finally { qBusy = false; qDraw(); }
  }
  function qDraw() {
    const el = document.getElementById("pl-q"); if (!el) return;
    const n = Q().length, f = lsGet("failed", []).length;
    el.hidden = !n && !f;
    el.className = "pl-q " + (!navigator.onLine ? "bad" : f ? "bad" : "wait");
    el.innerHTML = `${!navigator.onLine ? "אין רשת – הפעולות נשמרות בטלפון" : n ? `${n} ממתינים לשליחה` : ""}${f ? ` · <button class="link" id="pl-fail">${f} לא נשמרו</button>` : ""}`;
    const b = document.getElementById("pl-fail"); if (b) b.onclick = failSheet;
  }
  function failSheet() {
    const f = lsGet("failed", []);
    openSheet(`<h3>לא נשמרו (${f.length})</h3>${f.map((x, i) => `<div class="row"><span>${esc(x.title || x.fn)}<br><span class="tag-err">${esc(x.error)}</span></span>
      <button class="link" data-x="${i}">מחיקה</button></div>`).join("")}<button class="btn mob-big" onclick="closeSheet()">סגירה</button>`);
    $$("[data-x]").forEach(b => b.onclick = () => { const a = lsGet("failed", []); a.splice(+b.dataset.x, 1); lsSet("failed", a); closeSheet(); qDraw(); });
  }
  window.addEventListener("online", qFlush);
  setInterval(qFlush, 60000);

  /* ---------- ברקוד שנכשל בסריקה → לשרת (pscan_miss_log), בשקט: בלי "לא נשמרו" לעובד ----------
     reason: notRead / unknown / dupC / dup14 / square / trayProd / cantRead / badDay */
  let mBusy = false;
  function missLog(reason, codes, extra) {
    try {
      const a = lsGet("misses", []).slice(-80);
      a.push(Object.assign({client_id: uuid(), at: new Date().toISOString(), reason, codes: (codes || []).map(String).slice(0, 6), kind: SC.kind || null}, extra || {}));
      lsSet("misses", a); setTimeout(missFlush, 1500);
    } catch { /* */ }
  }
  async function missFlush() {
    if (mBusy || !navigator.onLine || !STORE) return;
    const a = lsGet("misses", []); if (!a.length) return;
    mBusy = true;
    try { await rpc("pscan_miss_log", {p_store: STORE.id, p_rows: a.slice(0, 40)}); lsSet("misses", lsGet("misses", []).filter(x => !a.slice(0, 40).some(y => y.client_id === x.client_id))); }
    catch (e) { if (!/Failed to fetch|NetworkError|network/i.test(e.message)) lsSet("misses", []); }   // שרת ישן / שגיאה – לא מצטבר
    finally { mBusy = false; }
  }
  window.addEventListener("online", missFlush);

  /* ---------- נתונים עם זיכרון (מוצג מיד, מתעדכן ברקע) ---------- */
  async function cached(key, fn, args, draw) {
    const c = lsGet("c_" + key, null);
    if (c) draw(c, true);
    try { const d = await rpc(fn, args); lsSet("c_" + key, d); draw(d, false); return d; }
    catch (e) { if (!c) throw e; toast("אין חיבור – מוצג מהטלפון"); return c; }
  }
  async function me() { if (!ME) ME = await rpc("prodx_me", {p_store: STORE.id}).catch(() => rpc("prod_me", {p_store: STORE.id})).catch(() => lsGet("me", null)); if (ME) lsSet("me", ME); return ME || {}; }
  // מכשיר משותף: עובד נכנס/יצא (mod_team שולח "team-actor") – שוכחים את ההרשאות וההגדרות של העובד הקודם
  window.addEventListener("team-actor", () => {
    ME = null;
    try { localStorage.removeItem(LSK("me")); localStorage.removeItem(`sa_pl_pscan_cfg_${STORE.id}`); } catch { /* מצב פרטי */ }
    if (typeof SC !== "undefined") SC.cfg = null;
    ROUTES = {}; ROUTES_DAY = "";
  });

  /* ---------- מסך דלוק + הסתרה אחרי 4 דקות (batchGuard) ---------- */
  let wake = null, idleT = null, timerOn = false;
  function guard(on) {
    clearTimeout(idleT);
    if (!on) { try { wake && wake.release(); } catch {} wake = null; document.removeEventListener("pointerdown", poke); return; }
    if (navigator.wakeLock) navigator.wakeLock.request("screen").then(w => { wake = w; }).catch(() => {});
    document.addEventListener("pointerdown", poke); poke();
  }
  function poke() {
    clearTimeout(idleT);
    idleT = setTimeout(() => {
      if (timerOn || !document.getElementById("pl-batch")) return;
      const o = document.createElement("div"); o.className = "pl-hide"; o.innerHTML = `<b>המסך הוסתר</b><span>לחץ כדי להמשיך</span>`;
      o.onclick = () => { o.remove(); poke(); }; document.body.appendChild(o);
    }, 4 * 60000);
  }

  /* ---------- נעילת עמדה (עובד אחד; פינג כל דקה) ---------- */
  let lockSt = null, lockT = null;
  async function lock(st) {
    if (lockSt === st) return {ok: true};
    unlock();
    const r = await rpc("prod_station_lock", {p_store: STORE.id, p_station: st, p_op: "acquire"}).catch(() => ({ok: true, offline: true}));
    if (r.ok) { lockSt = st; lockT = setInterval(() => rpc("prod_station_lock", {p_store: STORE.id, p_station: st, p_op: "ping"}).catch(() => {}), 60000); }
    return r;
  }
  function unlock() {
    if (!lockSt) return;
    clearInterval(lockT); const st = lockSt; lockSt = null;
    rpc("prod_station_lock", {p_store: STORE.id, p_station: st, p_op: "release"}).catch(() => {});
  }
  function busyScreen(st, r) {
    $("#v").innerHTML = head(esc(ST_NAME[st]), KH()) + `<div class="pl-busy"><b>העמדה תפוסה</b>
      <p>${esc(r.by || "עובד אחר")} עובד/ת עכשיו ב${esc(ST_SHORT[st])}.</p><p class="mut">אם לא תהיה פעולה 3 דקות – העמדה תשתחרר.</p>
      <button class="btn mob-big" id="pl-retry">לנסות שוב</button>
      ${r.can_force ? `<button class="btn ghost mob-big" id="pl-force">לשחרר ולהיכנס (מנהל)</button>` : ""}</div></div>`;
    $("#pl-retry").onclick = () => station(st);
    const f = $("#pl-force"); if (f) f.onclick = async () => { await rpc("prod_station_lock", {p_store: STORE.id, p_station: st, p_op: "force"}); lockSt = st; station(st); };
  }

  /* =============================== מסך הייצור בריבועים (אפי 02/12) ===============================
     למעלה "ניהול ייצור" (תכנון, מתכונים); מתחת סוגי הייצור (production_kinds). כניסה לסוג: הוצאת בשר לפי הסוג, התחנות, דוחות עקיבות.
     "פירוק ואריזת עופות" נכנס ישר למסך הסריקה; "פירוק רבעי עגל וטלה" ישר לפירוק. */
  const IC = {
    plan: `<path d="M10 14h44v40H10zM10 24h44M20 8v10M44 8v10" fill="none" stroke="currentColor" stroke-width="3"/><path d="M18 33h8M30 33h8M42 33h4M18 43h8M30 43h8" stroke="var(--amber)" stroke-width="3.5" stroke-linecap="round"/>`,
    recipes: `<path d="M14 8h30l8 8v40H14z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M22 26h22M22 34h22M22 42h14" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="46" cy="46" r="5" fill="var(--amber)"/>`,
    grind: `<path d="M12 22h28v10H12zM40 24h10l4-6M40 30h10l4 6" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M18 32v8a8 8 0 0 0 16 0v-8" fill="none" stroke="currentColor" stroke-width="3"/><path d="M22 48v6M26 48v8M30 48v6" stroke="var(--amber)" stroke-width="3" stroke-linecap="round"/>`,
    season: `<path d="M22 20h20v6l4 6v22H18V32l4-6z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M24 12h16v8H24z" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="28" cy="40" r="2.5" fill="var(--amber)"/><circle cx="36" cy="44" r="2.5" fill="var(--amber)"/><circle cx="32" cy="36" r="2.5" fill="var(--amber)"/>`,
    slice: `<path d="M10 40c10-14 30-22 44-20-4 14-24 26-44 20z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M22 36l6-8M30 38l6-8M38 38l6-8" stroke="var(--amber)" stroke-width="3" stroke-linecap="round"/><path d="M14 54h36" stroke="currentColor" stroke-width="3"/>`,
    spark: `<path d="M32 8v12M32 44v12M8 32h12M44 32h12M15 15l8 8M41 41l8 8M49 15l-8 8M23 41l-8 8" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="32" cy="32" r="6" fill="var(--amber)"/>`,
    poultry: `<path d="M18 44c-6-10 0-26 16-26 10 0 16 8 14 16l6 2-6 4c-2 10-22 14-30 4z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M14 52h36" stroke="currentColor" stroke-width="3"/><path d="M26 30v10M32 28v12M38 30v8" stroke="var(--amber)" stroke-width="3" stroke-linecap="round"/>`,
    quarter: `<path d="M16 10h22l10 14-6 30H22L12 30z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M20 24h24M18 36h26" stroke="var(--amber)" stroke-width="3" stroke-dasharray="4 3"/>`,
    box: `<path d="M10 22l22-10 22 10v24L32 56 10 46z M10 22l22 10 22-10M32 32v24" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>`,
    thaw: `<path d="M32 8v48M12 20l40 24M52 20L12 44" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M26 10l6 6 6-6M26 54l6-6 6 6" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="48" cy="50" r="7" fill="var(--amber)"/>`,
    frozen: `<path d="M32 8v48M12 20l40 24M52 20L12 44M26 10l6 6 6-6M26 54l6-6 6 6M10 26l8 2-2 8M54 38l-8-2 2-8" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>`,
    trace: `<path d="M16 10h32v46H16z" fill="none" stroke="currentColor" stroke-width="3"/><path d="M24 6h16v8H24z" fill="var(--card)" stroke="currentColor" stroke-width="3"/><path d="M22 28l4 4 8-8M22 42l4 4 8-8" fill="none" stroke="var(--amber)" stroke-width="3.5" stroke-linecap="round"/>`,
    sign: `<path d="M10 48c6-4 10-14 14-14s0 12 6 12 8-10 12-10 4 8 12 6" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M10 56h44" stroke="var(--amber)" stroke-width="3"/>`,
    scan: `<path d="M8 18V10h8M48 10h8v8M56 46v8h-8M16 54H8v-8" fill="none" stroke="currentColor" stroke-width="3"/><path d="M18 20v24M24 20v24M30 20v24M38 20v24M44 20v24" stroke="currentColor" stroke-width="3"/><path d="M12 32h40" stroke="var(--amber)" stroke-width="3"/>`,
    label: `<path d="M10 14h44v36H10z" fill="none" stroke="currentColor" stroke-width="3"/><path d="M18 24h8M18 32h20M18 40h14" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="46" cy="40" r="6" fill="none" stroke="var(--amber)" stroke-width="3"/><path d="M45 37v4M45 43v0" stroke="var(--amber)" stroke-width="3" stroke-linecap="round"/>`,
    list: `<path d="M12 16h40M12 30h40M12 44h26" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M42 44l4 4 8-10" fill="none" stroke="var(--amber)" stroke-width="3.5" stroke-linecap="round"/>`,
    weigh: `<path d="M10 50h44l-6-22H16z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M24 28c0-6 4-10 8-10s8 4 8 10" fill="none" stroke="currentColor" stroke-width="3"/><path d="M32 40l6-6" stroke="var(--amber)" stroke-width="3.5" stroke-linecap="round"/>`,
    gear: `<circle cx="32" cy="32" r="9" fill="none" stroke="currentColor" stroke-width="3"/><path d="M32 8v8M32 48v8M8 32h8M48 32h8M15 15l6 6M43 43l6 6M49 15l-6 6M21 43l-6 6" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>`,
  };
  const ico = k => `<svg viewBox="0 0 64 64" aria-hidden="true" class="ico">${IC[k] || IC.box}</svg>`;
  const cube = (href, icon, title, sub, badge, extra) => `<a class="cube pf-cube ${extra || ""}" href="${href}">${badge ? `<i class="pf-badge num">${badge}</i>` : ""}${ico(icon)}<b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ""}</a>`;
  let CUR_KIND = lsGet("kind", "");
  const KIND = k => ((ME && ME.kinds) || []).find(x => x.key === (k || CUR_KIND)) || null;
  const KH = () => CUR_KIND && KIND() ? "#production:k=" + CUR_KIND : "#production";
  const setKind = k => { CUR_KIND = k || ""; lsSet("kind", CUR_KIND); };
  const has = (m, keys) => keys.some(k => m[k]);
  const mod = k => typeof MODULES !== "undefined" && MODULES[k];

  async function menu() {
    const m = await me();
    const mgr = [];
    if (m.plan) mgr.push(cube("#production:pm", "plan", "תכנון ייצור", "מה מייצרים בכל יום – מוצרים, מנות ואחוזים"));
    if (m.recipes && mod("recipes")) mgr.push(cube("#recipes", "recipes", "מתכונים", "רכיבים, תחנות, ערכים ותמחור"));
    if (m.boss && (m.pending || 0) > 0) mgr.push(cube("#production:id", "label", "מדבקות לזיהוי", "קרטונים שהמערכת לא הכירה", m.pending, "warn"));
    const kinds = (m.kinds || []).filter(k => kindVisible(m, k));
    const extra = [];
    if (m.scan || m.thaw) extra.push(cube("#production:my", "list", "מה סרקתי היום", "הסריקות שלי – ומחיקה של טעות"));
    if (m.scan && (m.seas || 0) > 0) extra.push(cube("#production:seas", "season", "תיבול", "פלסטונים שמחכים לתיבול", m.seas, "warn"));
    if (m.scan) extra.push(cube("#production:made", "weigh", "שקילת תוצר", "הכשרה ועיבוד – כמה יצא בסוף"));
    if (has(m, ["scan", "run", "plan"])) extra.push(cube("#production:bf", "frozen", "הקפאה בתפזורת", "יורד מהטרי ועובר לממתין לאריזה בעמדת הקרטונים"));
    if (has(m, ["scan", "run", "plan"])) extra.push(cube("#production:lead", "spark", "ייצור לפי רכיב מוביל", "יש כמות מרכיב אחד – כמה לקחת מכל השאר ומאיפה"));
    if (m.boss) extra.push(cube("#production:setup", "gear", "מוצרי הסריקה", "מה עושים עם כל מוצר שמגיע מהספק"));
    $("#v").innerHTML = head("ייצור", false) + `
      ${mgr.length ? `<h3 class="pf-h">ניהול ייצור</h3><div class="cubes pf-cubes">${mgr.join("")}</div>` : ""}
      <h3 class="pf-h">סוגי ייצור</h3>
      ${kinds.length ? `<div class="cubes pf-cubes">${kinds.map(k => cube(kindHref(k), k.icon, k.name, k.descr || "")).join("")}</div>`
        : `<div class="empty">${(m.kinds || []).length ? "אין לך הרשאה לאף סוג ייצור" : "עוד לא הוגדרו סוגי ייצור"}</div>`}
      ${extra.length ? `<h3 class="pf-h">עוד</h3><div class="cubes pf-cubes">${extra.join("")}</div>` : ""}</div>`;
    setKind("");
    qDraw();
  }
  const kindHref = k => k.entry === "scan" ? `#production:scan=${k.key}` : k.entry === "quarters" ? `#production:qb=${k.key}` : `#production:k=${k.key}`;
  function kindVisible(m, k) {
    if (k.entry === "scan") return m.scan;
    if (k.entry === "quarters") return m.quarters;
    return (k.meat_out !== "none" && m.thaw) || has(m, ["spices", "grind", "mix", "pack", "plan", "run"]) || m.trace;
  }

  /* כניסה לסוג ייצור: הוצאת בשר (לפי הסוג) → התחנות → דוחות עקיבות לחתימה */
  async function kindScreen(key) {
    const m = await me(); const k = KIND(key);
    if (!k) { location.hash = "#production"; return; }
    setKind(key);
    if (k.entry === "scan") { location.hash = `#production:scan=${key}`; return; }
    if (k.entry === "quarters") { location.hash = `#production:qb=${key}`; return; }
    const st = k.stations || [], out = [], sts = [], tr = [];
    if (k.meat_out === "thaw" && m.thaw) out.push(cube(`#production:mo=${key}`, "thaw", "הוצאת בשר להפשרה", "סורקים קרטונים עד הכמות של התוכנית · טופס הפשרה נוצר לבד"));
    if (k.meat_out === "frozen" && m.thaw) out.push(cube(`#production:mo=${key}`, "frozen", "הוצאת בשר קפוא", "נשאר קפוא – לפריסה ואריזה, בלי טופס הפשרה"));
    if (st.includes("spices") && m.spices) sts.push(cube("#production:sp", "season", "תחנת תבלינים", "הכנת שקיות תבלינים לכל מנה"));
    if (st.includes("grind") && m.grind) sts.push(cube("#production:st=grind", "grind", "עמדת טחינה/חיתוך", "טמפרטורה, טחינה, חיתוך"));
    if (st.includes("mix") && m.mix) sts.push(cube("#production:st=mix", "spark", "עמדת עירבול", "תערובת, ירק, שקית, נוזלים, טיימר"));
    if (st.includes("pack") && m.pack) sts.push(cube("#production:st=pack", "box", "עמדת עיצוב ואריזה", "מעצבת, מעיים, אריזה"));
    if (st.includes("all") && m.plan) sts.push(cube("#production:plan", "list", "כל השלבים במסך אחד", "למנהל – כל המנות של היום"));
    if (mod("safety")) {
      (k.trace_forms || []).forEach(code => {
        // טחונים: הדוח נבנה לבד מהייצור (0149i) – המנהל רק בודק וחותם; השאר – מילוי ידני כמו קודם
        if (code === "trace_ground") { if (m.boss || m.plan) tr.push(cube("#production:gt", "trace", "דוח עקיבות טחונים", "נבנה לבד מהייצור – לבדיקה וחתימה")); }
        else tr.push(cube(`#safety:fill.${code}`, "trace", "דוח עקיבות לחתימה", traceName(code)));
      });
      if (m.boss || m.plan) tr.push(cube("#safety:sign", "sign", "לחתימת מנהל", "דוחות העקיבות שמולאו"));
    }
    $("#v").innerHTML = head(esc(k.name)) + (k.descr ? `<p class="mut pf-sub">${esc(k.descr)}</p>` : "") +
      (out.length ? `<div class="cubes pf-cubes">${out.join("")}</div>` : "") +
      `<h3 class="pf-h">תחנות</h3>` + (sts.length ? `<div class="cubes pf-cubes">${sts.join("")}</div>`
        : `<div class="empty">${st.length ? "אין לך הרשאה לתחנות של הסוג הזה" : "התחנות של " + esc(k.name) + " – בקרוב (כמו באפליקציה)"}</div>`) +
      (tr.length ? `<h3 class="pf-h">עקיבות</h3><div class="cubes pf-cubes">${tr.join("")}</div>` : "") + `</div>`;
    qDraw();
  }
  const traceName = c => ({trace_ground: "עקיבות מוצרים טחונים", trace_seasoned: "עקיבות מוצרים מתובלנים", trace_processed: "עקיבות מוצרים מעובדים",
                           trace_repack: "עקיבות אריזה מחדש או פריסה"})[c] || c;
  /* "טחונים" הישן → סוג הייצור הראשון שיש לו תחנות טחינה */
  /* דוח עקיבות טחונים: לבנות עכשיו (3 ימים אחורה עד מחר) ואז "לחתימה". בלי רשת – ישר לחתימה */
  async function gtNow() {
    $("#v").innerHTML = head("דוח עקיבות טחונים") + `<div class="empty">בונה את הדוחות מהייצור…</div></div>`;
    try { const r = await rpc("grind_trace_now", {p_store: STORE.id}); if (r && r.changed) toast(`עודכנו ${r.changed} דוחות`); }
    catch (e) { if (!/grind_trace_now|function|404/i.test(String(e && e.message || e))) toast(String(e && e.message || e)); }
    location.hash = "#safety:sign";
  }
  async function td() { const m = await me(); const k = (m.kinds || []).find(x => (x.stations || []).includes("grind")); location.hash = k ? `#production:k=${k.key}` : "#production"; }

  /* מתכון ↔ סוג ייצור (recipes.route): עמדה מראה רק את המוצרים של הסוג, ובכל עמדה רק מה שעובר בה */
  let ROUTES = {}, ROUTES_DAY = "";
  async function loadRoutes(d) {
    if (ROUTES_DAY === d) return;
    try { ROUTES = await rpc("prodx_routes", {p_store: STORE.id, p_date: d}) || {}; ROUTES_DAY = d; lsSet("routes_" + d, ROUTES); }
    catch (e) { ROUTES = lsGet("routes_" + d, {}); }
  }
  const STATION_ROUTE = {grind: "grind", mix: "mix", spices: "spices"};
  function inKind(it, st) {
    const route = ROUTES[it.id]; if (!route) return true;               // בלי תחנות במתכון (או בלי 0137) – כמו קודם
    const k = KIND(); if (k && !PX.routeOk(route, k.route_any, k.route_none)) return false;
    if (st && STATION_ROUTE[st] && !route.includes(STATION_ROUTE[st])) return false;
    return true;
  }

  /* =============================== תמונות (bucket safety) =============================== */
  function shrinkImg(file, max) {
    return new Promise((ok, no) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => { const s = Math.min(1, (max || 1280) / Math.max(img.width, img.height)), c = document.createElement("canvas");
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url); ok(c.toDataURL("image/jpeg", 0.8)); };
      img.onerror = () => { URL.revokeObjectURL(url); no(new Error("התמונה לא נפתחה")); };
      img.src = url;
    });
  }
  async function upPhoto(dataUrl, kind) {
    const path = `${STORE.tenant_id}/${STORE.id}/${kind || "production"}/${new Date().toISOString().slice(0, 10)}/${uuid()}.jpg`;
    const {error} = await sb.storage.from("safety").upload(path, await (await fetch(dataUrl)).blob(), {contentType: "image/jpeg", upsert: false});
    if (error) throw error;
    return path;
  }
  async function photoUrl(path) {
    if (!path) return "";
    try { const {data} = await sb.storage.from("safety").createSignedUrl(path, 600); return data ? data.signedUrl : ""; } catch (e) { return ""; }
  }
  /* חיפוש בתיבה שנפתחת כלפי מטה (UISearch של שולחן עגול); בלי הרכיב – רשימת כפתורים מתחת לתיבה */
  function combo(input, resEl, find, onPick) {
    if (window.UISearch && UISearch.combo) {
      if (resEl) resEl.remove();
      return UISearch.combo(input, {source: q => find(String(q || "").trim()), filtered: true, keepText: true, minChars: 1, empty: null,
        onPick: it => { input.value = ""; onPick(it.data); }});
    }
    input.oninput = () => {
      const q = input.value.trim(); if (!q) { resEl.innerHTML = ""; return; }
      const hit = find(q);
      resEl.innerHTML = hit.map((x, i) => `<button type="button" data-i="${i}">${esc(x.label)}${x.sub ? ` <small>· ${esc(x.sub)}</small>` : ""}</button>`).join("");
      resEl.querySelectorAll("button").forEach(b => b.onclick = () => { input.value = ""; resEl.innerHTML = ""; onPick(hit[+b.dataset.i].data); });
    };
  }
  const pickPhoto = () => new Promise(ok => {
    const i = document.createElement("input"); i.type = "file"; i.accept = "image/*"; i.capture = "environment";
    i.onchange = async () => { const f = i.files[0]; if (!f) return ok(null); try { ok(await shrinkImg(f)); } catch (e) { toast(e.message); ok(null); } };
    i.click();
  });

  /* =============================== מסך "סריקה" (פירוק ואריזת עופות) + הוצאת בשר לייצור =============================== */
  // שפות כמו באפליקציה: עברית / ไทย / සිංහල – נשמר בטלפון
  const T = {
    he: {scan: "סריקה", hint: "קרב כל מדבקה למסגרת – היא נקלטת לבד.", hintP: "מתחת לכל מוצר בוחרים מה עושים איתו.", typeCode: "הקלדת ברקוד", noLabel: "מוצר בלי מדבקה",
      savedN: "נשמרו {n} קרטונים. אפשר להמשיך לסרוק.", cartons: "{n} קרטונים", kg: "ק\"ג", sl: "שחיטה", exp: "תוקף", lot: "אצווה", manual: "הוזן ידנית", bc: "ברקוד",
      edit: "עריכה", photo: "צילום", what1: "מה עושים איתו?", whatN: "מה עושים איתם?", out: "יוצא:", writeWhat: "כתוב מה עושים", save: "שמירה",
      unk: "מדבקה לא מוכרת", total: "סה\"כ", notRead: "הברקוד לא נקרא – נסה שוב", dupC: "הקרטון הזה כבר נסרק", unkSay: "מדבקה לא מוכרת – צלם את הקרטון בשורה האדומה",
      cantRead: "לא הצלחתי לקרוא את הקרטון", codeTitle: "הקלדת המספר שמתחת לברקוד", add: "הוספה", short: "מספר קצר מדי", editProd: "עריכת מוצר",
      expQ: "מה התוקף על המדבקה?", expType: "או הקלד תאריך", viaSup: "לפי פריט הספק", eExp: "חסר תוקף מהמדבקה ({n}) – לחץ על \"תוקף?\"",
      unkPick: "מוצר לא מוכר – בחר מה זה (המשקל והתאריך נקראו)", expLbl: "תוקף (מהמדבקה)", lotLbl: "מס' על המדבקה", sugg: "אולי זה:",
      unkHelp: "צלם את כל הקרטון. אם אתה יודע מה המוצר – בחר אותו (לא חובה).", search: "הקלד שם מוצר…", weight: "משקל (ק\"ג)", slDate: "תאריך שחיטה (לא חובה)",
      shoot: "צילום הקרטון", reshoot: "צילום מחדש", addList: "הוספה לרשימה", notList: "(לא ברשימה)", freeBtn: "מוצר שלא ברשימה", eProd: "יש לבחור מוצר",
      eKg: "יש להזין משקל", eBadKg: "משקל לא תקין", eDate: "תאריך לא תקין", ePhoto: "יש לצלם את הקרטון", eRed: "יש לצלם את הקרטון בשורה האדומה ({n})",
      eWhat: "יש לבחור מה עושים עם: ", saved: "נשמרו: ", leave: "לצאת בלי לשמור את {n} הסריקות?", del: "מחיקת שורה", expired: "פג תוקף!", expToday: "פג היום",
      trayProd: "זה מגש ארוז – מגשים נספרים רק בספירת מלאי", more: "+ עוד מוצר מאותו פלסטון", moreOn: "בחר עוד מוצר מאותו פלסטון (לחיצה נוספת מבטלת)",
      sameCarton: "✓ אותו קרטון – הברקוד השני צורף לשורה", square: "נקלט רק הברקוד הארוך – כוון כך שגם הריבוע ייכנס למסגרת וסרוק שוב",
      fxTitle: "⚠️ יש פלסטון ישן יותר בפנים – תיקח אותו ראשון", fxSwap: "הבנתי – אקח את הישן", fxNone: "אין פלסטון ישן בפנים", fxGo: "להמשיך עם החדש",
      fxThis: "סרקת:", fxOld: "בפנים יש ישן יותר:", fxGone: "הוסר מהרשימה – סרוק את הישן", noRecent: "לא התקבל מוצר כזה בימים האחרונים"},
    th: {noRecent: "ไม่ได้รับสินค้านี้ในช่วงไม่กี่วันที่ผ่านมา", scan: "สแกน", hint: "นำฉลากเข้าไปในกรอบ – ระบบจะอ่านเอง", hintP: "ใต้สินค้าแต่ละรายการ ให้เลือกว่าจะทำอะไร", typeCode: "พิมพ์บาร์โค้ด", noLabel: "สินค้าไม่มีฉลาก",
      savedN: "บันทึกแล้ว {n} กล่อง สแกนต่อได้เลย", cartons: "{n} กล่อง", kg: "กก.", sl: "วันเชือด", exp: "หมดอายุ", lot: "ล็อต", manual: "ป้อนเอง", bc: "บาร์โค้ด",
      edit: "แก้ไข", photo: "ถ่ายรูป", what1: "จะทำอะไรกับสินค้านี้?", whatN: "จะทำอะไรกับสินค้าเหล่านี้?", out: "ได้ออกมา:", writeWhat: "เขียนว่าจะทำอะไร", save: "บันทึก",
      unk: "ฉลากที่ไม่รู้จัก", total: "รวม", notRead: "อ่านบาร์โค้ดไม่ได้ – ลองอีกครั้ง", dupC: "กล่องนี้สแกนไปแล้ว", unkSay: "ฉลากที่ไม่รู้จัก – ถ่ายรูปกล่องในแถวสีแดง",
      cantRead: "อ่านข้อมูลกล่องไม่ได้", codeTitle: "พิมพ์ตัวเลขที่อยู่ใต้บาร์โค้ด", add: "เพิ่ม", short: "ตัวเลขสั้นเกินไป", editProd: "แก้ไขสินค้า",
      unkHelp: "ถ่ายรูปกล่องทั้งใบ ถ้ารู้ว่าเป็นสินค้าอะไร ให้เลือก (ไม่บังคับ)", search: "พิมพ์ชื่อหรือรหัสสินค้า…", weight: "น้ำหนัก (กก.)", slDate: "วันเชือด (ไม่บังคับ)",
      shoot: "ถ่ายรูปกล่อง", reshoot: "ถ่ายใหม่", addList: "เพิ่มในรายการ", notList: "(ไม่อยู่ในรายการ)", freeBtn: "สินค้าที่ไม่อยู่ในรายการ", eProd: "ต้องเลือกสินค้า",
      eKg: "ต้องใส่น้ำหนัก", eBadKg: "น้ำหนักไม่ถูกต้อง", eDate: "วันที่ไม่ถูกต้อง", ePhoto: "ต้องถ่ายรูปกล่อง", eRed: "ต้องถ่ายรูปกล่องในแถวสีแดง ({n})",
      eWhat: "ต้องเลือกว่าจะทำอะไรกับ: ", saved: "บันทึกแล้ว: ", leave: "ออกโดยไม่บันทึก {n} รายการที่สแกน?", del: "ลบแถว"},
    si: {noRecent: "මෙම භාණ්ඩය පසුගිය දිනවල ලැබී නැත", scan: "ස්කෑන්", hint: "ලේබලය රාමුවට ගෙනෙන්න – එය ස්වයංක්‍රීයව කියවේ.", hintP: "එක් එක් භාණ්ඩයට පහළින් කළ යුතු දේ තෝරන්න.", typeCode: "බාර්කෝඩය ටයිප් කරන්න", noLabel: "ලේබලය නැති භාණ්ඩය",
      savedN: "පෙට්ටි {n}ක් සුරැකුණා. දිගටම ස්කෑන් කරන්න.", cartons: "පෙට්ටි {n}", kg: "kg", sl: "මස් කැපූ දිනය", exp: "කල් ඉකුත් වීම", lot: "කාණ්ඩය", manual: "අතින් ඇතුළත් කළා", bc: "බාර්කෝඩ්",
      edit: "සංස්කරණය", photo: "ඡායාරූපය", what1: "මෙය සමඟ කුමක් කරන්නද?", whatN: "මේවා සමඟ කුමක් කරන්නද?", out: "ලැබෙන්නේ:", writeWhat: "කළ යුතු දේ ලියන්න", save: "සුරකින්න",
      unk: "නොදන්නා ලේබලය", total: "මුළු", notRead: "බාර්කෝඩය කියවුණේ නැහැ – නැවත උත්සාහ කරන්න", dupC: "මෙම පෙට්ටිය දැනටමත් ස්කෑන් කර ඇත", unkSay: "නොදන්නා ලේබලය – රතු පේළියේ පෙට්ටියේ ඡායාරූපයක් ගන්න",
      cantRead: "පෙට්ටිය කියවීමට නොහැකි විය", codeTitle: "බාර්කෝඩයට යටින් ඇති අංකය ටයිප් කරන්න", add: "එකතු කරන්න", short: "අංකය කෙටි වැඩියි", editProd: "භාණ්ඩය සංස්කරණය",
      unkHelp: "මුළු පෙට්ටියේම ඡායාරූපයක් ගන්න. භාණ්ඩය දන්නවා නම් එය තෝරන්න (අනිවාර්ය නැත).", search: "භාණ්ඩයේ නම හෝ අංකය ටයිප් කරන්න…", weight: "බර (kg)", slDate: "මස් කැපූ දිනය (අනිවාර්ය නැත)",
      shoot: "පෙට්ටියේ ඡායාරූපයක් ගන්න", reshoot: "නැවත ගන්න", addList: "ලැයිස්තුවට එකතු කරන්න", notList: "(ලැයිස්තුවේ නැත)", freeBtn: "ලැයිස්තුවේ නැති භාණ්ඩය", eProd: "භාණ්ඩයක් තෝරන්න",
      eKg: "බර ඇතුළත් කරන්න", eBadKg: "බර වැරදියි", eDate: "දිනය වැරදියි", ePhoto: "පෙට්ටියේ ඡායාරූපයක් ගන්න", eRed: "රතු පේළියේ පෙට්ටියේ ඡායාරූපයක් ගන්න ({n})",
      eWhat: "කළ යුතු දේ තෝරන්න: ", saved: "සුරැකුණා: ", leave: "ස්කෑන් {n} සුරකින්නේ නැතිව පිටවෙනවාද?", del: "පේළිය මකන්න"},
  };
  // שפת מסך הסריקה: בחירה בכפתורים במסך (בפתיחה הזו) → שפת העובד מכרטיס העובד (i18n.js) → הבחירה הקודמת במכשיר → עברית
  let LANG_PICK = null;
  const GLANG = () => (window.I18N && I18N.on ? I18N.lang : null);
  const scLang = () => LANG_PICK || GLANG() || (() => { try { return localStorage.getItem("sa_pblang") || "he"; } catch (e) { return "he"; } })();
  let LANG = scLang();
  // שפת העובד נטענה / התחלפה (עובד אחר נכנס במכשיר המשותף) → מציירים את מסך הסריקה מחדש
  window.addEventListener("sa-lang", () => { try { if (SC.cfg && document.querySelector("#v .sc")) scDraw(true); } catch (_) { /* */ } });
  const t = (k, n) => { let s = (T[LANG] || T.he)[k]; if (s == null) s = T.he[k]; return n == null ? s : String(s).replace("{n}", n); };
  const tr = s => { if (LANG === "he" || !s || !SC.cfg) return s; const i = LANG === "th" ? 0 : 1, m = SC.cfg.tr || {}, x = m[String(s).trim()];
    if (x && x[i]) return x[i]; const mm = /^(.*?)\s*\((\d+)\)$/.exec(s); if (mm && m[mm[1].trim()] && m[mm[1].trim()][i]) return m[mm[1].trim()][i] + ` (${mm[2]})`; return s; };
  const OPT_IC = {tray: `<path d="M3 15h18l-2 4H5z M6 15V9h12v6" />`, knife: `<path d="M3 20L16 7l3 3L6 20zM16 7l4-4" />`,
    skewer: `<path d="M3 21L21 3M8 12l4 4M11 9l4 4M14 6l4 4" />`, spice: `<path d="M8 3h8v4l2 3v11H6V10l2-3z" />`, shop: `<path d="M3 9l2-5h14l2 5M4 9v11h16V9M9 20v-6h6v6" />`};
  const optIc = k => OPT_IC[k] ? `<svg class="sc-ic" viewBox="0 0 24 24" aria-hidden="true">${OPT_IC[k]}</svg>` : "";

  // מצב המסך: mode prod (סריקה) / out (הוצאת בשר)
  const SC = {cfg: null, fifo: [], items: [], seen: {}, opt: {}, multi: {}, note: {}, mat: {}, done: 0, grp: "", mode: "prod", kind: "", out: null, last: null, square: null};
  let PREV_ROUTE = "";
  const scName = it => it.rec.name || (it.kind === "unknown" ? t("unk") : it.rec.code || "—");
  // קרטון שנבחר מרשימת הקבלה (it.ctn) מזוהה בברקוד שלו – כמו סריקה, בלי צילום חובה
  const needs = it => ((it.kind === "unknown" || (it.kind === "manual" && !it.ctn)) && !it.photo && !it.photoPath) || needExp(it);
  const needExp = it => !!(it.rec && it.rec.needExp && !it.rec.expiry);
  async function riLoad() {
    if (SC.ri && Date.now() - (SC.ri._at || 0) < 2 * 60000) return SC.ri;
    if (!SC.ri) SC.ri = lsGet("recv_items", null);   // הזיהוי לפי פריט ספק עובד כבר מהסריקה הראשונה
    try { const d = await rpc("pscan_recv_items", {p_store: STORE.id}); d._at = Date.now(); SC.ri = d; lsSet("recv_items", d); }
    catch (e) { SC.ri = SC.ri || lsGet("recv_items", null); }
    return SC.ri;
  }
  // "יש פלסטון ישן יותר" – כבוי עד שספירת הפלסטונים אמינה (07/12: נסרקו יותר פלסטונים ממה שבתעודות, ההתראה לא אמינה; אפי – לכבות או בלי ספירה)
  const FIFO_ALERT = false;
  // הקישור "תיבול מסחורה בתהליך" – להדליק (true) רק אחרי ש-0245 ו-0149e נפרסו. המסך #production:wip עצמו מציג "עוד לא פעיל" בלעדיהם.
  const WIP_SEAS = true;
  const C = () => Object.assign({}, SC.cfg, {products: (SC.cfg.products || []).concat(SC.cfg.rule_products || []), today: ME.today,
    ri: (SC.ri && SC.ri.items) || []});

  /* 0149r: מוצר בלי אפשרויות ממשפחה שלא יוצאת בתפזורת לחנות (למשל חזה עוף) – בוחרים תהליך מהאפשרויות של המשפחה,
     לא הערה חופשית (אחרת הפלסטון נרשם "תפזורת לחנות"). מחזיר {fam, opts} או null. */
  function famOpts(g) {
    const bf = SC.cfg && SC.cfg.bulk_families;
    if (!Array.isArray(bf)) return null;
    const fam = PX.family(SC.cfg.families, g.name);
    if (!fam || bf.includes(fam)) return null;
    const opts = [];
    (C().products || []).forEach(p => { if ((p.opts || []).length && PX.family(SC.cfg.families, p.name) === fam)
      p.opts.forEach(o => { if (o && o.name && (o.out || []).length && !opts.some(x => x.name === o.name)) opts.push(o); }); });
    return {fam, opts};
  }
  /* האפשרויות של קבוצה בסריקה: של המוצר, ואם אין – של המשפחה (famOpts) */
  function grpOpts(g, C0) {
    const p = g.code ? PX.findProduct(C0 || C(), {item: g.code}) : null;
    if (p && (p.opts || []).length) return p.opts;
    const fo = famOpts(g);
    return fo && fo.opts.length ? fo.opts : [];
  }

  async function scanCfg() {
    const c = lsGet("pscan_cfg", null);
    const fresh = c && Date.now() - (c._at || 0) < 2 * 60000;
    if (c) SC.cfg = c;
    if (!fresh) {
      try { const d = await rpc("pscan_cfg", {p_store: STORE.id}); d._at = Date.now(); SC.cfg = d; lsSet("pscan_cfg", d); }
      catch (e) { if (!SC.cfg) throw e; }
      // 0149r: אילו משפחות יוצאות בתפזורת לחנות (null = כולן)
      try { const b = await rpc("pscan_bulk_cfg", {p_store: STORE.id}); SC.cfg.bulk_families = b.bulk_families || null; lsSet("pscan_cfg", SC.cfg); } catch (e) {}
    }
    riLoad();
    if (SC.mode === "prod" && FIFO_ALERT) rpc("pscan_fifo", {p_store: STORE.id}).then(f => { SC.fifo = f || []; lsSet("pscan_fifo", SC.fifo); }).catch(() => { SC.fifo = lsGet("pscan_fifo", []); });
    if (SC.mode === "prod") rpc("pscan_recent_lines", {p_store: STORE.id, p_days: 14}).then(f => { SC.recent = f || []; lsSet("pscan_recent", SC.recent); })
      .catch(e => { SC.recent = /pscan_recent_lines|function|404/i.test(String(e && e.message)) ? null : lsGet("pscan_recent", null); });
  }
  function scReset(mode, kind) {
    Object.assign(SC, {items: [], seen: {}, opt: {}, multi: {}, note: {}, mat: {}, msg: null, mode, kind, grp: "G" + Date.now().toString(36), last: null, square: null});
  }

  async function scanScreen(kind) {
    const m = await me();
    if (!m.scan) { $("#v").innerHTML = head("סריקה") + `<p class="mut">אין לך הרשאה למסך הסריקה.</p></div>`; return; }
    setKind(kind || CUR_KIND);
    if (SC.mode !== "prod" || !SC.grp) scReset("prod", kind);
    $("#v").innerHTML = head(t("scan")) + `<div class="empty">⏳ טוען את רשימת המוצרים…</div></div>`;
    try { await scanCfg(); } catch (e) { $("#v").innerHTML = head(t("scan")) + `<p class="tag-err">לא הצלחתי לטעון את המוצרים – ${esc(e.message)}</p><button class="btn mob-big" onclick="location.reload()">נסה שוב</button></div>`; return; }
    scDraw(true);
  }

  /* ---------- הוספת קרטון (msAdd + כל העטיפות) ---------- */
  function scAdd(codes, opts) {
    opts = opts || {};
    const say = (msg, bad) => { SC.msg = {text: msg, bad: !!bad}; const el = $("#sc-msg"); if (el) { el.textContent = msg; el.className = "sc-msg " + (bad ? "bad" : "ok"); } else toast(msg); if (bad && navigator.vibrate) navigator.vibrate(200); };
    codes = (codes || []).map(c => String(c || "").trim()).filter(Boolean);
    if (!codes.length) { say(t("notRead"), true); return false; }
    const cf = C(), p = PX.bestCode(cf, codes), now = Date.now();
    const fail = (why, msg, x) => { missLog(why, codes, Object.assign({item: p && p.item || null}, x || {})); say(msg, true); return false; };
    const knownP = p && p.kind !== "unknown" ? PX.findProduct(cf, p) : null;
    // מגש ארוז של המכונה: מגש שלנו (PLU<n>) לעיבוד חוזר – אחרת לא בסריקה
    if (!knownP) {
      const tr0 = PX.tray(codes);
      if (tr0) {
        const own = PX.findProduct(cf, {item: "PLU" + tr0.plu});
        if (!own) return fail("trayProd", t("trayProd"), {item: "PLU" + tr0.plu});
        if (SC.seen[tr0.raw]) {
          openSheet(`<h3>מגש ${esc(own.name)} באותו משקל כבר נסרק</h3><p>סרקת בטעות את אותו מגש פעמיים, או שזה מגש אחר באותו משקל?</p>
            <button class="btn mob-big" onclick="closeSheet()">סרקתי בטעות פעמיים – לא להוסיף</button><button class="btn ghost mob-big" id="sc-tr2">זה מגש אחר – להוסיף</button>`);
          $("#sc-tr2").onclick = () => { closeSheet(); addTray(own, tr0, true); scDraw(); };
          return false;
        }
        addTray(own, tr0); return true;
      }
    }
    if (!p) return fail("notRead", t("notRead"));
    const key = p.raw || codes.join("|");
    if (SC.seen[key]) return fail("dupC", t("dupC"));
    if (!knownP) {
      // אותו קרטון בשני ברקודים (תוך 30 שניות)
      const prev = SC.items[0];
      if (PX.sameCarton(prev, PX.digits(p.raw || codes[0]), now)) { prev.rec.raw2 = p.raw; SC.seen[key] = 1; say(t("sameCarton")); return true; }
      SC.seen[key] = 1;
      SC.items.unshift({id: uuid(), kind: "unknown", key, at: now, codes: codes.slice(), img: opts.img || "", struct: !!p.struct,
        rec: {sup: p.sup || "", code: "", name: "", kg: p.kg == null ? "" : p.kg, slaughter: p.slaughter || "", expiry: p.exp || "", lot: p.lot || p.cid || "", raw: p.raw || ""}});
      missLog("unknown", codes, Object.assign({item: p.item || null}, p.struct ? {kg: p.kg, note: "מבנה מוכר, מוצר לא מוכר – הוצעה רשימה"} : {}));
      say(p.struct ? t("unkPick") : t("unkSay"), true);
      if (p.struct && SC.mode === "prod") { const it0 = SC.items[0]; setTimeout(() => prodSheet(it0), 50); }
      return true;
    }
    // ריבוע מילועוף חסר: רק הברקוד הארוך (729 + משקל) בלי תאריך – במוצרי עוף/הודו
    if (p.fmt === "ean729" && !p.slaughter && /עוף|הודו/.test(knownP.type || "") && !codes.some(c => PX.digits(c).length === 22)) {
      if (!SC.square || SC.square.key !== key || now - SC.square.at < 8000) {
        if (!SC.square || SC.square.key !== key) SC.square = {key, at: now};
        return fail("square", t("square"), {name: knownP.name});
      }
    }
    const r = PX.record(cf, p);
    if (!r) return fail("cantRead", t("cantRead"));
    // מבנה מוכר אבל "יום בשנה" לא תקין: נקלט בלי תאריך שחיטה – העובד משלים בשורה, ונרשם לבדיקה
    if (p.badDay) { r.note = `יום שחיטה במדבקה לא תקין (${p.badDay}) – נקלט בלי תאריך שחיטה`; missLog("badDay", codes, {item: p.item, name: r.name, kg: r.kg === "" ? null : r.kg}); }
    // אותו קרטון ב-14 הימים האחרונים / בסריקה הזאת
    const ck = PX.crateKey(r);
    // 10/12: רק הברקוד הארוך (729 + משקל, בלי אצווה) עקף את בדיקת הכפילות – אותו פלסטון מילועוף נשמר פעמיים.
    // בלי אצווה: אותו מוצר ואותו משקל ב-14 הימים / בסריקה הזאת → שואלים "אותו קרטון או אחר".
    if (!ck && SC.mode === "prod" && r.code && r.kg !== "" && r.kg != null) {
      const kg2 = (+r.kg).toFixed(2), hit = k => k && k.startsWith(r.code + "|") && k.endsWith("|" + kg2);
      const inSession = SC.items.some(x => hit(x.ck) || (x.rec && x.rec.code === r.code && x.rec.kg !== "" && (+x.rec.kg).toFixed(2) === kg2));
      const wk = Object.keys(SC.cfg.seen || {}).find(hit), was = wk ? SC.cfg.seen[wk] : null;
      if (inSession || was) {
        missLog(was ? "dup14" : "dupC", codes, {item: p.item || null, name: r.name, kg: +r.kg, when: was || null, note: "בלי אצווה – אותו מוצר ואותו משקל; נשאל: אותו קרטון או אחר"});
        openSheet(`<h3>${esc(r.name)} באותו משקל (${kg2} ק"ג) כבר נסרק${was ? ` (${esc(was)})` : ""}</h3><p>סרקת בטעות את אותו קרטון פעמיים, או שזה קרטון אחר?</p>
          <button class="btn mob-big" onclick="closeSheet()">סרקתי בטעות פעמיים – לא להוסיף</button><button class="btn ghost mob-big" id="sc-dup3">זה קרטון אחר – להוסיף</button>`);
        $("#sc-dup3").onclick = () => { closeSheet(); r.dupOk = true; pushOk(r, key, ck, now, p); scDraw(); };
        return false;
      }
    }
    if (ck && SC.mode === "prod") {
      const inSession = SC.items.some(x => x.ck === ck), was = (SC.cfg.seen || {})[ck];
      if (inSession || was) {
        if (r.cid) return fail(was ? "dup14" : "dupC", was ? `${t("dupC")} (${was})` : t("dupC"), {name: r.name, kg: r.kg === "" ? null : r.kg, when: was || null});
        missLog(was ? "dup14" : "dupC", codes, {item: p.item || null, name: r.name, kg: r.kg === "" ? null : r.kg, when: was || null, note: "נשאל: אותו קרטון או אחר"});
        openSheet(`<h3>קרטון עם אותה אצווה ואותו משקל כבר נסרק${was ? ` (${esc(was)})` : ""}</h3><p>סרקת בטעות את אותו קרטון פעמיים, או שזה קרטון אחר?</p>
          <button class="btn mob-big" onclick="closeSheet()">סרקתי בטעות פעמיים – לא להוסיף</button><button class="btn ghost mob-big" id="sc-dup2">זה קרטון אחר – להוסיף</button>`);
        $("#sc-dup2").onclick = () => { closeSheet(); r.dupOk = true; pushOk(r, key, ck, now, p); scDraw(); };
        return false;
      }
    }
    pushOk(r, key, ck, now, p);
    if (p.badDay) SC.msg = {text: `${SC.msg.text} · ⚠ אין תאריך שחיטה במדבקה (${p.badDay})`, bad: true};
    return true;
  }
  function addTray(own, tr0, again) {
    const kgPrice = (SC.cfg.tray_kg || {})[tr0.plu], kg = kgPrice ? Math.round(tr0.price / kgPrice * 1000) / 1000 : "";
    SC.seen[tr0.raw] = 1;
    SC.items.unshift({id: uuid(), kind: "ok", key: tr0.raw + (again ? ":" + Date.now() : ""), at: Date.now(),
      rec: {sup: own.sup || "", code: own.code, name: own.name, kg, raw: tr0.raw, lot: "", slaughter: "", expiry: "",
            note: kgPrice ? `מגש ארוז שלנו – ₪${tr0.price} / ₪${kgPrice} לק"ג` : "מגש ארוז שלנו (אין מחיר לק\"ג בקופה – להקליד משקל)"}});
  }
  function pushOk(r, key, ck, now, p) {
    SC.seen[key] = 1;
    const it = {id: uuid(), kind: "ok", key, ck, at: now, rec: r};
    SC.items.unshift(it);
    const exp = PX.daysTo(r.expiry, ME.today);
    const msg = `✓ ${tr(r.name)}${r.kg !== "" ? " " + (+r.kg).toFixed(2) + " " + t("kg") : ""} · ${SC.items.length}${exp != null && exp < 0 ? " · " + t("expired") : ""}`;
    SC.msg = {text: msg, bad: exp != null && exp < 0};
    // פלסטון ישן יותר בפנים
    if (SC.mode === "prod" && FIFO_ALERT) { const old = PX.fifoOlder(SC.fifo, r, PX.family(SC.cfg.families, r.name)); if (old.length) { setTimeout(() => fifoAlert(it, old), 50); return; } }
    if (needExp(it)) setTimeout(() => expSheet(it), 50);
  }
  /* תאריך מהמקלדת: 14.12 / 14.12.26 / 14.12.2026 */
  function dayIn(s) {
    const d = String(s || "").replace(/\D/g, "");
    if (d.length === 3 || d.length === 4) { const x = d.padStart(4, "0"); return PX.byFmt(x + String(ME.today).slice(2, 4), "ddmmyy"); }
    if (d.length === 5 || d.length === 6) return PX.byFmt(d.padStart(6, "0"), "ddmmyy");
    if (d.length === 8) return PX.byFmt(d, "ddmmyyyy");
    return null;
  }
  /* זוהה לפי פריט ספק (11/12): התוקף שעל המדבקה – לחיצה על תאריך (3–7 ימים מהייצור) או הקלדה */
  function expSheet(it) {
    const r = it.rec, base = r.slaughter || r.made || "";
    const ds = base ? [3, 4, 5, 6, 7].map(n => PX.addDays(base, n)).filter(d => d >= ME.today) : [];
    openSheet(`<h3>${t("expQ")}</h3><p><b>${esc(tr(r.name))}</b>${r.kg !== "" && r.kg != null ? ` · <span class="num">${(+r.kg).toFixed(2)}</span> ${t("kg")}` : ""}${base ? ` · ${t("sl")} ${PX.dmy(base)}` : ""}</p>
      ${r.via ? `<p class="mut">${t("viaSup")}: ${esc(r.via.name)}</p>` : ""}
      ${ds.length ? `<div class="sc-opts sc-exd">${ds.map(d => `<button data-exd="${d}"><span class="num">${PX.dmy(d)}</span></button>`).join("")}</div>` : ""}
      <label>${t("expType")}<input id="sc-exv" inputmode="decimal" placeholder="14.12.26" class="num" autocomplete="off"></label>
      <button class="btn amber mob-big" id="sc-exok">${t("save")}</button>`);
    const done = d => { r.expiry = d; closeSheet(); scDraw(true); };
    $$("[data-exd]").forEach(b => b.onclick = () => done(b.dataset.exd));
    $("#sc-exok").onclick = () => { const d = dayIn($("#sc-exv").value); if (!d) return toast(t("eDate")); done(d); };
  }
  function fifoAlert(it, old) {
    if (navigator.vibrate) navigator.vibrate([300, 120, 300, 120, 300]);
    openSheet(`<div class="sc-fx"><h3>${t("fxTitle")}</h3><p>${t("fxThis")} <b>${esc(tr(it.rec.name))}</b> · ${t("sl")} ${PX.dmy(it.rec.slaughter)}</p>
      <p><b>${t("fxOld")}</b></p>${old.map(o => `<div class="sc-fxo"><b>${esc(o.name || "")}</b><span>${esc(o.sup || "")} · התקבל ${PX.dmy(String(o.got).slice(0, 10))}${o.expiry ? " · " + t("exp") + " " + PX.dmy(o.expiry) : ""} · לפי המערכת ${o.left}</span></div>`).join("")}
      <button class="btn amber mob-big" data-fx="swap">${t("fxSwap")}</button><button class="btn ghost mob-big" data-fx="none">${t("fxNone")}</button><button class="btn ghost mob-big" data-fx="go">${t("fxGo")}</button></div>`);
    const sh = $("#sheet"); if (sh) sh.dataset.lock = "1";
    $$("[data-fx]").forEach(b => b.onclick = () => {
      const op = b.dataset.fx; if (sh) delete sh.dataset.lock; closeSheet();
      if (op === "swap") { SC.items = SC.items.filter(x => x !== it); delete SC.seen[it.key]; toast(t("fxGone")); }
      if (op === "none") SC.fifo = SC.fifo.filter(x => !old.includes(x));
      bg("pscan_fifo_log", {p_store: STORE.id, p_op: op, p: {name: it.rec.name, slaughter: it.rec.slaughter, old}}, "פלסטון ישן");
      scDraw(true);
    });
  }

  /* ---------- ציור (msList) ---------- */
  function scDraw(quiet) {
    if (!SC.cfg) return;
    LANG = scLang();
    const out = SC.mode === "out", k = KIND(SC.kind);
    const gs = PX.groups(SC.items, scName), tot = SC.items.reduce((s, it) => s + (+it.rec.kg || 0), 0);
    const title = out ? (k && k.meat_out === "frozen" ? "הוצאת בשר קפוא" : "הוצאת בשר לייצור") : (k ? k.name : t("scan"));
    let h = head(esc(title), out ? (k ? `#production:k=${k.key}` : "#production") : "#production");
    // שפה שונה משפת הממשק (העובד בחר אחרת בכפתורים) → התרגום הכללי לא נוגע במסך הזה
    h += `<div class="sc ${LANG !== "he" ? "ltr" : ""}"${LANG !== (GLANG() || "he") ? " data-noi18n" : ""}>`;
    h += `<div class="sc-lang">${[["he", "עברית"], ["th", "ไทย"], ["si", "සිංහල"]].map(l => `<button class="${LANG === l[0] ? "on" : ""}" data-lang="${l[0]}">${l[1]}</button>`).join("")}</div>`;
    if (out) h += moPanel();
    h += `<div id="sc-cam"></div><p id="sc-msg" class="sc-msg ${SC.msg ? (SC.msg.bad ? "bad" : "ok") : ""}">${SC.msg ? esc(SC.msg.text) : t("hint") + " " + (out ? "" : t("hintP"))}</p>`;
    h += `<div class="sc-tools"><button class="btn ghost" id="sc-code">⌨️ ${t("typeCode")}</button><button class="btn ghost" id="sc-man">✍️ ${t("noLabel")}</button></div>`;
    if (!out) h += `<div class="sc-links"><a class="link" href="#production:my">מה סרקתי היום ›</a>${(SC.cfg.seas || 0) > 0 ? ` <a class="link" href="#production:seas">תיבול (${SC.cfg.seas} ממתינים) ›</a>` : ""}${WIP_SEAS ? ` <a class="link" href="#production:wip">תיבול מסחורה בתהליך ›</a>` : ""} <a class="link" href="#production:made">שקילת תוצר ›</a> <a class="link" href="#production:bf">הקפאה בתפזורת ›</a>${ME && ME.boss ? ` <a class="link" href="#production:yl=${esc(SC.kind || "")}">נתחים ומוצרים סופיים ›</a>` : ""}</div>`;
    if (SC.done && !SC.items.length) h += `<p class="sc-done">✓ ${out ? `נשמרו ${SC.done} קרטונים ל${dayLabel(SC.out.date)}` : t("savedN", SC.done)}</p>`;
    h += `<p class="sc-sum num">${t("cartons", SC.items.length)} · ${tot.toFixed(2)} ${t("kg")}</p>`;
    gs.forEach((g, gi) => {
      const first = SC.items[g.items[0]], bad = g.items.some(i => needs(SC.items[i]));
      const prod = g.code ? PX.findProduct(C(), {item: g.code}) : null;
      const dates = [...new Set(g.items.map(i => SC.items[i].rec.slaughter).filter(Boolean))].map(PX.dmy);
      const mt = out ? PX.guessMat(g, SC.mat[g.key], SC.out.map || {}, SC.out.needs) : "";
      h += `<div class="sc-g ${bad ? "bad" : ""} ${out && !mt ? "nomat" : ""}"><h3 class="${first.kind === "unknown" && !g.code ? "red" : ""}">${esc(tr(g.name))}${g.items.length > 1 ? " · " + g.items.length : ""}${g.kg ? ` · <span class="num">${g.kg.toFixed(2)}</span> ${t("kg")}` : ""}</h3>
        <p class="mut">${esc(tr(g.sup || ""))}${dates.length ? ` · ${t("sl")} ${esc(dates.join(", "))}` : ""}</p>`;
      g.items.forEach(i => {
        const it = SC.items[i], r = it.rec, det = [], ed = PX.daysTo(r.expiry, ME.today);
        if (r.expiry) det.push(`${t("exp")} ${PX.dmy(r.expiry)}`);
        if (r.lot) det.push(`${t("lot")} ${r.lot}`);
        if (it.kind === "manual") det.push(t("manual"));
        if (it.kind === "unknown") det.push(`${t("bc")}: ${(it.codes || []).join(" | ")}`);
        if (r.note) det.push(r.note);
        const fix = it.kind === "unknown" || it.kind === "manual" || (out && !(+r.kg > 0));
        h += `<div class="sc-it">${it.photo ? `<img src="${it.photo}" alt="">` : ""}<div class="d"><b class="num">${r.kg !== "" && r.kg != null ? (+r.kg).toFixed(2) + " " + t("kg") : "—"}</b>
          ${det.length ? `<small dir="auto">${esc(det.join(" · "))}</small>` : ""}${ed != null && ed <= 0 ? `<small class="sc-exp">${ed < 0 ? t("expired") : t("expToday")}</small>` : ""}</div>
          ${fix ? `<button class="sc-fix ${it.photo || it.photoPath ? "" : "need"}" data-f="${i}">${it.photo || it.photoPath ? t("edit") : "📷 " + t("photo")}</button>` : ""}
          ${needExp(it) ? `<button class="sc-fix need" data-e="${i}">📅 ${t("exp")}?</button>` : ""}
          <button class="sc-x" data-x="${i}" aria-label="${t("del")}">✕</button></div>`;
      });
      if (out) h += matButtons(g, gi, mt);
      else {
        const opts = grpOpts(g), fo = prod && (prod.opts || []).length ? null : famOpts(g);
        h += `<p class="sc-what">${g.items.length > 1 ? t("whatN") : t("what1")}</p>`;
        if (fo) h += `<p class="sc-nobulk">${esc(tr(fo.fam))} לא יוצא בתפזורת לחנות – ${fo.opts.length ? "בוחרים מה עושים איתו" : "כותבים מה עושים איתו, והמנהל יקבע תהליך"}</p>`;
        if (opts.length) {
          const sel = SC.opt[g.key] || [];
          h += `<div class="sc-opts">${opts.map((o, oi) => { const outs = (o.out || []).map(x => tr(String(x.name || "").replace(/\s*\(rm:[^)]*\)\s*$/i, "")));
            return `<button class="${sel.includes(oi) ? "on" : ""}" data-g="${gi}" data-o="${oi}">${optIc(o.icon)}<span>${esc(tr(o.name))}${outs.length > 1 || (outs[0] && outs[0] !== o.name) ? `<small>${t("out")} ${esc(outs.join(", "))}</small>` : ""}</span></button>`; }).join("")}</div>`;
          if (sel.length) h += `<button class="link sc-more" data-more="${gi}">${SC.multi[g.key] ? (sel.length > 1 ? `✓ ${sel.length} מוצרים מאותו פלסטון` : t("moreOn")) : t("more")}</button>`;
        } else h += `<input class="sc-note" data-n="${gi}" placeholder="${t("writeWhat")}" value="${esc(SC.note[g.key] || "")}">`;
      }
      h += `</div>`;
    });
    h += `</div>`;
    if (SC.items.length) h += `<div class="sc-bar"><button class="btn amber mob-big" id="sc-save">${out ? `שמירה – יוצא ל${k && k.meat_out === "frozen" ? "פריסה" : "ייצור"}` : t("save")} (${SC.items.length})</button></div>`;
    h += `</div>`;
    const keepCam = $("#sc-cam") && $("#sc-cam").firstChild ? [...$("#sc-cam").childNodes] : null;
    $("#v").innerHTML = h;
    if (keepCam && typeof CAM !== "undefined" && CAM) { const c = $("#sc-cam"); keepCam.forEach(n => c.appendChild(n)); }
    else if (typeof camBox === "function") camBox($("#sc-cam"), code => { scAdd([code]); scDraw(); }, t("hint"));
    else $("#sc-cam").innerHTML = `<p class="mut">המצלמה לא זמינה כאן – אפשר להקליד ברקוד</p>`;
    scBind(gs);
    qDraw();
    if (!quiet) window.scrollTo(0, 0);
  }
  function scBind(gs) {
    $$("[data-lang]").forEach(b => b.onclick = () => { LANG = LANG_PICK = b.dataset.lang; try { localStorage.setItem("sa_pblang", LANG); } catch (e) {} scDraw(true); });
    $("#sc-code").onclick = codeSheet;
    $("#sc-man").onclick = () => prodSheet(null);
    $$("[data-x]").forEach(b => b.onclick = () => { const it = SC.items[+b.dataset.x]; SC.items.splice(+b.dataset.x, 1); delete SC.seen[it.key]; scDraw(true); });
    $$("[data-f]").forEach(b => b.onclick = () => prodSheet(SC.items[+b.dataset.f]));
    $$("[data-e]").forEach(b => b.onclick = () => expSheet(SC.items[+b.dataset.e]));
    $$("[data-o]").forEach(b => b.onclick = () => {
      const g = gs[+b.dataset.g], oi = +b.dataset.o, cur = SC.opt[g.key] || [];
      SC.opt[g.key] = SC.multi[g.key] ? (cur.includes(oi) ? cur.filter(x => x !== oi) : cur.concat(oi)) : [oi];
      scDraw(true);
    });
    $$("[data-more]").forEach(b => b.onclick = () => { const g = gs[+b.dataset.more]; SC.multi[g.key] = !SC.multi[g.key]; if (!SC.multi[g.key]) SC.opt[g.key] = (SC.opt[g.key] || []).slice(0, 1); scDraw(true); });
    $$("[data-n]").forEach(i => i.oninput = () => { SC.note[gs[+i.dataset.n].key] = i.value; });
    $$("[data-mat]").forEach(b => b.onclick = () => { const g = gs[+b.dataset.g]; if (b.dataset.mat === "*") return matSheet(g); SC.mat[g.key] = b.dataset.mat; scDraw(true); });
    const s = $("#sc-save"); if (s) s.onclick = () => SC.mode === "out" ? moSave(gs) : scSave(gs);
    moBind();
  }
  function codeSheet() {
    openSheet(`<h3>${t("codeTitle")}</h3><input id="sc-mv" inputmode="numeric" autocomplete="off" class="num"><button class="btn mob-big" id="sc-mok">${t("add")}</button>`);
    $("#sc-mv").focus();
    $("#sc-mok").onclick = () => { const v = $("#sc-mv").value.trim(); if (v.replace(/\D/g, "").length < 6) { toast(t("short")); return; } closeSheet(); scAdd([v]); scDraw(true); };
  }
  /* "מוצר בלי מדבקה" בסריקת העופות (אפי 07/12): רק מה שהתקבל ועדיין בפנים – שורות קבלה מ-14 הימים האחרונים (pscan_fifo)
     שנשארו מהן פלסטונים שלא נסרקו, בתוקף. בלי תוקף בתעודה – רק אם התקבל בתוך ימי התוקף הרגילים של הסוג (default_days, אחרת 7). */
  // אפשרות א של אפי (07/12): בלי ספירה שמסתירה – נמצא שנסרקו יותר פלסטונים ממה שבתעודות. מקור: pscan_recent_lines (0149d), החדשה ראשונה.
  // בלי 0149d (השרת עוד לא עודכן) – SC.recent ריק → החיפוש הקודם, כדי לא להציג "לא התקבל" על הכול
  const NOLABEL_RECENT = true;
  function recentLines() {
    const today = ME.today, dd = SC.cfg.default_days || {};
    return (SC.recent || []).map(l => {
      const type = /הודו/.test(l.name || "") ? "הודו" : "עוף", got = l.got ? PX.iso(new Date(l.got)) : "", exp = l.expiry ? String(l.expiry).slice(0, 10) : "";
      return {code: l.key, name: l.name, sup: l.sup, type, fromRecv: true, line: Object.assign({}, l, {gotDay: got, exp})};
    }).filter(x => x.line.exp ? x.line.exp >= today : x.line.gotDay && PX.addDays(x.line.gotDay, dd[x.type] != null && dd[x.type] !== "" ? +dd[x.type] : 7) >= today)
      .sort((a, b) => String(b.line.got || "").localeCompare(String(a.line.got || "")));
  }
  const lineSub = l => [l.sup || "", l.gotDay ? "התקבל " + PX.dmy(l.gotDay) : "", l.exp ? "תוקף " + PX.dmy(l.exp) : "",
    l.grp_units != null ? `נסרקו ${l.grp_scanned || 0} מתוך ${l.grp_units}` : ""].filter(Boolean).join(" · ");
  /* "מוצר בלי מדבקה" / השלמת מדבקה לא מוכרת: חיפוש מוצר (סלחני), משקל, תאריך שחיטה, צילום חובה */
  const norm =s => String(s || "").toLowerCase().split(/\s+/).map(w => w.replace(/^[הו](?=..)/, "").replace(/(ים|ות|יים)$/, "")).join(" ");
  function prodSheet(it) {
    const isNew = !it, unk = it && it.kind === "unknown";
    const st = {prod: it && it.rec.code ? PX.findProduct(C(), {item: it.rec.code}) : null, free: it && !it.rec.code ? it.rec.name : "", photo: it ? it.photo || "" : ""};
    const others = unk ? SC.items.filter(x => x !== it && x.kind === "unknown" && !x.photo && !x.photoPath) : [];
    openSheet(`<h3>${unk ? t("unk") : isNew ? t("noLabel") : t("editProd")}</h3>${unk ? `<p class="mut">${t("unkHelp")}</p>` : ""}
      <input type="search" id="sc-q" autocomplete="off" placeholder="${t("search")}"><div class="sc-res" id="sc-res"></div><div id="sc-sug"></div><p id="sc-sel" class="mut"></p><div id="sc-ctn"></div>
      <div class="sc-2"><label>${t("weight")}<input id="sc-kg" inputmode="decimal" class="num"></label><label>${t("slDate")}<input id="sc-sl" inputmode="decimal" placeholder="03.11.26" class="num"></label></div>
      <div class="sc-2"><label>${t("expLbl")}<input id="sc-ex" inputmode="decimal" placeholder="14.12.26" class="num" autocomplete="off"></label><label>${t("lotLbl")}<input id="sc-lot" inputmode="numeric" class="num" autocomplete="off"></label></div>
      <button class="btn ghost mob-big" id="sc-ph">📷 ${t("shoot")}</button><div id="sc-phi"></div>
      ${others.length ? `<label class="sc-chk"><input type="checkbox" id="sc-all" checked> אותו מוצר גם ל-${others.length} הקרטונים האחרים שלא זוהו</label>` : ""}
      <button class="btn amber mob-big" id="sc-ok">${isNew ? t("addList") : t("save")}</button>`);
    if (it) { $("#sc-kg").value = it.rec.kg === "" || it.rec.kg == null ? "" : it.rec.kg; $("#sc-sl").value = it.rec.slaughter ? PX.dmy(it.rec.slaughter) : "";
      $("#sc-ex").value = it.rec.expiry ? PX.dmy(it.rec.expiry) : ""; $("#sc-lot").value = it.rec.lot || ""; }
    const dm = d => d ? PX.dmy(d) : "";
    /* 11/12 (אפי): מדבקה לא מוכרת – "אולי זה:" מה שהתקבל ועדיין בתוקף, הקרוב במשקל הקרטון ראשון. לחיצה = המוצר נבחר */
    const riKg = x => { const r = ((SC.ri && SC.ri.items) || []).find(q => q.name === x.name && q.sup === x.sup); return r && r.kg != null ? +r.kg : null; };
    const sugDraw = (cands) => {
      const box = $("#sc-sug"); if (!box) return;
      if (!cands || !cands.length) { box.innerHTML = ""; return; }
      box.innerHTML = `<p class="sc-what">${t("sugg")}</p><div class="sc-opts sc-sug">${cands.map((x, i) => `<button class="${st.prod === x ? "on" : ""}" data-sg="${i}"><span>${esc(x.line ? x.name : tr(x.name))}<small>${esc(x.line ? lineSub(x.line) : tr(x.sup || ""))}</small></span></button>`).join("")}</div>`;
      $$("#sc-sug [data-sg]").forEach(b => b.onclick = () => { st.prod = cands[+b.dataset.sg]; st.free = ""; st.ctn = null; st.ctnAsked = false; sugDraw(cands); sel(); });
    };
    const sugFirst = () => {
      if (!unk || !Array.isArray(SC.recent)) return [];
      const kg0 = +it.rec.kg || 0, ls = recentLines(), seen = new Set();
      return ls.filter(x => { const k = x.sup + "|" + x.name; if (seen.has(k)) return false; seen.add(k); return true; })
        .map(x => ({x, d: kg0 && riKg(x) != null ? Math.abs(riKg(x) - kg0) : 99}))
        .sort((a, b) => a.d - b.d).slice(0, 6).map(o => o.x);
    };
    const sel = () => {
      $("#sc-sel").innerHTML = st.prod ? `✓ <b>${esc(st.prod.line ? st.prod.name : tr(st.prod.name))}</b> · ${esc(st.prod.line ? lineSub(st.prod.line) : st.prod.ri ? PX.riSub(st.prod.ri) : tr(st.prod.sup || ""))}` : st.free ? `✓ <b>${esc(st.free)}</b> ${t("notList")}` : "";
      // קרטונים שהתקבלו ועוד לא יצאו – בוחרים את הקרטון שביד (עקיבות בלי סריקה)
      const used = SC.items.filter(x => x !== it).map(x => x.rec.raw);
      const cs = st.prod && st.prod.ri && !unk ? PX.riCartons(SC.ri, st.prod.ri.sup, st.prod.ri.name, used) : [];
      $("#sc-ctn").innerHTML = cs.length ? `<p class="sc-what">איזה קרטון ביד? (התקבלו ועוד לא יצאו)</p><div class="sc-opts sc-ctn">${cs.map((c, i) =>
        `<button class="${st.ctn === c ? "on" : ""}" data-ctn="${i}"><span>התקבל ${dm(c.at)}${c.exp ? " · תוקף " + dm(c.exp) : ""}${c.lot ? " · מנה " + esc(c.lot) : ""}${c.kg != null ? ` · <b class="num">${qn(c.kg)}</b> ק"ג` : ""}${c.bc ? "" : " · בלי ברקוד"}</span></button>`).join("")}
        <button class="${st.ctn === null && st.ctnAsked ? "on" : ""}" data-ctn="-1"><span>קרטון אחר / לא ברשימה</span></button></div>` : "";
      $$("#sc-ctn [data-ctn]").forEach(b => b.onclick = () => { const i = +b.dataset.ctn; st.ctn = i >= 0 ? cs[i] : null; st.ctnAsked = true;
        if (st.ctn && st.ctn.kg != null && !$("#sc-kg").value) $("#sc-kg").value = st.ctn.kg; sel(); });
      $("#sc-phi").innerHTML = st.photo ? `<img src="${st.photo}" class="sc-thumb" alt="">` : "";
      $("#sc-ph").textContent = "📷 " + (st.photo ? t("reshoot") : t("shoot")) + (st.ctn && !st.photo ? " (לא חובה – הקרטון מהקבלה)" : "");
    };
    // מהקבלה: שורה אחת לכל ספק + שם (0133), עם מה שמבדיל ביניהם; בלי רשת – הרשימה הקודמת מהתעודות
    const recv = SC.ri && SC.ri.items ? SC.ri.items.map(r => ({code: r.c, name: r.name, sup: r.sup, fromRecv: true, ri: r, codes: (r.codes || []).join(" ")}))
      : (SC.cfg.recv || []).map(r => ({code: r.c, name: r.name, sup: r.sup, fromRecv: true}));
    const list = C().products.concat(recv);
    // בלי מדבקה בסריקת העופות – רק מה שהתקבל ועדיין בפנים, בלי שם חופשי (אפי 07/12)
    const recent = NOLABEL_RECENT && isNew && SC.mode === "prod" && Array.isArray(SC.recent);
    if (recent) $("#sc-res").insertAdjacentHTML("afterend", `<p class="sc-none mut" id="sc-none" hidden>${t("noRecent")}</p>`);
    combo($("#sc-q"), $("#sc-res"), q => {
      const nq = norm(q).split(" ").filter(Boolean);
      // 11/12: השם כמו שכתוב על המדבקה ("פ. מצונן מספר 2") מוצא את השם בתעודה ("פטם טרי מוכשר מס. 2") – PX.nameScore;
      // אין התאמה מלאה → ההתאמות החלקיות הטובות ביותר (חצי מהמילים לפחות), לא "לא נמצא"
      const old = s => nq.every(w => s.split(" ").some(z => z.startsWith(w)) || s.includes(w));
      const rank = (arr, txt, oldTxt) => {
        const sc = arr.map(x => ({x, s: old(norm(oldTxt(x))) ? 1 : PX.nameScore(q, txt(x))}));
        const full = sc.filter(o => o.s >= 1);
        return (full.length ? full : sc.filter(o => o.s >= 0.5).sort((a, b) => b.s - a.s)).map(o => o.x);
      };
      if (recent) {
        const hit = rank(recentLines(), x => `${x.name} ${x.sup}`, x => `${x.name} ${x.sup} ${x.code}`);
        // 13/12 (אפי): ייצור שלנו בלי קבלה (שומן בקר מפירוק הרבעים) – תמיד ברשימה; משקל ידני, צילום המדבקה, תוקף חובה
        const own = rank(C().products.filter(p => p.own), x => `${x.name} ${tr(x.name)} ${x.sup}`, x => `${x.name} ${tr(x.name)} ${x.sup} ${x.code}`);
        const none = $("#sc-none"); if (none) none.hidden = !!(hit.length || own.length) || !nq.length;
        return own.map(x => ({label: tr(x.name), sub: [tr(x.sup || ""), "ייצור שלנו"].filter(Boolean).join(" · "), data: x}))
          .concat(hit.slice(0, 12).map(x => ({label: x.name, sub: lineSub(x.line), data: x})));
      }
      return rank(list, x => `${x.name} ${tr(x.name)} ${x.sup} ${x.ri ? x.ri.raw || "" : ""}`, x => `${x.name} ${tr(x.name)} ${x.sup} ${x.code} ${x.codes || ""} ${x.ri ? x.ri.raw || "" : ""}`).slice(0, 12)
        .map(x => ({label: tr(x.name), sub: x.ri ? PX.riSub(x.ri) : tr(x.sup || ""), data: x})).concat([{label: `➕ "${q}" – ${t("freeBtn")}`, data: {free: q}}]);
    }, x => { st.ctn = null; st.ctnAsked = false; if (x.free) { st.prod = null; st.free = x.free; } else { st.prod = x; st.free = ""; } sel(); });
    if (!SC.ri) riLoad().then(() => { if ($("#sc-ctn")) sel(); });
    $("#sc-ph").onclick = async () => { const d = await pickPhoto(); if (d) { st.photo = d; sel(); } };
    sel();
    const sg0 = sugFirst(); sugDraw(sg0);
    $("#sc-ok").onclick = () => {
      const kg = $("#sc-kg").value.trim().replace(",", "."), slRaw = $("#sc-sl").value.trim(), sl = slRaw ? PX.byFmt(slRaw.replace(/\D/g, "").padStart(6, "0"), slRaw.replace(/\D/g, "").length === 8 ? "ddmmyyyy" : "ddmmyy") : "";
      const exRaw = $("#sc-ex").value.trim(), ex = exRaw ? dayIn(exRaw) : "", lot = $("#sc-lot").value.replace(/\D/g, "");
      if (!unk && !st.prod && !st.free) return toast(t("eProd"));
      if (!unk && !kg && SC.mode === "prod") return toast(t("eKg"));
      if (kg && !(+kg > 0)) return toast(t("eBadKg"));
      if ((slRaw && !sl) || (exRaw && !ex)) return toast(t("eDate"));
      if (st.prod && st.prod.own && st.prod.needExp && !ex) return toast("חסר תוקף – מקלידים את התאריך שעל המדבקה");   // 0134r: ייצור שלנו
      // מדבקה במבנה מוכר (משקל/מספר/תאריך מהברקוד) והעובד בחר מוצר → זוהה, בלי צילום חובה
      const structPick = unk && it.struct && !!st.prod;
      if (!structPick && !st.photo && !(it && it.photoPath) && !st.ctn) return toast(t("ePhoto"));
      const x = it || {id: uuid(), kind: "manual", key: "m" + uuid(), at: Date.now(), rec: {sup: "", code: "", name: "", kg: "", slaughter: "", expiry: "", lot: "", raw: ""}};
      if (st.ctn && x.kind === "manual") {
        const c = st.ctn; x.ctn = true;
        Object.assign(x.rec, {raw: c.bc || "", lot: c.lot || "", expiry: c.exp || "", made: c.made || "", note: "נבחר מהקבלה" + (c.doc ? " – תעודה " + c.doc : "") + " (" + dm(c.at) + ")"});
        if (!kg && c.kg != null) x.rec.kg = +c.kg;
      } else if (x.kind === "manual" && x.ctn) { x.ctn = false; x.rec.raw = ""; x.rec.note = ""; }
      const apply = y => {
        if (st.photo) { y.photo = st.photo; y.photoKey = st.photo.length + ":" + st.photo.slice(-24); y.photoPath = ""; }
        if (st.prod) {
          // שורה מהקבלה (פריט ספק) → מוצר הסריקה של אותו חומר גלם, עם האפשרויות שלו (11/12: "שווארמה ה.קצרה" → שווארמה הודו נקבה)
          let P = st.prod;
          if (P.fromRecv) { const sp = PX.supItem(C(), P.code); if (sp) P = Object.assign({}, sp, {line: P.line}); }
          y.rec.code = P.code; y.rec.name = P.name; y.rec.sup = P.sup || y.rec.sup; y.rec.fromRecv = !!P.fromRecv;
          if (P.via && P.via.name !== P.name) { y.rec.via = P.via; if (!String(y.rec.note || "").includes(P.via.name)) y.rec.note = [y.rec.note, `לפי פריט הספק: ${P.via.name}`].filter(Boolean).join(" | "); }
          if (P.line && P.line.exp && !y.rec.expiry) y.rec.expiry = P.line.exp;
          const days = P.days != null && P.days !== "" ? +P.days : (SC.cfg.default_days || {})[P.type];
          if (!P.needExp && (y.rec.slaughter || sl) && days && !y.rec.expiry) y.rec.expiry = PX.addDays(y.rec.slaughter || sl, days);
          y.rec.needExp = !!P.needExp; y.rec.days = P.needExp ? 0 : days; }
        else if (st.free) { y.rec.code = ""; y.rec.name = st.free; }
        if (y.kind === "unknown") y.picked = st.prod ? st.prod.name : st.free;
      };
      x.rec.kg = kg ? +kg : (x.rec.kg || ""); if (sl) x.rec.slaughter = sl;
      apply(x);
      if (st.prod && sl && x.kind === "manual" && !x.ctn && x.rec.days) x.rec.expiry = PX.addDays(sl, x.rec.days);
      // 11/12 (אפי): בהזנה ידנית – התוקף והמספר שעל המדבקה גוברים על החישוב
      if (ex) x.rec.expiry = ex;
      if (lot) x.rec.lot = lot;
      if (structPick) { x.kind = "ok"; x.rec.note = [x.rec.note, "זוהה מהרשימה: " + (x.picked || x.rec.name)].filter(Boolean).join(" | "); }
      if ((structPick || x.kind === "manual") && x.rec.code && x.rec.lot && x.rec.kg !== "") x.ck = PX.crateKey(x.rec);
      if ($("#sc-all") && $("#sc-all").checked) { others.forEach(apply); toast(`✓ הצילום הוחל על ${others.length + 1} קרטונים${others.some(o => !(+o.rec.kg > 0)) && SC.mode === "prod" ? "" : ""}`); }
      if (isNew) SC.items.unshift(x);
      closeSheet(); scDraw(true);
      if (needExp(x)) setTimeout(() => expSheet(x), 50);
    };
  }

  /* ---------- שמירה (msSave → pscan_save) ---------- */
  async function uploadItemPhotos() {
    for (const it of SC.items) {
      if (it.photo && !it.photoPath) { try { it.photoPath = await upPhoto(it.photo, "pscan"); } catch (e) { /* בלי רשת – נשמר בלי צילום, עם הערה */ } }
      if (it.img && !it.imgPath && /^data:/.test(it.img)) { try { it.imgPath = await upPhoto(it.img, "pscan"); } catch (e) {} }
    }
  }
  async function scSave(gs) {
    const need = SC.items.filter(needs);
    if (need.length) { const ne = need.filter(needExp); return toast(ne.length === need.length ? t("eExp", ne.length) : t("eRed", need.length)); }
    const C0 = C();
    const miss = gs.filter(g => grpOpts(g, C0).length ? !(SC.opt[g.key] || []).length : !String(SC.note[g.key] || "").trim());
    if (miss.length) return toast(t("eWhat") + miss.map(g => tr(g.name)).join(", "));
    const btn = $("#sc-save"); if (btn) { btn.disabled = true; btn.textContent = "שומר…"; }
    await uploadItemPhotos();
    const rows = [];
    gs.forEach(g => {
      const go = grpOpts(g, C0), sel = SC.opt[g.key] || [];
      const os = go.length && sel.length ? sel.map(i => go[i]).filter(Boolean) : [];
      const outs = []; os.forEach(o => (o.out || []).forEach(x => { if (!outs.some(y => y.name === x.name)) outs.push(x); }));
      g.items.slice().reverse().forEach(i => {
        const it = SC.items[i], r = it.rec, notes = [];
        const nt = String(SC.note[g.key] || "").trim(); if (nt) notes.push(nt);
        if (r.note) notes.push(r.note);
        if (it.kind === "manual" && !it.ctn) notes.push("הוזן ידנית – בלי מדבקה");
        if (it.kind === "unknown") notes.push("מדבקה לא מוכרת" + (it.picked ? " | העובד סימן: " + it.picked : ""));
        if (g.items.length > 1) notes.push(`קבוצה של ${g.items.length} קרטונים`);
        if (it.photo && !it.photoPath) notes.push("הצילום לא עלה (אין רשת)");
        rows.push({client_id: it.id, at: new Date(it.at || Date.now()).toISOString(), supplier: r.sup, code: it.kind === "unknown" ? "" : r.code,
          name: it.kind === "unknown" ? "" : r.name, kg: r.kg === "" ? null : r.kg, slaughter: r.slaughter, expiry: r.expiry, made: r.made, frozen: r.frozen,
          lot: r.lot, barcode: r.raw, barcode2: r.raw2 || null, codes: it.kind === "unknown" ? it.codes : null, opt: os.map(o => o.name).join(" + "), outs,
          note: notes.join(" | "), pending: it.kind === "unknown", photo: it.photoPath || null, label_img: it.imgPath || null,
          crate_key: it.ck || null, dup_ok: !!r.dupOk, from_recv: !!r.fromRecv, grp: SC.grp});
      });
    });
    const n = rows.length;
    try {
      const res = await rpc("pscan_save", {p_store: STORE.id, p_rows: rows, p_kind: SC.kind || null});
      const dups = (res.results || []).filter(x => x.dup);
      dups.forEach(d => { const w = rows.find(x => x.client_id === d.client_id) || {};
        missLog("dup14", [w.barcode].filter(Boolean), {item: w.code || null, name: w.name || null, kg: w.kg, when: d.when || null, note: "נדחה בשמירה"}); });
      if (dups.length) openSheet(`<h3>${dups.length === 1 ? "קרטון אחד לא נשמר" : dups.length + " קרטונים לא נשמרו"} – כבר נסרקו</h3>
        ${dups.map(d => `<p>${esc(d.name || "קרטון")} – נסרק ${esc(d.when || "")}</p>`).join("")}<button class="btn mob-big" onclick="closeSheet()">הבנתי</button>`);
      if (res.seas_opened) toast("נפתחה משימת תיבול");
      SC.cfg.seas = res.seas;
      toast(t("saved") + (n - dups.length));
    } catch (e) {
      if (/Failed to fetch|NetworkError|network/i.test(e.message)) { bg("pscan_save", {p_store: STORE.id, p_rows: rows, p_kind: SC.kind || null}, "סריקה"); toast(t("saved") + n + " (ממתין לרשת)"); }
      else { toast("לא נשמר: " + e.message); if (btn) { btn.disabled = false; btn.textContent = t("save"); } return; }
    }
    rows.forEach(r => { if (r.crate_key) SC.cfg.seen[r.crate_key] = "עכשיו"; });
    lsSet("pscan_cfg", SC.cfg);
    SC.done = n; const kind = SC.kind; scReset("prod", kind); SC.done = n;
    scDraw();
  }

  /* =============================== הוצאת בשר לייצור =============================== */
  async function moScreen(kind, date) {
    const m = await me();
    if (!m.thaw) { $("#v").innerHTML = head("הוצאת בשר לייצור", KH()) + `<p class="mut">אין לך הרשאה למסך הזה.</p></div>`; return; }
    setKind(kind || CUR_KIND);
    const k = KIND();
    if (SC.mode !== "out" || SC.kind !== kind) scReset("out", kind);
    $("#v").innerHTML = head("הוצאת בשר לייצור", KH()) + `<div class="empty">טוען…</div></div>`;
    try {
      await scanCfg();
      SC.out = await rpc("mout_day", {p_store: STORE.id, p_date: date || (SC.out && SC.out.date) || null, p_kind: kind || null});
      lsSet("mout_" + kind, SC.out);
    } catch (e) {
      SC.out = lsGet("mout_" + kind, null);
      if (!SC.out) { $("#v").innerHTML = head("הוצאת בשר לייצור", KH()) + `<p class="tag-err">${esc(e.message)}</p></div>`; return; }
      toast("אין חיבור – מוצג מהטלפון");
    }
    SC.out.mode = k && k.meat_out === "frozen" ? "frozen" : "thaw";
    scDraw(true);
  }
  const matName = id => { const o = SC.out; const x = (o.needs || []).find(n => n.id === id) || (o.mats || []).find(n => n.id === id); return x ? x.name : ""; };
  function moTaken() { const t0 = {}; PX.groups(SC.items, scName).forEach(g => { const m = PX.guessMat(g, SC.mat[g.key], SC.out.map || {}, SC.out.needs); if (m) t0[m] = (t0[m] || 0) + g.kg; }); return t0; }
  function moPanel() {
    const o = SC.out; if (!o) return "";
    const days = (o.days || []).map(d => `<button class="pl-day ${d === o.date ? "on" : ""}" data-day="${d}">${dayLabel(d)}</button>`).join("");
    let h = `<div class="pl-days">${days}</div>`;
    const open = (o.thaw_open || []).filter(x => x.state !== "auto" || x.prod_date !== o.date);
    if (o.mode === "thaw" && open.length) h += `<div class="mo-card"><b>טפסי הפשרה פתוחים</b>${open.map(x => `<div class="mo-th"><span>הפשרה <b class="num">${esc(x.number || "—")}</b> · ${dayLabel(x.prod_date)}<br><small>${x.state === "ready" ? "כל הקרטונים זוהו – אפשר לאשר" : x.state === "draft" ? "טיוטה – ממתין לזיהוי" : "פתוח"}</small></span>
      ${x.state === "ready" || x.state === "auto" ? `<button class="btn amber" data-thok="${x.id}">אישור הטופס</button>` : ""}<button class="btn ghost" data-thed="${x.prod_date}">עריכה</button></div>`).join("")}</div>`;
    const got = Object.assign({}, o.done || {}), tk = moTaken(); Object.keys(tk).forEach(k => got[k] = (got[k] || 0) + tk[k]);
    h += `<div class="mo-card"><b>מה צריך ל${dayLabel(o.date)}</b>`;
    if (o.mode === "thaw" && o.thaw) h += `<p class="mo-thaw">טופס הפשרה (נוצר לבד): <b class="num">הפשרה ${esc(o.thaw.number || "—")}</b>${o.thaw.state === "approved" ? " · אושר ✓" : ""}
      <button class="link" data-thed="${o.date}">עריכה</button><br><small>לרשום על המגש. בטפסי העקיבות בוחרים את המספר הזה.</small>${o.thaw.state !== "approved" ? ` <button class="btn amber" data-thok="${o.thaw.id}">אישור הטופס</button>` : ""}</p>`;
    if (!(o.needs || []).length) h += `<p class="mut">אין בשר בתוכנית של היום הזה${o.mode === "frozen" ? " – בוחרים את סוג הבשר לכל קרטון" : ""}</p>`;
    (o.needs || []).forEach(n => {
      const g0 = Math.round((got[n.id] || 0) * 100) / 100, ok = g0 >= n.kg - 0.05, pct = Math.min(100, n.kg ? g0 / n.kg * 100 : 0);
      h += `<div class="mo-need"><div class="mo-nh"><b>${esc(n.name)}</b><span class="num">${qn(g0)} / ${qn(n.kg)} ק"ג</span></div><small class="mut">${esc((n.products || []).join(", "))}</small>
        <div class="mo-bar"><i class="${ok ? "ok" : ""}" style="width:${pct}%"></i></div><small class="${ok ? "ok-msg" : "mut"}">${ok ? "✓ הושלם" + (g0 - n.kg > 0.05 ? ` (+${qn(Math.round((g0 - n.kg) * 100) / 100)})` : "") : `חסר ${qn(Math.round((n.kg - g0) * 100) / 100)}`}</small></div>`;
    });
    Object.keys(got).filter(k => !(o.needs || []).some(n => n.id === k) && got[k] > 0).forEach(k => h += `<div class="mo-need"><div class="mo-nh"><b>${esc(matName(k) || k)}</b><span class="num">${qn(Math.round(got[k] * 100) / 100)} ק"ג</span></div><small class="mut">לא בתוכנית של היום</small></div>`);
    return h + `</div>`;
  }
  function matButtons(g, gi, mt) {
    const o = SC.out, ids = (o.needs || []).map(n => n.id); if (mt && !ids.includes(mt)) ids.push(mt);
    return `<p class="sc-what">איזה בשר זה?</p><div class="sc-opts mo-mats">${ids.map(id => `<button class="${id === mt ? "on" : ""}" data-g="${gi}" data-mat="${id}"><span>${esc(matName(id))}</span></button>`).join("")}
      <button data-g="${gi}" data-mat="*"><span>אחר…</span></button></div>`;
  }
  function matSheet(g) {
    openSheet(`<h3>איזה בשר זה?</h3><input type="search" id="mo-q" placeholder="חיפוש" autocomplete="off"><div class="sc-res" id="mo-res"></div>`);
    const draw = () => { const q = $("#mo-q").value.trim();
      $("#mo-res").innerHTML = (SC.out.mats || []).filter(x => !q || x.name.includes(q)).map(x => `<button data-m="${x.id}">${esc(x.name)}</button>`).join("") || `<p class="mut">אין</p>`;
      $$("#mo-res [data-m]").forEach(b => b.onclick = () => { SC.mat[g.key] = b.dataset.m; closeSheet(); scDraw(true); }); };
    $("#mo-q").oninput = draw; draw();
  }
  function moBind() {
    $$("[data-day]").forEach(b => b.onclick = () => { if (SC.items.length && !confirm(t("leave", SC.items.length))) return; scReset("out", SC.kind); moScreen(SC.kind, b.dataset.day); });
    $$("[data-thok]").forEach(b => b.onclick = async () => {
      try { await rpc("mout_thaw_ok", {p_store: STORE.id, p_id: b.dataset.thok}); toast("✓ טופס ההפשרה אושר"); moScreen(SC.kind, SC.out.date); } catch (e) { toast(e.message); } });
    $$("[data-thed]").forEach(b => b.onclick = () => moEdit(b.dataset.thed));
  }
  async function moSave(gs) {
    const o = SC.out, need = SC.items.filter(needs);
    if (need.length) return toast(`צריך לצלם ${need.length} קרטונים שלא זוהו (כפתור "צילום")`);
    const noKg = SC.items.filter(it => it.kind !== "unknown" && !(+it.rec.kg > 0));
    if (noKg.length) return toast(`חסר משקל ב-${noKg.length} קרטונים – לחץ "עריכה" והקלד את המשקל מהמדבקה`);
    const miss = gs.filter(g => !PX.guessMat(g, SC.mat[g.key], o.map || {}, o.needs));
    if (miss.length) return toast("בחר איזה בשר: " + miss.map(g => g.name).join(", "));
    const btn = $("#sc-save"); if (btn) { btn.disabled = true; btn.textContent = "שומר…"; }
    await uploadItemPhotos();
    const rows = [];
    gs.forEach(g => {
      const mid = PX.guessMat(g, SC.mat[g.key], o.map || {}, o.needs), mname = matName(mid);
      g.items.slice().reverse().forEach(i => {
        const it = SC.items[i], r = it.rec, pend = it.kind === "unknown" && !(+r.kg > 0);
        const info = [r.slaughter ? "שחיטה " + PX.dmy(r.slaughter) : "", r.expiry ? "תוקף " + PX.dmy(r.expiry) : "", r.lot ? "אצווה " + r.lot : ""].filter(Boolean).join(" · ");
        const note = it.kind === "manual" ? (it.ctn ? r.note || "נבחר מהקבלה" : "הוזן ידנית – בלי מדבקה") : it.kind === "unknown" ? (pend ? "מדבקה לא מוכרת – המשקל יחושב מהברקוד אחרי הזיהוי" : "מדבקה לא מוכרת – משקל הוקלד ידנית") + (it.picked ? " | העובד סימן: " + it.picked : "") : "";
        rows.push({client_id: it.id, ingredient_id: mid, material: mname, supplier: r.sup, carton_name: it.kind === "unknown" ? (it.picked || "") : r.name,
          kg: +r.kg > 0 ? +r.kg : null, barcode: r.raw || (it.codes || []).join(" | "), codes: it.kind === "unknown" ? it.codes : null, info, expiry: r.expiry || null,
          photo: it.photoPath || null, note, pending: pend, key: it.kind === "ok" ? PX.matKey(g) : "", grp: SC.grp});
      });
    });
    try {
      const res = await rpc("mout_save", {p_store: STORE.id, p_date: o.date, p_mode: o.mode, p_kind: SC.kind || null, p_rows: rows});
      toast(`✓ נשמרו ${res.saved} קרטונים`);
    } catch (e) {
      if (/Failed to fetch|NetworkError|network/i.test(e.message)) { bg("mout_save", {p_store: STORE.id, p_date: o.date, p_mode: o.mode, p_kind: SC.kind || null, p_rows: rows}, "הוצאת בשר"); toast(`נשמרו ${rows.length} (ממתין לרשת)`); }
      else { toast(e.message); if (btn) { btn.disabled = false; btn.textContent = "שמירה"; } return; }
    }
    const n = rows.length, kind = SC.kind, d = o.date; scReset("out", kind); SC.done = n;
    moScreen(kind, d);
  }
  /* "קרטונים שיצאו ל<יום>" – מחיקה, משקל, צילום חדש (עד שהטופס אושר) */
  async function moEdit(date) {
    let r; try { r = await rpc("mout_rows_day", {p_store: STORE.id, p_date: date}); } catch (e) { return toast(e.message); }
    const draw = () => {
      openSheet(`<h3>קרטונים שיצאו ל${dayLabel(date)}</h3><p class="mut">${r.locked ? "הטופס כבר אושר – אי אפשר לשנות" : "טעית בסריקה או בצילום? מוחקים את הקרטון או מצלמים מחדש. קרטון שממתין לזיהוי – הצילום החדש יגיע למנהל."}</p>
        ${r.rows.length ? r.rows.map((x, i) => `<div class="mo-row"><span><b>${x.status === "pending" ? "⚠ ממתין לזיהוי" : esc(x.name || "")}</b> · ${esc(x.material)}<br>
          <small class="num">${x.kg != null ? qn(x.kg) + " ק\"ג · " : "בלי משקל · "}${new Date(x.at).toLocaleTimeString("he-IL", {hour: "2-digit", minute: "2-digit"})} · ${esc(x.worker || "")}</small></span>
          ${r.locked ? "" : `<span class="mo-acts"><button class="link" data-ph="${i}">צילום חדש</button><button class="link" data-kg="${i}">משקל</button><button class="link bad" data-del="${i}">מחיקה</button></span>`}</div>`).join("")
          : `<p class="mut">אין קרטונים ליום הזה</p>`}<button class="btn mob-big" onclick="closeSheet()">סגירה</button>`);
      const go = async (fn, done) => { try { await fn(); toast(done); r = await rpc("mout_rows_day", {p_store: STORE.id, p_date: date}); draw(); } catch (e) { toast(e.message); } };
      $$("[data-del]").forEach(b => b.onclick = () => { if (b.dataset.sure) return go(() => rpc("mout_edit", {p_store: STORE.id, p_id: r.rows[+b.dataset.del].id, p_op: "delete"}), "✓ הקרטון נמחק"); b.dataset.sure = 1; b.textContent = "בטוח? לחץ שוב"; });
      $$("[data-kg]").forEach(b => b.onclick = () => { const x = r.rows[+b.dataset.kg], v = prompt(`משקל בק"ג – ${x.name || x.material}`, x.kg || ""); if (v == null) return;
        go(() => rpc("mout_edit", {p_store: STORE.id, p_id: x.id, p_op: "kg", p_kg: +String(v).replace(",", ".")}), "✓ המשקל עודכן"); });
      $$("[data-ph]").forEach(b => b.onclick = async () => { const d = await pickPhoto(); if (!d) return; const x = r.rows[+b.dataset.ph];
        go(async () => rpc("mout_edit", {p_store: STORE.id, p_id: x.id, p_op: "photo", p_photo: await upPhoto(d, "mout")}), "✓ הצילום הוחלף"); });
    };
    draw();
  }

  /* =============================== מה סרקתי היום / לתבל חלק? =============================== */
  // "לא נסרקו": ברקודים שנכשלו (pscan_misses) – מה נקרא ולמה
  const MISS_WHY = {notRead: "הברקוד לא נקרא", unknown: "מדבקה לא מוכרת", dupC: "נסרק פעמיים באותה סריקה", dup14: "כבר נסרק קודם",
    square: "חסר הריבוע (רק הברקוד הארוך)", trayProd: "מגש ארוז – לא בסריקה", cantRead: "לא הצלחתי לקרוא את הקרטון", badDay: "נקלט בלי תאריך שחיטה (יום לא תקין במדבקה)"};
  function myMisses(ms) {
    if (!(ms || []).length) return "";
    return `<details class="my-miss"><summary><b>לא נסרקו / בעיות במדבקה (${ms.length})</b></summary>${ms.map(x => `<div class="my-r"><span><b>${esc(MISS_WHY[x.reason] || x.reason)}</b>${x.name ? " · " + esc(x.name) : ""}${x.kg != null ? ` · <span class="num">${qn(x.kg)}</span> ק"ג` : ""}<br>
      <small>${new Date(x.at).toLocaleString("he-IL", {day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"})} · ${esc(x.worker || "")}${x.when ? " · נסרק " + esc(x.when) : ""}${x.note ? " · " + esc(x.note) : ""}</small><br>
      <small class="num mut" dir="ltr">${(x.codes || []).map(esc).join(" · ")}</small></span></div>`).join("")}</details>`;
  }
  // "לתבל חלק?" – רק התוצרים המתובלים של אפשרויות התיבול. תוצר שיוצא גם מאפשרות שאינה תיבול
  // (למשל השוקיים ב"לפרק, ואת הפרגיות לתבל") הוא לא מוצר מתובל ולא מוצג.
  function seasOuts(p) {
    const plain = new Set(); (p && p.opts || []).filter(o => o.icon !== "spice").forEach(o => (o.out || []).forEach(y => y.plu && plain.add(+y.plu)));
    const outs = []; (p && p.opts || []).filter(o => o.icon === "spice").forEach(o => (o.out || []).forEach(y => {
      if (y.plu && !plain.has(+y.plu) && !outs.some(z => z.plu === y.plu)) outs.push(y); }));
    return outs;
  }
  // אפי 09/12: לראות גם אתמול ושלשום. הפונקציה מחזירה 3 ימים (p_days 2) והיום נבחר כאן – מעבר בין ימים בלי טעינה.
  // ביום שעבר: מחיקה רק למנהל/בעלים; "לתבל חלק?" – היום ואתמול (כמו תיבול מסחורה בתהליך).
  const MY_DAYS = ["היום", "אתמול", "שלשום"];
  let MY_DAY = 0, MY_DATA = null;
  const dayKey = d => { const x = new Date(d); return x.getFullYear() * 10000 + (x.getMonth() + 1) * 100 + x.getDate(); };
  const dayAgo = n => { const x = new Date(); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - n); return x; };
  async function myScreen(all, keep) {
    const m = await me();
    const H0 = all ? "סריקות – כולם" : "מה סרקתי";
    if (!keep || !MY_DATA || MY_DATA.all !== !!all) {
      $("#v").innerHTML = head(H0 + " " + MY_DAYS[MY_DAY]) + `<div class="empty">טוען…</div></div>`;
      try { MY_DATA = {all: !!all, r: await rpc("pscan_my", {p_store: STORE.id, p_all: !!all, p_days: 2})}; }
      catch (e) { $("#v").innerHTML = head(H0 + " " + MY_DAYS[MY_DAY]) + `<p class="tag-err">${esc(e.message)}</p></div>`; return; }
    }
    if (!SC.cfg) { try { await scanCfg(); } catch (e) {} }
    const R = MY_DATA.r, dk = dayKey(dayAgo(MY_DAY)), past = MY_DAY > 0;
    const r = {boss: R.boss, rows: (R.rows || []).filter(x => dayKey(x.at) === dk), misses: (R.misses || []).filter(x => dayKey(x.at) === dk)};
    const twice = r.rows.filter(x => x.twice).length;
    const dTxt = dayAgo(MY_DAY).toLocaleDateString("he-IL", {weekday: "long", day: "2-digit", month: "2-digit"});
    $("#v").innerHTML = head(H0 + " " + MY_DAYS[MY_DAY]) +
      (r.boss ? `<div class="seg pf-seg"><a class="${all ? "" : "on"}" href="#production:my">שלי</a><a class="${all ? "on" : ""}" href="#production:my=all">כולם</a></div>` : "") +
      `<div class="my-days"><button class="my-arr" data-dstep="1" ${MY_DAY >= 2 ? "disabled" : ""} aria-label="יום קודם">›</button>` +
      MY_DAYS.map((t, j) => `<button class="${j === MY_DAY ? "on" : ""}" data-day="${j}">${t}</button>`).reverse().join("") +
      `<button class="my-arr" data-dstep="-1" ${MY_DAY <= 0 ? "disabled" : ""} aria-label="יום הבא">‹</button></div>` +
      `<p class="pl-sum">${esc(dTxt)} · ${r.rows.length} סריקות${twice ? ` · <b class="bad-t">${twice} עם ברקוד שנסרק פעמיים</b>` : ""}</p>` +
      (past && !r.boss ? `<p class="mut">יום שעבר – לצפייה. מחיקה – רק מנהל.</p>` : "") +
      (r.rows.length ? r.rows.map((x, i) => {
        const p = x.src === "s" && SC.cfg && x.code ? PX.findProduct(C(), {item: x.code}) : null;
        const chosen = (x.outs || []).map(o => o.plu);
        const seasOpts = seasOuts(p).filter(y => !chosen.includes(y.plu));
        return `<div class="my-r ${x.twice ? "twice" : ""}"><span><b>${esc(x.name || "")}</b>${x.kg != null ? ` · <span class="num">${qn(x.kg)}</span> ק"ג` : ""}<br>
          <small>${new Date(x.at).toLocaleString("he-IL", {day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"})} · ${esc(x.worker || "")}${x.opt ? " · " + esc(x.opt) : ""}${x.status === "pending" ? " · ⚠ ממתין לזיהוי" : ""}${x.twice ? " · נסרק פעמיים" : ""}</small></span>
          <span class="mo-acts">${seasOpts.length && x.status !== "deleted" && MY_DAY <= 1 ? `<button class="link" data-part="${i}">לתבל חלק?</button>` : ""}${(past ? r.boss : (x.mine || r.boss)) && x.src === "s" && ["open", "pending"].includes(x.status) ? `<button class="link bad" data-del="${i}">מחיקה</button>` : ""}
          ${(past ? r.boss : (x.mine || r.boss)) && x.src === "o" ? `<button class="link bad" data-odel="${i}">מחיקה</button>` : ""}</span></div>`; }).join("")
        : `<div class="empty">${MY_DAY === 0 ? "עוד לא נסרק היום" : "לא נסרק כלום ב" + MY_DAYS[MY_DAY]}</div>`) + myMisses(r.misses) + `</div>`;
    $$("[data-day]").forEach(b => b.onclick = () => { MY_DAY = +b.dataset.day; myScreen(all, true); });
    $$("[data-dstep]").forEach(b => b.onclick = () => { MY_DAY = Math.max(0, Math.min(2, MY_DAY + +b.dataset.dstep)); myScreen(all, true); });
    $$("[data-del]").forEach(b => b.onclick = async () => { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "בטוח?"; return; }
      try { await rpc("pscan_delete", {p_store: STORE.id, p_id: r.rows[+b.dataset.del].id}); toast("✓ נמחק"); myScreen(all); } catch (e) { toast(e.message); } });
    $$("[data-odel]").forEach(b => b.onclick = async () => { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "בטוח?"; return; }
      try { await rpc("mout_edit", {p_store: STORE.id, p_id: r.rows[+b.dataset.odel].id, p_op: "delete"}); toast("✓ נמחק"); myScreen(all); } catch (e) { toast(e.message); } });
    $$("[data-part]").forEach(b => b.onclick = () => {
      const x = r.rows[+b.dataset.part], p = PX.findProduct(C(), {item: x.code});
      const outs = seasOuts(p);
      const left = x.kg != null ? Math.round((x.kg - (x.seasoned_kg || 0)) * 100) / 100 : null;
      openSheet(`<h3>לתבל חלק מ${esc(x.name)}</h3>${left != null ? `<p class="mut">נשאר מהפלסטון ${qn(left)} ק"ג לתיבול</p>` : ""}
        <div class="sc-opts">${outs.map((y, j) => `<button data-po="${j}"><span>${esc(y.name)}</span></button>`).join("")}</div>
        <label>כמה ק"ג לתבל<input id="pt-kg" inputmode="decimal" class="num"></label><button class="btn amber mob-big" id="pt-ok">לתיבול</button>`);
      let pick = outs.length === 1 ? 0 : -1; if (pick === 0) $("[data-po='0']").classList.add("on");
      $$("[data-po]").forEach(c => c.onclick = () => { pick = +c.dataset.po; $$("[data-po]").forEach(z => z.classList.toggle("on", z === c)); });
      $("#pt-ok").onclick = async () => { const kg = +String($("#pt-kg").value).replace(",", "."); if (pick < 0) return toast("לבחור מוצר"); if (!(kg > 0)) return toast("משקל לא תקין");
        try { await rpc("pscan_seas_part", {p_store: STORE.id, p_scan: x.id, p_plu: outs[pick].plu, p_kg: kg}); closeSheet(); toast("נפתחה משימת תיבול"); myScreen(all); } catch (e) { toast(e.message); } };
    });
  }

  /* =============================== תיבול =============================== */
  /* ===================== שינוי ייעוד – תיבול מסחורה בתהליך (0149e, מעל 0245) ===================== */
  // אפי: סחורה מהיום ומאתמול, כל מי שסורק, נרשם מי עשה; בינתיים רק תיבול.
  const newRef = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : "r" + Date.now() + Math.random().toString(36).slice(2);
  const dtTxt = s => new Date(s).toLocaleString("he-IL", {day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"});
  async function wipSeasScreen() {
    const H = "תיבול מסחורה בתהליך";
    $("#v").innerHTML = head(H) + `<div class="empty">טוען…</div></div>`;
    let L;
    try { await me(); if (!SC.cfg) await scanCfg(); L = await rpc("pscan_wip_open", {p_store: STORE.id}); }
    catch (e) { const m = String(e && e.message || ""); $("#v").innerHTML = head(H) + `<p class="tag-err">${/pscan_wip_open|function|404/i.test(m) ? "המסך הזה עוד לא פעיל" : esc(m)}</p></div>`; return; }
    const rows = (L || []).map(g => {
      const seas = []; (g.codes || []).forEach(c => seasOuts(PX.findProduct(C(), {item: c})).forEach(y => { if (!seas.some(z => z.plu === y.plu)) seas.push(y); }));
      // 0149j: לכל "מה לוקחים" – היעדים מהמיפוי טרי → מתובל בהגדרות (e.seas); בלי מיפוי – אפשרויות התיבול של הפלסטון
      const from = (g.expected || []).filter(e => e.plu && e.left > 0).map(e => Object.assign({}, e, {to: (e.seas || []).length ? e.seas : seas}))
        .filter(e => e.to.length);
      return Object.assign({}, g, {seas, from});
    }).filter(g => g.from.length);
    $("#v").innerHTML = head(H) + `<p class="mut">פלסטונים מהיום ומאתמול שעדיין בעבודה. בוחרים מה מעבירים לתיבול – זה יורד מהסחורה בתהליך ונפתחת משימת תיבול.</p>` +
      (rows.length ? rows.map((g, i) => `<div class="pl-item"><h3>${esc(g.name || "")}${g.opt ? ` <small class="mut">· ${esc(g.opt)}</small>` : ""}</h3>
        <p class="mut">${esc(g.sup || "")} · נסרק ${dtTxt(g.at)} · ${esc(g.worker || "")} · <span class="num">${g.n}</span> פלסטונים · <span class="num">${qn(g.in_kg)}</span> ק"ג${g.status === "closed" ? " · <b>נסגר אוטומטית – אם עוד יש ממנו, אפשר לתבל</b>" : ""}</p>
        <p>${g.from.map(e => `${esc(e.name)}: נשארו בערך <b class="num">${qn(e.left)}</b> ק"ג`).join("<br>")}</p>
        <div class="pc-b"><button class="btn amber mob-big" data-ws="${i}">להעביר לתיבול</button></div></div>`).join("")
      : `<div class="empty">אין סחורה בתהליך מהיום ומאתמול שאפשר לתבל</div>`) + `</div>`;
    $$("[data-ws]").forEach(b => b.onclick = () => wipSeasSheet(rows[+b.dataset.ws]));
  }
  function wipSeasSheet(g) {
    const ref = newRef();
    // היעדים ("למה מתבלים") תלויים במה שנבחר ב"מה לוקחים" – מתעדכנים בכל בחירה
    let from = g.from.length === 1 ? 0 : -1, to = -1;
    const tos = () => from < 0 ? [] : g.from[from].to;
    openSheet(`<h3>להעביר לתיבול – ${esc(g.name || "")}</h3>
      <p class="mut">מה לוקחים</p><div class="sc-opts" id="ws-from">${g.from.map((e, j) => `<button data-f="${j}"><span>${esc(e.name)} · עד <span class="num">${qn(e.left)}</span> ק"ג</span></button>`).join("")}</div>
      <p class="mut">למה מתבלים</p><div class="sc-opts" id="ws-to"></div>
      <label>כמה ק"ג<input id="ws-kg" inputmode="decimal" class="num"></label><button class="btn amber mob-big" id="ws-ok">לתיבול</button>`);
    const drawTo = () => {
      const T = tos(); if (T.length === 1 && T[0].recipe !== false) to = 0;
      $("#ws-to").innerHTML = from < 0 ? `<p class="mut">בחר קודם מה לוקחים</p>`
        : T.map((y, j) => `<button data-t="${j}" ${y.recipe === false ? "disabled" : ""}><span>${esc(y.name)}${y.recipe === false ? ` <small class="tag-err">אין מתכון תבלינים</small>` : ""}</span></button>`).join("");
      $$("[data-t]").forEach(c => c.onclick = () => { to = +c.dataset.t; mark(); });
      mark();
    };
    const mark = () => { $$("[data-f]").forEach(z => z.classList.toggle("on", +z.dataset.f === from)); $$("[data-t]").forEach(z => z.classList.toggle("on", +z.dataset.t === to)); };
    drawTo();
    $$("[data-f]").forEach(c => c.onclick = () => { if (from !== +c.dataset.f) { from = +c.dataset.f; to = -1; drawTo(); } });
    $("#ws-ok").onclick = async () => {
      const kg = +String($("#ws-kg").value).replace(",", ".");
      if (from < 0) return toast("לבחור מה לוקחים"); if (to < 0) return toast("לבחור למה מתבלים");
      if (!(kg > 0)) return toast("משקל לא תקין");
      const e = g.from[from], y = tos()[to];
      if (kg > e.left + 0.05) return toast(`נשארו בתהליך רק בערך ${qn(e.left)} ק"ג ${e.name}`);
      const btn = $("#ws-ok"); btn.disabled = true;
      try { await rpc("pscan_wip_seas", {p_store: STORE.id, p_grp: g.grp, p_from_plu: e.plu, p_seas_plu: y.plu, p_kg: kg, p_ref: ref});
        closeSheet(); toast("✓ נפתחה משימת תיבול"); wipSeasScreen(); }
      catch (x) { btn.disabled = false; toast(x.message); }
    };
  }

  /* ===================== שקילת תוצר – עיבוד שהתוצר שלו חומר גלם (0149k, אפי 08/12) ===================== */
  // למשל לבבות הודו "להכשיר": שוקלים בסוף את מה שיצא → חומר הגלם המוכשר נכנס למלאי, וההפרש = פחת העיבוד (inv_wip_out_raw, 0249).
  async function madeScreen() {
    const H = "שקילת תוצר";
    $("#v").innerHTML = head(H) + `<div class="empty">טוען…</div></div>`;
    let L;
    try { await me(); L = await rpc("pscan_wip_made", {p_store: STORE.id}); }
    catch (e) { const m = String(e && e.message || ""); $("#v").innerHTML = head(H) + `<p class="tag-err">${/pscan_wip_made|function|404/i.test(m) ? "המסך הזה עוד לא פעיל" : esc(m)}</p></div>`; return; }
    L = (L || []).filter(g => (g.raw_out || []).length);
    $("#v").innerHTML = head(H) + `<p class="mut">פלסטונים שנסרקו לעיבוד (הכשרה וכו'). כשמסיימים – שוקלים את מה שיצא. זה נכנס למלאי, וההפרש נרשם כפחת העיבוד.</p>` +
      (L.length ? L.map((g, i) => `<div class="pl-item"><h3>${esc(g.name || "")}${g.opt ? ` <small class="mut">· ${esc(g.opt)}</small>` : ""}</h3>
        <p class="mut">${esc(g.sup || "")} · נסרק ${dtTxt(g.at)} · ${esc(g.worker || "")} · <span class="num">${g.n}</span> ${g.n === 1 ? "פלסטון" : "פלסטונים"} · <span class="num">${qn(g.in_kg)}</span> ק"ג${g.status === "closed" ? " · <b>נסגר אוטומטית – עדיין אפשר לשקול</b>" : ""}</p>
        <p>יוצא: ${g.raw_out.map(x => `<b>${esc(x.name)}</b>${x.pct ? ` · צפוי בערך <span class="num">${qn(Math.round(g.in_kg * x.pct) / 100)}</span> ק"ג (<span class="num">${qn(x.pct)}</span>%)` : ""}`).join("<br>")}</p>
        <div class="pc-b"><button class="btn amber mob-big" data-mk="${i}">שקילת תוצר</button></div></div>`).join("")
      : `<div class="empty">אין עכשיו עיבוד שמחכה לשקילה</div>`) + `</div>`;
    $$("[data-mk]").forEach(b => b.onclick = () => madeSheet(L[+b.dataset.mk]));
  }
  function madeSheet(g) {
    const ref = newRef(), R = g.raw_out;
    let pick = R.length === 1 ? 0 : -1, sure = false;
    openSheet(`<h3>שקילת תוצר – ${esc(g.name || "")}</h3>
      <p class="mut">נכנס לעיבוד <b class="num">${qn(g.in_kg)}</b> ק"ג</p>
      ${R.length > 1 ? `<p class="mut">מה יצא</p>` : ""}<div class="sc-opts" id="mk-to">${R.map((x, j) => `<button data-r="${j}"><span>${esc(x.name)}${x.code ? ` <small class="num mut">(${esc(x.code)})</small>` : ""}</span></button>`).join("")}</div>
      <label>כמה ק"ג יצאו (שוקלים בסוף)<input id="mk-kg" inputmode="decimal" class="num" autocomplete="off"></label>
      <p id="mk-pct" class="mut"></p><button class="btn amber mob-big" id="mk-ok">שמירה</button>`);
    const show = () => {
      $$("[data-r]").forEach(z => z.classList.toggle("on", +z.dataset.r === pick));
      const kg = +String($("#mk-kg").value).replace(",", "."), x = pick >= 0 ? R[pick] : null;
      const pct = kg > 0 && g.in_kg > 0 ? Math.round(kg / g.in_kg * 1000) / 10 : null;
      $("#mk-pct").innerHTML = pct == null ? (x && x.pct ? `צפוי בערך ${qn(x.pct)}%` : "")
        : `יצא <b class="num">${qn(kg)}</b> מתוך <span class="num">${qn(g.in_kg)}</span> ק"ג – <b class="num">${qn(pct)}%</b>${x && x.pct ? ` (צפוי בערך ${qn(x.pct)}%)` : ""}`;
      sure = false; $("#mk-ok").textContent = "שמירה";
    };
    $$("[data-r]").forEach(c => c.onclick = () => { pick = +c.dataset.r; show(); });
    $("#mk-kg").oninput = show;
    show();
    $("#mk-ok").onclick = async () => {
      const kg = +String($("#mk-kg").value).replace(",", ".");
      if (pick < 0) return toast("לבחור מה יצא");
      if (!(kg > 0)) return toast("משקל לא תקין");
      const x = R[pick], pct = kg / g.in_kg * 100;
      // ניצולת חריגה (יותר מהנכנס, או רחוק מהצפוי) – לחיצה שנייה לאישור
      const odd = pct > 105 || (x.pct ? Math.abs(pct - x.pct) > 20 : pct < 40);
      if (odd && !sure) { sure = true; $("#mk-ok").textContent = `${Math.round(pct)}% – בטוח? לחץ שוב`; return; }
      const btn = $("#mk-ok"); btn.disabled = true;
      try { const r = await rpc("inv_wip_out_raw", {p_store: STORE.id, p_grp: g.grp, p_raw: x.id, p_kg: kg, p_note: null, p_ref: ref});
        closeSheet(); toast(`✓ נרשם: ${qn(kg)} ק"ג ${x.name}${r && r.yield_pct != null ? ` (${qn(r.yield_pct)}%)` : ""}`); madeScreen(); }
      catch (e) { btn.disabled = false; toast(e.message); }
    };
  }

  /* ===================== הקפאה בתפזורת → ממתין לאריזה בעמדת הקרטונים (0149s, אפי 18/12) =====================
     בוחרים מה מקפיאים (מוצר תפזורת קפוא של העמדה), מאיפה (קבוצה ב"בתהליך" – הישן קודם – או חומר גלם מהמלאי הטרי),
     משקל משוער, ומאשרים. יורד מהטרי / מ"בתהליך"; נכנס למלאי הקפוא רק כשנארז בקרטון בעמדה. */
  let BF = null;
  async function bulkFreezeScreen() {
    const H = "הקפאה בתפזורת";
    const m = await me();
    if (!has(m, ["scan", "run", "plan"])) { $("#v").innerHTML = head(H) + `<p class="mut">אין לך הרשאה למסך הזה.</p></div>`; return; }
    $("#v").innerHTML = head(H) + `<div class="empty">טוען…</div></div>`;
    let c;
    try { c = await rpc("pscan_bulk_freeze_cfg", {p_store: STORE.id}); }
    catch (e) { const s = String(e && e.message || ""); $("#v").innerHTML = head(H) + `<p class="tag-err">${/pscan_bulk_freeze|function|404/i.test(s) ? "המסך הזה עוד לא פעיל" : esc(s)}</p></div>`; return; }
    const keep = BF && BF.item != null ? BF.item : -1;
    BF = {c, item: keep < (c.items || []).length ? keep : -1, src: "wip", pick: -1, all: false, ref: newRef(), sure: false};
    bfDraw();
  }
  function bfDraw() {
    const c = BF.c, I = c.items || [], it = BF.item >= 0 ? I[BF.item] : null;
    const fam = it && it.fam;
    // מאיפה: קבוצות "בתהליך" (הישן קודם) או חומרי גלם טריים; אותה משפחה קודם
    const same = x => !fam || x.fam === fam;
    const G = (c.groups || []).filter(g => BF.all || same(g)), R = (c.raws || []).filter(r => BF.all || same(r));
    const list = BF.src === "wip" ? G : R;
    if (it && BF.pick < 0 && list.length) BF.pick = 0;            // ברירת מחדל: הוותיק ביותר
    const sel = BF.pick >= 0 ? list[BF.pick] : null;
    const avail = sel ? (BF.src === "wip" ? sel.left : sel.kg) : null;
    const hidden = (BF.src === "wip" ? (c.groups || []).length - G.length : (c.raws || []).length - R.length);
    $("#v").innerHTML = head("הקפאה בתפזורת") + `
      <p class="mut">מה שמקפיאים יורד מהטרי ועובר ל<b>ממתין לאריזה</b> בעמדת הקרטונים. הוא נכנס למלאי הקפוא רק כשנארז בקרטון.</p>
      <h3>1. מה מקפיאים</h3>
      <div class="sc-opts" id="bf-items">${I.length ? I.map((x, i) => `<button data-bi="${i}" class="${i === BF.item ? "on" : ""}"><span><b>${esc(x.name)}</b> <small class="num mut">(${x.plu})</small>${x.wait_kg > 0 ? `<br><small class="mut">ממתין לאריזה: <span class="num">${qn(x.wait_kg)}</span> ק"ג</small>` : ""}</span></button>`).join("")
        : `<p class="mut">אין מוצרי תפזורת קפואים בעמדת הקרטונים</p>`}</div>
      ${it ? `<h3>2. מאיפה</h3>
      <div class="bf-tabs"><button data-bs="wip" class="${BF.src === "wip" ? "on" : ""}">מבתהליך</button><button data-bs="raw" class="${BF.src === "raw" ? "on" : ""}">מהמלאי הטרי</button></div>
      <div class="sc-opts" id="bf-src">${list.length ? list.map((x, i) => BF.src === "wip"
          ? `<button data-bp="${i}" class="${i === BF.pick ? "on" : ""}"><span><b>${esc(x.raw || x.name || "")}</b>${i === 0 ? ` <small class="bf-old">הכי ישן</small>` : ""}<br><small class="mut">${esc(x.sup || "")} · נסרק ${dtTxt(x.at)} · ${esc(x.worker || "")} · נשארו בערך <span class="num">${qn(x.left)}</span> ק"ג</small></span></button>`
          : `<button data-bp="${i}" class="${i === BF.pick ? "on" : ""}"><span><b>${esc(x.name)}</b>${x.code ? ` <small class="num mut">(${esc(x.code)})</small>` : ""}<br><small class="mut">במלאי <span class="num">${qn(x.kg)}</span> ק"ג</small></span></button>`).join("")
        : `<p class="mut">${BF.src === "wip" ? "אין עכשיו" + (fam ? " " + esc(fam) : "") + " בתהליך" : "אין במלאי הטרי" + (fam ? " " + esc(fam) : "")}</p>`}</div>
      ${hidden > 0 || BF.all ? `<p><a class="link" href="#" id="bf-all">${BF.all ? "רק " + esc(fam || "") : `להציג הכול (עוד ${hidden})`}</a></p>` : ""}
      <h3>3. כמה ק"ג (בערך)</h3>
      <label><input id="bf-kg" inputmode="decimal" class="num mob-big" autocomplete="off" value="${esc(BF.kg || "")}"></label>
      <p id="bf-msg" class="mut"></p>
      <button class="btn amber mob-big" id="bf-ok">${BF.sure ? "בטוח? לחץ שוב לאישור" : "לאשר – לממתין לאריזה"}</button>` : ""}</div>`;
    $$("[data-bi]").forEach(b => b.onclick = () => { BF.item = +b.dataset.bi; BF.pick = -1; BF.all = false; BF.sure = false; bfDraw(); });
    $$("[data-bs]").forEach(b => b.onclick = () => { if (BF.src !== b.dataset.bs) { BF.src = b.dataset.bs; BF.pick = -1; BF.sure = false; bfDraw(); } });
    $$("[data-bp]").forEach(b => b.onclick = () => { BF.pick = +b.dataset.bp; BF.sure = false; bfDraw(); });
    if ($("#bf-all")) $("#bf-all").onclick = e => { e.preventDefault(); BF.all = !BF.all; BF.pick = -1; bfDraw(); };
    if (!$("#bf-ok")) return;
    const kgOf = () => +String($("#bf-kg").value).replace(/[‎‏\s]/g, "").replace(",", ".");
    const msg = () => { const kg = kgOf(); BF.kg = $("#bf-kg").value;
      $("#bf-msg").innerHTML = kg > 0 && avail != null && kg > avail + 0.05
        ? `<span class="tag-err">${BF.src === "wip" ? "בתהליך נשארו" : "במלאי יש"} רק בערך <span class="num">${qn(avail)}</span> ק"ג – אם המשקל נכון, לאשר בלחיצה שנייה</span>` : ""; };
    $("#bf-kg").oninput = () => { if (BF.sure) { BF.sure = false; $("#bf-ok").textContent = "לאשר – לממתין לאריזה"; } msg(); };
    msg();
    $("#bf-ok").onclick = async () => {
      const kg = kgOf();
      if (!sel) return toast("לבחור מאיפה");
      if (!(kg > 0) || kg > 2000) return toast("משקל לא תקין");
      if (avail != null && kg > avail + 0.05 && !BF.sure) { BF.sure = true; $("#bf-ok").textContent = "בטוח? לחץ שוב לאישור"; return; }
      const btn = $("#bf-ok"); btn.disabled = true;
      try {
        const r = await rpc("pscan_bulk_freeze", {p_store: STORE.id, p_plu: it.plu, p_kg: kg,
          p_grp: BF.src === "wip" ? sel.grp : null, p_raw: BF.src === "raw" ? sel.id : null, p_note: null, p_ref: BF.ref});
        toast(`✓ ${qn(kg)} ק"ג ${it.name} – ממתין לאריזה בעמדה${r && r.wait ? ` (סה"כ ${qn(r.wait.kg)} ק"ג)` : ""}`);
        BF.kg = ""; bulkFreezeScreen();
      } catch (e) { btn.disabled = false; toast(e.message); }
    };
  }

  /* ===================== ייצור לפי רכיב מוביל (0149q, אפי 17/12) =====================
     בוחרים מוצר ורכיב מוביל, מזינים כמה ק"ג יש ממנו → שאר הרכיבים לפי היחס במתכון (= אחוז המנה בלי חישוב).
     לכל רכיב: מאיפה לקחת (מה שבמחסן – התוקף הקרוב / הישן קודם). בסיום: נרשם לעקיבות, ומה שנלקח מהמחסן יורד מהמלאי.
     רכיב שכבר נסרק בסריקת עופות – מסמנים "כבר נסרק" ואז הוא לא יורד שוב. המוצר נכנס למלאי ממדבקות מכונת האריזה, כמו היום. */
  let LD = null;
  const ldNum = v => { const x = +String(v == null ? "" : v).replace(/[‎‏\s]/g, "").replace(",", "."); return isFinite(x) ? x : NaN; };
  const r3 = x => Math.round(x * 1000) / 1000;
  async function leadScreen(fam) {
    const H = "ייצור לפי רכיב מוביל";
    const m = await me();
    if (!has(m, ["scan", "run", "plan"])) { $("#v").innerHTML = head(H) + `<p class="mut">אין לך הרשאה למסך הזה.</p></div>`; return; }
    $("#v").innerHTML = head(H) + `<div class="empty">טוען…</div></div>`;
    let P;
    try { P = await cached("lead_products", "prod_lead_products", {p_store: STORE.id}, d => { P = d; }); }
    catch (e) { const s = String(e && e.message || ""); $("#v").innerHTML = head(H) + `<p class="tag-err">${/prod_lead|function|404/i.test(s) ? "המסך הזה עוד לא פעיל" : esc(s)}</p></div>`; return; }
    const prod = fam && (P.products || []).find(x => x.family_id === fam);
    if (!prod) return leadPick(P);
    const parts = prod.parts || [];
    if (!parts.length) { $("#v").innerHTML = head(H, "#production:lead") + `<p class="mut">אין רכיבים במשקל במתכון של ${esc(prod.name)}.</p></div>`; return; }
    const loc = lsGet("lead_" + fam, null);
    const def = [(P.leads || {})[fam], loc && loc.lead].find(id => id && parts.some(p => p.id === id))
      || parts.reduce((a, p) => (p.q < a.q ? p : a), parts[0]).id;
    LD = {P, prod, parts, lead: def, kg: "", taken: {}, pick: {}, scanned: {}, src: null, out: "", setDef: false, ref: newRef(), busy: false};
    leadDraw();
    const raws = [...new Set(parts.map(p => p.raw_id).filter(Boolean))];
    if (raws.length) rpc("prod_lead_sources", {p_store: STORE.id, p_raw: raws}).then(s => {
      if (!LD || LD.prod !== prod) return;
      LD.src = s || {};
      parts.forEach(p => { const x = p.raw_id && LD.src[p.raw_id]; if (x && !(x.bal > 0) && LD.scanned[p.id] == null) LD.scanned[p.id] = true; });
      leadDraw();
    }).catch(() => { if (LD && LD.prod === prod) { LD.src = {}; LD.srcErr = true; leadDraw(); } });
  }
  function leadPick(P) {
    const H = "ייצור לפי רכיב מוביל";
    const all = (P.products || []).filter(p => (p.parts || []).length > 1);
    const draw = q => {
      const w = String(q || "").trim(), list = all.filter(p => !w || p.name.includes(w) || String(p.plu || "") === w)
        .sort((a, b) => (a.spices - b.spices) || a.name.localeCompare(b.name, "he"));
      $("#ld-list").innerHTML = list.length ? list.slice(0, 60).map(p => `<a class="ld-prod" href="#production:lead=${p.family_id}"><b>${esc(p.name)}</b>${p.plu ? ` <span class="num mut">${p.plu}</span>` : ""}
        <small>${p.parts.map(x => esc(x.name)).join(" · ")}${p.spices ? " · תבלינים" : ""}</small></a>`).join("") : `<div class="empty">לא נמצא מוצר</div>`;
    };
    $("#v").innerHTML = head(H) + `<p class="mut">יש לך כמות מרכיב אחד (למשל לבבות שהוכשרו)? בוחרים את המוצר, מזינים כמה ק"ג יש – והמסך מחשב כמה לקחת מכל השאר ומאיפה.</p>
      <input id="ld-q" class="ld-q" placeholder="חיפוש מוצר – שם או קוד" autocomplete="off">
      <div id="ld-list"></div>
      <h3 class="pf-h">הוכן היום</h3><div id="ld-day"><div class="empty">טוען…</div></div></div>`;
    $("#ld-q").oninput = e => draw(e.target.value);
    draw("");
    leadDay();
  }
  async function leadDay() {
    const el = $("#ld-day"); if (!el) return;
    let r; try { r = await rpc("prod_lead_day", {p_store: STORE.id, p_date: null}); } catch (e) { el.innerHTML = `<p class="mut">${esc(e.message)}</p>`; return; }
    const runs = r.runs || [];
    el.innerHTML = runs.length ? runs.map((x, i) => `<div class="pl-item${x.status === "cancelled" ? " ld-x" : ""}"><h3>${esc(x.name)}${x.plu ? ` <small class="num mut">${x.plu}</small>` : ""}${x.status === "cancelled" ? ` <small class="tag-err">בוטל</small>` : ""}</h3>
        <p class="mut">${dtTxt(x.at)} · ${esc(x.worker || "")} · לפי ${esc(x.lead || "")} <span class="num">${qn(x.lead_kg)}</span> ק"ג · סה"כ <span class="num">${qn(x.total_kg)}</span> ק"ג${x.out_kg ? ` · יצא <span class="num">${qn(x.out_kg)}</span> ק"ג` : ""}</p>
        <p class="ld-tk">${(x.taken || []).map(t => `${esc(t.name)} <b class="num">${qn(t.kg)}</b>${t.scanned ? " (נסרק)" : t.src ? ` · ${esc(srcTxt(t.src))}` : ""}`).join("<br>")}</p>
        ${x.status !== "cancelled" && x.mine ? `<div class="pc-b"><button class="btn ghost" data-lx="${i}">ביטול הרישום</button></div>` : ""}</div>`).join("")
      : `<div class="empty">עוד לא נרשם היום</div>`;
    $$("[data-lx]").forEach(b => b.onclick = async () => {
      if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "בטוח? המלאי יחזור – לחץ שוב"; return; }
      try { await rpc("prod_lead_cancel", {p_store: STORE.id, p_id: runs[+b.dataset.lx].id}); toast("✓ בוטל – המלאי חזר"); leadDay(); } catch (e) { toast(e.message); }
    });
  }
  const dTxt = s => { if (!s) return ""; const d = new Date(String(s).length === 10 ? s + "T12:00:00" : s), z = n => String(n).padStart(2, "0"); return `${z(d.getDate())}/${z(d.getMonth() + 1)}`; };
  function srcTxt(s) {
    return [s.src === "made" ? `הוכשר ${dTxt(s.got)}` : `התקבל ${dTxt(s.got)}`, s.sup, s.exp ? `תוקף ${dTxt(s.exp)}` : "", s.lot ? `מנה ${s.lot}` : ""].filter(Boolean).join(" · ");
  }
  function leadCalc() {
    const lp = LD.parts.find(p => p.id === LD.lead), k = ldNum(LD.kg), f = lp && k > 0 ? k / lp.q : 0;
    return {lp, f, pct: Math.round(f * 1000) / 10, total: r3((LD.prod.full_kg || 0) * f), need: p => r3(p.q * f)};
  }
  function leadDraw() {
    const {prod, parts} = LD, C = leadCalc();
    const H = "ייצור לפי רכיב מוביל";
    let h = `<div class="ld"><h3 class="ld-name">${esc(prod.name)}${prod.plu ? ` <small class="num mut">${prod.plu}</small>` : ""}</h3>
      <p class="mut">גרסה <span class="num">${prod.version || ""}</span> · מנה מלאה <span class="num">${qn(prod.full_kg)}</span> ק"ג: ${parts.map(p => `${esc(p.name)} <span class="num">${qn(p.q)}</span>`).join(" · ")}</p>
      <p class="ld-lbl">הרכיב המוביל – ממה יש כמות קבועה</p>
      <div class="sc-opts ld-leads">${parts.map(p => `<button data-ll="${esc(p.id)}" class="${p.id === LD.lead ? "on" : ""}"><span>${esc(p.name)}</span></button>`).join("")}</div>
      <label class="ld-kgl">כמה ק"ג ${esc(C.lp ? C.lp.name : "")} יש?<input id="ld-kg" inputmode="decimal" class="num ld-kg" autocomplete="off" value="${esc(LD.kg)}"></label>
      ${LD.P.can_default ? `<label class="ld-chk"><input type="checkbox" id="ld-def" ${LD.setDef ? "checked" : ""}> לקבוע את ${esc(C.lp ? C.lp.name : "")} כרכיב המוביל של ${esc(prod.name)}</label>` : ""}
      <div id="ld-calc">${leadCalcHtml(C)}</div></div>`;
    $("#v").innerHTML = head(H, "#production:lead") + h + `</div>`;
    qDraw();
    $$("[data-ll]").forEach(b => b.onclick = () => { LD.lead = b.dataset.ll; LD.taken = {}; leadDraw(); });
    $("#ld-kg").oninput = e => { LD.kg = e.target.value; LD.taken = {}; $("#ld-calc").innerHTML = leadCalcHtml(leadCalc()); leadBind(); };
    const df = $("#ld-def"); if (df) df.onchange = () => { LD.setDef = df.checked; };
    leadBind();
  }
  function leadCalcHtml(C) {
    if (!(C.f > 0)) return `<div class="empty">מזינים כמה ק"ג יש מהרכיב המוביל – ואז רואים כמה לקחת מכל השאר</div>`;
    const S = LD.src;
    let h = `<div class="bt-pct"><span>סה"כ תערובת <b class="num">${qn(C.total)} ק"ג</b></span><span>אחוז המנה <b class="num">${qn(C.pct)}%</b></span></div>`;
    h += LD.parts.map(p => {
      const need = C.need(p), x = p.raw_id && S ? S[p.raw_id] : null, lots = x ? x.lots || [] : [];
      const pk = LD.pick[p.id] != null ? LD.pick[p.id] : 0, sc = !!LD.scanned[p.id];
      const val = LD.taken[p.id] != null ? LD.taken[p.id] : qn(need);
      let src = "";
      if (!p.raw_id) src = `<p class="mut">הרכיב לא מקושר לחומר גלם – לא יורד מהמלאי (נרשם לעקיבות)</p>`;
      else if (!S) src = `<p class="mut">בודק מה יש במחסן…</p>`;
      else if (LD.srcErr) src = `<p class="mut">אין חיבור – לא רואים עכשיו מה במחסן</p>`;
      else if (!lots.length) src = `<p class="ld-none">לפי המערכת אין ${esc(p.raw || p.name)} במחסן${x && x.bal < 0 ? " (נסרק כבר לעבודה)" : ""}</p>`;
      else src = `<p class="ld-lbl">מאיפה לקחת${x && x.bal != null ? ` · במחסן <span class="num">${qn(x.bal)}</span> ק"ג` : ""}</p>
        <div class="ld-lots">${lots.slice(0, 4).map((l, j) => `<button data-lp="${esc(p.id)}" data-j="${j}" class="${j === pk && !sc ? "on" : ""}"><b>${j === 0 ? "קודם את זה · " : ""}${esc(srcTxt(l))}</b><small>נשאר בערך <span class="num">${qn(l.kg)}</span> ק"ג${l.doc ? ` · ${esc(l.doc)}` : ""}</small></button>`).join("")}</div>`;
      return `<div class="pl-item ld-part${p.id === LD.lead ? " ld-lead" : ""}"><h3>${esc(p.name)}${p.id === LD.lead ? ` <small class="mut">(מוביל)</small>` : ""} <span class="ld-need num">${qn(need)} ק"ג</span></h3>
        ${src}
        <div class="ld-row"><label>לקחתי (ק"ג)<input data-tk="${esc(p.id)}" inputmode="decimal" class="num" value="${esc(val)}"></label>
          ${p.raw_id ? `<label class="ld-chk"><input type="checkbox" data-sc="${esc(p.id)}" ${sc ? "checked" : ""}> כבר נסרק בסריקת עופות (לא להוריד שוב מהמלאי)</label>` : ""}</div></div>`;
    }).join("");
    h += `<label class="ld-kgl">משקל התערובת בסוף (לא חובה)<input id="ld-out" inputmode="decimal" class="num" value="${esc(LD.out)}"></label>
      <button class="btn amber mob-big" id="ld-save">סיום – לרשום ולהוריד מהמלאי</button>
      <p class="mut">המוצר עצמו נכנס למלאי כמו היום – ממדבקות מכונת האריזה.</p>`;
    return h;
  }
  function leadBind() {
    $$("[data-lp]").forEach(b => b.onclick = () => { LD.pick[b.dataset.lp] = +b.dataset.j; LD.scanned[b.dataset.lp] = false; $("#ld-calc").innerHTML = leadCalcHtml(leadCalc()); leadBind(); });
    $$("[data-tk]").forEach(i => i.oninput = () => { LD.taken[i.dataset.tk] = i.value; });
    $$("[data-sc]").forEach(i => i.onchange = () => { LD.scanned[i.dataset.sc] = i.checked; $("#ld-calc").innerHTML = leadCalcHtml(leadCalc()); leadBind(); });
    const o = $("#ld-out"); if (o) o.oninput = () => { LD.out = o.value; };
    const s = $("#ld-save"); if (s) s.onclick = leadSave;
  }
  async function leadSave() {
    if (LD.busy) return;
    const C = leadCalc(); if (!(C.f > 0)) return toast("להזין כמה ק\"ג יש מהרכיב המוביל");
    const taken = [];
    for (const p of LD.parts) {
      const raw = LD.taken[p.id] != null ? LD.taken[p.id] : C.need(p), v = String(raw).trim() === "" ? 0 : ldNum(raw);
      if (!(v >= 0) || v > 2000) return toast(`משקל לא תקין ב${p.name}`);
      if (!v) continue;
      const lots = p.raw_id && LD.src && LD.src[p.raw_id] ? LD.src[p.raw_id].lots || [] : [];
      const l = !LD.scanned[p.id] && lots.length ? lots[LD.pick[p.id] || 0] : null;
      taken.push({id: p.id, kg: v, scanned: !!LD.scanned[p.id], src: l ? {key: l.key, got: l.got, exp: l.exp, lot: l.lot, sup: l.sup, src: l.src} : null});
    }
    if (!taken.length) return toast("לא נרשם אף רכיב");
    const out = String(LD.out).trim() === "" ? null : ldNum(LD.out);
    if (out != null && !(out > 0)) return toast("משקל התערובת לא תקין");
    const args = {p_store: STORE.id, p: {client_id: LD.ref, family_id: LD.prod.family_id, lead_id: LD.lead, lead_kg: ldNum(LD.kg), out_kg: out, set_default: LD.setDef, taken}};
    lsSet("lead_" + LD.prod.family_id, {lead: LD.lead});
    LD.busy = true; const b = $("#ld-save"); if (b) b.disabled = true;
    try { await rpc("prod_lead_save", args); toast(`✓ נרשם: ${LD.prod.name} ${qn(C.total)} ק"ג`); }
    catch (e) {
      if (/Failed to fetch|NetworkError|network/i.test(e.message)) { bg("prod_lead_save", args, `ייצור לפי רכיב מוביל – ${LD.prod.name}`); toast("נשמר בטלפון – יישלח כשיהיה חיבור"); }
      else { LD.busy = false; if (b) b.disabled = false; return toast(e.message); }
    }
    LD = null; localStorage.removeItem(LSK("c_lead_products")); location.hash = "#production:lead";
  }

  async function seasScreen() {
    $("#v").innerHTML = head("תיבול") + `<div class="empty">טוען…</div></div>`;
    let L; try { L = await rpc("pscan_seas_list", {p_store: STORE.id}); } catch (e) { $("#v").innerHTML = head("תיבול") + `<p class="tag-err">${esc(e.message)}</p></div>`; return; }
    $("#v").innerHTML = head("תיבול") + (L.length ? L.map((x, i) => `<div class="pl-item"><h3>${esc(x.product)} <small class="num mut">(${x.plu})</small></h3>
        <p class="mut">${x.pallets.map(p => `${esc(p.name || "")} ${p.sup ? "· " + esc(p.sup) : ""} · <span class="num">${qn(p.kg || 0)}</span> ק"ג · ${esc(p.by || "")}`).join("<br>")}</p>
        <p><b class="num">${qn(x.kg || 0)}</b> ק"ג ברוטו${x.recipe ? "" : ` · <span class="tag-err">אין מתכון תבלינים</span>`}</p>
        <div class="pc-b"><button class="btn amber mob-big" data-go="${i}" ${x.recipe ? "" : "disabled"}>לתבל</button>${x.can_cancel ? `<button class="btn ghost mob-big" data-cx="${i}">ביטול</button>` : ""}</div></div>`).join("")
      : `<div class="empty">אין משימות תיבול פתוחות</div>`) + `</div>`;
    $$("[data-cx]").forEach(b => b.onclick = async () => { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "בטוח?"; return; }
      try { await rpc("pscan_seas_cancel", {p_store: STORE.id, p_id: L[+b.dataset.cx].id}); seasScreen(); } catch (e) { toast(e.message); } });
    $$("[data-go]").forEach(b => b.onclick = () => seasSheet(L[+b.dataset.go]));
  }
  function seasSheet(x) {
    const R = x.recipe, chk = {};
    const draw = () => {
      const kg = +String(($("#se-kg") || {}).value || "").replace(",", ".") || 0;
      const fq = q => q * kg >= 1 ? `${qn(Math.round(q * kg * 1000) / 1000)} ק"ג` : `${Math.round(q * kg * 1000)} גרם`;
      $("#se-list").innerHTML = kg > 0 ? R.spices.map((s, i) => `<button class="bt-row ${chk[i] ? "on" : ""}" data-s="${i}"><span class="bt-box">${chk[i] ? "✓" : ""}</span><span class="bt-n"><b>${esc(s.name)}</b></span><span class="bt-q num">${fq(s.per_kg)}</span></button>`).join("") +
        (R.liquids || []).map(s => `<p class="mut">${esc(s.name)} – ${fq(s.per_kg)}</p>`).join("") : `<p class="mut">הקלד קודם את המשקל נטו</p>`;
      $$("#se-list [data-s]").forEach(b => b.onclick = () => { chk[b.dataset.s] = !chk[b.dataset.s]; draw(); });
    };
    // אפי 08/12: השדה ממולא במשקל מהמשימה (ברוטו) – משנים רק אם יצא נטו אחר; הרשימה מוצגת מיד
    const gross = +x.kg > 0 ? Math.round(+x.kg * 1000) / 1000 : null;
    openSheet(`<h3>${esc(x.product)}</h3><label><span>${gross ? `נשקל <span class="num">${qn(gross)}</span> ק"ג ברוטו – כמה יצא נטו?` : "שקול את הבשר נטו (אחרי פירוק/ניקוי) והקלד:"}</span><input id="se-kg" inputmode="decimal" class="num" value="${gross || ""}"></label><div id="se-list"></div>
      <button class="btn amber mob-big" id="se-ok">סיימתי לתבל</button>`);
    $("#se-kg").oninput = draw; draw();
    $("#se-ok").onclick = async () => {
      const kg = +String($("#se-kg").value).replace(",", ".");
      if (!(kg > 0 && kg < 1000)) return toast("משקל לא תקין");
      if (R.spices.some((s, i) => !chk[i])) return toast("לסמן את כל התבלינים");
      const used = R.spices.map(s => ({id: s.id, name: s.name, raw_material_id: s.raw_material_id, q: Math.round(s.per_kg * kg * 1000) / 1000}));
      try { await rpc("pscan_seas_done", {p_store: STORE.id, p_id: x.id, p_kg: kg, p_spices: used});
        // אישור שנשאר על המסך עד "סגור" – מה ירד מהמלאי (ההודעה הקצרה נעלמה מהר, 07/12)
        const gr = q => q < 1 ? `${Math.round(q * 1000)} גרם` : `${qn(q)} ק"ג`;
        openSheet(`<h3>✓ התיבול נרשם</h3><p>${esc(x.product)} · <span class="num">${qn(kg)}</span> ק"ג</p>
          <p class="mut">ירד מהמלאי:</p><p>${used.map(s => `${esc(s.name)} – <b class="num">${gr(s.q)}</b>${s.raw_material_id ? "" : ` <span class="tag-err">(לא מקושר לחומר גלם – לא ירד)</span>`}`).join("<br>")}</p>
          <button class="btn amber mob-big" id="sd-ok">סגור</button>`);
        $("#sd-ok").onclick = () => { closeSheet(); seasScreen(); }; } catch (e) { toast(e.message); }
    };
  }

  /* =============================== מדבקות לזיהוי (מנהל) =============================== */
  async function idScreen() {
    const m = await me();
    if (!m.boss) { location.hash = "#production"; return; }
    $("#v").innerHTML = head("מדבקות לזיהוי") + `<div class="empty">טוען…</div></div>`;
    let L, rc = 0; try {
      const [l, chk, pc] = await Promise.all([rpc("pscan_pending", {p_store: STORE.id}),
        rpc("receiving_day_check", {p_store_id: STORE.id}).catch(() => null), rpc("receiving_pending_cartons", {p_store_id: STORE.id}).catch(() => 0), scanCfg()]);
      L = l; rc = ((chk && +chk.pending_labels) || 0) + (+pc || 0);
    } catch (e) { $("#v").innerHTML = head("מדבקות לזיהוי") + `<p class="tag-err">${esc(e.message)}</p></div>`; return; }
    // מסך אחד עם "מדבקות לאישור" של הקבלה (#receiving:labels) – פס לשוניות זהה בשני המסכים
    const tabs = `<div class="seg id-tabs"><button data-go="#receiving:labels">מהקבלה${rc ? ` <span class="num">(${rc})</span>` : ""}</button><button class="on">מהייצור${L.length ? ` <span class="num">(${L.length})</span>` : ""}</button></div>`;
    $("#v").innerHTML = head("מדבקות לזיהוי") + tabs + (L.length ? L.map((x, i) => `<div class="pl-item"><h3>${x.src === "o" ? "הוצאת בשר · " + esc(x.material || "") : "סריקה"} · ${esc(x.worker || "")}</h3>
        <p class="mut">${new Date(x.at).toLocaleString("he-IL")} · ${esc(x.sup || "")}${x.note ? " · " + esc(x.note) : ""}</p><p class="num sc-codes">${esc((x.codes || []).filter(Boolean).join(" | "))}</p>
        <div class="id-ph" data-ph="${i}"></div><div class="pc-b"><button class="btn amber" data-id="${i}">זיהוי</button><button class="btn ghost" data-ign="${i}">מחיקה – לא להתייחס</button></div></div>`).join("")
      : `<div class="empty">אין מדבקות שממתינות לזיהוי ✓</div>`) + `</div>`;
    L.forEach(async (x, i) => { const el = $(`[data-ph="${i}"]`); for (const p of [x.photo, x.label_img].filter(Boolean)) { const u = await photoUrl(p); if (u && el) el.insertAdjacentHTML("beforeend", `<img src="${u}" alt="" class="sc-thumb">`); } });
    $$("[data-ign]").forEach(b => b.onclick = async () => { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "בטוח? לחץ שוב"; return; }
      const x = L[+b.dataset.ign]; try { await rpc("pscan_dismiss", {p_store: STORE.id, p_src: x.src, p_id: x.id}); idScreen(); } catch (e) { toast(e.message); } });
    $$("[data-id]").forEach(b => b.onclick = () => idSheet(L[+b.dataset.id]));
    $$(".id-tabs [data-go]").forEach(b => b.onclick = () => { location.hash = b.dataset.go; });
  }
  function idSheet(x) {
    const raw = (x.codes || []).map(PX.digits).sort((a, b) => b.length - a.length)[0] || "";
    const st = {prod: null};
    openSheet(`<h3>זיהוי מדבקה</h3><p class="num sc-codes">${esc(raw)}</p>
      <input type="search" id="id-q" placeholder="מוצר מהרשימה (שם/קוד)" autocomplete="off"><div class="sc-res" id="id-res"></div><p id="id-sel" class="mut"></p>
      <details><summary>מוצר חדש</summary><div class="sc-2"><label>קוד בברקוד<input id="id-code" class="num"></label><label>שם<input id="id-name"></label></div>
        <div class="sc-2"><label>ספק<input id="id-sup" value="${esc(x.sup || "")}"></label><label>סוג<select id="id-type"><option></option><option>עוף</option><option>הודו</option><option>בקר</option><option>טלה</option></select></label></div></details>
      <div class="sc-2"><label>משקל (ק"ג)<input id="id-kg" inputmode="decimal" class="num" value="${x.kg || ""}"></label><label>תאריך שחיטה / ייצור<input id="id-sl" placeholder="30.11.26" class="num"></label></div>
      <label class="sc-chk"><input type="checkbox" id="id-learn" checked> ללמוד את מבנה המדבקה – בפעם הבאה היא תיקלט לבד</label>
      <button class="btn amber mob-big" id="id-ok">שמירה</button>`);
    const list = C().products;
    combo($("#id-q"), $("#id-res"), q => list.filter(p => (p.name + " " + p.sup + " " + p.code).includes(q)).slice(0, 8).map(p => ({label: p.name, sub: `${p.sup || ""} · ${p.code}`, data: p})),
      p => { st.prod = p; $("#id-sel").innerHTML = `✓ <b>${esc(p.name)}</b> · ${esc(p.code)}`; });
    $("#id-ok").onclick = async () => {
      const code = st.prod ? st.prod.code : $("#id-code").value.trim(), kg = +String($("#id-kg").value).replace(",", ".") || null;
      const slr = $("#id-sl").value.replace(/\D/g, ""), sl = slr ? PX.byFmt(slr, slr.length === 8 ? "ddmmyyyy" : "ddmmyy") : null;
      if (!code) return toast("לבחור מוצר או להקליד קוד");
      if (x.src === "o" && !kg) return toast("חסר משקל");
      let rule = null;
      if ($("#id-learn").checked && raw && typeof RCV !== "undefined" && RCV.learnRule) {
        rule = RCV.learnRule(raw, [code], kg, sl, null, null);
        if (rule) { rule.itemCode = code; if (rule.prodPos != null && !rule.dates) { rule.dates = [{pos: rule.prodPos, len: rule.prodLen, fmt: rule.prodLen === 8 ? "ddmmyyyy" : "ddmmyy", role: "slaughter"}]; delete rule.prodPos; delete rule.prodLen; } }
      }
      try {
        await rpc("pscan_identify", {p_store: STORE.id, p_src: x.src, p_id: x.id, p: {code, name: st.prod ? st.prod.name : $("#id-name").value.trim(), sup: st.prod ? st.prod.sup : $("#id-sup").value.trim(),
          ptype: st.prod ? st.prod.type : $("#id-type").value, kg, slaughter: sl, rule}});
        localStorage.removeItem(`sa_pl_pscan_cfg_${STORE.id}`); SC.cfg = null; ME = null;
        closeSheet(); toast(rule ? "✓ זוהה – המבנה נלמד" : "✓ זוהה"); idScreen();
      } catch (e) { toast(e.message); }
    };
  }

  /* =============================== מוצרי הסריקה (מנהל): מה עושים עם כל מוצר =============================== */
  async function setupScreen() {
    const m = await me();
    if (!m.boss) { location.hash = "#production"; return; }
    SC.cfg = null; localStorage.removeItem(`sa_pl_pscan_cfg_${STORE.id}`);
    try { await scanCfg(); } catch (e) { $("#v").innerHTML = head("מוצרי הסריקה") + `<p class="tag-err">${esc(e.message)}</p></div>`; return; }
    const P = SC.cfg.products || [];
    $("#v").innerHTML = head("מוצרי הסריקה") + `<p class="mut">הקוד = הקוד של המוצר בברקוד של הספק. לכל מוצר – מה אפשר לעשות איתו ומה יוצא (PLU בסוגריים).</p>
      <input type="search" id="su-q" placeholder="חיפוש" autocomplete="off"><button class="btn ghost" id="su-new">+ מוצר חדש</button><div id="su-l" class="mob-list"></div>
      <h3 class="pf-h">התראה "עדיין לא מוצג בחנות"</h3>
      <p class="mut">לכל משפחה: האם להתריע כשסחורה שהתקבלה עוד לא נפרסה ונארזה במגשים. משפחה שהולכת לפירוק ולא לתצוגה – לכבות.</p>
      <div id="su-fam" class="su-fam"><p class="mut">טוען…</p></div></div>`;
    famDraw();
    const draw = () => { const q = $("#su-q").value.trim();
      $("#su-l").innerHTML = P.filter(p => !q || (p.name + p.sup + p.code).includes(q)).map(p => `<button class="mcard" data-c="${esc(p.code)}"><b>${esc(p.name)}</b><span class="mut">${esc(p.sup || "")} · <span class="num">${esc(p.code)}</span> · ${(p.opts || []).length} אפשרויות${p.days ? ` · ${p.days} ימים` : ""}</span></button>`).join("");
      $$("#su-l [data-c]").forEach(b => b.onclick = () => editProd(P.find(p => p.code === b.dataset.c))); };
    $("#su-q").oninput = draw; draw();
    $("#su-new").onclick = () => editProd(null);
  }
  /* 0149b: מתג לכל משפחה – התראת "עדיין לא מוצג בחנות" (אפי 07/12: ירכיים/פרגיות הולכות לפירוק) */
  async function famDraw() {
    const box = $("#su-fam"); if (!box) return;
    let F; try { F = await rpc("pscan_families_get", {p_store: STORE.id}); } catch (e) { box.innerHTML = `<p class="tag-err">${esc(e.message)}</p>`; return; }
    if (!$("#su-fam")) return;
    box.innerHTML = F.length ? F.map((f, i) => `<label class="su-fr"><input type="checkbox" data-f="${i}" ${f.alert ? "checked" : ""}><b>${esc(f.name)}</b><small class="mut">${f.alert ? "מתריע" : "בלי התראה (פירוק)"}</small></label>`).join("")
      : `<p class="mut">עוד לא הוגדרו משפחות</p>`;
    $$("#su-fam [data-f]").forEach(c => c.onchange = async () => {
      const f = F[+c.dataset.f], on = c.checked; c.disabled = true;
      try { await rpc("pscan_family_alert", {p_store: STORE.id, p_name: f.name, p_on: on}); f.alert = on;
        c.parentElement.querySelector("small").textContent = on ? "מתריע" : "בלי התראה (פירוק)"; toast(`${f.name}: ${on ? "עם התראה" : "בלי התראה"}`); }
      catch (e) { c.checked = !on; toast(e.message); }
      c.disabled = false;
    });
  }
  function editProd(p) {
    openSheet(`<h3>${p ? esc(p.name) : "מוצר חדש"}</h3>
      <div class="sc-2"><label>ספק<input id="ep-sup" value="${esc(p ? p.sup || "" : "")}"></label><label>קוד בברקוד<input id="ep-code" class="num" value="${esc(p ? p.code : "")}" ${p ? "readonly" : ""}></label></div>
      <label>שם<input id="ep-name" value="${esc(p ? p.name : "")}"></label>
      <div class="sc-2"><label>סוג<input id="ep-type" value="${esc(p ? p.type || "" : "")}" placeholder="עוף / הודו"></label><label>ימי תוקף משחיטה<input id="ep-days" inputmode="numeric" class="num" value="${p && p.days != null ? p.days : ""}"></label></div>
      <label>אפשרויות עיבוד – שורה לכל אפשרות: <span class="num">[סכין] שם: תוצר (PLU), תוצר (PLU)</span><br><small class="mut">תוצר שהוא חומר גלם (הכשרה וכו') – עם קוד חומר הגלם: <span class="num">לבבות הודו מוכשר (rm:179)</span>. שוקלים אותו ב"שקילת תוצר".</small><textarea id="ep-opts" rows="8" dir="rtl">${esc(PX.optsText(p ? p.opts : []))}</textarea></label>
      <p class="mut">אייקונים: [מגש] [סכין] [שיפוד] [תבלין] [חנות]. תוצר עם PLU של מוצר מתובל (שיש לו מתכון עם תבלינים) פותח משימת תיבול.</p>
      <label class="sc-chk"><input type="checkbox" id="ep-act" checked> פעיל</label><button class="btn amber mob-big" id="ep-ok">שמירה</button>`);
    $("#ep-ok").onclick = async () => {
      try { await rpc("pscan_product_save", {p_store: STORE.id, p: {code: $("#ep-code").value.trim(), name: $("#ep-name").value.trim(), sup: $("#ep-sup").value.trim(), type: $("#ep-type").value.trim(),
          days: $("#ep-days").value.trim(), options: PX.optsParse($("#ep-opts").value), active: $("#ep-act").checked}});
        closeSheet(); toast("✓ נשמר"); setupScreen(); } catch (e) { toast(e.message); }
    };
  }

  /* =============================== פירוק רבעים (עגל וטלה) =============================== */
  /* 0134q (אפי 13/12): מספר השחיטה מהטיקט שעל הרבע – כך העובד יודע איזה רבע הוא מפרק */
  const qbLotList = lot => String(lot || "").split(/[\s,;/]+/).map(x => x.replace(/\D/g, "")).filter(Boolean);
  const qbLot = (lot, warn) => { const a = [...new Set(qbLotList(lot))];
    return a.length ? `<span class="qb-lot">שחיטה <b class="num">${a.map(esc).join(", ")}</b></span>` : warn ? `<span class="qb-lot none">בלי מספר שחיטה בקבלה</span>` : ""; };
  async function qbScreen(kind) {
    const m = await me();
    if (!m.quarters) { $("#v").innerHTML = head("פירוק רבעים") + `<p class="mut">אין לך הרשאה למסך הזה.</p></div>`; return; }
    setKind(kind || CUR_KIND); const k = KIND(), title = k ? k.name : "פירוק רבעים";
    $("#v").innerHTML = head(esc(title)) + `<div class="empty">טוען…</div></div>`;
    let r; try { r = await rpc("qb_list", {p_store: STORE.id, p_kind: kind || null}); } catch (e) { $("#v").innerHTML = head(esc(title)) + `<p class="tag-err">${esc(e.message)}</p></div>`; return; }
    let h = head(esc(title));
    if (r.open) {
      const o = r.open;
      h += `<div class="pcard"><b>פירוק פתוח</b><span>${esc(o.part)} · <span class="num">${qn(o.kg)}</span> ק"ג</span>${qbLot(o.lot)}<span class="mut">${esc(o.supplier || "")} · התחיל ${new Date(o.started_at).toLocaleString("he-IL", {day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"})} · ${esc(o.worker || "")}</span>
        <span>כל מדבקה שמדפיסים עכשיו במכונת האריזה (ואקום או מגש) נספרת כנתח של הפירוק.</span><span class="num">${o.sum.labels} מדבקות · ${qn(o.sum.sum_kg)} ק"ג</span>
        <div class="pc-b"><button class="btn amber" id="qb-fin">סיום פירוק</button><button class="btn ghost" id="qb-cx">ביטול</button></div></div>`;
    } else h += `<p class="mut">בוחרים את הרבע לפי מספר השחיטה שעל הטיקט (או סורקים את הטיקט) ולוחצים "התחלת פירוק". אחר כך מדפיסים במכונת האריזה מדבקה לכל נתח (ואקום או מגש), ובסוף לוחצים "סיום פירוק" ומוסיפים שומן, עצמות ופחת.</p>`;
    if (!r.open && r.lines.length && typeof camBox === "function") h += `<button class="btn ghost mob-big" id="qb-scan">סריקת הטיקט שעל הרבע</button><div id="qb-cam"></div>`;
    h += `<h3 class="pf-h">רבעים שהתקבלו (${r.lines.length})</h3>` + (r.lines.length ? r.lines.map((l, i) => `<div class="mcard" id="qbl${i}"><b>${esc(l.name)}</b>${qbLot(l.lot, true)}<span class="mut">${esc(l.sup)} · ${new Date(l.got).toLocaleDateString("he-IL")}${l.doc ? " · תעודה " + esc(l.doc) : ""}</span>
        <span class="num">${qn(l.kg)} ק"ג · נשאר לפרק ${qn(l.left)} ק"ג${l.price ? ` · ₪${qn(l.price)} לק"ג` : ""}</span>${r.open ? "" : `<button class="btn amber" data-st="${i}">התחלת פירוק</button>`}</div>`).join("")
      : `<div class="empty">אין רבעים מ-3 השבועות האחרונים</div>`);
    h += `<h3 class="pf-h">פירוקים שהסתיימו</h3>` + (r.done.length ? r.done.map(q => `<button class="mcard" data-v="${q.id}"><b>${esc(q.part)}</b>${qbLot(q.lot)}<span class="mut">${esc(q.supplier || "")} · ${new Date(q.ended_at).toLocaleDateString("he-IL")} · ${esc(q.worker || "")}</span>
        <span class="num">${q.summary ? q.summary.yield_pct + "% נתחים" : ""}</span></button>`).join("") : `<div class="empty">עוד אין פירוקים שהסתיימו</div>`);
    if (r.boss) h += `<button class="btn ghost mob-big" id="qb-avg">ממוצעי ניצולת ועלות</button>`;
    if (r.boss) h += `<a class="btn ghost mob-big" href="#production:yl=${esc(kind || "")}">נתחים ומוצרים סופיים</a>`;
    $("#v").innerHTML = h + `</div>`;
    const qbStart = async l => { const v = prompt(`כמה ק"ג נפרקים עכשיו? (${l.name}${l.lot ? " · שחיטה " + l.lot : ""} · ${l.sup})`, l.left); if (v == null) return;
      const kg = +String(v).replace(",", "."); if (!(kg > 0)) return toast("משקל לא תקין");
      try { await rpc("qb_start", {p_store: STORE.id, p_kind: kind || null, p_line: l.line_id, p_kg: kg}); toast("✓ הפירוק התחיל – מדפיסים מדבקה לכל נתח"); qbScreen(kind); } catch (e) { toast(e.message); } };
    $$("[data-st]").forEach(b => b.onclick = () => qbStart(r.lines[+b.dataset.st]));
    /* 0134q: סורקים את הטיקט שעל הרבע (הברקוד = מספר השחיטה) → הרבע הנכון מסומן ונפתח */
    const sc = $("#qb-scan"); if (sc) sc.onclick = () => { sc.hidden = true;
      camBox($("#qb-cam"), code => { const d = String(code || "").replace(/\D/g, ""); if (!d) return;
        const i = r.lines.findIndex(l => qbLotList(l.lot).includes(d));
        if (i < 0) return toast(`מספר השחיטה ${d} לא נמצא ברבעים שהתקבלו – לבדוק שהוא נקלט בקבלה`);
        if (typeof camStop === "function") camStop(); $("#qb-cam").innerHTML = "";
        $$(".mcard.qb-hit").forEach(x => x.classList.remove("qb-hit")); const el = $("#qbl" + i);
        if (el) { el.classList.add("qb-hit"); el.scrollIntoView({behavior: "smooth", block: "center"}); }
        if (navigator.vibrate) navigator.vibrate(60);
        setTimeout(() => qbStart(r.lines[i]), 350); }, "הברקוד שעל הטיקט של הרבע"); };
    const cx = $("#qb-cx"); if (cx) cx.onclick = async () => { if (!confirm("לבטל את הפירוק הפתוח? (המדבקות לא נמחקות)")) return; try { await rpc("qb_cancel", {p_store: STORE.id, p_id: r.open.id}); toast("בוטל"); qbScreen(kind); } catch (e) { toast(e.message); } };
    const fin = $("#qb-fin"); if (fin) fin.onclick = () => qbFinish(r.open.id, kind);
    $$("[data-v]").forEach(b => b.onclick = () => qbShow(b.dataset.v, kind));
    const av = $("#qb-avg"); if (av) av.onclick = async () => { try { const a = await rpc("qb_avg", {p_store: STORE.id});
      openSheet(`<h3>ניצולת רבעים – ממוצעים</h3>${a.length ? `<div class="pm-wrap"><table class="pm-t"><tr><th>חלק · ספק</th><th>פירוקים</th><th>ק"ג</th><th>עלות לק"ג</th><th>נתחים</th><th>שומן</th><th>עצמות</th><th>לטחינה</th><th>פחת</th></tr>
        ${a.map(x => `<tr><td>${esc(x.key)}</td><td class="num">${x.n}</td><td class="num">${qn(x.kg)}</td><td class="num">${qn(x.cost_kg)}</td><td class="num">${x.yield}%</td><td class="num">${x.fat}%</td><td class="num">${x.bone}%</td><td class="num">${x.grind}%</td><td class="num">${x.waste}%</td></tr>`).join("")}</table></div>` : `<p class="mut">עוד אין פירוקים שהסתיימו</p>`}<button class="btn mob-big" onclick="closeSheet()">סגירה</button>`); } catch (e) { toast(e.message); } };
  }
  async function qbFinish(id, kind) {
    $("#v").innerHTML = head("סיום פירוק", `#production:qb=${kind || ""}`) + `<div class="empty">קורא את המדבקות מהמכונה…</div></div>`;
    let q; try { q = await rpc("qb_get", {p_store: STORE.id, p_id: id}); } catch (e) { return toast(e.message); }
    const ex = new Set(q.excl || []);
    const draw = () => {
      const parts = q.sum.parts || [], v = id => +String(($("#" + id) || {}).value || "").replace(",", ".") || 0;
      const kg = parts.filter(p => !ex.has(+p.plu)).reduce((s, p) => s + +p.kg, 0), other = v("qf-fat") + v("qf-bone") + v("qf-grind") + v("qf-waste"), diff = Math.round((q.kg - kg - other) * 100) / 100;
      $("#qf-calc").innerHTML = `נתחים: <b class="num">${qn(Math.round(kg * 1000) / 1000)}</b> ק"ג (${q.kg ? Math.round(kg / q.kg * 1000) / 10 : 0}%)<br>` +
        (Math.abs(diff) < 0.5 ? `<span class="ok-msg">✓ הסכום תואם למשקל הרבע</span>` : diff > 0 ? `<span class="tag-err">חסרים ${qn(diff)} ק"ג מול משקל הרבע</span>` : `<span class="tag-err">יותר ב-${qn(-diff)} ק"ג ממשקל הרבע</span>`);
    };
    $("#v").innerHTML = head("סיום פירוק", `#production:qb=${kind || ""}`) + `<div class="pcard"><b>${esc(q.part)} · <span class="num">${qn(q.kg)}</span> ק"ג</b>${qbLot(q.lot)}<span class="mut">${esc(q.supplier || "")} · מאז ${new Date(q.started_at).toLocaleTimeString("he-IL", {hour: "2-digit", minute: "2-digit"})} · ${q.sum.labels} מדבקות במכונה</span></div>
      <h3 class="pf-h">נתחים שנארזו (להוריד סימון ממה שלא מהרבע הזה)</h3>${(q.sum.parts || []).length ? (q.sum.parts || []).map(p => `<label class="sc-chk qb-p"><input type="checkbox" data-plu="${p.plu}" ${ex.has(+p.plu) ? "" : "checked"}> ${esc(p.name)} (${p.n}) · <span class="num">${qn(p.kg)}</span> ק"ג</label>`).join("") : `<p class="mut">עוד לא הודפסו מדבקות</p>`}
      <h3 class="pf-h">מה שלא נארז</h3><div class="sc-2"><label>שומן (ק"ג)<input id="qf-fat" inputmode="decimal" class="num"></label><label>עצמות (ק"ג)<input id="qf-bone" inputmode="decimal" class="num"></label></div>
      <div class="sc-2"><label>לטחינה (ק"ג)<input id="qf-grind" inputmode="decimal" class="num"></label><label>פחת אחר (ק"ג)<input id="qf-waste" inputmode="decimal" class="num"></label></div>
      <label>הערה<input id="qf-note"></label><p id="qf-calc" class="pl-sum"></p>
      <div class="pc-b"><button class="btn ghost mob-big" id="qf-ref">רענון</button><button class="btn amber mob-big" id="qf-ok">סיום ושמירה</button></div></div>`;
    $$("[data-plu]").forEach(c => c.onchange = () => { c.checked ? ex.delete(+c.dataset.plu) : ex.add(+c.dataset.plu); draw(); });
    ["qf-fat", "qf-bone", "qf-grind", "qf-waste"].forEach(i => $("#" + i).oninput = draw);
    $("#qf-ref").onclick = () => qbFinish(id, kind);
    $("#qf-ok").onclick = async () => { if (!confirm("לסיים את הפירוק ולשמור?")) return;
      const v = i => String($("#" + i).value || "").replace(",", ".");
      try { await rpc("qb_close", {p_store: STORE.id, p_id: id, p: {fat: v("qf-fat"), bone: v("qf-bone"), grind: v("qf-grind"), waste: v("qf-waste"), excl: [...ex], note: $("#qf-note").value}});
        toast("✓ הפירוק נשמר"); qbShow(id, kind); } catch (e) { toast(e.message); } };
    draw();
  }
  async function qbShow(id, kind) {
    let q; try { q = await rpc("qb_get", {p_store: STORE.id, p_id: id}); } catch (e) { return toast(e.message); }
    const s = q.sum, f = x => x == null ? "—" : qn(x);
    if (s && s.sale) return qbSaleShow(q, kind);
    $("#v").innerHTML = head("פירוק רבע", `#production:qb=${kind || ""}`) + `<div class="pcard"><b>${esc(q.part)}</b>${qbLot(q.lot)}<span class="mut">${esc(q.supplier || "")} · ${new Date(q.started_at).toLocaleString("he-IL")}${q.ended_at ? " – " + new Date(q.ended_at).toLocaleTimeString("he-IL", {hour: "2-digit", minute: "2-digit"}) : ""} · ${esc(q.worker || "")}</span>
      <span class="num">${qn(q.kg)} ק"ג × ₪${f(q.cost_kg)} = ₪${f(s.cost)}</span><span>נתחים: <b class="num">${qn(s.sum_kg)}</b> ק"ג (${s.yield_pct}%)</span>
      ${Math.abs(s.missing) >= 0.5 ? `<span class="tag-err">${s.missing > 0 ? `לא מוסבר: ${qn(s.missing)} ק"ג` : `יותר ממשקל הרבע ב-${qn(-s.missing)} ק"ג`}</span>` : ""}</div>
      <div class="pm-wrap"><table class="pm-t"><tr><th>נתח</th><th>ק"ג</th><th>%</th><th>עלות לק"ג</th><th>מחיר</th><th>רווח</th></tr>
      ${(s.parts || []).filter(p => !p.excl).map(p => `<tr><td>${esc(p.name)}</td><td class="num">${qn(p.kg)}</td><td class="num">${p.pct}%</td><td class="num">₪${f(p.cost_kg)}</td><td class="num">₪${f(p.price)}</td><td class="num">${p.margin == null ? "—" : p.margin + "%"}</td></tr>`).join("")}
      <tr class="qb-o"><td>שומן</td><td class="num">${f(q.fat_kg)}</td><td colspan="4"></td></tr><tr class="qb-o"><td>עצמות</td><td class="num">${f(q.bone_kg)}</td><td colspan="4"></td></tr>
      <tr class="qb-o"><td>לטחינה</td><td class="num">${f(q.grind_kg)}</td><td></td><td class="num">₪${f(s.grind_cost_kg)}</td><td colspan="2"></td></tr><tr class="qb-o"><td>פחת אחר</td><td class="num">${f(q.waste_kg)}</td><td colspan="4"></td></tr></table></div>
      <p class="mut">עלות לק"ג: עלות הרבע מתחלקת בין הנתחים לפי מחיר המכירה שלהם (שומן ועצמות בלי ערך). רווח = מחיר בלי מע"מ מול העלות.</p></div>`;
  }
  /* =============================== 0149m: נתחים ומוצרים סופיים (yl) ===============================
     אפי 13/12: "מסך שבו אני יכול לבנות קישור בין חומר גלם לבין מוצר סופי – לבד". על breakdown_yields.
     כניסה מפירוק רבעים ומפירוק עופות. #production:yl=<סוג>[,<חומר גלם>] */
  const YL_RX = {quarters: /רבע|קדמי|אחורי|עגל|טלה|כבש|בקר|מסטר/, poultry: /עוף|פרגי|כרעי|ירכי|הודו|כנפ|פטם|שוק/};
  const YL_WASTE = {fat: "שומן", bone: "עצמות", other: "פחת"};
  let YL = null;
  async function ylScreen(arg) {
    const [kind, raw] = String(arg || "").split(",");
    const back = kind ? (KIND(kind) ? kindHref(KIND(kind)) : "#production") : "#production";
    const title = "נתחים ומוצרים סופיים", hd = `#production:yl=${kind || ""}`;
    $("#v").innerHTML = head(title, raw ? hd : back) + `<div class="empty">טוען…</div></div>`;
    if (!raw) {
      let r; try { r = await rpc("yl_raws", {p_store: STORE.id}); } catch (e) { $("#v").innerHTML = head(title, back) + `<p class="tag-err">${esc(e.message)}</p></div>`; return; }
      const rx = YL_RX[kind] || (KIND(kind) && KIND(kind).quarter_rx ? new RegExp(KIND(kind).quarter_rx) : null);
      const draw = (q, all) => {
        const nq = norm(q || "").split(" ").filter(Boolean);
        const list = r.raws.filter(x => (all || !rx || x.n > 0 || rx.test(x.name)) && nq.every(w => norm(`${x.name} ${x.code || ""}`).includes(w)));
        $("#yl-list").innerHTML = list.length ? list.map(x => `<a class="mcard" href="${hd},${x.id}"><b>${esc(x.name)}</b><span class="mut">${x.code ? "קוד " + esc(x.code) + " · " : ""}${x.n ? `<b>${x.n}</b> נתחים מקושרים` : "עוד אין קישורים"}</span></a>`).join("") : `<div class="empty">לא נמצא חומר גלם</div>`;
      };
      $("#v").innerHTML = head(title, back) + `<p class="mut">בוחרים חומר גלם שמפרקים (רבע, פלסטון…) ומקשרים לכל נתח שיוצא ממנו את המוצר הסופי בקופה.</p>
        <input type="search" id="yl-q" autocomplete="off" placeholder="חיפוש חומר גלם">${rx ? `<label class="sc-chk"><input type="checkbox" id="yl-all"> כל חומרי הגלם</label>` : ""}<div id="yl-list"></div></div>`;
      const go = () => draw($("#yl-q").value, $("#yl-all") && $("#yl-all").checked);
      $("#yl-q").oninput = go; if ($("#yl-all")) $("#yl-all").onchange = go; go();
      return;
    }
    let g; try { g = await rpc("yl_get", {p_store: STORE.id, p_raw: raw}); } catch (e) { $("#v").innerHTML = head(title, hd) + `<p class="tag-err">${esc(e.message)}</p></div>`; return; }
    YL = {kind, raw, boss: !!g.boss, rawInfo: g.raw, rows: (g.rows || []).map(x => Object.assign({}, x, {codes: (x.codes || []).join(", ")})), dirty: false};
    ylDraw();
  }
  function ylDraw() {
    const S = YL, ro = !S.boss, hd = `#production:yl=${S.kind || ""}`;
    const num = v => v == null || v === "" ? "" : v;
    const sum = S.rows.reduce((a, x) => a + (+x.std_pct || 0), 0);
    const card = (x, i) => {
      const prod = x.waste_kind ? `<b>${YL_WASTE[x.waste_kind]}</b>` : x.plu ? `<b>${esc(x.product || "מוצר " + x.plu)}</b> <span class="mut num">(${x.plu}${x.pos_price != null ? " · ₪" + qn(x.pos_price) : ""})</span>` : `<span class="tag-err">לא נבחר מוצר</span>`;
      if (ro) return `<div class="pcard"><b>${esc(x.name)}</b><span>← ${prod}</span><span class="num mut">${x.std_pct ? qn(x.std_pct) + "% צפוי" : ""}${+x.loss_pct ? " · איבוד " + qn(x.loss_pct) + "%" : ""}${x.price != null && x.price !== "" ? " · ₪" + qn(x.price) + " לחישוב" : ""}${x.codes ? " · קודים " + esc(x.codes) : ""}</span></div>`;
      return `<div class="pcard yl-row" data-i="${i}">
        <div class="sc-2"><label>נתח<input data-f="name" value="${esc(x.name || "")}"></label><label>אחוז צפוי מהמשקל<input data-f="std_pct" inputmode="decimal" class="num" value="${num(x.std_pct)}"></label></div>
        <span>מוצר סופי: ${prod}</span>
        <div class="pc-b"><button class="btn ghost" data-pick="${i}">בחירת מוצר בקופה</button><select data-f="waste_kind"><option value="">מוצר מהקופה</option>${Object.entries(YL_WASTE).map(([k, v]) => `<option value="${k}" ${x.waste_kind === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>
        <div class="sc-2"><label>איבוד בתהליך % (יישון…)<input data-f="loss_pct" inputmode="decimal" class="num" value="${+x.loss_pct ? x.loss_pct : ""}"></label><label>מחיר לחישוב ₪ לק"ג (ריק = הקופה)<input data-f="price" inputmode="decimal" class="num" value="${num(x.price)}"></label></div>
        <label>קודים במכונת האריזה שנספרים לנתח (מופרדים בפסיק)<input data-f="codes" inputmode="numeric" class="num" value="${esc(x.codes || "")}" placeholder="900225"></label>
        <div class="pc-b"><button class="btn ghost" data-del="${i}">✕ מחיקת הנתח</button></div></div>`;
    };
    $("#v").innerHTML = head("נתחים ומוצרים סופיים", hd) + `<div class="pcard"><b>${esc(S.rawInfo.name)}</b><span class="mut">${S.rawInfo.code ? "קוד " + esc(S.rawInfo.code) + " · " : ""}${S.rows.length} נתחים · סה"כ צפוי <span class="num">${qn(Math.round(sum * 10) / 10)}%</span></span></div>
      ${S.rows.length ? S.rows.map(card).join("") : `<div class="empty">עוד אין נתחים מקושרים</div>`}
      ${ro ? `<p class="mut">רק הבעלים מקים ומשנה תהליך פירוק.</p>` : `<div class="pc-b"><button class="btn ghost mob-big" id="yl-add">➕ נתח</button><button class="btn amber mob-big" id="yl-save">שמירה</button></div>`}</div>`;
    if (ro) return;
    $$(".yl-row [data-f]").forEach(el => el.onchange = el.oninput = () => {
      const x = S.rows[+el.closest(".yl-row").dataset.i], f = el.dataset.f; x[f] = el.value; S.dirty = true;
      if (f === "waste_kind") { if (el.value) { x.plu = null; x.product = ""; x.pos_price = null; } ylDraw(); }
    });
    $$("[data-del]").forEach(b => b.onclick = () => { S.rows.splice(+b.dataset.del, 1); S.dirty = true; ylDraw(); });
    $$("[data-pick]").forEach(b => b.onclick = () => ylPick(+b.dataset.pick));
    $("#yl-add").onclick = () => { S.rows.push({name: "", plu: null, waste_kind: "", std_pct: "", loss_pct: "", price: "", codes: ""}); S.dirty = true; ylDraw(); };
    $("#yl-save").onclick = async () => {
      const rows = S.rows.map(x => ({name: (x.name || "").trim(), plu: x.waste_kind ? null : x.plu, waste_kind: x.waste_kind || null,
        std_pct: String(x.std_pct || "").replace(",", "."), loss_pct: String(x.loss_pct || "").replace(",", "."), price: String(x.price == null ? "" : x.price).replace(",", "."),
        codes: String(x.codes || "").split(/[^0-9]+/).filter(Boolean), note: x.note || null}));
      const bad = rows.findIndex(x => !x.name || (!x.plu && !x.waste_kind));
      if (bad >= 0) return toast(`נתח ${bad + 1}: ${rows[bad].name ? "לבחור מוצר בקופה או שומן/עצמות/פחת" : "חסר שם"}`);
      try { await rpc("yl_save", {p_store: STORE.id, p_raw: S.raw, p_rows: rows}); toast("✓ נשמר"); ylScreen(`${S.kind || ""},${S.raw}`); } catch (e) { toast(e.message); }
    };
  }
  function ylPick(i) {
    const x = YL.rows[i];
    openSheet(`<h3>מוצר סופי ל${esc(x.name || "נתח")}</h3><input type="search" id="yl-pq" autocomplete="off" placeholder="שם או קוד המוצר בקופה"><div id="yl-pr" class="sc-opts"></div><button class="btn ghost mob-big" onclick="closeSheet()">סגירה</button>`);
    let tm = null, seq = 0;
    const run = async () => { const q = $("#yl-pq").value.trim(), my = ++seq; if (!q) { $("#yl-pr").innerHTML = ""; return; }
      let r; try { r = await rpc("yl_products", {p_store: STORE.id, p_q: q}); } catch (e) { return toast(e.message); }
      if (my !== seq || !$("#yl-pr")) return;
      $("#yl-pr").innerHTML = r.length ? r.map((p, k) => `<button data-k="${k}"><span><b>${esc(p.name)}</b> <span class="num mut">${p.plu}${p.price != null ? " · ₪" + qn(p.price) : ""}</span></span></button>`).join("") : `<p class="mut">לא נמצא מוצר</p>`;
      $$("#yl-pr [data-k]").forEach(b => b.onclick = () => { const p = r[+b.dataset.k]; Object.assign(x, {plu: p.plu, product: p.name, pos_price: p.price, waste_kind: ""}); if (!x.name) x.name = p.name; YL.dirty = true; closeSheet(); ylDraw(); }); };
    $("#yl-pq").oninput = () => { clearTimeout(tm); tm = setTimeout(run, 250); };
    setTimeout(() => $("#yl-pq") && $("#yl-pq").focus(), 50);
  }

  /* 13/12 (אפי): פירוק עם מוצר סופי ומחיר לכל נתח (summary.sale) – ניצולת + שווי + רווח */
  function qbSaleShow(q, kind) {
    const s = q.sum, S = s.sale || {}, W = +q.kg || 0, f = x => x == null ? "—" : qn(x);
    const pc = kg => W ? (Math.round(+kg / W * 1000) / 10) + "%" : "";
    const nis = x => x == null ? "—" : "₪" + Math.round(+x).toLocaleString("he-IL");
    const parts = (s.parts || []).filter(p => !p.excl && +p.product_plu !== 156).sort((a, b) => +b.kg - +a.kg);
    const capKg = (s.parts || []).filter(p => +p.product_plu === 156).reduce((a, p) => a + +p.kg, 0);
    const G = S.ground || {}, FR = S.fat_rest || {}, B = S.bones || {};
    const cutsKg = parts.reduce((a, p) => a + +p.kg, 0), groundMeat = capKg + (+q.grind_kg || 0);
    const row = (name, kg, prod, skg, price, sale, cls) => `<tr${cls ? ` class="${cls}"` : ""}><td>${name}</td><td class="num">${f(kg)}</td><td class="num">${pc(kg)}</td><td>${prod || ""}</td><td class="num">${skg == null ? "" : f(skg)}</td><td class="num">${price == null ? "" : "₪" + qn(price)}</td><td class="num">${nis(sale)}</td></tr>`;
    let t = parts.map(p => row(esc(p.name), p.kg, esc(p.product || ""), p.sale_kg, p.price, p.sale)).join("");
    t += `<tr class="qb-o"><td><b>נתחים</b></td><td class="num"><b>${f(Math.round(cutsKg * 1000) / 1000)}</b></td><td class="num"><b>${pc(cutsKg)}</b></td><td colspan="4"></td></tr>`;
    if (G.kg) t += row(`בשר טחון (${f(groundMeat)} בשר + ${f(G.fat_kg)} שומן)`, groundMeat, "בשר טחון טרי", G.kg, G.price, G.sale, "qb-o");
    t += row("שומן" + (FR.kg != null ? ` (מתוכו ${f(FR.kg)} נשאר)` : ""), q.fat_kg, FR.kg != null ? "שומן – מה שנשאר" : "", FR.kg, FR.price, FR.sale, "qb-o");
    t += row("עצמות", q.bone_kg, B.sale != null ? "עצמות לחמין + עצם ברך" : "", null, null, B.sale, "qb-o");
    if (Math.abs(+s.missing || 0) >= 0.05) t += row(+s.missing > 0 ? "חסר (פחת)" : "יותר ממשקל הרבע", Math.abs(+s.missing), "", null, null, null, "qb-o");
    const prof = S.profit_ex_vat, cost = s.cost != null ? s.cost : W * (+q.cost_kg || 0);
    $("#v").innerHTML = head("פירוק רבע", `#production:qb=${kind || ""}`) + `<div class="pcard"><b>${esc(q.part)}</b>${qbLot(q.lot)}<span class="mut">${esc(q.supplier || "")} · ${new Date(q.started_at).toLocaleString("he-IL")}${q.ended_at ? " – " + new Date(q.ended_at).toLocaleTimeString("he-IL", {hour: "2-digit", minute: "2-digit"}) : ""} · ${esc(q.worker || "")}</span>
      <span class="num">${qn(W)} ק"ג × ₪${f(q.cost_kg)} = ${nis(cost)} (לפני מע"מ)</span></div>
      <div class="pm-wrap"><table class="pm-t"><tr><th>נתח</th><th>ק"ג</th><th>%</th><th>מוצר סופי</th><th>ק"ג למכירה</th><th>₪ לק"ג</th><th>שווי</th></tr>${t}</table></div>
      <div class="pcard"><b>רווחיות (לפני מע"מ)</b>
        <span>שווי מכירה: <b class="num">${nis(S.total_ex_vat)}</b> <span class="mut">(כולל מע"מ ${nis(S.total)})</span></span>
        <span>עלות: <b class="num">${nis(cost)}</b></span>
        <span>רווח גולמי: <b class="num">${nis(prof)}</b>${S.margin_pct != null ? ` · <b class="num">${S.margin_pct}%</b> מהמכירה` : ""}${W && prof != null ? ` · <span class="num">₪${qn(Math.round(prof / W * 100) / 100)}</span> לק"ג רבע` : ""}</span></div>
      <p class="mut">המחירים – מחיר לצרכן כולל מע"מ${S.aging_loss ? ` · סטייק ביישון יבש: ${Math.round(S.aging_loss * 1000) / 10}% איבוד משקל` : ""} · לא כולל עבודה ואריזה.</p>
      ${q.note ? `<p class="mut">${esc(q.note)}</p>` : ""}</div>`;
  }

  /* פס ימים (.pl-day) */
  function daysBar(days, cur, href) {
    const t = ME.today, list = [...new Set([t, addDays(t, 1)].concat(Object.keys(days || {}).filter(d => d >= t)))].sort();
    return `<div class="pl-days">${list.map(d => `<a class="pl-day ${d === cur ? "on" : ""}" href="${href(d)}">${dayLabel(d)}${days && days[d] ? ` · <span class="num">${days[d]}</span>` : ""}</a>`).join("")}</div>`;
  }

  /* =============================== ייצור לפי תוכנית (planScreen) =============================== */
  async function planScreen(date) {
    await me();
    const d = date || ME.today;
    $("#v").innerHTML = head("ייצור לפי תוכנית", KH()) + `<div class="empty">טוען את התוכנית…</div></div>`;
    await cached("day_" + d, "prod_day", {p_store: STORE.id, p_date: d}, (r) => {
      $("#v").innerHTML = head("ייצור לפי תוכנית", KH()) + daysBar(r.days, d, x => `#production:plan=${x}`) +
        (r.items.length ? r.items.map(it => `<div class="pl-item"><h3>${it.order}. ${esc(it.product)}</h3>
          <p class="mut">גרסה <span class="num">${esc(it.info.version)}</span> · <span class="num">${it.batches}</span> מנות × <span class="num">${qn(it.info.batch_kg)}</span> ק"ג${it.notes || it.info.spec ? `<br>הערה: ${it.info.spec ? `לקוח: ${esc(specText(it.info.spec))}${it.notes ? " · " : ""}` : ""}${esc(it.notes || "")}` : ""}</p>
          <div class="pl-bts">${it.list.map(l => `<a class="pl-bt ${l.status === "הסתיימה" ? "fin" : l.status === "בייצור" ? "run" : ""}" href="#production:b=${it.id},${l.n}">מנה ${l.n}${l.status === "בייצור" ? " · בייצור" : l.status === "הסתיימה" ? " ✓" : ""}</a>`).join("")}</div></div>`).join("")
          : `<div class="empty">אין ייצור מתוכנן ל${dayLong(d)}</div>`) +
        (r.items.length && ME.plan ? `<button class="btn ghost mob-big" id="pl-print">הדפסת דף ייצור ליום הזה</button>` : "") + `</div>`;
      qDraw();
      const p = $("#pl-print"); if (p) p.onclick = () => printDay(r);
    });
  }
  const specText = s => [s.name, s.shape === "bulk" ? "תפזורת" : "ארוז", s.portion_g ? `${qn(s.portion_g)} גרם למנה` : "", s.units ? `${s.units} מנות באריזה` : "", s.packaging, s.notes].filter(Boolean).join(" – ");

  /* =============================== עמדה (stScreen) =============================== */
  async function station(st, date) {
    const m = await me();
    if (!m[st]) { $("#v").innerHTML = head(esc(ST_NAME[st]), KH()) + `<p class="mut">אין לך הרשאה לעמדה הזו.</p></div>`; return; }
    const lk = await lock(st);
    if (!lk.ok) return busyScreen(st, lk);
    const d = date || ME.today;
    $("#v").innerHTML = head(esc(ST_NAME[st]), KH()) + `<div class="empty">טוען…</div></div>`;
    await loadRoutes(d);
    await cached("day_" + d, "prod_day", {p_store: STORE.id, p_date: d}, (r) => {
      // בעירבול – רק מוצרים עם תבלינים; ובכל עמדה – רק המוצרים של סוג הייצור שהמתכון שלהם עובר בעמדה (recipes.route)
      const items = r.items.filter(it => (st !== "mix" || ROUTES[it.id] || it.info.has_spices) && inKind(it, st));
      const pend = lsGet("pend", {});
      $("#v").innerHTML = head(esc(ST_NAME[st]), KH()) + `<span id="stmark" data-st="${st}"></span>` + daysBar(r.days, d, x => `#production:st=${st},${x}`) +
        (items.length ? items.map(it => {
          const trays = it.info.tray_net_kg && st !== "pack" && !/תערובת|טחון|נקניק|מרגז|צ'וריסוס/.test(it.product) && (it.info.pack || []).some(x => /סקין/.test(x))
            ? Math.ceil(it.info.batch_kg / it.info.tray_net_kg) : 0;
          return `<div class="pl-item"><h3>${it.order}. ${esc(it.product)}</h3>
            <p class="mut"><span class="num">${it.batches}</span> מנות × <span class="num">${qn(it.info.batch_kg)}</span> ק"ג${it.notes ? `<br>הערה: ${esc(it.notes)}` : ""}</p>
            ${trays ? `<p class="pl-skin">🧺 להכין מראש: <b class="num">${trays}</b> מגשי סקין (<span class="num">${Math.ceil(trays / 4)}</span> פלסטונים) – לכל מנה</p>` : ""}
            <div class="pl-bts">${it.list.map(l => {
              const p = pend[`${it.id},${l.n}`] || {};
              // עמדה שלא במסלול המתכון (recipes.route) – כאילו כבר עברה; בלי מסלול – כמו קודם
              const rt = ROUTES[it.id], l2 = Object.assign({}, l, p);
              if (rt && !rt.includes("grind")) l2.grind = true;
              if (rt && !rt.includes("mix")) { l2.mix = true; l2.nomix = true; }
              const s = PC.stState(st, l2, rt ? rt.includes("spices") : it.info.has_spices);
              return `<button class="pl-bt st ${s[0]}" data-go="${it.id},${l.n}" data-s="${s[0]}" data-why="${esc(s[1])}">מנה ${l.n}<small>${esc(s[1])}${p[st] ? " (נשלח)" : ""}</small></button>`;
            }).join("")}</div></div>`;
        }).join("") : `<div class="empty">אין ייצור מתוכנן ל${dayLong(d)}</div>`) + `</div>`;
      qDraw();
      $$("[data-go]").forEach(b => b.onclick = () => {
        if (b.dataset.s === "wait") { toast(`מנה ${b.dataset.go.split(",")[1]}: ${b.dataset.why} – העמדה הקודמת עוד לא הסתיימה`); return; }
        location.hash = `#production:b=${b.dataset.go},${st}`;
      });
    });
  }

  /* =============================== מסך מנה (batchScreen / stBatch) =============================== */
  let BT = null, BQ = [], bqT = null, mixT = null;
  function bqPush(key, off) { BQ.push({key, off}); clearTimeout(bqT); bqT = setTimeout(bqFlush, 8000); }
  function bqFlush() {
    clearTimeout(bqT); if (!BQ.length || !BT) return;
    const on = BQ.filter(x => !x.off).map(x => x.key), off = BQ.filter(x => x.off).map(x => x.key); BQ = [];
    const ref = BT.ref;
    if (on.length) bg("prod_batch_step", {p_store: STORE.id, p_batch: ref, p: {keys: on}}, "סימונים במנה");
    if (off.length) bg("prod_batch_step", {p_store: STORE.id, p_batch: ref, p: {keys: off, off: true}}, "סימונים במנה");
  }
  window.addEventListener("hashchange", () => { bqFlush(); if (!/production:b=/.test(location.hash)) { guard(false); clearInterval(mixT); timerOn = false; } if (!/production:(st|b)=/.test(location.hash)) unlock(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) bqFlush(); });

  async function batchScreen(arg) {
    await me();
    const [planId, nStr, st] = arg.split(","); const n = +nStr;
    if (st && !ME[st]) { toast("אין לך הרשאה לעמדה הזו"); location.hash = KH(); return; }
    if (st) { const lk = await lock(st); if (!lk.ok) return busyScreen(st, lk); }
    const day = Object.values(JSON.parse(JSON.stringify(localStorageDays()))).flat().find(it => it.id === planId);
    let it = day;
    if (!it) { const r = await rpc("prod_day", {p_store: STORE.id, p_date: null}).catch(() => ({items: []})); it = r.items.find(x => x.id === planId); }
    if (!it) { $("#v").innerHTML = head("מנה", st ? `#production:st=${st}` : "#production:plan") + `<p class="mut">שורת התוכנית לא נמצאה (אולי ביום אחר – פתחו מהרשימה).</p></div>`; return; }
    $("#v").innerHTML = head(`${esc(it ? it.product : "")} – מנה ${n}${it ? ` מתוך ${it.batches}` : ""}${st ? ` · ${ST_SHORT[st]}` : ""}`, st ? `#production:st=${st}` : "#production:plan") + `<div class="empty">פותח את המנה…</div></div>`;
    const l = it && it.list.find(x => x.n === n) || {};
    const local = lsGet("open_" + planId + "_" + n, null);
    let b;
    // מה שנשמר בטלפון ב-12 השעות האחרונות קודם (יש בו סימונים שאולי עוד לא נשלחו), אחר כך מהשרת
    if (local && Date.now() - local.at < 12 * 3600e3 && l.status !== "הסתיימה") b = Object.assign({}, local.b, l.batch_id ? {id: l.batch_id} : {});
    else if (l.batch_id) b = {id: l.batch_id, client_id: l.client_id, checks: l.checks || {}, temp: l.temp, temp2: l.temp2, temp3: l.temp3, info: l.snap || it.info, status: l.status === "הסתיימה" ? "closed" : "open"};
    if (!b) {
      const client = uuid();
      try { b = await rpc("prod_batch_start", {p_store: STORE.id, p_plan: planId, p_n: n, p_client: client, p_station: st || null}); }
      catch (e) {
        if (!/Failed to fetch|NetworkError/i.test(e.message)) { $("#v").innerHTML = head("מנה", st ? `#production:st=${st}` : "#production:plan") + `<p class="tag-err">${esc(e.message)}</p></div>`; return; }
        // בלי רשת – הטלפון פותח את המנה בעצמו ושולח ברקע (כמו optSnap באפליקציה)
        b = {id: null, client_id: client, checks: {}, temp: null, temp2: null, temp3: null, info: it.info, status: "open"};
        bg("prod_batch_start", {p_store: STORE.id, p_plan: planId, p_n: n, p_client: client, p_station: st || null}, `התחלת מנה – ${it.product} ${n}`);
      }
      lsSet("open_" + planId + "_" + n, {at: Date.now(), b});
    }
    BT = {plan: planId, n, st, it, ref: b.client_id || b.id, checks: Object.assign({}, b.checks), temp: b.temp, temp2: b.temp2, temp3: b.temp3, info: b.info || it.info, status: b.status, draft: {}};
    // טמפרטורות שנמדדו במנה הזו בתחנה אחרת / לפני רענון (אפי 16/12) – לא מודדים שוב
    const tm = tmpGet(planId, n);
    if (tm) {
      [["temp", "t1"], ["temp2", "t2"], ["temp3", "t3"]].forEach(([k, s]) => { if (BT[k] == null && tm[s] != null) BT[k] = tm[s]; });
      BT.draft = Object.assign({}, tm.d || {});
    }
    if (BT.temp != null || BT.temp2 != null || BT.temp3 != null) tmpPut();
    // פרטי המתכון לייצור (0137/0145): תחנות, הוראות לכל תחנה, שיטת עיצוב, מכונת אריזה – מהזיכרון מיד, ומהשרת ברקע
    const rid = BT.info && BT.info.recipe_id;
    BT.extra = rid ? lsGet("rx_" + rid, null) : null;
    guard(true);
    renderBatch();
    if (rid) rpc("prodx_recipe_extra", {p_recipe: rid}).then(x => {
      if (!x || !BT || (BT.info && BT.info.recipe_id) !== rid) return;
      const changed = JSON.stringify(x) !== JSON.stringify(BT.extra);
      BT.extra = x; lsSet("rx_" + rid, x);
      if (changed && document.getElementById("pl-batch")) renderBatch();
    }).catch(() => {});
  }
  /* המסלול של המנה: רק מה שנקבע במתכון (recipes.route); בלי – כמו קודם (לפי הרכיבים) */
  const btRoute = () => (BT.extra && Array.isArray(BT.extra.route) && BT.extra.route.length) ? BT.extra.route : null;
  const FG = {former: "מעצבת", flat: "משטחת", manual: "עיצוב ידני"};
  const SHAPING_G = {former: ["former"], former_flat: ["former", "flat"], manual: ["manual"], none: []};
  function localStorageDays() { const o = {}; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(`sa_pl_c_day_`) && k.endsWith(STORE.id)) o[k] = JSON.parse(localStorage.getItem(k)).items; } } catch {} return o; }

  function row(key, name, sub, q) {
    const on = !!BT.checks[key];
    return `<button class="bt-row ${on ? "on" : ""}" data-k="${esc(key)}"><span class="bt-box">${on ? "✓" : ""}</span><span class="bt-n"><b>${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>${q != null ? `<span class="bt-q num">${esc(q)}</span>` : ""}</button>`;
  }
  function renderBatch() {
    const {it, n, st, info} = BT, S = PC.sections(info), show = s => !st || st === s;
    const sp = info.spec;
    const tray = info.tray_net_kg && (info.pack || []).some(x => /סקין/.test(x)) && !/תערובת|טחון|נקניק|מרגז|צ'וריסוס/.test(info.name || "") ? Math.ceil(info.batch_kg / info.tray_net_kg) : 0;
    const rt = btRoute(), X = BT.extra || {};
    const hasGrind = !rt || rt.includes("grind"), hasMix = rt ? rt.includes("mix") : !!info.has_spices;
    const temp = BT.temp, hasMeat = hasGrind && S.grind.length > 0;
    let h = `<div id="pl-batch">`;
    // הוראות קצרות לתחנה (recipe_prep) – בעמדה: רק של העמדה; במסך המלא: הכול
    const steps = ((X.prep && X.prep.steps) || []).filter(s => !st || s.station === (st === "pack" ? "form" : st));
    if (steps.length) h += `<div class="bt-prep">${steps.map(s => `<p><b>${esc(s.title)}</b> ${esc(s.text)}</p>`).join("")}</div>`;
    if (tray && st !== "pack") h += `<p class="pl-skin">🧺 להכין מראש: <b class="num">${tray}</b> מגשי סקין (<span class="num">${Math.ceil(tray / 4)}</span> פלסטונים) – למנה ${n}</p>`;
    if (sp) h += `<p class="pl-spec">לקוח: ${esc(specText(sp))}</p>`;
    h += `<div class="bt-pct"><span>משקל המנה <b class="num">${qn(info.batch_kg)} ק"ג</b></span><span>אחוז המנה <b class="num">${qn(info.pct_of_full)}%</b></span></div>`;
    const tl = [[BT.temp, "לפני טחינה"], [BT.temp2, "אחרי טחינה"], [BT.temp3, "אחרי ערבול"]].filter(x => x[0] != null);
    if (tl.length) h += `<p class="bt-temps">טמפרטורות שנרשמו במנה: ${tl.map(x => `${x[1]} <b class="num">${qn(x[0])}°</b>`).join(" · ")}</p>`;
    if (show("grind") && hasGrind) {
      h += `<div class="bt-sec"><h3>${st ? "" : "1. "}טמפרטורת הבשר לפני טחינה</h3>${temp != null ? `<span class="tag ok">נרשם ${qn(temp)}°</span>` : ""}
        <div class="bt-temp"><input id="bttemp" inputmode="decimal" placeholder="°C" value="${esc(BT.draft.t1 != null ? BT.draft.t1 : temp ?? "")}"><button class="btn" id="pm1">+/−</button><button class="btn amber" id="tsave">שמירה</button></div></div>`;
      h += `<div class="bt-sec"><h3>${st ? "" : "2. "}${S.cut ? "טחינה / חיתוך" : "טחינה"} – מנה ${n}</h3><span class="bt-tot num">${qn(S.groundKg)} ק"ג</span>
        ${S.grind.map(p => row("w:" + p.id, p.name, p.cut ? "בשר – לחיתוך במכונת השווארמה (לא לטחון)" : p.kind === "meat" ? (/שומן/.test(p.name) ? "שומן" : "בשר") : "ירק – נטחן עם הבשר", kg(p.kg))).join("") || `<p class="mut">אין רכיבים לטחינה במוצר הזה</p>`}</div>`;
    }
    if (show("mix") && (hasMix || (!st && !rt))) {
      const secs = info.mix_seconds;
      // מערבלים רק במערבל (אפי 07/12). recipes.mix_machine מהאפליקציה הישנה = המכונה של המוצר (מעצבת/נקניקיות…) – מוצג בשלב העיצוב
      h += `<div class="bt-sec"><h3>${st ? "" : "3. "}ערבול</h3><span class="bt-tot">מערבל</span>
        ${hasGrind ? row("m:meat", "תערובת טחונה לתוך המערבל", "", kg(S.groundKg))
          : S.grind.map(p => row("w:" + p.id, p.name, p.kind === "meat" ? "בשר – ישר למערבל (בלי טחינה)" : "ישר למערבל", kg(p.kg))).join("")}
        ${S.mixVeg.map(p => row("w:" + p.id, p.name, atTxt(p, "ירק"), kg(p.kg))).join("")}
        ${row("m:start", "הפעלת המערבל", secs ? `מפעיל טיימר של ${PC.mmss(secs)}` : "צריך להגדיר זמן ערבול", null)}
        <div class="bt-timer num${BT.left === 0 ? " done" : ""}" id="bttimer">${PC.mmss(BT.left != null ? BT.left : secs)}</div>
        ${secs ? `<div class="bt-tctl" id="btctl">${timerCtl()}</div>` : ""}
        ${secs && mixEvents().length ? `<p class="bt-next" id="btnext"></p>` : ""}
        ${!secs ? `<div class="bt-mach"><p>אין זמן ערבול למוצר הזה. באיזו מכונה עובדים וכמה זמן לערבל?</p>
          <select id="mach"><option value="">מכונה…</option>${(ME.machines || []).map(m => `<option data-s="${m.secs || ""}" ${BT.draft.machine === m.name ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select>
          <input id="msecs" inputmode="numeric" placeholder="שניות" value="${esc(BT.draft.secs || "")}">
          <button class="btn amber" id="msave">${ME.plan ? "שמירה למוצר" : "להשתמש עכשיו"}</button></div>` : ""}
        ${info.has_spices ? row("m:spice", `שפיכת שקית התבלינים – מנה ${n}`, (it.list.find(x => x.n === n) || {}).bag === "מוכנה" ? `השקית הוכנה ✓ ${(it.list.find(x => x.n === n) || {}).bag_by || ""}` : "מתחנת התבלינים", kg(info.spice_kg)) : ""}
        ${(info.bags || []).slice().sort((a, b) => (a.at_s ?? 1e9) - (b.at_s ?? 1e9)).map(b => row("m:bag:" + b.id, `שקית נפרדת: ${b.name}`, atTxt(b, "מתחנת התבלינים"), kg(b.kg))).join("")}
        ${S.liquids.map(p => row("w:" + p.id, p.name, atTxt(p, "נוזל – אחרי שהתבלינים קצת התערבבו"), kg(p.kg))).join("")}
        ${S.others.map(p => row("w:" + p.id, p.name, atTxt(p, "אחר"), kg(p.kg))).join("")}</div>`;
    }
    if (show("pack")) {
      const req = [info.unit_g ? `משקל יחידה: ${qn(info.unit_g)} גרם${info.tolerance_g ? ` (±${qn(info.tolerance_g)})` : ""}` : "", info.diameter_mm ? `קוטר: ${qn(info.diameter_mm)} מ"מ` : "",
        info.units ? `יחידות במגש: ${info.units}` : "", info.unit_g && info.units ? `משקל מגש: ${qn(info.unit_g * info.units)} גרם` : "",
        (info.machine || info.mix_machine) && !/מערבל/.test(info.machine || info.mix_machine) ? `מכונה: ${info.machine || info.mix_machine}` : "",
        (info.pack || []).length ? `אריזה: ${info.pack.join(", ")}` : "", info.former_note || ""].filter(Boolean);
      h += `<div class="bt-sec"><h3>${st ? "" : "4. "}מעצבת ואריזה</h3>${req.length ? `<ul class="bt-req">${req.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${S.shape.length ? `<p class="bt-sub">נכנס בשלב העיצוב:</p>${S.shape.map(p => row("w:" + p.id, p.name, "נכנס בעיצוב – לא מתערבל", kg(p.kg))).join("")}` : ""}
        ${S.casing.map((c, i) => row("w:cas" + i, c.name, "מעיים", qn(c.q))).join("")}
        ${row("f:check", "בדקתי משקל וקוטר מול הדרישה", "", null)}${row("f:pack", "מגש, כמות במגש ואריזה נכונים", "", null)}
        ${formerBox(info, X)}
        ${X.pack_machine || X.pack_program || Object.keys(X.pack_params || {}).length ? `<div class="bt-fp"><b>מכונת אריזה${X.pack_machine ? ": " + esc(X.pack_machine) : ""}</b>
          ${X.pack_program ? `<p>תוכנית במכונה: <b class="num">${esc(X.pack_program)}</b></p>` : ""}
          ${Object.keys(X.pack_params || {}).length ? `<table class="bt-fpt">${Object.entries(X.pack_params).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${esc(v)}</td></tr>`).join("")}</table>` : ""}</div>` : ""}</div>`;
    }
    const notes = [sp ? `לקוח: ${specText(sp)}` : "", it.notes || "", info.instructions || ""].filter(Boolean);
    if (notes.length) h += `<div class="bt-sec"><h3>הערות והוראות</h3>${notes.map(x => `<p>${esc(x)}</p>`).join("")}</div>`;
    // טמפרטורה אחרי טחינה / אחרי ערבול – נשמרות מיד כשמקלידים (לא רק בסיום), ונשארות "נרשם" גם במעבר תחנה (אפי 16/12)
    const dv = (d, v) => d != null ? d : v ?? "";
    const needT2 = hasMeat && st !== "mix";
    if (needT2) h += `<div class="bt-sec" id="t2card"><h3>טמפרטורה אחרי טחינה</h3>${BT.temp2 != null ? `<span class="tag ok">נרשם ${qn(BT.temp2)}°</span>` : ""}<div class="bt-temp"><input id="bttemp2" inputmode="decimal" placeholder="°C" value="${esc(dv(BT.draft.t2, BT.temp2))}"><button class="btn" id="pm2">+/−</button></div></div>`;
    // טמפרטורה אחרי ערבול (0149h) – חובה בסיום הערבול; מעל הסף (4°) הודעה למנהל, בלי חסימה
    const needT3 = st === "mix" || (!st && hasMix);
    if (needT3) h += `<div class="bt-sec" id="t3card"><h3>טמפרטורה אחרי ערבול</h3>${BT.temp3 != null ? `<span class="tag ok">נרשם ${qn(BT.temp3)}°</span>` : ""}<div class="bt-temp"><input id="bttemp3" inputmode="decimal" placeholder="°C" value="${esc(dv(BT.draft.t3, BT.temp3))}"><button class="btn" id="pm3">+/−</button></div></div>`;
    const fin = st === "grind" ? (hasMix ? "סיום טחינה – להעביר לעירבול" : "סיום טחינה – להעביר לעיצוב ואריזה")
      : st === "mix" ? "סיום עירבול – להעביר לעיצוב ואריזה" : "סיום המנה";
    h += BT.status === "closed" ? `<p class="ok-msg">המנה הסתיימה ✓</p>` : `<button class="btn amber mob-big pl-fin" id="btfin">${fin}</button>`;
    h += `</div>`;
    $("#v").innerHTML = head(`${esc(it.product)} – מנה ${n}${st ? ` · ${ST_SHORT[st]}` : ` מתוך ${it.batches}`}`, st ? `#production:st=${st}` : "#production:plan") + h + `</div>`;
    qDraw();
    bindBatch(S, needT2, hasMeat, needT3);
  }
  /* מספר מהשדה: סימני כיוון נסתרים, מינוס "אחר" (− – —), פסיק, ומינוס שהוקלד בסוף ("1-" ב-RTL) → "-1" */
  const numTxt = v => {
    let s = String(v == null ? "" : v).replace(/[‎‏‪-‮⁦-⁩\s]/g, "").replace(/[−–—‐‑﹣－]/g, "-").replace(",", ".");
    if (/^\d+(\.\d*)?-$/.test(s)) s = "-" + s.slice(0, -1);
    return s;
  };
  const numVal = v => { const s = numTxt(v); return s === "" || s === "-" || isNaN(+s) ? null : +s; };
  const pm = id => {
    const i = $(id); if (!i) return; const v = numTxt(i.value); i.value = v.startsWith("-") ? v.slice(1) : "-" + v;
    BT.draft[id === "#bttemp" ? "t1" : id === "#bttemp3" ? "t3" : "t2"] = i.value; tmpPut();
  };
  /* טמפרטורות המנה בטלפון, לפי המנה (tmp_<שורה>_<מנה>) – נשמרות עד 36 שעות, גם אחרי סיום תחנה (open_ נמחק אז) */
  function tmpGet(plan, n) { const x = lsGet("tmp_" + plan + "_" + n, null); return x && Date.now() - x.at < 36 * 3600e3 ? x : null; }
  function tmpPut() {
    if (!BT) return;
    const d = {}; ["t1", "t2", "t3"].forEach(k => { if (BT.draft[k] != null && BT.draft[k] !== "") d[k] = BT.draft[k]; });
    lsSet("tmp_" + BT.plan + "_" + BT.n, {at: Date.now(), t1: BT.temp, t2: BT.temp2, t3: BT.temp3, d});
  }
  const TEMP = {1: ["temp", "temp", -30, 50, "טמפרטורה לפני טחינה"], 2: ["temp2", "temp2", -30, 15, "טמפרטורה אחרי טחינה"], 3: ["temp3", "temp3", -30, 30, "טמפרטורה אחרי ערבול"]};
  /* שמירה מיידית של טמפרטורה: בטלפון ובשרת (ברקע, עם תור כשאין רשת). מחזיר false אם הערך לא תקין */
  function saveTemp(k, raw, quiet) {
    const [f, key, lo, hi, name] = TEMP[k], v = numVal(raw);
    if (v == null) { if (!quiet) toast("יש להזין טמפרטורה (מספר, למשל ‎-1)"); return false; }
    if (k !== 1 && (v < lo || v > hi)) { toast(`${name} – בין ‎${lo} ל-${hi}`); return false; }
    delete BT.draft["t" + k];
    if (BT[f] === v) { tmpPut(); return true; }
    BT[f] = v; tmpPut(); saveLocal();
    bg("prod_batch_step", {p_store: STORE.id, p_batch: BT.ref, p: {[key]: +v}}, name);
    const mx = k === 1 ? ME.max_temp : k === 3 ? (ME.max_mix_temp != null ? ME.max_mix_temp : 4) : null;
    toast(mx != null && +v > mx ? `${name} מעל ${mx}° – נשלחה הודעה למנהל` : `${name} נשמרה`);
    return true;
  }
  /* סדר ההוספה למערבל (0138): רכיב / שקית נפרדת עם at_s = שניות מהפעלת המערבל */
  const atTxt = (p, base) => p.at_s != null ? `${base} · להוסיף ב-${PC.mmss(p.at_s)} מתחילת הערבול` : base;
  function mixEvents() {
    const info = BT.info || {}, secs = +info.mix_seconds || 0;
    return ((info.parts || []).filter(p => p.at_s != null && !p.shape).map(p => ({k: "w:" + p.id, name: p.name, at: +p.at_s}))
      .concat((info.bags || []).filter(b => b.at_s != null).map(b => ({k: "m:bag:" + b.id, name: b.name, at: +b.at_s}))))
      .filter(e => e.at >= 0 && (!secs || e.at < secs)).sort((a, b) => a.at - b.at);
  }
  function mixNext() {
    const el = $("#btnext"); if (!el) return;
    const secs = BT.info.mix_seconds, done = BT.left == null ? 0 : secs - BT.left, fired = BT.fired || {};
    const ev = mixEvents(), nx = ev.find(e => !fired[e.k]);
    el.innerHTML = ev.map(e => `<span class="${fired[e.k] ? "done" : e === nx ? "nx" : ""}">${PC.mmss(e.at)} ${esc(e.name)}${fired[e.k] ? " ✓" : ""}</span>`).join("")
      + (nx && timerOn ? `<b>עוד <span class="num">${PC.mmss(Math.max(0, nx.at - done))}</span>: ${esc(nx.name)}</b>` : "");
  }
  function mixFire() {
    const secs = BT.info.mix_seconds, done = secs - BT.left; BT.fired = BT.fired || {};
    const due = mixEvents().filter(e => !BT.fired[e.k] && done >= e.at);
    if (!due.length) return;
    due.forEach(e => { BT.fired[e.k] = 1; const r = document.querySelector(`.bt-row[data-k="${e.k}"]`); if (r) { r.classList.add("due"); r.scrollIntoView({block: "center", behavior: "smooth"}); } });
    beep(2); if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
    toast("להוסיף עכשיו: " + due.map(e => e.name).join(", "));
  }
  /* טיימר הערבול: התחלה / השהיה / המשך / איפוס (אפי 07/12) */
  function timerCtl() {
    const secs = BT.info.mix_seconds, run = !!timerOn, left = BT.left != null ? BT.left : secs;
    if (run) return `<button class="btn" data-tm="pause">⏸ השהיה</button><button class="btn ghost" data-tm="reset">↺ איפוס</button>`;
    if (left > 0 && left < secs) return `<button class="btn amber" data-tm="go">▶ המשך</button><button class="btn ghost" data-tm="reset">↺ איפוס</button>`;
    if (left === 0) return `<button class="btn ghost" data-tm="reset">↺ איפוס</button>`;
    return `<button class="btn" data-tm="go">▶ התחלה</button>`;
  }
  function timerDraw() {
    const c = $("#btctl"); if (c) { c.innerHTML = timerCtl(); $$("#btctl [data-tm]").forEach(b => b.onclick = () => timerOp(b.dataset.tm)); }
    const el = $("#bttimer"); if (el) { el.textContent = PC.mmss(BT.left != null ? BT.left : BT.info.mix_seconds); el.classList.toggle("done", BT.left === 0); el.classList.toggle("paused", !timerOn && BT.left > 0 && BT.left < BT.info.mix_seconds); }
    mixNext();
  }
  function timerOp(op) {
    if (op === "pause") { clearInterval(mixT); timerOn = false; }
    else if (op === "go") startTimer(BT.left > 0 && BT.left < BT.info.mix_seconds ? BT.left : null);
    else if (op === "reset") { clearInterval(mixT); timerOn = false; BT.left = null; BT.fired = {}; $$(".bt-row.due").forEach(r => r.classList.remove("due")); }
    timerDraw();
  }
  function bindBatch(S, needT2, hasMeat, needT3) {
    const {st, info} = BT;
    // מה שהוקלד ועוד לא נשמר – נשאר גם כשהמסך מצויר מחדש (למשל כשפרטי המתכון מגיעים מהשרת)
    // ונשמר בטלפון לפי המנה (tmpPut) – גם כשעוברים תחנה באמצע; ערך תקין נשמר מיד גם בשרת כשיוצאים מהשדה
    [["#bttemp", 1], ["#bttemp2", 2], ["#bttemp3", 3]].forEach(([id, k]) => {
      const el = $(id); if (!el) return;
      el.oninput = () => { BT.draft["t" + k] = el.value; tmpPut(); };
      el.onchange = () => { if (numVal(el.value) != null && saveTemp(k, el.value, true)) renderBatch(); };
    });
    timerDraw();
    $$(".bt-row").forEach(b => b.onclick = () => {
      const k = b.dataset.k, off = !!BT.checks[k];
      if (off) delete BT.checks[k]; else BT.checks[k] = "✓";
      b.classList.toggle("on", !off); b.querySelector(".bt-box").textContent = off ? "" : "✓";
      bqPush(k, off); saveLocal();
      if (k === "m:start" && !off && !timerOn) { startTimer(BT.left > 0 && BT.left < BT.info.mix_seconds ? BT.left : null); timerDraw(); }
    });
    const p1 = $("#pm1"); if (p1) p1.onclick = () => pm("#bttemp");
    const p2 = $("#pm2"); if (p2) p2.onclick = () => pm("#bttemp2");
    const p3 = $("#pm3"); if (p3) p3.onclick = () => pm("#bttemp3");
    const ts = $("#tsave"); if (ts) ts.onclick = () => { if (saveTemp(1, $("#bttemp").value)) renderBatch(); };
    const mach = $("#mach"); if (mach) mach.onchange = () => { const o = mach.selectedOptions[0]; BT.draft.machine = mach.value; if (!$("#msecs").value && o && o.dataset.s) $("#msecs").value = o.dataset.s; };
    const ms = $("#msave"); if (ms) ms.onclick = () => {
      const secs = +$("#msecs").value; if (!secs) { toast("יש להזין זמן ערבול בשניות"); return; }
      BT.info = Object.assign({}, BT.info, {mix_seconds: secs, mix_machine: $("#mach").value || BT.info.mix_machine}); saveLocal();
      bg("prod_set_machine", {p_family: BT.it.family_id, p_machine: $("#mach").value, p_secs: secs}, "זמן ערבול למוצר");
      if (ME.plan) toast("נשמר למוצר"); renderBatch();
    };
    const fe = $("#fpedit"); if (fe) fe.onclick = formerSheet;
    const fin = $("#btfin"); if (fin) fin.onclick = () => finish(needT2, hasMeat, needT3);
  }
  function saveLocal() { lsSet("open_" + BT.plan + "_" + BT.n, {at: Date.now(), b: {id: null, client_id: BT.ref, checks: BT.checks, temp: BT.temp, temp2: BT.temp2, temp3: BT.temp3, info: BT.info, status: BT.status}}); }
  function startTimer(from) {
    const secs = BT.info.mix_seconds; if (!secs) return;
    const n = from > 0 ? from : secs;
    if (!(from > 0)) BT.fired = {};
    clearInterval(mixT); BT.left = n; timerOn = true;
    const end = Date.now() + n * 1000;
    mixT = setInterval(() => {
      BT.left = Math.max(0, Math.round((end - Date.now()) / 1000));
      const el = $("#bttimer"); if (el) el.textContent = PC.mmss(BT.left);
      mixFire(); mixNext();
      if (BT.left <= 0) {
        clearInterval(mixT); timerOn = false; timerDraw();
        beep(); if (navigator.vibrate) navigator.vibrate([400, 200, 400, 200, 400]); toast("לעצור את הערבול!");
      }
    }, 250);
  }
  function beep(times) {
    try { const a = new (window.AudioContext || window.webkitAudioContext)();
      for (let i = 0; i < (times || 5); i++) { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; o.connect(g); g.connect(a.destination);
        g.gain.value = .3; o.start(a.currentTime + i * .5); o.stop(a.currentTime + i * .5 + .3); } } catch {}
  }
  function finish(needT2, hasMeat, needT3) {
    const {st, info} = BT;
    if ((!st || st === "grind") && hasMeat && BT.temp == null) { toast("חסרה טמפרטורה לפני טחינה"); return; }
    if (st === "mix" && !BT.checks["m:start"]) { toast('קודם צריך להפעיל את המערבל ולסמן "הפעלת המערבל"'); const r = document.querySelector('[data-k="m:start"]'); if (r) r.scrollIntoView({block: "center"}); return; }
    // מה שבשדה (או מה שכבר נרשם במנה); נשלח רק אם עוד לא נשמר
    let t2 = null;
    if (needT2) {
      const i = $("#bttemp2"), v = i && i.value.trim() !== "" ? numVal(i.value) : BT.temp2;
      if (v == null || v < -30 || v > 15) { $("#t2card").classList.add("err"); toast(v == null ? "חסרה טמפרטורה אחרי טחינה" : "טמפרטורה אחרי טחינה – בין ‎-30 ל-15"); return; }
      if (v !== BT.temp2) t2 = v;
    }
    let t3 = null;
    if (needT3) {
      const i = $("#bttemp3"), v = i && i.value.trim() !== "" ? numVal(i.value) : BT.temp3;
      if (v == null || v < -30 || v > 30) { $("#t3card").classList.add("err"); toast(v == null ? "חסרה טמפרטורה אחרי ערבול" : "טמפרטורה אחרי ערבול – בין ‎-30 ל-30"); return; }
      if (v !== BT.temp3) t3 = v;
    }
    const open = $$(".bt-row:not(.on)").length;
    if (open && !confirm(`יש ${open} סעיפים שלא סומנו. לסיים בכל זאת?`)) return;
    bqFlush();
    if (t2 != null) BT.temp2 = t2; if (t3 != null) BT.temp3 = t3; delete BT.draft.t2; delete BT.draft.t3; tmpPut();
    const p = {}; if (t2 != null) p.temp2 = t2; if (t3 != null) p.temp3 = t3;
    if (st) p.stage = st; else p.done = true;
    bg("prod_batch_step", {p_store: STORE.id, p_batch: BT.ref, p}, st ? `סיום ${ST_SHORT[st]}` : "סיום המנה");
    const rt = btRoute(), hasMix = rt ? rt.includes("mix") : !!info.has_spices;
    const pend = lsGet("pend", {}); const k = `${BT.plan},${BT.n}`; pend[k] = Object.assign(pend[k] || {}, st === "grind" ? {grind: true, mix: !hasMix} : st === "mix" ? {mix: true} : {status: "הסתיימה"}, st ? {[st]: true} : {});
    lsSet("pend", pend); localStorage.removeItem(LSK("open_" + BT.plan + "_" + BT.n));
    const hot = t3 != null && t3 > (ME.max_mix_temp != null ? ME.max_mix_temp : 4);
    toast((hot ? `טמפרטורה אחרי ערבול מעל ${ME.max_mix_temp != null ? ME.max_mix_temp : 4}° – נשלחה הודעה למנהל. ` : "") + (st && st !== "pack" ? "נשמר – המנה עוברת לעמדה הבאה" : "המנה הסתיימה"));
    guard(false); location.hash = st ? `#production:st=${st}` : "#production:plan";
  }
  /* פרמטרים לעיצוב לפי השיטה במתכון (recipes.shaping): מעצבת / מעצבת + משטחת / ידני / בלי עיצוב. g חסר = מעצבת (פורמט ישן) */
  function formerBox(info, X) {
    const sh = X.shaping || null, groups = sh && SHAPING_G[sh] ? SHAPING_G[sh] : ["former", "flat", "manual"];
    if (sh === "none") return `<p class="mut">בלי עיצוב (לפי המתכון)</p>`;
    const all = info.former_params || [], gOf = x => x.g || "former";
    const parts = groups.map(g => [g, all.filter(x => gOf(x) === g && String(x.v ?? "") !== "")]).filter(([g, l]) => l.length || (sh && g === groups[0]));
    const title = sh ? (sh === "manual" ? "עיצוב ידני" : sh === "former_flat" ? "מעצבת ומשטחת" : "פרמטרים במעצבת") : "פרמטרים במעצבת";
    return `<div class="bt-fp"><b>${title}</b>${parts.some(([, l]) => l.length) ? parts.map(([g, l]) => l.length ? `${parts.length > 1 ? `<p class="bt-sub">${FG[g]}</p>` : ""}<table class="bt-fpt">${l.map(x => `<tr><td>${esc(x.k)}</td><td class="num">${esc(x.v)}</td></tr>`).join("")}</table>` : "").join("")
        : `<p class="mut">עוד לא הוזנו פרמטרים למוצר הזה</p>`}
      ${info.former_photo ? `<img class="bt-fpimg" src="${esc(info.former_photo)}" alt="צילום הלוח">` : ""}
      ${ME.plan || ME.recipes ? `<button class="btn" id="fpedit">עדכון פרמטרים</button>` : ""}</div>`;
  }
  function formerSheet() {
    // שומרים את הקבוצה (g) של כל פרמטר – מסך המתכונים מחלק לפיה (מעצבת / משטחת / ידני)
    const sh = (BT.extra || {}).shaping, defG = sh === "manual" ? "manual" : "former";
    const rows = (BT.info.former_params || []).map(x => ({k: x.k, v: x.v, g: x.g || "former"}));
    const gSel = (i, g) => `<select data-i="${i}" data-f="g" aria-label="קבוצה">${Object.entries(FG).map(([k, n]) => `<option value="${k}" ${k === g ? "selected" : ""}>${n}</option>`).join("")}</select>`;
    const draw = () => {
      openSheet(`<h3>פרמטרים לעיצוב – ${esc(BT.info.name)}</h3><p class="mut">שם הפרמטר (כמו על הלוח), הערך, ולאיזו מכונה</p>
        <div class="fp-rows">${rows.map((r, i) => `<div class="fp-r fp-r3"><input data-i="${i}" data-f="k" placeholder="למשל cm³ (נפח מנה)" value="${esc(r.k)}"><input data-i="${i}" data-f="v" placeholder="ערך" value="${esc(r.v)}">${gSel(i, r.g)}</div>`).join("")}</div>
        <button class="btn" id="fpadd">+ עוד פרמטר</button><button class="btn amber mob-big" id="fpsave">שמירה</button><button class="btn ghost" onclick="closeSheet()">ביטול</button>`);
      $$(".fp-r input, .fp-r select").forEach(i => (i.tagName === "SELECT" ? i.onchange = () => { rows[+i.dataset.i].g = i.value; } : i.oninput = () => { rows[+i.dataset.i][i.dataset.f] = i.value; }));
      $("#fpadd").onclick = () => { rows.push({k: "", v: "", g: defG}); draw(); };
      $("#fpsave").onclick = async () => {
        const list = rows.filter(r => r.k.trim()).map(r => ({k: r.k.trim(), v: r.v.trim(), g: r.g || "former"}));
        try { await rpc("prod_former_params", {p_family: BT.it.family_id, p_spec: BT.info.spec ? BT.info.spec.id : null, p_params: list});
          BT.info = Object.assign({}, BT.info, {former_params: list}); saveLocal(); closeSheet(); renderBatch(); toast("נשמר"); }
        catch (e) { toast(e.message); }
      };
    };
    draw();
  }

  /* =============================== תחנת תבלינים (spScreen / spBag) =============================== */
  let SPQ = [], spT = null, SP = null;
  function spFlush() {
    clearTimeout(spT); if (!SPQ.length || !SP) return;
    bg("prod_spice_step", {p_store: STORE.id, p_plan: SP.plan, p_n: SP.n, p: {ops: SPQ}}, "סימוני תבלינים"); SPQ = [];
  }
  window.addEventListener("hashchange", spFlush);
  async function spices(date) {
    const m = await me();
    if (!m.spices) { $("#v").innerHTML = head("תחנת תבלינים", KH()) + `<p class="mut">אין לך הרשאה לתחנת התבלינים.</p></div>`; return; }
    const d = date || ME.today;
    $("#v").innerHTML = head("תחנת תבלינים", KH()) + `<div class="empty">טוען…</div></div>`;
    await cached("sp_" + d, "prod_spice_day", {p_store: STORE.id, p_date: d}, r => {
      const bagsLocal = lsGet("bags", {});
      const left = r.items.reduce((a, it) => a + it.list.filter(l => (bagsLocal[`${it.id},${l.n}`] || l.status) !== "מוכנה").length, 0);
      $("#v").innerHTML = head("תחנת תבלינים", KH()) + `<p class="pl-sum">${left ? `נשארו <b class="num">${left}</b> שקיות להכין` : "כל השקיות מוכנות ✓"}</p>` +
        daysBar(r.days, d, x => `#production:sp=${x}`) +
        (r.items.length ? r.items.map(it => `<div class="pl-item"><h3>${it.order}. ${esc(it.product)}</h3>
          <p class="mut"><span class="num">${it.batches}</span> מנות × <span class="num">${qn(it.info.batch_kg)}</span> ק"ג · שקית: <span class="num">${qn(it.info.spice_kg)}</span> ק"ג${(it.info.bags || []).length ? ` + ${it.info.bags.length === 1 ? "שקית נפרדת" : `${it.info.bags.length} שקיות נפרדות`} (${it.info.bags.map(b => esc(b.name)).join(", ")})` : ""}${it.notes ? `<br>הערה: ${esc(it.notes)}` : ""}</p>
          <div class="pl-bts">${it.list.map(l => { const s = bagsLocal[`${it.id},${l.n}`] || l.status;
            return `<a class="pl-bt ${s === "מוכנה" ? "fin" : s === "בהכנה" ? "run" : ""}" href="#production:bag=${it.id},${l.n},${d}">שקית ${l.n}${s === "מוכנה" ? " ✓" : s === "בהכנה" ? " · בהכנה" : ""}</a>`; }).join("")}</div></div>`).join("")
          : `<div class="empty">אין שקיות תבלינים להכין ל${dayLong(d)}</div>`) + `</div>`;
      qDraw();
    });
  }
  async function bag(arg) {
    await me();
    const [planId, nStr, d] = arg.split(","); const n = +nStr;
    const r = lsGet("c_sp_" + d, null) || await rpc("prod_spice_day", {p_store: STORE.id, p_date: d});
    const it = r.items.find(x => x.id === planId);
    if (!it) { $("#v").innerHTML = head("שקית", `#production:sp=${d}`) + `<p class="mut">השקית לא נמצאה</p></div>`; return; }
    const l = it.list.find(x => x.n === n) || {checks: {}};
    SP = {plan: planId, n, d, it, checks: Object.assign({}, l.checks), status: (lsGet("bags", {})[`${planId},${n}`]) || l.status, lots: lsGet("splots", {})};
    const draw = () => {
      const ready = SP.status === "מוכנה", info = it.info;
      $("#v").innerHTML = head(`${esc(it.product)} – שקית ${n} מתוך ${it.batches}`, `#production:sp=${d}`) +
        `<div class="bt-pct"><span>משקל המנה <b class="num">${qn(info.batch_kg)} ק"ג</b></span><span>אחוז המנה <b class="num">${qn(info.pct_of_full)}%</b></span></div>
        <div class="bt-sec"><h3>שקילת תבלינים – מנה של ${qn(info.batch_kg)} ק"ג</h3>${ready ? `<span class="tag ok">מוכנה ✓</span>` : ""}
        ${(info.spices || []).map(s => { const k = "s:" + s.id, on = !!SP.checks[k], lx = spLotTxt(s);
          return `<button class="bt-row ${on ? "on" : ""}" data-k="${esc(k)}"><span class="bt-box">${on ? "✓" : ""}</span><span class="bt-n"><b>${esc(s.name)}</b>${lx ? `<small class="sp-lot ${lx.cls}">${esc(lx.txt)}</small>` : ""}</span><span class="bt-q num">${kg(s.kg)}</span></button>`; }).join("")}
        <p class="bt-total">סה"כ בשקית <b class="num">${kg(info.spice_kg)}</b></p></div>
        ${(info.bags || []).length ? `<div class="bt-sec"><h3>שקיות נפרדות – כל תבלין בשקית משלו (נכנס למערבל בזמן אחר)</h3>${info.bags.map(s => { const k = "b:" + s.id, on = !!SP.checks[k], lx = spLotTxt(s);
          return `<button class="bt-row ${on ? "on" : ""}" data-k="${esc(k)}"><span class="bt-box">${on ? "✓" : ""}</span><span class="bt-n"><b>${esc(s.name)}</b><small>שקית נפרדת${s.at_s != null ? ` · נכנס ב-${PC.mmss(s.at_s)} של הערבול` : ""}</small>${lx ? `<small class="sp-lot ${lx.cls}">${esc(lx.txt)}</small>` : ""}</span><span class="bt-q num">${kg(s.kg)}</span></button>`; }).join("")}</div>` : ""}
        ${(info.side || []).length ? `<div class="bt-sec"><h3>לבדוק שיש – לא לשקית (נכנס בעיצוב):</h3>${info.side.map(s => { const k = "x:" + s.id, on = !!SP.checks[k];
          return `<button class="bt-row ${on ? "on" : ""}" data-k="${esc(k)}"><span class="bt-box">${on ? "✓" : ""}</span><span class="bt-n"><b>${esc(s.name)}</b></span><span class="bt-q num">${kg(s.kg)}</span></button>`; }).join("")}</div>` : ""}
        ${ready ? `<button class="btn ghost mob-big" id="spundo">ביטול הסימון "מוכנה"</button>`
          : `<button class="btn amber mob-big pl-fin" id="spdone">השקית מוכנה</button><p class="mut">באישור השקית התבלינים יורדים מהמלאי</p>`}</div>`;
      qDraw();
      $$(".bt-row").forEach(b => b.onclick = () => {
        const k = b.dataset.k, off = !!SP.checks[k];
        if (off) delete SP.checks[k]; else SP.checks[k] = "✓";
        if (!ready) SP.status = "בהכנה";
        SPQ.push({k, off}); clearTimeout(spT); spT = setTimeout(spFlush, 4000);
        b.classList.toggle("on", !off); b.querySelector(".bt-box").textContent = off ? "" : "✓";
      });
      const dn = $("#spdone"); if (dn) dn.onclick = () => {
        const miss = (info.spices || []).filter(s => !SP.checks["s:" + s.id]).length + (info.bags || []).filter(s => !SP.checks["b:" + s.id]).length;
        if (miss && !confirm(`יש ${miss} תבלינים שלא סומנו. לסמן את השקית כמוכנה בכל זאת?`)) return;
        spFlush(); bg("prod_spice_step", {p_store: STORE.id, p_plan: planId, p_n: n, p: {done: true}}, "שקית מוכנה");
        const bl = lsGet("bags", {}); bl[`${planId},${n}`] = "מוכנה"; lsSet("bags", bl);
        toast(`שקית ${n} של ${it.product} מוכנה`); location.hash = `#production:sp=${d}`;
      };
      const un = $("#spundo"); if (un) un.onclick = () => {
        if (!confirm('לבטל את הסימון "מוכנה"?\nהתבלינים כבר ירדו מהמלאי ולא יחזרו (הם מעורבבים). אם השקית לא הוכנה באמת – לעדכן את המנהל לספירה.')) return;
        bg("prod_spice_step", {p_store: STORE.id, p_plan: planId, p_n: n, p: {undo: true}}, "ביטול שקית מוכנה");
        const bl = lsGet("bags", {}); bl[`${planId},${n}`] = "בהכנה"; lsSet("bags", bl); SP.status = "בהכנה"; draw();
      };
    };
    draw();
    // תוקף התבלינים (0149a): מהזיכרון מיד, מהשרת ברקע – ואז מציירים שוב (הסימונים נשמרים ב-SP)
    const raws = (it.info.spices || []).concat(it.info.bags || []).map(s => s.raw_material_id).filter(Boolean);
    if (raws.length) rpc("prod_spice_lots", {p_store: STORE.id, p_raw: [...new Set(raws)]}).then(x => {
      if (!x || !SP || SP.plan !== planId || SP.n !== n) return;
      SP.lots = Object.assign({}, lsGet("splots", {}), x); lsSet("splots", SP.lots);
      if (location.hash.includes("bag=")) draw();
    }).catch(() => {});
  }
  /* "תוקף 01/03/27" לתבלין: האצווה שלוקחים עכשיו (הכי קרובה לפוג שנשארה), ואם לא מספיקה למנה – גם הבאה. הצגה בלבד (אפי 07/12) */
  function spLotTxt(s) {
    const L = SP && SP.lots && s.raw_material_id ? SP.lots[s.raw_material_id] : null;
    if (!L) return null;
    const lots = L.lots || [], dm = x => x ? PX.dmy(String(x).slice(0, 10)) : "";
    if (!lots.length) return {txt: "לפי המערכת אין במלאי", cls: "mut"};
    const a = lots[0], dd = a.exp ? PX.daysTo(String(a.exp).slice(0, 10), ME.today) : null;
    let txt = a.exp ? `תוקף ${dm(a.exp)}` : "תוקף לא ידוע – לבדוק על השק", cls = a.exp ? "" : "unk";
    if (dd != null && dd < 0) { txt = `פג תוקף ${dm(a.exp)}! לא להשתמש`; cls = "bad"; }
    else if (dd != null && dd <= 30) { txt += ` (עוד ${dd} ימים)`; cls = "warn"; }
    const b = lots[1];
    if (b && +a.left < +s.kg) txt += ` · נשאר ממנה ${qn(a.left)} ק"ג, אחר כך ${b.exp ? "תוקף " + dm(b.exp) : "בלי תוקף ידוע"}`;
    return {txt, cls};
  }

  /* =============================== תכנון ייצור (pmScreen) =============================== */
  let PM = null;
  async function pmScreen(date) {
    const m = await me();
    if (!m.plan) { $("#v").innerHTML = head("תכנון ייצור") + `<p class="mut">רק מי שיש לו הרשאת תכנון.</p></div>`; return; }
    // שינויים שלא נשמרו לא הולכים לאיבוד: הם נשמרים כטיוטה במכשיר (pmDraftSave) וחוזרים כשנכנסים שוב ליום הזה
    const d = date || addDays(ME.today, 1);
    $("#v").innerHTML = head("תכנון ייצור") + `<div class="empty">טוען…</div></div>`;
    await pmLoad(d);
    if (!pmPollT) pmPollT = setInterval(pmPoll, 15000);
  }
  async function pmLoad(d, keepCal) {
    const [r, ids] = await Promise.all([rpc("prod_plan_get", {p_store: STORE.id, p_date: d}),
      rpc("prod_plan_ids", {p_store: STORE.id, p_date: d}).catch(() => null)]);
    PM = {date: d, rows: r.rows.map(x => Object.assign({}, x)), products: r.products, month: r.month, dirty: false,
      cal: keepCal && PM ? PM.cal : d.slice(0, 7), sig: ids ? pmSig(ids) : null,
      selId: keepCal && PM && PM.sel ? PM.sel.id : null};
    PM.sel = PM.selId ? PM.rows.find(x => x.id === PM.selId) || null : null;    // רענון מהשרת – השורה המסומנת נשארת מסומנת
    const dr = pmDraftGet(d);
    if (dr && Array.isArray(dr.rows)) { PM.rows = dr.rows; PM.dirty = true; PM.restored = dr.at; }   // טיוטה שלא נשמרה – חוזרת למסך
    pmRender();
  }
  /* טיוטת התוכנית במכשיר: כל שינוי שלא נשמר נכתב מיד; נמחקת רק אחרי שמירה מוצלחת או "ביטול השינויים" */
  const pmDraftKey = d => `sa_pl_plan_draft_${STORE.id}_${d}`;
  function pmDraftGet(d) { try { return JSON.parse(localStorage.getItem(pmDraftKey(d)) || "null"); } catch { return null; } }
  function pmDraftSave() {
    if (!PM || !PM.dirty) return;
    try { localStorage.setItem(pmDraftKey(PM.date), JSON.stringify({at: new Date().toISOString(), rows: PM.rows.map(r => { const o = Object.assign({}, r); delete o.bad; return o; })})); }
    catch { /* מצב פרטי / אין מקום */ }
  }
  function pmDraftDrop(d) { try { localStorage.removeItem(pmDraftKey(d)); } catch { /* */ } }
  // בדיקת שורה לפני שליחה: מחזיר {f: שדה, msg} או null
  const PM_PCT_MAX = 9999;
  function pmBad(r) {
    const name = (prodBy(r.family_id) || {}).name || r.product || "שורה";
    if (!r.family_id) return {f: "product", msg: (r.product || "").trim() ? `מוצר לא מוכר: ${r.product}. בחר מוצר מהרשימה.` : "בחר מוצר מהרשימה"};
    const b = +r.batches; if (!(b >= 1) || b !== Math.floor(b)) return {f: "batches", msg: `מספר מנות ל${name} – מספר שלם, 1 ומעלה`};
    const p = r.pct == null || r.pct === "" ? 100 : +r.pct;
    if (!(p > 0) || p > PM_PCT_MAX) return {f: "pct", msg: `אחוז מהמנה ל${name} – בין 1 ל-${PM_PCT_MAX.toLocaleString("he-IL")} (הוזן ${r.pct})`};
    return null;
  }
  /* סדר העבודה: חצים בכל שורה, נשמר מיד (prod_plan_order), ומי שצופה במקביל מתעדכן (pmPoll) */
  let pmPollT = null, pmOT = null, pmBusy = 0, pmLongAt = 0;
  const pmSig = rows => rows.map(x => x.id + "@" + x.at).join(",");
  const pmOnScreen = () => /^#production:pm(=|$)/.test(location.hash) && PM && $(".pm-t");
  function pmMove(i, to) {
    if (to < 0 || to >= PM.rows.length || to === i) return;
    const [r] = PM.rows.splice(i, 1); PM.rows.splice(to, 0, r);
    PM.rows.forEach((x, k) => { x.order = k + 1; });
    PM.sel = r; pmRender();
    const tr = $(`.pm-t tr[data-row="${to}"]`);
    if (tr) { tr.classList.add("pm-moved"); tr.scrollIntoView({block: "nearest"}); }
    if (!PM.rows.some(x => x.id)) return;           // רק שורות חדשות – נשמרות עם "שמירת התוכנית"
    clearTimeout(pmOT); pmOT = setTimeout(pmOrderSave, 400);   // כמה לחיצות ברצף → שמירה אחת
  }
  function pmSelDraw() {     // סימון השורה והמצב של החצים – בלי לצייר את הטבלה מחדש
    const i = PM.rows.indexOf(PM.sel), up = $("#pmup"); if (!up) return;
    $$(".pm-t tr[data-row]").forEach(tr => tr.classList.toggle("pm-sel", +tr.dataset.row === i));
    up.disabled = i <= 0; $("#pmtop").disabled = i <= 0; $("#pmdn").disabled = i < 0 || i >= PM.rows.length - 1;
    const p = i >= 0 ? (prodBy(PM.sel.family_id) || {name: PM.sel.product}) : null;
    $("#pmselname").innerHTML = i < 0 ? `<span class="mut">סמן שורה בטבלה ואז הזז אותה בחצים</span>`
      : `נבחר: <b>${esc(p.name || "שורה חדשה")}</b> · מקום <b class="num">${i + 1}</b> מתוך <b class="num">${PM.rows.length}</b>`;
  }
  async function pmOrderSave() {
    pmOT = null; const date = PM.date, ids = PM.rows.filter(x => x.id).map(x => x.id);
    pmBusy++;
    try {
      const r = await rpc("prod_plan_order", {p_store: STORE.id, p_date: date, p_ids: ids});
      if (PM && PM.date === date && !pmOT) PM.sig = pmSig(r.rows);
    } catch (e) { toast(`הסדר לא נשמר – ${e.message}. בדוק חיבור ולחץ שוב על החץ.`); }
    finally { pmBusy--; }
  }
  async function pmPoll() {
    if (!pmOnScreen()) { clearInterval(pmPollT); pmPollT = null; return; }
    if (document.hidden || pmOT || pmBusy) return;
    const a = document.activeElement; if (a && a.closest && a.closest(".pm-t") && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;  // באמצע הקלדה
    const date = PM.date; let rows;
    try { rows = await rpc("prod_plan_ids", {p_store: STORE.id, p_date: date}); } catch { return; }
    if (!pmOnScreen() || PM.date !== date || pmOT || pmBusy || pmSig(rows) === PM.sig) return;
    if (!PM.dirty) { await pmLoad(date, true); return; }      // אין שינויים אצלי – טוענים את מה שבשרת
    // יש אצלי שינויים שלא נשמרו – מיישרים רק את הסדר של השורות השמורות, השאר נשאר במקום
    const pos = new Map(rows.map((x, k) => [x.id, k])), saved = PM.rows.filter(x => x.id && pos.has(x.id)).sort((p, q) => pos.get(p.id) - pos.get(q.id));
    let k = 0; PM.rows = PM.rows.map(x => (x.id && pos.has(x.id)) ? saved[k++] : x);
    PM.rows.forEach((x, n) => { x.order = n + 1; }); PM.sig = pmSig(rows); pmRender();
  }
  const prodBy = id => PM.products.find(p => p.family_id === id);
  function pmRender() {
    const cols = [];  // רכיבים בטבלה – לפי סדר: בשר, ירק, נוזל, אחר; בכל קבוצה מהגדול לקטן לפי סה"כ היום
    const tot = {}, kinds = {}, names = {};
    PM.rows.forEach(r => { const p = prodBy(r.family_id); if (!p) return; const c = PC.planRow(p, r);
      p.parts.forEach(x => { tot[x.id] = (tot[x.id] || 0) + (c.q[x.id] || 0); kinds[x.id] = x.kind; names[x.id] = x.name; }); });
    const order = {meat: 0, vegetable: 1, liquid: 2};
    Object.keys(tot).sort((a, b) => ((order[kinds[a]] ?? 3) - (order[kinds[b]] ?? 3)) || tot[b] - tot[a]).forEach(id => cols.push(id));
    let sumKg = 0, sumSp = 0;
    const body = PM.rows.map((r, i) => {
      const p = prodBy(r.family_id), c = p ? PC.planRow(p, r) : null; if (c) { sumKg += c.tot; sumSp += c.spice; }
      const locked = r.started > 0, bad = pmBad(r), bf = bad && (bad.f !== "product" || PM.tried) ? bad.f : "";
      const bc = f => bf === f ? ` pm-badf" aria-invalid="true" title="${esc(bad.msg)}` : "";
      return `<tr data-row="${i}" class="${r === PM.sel ? "pm-sel" : ""}"><td class="pm-ord"><b class="num">${i + 1}</b></td>
        <td class="pm-prod"><input class="${bc("product")}" list="pm-dl" data-i="${i}" data-f="product" value="${esc(p ? p.name : r.product || "")}" ${locked ? `disabled title="כבר התחילו לייצר"` : ""}>
          ${!p && r.product ? `<small class="tag-err">מוצר לא מוכר</small>` : ""}
          ${p && p.specs.length ? `<select data-i="${i}" data-f="spec_id" ${locked ? "disabled" : ""}><option value="">ברירת מחדל (כמו היום)</option>${p.specs.map(s => `<option value="${s.id}" ${s.id === r.spec_id ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select>` : ""}</td>
        <td class="num">${p ? p.version : ""}</td><td class="num mut">${c ? qn(c.tot) : ""}</td><td class="num mut">${p ? qn(p.full_kg) : ""}</td>
        <td><input class="num pm-n${bc("batches")}" data-i="${i}" data-f="batches" inputmode="numeric" value="${r.batches ?? ""}">${bf === "batches" ? `<small class="pm-badm">מספר שלם, 1+</small>` : ""}</td>
        <td><input class="num pm-n${bc("pct")}" data-i="${i}" data-f="pct" inputmode="decimal" placeholder="100" value="${r.pct != null && r.pct !== "" && +r.pct !== 100 ? esc(String(r.pct)) : ""}">${bf === "pct" ? `<small class="pm-badm">1 עד ${PM_PCT_MAX.toLocaleString("he-IL")}</small>` : ""}</td>
        <td class="num mut">${c ? qn(c.act) : ""}</td>
        <td><textarea data-i="${i}" data-f="notes" rows="1">${esc(r.notes || "")}</textarea></td>
        ${cols.map(id => `<td class="num">${c && c.q[id] ? qn(c.q[id]) : "–"}</td>`).join("")}<td class="num">${c ? qn(c.spice) : ""}</td>
        <td>${locked ? `<span class="tag">${r.started} התחילו</span>` : ""}<button class="link" data-del="${i}" aria-label="הסרה">✕</button></td></tr>`;
    }).join("");
    const [y, mo] = PM.cal.split("-").map(Number), first = new Date(y, mo - 1, 1), days = new Date(y, mo, 0).getDate();
    let cal = `<div class="pm-cal"><div class="pm-ch"><button class="link" id="pmprev">‹ הקודם</button><b>${first.toLocaleDateString("he-IL", {month: "long", year: "numeric"})}</b><button class="link" id="pmnext">הבא ›</button></div><div class="pm-g">${DOW.map(x => `<span class="mut">${x.replace("׳", "'")}</span>`).join("")}`;
    for (let i = 0; i < first.getDay(); i++) cal += `<span></span>`;
    for (let dd = 1; dd <= days; dd++) { const s = `${PM.cal}-${String(dd).padStart(2, "0")}`;
      cal += `<a class="pm-d ${s === PM.date ? "on" : ""} ${s === ME.today ? "today" : ""}" href="#production:pm=${s}"><span class="num">${dd}</span>${PM.month[s] ? `<small>${PM.month[s]} מוצרים</small>` : ""}</a>`; }
    cal += `</div></div>`;
    $("#v").innerHTML = head("תכנון ייצור") + cal + `<h3>תוכנית ל${dayLong(PM.date)}</h3>${PM.dirty ? `<p class="mob-note pm-draft">${PM.restored
        ? `החזרתי שינויים שלא נשמרו מ־<b class="num">${new Date(PM.restored).toLocaleString("he-IL", {day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"})}</b>. בדוק ולחץ "שמירת התוכנית".`
        : `יש שינויים שלא נשמרו – הם שמורים כטיוטה במכשיר הזה עד שתלחץ "שמירת התוכנית".`} <button class="link" id="pmdiscard">ביטול השינויים</button></p>` : ""}
      ${PM.err ? `<p class="pm-err" role="alert">${esc(PM.err)}</p>` : ""}
      <datalist id="pm-dl">${PM.products.map(p => `<option value="${esc(p.name)}"></option>`).join("")}</datalist>
      ${PM.rows.length > 1 ? `<div class="pm-move"><button class="pm-ar" id="pmup" aria-label="למעלה (לחיצה ארוכה – לראש הרשימה)">▲</button><button class="pm-ar" id="pmdn" aria-label="למטה">▼</button>
        <button class="btn ghost pm-top" id="pmtop">לראש הרשימה</button><span class="pm-selname" id="pmselname"></span></div>` : ""}
      <div class="pm-wrap"><table class="pm-t"><thead><tr><th>סדר העבודה</th><th>מוצר</th><th>גרסה</th><th>סה"כ כמות לייצר (ק"ג)</th><th>גודל מנה מלאה</th><th>מספר מנות</th><th>אחוז מהמנה</th><th>גודל מנה בפועל</th><th>הערות</th>
        ${cols.map(id => `<th class="k-${kinds[id]}">${esc(names[id])}</th>`).join("")}<th>תבלינים (סה"כ)</th><th></th></tr>
        <tr class="pm-sum"><td></td><td>סה"כ</td><td></td><td class="num">${qn(sumKg)}</td><td colspan="5"></td>${cols.map(id => `<td class="num">${qn(tot[id])}</td>`).join("")}<td class="num">${qn(sumSp)}</td><td></td></tr></thead>
        <tbody>${body || `<tr><td colspan="${11 + cols.length}" class="empty">אין מוצרים בתוכנית ליום הזה</td></tr>`}</tbody></table></div>
      <div class="pm-bar"><button class="btn" id="pmadd">+ הוספת מוצר</button></div>
      <div class="pm-bar"><button class="btn amber mob-big" id="pmsave">שמירת התוכנית</button><button class="btn ghost" id="pmprint">הדפסת תוכנית</button></div>
      ${PM.rows.some(r => r.id) ? `<div class="pm-bar"><button class="btn" id="pmmove">העברת היום לתאריך אחר</button><button class="btn danger" id="pmdelday">מחיקת יום הייצור</button></div><div id="pmpanel"></div>` : ""}</div>`;
    qDraw(); pmBind(); pmDraftSave();
  }
  function pmBind() {
    const dc = $("#pmdiscard"); if (dc) dc.onclick = async () => {
      if (!confirm("לבטל את כל השינויים שלא נשמרו ולחזור לתוכנית השמורה?")) return;
      pmDraftDrop(PM.date); await pmLoad(PM.date, true);
    };
    $$(".pm-t [data-f]").forEach(el => el.onchange = () => {
      const r = PM.rows[+el.dataset.i], f = el.dataset.f;
      if (f === "product") { const p = PM.products.find(x => x.name === el.value.trim()); r.product = el.value.trim(); r.family_id = p ? p.family_id : null; r.spec_id = null; }
      else if (f === "spec_id") r.spec_id = el.value || null;
      else if (f === "notes") r.notes = el.value;
      else r[f] = el.value === "" ? (f === "pct" ? 100 : null) : +String(el.value).replace(",", ".");
      PM.dirty = true; PM.err = null; pmRender();
    });
    $$("[data-del]").forEach(b => b.onclick = () => {
      const r = PM.rows[+b.dataset.del];
      if (r.started && !confirm(`כבר התחילו לייצר ${r.started} מנות של ${r.product}. השורה תסומן "בוטל" אחרי השמירה. להמשיך?`)) return;
      PM.rows.splice(+b.dataset.del, 1); PM.dirty = true; pmRender();
    });
    // סדר העבודה: מסמנים שורה (נגיעה בה), והחצים שמעל הטבלה מזיזים אותה. השורה נשארת מסומנת בזמן שהיא זזה.
    $$(".pm-t tr[data-row]").forEach(tr => {
      const pick = () => { if (PM.rows[+tr.dataset.row] !== PM.sel) { PM.sel = PM.rows[+tr.dataset.row]; pmSelDraw(); } };
      tr.addEventListener("click", e => { if (!e.target.closest("[data-del]")) pick(); });
      tr.addEventListener("focusin", pick);     // נכנסו לשדה בשורה – גם מסמן, בלי לצייר מחדש (המקלדת נשארת)
    });
    const up = $("#pmup");
    if (up) {
      const at = () => PM.rows.indexOf(PM.sel);
      const fresh = () => Date.now() - pmLongAt > 800;   // אחרי לחיצה ארוכה – השחרור לא מזיז שוב
      let lt = null; const stop = () => { clearTimeout(lt); lt = null; up.classList.remove("hold"); };
      up.onpointerdown = () => { if (up.disabled) return; up.classList.add("hold"); lt = setTimeout(() => { stop(); pmLongAt = Date.now(); pmMove(at(), 0); }, 600); };
      up.onpointerup = up.onpointerleave = up.onpointercancel = stop;
      up.oncontextmenu = e => e.preventDefault();
      up.onclick = () => { if (fresh()) pmMove(at(), at() - 1); };
      $("#pmdn").onclick = () => { if (fresh()) pmMove(at(), at() + 1); };
      $("#pmtop").onclick = () => pmMove(at(), 0);
      pmSelDraw();
    }
    $("#pmadd").onclick = () => { PM.rows.push({order: PM.rows.length + 1, batches: 1, pct: 100}); PM.dirty = true; pmRender();
      const ins = $$('[data-f="product"]'); if (ins.length) ins[ins.length - 1].focus(); };
    $("#pmprev").onclick = () => { const [y, m] = PM.cal.split("-").map(Number); const d = new Date(y, m - 2, 1); PM.cal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; pmRender(); };
    $("#pmnext").onclick = () => { const [y, m] = PM.cal.split("-").map(Number); const d = new Date(y, m, 1); PM.cal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; pmRender(); };
    $("#pmsave").onclick = async () => {
      PM.rows = PM.rows.filter(r => r.family_id || (r.product || "").trim());     // שורה ריקה לגמרי – לא נשמרת
      PM.rows.forEach((r, i) => { r.order = i + 1; });                           // הסדר = המיקום בטבלה
      // בדיקה לפני שליחה: השורה הבעייתית מסומנת, השדה מסומן באדום, והשינויים נשארים (וגם בטיוטה)
      PM.tried = true;
      const i = PM.rows.findIndex(r => pmBad(r));
      if (i >= 0) {
        const bad = pmBad(PM.rows[i]); PM.err = bad.msg; PM.sel = PM.rows[i]; pmRender();
        const el = $(`.pm-t [data-i="${i}"][data-f="${bad.f}"]`); if (el) { el.scrollIntoView({block: "center"}); el.focus(); }
        toast(bad.msg); return;
      }
      const b = $("#pmsave"); b.disabled = true; b.textContent = "שומר…";
      const date = PM.date;
      try {
        await rpc("prod_plan_save", {p_store: STORE.id, p_date: date, p_rows: PM.rows.map(r => ({id: r.id || null, order: r.order, family_id: r.family_id,
          batches: r.batches, pct: r.pct === "" || r.pct == null ? 100 : r.pct, notes: r.notes || null, spec_id: r.spec_id || null,
          product: (prodBy(r.family_id) || {}).name || r.product}))});
        pmDraftDrop(date); PM.dirty = false; PM.err = null; PM.tried = false; PM.restored = null;
        toast(`תוכנית הייצור ל-${date.split("-").reverse().join("/")} נשמרה`); pmScreen(date);
      } catch (e) {
        // השמירה נכשלה – שום דבר לא נמחק מהמסך; השינויים נשארים בטיוטה במכשיר
        PM.err = `התוכנית לא נשמרה: ${e.message}. השינויים שלך לא נמחקו – תקן ולחץ שוב "שמירת התוכנית".`;
        pmRender(); toast("התוכנית לא נשמרה – השינויים נשארו במסך");
      }
    };
    $("#pmprint").onclick = () => printPlan();
    const mv = $("#pmmove"); if (mv) mv.onclick = () => {
      if (PM.dirty) { toast("קודם שמור את השינויים"); return; }
      const started = PM.rows.reduce((a, r) => a + (r.started || 0), 0);
      $("#pmpanel").innerHTML = `<div class="pm-panel"><p>לאיזה תאריך להעביר את כל התוכנית של ${dayLong(PM.date)}? גם ${started} המנות שכבר התחילו יעברו איתה.</p>
        <input type="date" id="pmto"><button class="btn amber" id="pmgo">העברה</button></div>`;
      $("#pmgo").onclick = async () => { const to = $("#pmto").value; if (!to) return;
        try { await rpc("prod_plan_dayop", {p_store: STORE.id, p_op: "move", p_date: PM.date, p_to: to}); toast(`התוכנית הועברה ל-${to.split("-").reverse().join("/")}`); location.hash = "#production:pm=" + to; }
        catch (e) { toast(e.message); } };
    };
    const dl = $("#pmdelday"); if (dl) dl.onclick = () => {
      const started = PM.rows.reduce((a, r) => a + (r.started || 0), 0);
      $("#pmpanel").innerHTML = `<div class="pm-panel bad"><p><b>למחוק לגמרי את התוכנית של ${dayLong(PM.date)}?</b></p><p>${PM.rows.length} מוצרים, וגם ${started} מנות שכבר התחילו לייצר.</p>
        <p class="mut">התוכנית לא נמחקת מהמערכת – היא מסומנת "בוטל" ונשארת בהיסטוריה.</p><button class="btn danger" id="pmdelok">כן, למחוק</button><button class="btn ghost" id="pmdelno">ביטול</button></div>`;
      $("#pmdelno").onclick = () => { $("#pmpanel").innerHTML = ""; };
      $("#pmdelok").onclick = async () => { try { await rpc("prod_plan_dayop", {p_store: STORE.id, p_op: "delete", p_date: PM.date}); toast("יום הייצור נמחק"); pmScreen(PM.date); } catch (e) { toast(e.message); } };
    };
  }

  /* =============================== הדפסות (planPrint / pmPrint) =============================== */
  /* הדפסה בתוך אותו דף (06/12): window.open פתח חלון/לשונית חדשה – בטלפון ובאפליקציה המותקנת זה "זרק" את העובד מהמסך
     (והשינויים שלא נשמרו נשארו מאחור). עכשיו: דף ההדפסה נבנה בתוך הדף, מסתירים את כל השאר רק בהדפסה, ומוחקים אחרי. */
  function printHtml(title, head, rows, total) {
    document.getElementById("pp-sheet")?.remove(); document.getElementById("pp-style")?.remove();
    const st = document.createElement("style"); st.id = "pp-style";
    st.textContent = `@media screen{#pp-sheet{display:none}}
      @media print{@page{size:landscape;margin:10mm}body>*:not(#pp-sheet){display:none!important}body{background:#fff!important}
        #pp-sheet{display:block;direction:rtl;font:12px Arial,sans-serif;color:#111}#pp-sheet h1{font-size:18px;margin:0 0 8px}
        #pp-sheet table{border-collapse:collapse;width:100%}#pp-sheet th,#pp-sheet td{border:1px solid #999;padding:3px 5px;text-align:center}
        #pp-sheet th{background:#eee}#pp-sheet .k-meat{color:#c00000}#pp-sheet .k-vegetable{color:#5f9e2f}#pp-sheet .k-liquid{color:#5b7fc4}
        #pp-sheet tr.tot td{font-weight:bold;background:#f6f6f6}#pp-sheet td.l{text-align:right}#pp-sheet .f{margin-top:8px;color:#555}}`;
    const d = document.createElement("div"); d.id = "pp-sheet"; d.setAttribute("dir", "rtl");
    d.innerHTML = `<h1>${esc(title)}</h1><table><thead>${head}</thead><tbody>${rows}${total}</tbody></table>
      <p class="f">הודפס ע"י ${esc(ME.name || "")} · ${new Date().toLocaleString("he-IL")}</p>`;
    document.head.appendChild(st); document.body.appendChild(d);
    const old = document.title, clean = () => { document.title = old; d.remove(); st.remove(); window.removeEventListener("afterprint", clean); };
    document.title = title; window.addEventListener("afterprint", clean);
    setTimeout(() => { try { window.print(); } catch (e) { toast("ההדפסה לא נפתחה: " + e.message); clean(); } }, 50);
  }
  function partCols(list) {   // רכיבים: בשר, ירק, נוזל; בכל קבוצה מהגדול לקטן לפי סה"כ
    const tot = {}, kinds = {}, names = {}, order = {meat: 0, vegetable: 1, liquid: 2};
    list.forEach(({parts, f, n}) => parts.forEach(x => { tot[x.id] = (tot[x.id] || 0) + x.q * f * n; kinds[x.id] = x.kind; names[x.id] = x.name; }));
    return {ids: Object.keys(tot).sort((a, b) => ((order[kinds[a]] ?? 3) - (order[kinds[b]] ?? 3)) || tot[b] - tot[a]), tot, kinds, names};
  }
  function printDay(r) {   // דף ייצור – מנה לכל שורה, בלי הרכב התבלינים
    const list = r.items.map(it => ({it, parts: it.info.parts.map(p => ({id: p.id, name: p.name, kind: p.kind, q: p.kg})), f: 1, n: it.batches}));
    const C = partCols(list);
    const head = `<tr><th>מנה</th><th>מוצר</th><th>גרסה</th><th>גודל מנה (ק"ג)</th><th>אחוז המנה</th>${C.ids.map(id => `<th class="k-${C.kinds[id]}">${esc(C.names[id])}</th>`).join("")}<th>שקית תבלינים (ק"ג)</th><th>הערות</th></tr>`;
    let rows = "", n = 0, sumKg = 0, sumSp = 0;
    list.forEach(({it, parts}) => { for (let i = 1; i <= it.batches; i++) { n++; sumKg += +it.info.batch_kg; sumSp += +it.info.spice_kg;
      rows += `<tr><td>${i} מתוך ${it.batches}</td><td class="l">${esc(it.product)}</td><td>${esc(it.info.version)}</td><td>${qn(it.info.batch_kg)}</td><td>${qn(it.info.pct_of_full)}%</td>
        ${C.ids.map(id => { const p = parts.find(x => x.id === id); return `<td>${p ? qn(p.q) : ""}</td>`; }).join("")}<td>${qn(it.info.spice_kg)}</td><td class="l">${esc(it.notes || "")}</td></tr>`; } });
    printHtml(`דף ייצור – ${dayLabel(r.date)}`, head, rows, `<tr class="tot"><td colspan="3">סה"כ (${n} מנות)</td><td>${qn(sumKg)}</td><td></td>${C.ids.map(id => `<td>${qn(C.tot[id])}</td>`).join("")}<td>${qn(sumSp)}</td><td></td></tr>`);
  }
  function printPlan() {
    const list = PM.rows.filter(r => prodBy(r.family_id)).map(r => { const p = prodBy(r.family_id), c = PC.planRow(p, r);
      return {r, p, c, parts: p.parts, f: p.full_kg ? c.act / p.full_kg : 0, n: +r.batches}; });
    const C = partCols(list);
    const head = `<tr><th>מספר מנה</th><th>מוצר</th><th>גרסה</th><th>משקל מנה בודדת</th><th>אחוז המנה</th>${C.ids.map(id => `<th class="k-${C.kinds[id]}">${esc(C.names[id])}</th>`).join("")}<th>תבלינים (ק"ג)</th><th>הערות לייצור</th></tr>`;
    let rows = "", n = 0, sumKg = 0, sumSp = 0;
    list.forEach(({r, p, c, f}) => { for (let i = 1; i <= r.batches; i++) { n++; sumKg += c.act; sumSp += c.spice / r.batches;
      rows += `<tr><td>מנה ${i} מתוך ${r.batches}</td><td class="l">${esc(p.name)}</td><td>${p.version}</td><td>${qn(c.act)}</td><td>${qn(r.pct || 100)}%</td>
        ${C.ids.map(id => { const x = p.parts.find(q => q.id === id); return `<td>${x ? qn(Math.round(x.q * f * 1000) / 1000) : ""}</td>`; }).join("")}<td>${qn(Math.round(p.spice_q * f * 1000) / 1000)}</td><td class="l">${esc(r.notes || "")}</td></tr>`; } });
    printHtml(`תוכנית עבודה יומית לייצור - ${dayLong(PM.date)}${PM.dirty ? " (שים לב: יש שינויים שלא נשמרו)" : ""}`, head, rows,
      `<tr class="tot"><td colspan="3">סה"כ (${n} מנות)</td><td>${qn(Math.round(sumKg * 1000) / 1000)}</td><td></td>${C.ids.map(id => `<td>${qn(Math.round(C.tot[id] * 1000) / 1000)}</td>`).join("")}<td>${qn(Math.round(sumSp * 1000) / 1000)}</td><td></td></tr>`);
  }

  registerModule({key: "production", title: "ייצור",
    desc: "סוגי ייצור בריבועים: הוצאת בשר, תחנות, סריקת פלסטונים (עופות), פירוק רבעים, תכנון ומתכונים – כמו באפליקציה של פר בקר.",
    view: async arg => {
      qFlush();
      arg = arg || "";
      const [k, v] = arg.split("=");
      if (typeof camStop === "function") camStop();
      // יציאה ממסך סריקה עם קרטונים שלא נשמרו
      const scanRoute = /^(scan|mo)$/.test(k);
      if (!scanRoute && PREV_ROUTE && SC.items.length && !confirm(t("leave", SC.items.length))) { location.hash = "#production:" + PREV_ROUTE; return; }
      if (!scanRoute && PREV_ROUTE) scReset("", "");
      PREV_ROUTE = scanRoute ? arg : "";
      if (!arg) return menu();
      if (k === "k") return kindScreen(v);
      if (k === "scan") return scanScreen(v);
      if (k === "mo") { const [kk, d] = (v || "").split(","); return moScreen(kk, d); }
      if (k === "qb") return qbScreen(v);
      if (k === "yl") return ylScreen(v);
      if (k === "my") return myScreen(v === "all");
      if (k === "seas") return seasScreen();
      if (k === "wip") return wipSeasScreen();
      if (k === "made") return madeScreen();
      if (k === "bf") return bulkFreezeScreen();
      if (k === "lead") return leadScreen(v);
      if (k === "id") return idScreen();
      if (k === "setup") return setupScreen();
      if (k === "td") return td();
      if (k === "gt") return gtNow();
      if (k === "plan") return planScreen(v);
      if (k === "st") { const [s, d] = (v || "").split(","); return station(s, d); }
      if (k === "b") return batchScreen(v);
      if (k === "sp") return spices(v);
      if (k === "bag") return bag(v);
      if (k === "pm") return pmScreen(v);
      return menu();
    }});
})();

