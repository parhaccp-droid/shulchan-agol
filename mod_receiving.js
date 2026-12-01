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
    if (!/^729\d{15}$/.test(d)) return null;
    return {ean: d.slice(0, 13), kg: +d.slice(13) / 100};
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
    return out.item ? out : null;
  }

  /* לומד מבנה מברקוד + מה שהמנהל אישר (קוד הפריט, משקל, תאריך ייצור/תוקף) – כמו learnRule_ באפליקציה */
  function learnRule(raw, codes, kg, produced, expires) {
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
      const cents = String(Math.round(+kg * 100));
      for (const L of [5, 4, 6]) { const t = cents.padStart(L, "0").slice(-L), i = find(t, true); if (i >= 0) { rule.kgPos = i; rule.kgLen = L; rule.kgDec = 2; taken.push([i, L]); break; } }
    }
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
      else { j = find(doy + y); if (j >= 0) { rule.dayPos = j; rule.yearPos = j + 3; taken.push([j, 4]); } }
    }
    return rule;
  }

  /* ---------- זיהוי קרטון ----------
     items: [{id, supplier_id, code, barcode, label_rule, doc_name}], libs: [{rule, supplier_name}] (ספרייה משותפת – רק עזרה)
     מחזיר {how, item?, parsed, candidates?}. how: gs1 / ean729 / rule / barcode / unknown */
  function matchCarton(raw, items, libs, today) {
    const d = digits(raw), list = items || [];
    const byBarcode = code => list.filter(i => i.barcode && (i.barcode === code || i.barcode.replace(/^0+/, "") === code.replace(/^0+/, "")));
    const g = parseGs1(raw);
    if (g && g.gtin) {
      const hit = byBarcode(g.gtin);
      return {how: "gs1", item: hit.length === 1 ? hit[0] : null, candidates: hit, parsed: {kg: g.kg, lot: g.lot, expires: g.expires, produced: g.produced, code: g.gtin}};
    }
    const e = parse729(raw);
    if (e) {
      const hit = byBarcode(e.ean);
      return {how: "ean729", item: hit.length === 1 ? hit[0] : null, candidates: hit, parsed: {kg: e.kg, code: e.ean}};
    }
    for (const it of list) {
      if (!it.label_rule || it.label_rule.kind === "gs1") continue;
      const p = applyRule(raw, it.label_rule, today);
      if (p && it.code && String(it.code).replace(/\D/g, "").endsWith(p.item)) return {how: "rule", item: it, parsed: {kg: p.kg, lot: p.lot, expires: p.expires, produced: p.produced, code: p.item}};
    }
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
      lot: s(l.lot), expires_on: dateISO(l.expires_on) || "", produced_on: dateISO(l.produced_on) || "", notes: s(l.notes),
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
  function matchSupplier(parsed, suppliers) {
    const n = (parsed.supplier_name || "").replace(/["'״׳.\s]/g, ""), tax = parsed.supplier_tax_id;
    if (!n && !tax) return null;
    return (suppliers || []).find(x => tax && x.tax_id && x.tax_id.replace(/\D/g, "") === tax)
      || (suppliers || []).find(x => x.name.replace(/["'״׳.\s]/g, "") === n)
      || (n.length >= 3 ? (suppliers || []).find(x => { const m = x.name.replace(/["'״׳.\s]/g, ""); return m.length >= 3 && (m.includes(n) || n.includes(m)); }) : null)
      || null;
  }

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

  /* כמה דברים פתוחים בבדיקת סוף יום */
  function openCount(c) {
    if (!c) return 0;
    return (c.cartons_no_doc || []).length + (c.drafts || []).length + (c.no_invoice || []).length + (+c.pending_labels || 0);
  }

  const CATS = {raw: "חומר גלם", resale: "למכירה כמו שהוא", packaging: "אריזה", cleaning: "ניקוי וחיטוי", consumable: "ציוד מתכלה"};
  return {clean, digits, yymmdd, ddmmyy, julian, dateISO, num, parseGs1, parse729, applyRule, learnRule, matchCarton,
          normalizeParsed, matchSupplier, totals, openCount, CATS};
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
      sb.from("suppliers").select("id,name,categories,tax_id,phone,mail_from,notes,active").order("name"),
      sb.from("raw_materials").select("id,name,category,unit,storage,sold_direct,pos_plu,notes,active").order("name"),
      sb.from("supplier_items").select("id,supplier_id,raw_material_id,code,barcode,doc_name,country,slaughterhouse,kosher,label_rule,label_status,active").order("doc_name"),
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
    if (!D.me.can) { V().innerHTML = `<div class="mob rcv"><h2>קבלת סחורה</h2><p class="mob-note">אין לך הרשאה לקבלת סחורה. הבעלים יכול להוסיף אותה במסך ההרשאות.</p></div>`; return; }
    const box = $(".rcv");
    const go = {"": home, new: newDoc, form: () => docForm(box, null), carton: () => carton(box, id), nolabel: () => noLabel(box, id), doc: () => docView(box, id),
      check: () => dayCheck(box), admin: () => admin(box, id || "sup"), labels: () => labels(box)}[sub || ""];
    if (!go) return home(box);
    return go(box);
  }

  /* ---------- בית ---------- */
  async function home(box) {
    box = box || $(".rcv");
    const [{data: docs}, chk] = await Promise.all([
      sb.from("receipts").select("id,supplier_id,doc_type,doc_no,status,source,received_at,matched_invoice_id,goods,receipt_lines(count)")
        .eq("store_id", STORE.id).gte("received_at", today0()).order("received_at", {ascending: false}),
      rpc("receiving_day_check", {p_store_id: STORE.id}).catch(() => null)]);
    const open = RCV.openCount(chk);
    const unl = (D.items || []).filter(i => i.active && !i.raw_material_id).length;
    box.innerHTML = `<h2>קבלת סחורה</h2>
      <div class="cubes">
        <a class="cube" href="#receiving:new">${ICONS.doc}<b>קליטה חדשה</b><span>צילום תעודה, בחירה מהרשימה או הקלדה</span></a>
        <a class="cube" href="#receiving:carton">${ICONS.scan}<b>סריקת קרטון</b><span>ברקוד הקרטון – משקל, תוקף ומנה</span></a>
      </div>
      <div class="rcv-row2">
        <a class="btn ghost mob-big" href="#receiving:nolabel">קרטון בלי מדבקה</a>
        <a class="btn ${open ? "amber" : "ghost"} mob-big" href="#receiving:check">בדיקת סוף יום${open ? ` <span class="num">(${open})</span>` : ""}</a>
      </div>
      ${D.me.admin ? `<div class="rcv-row2">
        <a class="btn ghost" href="#receiving:labels">מדבקות לאישור${chk && chk.pending_labels ? ` <span class="num">(${chk.pending_labels})</span>` : ""}</a>
        <a class="btn ghost" href="#receiving:admin">ספקים וחומרי גלם${unl ? ` <span class="num">(${unl} לקישור)</span>` : ""}</a></div>` : ""}
      <h3>היום</h3>
      <div class="mob-list">${(docs || []).map(docRow).join("") || `<div class="empty">עוד לא נקלטה סחורה היום</div>`}</div>`;
  }
  function docRow(r) {
    const n = (r.receipt_lines && r.receipt_lines[0] && r.receipt_lines[0].count) || 0;
    const kind = r.doc_no == null ? "קרטונים בלי תעודה" : (r.doc_type === "invoice" ? "חשבונית " : "תעודה ") + r.doc_no;
    const st = r.status === "draft" ? `<span class="tag warn">טיוטה – לא נקלטה</span>`
      : r.doc_no == null ? `<span class="tag warn">חסרה תעודה</span>`
      : r.doc_type === "delivery" && !r.matched_invoice_id ? `<span class="tag">ממתינה לחשבונית</span>`
      : r.doc_type === "delivery" ? `<span class="tag ok">הותאמה חשבונית</span>` : r.goods ? "" : `<span class="tag">מחירים לתעודה</span>`;
    return `<a class="mcard rcv-doc" href="#receiving:doc~${r.id}"><span class="pc-h"><b>${esc(supName(r.supplier_id))}</b><span class="num">${when(r.received_at)}</span></span>
      <span>${esc(kind)} · <span class="num">${n}</span> שורות</span>${st}</a>`;
  }

  /* ---------- קליטה חדשה: שלוש דרכים ---------- */
  function newDoc(box) {
    box.innerHTML = `${back()}<h2>קליטה חדשה</h2>
      <label class="cube rcv-photo">${ICONS.camera}<b>צילום תעודה</b><span>המערכת קוראת את התעודה – בודקים ומאשרים</span>
        <input type="file" accept="image/*,application/pdf" capture="environment" id="rph" hidden></label>
      <label class="link rcv-pages">תעודה של כמה עמודים? לבחור את הצילומים מהגלריה
        <input type="file" accept="image/*,application/pdf" multiple id="rpm" hidden></label>
      <div class="rcv-row2"><button class="btn ghost mob-big" id="rlist" type="button">בחירה מהרשימה</button>
        <button class="btn ghost mob-big" id="rman" type="button">הקלדה</button></div>
      <p class="cloud-wait">הצילום נשלח לפענוח ולא נשמר. אם אין פענוח – ממשיכים בהקלדה.</p>`;
    $("#rman").onclick = () => docForm(box, {source: "manual"});
    $("#rlist").onclick = () => pickSupplier(box, sid => docForm(box, {source: "manual", supplier_id: sid, fromList: true}));
    $("#rph").onchange = $("#rpm").onchange = async e => {
      const fs = [...(e.target.files || [])].slice(0, 5); if (!fs.length) return;
      if (e.target.files.length > 5) toast("נקראים 5 העמודים הראשונים");
      box.innerHTML = `${back()}<h2>קליטה חדשה</h2><div class="empty">קורא את התעודה${fs.length > 1 ? ` (<span class="num">${fs.length}</span> עמודים)` : ""}… זה לוקח כחצי דקה</div>`;
      let model = {source: "photo"};
      try {
        const images = await Promise.all(fs.map(async f => f.type === "application/pdf"
          ? {data: await fileB64(f), media_type: "application/pdf"} : {data: await shrink(f), media_type: "image/jpeg"}));
        let {data, error} = await sb.functions.invoke("receipt-parse", {body: {store_id: STORE.id, images}});
        if (error && !data && error.context && typeof error.context.json === "function") data = await error.context.json().catch(() => null);  // 4xx/5xx – ההודעה מהשרת
        if (!data || !data.ok) { toast((data && data.message) || "הפענוח לא זמין כרגע – ממשיכים בהקלדה"); model.source = "manual"; }
        else {
          const p = RCV.normalizeParsed(data.doc), s = RCV.matchSupplier(p, D.sup);
          Object.assign(model, p, {supplier_id: s ? s.id : null, parsed: true});
          if (p.unreadable) toast("לא קריא: " + p.unreadable);
        }
      } catch (err) { toast("הפענוח נכשל – ממשיכים בהקלדה"); model.source = "manual"; }
      docForm(box, model);
    };
  }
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
          <span class="mut">${rm ? esc(rm.name) : `<span class="tag warn">לא מקושר לחומר גלם</span>`}${l.price_per_kg != null ? ` · <span class="num">${shekel(l.price_per_kg)}</span> לק"ג` : l.unit_price != null ? ` · <span class="num">${shekel(l.unit_price)}</span> ליח'` : ""}</span>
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

  /* ---------- קרטון בלי מדבקה: ספק + מוצר + משקל מוערך, בלי צילום ---------- */
  function noLabel(box, receiptId) {
    pickSupplier(box, sid => {
      if (!sid) return toast("לבחור ספק מהרשימה (ספק חדש – דרך קליטה חדשה)");
      const items = D.items.filter(i => i.supplier_id === sid && i.active);
      box.innerHTML = `${back()}<h2>קרטון בלי מדבקה</h2><p class="mut" style="margin:0">${esc(supName(sid))}</p><div id="nl"></div>`;
      pickItem($("#nl"), items, it => {
        $("#nl").innerHTML = `<form class="pcard" id="nf"><b class="pc-n">${esc(it.doc_name)}</b>
          <label>משקל מוערך (ק"ג)<input id="nkg" inputmode="decimal" class="num" required></label>
          <label>יחידות / קרטונים<input id="nun" inputmode="decimal" class="num" value="1"></label>
          <label>הערה<input id="nnote" placeholder="למשל: המדבקה נקרעה"></label>
          <button class="btn amber mob-big" type="submit">קליטה</button></form>`;
        $("#nf").onsubmit = async e => {
          e.preventDefault();
          try {
            await rpc("receiving_add_carton", {p_store_id: STORE.id, p: {receipt_id: receiptId || null, supplier_id: sid, supplier_item_id: it.id,
              qty_kg: $("#nkg").value, units: $("#nun").value, estimated: true, notes: $("#nnote").value}});
            toast("נקלט (משקל מוערך)"); location.hash = "#receiving";
          } catch (e2) { fail(e2); }
        };
      });
    }, "קרטון בלי מדבקה – מאיזה ספק?");
  }

  /* ---------- בדיקת סוף יום ---------- */
  async function dayCheck(box) {
    const c = await rpc("receiving_day_check", {p_store_id: STORE.id});
    const sec = (title, rows, empty) => `<h3>${title}</h3><div class="mob-list">${rows.join("") || `<p class="ok-msg">${empty}</p>`}</div>`;
    const a = (id, b, s) => `<a class="mcard" href="#receiving:doc~${id}"><b>${b}</b><span class="mut">${s}</span></a>`;
    box.innerHTML = `${back()}<h2>בדיקת סוף יום</h2><p class="mut" style="margin:0">מה עוד לא נסגר – <span class="num">${esc(String(c.day).split("-").reverse().join("/"))}</span></p>
      ${sec("קרטונים בלי תעודה", c.cartons_no_doc.map(x => a(x.receipt_id, esc(x.supplier), `<span class="num">${x.cartons}</span> קרטונים · ${kg(x.kg)} – לקלוט את התעודה כשתגיע`)), "אין")}
      ${sec("תעודה שצולמה ולא נקלטה", c.drafts.map(x => a(x.receipt_id, esc(x.supplier), `${x.doc_type === "invoice" ? "חשבונית" : "תעודה"} <span class="num">${esc(x.doc_no || "")}</span> · ${when(x.at)}`)), "אין")}
      ${sec("תעודות משלוח שעוד לא קיבלו חשבונית", c.no_invoice.map(x => a(x.receipt_id, esc(x.supplier), `תעודה <span class="num">${esc(x.doc_no)}</span> · לפני <span class="num">${x.days}</span> ימים`)), "הכול הותאם")}
      <h3>עוד</h3><div class="mob-list">
        ${c.pending_labels ? `<a class="mcard" href="#receiving:labels"><b>מדבקות שממתינות לאישור: <span class="num">${c.pending_labels}</span></b></a>` : ""}
        ${c.unlinked_items ? `<a class="mcard" href="#receiving:admin~items"><b>פריטי ספק בלי חומר גלם: <span class="num">${c.unlinked_items}</span></b><span class="mut">בלי קישור הם לא נכנסים למלאי ולעלויות</span></a>` : ""}
        ${c.not_in_stock ? `<div class="mcard"><b>שורות שעוד לא נכנסו למלאי: <span class="num">${c.not_in_stock}</span></b>${D.me.admin ? `<button class="btn ghost" id="sync" type="button">לנסות שוב</button>` : ""}</div>` : ""}
        ${!c.pending_labels && !c.unlinked_items && !c.not_in_stock ? `<p class="ok-msg">אין</p>` : ""}</div>`;
    const s = $("#sync");
    if (s) s.onclick = async () => { try { const r = await rpc("receiving_sync_stock_moves", {p_store_id: STORE.id}); toast(`נכנסו ${r.moved} · נשארו ${r.left}`); dayCheck(box); } catch (e) { fail(e); } };
  }

  /* ---------- מדבקות לאישור (מנהל מחסן / מנהל) ---------- */
  async function labels(box) {
    if (!D.me.admin) { box.innerHTML = `${back()}<p class="mob-note">אישור מדבקות – למנהל המחסן ולמנהל.</p>`; return; }
    const {data: ls} = await sb.from("receipt_lines").select("id,receipt_id,qty_kg,lot,expires_on,produced_on,carton_barcode,label_parse,notes,created_at,receipts(supplier_id,store_id)")
      .eq("label_pending", true).order("created_at");
    const rows = (ls || []).filter(l => l.receipts && l.receipts.store_id === STORE.id);
    box.innerHTML = `${back()}<h2>מדבקות לאישור</h2>
      <div class="mob-list">${rows.map(l => { const lp = l.label_parse || {};
        return `<button class="mcard" type="button" data-l="${l.id}"><span class="pc-h"><b>${esc(supName(l.receipts.supplier_id))}</b><span class="num">${when(l.created_at)}</span></span>
          <span class="num mut">${esc(l.carton_barcode || lp.raw || "")}</span>${parsedLine(lp.parsed)}${l.notes ? `<span class="pc-s">${esc(l.notes)}</span>` : ""}</button>`; }).join("")
        || `<p class="ok-msg">אין מדבקות שממתינות</p>`}</div>`;
    $$("[data-l]").forEach(b => b.onclick = () => labelOne(box, rows.find(x => x.id === b.dataset.l)));
  }
  function labelOne(box, l) {
    const lp = l.label_parse || {}, p = lp.parsed || {}, raw = l.carton_barcode || lp.raw || "", sid = l.receipts.supplier_id;
    const items = D.items.filter(i => i.supplier_id === sid);
    box.innerHTML = `${back("labels", "מדבקות לאישור")}<h2>זיהוי מדבקה</h2>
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
    const tabs = [["sup", "ספקים"], ["raw", "חומרי גלם"], ["items", "פריטי ספק"]];
    box.innerHTML = `${back()}<h2>ספקים וחומרי גלם</h2>
      <div class="seg">${tabs.map(([k, t]) => `<button type="button" data-t="${k}" class="${k === tab ? "on" : ""}">${t}</button>`).join("")}</div>
      <div class="pc-top"><input type="search" id="aq" placeholder="חיפוש" autocomplete="off" aria-label="חיפוש"></div>
      <div id="al" class="mob-list"></div>`;
    $$(".rcv .seg button").forEach(b => b.onclick = () => { location.hash = "#receiving:admin~" + b.dataset.t; });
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
  function editSup(id, done) {
    const s = id ? D.sup.find(x => x.id === id) : {name: "", categories: [], active: true, mail_from: []};
    openSheet(`<h2>${id ? "ספק" : "ספק חדש"}</h2><form id="es" class="rcv-form">
      <label>שם<input id="esn" value="${esc(s.name)}" required></label>
      <span class="mut">מה הוא מביא</span>${catBoxes(s.categories, true)}
      <div class="rcv-2"><label>ח.פ / עוסק<input id="est" value="${esc(s.tax_id || "")}" inputmode="numeric" class="num"></label>
        <label>טלפון<input id="esp" value="${esc(s.phone || "")}" inputmode="tel" class="num" dir="ltr"></label></div>
      <label>מיילים שמהם מגיעות חשבוניות<input id="esm" value="${esc((s.mail_from || []).join(", "))}" dir="ltr" placeholder="invoices@supplier.co.il"></label>
      <label>הערות<textarea id="esx" rows="2">${esc(s.notes || "")}</textarea></label>
      <label class="rcv-chk"><input type="checkbox" id="esa" ${s.active ? "checked" : ""}> פעיל</label>
      <button class="btn amber mob-big" type="submit">שמירה</button></form>`);
    $("#es").onsubmit = e => { e.preventDefault(); upsert("suppliers", id, {name: $("#esn").value.trim(), categories: $$("#es [name=cat]:checked").map(x => x.value),
      tax_id: $("#est").value.trim() || null, phone: $("#esp").value.trim() || null, mail_from: $("#esm").value.split(/[,\s]+/).filter(Boolean), notes: $("#esx").value || null, active: $("#esa").checked}, done); };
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
  async function editItem(id, done) {
    const i = itemOf(id);
    openSheet(`<h2>${esc(i.doc_name)}</h2><p class="mut num" style="margin:0">${esc(supName(i.supplier_id))}${i.code ? " · מק\"ט " + esc(i.code) : ""}${i.barcode ? " · " + esc(i.barcode) : ""}</p>
      <h3>חומר הגלם</h3><div id="eis" class="mob-list"><div class="empty">מחפש הצעות…</div></div>
      <label>או לבחור מהרשימה<select id="eir"><option value="">—</option>${D.raw.filter(r => r.active).map(r => `<option value="${r.id}" ${r.id === i.raw_material_id ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select></label>
      <button class="btn ghost" type="button" id="einew">+ חומר גלם חדש בשם הזה</button>
      <form id="ei" class="rcv-form"><div class="rcv-2"><label>מק"ט<input id="eic" value="${esc(i.code || "")}" class="num"></label><label>ברקוד<input id="eib" value="${esc(i.barcode || "")}" class="num" inputmode="numeric"></label></div>
        <div class="rcv-2"><label>ארץ<input id="eico" value="${esc(i.country || "")}"></label><label>בית מטבחיים / יצרן<input id="eish" value="${esc(i.slaughterhouse || "")}"></label></div>
        <label>כשרות<input id="eik" value="${esc(i.kosher || "")}"></label>
        <label class="rcv-chk"><input type="checkbox" id="eia" ${i.active ? "checked" : ""}> פעיל</label>
        <button class="btn amber mob-big" type="submit">שמירה</button></form>`);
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
