/* שולחן עגול – מחשבון כמויות לאירוע / מיקס גריל (key: events). 0160.
   החישוב עצמו ב-events_calc.mjs (import דינמי) – אחד־לאחד כמו המחשבון הישן של האפליקציה, ואותו קובץ אצל החבר.
   כאן: מסך לטלפון, פרטי לקוח ויום איסוף, "העתק לוואטסאפ" (ההזמנה נטו למלקט), שמירת הזמנות בענן, וניהול רשימת המוצרים.
   #events – המחשבון · #events:orders – הזמנות שנשמרו · #events:<id> – פתיחת הזמנה · #events:products – המוצרים וההגדרות. */
"use strict";
(() => {
  const EV = {mod: null, products: [], byId: new Map(), rates: null, rows: [], loadedAt: 0,
    S: null, customer: {}, extras: [], orderId: null, ui: {group: "הכל", kind: "all", q: ""}, pending: null, last: null};
  const canEdit = () => ["owner", "manager"].includes(ROLE);
  const LS = () => "sa-events-draft-" + (STORE && STORE.id);
  const num = v => { const x = +String(v ?? "").replace(",", "."); return isFinite(x) ? x : 0; };
  const pad = n => String(n).padStart(2, "0");
  const isoDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const GROUP_ALL = "הכל";
  const SERVE = {weight: "לפי משקל", portion: "מנה לכל סועד", sliced: "נפרס לסלייסים"};
  const OUNIT = {auto: "אוטומטי", kg: "קג", unit: "יח", tray: "חב (מגשים)"};

  async function engine() {
    if (!EV.mod) EV.mod = await import(`./events_calc.mjs?v=${encodeURIComponent(window.SA_VERSION || "1")}`);
    return EV.mod;
  }

  /* ---------- נתונים ---------- */
  async function loadData(force) {
    if (!force && EV.rows.length && Date.now() - EV.loadedAt < 60000) return;
    const [p, s] = await Promise.all([
      sb.from("event_products").select("*").eq("tenant_id", STORE.tenant_id).order("sort").order("name"),
      sb.from("event_settings").select("rates").eq("tenant_id", STORE.tenant_id).maybeSingle()]);
    if (p.error) throw p.error;
    EV.rows = p.data || [];
    EV.rates = (s.data && s.data.rates) || null;
    let pos = [];
    try { pos = await loadProducts(); } catch (_) {}
    const byPlu = new Map(pos.map(x => [String(x.plu), x]));
    EV.posList = pos;
    EV.products = EV.rows.filter(r => r.active).map(r => {
      const c = r.plu ? byPlu.get(String(r.plu)) : null, pp = c && c.pos;
      const posPrice = pp && pp.weighable && pp.price > 0 ? pp.price / 100 : null;
      return {id: r.id, name: r.name, group: r.grp, kind: r.kind, unitG: +r.unit_g, perTray: r.per_tray, trays: r.trays_only, serve: r.serve,
        cuttable: r.cuttable, plu: r.plu, orderUnit: r.order_unit, price: posPrice != null ? posPrice : +(r.price_kg || 0), priceFrom: posPrice != null ? "pos" : "set"};
    });
    EV.byId = new Map(EV.products.map(p => [String(p.id), p]));
    EV.loadedAt = Date.now();
  }
  function blankState() {
    return {guests: {men: 0, women: 0, kids: 0}, avgG: 0, budget: 0, serve: "general", tables: 0, seats: 0,
      rates: Object.assign({}, EV.rates || EV.mod.DEFAULT_RATES), items: [], discount: 0};
  }
  function blankCustomer() { return {name: "", phone: "", date: isoDay(new Date()), time: "", note: ""}; }
  function saveDraft() { try { localStorage.setItem(LS(), JSON.stringify({S: EV.S, customer: EV.customer, extras: EV.extras, orderId: EV.orderId})); } catch (_) {} }
  function loadDraft() {
    try { const d = JSON.parse(localStorage.getItem(LS()) || "null");
      if (d && d.S && d.S.guests) { EV.S = Object.assign(blankState(), d.S); EV.customer = Object.assign(blankCustomer(), d.customer || {}); EV.extras = d.extras || []; EV.orderId = d.orderId || null; }
    } catch (_) {}
    if (!EV.S) { EV.S = blankState(); EV.customer = blankCustomer(); EV.extras = []; EV.orderId = null; }
    EV.S.items = (EV.S.items || []).filter(i => EV.byId.has(String(i.pid))).map(i => Object.assign(EV.mod.newItem(EV.byId.get(String(i.pid))), i));
  }

  /* ---------- המחשבון ---------- */
  async function calcView(orderId) {
    const v = $("#v");
    v.innerHTML = `<div class="empty">טוען…</div>`;
    await engine();
    try { await loadData(); } catch (e) { v.innerHTML = `<h2>מחשבון לאירוע</h2><p class="mut">לא הצלחתי לטעון את המוצרים (${esc(e.message || e)}). אם זו הפעם הראשונה – צריך להריץ את 0160 בענן.</p>`; return; }
    EV.S = null; loadDraft();
    if (orderId) {
      const {data, error} = await sb.from("event_orders").select("*").eq("id", orderId).maybeSingle();
      if (error || !data) { toast("ההזמנה לא נמצאה"); }
      else {
        const c = data.calc || {};
        EV.S = Object.assign(blankState(), c.S || {}); EV.extras = c.extras || []; EV.orderId = data.id;
        EV.customer = Object.assign(blankCustomer(), {name: data.customer_name || "", phone: data.phone || "", date: data.pickup_date || "", time: data.pickup_time || "", note: data.note || ""});
        EV.S.items = (EV.S.items || []).filter(i => EV.byId.has(String(i.pid)));
        saveDraft(); history.replaceState(null, "", "#events");
      }
    }
    const S = EV.S, C = EV.customer;
    const today = isoDay(new Date()), tmrw = isoDay(new Date(Date.now() + 86400000));
    v.innerHTML = `<div class="ev">
      <div class="ev-top"><h2>מחשבון לאירוע</h2>
        <nav class="ev-nav"><a href="#events:orders">הזמנות</a>${canEdit() ? `<a href="#events:products">מוצרים</a>` : ""}</nav></div>
      ${EV.orderId ? `<p class="ev-editing">עורכים הזמנה שנשמרה · <button class="linkb" id="evNew">הזמנה חדשה</button></p>` : ""}

      <section class="ev-card">
        <h3>הלקוח</h3>
        <div class="ev-2">
          <label>שם<input id="evName" autocomplete="off" value="${esc(C.name)}" placeholder="שם הלקוח"></label>
          <label>טלפון<input id="evPhone" type="tel" inputmode="tel" class="num" value="${esc(C.phone)}" placeholder="05…"></label>
        </div>
        <div class="ev-when">
          <span class="ev-l">איסוף</span>
          <div class="ev-seg ev-day">
            <button data-day="${today}">היום</button><button data-day="${tmrw}">מחר</button>
            <label class="ev-date"><input id="evDate" type="date" value="${esc(C.date || "")}"></label>
          </div>
          <input id="evTime" type="time" class="num ev-time" value="${esc(C.time || "")}" aria-label="שעת איסוף">
        </div>
      </section>

      <section class="ev-card">
        <h3><span class="ev-step">1</span>כמה סועדים?</h3>
        <div class="ev-guests">
          ${[["men", "גברים"], ["women", "נשים"], ["kids", "ילדים"]].map(([k, l]) => `
            <div class="ev-g"><span class="ev-gl">${l}</span>
              <div class="ev-step2"><button data-g="${k}" data-d="1" aria-label="עוד">+</button>
                <input id="evG-${k}" type="number" min="0" inputmode="numeric" class="num" value="${S.guests[k] || 0}">
                <button data-g="${k}" data-d="-1" aria-label="פחות">−</button></div>
              <small class="mut num" id="evH-${k}"></small></div>`).join("")}
        </div>
        <div class="ev-kpis">
          <div><span class="mut">סועדים</span><b class="num" id="evN">0</b></div>
          <div><span class="mut">בשר מומלץ</span><b class="num" id="evT">0</b></div>
          <div><span class="mut">לסועד (גרם)</span><input id="evAvg" type="number" min="0" step="10" inputmode="numeric" class="num ev-avg">
            <button class="linkb" id="evAvgReset" hidden>לפי ההרכב</button></div>
        </div>
        <div class="ev-seg ev-serve">
          <button data-serve="general">מנגל / בופה</button><button data-serve="platter">פלטה בשולחן</button>
        </div>
        <div class="ev-2" id="evPlatter">
          <label>שולחנות<input id="evTables" type="number" min="0" inputmode="numeric" class="num" value="${S.tables || 0}"></label>
          <label>סועדים בשולחן<input id="evSeats" type="number" min="0" inputmode="numeric" class="num" value="${S.seats || 0}"></label>
          <p class="mut ev-full" id="evTablesH"></p>
        </div>
        <details class="ev-det"><summary>כמות לסועד (גרם, משקל גולמי)</summary>
          <div class="ev-3">${[["men", "גבר"], ["women", "אישה"], ["kids", "ילד"]].map(([k, l]) => `<label>${l}<input id="evR-${k}" type="number" min="0" step="50" inputmode="numeric" class="num" value="${S.rates[k]}"></label>`).join("")}</div>
        </details>
      </section>

      <section class="ev-card">
        <h3><span class="ev-step">2</span>מה על האש?</h3>
        <div class="ev-chips" id="evGroups"></div>
        <div class="ev-filt">
          <div class="ev-seg ev-kind"><button data-kind="all">הכל</button><button data-kind="frozen">קפוא</button><button data-kind="fresh">טרי</button></div>
          <input type="search" id="evQ" placeholder="חיפוש מוצר" autocomplete="off" value="${esc(EV.ui.q)}">
        </div>
        <div class="ev-cat" id="evCat"></div>
        <p class="mut ev-small"><span class="ev-tag frozen">מגשים</span> נמכר רק במגשים שלמים · <span class="ev-tag fresh">יחידות</span> נשקל לפי יחידות, בכל כמות</p>
      </section>

      <section class="ev-card">
        <h3><span class="ev-step">3</span>ההזמנה</h3>
        <div id="evItems"></div>
        <div class="ev-extras">
          <div class="ev-xh"><b>עוד להזמנה</b><span class="mut ev-small">מוצרים שלא בחישוב (טחון, עוף שלם…)</span></div>
          <div id="evExtras"></div>
          <button class="btn ghost ev-add" id="evAddX">+ שורה</button>
          <datalist id="evPosNames"></datalist>
        </div>
        <label class="ev-note">הערה למלקט<input id="evNote" value="${esc(C.note || "")}" placeholder="למשל: חתוך יפה, לארוז בנפרד"></label>
        <div class="ev-tot" id="evTot"></div>
        <div class="ev-2">
          <label>תקציב לסועד ₪<input id="evBudget" type="number" min="0" step="5" inputmode="decimal" class="num" placeholder="ללא" value="${S.budget > 0 ? S.budget : ""}"></label>
          <label>הנחה לאירוע %<input id="evDisc" type="number" min="0" max="50" step="1" inputmode="numeric" class="num" value="${S.discount || 0}"></label>
        </div>
        <p class="ev-msg" id="evBud"></p>
        <p class="ev-msg" id="evStat"></p>
        <div class="ev-acts">
          <button class="btn ghost" id="evQuote">העתק הצעת מחיר ללקוח</button>
          <button class="btn ghost" id="evSave">${EV.orderId ? "שמירת השינויים" : "שמירת ההזמנה"}</button>
          <button class="btn ghost" id="evReset">התחלה מחדש</button>
        </div>
        <textarea class="ev-copyfb" id="evCopyFb" readonly hidden></textarea>
        <details class="ev-det"><summary>איך זה מחושב</summary>
          <p class="mut ev-small"><b>מנה לכל סועד</b> (שיפוד, סטייק, המבורגר): כל סועד מקבל מנה שלמה, וגם כל סועד בכל שולחן. אפשר חצי מנה לסועד (למשל סטייק חתוך ל-2), ולבחור אם המנה לכולם או למבוגרים בלבד.
          <b>לפי משקל</b> (קציצות, נקניקיות, כנפיים, וסטייקים שנפרסים לסלייסים): משלימים את מה שחסר עד לכמות המומלצת, לפי החלק היחסי של כל מוצר. מוצר במגשים נמכר רק במגשים שלמים, ויחידות שנשארות מעבר למה שצריך מסומנות כרזרבה.
          שינוי כמות ידני נועל את השורה. המחירים לק"ג כוללים מע"מ. משקל המוצרים הטריים – הערכה לפי משקל יחידה ממוצע.</p>
        </details>
      </section>

      <div class="ev-bar" id="evBar">
        <div class="ev-barnums"><span class="num" id="evBarKg"></span><span class="num" id="evBarNis"></span><i class="ev-meter"><i id="evMeter"></i></i></div>
        <button class="btn amber" id="evWa">העתק לוואטסאפ</button>
      </div>
    </div>`;
    bindCalc();
    renderGroups(); renderCatalog(); renderExtras(); update();
    const dl = $("#evPosNames"); if (dl && EV.posList) dl.innerHTML = EV.posList.map(p => `<option value="${esc(pname(p))}">`).join("");
  }

  function bindCalc() {
    const S = EV.S, C = EV.customer;
    $("#evName").oninput = e => { C.name = e.target.value; saveDraft(); };
    $("#evPhone").oninput = e => { C.phone = e.target.value; saveDraft(); };
    $("#evNote").oninput = e => { C.note = e.target.value; saveDraft(); };
    $("#evTime").oninput = e => { C.time = e.target.value; saveDraft(); };
    $("#evDate").onchange = e => { C.date = e.target.value; markDay(); saveDraft(); };
    $$(".ev-day [data-day]").forEach(b => b.onclick = () => { C.date = b.dataset.day; $("#evDate").value = C.date; markDay(); saveDraft(); });
    markDay();
    $$("[data-g]").forEach(b => b.onclick = () => { const k = b.dataset.g; S.guests[k] = Math.max(0, (+S.guests[k] || 0) + (+b.dataset.d)); $("#evG-" + k).value = S.guests[k]; update(); });
    ["men", "women", "kids"].forEach(k => {
      $("#evG-" + k).oninput = e => { S.guests[k] = Math.max(0, Math.round(num(e.target.value))); update(); };
      $("#evR-" + k).onchange = e => { S.rates[k] = Math.max(0, num(e.target.value)); update(); };
    });
    $("#evTables").oninput = e => { S.tables = Math.max(0, Math.round(num(e.target.value))); update(); };
    $("#evSeats").oninput = e => { S.seats = Math.max(0, Math.round(num(e.target.value))); update(); };
    $$("[data-serve]").forEach(b => b.onclick = () => { S.serve = b.dataset.serve; update(); });
    $("#evAvg").oninput = e => { const x = Math.round(num(e.target.value)); S.avgG = x > 0 ? x : 0; update(); };
    $("#evAvgReset").onclick = () => { S.avgG = 0; $("#evAvg").blur(); update(); };
    $("#evBudget").oninput = e => { const x = num(e.target.value); S.budget = x > 0 ? x : 0; update(); };
    $("#evDisc").oninput = e => { S.discount = Math.min(50, Math.max(0, num(e.target.value))); update(); };
    $$("[data-kind]").forEach(b => b.onclick = () => { EV.ui.kind = b.dataset.kind; renderCatalog(); });
    $("#evQ").oninput = e => { EV.ui.q = e.target.value.trim(); renderCatalog(); };
    $("#evAddX").onclick = () => { EV.extras.push({name: "", qty: 1, unit: "kg"}); renderExtras(true); saveDraft(); };
    $("#evWa").onclick = () => copyText(orderText(), "ההזמנה הועתקה – להדביק בוואטסאפ");
    $("#evQuote").onclick = () => copyText(EV.mod.quoteText(EV.calc, EV.S, EV.last, STORE.name, EV.customer), "הצעת המחיר הועתקה");
    $("#evSave").onclick = saveOrder;
    $("#evReset").onclick = () => { if (!confirm("למחוק את כל מה שהוזן ולהתחיל מחדש?")) return; resetAll(); };
    const nb = $("#evNew"); if (nb) nb.onclick = resetAll;
  }
  function resetAll() {
    EV.S = blankState(); EV.customer = blankCustomer(); EV.extras = []; EV.orderId = null; EV.pending = null; saveDraft(); calcView();
  }
  function markDay() { const d = EV.customer.date; $$(".ev-day [data-day]").forEach(b => b.classList.toggle("on", b.dataset.day === d));
    const di = $(".ev-date"); if (di) di.classList.toggle("on", !!d && !$$(".ev-day [data-day]").some(b => b.dataset.day === d)); }

  function groups() { return [GROUP_ALL, ...new Set(EV.products.map(p => p.group))]; }
  function renderGroups() {
    $("#evGroups").innerHTML = groups().map(g => `<button class="ev-chip${EV.ui.group === g ? " on" : ""}" data-grp="${esc(g)}">${esc(g)}</button>`).join("");
    $$("#evGroups [data-grp]").forEach(b => b.onclick = () => { EV.ui.group = b.dataset.grp; renderGroups(); renderCatalog(); });
  }
  function renderCatalog() {
    $$("[data-kind]").forEach(b => b.classList.toggle("on", b.dataset.kind === EV.ui.kind));
    const sel = new Set(EV.S.items.map(i => String(i.pid))), M = EV.mod;
    const list = EV.products.filter(p => (EV.ui.group === GROUP_ALL || p.group === EV.ui.group) && (EV.ui.kind === "all" || p.kind === EV.ui.kind) && (!EV.ui.q || p.name.includes(EV.ui.q)));
    $("#evCat").innerHTML = list.map(p => {
      const tray = EV.calc ? EV.calc.trayOnly(p) : p.trays;
      const pack = tray ? `${p.perTray} יח' × ${M.grams(p.unitG)} = ${M.kgs(p.unitG * p.perTray / 1000)}` : `כ-${M.grams(p.unitG)} ליח'`;
      return `<button class="ev-p${sel.has(String(p.id)) ? " sel" : ""}" data-pid="${esc(p.id)}">
        <span class="ev-pc" aria-hidden="true">${sel.has(String(p.id)) ? "✓" : "+"}</span>
        <span class="ev-pn"><b>${esc(p.name)}</b><small class="mut num">${pack} · ${M.nis2(p.price)} לק"ג</small></span>
        <span class="ev-tag ${tray ? "frozen" : "fresh"}">${p.kind === "frozen" ? "קפוא" : "טרי"}</span></button>`;
    }).join("") || `<div class="empty">לא נמצאו מוצרים${EV.products.length ? "" : (canEdit() ? ` – <a href="#events:products">הוספת מוצרים</a>` : "")}</div>`;
    $$("#evCat [data-pid]").forEach(b => b.onclick = () => toggle(b.dataset.pid));
  }
  function toggle(pid) {
    const i = EV.S.items.findIndex(x => String(x.pid) === String(pid));
    if (i >= 0) EV.S.items.splice(i, 1); else EV.S.items.push(EV.mod.newItem(EV.byId.get(String(pid))));
    update(); renderCatalog();
  }

  function renderItems(res) {
    const M = EV.mod, calc = EV.calc, S = EV.S, box = $("#evItems"), tables = calc.activeTables(), disc = calc.discF();
    if (!res.length) { box.innerHTML = `<div class="empty">בחרו מוצרים בשלב 2</div>`; return; }
    box.innerHTML = res.map((r, i) => {
      const p = r.p, it = r.it, tray = calc.trayOnly(p);
      const mode = it.locked ? `<div class="ev-lock">כמות ידנית <button class="linkb" data-a="unlock">שחרור</button></div>` : `
        <div class="ev-seg ev-mode"><button data-a="mode" data-v="portion" class="${it.mode === "portion" ? "on" : ""}">מנה לכל סועד</button><button data-a="mode" data-v="weight" class="${it.mode === "weight" ? "on" : ""}">לפי משקל</button></div>
        ${it.mode === "portion"
          ? `<div class="ev-line"><span>לסועד</span><div class="ev-step2 sm"><button data-a="per" data-d="0.5">+</button><b class="num">${it.per}</b><button data-a="per" data-d="-0.5">−</button></div>
             <div class="ev-seg ev-who"><button data-a="who" data-v="all" class="${it.who !== "adults" ? "on" : ""}">לכולם</button><button data-a="who" data-v="adults" class="${it.who === "adults" ? "on" : ""}">מבוגרים</button></div></div>`
          : `<div class="ev-line"><span>חלק יחסי</span><div class="ev-step2 sm"><button data-a="share" data-d="1">+</button><b class="num">${it.share}</b><button data-a="share" data-d="-1">−</button></div>
             <span class="mut num">${Math.round((r.effPct || 0) * 100)}%${S.budget > 0 ? " לפי תקציב" : ""}</span></div>`}`;
      const cut = p.cuttable ? `<label class="ev-tog"><input type="checkbox" data-a="cut" ${it.cut ? "checked" : ""}> חתוך ל-2</label>` : "";
      const ug = tray ? "" : `<div class="ev-line ev-ug"><span>משקל ליחידה</span><input data-a="ug" type="number" min="1" step="5" inputmode="decimal" class="num" value="${Math.round(r.ug * 10) / 10}"><span class="mut">גרם</span>
          ${it.unitG > 0 ? `<button class="linkb" data-a="ugreset">חזרה ל-${M.grams(p.unitG)}</button>` : ""}</div>
          ${EV.pending && EV.pending.pid === String(p.id) ? `<div class="ev-ask">לקבע ${M.grams(EV.pending.g)} כמשקל הקבוע של ${esc(p.name)}?
            <button class="btn amber sm" data-a="askyes">כן, לקבע</button><button class="btn ghost sm" data-a="askno">רק להזמנה הזו</button></div>` : ""}`;
      const qtyV = tray ? r.trays : r.needed;
      return `<div class="ev-it" data-i="${i}">
        <div class="ev-ith"><b>${esc(p.name)}</b><button class="ev-x" data-a="rm" aria-label="הסרה">×</button></div>
        <div class="ev-tags"><span class="ev-tag ${tray ? "frozen" : "fresh"}">${tray ? `מגש ${p.perTray} יח'` : "יחידות"}</span>${p.kind === "frozen" ? `<span class="ev-tag">קפוא</span>` : ""}${p.serve === "sliced" ? `<span class="ev-tag">נפרס לסלייסים</span>` : ""}</div>
        ${mode}${cut}${ug}
        <div class="ev-res">
          <div class="ev-q"><span class="mut">${tray ? "מגשים" : r.c === 2 ? "חצאים" : "יחידות"}</span>
            <div class="ev-step2"><button data-a="q" data-d="1">+</button><input data-a="qty" type="number" min="0" inputmode="numeric" class="num${it.locked ? " locked" : ""}" value="${qtyV}"><button data-a="q" data-d="-1">−</button></div></div>
          <div class="ev-rn"><b class="num">${M.kgs(r.kg)}</b><b class="num">${M.nis0(r.kg * p.price * disc)}</b><small class="mut num">${M.nis2(p.price * disc)} לק"ג${p.priceFrom === "pos" ? " · מהקופה" : ""}</small></div>
        </div>
        ${r.c === 2 ? `<small class="mut">${r.units} שלמים, חתוכים ל-2</small>` : ""}
        ${tray && r.units ? `<small class="mut num">${r.units} יח'${r.reserve > 0 ? ` · <span class="ev-res-w">${r.reserve} רזרבה (מגש שלם)</span>` : ""}</small>` : ""}
        ${tables > 0 && r.units ? `<small class="mut num">לפלטה: ${r.slicedPlate ? M.grams(r.kg * 1000 / tables) : r.perPlate}</small>` : ""}
      </div>`;
    }).join("");
    $$("#evItems .ev-it").forEach(el => {
      const r = res[+el.dataset.i], it = r.it, p = r.p, tray = calc.trayOnly(p);
      const on = (a, ev, f) => el.querySelectorAll(`[data-a="${a}"]`).forEach(x => x[ev] = f);
      on("unlock", "onclick", () => { it.locked = false; update(); });
      on("mode", "onclick", e => { it.mode = e.currentTarget.dataset.v; update(); });
      on("per", "onclick", e => { it.per = Math.max(0.5, (+it.per || 1) + (+e.currentTarget.dataset.d)); update(); });
      on("who", "onclick", e => { it.who = e.currentTarget.dataset.v; update(); });
      on("share", "onclick", e => { it.share = Math.max(0, (+it.share || 0) + (+e.currentTarget.dataset.d)); update(); });
      on("cut", "onchange", e => { it.cut = e.target.checked; update(); });
      on("ug", "onchange", e => { const x = Math.round(num(e.target.value) * 10) / 10; if (!(x > 0)) return update();
        if (x === +p.unitG) { delete it.unitG; EV.pending = null; } else { it.unitG = x; EV.pending = canEdit() ? {pid: String(p.id), g: x} : null; } update(); });
      on("ugreset", "onclick", () => { delete it.unitG; if (EV.pending && EV.pending.pid === String(p.id)) EV.pending = null; update(); });
      on("askyes", "onclick", async () => {
        const g = EV.pending.g; EV.pending = null;
        const {error} = await sb.from("event_products").update({unit_g: g}).eq("id", p.id);
        if (error) { toast("לא נשמר: " + error.message); return; }
        p.unitG = g; const row = EV.rows.find(x => x.id === p.id); if (row) row.unit_g = g;
        delete it.unitG; toast("נשמר כמשקל הקבוע"); update(); renderCatalog();
      });
      on("askno", "onclick", () => { EV.pending = null; update(); });
      // כמות ידנית – כמו במחשבון הישן: נועלת את השורה. במגשים מזינים מספר מגשים
      const setQty = q => { let x = Math.max(0, Math.round(q)); x = tray ? x * calc.perTray(p) * calc.cutOf(r) : x; it.units = x; it.locked = true; update(); };
      on("qty", "onchange", e => setQty(num(e.target.value)));
      on("q", "onclick", e => setQty((tray ? r.trays : r.needed) + (+e.currentTarget.dataset.d)));
      on("rm", "onclick", () => toggle(p.id));
    });
  }

  function renderExtras(focusLast) {
    const box = $("#evExtras");
    box.innerHTML = EV.extras.map((x, i) => `<div class="ev-x1" data-x="${i}">
      <input class="ev-xq num" type="number" min="0" step="0.5" inputmode="decimal" value="${x.qty}" aria-label="כמות">
      <select class="ev-xu" aria-label="יחידה">${[["kg", "קג"], ["tray", "חב"], ["unit", "יח"]].map(([k, l]) => `<option value="${k}" ${x.unit === k ? "selected" : ""}>${l}</option>`).join("")}</select>
      <input class="ev-xn" list="evPosNames" value="${esc(x.name)}" placeholder="מוצר" autocomplete="off">
      <button class="ev-x" aria-label="הסרה">×</button></div>`).join("");
    $$("#evExtras .ev-x1").forEach(el => {
      const x = EV.extras[+el.dataset.x];
      el.querySelector(".ev-xq").oninput = e => { x.qty = num(e.target.value); saveDraft(); };
      el.querySelector(".ev-xu").onchange = e => { x.unit = e.target.value; saveDraft(); };
      el.querySelector(".ev-xn").oninput = e => { x.name = e.target.value; saveDraft(); };
      el.querySelector(".ev-x").onclick = () => { EV.extras.splice(+el.dataset.x, 1); renderExtras(); saveDraft(); };
    });
    if (focusLast) { const l = box.querySelector(".ev-x1:last-child .ev-xn"); if (l) l.focus(); }
  }

  function update() {
    const M = EV.mod, S = EV.S;
    EV.calc = M.makeCalc(EV.products, S);
    const calc = EV.calc, N = calc.guestsTotal(), T = calc.targetKg();
    ["men", "women", "kids"].forEach(k => { const h = $("#evH-" + k); if (h) h.textContent = M.grams(S.rates[k]) + " לסועד"; });
    $$("[data-serve]").forEach(b => b.classList.toggle("on", b.dataset.serve === S.serve));
    $("#evPlatter").hidden = S.serve !== "platter";
    const ht = $("#evTablesH"); ht.classList.remove("bad");
    if (S.serve === "platter") {
      const seatsTot = S.tables * S.seats;
      if (!S.tables || !S.seats) ht.textContent = "כמה שולחנות וכמה יושבים בכל שולחן. מנה אישית תחושב כך שכל סועד בכל שולחן יקבל מנה.";
      else if (N && seatsTot < N) { ht.classList.add("bad"); ht.textContent = `${S.tables} שולחנות × ${S.seats} = ${seatsTot} מקומות, אבל יש ${N} סועדים. חסרים ${N - seatsTot} – הוסיפו שולחן או סועדים לשולחן.`; }
      else ht.textContent = `${seatsTot} מקומות${N ? ` ל-${N} סועדים` : ""}. בכל פלטה מנה אישית לכל אחד מ-${S.seats} הסועדים בשולחן.`;
    }
    $("#evN").textContent = N.toLocaleString("he-IL");
    $("#evT").textContent = M.kgs(T);
    const defAvg = N ? calc.defaultKg() * 1000 / N : 0, avg = $("#evAvg");
    if (document.activeElement !== avg) avg.value = N ? Math.round(S.avgG > 0 ? S.avgG : defAvg) : "";
    $("#evAvgReset").hidden = !(S.avgG > 0);
    const sol = calc.solveBudget(), res = sol.res; EV.last = res;
    renderItems(res);
    const tt = calc.totals(res);
    $("#evTot").innerHTML = `
      <div><span class="mut">סה"כ בשר</span><b class="num">${M.kgs(tt.kg)}</b></div>
      <div><span class="mut">ממוצע לסועד</span><b class="num">${N ? M.grams(tt.perGuestG) : "–"}</b></div>
      <div><span class="mut">מחיר לסועד</span><b class="num">${N ? M.nis2(tt.perGuestNis) : "–"}</b>${S.budget > 0 && N ? `<small class="mut num">במקור ${M.nis2(calc.ppOf(sol.base))}</small>` : ""}</div>
      <div><span class="mut">לתשלום כולל מע"מ</span><b class="num">${M.nis0(tt.sum)}</b>${S.discount > 0 ? `<small class="mut num">לפני הנחה ${M.nis0(tt.sumFull)}</small>` : ""}</div>`;
    const bs = $("#evBud"); bs.textContent = sol.msg || ""; bs.className = "ev-msg " + (sol.bad ? "bad" : "ok");
    const st = calc.status(res), sx = $("#evStat"); sx.textContent = st.text; sx.className = "ev-msg " + st.cls;
    $("#evBarKg").textContent = `${(Math.round(tt.kg * 10) / 10).toLocaleString("he-IL")} / ${M.kgs(T)}`;
    $("#evBarNis").textContent = M.nis0(tt.sum);
    $("#evMeter").style.width = (T ? Math.min(100, tt.kg / T * 100) : 0) + "%";
    $("#evMeter").className = st.cls;
    saveDraft();
  }

  function orderText() { return EV.mod.orderText(EV.customer, EV.last || [], EV.extras); }
  async function copyText(t, ok) {
    const fb = $("#evCopyFb");
    try { await navigator.clipboard.writeText(t); toast(ok); if (fb) fb.hidden = true; }
    catch (_) { if (fb) { fb.value = t; fb.hidden = false; fb.focus(); fb.select(); } toast("סמנו והעתיקו את הטקסט מהתיבה"); }
  }

  async function saveOrder() {
    const C = EV.customer, res = EV.last || [], tt = EV.calc.totals(res);
    if (!C.name.trim() && !C.phone.trim()) { toast("חסר שם או טלפון של הלקוח"); $("#evName").focus(); return; }
    const lines = res.filter(r => r.units).map(r => ({name: r.p.name, text: EV.mod.lineOf(r), units: r.units, trays: EV.calc.trayOnly(r.p) ? r.trays : null, kg: +r.kg.toFixed(3)}))
      .concat(EV.extras.filter(x => String(x.name || "").trim() && +x.qty > 0).map(x => ({name: x.name.trim(), qty: +x.qty, unit: x.unit, extra: true})));
    const row = {tenant_id: STORE.tenant_id, store_id: STORE.id, customer_name: C.name.trim() || null, phone: C.phone.trim() || null,
      pickup_date: C.date || null, pickup_time: C.time || null, note: C.note.trim() || null,
      calc: {S: EV.S, extras: EV.extras, v: 1}, lines, order_text: orderText(),
      total_kg: +tt.kg.toFixed(3), total_nis: Math.round(tt.sum), guests: tt.guests};
    const btn = $("#evSave"); btn.disabled = true;
    let r = EV.orderId ? await sb.from("event_orders").update(row).eq("id", EV.orderId).select("id") : null;
    if (!r || (!r.error && !(r.data || []).length)) r = await sb.from("event_orders").insert(row).select("id").single();   // הזמנה שנמחקה בינתיים → נשמרת כחדשה
    else r = {data: r.data[0], error: r.error};
    const {data, error} = r; btn.disabled = false;
    if (error) { toast("לא נשמר: " + error.message); return; }
    EV.orderId = data.id; saveDraft(); btn.textContent = "שמירת השינויים"; toast("ההזמנה נשמרה");
  }

  /* ---------- הזמנות שנשמרו ---------- */
  const STAT = {open: "פתוחה", sent: "נשלחה למלקט", done: "נאספה", cancelled: "בוטלה"};
  async function ordersView() {
    const v = $("#v"), M = await engine();
    v.innerHTML = `<div class="ev"><div class="ev-top"><h2>הזמנות לאירוע</h2><nav class="ev-nav"><a href="#events">למחשבון</a></nav></div>
      <div class="ev-seg ev-of"><button data-f="open" class="on">פתוחות</button><button data-f="all">הכל</button></div><div id="evOl" class="ev-ol"><div class="empty">טוען…</div></div></div>`;
    let f = "open";
    const draw = async () => {
      let q = sb.from("event_orders").select("id,customer_name,phone,pickup_date,pickup_time,status,total_kg,total_nis,guests,order_text,created_at")
        .eq("store_id", STORE.id).order("pickup_date", {ascending: f === "open", nullsFirst: false}).order("created_at", {ascending: false}).limit(200);
      if (f === "open") q = q.in("status", ["open", "sent"]);
      const {data, error} = await q;
      if (error) { $("#evOl").innerHTML = `<p class="mut">${esc(error.message)}</p>`; return; }
      $("#evOl").innerHTML = (data || []).map(o => `<div class="ev-o st-${o.status}">
          <a class="ev-oh" href="#events:${o.id}"><b>${esc(o.customer_name || "בלי שם")}</b><span class="num">${esc(o.phone || "")}</span>
            <span class="mut">${esc(M.whenText(o.pickup_date, o.pickup_time) || "בלי תאריך")}${o.pickup_date ? ` · <span class="num">${o.pickup_date.split("-").reverse().slice(0, 2).join("/")}</span>` : ""}</span>
            <span class="mut num">${o.guests || 0} סועדים · ${M.kgs(+o.total_kg || 0)} · ${M.nis0(+o.total_nis || 0)}</span></a>
          <div class="ev-oa">
            <button class="btn ghost sm" data-copy="${o.id}">העתק לוואטסאפ</button>
            <select data-st="${o.id}" aria-label="מצב">${Object.entries(STAT).map(([k, l]) => `<option value="${k}" ${o.status === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        </div>`).join("") || `<div class="empty">אין הזמנות${f === "open" ? " פתוחות" : ""}</div>`;
      $$("#evOl [data-copy]").forEach(b => b.onclick = async () => {
        const o = data.find(x => x.id === b.dataset.copy);
        try { await navigator.clipboard.writeText(o.order_text || ""); toast("ההזמנה הועתקה"); } catch (_) { openSheet(`<h3>ההזמנה</h3><textarea class="ev-copyfb" readonly>${esc(o.order_text || "")}</textarea><button class="btn" onclick="closeSheet()">סגירה</button>`); }
      });
      $$("#evOl [data-st]").forEach(s => s.onchange = async () => {
        const {error} = await sb.from("event_orders").update({status: s.value}).eq("id", s.dataset.st);
        toast(error ? "לא נשמר: " + error.message : "עודכן"); if (!error) draw();
      });
    };
    $$(".ev-of [data-f]").forEach(b => b.onclick = () => { f = b.dataset.f; $$(".ev-of [data-f]").forEach(x => x.classList.toggle("on", x === b)); draw(); });
    draw();
  }

  /* ---------- ניהול המוצרים וההגדרות ---------- */
  async function productsView() {
    const v = $("#v"); await engine();
    if (!canEdit()) { v.innerHTML = `<h2>מוצרי המחשבון</h2><p class="mut">רק בעלים או מנהל יכולים לערוך את רשימת המוצרים.</p><p><a href="#events">למחשבון</a></p>`; return; }
    await loadData(true);
    const r = Object.assign({}, EV.mod.DEFAULT_RATES, EV.rates || {});
    const grps = [...new Set(EV.rows.map(x => x.grp))];
    v.innerHTML = `<div class="ev"><div class="ev-top"><h2>מוצרי המחשבון</h2><nav class="ev-nav"><a href="#events">למחשבון</a></nav></div>
      <section class="ev-card"><h3>כמות בשר לסועד (גרם, משקל גולמי)</h3>
        <div class="ev-3">${[["men", "גבר"], ["women", "אישה"], ["kids", "ילד"]].map(([k, l]) => `<label>${l}<input id="evSR-${k}" type="number" min="0" step="50" inputmode="numeric" class="num" value="${r[k]}"></label>`).join("")}</div>
        <button class="btn ghost" id="evSRs">שמירת הכמויות</button>
        <p class="mut ev-small">ברירת המחדל לכל הזמנה חדשה. בכל הזמנה אפשר לשנות.</p></section>
      <button class="btn amber" id="evPNew">+ מוצר חדש</button>
      <input type="search" id="evPQ" placeholder="חיפוש" autocomplete="off">
      <div id="evPL"></div></div>`;
    const draw = () => {
      const q = $("#evPQ").value.trim();
      $("#evPL").innerHTML = grps.concat(EV.rows.some(x => !grps.includes(x.grp)) ? [] : []).map(g => {
        const rows = EV.rows.filter(x => x.grp === g && (!q || x.name.includes(q) || String(x.plu || "").startsWith(q)));
        if (!rows.length) return "";
        return `<h3 class="ev-gh">${esc(g)}</h3>` + rows.map(x => `<button class="row ev-pr${x.active ? "" : " off"}" data-id="${x.id}">
          <span><b class="ev-prn">${esc(x.name)}</b><br><small class="mut num">${x.trays_only ? `מגשים · ${x.per_tray} × ${+x.unit_g} גרם` : `יחידות · ${+x.unit_g} גרם`} · ${SERVE[x.serve]}${x.cuttable ? " · חתוך ל-2" : ""}${x.active ? "" : " · מוסתר"}</small></span>
          <b>${x.price_kg != null ? "₪" + (+x.price_kg).toFixed(1) : ""}</b></button>`).join("");
      }).join("") || `<div class="empty">אין מוצרים</div>`;
      $$("#evPL [data-id]").forEach(b => b.onclick = () => editProduct(EV.rows.find(x => x.id === b.dataset.id), grps, () => productsView()));
    };
    $("#evPQ").oninput = draw; draw();
    $("#evPNew").onclick = () => editProduct(null, grps, () => productsView());
    $("#evSRs").onclick = async () => {
      const rates = {}; ["men", "women", "kids"].forEach(k => rates[k] = Math.max(0, num($("#evSR-" + k).value)));
      const {error} = await sb.from("event_settings").upsert({tenant_id: STORE.tenant_id, rates});
      toast(error ? "לא נשמר: " + error.message : "נשמר"); if (!error) EV.rates = rates;
    };
  }

  function editProduct(x, grps, done) {
    const n = !x;
    x = x || {name: "", grp: "", kind: "fresh", unit_g: 100, per_tray: 0, trays_only: false, serve: "weight", cuttable: false, price_kg: null, plu: "", order_unit: "auto", active: true, sort: (EV.rows.length + 1) * 10};
    const seg = (name, opts, cur) => `<div class="ev-seg" data-seg="${name}">${opts.map(([k, l]) => `<button type="button" data-v="${k}" class="${String(cur) === String(k) ? "on" : ""}">${l}</button>`).join("")}</div>`;
    openSheet(`<form id="evPF" class="ev-pf">
      <h3>${n ? "מוצר חדש" : "עריכת מוצר"}</h3>
      <label>שם<input name="name" required list="evPfPos" value="${esc(x.name)}" autocomplete="off"><small class="mut">אפשר לבחור מוצר מהקופה – הקוד והמחיר יתמלאו</small></label>
      <datalist id="evPfPos">${(EV.posList || []).map(p => `<option value="${esc(pname(p))}">`).join("")}</datalist>
      <label>קבוצה<input name="grp" list="evPfG" value="${esc(x.grp)}" autocomplete="off"></label>
      <datalist id="evPfG">${grps.map(g => `<option value="${esc(g)}">`).join("")}</datalist>
      <span class="ev-l">טרי או קפוא</span>${seg("kind", [["fresh", "טרי"], ["frozen", "קפוא"]], x.kind)}
      <span class="ev-l">איך נמכר</span>${seg("trays_only", [["false", "לפי מנות / יחידות"], ["true", "רק מגשים שלמים"]], x.trays_only)}
      <div class="ev-2"><label>משקל מנה / יחידה (גרם)<input name="unit_g" type="number" min="1" step="any" inputmode="decimal" class="num" value="${+x.unit_g}"></label>
        <label>כמות במגש<input name="per_tray" type="number" min="0" step="1" inputmode="numeric" class="num" value="${x.per_tray || 0}"></label></div>
      <span class="ev-l">ברירת מחדל בחישוב</span>${seg("serve", Object.entries(SERVE), x.serve)}
      <label class="ev-tog"><input type="checkbox" name="cuttable" ${x.cuttable ? "checked" : ""}> אפשר לחתוך ל-2</label>
      <div class="ev-2"><label>מחיר לק"ג ₪<input name="price_kg" type="number" min="0" step="0.1" inputmode="decimal" class="num" value="${x.price_kg ?? ""}"><small class="mut">אם המוצר שקיל בקופה – המחיר מהקופה</small></label>
        <label>קוד בקופה<input name="plu" inputmode="numeric" class="num" value="${esc(x.plu || "")}"></label></div>
      <label>יחידה בהזמנה למלקט<select name="order_unit">${Object.entries(OUNIT).map(([k, l]) => `<option value="${k}" ${x.order_unit === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label class="ev-tog"><input type="checkbox" name="active" ${x.active ? "checked" : ""}> מופיע במחשבון</label>
      <p class="ev-msg bad" id="evPfE"></p>
      <button class="btn amber" type="submit">שמירה</button>
      ${n ? "" : `<button class="btn ghost" type="button" id="evPfDel">מחיקה</button>`}
      <button class="btn ghost" type="button" onclick="closeSheet()">ביטול</button></form>`);
    const F = $("#evPF"), val = {kind: x.kind, trays_only: String(x.trays_only), serve: x.serve};
    $$("#evPF [data-seg]").forEach(sg => sg.querySelectorAll("button").forEach(b => b.onclick = () => {
      val[sg.dataset.seg] = b.dataset.v; sg.querySelectorAll("button").forEach(y => y.classList.toggle("on", y === b));
      if (sg.dataset.seg === "kind" && n) { const t = $(`#evPF [data-seg="trays_only"] [data-v="${b.dataset.v === "frozen"}"]`); if (t) t.click(); }
    }));
    F.name.onchange = () => {
      const p = (EV.posList || []).find(y => pname(y) === F.name.value);
      if (!p) return;
      F.plu.value = p.plu; if (p.pos && p.pos.price > 0 && p.pos.weighable) F.price_kg.value = (p.pos.price / 100).toFixed(1);
      const st = p.store || {}; if (/קפוא/.test(st.storage || "")) $(`#evPF [data-seg="kind"] [data-v="frozen"]`).click();
    };
    F.onsubmit = async e => {
      e.preventDefault();
      const row = {tenant_id: STORE.tenant_id, name: F.name.value.trim(), grp: F.grp.value.trim() || "אחר", kind: val.kind, trays_only: val.trays_only === "true",
        serve: val.serve, unit_g: num(F.unit_g.value), per_tray: Math.round(num(F.per_tray.value)), cuttable: F.cuttable.checked,
        price_kg: F.price_kg.value === "" ? null : num(F.price_kg.value), plu: F.plu.value.trim() || null, order_unit: F.order_unit.value, active: F.active.checked};
      const err = !row.name ? "חסר שם" : !(row.unit_g > 0) ? "משקל מנה חייב להיות יותר מ-0" : row.trays_only && !(row.per_tray > 0) ? "במכירה במגשים שלמים – כמה יחידות במגש?" : "";
      if (err) { $("#evPfE").textContent = err; return; }
      const q = n ? sb.from("event_products").insert(Object.assign(row, {sort: x.sort})) : sb.from("event_products").update(row).eq("id", x.id);
      const {error} = await q;
      if (error) { $("#evPfE").textContent = /duplicate|unique/.test(error.message) ? "כבר יש מוצר בשם הזה" : "לא נשמר: " + error.message; return; }
      closeSheet(); toast("נשמר"); EV.loadedAt = 0; done();
    };
    const del = $("#evPfDel");
    if (del) del.onclick = async () => {
      if (!confirm(`למחוק את "${x.name}" מהמחשבון? (אפשר גם רק להסתיר)`)) return;
      const {error} = await sb.from("event_products").delete().eq("id", x.id);
      if (error) { $("#evPfE").textContent = "לא נמחק: " + error.message; return; }
      closeSheet(); toast("נמחק"); EV.loadedAt = 0; done();
    };
  }

  registerModule({key: "events", title: "מחשבון לאירוע", desc: "כמויות בשר לאירוע ומיקס גריל: סועדים, מוצרים, הזמנה ללקוח ושליחה למלקט בוואטסאפ.",
    view: async arg => {
      const a = String(arg || "");
      if (a === "orders") return ordersView();
      if (a === "products") return productsView();
      if (/^[0-9a-f-]{36}$/i.test(a)) return calcView(a);
      return calcView();
    }});
})();
