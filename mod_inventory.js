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
    // קפוא (אפי 11/12): כרטיס מידע – בלי "העברה לקפוא"; המנות שבמלאי: תפוגה, קרטונים, ק"ג
    const frz = x.storage === "frozen" || /קפוא/.test(x.name || "");
    const lots = frz ? ((ST.hvData && ST.hvData.r && ST.hvData.r.frozen_lots) || []).filter(l => l.item_id === String(id) && l.item_type === type) : [];
    v.innerHTML = head(x.name, true) + `
      <div class="kpis">
        <div class="kpi ${x.flags.length ? "warn" : ""}"><span class="k">במלאי</span><b class="${x.on_hand < 0 ? "down" : ""}">${Q(x.on_hand, x.unit)}</b><span class="s">${flagTags(x.flags) || "&nbsp;"}</span></div>
        <div class="kpi"><span class="k">צריכה ליום</span><b>${Q(x.rate || 0, x.unit)}</b><span class="s">${x.days_left != null ? `מספיק לכ־${qn(x.days_left)} ימים` : "—"}</span></div>
        ${+x.in_wip ? `<div class="kpi"><span class="k">בתהליך</span><b>${Q(x.in_wip, x.unit)}</b></div>` : ""}
        <div class="kpi"><span class="k">מינימום</span><b>${s.min_qty != null ? Q(s.min_qty, x.unit) : "—"}</b><span class="s">${x.last_count_at ? "ספירה אחרונה " + when(x.last_count_at) : "עוד לא נספר"}</span></div>
      </div>
      ${x.on_hand < 0 ? `<p class="mob-note">המלאי שלילי: יצא יותר ממה שנרשם שנכנס. כנראה חסרה קבלה או סריקה. אפשר לבדוק ביומן למטה, או לספור ולתקן.</p>` : ""}
      ${isBoss() ? `<div class="inv-nav"><button class="btn" id="aRecv" type="button">קבלה ידנית</button><button class="btn" id="aAdj" type="button">תיקון / נזרק</button>
        ${x.category !== "packaging" && !frz ? `<button class="btn" id="aFz" type="button">העברה לקפוא</button>` : ""}<button class="btn" id="aSet" type="button">הגדרות</button></div>`
        : x.category !== "packaging" && !frz ? `<div class="inv-nav"><button class="btn" id="aFz" type="button">העברה לקפוא</button></div>` : ""}
      ${lots.length ? `<h3>מה יש במלאי</h3><div class="op-wrap"><table class="inv-t"><thead><tr><th>מקור</th><th class="num">קרטונים</th><th class="num">ק"ג</th><th class="num">תפוגה</th></tr></thead><tbody>
        ${lots.map(l => `<tr><td>${esc(l.src === "self" ? "ייצור עצמי" : l.src === "count" ? "נספר בספירה" : [l.sup, l.doc_name, l.slaughter].filter(Boolean).join(" · ") || "—")}</td>
          <td class="num">${l.cartons != null ? qn(l.cartons) : "—"}</td><td class="num">${qn(INVC.r3(+l.kg))}</td><td class="num">${l.exp ? esc(dmy(l.exp)) : "—"}</td></tr>`).join("")}</tbody></table></div>` : ""}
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
        ST.ov = null;
        // 0234: תוצר קפוא לא נכנס למלאי בסגירה – ממתין לאריזה בקרטון בעמדה (נספר בתפוקה ובפחת)
        const fz = ((r.result || {}).frozen_wait || []).filter(x => +x.kg > 0);
        if (!fz.length) { closeSheet(); toast(`נסגרה. פחת ${qn(r.result.loss_kg)} ק"ג`); have("fresh", true); return; }
        const R = r.result;
        $("#co").innerHTML = ""; $("#cx").textContent = "";
        $("#cr").innerHTML = `<b>נסגרה.</b> נכנס <b class="num">${qn(R.in_kg)}</b> · יצא <b class="num">${qn(R.out_kg)}</b> · פחת <b class="num">${qn(R.loss_kg)}</b>${R.yield_pct != null ? ` · תפוקה <b class="num">${R.yield_pct}%</b>` : ""}
          <div class="co-wait"><b>ממתין לקרטון</b> – נכנס למלאי רק כשנשקל בעמדת הקרטונים:
          ${fz.map(x => `<div>${esc(pn(x.plu))} <b class="num">${qn(x.kg)}</b> ק"ג</div>`).join("")}</div>`;
        const ok = $("#cok"); ok.textContent = "סגור"; ok.onclick = () => { closeSheet(); have("fresh", true); }; }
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

  /* ---------- "מה יש לי" (אפי 11/12, 0364): כמויות בלבד, בלי ₪ ----------
     למעלה – "לטיפול" בקטן. חמש לשוניות:
       טריים – לכל חומר גלם (עוף, אחר כך הודו, בתוך כל אחד א'–ב') שורה עם הפלסטונים, ומתחתיה המוצרים שיוצאים ממנו:
               בתהליך (~הערכה) / במגשים / סה"כ / צפי מכר היום ויום העבודה הבא. השכבות מ-inv_layers, השיוך והצפי מ-inv_have.
       קפואים – בקר / עופות / כבש / דגים / אווז / ירקות קפואים / אחר. שורה לכל קבלה שעוד במלאי (יבואן, משחטה, קרטונים, תוקף).
       תבלינים, ירק וחומרי ייצור / אריזות ומדבקות / ניקוי ומתכלים – טבלה עם חיפוש, סינון לפי ספק וקבוצה, מיון בלחיצה על כותרת.
     כל פריט מופיע בלשונית אחת בלבד (tabOf). */
  const TABS = [["fresh", "טריים"], ["frozen", "קפואים"], ["cool", "קירור חנות"], ["shelf", "מוצרי מדף"], ["dry", "תבלינים, ירק וחומרי ייצור"], ["pack", "אריזות ומדבקות"], ["admin", "ניקוי ומתכלים"]];
  const MEAT = ["בקר", "עוף", "הודו", "כבש וטלה", "דגים", "אווז"];
  const MEAT_RX = /בקר|עגל|טלה|כבש|עוף|הודו|אנטריקוט|טומהוק|אסאדו|פרגי|כרעיים|ירכיים/;
  const dmy = d => d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(2, 4)}` : "—";
  const tabOf = x => x.category === "packaging" ? "pack" : x.category === "cleaning" || x.category === "consumable" ? "admin"
    : x.storage === "frozen" ? "frozen"
    : x.item_type === "product" ? (x.fresh ? "fresh" : /קפוא/.test(x.name || "") ? "frozen" : ST.shop && ST.shopK.has(String(x.item_id)) ? "shop" : "dry")
    : (x.pallet || (x.storage === "fresh" && (MEAT.includes(x.rgrp) || MEAT_RX.test(x.name || "")))) ? "fresh" : "dry";
  const tabName = k => (TABS.find(t => t[0] === k) || [0, ""])[1];
  const itemHref = x => `#inventory:item:${x.item_type}:${encodeURIComponent(x.item_id)}`;
  const uN = x => x.unit === "unit" ? "יח'" : 'ק"ג';
  const qtyCell = x => `${+x.total < 0 ? `<span class="down">${qn(INVC.r3(x.total))}</span>` : qn(INVC.r3(x.total))} <span class="mut">${uN(x)}</span>`;
  const HE_DAY = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
  const dayOf = d => new Date(d + "T12:00:00").getDay();
  const use60Cell = x => x.use60 == null || +x.use60 === 0 ? `<span class="mut">אין עדיין</span>`
    : `${qn(Math.round(+x.use60 * 10) / 10)} <span class="mut">${uN(x)}</span>`;

  /* "לטיפול" – שורה קטנה של תגיות; לחיצה פותחת את הרשימה */
  function todoSmall(r) {
    const rows = r.rows, oc = r.open_counts || [];
    const neg = rows.filter(x => +x.total < -0.0005).sort((a, b) => +a.total - +b.total);
    const soon = rows.filter(x => soonOf(r, x)).sort((a, b) => a.exp_first.localeCompare(b.exp_first));
    const low = rows.filter(x => (x.flags || []).includes("low") && +x.total >= -0.0005);
    const list = (k, xs, sub) => `<div class="hv-td" id="td-${k}" hidden>${xs.map(x => `<a class="row" href="${itemHref(x)}"><span>${esc(x.name)}<br><span class="mut inv-sub">${sub(x)}</span></span><b class="num" dir="ltr">${qtyCell(x)}</b></a>`).join("")}</div>`;
    const chip = (k, cls, txt) => `<button type="button" class="hv-chip ${cls}" data-td="${k}" aria-expanded="false">${txt}</button>`;
    const chips = [
      neg.length && chip("neg", "bad", `<b class="num">${neg.length}</b> במינוס`),
      soon.length && chip("soon", "", `<b class="num">${soon.length}</b> תוקף עד מחר`),
      low.length && chip("low", "", `<b class="num">${low.length}</b> נמוך`),
      oc.length && `<a class="hv-chip" href="#inventory:count${oc.length === 1 ? ":" + oc[0].id : ""}">ספירה פתוחה</a>`
    ].filter(Boolean);
    return `<div class="hv-todo"><span class="mut">לטיפול:</span> ${chips.join("") || `<span class="mut">אין כרגע</span>`}</div>`
      + (neg.length ? list("neg", neg, x => `${tabName(tabOf(x))} · חסרה קבלה, סריקה או ספירה`) : "")
      + (soon.length ? list("soon", soon, x => `תוקף <span class="num">${dm(x.exp_first)}</span>`) : "")
      + (low.length ? list("low", low, x => x.min != null ? `מינימום <span class="num">${qn(x.min)}</span>` : "") : "");
  }

  /* "מה יש לי" – הנתונים נטענים פעם אחת ונשמרים (90 שנ'); מעבר בין לשוניות ופתיחת שורות – בלי לטעון שוב.
     קירור חנות / מוצרי מדף – רק כשפותחים את הלשונית. force = רענון (גם התמונה השמורה של הטריים בענן). */
  async function have(tab, force) {
    const v = $("#v");
    ST.hv = ST.hv || {tab: "fresh", t: {}};
    const H = ST.hv;
    if (TABS.some(t => t[0] === tab)) H.tab = tab;
    const D0 = ST.hvData;
    if (force || !D0 || D0.store !== STORE.id || Date.now() - D0.at > 90000) {
      v.innerHTML = head("מה יש לי") + `<div class="empty">טוען…</div>`;
      try {
        const [r, F, wl] = await Promise.all([rpc("inv_have", {p_store: STORE.id}), rpc("inv_fresh", {p_store: STORE.id, p_force: !!force}),
          rpc("inv_wip_list", {p_store: STORE.id}).catch(() => [])]);
        ST.hvData = {store: STORE.id, at: Date.now(), r, F, wl};
        if (force || !ST.shopAt || Date.now() - ST.shopAt > 300000) { ST.shop = null; ST.shopK = new Set(); }
      } catch (e) { v.innerHTML = head("מה יש לי") + `<p class="err">${esc(e.message)}</p>`; return; }
    }
    const r = ST.hvData.r; ST.have = r;
    const orders = isBoss() || canSee("inventory.orders");
    v.innerHTML = head("מה יש לי") + todoSmall(r) + `
      <div class="seg ih-seg hv-tabs" id="hvT" role="tablist">${TABS.map(([k, t]) => `<button type="button" role="tab" data-k="${k}" class="${H.tab === k ? "on" : ""}" aria-selected="${H.tab === k}">${t}</button>`).join("")}</div>
      <div id="hvB"></div>
      <div class="inv-nav hv-actions"><a class="btn" href="#inventory:count">ספירה</a><a class="btn" href="#inventory:freeze">הקפאות</a>
        ${orders ? `<a class="btn" href="#inventory:order">המלצת הזמנה</a><a class="btn" href="#inventory:rules">ספקים והזמנות</a>` : ""}</div>`;
    $$("[data-td]").forEach(b => b.onclick = () => { const l = $("#td-" + b.dataset.td); l.hidden = !l.hidden; b.setAttribute("aria-expanded", String(!l.hidden)); });
    const show = () => H.tab === "fresh" ? freshTab(r, $("#hvB")) : H.tab === "frozen" ? frozenTab(r, $("#hvB"))
      : H.tab === "cool" || H.tab === "shelf" ? shopTab(r, H.tab, $("#hvB")) : plainTab(r, H.tab, $("#hvB"));
    $$("#hvT button").forEach(b => b.onclick = () => {
      H.tab = b.dataset.k;
      $$("#hvT button").forEach(y => { y.classList.toggle("on", y === b); y.setAttribute("aria-selected", String(y === b)); });
      history.replaceState(null, "", "#inventory:" + H.tab);
      show();
    });
    await show();
    // מוצרי החנות נטענים ברקע – כדי שמוצר מהקירור/מדף לא יופיע גם בתבלינים/אריזות
    if (!ST.shop) loadShop().then(() => { if (["dry", "pack", "admin"].includes(H.tab) && $("#hvB")) show(); }).catch(() => {});
  }

  /* מצב לכל לשונית: חיפוש, סינונים, מיון */
  const tabState = k => (ST.hv.t[k] = ST.hv.t[k] || {q: "", f: {}, sort: null, dir: 1});
  const match = (q, ...xs) => !q || xs.some(s => String(s == null ? "" : s).includes(q));
  const sel = (id, label, vals, cur) => vals.length > 1 ? `<label class="hv-f">${label}<select id="${id}"><option value="">הכול</option>${vals.map(x => `<option ${x === cur ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>` : "";
  const uniq = xs => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, "he"));
  const sortRows = (rows, S, cols) => {
    const c = cols.find(c => c.k === S.sort);
    if (!c) return rows;
    return rows.slice().sort((a, b) => { const x = c.v(a), y = c.v(b);
      if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
      return (typeof x === "number" ? x - y : String(x).localeCompare(String(y), "he")) * S.dir; });
  };
  const thead = (cols, S) => `<thead><tr>${cols.map(c => `<th class="${c.num ? "num" : ""} hv-sort" data-s="${c.k}">${c.t}${S.sort === c.k ? (S.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>`;
  const bindSort = (el, S, draw) => el.querySelectorAll("[data-s]").forEach(th => th.onclick = () => {
    if (S.sort === th.dataset.s) { if (S.dir < 0) S.sort = null; else S.dir = -1; } else { S.sort = th.dataset.s; S.dir = 1; }
    draw(); });

  /* קירור חנות / מוצרי מדף (0365): מוצרים מהקופה לפי הקבוצה שלהם. כמות = מה שנקלט אצלנו פחות מה שנמכר מאז;
     מוצר שלא נקלט אף פעם – "לא נקלט" (רק מכירות וצפי). נטען רק כשפותחים את הלשונית. */
  const shopKeys = s => new Set((s && s.rows || []).flatMap(y => [y.plu, y.barcode].filter(Boolean)));
  let shopP = null;
  const loadShop = () => shopP || (shopP = rpc("inv_shop", {p_store: STORE.id})
    .then(s => { ST.shop = s; ST.shopK = shopKeys(s); ST.shopAt = Date.now(); return s; })
    .finally(() => { shopP = null; }));
  async function shopTab(r, tab, el) {
    const S = tabState(tab);
    if (!ST.shop) { el.innerHTML = `<div class="empty">טוען…</div>`;
      try { await loadShop(); } catch (e) { el.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
      if (ST.hv.tab !== tab || !el.isConnected) return; }
    const sh = ST.shop;
    if (!(sh.groups || []).length) { el.innerHTML = `<p class="mut">עוד לא נקבע אילו קבוצות מהקופה שייכות ללשונית הזו.</p>`; return; }
    const mine = sh.rows.filter(y => y.tab === tab);
    const u = y => `<span class="mut">יח'</span>`;
    const cols = [
      {k: "code", t: "קוד", v: y => +y.plu || y.plu, c: y => `<span class="num">${esc(y.plu)}</span>`},
      {k: "name", t: "פריט", v: y => y.name, c: y => esc(y.name || "")},
      {k: "sup", t: "ספק", v: y => y.sup, c: y => esc(y.sup || "—")},
      {k: "qty", t: "כמות", num: true, v: y => y.qty == null ? null : +y.qty,
        c: y => y.qty == null ? `<span class="mut">לא נקלט</span>` : `${+y.qty < 0 ? `<span class="down">${qn(y.qty)}</span>` : qn(y.qty)} ${u(y)}`},
      {k: "s30", t: "נמכר ב־30 יום", num: true, v: y => +y.sold30 || 0, c: y => `${qn(y.sold30)} ${u(y)}`},
      {k: "last", t: "מכירה אחרונה", num: true, v: y => y.last_sale, c: y => dmy(y.last_sale)},
      {k: "use", t: "צפי מכר לחודשיים", num: true, v: y => y.use60 == null ? null : +y.use60,
        c: y => y.use60 == null ? `<span class="mut">אין עדיין</span>` : `${qn(y.use60)} ${u(y)}`}];
    const draw = () => {
      const q = S.q.trim();
      const rows = mine.filter(y => match(q, y.name, y.plu, y.barcode, y.sup) && (!S.f.sup || y.sup === S.f.sup) && (!S.f.grp || y.grp === S.f.grp)
        && (!S.f.got || y.qty != null));
      const tr = y => `<tr>${cols.map(c => `<td class="${c.num ? "num" : ""}">${c.c(y)}</td>`).join("")}</tr>`;
      let body;
      if (S.sort) body = sortRows(rows, S, cols).map(tr).join("");
      else {
        const by = {}; rows.forEach(y => (by[y.grp] = by[y.grp] || []).push(y));
        body = Object.keys(by).sort((a, b) => a.localeCompare(b, "he")).map(g => `<tr class="hv-gh"><td colspan="${cols.length}">${esc(g)} <span class="mut num">${by[g].length}</span></td></tr>`
          + by[g].sort((a, b) => String(a.name).localeCompare(String(b.name), "he")).map(tr).join("")).join("");
      }
      $("#spT").innerHTML = thead(cols, S) + `<tbody>${body || `<tr><td colspan="${cols.length}" class="mut">${q ? "לא נמצא" : "אין מוצרים בלשונית הזו"}</td></tr>`}</tbody>`;
      bindSort($("#spT"), S, draw);
    };
    el.innerHTML = `<div class="hv-bar"><input type="search" id="spQ" placeholder="חיפוש – שם, קוד, ברקוד או ספק" aria-label="חיפוש" autocomplete="off" value="${esc(S.q)}">
        ${sel("spS", "ספק", uniq(mine.map(y => y.sup)), S.f.sup)}${sel("spG", "קבוצה בקופה", uniq(mine.map(y => y.grp)), S.f.grp)}
        <label class="hv-f hv-chk"><input type="checkbox" id="spN" ${S.f.got ? "checked" : ""}> רק מה שנקלט במלאי</label></div>
      <div class="op-wrap"><table class="inv-t ih-t hv-t" id="spT"></table></div>
      <div class="foot"><span>הרשימה = מוצרים מהקבוצות האלה שנמכרו ב־90 הימים האחרונים או שנקלטו במלאי. כמות = מה שנקלט (קבלה או ספירה) פחות מה שנמכר בקופה מאז.
        "לא נקלט" = המוצר עוד לא עבר בקבלה או בספירה, ולכן הכמות לא ידועה. צפי לחודשיים = ${sh.ly ? "מה שנמכר באותם 60 יום בשנה שעברה, ואם אין – " : ""}מכירות 28 הימים האחרונים × 60/28.
        לחיצה על כותרת = מיון.</span></div>`;
    $("#spQ").oninput = e => { S.q = e.target.value; draw(); };
    const sS = $("#spS"), sG = $("#spG");
    if (sS) sS.onchange = e => { S.f.sup = e.target.value; draw(); };
    if (sG) sG.onchange = e => { S.f.grp = e.target.value; draw(); };
    $("#spN").onchange = e => { S.f.got = e.target.checked; draw(); };
    draw();
  }

  /* תבלינים וירק / אריזות ומדבקות / ניקוי ומתכלים */  function plainTab(r, tab, el) {
    const S = tabState(tab);
    const mine = r.rows.filter(x => tabOf(x) === tab && (+x.total !== 0 || x.use60 != null || (x.flags || []).length));
    const withExp = tab === "dry";
    const cols = [
      {k: "code", t: "קוד", v: x => x.code ? (isNaN(+x.code) ? x.code : +x.code) : null, c: x => `<span class="num">${esc(x.code || "")}</span>`},
      {k: "name", t: "פריט", v: x => x.name, c: x => `${esc(x.name)} ${flagTags(x.flags)}`},
      {k: "sup", t: "ספק", v: x => x.sup, c: x => esc(x.sup || "—")},
      {k: "qty", t: "כמות", num: true, v: x => +x.total, c: x => qtyCell(x)},
      ...(withExp ? [{k: "exp", t: "תוקף", num: true, v: x => x.exp_first, c: x => `<span class="${soonOf(r, x) ? "ih-soon" : ""}">${dm(x.exp_first)}</span>`}] : []),
      {k: "use", t: withExp ? "צפי שימוש לחודשיים" : "צפי שימוש לחודשיים", num: true, v: x => x.use60 == null ? null : +x.use60, c: x => use60Cell(x)}];
    const grpOf = x => x.item_type === "product" ? "מוצרים למכירה" : (x.rgrp || x.group || "אחר");
    const draw = () => {
      const q = S.q.trim();
      let rows = mine.filter(x => match(q, x.name, x.code, x.sup) && (!S.f.sup || x.sup === S.f.sup) && (!S.f.grp || grpOf(x) === S.f.grp));
      let body;
      if (S.sort) body = sortRows(rows, S, cols).map(x => tr(x)).join("");
      else {
        const by = {}; rows.forEach(x => (by[grpOf(x)] = by[grpOf(x)] || []).push(x));
        body = Object.keys(by).sort((a, b) => a.localeCompare(b, "he")).map(g => `<tr class="hv-gh"><td colspan="${cols.length}">${esc(g)} <span class="mut num">${by[g].length}</span></td></tr>`
          + by[g].sort((a, b) => a.name.localeCompare(b.name, "he")).map(x => tr(x)).join("")).join("");
      }
      $("#pvT").innerHTML = thead(cols, S) + `<tbody>${body || `<tr><td colspan="${cols.length}" class="mut">${q ? "לא נמצא" : "אין מלאי בלשונית הזו"}</td></tr>`}</tbody>`;
      bindSort($("#pvT"), S, draw);
      $$("#pvT [data-h]").forEach(t => t.onclick = () => { location.hash = t.dataset.h; });
    };
    const tr = x => `<tr class="ih-it" data-h="${itemHref(x)}">${cols.map(c => `<td class="${c.num ? "num" : ""}">${c.c(x)}</td>`).join("")}</tr>`;
    el.innerHTML = `<div class="hv-bar"><input type="search" id="pvQ" placeholder="חיפוש – שם, קוד או ספק" aria-label="חיפוש" autocomplete="off" value="${esc(S.q)}">
        ${sel("pvS", "ספק", uniq(mine.map(x => x.sup)), S.f.sup)}${sel("pvG", "קבוצה", uniq(mine.map(grpOf)), S.f.grp)}</div>
      <div class="op-wrap"><table class="inv-t ih-t hv-t" id="pvT"></table></div>
      <div class="foot"><span>כמות = מחסן + חנות. צפי לחודשיים = ${r.ly ? "מה שנמכר בקופה באותם 60 יום בשנה שעברה, ואם אין – " : ""}מה שיצא מהמלאי ליום מאז שהפריט נרשם במלאי (עד 28 יום) × 60.
        לחיצה על כותרת = מיון. לחיצה על פריט = כל התנועות שלו.</span></div>`;
    $("#pvQ").oninput = e => { S.q = e.target.value; draw(); };
    const sS = $("#pvS"), sG = $("#pvG");
    if (sS) sS.onchange = e => { S.f.sup = e.target.value; draw(); };
    if (sG) sG.onchange = e => { S.f.grp = e.target.value; draw(); };
    draw();
  }

  /* קפואים: לכל קבלה שעוד במלאי – שורה */
  const FROZEN_CATS = ["בקר", "עופות", "כבש", "דגים", "אווז", "ירקות קפואים", "אחר"];
  const frozenCat = x => {
    const g = x.rgrp || "", n = x.name || "";
    if (g === "בקר" || /בקר|עגל|אנטריקוט|אסאדו|צלי|שייטל|פילה בקר/.test(n)) return "בקר";
    if (g === "עוף" || g === "הודו" || /עוף|הודו|פרגי|כנפ|שניצל/.test(n)) return "עופות";
    if (g === "כבש וטלה" || /כבש|טלה/.test(n)) return "כבש";
    if (g === "דגים" || /דג|סלמון|אמנון|דניס|לברק/.test(n)) return "דגים";
    if (g === "אווז" || /אווז/.test(n)) return "אווז";
    if (g === "ירקות" || /ירק|שעועית|אפונה|תירס|במיה/.test(n)) return "ירקות קפואים";
    return "אחר";
  };
  function frozenTab(r, el) {
    const S = tabState("frozen");
    const items = r.rows.filter(x => tabOf(x) === "frozen" && +x.total !== 0);
    const lots = r.frozen_lots || [];
    const rows = [];
    items.forEach(x => {
      const ls = lots.filter(l => l.item_id === String(x.item_id) && l.item_type === x.item_type);
      const fcC = x.use60 == null ? null : x.kg_carton > 0 ? +x.use60 / +x.kg_carton : null;
      const base = {x, cat: frozenCat(x), raw: x.item_type === "product" ? "" : `${x.code ? x.code + " " : ""}${x.name}`};
      if (!ls.length) { rows.push(Object.assign({}, base, {code: x.code, name: x.name, src: x.item_type === "product" ? "—" : (x.sup || "—"),
        cartons: null, kg: +x.total, exp: x.exp_first, fc: fcC, fcKg: x.use60, first: true})); return; }
      ls.forEach((l, i) => rows.push(Object.assign({}, base, {
        code: l.src === "self" ? x.code : (l.sup_code || x.code), name: l.doc_name || x.name,
        src: l.src === "self" ? "ייצור עצמי" : l.src === "count" ? "נספר בספירה" : [l.sup, l.slaughter].filter(Boolean).join(" · "),
        cartons: l.cartons, kg: +l.kg, exp: l.exp, fc: fcC, fcKg: x.use60, first: i === 0})));
    });
    const cols = [
      {k: "code", t: "קוד", v: y => y.code ? (isNaN(+y.code) ? y.code : +y.code) : null, c: y => `<span class="num">${esc(y.code || "")}</span>`},
      {k: "name", t: "שם אצל היבואן", v: y => y.name, c: y => esc(y.name)},
      {k: "src", t: "יבואן / משחטה / ייצור עצמי", v: y => y.src, c: y => esc(y.src || "—")},
      {k: "raw", t: "חומר גלם", v: y => y.raw, c: y => esc(y.raw || "—")},
      {k: "ctn", t: "קרטונים", num: true, v: y => y.cartons, c: y => y.cartons != null ? qn(y.cartons) : "—"},
      {k: "kg", t: "משקל", num: true, v: y => y.kg, c: y => `${y.kg < 0 ? `<span class="down">${qn(INVC.r3(y.kg))}</span>` : qn(INVC.r3(y.kg))} <span class="mut">${uN(y.x)}</span>`},
      {k: "exp", t: "תפוגה", num: true, v: y => y.exp, c: y => `<span class="${y.exp && y.exp <= addDay(r.today, 1) ? "ih-soon" : ""}">${dmy(y.exp)}</span>`},
      {k: "fc", t: "צפי לחודשיים (קרטונים)", num: true, v: y => y.fc, c: y => !y.first ? "" : y.fc != null ? qn(Math.round(y.fc * 10) / 10)
        : +y.fcKg > 0 ? `${qn(y.fcKg)} <span class="mut">${uN(y.x)}</span>` : `<span class="mut">אין עדיין</span>`}];
    const draw = () => {
      const q = S.q.trim();
      const shown = rows.filter(y => match(q, y.name, y.code, y.src, y.raw) && (!S.f.src || y.src === S.f.src) && (!S.f.raw || y.raw === S.f.raw));
      let body = "";
      FROZEN_CATS.forEach(cat => {
        const xs = shown.filter(y => y.cat === cat);
        if (!xs.length) return;
        const kg = xs.filter(y => y.x.unit !== "unit").reduce((a, y) => a + y.kg, 0), ct = xs.reduce((a, y) => a + (+y.cartons || 0), 0);
        body += `<tr class="hv-gh"><td colspan="4">${esc(cat)}</td><td class="num">${ct ? qn(Math.round(ct)) : ""}</td><td class="num">${qn(Math.round(kg))}</td><td colspan="2"></td></tr>`
          + (S.sort ? sortRows(xs, S, cols) : xs.sort((a, b) => a.x.name.localeCompare(b.x.name, "he") || String(a.exp || "").localeCompare(String(b.exp || ""))))
            .map(y => `<tr class="ih-it" data-h="${itemHref(y.x)}">${cols.map(c => `<td class="${c.num ? "num" : ""}">${c.c(y)}</td>`).join("")}</tr>`).join("");
      });
      $("#fzT").innerHTML = thead(cols, S) + `<tbody>${body || `<tr><td colspan="${cols.length}" class="mut">${q ? "לא נמצא" : "אין מלאי קפוא"}</td></tr>`}</tbody>`;
      bindSort($("#fzT"), S, draw);
      $$("#fzT [data-h]").forEach(t => t.onclick = () => { location.hash = t.dataset.h; });
    };
    el.innerHTML = `<div class="hv-bar"><input type="search" id="fzQ2" placeholder="חיפוש – שם, קוד, יבואן או חומר גלם" aria-label="חיפוש" autocomplete="off" value="${esc(S.q)}">
        ${sel("fzS", "יבואן", uniq(rows.map(y => y.src)), S.f.src)}${sel("fzR", "חומר גלם", uniq(rows.map(y => y.raw)), S.f.raw)}</div>
      <div class="op-wrap"><table class="inv-t ih-t hv-t hv-wide" id="fzT"></table></div>
      <div class="foot"><span>כל שורה = קבלה שעוד במלאי (מה שיצא יורד מהישן). קרטונים = לפי הק"ג לקרטון באותה קבלה.
        צפי לחודשיים = ${r.ly ? "מכירה בקופה באותם 60 יום בשנה שעברה, ואם אין – " : ""}מה שיצא מהמלאי ליום מאז שהפריט נרשם במלאי (עד 28 יום) × 60, חלקי ממוצע הק"ג לקרטון. "אין עדיין" = עוד לא נרשמה יציאה.</span></div>`;
    $("#fzQ2").oninput = e => { S.q = e.target.value; draw(); };
    const a = $("#fzS"), b = $("#fzR");
    if (a) a.onchange = e => { S.f.src = e.target.value; draw(); };
    if (b) b.onchange = e => { S.f.raw = e.target.value; draw(); };
    draw();
  }

  /* ---------- טריים (0366, אפי 11/12 – הדגמה 2): שורה לכל חומר גלם, ובלחיצה – שורה לכל מקור ----------
     מקור = ספק (הפלסטונים שלו + מה שבתהליך ממנו + המגשים ממנו) או פירוק שלנו (מחומר גלם אחר, עם עקיבות).
     מוצר שרק נארז מהחומר הגלם (מוצר אחד) – באותה שורה. מוצרי ביניים (wip_pools): הערכה רק למוצרים שבהערכה,
     והמוצרים "לפי דרישה" – רק מה שנארז. הנתונים מ-inv_fresh (תמונה שמורה שמתרעננת כל 2 דק'). */
  const K1 = v => qn(Math.round((+v || 0) * 10) / 10);
  const hmL = iso => iso ? new Date(iso).toLocaleTimeString("he-IL", {hour: "2-digit", minute: "2-digit"}) : "";
  const dmL = iso => iso ? dm(new Date(iso).toLocaleDateString("sv-SE", {timeZone: "Asia/Jerusalem"})) : "";
  const BIRDS = [["עוף", "עוף טרי"], ["הודו", "הודו טרי"], ["בקר", "בקר טרי"], ["כבש וטלה", "כבש וטלה טרי"], ["אחר", "אחר"]];
  const birdOfGroup = g => /הודו/.test(g || "") ? "הודו" : /עוף/.test(g || "") ? "עוף" : /בקר|עגל/.test(g || "") ? "בקר" : /כבש|טלה/.test(g || "") ? "כבש וטלה" : null;
  const SUP_STOP = /^(עוף|הודו|והודו|עופות|שיווק|תעשיות|בעמ|בע|מ|חברת|ושות)$/;
  const supKey = s => { const w = String(s || "").replace(/["'״׳()\d.,+-]/g, " ").split(/\s+/).filter(x => x.length > 1 && !SUP_STOP.test(x)); return w[0] || String(s || "").trim() || "?"; };
  const cellKgN = (kg, n, u) => kg > 0.05 ? `<span class="n">${K1(kg)}</span><small class="c" title="${u}">${qn(Math.max(1, Math.round(n || 0)))}</small>` : `<span class="dash">—</span>`;
  const cellW = v => v > 0.05 ? `<span class="n est">~${K1(v)}</span>` : `<span class="dash">—</span>`;
  const minS = (a, b) => !a ? b : !b ? a : a < b ? a : b;

  // שם השורה: "בפלסטון"/"תפזורת" מיותר – יש עמודת פלסטונים

  const rowName = x => String(x || "").replace(/(^|\s)(בפלסטון|בתפזורת|תפזורת)(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();

  function freshModel(r, F) {
    const today = r.today, pools = F.pools || [], meta = F.rmeta || {};
    const est = new Set(), dem = new Set(), poolOf = {};
    pools.forEach(p => { (p.estimate || []).forEach(x => { est.add(String(x)); poolOf[x] = p; });
      [...(p.members || []), ...(p.plu ? [p.plu] : [])].forEach(x => { if (!est.has(String(x))) dem.add(String(x)); poolOf[x] = poolOf[x] || p; }); });
    const famRaw = r.fam_raw || {}, pluRaw = r.plu_raw || {};
    // חומרי גלם מאותה משפחה (חזה עוף חצוי / חזה עוף חצוי פרימיום) = שורה אחת, של החומר הגלם של המשפחה
    const canon = {}; Object.values(meta).forEach(m => { const fm = famRaw[m.raw_fam || m.fam]; if (m.raw && fm && fm.id) canon[m.raw] = String(fm.id); });
    const C = id => id == null ? id : canon[id] || String(id);
    const runRaw = m => m ? C(String(m.raw || (famRaw[m.fam] || {}).id || "fam:" + (m.fam || "?"))) : null;
    const raws = {};
    const rawOf = (id, o) => (raws[id] = raws[id] || Object.assign({id, code: "", name: "", bird: "אחר", lines: [], prods: [], merged: null, pools: new Set()}, o));
    r.rows.filter(x => tabOf(x) === "fresh" && x.item_type !== "product" && C(String(x.item_id)) === String(x.item_id))
      .forEach(x => rawOf(String(x.item_id), {code: x.code, name: x.name, bird: birdOfGroup(x.rgrp) || birdOfGroup(x.name) || "אחר", x}));
    (F.raw || []).forEach(l => { const m = famRaw[l.fam];
      const R = m ? rawOf(String(m.id), {code: m.code, name: m.name, bird: birdOfGroup(m.grp) || "אחר"}) : rawOf("fam:" + l.fam, {name: l.fam, bird: birdOfGroup(l.fam) || "עוף"});
      R.lines.push(l); });
    Object.values(meta).forEach(m => { const id = runRaw(m); if (!raws[id]) rawOf(id, {code: m.raw_code || "", name: m.raw_name || m.fam || "", bird: birdOfGroup(m.raw_name) || birdOfGroup(m.fam) || "אחר"}); });
    // המוצרים: מה שבתהליך, מה שבמגשים, ומה שיש לו צפי מכר היום
    const wipBy = {}; (F.wip || []).forEach(w => Object.entries(w.rem).forEach(([p, kg]) => (wipBy[p] = wipBy[p] || []).push({run: w.run, kg: +kg})));
    const plus = new Set([...Object.keys(wipBy), ...Object.keys(F.trays || {}), ...Object.keys(F.seas || {})]);
    Object.entries(r.fc || {}).forEach(([p, d]) => { if ((d[today] || 0) > 0 && (pluRaw[p] || est.has(p) || dem.has(p))) plus.add(p); });
    const names = Object.assign({}, F.names || {}); r.rows.forEach(x => { if (x.item_type === "product") names[String(x.item_id)] = x.name; });
    const poolRaw = {};
    pools.forEach(p => { for (const x of [...(p.estimate || []), ...(p.members || [])]) if (pluRaw[x]) { poolRaw[p.key] = C(String(pluRaw[x])); break; } });
    const fcOf = p => { const d = (r.fc || {})[p]; return d && d[today] != null ? +d[today] : null; };
    // צפי ליומיים הבאים: שני ימי העבודה שאחרי היום (שבת/סגור לא בצפי – אחרי שישי = ראשון ושני)
    const fc2Of = p => { const d = (r.fc || {})[p]; if (!d) return null; const ks = Object.keys(d).filter(k => k > today).sort().slice(0, 2);
      return ks.length ? ks.reduce((a, k) => a + (+d[k] || 0), 0) : null; };
    const nrm = x => String(x || "").replace(/["'״׳.]/g, " ").replace(/(^|\s)(טרי|בפלסטון|פלסטון|בתפזורת|תפזורת)(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
    const rawByName = {};
    Object.values(famRaw).forEach(m => { if (m && m.id) rawByName[nrm(m.name)] = rawByName[nrm(m.name)] || C(String(m.id)); });
    Object.values(raws).forEach(R => { if (R.name && !R.none) rawByName[nrm(R.name)] = rawByName[nrm(R.name)] || R.id; });
    const P = {};
    plus.forEach(p => {
      const pool = poolOf[p], kind = est.has(p) ? "est" : dem.has(p) ? "dem" : "plain";
      // מוצר בשם של חומר גלם (101 שוקיים עוף טרי = 157) – בשורה שלו, גם כשרוב הכמות הגיעה מפירוק שלנו (כרעיים)
      let rid = pool ? (poolRaw[pool.key] || C(pluRaw[p])) : (rawByName[nrm(names[p])] || C(pluRaw[p]));
      if (!rid) { const wr = (wipBy[p] || [])[0]; rid = wr ? runRaw(meta[wr.run]) : null; }
      if (!rid) { const b = birdOfGroup((r.plu_group || {})[p]) || "אחר"; rid = "none:" + b; rawOf(rid, {name: "מוצרים בלי חומר גלם מקושר", bird: b, none: true}); }
      if (!raws[rid]) { const fm = Object.values(famRaw).find(m => m && C(String(m.id)) === rid); rawOf(rid, fm ? {code: fm.code, name: fm.name, bird: birdOfGroup(fm.grp) || "אחר"} : {name: "חומר גלם", bird: birdOfGroup((r.plu_group || {})[p]) || "אחר"}); }
      P[p] = {plu: p, name: names[p] || "מוצר " + p, kind, pool, rid, fc: fcOf(p), fc2: fc2Of(p)};
      raws[rid].prods.push(P[p]);
      if (pool) raws[rid].pools.add(pool.key);
    });
    // מוצר אחד שרק נארז מהחומר הגלם – באותה שורה
    // המוצר שרק נארז: השם שלו = שם החומר הגלם (בלי "טרי"); מוצר יחיד – גם הוא
    Object.values(raws).forEach(R => { if (R.none) return; const pl = R.prods.filter(x => x.kind === "plain");
      R.merged = pl.find(x => nrm(x.name) === nrm(R.name)) || (pl.length === 1 ? pl[0] : null); });

    // המקורות של שורה
    const subsOf = (R, prod) => {
      const S = {}, sub = (k, o) => (S[k] = S[k] || Object.assign({k, who: "", own: false, names: new Set(), pl: 0, pn: 0, wip: 0, tr: 0, tn: 0, ek: null, got: null, sl: null, notes: new Set()}, o));
      if (!prod || prod === R.merged) R.lines.forEach(l => { const s = sub("s:" + supKey(l.sup), {});
        if (!s.who || l.sup.length > s.who.length) s.who = l.sup; s.names.add(l.name); s.pl += +l.kg || 0; s.pn += +l.n || 0;
        s.ek = minS(s.ek, l.ek); s.got = minS(s.got, (l.got || "").slice(0, 10)); });
      const p = prod || R.merged;
      if (!p) return Object.values(S);
      const rowRaw = prod && prod !== R.merged ? null : R.id;
      const keyOf = m => {
        const rr = runRaw(m);
        if (rowRaw && rr !== rowRaw) return sub("o:" + rr + ":" + dmL(m.at), {who: "פירוק שלנו", own: true, from: m});
        const s = sub("s:" + supKey(m.sup) + (rowRaw ? "" : ":" + rr), {from: m});
        if (!s.who) s.who = m.sup || "?"; return s; };
      (wipBy[p.plu] || []).forEach(w => { const m = meta[w.run]; if (!m) return; const s = keyOf(m); s.wip += w.kg; (s.runs = s.runs || []).push({m, kg: w.kg}); s.ek = minS(s.ek, m.exp); s.sl = minS(s.sl, m.sl); });
      // בתיבול (מסך הייצור – "תיבול"): עד שנארז
      ((F.seas || {})[p.plu] || []).forEach(t => { const s = sub("t:" + supKey(t.sup) + ":" + t.task, {who: t.sup || "?", seas: t});
        s.wip += +t.kg || 0; });
      ((F.trays || {})[p.plu] || {by: []}).by.forEach(b => { const m = b.run && meta[b.run];
        const s = m ? keyOf(m) : sub("?", {who: "לא ידוע מאיזו קבלה"});
        s.tr += +b.kg || 0; s.tn += +b.n || 0; s.ek = minS(s.ek, b.exp || (m && m.exp)); if (m) s.sl = minS(s.sl, m.sl); });
      return Object.values(S);
    };
    return {raws, P, subsOf, F, today, fcOf};
  }

  function freshTab(r, el) {
    const F = ST.hvData && ST.hvData.F;
    if (!F) { el.innerHTML = `<p class="err">אין נתונים על הטריים</p>`; return; }
    const S = tabState("fresh"); S.open = S.open || {}; S.closed = S.closed || {};
    const M = freshModel(r, F), meta = F.rmeta || {};
    const subLine = (s, row) => {
      const m = s.from;
      const nm = s.names.size ? [...s.names].map(x => `"${esc(x)}"`).join(" · ") : m && !s.own && row.key.startsWith("p:") ? `מ־${esc(m.raw_code || "")} ${esc(m.raw_name || m.fam || "")}` : "";
      const det = [];
      if (s.seas) det.push(`לתיבול ${dmL(s.seas.at)} ${hmL(s.seas.at)}`, esc(s.seas.by || ""), s.seas.name ? `מ"${esc(s.seas.name)}"` : "", s.seas.status === "open" ? "בתיבול" : "תובל, ממתין לאריזה");
      if (s.own && m) det.push(`פורק ${dmL(m.at)}`, `מ־${esc((m.raw_code ? m.raw_code + " " : "") + (m.raw_name || m.fam || ""))}`, esc(m.sup || ""));
      else if (s.got) det.push(`נקלט ${dm(s.got)}`);
      if (s.sl) det.push(`שחיטה ${dm(s.sl)}`);
      if (s.ek) det.push(`<span class="${s.ek <= M.today ? "ih-soon" : ""}">תוקף ${dm(s.ek)}</span>`);
      return `<tr class="hv-sub"><td colspan="2"><span class="hv-k ${s.own ? "own" : s.k === "?" ? "unk" : ""}">${esc(s.own ? "פירוק שלנו" : supShort(s.who))}</span>${nm}
          <div class="hv-src">${det.filter(Boolean).join(" · ")}</div></td>
        <td class="num">${cellKgN(s.pl, s.pn, "פלס'")}</td><td class="num">${cellW(s.wip)}</td><td class="num">${cellKgN(s.tr, s.tn, "מגש")}</td><td></td><td></td></tr>`;
    };
    const supShort = w => String(w || "").replace(/\s*\(\d+\)\s*/g, " ").replace(/\s*בע["״]?מ\s*$/, "").trim();
    const rowTot = subs => subs.reduce((a, s) => ({pl: a.pl + s.pl, pn: a.pn + s.pn, wip: a.wip + s.wip, tr: a.tr + s.tr, tn: a.tn + s.tn}), {pl: 0, pn: 0, wip: 0, tr: 0, tn: 0});
    const has = t => t.pl > 0.05 || t.wip > 0.05 || t.tr > 0.05;
    // הוזמן באתר ועוד לא נלקט – לתצוגה בלבד (המגשים כבר בלי מה שנלקט)
    const siteExp = x => { const e = x.p && (F.site_exp || {})[String(x.p.plu)];
      return e && +e.qty > 0 ? `<span class="hv-site">הוזמן באתר ${K1(e.qty)}${+e.orders > 1 ? ` · ${e.orders} הזמנות` : ""}</span>` : ""; };

    const ROWS = {};
    const draw = () => {
      const q = S.q.trim(), only = !!S.f.stock;
      let body = "";
      BIRDS.forEach(([b, title]) => {
        const rs = Object.values(M.raws).filter(R => R.bird === b).sort((a, c) => (!!a.none - !!c.none) || a.name.localeCompare(c.name, "he"));
        const out = []; let G = {pl: 0, pn: 0, wip: 0, tr: 0, tn: 0, fc: 0, fc2: 0};
        rs.forEach(R => {
          const rawHit = match(q, R.name, R.code, R.merged && R.merged.name, R.merged && R.merged.plu);
          const rsub = M.subsOf(R), rt = rowTot(rsub);
          const fcR = R.merged ? R.merged.fc : null, fc2R = R.merged ? R.merged.fc2 : null;
          const item = (key, code, name, subs, t, fc, extra, fc2, R_, p_) => ({key, code, name, subs, t, fc, extra, fc2, R: R_, p: p_});
          const list = [];
          if (!R.none) list.push(item("r:" + R.id, R.code || (R.merged ? R.merged.plu : ""), rowName(R.name), rsub, rt, fcR, R.merged ? `<span class="hv-also">${esc(R.merged.plu)} ${esc(R.merged.name)}</span>` : "", fc2R, R, R.merged));
          const plain = R.prods.filter(x => x.kind === "plain" && x !== R.merged).sort((a, c) => a.name.localeCompare(c.name, "he"));
          plain.forEach(p => { const s = M.subsOf(R, p); list.push(item("p:" + p.plu, p.plu, p.name, s, rowTot(s), p.fc, "", p.fc2, R, p)); });
          const ests = R.prods.filter(x => x.kind === "est").sort((a, c) => a.name.localeCompare(c.name, "he"));
          const dems = R.prods.filter(x => x.kind === "dem").sort((a, c) => a.name.localeCompare(c.name, "he"));
          if (ests.length) { list.push({mini: `מ${esc(R.name)} – הערכה כשמעבירים לתהליך`});
            ests.forEach(p => { const s = M.subsOf(R, p); list.push(item("p:" + p.plu, p.plu, p.name, s, rowTot(s), p.fc, "", p.fc2, R, p)); }); }
          if (dems.length) { list.push({mini: "לפי דרישה – יורד מההערכה, מופיע רק מה שנארז"});
            dems.forEach(p => { const s = M.subsOf(R, p); list.push(item("p:" + p.plu, p.plu, p.name, s, rowTot(s), p.fc, "", p.fc2, R, p)); }); }
          let shown = list.filter(x => x.mini || ((!q || rawHit || match(q, x.name, x.code)) && (!only || has(x.t)) && (has(x.t) || (x.fc || 0) > 0)));
          // כותרת "הערכה"/"לפי דרישה" בלי שורות אחריה – לא מציגים
          shown = shown.filter((x, i) => !x.mini || (shown[i + 1] && !shown[i + 1].mini));
          const real = shown.filter(x => !x.mini);
          if (!real.length) return;
          if (!R.none && !real.some(x => x.key === "r:" + R.id)) shown.unshift(item("r:" + R.id, R.code || "", rowName(R.name), [], {pl: 0, pn: 0, wip: 0, tr: 0, tn: 0}, null, "", null, R, null));
          real.forEach(x => { G.pl += x.t.pl; G.pn += x.t.pn; G.wip += x.t.wip; G.tr += x.t.tr; G.tn += x.t.tn; G.fc += x.fc || 0; G.fc2 += x.fc2 || 0; });
          out.push(...shown);
        });
        if (!out.length) return;
        const closed = !!S.closed[b] && !q;
        body += closed
          ? `<tr class="hv-gh hv-grp" data-b="${b}"><td colspan="2"><span class="hv-ar">◂</span> ${esc(title)}</td><td class="num">${cellKgN(G.pl, G.pn, "פלס'")}</td>
              <td class="num">${cellW(G.wip)}</td><td class="num">${cellKgN(G.tr, G.tn, "מגש")}</td><td class="num">${G.fc ? `<span class="n">${K1(G.fc)}</span>` : ""}</td><td class="num">${G.fc2 ? `<span class="n">${K1(G.fc2)}</span>` : ""}</td></tr>`
          : `<tr class="hv-gh hv-grp" data-b="${b}"><td colspan="7"><span class="hv-ar">▾</span> ${esc(title)} <span class="mut hv-hint">· לחיצה למזעור</span></td></tr>`;
        if (closed) return;
        out.forEach(x => {
          if (!x.mini) ROWS[x.key] = x;
          if (x.mini) { body += `<tr class="hv-mini"><td colspan="7">${x.mini}</td></tr>`; return; }
          const op = !!S.open[x.key] && x.subs.length;
          body += `<tr class="hv-row ${op ? "open" : ""} ${x.key.startsWith("r:") ? "hv-rawrow" : ""}" data-k="${esc(x.key)}"><td class="code">${esc(x.code || "")}</td>
            <td><span class="hv-nm">${esc(x.name)}</span>${x.subs.length ? `<span class="hv-ar">${op ? "▴" : "▾"}</span>` : ""}${x.extra || ""}${siteExp(x)}</td>
            <td class="num">${cellKgN(x.t.pl, x.t.pn, "פלס'")}</td><td class="num">${cellW(x.t.wip)}</td><td class="num">${cellKgN(x.t.tr, x.t.tn, "מגש")}</td>
            <td class="num">${x.fc != null && x.fc > 0 ? `<span class="n">${K1(x.fc)}</span>` : `<span class="dash">—</span>`}</td>
            <td class="num">${x.fc2 != null && x.fc2 > 0 ? `<span class="n">${K1(x.fc2)}</span>` : `<span class="dash">—</span>`}</td></tr>`;
          if (op) body += x.subs.sort((a, c) => (a.own - c.own) || (c.pl + c.wip + c.tr) - (a.pl + a.wip + a.tr)).map(s => subLine(s, x)).join("");
        });
      });
      $("#frT").innerHTML = `<colgroup><col class="c-code"><col><col class="c-num"><col class="c-num"><col class="c-num"><col class="c-fc"><col class="c-fc"></colgroup>
        <thead><tr><th>קוד</th><th class="hv-l">פריט</th><th>פלסטונים<span class="u">ק"ג</span><small>מס'</small></th><th>בתהליך<span class="u">~ק"ג</span><small>&nbsp;</small></th><th>מגשים<span class="u">ק"ג</span><small>מס'</small></th><th>צפי היום<span class="u">ק"ג</span><small>&nbsp;</small></th><th>צפי יומיים<span class="u">ק"ג</span><small>&nbsp;</small></th></tr></thead>
        <tbody>${body || `<tr><td colspan="7" class="mut">${q ? "לא נמצא" : "אין כרגע מלאי טרי"}</td></tr>`}</tbody>`;
    };
    const RUNS = F.runs || [];
    const pname2 = plu => (M.P[String(plu)] || {}).name || plu;
    const ago = Math.max(0, Math.round((Date.now() - new Date(F.as_of).getTime()) / 60000));
    el.innerHTML = `<div class="hv-bar"><input type="search" id="frQ" placeholder="חיפוש – מוצר או חומר גלם, שם או קוד" aria-label="חיפוש" autocomplete="off" value="${esc(S.q)}">
        <label class="hv-f hv-chk"><input type="checkbox" id="frS" ${S.f.stock ? "checked" : ""}> רק מה שיש במלאי</label>
        <button type="button" class="btn hv-ref" id="frR">רענון <span class="mut">(${ago ? `לפני ${ago} דק'` : "עכשיו"})</span></button></div>
      <div class="op-wrap hv-frw"><table class="inv-t hv-fr" id="frT"></table></div>
      <div class="foot"><span>פלסטונים = מהקבלה ועוד לא נסרקו. בתהליך = נסרקו ועוד לא נארזו, הערכה לפי הניצולת (~).
        מגשים = מה שנארז ב־${F.tray_days} הימים האחרונים פחות מה שנמכר בקופה באותם ימים (הנמכר יורד מהישן).
        צפי = ממוצע 4 הימים האחרונים מאותו יום בשבוע בקופה (צפי יומיים = שני ימי העבודה הבאים). לחיצה על שורה = כרטיס: ממה מורכב המלאי, והעברה לקפוא.</span></div>
      <details class="hv-det"><summary>בתהליך עכשיו – פירוט (<span class="num">${RUNS.length}</span>)</summary>
        <div class="list" id="lyR">${RUNS.map(g => `<div class="row ly-run">
          <div><b>${esc(g.name || "")}</b> <span class="mut">${esc(g.opt || "")}</span>
            <div class="mut ly-s">${esc(g.sup || "")}${g.worker ? " · " + esc(g.worker) : ""} · <span class="num">${dmL(g.at)} ${hmL(g.at)}</span> · <span class="num">${g.n}</span> פלסטונים · נכנס <span class="num">${K1(g.in_kg)}</span> ק"ג</div>
            ${g.bulk ? `<div class="ly-s">תפזורת לחנות – נסגר בסוף היום</div>` : `<div class="ly-s">${(g.expected || []).map(e => `${esc(pname2(e.plu))}: <span class="num">${K1(e.out)}</span> מתוך ~<span class="num">${K1(e.kg)}</span>`).join(" · ")}</div>`}
            ${+g.frozen_kg ? `<div class="ly-s">הוקפא בתפזורת: <span class="num">${K1(g.frozen_kg)}</span> ק"ג</div>` : ""}</div>
          <button class="btn" data-frz="${g.grp}" type="button">הוקפא בתפזורת</button></div>`).join("") || `<p class="mut">אין פלסטונים פתוחים בתהליך.</p>`}</div>
        <div id="hvW"></div>
        <div class="inv-nav">${isBoss() ? `<a class="btn" href="#inventory:yields">ניצולת לפי תהליך, ספק ועובד</a>` : ""}</div></details>`;
    $("#frQ").oninput = e => { S.q = e.target.value; draw(); };
    $("#frS").onchange = e => { S.f.stock = e.target.checked; draw(); };
    $("#frR").onclick = () => have("fresh", true);
    $("#frT").onclick = e => {
      const tr = e.target.closest("tr"); if (!tr) return;
      if (tr.dataset.b) { S.closed[tr.dataset.b] = !S.closed[tr.dataset.b]; draw(); }
      else if (tr.dataset.k && ROWS[tr.dataset.k]) freshCard(ROWS[tr.dataset.k], M, subLine);
    };
    el.querySelectorAll("#lyR [data-frz]").forEach(b => b.onclick = () => frozenSheet(+b.dataset.frz));
    draw();
    wipSection($("#hvW"), ST.hvData.wl || []);
  }

  /* כרטיס שורה בטריים (אפי 11/12): כל מה שיש בשורה + העברה לקפוא מהפלסטונים או ממה שבתהליך. רק ק"ג – התאריך = היום.
     הפריט הקפוא נבחר לבד (אותו שם + "קפוא", אחרת פריט קפוא חדש בשם הזה); אפשר להחליף. עובד = לאישור הבעלים (inv_freeze_move). */
  function freshCard(x, M, subLine) {
    const t = x.t, R = x.R, raw = x.key.startsWith("r:");
    const subs = x.subs.slice().sort((a, c) => (a.own - c.own) || (c.pl + c.wip + c.tr) - (a.pl + a.wip + a.tr));
    const G = {};
    subs.forEach(s => (s.runs || []).forEach(({m, kg}) => { if (!m.grp) return; const g = G[m.grp] = G[m.grp] || {grp: m.grp, kg: 0, m}; g.kg += kg; }));
    Object.keys(G).forEach(k => { if (G[k].kg < 0.05) delete G[k]; });
    const grps = Object.values(G).sort((a, c) => String(a.m.at).localeCompare(String(c.m.at)));
    // רק ממה שבתהליך (0353 – יורד מהקבוצה). פלסטון סגור נספר מהקבלה פחות הסריקות – קודם סורקים אותו לעבודה, ואז מקפיאים.
    const canPl = false;
    const kpi = (k, v, s) => `<div class="kpi"><span class="k">${k}</span><b class="num">${v}</b><span class="s">${s || "&nbsp;"}</span></div>`;
    const kgS = v => v > 0.05 ? K1(v) + ' ק"ג' : "—";
    const base = String(x.name || "").replace(/(^|\s)(טרי|בפלסטון|בתפזורת|תפזורת)(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
    openSheet(`<h3>${esc(x.name)} <span class="mut num">${esc(x.code || "")}</span></h3>
      <div class="kpis">${kpi("פלסטונים", kgS(t.pl), t.pl > 0.05 ? qn(Math.round(t.pn)) + " פלסטונים" : "")}${kpi("בתהליך", t.wip > 0.05 ? "~" + kgS(t.wip) : "—", "הערכה לפי הניצולת")}
        ${kpi("מגשים", kgS(t.tr), t.tr > 0.05 ? qn(Math.round(t.tn)) + " מגשים" : "")}${kpi("צפי היום", x.fc > 0 ? K1(x.fc) + ' ק"ג' : "—")}${kpi("צפי יומיים", x.fc2 > 0 ? K1(x.fc2) + ' ק"ג' : "—", "שני ימי העבודה הבאים")}</div>
      ${subs.length ? `<h3>ממה מורכב</h3><div class="op-wrap"><table class="inv-t hv-fr"><colgroup><col class="c-code"><col><col class="c-num"><col class="c-num"><col class="c-num"><col class="c-fc"><col class="c-fc"></colgroup>
        <thead><tr><th colspan="2" class="hv-l">מקור</th><th>פלסטונים<span class="u">ק"ג</span><small>מס'</small></th><th>בתהליך<span class="u">~ק"ג</span><small>&nbsp;</small></th><th>מגשים<span class="u">ק"ג</span><small>מס'</small></th><th colspan="2"></th></tr></thead>
        <tbody>${subs.map(s => subLine(s, x)).join("")}</tbody></table></div>` : ""}
      ${!grps.length && t.pl > 0.05 ? `<p class="mut">להקפיא פלסטון שלם: קודם לסרוק אותו לעבודה במסך הייצור, ואז הוא יופיע כאן תחת "בתהליך".</p>` : ""}
      ${canPl || grps.length ? `<h3>העברה לקפוא</h3>
        <div class="seg" id="fcS">${canPl ? `<button type="button" data-s="pl">מהפלסטונים (${K1(t.pl)} ק"ג)</button>` : ""}${grps.map(g => `<button type="button" data-g="${g.grp}">מבתהליך – ${esc(String(g.m.sup || "").replace(/\s*בע["״]?מ\s*$/, ""))} ${dmL(g.m.at)} (~${K1(g.kg)} ק"ג)</button>`).join("")}</div>
        <label>כמה ק"ג הועבר לקפוא<input id="fcK" inputmode="decimal" class="inv-bignum" autocomplete="off"></label>
        <div class="ly-s" id="fcTo">מחפש את הפריט הקפוא…</div>
        <div id="fcCh" hidden><input type="search" id="fcQ" placeholder="פריט קפוא אחר – שם או קוד" autocomplete="off"><div class="list" id="fcL"></div></div>
        <p class="err" id="fcX"></p><button class="btn primary mob-big" id="fcOk" type="button" disabled>${isBoss() ? "העברה לקפוא" : "שליחה לאישור"}</button>` : ""}`);
    if (!canPl && !grps.length) return;
    let src = null, to = null, newName = null;
    const ok = () => { $("#fcOk").disabled = !(src && (to || newName) && INVC.num($("#fcK").value) > 0); };
    const showTo = () => { $("#fcTo").innerHTML = `יעבור ל: <b>${esc(to ? to.name : newName)}</b>${to ? "" : " (פריט קפוא חדש)"} · <a href="#" class="link" id="fcC">להחליף</a>`;
      $("#fcC").onclick = e => { e.preventDefault(); $("#fcCh").hidden = false; $("#fcQ").focus(); }; ok(); };
    $$("#fcS button").forEach(b => b.onclick = () => { src = b.dataset.s ? {pl: true} : {grp: +b.dataset.g}; $$("#fcS button").forEach(y => y.classList.toggle("on", y === b)); ok(); });
    const only = $$("#fcS button"); if (only.length === 1) only[0].click();
    $("#fcK").oninput = ok;
    (async () => {
      let rows = []; try { rows = await rpc("inv_freeze_items", {p_store: STORE.id, p_q: base, p_side: "to"}) || []; } catch (e) { rows = []; }
      to = rows.find(i => /קפוא/.test(i.name || "")) || null;
      if (!to) newName = base + " קפוא";
      showTo();
    })();
    let seq = 0;
    $("#fcQ").oninput = async () => {
      const q = $("#fcQ").value.trim(), my = ++seq; let rows = [];
      if (q.length > 1) { try { rows = await rpc("inv_freeze_items", {p_store: STORE.id, p_q: q, p_side: "to"}) || []; } catch (e) { rows = []; } }
      if (my !== seq) return;
      $("#fcL").innerHTML = rows.slice(0, 8).map((i, k) => `<button type="button" class="row" data-k="${k}"><span>${esc(i.name)}</span><b class="num">${esc(i.code || (i.type === "product" ? i.id : ""))}</b></button>`).join("");
      $$("#fcL [data-k]").forEach(b => b.onclick = () => { to = rows[+b.dataset.k]; newName = null; $("#fcCh").hidden = true; $("#fcL").innerHTML = ""; showTo(); });
    };
    $("#fcOk").onclick = async () => {
      const kg = INVC.num($("#fcK").value);
      if (!(kg > 0)) return $("#fcX").textContent = "לכתוב כמה ק\"ג";
      if (src.pl && kg > t.pl + 0.5) return $("#fcX").textContent = `בפלסטונים יש ${K1(t.pl)} ק"ג`;
      $("#fcOk").disabled = true;
      try {
        const r = await rpc("inv_freeze_move", {p_store: STORE.id, p_from_type: src.pl ? "raw" : null, p_from_id: src.pl ? String(R.id) : null,
          p_to_type: to ? to.type : null, p_to_id: to ? String(to.id) : null, p_kg: kg, p_expires: null, p_note: null,
          p_new_name: to ? null : newName, p_new_code: null, p_lot: null, p_photo: null, p_ref: "ui:" + crypto.randomUUID(), p_via: "app",
          p_wip_grp: src.grp || null});
        closeSheet(); ST.ov = null;
        toast(r.status === "proposed" ? "נשלח לאישור הבעלים" : r.warn ? "הועבר. " + r.warn : `הועבר: ${qn(r.kg)} ק"ג → ${r.to}`);
        have("fresh", true);
      } catch (e) { $("#fcX").textContent = e.message; ok(); }
    };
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
        have("fresh", true);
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
      if (sub === "now") { location.replace(a === "exp" ? "#inventory:frozen" : "#inventory"); return; }
      if (sub === "prod") { location.replace("#inventory:frozen"); return; }
      if (["list", "alerts"].includes(sub)) { location.replace("#inventory"); return; }
      return have(sub);
    }});
})();
