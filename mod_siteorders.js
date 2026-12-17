/* שולחן עגול – הזמנות מהאתר (key: siteorders). 0380, 15/12.
   האתר שולח כל שינוי בהזמנה (webhook חתום → site-orders). כאן: מה קרה היום לפי מצב, ופירוט לפי מוצר.
   #siteorders            – היום (שעון ישראל)
   #siteorders:<YYYY-MM-DD> – יום אחר
   #siteorders:o-<הזמנה>  – הזמנה אחת (בלי ":" – הנתב של index.html חותך בנקודתיים)
   #siteorders:stock[-<YYYY-MM-DD>] – מה ירד / היה יורד מהמלאי (0381)
   #siteorders:products   – מוצרים באתר מול המלאי, הצגה / הסתרה (0391)
   #siteorders:club[-<טלפון>] – כרטיס חבר מועדון מהאתר (0391, דרך site-customers)
   מלאי (0381): רק מה שנמכר באתר יורד מהמגשים, ורק אחרי שהבעלים מדליק (site_stock_set). מכירות – רישום בלבד. כסף (מחירים, סכומים) – בעלים בלבד (נבדק במסד). */
"use strict";
(() => {
  const T = s => (window.I18N && I18N.t ? I18N.t(s) : s);
  const STAGE = {
    picked:   ["נלקט וממתין לחיוב", "wait", "כבר לא על המדף – עוד לא חויב"],
    sold:     ["נמכר באתר", "ok", "נגבה באתר לפי מה שנלקט"],
    pos_paid: ["שולם בקופה", "", "הועבר לקופה – כבר במכירות הקופה, לא נספר שוב"],
    paid_unknown: ["ערוץ תשלום לא ידוע", "bad", "שולם, אבל האתר לא אמר איפה – לא נספר כמכירה"],
    expected: ["צפי", "", "הוזמן, עוד לא נלקט"],
    returned: ["חזר למדף", "", "בוטל אחרי ליקוט"],
    refunded: ["זוכה", "", "החזר כספי אחרי מכירה"],
  };
  const ORDER = ["picked", "sold", "pos_paid", "paid_unknown", "expected", "returned", "refunded"];
  const CH = {site: "שולם באתר", pos: "שולם בקופה", unknown: "ערוץ לא ידוע"};
  const S = {day: null, data: null};
  const oid = id => encodeURIComponent(id).replace(/:/g, "%3A");

  async function rpc(fn, args) {
    const {data, error} = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  }
  const today = () => new Date().toLocaleDateString("en-CA", {timeZone: "Asia/Jerusalem"});
  const shift = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return x.toLocaleDateString("en-CA"); };
  const dayName = d => new Date(d + "T12:00:00").toLocaleDateString("he-IL", {weekday: "long", day: "2-digit", month: "2-digit"});
  const hm = iso => iso ? new Date(iso).toLocaleTimeString("he-IL", {hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jerusalem"}) : "";
  const q = (n, unit) => n == null ? "" : unit === "kg" ? Number(n).toFixed(3) + " " + T("ק\"ג") : String(+Number(n).toFixed(3)) + " " + T("יח'");
  const money = n => n == null ? "" : "₪" + Number(n).toLocaleString("he-IL", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const code = r => r.plu != null ? `<span class="num">${esc(r.plu)}</span> ` : "";

  function table(rows, withMoney) {
    if (!rows.length) return "";
    const tot = rows.reduce((a, r) => a + (Number(r.total) || 0), 0);
    return `<div class="st-wrap"><table class="st-tbl">
      <thead><tr><th>${esc(T("ברקוד"))}</th><th>${esc(T("שם"))}</th><th>${esc(T("כמות"))}</th>
        ${withMoney ? `<th>${esc(T("מחיר ליחידה"))}</th><th>${esc(T("סך הכול"))}</th>` : ""}</tr></thead>
      <tbody>${rows.map(r => `<tr${r.plu == null ? ' class="st-nomatch"' : ""}>
        <td class="num">${esc(r.barcode || "")}</td>
        <td>${code(r)}${esc(r.name || T("לא ידוע"))}</td>
        <td class="num">${esc(q(r.qty, r.unit))}</td>
        ${withMoney ? `<td class="num">${esc(money(r.unit_price))}</td><td class="num">${esc(money(r.total))}</td>` : ""}</tr>`).join("")}</tbody>
      ${withMoney && tot ? `<tfoot><tr><td colspan="4">${esc(T("סך הכול"))}</td><td class="num">${esc(money(tot))}</td></tr></tfoot>` : ""}
    </table></div>`;
  }

  // סך מכירות היום = קופה (הדוח שהסוכן מושך) + אתר (רק מה שנגבה באתר). "שולם בקופה" כבר בתוך הקופה.
  function totalsBox(t) {
    const pos = t.pos_report;
    return `<div class="st-tot">
      <div class="st-tot-main"><span>${esc(T("סך מכירות היום"))}</span>
        <b class="num">${pos == null ? "—" : esc(money(t.all))}</b></div>
      <div class="st-tot-parts num">
        <span>${esc(T("קופה"))} ${pos == null ? esc(T("אין עדיין דוח")) : esc(money(pos)) + (t.pos_report_time ? ` <span class="mut">(${esc(T("עד"))} ${esc(t.pos_report_time)})</span>` : "")}</span>
        <span>+ ${esc(T("אתר"))} ${esc(money(t.site))}</span></div>
      ${Number(t.pos_paid) ? `<div class="mut">${esc(T("הזמנות אתר ששולמו בקופה:"))} <span class="num">${esc(money(t.pos_paid))}</span> – ${esc(T("כבר בתוך הקופה, לא נספרו שוב"))}</div>` : ""}
      ${Number(t.unknown) ? `<div class="st-unk">${esc(T("ערוץ תשלום לא ידוע:"))} <span class="num">${esc(money(t.unknown))}</span> – ${esc(T("לא נספר עד שתחליט"))}</div>` : ""}
    </div>`;
  }

  async function dayView(d) {
    const v = $("#v");
    S.day = d;
    v.innerHTML = `<h2>${esc(T("הזמנות מהאתר"))}</h2><div class="empty">${esc(T("טוען…"))}</div>`;
    let x;
    let stk = null;
    try { [x, stk] = await Promise.all([rpc("site_orders_day", {p_store: STORE.id, p_day: d}), rpc("site_stock_status", {p_store: STORE.id}).catch(() => null)]); S.data = x; }
    catch (e) { v.innerHTML = `<h2>${esc(T("הזמנות מהאתר"))}</h2><p class="state bad">${esc(e.message)}</p>`; return; }
    if (!location.hash.startsWith("#siteorders")) return;
    const owner = !!x.money;
    const bp = x.by_product || [], cnt = x.counts || {};
    const nUn = (x.unmatched || []).length, nMiss = (x.missing || []).length;
    const src = x.source;
    v.innerHTML = `
      <div class="st-head"><h2>${esc(T("הזמנות מהאתר"))}</h2>
        <div class="st-day"><a class="btn" href="#siteorders:${shift(d, -1)}" aria-label="${esc(T("יום קודם"))}">›</a>
          <b>${esc(dayName(d))}</b>
          ${d < today() ? `<a class="btn" href="#siteorders:${shift(d, 1)}" aria-label="${esc(T("יום הבא"))}">‹</a>` : ""}</div></div>
      <p class="st-mode">${stk && stk.mode === "on"
          ? `${esc(T("מכירות האתר יורדות מהמלאי מ־"))}<span class="num">${esc(dmy(stk.from))}</span>.`
          : esc(T("ההזמנות עדיין לא יורדות מהמלאי."))} <a href="#siteorders:stock">${esc(T(stk && stk.mode === "on" ? "מה ירד מהמלאי" : "מה היה יורד מהמלאי"))}</a>
        ${src ? `<span class="mut">${esc(T("אירוע אחרון מהאתר:"))} <span class="num">${esc(src.last_event_at ? new Date(src.last_event_at).toLocaleString("he-IL", {timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"}) : T("עוד לא התקבל"))}</span></span>`
              : `<b>${esc(T("האתר עוד לא מחובר לסניף הזה."))}</b>`}</p>
      <div class="st-nav"><a class="btn" href="#siteorders:products">${esc(T("מוצרים באתר"))}</a>
        <a class="btn" href="#siteorders:club">${esc(T("כרטיס חבר מועדון"))}</a></div>
      ${owner && x.totals ? totalsBox(x.totals) : ""}
      <div class="st-sum">
        ${ORDER.filter(k => cnt[k]).map(k => `<button type="button" data-go="st-${k}" class="st-chip ${STAGE[k][1]}"><b class="num">${cnt[k]}</b> ${esc(T(STAGE[k][0]))}</button>`).join("")}
        ${nMiss ? `<button type="button" data-go="st-missing" class="st-chip bad"><b class="num">${nMiss}</b> ${esc(T("לא היה במלאי"))}</button>` : ""}
        ${nUn ? `<button type="button" data-go="st-unmatched" class="st-chip bad"><b class="num">${nUn}</b> ${esc(T("לא הותאם"))}</button>` : ""}
      </div>
      ${!bp.length && !nMiss && !(x.orders || []).length ? `<div class="empty">${esc(T("אין הזמנות מהאתר ביום הזה."))}</div>` : ""}
      ${ORDER.map(k => {
        const rows = bp.filter(r => r.stage === k);
        if (!rows.length) return "";
        return `<section class="st-sec ${STAGE[k][1]}" id="st-${k}"><h3>${esc(T(STAGE[k][0]))} <span class="mut">${esc(T(STAGE[k][2]))}</span></h3>
          ${table(rows, owner && ["sold", "pos_paid", "paid_unknown"].includes(k))}</section>`;
      }).join("")}
      ${nMiss ? `<section class="st-sec bad" id="st-missing"><h3>${esc(T("לא היה במלאי"))} <span class="mut">${esc(T("האתר מכר – בליקוט לא נמצא"))}</span></h3>
        <ul class="st-list">${x.missing.map(m => `<li>${code(m)}<b>${esc(m.name || "")}</b> <span class="num">${esc(q(m.qty, m.unit))}</span>
          <span class="mut">${esc(T("הזמנה"))} <a href="#siteorders:o-${oid(m.order_id)}" class="num">${esc(m.order_id)}</a>${m.picker ? " · " + esc(m.picker) : ""}</span></li>`).join("")}</ul></section>` : ""}
      ${nUn ? `<section class="st-sec bad" id="st-unmatched"><h3>${esc(T("לא הותאם למוצר בחנות"))}</h3>
        <p class="mut">${esc(T(owner ? "הברקוד או המק\"ט מהאתר לא נמצאו בחנות. מקלידים את הקוד בקופה – וכל ההזמנות מתעדכנות." : "רק הבעלים מקשר."))}</p>
        <div class="st-list">${x.unmatched.map((u, i) => `<form class="st-link" data-i="${i}">
          <div><b>${esc(u.name || T("בלי שם"))}</b><div class="mut num">${esc(u.barcode || "")}${u.sku ? " · " + esc(T("מק\"ט")) + " " + esc(u.sku) : ""}</div></div>
          ${owner ? `<input name="plu" inputmode="numeric" pattern="[0-9]{1,13}" placeholder="${esc(T("קוד בקופה"))}" required aria-label="${esc(T("קוד בקופה"))}">
            <button class="btn amber" type="submit">${esc(T("קשר"))}</button>` : ""}
          <span class="st-msg" role="status"></span></form>`).join("")}</div></section>` : ""}
      ${(x.orders || []).length ? `<section class="st-sec"><h3>${esc(T("ההזמנות"))} <span class="num">${x.orders.length}</span></h3>
        <div class="st-orders">${x.orders.map(o => `<a class="st-ord ${o.cancelled ? "" : o.paid_at ? "ok" : o.picked ? "wait" : ""}" href="#siteorders:o-${oid(o.order_id)}">
          <b class="num">${esc(o.order_id)}</b>
          <span${o.paid_at && !o.cancelled && (o.channel || "unknown") === "unknown" ? ' class="st-unk"' : ""}>${esc(T(o.cancelled ? "בוטלה" : o.paid_at ? CH[o.channel || "unknown"] : o.picked ? "בליקוט" : "חדשה"))}${o.paid_at ? ` <span class="num">${esc(hm(o.paid_at))}</span>` : ""}</span>
          ${dlv(o.delivery)}${o.customer && (o.customer.name || o.customer.phone) ? `<span>${esc([o.customer.name, o.customer.phone].filter(Boolean).join(" "))}</span>` : ""}
          <span class="mut num">${o.lines} ${esc(T("שורות"))}${o.missing ? ` · ${o.missing} ${esc(T("חסר"))}` : ""}</span>
          ${owner && o.total_paid != null ? `<span class="num">${esc(money(o.total_paid))}</span>` : ""}</a>`).join("")}</div></section>` : ""}`;
    v.querySelectorAll("[data-go]").forEach(b => b.onclick = () => { const el = document.getElementById(b.dataset.go); if (el) el.scrollIntoView({behavior: "smooth", block: "start"}); });
    v.querySelectorAll(".st-link").forEach(f => f.onsubmit = async ev => {
      ev.preventDefault();
      const u = x.unmatched[+f.dataset.i], msg = f.querySelector(".st-msg"), plu = String(new FormData(f).get("plu") || "").replace(/\D/g, "");
      if (!plu) return;
      msg.className = "st-msg state wait"; msg.textContent = T("מקשר…");
      try {
        await rpc("site_product_link", {p_store: STORE.id, p_barcode: u.barcode || null, p_sku: u.barcode ? null : u.sku, p_plu: +plu});
        msg.className = "st-msg state ok"; msg.textContent = T("קושר");
        setTimeout(() => dayView(S.day), 600);
      } catch (e) { msg.className = "st-msg state bad"; msg.textContent = e.message; }
    });
  }

  // ---------- מלאי (0381) ----------
  const dmy = d => d ? String(d).slice(8, 10) + "/" + String(d).slice(5, 7) : "";
  const sunday = () => { const d = today(), w = new Date(d + "T12:00:00").getDay(); return shift(d, -w); };
  async function stockView(from) {
    const v = $("#v");
    v.innerHTML = `<h2>${esc(T("הזמנות מהאתר – מלאי"))}</h2><div class="empty">${esc(T("טוען…"))}</div>`;
    let st, x;
    try {
      st = await rpc("site_stock_status", {p_store: STORE.id});
      from = from || (st.mode === "on" && st.from) || sunday();
      x = await rpc("site_stock_preview", {p_store: STORE.id, p_from: from});
    } catch (e) { v.innerHTML = `<h2>${esc(T("הזמנות מהאתר – מלאי"))}</h2><p class="state bad">${esc(e.message)}</p>`; return; }
    if (!location.hash.startsWith("#siteorders:stock")) return;
    const on = x.mode === "on", owner = ROLE === "owner";
    const rows = x.products || [], sk = x.skipped || {}, anyHeld = rows.some(r => Number(r.held)), anyExp = rows.some(r => Number(r.expected));
    rows.sort((a, b) => (Number(b.expected) > Number(b.have)) - (Number(a.expected) > Number(a.have)));   // צפי גדול ממה שיש – למעלה
    v.innerHTML = `<p><a href="#siteorders">‹ ${esc(T("הזמנות מהאתר"))}</a></p>
      <h2>${esc(T("הזמנות מהאתר – מלאי"))}</h2>
      <p class="st-mode">${on ? `${esc(T("מחובר: מה שנמכר באתר (ששולם באתר) יורד מהמגשים, מ־"))}<span class="num">${esc(dmy(x.stock_from))}</span>.`
        : esc(T("עוד לא מחובר – זה מה שהיה יורד. שום דבר לא ירד מהמלאי."))}
        <span class="mut">${esc(T("מה שנלקט להזמנה שמשולמת באתר יורד כבר בליקוט. הזמנה שמשולמת בקופה – הקופה מורידה כשמשלמים; עד אז היא \"מוחזקת בהזמנות\". מכירה שלפני הספירה האחרונה של המוצר – לא יורדת (הספירה כבר כוללת אותה)."))}</span></p>
      <form class="st-from"><label>${esc(T("מתאריך"))} <input type="date" name="from" value="${esc(x.from)}" max="${esc(today())}"></label>
        <button class="btn" type="submit">${esc(T("הצג"))}</button></form>
      <div class="st-sum">
        <span class="st-chip"><b class="num">${x.orders || 0}</b> ${esc(T("הזמנות לאתר שלוקטו או שולמו"))}</span>
        ${x.expected_orders ? `<span class="st-chip wait"><b class="num">${x.expected_orders}</b> ${esc(T("הזמנות ממתינות לליקוט"))}</span>` : ""}
        ${sk.pos_paid ? `<span class="st-chip"><b class="num">${sk.pos_paid}</b> ${esc(T("שורות ששולמו בקופה – לא יורדות"))}</span>` : ""}
        ${sk.paid_unknown || sk.picked_unknown ? `<span class="st-chip bad"><b class="num">${(sk.paid_unknown || 0) + (sk.picked_unknown || 0)}</b> ${esc(T("ערוץ לא ידוע – לא יורד"))}</span>` : ""}
        ${sk.unmatched ? `<span class="st-chip bad"><b class="num">${sk.unmatched}</b> ${esc(T("לא הותאם – לא יורד"))}</span>` : ""}
      </div>
      ${rows.length ? `<div class="st-wrap"><table class="st-tbl"><thead><tr><th>${esc(T("קוד"))}</th><th>${esc(T("שם"))}</th>
          <th>${esc(T(on ? "צריך לרדת" : "היה יורד"))}</th>${on ? `<th>${esc(T("ירד בפועל"))}</th>` : ""}<th>${esc(T("יש עכשיו במגשים"))}</th>${anyHeld ? `<th>${esc(T("מוחזק בהזמנות לקופה"))}</th>` : ""}${anyExp ? `<th>${esc(T("צפי להזמנות (טרם לוקט)"))}</th>` : ""}<th>${esc(T("הזמנות"))}</th></tr></thead>
        <tbody>${rows.map(r => `<tr${on && Number(r.taken) < Number(r.want) ? ' class="st-short"' : ""}>
          <td class="num">${esc(r.plu)}</td><td>${esc(r.name || "")}${Number(r.picked) ? `<div class="mut">${esc(T("מתוכם נלקט וממתין לתשלום:"))} <span class="num">${esc(q(r.picked, r.unit))}</span></div>` : ""}${Number(r.before_count) ? `<div class="mut">${esc(T("נמכר לפני הספירה – לא יורד:"))} <span class="num">${esc(q(r.before_count, r.unit))}</span>${r.counted_at ? ` <span class="num">(${esc(T("נספר"))} ${esc(dmy(new Date(r.counted_at).toLocaleDateString("en-CA", {timeZone: "Asia/Jerusalem"})))})</span>` : ""}</div>` : ""}</td>
          <td class="num">${esc(q(r.want, r.unit))}</td>${on ? `<td class="num">${esc(q(r.taken, r.unit))}</td>` : ""}
          <td class="num">${esc(q(r.have, r.unit))}</td>${anyHeld ? `<td class="num">${Number(r.held) ? esc(q(r.held, r.unit)) : ""}</td>` : ""}${anyExp ? `<td class="num st-exp">${Number(r.expected) ? esc(q(r.expected, r.unit)) : ""}</td>` : ""}<td class="num">${esc(r.orders)}</td></tr>`).join("")}</tbody></table></div>
        ${anyExp ? `<p class="mut">${esc(T("צפי להזמנות = הוזמן באתר ועוד לא לוקט. לא יורד מהמלאי – לתכנון מה להכין. כמות במוצר שקיל = מה שהלקוח ביקש."))}</p>` : ""}
        ${on ? `<p class="mut">${esc(T("ירד פחות ממה שצריך = לא היה מספיק במגשים (נמכר מהדלפק/תפזורת) – כמו במכירות הקופה."))}</p>` : ""}`
        : `<div class="empty">${esc(T("אין מכירות מהאתר בתאריכים האלה."))}</div>`}
      ${owner ? `<div class="st-act">${on
          ? `<button class="btn" type="button" data-act="off">${esc(T("להפסיק להוריד מהמלאי"))}</button>
             <span class="mut">${esc(T("מה שכבר ירד – נשאר."))}</span>`
          : `<button class="btn amber" type="button" data-act="on">${esc(T("להוריד מהמלאי מ־"))}${esc(dmy(x.from))}</button>
             <span class="mut">${esc(T("כל מה שנמכר באתר מהתאריך הזה יירד עכשיו, ומכירות חדשות – לבד."))}</span>`}
        <span class="st-msg" role="status"></span></div>` : ""}`;
    v.querySelector(".st-from").onsubmit = ev => { ev.preventDefault(); const d = new FormData(ev.target).get("from"); if (d) location.hash = "#siteorders:stock-" + d; };
    const b = v.querySelector("[data-act]");
    if (b) b.onclick = async () => {
      const turnOn = b.dataset.act === "on", msg = v.querySelector(".st-act .st-msg");
      if (!confirm(T(turnOn ? `להוריד מהמלאי את כל מה שנמכר באתר מ־${dmy(x.from)}? אפשר לעצור אחר כך, אבל מה שירד – נשאר.` : "להפסיק להוריד מכירות אתר מהמלאי?"))) return;
      b.disabled = true; msg.className = "st-msg state wait"; msg.textContent = T("מעדכן…");
      try {
        await rpc("site_stock_set", {p_store: STORE.id, p_mode: turnOn ? "on" : "off", p_from: turnOn ? x.from : null});
        stockView(turnOn ? x.from : from);
      } catch (e) { b.disabled = false; msg.className = "st-msg state bad"; msg.textContent = e.message; }
    };
  }

  // ---------- מוצרים באתר (0391) ----------
  // מה מוצג באתר מול מה שיש במלאי; הצגה / הסתרה ידנית; התראה מרוכזת מפנה לכאן.
  const SITE_ST = {active: ["מוצג באתר", "ok"], draft: ["מוסתר", ""], out_of_stock: ["אזל באתר", "wait"],
                   discontinued: ["הופסק", ""], archived: ["בארכיון", ""]};
  const ISSUE = {empty: ["מוצג באתר ואין מלאי", "bad"], has: ["מוסתר ויש מלאי", "wait"], packed: ["נארז השבוע ומוסתר באתר", "wait"], unmatched: ["לא מוכר בחנות", "bad"]};
  const P = {data: null, filter: "todo", q: "", sel: new Set()};
  const stPill = s => { const x = SITE_ST[s] || [s || T("לא ידוע"), ""]; return `<span class="pill st-p ${x[1]}">${esc(T(x[0]))}</span>`; };
  function haveTxt(r) {
    if (r.plu == null) return `<span class="mut">${esc(T("לא מוכר בחנות"))}</span>`;
    if (r.manual) return `<span class="mut">${esc(T("ידני"))}</span>`;
    if (!r.known) return `<span class="mut">${esc(T("מלאי לא ידוע"))}</span>`;
    return `<span class="num">${esc(q(r.have, r.unit === "unit" ? "unit" : "kg"))}</span>`;
  }
  function taskTxt(k, write) {
    if (!k) return "";
    const w = T(k.want === "active" ? "להציג" : "להסתיר");
    if (k.state === "new") return `<div class="st-task wait">${esc(w)} – ${esc(T(write === "on" ? "נשלח לאתר…" : "ממתין: השליחה לאתר כבויה"))}
      <button type="button" class="linkbtn" data-cancel="${k.id}">${esc(T("ביטול"))}</button></div>`;
    if (k.state === "error") return `<div class="st-task bad">${esc(w)} – ${esc(k.error || T("נכשל"))}</div>`;
    if (k.state === "done") return `<div class="st-task ok">${esc(w)} – ${esc(T("עודכן באתר"))}</div>`;
    return "";
  }
  async function productsView() {
    const v = $("#v");
    v.innerHTML = `<p><a href="#siteorders">‹ ${esc(T("הזמנות מהאתר"))}</a></p><h2>${esc(T("מוצרים באתר"))}</h2><div class="empty">${esc(T("טוען…"))}</div>`;
    let x;
    try { x = await rpc("site_catalog_view", {p_store: STORE.id}); }
    catch (e) { v.innerHTML = `<h2>${esc(T("מוצרים באתר"))}</h2><p class="state bad">${esc(e.message)}</p>`; return; }
    if (!location.hash.startsWith("#siteorders:products")) return;
    P.data = x;
    drawProducts();
  }
  function drawProducts() {
    const v = $("#v"), x = P.data;
    if (!x || !x.ok) { v.innerHTML = `<p><a href="#siteorders">‹ ${esc(T("הזמנות מהאתר"))}</a></p><h2>${esc(T("מוצרים באתר"))}</h2><div class="empty">${esc(T("האתר עוד לא מחובר לסניף הזה."))}</div>`; return; }
    const rows = x.rows || [], owner = !!x.owner;
    const cnt = {todo: rows.filter(r => r.issue).length, active: rows.filter(r => r.status === "active").length,
                 hidden: rows.filter(r => r.status && r.status !== "active").length, manual: rows.filter(r => r.manual || (!r.known && r.plu != null)).length, all: rows.length};
    if (P.filter === "todo" && !cnt.todo && rows.length) P.filter = "all";
    const ql = P.q.trim().toLowerCase();
    const show = rows.filter(r => (P.filter === "todo" ? !!r.issue : P.filter === "active" ? r.status === "active"
        : P.filter === "hidden" ? r.status && r.status !== "active" : P.filter === "manual" ? (r.manual || (!r.known && r.plu != null)) : true)
      && (!ql || String(r.name || "").toLowerCase().includes(ql) || String(r.site_name || "").toLowerCase().includes(ql) || String(r.sku).includes(ql)));
    const tabs = [["todo", "לטיפול"], ["active", "מוצגים"], ["hidden", "מוסתרים"], ["manual", "ידני / לא ידוע"], ["all", "הכול"]];
    const last = x.last_ok ? new Date(x.last_ok).toLocaleString("he-IL", {timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"}) : "";
    const emptyIds = rows.filter(r => r.issue === "empty").map(r => r.sku), hasIds = rows.filter(r => r.issue === "has" && r.can_show !== false).map(r => r.sku);
    v.innerHTML = `<p><a href="#siteorders">‹ ${esc(T("הזמנות מהאתר"))}</a></p>
      <h2>${esc(T("מוצרים באתר"))}</h2>
      <p class="st-mode">
        ${!x.api ? `<b>${esc(T("החיבור לקטלוג האתר לא מוגדר."))}</b>`
          : !rows.length ? `<span>${esc(T("הקטלוג מהאתר עוד לא נמשך – זה קורה לבד כל 10 דקות."))}</span>`
          : `<span>${esc(T("הקטלוג מהאתר עודכן"))} <span class="num">${esc(last)}</span> · <span class="num">${rows.length}</span> ${esc(T("מוצרים"))}</span>`}
        ${x.last_error ? `<span class="st-unk">${esc(T("השליפה האחרונה נכשלה"))} (${esc(x.last_error.http)})</span>` : ""}
        <span class="mut">${esc(T("המלאי = מגשים (מה יש לי) + מחסן. מוצר שהמלאי שלו לא ידוע – בלי התראה. עופות טריים – המלצה בלבד."))}</span>
        ${x.write === "on" ? `<span>${esc(T("שליחה לאתר: פעילה – הצגה/הסתרה מגיעה לאתר תוך דקה."))}</span>`
          : `<span class="st-unk">${esc(T("שליחה לאתר: כבויה – מה שתסמן כאן יחכה עד שהבעלים ידליק."))}</span>`}
      </p>
      ${owner ? `<div class="st-act">${x.write === "on"
          ? `<button class="btn" type="button" data-write="off">${esc(T("לעצור שליחה לאתר"))}</button>`
          : `<button class="btn amber" type="button" data-write="on">${esc(T("להדליק שליחה לאתר"))}</button>
             <span class="mut">${esc(T("מומלץ: קודם לסמן מוצר אחד בלבד, להדליק, ולבדוק באתר."))}</span>`}<span class="st-msg" role="status"></span></div>` : ""}
      <div class="seg st-tabs" role="tablist">${tabs.map(([k, t]) => `<button type="button" role="tab" data-f="${k}" class="${P.filter === k ? "on" : ""}" aria-selected="${P.filter === k}">${esc(T(t))} <b class="num">${cnt[k]}</b></button>`).join("")}</div>
      <input class="st-q" type="search" placeholder="${esc(T("חיפוש לפי שם או קוד"))}" value="${esc(P.q)}" aria-label="${esc(T("חיפוש"))}">
      ${P.filter === "todo" && (emptyIds.length || hasIds.length) ? `<div class="st-act">
          ${emptyIds.length ? `<button class="btn amber" type="button" data-bulk="draft" data-list="empty">${esc(T("להסתיר את כל"))} <span class="num">${emptyIds.length}</span> ${esc(T("שאין להם מלאי"))}</button>` : ""}
          ${hasIds.length ? `<button class="btn" type="button" data-bulk="active" data-list="has">${esc(T("להציג את כל"))} <span class="num">${hasIds.length}</span> ${esc(T("שיש להם מלאי"))}</button>` : ""}</div>` : ""}
      ${P.filter === "todo" && (x.missing || []).length ? `<div class="st-miss"><b>${esc(T("נארזו השבוע, בקופה ולא נמצאו באתר"))} (<span class="num">${x.missing.length}</span>)</b>
          <span class="mut">${esc(T("כל מוצר בקופה קיים באתר – כנראה הברקוד או המק״ט באתר שונה מהקופה. לבדוק את המוצר במסך הניהול של האתר."))}</span>
          <ul>${x.missing.map(m => `<li><span class="num">${esc(m.plu)}</span> ${esc(m.name || "")} · ${esc(T("במלאי"))} <span class="num">${esc(m.have)}</span></li>`).join("")}</ul></div>` : ""}
      <div class="st-bulk" ${P.sel.size ? "" : "hidden"}><b class="num">${P.sel.size}</b> ${esc(T("מסומנים"))}
        <button class="btn" type="button" data-bulk="active">${esc(T("להציג"))}</button><button class="btn" type="button" data-bulk="draft">${esc(T("להסתיר"))}</button>
        <button class="btn" type="button" data-clear="1">${esc(T("ניקוי"))}</button></div>
      ${show.length ? `<div class="st-prods">${show.map(r => `<div class="st-prod ${r.issue ? ISSUE[r.issue][1] : ""}" data-sku="${esc(r.sku)}">
          <label class="st-ck"><input type="checkbox" data-sel="${esc(r.sku)}" ${P.sel.has(r.sku) ? "checked" : ""} aria-label="${esc(T("סימון"))} ${esc(r.name || r.sku)}"></label>
          ${r.image ? `<img class="st-img" src="${esc(r.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="st-img st-noimg" aria-hidden="true"></span>`}
          <div class="st-pn"><b>${r.plu != null ? `<span class="num">${esc(r.plu)}</span> ` : `<span class="num mut">${esc(r.sku)}</span> `}${esc(r.name || r.site_name || "")}</b>
            ${r.site_name && r.name && r.site_name !== r.name ? `<div class="mut">${esc(T("באתר:"))} ${esc(r.site_name)}</div>` : ""}
            <div>${stPill(r.status)} ${haveTxt(r)}${r.issue ? ` <span class="st-iss ${ISSUE[r.issue][1]}">${esc(T(ISSUE[r.issue][0]))}${r.manual ? ` (${esc(T("המלצה"))})` : ""}</span>` : ""}</div>
            ${taskTxt(r.task, x.write)}</div>
          <div class="st-pb">${r.status === "active"
              ? `<button class="btn" type="button" data-one="draft" data-s="${esc(r.sku)}">${esc(T("להסתיר"))}</button>`
              : r.can_show === false
              ? `<button class="btn" type="button" disabled title="${esc(T("באתר אין לזה תמונה וקטגוריה – קודם מוסיפים אותן במסך הניהול של האתר"))}">${esc(T("להציג"))}</button>
                 <span class="mut">${esc(T("אין באתר תמונה וקטגוריה"))}</span>`
              : `<button class="btn" type="button" data-one="active" data-s="${esc(r.sku)}">${esc(T("להציג"))}</button>`}
            ${r.plu != null ? `<button class="linkbtn" type="button" data-mode="${r.manual ? "auto" : "manual"}" data-s="${esc(r.sku)}">${esc(T(r.manual ? "לפי המלאי" : "רק ידני"))}</button>` : ""}</div>
        </div>`).join("")}</div>`
        : `<div class="empty">${esc(T(P.filter === "todo" ? "אין מוצרים לטיפול." : "אין מוצרים כאן."))}</div>`}`;
    v.querySelectorAll("[data-f]").forEach(b => b.onclick = () => { P.filter = b.dataset.f; drawProducts(); });
    const qi = v.querySelector(".st-q");
    qi.oninput = () => { P.q = qi.value; const pos = qi.selectionStart; drawProducts(); const n = $("#v .st-q"); if (n) { n.focus(); n.setSelectionRange(pos, pos); } };
    v.querySelectorAll("[data-sel]").forEach(c => c.onchange = () => { c.checked ? P.sel.add(c.dataset.sel) : P.sel.delete(c.dataset.sel); drawProducts(); });
    v.querySelectorAll("[data-clear]").forEach(b => b.onclick = () => { P.sel.clear(); drawProducts(); });
    v.querySelectorAll("[data-one]").forEach(b => b.onclick = () => setStatus([b.dataset.s], b.dataset.one));
    v.querySelectorAll("[data-bulk]").forEach(b => b.onclick = () => {
      const list = b.dataset.list === "empty" ? emptyIds : b.dataset.list === "has" ? hasIds : [...P.sel];
      if (list.length) setStatus(list, b.dataset.bulk);
    });
    v.querySelectorAll("[data-mode]").forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { await rpc("site_catalog_mode", {p_store: STORE.id, p_sku: b.dataset.s, p_mode: b.dataset.mode || null}); productsView(); }
      catch (e) { b.disabled = false; alert(e.message); }
    });
    v.querySelectorAll("[data-cancel]").forEach(b => b.onclick = async () => {
      try { await rpc("site_catalog_cancel", {p_store: STORE.id, p_task: +b.dataset.cancel}); productsView(); } catch (e) { alert(e.message); }
    });
    v.querySelectorAll("[data-write]").forEach(b => b.onclick = async () => {
      const on = b.dataset.write === "on", msg = v.querySelector(".st-act .st-msg");
      if (!confirm(T(on ? "להדליק שליחה לאתר? מה שמסומן להצגה/הסתרה יעודכן באתר עצמו (אצל הלקוחות) תוך דקה." : "לעצור שליחה לאתר? שינויים חדשים יחכו."))) return;
      b.disabled = true;
      try { await rpc("site_catalog_write", {p_store: STORE.id, p_mode: on ? "on" : "off"}); productsView(); }
      catch (e) { b.disabled = false; if (msg) { msg.className = "st-msg state bad"; msg.textContent = e.message; } }
    });
  }
  async function setStatus(skus, status) {
    const n = skus.length, w = T(status === "active" ? "להציג באתר" : "להסתיר מהאתר");
    if (n > 1 && !confirm(`${w} ${n} ${T("מוצרים?")}`)) return;
    try {
      await rpc("site_catalog_set", {p_store: STORE.id, p_skus: skus, p_status: status});
      P.sel.clear();
      productsView();
    } catch (e) { alert(e.message); }
  }

  // ---------- כרטיס חבר מועדון (0391): חיפוש לפי טלפון באתר ----------
  async function clubView(phone) {
    const v = $("#v");
    v.innerHTML = `<p><a href="#siteorders">‹ ${esc(T("הזמנות מהאתר"))}</a></p>
      <h2>${esc(T("כרטיס חבר מועדון"))}</h2>
      <form class="st-from st-club"><label>${esc(T("טלפון"))} <input type="tel" name="phone" inputmode="tel" autocomplete="off" required
        pattern="[0-9+\\- ]{9,16}" value="${esc(phone || "")}" placeholder="05…"></label>
        <button class="btn amber" type="submit">${esc(T("חיפוש"))}</button></form>
      <div id="stClub" role="status"></div>`;
    const f = v.querySelector(".st-club");
    f.onsubmit = ev => { ev.preventDefault(); const p = String(new FormData(f).get("phone") || "").replace(/[^\d+]/g, ""); if (p) clubFind(p); };
    if (phone) clubFind(phone);
  }
  async function clubFind(phone) {
    const out = $("#stClub");
    out.innerHTML = `<div class="empty">${esc(T("מחפש באתר…"))}</div>`;
    let r;
    try {
      const {data, error} = await sb.functions.invoke("site-customers", {body: {action: "club", store: STORE.id, phone}});
      if (error) { let m = error.message; try { const j = await error.context.json(); m = j.error || m; } catch (_e) {} throw new Error(m); }
      r = data;
    } catch (e) { out.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    if (!r || !r.ok) { out.innerHTML = `<p class="state bad">${esc((r && r.error) || T("החיפוש נכשל"))}</p>`; return; }
    if (!r.found) { out.innerHTML = `<div class="empty">${esc(T("אין לקוח באתר עם הטלפון הזה."))}</div>`; return; }
    const c = r.customer || {}, nm = [c.first_name, c.last_name].filter(Boolean).join(" ");
    const d = s => s ? dmy(String(s).slice(0, 10)) + "/" + String(s).slice(2, 4) : "";
    let ours = [];
    if (c.customer_id != null) { try { ours = await rpc("site_club_orders", {p_store: STORE.id, p_customer: String(c.customer_id)}) || []; } catch (_e) { ours = []; } }
    out.innerHTML = `<section class="st-sec ${c.club_member ? "ok" : ""} st-card">
        <h3>${esc(nm || T("בלי שם"))} ${c.club_member ? `<span class="pill st-p ok">${esc(T("חבר מועדון"))}</span>` : `<span class="pill st-p">${esc(T("לא חבר מועדון"))}</span>`}</h3>
        <div class="st-kv">
          ${c.phone ? `<span>${esc(T("טלפון"))}</span><a class="num" href="tel:${esc(String(c.phone).replace(/[^\d+]/g, ""))}">${esc(c.phone)}</a>` : ""}
          ${c.email ? `<span>${esc(T("מייל"))}</span><span>${esc(c.email)}</span>` : ""}
          ${c.tier ? `<span>${esc(T("דרגה"))}</span><b>${esc(c.tier)}</b>` : ""}
          ${c.points != null ? `<span>${esc(T("נקודות"))}</span><b class="num">${esc(c.points)}</b>` : ""}
          ${c.order_count != null ? `<span>${esc(T("הזמנות באתר"))}</span><span class="num">${esc(c.order_count)}</span>` : ""}
          ${c.joined_at ? `<span>${esc(T("הצטרף"))}</span><span class="num">${esc(d(c.joined_at))}</span>` : ""}
          ${c.last_order_at ? `<span>${esc(T("הזמנה אחרונה"))}</span><span class="num">${esc(d(c.last_order_at))}</span>` : ""}
          ${r.money && c.total_spent != null ? `<span>${esc(T("סך קניות באתר"))}</span><span class="num">${esc(money(c.total_spent))}</span>` : ""}
          ${r.money && c.spent_last_year != null ? `<span>${esc(T("בשנה האחרונה"))}</span><span class="num">${esc(money(c.spent_last_year))}</span>` : ""}
        </div>
        <p class="mut">${esc(T("נקודות ודרגה – מהאתר."))}</p></section>
      ${c.customer_id != null ? `<section class="st-sec st-pts" id="stPts"></section>` : ""}
      ${ours.length ? `<section class="st-sec"><h3>${esc(T("ההזמנות שלו אצלנו"))} <span class="num">${ours.length}</span></h3>
        <div class="st-orders">${ours.map(o => `<a class="st-ord ${o.cancelled ? "" : o.paid ? "ok" : "wait"}" href="#siteorders:o-${oid(o.order_id)}">
          <b class="num">${esc(o.order_id)}</b><span>${esc(T(o.cancelled ? "בוטלה" : o.paid ? CH[o.channel || "unknown"] : "פתוחה"))} <span class="num">${esc(d(o.at))}</span></span>
          ${dlv(o.delivery)}<span class="mut num">${o.lines} ${esc(T("שורות"))}</span>${o.total != null ? `<span class="num">${esc(money(o.total))}</span>` : ""}</a>`).join("")}</div></section>` : ""}`;
    if (c.customer_id != null) {
      CLUB.cust = {id: String(c.customer_id), name: nm, points: c.points != null && isFinite(+c.points) ? Math.round(+c.points) : null};
      CLUB.form = null; CLUB.key = null;
      ptsView();
    }
  }

  // ---------- נקודות במועדון (0392): הוספה / הורדה / מימוש – בעלים בלבד, "ממתין לאתר" עד שיהיה API ----------
  const CLUB = {cust: null, form: null, key: null};
  const KIND = {add: "הוספת נקודות", remove: "הורדת נקודות", redeem: "מימוש"};
  const REASON = {compensation: "פיצוי", gift: "מתנה", birthday: "יום הולדת", fix: "תיקון טעות", other: "אחר", redeem: "מימוש"};
  const REASONS = {add: ["compensation", "gift", "birthday", "fix", "other"], remove: ["fix", "other"], redeem: ["redeem"]};
  const MST = {pending: ["ממתין לאתר", "wait"], sent: ["נשלח", "wait"], done: ["עודכן באתר", "ok"], error: ["שגיאה", "bad"], cancelled: ["בוטל", ""]};
  const newKey = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, ch => (ch ^ Math.random() * 16 >> ch / 4).toString(16));
  const sgn = n => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n);

  async function ptsView() {
    const box = $("#stPts"), cu = CLUB.cust;
    if (!box || !cu) return;
    let L;
    try { L = await rpc("site_club_moves_list", {p_store: STORE.id, p_customer: cu.id}); }
    catch (e) { box.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    if (!L || !L.ok || $("#stPts") !== box) return;
    const pend = +L.pending || 0, moves = L.moves || [];
    const out = moves.filter(m => m.kind !== "add" && ["pending", "sent", "error"].includes(m.state)).reduce((a, m) => a + m.points, 0);
    const after = cu.points != null ? cu.points + pend : null;
    const f = CLUB.form;
    box.innerHTML = `<h3>${esc(T("נקודות במועדון"))}</h3>
      <div class="st-kv">
        <span>${esc(T("באתר עכשיו"))}</span><b class="num">${cu.points != null ? esc(cu.points) : "—"}</b>
        ${pend ? `<span>${esc(T("ממתין לאתר"))}</span><b class="num">${esc(sgn(pend))}</b>
                  ${after != null ? `<span>${esc(T("אחרי השליחה"))}</span><b class="num">${esc(after)}</b>` : ""}` : ""}
      </div>
      ${L.write !== "on" ? `<p class="mut">${esc(T("האתר עוד לא מאפשר לנו לעדכן נקודות. מה שנרשם כאן נשמר ויישלח לאתר כשהחיבור ייפתח."))}</p>` : ""}
      ${L.can_edit ? (f ? ptsForm(f, cu, out) : `<div class="st-act">
          <button type="button" class="btn" data-pk="add">${esc(T("הוספת נקודות"))}</button>
          <button type="button" class="btn" data-pk="redeem"${cu.points == null ? " disabled" : ""}>${esc(T("מימוש"))}</button>
          <button type="button" class="btn" data-pk="remove"${cu.points == null ? " disabled" : ""}>${esc(T("הורדת נקודות"))}</button></div>`) : ""}
      ${moves.length ? `<ul class="st-list st-moves">${moves.map(m => `<li class="${m.state === "cancelled" ? "st-gone" : ""}">
          <b class="num">${esc(sgn(m.delta))}</b> ${esc(T(KIND[m.kind]))}${m.kind !== "redeem" ? " · " + esc(T(REASON[m.reason] || m.reason)) : ""}${m.note ? " – " + esc(m.note) : ""}
          <span class="pill st-p ${(MST[m.state] || [])[1] || ""}">${esc(T((MST[m.state] || [m.state])[0]))}</span>
          <span class="mut"><span class="num">${esc(new Date(m.at).toLocaleString("he-IL", {timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"}))}</span>${m.by ? " · " + esc(m.by) : ""}${m.error ? " · " + esc(m.error) : ""}</span>
          ${L.can_edit && (m.state === "pending" || m.state === "error") ? `<button type="button" class="btn st-cx" data-cx="${esc(m.id)}">${esc(T("ביטול"))}</button>` : ""}</li>`).join("")}</ul>` : ""}`;
    box.querySelectorAll("[data-pk]").forEach(b => b.onclick = () => { CLUB.form = {kind: b.dataset.pk}; CLUB.key = newKey(); ptsView(); });
    box.querySelectorAll("[data-cx]").forEach(b => b.onclick = async () => {
      if (!confirm(T("לבטל את הפעולה? היא לא תישלח לאתר (נשארת ביומן כ\"בוטל\")."))) return;
      b.disabled = true;
      try { await rpc("site_club_cancel", {p_store: STORE.id, p_move: +b.dataset.cx}); } catch (e) { alert(e.message); }
      ptsView();
    });
    const fm = box.querySelector(".st-ptf");
    if (fm) {
      fm.querySelector("[data-back]").onclick = () => { CLUB.form = null; ptsView(); };
      fm.onsubmit = async ev => {
        ev.preventDefault();
        const fd = new FormData(fm), kind = f.kind, n = parseInt(fd.get("points"), 10);
        const reason = kind === "redeem" ? "redeem" : String(fd.get("reason") || ""), note = String(fd.get("note") || "").trim();
        const msg = fm.querySelector(".st-msg");
        const say = t => { msg.className = "st-msg state bad"; msg.textContent = t; };
        if (!(n >= 1)) return say(T("לכתוב מספר נקודות"));
        if (!reason) return say(T("לבחור סיבה"));
        if (kind === "redeem" && !note) return say(T("לכתוב מה הלקוח קיבל"));
        if (reason === "other" && !note) return say(T("בסיבה \"אחר\" – לכתוב פירוט"));
        if (!confirm(`${T(KIND[kind])}: ${sgn(kind === "add" ? n : -n)} ${T("נקודות ל")}${cu.name || T("חבר המועדון")}?`)) return;
        fm.querySelector("[type=submit]").disabled = true;
        try {
          await rpc("site_club_move", {p_store: STORE.id, p_customer: cu.id, p_name: cu.name || null, p_kind: kind, p_points: n,
                                       p_reason: reason, p_note: note || null, p_balance: cu.points, p_key: CLUB.key});
          CLUB.form = null; CLUB.key = null; ptsView();
        } catch (e) { fm.querySelector("[type=submit]").disabled = false; say(e.message); }
      };
    }
  }
  function ptsForm(f, cu, out) {
    const k = f.kind, minus = k !== "add";
    const left = cu.points != null ? cu.points - out : null;   // מה שאפשר להוריד: היתרה פחות מה שכבר ממתין להורדה (כמו במסד)
    return `<form class="st-ptf" novalidate><h4>${esc(T(KIND[k]))}</h4>
      <label>${esc(T("נקודות"))} <input type="number" name="points" min="1" max="${minus && left != null ? Math.max(left, 0) : 100000}" step="1" inputmode="numeric" required></label>
      ${minus && left != null ? `<span class="mut">${esc(T("אפשר עד"))} <span class="num">${esc(Math.max(left, 0))}</span></span>` : ""}
      ${k !== "redeem" ? `<label>${esc(T("סיבה"))} <select name="reason" required><option value="">${esc(T("בחירה…"))}</option>
          ${REASONS[k].map(r => `<option value="${r}">${esc(T(REASON[r]))}</option>`).join("")}</select></label>` : ""}
      <label class="st-note">${esc(T(k === "redeem" ? "מה הלקוח קיבל" : "פירוט"))} <input type="text" name="note" maxlength="200"
        placeholder="${esc(T(k === "redeem" ? "למשל: 20 ₪ הנחה" : "לא חובה"))}"></label>
      ${k === "redeem" ? `<p class="mut">${esc(T("את ההנחה עצמה רושמים בקופה."))}</p>` : ""}
      <div class="st-act"><button class="btn amber" type="submit">${esc(T("שמירה"))}</button>
        <button type="button" class="btn" data-back>${esc(T("ביטול"))}</button></div>
      <p class="st-msg" role="status"></p></form>`;
  }

  const PICK = {pending: "ממתין", picked: "נלקט", missing: "לא היה", replaced: "הוחלף"};
  // משלוח / איסוף מהאתר: "נקודת איסוף באר שבע · 16/12 19:00 - 20:00"
  // פרטי הלקוח מהאתר (אם נשלחו): שם, טלפון לחיוג, מייל, כתובת, הערה
  function cust(c) {
    if (!c || !(c.name || c.phone || c.email || c.address || c.note)) return "";
    const tel = c.phone ? `<a class="num" href="tel:${esc(String(c.phone).replace(/[^\d+]/g, ""))}">${esc(c.phone)}</a>` : "";
    return `<p>${esc(T("לקוח"))}: ${[c.name ? `<b>${esc(c.name)}</b>` : "", tel, c.email ? `<span class="mut">${esc(c.email)}</span>` : ""].filter(Boolean).join(" · ")}${c.tier || c.points != null || c.club ? `<br><span class="mut">${esc(T("מועדון"))}: ${esc([c.tier, c.points != null ? c.points + " " + T("נקודות") : "", c.orders ? c.orders + " " + T("הזמנות באתר") : ""].filter(Boolean).join(" · "))}</span>` : ""}${c.address ? `<br><span class="mut">${esc(c.address)}</span>` : ""}${c.note ? `<br><span class="mut">${esc(T("הערה"))}: ${esc(c.note)}</span>` : ""}</p>`;
  }
  function dlv(d) {
    if (!d || !d.type) return "";
    const w = d.type === "pickup_point" ? T("נקודת איסוף") + " " + (d.point || d.city || "") : d.type === "pickup" ? T("איסוף מהחנות") : d.type === "delivery" ? T("משלוח") : d.type;
    return `<span class="st-dlv${d.type === "pickup_point" ? " pp" : ""}">${esc(w)}${d.date ? ` <span class="num">${esc(dmy(d.date))}</span>` : ""}${d.slot ? ` <span class="num">${esc(d.slot)}</span>` : ""}</span>`;
  }
  async function orderView(id) {
    const v = $("#v");
    v.innerHTML = `<h2>${esc(T("הזמנה"))} <span class="num">${esc(id)}</span></h2><div class="empty">${esc(T("טוען…"))}</div>`;
    let o;
    try { o = await rpc("site_order_detail", {p_store: STORE.id, p_order: id}); }
    catch (e) { v.innerHTML = `<h2>${esc(T("הזמנה"))}</h2><p class="state bad">${esc(e.message)}</p>`; return; }
    if (!o || !o.ok) { v.innerHTML = `<h2>${esc(T("הזמנה"))}</h2><div class="empty">${esc(T("ההזמנה לא נמצאה."))}</div>`; return; }
    const back = S.day ? `#siteorders:${S.day}` : "#siteorders";
    v.innerHTML = `<p><a href="${back}">‹ ${esc(T("הזמנות מהאתר"))}</a></p>
      <h2>${esc(T("הזמנה"))} <span class="num">${esc(o.order_id)}</span></h2>
      ${o.delivery && o.delivery.type ? `<p>${dlv(o.delivery)}${o.delivery.address ? ` <span class="mut">${esc(o.delivery.address)}${o.delivery.city && o.delivery.city !== o.delivery.point ? ", " + esc(o.delivery.city) : ""}</span>` : ""}</p>` : ""}
      ${cust(o.customer)}
      <p class="mut">${esc(o.status || "")}${o.paid_at ? ` · ${esc(T(CH[o.channel || "unknown"]))}${o.pos_ref ? ` (${esc(T("עסקה"))} <span class="num">${esc(o.pos_ref)}</span>)` : ""} <span class="num">${esc(new Date(o.paid_at).toLocaleString("he-IL", {timeZone: "Asia/Jerusalem"}))}</span>` : ""}
        ${o.money && o.total_paid != null ? ` · <b class="num">${esc(money(o.total_paid))}</b>` : ""}
        ${o.money && Number(o.refunded_total) ? ` · ${esc(T("זוכה"))} <span class="num">${esc(money(o.refunded_total))}</span>` : ""}
        ${o.money && o.shipping != null ? ` · ${esc(T("משלוח"))} <span class="num">${esc(money(o.shipping))}</span>` : ""}</p>
      <div class="st-wrap"><table class="st-tbl"><thead><tr><th>${esc(T("מוצר"))}</th><th>${esc(T("הוזמן"))}</th><th>${esc(T("ליקוט"))}</th>
        <th>${esc(T("מצב"))}</th>${o.money ? `<th>${esc(T("שולם"))}</th>` : ""}</tr></thead>
      <tbody>${o.lines.map(l => `<tr class="${l.gone ? "st-gone" : ""}${l.eff_plu == null ? " st-nomatch" : ""}">
        <td>${l.eff_plu != null ? `<span class="num">${esc(l.eff_plu)}</span> ` : ""}${esc(l.name || l.site_name || "")}
          ${l.replaced_by ? `<div class="mut">${esc(T("במקום"))} ${l.plu != null ? `<span class="num">${esc(l.plu)}</span> ` : ""}${esc(l.site_name || "")}</div>` : ""}</td>
        <td class="num">${esc(q(l.qty_ordered, l.unit))}</td>
        <td>${esc(T(PICK[l.pick_status] || l.pick_status || ""))} <span class="num">${l.qty_picked != null ? esc(q(l.qty_picked, l.unit)) : ""}</span>
          ${l.label_kg != null ? `<div class="mut num">${esc(T("במדבקה"))} ${esc(q(l.label_kg, "kg"))}</div>` : ""}${l.picker ? `<div class="mut">${esc(l.picker)}</div>` : ""}</td>
        <td><span class="pill st-p ${(STAGE[l.stage] || [])[1] || (l.stage === "missing" ? "bad" : "")}">${esc(T((STAGE[l.stage] || [l.stage === "missing" ? "לא היה במלאי" : "בוטל"])[0]))}</span>
          ${Number(l.refunded_qty) ? `<div class="mut num">${esc(T("זוכה"))} ${esc(q(l.refunded_qty, l.unit))}</div>` : ""}</td>
        ${o.money ? `<td class="num">${esc(money(l.total))}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
  }

  function view(arg) {
    if (arg && arg.startsWith("o-")) return orderView(decodeURIComponent(arg.slice(2)));
    if (arg === "stock" || (arg && arg.startsWith("stock-"))) return stockView(arg.length > 6 ? arg.slice(6) : null);
    if (arg === "products") return productsView();
    if (arg === "club" || (arg && arg.startsWith("club-"))) return clubView(arg.length > 5 ? arg.slice(5) : "");
    if (arg && /^\d{4}-\d{2}-\d{2}$/.test(arg)) return dayView(arg);
    return dayView(today());
  }

  registerModule({key: "siteorders", title: "הזמנות מהאתר", desc: "מה הוזמן, נלקט ונמכר באתר – ומה לא היה במלאי.", roles: ["owner", "manager"], view});
  window.SITEORD = {state: () => S, products: () => P};                 // לבדיקות
})();
