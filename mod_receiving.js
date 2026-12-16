/* שולחן עגול – מודול קבלת סחורה (receiving). אפיון סעיף 8ד.
   חלק 1: לוגיקה טהורה (RCV) – פענוח ברקוד קרטון (GS1, יבואן 729+משקל, מבנה שנלמד), לימוד מבנה מדבקה,
          נרמול תוצאת הפענוח של התעודה. נבדקת ב-node: cloud/tests/receiving_test.js
   חלק 2: המסכים (רק בדפדפן). כל כתיבה דרך פונקציות receiving_* במסד (0010) – הכול או כלום, עם RLS. */
"use strict";

const RCV = (function () {
  /* ברקוד כמו שנקרא → בלי קידומת סורק (]C1 של GS1, ]E0...) ובלי רווחים. משאיר את תו ההפרדה GS (0x1D) */
  const clean = x => String(x == null ? "" : x).replace(/^'/, "").replace(/^\][A-Za-z][0-9A-Za-z]/, "").replace(/[\s‎‏]/g, "");
  const digits = x => clean(x).replace(/\D/g, "");

  /* תאריכים: GS1 = YYMMDD (יום 00 = סוף החודש), מדבקות ישראליות = DDMMYY / DDMMYYYY */
  const pad = n => String(n).padStart(2, "0");
  const iso = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= 31) ? `${y}-${pad(m)}-${pad(d)}` : null;
  function yymmdd(s) {
    if (!/^\d{6}$/.test(s)) return null;
    const y = 2000 + +s.slice(0, 2), m = +s.slice(2, 4); let d = +s.slice(4, 6);
    if (d === 0) d = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return iso(y, m, d);
  }
  function ddmmyy(s) {
    if (/^\d{8}$/.test(s)) return iso(+s.slice(4), +s.slice(2, 4), +s.slice(0, 2));
    if (/^\d{6}$/.test(s)) return iso(2000 + +s.slice(4), +s.slice(2, 4), +s.slice(0, 2));
    return null;
  }
  /* יום בשנה (ספרת שנה + 3 ספרות יום) → תאריך. השנה = העשור הנוכחי, לא בעתיד */
  function julian(yDigit, doy, today) {
    const now = today || new Date(), base = now.getFullYear() - (now.getFullYear() % 10);
    let y = base + +yDigit; if (y > now.getFullYear()) y -= 10;
    const dt = new Date(Date.UTC(y, 0, +doy));
    return +doy >= 1 && +doy <= 366 ? dt.toISOString().slice(0, 10) : null;
  }
  /* יום בשנה (3 ספרות) בלי ספרת שנה → השנה הנוכחית, ואם יוצא בעתיד – השנה שעברה */
  function dayOfYear(doy, today) {
    const now = today || new Date(); if (!/^\d{3}$/.test(String(doy)) || +doy < 1 || +doy > 366) return null;
    let y = now.getFullYear(), dt = new Date(Date.UTC(y, 0, +doy));
    if (dt.getTime() > Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) + 2 * 864e5) dt = new Date(Date.UTC(y - 1, 0, +doy));
    return dt.toISOString().slice(0, 10);
  }
  const addDays = (isoD, n) => { const t = new Date(isoD + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + +n); return t.toISOString().slice(0, 10); };
  /* "30/11/26", "30.11.2026", "2026-11-30" → 2026-11-30 */
  function dateISO(s) {
    s = String(s == null ? "" : s).trim();
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s); if (m) return iso(+m[1], +m[2], +m[3]);
    m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/.exec(s); if (m) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
    return null;
  }
  const num = v => { if (v == null || v === "") return null; const n = Number(String(v).replace(/[₪,\s‎‏]/g, "").replace(/[−–]/g, "-")); return isFinite(n) ? n : null; };

  /* ---------- GS1-128 ---------- */
  // AI → [אורך קבוע או null למשתנה, שם]
  const AI = {"00": [18, "sscc"], "01": [14, "gtin"], "02": [14, "content"], "10": [null, "lot"], "11": [6, "produced"], "13": [6, "packed"],
    "15": [6, "best_before"], "17": [6, "expires"], "21": [null, "serial"], "37": [null, "count"], "240": [null, "item"], "7003": [10, "exp_time"]};
  const fixedLen = ai => (AI[ai] ? AI[ai][0] : (/^31\d\d$|^32\d\d$|^33\d\d$|^34\d\d$|^35\d\d$|^36\d\d$/.test(ai) ? 6 : undefined));
  function aiAt(s, i) {
    for (const L of [2, 3, 4]) { const a = s.slice(i, i + L); if (AI[a] || (L === 4 && /^3[1-6]\d\d$/.test(a))) return a; }
    return null;
  }
  function parseGs1(raw) {
    let s = clean(raw);
    if (!s) return null;
    const out = {};
    const put = (ai, v) => {
      if (/^310\d$/.test(ai)) out.kg = +v / Math.pow(10, +ai[3]);                    // משקל נטו בק"ג
      else if (/^320\d$/.test(ai)) out.kg = Math.round(+v / Math.pow(10, +ai[3]) * 0.45359237 * 1000) / 1000;  // ליברות
      else if (/^3[1-6]\d\d$/.test(ai)) { /* מידות אחרות – לא בשימוש */ }
      else { const nm = AI[ai][1]; out[nm] = v; }
    };
    if (/^\(\d{2,4}\)/.test(s)) {                                                    // צורה קריאה: (01)...(3103)...
      const re = /\((\d{2,4})\)([^(]*)/g; let m;
      while ((m = re.exec(s))) { if (fixedLen(m[1]) === undefined) return null; put(m[1], m[2]); }
    } else {
      if (!/^\d/.test(s)) return null;
      let i = 0;
      while (i < s.length) {
        if (s[i] === "\x1d") { i++; continue; }
        const ai = aiAt(s, i); if (!ai) return null;
        i += ai.length;
        const L = fixedLen(ai);
        let v;
        if (L) { v = s.slice(i, i + L); if (v.length < L) return null; i += L; }
        else { const g = s.indexOf("\x1d", i), e = g < 0 ? Math.min(s.length, i + 20) : g; v = s.slice(i, e); i = e; }
        put(ai, v);
      }
    }
    if (!out.gtin && !out.sscc && out.kg == null) return null;
    for (const k of ["produced", "packed", "best_before", "expires"]) if (out[k]) out[k] = yymmdd(out[k]);
    if (!out.expires && out.best_before) out.expires = out.best_before;
    if (out.count != null) out.count = +out.count;
    return out;
  }

  /* ---------- יבואן ישראלי: 729 + 10 ספרות (13) + 5 ספרות משקל (ק"ג × 100) ---------- */
  function parse729(raw) {
    const d = digits(raw);
    if (/^729\d{15}$/.test(d)) return {ean: d.slice(0, 13), kg: +d.slice(13) / 100};
    // 13/12: + תוקף ddmmyy (24 ספרות) – La Morocha ואחרים: 7290121871112 | 02104 | 120628 = 12/06/2028
    if (/^729\d{21}$/.test(d)) { const exp = ddmmyy(d.slice(18)); if (exp) return {ean: d.slice(0, 13), kg: +d.slice(13, 18) / 100, expires: exp}; }
    return null;
  }

  /* ---------- מבנה שנלמד (מיקומים בתוך ברקוד ספרתי) ----------
     rule: {len, itemPos, itemLen, kgPos, kgLen, kgDec(2), expPos, expLen(6|8), prodPos, prodLen(6|8), lotPos, lotLen, yearPos, dayPos} */
  /* תאריך לפי תבנית (כמו ב"מבני מדבקות" של האפליקציה): ddMMyy / ddMMyyyy / yyyyMMdd / yyMMdd */
  function byFmt(s, fmt) {
    if (!s) return null;
    if (fmt === "yyyyMMdd") return /^\d{8}$/.test(s) ? iso(+s.slice(0, 4), +s.slice(4, 6), +s.slice(6, 8)) : null;
    if (fmt === "yyMMdd") return yymmdd(s);
    return ddmmyy(s);
  }
  const fmtLen = (fmt, len) => fmt ? fmt.length : (len || 6);
  function applyRule(raw, rule, today) {
    const d = digits(raw);
    if (!rule || d.length !== rule.len) return null;
    const cut = (p, l) => (p == null || l == null) ? null : d.substr(p, l);
    const out = {item: cut(rule.itemPos, rule.itemLen)};
    if (rule.kgPos != null) out.kg = +cut(rule.kgPos, rule.kgLen) / (rule.kgDiv || Math.pow(10, rule.kgDec == null ? 2 : rule.kgDec));
    if (rule.expPos != null) out.expires = byFmt(cut(rule.expPos, fmtLen(rule.expFmt, rule.expLen)), rule.expFmt);
    if (rule.prodPos != null) out.produced = byFmt(cut(rule.prodPos, fmtLen(rule.prodFmt, rule.prodLen)), rule.prodFmt);
    if (rule.lotPos != null) out.lot = cut(rule.lotPos, rule.lotLen);
    if (rule.dayPos != null && rule.yearPos != null) out.produced = out.produced || julian(d[rule.yearPos], cut(rule.dayPos, 3), today);
    if (rule.dayPos != null && rule.yearPos == null) out.produced = out.produced || dayOfYear(cut(rule.dayPos, 3), today);   // יום בשנה בלי שנה (עוף עוז)
    if (rule.expDays && out.produced && !out.expires) out.expires = addDays(out.produced, rule.expDays);                  // "ימי תוקף משחיטה"
    return out.item ? out : null;
  }

  /* לומד מבנה מברקוד + מה שהמנהל אישר (קוד הפריט, משקל, תאריך ייצור/תוקף) – כמו learnRule_ באפליקציה */
  function learnRule(raw, codes, kg, produced, expires, lot) {
    const d = digits(raw);
    if (d.length < 8) return null;
    let item = null, pos = -1;
    (codes || []).map(c => String(c || "").replace(/\D/g, "")).filter(c => c.length >= 4).sort((a, b) => b.length - a.length).some(c => {
      for (let cut = 0; cut <= 2 && c.length - cut >= 4; cut++) { const sub = c.slice(cut), i = d.indexOf(sub); if (i >= 0) { item = sub; pos = i; return true; } }
      return false;
    });
    if (pos < 0) return null;
    const rule = {kind: "positions", len: d.length, itemPos: pos, itemLen: item.length};
    const taken = [[pos, item.length]];
    const free = (i, l) => taken.every(([p, L]) => i + l <= p || i >= p + L);
    const find = (t, last) => { let i = last ? d.lastIndexOf(t) : d.indexOf(t); while (i >= 0 && !free(i, t.length)) i = last ? d.lastIndexOf(t, i - 1) : d.indexOf(t, i + 1); return i; };
    if (kg) {
      const cents = String(Math.round(+kg * 100)), grams = String(Math.round(+kg * 1000));
      for (const L of [5, 4, 6]) { const t = cents.padStart(L, "0").slice(-L), i = find(t, true); if (i >= 0) { rule.kgPos = i; rule.kgLen = L; rule.kgDec = 2; taken.push([i, L]); break; } }
      // גרמים (5 ספרות, למשל 12724 = 12.724) – כשהמשקל שנרשם מעוגל לשתי ספרות, מחפשים 4 ספרות ראשונות + ספרה
      if (rule.kgPos == null) for (const L of [5, 6]) {
        const t = grams.padStart(L, "0").slice(-L), pre = t.slice(0, L - 1);
        let i = find(t, true); if (i < 0) { i = find(pre, true); if (i >= 0 && !(i + L <= d.length && free(i, L))) i = -1; }
        if (i >= 0) { rule.kgPos = i; rule.kgLen = L; rule.kgDec = 3; taken.push([i, L]); break; }
      }
    }
    if (lot && String(lot).replace(/\D/g, "").length >= 3) { const t = String(lot).replace(/\D/g, ""), i = find(t); if (i >= 0) { rule.lotPos = i; rule.lotLen = t.length; taken.push([i, t.length]); } }
    const dateAt = (isoD, key) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoD || ""); if (!m) return;
      for (const [t, L] of [[m[3] + m[2] + m[1], 8], [m[3] + m[2] + m[1].slice(2), 6]]) {
        const i = find(t); if (i >= 0) { rule[key + "Pos"] = i; rule[key + "Len"] = L; taken.push([i, L]); return true; }
      }
      return false;
    };
    dateAt(expires, "exp");
    if (!dateAt(produced, "prod") && produced) {
      const p = new Date(produced + "T00:00:00Z"), doy = String(Math.round((p - Date.UTC(p.getUTCFullYear(), 0, 1)) / 864e5) + 1).padStart(3, "0"), y = String(p.getUTCFullYear() % 10);
      let j = find(y + doy);
      if (j >= 0) { rule.yearPos = j; rule.dayPos = j + 1; taken.push([j, 4]); }
      else { j = find(doy + y); if (j >= 0) { rule.dayPos = j; rule.yearPos = j + 3; taken.push([j, 4]); }
        else { j = find(doy); if (j >= 0) { rule.dayPos = j; taken.push([j, 3]); } } }
    }
    return rule;
  }

  /* ---------- זיהוי קרטון ----------
     items: [{id, supplier_id, code, barcode, label_rule, doc_name}], libs: [{rule, supplier_name}] (ספרייה משותפת – רק עזרה)
     מחזיר {how, item?, parsed, candidates?}. how: gs1 / ean729 / rule / barcode / unknown */
  function matchCarton(raw, items, libs, today) {
    const d = digits(raw), list = items || [];
    const byBarcode = code => list.filter(i => i.barcode && (i.barcode === code || i.barcode.replace(/^0+/, "") === code.replace(/^0+/, "")));
    const byRule = () => {
      for (const it of list) {
        if (!it.label_rule || it.label_rule.kind === "gs1") continue;
        const p = applyRule(raw, it.label_rule, today);
        const want = String(it.label_rule.itemCode || it.code || "").replace(/\D/g, "");
        if (p && want && want.endsWith(p.item)) return {how: "rule", item: it, parsed: {kg: p.kg, lot: p.lot, expires: p.expires, produced: p.produced, code: p.item}};
      }
      return null;
    };
    const g = parseGs1(raw);
    if (g && g.gtin) {
      const hit = byBarcode(g.gtin);
      // 13/12: ברקוד שרק נראה כמו GS1 (La Morocha: 0|קרטון|115830|משקל… מתחיל ב-01) – מבנה שנלמד לפריט גובר על GTIN שלא מוכר
      const r = hit.length ? null : byRule();
      if (r) return r;
      return {how: "gs1", item: hit.length === 1 ? hit[0] : null, candidates: hit, parsed: {kg: g.kg, lot: g.lot, expires: g.expires, produced: g.produced, code: g.gtin}};
    }
    const e = parse729(raw);
    if (e) {
      const hit = byBarcode(e.ean);
      return {how: "ean729", item: hit.length === 1 ? hit[0] : null, candidates: hit, parsed: {kg: e.kg, expires: e.expires || null, code: e.ean}};
    }
    const r = byRule();
    if (r) return r;
    const exact = byBarcode(d);
    if (d && exact.length === 1) return {how: "barcode", item: exact[0], parsed: {code: d}};
    for (const lb of libs || []) {                       // מבנה מוכר מהספרייה המשותפת: יודעים לקרוא, עוד לא יודעים איזה פריט
      const p = lb.rule && lb.rule.kind !== "gs1" ? applyRule(raw, lb.rule, today) : null;
      if (p) return {how: "library", item: null, parsed: {kg: p.kg, lot: p.lot, expires: p.expires, produced: p.produced, code: p.item}, supplier_hint: lb.supplier_name};
    }
    return {how: "unknown", item: null, parsed: {code: d || clean(raw)}};
  }

  /* ---------- תוצאת הפענוח (Claude) → טופס ---------- */
  function normalizeParsed(doc) {
    doc = doc || {};
    const s = v => (v == null ? "" : String(v).trim());
    const lines = (Array.isArray(doc.lines) ? doc.lines : []).map(l => ({
      code: s(l.code), barcode: s(l.barcode).replace(/\D/g, ""), name: s(l.name),
      qty_kg: num(l.qty_kg), units: num(l.units), price_per_kg: num(l.price_per_kg), unit_price: num(l.unit_price), line_total: num(l.line_total),
      lot: s(l.lot), expires_on: dateISO(l.expires_on) || "", produced_on: dateISO(l.produced_on) || "", notes: s(l.notes), returned: num(l.returned),
    })).filter(l => l.name || l.code || l.barcode);
    // מחיר לק"ג חסר אבל יש סה"כ ומשקל – מחשבים (מסומן בהערה כדי שיבדקו)
    lines.forEach(l => {
      if (l.price_per_kg == null && l.unit_price == null && l.line_total != null && l.qty_kg) {
        l.price_per_kg = Math.round(l.line_total / l.qty_kg * 100) / 100; l.notes = (l.notes ? l.notes + " · " : "") + "מחיר לק\"ג חושב מהסה\"כ";
      }
    });
    return {
      supplier_name: s(doc.supplier_name), supplier_tax_id: s(doc.supplier_tax_id).replace(/\D/g, ""),
      doc_type: doc.doc_type === "invoice" ? "invoice" : "delivery", doc_type_sure: doc.doc_type === "invoice" || doc.doc_type === "delivery",
      doc_no: s(doc.doc_no), doc_date: dateISO(doc.doc_date) || "",
      ref_doc_nos: (Array.isArray(doc.ref_doc_nos) ? doc.ref_doc_nos : []).map(s).filter(Boolean),
      total: num(doc.total), handwritten: s(doc.handwritten), unreadable: s(doc.unreadable), lines,
    };
  }

  /* התאמת שם ספק מהפענוח לספק קיים (שם זהה / מכיל / ח.פ) */
  // 0134: ספק שאוחד (merged_into) → הספק שאליו אוחד; ספק לא פעיל אחר – לא מוצע. פעיל קודם.
  // sure = זוהה לפי ח.פ. או שם זהה (לא רק חלק מהשם) – אפשר לבחור לבד
  function matchSupplierHow(parsed, suppliers) {
    const n = (parsed.supplier_name || "").replace(/["'״׳.\s]/g, ""), tax = String(parsed.supplier_tax_id || "").replace(/\D/g, "");
    if (!n && !tax) return {sup: null, sure: false};
    const all = suppliers || [], byId = id => all.find(x => x.id === id);
    const live = s => { for (let k = 0; s && k < 5 && s.merged_into; k++) s = byId(s.merged_into); return s && s.active !== false ? s : null; };
    const order = [...all.filter(x => x.active !== false), ...all.filter(x => x.active === false && x.merged_into)];
    let hit = order.find(x => tax && x.tax_id && x.tax_id.replace(/\D/g, "") === tax) || order.find(x => n && x.name.replace(/["'״׳.\s]/g, "") === n), sure = !!hit;
    if (!hit && n.length >= 3) hit = order.find(x => { const m = x.name.replace(/["'״׳.\s]/g, ""); return m.length >= 3 && (m.includes(n) || n.includes(m)); });
    const sup = live(hit) || null;
    return {sup, sure: !!sup && sure};
  }
  const matchSupplier = (parsed, suppliers) => matchSupplierHow(parsed, suppliers).sup;

  /* סיכום שורות: ק"ג, יחידות, סה"כ כסף (מחיר לק"ג × ק"ג, או ליחידה × יחידות, או סה"כ שורה) */
  function totals(lines) {
    let kg = 0, units = 0, money = 0, priced = 0;
    (lines || []).forEach(l => {
      const q = num(l.qty_kg), u = num(l.units), p = num(l.price_per_kg), up = num(l.unit_price), t = num(l.line_total);
      if (q) kg += q; if (u) units += u;
      const v = t != null ? t : (p != null && q != null ? p * q : (up != null && u != null ? up * u : null));
      if (v != null) { money += v; priced++; }
    });
    const r = x => Math.round(x * 100) / 100;
    return {kg: r(kg), units: r(units), money: r(money), priced, lines: (lines || []).length};
  }

  /* מלבן לחיתוך מתוך מה שהפענוח החזיר: שברים 0–1 (או 0–1000), עם שוליים, בגבולות התמונה. לא תקין → כל הדף */
  function cropBox(b, pad) {
    pad = pad == null ? 0.03 : pad;
    if (!Array.isArray(b) || b.length !== 4 || b.some(x => typeof x !== "number" || !isFinite(x))) return [0, 0, 1, 1];
    let [x0, y0, x1, y1] = b;
    const mx = Math.max(x0, y0, x1, y1);
    if (mx > 1 && mx <= 1000) { x0 /= 1000; y0 /= 1000; x1 /= 1000; y1 /= 1000; } else if (mx > 1000) return [0, 0, 1, 1];
    if (x1 < x0) [x0, x1] = [x1, x0];
    if (y1 < y0) [y0, y1] = [y1, y0];
    if (x1 - x0 < 0.02 || y1 - y0 < 0.02) return [0, 0, 1, 1];
    const c = v => Math.min(1, Math.max(0, v)), r = v => Math.round(v * 1000) / 1000;
    return [r(c(x0 - pad)), r(c(y0 - pad)), r(c(x1 + pad)), r(c(y1 + pad))];
  }

  /* כמה דברים פתוחים בבדיקת סוף יום */
  function openCount(c) {
    if (!c) return 0;
    return (c.cartons_no_doc || []).length + (c.drafts || []).length + (c.no_invoice || []).length + (+c.pending_labels || 0);
  }

  const isDeposit = name => /^\s*(משטח|פלסטון|ארגז|פלטה|מכל להחזרה|פיקדון|פקדון|קרטון ריק)/.test(String(name || ""));   // רק כשהשם מתחיל כך ("כרעיים בפלסטון" – לא)
  const CATS = {raw: "חומר גלם", resale: "למכירה כמו שהוא", packaging: "אריזה", cleaning: "ניקוי וחיטוי", consumable: "ציוד מתכלה"};
  /* 0129: חיפוש גמיש בעברית – בלי ניקוד וסימנים, אותיות סופיות, בלי ו/י באמצע (מוח=מח), בלי ו/ה בהתחלה ובלי ות/ים בסוף (עצמות=עצם) */
  const STOP = new Set(["של", "עם", "חלק", "כשר", "קג", "גרם", "יח", "ליח", "אריזה", "מארז", "בקרטון", "קרטון"]);
  function wkey(w) {
    let x = String(w || "").toLowerCase().replace(/[֑-ׇ]/g, "").replace(/[ךםןףץ]/g, c => ({"ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ"}[c]));
    for (let k = 0; k < 2 && x.length > 3 && /^[וה]/.test(x); k++) x = x.slice(1);
    if (x.length > 4 && /(ות|ימ)$/.test(x)) x = x.slice(0, -2);
    return x.length > 2 ? x[0] + x.slice(1).replace(/[וי]/g, "") : x;
  }
  const words = s => String(s || "").replace(/["'״׳]/g, "").split(/[^0-9A-Za-z֐-׿]+/)
    .filter(w => w.length >= 2 && !/^\d+$/.test(w) && !STOP.has(w)).map(wkey).filter(w => w.length >= 2);
  const wmatch = (a, b) => a === b || (a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a)));
  const frozenOf = s => /קפוא|הקפאה|frozen/i.test(String(s || "")) ? "frozen" : /טרי|fresh/i.test(String(s || "")) ? "fresh" : null;
  /* הצעות חומר גלם לשורה: אותו קוד אצל ספק אחר (100), מילים בשם (10, או 6 דרך פריטי ספק שכבר קושרו אליו),
     הספק כבר מקשר אליו (4), טרי/קפוא תואם (+3) או סותר (−8). מחזיר עד n, רק עם ציון 10 ומעלה */
  function rankRaw(name, code, supId, raws, items, n = 4) {
    const ws = words(name), st = frozenOf(name), cd = String(code || "").trim();
    const byRaw = {}; (items || []).forEach(i => { if (i.raw_material_id) (byRaw[i.raw_material_id] = byRaw[i.raw_material_id] || []).push(i); });
    return (raws || []).filter(r => r.active !== false).map(r => {
      const its = byRaw[r.id] || [], rw = words(r.name), hw = its.flatMap(i => words(i.doc_name));
      let s = cd && its.some(i => i.code === cd && i.supplier_id !== supId) ? 100 : 0;
      ws.forEach(w => { if (rw.some(x => wmatch(w, x))) s += 10; else if (hw.some(x => wmatch(w, x))) s += 6; });
      if (s && its.some(i => i.supplier_id === supId)) s += 4;
      const rs = r.storage === "frozen" || r.storage === "fresh" ? r.storage : frozenOf(r.name);
      if (s && st && rs) s += st === rs ? 3 : -8;
      return {raw: r, score: s};
    }).filter(x => x.score >= 10).sort((a, b) => b.score - a.score || a.raw.name.localeCompare(b.raw.name, "he")).slice(0, n);
  }
  /* חיפוש בכל הרשימה: כל מילה בחיפוש צריכה להופיע (חלקית) בשם או בקוד הפנימי */
  function rawSearch(q, raws) {
    const qs = words(q), qd = String(q || "").replace(/\D/g, "");
    return (raws || []).filter(r => r.active !== false).filter(r => {
      if (!qs.length && !qd) return true;
      if (qd && r.code != null && String(r.code) === qd) return true;
      const rw = words(r.name);
      return qs.length > 0 && qs.every(w => rw.some(x => wmatch(w, x) || x.includes(w)));
    });
  }
  /* 0134b: "נדרש מול התקבל" – ק"ג לאריזה מהשם ("(2 KG)", "1KG", "2 ק"ג", "500 גרם") */
  function packKg(name) {
    const s = String(name || "");
    let m = s.match(/(\d+(?:[.,]\d+)?)\s*(?:KG|K\.G|ק["״'׳]?ג|קילו)(?![A-Za-zא-ת])/i);
    if (m) return +m[1].replace(",", ".");
    m = s.match(/(\d+(?:[.,]\d+)?)\s*(?:גרם|גר['׳]?|GR?)(?![A-Za-zא-ת])/i);
    return m ? +m[1].replace(",", ".") / 1000 : null;
  }
  // ק"ג שהתקבלו בשורה: משקל אם יש, אחרת יחידות × ק"ג לאריזה מהשם (של השורה או של פריט הספק); null = לא ידוע
  function lineKg(l, itemName) {
    const kg = num(l.qty_kg); if (kg != null && kg > 0) return kg;
    const u = num(l.units), pk = packKg(l.name) || packKg(itemName);
    return u != null && pk ? Math.round(u * pk * 1000) / 1000 : null;
  }
  // שורות הטבלה: נדרש (פחות מלאי), התקבל, פער. state: short (אדום) / over (כתום, מעל overPct%) / ok
  function needRows(items, got, overPct = 20) {
    const r2 = v => Math.round(v * 100) / 100;
    return (items || []).map(x => {
      const need = r2(Math.max(0, (+x.need_kg || 0) - Math.max(0, +x.stock_kg || 0))), g = r2(got[x.raw_id] || 0), short = r2(Math.max(0, need - g));
      const state = short > 0.005 ? "short" : (need > 0 ? g > need * (1 + overPct / 100) : g > 0) ? "over" : "ok";
      return {raw_id: x.raw_id, code: x.code, name: x.name, plan: r2(+x.need_kg || 0), stock: r2(+x.stock_kg || 0), need, got: g, short, state};
    }).filter(r => r.plan > 0 || r.got > 0).sort((a, b) => ({short: 0, over: 1, ok: 2}[a.state] - {short: 0, over: 1, ok: 2}[b.state]) || a.name.localeCompare(b.name, "he"));
  }
  const kgT = v => (Math.round(v * 100) / 100).toLocaleString("he-IL", {maximumFractionDigits: 2});
  function needText(rows, to) {
    const end = to ? ` עד ${["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"][new Date(to + "T12:00:00").getDay()]} ${to.slice(8, 10)}/${to.slice(5, 7)}` : "";
    const sh = rows.filter(r => r.state === "short");
    return sh.length ? `חסרים ${sh.map(r => `${kgT(r.short)} ק"ג ${r.name}`).join(", ")} לתוכנית${end}`
      : rows.length ? `כל מה שצריך לתוכנית${end} התקבל` : `אין צורך בתוכנית הייצור${end}`;
  }
  return {clean, digits, yymmdd, ddmmyy, julian, dateISO, num, parseGs1, parse729, applyRule, learnRule, matchCarton,
          normalizeParsed, matchSupplier, matchSupplierHow, totals, openCount, cropBox, isDeposit, dayOfYear, CATS, wkey, rankRaw, rawSearch,
          packKg, lineKg, needRows, needText};
})();
if (typeof module !== "undefined" && module.exports) module.exports = RCV;

/* ===================================================================================== */
/* חלק 2: המסכים                                                                          */
/* ===================================================================================== */
if (typeof window !== "undefined" && typeof registerModule === "function") (function () {
  const D = {me: null, sup: null, raw: null, items: null, libs: null};   // זיכרון מקומי – נטען מחדש אחרי כל כתיבה
  const V = () => $("#v");
  const kg = v => v == null || v === "" ? "—" : qn(v) + " ק\"ג";
  const shekel = v => v == null ? "—" : "₪" + (+v).toLocaleString("he-IL", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const supName = id => ((D.sup || []).find(s => s.id === id) || {}).name || "ספק לא ידוע";
  const itemOf = id => (D.items || []).find(i => i.id === id);
  const rawOf = id => (D.raw || []).find(r => r.id === id);
  const fail = e => { toast((e && (e.message || e.msg)) || "הפעולה נכשלה"); };
  const rpc = async (fn, args) => { const {data, error} = await sb.rpc(fn, args); if (error) throw new Error(error.message); return data; };
  const later = f => setTimeout(f, 60);      // המצלמה נפתחת אחרי שמסך התגים סיים לנקות (hashchange)
  const back = (to, label) => `<p style="margin:0"><a href="#receiving${to ? ":" + to : ""}" class="link">← ${esc(label || "קבלת סחורה")}</a></p>`;

  async function load(force) {
    if (D.sup && !force) return;
    const [me, s, r, i, l] = await Promise.all([
      rpc("receiving_me", {p_store_id: STORE.id}),
      sb.from("suppliers").select("id,name,categories,recv_forms,tax_id,phone,mail_from,notes,active,merged_into").order("name"),
      sb.from("raw_materials").select("*").order("name"),     // "*": כשקוד פנימי ייכנס (רשימת האב) – יופיע בבחירה ובחיפוש
      sb.from("supplier_items").select("id,supplier_id,raw_material_id,code,barcode,doc_name,country,slaughterhouse,kosher,label_rule,label_status,deposit,sale_plu,active").order("doc_name"),
      sb.from("label_library").select("id,supplier_name,plant,kind,rule")]);
    for (const x of [s, r, i]) if (x.error) throw new Error(x.error.message);
    D.me = me || {can: false}; D.sup = s.data; D.raw = r.data; D.items = i.data; D.libs = l.data || [];
  }
  const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };

  /* ---------- ניתוב: #receiving[:sub[:arg]] ---------- */
  async function view(arg) {
    const [sub, id] = String(arg || "").split("~");
    V().innerHTML = `<div class="mob rcv"><div class="empty">טוען…</div></div>`;
    await load(true);
    // "מה נכנס היום" (אפי 07/12) = היום + בדיקת סוף יום + לא נכנס למלאי. הכתובות הישנות מפנות אליו (קישורים והתראות קיימים)
    if (sub === "today") return todayView($(".rcv"), id);     // 0131: פתוח גם למי שיש לו רק "הסחורה שהתקבלה היום" (השרת בודק)
    if (sub === "check" || sub === "more") { history.replaceState(null, "", "#receiving:today"); return todayView($(".rcv"), null); }
    if (sub === "link") { history.replaceState(null, "", "#receiving:today"); return todayView($(".rcv"), null, "link"); }
    if (!D.me.can) { V().innerHTML = `<div class="mob rcv"><h2>קבלת סחורה</h2><p class="mob-note">אין לך הרשאה לקבלת סחורה. הבעלים יכול להוסיף אותה במסך ההרשאות.</p></div>`; return; }
    const box = $(".rcv");
    // new / form / nolabel (המסכים הישנים) → הקבלה עצמה
    if (sub === "new" || sub === "form" || sub === "nolabel") history.replaceState(null, "", "#receiving");
    const go = {"": flowStart, carton: () => carton(box, id), doc: () => docView(box, id),
      admin: () => admin(box, id || "sup"), labels: () => labels(box, id), retake: () => retake(box, id)}[sub || ""];
    if (!go) return flowStart(box);
    return go(box);
  }

  /* =====================================================================================
     מסך קבלה אחד (0120, אפי 02/12): ספק → הודעות + שאלה → מסמכים → קרטונים → שאלות הטופס → שליחה.
     הטופס = תבנית הבטיחות של הספק (form_templates, recv_*). הקבלה (receipts) והטופס (form_entries) נשמרים יחד ומקושרים.
     ===================================================================================== */
  let F = null;                                     // מצב הקבלה הנוכחית (נשמר עד השליחה)
  const uuidv4 = () => (crypto.randomUUID ? crypto.randomUUID() : "x" + Date.now().toString(16) + Math.random().toString(16).slice(2));
  /* 0134f (אפי 07/12): למה הטופס מחכה לחתימה – או שנחתם במילוי כי הממלא מנהל/בעלים */
  const signLine = fe => !fe ? ""
    : fe.status === "signed" && /^נחתם במילוי/.test(fe.sign_note || "") ? "<p>נחתם – מילאת כמנהל, אין צורך בחתימה נוספת.</p>"
    : fe.status !== "submitted" ? ""
    : fe.has_deviation ? "<p>ממתין לחתימת מנהל – בגלל החריגה צריך לכתוב פעולה מתקנת ולחתום.</p>"
    : "<p>ממתין לחתימת מנהל – מי שמילא את הטופס אינו מנהל.</p>";
  const isoToday = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const photoPath = () => `${STORE.tenant_id}/${STORE.id}/${isoToday().slice(0, 7)}/${uuidv4()}.jpg`;
  async function recvTemplates() {
    if (D.tpls) return D.tpls;
    const {data} = await sb.from("form_templates").select("id,code,short,title,definition,needs_signature").eq("tenant_id", STORE.tenant_id)
      .eq("status", "active").like("code", "recv\\_%").order("sort_order");
    return (D.tpls = data || []);
  }
  const tplOf = code => (D.tpls || []).find(t => t.code === code);
  const formsOf = s => (s.recv_forms || []).filter(c => tplOf(c));
  const step = (n, title) => `<div class="rf-step"><span class="num">${n}/5</span> ${esc(title)}</div>`;
  const qsOf = () => (((F.form || {}).definition || {}).fields || []).filter(f => f.type !== "supplier" && f.type !== "photos");

  /* ---------- טיוטה (0127, אפי 03/12): כל שלב נשמר (בענן לפי העובד + עותק בטלפון). בכניסה הבאה – כרטיס
     "יש קבלה שלא הסתיימה": המשך עכשיו / השאר להמשך / מחק והתחל חדש. צילומים = הנתיב שכבר הועלה, משימת הפענוח = ה-id שלה ---------- */
  const STAGE = {docs: [1, "צילום התעודה"], sup: [2, "בחירת ספק"], supplier: [3, "הודעות על הספק"], questions: [4, "בדיקת הסחורה"], labels: [5, "המוצרים בתעודה"]};
  let draftsP = null;
  const draftsLib = () => window.DRAFTS ? Promise.resolve(window.DRAFTS) : draftsP || (draftsP = new Promise(ok => {
    const s = document.createElement("script"); s.src = "ui_drafts.js?v=" + encodeURIComponent(window.SA_VERSION || "");
    s.onload = () => ok(window.DRAFTS || null); s.onerror = () => { draftsP = null; ok(null); }; document.head.appendChild(s);
  }));
  const snap = () => ({v: 1, stage: F.stage || "docs", client_id: F.client_id, sup: F.sup ? F.sup.id : null, form: F.form ? F.form.code : null,
    pages: F.pages.filter(p => p.path).map(p => ({path: p.path, media: p.media})),
    job: F.job || null, jobAt: F.jobAt || null, jobDone: F.jobDone || null, jobSecs: F.jobSecs == null ? null : F.jobSecs, startedAt: F.startedAt || null,
    doc: F.doc || null, lines: F.lines, cartons: F.cartons, answers: F.answers, regions: F.regions.map(({cropUrl, ...r}) => r),
    fe: F.fe || null, attached: !!F.attached, rid: F.rid || null});
  function keep(stage) {
    try {
      if (!F) return; if (stage) F.stage = stage;
      if (!F.pages.length && !F.sup) return;                 // עוד אין מה לשמור
      if (!window.DRAFTS) { draftsLib(); return; }
      const [n, name] = STAGE[F.stage || "docs"] || [1, ""];
      DRAFTS.save("receiving", F.client_id, {title: (F.sup ? F.sup.name : "ספק עוד לא נבחר") + (F.doc && F.doc.doc_no ? " · תעודה " + F.doc.doc_no : ""),
        step: n, stepName: name, data: snap()});
    } catch (e) { /* טיוטה לא נשמרה – הקבלה ממשיכה */ }
  }
  const dropDraft = id => { if (window.DRAFTS && id) DRAFTS.remove("receiving", id).catch(() => {}); };
  async function signed(paths) {
    if (!paths.length) return [];
    const {data} = await sb.storage.from("safety").createSignedUrls(paths, 3600).catch(() => ({data: null}));
    return paths.map((p, i) => (data && data[i] && data[i].signedUrl) || "");
  }
  async function resume(box, d) {
    const s = d.data || {};
    await recvTemplates();
    F = Object.assign(newF(), {client_id: s.client_id || d.key, stage: s.stage || "docs", job: s.job || null, jobAt: s.jobAt || null,
      jobDone: s.jobDone || null, jobSecs: s.jobSecs, startedAt: s.startedAt || s.jobAt || null, doc: s.doc || null, lines: s.lines || [], cartons: s.cartons || [], answers: s.answers || {},
      regions: s.regions || [], fe: s.fe || null, attached: !!s.attached, rid: s.rid || null});
    F.sup = s.sup ? (D.sup.find(x => x.id === s.sup) || null) : null;
    F.form = s.form ? (tplOf(s.form) || null) : null;
    F.pages = (s.pages || []).map(p => ({path: p.path, media: p.media, data: null, url: ""}));
    const urls = await signed(F.pages.map(p => p.path)); F.pages.forEach((p, i) => p.url = urls[i]);
    const cr = F.regions.filter(r => r.crop), cu = await signed(cr.map(r => r.crop)); cr.forEach((r, i) => r.cropUrl = cu[i]);
    if (F.sup && F.form && F.stage === "labels" && F.jobDone === "done") return flowLabels(box, qsOf());
    if (F.sup && F.form && (F.stage === "questions" || F.stage === "labels")) return flowQuestions(box);
    if (F.sup && F.stage !== "docs" && F.stage !== "sup") return flowSupplier(box, F.sup);
    if (F.pages.length && F.stage !== "docs") return flowPickSupplier(box);
    return flowDocs(box);
  }
  const rfBack = (label, fn) => { const b = document.createElement("button"); b.type = "button"; b.className = "link"; b.textContent = "← " + label; b.onclick = fn; return b; };

  /* ---------- 1. צילום התעודה – הצעד הראשון, הקריאה מתחילה מיד ---------- */
  const newF = () => ({sup: null, form: null, pages: [], doc: null, lines: [], cartons: [], answers: {}, regions: [], client_id: uuidv4(), startedAt: Date.now()});
  async function flowStart(box) {
    box = box || $(".rcv");
    D.tpls = null;                                   // תבנית שהשתנתה (גרסה חדשה) – נטענת מחדש בכל קבלה חדשה
    await recvTemplates();
    const mine = F = newF();
    flowDocs(box);
    // קבלות שלא הסתיימו (של העובד הזה) – כרטיס מעל הצילום. "השאר להמשך" רק מסתיר; קבלה חדשה ממשיכה כרגיל
    const lib = await draftsLib(); if (!lib) return;
    const list = await lib.list("receiving").catch(() => []);
    if (!list.length || F !== mine || !document.body.contains(box) || mine.pages.length) return;
    const h = box.querySelector("h2"), cards = lib.card(list, {module: "receiving", noun: "קבלה", onResume: d => resume(box, d)});
    if (h) h.after(cards); else box.prepend(cards);
  }
  /* ---------- 2. בחירת ספק (מה שהקריאה זיהתה – בראש הרשימה) ---------- */
  async function flowPickSupplier(box) {
    const since = new Date(Date.now() - 21 * 864e5).toISOString();
    const [{data: rec}, chk, pc, stuck] = await Promise.all([
      sb.from("receipts").select("supplier_id,received_at").eq("store_id", STORE.id).gte("received_at", since).order("received_at", {ascending: false}).limit(400),
      D.me.admin ? rpc("receiving_day_check", {p_store_id: STORE.id}).catch(() => null) : null,
      D.me.admin ? rpc("receiving_pending_cartons", {p_store_id: STORE.id}).catch(() => 0) : 0,
      D.me.admin ? rpc("receiving_unlinked", {p_store_id: STORE.id}).catch(() => []) : []]);
    const score = {}; (rec || []).forEach((r, i) => { score[r.supplier_id] = (score[r.supplier_id] || 0) + 1 + (i < 40 ? 2 : 0); });
    const open = RCV.openCount(chk), labelsN = ((chk && chk.pending_labels) || 0) + (+pc || 0);
    box.innerHTML = `<h2>קבלת סחורה</h2>${step(2, "מאיזה ספק?")}
      ${F.pages.length ? `<p class="rf-job mut rf-sm" id="fjs">${jobLine()}</p>` : ""}
      <div class="pc-top"><input type="search" id="fq" placeholder="חיפוש ספק" autocomplete="off" aria-label="חיפוש ספק"></div>
      <div class="mob-list" id="fl"></div>
      ${D.me.admin ? `<div class="rf-more"><a href="#receiving:today" class="${open + (stuck || []).length ? "rf-warn" : ""}">מה נכנס היום${open + (stuck || []).length ? ` (<span class="num">${open + (stuck || []).length}</span> לטיפול)` : ""}</a>
        <a href="#receiving:labels" class="${labelsN ? "rf-warn" : ""}">מדבקות${labelsN ? ` (<span class="num">${labelsN}</span>)` : ""}</a>
        <a href="#receiving:admin">ספקים</a></div>` : ""}`;
    box.prepend(rfBack("צילום", () => flowDocs(box)));
    keep("sup");
    const kinds =s => formsOf(s).map(c => tplOf(c).short.replace(/^קבלת (סחורה )?/, "")).join(" · ") || "לבחור טופס";
    const draw = () => {
      const q = $("#fq").value.trim();
      let rows = D.sup.filter(s => s.active && (!q || s.name.includes(q)));
      rows.sort((a, b) => (score[b.id] || 0) - (score[a.id] || 0) || a.name.localeCompare(b.name, "he"));
      if (!q) rows = rows.filter(s => score[s.id]).slice(0, 10);
      const sug = F.doc ? RCV.matchSupplier(F.doc, D.sup) : null;     // הספק שזוהה בתעודה
      if (sug) rows = [sug].concat(rows.filter(s => s.id !== sug.id));
      $("#fl").innerHTML = (sug && !q ? `<span class="mut rf-sm">זוהה בתעודה:</span>` : !q && rows.length ? `<span class="mut rf-sm">מגיעים לאחרונה</span>` : "")
        + rows.slice(0, 40).map(s => `<button class="mcard" type="button" data-s="${s.id}"><b>${esc(s.name)}</b><span class="mut">${esc(kinds(s))}</span></button>`).join("")
        || `<div class="empty">${q ? "לא נמצא ספק כזה" : "להקליד שם ספק"}</div>`;
      $$("#fl [data-s]").forEach(b => b.onclick = () => { F.supAuto = true; clearInterval(F.poll); flowSupplier(box, D.sup.find(s => s.id === b.dataset.s)); });
    };
    // אפי 07/12: ספק שזוהה בוודאות (ח.פ. / שם זהה) – נבחר לבד, פעם אחת לקבלה. "ספק אחר" חוזר לרשימה בלי לבחור שוב
    const autoPick = () => {
      if (F.supAuto || F.sup || !F.doc || ($("#fq") && $("#fq").value.trim())) return false;
      const m = RCV.matchSupplierHow(F.doc, D.sup); if (!m.sure) return false;
      F.supAuto = true; clearInterval(F.poll); toast("זוהה בתעודה: " + m.sup.name); flowSupplier(box, m.sup); return true;
    };
    $("#fq").oninput = draw; draw();
    if (autoPick()) return;
    // הקריאה ממשיכה: כשהספק מזוהה – הוא עולה לראש הרשימה
    clearInterval(F.poll);
    const cur = F;
    if (F.pages.length) F.poll = setInterval(async () => {
      if (F !== cur || !$("#fl")) return clearInterval(cur.poll);
      const was = F.jobDone, st = await pollJob().catch(() => false);
      const el = $("#fjs"); if (el) el.innerHTML = jobLine();
      const fq = $("#fq"); if (st && !was && fq && !fq.value.trim()) { draw(); if (autoPick()) return; }
      if (st) clearInterval(cur.poll);
    }, 3000);
  }

  /* ---------- 2. הודעות על הספק + איזה טופס ---------- */
  async function flowSupplier(box, sup) {
    F.sup = sup; F.form = null; F.answers = {}; F.hints = null; matchLines();      // השורות שכבר נקראו – משויכות לפריטי הספק שנבחר
    const [{data: notes}, deps] = await Promise.all([
      sb.from("supplier_notes").select("id,note,created_by_name,created_at").eq("supplier_id", sup.id).eq("status", "open").order("created_at"),
      rpc("receiving_deposits", {p_supplier: sup.id}).catch(() => [])]);
    const forms = formsOf(sup);
    const meat = forms.includes("recv_meat") && forms.length > 1;
    box.innerHTML = `<h2>${esc(sup.name)}</h2>${step(3, (notes || []).length ? "הודעה על הספק" : "איזה סחורה?")}
      <div id="fn" class="mob-list">${(notes || []).map(n => `<div class="rf-note" data-n="${n.id}"><b>הודעה מ${esc(n.created_by_name || "המנהל")}</b>
        <span>${esc(n.note)}</span><span class="mut rf-sm num">${when(n.created_at)}</span><button class="btn amber" type="button">בוצע</button></div>`).join("")}</div>
      <div id="fdep">${depositsHtml(deps)}</div>
      <div id="fk"></div>`;
    box.prepend(rfBack("ספק אחר", () => flowPickSupplier(box)));
    keep("supplier");
    liveAlert(true);
    wireDeposits(sup);
    const pending = new Set((notes || []).map(n => n.id));
    $$("#fn [data-n]").forEach(el => el.querySelector("button").onclick = async ev => {
      ev.target.disabled = true;
      try { await rpc("receiving_note_done", {p_note: el.dataset.n}); pending.delete(el.dataset.n); el.classList.add("done"); ev.target.textContent = "בוצע ✓"; kind(); }
      catch (e) { ev.target.disabled = false; fail(e); }
    });
    const choose = list => {
      $("#fk").innerHTML = `<p class="rf-q">איזה סחורה הגיעה?</p><div class="mob-list">${list.map(c => `<button class="mcard" type="button" data-c="${c}"><b>${esc(tplOf(c).short)}</b></button>`).join("")}</div>`;
      $$("#fk [data-c]").forEach(b => b.onclick = async () => {
        if (!forms.length && D.me.admin) {          // ספק בלי טופס: מנהל הקבלה – נזכר לפעם הבאה
          await sb.from("suppliers").update({recv_forms: [b.dataset.c]}).eq("id", sup.id); sup.recv_forms = [b.dataset.c];
        }
        go(b.dataset.c);
      });
    };
    const go = code => { F.form = tplOf(code); flowQuestions(box); };
    function kind() {
      if (pending.size) { $("#fk").innerHTML = `<p class="mut">קודם לסמן "בוצע" בכל הודעה.</p>`; return; }
      if (meat) {
        $("#fk").innerHTML = `<p class="rf-q">יש בתעודה מוצרי בשר / מוצא מן החי?</p>
          <div class="rcv-row2"><button class="btn mob-big" type="button" id="fy">כן</button><button class="btn mob-big" type="button" id="fno2">לא</button></div>`;
        $("#fy").onclick = () => go("recv_meat");
        $("#fno2").onclick = () => { const rest = forms.filter(c => c !== "recv_meat"); rest.length === 1 ? go(rest[0]) : choose(rest); };
      } else if (forms.length === 1) { if (!(notes || []).length) return go(forms[0]); $("#fk").innerHTML = `<button class="btn amber mob-big" type="button" id="fgo">המשך</button>`; $("#fgo").onclick = () => go(forms[0]); }
      else choose(forms.length ? forms : D.tpls.map(t => t.code));
    }
    kind();
  }

  /* ---------- 3. צילום המסמכים (כמה דפים) ---------- */
  function flowDocs(box) {
    box.innerHTML = `<h2>קבלת סחורה</h2>${step(1, "צילום התעודה")}
      <p class="mut" style="margin:0">תעודת משלוח / חשבונית, וגם תעודה וטרינרית, תעודת כשרות ודיאגנוסטיקה מהספק (תוקף ומנה) אם הן בדף נפרד – כל דף בצילום.</p>
      <div class="rf-thumbs" id="ft"></div>
      <label class="btn mob-big rf-add">+ צילום דף<input type="file" accept="image/*" capture="environment" id="fpc" hidden></label>
      <label class="link rcv-pages">לבחור מהגלריה<input type="file" accept="image/*,application/pdf" multiple id="fpg" hidden></label>
      <button class="btn amber mob-big" type="button" id="fgo3">המשך</button>
      ${F.pages.length ? "" : `<a class="btn ghost mob-big rf-today" href="#receiving:today">מה נכנס היום</a>`}`;
    if (F.job) box.prepend(rfBack("ספק", () => flowPickSupplier(box)));
    const draw = () => {
      $("#ft").innerHTML = F.pages.map((p, i) => `<span class="rf-th"><img src="${p.url}" alt="דף ${i + 1}"><b class="num">${i + 1}</b>${p.path ? "" : `<i class="rf-up">מעלה…</i>`}
        <button type="button" class="rf-x" data-x="${i}" aria-label="מחיקת דף">×</button></span>`).join("");
      $$("#ft [data-x]").forEach(b => b.onclick = () => { F.pages.splice(+b.dataset.x, 1); draw(); });
      keep("docs");
    };
    const add = async files => {
      for (const f of [...files].slice(0, 8 - F.pages.length)) {
        const isPdf = f.type === "application/pdf";
        const p = {data: isPdf ? await fileB64(f) : await shrink(f), media: isPdf ? "application/pdf" : "image/jpeg", path: null};
        p.url = isPdf ? "" : p.data; F.pages.push(p); draw();
        if (!isPdf) {
          const path = photoPath(), blob = await (await fetch(p.data)).blob();
          const {error} = await sb.storage.from("safety").upload(path, blob, {contentType: "image/jpeg", upsert: false});
          if (error) toast("הדף לא נשמר: " + error.message); else p.path = path;
          draw();
        }
      }
    };
    $("#fpc").onchange = $("#fpg").onchange = e => { add(e.target.files); e.target.value = ""; };
    $("#fgo3").onclick = () => {
      if (!F.pages.length && !confirm("בלי צילום של התעודה? הטופס יישלח בלי מסמכים.")) return;
      if (F.pages.some(p => p.media !== "application/pdf" && !p.path)) return toast("מחכים שהדפים יעלו…");
      // 0121: הפענוח רץ בשרת ברקע (משימה). העובד ממשיך מיד לשאלות; הקבלה נקלטת לבד גם אם הטלפון נסגר
      const paths = F.pages.filter(p => p.path).map(p => p.path);
      if (paths.length && !F.job && !F.jobP) {
        F.jobAt = Date.now();
        F.jobP = sb.functions.invoke("receipt-parse", {body: {store_id: STORE.id, mode: "job", paths, supplier_id: F.sup ? F.sup.id : null}})
          .then(async ({data, error}) => {
            if (error && !data && error.context && typeof error.context.json === "function") data = await error.context.json().catch(() => null);
            if (data && data.ok && data.job_id) { if (F) { F.job = data.job_id; keep(); } } else toast((data && data.message) || "קריאת התעודה לא התחילה – הטופס יישלח בלי שורות");
          }).catch(() => toast("קריאת התעודה לא התחילה – הטופס יישלח בלי שורות"));
      }
      flowPickSupplier(box);
    };
    draw();
  }

  /* ---------- 4. קרטונים לפי שורות התעודה ---------- */
  const supItems = () => F && F.sup ? D.items.filter(i => i.supplier_id === F.sup.id && i.active) : [];
  const matchLines = () => F.lines.forEach(l => { const it = lineItem(l); l.supplier_item_id = it ? it.id : null; });
  const learned = it => !!(it && it.label_status === "approved" && it.label_rule);
  const deposit = l => { const it = itemOf(l.supplier_item_id); return !!l.dep || !!(it && it.deposit) || RCV.isDeposit(l.name); };
  function lineItem(l) {
    const items = supItems(), code = String(l.code || "").trim(), bc = String(l.barcode || "").replace(/\D/g, "");
    return items.find(i => code && i.code === code) || items.find(i => bc && i.barcode === bc) || items.find(i => l.name && i.doc_name === l.name) || null;
  }
  /* 0134p (אפי 13/12): "מתקבלת כעת סחורה" – התראה לצוות (חוץ ממי שמקבל), פעם אחת לכל קבלה.
     נשלחת כשהספק נבחר והתעודה נקראה; אם הקריאה עוד לא הסתיימה – עד דקה אחרי בחירת הספק */
  function liveAlert(wait) {
    if (!F || !F.sup || F.liveSent) return;
    const cur = F;
    if (wait && F.job && !F.jobDone) {
      clearTimeout(F.liveTimer);
      F.liveTimer = setTimeout(() => { if (F === cur) liveAlert(); }, 60000);
      return;
    }
    clearTimeout(F.liveTimer); F.liveSent = true;
    rpc("receiving_live", {p_store: STORE.id, p_client_id: F.client_id, p_supplier: F.sup.id, p_job: F.job || null})
      .catch(() => { if (F === cur) F.liveSent = false; });
  }
  /* מצב משימת הפענוח (0121). כשהסתיימה – השורות והמסמכים שזוהו נכנסים למצב, והקטעים נחתכים מהצילומים שבטלפון */
  async function pollJob() {
    if (!F || !F.job || F.jobDone) return F && F.jobDone;
    if (F.jobBusy) return false;                              // בדיקה אחת בכל פעם (כמה מסכים בודקים)
    F.jobBusy = true;
    try {
    const {data: j} = await sb.from("receipt_parse_jobs").select("status,result,error,created_at,done_at").eq("id", F.job).maybeSingle();
    if (!j || j.status === "running") return false;
    if (j.status === "done" && j.result) {
      F.doc = RCV.normalizeParsed(j.result);
      F.lines = F.doc.lines.map(l => Object.assign({}, l, {cartons: []}));
      matchLines();
      await cropRegions(j.result.documents || []);
    }
    F.jobSecs = j.done_at ? Math.round((new Date(j.done_at) - new Date(j.created_at)) / 1000) : null;
    F.jobDone = j.status;                                     // רק אחרי שהשורות והקטעים מוכנים
    keep();
    if (F.sup) liveAlert();
    return F.jobDone;
    } finally { F.jobBusy = false; }
  }
  /* ---------- 4. קרטונים – סריקה חופשית, בלי לחכות לפענוח (לא חובה). השיוך לשורה – בשרת כשהקבלה נקלטת ---------- */
  const cartonName = c => (itemOf(c.supplier_item_id) || {}).doc_name || c.name || "לא ידוע עדיין";
  function flowCartons(box) {
    box.innerHTML = `<h2>${esc(F.sup.name)}</h2>${step(4, "קרטונים (לא חובה)")}
      <p class="rf-job mut rf-sm" id="fjs">${jobLine()}</p><div id="fc"></div>`;
    box.prepend(rfBack("מסמכים", () => { if (typeof camStop === "function") camStop(); clearInterval(F.poll); flowDocs(box); }));
    drawCartons();
    clearInterval(F.poll);
    const cur = F;
    F.poll = setInterval(async () => {
      if (F !== cur || !$("#fc")) return clearInterval(cur.poll);
      const was = F.jobDone, st = await pollJob().catch(() => false);
      const el = $("#fjs"); if (el) el.innerHTML = jobLine();
      if (st && !was) { matchCartonsToLines(); drawCartons(); }
      if (st) clearInterval(cur.poll);
    }, 3000);
  }
  /* כשהשורות מגיעות: קרטון בלי פריט שקוד המוצר שלו מופיע בשורה – משויך אליה */
  function matchCartonsToLines() {
    F.cartons.forEach(c => {
      if (c.supplier_item_id || !c.code) return;
      const l = F.lines.find(x => x.supplier_item_id && (String(x.code || "").replace(/\D/g, "").endsWith(c.code) || String(x.barcode || "") === c.code));
      if (l) c.supplier_item_id = l.supplier_item_id;
    });
  }
  function drawCartons() {
    const el = $("#fc"); if (!el) return;
    const byItem = {}; F.cartons.forEach(c => { const k = c.supplier_item_id || "?"; byItem[k] = (byItem[k] || 0) + 1; });
    const linesHtml = F.lines.length ? `<span class="mut rf-sm">מהתעודה${F.doc && F.doc.doc_no ? ` <span class="num">${esc(F.doc.doc_no)}</span>` : ""}:</span>`
      + F.lines.map(l => { const it = itemOf(l.supplier_item_id), n = (l.supplier_item_id && byItem[l.supplier_item_id]) || 0;
        return `<div class="rf-line"><span class="pc-h"><b>${esc(l.name || (it && it.doc_name) || l.code || "שורה")}</b>
          <span class="rf-pill ${learned(it) || finished(l) ? "ok" : "new"}">${learned(it) ? "מוכר" : finished(l) ? "נמכר בחנות" : "מדבקה חדשה"}</span></span>
          <span class="mut num">${l.qty_kg != null ? qn(l.qty_kg) + " ק\"ג" : ""}${l.units != null ? ` · ${qn(l.units)} יח'` : ""}${n ? ` · נסרקו <b>${n}</b>` : ""}</span></div>`; }).join("") : "";
    el.innerHTML = `<div class="mob-list">${linesHtml}
        ${F.cartons.length ? `<span class="mut rf-sm">נסרקו <b class="num">${F.cartons.length}</b> קרטונים:</span>` + F.cartons.map((c, i) => `<div class="rf-line rf-ct">
          <span class="pc-h"><b>${esc(cartonName(c))}</b><button class="link rl-x" type="button" data-del="${i}">מחיקה</button></span>
          <span class="mut num">${[c.qty_kg != null && kg(c.qty_kg) + (c.estimated ? " (משוער)" : ""), c.expires_on && "תוקף " + c.expires_on.split("-").reverse().join("/"), c.label_pending && "מדבקה חדשה – לאישור"].filter(Boolean).map(esc).join(" · ")}</span></div>`).join("") : ""}</div>
      <button class="btn mob-big" type="button" id="fscan">סריקת קרטונים</button>
      <div class="rcv-row2"><button class="btn ghost" type="button" id="fphoto">קרטון לא מוכר – צלם מדבקה</button><button class="btn ghost" type="button" id="fnol">קרטון בלי מדבקה</button></div>
      <div id="fcam"></div>
      <button class="btn amber mob-big" type="button" id="fgo4">המשך לשאלות</button>`;
    $("#fscan").onclick = () => scanCartons();
    $("#fphoto").onclick = () => pickCartonItem(it => photoLabel(null, it));
    $("#fnol").onclick = () => pickCartonItem(it => noLabelCarton(it), true);
    $$("#fc [data-del]").forEach(b => b.onclick = () => { F.cartons.splice(+b.dataset.del, 1); drawCartons(); });
    keep();
    $("#fgo4").onclick = () => { if (typeof camStop === "function") camStop(); clearInterval(F.poll); flowQuestions($(".rcv")); };
  }
  /* בחירת המוצר של הקרטון: מהשורות שנקראו + מוצרי הספק. "לא יודע" – המנהל ישייך */
  function pickCartonItem(done, required) {
    if (typeof camStop === "function") camStop();
    const ids = new Set(), opts = [];
    F.lines.forEach(l => { if (l.supplier_item_id && !ids.has(l.supplier_item_id)) { ids.add(l.supplier_item_id); opts.push(itemOf(l.supplier_item_id)); } });
    supItems().forEach(i => { if (!ids.has(i.id)) { ids.add(i.id); opts.push(i); } });
    $("#fcam").innerHTML = `<div class="pcard"><b>איזה מוצר?</b><input type="search" id="fpq" placeholder="חיפוש" autocomplete="off" aria-label="חיפוש מוצר">
      <div class="mob-list" id="fpl"></div>${required ? "" : `<button class="btn ghost" type="button" id="fpx">לא יודע – המנהל ישייך</button>`}</div>`;
    const draw = () => { const q = $("#fpq").value.trim();
      $("#fpl").innerHTML = opts.filter(i => i && (!q || i.doc_name.includes(q) || (i.code || "").includes(q))).slice(0, 30)
        .map(i => `<button class="mcard" type="button" data-i="${i.id}"><b>${esc(i.doc_name)}</b>${i.code ? `<span class="mut num">${esc(i.code)}</span>` : ""}</button>`).join("") || `<div class="empty">אין מוצרים לספק הזה עדיין</div>`;
      $$("#fpl [data-i]").forEach(b => b.onclick = () => done(itemOf(b.dataset.i))); };
    $("#fpq").oninput = draw; draw();
    const x = $("#fpx"); if (x) x.onclick = () => done(null);
  }
  /* סריקה רציפה: מוכר → נרשם עם משקל/תוקף/מנה מהברקוד. לא מוכר → צילום המדבקה */
  function scanCartons() {
    $("#fcam").innerHTML = `<div id="fcb"></div><div id="fcr"></div>`;
    later(() => camBox($("#fcb"), code => onScan(code), "ברקוד הקרטון בתוך המסגרת"));
  }
  /* 06/12 אדיר ואורן: הברקוד על הרבע = מספר השחיטה שבשורה, ושני רבעים של אותה פרה נושאים אותו מספר.
     ברקוד כזה הוא לא מזהה של קרטון – נשמר כמנה, משויך לשורה, ולא נחסם ככפול */
  const slaughterLine = raw => raw ? F.lines.findIndex(l => String(l.lot || "").split(/[,;/ ]+/).includes(raw)) : -1;
  function asSlaughter(c) {
    const i = slaughterLine(c.carton_barcode); if (i < 0) return c;
    return Object.assign(c, {lot: c.lot || c.carton_barcode, carton_barcode: null, line_i: c.line_i != null ? c.line_i : i,
      supplier_item_id: c.supplier_item_id || F.lines[i].supplier_item_id || null});
  }
  async function onScan(code) {
    const raw = RCV.clean(code), out = $("#fcr"); if (!out) return;
    const sl = slaughterLine(raw) >= 0;
    if (!sl && F.cartons.some(c => c.carton_barcode === raw)) { out.innerHTML = `<p class="tag-err">הקרטון הזה כבר נסרק עכשיו</p>`; return; }
    if (!sl) try { const s = await rpc("receiving_carton_seen", {p_store_id: STORE.id, p_barcode: raw}); if (s.seen) { out.innerHTML = `<p class="tag-err">הקרטון כבר נקלט (${esc(s.supplier)} · ${when(s.at)})</p>`; return; } }
    catch (e) { return fail(e); }
    const m = RCV.matchCarton(raw, supItems().filter(learned), D.libs), p = m.parsed || {};
    if (m.item) {
      F.cartons.push(asSlaughter({carton_barcode: raw, qty_kg: p.kg, lot: p.lot || null, expires_on: p.expires || null, produced_on: p.produced || null, supplier_item_id: m.item.id}));
      out.innerHTML = `<p class="ok-msg">✓ ${esc(m.item.doc_name)}${p.kg != null ? " · " + esc(kg(p.kg)) : ""}</p>`;
      if (navigator.vibrate) navigator.vibrate(60);
      return drawList();
    }
    out.innerHTML = `<div class="pcard none"><b>קרטון לא מוכר</b><span class="num mut">${esc(raw)}</span>${parsedLine(p)}
      <button class="btn amber" type="button" id="fun">לצלם את המדבקה (פעם אחת למוצר הזה)</button></div>`;
    $("#fun").onclick = () => pickCartonItem(it => photoLabel(raw, it, p.code));
  }
  /* רק הרשימה (בלי לגעת במצלמה שפתוחה) */
  function drawList() {
    const cam = $("#fcam"); const keep = cam ? [...cam.childNodes] : [];
    drawCartons(); const c2 = $("#fcam"); if (c2 && keep.length) { c2.innerHTML = ""; keep.forEach(n => c2.appendChild(n)); }
  }
  /* צילום מדבקה אחת: הברקוד (מהסריקה או מהצילום) + קריאת המדבקה → המבנה נלמד ונשלח לאישור מנהל הקבלה */
  function photoLabel(rawFromScan, it, code, lineName, lineI, after) {
    if (typeof camStop === "function") camStop();
    $("#fcam").innerHTML = `<div class="pcard"><b>צילום מדבקה${it ? " – " + esc(it.doc_name) : ""}</b><span class="mut">מקרוב, שהברקוד והכיתוב יהיו חדים</span>
      <label class="btn amber mob-big">צילום<input type="file" accept="image/*" capture="environment" id="flp" hidden></label><div id="flr"></div></div>`;
    $("#flp").onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      $("#flr").innerHTML = `<div class="empty">קורא את המדבקה…</div>`;
      try {
        const data = await shrink(f), path = photoPath();
        const up = sb.storage.from("safety").upload(path, await (await fetch(data)).blob(), {contentType: "image/jpeg", upsert: false});
        let raw = rawFromScan || await barcodeFromImage(data);
        const {data: res} = await sb.functions.invoke("receipt-parse", {body: {store_id: STORE.id, mode: "label", images: [{data, media_type: "image/jpeg"}]}}).catch(() => ({data: null}));
        const lb = res && res.ok ? res.label : {};
        if (!raw && lb.barcode_digits && lb.barcode_digits.length) raw = lb.barcode_digits.slice().sort((a, b) => b.length - a.length)[0];
        const {error: ue} = await up; if (ue) throw ue;
        const g = raw ? RCV.parseGs1(raw) : null;
        // פריט חדש (עוד אין פריט ספק – נוצר רק בשליחה): לומדים לפי הקוד שבשורה בתעודה (06/12: עצמות מח של לויתן)
        const rule = !raw ? null : g && g.gtin ? {kind: "gs1"} : (it || code) ? RCV.learnRule(raw, [it && it.code, it && it.barcode, code], lb.net_kg, RCV.dateISO(lb.produced_on), RCV.dateISO(lb.expires_on), lb.lot) : null;
        const c = {carton_barcode: raw ? RCV.clean(raw) : null, qty_kg: lb.net_kg != null ? lb.net_kg : null, lot: lb.lot || null,
          expires_on: RCV.dateISO(lb.expires_on), produced_on: RCV.dateISO(lb.produced_on), label_photo: path, label_pending: true,
          supplier_item_id: it ? it.id : null, code: code || null, name: lineName || lb.product_name || null, line_i: lineI,
          label_parse: {raw: raw || null, how: "photo", parsed: {kg: lb.net_kg, lot: lb.lot, expires: lb.expires_on, produced: lb.produced_on}, label: lb, rule}};
        // אותו ברקוד פעמיים = לא מזהה קרטון (למשל מספר שחיטה) – נשאר כמנה, והשרת משייך לפיו לשורה
        if (c.carton_barcode && F.cartons.some(x => x.carton_barcode === c.carton_barcode || x.lot === c.carton_barcode)) { c.lot = c.lot || c.carton_barcode; c.carton_barcode = null; }
        F.cartons.push(asSlaughter(c));
        if (after) return after();
        drawCartons();
        $("#fcam").innerHTML = `<p class="ok-msg">✓ נשמר${lb.net_kg != null ? " · " + esc(kg(lb.net_kg)) : ""}${lb.expires_on ? " · תוקף " + esc(lb.expires_on) : ""}</p>
          <p class="mut rf-sm">${rule ? "המבנה נלמד – מנהל הקבלה יאשר, ובפעם הבאה רק סורקים." : "מנהל הקבלה יזהה את המדבקה."}</p>`;
      } catch (err) { $("#flr").innerHTML = `<p class="tag-err">${esc(err.message || "הצילום לא נשמר")} – לנסות שוב</p>`; }
    };
  }
  async function barcodeFromImage(dataUrl) {
    if (!("BarcodeDetector" in window)) return null;
    try {
      const img = await createImageBitmap(await (await fetch(dataUrl)).blob());
      const r = await new BarcodeDetector({formats: await BarcodeDetector.getSupportedFormats()}).detect(img);
      return r.length ? r.map(x => x.rawValue).sort((a, b) => RCV.digits(b).length - RCV.digits(a).length)[0] : null;
    } catch (e) { return null; }
  }
  function noLabelCarton(it) {
    $("#fcam").innerHTML = `<div class="pcard"><b>קרטון בלי מדבקה – ${esc(it.doc_name)}</b>
      <div class="rcv-2"><label>משקל מוערך (ק"ג)<input id="fnk" inputmode="decimal" class="num"></label><label>כמה קרטונים<input id="fnn" inputmode="numeric" class="num" value="1"></label></div>
      <button class="btn amber" type="button" id="fnok">הוספה</button></div>`;
    $("#fnok").onclick = () => {
      const k = RCV.num($("#fnk").value), n = Math.max(1, Math.min(50, parseInt($("#fnn").value, 10) || 1));
      for (let j = 0; j < n; j++) F.cartons.push({carton_barcode: null, qty_kg: k, estimated: true, supplier_item_id: it.id});
      drawCartons();
    };
  }
  /* חיתוך מה שזוהה (וטרינרית / משרד הבריאות / כשרות) מתוך הצילום, ושמירת הקטע לטופס */
  async function cropRegions(docs) {
    F.regions = [];
    for (const d of docs) {
      const pg = F.pages[(+d.page || 1) - 1];
      const r = {kind: d.kind, value: d.value || null, issuer: d.issuer || null, valid_until: d.valid_until || null, note: d.note || null, page: +d.page || 1, box: d.box || null, crop: null};
      if (pg && pg.media === "image/jpeg" && Array.isArray(d.box) && d.box.length === 4) {
        try {
          if (!pg.data && pg.path) {                  // טיוטה שחזרה: הצילום בענן, לא בזיכרון
            const {data: b, error: de} = await sb.storage.from("safety").download(pg.path); if (de) throw de;
            pg.data = URL.createObjectURL(b);
          }
          const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = pg.data; });
          const [x0, y0, x1, y1] = RCV.cropBox(d.box);
          const cv = document.createElement("canvas"), W = img.width, H = img.height;
          cv.width = Math.max(1, Math.round((x1 - x0) * W)); cv.height = Math.max(1, Math.round((y1 - y0) * H));
          cv.getContext("2d").drawImage(img, x0 * W, y0 * H, cv.width, cv.height, 0, 0, cv.width, cv.height);
          const path = photoPath(), blob = await new Promise(ok => cv.toBlob(ok, "image/jpeg", 0.85));
          const {error} = await sb.storage.from("safety").upload(path, blob, {contentType: "image/jpeg", upsert: false});
          if (!error) { r.crop = path; r.cropUrl = cv.toDataURL("image/jpeg", 0.7); }
        } catch (e) { /* בלי חיתוך – הדף המלא בטופס */ }
      }
      F.regions.push(r);
    }
  }

  /* יתרת פיקדון אצל הספק (משטחים, פלסטונים, ארגזים) – "חייבים להחזיר X". "החזרנו" נרשם עם מי ומתי */
  function depositsHtml(deps) {
    const owe = (deps || []).filter(d => d.balance > 0);
    if (!owe.length) return "";
    return `<div class="rf-note rf-dep"><b>פיקדון אצלנו – להחזיר לספק:</b>${owe.map(d => `<span><b class="num">${qn(d.balance)}</b> ${esc(d.name)}
      <button class="link" type="button" data-ret="${d.item_id}" data-n="${d.balance}">החזרנו</button></span>`).join("")}</div>`;
  }
  function wireDeposits(sup) {
    $$("#fdep [data-ret]").forEach(b => b.onclick = async () => {
      const n = prompt("כמה החזרתם עכשיו?", b.dataset.n); if (n == null) return;
      const v = RCV.num(n); if (!v || v <= 0) return toast("כמות לא תקינה");
      try { const r = await rpc("receiving_deposit_return", {p_item: b.dataset.ret, p_units: v}); $("#fdep").innerHTML = depositsHtml(r.deposits); wireDeposits(sup); toast("נרשם"); }
      catch (e) { fail(e); }
    });
  }
  /* ---------- 4. שאלות הטופס + שליחה (הפענוח ממשיך ברקע) ---------- */
  const REGION_HE = {vet: "תעודה וטרינרית", moh: "אישור משרד הבריאות", kosher: "כשרות"};
  const regionsFor = id => F.regions.filter(r => (id === "kosher" && r.kind === "kosher") || (id === "vet" && (r.kind === "vet" || r.kind === "moh")));
  /* 0128 (אפי 06/12): "כן" על אישור שלא זוהה בצילום → מבקשים לצלם אותו. הצילום נשמר לספק כדוגמה, והפענוח הבא מזהה לבד */
  const NEED_HE = {vet: "האישור הווטרינרי", kosher: "אישור הכשרות"};
  const needKind = id => id === "vet" ? "vet" : id === "kosher" ? "kosher" : null;
  const needPhoto = id => { const k = needKind(id); return !!k && F.jobDone === "done" && F.answers[id] === "yes" && !regionsFor(id).length && !(F.answers[id + "_photos"] || []).length; };
  function needHtml(f) {
    const k = needKind(f.id); if (!k || F.jobDone !== "done" || F.answers[f.id] !== "yes" || regionsFor(f.id).length) return "";
    const n = (F.answers[f.id + "_photos"] || []).length, h = (F.hints || []).find(x => x.kind === k);
    return `<div class="rf-need ${n ? "ok" : ""}"><b>${n ? `✓ ${NEED_HE[k]} צולם` : `לא מצאתי את ${NEED_HE[k]} בצילום – צלם אותו`}</b>
      ${h && h.hint ? `<span class="rf-sm">אצל ${esc(F.sup.name)}: ${esc(h.hint)}</span>` : ""}
      ${n ? "" : `<span class="mut rf-sm">פעם אחת – ובפעם הבאה אזהה אותו לבד אצל הספק הזה</span>`}
      <label class="btn ${n ? "ghost" : "amber"}">${n ? "לצלם שוב" : "צילום האישור"}<input type="file" accept="image/*" capture="environment" data-ph="${f.id}_photos" data-kind="${k}" hidden></label>
      <span class="rf-phn mut">${n ? `<span class="num">${n}</span> תמונות` : ""}</span></div>`;
  }
  /* מה שזוהה → הערה + קטע לשאלה המתאימה (כשרות → kosher, וטרינרית/משרד הבריאות → vet). רק לשאלות שעוד לא נענו */
  function applyRegions(def, A) {
    // מספר התעודה מהקריאה (אפי 07/12): שדה עם auto = "doc_no" (או המזהה docno / doc_no) – רק כשהעובד לא מילא בעצמו
    const dn = F.doc && F.doc.doc_no ? String(F.doc.doc_no).trim() : "";
    if (dn) def.filter(f => f.type === "text" && (f.auto === "doc_no" || /^doc_?no$/.test(f.id || ""))).forEach(f => { if (!String(A[f.id] || "").trim()) A[f.id] = dn; });
    def.filter(f => f.type === "yesno").forEach(f => {
      const rs = regionsFor(f.id); if (!rs.length || A[f.id] != null) return;
      A[f.id] = "yes";
      A[f.id + "_note"] = "זוהה: " + rs.map(r => REGION_HE[r.kind] + (r.value ? " " + r.value : "") + (r.issuer ? " (" + r.issuer + ")" : "")).join(" · ");
      A[f.id + "_photos"] = rs.filter(r => r.crop).map(r => r.crop);
    });
    // שדות "צילום תעודה וטרינרית / כשרות" – מתמלאים מהקטעים שנחתכו (העובד לא מצלם שוב)
    def.filter(f => f.type === "photos").forEach(f => {
      const kind = /kosher/.test(f.id) ? "kosher" : /vet/.test(f.id) ? "vet" : null;
      const crops = F.regions.filter(r => r.crop && (r.kind === kind || (kind === "vet" && r.kind === "moh"))).map(r => r.crop);
      if (crops.length && !(A[f.id] || []).length) A[f.id] = crops;
    });
  }
  const jobLine = () => !F.job ? (F.pages.length ? "מתחיל לקרוא את התעודה…" : "")
    : F.jobDone === "done" ? `התעודה נקראה ✓ ${F.lines.length ? `(<span class="num">${F.lines.length}</span> שורות)` : "– לא נמצאו שורות"}${F.jobSecs != null ? ` · <span class="num">${F.jobSecs}</span> שנ'` : ""}`
    : F.jobDone === "failed" ? "התעודה לא נקראה – הטופס יישלח עם הצילומים"
    : "קורא את התעודה ברקע… אפשר להמשיך לענות";
  /* פס "מנתח את התעודה": אחוז לפי הזמן שעבר (הערכה ~40 שנ', עד 95% עד שהקריאה מסתיימת) */
  const EST_S = 40, STUCK_S = 90;
  const jobElapsed = () => F.jobAt ? (Date.now() - F.jobAt) / 1000 : 0;
  function progressHtml() {
    if (!F.pages.length) return "";
    const done = F.jobDone === "done", bad = F.jobDone === "failed";
    const pct = done || bad ? 100 : Math.min(95, Math.round(jobElapsed() / EST_S * 100));
    const txt = done ? `התעודה נקראה ✓ ${F.lines.length ? `· <span class="num">${F.lines.length}</span> מוצרים` : "– לא נמצאו מוצרים"}`
      : bad ? "התעודה לא נקראה – אפשר להמשיך, הצילומים נשמרים בטופס" : `מנתח את התעודה… <span class="num">${pct}%</span>`;
    return `<div class="rf-prog ${done ? "ok" : bad ? "bad" : ""}" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i><span>${txt}</span></div>`;
  }
  function flowQuestions(box) {
    const def = (F.form.definition || {}).fields || [], A = F.answers;
    A.supplier = F.sup.name;
    const docField = def.find(f => f.type === "photos" && /invoice|doc$/.test(f.id) && f.required) || def.find(f => f.type === "photos");
    if (docField) A[docField.id] = F.pages.filter(p => p.path).map(p => p.path);
    applyRegions(def, A);
    if (!F.hints && F.sup && F.sup.id) {             // מה שלמדנו על האישורים של הספק (0128) – להצגה בבקשת הצילום
      F.hints = []; const cur0 = F;
      sb.from("supplier_doc_hints").select("kind,hint").eq("supplier_id", F.sup.id)
        .then(({data}) => { if (F === cur0 && data && data.length) { F.hints = data; if (document.body.contains($("#fqf"))) render(); } }, () => {});
    }
    // אין צילום נוסף בשלב הזה: מסמכים (וטרינרית, משרד הבריאות, כשרות) נלקחים מהצילומים שכבר צולמו. צילום ליקוי – בתוך שאלת כן/לא
    const qs = def.filter(f => f.type !== "supplier" && f.type !== "photos");
    const regsHtml = () => F.regions.length ? F.regions.map(r => `<div class="rf-reg">${r.cropUrl ? `<img src="${r.cropUrl}" alt="">` : ""}<span><b>${REGION_HE[r.kind]}</b> <span class="ok-msg">זוהתה</span>
        <span class="mut num">${esc([r.value, r.issuer, r.valid_until && "בתוקף עד " + r.valid_until].filter(Boolean).join(" · "))}</span></span></div>`).join("") : "";
    const render = () => {
      box.innerHTML = `<h2>${esc(F.form.short)}</h2>${step(4, "בדיקת הסחורה")}<p class="rf-q">בזמן שאני קורא את התעודה – בדוק את הסחורה וענה על השאלות</p>
        <div id="fjs">${progressHtml()}</div>${handHtml()}
        ${needOn() ? `<div id="fneed">${planBox()}</div>` : needDef().need_check && F.job && !F.jobDone ? `<div id="fneed" class="mut rf-sm">נדרש מול התקבל לפי תוכנית הייצור – יופיע כאן כשהתעודה תיקרא</div>` : ""}
        <div class="mob-list" id="freg">${regsHtml()}</div>
        <form id="fqf" class="rcv-form">${qs.map(f => fieldHtml(f, A)).join("")}
          <label>הערות לקבלה<textarea id="fqn" rows="2" placeholder="חוסר, החזרה, טמפרטורה…">${esc(A._notes != null ? A._notes : F.doc && F.doc.handwritten ? "בכתב יד: " + F.doc.handwritten : "")}</textarea></label>
          <p id="fqe" class="tag-err" role="alert"></p>
          <button class="btn amber mob-big" type="submit" id="fqs">המשך</button>
          <button class="btn ghost" type="button" id="fskip" hidden>להמשיך בלי לחכות – הקריאה תושלם ברקע</button></form>`;
      box.prepend(rfBack("מסמכים", () => { clearInterval(F.poll); flowDocs(box); }));
      keep("questions");
      $("#fqf").addEventListener("input", () => setTimeout(() => keep(), 0));   // אחרי שהמאזין של הטופס עדכן את התשובה
      $("#fqf").addEventListener("click", e => { if (e.target.closest("[data-yn],[data-neg]")) setTimeout(() => keep(), 0); });
      $("#fqf").addEventListener("click", e => {
        const ng = e.target.closest("[data-neg]");
        if (ng) { const id = ng.dataset.neg, inp = $(`#fqf [data-f="${id}"]`); let v = String(inp.value || "").trim().replace(/^[−–]/, "-");
          v = v.startsWith("-") ? v.slice(1) : "-" + v; inp.value = v === "-" ? "-" : v; A[id] = inp.value === "-" ? "" : inp.value; inp.focus(); return; }
        const b = e.target.closest("[data-yn]"); if (!b) return; const [id, v] = b.dataset.yn.split(":"); A[id] = v;
        if (needKind(id) && F.jobDone === "done") { keep(); return render(); }      // "כן" בלי אישור שזוהה → מופיעה בקשת הצילום
        $$(`[data-yn^="${id}:"]`).forEach(x => x.classList.toggle("on", x === b)); const nb = $(`#fqf [data-no="${id}"]`); if (nb) nb.hidden = v !== "no"; });
      $("#fqf").addEventListener("input", e => { const t = e.target; if (t.dataset.f) A[t.dataset.f] = t.value.replace(/^[−–]/, "-").replace(",", "."); if (t.dataset.note) A[t.dataset.note + "_note"] = t.value; if (t.id === "fqn") A._notes = t.value; });
      $("#fqf").addEventListener("change", async e => {
        const t = e.target; if (t.type !== "file" || !t.files.length) return;
        const key = t.dataset.ph, kind = t.dataset.kind; t.disabled = true;
        for (const f of t.files) { try { const path = photoPath(); const {error} = await sb.storage.from("safety").upload(path, await (await fetch(await shrink(f))).blob(), {contentType: "image/jpeg"});
          if (error) throw error;
          if (kind) {                                   // אישור שלא זוהה: מחליף צילום קודם, נכנס לשדה הצילומים של הטופס ונשמר לספק כדוגמה
            const qid = key.replace(/_photos$/, ""); A[key] = [path]; A[qid + "_note"] = `${NEED_HE[kind]} צולם בנפרד (לא זוהה בתעודה)`;
            const pf = def.find(x => x.type === "photos" && (kind === "vet" ? /vet/ : /kosher/).test(x.id)); if (pf) A[pf.id] = [path];
            rpc("receiving_doc_hint_save", {p_supplier: F.sup.id, p_kind: kind, p_sample: path}).catch(() => {});
          } else (A[key] = A[key] || []).push(path);
        } catch (er) { toast("התמונה לא עלתה – לנסות שוב"); } }
        t.disabled = false; keep();
        if (kind) return render();
        const n = t.closest("label").querySelector(".rf-phn"); if (n) n.textContent = `${(A[key] || []).length} תמונות`;
      });
      $("#fqf").onsubmit = e => { e.preventDefault(); afterQuestions(box, qs); };
      $("#fskip").onclick = () => { if (!checkAnswers(qs)) return; clearInterval(F.poll); flowSubmit(box, qs); };
      gate();
      loadNeed();
    };
    render();
    // כל 3 שניות: האם הפענוח הסתיים? אם כן – מה שזוהה נכנס לטופס (בלי לאבד מה שכבר נענה)
    clearInterval(F.poll);
    const cur = F;
    function gate() {                         // "המשך" רק כשהקריאה הסתיימה; תקוע/נכשל → אפשר להמשיך בלי לחכות
      const b = $("#fqs"), sk = $("#fskip"); if (!b) return;
      const waiting = !!F.job && !F.jobDone;
      if (F.wantNext && waiting) { b.disabled = true; b.textContent = "ממתין לסיום הקריאה…"; }
      if (sk) sk.hidden = !(waiting && jobElapsed() > STUCK_S);      // נתקע (יותר מדקה וחצי) → אפשר להמשיך בלי לחכות
    }
    F.questionsGo = () => { clearInterval(cur.poll); afterQuestions(box, qs); };
    F.poll = setInterval(async () => {
      if (F !== cur || !document.body.contains($("#fqf"))) return clearInterval(cur.poll);
      const was = F.jobDone, st = await pollJob().catch(() => false);
      if (st && !was) { applyRegions(def, A); render(); if (F.wantNext) return F.questionsGo(); }
      else { const el = $("#fjs"); if (el) el.innerHTML = progressHtml(); gate(); }
      if (st) clearInterval(cur.poll);
    }, 3000);
  }
  function checkAnswers(qs) {
    const A = F.answers;
    const missing = qs.filter(f => (f.type === "yesno" || f.type === "number" || f.required) && f.type !== "section"
      && (A[f.id] == null || A[f.id] === "" || (Array.isArray(A[f.id]) && !A[f.id].length))).map(f => f.label);
    qs.filter(f => needPhoto(f.id)).forEach(f => missing.push("צילום " + NEED_HE[needKind(f.id)] + " (או \"לא\" אם אין)"));
    if (missing.length) { $("#fqe").textContent = "חסר למלא: " + missing.join(", "); return false; }
    $("#fqe").textContent = ""; return true;
  }
  function fieldHtml(f, A) {
    const hint = f.hint ? `<span class="mut rf-sm">${esc(f.hint)}</span>` : "";
    if (f.type === "section") return `<h3>${esc(f.label)}</h3>`;
    if (f.type === "yesno") return `<div class="rf-yn"><b>${esc(f.label)}</b>${hint}<div class="rcv-row2">
        <button type="button" class="btn ${A[f.id] === "yes" ? "on" : ""}" data-yn="${f.id}:yes">כן</button><button type="button" class="btn ${A[f.id] === "no" ? "on" : ""}" data-yn="${f.id}:no">לא</button></div>
        ${A[f.id + "_note"] && A[f.id] !== "no" ? `<span class="mut rf-sm">${esc(A[f.id + "_note"])}</span>` : ""}${F ? needHtml(f) : ""}
        <label data-no="${f.id}" ${A[f.id] === "no" ? "" : "hidden"}>מה הבעיה?<input data-note="${f.id}" value="${esc(A[f.id + "_note"] && A[f.id] === "no" ? A[f.id + "_note"] : "")}">
          ${f.photo_on_no ? `<span class="btn ghost">צילום הליקוי<input type="file" accept="image/*" capture="environment" data-ph="${f.id}_photos" hidden></span><span class="rf-phn mut"></span>` : ""}</label></div>`;
    if (f.type === "number") return `<label>${esc(f.label)}${f.unit ? ` (${esc(f.unit)})` : ""}${hint}<span class="rf-num"><input data-f="${f.id}" inputmode="decimal" class="num" dir="ltr" value="${esc(A[f.id] || "")}">
        <button type="button" class="btn ghost" data-neg="${f.id}" aria-label="פלוס/מינוס">±</button></span></label>`;
    if (f.type === "choice") return `<label>${esc(f.label)}${hint}<select data-f="${f.id}"><option value=""></option>${(f.options || []).map(o => `<option ${A[f.id] === o ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label>`;
    return `<label>${esc(f.label)}${hint}<input data-f="${f.id}" value="${esc(A[f.id] || "")}"></label>`;
  }
  /* אחרי השאלות: אם הקריאה הסתיימה ויש שורות שהמדבקה שלהן לא מוכרת – צילום קרטון אחד לכל אחת. אחרת – שליחה מיד */
  async function afterQuestions(box, qs) {
    if ($("#fqe") && !checkAnswers(qs)) return;
    if (F.jobP) await F.jobP;
    await pollJob().catch(() => false);
    if (F.pages.length && F.job && !F.jobDone) {          // עוד קורא – ממתינים; הבדיקה הבאה תעביר לבד
      F.wantNext = true; const b = $("#fqs"); if (b) { b.disabled = true; b.textContent = "ממתין לסיום הקריאה…"; }
      return;
    }
    clearInterval(F.poll);
    if (F.jobDone === "done" && F.lines.length) return flowLabels(box, qs);
    flowSubmit(box, qs);
  }
  /* שלב 5 – המוצרים מהתעודה. מוצר שלא מכירים את המדבקה שלו: המלצה "צלם קרטון אחד". מוצר מוכר – בלי בקשה */
  /* "כתוב בכתב יד: …" – מה שהקריאה מצאה בכתב יד על התעודה */
  const handHtml = () => F.doc && F.doc.handwritten ? `<div class="rf-note rf-hw"><b>כתוב בכתב יד:</b><span>${esc(F.doc.handwritten)}</span></div>` : "";
  const dmyS = iso => iso ? iso.split("-").reverse().join("/") : "";
  const retUnit = l => l.qty_kg != null ? "kg" : "units";
  const retText = r => r.full ? "הוחזר במלואו" : `הוחזר ${qn(r.qty)} ${r.unit === "units" ? "יח'" : "ק\"ג"}`;
  /* 0126: התעודה כבר נקלטה? (אותו ספק + אותו מספר, גם אם נקרא עם קידומת) */
  const dupHtml = () => F.dup && F.dup.seen ? `<div class="rf-note rf-dup"><b>התעודה הזאת כבר נקלטה</b><span>מספר ${esc(F.dup.doc_no)} · ${esc(new Date(F.dup.at).toLocaleString("he-IL", {day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"}))}${F.dup.form_no ? ` · טופס ${F.dup.form_no}` : ""}. אם תשלח – הטופס יישמר, אבל הסחורה לא תיקלט שוב.</span></div>` : "";
  function flowLabels(box, qs) {
    // הצעה מהקריאה: "הוחזר" בכתב יד ליד שורה
    F.lines.forEach(l => { if (l.ret === undefined && l.returned) l.ret = {full: false, qty: l.returned, unit: retUnit(l), suggested: true}; });
    if (F.dup === undefined && F.sup && F.doc && F.doc.doc_no) {
      F.dup = null;
      sb.rpc("receiving_doc_seen", {p_supplier: F.sup.id, p_doc_type: F.doc.doc_type === "invoice" ? "invoice" : "delivery", p_doc_no: F.doc.doc_no})
        .then(({data}) => { if (data && data.seen) { F.dup = data; const b = $("#fdup"); if (b) b.innerHTML = dupHtml(); } }, () => {});
    }
    let open = null;
    const draw = () => {
      const lines = F.lines, unk = lines.filter(l => !deposit(l) && !learned(itemOf(l.supplier_item_id)) && !finished(l) && !needRaw(l)).length;
      box.innerHTML = `<h2>${esc(F.sup.name)}</h2>${step(5, "המוצרים בתעודה")}<div id="fdup">${dupHtml()}</div>${handHtml()}
        ${needOn() ? `<div id="fneed">${planBox()}</div>` : ""}
        ${unk ? `<p class="mut" style="margin:0">ליד מוצר שעוד לא מכירים את המדבקה שלו – צלם קרטון אחד. בפעם הבאה לא נבקש.</p>` : ""}
        <div class="mob-list">${lines.map((l, i) => { const dep = deposit(l), known = learned(itemOf(l.supplier_item_id)), fin = !dep && !known && finished(l), ok = dep || known || fin,
            done = F.cartons.some(c => c.label_pending && c.line_i === i), r = l.ret;
          return `<div class="rf-line ${r ? "rf-ret" : ""}"><span class="pc-h"><b>${esc(l.name || l.code || "מוצר")}</b>${dep ? `<span class="rf-pill">פיקדון – להחזיר לספק</span>` : known ? `<span class="rf-pill ok">מוכר</span>` : fin ? `<span class="rf-pill ok">נמכר בחנות</span>` : done ? `<span class="ok-msg">צולם ✓</span>` : ""}</span>
            <span class="mut num">${[(l.barcode || l.code) && (String(l.barcode || l.code).replace(/\D/g, "").length >= 8 ? "ברקוד " : "קוד ") + esc(l.barcode || l.code), l.qty_kg != null && qn(l.qty_kg) + " ק\"ג", l.units != null && qn(l.units) + " יח'",
              l.produced_on && "ייצור " + dmyS(l.produced_on), l.expires_on && "תוקף " + dmyS(l.expires_on)].filter(Boolean).join(" · ")}</span>
            ${l.notes ? `<span class="rf-sm">✍ ${esc(l.notes)}</span>` : ""}
            ${r ? `<span class="rf-retline"><b>${esc(retText(r))}</b>${r.suggested ? " (לפי הכתוב בתעודה)" : ""} <button class="link" type="button" data-ret="${i}">שינוי</button> <button class="link" type="button" data-unret="${i}">ביטול</button></span>` : ""}
            ${open === i ? `<div class="rf-retbox"><div class="rcv-row2"><button class="btn" type="button" data-full="${i}">הוחזר במלואו</button><button class="btn" type="button" data-part="${i}">הוחזר חלקית</button></div>
              <div id="frp" hidden><label>כמה הוחזר (${retUnit(l) === "kg" ? "ק\"ג" : "יחידות"})<span class="rf-num"><input id="frq" inputmode="decimal" class="num" dir="ltr" value="${r && !r.full ? esc(r.qty) : ""}"><button class="btn amber" type="button" data-okp="${i}">אישור</button></span></label></div></div>` : ""}
            ${slHtml(l, i)}${rawHtml(l, i)}${expHtml(l, i)}
            <div class="rf-lb">${!ok && !done && !needRaw(l) ? `<button class="btn amber" type="button" data-ph="${i}">צלם קרטון אחד</button>` : `<span></span>`}${!r && open !== i ? `<button class="btn ghost" type="button" data-ret="${i}">הוחזר</button>` : ""}</div></div>`; }).join("")}</div>
        <div id="fcam"></div>
        <button class="btn amber mob-big" type="button" id="flgo">חתימה ושליחה</button>`;
      box.prepend(rfBack("שאלות", () => flowQuestions(box)));
      keep("labels");
      $$("[data-ph]").forEach(b => b.onclick = () => { const i = +b.dataset.ph, l = lines[i];
        photoLabel(null, itemOf(l.supplier_item_id), l.code, l.name, i, () => draw()); });
      $$("[data-ret]").forEach(b => b.onclick = () => { open = +b.dataset.ret; draw(); });
      $$("[data-unret]").forEach(b => b.onclick = () => { lines[+b.dataset.unret].ret = null; draw(); });
      $$("[data-full]").forEach(b => b.onclick = () => { const l = lines[+b.dataset.full]; l.ret = {full: true, qty: l.qty_kg != null ? l.qty_kg : l.units, unit: retUnit(l)}; open = null; draw(); });
      $$("[data-part]").forEach(b => b.onclick = () => { $("#frp").hidden = false; $("#frq").focus(); });
      $$("[data-okp]").forEach(b => b.onclick = () => {
        const l = lines[+b.dataset.okp], q = RCV.num($("#frq").value), max = l.qty_kg != null ? l.qty_kg : l.units;
        if (!q || q <= 0) return toast("כמות לא תקינה");
        if (max != null && q >= max) l.ret = {full: true, qty: max, unit: retUnit(l)}; else l.ret = {full: false, qty: q, unit: retUnit(l)};
        open = null; draw();
      });
      $("#flgo").onclick = () => {
        // 0134e: שורה בלי בחירה לא עוברת בשקט – מסמנים ומקפיצים אליה
        const open_ = lines.map((l, i) => needRaw(l) ? i : -1).filter(i => i >= 0);
        if (open_.length) {
          F.missHi = new Set(open_); draw();
          const el = $("#rfp" + open_[0]); if (el) el.scrollIntoView({behavior: "smooth", block: "center"});
          return toast(open_.length === 1 ? "שורה אחת עוד בלי בחירה – גם \"לא יודע\" בסדר" : `${open_.length} שורות עוד בלי בחירה – גם "לא יודע" בסדר`);
        }
        // 0134q (אפי 13/12): רבע בלי מספר שחיטה לא עובר – זה הזיהוי היחיד שלו בפירוק
        const noSl = lines.map((l, i) => slMissing(l) ? i : -1).filter(i => i >= 0);
        if (noSl.length) {
          const el = $("#rfs" + noSl[0]); if (el) el.scrollIntoView({behavior: "smooth", block: "center"});
          return toast(noSl.length === 1 ? "חסר מספר שחיטה לרבע – לסרוק את הטיקט שעל הרבע" : `חסר מספר שחיטה ב־${noSl.length} שורות של רבעים – לסרוק את הטיקטים`);
        }
        const miss = lines.filter(l => needExp(l) && !l.expires_on);
        if (miss.length && !confirm(`חסר תוקף ל: ${miss.map(l => l.name || l.code).join(", ")}.\nלשלוח בלי? (אפשר לצלם את התאריך על השק)`)) return;
        flowSubmit(box, qs);
      };
      wireRaw(draw);
      wireExp(draw);
      wireSl(draw);
      loadNeed();
      if (!QRX && !qrxBusy) { qrxBusy = true; loadQrx().then(() => { if ($("#flgo")) draw(); }); }
      // מוצרי הקופה – כדי להציע "נמכר בחנות: <המוצר>" לפי הברקוד שבשורה
      if (!PRODS && !prodsBusy && lines.some(needRaw)) { prodsBusy = true; prods().then(() => { prodsBusy = false; if ($("#flgo")) draw(); }, () => { prodsBusy = false; }); }
    };
    draw();
  }
  /* 0134 (אפי 07/12): חומר גלם שצריך תוקף ומנה בקבלה (raw_materials.recv_expiry – תבלינים לייצור).
     מהתעודה / מהדיאגנוסטיקה של הספק (נקרא עם הדפים), או צילום התאריך על השק, או הקלדה. נשלח עם הטופס (p_line_info) */
  const lineRaw = l => { const it = itemOf(l.supplier_item_id); return rawOf(l.link ? l.link.id : it && it.raw_material_id); };
  /* 09/12 (אפי): מוצר שנמכר בחנות כמו שהוא (מקושר למוצר בקופה) – בלי "צלם קרטון אחד". צילום מדבקה – רק לחומר גלם */
  const finished = l => { if (l.link) return false; if (l.sale) return true; const it = itemOf(l.supplier_item_id); return !!(it && it.sale_plu && !it.raw_material_id); };
  /* הברקוד שבשורת התעודה = מוצר בקופה (שיפקה: כל 17 השורות הן ברקוד המוצר) → מציעים אותו ראשון */
  const posMatch = l => {
    if (!PRODS) return null;
    const ds = [l.code, l.barcode].map(x => String(x || "").replace(/\D/g, "")).filter(x => x.length >= 7);
    return ds.length ? PRODS.find(p => ds.some(d => String(p.plu) === d || String(p.bc || "") === d || String(p.plu) === d.replace(/^0+/, ""))) || null : null;
  };
  const needExp = l => { if (deposit(l)) return false; const r = lineRaw(l); return !!(r && r.recv_expiry); };
  let expOpen = null;
  function expHtml(l, i) {
    if (!needExp(l)) return "";
    if (l.expires_on && expOpen !== i) return `<span class="rf-raw ok">תוקף <b class="num">${esc(dmyS(l.expires_on))}</b>${l.lot ? ` · מנה <span class="num">${esc(l.lot)}</span>` : ""}${l.exp_photo ? " · מצילום" : l.exp_user ? "" : " · מהתעודה"} ✓
      <button class="link" type="button" data-expx="${i}">שינוי</button></span>`;
    return `<div class="rf-rawpick"><b>צריך תוקף ומנה</b>
      <span class="mut rf-sm">צלם את התאריך על השק (או דיאגנוסטיקה מהספק בשלב הצילום – נקרא לבד)</span>
      <div class="rcv-row2"><label class="btn amber">צילום התאריך<input type="file" accept="image/*" capture="environment" data-expph="${i}" hidden></label>
        <button class="btn ghost" type="button" data-expin="${i}">הקלדה</button></div>
      <div id="fex${i}">${expOpen === i ? expForm(l, i) : ""}</div></div>`;
  }
  const expForm = (l, i) => `<div class="rcv-2"><label>תוקף<input type="date" id="fexd" value="${esc(l.expires_on || "")}"></label>
      <label>מנה / אצווה<input id="fexl" class="num" dir="ltr" value="${esc(l.lot || "")}"></label></div>
      <button class="btn amber" type="button" data-expok="${i}">אישור</button>`;
  function wireExp(redraw) {
    const lines = F.lines;
    const open = i => { expOpen = i; redraw(); const d = $("#fexd"); if (d) d.focus(); };
    $$("[data-expin]").forEach(b => b.onclick = () => open(+b.dataset.expin));
    $$("[data-expx]").forEach(b => b.onclick = () => open(+b.dataset.expx));
    $$("[data-expok]").forEach(b => b.onclick = () => {
      const l = lines[+b.dataset.expok], d = $("#fexd").value, lot = $("#fexl").value.trim();
      if (!d) return toast("חסר תאריך תוקף");
      Object.assign(l, {expires_on: d, lot: lot || l.lot || "", exp_user: true}); expOpen = null; keep(); redraw();
    });
    $$("[data-expph]").forEach(inp => inp.onchange = async e => {
      const i = +inp.dataset.expph, l = lines[i], f = e.target.files[0]; if (!f) return;
      const out = $("#fex" + i); if (out) out.innerHTML = `<div class="empty">קורא את התאריך…</div>`;
      try {
        const data = await shrink(f), path = photoPath();
        const {error: ue} = await sb.storage.from("safety").upload(path, await (await fetch(data)).blob(), {contentType: "image/jpeg", upsert: false});
        if (ue) throw ue;
        const {data: res} = await sb.functions.invoke("receipt-parse", {body: {store_id: STORE.id, mode: "label", images: [{data, media_type: "image/jpeg"}]}}).catch(() => ({data: null}));
        const lb = res && res.ok ? res.label : {}, d = RCV.dateISO(lb.expires_on);
        Object.assign(l, {exp_photo: path, exp_user: true, lot: lb.lot || l.lot || ""});
        if (d) { l.expires_on = d; expOpen = null; toast(`תוקף ${dmyS(d)}${lb.lot ? " · מנה " + lb.lot : ""}`); }
        else { expOpen = i; toast("התאריך לא נקרא – להקליד אותו (הצילום נשמר)"); }
        keep(); redraw();
      } catch (err) { if (out) out.innerHTML = `<p class="tag-err">${esc(err.message || "הצילום לא נשמר")} – לנסות שוב</p>`; }
    });
  }
  /* 0134q (אפי 13/12): רבע (עגל/בקר עם עצם) – חובה מספר שחיטה. הוא מודפס על הטיקט שעל הרבע (הברקוד = המספר)
     ובתעודה בעמודה "שחיטות". מהתעודה → ✓; חסר → סורקים את הטיקט או מקלידים. "אין טיקט" – נרשם בשורה.
     רבע = שם לפי סוג הייצור "פירוק רבעים" (quarter_rx) ומשקל של 40 ק"ג ומעלה ליחידה (לא קרטון נתחים) */
  let QRX = null, qrxBusy = false, slOpen = null;
  async function loadQrx() {
    let rx = "רבע|קדמי|אחורי|חצי עגל|קיט אחורי|גב עגל|טלה|כבש", no = "ארטישוק|עוף|הודו|פטם";
    try { const {data} = await sb.from("production_kinds").select("quarter_rx,quarter_no").eq("entry", "quarters").limit(1);
      if (data && data[0]) { rx = data[0].quarter_rx || rx; no = data[0].quarter_no || no; } } catch (e) {}
    try { QRX = {rx: new RegExp(rx), no: new RegExp(no)}; } catch (e) { QRX = {rx: /רבע|קדמי|אחורי/, no: /עוף|הודו/}; }
  }
  const slList = lot => String(lot || "").split(/[\s,;/]+/).map(x => x.replace(/\D/g, "")).filter(x => x.length >= 3);
  const needSl = l => {
    if (!QRX || deposit(l) || l.ret && l.ret.full) return false;
    const nm = String(l.name || (itemOf(l.supplier_item_id) || {}).doc_name || "");
    if (!QRX.rx.test(nm) || QRX.no.test(nm)) return false;
    const kg = +l.qty_kg || 0, per = +l.units > 0 ? kg / +l.units : kg;
    return per >= 40;
  };
  const slMissing = l => needSl(l) && !slList(l.lot).length && !l.no_tag;
  function slHtml(l, i) {
    if (!needSl(l)) return "";
    const a = [...new Set(slList(l.lot))];
    if (slOpen !== i && (a.length || l.no_tag)) return `<span class="rf-raw ok" id="rfs${i}">${a.length ? `שחיטה <b class="num">${a.map(esc).join(", ")}</b>${l.sl_user ? " · מהטיקט" : " · מהתעודה"}` : "אין טיקט על הרבע"} ✓
      <button class="link" type="button" data-slx="${i}">שינוי</button></span>`;
    return `<div class="rf-rawpick rf-sl" id="rfs${i}"><b>חובה: מספר שחיטה מהטיקט שעל הרבע</b>
      <span class="mut rf-sm">סורקים את הברקוד שעל הטיקט (או מקלידים את המספר שמתחתיו). שני רבעים מאותה פרה – אותו מספר.</span>
      <div class="rcv-row2"><button class="btn amber" type="button" data-slsc="${i}">סריקת הטיקט</button>
        <span class="rf-num"><input id="fsl${i}" inputmode="numeric" class="num" dir="ltr" placeholder="מספר שחיטה" value="${esc(a.join(", "))}"><button class="btn" type="button" data-slok="${i}">אישור</button></span></div>
      <div id="fslc${i}"></div>
      <button class="link rf-sm" type="button" data-slno="${i}">אין טיקט על הרבע</button></div>`;
  }
  function wireSl(redraw) {
    const lines = F.lines;
    const save = (i, nums) => { const l = lines[i]; Object.assign(l, {lot: nums.join(", "), sl_user: true, no_tag: false}); slOpen = null; keep(); redraw(); };
    $$("[data-slx]").forEach(b => b.onclick = () => { slOpen = +b.dataset.slx; redraw(); });
    $$("[data-slok]").forEach(b => b.onclick = () => { const i = +b.dataset.slok, nums = [...new Set(slList($("#fsl" + i).value))];
      if (!nums.length) return toast("מספר שחיטה לא תקין – לפחות 3 ספרות"); save(i, nums); });
    $$("[data-slno]").forEach(b => b.onclick = () => { const i = +b.dataset.slno;
      if (!confirm("לרשום שלא היה טיקט עם מספר שחיטה על הרבע?\nבלי המספר לא יהיה אפשר לזהות את הרבע בפירוק.")) return;
      Object.assign(lines[i], {no_tag: true, sl_user: false}); slOpen = null; keep(); redraw(); });
    $$("[data-slsc]").forEach(b => b.onclick = () => { const i = +b.dataset.slsc, host = $("#fslc" + i); if (!host) return;
      b.hidden = true;
      camBox(host, code => { const d = String(code || "").replace(/\D/g, ""); if (d.length < 3) return;
        // אותו מספר פעמיים (שני רבעים מאותה פרה) – נשמר פעם אחת; מספר אחר – נוסף (שורה עם שתי פרות)
        const nums = [...new Set([...slList(lines[i].lot), d])];
        if (navigator.vibrate) navigator.vibrate(60);
        if (typeof camStop === "function") camStop();
        toast(`שחיטה ${d}`); save(i, nums); }, "הברקוד שעל הטיקט של הרבע"); });
  }
  /* 0134b (אפי 07/12): "נדרש מול התקבל" – תבנית עם definition.need_check (למשל 'vegetable').
     נדרש = תוכנית הייצור של השבוע (ראשון–שבת) פחות המלאי; התקבל = מהתעודה; חוסר = אדום (והתראה בשליחה), עודף מעל need_over_pct = כתום */
  const needDef = () => ((F && F.form && F.form.definition) || {});
  const needOn = () => !!needDef().need_check && F.lines.length > 0;
  function needGot() {
    const got = {};
    F.lines.forEach(l => {
      if (deposit(l)) return;
      const r = lineRaw(l); if (!r) return;
      let kg = RCV.lineKg(l, (itemOf(l.supplier_item_id) || {}).doc_name);
      if (kg == null) return;
      if (l.ret) kg = l.ret.full ? 0 : l.ret.unit === "kg" ? Math.max(0, kg - l.ret.qty) : (l.units ? kg * Math.max(0, l.units - l.ret.qty) / l.units : kg);
      got[r.id] = (got[r.id] || 0) + kg;
    });
    return got;
  }
  function needCalc() {
    if (!F.need) return null;
    const rows = RCV.needRows(F.need.items, needGot(), needDef().need_over_pct != null ? +needDef().need_over_pct : 20);
    const last = rows.filter(r => r.state === "short").map(r => (F.need.items.find(x => x.raw_id === r.raw_id) || {}).last_day).filter(Boolean).sort().pop();
    return {from: F.need.from, to: F.need.to, rows, text: RCV.needText(rows, last || F.need.to)};
  }
  function planBox() {
    if (F.needErr) return `<p class="tag-err rf-sm">החישוב מול תוכנית הייצור לא נטען: ${esc(F.needErr)}</p>`;
    const c = needCalc(); if (!c) return `<div class="empty">מחשב מול תוכנית הייצור…</div>`;
    const unk = F.lines.filter(l => !deposit(l) && lineRaw(l) && RCV.lineKg(l, (itemOf(l.supplier_item_id) || {}).doc_name) == null).length;
    const nolink = F.lines.filter(l => !deposit(l) && !lineRaw(l) && !l.sale && !(itemOf(l.supplier_item_id) || {}).sale_plu).length;
    const mark = {short: "חסר", over: "עודף", ok: "✓"};
    return `<div class="rf-plan ${c.rows.some(r => r.state === "short") ? "bad" : "ok"}"><b>${esc(c.text)}</b>
      <span class="mut rf-sm">לפי תוכנית הייצור ${esc(dmyS(c.from))}–${esc(dmyS(c.to))}${c.rows.some(r => r.stock > 0) ? ", פחות מה שבמלאי" : ""}</span>
      ${c.rows.length ? `<table class="rf-plant"><thead><tr><th></th><th>נדרש</th><th>התקבל</th><th>פער</th></tr></thead><tbody>
        ${c.rows.map(r => `<tr class="n-${r.state}"><td>${esc(r.name)}</td><td class="num">${qn(r.need)}</td><td class="num">${qn(r.got)}</td>
          <td class="num">${r.state === "short" ? "−" + qn(r.short) : r.state === "over" ? "+" + qn(Math.round((r.got - r.need) * 100) / 100) : ""} ${mark[r.state]}</td></tr>`).join("")}
      </tbody></table>` : ""}
      ${nolink ? `<span class="rf-sm">${nolink} שורות עוד בלי חומר גלם – לבחור למטה, והחישוב יתעדכן</span>` : ""}
      ${unk ? `<span class="rf-sm">ב־${unk} שורות לא ידוע המשקל – לא נספרו</span>` : ""}</div>`;
  }
  async function loadNeed() {
    if (!needOn()) return;
    const raws = [...new Set(F.lines.map(l => (lineRaw(l) || {}).id).filter(Boolean))].sort(), key = raws.join(",");
    if (F.need && F.needKey === key) return;
    if (F.needBusy === key) return;
    F.needBusy = key;
    try {
      // 0134c: לפי רגע הגעת הסחורה (הצילום הראשון / פתיחת הקבלה) – עיכוב בקליטה כשכבר ייצרו ממנה לא מקטין את הנדרש
      const arrived = F.jobAt || F.startedAt;
      const data = await rpc("receiving_need", {p_store: STORE.id, p_kind: String(needDef().need_check), p_raws: raws,
        p_at: arrived ? new Date(arrived).toISOString() : null});
      F.need = data; F.needKey = key; F.needErr = null;
    } catch (e) { F.needErr = (e && e.message) || "שגיאה"; }
    F.needBusy = null;
    const el = $("#fneed"); if (el) el.innerHTML = planBox();
  }
  /* 0129 (אפי 06/12): שורה שפריט הספק שלה לא מקושר לחומר גלם – מי שמקבל בוחר עכשיו, ונכנס ישר למלאי */
  const needRaw = l => { if (deposit(l) || l.link || l.asked || l.sale) return false; const it = itemOf(l.supplier_item_id); return !(it && (it.raw_material_id || it.sale_plu)); };
  /* 0134e (אפי 07/12): אף שורה לא עוברת בשקט – לכל שורה לא מקושרת בוחרים משהו, גם "לא יודע" (לא חוסם את הקבלה) */
  const ASK_HE = {unknown: "לא יודע – יקבלו הודעה מיד כשהקבלה נקלטת, ויקשרו", new_sale: "מוצר חדש למכירה – להקים בקופה", new_raw: "חומר גלם חדש – לפתוח ברשימה"};
  const rawPool = () => (D.raw || []).filter(r => r.category !== "resale");       // הצעה = חומר גלם, לא מוצר שנמכר כמו שהוא
  const linkArgs = (l, raw) => ({p_store: STORE.id, p_supplier: F.sup.id, p_item: l.supplier_item_id || null, p_code: l.code || null, p_name: l.name || null, p_raw: raw});
  /* 0134d (אפי 07/12): מוצר שנמכר בחנות כמו שהוא – מקושר למוצר בקופה (PLU), לא לחומר גלם */
  let PRODS = null, prodsBusy = false, prodsAt = 0;
  const AUTO_TRIED = new Set();                     // 0134t: פריטים שכבר ניסינו לחבר לבד לקופה (לא לנסות שוב בלולאה)
  /* 0134t (אפי 16/12): fresh = לקרוא שוב את מוצרי הקופה (מוצר שהוקם בקופה אחרי שהמסך נפתח) – לא יותר מפעם בדקה */
  async function prods(fresh) {
    if (PRODS && !(fresh && Date.now() - prodsAt > (fresh === "now" ? 0 : 60000))) return PRODS;
    if (fresh && typeof PRODUCTS !== "undefined") PRODUCTS = null;
    const data = await loadProducts();              // בדפים של 1000 – עם מוצרי הקופה (1.1.69) יש יותר מ-4000
    PRODS = (data || []).map(p => { const name = (p.store && p.store.name) || (p.pos && p.pos.name_short) || String(p.plu);
      return {plu: p.plu, bc: p.barcode, name, lc: name.toLowerCase(), w: !!(p.pos && (p.pos.weighable === true || p.pos.weighable === "true"))}; })
      .sort((a, b) => a.name.localeCompare(b.name, "he"));
    prodsAt = Date.now();
    return PRODS;
  }
  /* בלי חיפוש: קודם המוצר שהברקוד שלו בשורה, אחר כך לפי מילים משותפות עם השם בתעודה ("מטבוחה **גביע 250 גרם**" → "מונטה קרלו- מטבוחה") */
  const NOISE = new Set(["גביע", "גרם", "דלי", "ק\"ג", "קג", "יח'", "ליטר", "מ\"ל", "מבית", "מאת", "סדרת", "מסדרת", "חדש", "סמ", "ס\"מ"]);
  const words = s => String(s || "").toLowerCase().replace(/[*"'׳״\-–,.()]/g, " ").split(/\s+/).filter(w => w.length >= 2 && !/^\d+$/.test(w) && !NOISE.has(w));
  const posScore = (p, ws) => ws.reduce((n, w) => n + ((p.lc || p.name).includes(w) ? (w.length >= 4 ? 2 : 1) : 0), 0);
  function rankProds(all, line, title) {
    const pm = line ? posMatch(line) : null, ws = words(line ? line.name : title);
    const top = all.map(p => ({p, s: posScore(p, ws)})).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 30).map(x => x.p);
    return pm ? [pm, ...top.filter(p => p !== pm)] : top;
  }
  /* 0134t: מוצר שהוקם בקופה בברקוד אחר (או שבתעודה אין ברקוד) – הצעה לפי השם: לפחות 2 מילים משותפות וציון 5 ומעלה.
     "מברשת מיני צבעוני Roso Toolz" ← "מברשת מיני צבעונית ROSO TOOLZ" */
  function posByName(name, n = 2) {
    if (!PRODS) return [];
    const ws = words(name); if (ws.length < 2) return [];
    // מידה במספר ("מחבת 20 ס"מ") – נספרת כמילה רק כשהיא מספר שלם בשם בקופה (20 ≠ 200)
    const ns = [...new Set((String(name).match(/\d{2,3}/g) || []))].map(x => new RegExp(`(^|\\D)${x}(\\D|$)`));
    return PRODS.map(p => { const nk = ns.filter(r => r.test(p.name)).length;
      return {p, s: posScore(p, ws) + 2 * nk, k: ws.filter(w => (p.lc || p.name).includes(w)).length + nk}; })
      .filter(x => x.k >= 2 && x.s >= 5).sort((a, b) => b.s - a.s).slice(0, n).map(x => x.p);
  }
  /* 0134t: התאמה בטוחה לקופה = עמודת "ברקוד" בתעודה (8+ ספרות) שווה לברקוד/קוד של מוצר בקופה – מתחבר לבד.
     רק עמודת הברקוד, לא קוד הפריט של הספק: קוד של ספק יכול להיות במקרה ברקוד של מוצר אחר
     (פלדמן "גידי רגל חלק" בקוד 7290001319406 = "שומן ואגיו" בקופה) – שם נשאר כפתור לאישור */
  const posExact = i => {
    if (!PRODS) return null;
    const d = String(i.barcode || "").replace(/\D/g, "");
    return d.length >= 8 ? PRODS.find(p => String(p.plu) === d || String(p.bc || "") === d || String(p.plu) === d.replace(/^0+/, "")) || null : null;
  };
  function saleSheet(title, done, line) {
    const lc = line && (line.barcode || line.code);
    openSheet(`<b>נמכר בחנות כמו שהוא: "${esc(title)}"</b>${lc ? `<span class="num">${String(lc).replace(/\D/g, "").length >= 8 ? "ברקוד" : "קוד"} בתעודה: ${esc(lc)}</span>` : ""}<span class="mut rf-sm">בוחרים את המוצר בקופה – הכמות נכנסת למלאי שלו, והמכירות בקופה מורידות ממנו</span>
      <input type="search" id="psq" placeholder="חיפוש – שם או קוד בקופה" autocomplete="off" aria-label="חיפוש מוצר בקופה">
      <label>כמה יחידות בקופה בכל יחידה בתעודה<input id="psp" inputmode="decimal" class="num" dir="ltr" placeholder="1"></label>
      <div class="mob-list" id="psl"><div class="empty">טוען…</div></div><button class="btn ghost" type="button" id="psx">סגירה</button>`);
    $("#psx").onclick = () => closeSheet();
    prods(true).then(all => {
      const draw = () => {
        const q = $("#psq") ? $("#psq").value.trim() : ""; if (!$("#psl")) return;
        const ranked = q ? [] : rankProds(all, line, title);
        const ql = q.toLowerCase(), qw = words(q);     // כל מילה בחיפוש – בכל סדר ("מקלף רקס")
        const rows = (q ? all.filter(p => p.lc.includes(ql) || (qw.length > 1 && qw.every(w => p.lc.includes(w))) || String(p.plu).startsWith(q) || (/^\d{4,}$/.test(q) && String(p.bc || "").includes(q))) : ranked.length ? ranked : all).slice(0, 60);
        $("#psl").innerHTML = rows.map(p => `<button class="mcard" type="button" data-pp="${p.plu}"><b>${esc(p.name)}</b><span class="mut num">${p.plu}${p.bc && String(p.bc) !== String(p.plu) ? ` · ברקוד ${esc(p.bc)}` : ""}${p.w ? " · שקיל" : ""}</span></button>`).join("")
          || `<div class="empty">לא נמצא בקופה</div>`;
        $$("#psl [data-pp]").forEach(x => x.onclick = async () => {
          const per = RCV.num($("#psp").value); if (per != null && per <= 0) return toast("כמות ליחידה לא תקינה");
          x.disabled = true;
          try { await done(+x.dataset.pp, per, (all.find(p => p.plu === +x.dataset.pp) || {}).name); closeSheet(); } catch (e) { x.disabled = false; fail(e); }
        });
      };
      $("#psq").oninput = draw; draw(); setTimeout(() => { const s = $("#psq"); if (s) s.focus(); }, 50);
    }, e => { const el = $("#psl"); if (el) el.innerHTML = `<p class="tag-err">${esc(e.message)}</p>`; });
  }
  function rawHtml(l, i) {
    if (l.sale) return `<span class="rf-raw ok">למכירה בחנות: <b>${esc(l.sale.name)}</b> ✓ <button class="link" type="button" data-salex="${i}">שינוי</button></span>`;
    if (l.link) return `<span class="rf-raw ok">חומר גלם: <b>${esc(l.link.name)}</b> ✓ <button class="link" type="button" data-rawx="${i}">שינוי</button></span>`;
    if (l.dep) return `<span class="rf-raw mut">פיקדון – להחזיר לספק, לא נכנס למלאי ✓${l.dep.pending ? ` <button class="link" type="button" data-depx="${i}">שינוי</button>` : ""}</span>`;
    if (l.asked) { const a = l.asked === true ? {kind: "unknown"} : l.asked;
      return `<span class="rf-raw ok">${esc(ASK_HE[a.kind] || ASK_HE.unknown)}${a.name ? `: <b>${esc(a.name)}</b>` : ""} ✓ <button class="link" type="button" data-askx="${i}">שינוי</button></span>`; }
    if (!needRaw(l)) return "";
    const pm = posMatch(l), sug = RCV.rankRaw(l.name, l.code, F.sup.id, rawPool(), D.items, pm ? 2 : 4);
    return `<div class="rf-rawpick ${F.missHi && F.missHi.has(i) ? "rf-miss" : ""}" id="rfp${i}"><b>${pm ? "פעם ראשונה – נמכר בחנות כמו שהוא, או חומר גלם לייצור?" : "מה זה? לבחור אחד – גם \"לא יודע\" בסדר"}</b>
      ${pm ? `<button class="btn amber" type="button" data-salepm="${i}:${pm.plu}">נמכר בחנות: ${esc(pm.name)} <span class="num">${esc(pm.bc || pm.plu)}</span></button>` : ""}
      ${sug.map((s, k) => `<button class="btn ${k || pm ? "ghost" : "amber"}" type="button" data-raw="${i}:${s.raw.id}">${pm ? "חומר גלם: " : k ? "" : "מומלץ: "}${esc(s.raw.name)}${s.raw.code != null ? ` <span class="num">${esc(s.raw.code)}</span>` : ""}</button>`).join("")}
      ${sug.length || pm ? "" : `<span class="mut rf-sm">לא מצאתי התאמה לפי השם – אפשר לחפש ברשימה</span>`}
      <div class="rcv-row2"><button class="btn ghost" type="button" data-rawq="${i}">חיפוש חומר גלם</button><button class="btn ghost" type="button" data-sale="${i}">מוצר שנמכר בקופה</button></div>
      <div class="rcv-row2"><button class="btn ghost" type="button" data-dep="${i}">פיקדון – להחזיר לספק</button><button class="btn ghost" type="button" data-new="${i}">חדש – עוד לא קיים</button></div>
      <button class="btn mob-big rf-dunno" type="button" data-rawask="${i}">לא יודע</button></div>`;
  }
  function wireRaw(redraw) {
    const lines = F.lines;
    const pick = async (i, rid) => {
      const l = lines[i], r = rawOf(rid); if (!r) return;
      try {
        const res = await rpc("receiving_link_item", linkArgs(l, rid));
        l.link = {id: rid, name: r.name}; l.asked = null; l.dep = null; if (F.missHi) F.missHi.delete(i);
        const it = itemOf(l.supplier_item_id); if (it && res.status !== "pending") it.raw_material_id = rid;
        toast(`"${l.name || l.code}" ← ${r.name}`); keep(); closeSheet(); redraw();
      } catch (e) { fail(e); }
    };
    $$("[data-raw]").forEach(b => b.onclick = () => { const [i, rid] = b.dataset.raw.split(":"); b.disabled = true; pick(+i, rid); });
    $$("[data-rawx]").forEach(b => b.onclick = () => { const l = lines[+b.dataset.rawx]; l.link = null; const it = itemOf(l.supplier_item_id); if (it) it.raw_material_id = null; redraw(); });
    $$("[data-salex]").forEach(b => b.onclick = () => { const l = lines[+b.dataset.salex]; l.sale = null; const it = itemOf(l.supplier_item_id); if (it) it.sale_plu = null; redraw(); });
    const linkSale = async (i, plu, per, name) => {
      const l = lines[i];
      const res = await rpc("receiving_link_sale", {p_store: STORE.id, p_supplier: F.sup.id, p_item: l.supplier_item_id || null, p_code: l.code || null,
        p_name: l.name || null, p_plu: plu, p_per: per});
      l.sale = {plu, name: res.name || name}; l.link = null; l.asked = null; l.dep = null; if (F.missHi) F.missHi.delete(i);
      const it = itemOf(l.supplier_item_id); if (it && res.status !== "pending") { it.sale_plu = plu; it.raw_material_id = null; }
      toast(`"${l.name || l.code}" ← למכירה: ${l.sale.name}`); keep(); redraw();
    };
    $$("[data-sale]").forEach(b => b.onclick = () => {
      const i = +b.dataset.sale, l = lines[i];
      saleSheet(l.name || l.code, (plu, per, name) => linkSale(i, plu, per, name), l);
    });
    $$("[data-salepm]").forEach(b => b.onclick = async () => {
      const [i, plu] = b.dataset.salepm.split(":"); b.disabled = true;
      try { await linkSale(+i, +plu, null, (PRODS.find(p => p.plu === +plu) || {}).name); } catch (e) { b.disabled = false; fail(e); }
    });
    const flag = async (i, kind, name) => {
      const l = lines[i];
      await rpc("receiving_line_flag", {p_store: STORE.id, p_supplier: F.sup.id, p_item: l.supplier_item_id || null, p_code: l.code || null,
        p_name: l.name || null, p_kind: kind, p_new_name: name || null});
      l.asked = {kind, name: name || null}; l.link = null; l.sale = null;
      if (F.missHi) F.missHi.delete(i);
      keep(); redraw();
    };
    $$("[data-rawask]").forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { await flag(+b.dataset.rawask, "unknown"); toast("נרשם – יקבלו הודעה כשהקבלה נקלטת"); } catch (e) { b.disabled = false; fail(e); }
    });
    $$("[data-askx]").forEach(b => b.onclick = () => { lines[+b.dataset.askx].asked = null; keep(); redraw(); });
    $$("[data-depx]").forEach(b => b.onclick = () => { lines[+b.dataset.depx].dep = null; keep(); redraw(); });
    $$("[data-dep]").forEach(b => b.onclick = async () => {
      const i = +b.dataset.dep, l = lines[i]; b.disabled = true;
      try {
        const res = await rpc("receiving_mark_deposit", {p_store: STORE.id, p_supplier: F.sup.id, p_item: l.supplier_item_id || null, p_code: l.code || null, p_name: l.name || null});
        l.dep = {pending: res.status === "pending"}; l.link = null; l.sale = null; l.asked = null;
        const it = itemOf(l.supplier_item_id); if (it && res.status !== "pending") { it.deposit = true; it.raw_material_id = null; it.sale_plu = null; }
        if (F.missHi) F.missHi.delete(i);
        keep(); redraw();
      } catch (e) { b.disabled = false; fail(e); }
    });
    $$("[data-new]").forEach(b => b.onclick = () => {
      const i = +b.dataset.new, l = lines[i];
      openSheet(`<b>חדש: "${esc(l.name || l.code)}"</b><span class="mut rf-sm">הקבלה ממשיכה כרגיל. מקבלים הודעה מיד, והכמות נכנסת למלאי כשמקשרים.</span>
        <label>השם (אפשר לתקן)<input id="nwn" value="${esc(l.name || "")}" autocomplete="off"></label>
        <button class="btn amber mob-big" type="button" data-nk="new_sale">מוצר חדש למכירה – עוד לא בקופה</button>
        <button class="btn mob-big" type="button" data-nk="new_raw">חומר גלם חדש – לא ברשימה</button>
        <button class="btn ghost" type="button" id="nwx">סגירה</button>`);
      $("#nwx").onclick = () => closeSheet();
      $$("[data-nk]").forEach(x => x.onclick = async () => {
        const nm = $("#nwn").value.trim(); if (!nm) return toast("חסר שם");
        x.disabled = true;
        try { await flag(i, x.dataset.nk, nm); closeSheet(); toast("נרשם – יקבלו הודעה כשהקבלה נקלטת"); } catch (e) { x.disabled = false; fail(e); }
      });
    });
    $$("[data-rawq]").forEach(b => b.onclick = () => {
      const i = +b.dataset.rawq, l = lines[i];
      openSheet(`<b>חומר גלם ל"${esc(l.name || l.code)}"</b><input type="search" id="rsq" placeholder="חיפוש – שם או קוד" autocomplete="off" aria-label="חיפוש חומר גלם">
        <div class="mob-list" id="rsl"></div><button class="btn ghost" type="button" id="rsx">סגירה</button>`);
      // 0134t: בלי חיפוש – רק ההצעות לפי השם (לא כל הרשימה הארוכה); מקלידים → מסתנן
      const list = () => { const q = $("#rsq").value.trim();
        const hits = q ? RCV.rawSearch(q, rawPool()).slice(0, 40) : RCV.rankRaw(l.name, l.code, F.sup.id, rawPool(), D.items, 8).map(s => s.raw);
        $("#rsl").innerHTML = (q ? "" : `<p class="mut rf-sm" style="margin:0">${hits.length ? "הצעות לפי השם. לא כאן? " : ""}מקלידים כמה אותיות – והרשימה מסתננת</p>`) + hits.map(r => `<button class="mcard" type="button" data-rs="${r.id}"><b>${esc(r.name)}</b><span class="mut">${r.code != null ? `<span class="num">${esc(r.code)}</span> · ` : ""}${esc(RCV.CATS[r.category] || "")}</span></button>`).join("")
          || `<div class="empty">לא נמצא. אפשר "חדש – עוד לא קיים" או "לא יודע"</div>`;
        $$("#rsl [data-rs]").forEach(x => x.onclick = () => pick(i, x.dataset.rs)); };
      $("#rsq").oninput = list; list(); $("#rsx").onclick = () => closeSheet(); setTimeout(() => $("#rsq").focus(), 50);
    });
  }
  async function flowSubmit(box, qs) {
    const A = F.answers, err = t => { const e = $("#fqe"); e ? e.textContent = t : toast(t); };
    const btn = $("#fqs") || $("#flgo"), label = btn ? btn.textContent : ""; if (btn) { btn.disabled = true; btn.textContent = "שולח…"; }
    try {
      if (F.jobP) await F.jobP;                  // פתיחת המשימה מחזירה מיד (202); מחכים רק לה, לא לפענוח
      await pollJob().catch(() => false);
      const answers = Object.assign({}, A); delete answers._notes;
      if (A._notes || (F.doc && F.doc.handwritten)) answers.notes = A._notes != null ? A._notes : "בכתב יד: " + F.doc.handwritten;
      const returns = F.lines.map((l, i) => l.ret ? {i, full: !!l.ret.full, qty: l.ret.qty, unit: l.ret.unit, name: l.name || l.code} : null).filter(Boolean);
      if (returns.length) {                    // ההחזרה נרשמת גם בטופס (ובמייל)
        answers.returns = returns.map(r => ({name: r.name, text: retText(r)}));
        answers.notes = [answers.notes, "הוחזר לספק: " + returns.map(r => `${r.name} – ${retText(r)}`).join(" · ")].filter(Boolean).join("\n");
      }
      // 0134: תוקף ומנה (תבלינים) – לשורה בקבלה, וגם בטופס ובמייל
      const lineInfo = F.lines.map((l, i) => l.exp_user || l.sl_user || l.no_tag ? Object.assign({i, lot: l.lot || null},
        l.exp_user ? {expires_on: l.expires_on || null, photo: l.exp_photo || null} : {},
        l.sl_user ? {slaughter: true} : {}, l.no_tag ? {no_tag: true} : {}) : null).filter(Boolean);
      const expLines = F.lines.filter(needExp);
      if (expLines.length) {
        answers.expiry = expLines.map(l => ({name: l.name || l.code, expires_on: l.expires_on || null, lot: l.lot || null}));
        answers.notes = [answers.notes, "תוקף ומנה: " + expLines.map(l => `${l.name || l.code} – ${l.expires_on ? "תוקף " + dmyS(l.expires_on) : "חסר תוקף"}${l.lot ? ", מנה " + l.lot : ""}`).join(" · ")]
          .filter(Boolean).join("\n");
      }
      // 0134q: מספרי השחיטה של הרבעים – גם בטופס ובמייל
      const slLines = F.lines.filter(needSl);
      if (slLines.length) answers.notes = [answers.notes, "מספרי שחיטה: " + slLines.map(l => `${l.name || l.code} – ${l.no_tag ? "אין טיקט" : [...new Set(slList(l.lot))].join(", ")}`).join(" · ")]
        .filter(Boolean).join("\n");
      // 0134b: נדרש מול התקבל – נשמר בטופס כנתון (וגם כטקסט לפירוט, כמו באפליקציה הישנה)
      const need = needOn() ? needCalc() : null;
      if (need) {
        answers.need_check = {from: need.from, to: need.to, text: need.text,
          rows: need.rows.map(({raw_id, code, name, plan, stock, need: nd, got, short, state}) => ({raw_id, code, name, plan, stock, need: nd, got, short, state}))};
        answers.detail = [need.text, ...need.rows.map(r => `${r.name}: נדרש ${r.need} / התקבל ${r.got} ק"ג${r.state === "short" ? ` – חסר ${r.short}` : r.state === "over" ? " – עודף" : ""}`)].join("\n");
      }
      // 1. הטופס (רשומת הבטיחות). בשליחה חוזרת אחרי תקלה – לא שולחים שוב מה שכבר נשמר
      if (!F.fe) {
        const {data: fe0, error: fe1} = await sb.from("form_entries").insert({tenant_id: STORE.tenant_id, store_id: STORE.id, template_id: F.form.id,
          for_date: isoToday(), answers, client_id: F.client_id}).select("id,no,has_deviation,status,sign_note").single();
        if (fe1 && !/duplicate|unique/i.test(fe1.message || "")) throw fe1;
        F.fe = fe0 || {id: null};
        keep();                                  // הטופס נשמר – אם השליחה תיעצר כאן, ההמשך מהטיוטה לא ישלח אותו שוב
      }
      const fe = F.fe.id ? F.fe : null;
      if (need && fe && !F.needReported) {        // חוסר → התראה (לא עוצר את השליחה)
        await rpc("receiving_need_report", {p_store: STORE.id, p_form_entry: fe.id, p_supplier: F.sup.id,
          p_check: {from: need.from, to: need.to, rows: need.rows.map(r => ({name: r.name, need: r.need, got: r.got, short: r.short}))}}).catch(() => null);
        F.needReported = true;
      }
      // 2. הקבלה: מהמשימה – עכשיו (אם הפענוח הסתיים) או לבד בשרת כשהוא יסתיים
      // הקרטונים שנסרקו נשלחים עם הטופס; השרת משייך כל קרטון לשורה שלו כשהקבלה נקלטת (עכשיו או ברקע)
      let att = null;
      const cartons = F.cartons.map(c => ({carton_barcode: c.carton_barcode, qty_kg: c.qty_kg, lot: c.lot, expires_on: c.expires_on, produced_on: c.produced_on,
        estimated: !!c.estimated, label_photo: c.label_photo || null, label_pending: !!c.label_pending, label_parse: c.label_parse || null,
        supplier_item_id: c.supplier_item_id || null, code: c.code || null, name: c.name || null, line_i: c.line_i != null ? c.line_i : null}));
      if (F.job && fe && !F.attached) {
        att = await rpc("receiving_job_attach", {p_job: F.job, p_form_entry: fe.id, p_supplier: F.sup.id,
          p_regions: F.regions.length ? F.regions.map(({cropUrl, ...x}) => x) : null, p_cartons: cartons,
          p_returns: returns.map(({name, ...x}) => x), ...(lineInfo.length ? {p_line_info: lineInfo} : {})});
        F.attached = true;
      } else if (!F.job && fe && cartons.length && !F.attached) {
        await rpc("receiving_job_without_parse", {p_store: STORE.id, p_form_entry: fe.id, p_supplier: F.sup.id, p_cartons: cartons});
        F.attached = true;
      }
      if (att && att.receipt_id) F.rid = att.receipt_id;
      const head = `<h2>נשלח</h2><div class="mob-note"><b>הטופס נשמר${fe ? ` · מספר <span class="num">${fe.no}</span>` : ""}.</b>
        ${fe && fe.has_deviation ? "<p><b>נרשמה חריגה ונשלחה התראה למנהל</b></p>" : ""}${signLine(fe)}`;
      const rid = F.rid, nc = cartons.length;
      const msg = F.rid ? `<p>הקבלה נקלטה: <span class="num">${F.lines.length}</span> שורות${nc ? `, <span class="num">${nc}</span> קרטונים` : ""}${att && att.cartons_left ? ` (<span class="num">${att.cartons_left}</span> לא שויכו – המנהל ישייך)` : ""}.</p>`
        : !F.job ? (F.pages.length ? "<p>התעודה לא נקראה – הצילומים נשמרו בטופס.</p>" : "") + (nc ? `<p><span class="num">${nc}</span> קרטונים נשמרו לשיוך של המנהל.</p>` : "")
        : att && att.status === "running" ? `<p>התעודה נקראת ברקע – השורות${nc ? " והקרטונים" : ""} ייקלטו לבד. אפשר לסגור.</p>`
        : att && att.error ? `<p>הקבלה לא נקלטה: ${esc(att.error)}</p>` : "";
      dropDraft(F.client_id);                    // נשלח – הטיוטה נמחקת
      F = null; await load(true);
      box.innerHTML = `${head}${msg}</div>${rid ? `<a class="btn ghost" href="#receiving:doc~${rid}">לראות את הקבלה</a>` : ""}<a class="btn amber mob-big" href="#receiving">קבלה הבאה</a>`;
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = label; } err((e && e.message) || "השליחה נכשלה – לנסות שוב");
    }
  }
  /* ---------- בית ---------- */
  const fileB64 = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
  /* מקטין לפני שליחה (עד 1800 פיקסלים, JPEG) – מהיר יותר ופחות נתונים */
  async function shrink(f) {
    const url = URL.createObjectURL(f);
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
      const k = Math.min(1, 1800 / Math.max(img.width, img.height)), cv = document.createElement("canvas");
      cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
      return cv.toDataURL("image/jpeg", 0.82);
    } finally { URL.revokeObjectURL(url); }
  }

  /* בחירת ספק (רשימה + חיפוש + ספק חדש). inline = בתוך כרטיס (המצלמה ממשיכה לעבוד מעל) */
  function pickSupplier(box, done, title, inline) {
    box.innerHTML = inline ? `<div class="pcard"><b>${esc(title || "מאיזה ספק?")}</b><input type="search" id="sq" placeholder="חיפוש ספק" autocomplete="off" aria-label="חיפוש ספק"><div class="mob-list" id="sl"></div></div>`
      : `${back()}<h2>${esc(title || "מאיזה ספק?")}</h2>
      <div class="pc-top"><input type="search" id="sq" placeholder="חיפוש ספק" autocomplete="off" aria-label="חיפוש ספק"></div>
      <div class="mob-list" id="sl"></div>`;
    const draw = () => {
      const q = $("#sq").value.trim();
      const rows = D.sup.filter(s => s.active && (!q || s.name.includes(q)));
      $("#sl").innerHTML = rows.map(s => `<button class="mcard" type="button" data-s="${s.id}"><b>${esc(s.name)}</b><span class="mut">${(s.categories || []).map(c => RCV.CATS[c]).join(" · ")}</span></button>`).join("")
        + (q && !rows.some(s => s.name === q) ? `<button class="mcard" type="button" data-new="1"><b>+ ספק חדש: ${esc(q)}</b><span class="mut">נוסף לרשימת הספקים</span></button>` : "")
        || `<div class="empty">אין ספקים עדיין – להקליד שם כדי להוסיף</div>`;
      $$("#sl [data-s]").forEach(b => b.onclick = () => done(b.dataset.s));
      const nb = $("#sl [data-new]"); if (nb) nb.onclick = () => done(null, q);
    };
    $("#sq").oninput = draw; draw();
  }

  /* ---------- טופס תעודה (אחרי פענוח / מהרשימה / הקלדה) ---------- */
  function docForm(box, m) {
    m = Object.assign({doc_type: "delivery", doc_no: "", doc_date: new Date().toISOString().slice(0, 10), ref_doc_nos: [], lines: [], handwritten: "", notes: ""}, m || {});
    if (m.fromList && m.supplier_id) {          // בחירה מהרשימה: כל הפריטים של הספק, ממלאים רק כמויות
      m.lines = D.items.filter(i => i.supplier_id === m.supplier_id && i.active).map(i => ({supplier_item_id: i.id, code: i.code || "", name: i.doc_name}));
    }
    if (!m.lines.length) m.lines.push({});
    const sup = m.supplier_id ? D.sup.find(s => s.id === m.supplier_id) : null;
    const itemsOf = () => D.items.filter(i => i.supplier_id === m.supplier_id);
    box.innerHTML = `${back()}<h2>${m.parsed ? "בדיקת התעודה" : "קליטת תעודה"}</h2>
      ${m.parsed ? `<p class="mob-note">נקרא מהצילום. לבדוק כל שורה מול התעודה לפני השמירה.${m.doc_type_sure ? "" : " סוג המסמך לא זוהה – לבחור."}</p>` : ""}
      <form id="df" class="rcv-form" autocomplete="off">
        <label>ספק<input id="fsup" list="fsl" value="${esc(sup ? sup.name : m.supplier_name || "")}" required placeholder="שם הספק"></label>
        <datalist id="fsl">${D.sup.filter(s => s.active).map(s => `<option value="${esc(s.name)}">`).join("")}</datalist>
        <div class="seg" id="ftype"><button type="button" data-t="delivery">תעודת משלוח</button><button type="button" data-t="invoice">חשבונית</button></div>
        <div class="rcv-2"><label>מספר מסמך<input id="fno" value="${esc(m.doc_no)}" inputmode="numeric" class="num"></label>
          <label>תאריך<input id="fdate" type="date" value="${esc(m.doc_date)}"></label></div>
        <label id="frefw">מספרי תעודות משלוח בחשבונית<input id="fref" value="${esc((m.ref_doc_nos || []).join(", "))}" class="num" placeholder="מופרדים בפסיק"></label>
        <h3>שורות <span class="num mut" id="ftot"></span></h3>
        <div id="flines" class="mob-list"></div>
        <button class="btn ghost" type="button" id="fadd">+ שורה</button>
        <label>הערות בכתב יד מהתעודה<textarea id="fhand" rows="2">${esc(m.handwritten)}</textarea></label>
        <label>הערות לקליטה<textarea id="fnotes" rows="2" placeholder="חוסר, החזרה, טמפרטורה…">${esc(m.notes)}</textarea></label>
        <div class="tbar"><button class="btn ghost mob-big" type="button" id="fdraft">טיוטה</button><button class="btn amber mob-big" type="submit">קליטה</button></div>
      </form>
      <datalist id="fil"></datalist>`;
    const setType = t => { m.doc_type = t; $$("#ftype button").forEach(b => b.classList.toggle("on", b.dataset.t === t)); $("#frefw").hidden = t !== "invoice"; };
    $$("#ftype button").forEach(b => b.onclick = () => setType(b.dataset.t)); setType(m.doc_type);
    const fillItems = () => { $("#fil").innerHTML = itemsOf().map(i => `<option value="${esc(i.doc_name)}">${esc(i.code || "")}</option>`).join(""); };
    $("#fsup").onchange = () => { const s = D.sup.find(x => x.name === $("#fsup").value.trim()); m.supplier_id = s ? s.id : null; fillItems(); };
    fillItems();
    const F = [["name", "שם בתעודה", "text", "rl-w"], ["code", "מק\"ט", "text"], ["qty_kg", "ק\"ג", "decimal"], ["units", "יחידות", "decimal"],
      ["price_per_kg", "₪ לק\"ג", "decimal"], ["unit_price", "₪ ליחידה", "decimal"], ["lot", "מנה", "text"], ["expires_on", "תוקף", "date"]];
    const drawLines = () => {
      $("#flines").innerHTML = m.lines.map((l, i) => `<div class="rcv-line" data-i="${i}">
        <div class="rl-g">${F.map(([k, t, ty, c]) => `<label class="${c || ""}">${t}<input data-k="${k}" ${ty === "decimal" ? `inputmode="decimal" class="num"` : ty === "date" ? `type="date"` : ""}
          ${k === "name" ? `list="fil"` : ""} value="${esc(l[k] == null ? "" : l[k])}"></label>`).join("")}</div>
        ${l.notes ? `<span class="tag warn">${esc(l.notes)}</span>` : ""}
        <button class="link rl-x" type="button" data-x="${i}" aria-label="מחיקת שורה">מחיקה</button></div>`).join("");
      $$("#flines input").forEach(inp => inp.oninput = () => {
        const i = +inp.closest(".rcv-line").dataset.i, k = inp.dataset.k; m.lines[i][k] = inp.value;
        if (k === "name") { const it = itemsOf().find(x => x.doc_name === inp.value); m.lines[i].supplier_item_id = it ? it.id : null; if (it && it.code && !m.lines[i].code) { m.lines[i].code = it.code; drawLines(); } }
        if (k === "code") m.lines[i].supplier_item_id = null;
        sumUp();
      });
      $$("#flines [data-x]").forEach(b => b.onclick = () => { m.lines.splice(+b.dataset.x, 1); if (!m.lines.length) m.lines.push({}); drawLines(); });
      sumUp();
    };
    const sumUp = () => { const t = RCV.totals(m.lines); $("#ftot").textContent = `· ${qn(t.kg)} ק"ג${t.priced ? ` · ${shekel(t.money)}` : ""}${m.total != null ? ` (בתעודה ${shekel(m.total)})` : ""}`; };
    $("#fadd").onclick = () => { m.lines.push({}); drawLines(); };
    drawLines();
    const save = async status => {
      const name = $("#fsup").value.trim();
      if (!name) return toast("חסר ספק");
      const s = D.sup.find(x => x.name === name);
      const lines = m.lines.filter(l => (l.name || l.code) && (status === "draft" || !m.fromList || l.qty_kg || l.units))
        .map(l => ({supplier_item_id: l.supplier_item_id || null, code: l.code, barcode: l.barcode, name: l.name, qty_kg: l.qty_kg, units: l.units,
          price_per_kg: l.price_per_kg, unit_price: l.unit_price, line_total: l.line_total, lot: l.lot, expires_on: l.expires_on, produced_on: l.produced_on, notes: l.notes}));
      if (status === "received" && !lines.length) return toast("אין שורות לקליטה");
      if (status === "received" && !$("#fno").value.trim() && !confirm("אין מספר תעודה. לקלוט בכל זאת? (יופיע בבדיקת סוף היום)")) return;
      const doc = {supplier_id: s ? s.id : null, supplier_name: s ? null : name, supplier_tax_id: m.supplier_tax_id || null, doc_type: m.doc_type,
        doc_no: $("#fno").value.trim(), doc_date: $("#fdate").value, ref_doc_nos: $("#fref").value.split(/[,\s]+/).filter(Boolean),
        source: m.source || "manual", status, notes: $("#fnotes").value, handwritten: $("#fhand").value, total: m.total, lines};
      $$("#df button").forEach(b => b.disabled = true);
      try {
        const r = await rpc("receiving_save_receipt", {p_store_id: STORE.id, p_doc: doc});
        const msg = [status === "draft" ? "נשמר כטיוטה" : "נקלט", r.new_items ? `${r.new_items} פריטים חדשים לקישור` : "",
          r.match && r.match.deliveries ? `הותאם ל-${r.match.deliveries} תעודות` : "", r.match && r.match.warning].filter(Boolean).join(" · ");
        toast(msg);
        await load(true);
        location.hash = "#receiving:doc~" + r.id;
      } catch (e) { fail(e); $$("#df button").forEach(b => b.disabled = false); }
    };
    $("#df").onsubmit = e => { e.preventDefault(); save("received"); };
    $("#fdraft").onclick = () => save("draft");
  }

  /* ---------- תעודה ---------- */
  async function docView(box, id) {
    const [{data: r, error}, {data: ls}] = await Promise.all([
      sb.from("receipts").select("*").eq("id", id).single(),
      sb.from("receipt_lines").select("*").eq("receipt_id", id).order("line_no")]);
    if (error || !r) { box.innerHTML = `${back()}<p class="mut">התעודה לא נמצאה</p>`; return; }
    const t = RCV.totals(ls || []);
    let inv = null;
    if (r.matched_invoice_id) inv = (await sb.from("receipts").select("doc_no").eq("id", r.matched_invoice_id).single()).data;
    box.innerHTML = `${back()}<h2>${esc(supName(r.supplier_id))}</h2>
      <dl class="facts">
        <dt>מסמך</dt><dd>${r.doc_no == null ? "קרטונים בלי תעודה" : (r.doc_type === "invoice" ? "חשבונית " : "תעודת משלוח ") + `<span class="num">${esc(r.doc_no)}</span>`}</dd>
        <dt>נקלט</dt><dd class="num">${when(r.received_at)}</dd>
        ${r.doc_type === "delivery" && r.doc_no != null ? `<dt>חשבונית</dt><dd>${inv ? `הותאמה – <span class="num">${esc(inv.doc_no)}</span>` : "עוד לא הגיעה"}</dd>` : ""}
        ${r.doc_type === "invoice" && (r.ref_doc_nos || []).length ? `<dt>תעודות</dt><dd class="num">${esc(r.ref_doc_nos.join(", "))}</dd>` : ""}
        <dt>סה"כ</dt><dd class="num">${qn(t.kg)} ק"ג${t.units ? ` · ${qn(t.units)} יח'` : ""}${t.priced ? ` · ${shekel(t.money)}` : ""}${r.total != null ? ` (בתעודה ${shekel(r.total)})` : ""}</dd>
        <dt>מצב</dt><dd>${r.status === "draft" ? "טיוטה – לא נקלטה" : r.goods ? "נכנס למלאי" : "מחירים בלבד (הסחורה נקלטה בתעודה)"}</dd>
      </dl>
      <h3>שורות</h3>
      <div class="mob-list">${(ls || []).map(l => { const it = itemOf(l.supplier_item_id), rm = it && rawOf(it.raw_material_id);
        return `<div class="mcard rcv-ln"><span class="pc-h"><b>${esc(it ? it.doc_name : l.name_on_doc || "לא מזוהה")}</b><span class="num">${kg(l.qty_kg)}${l.units ? ` · ${qn(l.units)} יח'` : ""}</span></span>
          <span class="mut">${rm ? esc(rm.name) : it && it.deposit ? "פיקדון – לא נכנס למלאי" : it && it.sale_plu ? `למכירה בחנות (<span class="num">${esc(it.sale_plu)}</span>)` : `<span class="tag warn">לא מקושר לחומר גלם</span>`}${l.price_per_kg != null ? ` · <span class="num">${shekel(l.price_per_kg)}</span> לק"ג` : l.unit_price != null ? ` · <span class="num">${shekel(l.unit_price)}</span> ליח'` : ""}</span>
          <span class="mut num">${[l.lot && "מנה " + l.lot, l.expires_on && "תוקף " + l.expires_on.split("-").reverse().join("/"), l.carton_barcode && "קרטון " + l.carton_barcode].filter(Boolean).map(esc).join(" · ")}</span>
          ${l.estimated ? `<span class="tag warn">משקל מוערך</span>` : ""}${l.label_pending ? `<span class="tag warn">מדבקה ממתינה לאישור</span>` : ""}
          ${l.notes ? `<span class="pc-s">${esc(l.notes)}</span>` : ""}
          ${r.status === "received" && r.goods && !l.stock_moved_at && l.stock_move_note ? `<span class="pc-s">לא במלאי: ${esc(l.stock_move_note)}</span>` : ""}</div>`; }).join("") || `<div class="empty">אין שורות</div>`}</div>
      <label>הערות<textarea id="dn" rows="3">${esc(r.notes || "")}</textarea></label>
      <div class="rcv-row2"><button class="btn ghost" id="dns" type="button">שמירת הערה</button>
        ${r.status === "received" && r.goods ? `<a class="btn ghost" href="#receiving:carton~${r.id}">+ סריקת קרטון לתעודה</a>` : ""}</div>
      ${r.status === "draft" ? `<button class="btn amber mob-big" id="dopen" type="button">המשך קליטה</button>` : ""}`;
    $("#dns").onclick = async () => { const {error: e} = await sb.from("receipts").update({notes: $("#dn").value}).eq("id", r.id); e ? fail(e) : toast("נשמר"); };
    const op = $("#dopen");
    if (op) op.onclick = () => docForm(box, {supplier_id: r.supplier_id, doc_type: r.doc_type, doc_no: r.doc_no || "", doc_date: r.doc_date || "", ref_doc_nos: r.ref_doc_nos,
      notes: r.notes || "", source: r.source, total: r.total, lines: (ls || []).map(l => ({supplier_item_id: l.supplier_item_id, code: l.code || "", name: l.name_on_doc || (itemOf(l.supplier_item_id) || {}).doc_name || "",
        qty_kg: l.qty_kg, units: l.units, price_per_kg: l.price_per_kg, unit_price: l.unit_price, lot: l.lot || "", expires_on: l.expires_on || "", notes: l.notes || ""}))});
  }

  /* ---------- סריקת קרטון ---------- */
  function carton(box, receiptId) {
    box.innerHTML = `${back()}<h2>סריקת קרטון</h2><p class="mut" style="margin:0">לכוון את המסגרת לברקוד הארוך במדבקת הקרטון.</p>
      <div id="cb"></div><div id="cr"></div>`;
    later(() => camBox($("#cb"), code => onCarton(code, receiptId), "ברקוד הקרטון בתוך המסגרת"));
  }
  async function onCarton(code, receiptId) {
    const raw = RCV.clean(code), out = $("#cr"); if (!out) return;
    try {
      const seen = await rpc("receiving_carton_seen", {p_store_id: STORE.id, p_barcode: raw});
      if (seen.seen) {
        out.innerHTML = `<div class="pcard locked"><b>הקרטון הזה כבר נקלט</b><span class="num">${when(seen.at)} · ${esc(seen.supplier)}${seen.doc_no ? " · תעודה " + esc(seen.doc_no) : ""}</span><span>${esc(seen.item || "")}</span>
          <button class="link" type="button" id="cdup">זה קרטון אחר עם ברקוד זהה</button></div>`;
        // ספקים שמדפיסים אותו ברקוד על כל קרטון זהה (אותו מוצר, משקל ומנה): העובד מאשר במפורש, והקרטון נשמר עם סיומת
        $("#cdup").onclick = () => { const m = RCV.matchCarton(raw, D.items, D.libs); const r2 = raw + "~" + Date.now().toString(36);
          if (m.item) cartonConfirm(out, r2, m, receiptId); else cartonPending(out, r2, m, receiptId); };
        return;
      }
    } catch (e) { return fail(e); }
    const m = RCV.matchCarton(raw, D.items, D.libs);
    if (m.item) return cartonConfirm(out, raw, m, receiptId);
    // מוכר בברקוד אבל כמה פריטים / לא מוכר: בוחרים ספק ופריט, או שולחים לאישור
    out.innerHTML = `<div class="pcard none"><b>${m.how === "unknown" ? "מדבקה לא מוכרת" : m.how === "library" ? `מבנה מוכר${m.supplier_hint ? " (" + esc(m.supplier_hint) + ")" : ""} – איזה מוצר?` : "איזה מוצר?"}</b>
      <span class="num mut">${esc(raw)}</span>${parsedLine(m.parsed)}
      <div class="pc-b"><button class="btn" id="cpick" type="button">בחירת ספק ומוצר</button><button class="btn amber" id="csend" type="button">שליחה לאישור</button></div></div>`;
    $("#cpick").onclick = () => pickItem(out, m.candidates && m.candidates.length ? m.candidates : null, it => cartonConfirm(out, raw, Object.assign({}, m, {item: it}), receiptId));
    $("#csend").onclick = () => cartonPending(out, raw, m, receiptId);
  }
  const parsedLine = p => { p = p || {}; const x = [p.kg != null && kg(p.kg), p.expires && "תוקף " + p.expires.split("-").reverse().join("/"), p.lot && "מנה " + p.lot].filter(Boolean);
    return x.length ? `<span class="num">${esc(x.join(" · "))}</span>` : ""; };
  function cartonConfirm(out, raw, m, receiptId) {
    const it = m.item, p = m.parsed || {};
    out.innerHTML = `<form class="pcard" id="cf"><span class="pc-h"><b>${esc(supName(it.supplier_id))}</b><span class="num">${esc(raw)}</span></span>
      <b class="pc-n">${esc(it.doc_name)}</b>
      <div class="rcv-2"><label>ק"ג<input id="ckg" inputmode="decimal" class="num" value="${p.kg != null ? p.kg : ""}" required></label>
        <label>תוקף<input id="cexp" type="date" value="${esc(p.expires || "")}"></label></div>
      <label>מנה / שחיטה<input id="clot" value="${esc(p.lot || "")}" class="num"></label>
      <button class="btn amber mob-big" type="submit">קליטת הקרטון</button></form>`;
    $("#cf").onsubmit = async e => {
      e.preventDefault();
      try {
        const r = await rpc("receiving_add_carton", {p_store_id: STORE.id, p: {receipt_id: receiptId || null, supplier_id: it.supplier_id, supplier_item_id: it.id,
          carton_barcode: raw, qty_kg: $("#ckg").value, expires_on: $("#cexp").value, lot: $("#clot").value, produced_on: p.produced || null}});
        const w = $("#ckg").value;
        toast(r.stock ? "נקלט ונכנס למלאי" : "נקלט");
        out.innerHTML = `<p class="ok-msg">נקלט ✓ ${esc(it.doc_name)} · ${esc(kg(w))} – אפשר לסרוק את הקרטון הבא</p>`;
      } catch (e2) { fail(e2); }
    };
  }
  /* מדבקה לא מוכרת: עובד בוחר ספק (ומשקל אם רואה), המנהל מזהה ומאשר */
  function cartonPending(out, raw, m, receiptId) {
    const go = async (sid, name) => {
      const p = m.parsed || {};
      out.innerHTML = `<form class="pcard" id="cpf"><b>שליחה לאישור</b><span class="mut">${esc(sid ? supName(sid) : name)}</span>
        <label>ק"ג (מהמדבקה, אם רואים)<input id="pkg" inputmode="decimal" class="num" value="${p.kg != null ? p.kg : ""}"></label>
        <label>מה כתוב על המדבקה (שם מוצר, תאריכים)<textarea id="pnote" rows="2"></textarea></label>
        <button class="btn amber mob-big" type="submit">שליחה למנהל</button></form>`;
      $("#cpf").onsubmit = async e => {
        e.preventDefault();
        try {
          await rpc("receiving_add_carton", {p_store_id: STORE.id, p: {receipt_id: receiptId || null, supplier_id: sid, supplier_name: sid ? null : name,
            carton_barcode: raw, qty_kg: $("#pkg").value, label_pending: true, notes: $("#pnote").value,
            label_parse: {raw, how: m.how, parsed: m.parsed || {}, hint: m.supplier_hint || null}}});
          await load(true);
          out.innerHTML = `<p class="ok-msg">נשלח לאישור מנהל המחסן והמנהל ✓</p>`;
        } catch (e2) { fail(e2); }
      };
    };
    pickSupplier(out, go, "מאיזה ספק הקרטון?", true);
  }
  /* בחירת פריט ספק: ספק → פריטים שלו (או רשימה מוכנה) */
  function pickItem(out, list, done) {
    const draw = items => {
      out.innerHTML = `<div class="pcard"><b>איזה מוצר?</b><input type="search" id="iq" placeholder="חיפוש" autocomplete="off" aria-label="חיפוש מוצר"><div class="mob-list" id="il"></div></div>`;
      const f = () => { const q = $("#iq").value.trim();
        $("#il").innerHTML = items.filter(i => i.active && (!q || i.doc_name.includes(q) || (i.code || "").includes(q))).slice(0, 40)
          .map(i => `<button class="mcard" type="button" data-i="${i.id}"><b>${esc(i.doc_name)}</b><span class="mut num">${esc(supName(i.supplier_id))}${i.code ? " · " + esc(i.code) : ""}</span></button>`).join("") || `<div class="empty">אין מוצרים לספק הזה עדיין</div>`;
        $$("#il [data-i]").forEach(b => b.onclick = () => done(itemOf(b.dataset.i))); };
      $("#iq").oninput = f; f();
    };
    if (list) return draw(list);
    pickSupplier(out, sid => { if (!sid) return toast("ספק חדש – לשלוח לאישור"); draw(D.items.filter(i => i.supplier_id === sid)); }, "מאיזה ספק?", true);
  }

  /* ---------- מדבקות לאישור (מנהל מחסן / מנהל) ---------- */
  async function labels(box, one) {
    if (!D.me.admin) { box.innerHTML = `${back()}<p class="mob-note">אישור מדבקות – למנהל המחסן ולמנהל.</p>`; return; }
    const {data: ls} = await sb.from("receipt_lines").select("id,receipt_id,qty_kg,lot,expires_on,produced_on,carton_barcode,label_parse,notes,created_at,receipts(supplier_id,store_id)")
      .eq("label_pending", true).order("created_at");
    const rows = (ls || []).filter(l => l.receipts && l.receipts.store_id === STORE.id);
    // 0120: מדבקות שצולמו בקבלה (קרטון לשורה בתעודה)
    const {data: cs} = await sb.from("receipt_cartons").select("id,carton_barcode,qty_kg,lot,expires_on,produced_on,label_photo,label_parse,retake,created_at,receipt_line_id,receipt_lines(supplier_item_id,name_on_doc,code,receipts(supplier_id,store_id))")
      .eq("label_pending", true).order("created_at");
    const crows = (cs || []).filter(c => c.receipt_lines && c.receipt_lines.receipts && c.receipt_lines.receipts.store_id === STORE.id);
    // 0134g: מההתראה ישר למדבקה – #receiving:labels~c<קרטון> / ~l<שורה>
    if (one) {
      history.replaceState(null, "", "#receiving:labels");
      const c1 = one[0] === "c" && crows.find(x => x.id === one.slice(1)), l1 = one[0] === "l" && rows.find(x => x.id === one.slice(1));
      if (c1) return cartonLabelOne(box, c1);
      if (l1) return labelOne(box, l1);
      toast("המדבקה הזו כבר טופלה");
    }
    // מסך אחד עם "מדבקות לזיהוי" של הייצור (#production:id, אפי 07/12) – פס לשוניות זהה בשני המסכים
    const pn = await rpc("pscan_pending", {p_store: STORE.id}).then(x => (x || []).length, () => null);
    const mine = rows.length + crows.length;
    box.innerHTML = `${back("", "קבלת סחורה")}<h2>מדבקות לזיהוי</h2>
      ${pn == null ? "" : `<div class="seg id-tabs"><button type="button" class="on">מהקבלה${mine ? ` <span class="num">(${mine})</span>` : ""}</button><button type="button" data-go="#production:id">מהייצור${pn ? ` <span class="num">(${pn})</span>` : ""}</button></div>`}
      <div class="mob-list">${crows.map(c => { const lp = c.label_parse || {}, ln = c.receipt_lines;
        return `<button class="mcard" type="button" data-c="${c.id}"><span class="pc-h"><b>${esc(supName(ln.receipts.supplier_id))}</b><span class="num">${when(c.created_at)}</span></span>
          <span>${esc((itemOf(ln.supplier_item_id) || {}).doc_name || ln.name_on_doc || "")}</span>${parsedLine(lp.parsed)}
          ${retakeLine(c.retake) || `<span class="mut rf-sm">${lp.rule ? "המבנה נלמד – לאשר" : "לא נלמד מבנה – לבדוק"}</span>`}</button>`; }).join("")}
      ${rows.map(l => { const lp = l.label_parse || {};
        return `<button class="mcard" type="button" data-l="${l.id}"><span class="pc-h"><b>${esc(supName(l.receipts.supplier_id))}</b><span class="num">${when(l.created_at)}</span></span>
          <span class="num mut">${esc(l.carton_barcode || lp.raw || "")}</span>${parsedLine(lp.parsed)}${l.notes ? `<span class="pc-s">${esc(l.notes)}</span>` : ""}</button>`; }).join("")}
        ${rows.length || crows.length ? "" : `<p class="ok-msg">אין מדבקות שממתינות</p>`}</div>`;
    $$("[data-l]").forEach(b => b.onclick = () => labelOne(box, rows.find(x => x.id === b.dataset.l)));
    $$("[data-c]").forEach(b => b.onclick = () => cartonLabelOne(box, crows.find(x => x.id === b.dataset.c)));
    $$(".id-tabs [data-go]").forEach(b => b.onclick = () => { location.hash = b.dataset.go; });
  }
  /* מדבקה שצולמה בקבלה: התמונה, מה שנקרא, והמבנה שהוצע → אישור אחד */
  async function cartonLabelOne(box, c) {
    const lp = c.label_parse || {}, p = lp.parsed || {}, ln = c.receipt_lines, sid = ln.receipts.supplier_id, lb = lp.label || {};
    let url = "";
    if (c.label_photo) { const {data} = await sb.storage.from("safety").createSignedUrl(c.label_photo, 900); url = (data && data.signedUrl) || ""; }
    const items = D.items.filter(i => i.supplier_id === sid);
    const r = lp.rule;
    box.innerHTML = `${back("labels", "מדבקות לזיהוי")}<h2>מדבקה חדשה</h2>
      ${retakeLine(c.retake) ? `<p class="rt-retake">${retakeLine(c.retake)}</p>` : ""}
      ${url ? `<img src="${esc(url)}" alt="צילום המדבקה" class="rf-lbl">` : ""}
      <dl class="facts"><dt>ספק</dt><dd>${esc(supName(sid))}</dd><dt>שורה בתעודה</dt><dd>${esc(ln.name_on_doc || ln.code || "")}</dd>
        <dt>ברקוד</dt><dd class="num" style="overflow-wrap:anywhere">${esc(lp.raw || c.carton_barcode || "לא נקרא")}</dd>
        <dt>נקרא מהמדבקה</dt><dd>${esc([lb.product_name, p.kg != null && kg(p.kg), p.expires && "תוקף " + p.expires, p.produced && "ייצור " + p.produced, p.lot && "מנה " + p.lot, lb.producer].filter(Boolean).join(" · ")) || "—"}</dd></dl>
      <form id="clf" class="rcv-form">
        ${ln.supplier_item_id ? "" : `<label>המוצר<select id="cli" required><option value="">לבחור</option>${items.map(i => `<option value="${i.id}">${esc(i.doc_name)}</option>`).join("")}</select></label>`}
        <div class="what">${r ? (r.kind === "gs1" ? "ברקוד GS1 תקני – נקרא לבד." : esc([`קוד במקום ${r.itemPos + 1}`, r.kgPos != null && `משקל במקום ${r.kgPos + 1}`,
          r.expPos != null && "תוקף", (r.prodPos != null || r.dayPos != null) && "תאריך ייצור"].filter(Boolean).join(" · "))) : "לא נלמד מבנה (קוד המוצר לא נמצא בברקוד). אישור = המוצר מאושר בלי מבנה."}</div>
        <div class="tbar"><a class="btn ghost mob-big" href="#receiving:labels">אחר כך</a><button class="btn amber mob-big" type="submit">אישור</button></div>
        <button class="btn mob-big rt-reject" type="button" id="clx">דחה – לצלם שוב</button></form>`;
    $("#clx").onclick = () => retakeSheet(c, () => labels(box));
    $("#clf").onsubmit = async e => {
      e.preventDefault();
      try {
        const it = $("#cli") ? $("#cli").value : null;
        const res = await rpc("receiving_approve_carton_label", {p_carton: c.id, p_rule: r || null, p_supplier_item: it || null});
        if (r && r.kind !== "gs1") { try { await rpc("receiving_share_label", {p_supplier_item_id: res.supplier_item_id}); } catch (e2) { /* לא חוסם */ } }
        toast("אושר"); await load(true); labels(box);
      } catch (e2) { fail(e2); }
    };
  }
  /* ---------- 0134g: "דחה – לצלם שוב" ---------- */
  const RETAKE_TIPS = [["closer", "יותר קרוב"], ["farther", "יותר רחוק – שכל המדבקה תיכנס"], ["barcode", "להתמקד על הברקוד"],
    ["dates", "להתמקד על התאריכים"], ["glare", "בלי השתקפות / בלי צל"], ["steady", "יד יציבה – יצא מטושטש"]];
  function retakeLine(r) {
    if (!r || !r.state) return "";
    return r.state === "asked" ? `<span class="rt-st warn">ממתין לצילום חוזר${r.to_name ? " – " + esc(r.to_name) : ""}</span>`
      : `<span class="rt-st">צולמה שוב${r.done_by ? " – " + esc(r.done_by) : ""}</span>`;
  }
  function retakeSheet(c, after) {
    openSheet(`<b>דחה ובקש צילום חוזר</b><span class="mut rf-sm">מי שצילם מקבל הודעה עם ההוראות וקישור לצלם שוב את אותה מדבקה</span>
      <div class="rt-tips">${RETAKE_TIPS.map(([k, t]) => `<label class="rcv-chk"><input type="checkbox" name="rtt" value="${k}"> ${esc(t)}</label>`).join("")}</div>
      <label>עוד משהו (לא חובה)<textarea id="rtn" rows="2" maxlength="300" placeholder="למשל: התאריך מתחת לסרט ההדבקה"></textarea></label>
      <button class="btn amber mob-big" type="button" id="rtok">שלח לעובד</button><button class="btn ghost mob-big" type="button" id="rtx">ביטול</button>`);
    $("#rtx").onclick = () => closeSheet();
    $("#rtok").onclick = async () => {
      const tips = $$("[name=rtt]:checked").map(x => x.value), note = $("#rtn").value.trim();
      if (!tips.length && !note) return toast("לבחור הוראה או לכתוב מה לצלם");
      $("#rtok").disabled = true;
      try {
        const r = await rpc("receiving_label_retake", {p_carton: c.id, p_tips: tips, p_note: note || null});
        closeSheet();
        toast(r.direct ? `נשלח ל${(r.to || [])[0] || "עובד"}` : `לא ידוע מי צילם – נשלח ל${(r.to || []).join(", ") || "מנהלים"}`);
        await load(true); after();
      } catch (e) { $("#rtok").disabled = false; fail(e); }
    };
  }
  /* מסך הצילום החוזר (העובד שצילם, מהפוש): ההוראות, הצילום הקודם, צילום חדש → חוזר לאישור */
  async function retake(box, cid) {
    let x;
    try { x = await rpc("receiving_retake_info", {p_carton: cid}); }
    catch (e) { box.innerHTML = `${back()}<h2>צילום חוזר</h2><p class="state bad">${esc(e.message)}</p>`; return; }
    const head = `${back()}<h2>לצלם שוב מדבקה</h2><dl class="facts"><dt>ספק</dt><dd>${esc(x.supplier)}</dd><dt>מוצר</dt><dd>${esc(x.item)}</dd></dl>`;
    if (!x.label_pending) { box.innerHTML = head + `<p class="ok-msg">המדבקה כבר אושרה – אין צורך לצלם.</p>`; return; }
    if (x.state !== "asked") { box.innerHTML = head + `<p class="ok-msg">הצילום התקבל – מחכה לאישור המנהל.</p>`; return; }
    let url = "";
    if (x.label_photo) { try { const {data} = await sb.storage.from("safety").createSignedUrl(x.label_photo, 900); url = (data && data.signedUrl) || ""; } catch (e) { /* בלי הצילום הקודם */ } }
    box.innerHTML = head + `<div class="rt-ask"><b>${esc(x.by || "המנהל")} ביקש:</b><ul>${(x.tips || []).map(t => `<li>${esc(t)}</li>`).join("")}${x.note ? `<li>${esc(x.note)}</li>` : ""}</ul></div>
      ${url ? `<figure class="rt-old"><img src="${esc(url)}" alt="הצילום הקודם"><figcaption class="mut rf-sm">הצילום הקודם</figcaption></figure>` : ""}
      <label class="btn amber mob-big">צילום<input type="file" accept="image/*" capture="environment" id="rtp" hidden></label><div id="rtr"></div>`;
    $("#rtp").onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      $("#rtr").innerHTML = `<div class="empty">קורא את המדבקה…</div>`; $("#rtp").disabled = true;
      try {
        const data = await shrink(f), path = photoPath();
        const up = sb.storage.from("safety").upload(path, await (await fetch(data)).blob(), {contentType: "image/jpeg", upsert: false});
        let raw = await barcodeFromImage(data);
        const {data: res} = await sb.functions.invoke("receipt-parse", {body: {store_id: STORE.id, mode: "label", images: [{data, media_type: "image/jpeg"}]}}).catch(() => ({data: null}));
        const lb = res && res.ok ? res.label : {};
        if (!raw && lb.barcode_digits && lb.barcode_digits.length) raw = lb.barcode_digits.slice().sort((a, b) => b.length - a.length)[0];
        const {error: ue} = await up; if (ue) throw ue;
        const g = raw ? RCV.parseGs1(raw) : null;
        const rule = !raw ? null : g && g.gtin ? {kind: "gs1"} : (x.item_code || x.item_barcode || x.code)
          ? RCV.learnRule(raw, [x.item_code, x.item_barcode, x.code], lb.net_kg, RCV.dateISO(lb.produced_on), RCV.dateISO(lb.expires_on), lb.lot) : null;
        await rpc("receiving_label_retake_done", {p_carton: cid, p: {label_photo: path, carton_barcode: raw ? RCV.clean(raw) : null,
          qty_kg: lb.net_kg != null ? lb.net_kg : null, lot: lb.lot || null, expires_on: RCV.dateISO(lb.expires_on), produced_on: RCV.dateISO(lb.produced_on),
          label_parse: {raw: raw || null, how: "photo", parsed: {kg: lb.net_kg, lot: lb.lot, expires: lb.expires_on, produced: lb.produced_on}, label: lb, rule, retake: true}}});
        box.innerHTML = head + `<p class="ok-msg">✓ נשלח לאישור${lb.net_kg != null ? " · " + esc(kg(lb.net_kg)) : ""}${lb.expires_on ? " · תוקף " + esc(lb.expires_on) : ""}</p>
          <p class="mut rf-sm">${rule ? "המבנה נקרא – המנהל יאשר." : "המנהל יבדוק את הצילום."}</p><a class="btn mob-big" href="#receiving">לקבלת סחורה</a>`;
      } catch (e2) { $("#rtr").innerHTML = ""; $("#rtp").disabled = false; fail(e2); }
    };
  }
  function labelOne(box, l) {
    const lp = l.label_parse || {}, p = lp.parsed || {}, raw = l.carton_barcode || lp.raw || "", sid = l.receipts.supplier_id;
    const items = D.items.filter(i => i.supplier_id === sid);
    box.innerHTML = `${back("labels", "מדבקות לזיהוי")}<h2>זיהוי מדבקה</h2>
      <dl class="facts"><dt>ספק</dt><dd>${esc(supName(sid))}</dd><dt>ברקוד</dt><dd class="num" style="overflow-wrap:anywhere">${esc(raw)}</dd>
        ${l.notes ? `<dt>העובד כתב</dt><dd>${esc(l.notes)}</dd>` : ""}</dl>
      <form id="lf2" class="rcv-form">
        <label>המוצר<select id="lit"><option value="">לבחור</option>${items.map(i => `<option value="${i.id}">${esc(i.doc_name)}${i.code ? " · " + esc(i.code) : ""}</option>`).join("")}
          <option value="+">+ מוצר חדש של הספק</option></select></label>
        <div class="rcv-2" id="lnew" hidden><label>שם המוצר<input id="lnn"></label><label>מק"ט / קוד בברקוד<input id="lnc" class="num"></label></div>
        <div class="rcv-2"><label>ק"ג<input id="lkg" inputmode="decimal" class="num" value="${l.qty_kg != null ? l.qty_kg : p.kg != null ? p.kg : ""}"></label>
          <label>מנה<input id="llot" class="num" value="${esc(l.lot || p.lot || "")}"></label></div>
        <div class="rcv-2"><label>תאריך ייצור / שחיטה<input id="lprod" type="date" value="${esc(l.produced_on || p.produced || "")}"></label>
          <label>תוקף<input id="lexp" type="date" value="${esc(l.expires_on || p.expires || "")}"></label></div>
        <div class="what" id="lrule">בוחרים מוצר וממלאים את מה שכתוב על המדבקה – המערכת תלמד איפה כל פרט נמצא בברקוד.</div>
        <label class="rcv-chk"><input type="checkbox" id="lshare" checked> לשתף את מבנה המדבקה בספרייה המשותפת (רק המבנה – בלי כמויות, מחירים או תעודות)</label>
        <div class="tbar"><button class="btn danger mob-big" type="button" id="lno">לא קרטון שלנו – מחיקה</button><button class="btn amber mob-big" type="submit">אישור</button></div>
      </form>`;
    let rule = null;
    const learn = () => {
      $("#lnew").hidden = $("#lit").value !== "+";
      const it = $("#lit").value === "+" ? ($("#lnc").value.trim() ? {code: $("#lnc").value.trim()} : null) : itemOf($("#lit").value);
      rule = it ? RCV.learnRule(raw, [it.code, it.barcode], $("#lkg").value, $("#lprod").value, $("#lexp").value) : null;
      const g = RCV.parseGs1(raw);
      if (g && g.gtin) rule = {kind: "gs1", ais: Object.keys(g)};
      $("#lrule").innerHTML = !it ? "בוחרים מוצר…" : rule ? `נלמד מבנה: ${rule.kind === "gs1" ? "ברקוד GS1 תקני" : esc([`קוד במקום ${rule.itemPos + 1}`, rule.kgPos != null && `משקל במקום ${rule.kgPos + 1}`,
        rule.expPos != null && "תוקף", (rule.prodPos != null || rule.dayPos != null) && "תאריך ייצור"].filter(Boolean).join(" · "))}` : "לא נמצא קוד המוצר בתוך הברקוד – המוצר יאושר בלי ללמוד מבנה.";
    };
    ["lit", "lkg", "lprod", "lexp", "lnc"].forEach(k => $("#" + k).addEventListener("input", learn));
    $("#lit").onchange = learn;
    $("#lf2").onsubmit = async e => {
      e.preventDefault();
      try {
        let iid = $("#lit").value;
        if (!iid) return toast("לבחור מוצר");
        if (iid === "+") {                       // פריט ספק חדש (מנהל קבלה – מותר ב-RLS)
          const nm = $("#lnn").value.trim(); if (!nm) return toast("חסר שם מוצר");
          const {data: ni, error: ne} = await sb.from("supplier_items").insert({tenant_id: STORE.tenant_id, supplier_id: sid, doc_name: nm, code: $("#lnc").value.trim() || null}).select("id").single();
          if (ne) throw new Error(ne.message.includes("duplicate") ? "המק\"ט הזה כבר קיים לספק" : ne.message);
          iid = ni.id; await load(true);
        }
        const r = await rpc("receiving_approve_label", {p_line_id: l.id, p: {supplier_item_id: iid, rule, qty_kg: $("#lkg").value, lot: $("#llot").value,
          produced_on: $("#lprod").value, expires_on: $("#lexp").value}});
        if (rule && $("#lshare").checked) { try { await rpc("receiving_share_label", {p_supplier_item_id: iid}); } catch (e2) { /* השיתוף לא חוסם אישור */ } }
        toast(r.stock ? "אושר ונכנס למלאי" : "אושר" + (r.note ? " · " + r.note : ""));
        await load(true); labels(box);
      } catch (e2) { fail(e2); }
    };
    $("#lno").onclick = async () => { if (!confirm("למחוק את הקרטון מהקליטה?")) return; try { await rpc("receiving_reject_label", {p_line_id: l.id}); labels(box); } catch (e2) { fail(e2); } };
  }

  /* ---------- ניהול: ספקים / חומרי גלם / פריטי ספק ---------- */
  function admin(box, tab) {
    if (!D.me.admin) { box.innerHTML = `${back()}<p class="mob-note">ניהול ספקים וחומרי גלם – לבעלים, למנהל ולמנהל המחסן.</p>`; return; }
    // מסך אחד עם "ספקים והזמנות" של המלאי (#inventory:rules, אפי 07/12): הלשונית "הזמנות" פותחת אותו, ושם אותו פס לשוניות
    const tabs = [["sup", "ספקים"], ["raw", "חומרי גלם"], ["items", "פריטי ספק"], ["orders", "הזמנות"]];
    box.innerHTML = `${back()}<h2>ספקים, חומרי גלם והזמנות</h2>
      <div class="seg">${tabs.map(([k, t]) => `<button type="button" data-t="${k}" class="${k === tab ? "on" : ""}">${t}</button>`).join("")}</div>
      <div class="pc-top"><input type="search" id="aq" placeholder="חיפוש" autocomplete="off" aria-label="חיפוש"></div>
      <div id="al" class="mob-list"></div>`;
    $$(".rcv .seg button").forEach(b => b.onclick = () => { location.hash = b.dataset.t === "orders" ? "#inventory:rules" : "#receiving:admin~" + b.dataset.t; });
    const draw = () => {
      const q = $("#aq").value.trim(), has = s => !q || String(s || "").includes(q);
      let h = "";
      if (tab === "sup") {
        h = `<button class="btn amber" type="button" id="anew">+ ספק</button>` + D.sup.filter(s => has(s.name)).map(s =>
          `<button class="mcard" type="button" data-e="${s.id}"><span class="pc-h"><b>${esc(s.name)}</b>${s.active ? "" : `<span class="tag">לא פעיל</span>`}</span>
           <span class="mut">${(s.categories || []).map(c => RCV.CATS[c]).join(" · ") || "בלי קטגוריה"} · <span class="num">${D.items.filter(i => i.supplier_id === s.id).length}</span> פריטים</span></button>`).join("");
      } else if (tab === "raw") {
        h = `<button class="btn amber" type="button" id="anew">+ חומר גלם</button>` + D.raw.filter(r => has(r.name)).map(r =>
          `<button class="mcard" type="button" data-e="${r.id}"><span class="pc-h"><b>${esc(r.name)}</b><span class="tag">${RCV.CATS[r.category]}</span></span>
           <span class="mut">${D.items.filter(i => i.raw_material_id === r.id).map(i => esc(supName(i.supplier_id))).filter((x, i, a) => a.indexOf(x) === i).join(" · ") || "אין עדיין פריטי ספק"}
           ${r.sold_direct ? ` · נמכר גם ישירות <span class="num">(${r.pos_plu})</span>` : ""}${r.category === "resale" && !r.pos_plu ? ` <span class="tag warn">לא מקושר לקופה</span>` : ""}</span></button>`).join("");
      } else {
        const list = D.items.filter(i => has(i.doc_name) || has(i.code) || has(supName(i.supplier_id))).sort((a, b) => (!!a.raw_material_id - !!b.raw_material_id) || a.doc_name.localeCompare(b.doc_name, "he"));
        h = list.slice(0, 150).map(i => { const rm = rawOf(i.raw_material_id);
          return `<button class="mcard" type="button" data-e="${i.id}"><span class="pc-h"><b>${esc(i.doc_name)}</b><span class="num">${esc(i.code || i.barcode || "")}</span></span>
            <span class="mut">${esc(supName(i.supplier_id))} → ${rm ? esc(rm.name) : `<span class="tag warn">לקשר לחומר גלם</span>`}${i.label_status === "approved" ? ` · <span class="tag ok">מדבקה נלמדה</span>` : ""}</span></button>`; }).join("");
      }
      $("#al").innerHTML = h || `<div class="empty">אין</div>`;
      const nb = $("#anew"); if (nb) nb.onclick = () => (tab === "sup" ? editSup : editRaw)(null, () => admin(box, tab));
      $$("#al [data-e]").forEach(b => b.onclick = () => ({sup: editSup, raw: editRaw, items: editItem})[tab](b.dataset.e, () => admin(box, tab)));
    };
    $("#aq").oninput = draw; draw();
  }
  const catBoxes = (sel, multi) => `<div class="rcv-cats">${Object.entries(RCV.CATS).map(([k, t]) =>
    `<label class="rcv-chk"><input type="${multi ? "checkbox" : "radio"}" name="cat" value="${k}" ${(multi ? (sel || []).includes(k) : sel === k) ? "checked" : ""}> ${t}</label>`).join("")}</div>`;
  async function upsert(table, id, row, done) {
    const q = id ? sb.from(table).update(row).eq("id", id) : sb.from(table).insert(Object.assign({tenant_id: STORE.tenant_id}, row));
    const {error} = await q;
    if (error) return fail(error.message.includes("duplicate") ? {message: "השם כבר קיים"} : error);
    closeSheet(); toast("נשמר"); await load(true); done();
  }
  async function editSup(id, done) {
    const s = id ? D.sup.find(x => x.id === id) : {name: "", categories: [], recv_forms: [], active: true, mail_from: []};
    const tpls = await recvTemplates();
    const {data: notes} = id ? await sb.from("supplier_notes").select("id,note,status,created_by_name,created_at,done_by_name,done_at").eq("supplier_id", id)
      .order("created_at", {ascending: false}).limit(10) : {data: []};
    const {data: hints} = id ? await sb.from("supplier_doc_hints").select("kind,hint,sample_path").eq("supplier_id", id) : {data: []};
    const hintOf = k => (hints || []).find(h => h.kind === k) || {};
    openSheet(`<h2>${id ? "ספק" : "ספק חדש"}</h2><form id="es" class="rcv-form">
      <label>שם<input id="esn" value="${esc(s.name)}" required></label>
      <span class="mut">טופס קבלה (יותר מאחד = העובד נשאל מה הגיע)</span>
      <div class="rcv-cats">${tpls.map(t => `<label class="rcv-chk"><input type="checkbox" name="rf" value="${t.code}" ${(s.recv_forms || []).includes(t.code) ? "checked" : ""}> ${esc(t.short)}</label>`).join("")}</div>
      ${id ? `<span class="mut">הודעה לעובד בקבלה הבאה (חייב לסמן "בוצע")</span>
      <div class="rcv-2" style="grid-template-columns:1fr auto"><input id="esnote" placeholder="למשל: להחזיר לו את הקרטון משבוע שעבר"><button class="btn" type="button" id="esnadd">הוספה</button></div>
      <div class="mob-list" id="esnl">${(notes || []).map(n => `<div class="rf-note ${n.status !== "open" ? "done" : ""}"><span>${esc(n.note)}</span>
        <span class="mut rf-sm">${esc(n.created_by_name || "")} · <span class="num">${when(n.created_at)}</span>${n.status === "done" ? ` · בוצע: ${esc(n.done_by_name || "")} <span class="num">${when(n.done_at)}</span>` : n.status === "cancelled" ? " · בוטל" : ""}</span>
        ${n.status === "open" ? `<button class="link" type="button" data-nc="${n.id}">ביטול</button>` : ""}</div>`).join("")}</div>` : ""}
      ${id ? `<span class="mut">איפה האישורים אצל הספק הזה (עוזר לזהות אותם בצילום התעודה)</span>
      ${["vet", "kosher"].map(k => `<label>${k === "vet" ? "אישור וטרינרי" : "כשרות"}${hintOf(k).sample_path ? ` <span class="tag ok">יש צילום דוגמה</span>` : ""}
        <input id="esh_${k}" value="${esc(hintOf(k).hint || "")}" placeholder="${k === "vet" ? "למשל: מודפס בחשבונית ליד 'קוד משרד', מתחיל ב-H" : "למשל: חותמת בתחתית החשבונית"}"></label>`).join("")}` : ""}
      <span class="mut">מה הוא מביא</span>${catBoxes(s.categories, true)}
      <div class="rcv-2"><label>ח.פ / עוסק<input id="est" value="${esc(s.tax_id || "")}" inputmode="numeric" class="num"></label>
        <label>טלפון<input id="esp" value="${esc(s.phone || "")}" inputmode="tel" class="num" dir="ltr"></label></div>
      <label>מיילים שמהם מגיעות חשבוניות<input id="esm" value="${esc((s.mail_from || []).join(", "))}" dir="ltr" placeholder="invoices@supplier.co.il"></label>
      <label>הערות<textarea id="esx" rows="2">${esc(s.notes || "")}</textarea></label>
      <label class="rcv-chk"><input type="checkbox" id="esa" ${s.active ? "checked" : ""}> פעיל</label>
      <button class="btn amber mob-big" type="submit">שמירה</button></form>`);
    if (id) {
      $("#esnadd").onclick = async () => {
        const t = $("#esnote").value.trim(); if (!t) return;
        try { await rpc("receiving_note_add", {p_tenant: STORE.tenant_id, p_supplier: id, p_note: t, p_store: null}); toast("ההודעה תקפוץ בקבלה הבאה"); editSup(id, done); } catch (e) { fail(e); }
      };
      $$("#esnl [data-nc]").forEach(b => b.onclick = async () => { try { await rpc("receiving_note_cancel", {p_note: b.dataset.nc}); editSup(id, done); } catch (e) { fail(e); } });
    }
    $("#es").onsubmit = async e => { e.preventDefault();
      if (id) for (const k of ["vet", "kosher"]) {                 // הערה על האישור – נשמרת רק כשהשתנתה
        const v = $("#esh_" + k).value.trim();
        if (v !== (hintOf(k).hint || "")) { try { await rpc("receiving_doc_hint_save", {p_supplier: id, p_kind: k, p_sample: null, p_hint: v}); } catch (er) { return fail(er); } }
      }
      upsert("suppliers", id, {name: $("#esn").value.trim(), categories: $$("#es [name=cat]:checked").map(x => x.value),
      recv_forms: $$("#es [name=rf]:checked").map(x => x.value),      tax_id: $("#est").value.trim() || null, phone: $("#esp").value.trim() || null, mail_from: $("#esm").value.split(/[,\s]+/).filter(Boolean), notes: $("#esx").value || null, active: $("#esa").checked}, done); };
  }
  function editRaw(id, done, preset) {
    const r = id ? D.raw.find(x => x.id === id) : Object.assign({name: "", category: "raw", unit: "kg", storage: null, sold_direct: false, pos_plu: null, active: true}, preset || {});
    openSheet(`<h2>${id ? "חומר גלם" : "חומר גלם חדש"}</h2><form id="er" class="rcv-form">
      <label>שם (כותרת – למשל "צלעות 2 קפוא")<input id="ern" value="${esc(r.name)}" required></label>
      <span class="mut">סוג</span>${catBoxes(r.category, false)}
      <div class="seg" id="eru"><button type="button" data-u="kg">ק"ג</button><button type="button" data-u="unit">יחידות</button></div>
      <div class="seg" id="ers"><button type="button" data-s="fresh">טרי</button><button type="button" data-s="frozen">קפוא</button><button type="button" data-s="dry">יבש</button></div>
      <label class="rcv-chk"><input type="checkbox" id="erd" ${r.sold_direct ? "checked" : ""}> נמכר גם ישירות בקופה (וגם משמש לייצור)</label>
      <label>מוצר בקופה (קוד)<input id="erp" value="${esc(r.pos_plu || "")}" inputmode="numeric" class="num" list="erpl" placeholder="לחומר שנמכר ישירות / למכירה כמו שהוא"></label>
      <datalist id="erpl"></datalist><span class="mut" id="erpn"></span>
      <label class="rcv-chk"><input type="checkbox" id="era" ${r.active ? "checked" : ""}> פעיל</label>
      <button class="btn amber mob-big" type="submit">שמירה</button></form>`);
    let unit = r.unit, storage = r.storage;
    const seg = (sel, key, val, set) => { $$(sel + " button").forEach(b => { b.classList.toggle("on", b.dataset[key] === val); b.onclick = () => seg(sel, key, set(b.dataset[key]), set); }); };
    seg("#eru", "u", unit, v => (unit = v)); seg("#ers", "s", storage, v => (storage = storage === v ? null : v));
    loadProducts().then(ps => {
      $("#erpl").innerHTML = ps.slice(0, 2000).map(p => `<option value="${p.plu}">${esc(pname(p))}</option>`).join("");
      const show = () => { const p = ps.find(x => String(x.plu) === $("#erp").value.trim()); $("#erpn").textContent = p ? pname(p) : ""; };
      $("#erp").oninput = show; show();
    }).catch(() => {});
    $("#er").onsubmit = e => {
      e.preventDefault();
      const plu = $("#erp").value.trim(), cat = ($("#er [name=cat]:checked") || {}).value || "raw";
      if ($("#erd").checked && !plu) return toast("חומר שנמכר ישירות צריך מוצר בקופה");
      upsert("raw_materials", id, {name: $("#ern").value.trim(), category: cat, unit, storage, sold_direct: $("#erd").checked, pos_plu: plu ? +plu : null, active: $("#era").checked}, done);
    };
  }
  /* "מה נכנס היום" (אפי 07/12 – סדר במסכים): מסך אחד במקום שלושה – הסחורה שהתקבלה ביום (0131), בדיקת סוף יום ו"לא נכנס למלאי" (0128).
     שורה שלא קושרה מתקנים במקום (חומר גלם / נמכר בחנות / פיקדון / חדש). למטה – מה חסר: קרטונים בלי תעודה, טיוטות, חשבוניות.
     עובד עם הרשאת "הסחורה שהתקבלה היום" בלבד – רואה רק את הקבלות (בלי תיקון ובלי "מה חסר"). focus="link" – גלילה לתיקון הראשון (קישורים ישנים / התראה) */
  async function todayView(box, day, focus, refreshPos) {
    const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const shift = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return iso(d); };
    const todayIso = iso(new Date()), d0 = /^\d{4}-\d{2}-\d{2}$/.test(day || "") ? day : todayIso;
    const TITLE = "מה נכנס היום";
    if (!box.querySelector(".rt-day")) box.innerHTML = `<h2>${TITLE}</h2><div class="empty">טוען…</div>`;
    const adm = !!D.me.admin;
    let res, chk = null, unl = [], lineItems = {};
    try {
      [res, chk, unl] = await Promise.all([
        rpc("receiving_today", {p_store_id: STORE.id, p_day: d0}),
        adm ? rpc("receiving_day_check", {p_store_id: STORE.id, p_day: d0}).catch(() => null) : null,
        adm ? rpc("receiving_unlinked", {p_store_id: STORE.id}).catch(() => []) : []]);
    } catch (e) { box.innerHTML = `<h2>${TITLE}</h2><p class="mob-note">${/הרשאה/.test(e.message || "") ? "אין לך הרשאה למסך הזה. הבעלים יכול להוסיף אותה במסך ההרשאות (\"הסחורה שהתקבלה היום\")." : esc(e.message || "")}</p>`; return; }
    const rs = res.receipts || [], d = res.day || d0, isToday = d === todayIso;
    unl = unl || [];
    // כדי להציע ישר "נמכר בחנות: <המוצר>" לפי הברקוד של הפריט. 0134t: בכל כניסה – קריאה מחדש של מוצרי הקופה (מוצר שהוקם בינתיים)
    if (unl.length) await prods(refreshPos ? "now" : true).catch(() => null);
    // 0134t (אפי 16/12): פריט שהברקוד שלו כבר בקופה – מתחבר לבד (הכמות נכנסת למלאי של המוצר בקופה). פעם אחת לפריט בכל פתיחה של האפליקציה
    if (adm && unl.length && PRODS) {
      const auto = unl.filter(i => !AUTO_TRIED.has(i.id) && !(i.ask && i.ask.kind === "new_raw")).map(i => ({i, p: posExact(i)})).filter(x => x.p);
      if (auto.length) {
        const ok = [];
        for (const {i, p} of auto) {
          AUTO_TRIED.add(i.id);
          try { await rpc("receiving_link_sale", {p_store: STORE.id, p_supplier: i.supplier_id, p_item: i.id, p_code: null, p_name: null, p_plu: p.plu, p_per: null}); ok.push(p.name); }
          catch (e) { /* נשאר ברשימה עם הכפתור */ }
        }
        if (ok.length) { toast(`התחברו לבד לקופה לפי הברקוד: ${ok.length} – ${ok.slice(0, 3).join(", ")}${ok.length > 3 ? "…" : ""}`); await load(true); return todayView(box, day, focus); }
      }
    }
    const unlById = {}; unl.forEach(i => { unlById[i.id] = i; });
    // לכל שורה – פריט הספק (לפי סדר השורות בקבלה), כדי לתקן במקום
    if (adm && rs.length && unl.length) {
      const {data: ls} = await sb.from("receipt_lines").select("receipt_id,line_no,supplier_item_id").in("receipt_id", rs.map(r => r.id)).order("line_no");
      (ls || []).forEach(l => { (lineItems[l.receipt_id] = lineItems[l.receipt_id] || []).push(l.supplier_item_id); });
    }
    const hm = s => new Date(s).toLocaleTimeString("he-IL", {hour: "2-digit", minute: "2-digit"});
    const dayHe = new Date(d + "T12:00:00").toLocaleDateString("he-IL", {weekday: "long", day: "2-digit", month: "2-digit"});
    const sups = [...new Set(rs.map(r => r.supplier))];
    const qty = l => [l.qty_kg != null ? qn(l.qty_kg) + " ק\"ג" : "", l.units != null ? qn(l.units) + " יח'" : ""].filter(Boolean).join(" · ");
    const shown = new Set();                      // פריט שמופיע בכמה שורות – כפתורי התיקון פעם אחת
    // 0134i: מחירים וסיכום המסמך – רק לבעלים (השרת לא שולח אותם לאחרים)
    const money = !!res.money;
    const lineSum = l => l.line_total != null ? +l.line_total : l.price_per_kg != null && l.qty_kg != null ? l.price_per_kg * l.qty_kg * (1 - (l.discount_pct || 0) / 100)
      : l.unit_price != null && l.units != null ? l.unit_price * l.units * (1 - (l.discount_pct || 0) / 100) : null;
    const lineMoney = l => { if (!money) return "";
      const p = l.price_per_kg != null ? `${shekel(l.price_per_kg)} לק"ג` : l.unit_price != null ? `${shekel(l.unit_price)} ליח'` : "", v = lineSum(l);
      return p || v != null ? `<span class="rt-money">${[p && `<span class="num">${p}</span>`, l.discount_pct ? `הנחה <span class="num">${qn(l.discount_pct)}%</span>` : "",
        v != null ? `סה"כ <b class="num">${shekel(v)}</b>` : ""].filter(Boolean).join(" · ")}</span>` : ""; };
    const recSum = r => r.total != null ? +r.total : r.lines.some(l => lineSum(l) != null) ? r.lines.reduce((a, l) => a + (lineSum(l) || 0), 0) : null;
    const recMoney = r => { if (!money) return "";
      const sum = recSum(r), parts = [
        r.discount_total ? `הנחה <span class="num">${shekel(r.discount_total)}</span>` : "",
        r.deposit_total ? `מתוכו פיקדון <span class="num">${shekel(r.deposit_total)}</span>` : "",
        sum != null ? `${r.total != null ? "" : "סכום השורות "}לפני מע"מ <b class="num">${shekel(sum)}</b>` : "",
        r.vat != null ? `מע"מ <span class="num">${shekel(r.vat)}</span>` : "",
        r.total_with_vat != null ? `לתשלום <b class="num">${shekel(r.total_with_vat)}</b>` : ""].filter(Boolean);
      const inv = r.invoice ? `<span class="mut rf-sm">חשבונית <span class="num">${esc(r.invoice.doc_no || "")}</span>${r.invoice.total != null ? ` · <span class="num">${shekel(r.invoice.total)}</span> לפני מע"מ` : ""}</span>` : "";
      const chks = (r.checks || []).length ? `<span class="rt-warn">לבדוק מול ${r.doc_type === "invoice" ? "החשבונית" : "התעודה"}: ${r.checks.map(esc).join(" · ")}</span>` : "";
      return parts.length || inv || chks ? `<div class="rt-sum">${parts.length ? `<span>${parts.join(" · ")}</span>` : `<span class="mut rf-sm">בלי מחירים במסמך</span>`}${inv}${chks}</div>`
        : `<div class="rt-sum"><span class="mut rf-sm">בלי מחירים במסמך</span></div>`; };
    // סה"כ היום: תעודה שקושרה לחשבונית שגם היא ברשימה – לא נספרת פעמיים
    const listed = new Set(rs.map(r => r.id));
    const dayRecs = money ? rs.filter(r => !(r.invoice && listed.has(r.invoice.id))) : [];
    const dayNet = dayRecs.reduce((a, r) => a + (recSum(r) || 0), 0), dayGross = dayRecs.every(r => r.total_with_vat != null || recSum(r) == null) ? dayRecs.reduce((a, r) => a + (+r.total_with_vat || 0), 0) : 0;
    const dayNoPrice = dayRecs.filter(r => recSum(r) == null).length;
    const lineHtml = (l, item) => { const ret = (String(l.notes || "").match(/הוחזר[^·]*/) || [])[0];
      const u = item && unlById[item];
      const fix = u && !shown.has(u.id) ? (shown.add(u.id), fixHtml(u, true)) : u ? `<span class="rt-warn">לא במלאי – התיקון בשורה הקודמת של הפריט</span>` : "";
      return `<div class="rt-line${u ? " rt-fixme" : ""}"><span class="pc-h"><b>${esc(l.name)}</b><span class="num">${esc(qty(l))}</span></span>
        ${lineMoney(l)}
        <span class="mut rf-sm">${[l.expires_on && "תוקף " + dmyS(l.expires_on), l.produced_on && "ייצור " + dmyS(l.produced_on), l.lot && "מנה " + esc(l.lot),
          l.cartons ? `<span class="num">${l.cartons}</span> קרטונים` : ""].filter(Boolean).join(" · ")}</span>
        ${ret ? `<span class="rt-ret">${esc(ret.trim())}</span>` : ""}
        ${l.deposit ? `<span class="mut rf-sm">פיקדון – לא נכנס למלאי</span>`
          : l.sale ? `<span class="mut rf-sm">למכירה בחנות: ${esc(l.sale)}${l.in_stock ? " ✓" : " – עוד לא נכנס למלאי"}</span>`
          : fix ? fix
          : !l.in_stock ? `<span class="rt-warn">${l.raw ? "עוד לא נכנס למלאי" : "לא במלאי – לא מקושר לחומר גלם"}</span>` : ""}</div>`; };
    const recHtml = r => { const head = `<span class="pc-h"><b>${esc(r.supplier)}</b><span class="num">${hm(r.at)}</span></span>
        <span class="mut">${r.who ? "קיבל: " + esc(r.who) + " · " : ""}${r.doc_type === "invoice" ? "חשבונית" : "תעודה"} ${r.doc_no ? `<span class="num">${esc(r.doc_no)}</span>` : "– בלי מסמך"}${r.form_no ? ` · טופס <span class="num">${r.form_no}</span>` : ""}</span>`;
      const its = lineItems[r.id] || [];
      return `<div class="rt-rec">${D.me.can ? `<a class="rt-head" href="#receiving:doc~${r.id}">${head}</a>` : `<div class="rt-head">${head}</div>`}
        ${r.lines.length ? r.lines.map((l, k) => lineHtml(l, its[k])).join("") : `<span class="mut rf-sm">בלי שורות (קרטונים בלבד או תעודה שלא נקראה)</span>`}
        ${recMoney(r)}</div>`; };
    const recs = rs.map(recHtml).join("");
    // פריטים שלא נכנסו למלאי מקבלות של ימים אחרים – בראש המסך (רק ביום של היום)
    const older = isToday ? unl.filter(i => !shown.has(i.id)) : [];
    const a = (id, b, s) => `<a class="mcard" href="#receiving:doc~${id}"><b>${b}</b><span class="mut">${s}</span></a>`;
    const miss = chk ? [
      ...(chk.cartons_no_doc || []).map(x => a(x.receipt_id, "קרטונים בלי תעודה – " + esc(x.supplier), `<span class="num">${x.cartons}</span> קרטונים · ${kg(x.kg)} – לקלוט את התעודה כשתגיע`)),
      ...(chk.drafts || []).map(x => a(x.receipt_id, "טיוטה – " + esc(x.supplier), `${x.doc_type === "invoice" ? "חשבונית" : "תעודה"} <span class="num">${esc(x.doc_no || "")}</span> צולמה ולא נקלטה · ${when(x.at)}`)),
      ...(chk.no_invoice || []).map(x => a(x.receipt_id, "לא נמצאה חשבונית – " + esc(x.supplier), `תעודה <span class="num">${esc(x.doc_no)}</span> בלי מחירים · לפני <span class="num">${x.days}</span> ימים`)),
      chk.pending_labels ? `<a class="mcard" href="#receiving:labels"><b>מדבקות שממתינות לזיהוי: <span class="num">${chk.pending_labels}</span></b></a>` : "",
      chk.not_in_stock && !unl.length ? `<div class="mcard"><b>שורות מקושרות שעוד לא נכנסו למלאי: <span class="num">${chk.not_in_stock}</span></b><button class="btn ghost" id="sync" type="button">לנסות שוב</button></div>` : ""
    ].filter(Boolean) : [];
    box.innerHTML = `${D.me.can ? back() : ""}<h2>${TITLE}</h2>
      <div class="rt-day"><button class="btn ghost" type="button" id="rtp">→ יום קודם</button><b>${isToday ? "היום, " : ""}${esc(dayHe)}</b>
        ${isToday ? `<span></span>` : `<button class="btn ghost" type="button" id="rtn">יום הבא ←</button>`}</div>
      ${adm && unl.length && !older.length ? `<p class="mut rf-sm" style="margin:0">יש פריטים שלא במלאי. פריט שהברקוד שלו כבר בקופה מתחבר לבד. הקמתם עכשיו מוצר בקופה? <button class="link" type="button" id="rtpos">בדיקה מול הקופה</button></p>` : ""}
      ${older.length ? `<h3 class="rt-h-warn">לא נכנס למלאי – מימים קודמים <span class="num">(${older.length})</span></h3>
        <p class="mut rf-sm" style="margin:0">הסחורה נקלטה, אבל עוד לא ידוע מה היא. בוחרים – והכמות נכנסת למלאי מיד. פעם אחת לכל פריט.</p>
        <p class="mut rf-sm" style="margin:0">פריט שהברקוד שלו כבר בקופה מתחבר לבד בכל כניסה למסך. הקמתם עכשיו מוצר בקופה? <button class="link" type="button" id="rtpos">בדיקה מול הקופה</button></p>
        <div class="mob-list">${older.map(i => `<div class="mcard rt-fixme"><span class="pc-h"><b>${esc(i.doc_name)}</b><span class="num">${esc(i.code || "")}</span></span>
          <span class="mut">${esc(supName(i.supplier_id))} · <span class="num">${i.lines}</span> שורות${i.qty_kg != null ? ` · <span class="num">${qn(i.qty_kg)}</span> ק"ג` : ""}${i.units != null ? ` · <span class="num">${qn(i.units)}</span> יח'` : ""}</span>
          ${fixHtml(i)}</div>`).join("")}</div>` : ""}
      <h3>${isToday ? "התקבל היום" : "התקבל"}</h3>
      <p class="mut" style="margin:0">${rs.length ? `<span class="num">${rs.length}</span> קבלות מ-<span class="num">${sups.length}</span> ספקים: ${sups.map(esc).join(", ")}` : "לא התקבלה סחורה ביום הזה"}</p>
      ${money && dayRecs.length ? `<div class="rt-sum rt-day-sum"><span>סה"כ ${isToday ? "היום" : "ביום הזה"} לפני מע"מ <b class="num">${shekel(dayNet)}</b>${dayGross ? ` · לתשלום <b class="num">${shekel(dayGross)}</b>` : ""}</span>
        ${dayNoPrice ? `<span class="mut rf-sm"><span class="num">${dayNoPrice}</span> מסמכים בלי מחירים – לא בסכום (יתעדכנו כשתיקלט החשבונית)</span>` : ""}</div>` : ""}
      <div class="mob-list">${recs}</div>
      ${chk ? `<h3>מה חסר${isToday ? " להיום" : ""}</h3><div class="mob-list">${miss.join("") || `<p class="ok-msg">אין – הכול סגור ✓</p>`}</div>` : ""}
      ${adm ? `<details class="rt-recent"><summary>מה העובדים קישרו (30 יום)</summary><div class="mob-list" id="lkr"><div class="empty">טוען…</div></div></details>` : ""}
      ${money ? `<details class="rt-recent" id="mlbox"><summary>חשבוניות מהמייל</summary><div id="mlb"><div class="empty">טוען…</div></div></details>` : ""}`;
    const mb = $("#mlbox"); if (mb) mb.addEventListener("toggle", () => { if (mb.open) mailBox($("#mlb")); });
    $("#rtp").onclick = () => { location.hash = "#receiving:today~" + shift(d, -1); };
    const nx = $("#rtn"); if (nx) nx.onclick = () => { const n = shift(d, 1); location.hash = n === todayIso ? "#receiving:today" : "#receiving:today~" + n; };
    const redo = async () => { await load(true); todayView(box, d === todayIso ? null : d); };
    const rp = $("#rtpos");
    if (rp) rp.onclick = () => { rp.disabled = true; rp.textContent = "בודק…"; AUTO_TRIED.clear(); todayView(box, d === todayIso ? null : d, null, true); };
    const s = $("#sync");
    if (s) s.onclick = async () => { try { const r = await rpc("receiving_sync_stock_moves", {p_store_id: STORE.id}); toast(`נכנסו ${r.moved} · נשארו ${r.left}`); redo(); } catch (e) { fail(e); } };
    if (adm) { wireFix(box, redo); recentLinks(redo); }
    if (focus === "link") { const f = box.querySelector(".rt-fixme"); if (f) f.scrollIntoView({block: "center"}); }
  }
  /* כפתורי התיקון לפריט שלא נכנס למלאי (0128/0134d/0134e) – אותם כפתורים בשורה בקבלה ובראש המסך */
  function fixHtml(i, inLine) {
    // 0134s (אפי 13/12): התאמה לקופה גם לפי הברקוד של פריט הספק (רוסולינג: קוד 4138176, ברקוד 7290114520843)
    const sale = i.ask && i.ask.kind === "new_sale";
    const pm = !sale ? posMatch({code: i.code, barcode: i.barcode}) : null;
    const bcNo = !sale && !pm && PRODS && String(i.barcode || "").replace(/\D/g, "").length >= 8 ? String(i.barcode).replace(/\D/g, "") : "";
    const byName = !sale && !pm ? posByName(i.doc_name) : [];     // 0134t: בקופה בברקוד אחר / בלי ברקוד בתעודה – לפי השם, באישור
    const tag = !!(pm || bcNo || byName.length);       // נראה כמו מוצר למכירה – הצעות חומר הגלם משניות
    return `${inLine ? `<span class="rt-warn">לא במלאי – מה זה?${i.code ? ` <span class="num">${String(i.code).replace(/\D/g, "").length >= 8 ? "ברקוד" : "קוד"} ${esc(i.code)}</span>` : ""}</span>` : ""}
      ${pm ? `<button class="btn amber" type="button" data-posl="${pm.plu}" data-i2="${i.id}" data-sup="${i.supplier_id}">נמכר בחנות: ${esc(pm.name)} <span class="num">${esc(pm.bc || pm.plu)}</span></button>` : ""}
      ${bcNo ? `<span class="rf-sm"><b>ברקוד <span class="num">${esc(bcNo)}</span> – לא נמצא בקופה.</b>${byName.length ? " אולי הוקם בקופה בברקוד אחר:" : ` אחרי שמקימים אותו בקופה (ומתעדכן כאן) הוא יתחבר לבד`}</span>` : ""}
      ${byName.length ? `<div class="rf-sug">${byName.map(p => `<button class="btn ghost" type="button" data-posl="${p.plu}" data-i2="${i.id}" data-sup="${i.supplier_id}">בקופה – זה? ${esc(p.name)} <span class="num">${esc(p.bc || p.plu)}</span></button>`).join("")}</div>` : ""}
      ${i.ask ? `<span class="rf-sm"><b>${esc(i.ask.by || "העובד")}:</b> ${i.ask.kind === "new_sale" ? `מוצר חדש למכירה – "${esc(i.ask.new_name || "")}"` : i.ask.kind === "new_raw" ? `חומר גלם חדש – "${esc(i.ask.new_name || "")}"` : "לא ידע"}</span>` : ""}
      ${i.ask && i.ask.kind === "new_sale" ? `<div class="rf-sug">${(i.pos || []).map(p => `<button class="btn amber" type="button" data-posl="${p.plu}" data-i2="${i.id}" data-sup="${i.supplier_id}">הוקם בקופה: ${esc(p.name)} <span class="num">${p.plu}</span></button>`).join("")
          || `<span class="mut rf-sm">עוד לא הוקם בקופה – כשיוקם יופיע כאן (ותגיע הודעה)</span>`}</div>` : ""}
      ${i.ask && i.ask.kind === "new_raw" ? `<button class="btn amber" type="button" data-newraw="${i.id}" data-nm="${esc(i.ask.new_name || i.doc_name)}">+ לפתוח חומר גלם "${esc(i.ask.new_name || i.doc_name)}"</button>` : ""}
      <div class="rf-sug">${(i.suggest || []).slice(0, tag ? 2 : 3).map((s, k) => `<button class="btn ${k === 0 && !tag ? "amber" : "ghost"}" type="button" data-i="${i.id}" data-r="${s.id}">${tag ? "חומר גלם: " : ""}${esc(s.name)}</button>`).join("")}
        <button class="btn ghost" type="button" data-other="${i.id}">${(i.suggest || []).length ? "אחר…" : "לבחור / חדש"}</button>
        <button class="btn ghost" type="button" data-salei="${i.id}" data-sup="${i.supplier_id}" data-nm="${esc(i.doc_name)}" data-cd="${esc(i.code || "")}" data-bc="${esc(i.barcode || "")}">נמכר בחנות כמו שהוא</button>
        <button class="btn ghost" type="button" data-depi="${i.id}" data-sup="${i.supplier_id}">פיקדון</button></div>`;
  }
  function wireFix(root, redo) {
    const q = sel => [...root.querySelectorAll(sel)];
    q("[data-salei]").forEach(b => b.onclick = () => saleSheet(b.dataset.nm, async (plu, per) => {
      const res = await rpc("receiving_link_sale", {p_store: STORE.id, p_supplier: b.dataset.sup, p_item: b.dataset.salei, p_code: null, p_name: null, p_plu: plu, p_per: per});
      toast(`למכירה בחנות: ${res.name} – נכנס למלאי`); redo();
    }, {name: b.dataset.nm, code: b.dataset.cd, barcode: b.dataset.bc}));
    q("[data-r]").forEach(b => b.onclick = async () => {
      b.disabled = true;
      const {error} = await sb.from("supplier_items").update({raw_material_id: b.dataset.r}).eq("id", b.dataset.i);
      if (error) { b.disabled = false; return fail(error); }
      toast("קושר – נכנס למלאי"); redo();
    });
    q("[data-other]").forEach(b => b.onclick = () => editItem(b.dataset.other, redo));
    q("[data-posl]").forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { const res = await rpc("receiving_link_sale", {p_store: STORE.id, p_supplier: b.dataset.sup, p_item: b.dataset.i2, p_code: null, p_name: null, p_plu: +b.dataset.posl, p_per: null});
        toast(`למכירה בחנות: ${res.name} – נכנס למלאי`); redo(); } catch (e) { b.disabled = false; fail(e); }
    });
    q("[data-newraw]").forEach(b => b.onclick = () => {
      const item = b.dataset.newraw, nm = b.dataset.nm;
      editRaw(null, async () => { await load(true); const r = D.raw.find(x => x.name === nm); if (r) await upsert("supplier_items", item, {raw_material_id: r.id}, redo); else redo(); }, {name: nm});
    });
    q("[data-depi]").forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { await rpc("receiving_mark_deposit", {p_store: STORE.id, p_supplier: b.dataset.sup, p_item: b.dataset.depi, p_code: null, p_name: null}); toast("סומן כפיקדון"); redo(); }
      catch (e) { b.disabled = false; fail(e); }
    });
  }
  /* מה העובדים קישרו ב-30 יום + "תיקון" (receiving_relink – הכמות עוברת) */
  /* 0134j: חשבוניות מהמייל – לבעלים בלבד. ספקים ששולחים חשבונית במייל (כתובת → ספק), שעת בדיקה יומית, ומה הגיע.
     הסקריפט בג'ימייל של העסק רץ פעם ביום בשעה הזו ושולח רק מיילים מהכתובות שהוגדרו. */
  const MAIL_ST = {saved: "נקלטה", duplicate: "כבר נקלטה קודם", not_invoice: "לא חשבונית", no_supplier: "ספק לא מוכר", failed: "הקריאה נכשלה", parsing: "בקריאה…"};
  const hh = h => String(h).padStart(2, "0") + ":00";
  async function mailBox(el) {
    let st;
    try { st = await rpc("receiving_mail_status", {p_store: STORE.id}); } catch (e) { el.innerHTML = `<p class="mob-note">${esc(e.message || "")}</p>`; return; }
    const msgs = st.messages || [], sups = st.suppliers || [];
    const row = m => { const bad = m.status === "failed" || (m.status === "no_supplier" && !m.probe) || (m.status === "saved" && !m.matched);
      return `<div class="rt-line"><span class="pc-h"><b>${esc(m.supplier || m.sender || "")}</b><span class="num">${esc(when(m.mail_at || m.at))}</span></span>
        <span class="mut rf-sm">${esc(m.sender || "")}${m.subject ? " · " + esc(m.subject) : ""}${m.file ? " · " + esc(m.file) : ""}${m.probe ? " · בחיפוש הספק" : ""}</span>
        <span class="${bad ? "rt-warn" : "rf-sm"}">${esc(MAIL_ST[m.status] || m.status)}${m.doc_no ? ` · חשבונית <span class="num">${esc(m.doc_no)}</span>` : ""}${m.total != null ? ` · <span class="num">${shekel(m.total)}</span> לפני מע"מ` : ""}${m.status === "saved" && m.matched ? ` · קושרה ל-<span class="num">${m.matched}</span> ${m.matched === 1 ? "תעודה" : "תעודות"}` : ""}${m.note ? " · " + esc(m.note) : ""}</span></div>`; };
    // הרשימה נבנית לבד: כל ספק שמסר תעודת משלוח בלי מחירים ב-60 הימים האחרונים
    const supRow = s => `<div class="rt-line"><span class="pc-h"><b>${esc(s.name)}</b>${s.open ? `<span class="mut rf-sm">${s.open} ${s.open === 1 ? "תעודה מחכה לחשבונית" : "תעודות מחכות לחשבונית"}</span>` : ""}</span>
        ${(s.senders || []).length ? (s.senders || []).map(a => `<span class="rf-sm"><span class="num">${esc(a)}</span> <button class="btn ghost" type="button" data-del="${esc(a)}">לא הכתובת הזו</button></span>`).join("")
          : `<span class="mut rf-sm">הכתובת עוד לא ידועה – מחפש במייל לפי ${(s.taxes || []).length ? `ח.פ <span class="num">${esc(s.taxes.join(", "))}</span> ו` : ""}השם</span>`}
        ${s.invoices ? `<span class="mut rf-sm">${s.invoices} ${s.invoices === 1 ? "חשבונית נקלטה" : "חשבוניות נקלטו"} מהמייל · אחרונה ${esc(when(s.last_invoice))}</span>` : ""}</div>`;
    el.innerHTML = `<p class="mut rf-sm" style="margin:0">${st.connected ? `מחובר · בדיקה כל יום ב-<span class="num">${hh(st.hour)}</span>${st.last_seen ? ` · נבדק לאחרונה ${esc(when(st.last_seen))}` : " · עוד לא נבדק"}`
        : "עוד לא מחובר. פעם ביום, בשעה שתבחרו, ייבדק המייל של העסק – רק מהספקים שמוסרים תעודה בלי מחירים – והחשבוניות ייקלטו, ייקשרו לתעודות והמחירים יופיעו במסך הזה."}</p>
      <h4 class="rf-sm" style="margin:10px 0 4px">ספקים שמוסרים תעודה בלי מחירים <span class="mut">(נוספים לבד)</span></h4>
      <div class="mob-list">${sups.map(supRow).join("") || `<div class="empty">אין כרגע ספק שמסר תעודה בלי מחירים</div>`}</div>
      ${msgs.length ? `<h4 class="rf-sm" style="margin:10px 0 4px">מה הגיע</h4><div class="mob-list">${msgs.map(row).join("")}</div>` : ""}
      <h4 class="rf-sm" style="margin:10px 0 4px">חיבור המייל</h4>
      <div class="rt-line" style="gap:6px"><label class="rf-sm">שעת הבדיקה היומית <select id="mlhr">${Array.from({length: 24}, (_, h) => `<option value="${h}"${h === (st.hour ?? 7) ? " selected" : ""}>${hh(h)}</option>`).join("")}</select></label>
        <button class="btn ${st.connected ? "ghost" : ""}" type="button" id="mlk">${st.connected ? "חיבור מחדש (מפתח חדש / שעה אחרת)" : "לחבר את המייל"}</button></div><div id="mlh"></div>`;
    el.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
      if (!confirm(`להפסיק לקלוט מ-${b.dataset.del}? הספק יחזור לחיפוש במייל.`)) return;
      try { await rpc("receiving_mail_sender", {p_store: STORE.id, p_sender: b.dataset.del, p_supplier: null}); mailBox(el); } catch (e) { fail(e); } });
    $("#mlk").onclick = async () => {
      if (st.connected && !confirm("מפתח חדש מנתק את הסקריפט הקיים – צריך להדביק אותו מחדש בג'ימייל. להמשיך?")) return;
      const hour = +$("#mlhr").value;
      let k; try { k = await rpc("receiving_mail_key", {p_store: STORE.id, p_hour: hour}); } catch (e) { fail(e); return; }
      const code = mailScript(k, hour);
      $("#mlh").innerHTML = `<ol class="rf-sm" style="padding-inline-start:18px;margin:8px 0">
          <li>להיכנס במחשב לג'ימייל של העסק (אליו הספקים שולחים חשבוניות).</li>
          <li>לפתוח <b>script.google.com</b> ← "פרויקט חדש".</li>
          <li>למחוק את מה שכתוב שם ולהדביק את הקוד (כפתור "העתקה" למטה).</li>
          <li>לשמור, לבחור למעלה את הפונקציה <b>setup</b> וללחוץ "הפעלה".</li>
          <li>גוגל יבקש לאשר גישה לג'ימייל: "בדיקת הרשאות" ← החשבון ← "מתקדם" ← "מעבר אל…" ← "אישור".</li>
        </ol>
        <p class="mut rf-sm" style="margin:0">הבדיקה הראשונה רצה מיד (30 הימים האחרונים), ואחר כך כל יום ב-${hh(hour)}. נבדקים רק מיילים של הספקים שברשימה למעלה – הרשימה מתעדכנת לבד, בלי לגעת בסקריפט. המפתח מוצג רק עכשיו.</p>
        <textarea readonly rows="6" style="width:100%;direction:ltr;font-family:var(--mono,monospace);font-size:11px">${esc(code)}</textarea>
        <button class="btn" type="button" id="mlc">העתקה</button>`;
      $("#mlc").onclick = async () => { try { await navigator.clipboard.writeText(code); toast("הועתק"); } catch (e) { const ta = $("#mlh textarea"); ta.select(); document.execCommand("copy"); toast("הועתק"); } };
    };
  }
  function mailScript(k, hour) {
    const url = (typeof CFG !== "undefined" && CFG.url ? CFG.url : "") + "/functions/v1/receipt-parse";
    return `// שולחן עגול – חשבוניות מהמייל. רץ בחשבון הג'ימייל של העסק, פעם ביום. להפעלה: לבחור setup וללחוץ "הפעלה".
const SA_URL = ${JSON.stringify(url)};
const SA_KEY = ${JSON.stringify(k)};
const SA_HOUR = ${hour};
const SA_LABEL = "שולחן עגול";

function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("dailyInvoices").timeBased().atHour(SA_HOUR).everyDays(1).inTimezone("Asia/Jerusalem").create();
  dailyInvoices();
}

function saPost(body) {
  var r = UrlFetchApp.fetch(SA_URL, { method: "post", contentType: "application/json", headers: { "x-mail-key": SA_KEY },
    payload: JSON.stringify(body), muteHttpExceptions: true });
  var c = r.getResponseCode();
  if (c === 401 || c === 403) throw new Error("המפתח לא תקין – להעתיק את הסקריפט מחדש מהמסך");
  if (c >= 300) { console.warn(c + " " + r.getContentText().slice(0, 300)); return null; }
  return JSON.parse(r.getContentText());
}

// הקבצים שאפשר לקרוא במייל (PDF / תמונה, עד 5MB, עד 6)
function saFiles(m) {
  return m.getAttachments({ includeInlineImages: false }).map(function (a) {
    var t = /\\.pdf$/i.test(a.getName()) ? "application/pdf" : String(a.getContentType()).toLowerCase();
    return { a: a, t: t };
  }).filter(function (x) { return /^(application\\/pdf|image\\/(jpeg|png|webp))$/.test(x.t) && x.a.getSize() < 5 * 1024 * 1024; }).slice(0, 6);
}

function saSend(m, forSupplier) {
  var fs = saFiles(m);
  if (!fs.length) return true;
  var body = { mode: "mail", step: "files", message_id: m.getId(), from: m.getFrom(), subject: m.getSubject(), date: m.getDate().toISOString(),
    attachments: fs.map(function (x, j) { return { i: j, name: x.a.getName(), mime: x.t, data: Utilities.base64Encode(x.a.getBytes()) }; }) };
  if (forSupplier) body.for_supplier = forSupplier;
  return !!saPost(body);
}

// פעם ביום: הרשימה באה מהמערכת – ספקים שמסרו תעודה בלי מחירים.
//  כתובת ידועה → כל מייל ממנה עם קובץ. כתובת לא ידועה → חיפוש הח.פ / השם של הספק (עד 3 מיילים) – חשבונית שלו מלמדת את הכתובת.
function dailyInvoices() {
  var cfg = saPost({ mode: "mail", step: "config" });
  if (!cfg) return;
  var label = GmailApp.getUserLabelByName(SA_LABEL) || GmailApp.createLabel(SA_LABEL);
  var t0 = Date.now(), late = function () { return Date.now() - t0 > 4.5 * 60 * 1000; };   // השאר – מחר
  if (cfg.senders && cfg.senders.length) {
    // בלי לסנן לפי התווית: חשבונית חדשה יכולה להגיע בתוך שרשור ישן. קובץ שכבר נקרא – השרת מדלג עליו בלי לקרוא שוב.
    var threads = GmailApp.search("from:(" + cfg.senders.join(" OR ") + ") has:attachment newer_than:" + cfg.days + "d", 0, 50);
    for (var i = 0; i < threads.length && !late(); i++) {
      var ok = true;
      threads[i].getMessages().forEach(function (m) {
        var from = String(m.getFrom()).toLowerCase();
        if (cfg.senders.some(function (s) { return from.indexOf(s) >= 0; }) && !saSend(m, null)) ok = false;
      });
      if (ok) threads[i].addLabel(label);
    }
  }
  (cfg.find || []).forEach(function (f) {
    if (late() || !f.max || !f.terms || !f.terms.length) return;
    var q = "has:attachment newer_than:" + (cfg.find_days || 30) + "d -in:sent (" + f.terms.map(function (x) { return '"' + x + '"'; }).join(" OR ") + ")";
    var sent = 0;
    GmailApp.search(q, 0, 10).forEach(function (th) {
      th.getMessages().reverse().forEach(function (m) {   // החדש קודם
        if (sent >= f.max || late() || !saFiles(m).length) return;
        saSend(m, f.supplier_id); sent++;
      });
    });
  });
}
`;
  }
  function recentLinks(redo) {
    rpc("receiving_recent_links", {p_store_id: STORE.id}).then(rec => {
      const el = $("#lkr"); if (!el) return;
      el.innerHTML = (rec || []).map(k => `<div class="mcard"><span class="pc-h"><b>${esc(k.name || k.code || "")}</b><span class="mut num">${esc(when(k.at))}</span></span>
        <span class="mut">${esc(supName(k.supplier_id))} · ${esc(k.by || "")}</span>
        <span>← <b>${esc(k.now_raw || k.raw || "")}</b>${k.status === "fixed" ? ` <span class="mut">(תוקן, במקום "${esc(k.raw)}")</span>` : k.status === "pending" ? ` <span class="mut">(ממתין לקליטת הקבלה)</span>` : ""}</span>
        ${k.item && k.status !== "pending" ? `<button class="btn ghost" type="button" data-fix="${k.item}" data-nm="${esc(k.name || "")}">תיקון</button>` : ""}</div>`).join("")
        || `<div class="empty">אין קישורים של עובדים</div>`;
      $$("#lkr [data-fix]").forEach(b => b.onclick = () => {
        const item = b.dataset.fix;
        openSheet(`<b>חומר הגלם הנכון ל"${esc(b.dataset.nm)}"</b><span class="mut rf-sm">הכמות שכבר נכנסה למלאי עוברת אליו</span>
          <input type="search" id="rsq" placeholder="חיפוש – שם או קוד" autocomplete="off" aria-label="חיפוש חומר גלם"><div class="mob-list" id="rsl"></div>
          <button class="btn ghost" type="button" id="rsx">סגירה</button>`);
        const list = () => { $("#rsl").innerHTML = !$("#rsq").value.trim() ? `<p class="mut rf-sm" style="margin:0">מקלידים כמה אותיות – והרשימה מסתננת</p>` : RCV.rawSearch($("#rsq").value, D.raw).slice(0, 40).map(r => `<button class="mcard" type="button" data-rs="${r.id}"><b>${esc(r.name)}</b></button>`).join("") || `<div class="empty">לא נמצא</div>`;
          $$("#rsl [data-rs]").forEach(x => x.onclick = async () => {
            try { const res = await rpc("receiving_relink", {p_item: item, p_raw: x.dataset.rs}); closeSheet(); toast(`תוקן${res.lines ? ` – ${res.lines} שורות עברו` : ""}`); redo(); } catch (e) { fail(e); }
          }); };
        $("#rsq").oninput = list; list(); $("#rsx").onclick = () => closeSheet();
      });
    }, () => { const el = $("#lkr"); if (el) el.innerHTML = ""; });
  }
  async function editItem(id, done) {
    const i = itemOf(id);
    openSheet(`<h2>${esc(i.doc_name)}</h2><p class="mut num" style="margin:0">${esc(supName(i.supplier_id))}${i.code ? " · מק\"ט " + esc(i.code) : ""}${i.barcode ? " · " + esc(i.barcode) : ""}</p>
      <h3>חומר הגלם</h3><div id="eis" class="mob-list"><div class="empty">מחפש הצעות…</div></div>
      ${(() => { const cur = i.raw_material_id && D.raw.find(r => r.id === i.raw_material_id); return cur ? `<p class="rf-sm" style="margin:0">היום: <b>${esc(cur.name)}</b></p>` : ""; })()}
      <input type="hidden" id="eir" value="${esc(i.raw_material_id || "")}">
      <input type="search" id="eiq" placeholder="חיפוש חומר גלם – שם או קוד" autocomplete="off" aria-label="חיפוש חומר גלם">
      <div id="eil" class="mob-list"></div>
      <button class="btn ghost" type="button" id="einew">+ חומר גלם חדש בשם הזה</button>
      <form id="ei" class="rcv-form"><div class="rcv-2"><label>מק"ט<input id="eic" value="${esc(i.code || "")}" class="num"></label><label>ברקוד<input id="eib" value="${esc(i.barcode || "")}" class="num" inputmode="numeric"></label></div>
        <div class="rcv-2"><label>ארץ<input id="eico" value="${esc(i.country || "")}"></label><label>בית מטבחיים / יצרן<input id="eish" value="${esc(i.slaughterhouse || "")}"></label></div>
        <label>כשרות<input id="eik" value="${esc(i.kosher || "")}"></label>
        <label class="rcv-chk"><input type="checkbox" id="eia" ${i.active ? "checked" : ""}> פעיל</label>
        <button class="btn amber mob-big" type="submit">שמירה</button></form>`);
    // 0134t (אפי 16/12): במקום רשימה נפתחת ארוכה – שורת חיפוש, והרשימה מסתננת תוך כדי הקלדה (חיפוש גמיש כמו בשאר המערכת)
    const eiList = () => { const q = $("#eiq").value.trim(), el = $("#eil"); if (!el) return;
      if (!q) { el.innerHTML = `<p class="mut rf-sm" style="margin:0">מקלידים כמה אותיות – והרשימה מסתננת</p>`; return; }
      const hits = RCV.rawSearch(q, D.raw).slice(0, 30);
      el.innerHTML = hits.map(r => `<button class="mcard" type="button" data-er="${r.id}"><b>${esc(r.name)}</b><span class="mut">${r.code != null ? `<span class="num">${esc(r.code)}</span> · ` : ""}${esc(RCV.CATS[r.category] || "")}</span></button>`).join("")
        || `<div class="empty">לא נמצא – אפשר "+ חומר גלם חדש בשם הזה"</div>`;
      $$("#eil [data-er]").forEach(b => b.onclick = () => { b.disabled = true; upsert("supplier_items", i.id, {raw_material_id: b.dataset.er}, done); }); };
    $("#eiq").oninput = eiList; eiList();
    $("#einew").onclick = () => editRaw(null, async () => { await load(true); const r = D.raw.find(x => x.name === i.doc_name); if (r) await upsert("supplier_items", i.id, {raw_material_id: r.id}, done); else done(); }, {name: i.doc_name});
    $("#ei").onsubmit = e => { e.preventDefault(); upsert("supplier_items", i.id, {raw_material_id: $("#eir").value || null, code: $("#eic").value.trim() || null, barcode: $("#eib").value.replace(/\D/g, "") || null,
      country: $("#eico").value || null, slaughterhouse: $("#eish").value || null, kosher: $("#eik").value || null, active: $("#eia").checked}, done); };
    try {
      const sug = await rpc("receiving_suggest_raw_material", {p_supplier_item_id: i.id});
      $("#eis").innerHTML = (sug || []).map(s => `<button class="mcard" type="button" data-r="${s.id}"><b>${esc(s.name)}</b><span class="mut">${RCV.CATS[s.category]}${s.score >= 100 ? " · אותו קוד אצל ספק אחר" : ""}</span></button>`).join("")
        || `<p class="mut">אין הצעה – לבחור מהרשימה או ליצור חדש</p>`;
      $$("#eis [data-r]").forEach(b => b.onclick = () => upsert("supplier_items", i.id, {raw_material_id: b.dataset.r}, done));
    } catch (e) { $("#eis").innerHTML = ""; }
  }

  const ICONS = {
    doc: `<svg viewBox="0 0 64 64" class="ico" aria-hidden="true"><path d="M16 6h24l10 10v42H16z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M40 6v10h10M23 28h18M23 36h18M23 44h11" stroke="currentColor" stroke-width="3" fill="none"/><path d="M38 48l5 5 9-11" stroke="var(--amber)" stroke-width="3.5" fill="none" stroke-linecap="round"/></svg>`,
    scan: `<svg viewBox="0 0 64 64" class="ico" aria-hidden="true"><path d="M8 18V8h10M46 8h10v10M56 46v10H46M18 56H8V46" fill="none" stroke="currentColor" stroke-width="3"/><path d="M18 20v24M24 20v24M30 20v24M38 20v24M44 20v24" stroke="currentColor" stroke-width="3"/><path d="M12 32h40" stroke="var(--amber)" stroke-width="3"/></svg>`,
    camera: `<svg viewBox="0 0 64 64" class="ico" aria-hidden="true"><path d="M8 20h12l4-6h16l4 6h12v32H8z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><circle cx="32" cy="35" r="10" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="32" cy="35" r="3" fill="var(--amber)"/></svg>`,
  };

  window.addEventListener("hashchange", () => { if (!location.hash.startsWith("#receiving")) { if (typeof camStop === "function") camStop(); } });
  registerModule({key: "receiving", title: "קבלת סחורה", desc: "צילום תעודה ופענוח מיד, סריקת קרטונים, בדיקת סוף יום וספריית מדבקות ספקים משותפת.", view});
})();
