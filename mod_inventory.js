/* שולחן עגול – מודול מלאי (key: inventory). אפיון 8ז.
   המלאי = סכום התנועות ביומן (stock_moves). כל מספר במסך אפשר לפתוח ולראות את השורות שבנו אותו.
   תיקון = שורה חדשה עם סיבה. אין כאן כתיבה ישירה לטבלאות היומן – רק דרך פונקציות inv_* במסד (0020).
   INVC = חישובים טהורים (בלי מסך) – אותם כללים כמו בפונקציות SQL, ונבדקים ב-node (cloud/tests/inventory_calc.test.js). */
"use strict";

/* ספירת טריים (0244) – נפרסה 07/12 (אפי "כן"). false = מוסתרת */
const FRESH_COUNT = true;

const INVC = (() => {
  const r3 = v => Math.round((+v || 0) * 1000) / 1000;
  const num = s => { if (s == null || s === "") return null; const v = +String(s).replace(/,/g, ".").replace(/[^\d.\-]/g, ""); return isFinite(v) ? v : null; };
  /* המלצת הזמנה – כמו private.inv_reco:
     יעד = צריכה יומית × (אספקה + כיסוי + ביטחון), ולפחות מינימום + הצריכה עד שהסחורה מגיעה.
     להזמין = יעד − מה שיש (שלילי נחשב 0), מעוגל למעלה לכפולת אריזה. */
  function reco(onHand, rate, lead, cover, safety, min, pack) {
    rate = Math.max(+rate || 0, 0);
    const have = Math.max(+onHand || 0, 0);
    const target = Math.max(rate * ((+lead || 0) + (+cover || 0) + (+safety || 0)), min == null ? 0 : +min + rate * (+lead || 0));
    const need = target - have;
    if (need <= 0.0005) return 0;
    if (pack != null && +pack > 0) return Math.ceil(Math.round(need / pack * 1e6) / 1e6) * pack;
    return r3(need);
  }
  /* צפי תפוקה – כמו private.inv_wip_forecast */
  function forecast(inKg, expected) {
    const outputs = (expected || []).map(e => ({plu: String(e.plu), kg: r3((+inKg || 0) * Math.max(+e.pct || 0, 0) / 100)}))
      .sort((a, b) => a.plu < b.plu ? -1 : a.plu > b.plu ? 1 : 0);
    return {in_kg: r3(inKg), outputs, loss_kg: r3((+inKg || 0) - outputs.reduce((s, o) => s + o.kg, 0))};
  }
  /* תוצאת סגירה: צפוי מול בפועל לכל מוצר, פחת ותפוקה – כמו inv_wip_close */
  function closeResult(inKg, expected, outputs) {
    const fc = forecast(inKg, expected), act = {};
    (outputs || []).forEach(o => { act[String(o.plu)] = (act[String(o.plu)] || 0) + (+o.kg || 0); });
    const outKg = Object.values(act).reduce((s, v) => s + v, 0);
    const keys = [...new Set([...fc.outputs.map(o => o.plu), ...Object.keys(act)])];
    const by = keys.map(plu => { const e = (fc.outputs.find(o => o.plu === plu) || {}).kg || 0, a = act[plu] || 0; return {plu, expected: e, actual: r3(a), diff: r3(a - e)}; });
    return {in_kg: r3(inKg), out_kg: r3(outKg), loss_kg: r3(inKg - outKg), yield_pct: inKg > 0 ? Math.round(outKg / inKg * 1000) / 10 : null,
            expected_loss_kg: fc.loss_kg, by_product: by};
  }
  const daysLeft = (onHand, rate) => rate > 0 ? Math.round(Math.max(+onHand || 0, 0) / rate * 10) / 10 : null;
  function flags(onHand, min, rate, lead) {
    const f = [];
    if (onHand < -0.0005) f.push("negative");
    if (min != null && onHand - (rate || 0) * (lead || 0) < min) f.push("low");
    return f;
  }
  /* יתרה רצה ביומן: start = היתרה לפני השורה הראשונה שמוצגת */
  function running(moves, start) {
    let b = +start || 0;
    return moves.map(m => { if (["stock", "shop"].includes(m.place || "stock")) b = r3(b + (+m.qty)); return Object.assign({}, m, {balance: b}); });
  }
  const unitName = u => u === "unit" ? "יח'" : 'ק"ג';
  /* הודעת הזמנה לספק – מעתיקים ושולחים בעצמנו (המערכת לא שולחת בשם אף אחד) */
  function orderMessage(head, store, lines) {
    const rows = lines.filter(l => +l.qty > 0).map(l => {
      const packs = l.pack > 0 ? Math.round(l.qty / l.pack * 1000) / 1000 : null;
      const q = packs != null ? `${packs} ${l.pack_name || "אריזות"} (${r3(l.qty)} ${unitName(l.unit)})` : `${r3(l.qty)} ${unitName(l.unit)}`;
      return `• ${l.name} – ${q}${l.supplier_code ? ` [${l.supplier_code}]` : ""}`;
    });
    if (!rows.length) return "";
    return [(head || "שלום, הזמנה" + (store ? " ל" + store : "") + ":").trim(), ...rows, "תודה"].join("\n");
  }
  /* דוח פערים: הגדולים ראשונים */
  function gaps(lines) {
    return lines.map(l => Object.assign({}, l, {diff: r3(l.counted - l.system), pct: l.system ? Math.round((l.counted - l.system) / Math.abs(l.system) * 1000) / 10 : null}))
      .filter(l => l.diff !== 0).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  }
  /* ברקוד → קוד מוצר: שקיל (2 + 6 ספרות קוד…) או קבוע עם קידומת (6 אחרונות), כמו בחנות */
  function pluOfCode(code, fixed) {
    const q = String(code || "").trim();
    if (/^\d{13}$/.test(q) && q.startsWith("2")) return +q.slice(1, 7);
    if (/^\d{8,14}$/.test(q) && (fixed || ["729"]).some(f => q.startsWith(f))) return +q.slice(-6);
    if (/^\d{1,6}$/.test(q)) return +q;
    return null;
  }
  return {r3, num, reco, forecast, closeResult, daysLeft, flags, running, unitName, orderMessage, gaps, pluOfCode};
})();
if (typeof module !== "undefined" && module.exports) module.exports = INVC;

if (typeof registerModule === "function") (() => {
  const CATS = [["raw", "חומרי גלם"], ["resale", "למכירה"], ["packaging", "אריזה"], ["cleaning", "ניקוי"], ["consumable", "מתכלה"], ["product", "מוצרים"]];
  const catName = c => (CATS.find(x => x[0] === c) || [0, "אחר"])[1];
  const isBoss = () => ["owner", "manager"].includes(ROLE);
  const U = INVC.unitName, Q = (v, u) => `<span class="num">${qn(INVC.r3(v))}</span> ${U(u)}`;
  const KIND = {receive: "קבלה", issue: "הוצאה לייצור", wip_in: "נכנס לתהליך", wip_out: "יצא מהתהליך", pack: "נארז / נשקל", sale: "מכירה בקופה",
                freeze: "הקפאה", count: "ספירה", adjust: "תיקון", transfer: "העברה"};
  const ST = {cat: "raw", q: "", ov: null};
  const rpc = async (fn, args) => { const {data, error} = await sb.rpc(fn, args); if (error) throw new Error(error.message); return data; };
  const head = (t, back) => `${back ? `<p><a href="#inventory${back === true ? "" : ":" + back}" class="link">← חזרה</a></p>` : ""}<h2>${esc(t)}</h2>`;
  const flagTags = f => (f || []).map(x => x === "negative" ? `<span class="tag inv-neg">שלילי – חסרה תנועה</span>` : x === "low" ? `<span class="tag warn">נמוך</span>` : "").join("");
  /* חישוב אחד למלאי עכשיו (0247): כל המסכים קוראים ל-inv_stock_now. on_hand = מחסן + חנות */
  async function overview(force) { if (!ST.ov || force) await stockNow(true); return ST.ov; }
  const args = () => location.hash.slice(1).split(":").slice(1).map(decodeURIComponent);

  /* ---------- כרטיס פריט: היומן שבנה את המספר ---------- */
  async function item(type, id) {
    const v = $("#v"); v.innerHTML = head("פריט במלאי", true) + `<div class="empty">טוען…</div>`;
    const ov = await overview();
    const x = ov.find(o => o.item_type === type && String(o.item_id) === String(id)) ||
      {item_type: type, item_id: id, name: id, unit: type === "packaging" ? "unit" : "kg", on_hand: 0, in_wip: 0, flags: [], category: type === "product" ? "product" : "raw"};
    const [{data: mv, error}, {data: set}] = await Promise.all([
      sb.from("stock_moves").select("id,place,qty,unit,kind,ref_type,ref_id,lot,expires_on,by_name,at,reason")
        .eq("store_id", STORE.id).eq("item_type", type).eq("item_id", id).order("at", {ascending: false}).order("id", {ascending: false}).limit(300),
      sb.from("stock_settings").select("*").eq("store_id", STORE.id).eq("item_type", type).eq("item_id", id).maybeSingle()]);
    if (error) throw error;
    const shown = (mv || []).slice().reverse();
    const before = INVC.r3(x.on_hand - shown.filter(m => m.place === "stock" || m.place === "shop").reduce((s, m) => s + +m.qty, 0));
    const rows = INVC.running(shown, before).reverse();
    const s = set || {};
    v.innerHTML = head(x.name, true) + `
      <div class="kpis">
        <div class="kpi ${x.flags.length ? "warn" : ""}"><span class="k">במלאי</span><b class="${x.on_hand < 0 ? "down" : ""}">${Q(x.on_hand, x.unit)}</b><span class="s">${flagTags(x.flags) || "&nbsp;"}</span></div>
        <div class="kpi"><span class="k">צריכה ליום</span><b>${Q(x.rate || 0, x.unit)}</b><span class="s">${x.days_left != null ? `מספיק לכ־${qn(x.days_left)} ימים` : "—"}</span></div>
        ${+x.in_wip ? `<div class="kpi"><span class="k">בתהליך</span><b>${Q(x.in_wip, x.unit)}</b></div>` : ""}
        <div class="kpi"><span class="k">מינימום</span><b>${s.min_qty != null ? Q(s.min_qty, x.unit) : "—"}</b><span class="s">${x.last_count_at ? "ספירה אחרונה " + when(x.last_count_at) : "עוד לא נספר"}</span></div>
      </div>
      ${x.on_hand < 0 ? `<p class="mob-note">המלאי שלילי: יצא יותר ממה שנרשם שנכנס. כנראה חסרה קבלה או סריקה. אפשר לבדוק ביומן למטה, או לספור ולתקן.</p>` : ""}
      ${isBoss() ? `<div class="inv-nav"><button class="btn" id="aRecv" type="button">קבלה ידנית</button><button class="btn" id="aAdj" type="button">תיקון / נזרק</button>
        ${x.category !== "packaging" ? `<button class="btn" id="aFz" type="button">העברה לקפוא</button>` : ""}<button class="btn" id="aSet" type="button">הגדרות</button></div>`
        : x.category !== "packaging" ? `<div class="inv-nav"><button class="btn" id="aFz" type="button">העברה לקפוא</button></div>` : ""}
      <h3>היומן – השורות שבנו את המספר</h3>
      ${rows.length ? `<div class="inv-log">${rows.map(m => `<div class="inv-mv ${m.place === "wip" ? "inv-wipmv" : ""}">
          <span class="inv-k">${KIND[m.kind] || m.kind}${m.place === "wip" ? " (בתהליך)" : m.place === "shop" ? " (חנות)" : ""}</span>
          <b class="num ${+m.qty < 0 ? "down" : "up"}" dir="ltr">${+m.qty > 0 ? "+" : ""}${qn(m.qty)}</b>
          <span class="num inv-bal">${m.place === "stock" || m.place === "shop" ? "יתרה " + qn(m.balance) : ""}</span>
          <span class="inv-meta">${when(m.at)} · ${esc(m.by_name || "")}${m.ref_type === "batch" ? ` · אצווה ${esc(m.ref_id)}` : ""}${m.lot ? ` · מנה ${esc(m.lot)}` : ""}${m.expires_on ? ` · תוקף ${esc(m.expires_on)}` : ""}${m.reason ? ` · ${esc(m.reason)}` : ""}</span></div>`).join("")}</div>
        ${(mv || []).length >= 300 ? `<p class="mut">מוצגות 300 התנועות האחרונות. היתרה לפניהן: ${qn(before)}.</p>` : ""}`
        : `<div class="empty">אין עדיין תנועות לפריט הזה.</div>`}`;
    const reload = async () => { ST.ov = null; await item(type, id); };
    const on = (sel, fn) => { const b = $(sel); if (b) b.onclick = fn; };
    on("#aRecv", () => moveSheet(x, "receive", reload));
    on("#aAdj", () => moveSheet(x, "adjust", reload));
    on("#aFz", () => freezeSheet(x, reload));
    on("#aSet", () => settingsSheet(x, s, reload));
  }

  function moveSheet(x, kind, done) {
    const recv = kind === "receive";
    openSheet(`<h3>${recv ? "קבלה ידנית" : "תיקון מלאי"} – ${esc(x.name)}</h3>
      ${recv ? `<p class="mut">רק לסחורה שלא עברה בקבלת סחורה. קבלה רגילה נכנסת לבד מהתעודה.</p>` : `<p class="mut">התיקון נרשם כשורה חדשה עם הסיבה. שום מספר לא נמחק.</p>`}
      ${recv ? "" : `<div class="seg" id="sg"><button type="button" class="on" data-s="-1">יצא / נזרק (−)</button><button type="button" data-s="1">נמצא עוד (+)</button></div>`}
      <label>כמות (${U(x.unit)})<input id="mq" inputmode="decimal" autocomplete="off" class="inv-bignum"></label>
      ${recv ? `<label>מנה (לא חובה)<input id="ml"></label><label>תוקף (לא חובה)<input id="me" type="date"></label>`
             : `<label>סיבה (חובה)<input id="mr" list="mrl" placeholder="נזרק – פג תוקף / נשפך / טעות בקבלה…"></label>
                <datalist id="mrl"><option>נזרק – פג תוקף</option><option>נזרק – פגום</option><option>טעות בקבלה</option><option>נלקח לשימוש בחנות</option></datalist>`}
      <p class="err" id="mx"></p><button class="btn primary mob-big" id="mok" type="button">רישום</button>`);
    let sign = -1;
    $$("#sg button").forEach(b => b.onclick = () => { sign = +b.dataset.s; $$("#sg button").forEach(y => y.classList.toggle("on", y === b)); });
    $("#mok").onclick = async () => {
      const q = INVC.num($("#mq").value);
      if (!(q > 0)) return $("#mx").textContent = "לכתוב כמות גדולה מאפס";
      try {
        await rpc("inv_move", {p_store: STORE.id, p_item_type: x.item_type, p_item_id: String(x.item_id), p_qty: recv ? q : sign * q, p_kind: kind,
          p_reason: recv ? null : $("#mr").value.trim(), p_lot: recv ? $("#ml").value.trim() || null : null, p_expires: recv ? $("#me").value || null : null,
          p_src_key: "ui:" + crypto.randomUUID()});
        closeSheet(); toast("נרשם"); done();
      } catch (e) { $("#mx").textContent = e.message; }
    };
  }

  /* ---------- העברה מטרי לקפוא (0351): חומר גלם או מוצר → פריט קפוא קיים או חדש. עובד = הצעה לבעלים ---------- */
  async function freezeSheet(x, done) {
    const src = x && x.item_type !== "packaging" ? {type: x.item_type === "product" ? "product" : "raw", id: String(x.item_id), name: x.name} : null;
    openSheet(`<h3>העברה לקפוא${src ? " – " + esc(src.name) : ""}</h3>
      <p class="mut">יורד מהטרי ונכנס לקפוא באותה פעולה. טרי שלא מנוהל במלאי – נרשמת רק הכניסה לקפוא.${isBoss() ? "" : " נשלח לאישור הבעלים."}</p>
      ${src ? "" : `<label>מהטרי<input id="fs" placeholder="שם או קוד" autocomplete="off"></label><div class="list" id="fsl"></div>`}
      <label>לקפוא<input id="fq" placeholder="שם או קוד" autocomplete="off"></label><div class="list" id="fl"></div>
      <div id="fnew" hidden><label>שם הפריט הקפוא החדש<input id="fnn" autocomplete="off"></label><label>קוד (לא חובה)<input id="fnc" inputmode="numeric" autocomplete="off"></label></div>
      <label>ק"ג<input id="fk" inputmode="decimal" class="inv-bignum"></label>
      <label>תוקף בקפוא (לא חובה)<input id="fe" type="date"></label>
      <label>הערה (לא חובה)<input id="fn" placeholder="מי ומתי"></label>
      <p class="err" id="fx"></p><button class="btn primary mob-big" id="fok" type="button" disabled>${isBoss() ? "העברה לקפוא" : "שליחה לאישור"}</button>`);
    let from = src, to = null, isNew = false;
    const ok = () => { $("#fok").disabled = !((to || (isNew && $("#fnn").value.trim())) && (from || !src)); };
    const tag = i => `${i.type === "raw" ? "חומר גלם" : "קופה"}${i.tracked === false ? " · לא מנוהל" : i.on_hand != null ? " · " + qn(i.on_hand) + " ק\"ג" : ""}`;
    const search = (inp, list, side, pick, extra) => {
      let seq = 0;
      const draw = async () => {
        const q = $(inp).value.trim(), my = ++seq;
        let rows = [];
        if (q.length > 1) { try { rows = await rpc("inv_freeze_items", {p_store: STORE.id, p_q: q, p_side: side}); } catch (e) { $("#fx").textContent = e.message; } }
        if (my !== seq) return;
        $(list).innerHTML = rows.slice(0, 8).map((i, k) => `<button type="button" class="row" data-k="${k}"><span>${esc(i.name)}<br><span class="mut inv-sub">${tag(i)}</span></span><b class="num">${esc(i.code || (i.type === "product" ? i.id : ""))}</b></button>`).join("")
          + (extra && q.length > 1 ? `<button type="button" class="row" data-new="1"><span>+ פריט קפוא חדש: "${esc(q)}"</span></button>` : "");
        $$(list + " [data-k]").forEach(b => b.onclick = () => { pick(rows[+b.dataset.k]); $(inp).value = rows[+b.dataset.k].name; $(list).innerHTML = ""; ok(); });
        const nb = $(list + " [data-new]"); if (nb) nb.onclick = () => { extra(q); $(list).innerHTML = ""; ok(); };
      };
      $(inp).oninput = draw;
    };
    if (!src) search("#fs", "#fsl", "from", i => { from = i; });
    search("#fq", "#fl", "to", i => { to = i; isNew = false; $("#fnew").hidden = true; },
      q => { to = null; isNew = true; $("#fnew").hidden = false; $("#fnn").value = /קפוא/.test(q) ? q : q + " קפוא"; });
    $("#fnn").oninput = ok;
    $("#fok").onclick = async () => {
      const kg = INVC.num($("#fk").value);
      if (!(kg > 0)) return $("#fx").textContent = "לכתוב משקל";
      try {
        const r = await rpc("inv_freeze_move", {p_store: STORE.id, p_from_type: from ? from.type : null, p_from_id: from ? String(from.id) : null,
          p_to_type: to ? to.type : null, p_to_id: to ? String(to.id) : null, p_kg: kg, p_expires: $("#fe").value || null,
          p_note: $("#fn").value.trim() || null, p_new_name: isNew ? $("#fnn").value.trim() : null, p_new_code: isNew ? $("#fnc").value.trim() || null : null,
          p_lot: null, p_photo: null, p_ref: "ui:" + crypto.randomUUID(), p_via: "app"});
        closeSheet(); ST.ov = null;
        toast(r.status === "proposed" ? "נשלח לאישור הבעלים" : r.warn ? "הועבר. " + r.warn : `הועבר: ${qn(r.kg)} ק"ג → ${r.to}`);
        done && done();
      } catch (e) { $("#fx").textContent = e.message; }
    };
  }

  /* ---------- הקפאות: ממתינות לאישור + אחרונות, עם ביטול ---------- */
  async function freezesView() {
    const v = $("#v"); v.innerHTML = head("הקפאות – מטרי לקפוא", true) + `<div class="empty">טוען…</div>`;
    let L; try { L = await rpc("inv_freeze_list", {p_store: STORE.id, p_days: 30}); } catch (e) { v.innerHTML = head("הקפאות", true) + `<p class="err">${esc(e.message)}</p>`; return; }
    const owner = ROLE === "owner";
    const STH = {proposed: "ממתין לאישור", done: "בוצע", cancelled: "בוטל", rejected: "נדחה"};
    const row = f => `<div class="row inv-row ${f.status === "proposed" ? "warn" : f.status === "done" ? "" : "mut"}">
      <span><b class="num">${qn(f.kg)} ק"ג</b> ${f.from_name ? esc(f.from_name) + " ← " : ""}<b>${esc(f.to_name)}</b>${f.to_code ? ` <span class="mut num">${esc(f.to_code)}</span>` : ""}
        <br><span class="mut inv-sub">${STH[f.status] || f.status} · ${when(f.created_at)} · ${esc(f.created_name || "")}${f.expires_on ? " · תוקף " + esc(f.expires_on) : ""}${f.wip && +f.wip.kg > 0 ? ` · ירד מ"בתהליך" ${qn(f.wip.kg)} ק"ג` : f.from_type && !f.from_out ? " · רק כניסה (הטרי לא מנוהל)" : ""}${f.note ? " · " + esc(f.note) : ""}${f.undo_reason ? " · " + esc(f.undo_reason) : ""}</span></span>
      <span>${f.status === "proposed" && owner ? `<button class="btn primary" data-ok="${f.id}" type="button">אישור</button><button class="btn" data-no="${f.id}" type="button">דחייה</button>`
        : f.status === "done" && isBoss() ? `<button class="btn" data-un="${f.id}" type="button">ביטול</button>` : ""}</span></div>`;
    v.innerHTML = head("הקפאות – מטרי לקפוא", true) + `
      <div class="inv-nav"><button class="btn primary mob-big" id="fzNew" type="button">העברה לקפוא</button></div>
      ${L.length ? `<div class="list">${L.map(row).join("")}</div>` : `<div class="empty">אין הקפאות ב־30 הימים האחרונים.</div>`}`;
    $("#fzNew").onclick = () => freezeSheet(null, freezesView);
    const act = async (fn, a, msg) => { try { await rpc(fn, a); ST.ov = null; toast(msg); freezesView(); } catch (e) { toast(e.message); } };
    $$("[data-ok]").forEach(b => b.onclick = () => act("inv_freeze_approve", {p_id: +b.dataset.ok}, "אושר ובוצע"));
    $$("[data-no]").forEach(b => b.onclick = () => { const why = prompt("סיבה לדחייה (לא חובה)") ; act("inv_freeze_reject", {p_id: +b.dataset.no, p_reason: why || null}, "נדחה"); });
    $$("[data-un]").forEach(b => b.onclick = () => { const why = prompt("לבטל את ההקפאה? הקפוא יורד והטרי חוזר. סיבה:"); if (why === null) return; act("inv_freeze_cancel", {p_id: +b.dataset.un, p_reason: why || null}, "בוטל"); });
  }

  async function suppliers() {
    try { const {data, error} = await sb.from("suppliers").select("*").limit(1000); if (error) return []; return (data || []).map(s => ({id: s.id, name: s.name || s.title || s.id})); }
    catch { return []; }
  }

  async function settingsSheet(x, s, done) {
    const sups = await suppliers();
    openSheet(`<h3>הגדרות מלאי – ${esc(x.name)}</h3>
      <label>יחידה<select id="su"><option value="kg" ${(s.unit || x.unit) === "kg" ? "selected" : ""}>ק"ג</option><option value="unit" ${(s.unit || x.unit) === "unit" ? "selected" : ""}>יחידות</option></select></label>
      <label>מינימום – מתחת לזה התראה<input id="sm" inputmode="decimal" value="${s.min_qty ?? ""}"></label>
      <label>מזמינים בכפולות של<input id="sp" inputmode="decimal" value="${s.pack_qty ?? ""}" placeholder="למשל 10 (קרטון של 10 ק&quot;ג)"></label>
      <label>שם האריזה בהזמנה<input id="sn" value="${esc(s.pack_name || "")}" placeholder="קרטון / שק / גליל"></label>
      <label>ספק להזמנה<select id="ss"><option value="">—</option>${sups.map(p => `<option value="${esc(p.id)}" ${p.id === s.supplier_id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
      ${sups.length ? "" : `<p class="mut">רשימת הספקים תופיע כשמודול קבלת הסחורה פעיל.</p>`}
      <label>הקוד אצל הספק<input id="sc" value="${esc(s.supplier_code || "")}"></label>
      ${x.item_type === "product" ? `<label class="inv-chk"><input type="checkbox" id="st" ${s.tracked !== false ? "checked" : ""}> מנוהל במלאי (מכירה בקופה יורדת ממנו)</label>` : ""}
      <p class="err" id="sx"></p><button class="btn primary mob-big" id="sok" type="button">שמירה</button>`);
    $("#sok").onclick = async () => {
      const row = {tenant_id: STORE.tenant_id, store_id: STORE.id, item_type: x.item_type, item_id: String(x.item_id), unit: $("#su").value,
        min_qty: INVC.num($("#sm").value), pack_qty: INVC.num($("#sp").value) || null, pack_name: $("#sn").value.trim() || null,
        supplier_id: $("#ss").value || null, supplier_code: $("#sc").value.trim() || null, tracked: $("#st") ? $("#st").checked : true};
      const {error} = await sb.from("stock_settings").upsert(row);
      if (error) return $("#sx").textContent = error.message;
      closeSheet(); toast("נשמר"); done();
    };
  }

  /* ---------- בתהליך ---------- */
  /* אצוות פתוחות (מתכון / פירוק, 0020) – מוצגות בלשונית "טריים" רק כשיש כאלה */
  async function wipSection(el, list) {
    if (!list.length) { el.innerHTML = ""; return; }
    const [all, ov] = await Promise.all([loadProducts(), overview()]);
    const pn = plu => { const p = all.find(y => String(y.plu) === String(plu)); return p ? pname(p) : "מוצר " + plu; };
    const iname = (t, id) => (ov.find(o => o.item_type === t && String(o.item_id) === String(id)) || {}).name || id;
    el.innerHTML = `<h3>אצוות פתוחות – מתכון ופירוק</h3>` + (list.length ? `<div class="mob-list">${list.map((b, i) => {
      const fc = b.forecast, packed = {}; (b.packed || []).forEach(p => packed[p.plu] = p);
      return `<div class="pcard inv-wip"><div class="pc-h"><b>אצווה ${esc(b.batch)}</b><span>${esc(b.title || "")} · נפתחה ${when(b.opened_at)}</span></div>
        <div class="inv-in">נכנס: ${b.inputs.map(x => `${esc(iname(x.item_type, x.item_id))} ${Q(x.qty, x.unit)}`).join(" · ") || "עוד לא נסרק"}</div>
        <table class="inv-t"><thead><tr><th>מוצר</th><th>צפוי</th><th>נארז עד עכשיו</th></tr></thead><tbody>
        ${fc.outputs.map(o => `<tr><td>${esc(pn(o.plu))}</td><td class="num">${qn(o.kg)}</td><td class="num">${packed[o.plu] ? qn(packed[o.plu].kg) + ` (${packed[o.plu].n})` : "—"}</td></tr>`).join("")
          || `<tr><td colspan="3" class="mut">אין תפוקה צפויה (המתכון/הפירוק לא הגדיר)</td></tr>`}
        <tr class="inv-loss"><td>פחת צפוי</td><td class="num">${qn(fc.loss_kg)}</td><td></td></tr></tbody></table>
        ${isBoss() || ROLE === "worker" ? `<button class="btn amber mob-big" data-close="${i}" type="button">סגירה במשקל בפועל</button>` : ""}</div>`; }).join("")}</div>`
      : `<div class="empty">אין אצוות פתוחות. אצווה נפתחת כשסורקים חומר גלם להוצאה לייצור.</div>`);
    el.querySelectorAll("[data-close]").forEach(btn => btn.onclick = () => closeSheet2(list[+btn.dataset.close], pn));
  }
  function closeSheet2(b, pn) {
    const packed = {}; (b.packed || []).forEach(p => packed[p.plu] = p);
    const outs = b.forecast.outputs.map(o => ({plu: o.plu, kg: packed[o.plu] ? packed[o.plu].kg : ""}));
    openSheet(`<h3>סגירת אצווה ${esc(b.batch)}</h3>
      <p class="mut">המשקל הקובע הוא השקילה באריזה. מה שנארז במכונה כבר מולא; תפזורת לדלפק או שקילה אחרי הקפאה – להוסיף ידנית.</p>
      <div id="co">${outs.map((o, i) => `<label>${esc(pn(o.plu))} <span class="mut">(צפוי ${qn(b.forecast.outputs[i].kg)})</span><input data-o="${esc(o.plu)}" inputmode="decimal" value="${o.kg}"></label>`).join("")}</div>
      <div class="what" id="cr"></div><p class="err" id="cx"></p>
      <button class="btn amber mob-big" id="cok" type="button">סגירה</button>`);
    const read = () => $$("#co [data-o]").map(i => ({plu: i.dataset.o, kg: INVC.num(i.value) || 0}));
    const show = () => { const r = INVC.closeResult(b.forecast.in_kg, b.expected, read());
      $("#cr").innerHTML = `נכנס <b class="num">${qn(r.in_kg)}</b> · יצא <b class="num">${qn(r.out_kg)}</b> · פחת <b class="num">${qn(r.loss_kg)}</b> (צפוי ${qn(r.expected_loss_kg)})${r.yield_pct != null ? ` · תפוקה <b class="num">${r.yield_pct}%</b>` : ""}`; };
    $$("#co input").forEach(i => i.oninput = show); show();
    $("#cok").onclick = async () => {
      try { const r = await rpc("inv_wip_close", {p_store: STORE.id, p_batch: b.batch, p_outputs: read().filter(o => o.kg > 0)});
        closeSheet(); toast(`נסגרה. פחת ${qn(r.result.loss_kg)} ק"ג`); ST.ov = null; have("fresh"); }
      catch (e) { $("#cx").textContent = e.message; }
    };
  }

  /* ---------- ספירת מלאי (בטלפון: סריקה או הקלדה) ---------- */
  async function counts(id) {
    const v = $("#v");
    if (id) return countRun(+id);
    v.innerHTML = head("ספירה", true) + `<div class="empty">טוען…</div>`;
    const {data, error} = await sb.from("stock_counts").select("id,title,status,started_at,closed_at,report" + (FRESH_COUNT ? ",mode" : "")).eq("store_id", STORE.id).order("started_at", {ascending: false}).limit(30);
    if (error) throw error;
    const open = data.filter(c => c.status === "open"), done = data.filter(c => c.status === "closed");
    const freshOpen = open.some(c => c.mode === "fresh");
    v.innerHTML = head("ספירה", true) + `
      ${isBoss() ? `<div class="inv-nav"><a class="btn" href="#inventory:opening">מלאי פתיחה ודוח אריזה</a></div>` : ""}
      ${open.map(c => `<a class="row" href="#inventory:count:${c.id}"><span><b>${esc(c.title)}</b><br><span class="mut">נפתחה ${when(c.started_at)}</span></span><span class="btn amber">להמשיך לספור</span></a>`).join("")}
      ${FRESH_COUNT && isBoss() && !freshOpen ? `<button class="btn amber mob-big inv-fr-go" id="cfresh" type="button">ספירת טריים – סריקה מהירה<br><span class="inv-sub">סורקים כל מגש, פלסטון ותפזורת – ובסוף "זה מה שיש לי עכשיו"</span></button>` : ""}
      ${isBoss() ? `<h3>ספירה חדשה</h3><div class="inv-nav">${["אחרי חגי תשרי", "אחרי פסח–שבועות", "סוף שנה 31/12", "ספירת תבלינים", "ספירת אריזות"].map(t => `<button class="btn" data-t="${t}" type="button">${t}</button>`).join("")}</div>` : ""}
      ${done.length ? `<h3>ספירות שנסגרו</h3>${done.map(c => `<a class="row" href="#inventory:gaps:${c.id}"><span>${esc(c.title)}<br><span class="mut">${when(c.closed_at)}</span></span><b>${(c.report && c.report.with_gap) || 0} פערים</b></a>`).join("")}` : ""}`;
    $$("[data-t]").forEach(b => b.onclick = async () => {
      const t = b.dataset.t, types = /תבלינים/.test(t) ? ["raw"] : /אריזות/.test(t) ? ["packaging"] : ["raw", "product", "packaging"];
      try { const r = await rpc("inv_count_start", {p_store: STORE.id, p_title: t, p_reason: t, p_types: types}); location.hash = "#inventory:count:" + r.id; }
      catch (e) { toast(e.message); }
    });
    const cf = $("#cfresh"); if (cf) cf.onclick = async () => {
      try { const r = await rpc("inv_fresh_start", {p_store: STORE.id, p_title: null}); location.hash = "#inventory:count:" + r.id; }
      catch (e) { toast(e.message); }
    };
  }
  let SI = null;   // פריטי ספק (0010) לזיהוי ברקוד של קרטון
  async function supplierItems() {
    if (SI) return SI;
    try { const {data} = await sb.from("supplier_items").select("*").limit(5000); SI = data || []; } catch { SI = []; }
    return SI;
  }
  async function findItem(code, ov) {
    const q = String(code).trim();
    const byName = ov.filter(o => !/^\d+$/.test(q) && String(o.name).includes(q));
    if (byName.length) return byName;
    const plu = INVC.pluOfCode(q);
    const prod = plu != null ? ov.filter(o => o.item_type === "product" && +o.item_id === plu) : [];
    if (prod.length) return prod;
    const all = await loadProducts();
    const p = all.find(x => x.barcode === q || (plu != null && x.plu === plu));
    if (p) return [{item_type: "product", item_id: String(p.plu), name: pname(p), unit: "kg", on_hand: 0}];
    const si = (await supplierItems()).filter(s => ["barcode", "code", "supplier_code", "item_code", "ean"].some(k => s[k] != null && String(s[k]) === q));
    const raws = si.map(s => ov.find(o => o.item_type !== "product" && String(o.item_id) === String(s.raw_material_id))).filter(Boolean);
    return [...new Set(raws)];
  }
  async function countRun(id) {
    const v = $("#v"); v.innerHTML = head("ספירה", "count") + `<div class="empty">טוען…</div>`;
    const [{data: c}, {data: lines}, ov] = await Promise.all([
      sb.from("stock_counts").select("*").eq("id", id).single(),
      sb.from("stock_count_lines").select("*").eq("count_id", id).order("counted_at", {ascending: false}), overview(true)]);
    if (!c) { v.innerHTML = `<p class="mut">הספירה לא נמצאה</p>`; return; }
    if (c.status !== "open") { location.hash = "#inventory:gaps:" + id; return; }
    if (c.mode === "fresh") return freshRun(c);
    const nm = l => (ov.find(o => o.item_type === l.item_type && String(o.item_id) === String(l.item_id)) || {}).name || l.item_id;
    v.innerHTML = head(c.title, "count") + `<div class="mob">
      <div id="cam"></div>
      <input type="search" id="cq" placeholder="או לחפש פריט בשם" autocomplete="off"><div class="list" id="cl"></div>
      <h3>נספרו ${lines.length} פריטים</h3>
      <div class="list">${lines.map(l => `<button type="button" class="row" data-i="${l.item_type}|${esc(l.item_id)}"><span>${esc(nm(l))}<br><span class="mut inv-sub">${esc(l.counted_name || "")} · ${when(l.counted_at)}</span></span><b>${Q(l.counted, l.unit)}</b></button>`).join("")}</div>
      ${isBoss() ? `<div class="tbar"><button class="btn" id="cc" type="button">ביטול</button><button class="btn amber mob-big" id="cz" type="button">סגירת הספירה ודוח פערים</button></div>` : ""}</div>`;
    const pick = x => qtySheet(c, x, () => countRun(id));
    const show = rows => { $("#cl").innerHTML = rows.slice(0, 12).map((x, i) => `<button type="button" class="row" data-k="${i}"><span>${esc(x.name)}<br><span class="mut inv-sub">${catName(x.category)}</span></span><b>${Q(x.on_hand, x.unit)}</b></button>`).join("");
      $$("#cl [data-k]").forEach(b => b.onclick = () => { camStop(); pick(rows[+b.dataset.k]); }); };
    camBox($("#cam"), async code => {
      const r = await findItem(code, ov.filter(o => c.item_types.includes(o.item_type)));
      if (r.length === 1) { camStop(); pick(r[0]); } else if (r.length) show(r); else toast("לא זוהה: " + code + ". אפשר לחפש בשם");
    }, "סורקים ברקוד של מוצר או של קרטון");
    $("#cq").oninput = e => { const q = e.target.value.trim(); show(q ? ov.filter(o => c.item_types.includes(o.item_type) && String(o.name).includes(q)) : []); };
    $$("[data-i]").forEach(b => b.onclick = () => { const [t, i] = b.dataset.i.split("|"); camStop(); pick(ov.find(o => o.item_type === t && String(o.item_id) === i) || {item_type: t, item_id: i, name: i, unit: "kg"}); });
    const cz = $("#cz"); if (cz) cz.onclick = async () => {
      if (!confirm("לסגור את הספירה? ההפרשים יירשמו כתנועות ספירה. פריט שלא נספר לא משתנה.")) return;
      try { camStop(); await rpc("inv_count_close", {p_count: id}); ST.ov = null; location.hash = "#inventory:gaps:" + id; } catch (e) { toast(e.message); }
    };
    const cc = $("#cc"); if (cc) cc.onclick = async () => {
      if (!confirm("לבטל את הספירה? שום דבר לא יירשם במלאי.")) return;
      try { camStop(); await rpc("inv_count_cancel", {p_count: id}); location.hash = "#inventory:count"; } catch (e) { toast(e.message); }
    };
  }
  /* ---------- ספירת טריים: סריקה רציפה בלי שאלת כמות (0244) ----------
     כל מדבקה = מגש (ק"ג מהברקוד). אותה מדבקה פעמיים → שואלים "מגש נוסף זהה?". תפזורת: שוקלים במשקל הדלפק
     ומדפיסים מדבקה (נסרקת כרגיל), או "תפזורת" ומקלידים ק"ג. בסוף "זה מה שיש לי עכשיו" – נכון לרגע הספירה. */
  const norm = s => String(s || "").replace(/["'״׳\s-]/g, "");
  async function freshRun(c) {
    const v = $("#v"); let S = {items: [], recent: [], missing: []}, pick = null;
    v.innerHTML = head(c.title, "count") + `<div class="mob inv-fr">
      <p class="mut">סורקים כל מגש ופלסטון – בלי להקליד כמות. רגע הספירה: <b class="num">${when(c.started_at)}</b>. מה שנארז או נמכר אחרי – נשאר מעל.</p>
      <div id="cam"></div>
      <div id="fmsg" class="inv-fmsg" aria-live="polite"></div>
      <div id="fsum"></div>
      <div class="tbar"><button class="btn" id="fbulk" type="button">+ תפזורת</button><button class="btn" id="fundo" type="button">ביטול סריקה אחרונה</button></div>
      <h3>לפי מוצר</h3><div class="list" id="flist"></div>
      <div id="fpal"></div>
      ${isBoss() ? `<div class="tbar"><button class="btn" id="cc" type="button">ביטול הספירה</button><button class="btn amber mob-big" id="fz" type="button">זה מה שיש לי עכשיו</button></div>` : ""}</div>`;
    const say = (html, cls) => { const m = $("#fmsg"); if (m) { m.className = "inv-fmsg " + (cls || ""); m.innerHTML = html; } };
    const qty = x => x.unit === "unit" ? Q(x.units, "unit") : Q(x.kg, "kg");
    const draw = () => {
      const trays = S.items.reduce((a, x) => a + (+x.trays || 0), 0), kg = S.items.reduce((a, x) => a + (x.unit === "kg" ? +x.kg || 0 : 0), 0);
      $("#fsum").innerHTML = `<div class="kpis"><div class="kpi"><span class="k">מגשים</span><b class="num">${trays}</b></div>
        <div class="kpi"><span class="k">ק"ג</span><b class="num">${qn(INVC.r3(kg))}</b></div><div class="kpi"><span class="k">מוצרים</span><b class="num">${S.items.length}</b></div></div>`;
      $("#flist").innerHTML = S.items.map(x => `<div class="row"><span>${esc(x.name)}<br><span class="mut inv-sub"><span class="num">${x.trays}</span> מגשים${+x.bulk_kg ? ` · תפזורת <span class="num">${qn(x.bulk_kg)}</span> ק"ג` : ""}${+x.late ? ` · <span class="num">${x.late}</span> כבר נכנסו אחרי רגע הספירה` : ""}</span></span><b>${qty(x)}</b></div>`).join("")
        || `<div class="empty">עוד לא נסרק כלום</div>`;
      const pal = S.pallets || [];
      $("#fpal").innerHTML = pal.length ? `<h3>פלסטונים</h3><div class="list">${pal.map(p => `<div class="row"><span>${esc(p.fam || "")}${p.sup ? ` · ${esc(p.sup)}` : ""}<br><span class="mut inv-sub">${LAYER[p.layer] || ""}${+p.no_kg ? ` · <span class="num">${p.no_kg}</span> בלי משקל` : ""}</span></span><b><span class="num">${p.n}</span> · <span class="num">${qn(p.kg)}</span> ק"ג</b></div>`).join("")}</div>` : "";
      const l = S.recent[0], u = $("#fundo");
      u.disabled = !l; u.textContent = l ? `ביטול: ${l.name} ${l.src === "bulk" ? "(תפזורת)" : ""}` : "ביטול סריקה אחרונה";
    };
    const load = async () => { S = await rpc("inv_fresh_state", {p_count: c.id}); draw(); };
    const scan = async (code, again) => {
      try {
        const r = await rpc("inv_fresh_scan", {p_count: c.id, p_code: code, p_again: !!again});
        if (r.status === "dup") {
          if (navigator.vibrate) navigator.vibrate([90, 60, 90]);
          say(`<b>${esc(r.name)}</b> – המדבקה הזו כבר נסרקה (${when(r.at)}).<br><button class="btn amber" id="fagain" type="button">זה מגש נוסף זהה – לספור</button>`, "warn");
          $("#fagain").onclick = () => scan(code, true); return;
        }
        if (r.status === "unknown" && await pallet(code, false)) return;
        if (r.status === "unknown") { say(`לא זוהה: <span class="num" dir="ltr">${esc(code)}</span>${r.plu ? ` – קוד <span class="num">${r.plu}</span> לא בקופה` : ""}. אפשר "+ תפזורת" ולבחור מוצר`, "bad"); return; }
        say(`✓ <b>${esc(r.name)}</b> ${r.unit === "unit" ? "יחידה" : `<span class="num">${qn(r.kg)}</span> ק"ג`}${r.warn ? `<br><span class="tag warn">${esc(r.warn)}</span>` : ""}`, "ok");
        await load();
      } catch (e) { say(esc(e.message), "bad"); }
    };
    // פלסטון: מפענחים כמו במסך הייצור (PX, pscan_cfg). שני ברקודים של אותו פלסטון (תוך 30 שנ׳) – השני משלים את המשקל.
    let PXC = null, lastPal = null;
    const pxCfg = async () => {
      if (PXC) return PXC;
      const d = await rpc("pscan_cfg", {p_store: STORE.id});
      return PXC = Object.assign({}, d, {products: (d.products || []).concat(d.rule_products || [])});
    };
    const pallet = async (code, again, use) => {
      if (typeof PX === "undefined") return false;
      let C; try { C = await pxCfg(); } catch (e) { say(`לא זוהה: <span class="num" dir="ltr">${esc(code)}</span>. לסריקת פלסטונים צריך הרשאה למסך הייצור`, "bad"); return true; }
      let rec = null, rep = null;
      if (use) { rec = use.rec; rep = use.rep; }
      else {
        if (lastPal && !(+lastPal.kg > 0) && Date.now() - lastPal.at < 30000) {
          const p2 = PX.bestCode(C, [lastPal.code, code]), r2 = p2 && p2.kind !== "unknown" ? PX.record(C, p2) : null;
          if (r2 && r2.code === lastPal.rcode && +r2.kg > 0) { rec = r2; rep = lastPal.id; }
        }
        if (!rec) { const p1 = PX.bestCode(C, [code]); rec = p1 && p1.kind !== "unknown" ? PX.record(C, p1) : null; }
      }
      if (!rec) return false;
      try {
        const r = await rpc("inv_fresh_pallet", {p_count: c.id, p_again: !!again, p_replace: rep,
          p: {code: rec.code, name: rec.name, sup: rec.sup, kg: rec.kg, lot: rec.lot, expiry: rec.expiry, crate_key: PX.crateKey(rec)}});
        if (r.status === "dup") {
          if (navigator.vibrate) navigator.vibrate([90, 60, 90]);
          say(`<b>${esc(r.name)}</b> – הפלסטון הזה כבר נסרק בספירה (${when(r.at)}).<br><button class="btn amber" id="fagain" type="button">זה פלסטון נוסף זהה – לספור</button>`, "warn");
          $("#fagain").onclick = () => pallet(code, true, {rec, rep}); return true;
        }
        lastPal = {id: r.id, code, rcode: rec.code, kg: r.kg, at: Date.now()};
        say(`✓ פלסטון <b>${esc(r.name)}</b>${r.sup ? ` · ${esc(r.sup)}` : ""} ${+r.kg ? `<span class="num">${qn(r.kg)}</span> ק"ג` : ""}<br><span class="tag ${r.layer === "raw" ? "" : "warn"}">${LAYER[r.layer] || ""}${r.scanned_at ? ` · נסרק בייצור ${when(r.scanned_at)}${r.worker ? " · " + esc(r.worker) : ""}` : ""}</span>${r.warn ? `<br><span class="tag warn">${esc(r.warn)}</span>` : ""}`, "ok");
        await load();
      } catch (e) { say(esc(e.message), "bad"); }
      return true;
    };
    // סריקה כשחלון התפזורת פתוח = בחירת המוצר שם
    camBox($("#cam"), code => { if (pick && $("#bq")) return pick(code); pick = null; scan(code); }, "סורקים מדבקה של מגש / פלסטון");
    await load();
    $("#fundo").onclick = async () => {
      const l = S.recent[0]; if (!l) return;
      if (!confirm(`לבטל את הסריקה: ${l.name}${l.unit === "kg" && +l.kg ? " " + qn(l.kg) + ' ק"ג' : ""}?`)) return;
      try { await rpc("inv_fresh_undo", {p_count: c.id, p_scan: l.id}); say("הסריקה בוטלה"); await load(); } catch (e) { say(esc(e.message), "bad"); }
    };
    $("#fbulk").onclick = () => bulkSheet(c, f => { pick = f; }, async () => { pick = null; await load(); });
    const cc = $("#cc"); if (cc) cc.onclick = async () => {
      if (!confirm("לבטל את ספירת הטריים? שום דבר לא יירשם במלאי.")) return;
      try { camStop(); await rpc("inv_count_cancel", {p_count: c.id}); location.hash = "#inventory:count"; } catch (e) { toast(e.message); }
    };
    const fz = $("#fz"); if (fz) fz.onclick = async () => {
      try { S = await rpc("inv_fresh_state", {p_count: c.id, p_full: true}); draw(); closeFresh(c, S); } catch (e) { say(esc(e.message), "bad"); }
    };
  }
  // תפזורת: בוחרים מוצר (חיפוש בשם / סריקת ברקוד המוצר) ומקלידים כמות
  async function bulkSheet(c, setPick, done) {
    const all = await loadProducts();
    let sel = null;
    openSheet(`<h3>תפזורת</h3><p class="mut">עדיף: לשקול במשקל הדלפק, להדפיס מדבקה ולסרוק אותה. או – לבחור מוצר ולכתוב כמה יש.</p>
      <input type="search" id="bq" placeholder="שם המוצר או קוד – או לסרוק את הברקוד שלו" autocomplete="off"><div class="list" id="bl"></div>
      <div id="bsel"></div><p class="err" id="bx"></p>`);
    const choose = p => {
      sel = p; const u = p.pos && p.pos.weighable === false ? "unit" : "kg";
      $("#bl").innerHTML = ""; $("#bsel").innerHTML = `<p><b>${esc(pname(p))}</b> <span class="mut num">${p.plu}</span></p>
        <label class="mut">כמה יש? (${U(u)})</label><input id="bk" inputmode="decimal" class="inv-bignum" autocomplete="off">
        <button class="btn primary mob-big" id="bok" type="button">הוספה לספירה</button>`;
      setTimeout(() => $("#bk") && $("#bk").focus(), 50);
      const save = async () => {
        const q = INVC.num($("#bk").value);
        if (!(q > 0)) return $("#bx").textContent = "לכתוב כמות (יותר מ-0)";
        try { await rpc("inv_fresh_bulk", {p_count: c.id, p_plu: p.plu, p_qty: q}); closeSheet(); setPick(null); toast("נוסף: " + pname(p)); done(); }
        catch (e) { $("#bx").textContent = e.message; }
      };
      $("#bok").onclick = save; $("#bk").onkeydown = e => { if (e.key === "Enter") save(); };
    };
    const byCode = code => { const plu = INVC.pluOfCode(code); return all.find(p => p.barcode === String(code).trim() || (plu != null && p.plu === plu)); };
    setPick(code => { const p = byCode(code); if (p) choose(p); else $("#bx").textContent = "לא נמצא מוצר לברקוד " + code; });
    $("#bq").oninput = e => {
      const q = norm(e.target.value); $("#bx").textContent = "";
      const rows = !q ? [] : /^\d+$/.test(q) ? all.filter(p => String(p.plu).startsWith(q) || String(p.barcode || "") === q)
        : all.filter(p => norm(pname(p)).includes(q));
      $("#bl").innerHTML = rows.slice(0, 10).map((p, i) => `<button type="button" class="row" data-b="${i}"><span>${esc(pname(p))}</span><b class="num">${p.plu}</b></button>`).join("");
      $$("#bl [data-b]").forEach(b => b.onclick = () => choose(rows[+b.dataset.b]));
    };
    $("#bq").onkeydown = e => { if (e.key === "Enter") { const p = byCode(e.target.value); if (p) choose(p); } };
  }
  // סגירה: טריים שלא נספרו – לאפס או להשאיר (ברירת מחדל: להשאיר)
  const LAYER = {raw: "חומר גלם – לא נסרק בייצור", wip: "בתהליך – נסרק בייצור", wip_closed: "בתהליך – נמצא שלם (הקבוצה שלו נסגרה, תיפתח מחדש)", stock: "מלאי"};
  function closeFresh(c, S) {
    const miss = S.missing || [], bw = (S.bulk_wip || []).filter(b => b.grp), mr = S.missing_raw || [], mw = S.missing_wip || [];
    const allBtn = k => `<div class="tbar"><button class="btn" data-all="${k}" type="button">לסמן הכול</button></div>`;
    openSheet(`<h3>זה מה שיש לי עכשיו</h3>
      <p>נספרו <b class="num">${S.items.length}</b> מוצרים. המלאי שלהם יתיישר לפי מה שנספר, נכון לרגע הספירה (<span class="num">${when(c.started_at)}</span>). מה שנארז או נמכר אחרי – נשאר מעל.</p>
      ${miss.length ? `<h3>מוצרים טריים שלא נספרו (${miss.length})</h3><p class="mut">במערכת יש להם מלאי. לסמן את מה שבאמת אין בחנות – יתאפס. מה שלא מסומן – נשאר כמו שהוא.</p>
        <div class="list inv-miss">${miss.map(m => `<label class="row"><span><input type="checkbox" data-z="${m.plu}"> ${esc(m.name)}</span><b>${Q(m.level, m.unit)}</b></label>`).join("")}</div>
        ${allBtn("z")}` : `<p class="mut">כל הטריים שיש להם מלאי – נספרו.</p>`}
      ${bw.length ? `<h3>תפזורת שנספרת כ"בתהליך"</h3><p class="mut">יוצאת מפלסטון שבעבודה – נרשמת כתוצר שלו, הפלסטון נסגר, והכמות נשארת ב"בתהליך" עד שתיארז.</p>
        <div class="list">${bw.map(b => `<div class="row"><span>${esc(b.name)} <span class="mut num">${b.plu}</span><br><span class="mut inv-sub">${esc(b.gname || "")}${b.open ? "" : " · נסגר היום"}</span></span><b><span class="num">${qn(b.kg)}</span> ק"ג</b></div>`).join("")}</div>` : ""}
      ${mr.length ? `<h3>פלסטונים שלא נספרו – חומר גלם (${mr.length})</h3><p class="mut">במערכת עוד יש מהם. לסמן מה שכבר אין – יתאפס. מה שלא מסומן נשאר כמו שהוא.</p>
        <div class="list inv-miss">${mr.map(m => `<label class="row"><span><input type="checkbox" data-zf="${esc(m.fam)}"> ${esc(m.fam)}</span><b><span class="num">${m.n}</span> פלסטונים${+m.kg ? ` · <span class="num">${qn(m.kg)}</span> ק"ג` : ""}</b></label>`).join("")}</div>${allBtn("zf")}` : ""}
      ${mw.length ? `<h3>בתהליך שלא נספר (${mw.length})</h3><p class="mut">פלסטונים שבעבודה, ולא נסרק מהם כלום ולא נספרה מהם תפזורת. לסמן מה שכבר אין – ייסגר (מה שנשאר נרשם כפחת).</p>
        <div class="list inv-miss">${mw.map(m => `<label class="row"><span><input type="checkbox" data-zg="${m.grp}"> ${esc(m.name || "")}${m.opt ? ` · ${esc(m.opt)}` : ""}<br><span class="mut inv-sub">${esc(m.sup || "")} · ${when(m.at)}${m.n > 1 ? ` · <span class="num">${m.n}</span> פלסטונים` : ""}</span></span><b>נשאר בערך <span class="num">${qn(m.left_kg)}</span> ק"ג</b></label>`).join("")}</div>${allBtn("zg")}` : ""}
      <p class="err" id="zx"></p><button class="btn amber mob-big" id="zok" type="button">לסגור את הספירה</button>`);
    $$("[data-all]").forEach(b => b.onclick = () => $$(`[data-${b.dataset.all}]`).forEach(i => { i.checked = true; }));
    $("#zok").onclick = async () => {
      const z = $$("[data-z]").filter(i => i.checked).map(i => +i.dataset.z);
      const zf = $$("[data-zf]").filter(i => i.checked).map(i => i.dataset.zf), zg = $$("[data-zg]").filter(i => i.checked).map(i => +i.dataset.zg);
      try { camStop(); await rpc("inv_fresh_close", {p_count: c.id, p_zero: z, p_zero_fams: zf, p_zero_grps: zg}); closeSheet(); ST.ov = null; location.hash = "#inventory:gaps:" + c.id; }
      catch (e) { $("#zx").textContent = e.message; }
    };
  }
  function qtySheet(c, x, done) {
    openSheet(`<h3>${esc(x.name)}</h3><p class="mut">כמה יש בפועל? (${U(x.unit)})</p>
      <input id="qq" inputmode="decimal" autocomplete="off" class="inv-bignum" autofocus>
      <p class="err" id="qx"></p><button class="btn primary mob-big" id="qok" type="button">שמירה</button>`);
    setTimeout(() => $("#qq") && $("#qq").focus(), 50);
    const save = async () => {
      const q = INVC.num($("#qq").value);
      if (q == null || q < 0) return $("#qx").textContent = "לכתוב כמות (0 ומעלה)";
      try { await rpc("inv_count_set", {p_count: c.id, p_item_type: x.item_type, p_item_id: String(x.item_id), p_qty: q}); closeSheet(); toast("נספר"); done(); }
      catch (e) { $("#qx").textContent = e.message; }
    };
    $("#qok").onclick = save; $("#qq").onkeydown = e => { if (e.key === "Enter") save(); };
  }
  async function gapsView(id) {
    const v = $("#v"); v.innerHTML = head("דוח פערים", "count") + `<div class="empty">טוען…</div>`;
    const [{data: c}, ov] = await Promise.all([sb.from("stock_counts").select("*").eq("id", +id).single(), overview()]);
    if (!c) { v.innerHTML = `<p class="mut">לא נמצא</p>`; return; }
    const r = c.report || {gaps: []};
    const nm = g => (ov.find(o => o.item_type === g.item_type && String(o.item_id) === String(g.item_id)) || {}).name || g.item_id;
    v.innerHTML = head(c.title + " – פערים", "count") + `
      <div class="kpis"><div class="kpi"><span class="k">נספרו</span><b>${r.lines || 0}</b></div><div class="kpi ${r.with_gap ? "warn" : ""}"><span class="k">עם פער</span><b>${r.with_gap || 0}</b></div>
        ${r.trays != null ? `<div class="kpi"><span class="k">מגשים שנסרקו</span><b>${r.trays}</b></div>` : ""}</div>
      ${c.mode === "fresh" ? `<p class="mut">נכון לרגע הספירה (<span class="num">${when(c.started_at)}</span>).${r.bulk ? ` תפזורת: <span class="num">${r.bulk}</span> שורות.` : ""}${r.late ? ` <span class="num">${r.late}</span> מגשים נכנסו למלאי אחרי רגע הספירה – לא נספרו פעמיים.` : ""}${r.zeroed ? ` <span class="num">${r.zeroed}</span> טריים שלא נספרו – אופסו.` : ""}</p>
        ${r.pallets_raw != null ? `<p class="mut">פלסטונים: גלם <span class="num">${r.pallets_raw}</span>, בתהליך <span class="num">${r.pallets_wip}</span>${r.reopened ? ` (<span class="num">${r.reopened}</span> נמצאו שלמים וחזרו ל"בתהליך")` : ""}.${r.bulk_wip ? ` תפזורת ב"בתהליך": <span class="num">${qn(r.bulk_wip_kg)}</span> ק"ג – הפלסטונים שלה נסגרו.` : ""}${(r.zero_fams || []).length ? ` אופסו פלסטוני גלם: ${(r.zero_fams || []).map(esc).join(", ")}.` : ""}${r.zero_grps ? ` נסגרו <span class="num">${r.zero_grps}</span> קבוצות בתהליך שכבר אין.` : ""}</p>` : ""}
        ${(r.no_weight || []).length ? `<p class="tag warn">בלי משקל – לא עודכנו: ${(r.no_weight || []).map(p => esc(nm({item_type: "product", item_id: String(p)}))).join(", ")}</p>` : ""}` : ""}
      <h3>הפערים הגדולים ראשונים</h3>
      <div class="list">${(r.gaps || []).map(g => `<a class="row" href="#inventory:item:${g.item_type}:${encodeURIComponent(g.item_id)}"><span>${esc(nm(g))}<br><span class="mut inv-sub">נספרו ${qn(g.counted)} · במערכת ${qn(g.system)}${g.pct != null ? ` · ${g.pct}%` : ""}</span></span>
        <b class="num ${g.diff < 0 ? "down" : "up"}" dir="ltr">${g.diff > 0 ? "+" : ""}${qn(g.diff)} ${U(g.unit)}</b></a>`).join("") || `<div class="empty">אין פערים</div>`}</div>
      <div class="foot"><span>נסגרה ${when(c.closed_at)}. כל פער נרשם ביומן כתנועת ספירה עם הסיבה.</span></div>`;
  }

  /* ---------- המלצת הזמנה ---------- */
  async function order() {
    const v = $("#v"); v.innerHTML = head("המלצת הזמנה", true) + `<div class="empty">מחשב…</div>`;
    const list = await rpc("inv_order_suggest", {p_store: STORE.id, p_supplier: null});
    v.innerHTML = head("המלצת הזמנה", true) + `<p class="mut">לפי הצריכה בפועל, זמן האספקה של הספק ולכמה ימים מזמינים. אפשר לשנות כמות לפני ההעתקה. המערכת לא שולחת לספק – מעתיקים ושולחים בעצמכם.</p>
      ${list.length ? list.map((s, i) => `<div class="pcard inv-ord" data-s="${i}">
        <div class="pc-h"><b>${esc(s.supplier_name || "ספק")}</b><span>אספקה ${s.lead_days} ימים · מזמינים ל־${s.cover_days} ימים${s.order_day ? ` · <span class="tag warn">היום יום הזמנה</span>` : ""}</span></div>
        ${s.lines.length ? `${s.lines.map((l, j) => `<label class="inv-ol"><span>${esc(l.name)}<br><span class="mut inv-sub">יש ${qn(l.on_hand)} · צריכה ${qn(l.rate)} ליום</span></span>
            <input data-l="${j}" inputmode="decimal" value="${l.qty}" aria-label="כמות להזמנה ${esc(l.name)}"><span>${U(l.unit)}</span></label>`).join("")}
          <div class="pc-b"><button class="btn amber" data-copy="${i}" type="button">העתק להודעה</button>${navigator.share ? `<button class="btn" data-share="${i}" type="button">שליחה…</button>` : `<span></span>`}</div>`
          : `<p class="mut">אין מה להזמין – המלאי מספיק עד ההזמנה הבאה.</p>`}</div>`).join("")
        : `<div class="empty">אין ספקים עם כללי הזמנה${ROLE === "owner" ? "" : " שאתה מוגדר כמזמין שלהם"}. מגדירים ב"ספקים והזמנות", ובכרטיס כל פריט – מאיזה ספק מזמינים.</div>`}`;
    const msg = i => { const s = list[i], card = $(`[data-s="${i}"]`);
      const lines = s.lines.map((l, j) => Object.assign({}, l, {qty: INVC.num(card.querySelector(`[data-l="${j}"]`).value) || 0}));
      return INVC.orderMessage(s.message_head, STORE.name, lines); };
    $$("[data-copy]").forEach(b => b.onclick = async () => {
      const t = msg(+b.dataset.copy); if (!t) return toast("אין שורות להזמנה");
      try { await navigator.clipboard.writeText(t); toast("ההזמנה הועתקה – להדביק בהודעה לספק"); }
      catch { openSheet(`<h3>להעתיק את ההזמנה</h3><textarea class="inv-msg" readonly>${esc(t)}</textarea>`); }
    });
    $$("[data-share]").forEach(b => b.onclick = () => { const t = msg(+b.dataset.share); if (t) navigator.share({text: t}).catch(() => {}); });
  }

  /* ---------- ספקים והזמנות (מי מזמין, זמן אספקה) ---------- */
  async function rules() {
    /* "ספקים, חומרי גלם והזמנות" – מסך אחד עם סשן הקבלה (#receiving:admin). כאן רק הלשונית "הזמנות" (order_rules) */
    const T_ = "ספקים, חומרי גלם והזמנות";
    const tabs = isBoss() || canSee("receiving_admin") /* כמו private.rcv_admin (0181) */ ? `<div class="seg ih-seg" role="tablist">${[["sup", "ספקים"], ["raw", "חומרי גלם"], ["items", "פריטי ספק"]]
      .map(([k, t]) => `<button type="button" role="tab" data-rt="${k}">${t}</button>`).join("")}<button type="button" role="tab" class="on" aria-selected="true">הזמנות</button></div>` : "";
    const v = $("#v"); v.innerHTML = head(T_, true) + tabs + `<div class="empty">טוען…</div>`;
    const [{data: rs, error}, sups] = await Promise.all([sb.from("order_rules").select("*").eq("store_id", STORE.id), suppliers()]);
    if (error) throw error;
    const DOW = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
    v.innerHTML = head(T_, true) + tabs + `<p class="mut">לכל ספק: מי מזמין, תוך כמה ימים הסחורה מגיעה, ולכמה ימים מזמינים. ביום ההזמנה המזמין מקבל התראה.</p>
      <div class="list">${rs.map((r, i) => `<button type="button" class="row" data-r="${i}"><span><b>${esc(r.supplier_name || r.supplier_id)}</b>${r.active ? "" : ` <span class="tag">כבוי</span>`}<br>
        <span class="mut inv-sub">מזמין: ${r.orderer_role === "owner" ? "הבעלים" : "המנהל"} · אספקה ${r.lead_days} · כיסוי ${r.cover_days} · ${r.order_weekdays ? "ימים " + r.order_weekdays.map(d => DOW[d]).join(",") : "כל יום"}</span></span></button>`).join("")
        || `<div class="empty">עוד לא הוגדרו ספקים להזמנה.</div>`}</div>
      <div class="inv-nav"><button class="btn primary" id="rn" type="button">ספק חדש</button><button class="btn" id="ra" type="button">בדיקת התראות מלאי עכשיו</button></div>`;
    $$("[data-rt]").forEach(b => b.onclick = () => { location.hash = "#receiving:admin~" + b.dataset.rt; });
    const edit = r => {
      r = r || {lead_days: 1, cover_days: 7, safety_days: 1, usage_days: 28, orderer_role: "manager", active: true};
      openSheet(`<h3>${r.supplier_id ? esc(r.supplier_name || "") : "ספק חדש"}</h3>
        ${r.supplier_id ? "" : sups.length ? `<label>ספק<select id="es">${sups.filter(s => !rs.some(x => x.supplier_id === s.id)).map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}</select></label>`
          : `<p class="mob-note">רשימת הספקים מגיעה ממודול קבלת הסחורה, שעוד לא פעיל כאן.</p>`}
        <label>מי מזמין<select id="eo"><option value="manager" ${r.orderer_role === "manager" ? "selected" : ""}>המנהל</option><option value="owner" ${r.orderer_role === "owner" ? "selected" : ""}>רק הבעלים</option></select></label>
        <div class="inv-3"><label>אספקה (ימים)<input id="el" inputmode="numeric" value="${r.lead_days}"></label><label>מזמינים ל־(ימים)<input id="ec" inputmode="numeric" value="${r.cover_days}"></label><label>ביטחון (ימים)<input id="ey" inputmode="numeric" value="${r.safety_days}"></label></div>
        <fieldset class="inv-dow"><legend>ימי הזמנה (בלי סימון = כל יום)</legend>${DOW.map((d, i) => `<label><input type="checkbox" value="${i}" ${(r.order_weekdays || []).includes(i) ? "checked" : ""}>${d}</label>`).join("")}</fieldset>
        <label>פתיח להודעה<input id="eh" value="${esc(r.message_head || "")}" placeholder="שלום, הזמנה ל${esc(STORE.name)}:"></label>
        <label class="inv-chk"><input type="checkbox" id="ea" ${r.active ? "checked" : ""}> פעיל</label>
        <p class="err" id="ex"></p><button class="btn primary mob-big" id="eok" type="button">שמירה</button>`);
      $("#eok").onclick = async () => {
        const sid = r.supplier_id || ($("#es") && $("#es").value);
        if (!sid) return $("#ex").textContent = "לבחור ספק";
        const days = $$(".inv-dow input:checked").map(i => +i.value);
        const row = {tenant_id: STORE.tenant_id, store_id: STORE.id, supplier_id: sid,
          supplier_name: r.supplier_name || (sups.find(s => s.id === sid) || {}).name || null, orderer_role: $("#eo").value,
          lead_days: +$("#el").value || 0, cover_days: Math.max(+$("#ec").value || 1, 1), safety_days: +$("#ey").value || 0,
          order_weekdays: days.length ? days : null, message_head: $("#eh").value.trim() || null, active: $("#ea").checked, updated_at: new Date().toISOString()};
        const {error: e} = await sb.from("order_rules").upsert(row);
        if (e) return $("#ex").textContent = e.message;
        closeSheet(); toast("נשמר"); rules();
      };
    };
    $$("[data-r]").forEach(b => b.onclick = () => edit(rs[+b.dataset.r]));
    $("#rn").onclick = () => edit(null);
    $("#ra").onclick = async () => { try { const r = await rpc("inv_check_alerts", {p_store: STORE.id}); toast(r.alerts ? `נפתחו/נבדקו ${r.alerts} התראות` : "אין התראות מלאי"); } catch (e) { toast(e.message); } };
  }

  /* ---------- מסך הפתיחה "מלאי ורווחיות" + "מה יש לי עכשיו" (0241, אפי 06/12) ---------- */
  const NIS = v => v == null ? "—" : "₪" + Math.round(+v).toLocaleString("he-IL");
  const dm = d => d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "—";
  const addDay = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
  async function stockNow(force) { if (!ST.now || force) { ST.now = await rpc("inv_stock_now", {p_store: STORE.id}); ST.ov = ST.now.rows; } return ST.now; }
  function sums(rows) {
    const kg = rows.filter(x => x.unit !== "unit");
    const pos = kg.filter(x => +x.total > 0), rate = pos.reduce((s, x) => s + (+x.rate || 0), 0);
    return {value: rows.reduce((s, x) => s + (+x.value || 0), 0), kg: pos.reduce((s, x) => s + +x.total, 0),
            days: rate > 0 ? pos.filter(x => +x.rate > 0).reduce((s, x) => s + +x.total, 0) / rate : null,
            noCost: rows.filter(x => +x.total > 0 && x.value == null).length};
  }
  const soonOf = (r, x) => x.exp_first && x.exp_first <= addDay(r.today, 1) && +x.total > 0;

  /* ---------- "מה יש לי" (סדר במסכי המלאי, אפי 07/12) ----------
     מסך אחד במקום: דף הבית של המלאי, "מה יש לי עכשיו", "כל הפריטים", "התראות מלאי" ו"בתהליך".
     למעלה "לטיפול"; לשוניות: טריים (גלם / בתהליך / מגשים – המקום היחיד של "בתהליך"), קפוא ושאר המוצרים, יבש ותבלינים, אריזות.
     כל פריט מופיע בלשונית אחת בלבד (tabOf). חישוב אחד: inv_stock_now (0247). */
  const TABS = [["fresh", "טריים"], ["prod", "קפוא ושאר"], ["dry", "יבש ותבלינים"], ["pack", "אריזות"]];
  const tabOf = x => x.category === "product" ? (x.fresh ? "fresh" : "prod")
    : x.category === "raw" || x.category === "resale" ? (x.pallet ? "fresh" : "dry") : "pack";
  const tabName = k => (TABS.find(t => t[0] === k) || [0, ""])[1];
  const itemHref = x => `#inventory:item:${x.item_type}:${encodeURIComponent(x.item_id)}`;
  const qtyCell = x => `${+x.total < 0 ? `<span class="down">${qn(INVC.r3(x.total))}</span>` : qn(INVC.r3(x.total))}${x.unit === "unit" ? " יח'" : ""}`;

  function todoBox(r) {
    const rows = r.rows, oc = r.open_counts || [];
    const neg = rows.filter(x => +x.total < -0.0005).sort((a, b) => +a.total - +b.total);
    const low = rows.filter(x => (x.flags || []).includes("low") && +x.total >= -0.0005);
    const soon = rows.filter(x => soonOf(r, x)).sort((a, b) => a.exp_first.localeCompare(b.exp_first));
    const soonQ = x => Math.min(+x.exp_soon || 0, +x.total), soonKg = soon.reduce((a, x) => a + soonQ(x), 0);
    const list = (k, xs, sub) => `<div class="hv-td" id="td-${k}" hidden>${xs.map(x => `<a class="row" href="${itemHref(x)}"><span>${esc(x.name)}<br><span class="mut inv-sub">${sub(x)}</span></span><b class="num" dir="ltr">${qtyCell(x)}</b></a>`).join("")}</div>`;
    const line = (k, dot, txt, b) => `<button type="button" class="ih-ln hv-ln" data-td="${k}" aria-expanded="false"><span><i class="ih-dot ${dot}"></i>${txt}</span><b>${b} <span class="hv-chev" aria-hidden="true">▾</span></b></button>`;
    const parts = [
      neg.length && line("neg", "bad", "מלאי שלילי – חסרה קבלה או סריקה", `<span class="num">${neg.length}</span>`) + list("neg", neg, x => tabName(tabOf(x))),
      soon.length && line("soon", "", "תוקף עד מחר", `<span class="num">${qn(INVC.r3(soonKg))}</span> ק"ג`)
        + list("soon", soon, x => `תוקף <span class="num">${dm(x.exp_first)}</span> · <span class="num">${qn(INVC.r3(soonQ(x)))}</span> פג עד מחר`),
      low.length && line("low", "", "מלאי נמוך – צריך להזמין", `<span class="num">${low.length}</span>`)
        + list("low", low, x => x.min != null ? `מינימום <span class="num">${qn(x.min)}</span>` : ""),
      oc.length && `<a class="ih-ln" href="#inventory:count${oc.length === 1 ? ":" + oc[0].id : ""}"><span><i class="ih-dot"></i>${oc.length === 1 ? `ספירה פתוחה – ${esc(oc[0].title || "")}` : "ספירות פתוחות שלא נסגרו"}</span><b class="num">${oc.length}</b></a>`
    ].filter(Boolean);
    return parts.length ? `<div class="ih-tile ih-act"><span class="ih-q ih-nochev">לטיפול</span>${parts.join("")}</div>`
      : `<div class="ih-tile"><span class="ih-q ih-nochev">לטיפול</span><span class="mut ih-s">אין כרגע משהו דחוף במלאי.</span></div>`;
  }

  async function have(tab, mode) {
    const v = $("#v");
    ST.hv = ST.hv || {tab: "fresh", mode: "group", q: "", open: {}};
    const H = ST.hv;
    if (TABS.some(t => t[0] === tab)) H.tab = tab;
    if (mode === "exp") H.mode = "exp";
    v.innerHTML = head("מה יש לי") + `<div class="empty">טוען…</div>`;
    let r; try { r = await stockNow(true); } catch (e) { v.innerHTML = head("מה יש לי") + `<p class="err">${esc(e.message)}</p>`; return; }
    const orders = isBoss() || canSee("inventory.orders");
    v.innerHTML = head("מה יש לי") + todoBox(r) + `
      <div class="inv-nav"><a class="btn" href="#inventory:count">ספירה</a><a class="btn" href="#inventory:freeze">הקפאות</a>
        ${orders ? `<a class="btn" href="#inventory:order">המלצת הזמנה</a><a class="btn" href="#inventory:rules">ספקים והזמנות</a>` : ""}</div>
      <div class="seg ih-seg hv-tabs" id="hvT" role="tablist">${TABS.map(([k, t]) => `<button type="button" role="tab" data-k="${k}" class="${H.tab === k ? "on" : ""}" aria-selected="${H.tab === k}">${t}</button>`).join("")}</div>
      <div id="hvB"></div>`;
    $$("[data-td]").forEach(b => b.onclick = () => { const l = $("#td-" + b.dataset.td); l.hidden = !l.hidden; b.setAttribute("aria-expanded", String(!l.hidden)); });
    const show = () => H.tab === "fresh" ? freshTab(r, $("#hvB")) : listTab(r, H.tab, $("#hvB"));
    $$("#hvT button").forEach(b => b.onclick = () => {
      H.tab = b.dataset.k;
      $$("#hvT button").forEach(y => { y.classList.toggle("on", y === b); y.setAttribute("aria-selected", String(y === b)); });
      history.replaceState(null, "", "#inventory:" + H.tab);
      show();
    });
    await show();
  }

  /* לשונית רשימה (קפוא ושאר / יבש ותבלינים / אריזות): לפי קבוצה או תוקף קרוב */
  function listTab(r, tab, el) {
    const N = ST.hv;
    const mine = r.rows.filter(x => tabOf(x) === tab && (+x.total !== 0 || (x.flags || []).length));
    const draw = () => {
      const q = N.q.trim();
      const shown = mine.filter(x => !q || String(x.name).includes(q) || String(x.item_id).startsWith(q));
      const s = sums(mine.filter(x => +x.total > 0));
      const cell = x => `<td class="num" dir="ltr">${qtyCell(x)}</td>
        ${r.money ? `<td class="num">${x.value != null ? qn(Math.round(+x.value)) : "—"}</td>` : ""}
        <td class="num">${x.days_left != null ? qn(x.days_left) : "—"}</td>
        <td class="num ${soonOf(r, x) ? "ih-soon" : ""}">${dm(x.exp_first)}</td>`;
      const row = x => `<tr class="ih-it" data-h="${itemHref(x)}"><td>${esc(x.name)} ${flagTags(x.flags)}</td>${cell(x)}</tr>`;
      const th = `<thead><tr><th>${N.mode === "exp" ? "פריט" : "קבוצה / פריט"}</th><th class="num">כמות</th>${r.money ? `<th class="num">₪</th>` : ""}<th class="num">ימים</th><th class="num">תוקף</th></tr></thead>`;
      let body;
      if (N.mode === "exp") {
        const ex = shown.filter(x => x.exp_first && +x.total > 0).sort((a, b) => a.exp_first.localeCompare(b.exp_first));
        body = ex.map(row).join("") || `<tr><td colspan="5" class="mut">אין תוקף רשום למה שבמלאי. תוקף נרשם בקבלת סחורה, בקרטון ובאריזה.</td></tr>`;
      } else {
        const by = {};
        shown.forEach(x => { const g = x.group || (tab === "prod" ? "בלי קבוצה" : catName(x.category)); (by[g] = by[g] || []).push(x); });
        const gs = Object.entries(by).map(([g, xs]) => {
          const ss = sums(xs.filter(x => +x.total > 0)), ex = xs.filter(x => x.exp_first && +x.total > 0).map(x => x.exp_first).sort()[0];
          return {g, xs, ss, ex, bad: xs.some(x => +x.total < 0 || soonOf(r, x))};
        }).sort((a, b) => (r.money ? b.ss.value - a.ss.value : 0) || b.ss.kg - a.ss.kg);
        body = gs.map(G => {
          const open = q || N.open[tab + ":" + G.g];
          return `<tr class="ih-grp ${open ? "on" : ""}" data-g="${esc(G.g)}"><td>${open ? "▾" : "◂"} ${esc(G.g)} <span class="mut num">${G.xs.length}</span>${G.bad ? ` <i class="ih-dot"></i>` : ""}</td>
            <td class="num">${qn(Math.round(G.ss.kg * 10) / 10)}</td>${r.money ? `<td class="num">${qn(Math.round(G.ss.value))}</td>` : ""}
            <td class="num">${G.ss.days != null ? qn(Math.round(G.ss.days * 10) / 10) : "—"}</td><td class="num ${G.ex && G.ex <= addDay(r.today, 1) ? "ih-soon" : ""}">${dm(G.ex)}</td></tr>
            ${open ? G.xs.sort((a, b) => (+b.value || 0) - (+a.value || 0) || +b.total - +a.total).map(row).join("") : ""}`;
        }).join("") || `<tr><td colspan="5" class="mut">${q ? "לא נמצא" : "אין מלאי בלשונית הזו"}</td></tr>`;
      }
      $("#nvBody").innerHTML = `
        <div class="kpis ih-kp">${r.money ? `<div class="kpi"><span class="k">שווי</span><b>${NIS(s.value)}</b>${s.noCost ? `<span class="s">${s.noCost} בלי עלות</span>` : ""}</div>` : ""}
          <div class="kpi"><span class="k">${tab === "pack" ? "פריטים" : 'ק"ג'}</span><b>${tab === "pack" ? qn(mine.filter(x => +x.total > 0).length) : qn(Math.round(s.kg))}</b></div>
          <div class="kpi"><span class="k">ימים למלאי</span><b>${s.days != null ? qn(Math.round(s.days * 10) / 10) : "—"}</b></div></div>
        <div class="op-wrap"><table class="inv-t ih-t">${th}<tbody>${body}</tbody></table></div>`;
      $$("#nvBody [data-g]").forEach(t => t.onclick = () => { const k = tab + ":" + t.dataset.g; N.open[k] = !N.open[k]; draw(); });
      $$("#nvBody [data-h]").forEach(t => t.onclick = () => { location.hash = t.dataset.h; });
    };
    el.innerHTML = `
      <div class="seg ih-seg" id="nvM"><button type="button" data-m="group" class="${N.mode === "group" ? "on" : ""}">לפי קבוצה</button><button type="button" data-m="exp" class="${N.mode === "exp" ? "on" : ""}">תוקף קרוב</button></div>
      <input type="search" id="nvQ" placeholder="חיפוש לפי שם או קוד" aria-label="חיפוש" autocomplete="off" value="${esc(N.q)}">
      <div id="nvBody"></div>
      <div class="foot"><span>כמות = אחסנה + חנות. ימים = כמה זמן זה יחזיק לפי מה שיצא ב־28 הימים האחרונים. תוקף = הקרוב ביותר במה שעוד במלאי.${r.money ? " ₪ לפי העלות האחרונה, לפני מע\"מ." : ""}</span></div>`;
    $$("#nvM button").forEach(b => b.onclick = () => { N.mode = b.dataset.m; $$("#nvM button").forEach(y => y.classList.toggle("on", y === b)); draw(); });
    $("#nvQ").oninput = e => { N.q = e.target.value; draw(); };
    draw();
  }

  /* ---------- לשונית "טריים": שלוש שכבות (0245/0246) – חומר גלם / בתהליך / מגשים ---------- */
  const K1 = v => qn(Math.round((+v || 0) * 10) / 10);
  const hmL = iso => iso ? new Date(iso).toLocaleTimeString("he-IL", {hour: "2-digit", minute: "2-digit"}) : "";
  async function freshTab(r, el) {
    el.innerHTML = `<div class="empty">טוען…</div>`;
    let L, wl;
    try { [L, wl] = await Promise.all([rpc("inv_layers", {p_store: STORE.id}), rpc("inv_wip_list", {p_store: STORE.id}).catch(() => [])]); }
    catch (e) { el.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    if (ST.hv.tab !== "fresh" || !el.isConnected) return;
    ST.ly = ST.ly || {q: ""};
    const P = L.products || [], RAW = L.raw || [], RUNS = L.runs || [], POOLS = L.pools || [];
    const estLoss = RUNS.reduce((s, g) => s + (+g.est_loss_kg || 0), 0);
    const tot = k => P.reduce((s, x) => s + (+x[k] || 0), 0);
    const rawN = RAW.reduce((s, x) => s + (+x.n || 0), 0), rawKg = RAW.reduce((s, x) => s + (+x.kg || 0), 0);
    const pname = Object.fromEntries(P.map(x => [String(x.plu), x.name]));
    const inL = new Set(P.map(x => String(x.plu)));
    const more = r.rows.filter(x => tabOf(x) === "fresh" && x.item_type === "product" && !inL.has(String(x.item_id)) && +x.total !== 0)
      .sort((a, b) => +b.total - +a.total);
    const palRaw = r.rows.filter(x => x.item_type !== "product" && tabOf(x) === "fresh" && +x.total !== 0);
    const draw = () => {
      const q = ST.ly.q.trim();
      const rows = P.filter(x => !q || String(x.name).includes(q) || String(x.plu).startsWith(q))
        .sort((a, b) => (+b.raw_kg + +b.wip_kg + +b.tray_kg) - (+a.raw_kg + +a.wip_kg + +a.tray_kg));
      $("#lyT").innerHTML = rows.map(x => `<tr class="ih-it" data-h="#inventory:item:product:${x.plu}"><td>${esc(x.name)} <span class="mut num">${x.plu}</span></td>
          <td class="num">${+x.raw_kg ? `~${K1(x.raw_kg)}` : "—"}</td>
          <td class="num">${+x.wip_kg ? `~${K1(x.wip_kg)}` : "—"}</td>
          <td class="num">${+x.tray_kg ? K1(x.tray_kg) : "—"}${+x.tray_pending_n ? `<span class="mut ly-s"> (${x.tray_pending_n} מגשים ממתינים)</span>` : ""}</td></tr>`).join("")
        || `<tr><td colspan="4" class="mut">${q ? "לא נמצא" : "אין כרגע מלאי טרי בשכבות"}</td></tr>`;
      if (rows.length > 1) {
        const s = k => rows.reduce((a, x) => a + (+x[k] || 0), 0);
        $("#lyT").innerHTML += `<tr class="ly-tot"><td><b>סה"כ</b></td><td class="num"><b>~${K1(s("raw_kg"))}</b></td>
          <td class="num"><b>~${K1(s("wip_kg"))}</b></td><td class="num"><b>${K1(s("tray_kg"))}</b></td></tr>`;
      }
      $$("#lyT [data-h]").forEach(t => t.onclick = () => { location.hash = t.dataset.h; });
    };
    el.innerHTML = `
      <div class="kpis ih-kp">
        <div class="kpi"><span class="k">חומר גלם</span><b>${K1(rawKg)}</b><span class="s"><span class="num">${rawN}</span> פלסטונים</span></div>
        <div class="kpi"><span class="k">בתהליך (הערכה)</span><b>~${K1(tot("wip_kg"))}</b><span class="s"><span class="num">${RUNS.length}</span> פתוחים</span></div>
        <div class="kpi"><span class="k">מגשים</span><b>${K1(tot("tray_kg"))}</b><span class="s">ק"ג</span></div>
        ${estLoss ? `<div class="kpi"><span class="k">פחת משוער בתהליך</span><b>~${K1(estLoss)}</b><span class="s">נקבע בסגירת השבוע</span></div>` : ""}</div>
      ${POOLS.length ? `<h3>מוצרי ביניים (הערכה)</h3>
        <div class="op-wrap"><table class="inv-t"><thead><tr><th>מוצר ביניים</th><th class="num">צפוי</th><th class="num">יצא</th><th class="num">נשאר</th><th class="num">קבוצות</th></tr></thead><tbody>
        ${POOLS.map(p => `<tr><td>${esc(p.name)}${p.plu ? ` <span class="mut num">${p.plu}</span>` : ""}</td><td class="num">~${K1(p.expected_kg)}</td>
          <td class="num">${K1(p.out_kg)}</td><td class="num"><b>~${K1(p.left_kg)}</b></td><td class="num">${p.groups}</td></tr>`).join("")}</tbody></table></div>
        <p class="mut ly-s">כל המוצרים שיוצאים ממוצר ביניים (שניצל טרי/קפוא/מתובל/תפזורת, טחון, מוקפץ, שיפודים…) יורדים מאותה הערכה – לא משנה מאיזה פלסטון.</p>` : ""}
      <input type="search" id="lyQ" placeholder="חיפוש מוצר לפי שם או קוד" aria-label="חיפוש" autocomplete="off" value="${esc(ST.ly.q)}">
      <div class="op-wrap"><table class="inv-t ly-t"><thead><tr><th>מוצר</th><th class="num">חומר גלם</th><th class="num">בתהליך</th><th class="num">מגשים</th></tr></thead><tbody id="lyT"></tbody></table></div>
      <h3>בתהליך עכשיו</h3>
      <div class="list" id="lyR">${RUNS.map(g => `<div class="row ly-run">
          <div><b>${esc(g.name || "")}</b> <span class="mut">${esc(g.opt || "")}</span>
            <div class="mut ly-s">${esc(g.sup || "")}${g.worker ? " · " + esc(g.worker) : ""} · <span class="num">${hmL(g.at)}</span> · <span class="num">${g.n}</span> פלסטונים · נכנס <span class="num">${K1(g.in_kg)}</span> ק"ג</div>
            ${g.bulk ? `<div class="ly-s">תפזורת לחנות – נסגר בסוף היום</div>` : `<div class="ly-s">${(g.expected || []).map(e => `${esc(pname[e.plu] || e.plu)}: <span class="num">${K1(e.out)}</span> מתוך ~<span class="num">${K1(e.kg)}</span>`).join(" · ")}</div>`}
            ${+g.frozen_kg ? `<div class="ly-s">הוקפא בתפזורת: <span class="num">${K1(g.frozen_kg)}</span> ק"ג</div>` : ""}
            ${+g.est_loss_kg ? `<div class="ly-s mut">פחת משוער: ~<span class="num">${K1(g.est_loss_kg)}</span> ק"ג</div>` : ""}</div>
          <button class="btn" data-frz="${g.grp}" type="button">הוקפא בתפזורת</button></div>`).join("") || `<p class="mut">אין פלסטונים פתוחים בתהליך.</p>`}</div>
      <div id="hvW"></div>
      <h3>חומר גלם – פלסטונים שלא נסרקו</h3>
      <div class="op-wrap"><table class="inv-t"><thead><tr><th>פלסטון</th><th>ספק</th><th class="num">פלסטונים</th><th class="num">ק"ג</th><th class="num">תוקף</th></tr></thead><tbody>
        ${RAW.map(x => `<tr><td>${esc(x.fam || "")}</td><td>${esc(x.sup || "")}</td><td class="num">${x.n}</td><td class="num">${K1(x.kg)}</td><td class="num">${dm(x.ek)}</td></tr>`).join("") || `<tr><td colspan="5" class="mut">אין פלסטונים שממתינים לסריקה.</td></tr>`}</tbody></table></div>
      ${more.length ? `<h3>מוצרים טריים נוספים – מגשים במלאי</h3>
        <div class="op-wrap"><table class="inv-t ih-t"><thead><tr><th>מוצר</th><th class="num">כמות</th><th class="num">ימים</th><th class="num">תוקף</th></tr></thead><tbody>
        ${more.map(x => `<tr class="ih-it" data-h="${itemHref(x)}"><td>${esc(x.name)} ${flagTags(x.flags)}</td><td class="num" dir="ltr">${qtyCell(x)}</td>
          <td class="num">${x.days_left != null ? qn(x.days_left) : "—"}</td><td class="num ${soonOf(r, x) ? "ih-soon" : ""}">${dm(x.exp_first)}</td></tr>`).join("")}</tbody></table></div>` : ""}
      ${palRaw.length ? `<details class="hv-det"><summary>חומר הגלם של הפלסטונים ביומן המלאי (<span class="num">${palRaw.length}</span>)</summary>
        <div class="list">${palRaw.map(x => `<a class="row" href="${itemHref(x)}"><span>${esc(x.name)} ${flagTags(x.flags)}</span><b class="num" dir="ltr">${qtyCell(x)}</b></a>`).join("")}</div></details>` : ""}
      <div class="inv-nav">${isBoss() ? `<a class="btn" href="#inventory:yields">ניצולת לפי תהליך, ספק ועובד</a>` : ""}</div>
      <div class="foot"><span>חומר גלם = פלסטונים מהקבלה שעוד לא נסרקו (אחרי ספירה – לפי מה שנספר), ובשורת המוצר – כמה צפוי לצאת מהם לפי מה שיצא בעבר.
        בתהליך = פלסטונים שנסרקו ועוד לא נארזו, לפי הניצולת (מהאפליקציה הישנה, ואחר כך מה שנלמד לכל משחטה). מגשים = מה שבמלאי (מחסן + חנות) ומגשים מהמכונה שממתינים.
        הפחת האמיתי נקבע בסגירת השבוע.</span></div>`;
    $("#lyQ").oninput = e => { ST.ly.q = e.target.value; draw(); };
    el.querySelectorAll("#lyR [data-frz]").forEach(b => b.onclick = () => frozenSheet(+b.dataset.frz));
    el.querySelectorAll(".ih-t [data-h]").forEach(t => t.onclick = () => { location.hash = t.dataset.h; });
    draw();
    wipSection($("#hvW"), wl || []);
  }

  /* 0353 – הוקפא בתפזורת מהפלסטון שבתהליך: פריט קפוא (חומר גלם כמו 9901, או מוצר בקופה) + תוקף.
     נרשם כהקפאה (מסך "הקפאות" – אפשר לבטל), והכמות יורדת מהפלסטון. עובד = לאישור הבעלים. */
  async function frozenSheet(grp) {
    openSheet(`<h3>הוקפא בתפזורת</h3><p class="mut">הפריט הקפוא נכנס למלאי, והכמות יורדת מהפלסטון שבתהליך.${isBoss() ? "" : " נשלח לאישור הבעלים."}</p>
      <input type="search" id="fzQ" placeholder="הפריט הקפוא – שם או קוד" autocomplete="off"><div class="list" id="fzL"></div>
      <div id="fzP" class="ly-s"></div>
      <label>ק"ג <input id="fzK" type="number" inputmode="decimal" step="0.01" min="0"></label>
      <label>תוקף בקפוא (לא חובה)<input id="fzE" type="date"></label>
      <p class="err" id="fzX"></p>
      <div class="tbar"><button class="btn" type="button" id="fzC">ביטול</button><button class="btn amber" type="button" id="fzS">רישום</button></div>`);
    let pick = null, seq = 0;
    $("#fzQ").oninput = async e => {
      const q = e.target.value.trim(), my = ++seq;
      let rows = [];
      if (q.length > 1) { try { rows = await rpc("inv_freeze_items", {p_store: STORE.id, p_q: q, p_side: "to"}) || []; } catch (er) { rows = []; } }
      if (my !== seq) return;
      $("#fzL").innerHTML = rows.slice(0, 8).map((i, k) => `<button type="button" class="row" data-k="${k}"><span>${esc(i.name)}${i.frozen ? "" : ` <span class="mut">(לא קפוא)</span>`}</span>
        <span class="mut num">${esc(i.code || (i.type === "product" ? i.id : ""))}</span></button>`).join("");
      $$("#fzL [data-k]").forEach(b => b.onclick = () => { pick = rows[+b.dataset.k]; $("#fzP").textContent = "נבחר: " + pick.name; $("#fzL").innerHTML = ""; $("#fzK").focus(); });
    };
    $("#fzC").onclick = closeSheet;
    $("#fzS").onclick = async () => {
      const kg = +$("#fzK").value;
      if (!pick) return toast("לבחור את הפריט הקפוא");
      if (!(kg > 0)) return toast("לרשום כמה ק\"ג");
      try {
        const r = await rpc("inv_freeze_move", {p_store: STORE.id, p_from_type: null, p_from_id: null, p_to_type: pick.type, p_to_id: String(pick.id),
          p_kg: kg, p_expires: $("#fzE").value || null, p_note: null, p_new_name: null, p_new_code: null, p_lot: null, p_photo: null,
          p_ref: "ui:" + crypto.randomUUID(), p_via: "app", p_wip_grp: grp});
        closeSheet(); ST.ov = null;
        toast(r.status === "proposed" ? "נשלח לאישור הבעלים" : +r.wip_kg < +r.kg - 0.0005 ? `נרשם – ${qn(r.wip_kg)} ק"ג ירדו מהפלסטון (יותר מזה לא היה בו)` : "נרשם");
        have("fresh");
      } catch (e) { $("#fzX").textContent = e.message; }
    };
  }

  async function yieldsView() {
    const v = $("#v"); v.innerHTML = head("ניצולת לפי תהליך", "fresh") + `<div class="empty">טוען…</div>`;
    const [Y, prods] = await Promise.all([rpc("inv_yields", {p_store: STORE.id}), loadProducts()]);
    const nm = Object.fromEntries(prods.map(p => [String(p.plu), pname(p)]));
    ST.yv = ST.yv || {by: "sup"};
    const draw = () => {
      const by = ST.yv.by, rows = Y.filter(y => by === "sup" ? y.who === "" : y.who !== "" && y.sup === "");
      const P = {};
      rows.forEach(y => { (P[y.process] = P[y.process] || {}); const k = by === "sup" ? (y.sup || "כל הספקים") : y.who; (P[y.process][k] = P[y.process][k] || []).push(y); });
      $("#yvB").innerHTML = Object.entries(P).map(([proc, ks]) => `<h3>${esc(proc)}</h3><div class="op-wrap"><table class="inv-t"><thead><tr><th>${by === "sup" ? "ספק" : "עובד"}</th><th>תוצר</th><th class="num">ניצולת</th><th class="num">פלסטונים</th><th class="num">נכנס ק"ג</th><th class="num">דקות</th></tr></thead><tbody>
        ${Object.entries(ks).sort((a, b) => (a[0] === "כל הספקים") - (b[0] === "כל הספקים")).map(([k, ys]) => ys.map((y, i) => `<tr class="${k === "כל הספקים" ? "mut" : ""}">
          <td>${i ? "" : esc(k)}</td><td>${esc(nm[y.plu] || y.plu)} <span class="mut num">${y.plu}</span></td><td class="num">${qn(Math.round(+y.pct * 1000) / 10)}%</td>
          <td class="num">${y.runs}</td><td class="num">${K1(y.in_kg)}</td><td class="num">${y.minutes != null ? qn(y.minutes) : "—"}</td></tr>`).join("")).join("")}</tbody></table></div>`).join("")
        || `<p class="mut">עוד אין ניצולת שנלמדה.</p>`;
    };
    v.innerHTML = head("ניצולת לפי תהליך", "fresh") + `
      <div class="seg ih-seg" id="yvS"><button type="button" data-b="sup" class="${ST.yv.by === "sup" ? "on" : ""}">לפי ספק</button><button type="button" data-b="who" class="${ST.yv.by === "who" ? "on" : ""}">לפי עובד</button></div>
      <div id="yvB"></div>
      <div class="foot"><span>ניצולת = ק"ג שנארז מכל תוצר ÷ ק"ג הפלסטון, מהפלסטונים שנסגרו ב־60 הימים האחרונים. כולל רק מה שעבר במכונות האריזה או נרשם כהוקפא בתפזורת.
        פלסטונים שנסרקו ביחד מתחלקים לפי המשקל. דקות = מהסריקה ועד המגש האחרון.</span></div>`;
    $$("#yvS button").forEach(b => b.onclick = () => { ST.yv.by = b.dataset.b; $$("#yvS button").forEach(y => y.classList.toggle("on", y === b)); draw(); });
    draw();
  }

  /* ---------- מלאי פתיחה ממה שנארז במכונות + דוח אריזה ← מלאי ← קרטון ← חנות (0240) ---------- */
  const todayLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const hm = iso => iso ? new Date(iso).toLocaleTimeString("he-IL", {hour: "2-digit", minute: "2-digit"}) : "—";
  async function opening(day) {
    const v = $("#v"); day = day || todayLocal();
    v.innerHTML = head("מלאי פתיחה ודוח אריזה", "count") + `<div class="empty">טוען…</div>`;
    const OS = {until: null, devices: null, exclude: null};
    const pv0 = await rpc("inv_opening_preview", {p_store: STORE.id, p_day: day, p_until: null, p_devices: null, p_exclude: null});
    OS.until = pv0.until_hm || ""; OS.devices = pv0.devices || null; OS.exclude = (pv0.exclude || []).map(Number);
    const sv = pv0.saved;
    v.innerHTML = head("מלאי פתיחה ודוח אריזה", "count") + `
      <p class="mut">כל מה שנארז במכונות ביום הפתיחה עד שעת החיתוך = מלאי הסגירה של השבוע הקודם. מה שנארז אחרי – תנועות רגילות.
        אפשר לקבוע את השעה גם אחרי שהמגשים כבר נכנסו, ולשנות אותה – רק ההפרש נרשם.</p>
      <div class="inv-3"><label>יום הפתיחה<input type="date" id="od" value="${esc(day)}"></label>
        <label>שעת חיתוך<input type="time" id="ou" value="${esc(OS.until)}"></label><span></span></div>
      ${sv ? `<p class="mob-note">${sv.status === "applied" ? `הוחל עד <b class="num">${esc(sv.until_hm || "")}</b> · ${esc(sv.applied_name || "")} · ${when(sv.applied_at)}`
              : sv.status === "cancelled" ? "מלאי הפתיחה של היום הזה בוטל" : "נשמר, עוד לא הוחל"}</p>` : ""}
      <h3>כמה נארז בכל רבע שעה</h3><div id="oh"></div>
      <div id="odv" class="inv-nav"></div>
      <h3>מה ייכנס למלאי הפתיחה</h3><div id="op"></div>
      <p class="err" id="ox"></p>
      ${sv && sv.status === "cancelled" ? "" : `<div class="inv-nav"><button class="btn amber mob-big" id="oapply" type="button">החלה</button>
        ${sv && sv.status === "applied" ? `<button class="btn" id="ocancel" type="button">ביטול מלאי הפתיחה</button>` : ""}</div>`}
      <h2>הדוח</h2><div id="orep"><div class="empty">טוען…</div></div>`;
    $("#od").onchange = e => { location.hash = "#inventory:opening:" + e.target.value; };
    const drawPreview = async () => {
      let pv;
      try { pv = await rpc("inv_opening_preview", {p_store: STORE.id, p_day: day, p_until: OS.until || null, p_devices: OS.devices, p_exclude: OS.exclude}); $("#ox").textContent = ""; }
      catch (e) { $("#ox").textContent = e.message; return; }
      const slots = [...new Set(pv.hist.map(h => h.slot))], devs = pv.day_devices || [], max = Math.max(1, ...slots.map(s => pv.hist.filter(h => h.slot === s).reduce((a, h) => a + h.n, 0)));
      $("#oh").innerHTML = slots.length ? `<div class="op-hist">${slots.map(s => { const n = pv.hist.filter(h => h.slot === s).reduce((a, h) => a + h.n, 0);
          const cut = OS.until && s >= OS.until;
          return `<button type="button" class="op-bar ${cut ? "op-after" : ""}" data-slot="${s}" title="לחיצה = חיתוך בשעה הזו"><span class="num">${s}</span><i style="inline-size:${Math.round(n / max * 100)}%"></i><b class="num">${n}</b></button>`; }).join("")}</div>
          <p class="mut">לחיצה על שורה = שעת החיתוך שם. רבעי שעה שקטים באמצע הבוקר הם בדרך כלל המעבר מהשבוע הקודם לחדש.</p>`
        : `<div class="empty">עוד לא הגיעו מדבקות מהמכונות ביום הזה.</div>`;
      $$("#oh [data-slot]").forEach(b => b.onclick = () => { OS.until = b.dataset.slot; $("#ou").value = OS.until; drawPreview(); });
      $("#odv").innerHTML = devs.length > 1 ? devs.map(d => `<label class="inv-chk"><input type="checkbox" data-dev="${esc(d)}" ${!OS.devices || !OS.devices.length || OS.devices.includes(d) ? "checked" : ""}> מכונה ${esc(d)}</label>`).join("") : "";
      $$("#odv [data-dev]").forEach(c => c.onchange = () => { const on = $$("#odv [data-dev]").filter(x => x.checked).map(x => x.dataset.dev); OS.devices = on.length === devs.length ? null : on; drawPreview(); });
      const T = pv.totals || {};
      $("#op").innerHTML = !pv.until ? `<p class="mut">לבחור שעת חיתוך כדי לראות מה ייכנס.</p>` : `
        <div class="kpis inv-kpis"><div class="kpi"><span class="k">מגשים בפתיחה</span><b class="num">${T.n || 0}</b><span class="s">עד ${esc(pv.until_hm)}</span></div>
          <div class="kpi"><span class="k">ק"ג בפתיחה</span><b class="num">${qn(T.kg || 0)}</b><span class="s">בלי חבקים בלי משקל</span></div>
          <div class="kpi"><span class="k">אחרי השעה</span><b class="num">${(pv.after || {}).n || 0}</b><span class="s">${qn((pv.after || {}).kg || 0)} ק"ג – רגיל</span></div></div>
        <table class="inv-t"><thead><tr><th>בפתיחה</th><th>מוצר</th><th>מגשים</th><th>ק"ג</th><th>הערה</th></tr></thead><tbody>
        ${pv.products.map(p => `<tr class="${p.excluded ? "op-ex" : ""}"><td><input type="checkbox" data-pl="${p.plu}" ${p.excluded ? "" : "checked"} aria-label="בפתיחה: ${esc(p.name)}"></td>
          <td>${esc(p.name)} <span class="mut num">${p.plu}</span>${p.known ? "" : ` <span class="tag inv-neg">לא בקטלוג</span>`}</td>
          <td class="num">${p.n}</td><td class="num">${p.no_kg_n === p.n ? "—" : qn(p.kg)}</td>
          <td class="inv-sub">${[p.no_kg_n ? `${p.no_kg_n} בלי משקל (חבק) – הק"ג ייכנס בקרטון` : "", p.already_n ? `${p.already_n} כבר בקרטון / בחנות` : "", p.batch_n ? `${p.batch_n} של מנה` : ""].filter(Boolean).join(" · ")}</td></tr>`).join("")
          || `<tr><td colspan="5" class="mut">אין מגשים בחלון</td></tr>`}</tbody></table>`;
      $$("#op [data-pl]").forEach(c => c.onchange = () => { const pl = +c.dataset.pl; OS.exclude = c.checked ? OS.exclude.filter(x => x !== pl) : [...new Set([...OS.exclude, pl])]; drawPreview(); });
    };
    $("#ou").onchange = e => { OS.until = e.target.value; drawPreview(); };
    const ap = $("#oapply"); if (ap) ap.onclick = async () => {
      if (!OS.until) return $("#ox").textContent = "לבחור שעת חיתוך";
      if (!confirm(`להחיל מלאי פתיחה: כל מה שנארז עד ${OS.until} נכנס למלאי כסגירת השבוע הקודם. אפשר לשנות את השעה אחר כך.`)) return;
      try { const r = await rpc("inv_opening_apply", {p_store: STORE.id, p_day: day, p_until: OS.until, p_devices: OS.devices, p_exclude: OS.exclude, p_title: null, p_note: null});
        const x = r.result; ST.ov = null;
        toast(`הוחל: ${x.total_n} מגשים, ${qn(x.total_kg)} ק"ג${x.removed_n ? ` · יצאו ${x.removed_n}` : ""}${x.stuck_n ? ` · ${x.stuck_n} כבר יצאו ונשארו` : ""}`);
        opening(day);
      } catch (e) { $("#ox").textContent = e.message; }
    };
    const cn = $("#ocancel"); if (cn) cn.onclick = async () => {
      const why = prompt("למה מבטלים את מלאי הפתיחה? (מה שכבר יצא בקרטונים נשאר)"); if (!why) return;
      try { await rpc("inv_opening_cancel", {p_store: STORE.id, p_day: day, p_reason: why}); ST.ov = null; toast("בוטל"); opening(day); }
      catch (e) { $("#ox").textContent = e.message; }
    };
    await drawPreview();
    await openingReport(day);
  }

  async function openingReport(day) {
    let r;
    try { r = await rpc("inv_opening_report", {p_store: STORE.id, p_day: day, p_to: null}); }
    catch (e) { $("#orep").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const T = r.totals || {}, F = r.flow || {}, o = r.opening;
    const lv = {bad: "inv-bad", warn: "inv-low", info: ""};
    $("#orep").innerHTML = `
      <div class="pcard op-flow"><div class="pc-h"><b>האם המדבקות מגיעות?</b><span>${F.agent_last ? `קשר אחרון עם החנות ${hm(F.agent_last)}` : "אין קשר עם החנות"}</span></div>
        ${(F.devices || []).length ? (F.devices || []).map(d => `<div class="row ${d.min_since > 60 ? "inv-low" : ""}"><span>מכונה <b class="num">${esc(d.device)}</b>${d.no_kg ? ` <span class="tag">בלי משקל</span>` : ""}<br>
            <span class="mut inv-sub">היום ${d.day_n} מגשים · ראשון ${hm(d.first_at)} · אחרון ${hm(d.last_at)}</span></span><b class="num">${d.min_since != null ? d.min_since + " דק'" : ""}</b></div>`).join("")
          : `<div class="empty">היום עוד לא הגיעה מדבקה מהמכונות.</div>`}</div>
      <div class="kpis inv-kpis">
        <div class="kpi"><span class="k">מלאי פתיחה</span><b class="num">${qn(T.open_kg)}</b><span class="s">${T.open_n} מגשים${o ? ` · עד ${esc(o.until_hm || "")}` : " · לא הוחל"}</span></div>
        <div class="kpi"><span class="k">נארז אחרי</span><b class="num">${qn(T.after_kg)}</b><span class="s">${T.after_n} מגשים</span></div>
        <div class="kpi"><span class="k">קרטונים</span><b class="num">${qn(T.ctn_kg)}</b><span class="s">${T.ctn_n} קרטונים</span></div>
        <div class="kpi ${T.pending_n ? "warn" : ""}"><span class="k">ממתין לקרטון</span><b class="num">${T.pending_n}</b><span class="s">${qn(T.pending_kg)} ק"ג</span></div>
        <div class="kpi"><span class="k">במלאי עכשיו</span><b class="num">${qn(+T.stock_kg + +T.shop_kg)}</b><span class="s">אחסנה ${qn(T.stock_kg)} · חנות ${qn(T.shop_kg)}</span></div>
        <div class="kpi"><span class="k">נמכר בקופה</span><b class="num">${qn(T.sold)}</b><span class="s">מאז יום הפתיחה</span></div>
      </div>
      <h3>פערים ומה לעשות (${r.gaps.length})</h3>
      <div class="list">${r.gaps.map(g => `${g.plu ? `<a class="row inv-row ${lv[g.level] || ""}" href="#inventory:item:product:${g.plu}">` : `<div class="row inv-row ${lv[g.level] || ""}">`}<span>${esc(g.text)}</span>${g.plu ? "</a>" : "</div>"}`).join("")
        || `<div class="empty">לא נמצאו פערים.</div>`}</div>
      <h3>לכל מוצר: נארז → לאן הלך → מה במלאי</h3>
      <div class="op-wrap"><table class="inv-t op-t"><thead><tr><th>מוצר</th><th>פתיחה</th><th>אחרי</th><th>בקרטון</th><th>לחנות</th><th>פסולת / לא ידוע</th><th>ממתין</th><th>קרטונים (ק"ג)</th><th>אחסנה</th><th>חנות</th><th>נמכר</th></tr></thead><tbody>
      ${r.rows.map(x => `<tr><td><a class="link" href="#inventory:item:product:${x.plu}">${esc(x.name)}</a> <span class="mut num">${x.plu}</span></td>
        <td class="num">${x.open_n}${+x.open_kg ? `<br><span class="inv-sub">${qn(x.open_kg)}</span>` : ""}</td>
        <td class="num">${x.after_n}${+x.after_kg ? `<br><span class="inv-sub">${qn(x.after_kg)}</span>` : ""}</td>
        <td class="num">${x.carton_n}</td><td class="num">${x.shop_n}</td><td class="num ${x.unknown_n ? "down" : ""}">${x.waste_n} / ${x.unknown_n}</td>
        <td class="num ${x.pending_old_n ? "down" : ""}">${x.pending_n}</td>
        <td class="num">${x.ctn_n ? `${x.ctn_n} · ${qn(x.ctn_kg)}` : "—"}</td>
        <td class="num ${+x.stock_kg < 0 ? "down" : ""}">${qn(x.stock_kg)}</td><td class="num ${+x.shop_kg < 0 ? "down" : ""}">${qn(x.shop_kg)}</td><td class="num">${qn(x.sold)}</td></tr>`).join("")
        || `<tr><td colspan="11" class="mut">עוד אין מגשים או קרטונים מיום הפתיחה</td></tr>`}</tbody></table></div>
      <div class="foot"><span>מגש נכנס למלאי כשהוא בפתיחה, בקרטון או ב"שארית לחנות". מגש שנארז אחרי השעה ועוד ממתין – עדיין לא במלאי. מכונה בלי משקל (חבקים): הק"ג נכנס בשקילת הקרטון.</span>
        <button class="btn" id="orr" type="button">רענון</button></div>`;
    $("#orr").onclick = () => openingReport(day);
  }

  registerModule({key: "inventory", title: "מלאי", desc: "מה יש לי: טריים (גלם / בתהליך / מגשים), קפוא, יבש ותבלינים, אריזות. ספירה בטלפון, המלצת הזמנה.",
    view: async () => {
      camStop();
      const [sub, a, b] = args();
      // הרשאות לפי פעולה (אפי 02/12): "inventory" = ניתוח מלאי (וגם ספירה), "inventory.count" = רק ספירה, "inventory.orders" = ספקים והזמנות
      const seeAll = canSee("inventory"), orders = isBoss() || canSee("inventory.orders");
      if (sub === "count" || sub === "gaps") return sub === "count" ? counts(a) : gapsView(a);
      if (sub === "freeze") return freezesView();     // 0351 – כל מי שנכנס למלאי (עובד = הצעה; ה-SQL אוכף)
      if (sub === "order" && orders) return order();
      if (sub === "rules" && orders) return rules();
      if (!seeAll) { location.replace(orders && !canSee("inventory.count") ? "#inventory:rules" : "#inventory:count"); return; }
      if (sub === "item") return item(a, b);
      if (sub === "opening" && isBoss()) return opening(a);
      if (sub === "yields" && isBoss()) return yieldsView();
      // "מה יש לי" – המסך האחד. נתיבים ישנים מפנים אליו (קישורים, התראות, קוביות)
      if (["wip", "layers"].includes(sub)) { location.replace("#inventory:fresh"); return; }
      if (sub === "now") { location.replace(a === "exp" ? "#inventory:prod:exp" : "#inventory"); return; }
      if (["list", "alerts"].includes(sub)) { location.replace("#inventory"); return; }
      return have(sub, a);
    }});
})();
