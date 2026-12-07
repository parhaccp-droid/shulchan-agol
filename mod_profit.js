/* מודול רווחיות – שולחן עגול (ענן). בעלים בלבד (אפיון 8ב, 8י).
   החישובים הטהורים (PC) בראש הקובץ – נבדקים ב-node (cloud/tests/profit_calc.test.js).
   הנתונים: rpc profit_products / profit_batches / profit_recipes / profit_raw_costs, הטבלאות sales_days ו-profit_views
   (migration 0050). מוסכמות כמו באפליקציה: עלויות לפני מע"מ, מכירות כוללות מע"מ; אחוז רווח "מלמטה" = (נטו − עלות) ÷ עלות. */
"use strict";
(function (root) {
  /* ======================= חישובים טהורים ======================= */
  const PC = {};
  PC.DEF = {vat: 1.18, low_markup: 25, drop_pts: 10, compare_days: 30, cost_window_days: 90, waste_pts: 5,
    discount_min: 20, under_price_pct: 3, est_margin: 30, min_net: 50};
  PC.cfg = c => Object.assign({}, PC.DEF, c || {});
  PC.r = (v, d = 2) => v == null || !isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d;
  PC.num = v => { if (v == null || v === "") return null; const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[₪,\s]/g, "")); return isFinite(n) ? n : null; };
  PC.markup = (net, cost) => cost > 0 && net != null ? (net - cost) / cost * 100 : null;          // מלמטה
  PC.margin = (net, cost) => net > 0 && cost != null ? (net - cost) / net * 100 : null;          // מלמעלה
  PC.pct = (a, b) => b > 0 && a != null ? (a - b) / b * 100 : null;

  /* ---------- תאריכים (YYYY-MM-DD, בלי אזורי זמן) ---------- */
  PC.iso = d => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  PC.parse = s => { const [y, m, d] = String(s).split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  PC.addDays = (s, n) => { const d = PC.parse(s); d.setUTCDate(d.getUTCDate() + n); return PC.iso(d); };
  PC.daysBetween = (from, to) => { const out = []; for (let d = from; d <= to; d = PC.addDays(d, 1)) out.push(d); return out; };
  /* תקופה ותקופת השוואה: יום ← אותו יום בשבוע שעבר; שבוע ← 7 הימים שלפני; חודש ← אותם ימים בחודש הקודם */
  PC.period = (anchor, kind) => {
    let from = anchor, pFrom, pTo;
    if (kind === "week") { from = PC.addDays(anchor, -6); pFrom = PC.addDays(from, -7); pTo = PC.addDays(anchor, -7); }
    else if (kind === "month") {
      from = anchor.slice(0, 8) + "01";
      const a = PC.parse(anchor), pm = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() - 1, 1));
      const last = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), 0)).getUTCDate();
      pFrom = PC.iso(pm); pTo = PC.iso(new Date(Date.UTC(pm.getUTCFullYear(), pm.getUTCMonth(), Math.min(a.getUTCDate(), last))));
    } else { pFrom = pTo = PC.addDays(anchor, -7); }
    return {from, to: anchor, days: PC.daysBetween(from, anchor), prev: {from: pFrom, to: pTo, days: PC.daysBetween(pFrom, pTo)}};
  };

  /* ---------- מכירות מ-sales_days ---------- */
  /* הצילום האחרון של יום עד שעה (HH:MM). בלי שעה – סוף היום (הדוח האחרון). */
  PC.snapAt = (row, until) => {
    if (!row) return null;
    if (!until) return {total: PC.num(row.total), lines: row.lines, disc: PC.num(row.disc_total) || 0, groups: PC.groupMap(row.groups), time: row.last_time};
    const ks = Object.keys(row.snaps || {}).filter(k => k <= until).sort();
    if (!ks.length) return null;
    const s = row.snaps[ks[ks.length - 1]] || {};
    return {total: PC.num(s.total), lines: s.lines, disc: PC.num(s.disc) || 0, groups: s.groups || {}, time: ks[ks.length - 1]};
  };
  PC.groupMap = g => { const o = {}; (Array.isArray(g) ? g : []).forEach(x => { if (x && x.group != null) o[x.group] = PC.num(x.total) || 0; }); return o; };
  /* סיכום מכירות לרשימת ימים. items – המצב האחרון של כל יום (לא לפי שעה); partial = הקופה שלחה רק מובילים */
  PC.sales = (rows, days, until) => {
    const by = {}; (rows || []).forEach(r => { by[r.day] = r; });
    const out = {total: 0, disc: 0, lines: 0, days: days.length, withData: 0, groups: {}, items: {}, partial: false};
    days.forEach(d => {
      const s = PC.snapAt(by[d], until);
      if (!s || s.total == null) return;
      out.withData++; out.total += s.total; out.disc += s.disc || 0; out.lines += s.lines || 0;
      Object.entries(s.groups || {}).forEach(([g, v]) => { out.groups[g] = (out.groups[g] || 0) + (PC.num(v) || 0); });
      const r = by[d];
      if (!r.full_items) out.partial = true;
      Object.entries(r.items || {}).forEach(([k, it]) => {
        const o = out.items[k] || (out.items[k] = {key: k, plu: it.plu != null ? String(it.plu) : null, name: it.name, group: it.group, qty: 0, total: 0, discount: 0});
        o.qty += PC.num(it.qty) || 0; o.total += PC.num(it.total) || 0; o.discount += PC.num(it.discount) || 0;
      });
    });
    out.total = PC.r(out.total); out.disc = PC.r(out.disc);
    return out;
  };

  /* ---------- רווחיות לפי מוצר ---------- */
  /* items: מ-PC.sales; prods: שורות profit_products (plu → {cost, src, supplier, price...}) */
  PC.rows = (items, prods, cfg) => {
    cfg = PC.cfg(cfg);
    const pm = {}; (prods || []).forEach(p => { pm[String(p.plu)] = p; });
    return Object.values(items || {}).map(it => {
      const p = pm[it.plu || it.key] || null, net = it.total / cfg.vat, cost = p && p.cost != null ? PC.num(p.cost) : null;
      const costTotal = cost != null ? cost * it.qty : null;
      return {key: it.key, plu: it.plu, name: (p && p.name) || it.name, group: it.group || (p && p.group) || "", supplier: (p && p.supplier) || "",
        qty: PC.r(it.qty, 3), total: PC.r(it.total), discount: PC.r(it.discount), net: PC.r(net), cost, src: p ? p.src : null,
        costTotal: PC.r(costTotal), gp: costTotal != null ? PC.r(net - costTotal) : null, markup: PC.r(PC.markup(net, costTotal), 1),
        price: p ? PC.num(p.price) : null};
    });
  };
  /* סיכום: רווח ידוע (רק מה שיש לו עלות), כיסוי, והערכה כולל היתרה (est_margin% מלמעלה – כמו באפליקציה) */
  PC.sum = (rows, cfg) => {
    cfg = PC.cfg(cfg);
    let net = 0, cnet = 0, cost = 0, disc = 0;
    (rows || []).forEach(x => { net += x.net || 0; disc += x.discount || 0; if (x.costTotal != null) { cnet += x.net || 0; cost += x.costTotal; } });
    const un = Math.max(0, net - cnet), ec = cost + un * (1 - cfg.est_margin / 100);
    return {net: PC.r(net), cnet: PC.r(cnet), cost: PC.r(cost), gp: PC.r(cnet - cost), markup: PC.r(PC.markup(cnet, cost), 1),
      coverage: net > 0 ? Math.round(cnet / net * 100) : 0, disc: PC.r(disc),
      est: {gp: PC.r(net - ec), markup: PC.r(PC.markup(net, ec), 1)}};
  };
  /* חתך: product / group / supplier */
  PC.groupBy = (rows, dim, cfg) => {
    if (dim === "product" || !dim) return rows.slice();
    const f = dim === "supplier" ? (x => x.supplier || "בלי ספק") : (x => x.group || "בלי קבוצה"), m = {};
    rows.forEach(x => { (m[f(x)] = m[f(x)] || []).push(x); });
    return Object.entries(m).map(([k, list]) => { const s = PC.sum(list, cfg);
      return {key: k, name: k, n: list.length, qty: PC.r(list.reduce((a, x) => a + (x.qty || 0), 0), 2), total: PC.r(list.reduce((a, x) => a + (x.total || 0), 0)),
        net: s.net, costTotal: s.cnet ? s.cost : null, gp: s.cnet ? s.gp : null, markup: s.markup, coverage: s.coverage, discount: s.disc}; });
  };
  PC.sort = (rows, by) => {
    const k = by || "gp", v = x => x[k] == null ? -Infinity : x[k];
    return rows.slice().sort((a, b) => k === "markup" ? (v(a) === -Infinity ? 1 : v(b) === -Infinity ? -1 : v(a) - v(b)) : v(b) - v(a));
  };

  /* ---------- התראות זליגה (אותם כללים כמו ב-private.profit_scan) ---------- */
  PC.drops = (prods, cfg) => { cfg = PC.cfg(cfg);
    return (prods || []).filter(p => p.markup != null && (p.markup < 0 || (p.markup_prev != null &&
      (p.markup_prev - p.markup >= cfg.drop_pts || (p.markup < cfg.low_markup && p.markup_prev >= cfg.low_markup)))))
      .map(p => Object.assign({}, p, {fall: p.markup_prev != null ? PC.r(p.markup_prev - p.markup, 1) : null}))
      .sort((a, b) => (b.fall || 999) - (a.fall || 999)); };
  PC.low = (rows, cfg) => { cfg = PC.cfg(cfg);
    return rows.filter(x => x.markup != null && x.markup < cfg.low_markup && (x.net || 0) >= cfg.min_net).sort((a, b) => a.markup - b.markup); };
  PC.under = (items, prods, cfg) => { cfg = PC.cfg(cfg);
    const pm = {}; (prods || []).forEach(p => { pm[String(p.plu)] = p; });
    return Object.values(items || {}).map(it => {
      const p = pm[it.plu || it.key], price = p ? PC.num(p.price) : null, paid = it.qty > 0 ? it.total / it.qty : null;
      const kind = it.qty > 0 && it.discount >= cfg.discount_min ? "disc"
        : it.qty > 0 && !it.discount && price > 0 && paid < price * (1 - cfg.under_price_pct / 100) ? "under" : null;
      return kind && {key: it.key, name: (p && p.name) || it.name, qty: it.qty, discount: PC.r(it.discount), paid: PC.r(paid), price, kind,
        loss: PC.r(kind === "disc" ? it.discount : (price - paid) * it.qty)};
    }).filter(Boolean).sort((a, b) => b.loss - a.loss);
  };

  /* הנחות בקופה משני דוחות הקופה (0195, profit_pos_discounts): מה מתריע ומה רק בסיכום */
  PC.pos = (pos, cfg) => { cfg = PC.cfg(cfg);
    if (!pos || !pos.ok) return null;
    const min = pos.discount_min != null ? PC.num(pos.discount_min) : cfg.discount_min;
    const below = (pos.below_price || []).map(b => Object.assign({}, b, {loss: PC.r((PC.num(b.ref) - PC.num(b.price)) * PC.num(b.qty))}));
    return {day: pos.day, time: pos.price_time || pos.disc_time, synced: !!pos.synced, priceDisc: PC.num(pos.price_disc),
      kinds: (pos.kinds || []).map(k => Object.assign({}, k, {disc: PC.num(k.disc)})),
      manual: pos.synced ? (pos.manual || []).filter(m => PC.num(m.unexplained) >= min).sort((a, b) => b.unexplained - a.unexplained) : [],
      below: below.filter(b => !b.price_change).sort((a, b) => b.loss - a.loss),
      changes: below.filter(b => b.price_change)};
  };

  /* ---------- אצוות ---------- */
  PC.batch = (b, prods, cfg) => {
    cfg = PC.cfg(cfg);
    const pm = {}; (prods || []).forEach(p => { pm[String(p.plu)] = p; });
    const inKg = PC.num(b.in_kg), outKg = PC.num(b.out_kg), exp = PC.num(b.expected_kg), cost = PC.num(b.in_cost);
    let value = 0, valued = true;
    (b.outputs || []).forEach(o => { const p = pm[String(o.plu)], pn = p ? PC.num(p.price_net) : null; if (pn > 0) value += pn * PC.num(o.kg); else valued = false; });
    const yieldPct = inKg > 0 && outKg != null ? outKg / inKg * 100 : null, expPct = inKg > 0 && exp > 0 ? exp / inKg * 100 : null;
    return {id: b.batch_id, no: b.batch_no || b.batch_id, status: b.status, at: b.at, worker: b.worker || "", inKg, outKg, exp,
      cost: PC.r(cost), coverage: inKg > 0 && b.priced_kg != null ? Math.round(PC.num(b.priced_kg) / inKg * 100) : 0,
      yieldPct: PC.r(yieldPct, 1), expPct: PC.r(expPct, 1), gap: yieldPct != null && expPct != null ? PC.r(yieldPct - expPct, 1) : null,
      waste: exp > 0 && outKg != null && outKg / exp < 1 - cfg.waste_pts / 100,
      value: valued && value > 0 ? PC.r(value) : null, gp: valued && value > 0 && cost != null ? PC.r(value - cost) : null,
      markup: valued && value > 0 ? PC.r(PC.markup(value, cost), 1) : null, outputs: b.outputs || []};
  };
  /* ניצולת לפי עובד: תפוקה בפועל מול צפוי (רק אצוות עם צפוי) */
  PC.workers = batches => {
    const m = {};
    batches.forEach(b => { if (!b.worker || !(b.exp > 0) || b.outKg == null) return;
      const w = m[b.worker] || (m[b.worker] = {worker: b.worker, n: 0, inKg: 0, outKg: 0, exp: 0});
      w.n++; w.inKg += b.inKg || 0; w.outKg += b.outKg; w.exp += b.exp; });
    return Object.values(m).map(w => Object.assign(w, {ratio: PC.r(w.outKg / w.exp * 100, 1)})).sort((a, b) => a.ratio - b.ratio);
  };

  /* ---------- סימולציה ---------- */
  /* base: {price (₪ כולל מע"מ), cost (לפני מע"מ, ליחידה/ק"ג), qty}; ch: {price?, cost?, qtyPct?} */
  PC.simulate = (base, ch, cfg) => {
    cfg = PC.cfg(cfg); ch = ch || {};
    const calc = (price, cost, qty) => { const net = price / cfg.vat;
      return {price: PC.r(price), cost: PC.r(cost, 4), qty: PC.r(qty, 3), net: PC.r(net, 4), unitGp: PC.r(net - cost, 4),
        markup: PC.r(PC.markup(net, cost), 1), margin: PC.r(PC.margin(net, cost), 1), gp: PC.r((net - cost) * qty)}; };
    const b = calc(base.price, base.cost, base.qty || 0);
    const a = calc(ch.price != null ? ch.price : base.price, ch.cost != null ? ch.cost : base.cost, (base.qty || 0) * (1 + (ch.qtyPct || 0) / 100));
    return {before: b, after: a, delta: PC.r(a.gp - b.gp)};
  };
  /* המחיר בקופה (כולל מע"מ) שנדרש לרווח מלמטה של X% */
  PC.priceFor = (cost, markupPct, cfg) => cost > 0 ? PC.r(cost * (1 + markupPct / 100) * PC.cfg(cfg).vat) : null;
  /* עלות מתכון מהשורות (לשינוי עלות/כמות של רכיב – 8ה). כמו private.profit_recipe_core:
     ממוצע משוקלל של השורות במשקל שיש להן מחיר + עלות שורות שלא במשקל (in_weight=false: מעיים, אריזה)
     חלקי כל המשקל; הכול חלקי תפוקה. */
  PC.recipeCost = (lines, yieldPct) => {
    let w = 0, wp = 0, c = 0, extra = 0;
    (lines || []).forEach(l => { const lw = PC.num(l.w) || 0, p = PC.num(l.price), inw = l.in_weight !== false;
      if (!inw) { if (p != null) extra += lw * p; return; }
      w += lw; if (p != null) { wp += lw; c += lw * p; } });
    const y = (yieldPct > 0 ? yieldPct : 100) / 100;
    return {cost: wp > 0 ? PC.r((c / wp + extra / w) / y, 4) : null, coverage: w > 0 ? PC.r(wp / w * 100, 1) : 0};
  };

  /* ---------- חתכים שמורים ---------- */
  PC.CUT = {period: "day", until: true, dim: "product", sort: "gp", groups: [], q: "", low_only: false};
  PC.cut = c => { const o = Object.assign({}, PC.CUT, c || {});
    if (!["day", "week", "month"].includes(o.period)) o.period = "day";
    if (!["product", "group", "supplier", "batch"].includes(o.dim)) o.dim = "product";
    if (!["gp", "net", "markup", "qty", "discount"].includes(o.sort)) o.sort = "gp";
    o.groups = Array.isArray(o.groups) ? o.groups.map(String) : []; o.q = String(o.q || "").slice(0, 40); o.until = !!o.until; o.low_only = !!o.low_only;
    return o; };
  PC.applyCut = (rows, cut, cfg) => { cut = PC.cut(cut); cfg = PC.cfg(cfg);
    let r = rows.filter(x => (!cut.groups.length || cut.groups.includes(x.group)) && (!cut.q || String(x.name || "").includes(cut.q) || String(x.plu || "").startsWith(cut.q)));
    if (cut.low_only) r = r.filter(x => x.markup != null && x.markup < cfg.low_markup);
    return PC.sort(r, cut.sort); };

  if (typeof module !== "undefined" && module.exports) module.exports = PC;
  root.PROFIT_CALC = PC;

  /* ======================= המסך ======================= */
  if (typeof registerModule !== "function") return;
  const _nis = v => v == null ? "—" : "₪" + Math.round(v).toLocaleString("he-IL");   // כמו nis של index.html
  const SRC = {batch: "אצווה בפועל", recipe: "מתכון (מחיר אחרון)", scan: "סריקה בייצור ÷ ניצולת", direct: "חשבונית ספק", direct_unit: "חשבונית ספק (ליחידה)", unit_kg: "משקל יחידה × עלות", pos: "עלות מהקופה"};
  const DIMS = [["product", "מוצר"], ["group", "קבוצה"], ["supplier", "ספק"], ["batch", "אצווה"]];
  const PERIODS = [["day", "יום"], ["week", "שבוע"], ["month", "חודש"]];
  const SORTS = [["gp", "רווח"], ["net", "מכירות"], ["markup", "אחוז רווח (נמוך קודם)"], ["qty", "כמות"], ["discount", "הנחות"]];
  const nis = v => _nis(v != null && Math.abs(v) < 0.5 ? 0 : v);   // בלי "‎-0"
  const n2 = v => v == null ? "—" : "₪" + (+v).toLocaleString("he-IL", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const pc = v => v == null ? "—" : `<span dir="ltr">${v > 0 ? "" : ""}${(+v).toLocaleString("he-IL", {maximumFractionDigits: 1})}%</span>`;
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const nowHM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const say = t => { if (typeof toast === "function") toast(t); };
  const S = {cut: PC.cut(), anchor: null, viewId: null, data: null, cache: {}};
  let scanned = false;

  async function rpc(name, args) {
    const {data, error} = await sb.rpc(name, Object.assign({p_store: STORE.id}, args || {}));
    if (error) throw new Error(error.message.includes("בעלים") ? "רווחיות ועלויות – לבעלים בלבד" : error.message);
    return data;
  }
  async function load(force) {
    const c = S.cut, anchor = S.anchor || today(), per = PC.period(anchor, c.period);
    const key = `${anchor}|${c.period}`;
    if (!force && S.data && S.data.key === key) return S.data;
    const [prod, sd, views] = await Promise.all([
      rpc("profit_products"),
      sb.from("sales_days").select("day,last_time,total,lines,disc_total,disc_n,groups,items,full_items,snaps")
        .eq("store_id", STORE.id).gte("day", per.prev.from < per.from ? per.prev.from : per.from).lte("day", per.to).order("day"),
      sb.from("profit_views").select("id,name,config,sort").eq("tenant_id", STORE.tenant_id).order("sort").order("created_at")]);
    if (sd.error) throw new Error(sd.error.message);
    let batches = null;
    if (prod.sources && prod.sources.batches) {
      try { batches = (await rpc("profit_batches", {p_from: PC.addDays(anchor, -30), p_to: anchor})).rows; } catch (e) { batches = null; }
    }
    if (!scanned) { scanned = true; rpc("profit_scan").catch(() => {}); }
    let pos = null;                                  /* 0195 – אם עוד לא הותקן, בלי הסעיף */
    try { pos = await rpc("profit_pos_discounts", {p_day: anchor}); } catch (e) { pos = null; }
    return (S.data = {key, per, anchor, cfg: PC.cfg(prod.cfg), sources: prod.sources || {}, prods: prod.rows || [], days: sd.data || [], views: views.data || [], batches, pos});
  }

  function seg(id, opts, cur) { return `<div class="seg" id="${id}" role="group">${opts.map(([k, t]) => `<button type="button" data-k="${k}" class="${k === cur ? "on" : ""}">${t}</button>`).join("")}</div>`; }

  async function dash() {
    const v = $("#v");
    v.innerHTML = `<h2>רווחיות</h2><div class="empty">טוען…</div>`;
    const D = await load(), c = S.cut, cfg = D.cfg;
    /* עד אותה שעה = שעת הדוח האחרון של היום הנבחר; תקופת ההשוואה נחתכת באותה שעה */
    const untilHM = c.until ? (lastTime(D, D.anchor) || (D.anchor === today() ? nowHM() : null)) : null;
    const cur = PC.sales(D.days, D.per.days, untilHM), prev = PC.sales(D.days, D.per.prev.days, untilHM);
    const rowsAll = PC.rows(cur.items, D.prods, cfg), sum = PC.sum(rowsAll, cfg);
    const prevRows = PC.rows(prev.items, D.prods, cfg), psum = PC.sum(prevRows, cfg);
    const diff = PC.pct(cur.total, prev.total);
    const drops = PC.drops(D.prods, cfg), low = PC.low(rowsAll, cfg), pos = PC.pos(D.pos, cfg);
    /* עמודת "הנחה" בדוח המכירות כוללת מועדון/מבצעים/הטבות – לא מציגים אותה כחריגה (החלטת הבעלים 03/12).
       עם דוחות ההנחות מהקופה – רק מה שלא מוסבר; בלי – רק "שולם פחות מהמחיר בלי הנחה" */
    const under = pos ? [] : PC.under(cur.items, D.prods, cfg).filter(x => x.kind !== "disc");
    const nPos = pos ? pos.manual.length + pos.below.length : under.length;
    const bat = (D.batches || []).map(b => PC.batch(b, D.prods, cfg)), waste = bat.filter(b => b.waste);
    let table;
    if (c.dim === "batch") table = batchTable(bat, c);
    else {
      const rows = PC.applyCut(PC.groupBy(rowsAll, c.dim, cfg).map(x => Object.assign({group: x.group || x.name}, x)), Object.assign({}, c, c.dim === "product" ? {} : {groups: [], q: c.q}), cfg);
      table = salesTable(rows, c);
    }
    const groups = [...new Set(rowsAll.map(x => x.group).filter(Boolean))].sort();
    v.innerHTML = `<div class="pf">
      <div class="pf-h"><h2>רווחיות</h2><a class="link" href="#profit:settings">הגדרות</a></div>
      <div class="pf-views">${D.views.map(x => `<button type="button" class="pf-chip ${x.id === S.viewId ? "on" : ""}" data-v="${esc(x.id)}">${esc(x.name)}</button>`).join("")}
        <button type="button" class="pf-chip add" id="pfSave">${S.viewId ? "עדכון החתך" : "+ שמירת החתך"}</button>${S.viewId ? `<button type="button" class="pf-chip" id="pfDel" aria-label="מחיקת החתך">מחיקה</button>` : ""}</div>
      ${seg("pfPer", PERIODS, c.period)}
      <div class="pf-row"><label class="pf-chk"><input type="checkbox" id="pfUntil" ${c.until ? "checked" : ""}> עד אותה שעה</label>
        <input type="date" id="pfDay" value="${esc(D.anchor)}" max="${today()}" aria-label="תאריך"></div>
      <div class="kpis pf-kpis">
        <div class="kpi"><span class="k">מכירות${untilHM ? ` עד ${untilHM}` : ""}</span><b>${nis(cur.total)}</b><span class="s">${prev.total ? `מול ${nis(prev.total)} · <span class="${diff >= 0 ? "up" : "down"}">${pc(PC.r(diff, 1))}</span>` : "אין עדיין נתוני השוואה"}</span></div>
        <div class="kpi ${sum.markup != null && sum.markup < cfg.low_markup ? "warn" : ""}"><span class="k">רווח גולמי ידוע</span><b>${sum.cnet ? nis(sum.gp) : "—"}</b><span class="s">${sum.cnet ? `${pc(sum.markup)} מלמטה · כיסוי ${sum.coverage}%` : "אין עדיין עלויות"}${psum.cnet ? ` · קודם ${pc(psum.markup)}` : ""}</span></div>
        <div class="kpi"><span class="k">הערכה כולל מה שבלי עלות</span><b>${sum.net ? nis(sum.est.gp) : "—"}</b><span class="s">${sum.net ? `${pc(sum.est.markup)} · בהנחת ${cfg.est_margin}% מלמעלה` : ""}</span></div>
        <div class="kpi ${cur.disc ? "warn" : ""}"><span class="k">הנחות בקופה</span><b>${nis(cur.disc)}</b><span class="s">${nPos} חריגות</span></div>
      </div>
      ${cur.partial ? `<p class="mob-note">הקופה שולחת לענן רק את המוצרים המובילים וההנחות – הרווח לפי מוצר חלקי. כשהסוכן ישלח את כל השורות, הכיסוי יעלה לבד.</p>` : ""}
      ${cur.withData < cur.days ? `<p class="mut pf-small">יש נתוני מכירות ל־${cur.withData} מתוך ${cur.days} ימים בתקופה (ההיסטוריה נאספת מ־30/11).</p>` : ""}
      ${leaks(drops, low, under, waste, cfg, pos)}
      ${posKinds(pos)}
      <h3>לפי ${DIMS.find(x => x[0] === c.dim)[1]}</h3>
      ${seg("pfDim", DIMS, c.dim)}
      <div class="pf-row pf-filters">
        <input type="search" id="pfQ" placeholder="חיפוש מוצר" value="${esc(c.q)}" aria-label="חיפוש">
        <select id="pfSort" aria-label="מיון">${SORTS.map(([k, t]) => `<option value="${k}" ${k === c.sort ? "selected" : ""}>${t}</option>`).join("")}</select>
      </div>
      ${groups.length && c.dim === "product" ? `<div class="pf-groups">${groups.map(g => `<button type="button" class="pf-chip ${c.groups.includes(g) ? "on" : ""}" data-g="${esc(g)}">${esc(g)}</button>`).join("")}
        <label class="pf-chk"><input type="checkbox" id="pfLow" ${c.low_only ? "checked" : ""}> רק רווח נמוך</label></div>` : ""}
      ${table}
      <div class="foot"><span>מקורות עלות: ${[["receipts", "קבלת סחורה"], ["recipes", "מתכונים"], ["batches", "ייצור"]].map(([k, t]) => `${t} ${D.sources[k] ? "✓" : "– עוד לא פעיל"}`).join(" · ")}</span>
        <a class="link" href="#profit:raw">עלות חומרי גלם</a><button type="button" class="link" id="pfScan">סריקת התראות עכשיו</button></div>
    </div>`;
    bindDash(D);
  }
  function lastTime(D, day) { const r = D.days.find(x => x.day === day); return r ? r.last_time : null; }

  function leaks(drops, low, under, waste, cfg, pos) {
    const parts = [];
    if (pos && pos.manual.length) parts.push(`<div class="pf-leak"><b>הנחה ידנית או כללית בקופה</b><span class="mut">לא מועדון, מבצע או הטבה · ${fmtDay(pos.day)} עד ${esc(pos.time || "")}</span>
      ${pos.manual.slice(0, 8).map(m => `<div class="row"><span>${esc(m.name)}<br><span class="mut pf-small">הנחה ${n2(m.disc)}${PC.num(m.explained) ? ` · מוסבר ${n2(m.explained)}` : ""}</span></span><b class="down">${n2(m.unexplained)}</b></div>`).join("")}</div>`);
    if (pos && pos.below.length) parts.push(`<div class="pf-leak"><b>נמכר במחיר לק"ג נמוך מהקופה</b><span class="mut">${fmtDay(pos.day)} עד ${esc(pos.time || "")}</span>
      ${pos.below.slice(0, 8).map(b => `<div class="row"><span>${esc(b.name)}<br><span class="mut pf-small">${n2(b.price)} במקום ${n2(b.ref)} · ${qn(b.qty)} ק"ג</span></span><b class="down">${n2(b.loss)}</b></div>`).join("")}</div>`);
    if (drops.length) parts.push(`<div class="pf-leak"><b>רווחיות שירדה</b><span class="mut">עלות עלתה והמחיר בקופה לא – מול ${cfg.compare_days} יום</span>
      ${drops.slice(0, 8).map(p => `<button type="button" class="row" data-sim="${esc(p.plu)}"><span>${esc(p.name)}<br><span class="mut pf-small">עלות ${n2(p.cost_prev)} ← ${n2(p.cost)}</span></span><b class="down">${pc(p.markup_prev)} ← ${pc(p.markup)}</b></button>`).join("")}</div>`);
    if (low.length) parts.push(`<div class="pf-leak"><b>רווח נמוך מ־${cfg.low_markup}%</b>
      ${low.slice(0, 8).map(x => `<button type="button" class="row" data-sim="${esc(x.plu || x.key)}"><span>${esc(x.name)}<br><span class="mut pf-small">${nis(x.net)} נטו · ${esc(SRC[x.src] || "")}</span></span><b class="down">${pc(x.markup)}</b></button>`).join("")}</div>`);
    if (under.length) parts.push(`<div class="pf-leak"><b>מכירה בקופה מתחת למחיר</b>
      ${under.slice(0, 8).map(x => `<div class="row"><span>${esc(x.name)}<br><span class="mut pf-small">${x.kind === "disc" ? `הנחה ידנית ${n2(x.discount)}` : `שולם ${n2(x.paid)} במקום ${n2(x.price)}`} · ${qn(x.qty)}</span></span><b class="down">${n2(x.loss)}</b></div>`).join("")}</div>`);
    if (waste.length) parts.push(`<div class="pf-leak"><b>פחת חריג באצוות (30 יום)</b>
      ${waste.slice(0, 8).map(b => `<div class="row"><span>אצווה ${esc(b.no)}${b.worker ? ` · ${esc(b.worker)}` : ""}<br><span class="mut pf-small">${qn(b.outKg)} ק"ג במקום ${qn(b.exp)}</span></span><b class="down">${pc(b.gap)}</b></div>`).join("")}</div>`);
    return parts.length ? `<h3>זליגת רווח</h3><div class="pf-leaks">${parts.join("")}</div>` : `<h3>זליגת רווח</h3><p class="mut">אין כרגע ירידות, הנחות חריגות או פחת חריג.</p>`;
  }
  function fmtDay(d) { return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : ""; }

  /* הנחות לפי מקור – רק סיכום, בלי התראה (נקודות, מבצעים, הטבות) */
  function posKinds(pos) {
    if (!pos) return "";
    const tot = pos.kinds.reduce((s, k) => s + k.disc, 0);
    return `<h3>הנחות בקופה לפי מקור · ${fmtDay(pos.day)}${pos.time ? ` עד ${esc(pos.time)}` : ""}</h3>
      ${pos.kinds.length ? `<div class="pf-table">${pos.kinds.map(k => `<div class="pf-r pf-static"><span class="pf-n">${esc(k.label)}<small>${k.kind === "promo" ? (k.times === 1 ? "מבצע אחד" : `${k.times} מבצעים`) : (k.times === 1 ? "פעם אחת" : `${k.times} פעמים`)}</small></span><b>${nis(k.disc)}</b></div>`).join("")}
        <div class="pf-r pf-static pf-tot"><span class="pf-n">סה"כ</span><b>${nis(tot)}</b></div></div>` : `<p class="mut">אין הנחות מהדוח של היום.</p>`}
      ${pos.changes.length ? `<p class="mut pf-small">מחיר שהשתנה היום (רוב הכמות במחיר נמוך מהמחיר שבקופה עכשיו – בלי התראה): ${pos.changes.slice(0, 6).map(b => `${esc(b.name)} ${n2(b.price)}`).join(" · ")}</p>` : ""}
      ${pos.synced ? "" : `<p class="mob-note">שני דוחות הקופה לא מאותה שעה – ההנחות הידניות ייבדקו בדוח הבא.</p>`}`;
  }

  function salesTable(rows, c) {
    if (!rows.length) return `<div class="empty">אין מכירות בתקופה הזו</div>`;
    const max = Math.max(...rows.map(x => Math.abs(x.gp || x.net || 0)), 1);
    return `<div class="pf-table">${rows.slice(0, 120).map(x => `
      <button type="button" class="pf-r" ${c.dim === "product" ? `data-sim="${esc(x.plu || x.key)}"` : `data-drill="${esc(x.key)}"`}>
        <span class="pf-n">${esc(x.name)}${c.dim === "product" && x.src ? `<small>${esc(SRC[x.src] || x.src)}${x.supplier ? ` · ${esc(x.supplier)}` : ""}</small>` : c.dim !== "product" ? `<small>${x.n} מוצרים · כיסוי ${x.coverage}%</small>` : `<small>בלי עלות</small>`}</span>
        <span class="pf-v num">${nis(x.net)}<small>${qn(x.qty)}</small></span>
        <span class="pf-v num ${x.markup != null && x.markup < S.data.cfg.low_markup ? "down" : ""}">${x.gp != null ? nis(x.gp) : "—"}<small>${pc(x.markup)}</small></span>
        <span class="pf-bar"><i style="width:${Math.max(2, Math.abs(x.gp != null ? x.gp : 0) / max * 100)}%" class="${x.gp < 0 ? "neg" : ""}"></i></span>
      </button>`).join("")}</div>
      <p class="mut pf-small">נטו = לפני מע"מ. אחוז רווח מלמטה (על העלות).${rows.length > 120 ? ` מוצגים 120 מתוך ${rows.length}.` : ""}</p>`;
  }

  function batchTable(bat, c) {
    if (!S.data.sources.batches) return `<p class="mut">מודול הייצור עוד לא פעיל – עלות אצווה בפועל תופיע כשייסגרו אצוות.</p>`;
    if (!bat.length) return `<div class="empty">אין אצוות ב־30 הימים האחרונים</div>`;
    const rows = bat.slice().sort((a, b) => c.sort === "markup" ? (a.markup ?? 1e9) - (b.markup ?? 1e9) : (b.gp ?? -1e9) - (a.gp ?? -1e9));
    const ws = PC.workers(bat);
    return `<div class="pf-table">${rows.map(b => `<div class="pf-r">
        <span class="pf-n">אצווה ${esc(b.no)}<small>${esc(when(b.at))}${b.worker ? ` · ${esc(b.worker)}` : ""}${b.status === "open" ? " · פתוחה" : ""}</small></span>
        <span class="pf-v num">${n2(b.cost)}<small>${qn(b.inKg)} → ${qn(b.outKg)} ק"ג</small></span>
        <span class="pf-v num ${b.waste ? "down" : ""}">${b.yieldPct != null ? pc(b.yieldPct) : "—"}<small>צפוי ${pc(b.expPct)}</small></span>
        <span class="pf-v num">${b.gp != null ? nis(b.gp) : "—"}<small>${pc(b.markup)}</small></span></div>`).join("")}</div>
      ${ws.length ? `<h3>ניצולת לפי עובד</h3><div class="list">${ws.map(w => `<div class="row"><span>${esc(w.worker)}<br><span class="mut pf-small">${w.n} אצוות · ${qn(w.outKg)} מתוך ${qn(w.exp)} ק"ג צפוי</span></span><b class="${w.ratio < 100 - S.data.cfg.waste_pts ? "down" : ""}">${pc(w.ratio)}</b></div>`).join("")}</div>` : ""}`;
  }

  function bindDash(D) {
    const re = () => dash().catch(err);
    $$("#pfPer button").forEach(b => b.onclick = () => { S.cut.period = b.dataset.k; re(); });
    $$("#pfDim button").forEach(b => b.onclick = () => { S.cut.dim = b.dataset.k; re(); });
    $("#pfUntil").onchange = e => { S.cut.until = e.target.checked; re(); };
    $("#pfDay").onchange = e => { S.anchor = e.target.value || null; re(); };
    $("#pfSort").onchange = e => { S.cut.sort = e.target.value; re(); };
    let t; $("#pfQ").oninput = e => { clearTimeout(t); t = setTimeout(() => { S.cut.q = e.target.value.trim(); re().then(() => { const q = $("#pfQ"); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }); }, 350); };
    $$("[data-g]").forEach(b => b.onclick = () => { const g = b.dataset.g, a = S.cut.groups; S.cut.groups = a.includes(g) ? a.filter(x => x !== g) : a.concat(g); re(); });
    const low = $("#pfLow"); if (low) low.onchange = e => { S.cut.low_only = e.target.checked; re(); };
    $$("[data-v]").forEach(b => b.onclick = () => { const x = D.views.find(y => y.id === b.dataset.v);
      if (S.viewId === x.id) { S.viewId = null; S.cut = PC.cut(); } else { S.viewId = x.id; S.cut = PC.cut(x.config); } re(); });
    $("#pfSave").onclick = () => saveView(D);
    const del = $("#pfDel"); if (del) del.onclick = async () => {
      const x = D.views.find(y => y.id === S.viewId); if (!x || !confirm(`למחוק את החתך "${x.name}"?`)) return;
      const {error} = await sb.from("profit_views").delete().eq("id", x.id); if (error) return say("המחיקה נכשלה: " + error.message);
      S.viewId = null; S.data = null; say("החתך נמחק"); re(); };
    $$("[data-sim]").forEach(b => b.onclick = () => simSheet(b.dataset.sim));
    $$("[data-drill]").forEach(b => b.onclick = () => { if (S.cut.dim === "group") { S.cut.groups = [b.dataset.drill]; S.cut.dim = "product"; } else { S.cut.q = ""; S.cut.dim = "product"; } re(); });
    $("#pfScan").onclick = async () => { try { const n = await rpc("profit_scan"); say(n ? `נפתחו ${n} התראות חדשות` : "אין התראות חדשות"); } catch (e) { say(e.message); } };
  }

  function saveView(D) {
    const cur = S.viewId && D.views.find(y => y.id === S.viewId);
    openSheet(`<h3 style="margin:0">${cur ? "עדכון חתך" : "שמירת חתך"}</h3>
      <p class="mut" style="margin:0">נשמר: ${esc(PERIODS.find(x => x[0] === S.cut.period)[1])}${S.cut.until ? ", עד אותה שעה" : ""}, לפי ${esc(DIMS.find(x => x[0] === S.cut.dim)[1])}${S.cut.groups.length ? `, קבוצות: ${esc(S.cut.groups.join(", "))}` : ""}${S.cut.low_only ? ", רק רווח נמוך" : ""}.</p>
      <label>שם<input id="pfVn" maxlength="60" value="${esc(cur ? cur.name : "")}" placeholder="למשל: בקר – שבוע עד אותה שעה"></label>
      <button type="button" class="btn amber mob-big" id="pfVs">שמירה</button><button type="button" class="btn mob-big" onclick="closeSheet()">ביטול</button>`);
    $("#pfVn").focus();
    $("#pfVs").onclick = async () => {
      const name = $("#pfVn").value.trim(); if (!name) return say("צריך שם לחתך");
      const config = PC.cut(S.cut);
      const q = cur ? sb.from("profit_views").update({name, config}).eq("id", cur.id).select("id")
                    : sb.from("profit_views").insert({tenant_id: STORE.tenant_id, name, config, sort: D.views.length}).select("id");
      const {data, error} = await q; if (error) return say("השמירה נכשלה: " + error.message);
      S.viewId = data && data[0] ? data[0].id : S.viewId; S.data = null; closeSheet(); say("החתך נשמר"); dash().catch(err);
    };
  }

  /* ---------- סימולציה: מחיר / עלות / כמות → רווח; ושורות המתכון לרגישות ---------- */
  async function simSheet(plu) {
    const D = S.data, cfg = D.cfg, p = D.prods.find(x => String(x.plu) === String(plu));
    const it = PC.sales(D.days, D.per.days, null).items[plu];
    if (!p || p.price == null) return say("אין מחיר בקופה למוצר הזה");
    const base = {price: PC.num(p.price), cost: PC.num(p.cost), qty: it ? it.qty : 0};
    openSheet(`<h3 style="margin:0">${esc(p.name)}</h3>
      <dl class="facts pf-facts"><dt>מחיר בקופה</dt><dd class="num">${n2(p.price)}${p.weighable ? " לק\"ג" : ""}</dd>
        <dt>עלות</dt><dd class="num">${p.cost != null ? n2(p.cost) + ` <span class="mut">(${esc(SRC[p.src] || "")})</span>` : "אין עדיין"}</dd>
        ${p.cost_batch != null ? `<dt>אצווה בפועל</dt><dd class="num">${n2(p.cost_batch)}</dd>` : ""}
        ${p.cost_recipe != null ? `<dt>מתכון (מחיר אחרון)</dt><dd class="num">${n2(p.cost_recipe)}${p.recipe_cov < 100 ? ` <span class="mut">כיסוי ${pc(p.recipe_cov)}</span>` : ""}</dd>` : ""}
        ${p.cost_direct != null ? `<dt>חשבונית ספק</dt><dd class="num">${n2(p.cost_direct)}${p.supplier ? ` <span class="mut">${esc(p.supplier)}</span>` : ""}</dd>` : ""}
        ${p.cost_prev != null ? `<dt>עלות לפני ${cfg.compare_days} יום</dt><dd class="num">${n2(p.cost_prev)}</dd>` : ""}
        <dt>נמכר בתקופה</dt><dd class="num">${qn(base.qty)}</dd></dl>
      <h3 style="margin:6px 0 0">מה אם</h3>
      <div class="pf-sim">
        <label>מחיר בקופה (₪ כולל מע"מ)<input id="sP" type="number" inputmode="decimal" step="0.01" value="${base.price}"></label>
        <label>עלות (₪ לפני מע"מ)<input id="sC" type="number" inputmode="decimal" step="0.01" value="${base.cost != null ? PC.r(base.cost, 2) : ""}"></label>
        <label>שינוי בכמות (%)<input id="sQ" type="number" inputmode="decimal" step="1" value="0"></label>
      </div>
      <div id="sOut"></div><div id="sRec"></div>
      <button type="button" class="btn mob-big" onclick="closeSheet()">סגירה</button>`);
    const draw = () => {
      const cost = PC.num($("#sC").value);
      if (cost == null) { $("#sOut").innerHTML = `<p class="mut">הזן עלות כדי לראות רווח.</p>`; return; }
      const r = PC.simulate(Object.assign({}, base, {cost: base.cost != null ? base.cost : cost}), {price: PC.num($("#sP").value), cost, qtyPct: PC.num($("#sQ").value) || 0}, cfg);
      $("#sOut").innerHTML = `<div class="kpis"><div class="kpi"><span class="k">רווח ליחידה/ק"ג</span><b>${n2(r.after.unitGp)}</b><span class="s">היום ${n2(r.before.unitGp)}</span></div>
        <div class="kpi ${r.after.markup < cfg.low_markup ? "warn" : ""}"><span class="k">אחוז רווח מלמטה</span><b>${pc(r.after.markup)}</b><span class="s">היום ${pc(r.before.markup)} · מלמעלה ${pc(r.after.margin)}</span></div>
        <div class="kpi"><span class="k">רווח בתקופה</span><b>${nis(r.after.gp)}</b><span class="s"><span class="${r.delta >= 0 ? "up" : "down"}" dir="ltr">${r.delta >= 0 ? "+" : ""}${nis(r.delta)}</span></span></div>
        <div class="kpi"><span class="k">מחיר ל־${cfg.low_markup}% רווח</span><b>${n2(PC.priceFor(cost, cfg.low_markup, cfg))}</b><span class="s">כולל מע"מ</span></div></div>`;
    };
    ["#sP", "#sC", "#sQ"].forEach(s => $(s).oninput = draw); draw();
    if (p.cost_recipe != null && D.sources.recipes) {
      try {
        const rec = (S.cache.rec || (S.cache.rec = await rpc("profit_recipes"))).rows.find(x => String(x.plu) === String(plu));
        if (rec && $("#sRec")) {
          const lines = (rec.lines || []).map(l => Object.assign({}, l));
          $("#sRec").innerHTML = `<h3 style="margin:6px 0 0">המתכון – שינוי עלות או כמות של רכיב</h3><div class="pf-rec">${lines.map((l, i) => `
            <span>${esc(l.name || "רכיב")}${l.in_weight === false ? ` <small class="mut">(לא במשקל)</small>` : ""}${l.src === "manual" ? ` <small class="mut">מחיר ידני</small>` : ""}</span><input type="number" inputmode="decimal" step="0.01" data-rw="${i}" value="${PC.r(PC.num(l.w), 3) ?? ""}" aria-label="כמות ${esc(l.name || "")}">
            <input type="number" inputmode="decimal" step="0.01" data-rp="${i}" value="${l.price != null ? PC.r(PC.num(l.price), 2) : ""}" placeholder="אין מחיר" aria-label="מחיר ${esc(l.name || "")}">`).join("")}</div>
            <p class="mut pf-small" id="sRc"></p>`;
          const rc = () => { $$("[data-rw]").forEach(x => lines[x.dataset.rw].w = PC.num(x.value)); $$("[data-rp]").forEach(x => lines[x.dataset.rp].price = PC.num(x.value));
            const r = PC.recipeCost(lines, PC.num(rec.yield_pct)); $("#sRc").textContent = r.cost != null ? `עלות המתכון לק"ג: ₪${r.cost.toFixed(2)} (כיסוי ${r.coverage}%) – נכנס לשדה העלות למעלה` : "אין מחיר לאף רכיב";
            if (r.cost != null) { $("#sC").value = r.cost.toFixed(2); draw(); } };
          $$("[data-rw],[data-rp]").forEach(x => x.oninput = rc);
        }
      } catch (e) { /* בלי מתכון – רק הסימולציה הפשוטה */ }
    }
  }

  /* ---------- עלות חומרי גלם (בעלים בלבד – 0242) ---------- */
  async function raw() {
    const v = $("#v"); v.innerHTML = `<p><a href="#profit" class="link">← רווחיות</a></p><h2>עלות חומרי גלם</h2><div class="empty">טוען…</div>`;
    const r = await rpc("profit_raw_costs");
    if (!r.installed) { v.innerHTML = `<p><a href="#profit" class="link">← רווחיות</a></p><h2>עלות חומרי גלם</h2><p class="mut">מודול קבלת הסחורה עוד לא פעיל. העלויות יגיעו מהתעודות והחשבוניות.</p>`; return; }
    const rows = r.rows.map(x => Object.assign(x, {chg: PC.pct(PC.num(x.last_price), PC.num(x.avg_price))})).sort((a, b) => (b.chg || 0) - (a.chg || 0));
    v.innerHTML = `<p><a href="#profit" class="link">← רווחיות</a></p><h2>עלות חומרי גלם</h2>
      <p class="mut">אחרון = החשבונית האחרונה (לתמחור במתכון). ממוצע = משוקלל לפי ק"ג ב־${S.data ? S.data.cfg.cost_window_days : 90} יום. לפני מע"מ.</p>
      <div class="list">${rows.map(x => `<div class="row"><span>${esc(x.name)}<br><span class="mut pf-small">${esc(x.last_supplier || "")} · ${esc(when(x.last_at))}${x.n_suppliers > 1 ? ` · ${x.n_suppliers} ספקים` : ""}</span></span>
        <span class="num" style="text-align:end">${n2(x.last_price)}<br><span class="mut pf-small">ממוצע ${n2(x.avg_price)}${x.chg != null && Math.abs(x.chg) >= 1 ? ` · <span class="${x.chg > 0 ? "down" : "up"}">${pc(PC.r(x.chg, 1))}</span>` : ""}</span></span></div>`).join("") || `<div class="empty">אין עדיין חשבוניות עם מחיר</div>`}</div>`;
  }

  /* ---------- הגדרות ---------- */
  const FIELDS = [["low_markup", "סף רווח נמוך (% מלמטה)"], ["drop_pts", "התראה על ירידה של (נקודות אחוז)"], ["compare_days", "משווים עלות מול (ימים אחורה)"],
    ["cost_window_days", "חלון לממוצע עלות (ימים)"], ["waste_pts", "פחת חריג: תפוקה נמוכה מהצפוי ביותר מ־(%)"], ["discount_min", "הנחה ידנית או כללית על מוצר ביום מ־(₪)"],
    ["under_price_pct", "נמכר במחיר לק\"ג נמוך מהקופה ביותר מ־(%)"], ["pos_sync_min", "שני דוחות הקופה \"מאותה שעה\" עד (דקות)"], ["est_margin", "הערכה למכירות בלי עלות (% רווח מלמעלה)"], ["min_net", "רווח נמוך – רק ממכירה נטו של (₪)"], ["vat", "מע\"מ (1.18 = 18%)"]];
  async function settings() {
    const v = $("#v"); v.innerHTML = `<p><a href="#profit" class="link">← רווחיות</a></p><h2>הגדרות רווחיות</h2><div class="empty">טוען…</div>`;
    const raw0 = await rpc("profit_settings"), cfg = PC.cfg(raw0);
    /* הגדרות שהשרת עוד לא מכיר (לפני 0195) – לא מוצגות, כדי שהשמירה לא תידחה */
    const fields = FIELDS.filter(([k]) => raw0 && k in raw0);
    const words = raw0 && Array.isArray(raw0.manual_source_words) ? raw0.manual_source_words : null;
    v.innerHTML = `<p><a href="#profit" class="link">← רווחיות</a></p><h2>הגדרות רווחיות</h2>
      <p class="mut">הספים של התראות הזליגה והחישובים. נשמר ללקוח כולו.</p>
      <div class="pf-set">${fields.map(([k, t]) => `<label>${t}<input type="number" inputmode="decimal" step="any" data-k="${k}" value="${cfg[k]}"></label>`).join("")}
        ${words ? `<label>מקור הנחה בשם שמכיל אחת מהמילים = ידני (מתריעים). מופרד בפסיקים<input type="text" id="pfWords" value="${esc(words.join(", "))}"></label>` : ""}</div>
      <button type="button" class="btn amber mob-big" id="pfSet">שמירה</button>`;
    $("#pfSet").onclick = async () => {
      const o = {}; $$(".pf-set [data-k]").forEach(i => { const n = PC.num(i.value); if (n != null) o[i.dataset.k] = n; });
      if (words) o.manual_source_words = $("#pfWords").value.split(/[,،]/).map(s => s.trim()).filter(Boolean);
      try { await rpc("profit_set_settings", {p_cfg: o}); S.data = null; say("נשמר"); location.hash = "#profit"; } catch (e) { say(e.message); }
    };
  }

  function err(e) { $("#v").innerHTML = `<h2>רווחיות</h2><p class="state bad">${esc(e.message || e)}</p><p class="mut">אם זו שגיאת הרשאה – המסך הזה לבעלים בלבד.</p>`; }

  registerModule({key: "profit", title: "רווחיות", roles: ["owner"],
    desc: "רווח לפי מוצר, קבוצה, ספק ואצווה, עד אותה שעה; התראות על רווח שירד, פחת חריג ומכירה מתחת למחיר; סימולציה.",
    view: async arg => {
      /* 0242 (אפי 07/12): גם עלות חומרי גלם – לבעלים בלבד */
      if (ROLE !== "owner") { $("#v").innerHTML = `<h2>רווחיות</h2><p class="mut">המסך הזה לבעלים בלבד.</p>`; return; }
      if (arg === "raw") return raw();
      if (arg === "settings") return settings();
      return dash();
    }});
})(typeof window !== "undefined" ? window : globalThis);
