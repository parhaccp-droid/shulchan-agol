/* שולחן עגול – מודול ייצור ותחנות (key: production).
   תוכנית היום, אצוות פתוחות (צפוי מול בפועל), מסך תחנה לעובד בכפתורים גדולים עם סריקה, פירוק, הספק עובדים.
   בלי רשת ממשיכים לעבוד: כל פעולה נכנסת לתור במכשיר (localStorage) ונשלחת ל-production_sync כשהחיבור חוזר.
   לכל פעולה מזהה מהמכשיר – שליחה כפולה נקלטת פעם אחת. מה שצריך את השרת (קרטון שכבר נסרק) נבדק בסנכרון.
   החישובים (PC) טהורים ונבדקים ב-node: cloud/tests/recipes_production_calc.test.js. */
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

/* =============================== המסכים =============================== */
if (typeof registerModule === "function") (function () {
  const LS = k => `sa_prod_${k}_${STORE.id}`;
  const lsGet = (k, d) => { try { const v = localStorage.getItem(LS(k)); return v ? JSON.parse(v) : d; } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(LS(k), JSON.stringify(v)); } catch { /* מצב פרטי – עובדים בלי שמירה */ } };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)));
  const mgr = () => ROLE === "owner" || ROLE === "manager";
  const kg = v => v == null ? "—" : `${qn(v)} ק"ג`;
  const WASTE = {fat: "שומן", bone: "עצמות", other: "פחת אחר"};
  let PRODS = null, flushing = false;

  async function prods() { if (!PRODS) { const all = await loadProducts().catch(() => []); PRODS = Object.fromEntries(all.map(p => [String(p.plu), pname(p)])); } return PRODS; }
  const pn = plu => (PRODS && PRODS[String(plu)]) || "";

  /* ---------- תור וסנכרון ---------- */
  const queue = () => lsGet("q", []);
  const failed = () => lsGet("failed", []);
  async function act(action) {
    lsSet("q", PC.qAdd(queue(), Object.assign({employee_id: lsGet("emp", null)}, action), uuid));
    netBadge();
    await flush();
  }
  async function flush() {
    if (flushing) return;
    const q = queue();
    if (!q.length) return netBadge();
    if (!navigator.onLine) return netBadge();
    flushing = true;
    try {
      const {data, error} = await sb.rpc("production_sync", {p_store: STORE.id, p_actions: q});
      if (error) throw error;
      const r = PC.qApply(queue(), data);              // מה שנוסף לתור בזמן השליחה – נשאר
      lsSet("q", r.queue);
      if (r.failed.length) { lsSet("failed", failed().concat(r.failed)); toast(`${r.failed.length} פעולות לא נקלטו – ראו "לא נקלט"`); }
      r.done.filter(d => d.result && d.result.status === "duplicate").forEach(() => toast("הקרטון הזה כבר נסרק לייצור – נרשם והמנהל קיבל התראה"));
      r.done.filter(d => d.result && d.result.status === "pending").forEach(() => toast("הקרטון לא נמצא בקבלת סחורה – נרשם כממתין לזיהוי"));
    } catch (e) {
      /* אין רשת / השרת לא ענה – הכול נשאר בתור */
    } finally { flushing = false; netBadge(); }
  }
  window.addEventListener("online", () => flush().then(() => refresh()));
  setInterval(() => { if (queue().length) flush(); }, 20000);
  function netBadge() {
    const el = document.getElementById("pd-net"); if (!el) return;
    const n = queue().length, f = failed().length;
    el.className = "pd-net " + (!navigator.onLine ? "bad" : n ? "wait" : "ok");
    el.innerHTML = `${!navigator.onLine ? "אין רשת – הפעולות נשמרות בטלפון" : n ? `${n} פעולות ממתינות לשליחה` : "מסונכרן"}${f ? ` · <a href="#production:failed">${f} לא נקלטו</a>` : ""}`;
  }
  let refresh = () => {};

  /* צילום מצב אחרון מהשרת – כדי שמסך התחנה ייפתח גם בלי רשת */
  async function stationData(station) {
    const key = "view_" + (station || "all");
    try {
      const {data, error} = await sb.rpc("production_station_view", {p_store: STORE.id, p_station: station || null});
      if (error) throw error;
      lsSet(key, {at: new Date().toISOString(), data});
      return {data, at: null};
    } catch (e) {
      const c = lsGet(key, null);
      if (!c) throw new Error("אין רשת ואין נתונים שמורים במכשיר. מתחברים פעם אחת לרשת כדי לטעון.");
      return c;
    }
  }

  const head = (t, back) => `<div class="pd">${back ? `<p><a class="link" href="${back}">← חזרה</a></p>` : ""}<h2>${t}</h2><p id="pd-net" class="pd-net"></p>`;

  /* ---------- בית: תוכנית היום ואצוות פתוחות ---------- */
  async function today(dayArg) {
    await prods();
    const day = dayArg || new Date().toLocaleDateString("sv-SE");
    const v = $("#v");
    v.innerHTML = head("ייצור") + `<div class="empty">טוען…</div></div>`;
    const [{data: plan, error}, view, {data: fams}] = await Promise.all([
      sb.from("production_plan").select("*").eq("store_id", STORE.id).eq("day", day).neq("status", "cancelled").order("pos"),
      stationData(null).catch(e => ({data: [], err: e.message})),
      mgr() ? sb.from("recipes").select("family_id,name,plu,tray_net_kg").eq("tenant_id", STORE.tenant_id).eq("status", "approved").order("name") : {data: []}]);
    if (error && !plan) throw error;
    const open = PC.overlay(view.data || [], queue());
    const cubes = lsGet("stations", null);
    v.innerHTML = head("ייצור") + `
      <div class="cubes pd-cubes">
        <a class="cube" href="#production:station"><b>התחנה שלי</b><span>${cubes && cubes.name ? esc(cubes.name) : "בחירת תחנה"}</span></a>
        ${mgr() ? `<a class="cube" href="#production:stats"><b>הספק ותפוקה</b><span>לפי עובד ותחנה</span></a>` : ""}
      </div>
      ${view.at ? `<p class="mob-note">מוצג מהמכשיר (עודכן ${when(view.at)}).</p>` : ""}
      <div class="pd-day"><h3>תוכנית ל־<span class="num">${esc(day.split("-").reverse().join("/"))}</span></h3>
        <input type="date" id="pday" value="${esc(day)}" aria-label="יום"></div>
      <div class="list">${(plan || []).map(p => planRow(p, open, fams || [])).join("") || `<div class="empty">אין תוכנית ליום הזה</div>`}</div>
      ${mgr() ? `<button class="btn mob-big" id="addp">הוספה לתוכנית</button>` : ""}
      <h3>אצוות פתוחות</h3>
      <div class="pd-batches">${open.map(batchCard).join("") || `<div class="empty">אין אצוות פתוחות</div>`}</div>
      ${mgr() ? `<button class="btn mob-big" id="openb">פתיחת אצווה בלי תוכנית</button>` : ""}
      ${mgr() ? `<p class="pd-links"><a class="link" href="#production:yields">תפוקות תקניות לפירוק</a> · <a class="link" href="#production:closed">אצוות שנסגרו</a></p>` : ""}</div>`;
    netBadge();
    $("#pday").onchange = e => { location.hash = "#production:day=" + e.target.value; };
    $$("[data-start]").forEach(b => b.onclick = () => startFromPlan((plan || []).find(p => p.id === b.dataset.start), fams || []));
    const ap = $("#addp"); if (ap) ap.onclick = () => planEdit(day, fams || []);
    const ob = $("#openb"); if (ob) ob.onclick = () => startFromPlan(null, fams || []);
    $$("[data-pedit]").forEach(b => b.onclick = () => planEdit(day, fams || [], (plan || []).find(p => p.id === b.dataset.pedit)));
    refresh = () => today(dayArg);
  }
  function planRow(p, open, fams) {
    const f = fams.find(x => x.family_id === p.recipe_family_id);
    const name = f ? f.name : p.kind === "breakdown" ? "פירוק" : pn(p.plu);
    const started = open.filter(b => b.plan_id === p.id).length;
    const trays = f && f.tray_net_kg ? Math.ceil(p.planned_kg / f.tray_net_kg) : null;
    return `<div class="row pd-plan ${p.status}"><span><b>${esc(name)}</b>${p.variant_plu ? ` <span class="tag">${esc(pn(p.variant_plu) || p.variant_plu)}</span>` : ""}<br>
      <span class="mut num">${kg(p.planned_kg)}${p.batches > 1 ? ` · ${p.batches} מנות` : ""}${trays ? ` · ${trays} מגשים` : ""}</span>${p.notes ? `<br><span class="mut">${esc(p.notes)}</span>` : ""}</span>
      <span class="pd-pa">${p.status === "done" ? `<span class="pill">הסתיים</span>` : `<button class="btn amber" data-start="${p.id}">${started ? "מנה נוספת" : "התחלה"}</button>`}
      ${mgr() ? `<button class="link" data-pedit="${p.id}">עריכה</button>` : ""}</span></div>`;
  }
  function batchCard(b) {
    const s = PC.summary(b.inputs || [], b.outputs || []);
    const nx = PC.nextStep(b.steps);
    const expKg = (b.expected || []).filter(e => e.plu != null).reduce((a, e) => a + (+e.kg || 0), 0);
    const pct = expKg ? Math.min(100, Math.round(s.out_kg / expKg * 100)) : 0;
    return `<a class="pd-card ${b.pending ? "pending" : ""}" href="#production:b=${esc(b.id)}">
      <span class="pd-no num">${esc(b.batch_no)}</span><b>${esc(b.name || pn(b.plu))}</b>
      <span class="mut">${nx ? "בתחנה: " + esc(nx.name) : b.kind === "breakdown" ? "פירוק" : "באריזה"}</span>
      <span class="pd-meter" aria-label="יצא מתוך הצפוי"><i style="width:${pct}%"></i></span>
      <span class="num mut">נכנס ${qn(s.in_kg)} · יצא ${qn(s.out_kg)} מתוך ${qn(expKg)} צפוי</span></a>`;
  }

  async function planEdit(day, fams, p) {
    const {data: yields} = await sb.from("breakdown_yields").select("raw_material_id,name").eq("tenant_id", STORE.tenant_id);
    const rms = [...new Map((yields || []).map(y => [y.raw_material_id, y])).values()];
    p = p || {kind: "recipe", planned_kg: "", batches: 1};
    openSheet(`<h3>${p.id ? "עריכת שורה" : "הוספה לתוכנית"}</h3><form id="pf" class="rc-form">
      <div class="seg rc-seg"><label><input type="radio" name="kind" value="recipe" ${p.kind !== "breakdown" ? "checked" : ""}> מתכון</label><label><input type="radio" name="kind" value="breakdown" ${p.kind === "breakdown" ? "checked" : ""}> פירוק</label></div>
      <label class="pk-recipe">מוצר<select name="fam">${fams.map(f => `<option value="${f.family_id}" ${f.family_id === p.recipe_family_id ? "selected" : ""}>${esc(f.name)} (${esc(f.plu)})</option>`).join("")}</select></label>
      <label class="pk-recipe">וריאציה (קוד – ריק = ברירת מחדל)<input name="variant_plu" inputmode="numeric" value="${esc(p.variant_plu || "")}"></label>
      <label class="pk-break">חומר גלם לפירוק<select name="rm">${rms.map(r => `<option value="${r.raw_material_id}" ${r.raw_material_id === p.raw_material_id ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select></label>
      ${rms.length ? "" : `<p class="mut pk-break">אין עדיין תפוקות תקניות לפירוק – מגדירים ב"תפוקות תקניות לפירוק".</p>`}
      <label>ק"ג<input name="planned_kg" inputmode="decimal" required value="${esc(p.planned_kg)}"></label>
      <label>מספר מנות<input name="batches" inputmode="numeric" value="${esc(p.batches)}"></label>
      <label>הערות<input name="notes" value="${esc(p.notes || "")}"></label>
      <button class="btn primary mob-big">שמירה</button>${p.id ? `<button type="button" class="btn danger" id="pdel">ביטול השורה</button>` : ""}<p class="tag-err" id="pe"></p></form>`);
    const sync = () => { const br = $("#pf").kind.value === "breakdown"; $$(".pk-recipe").forEach(e => e.hidden = br); $$(".pk-break").forEach(e => e.hidden = !br); };
    $$("#pf [name=kind]").forEach(r => r.onchange = sync); sync();
    $("#pf").onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const fam = fams.find(x => x.family_id === f.fam);
      const row = {tenant_id: STORE.tenant_id, store_id: STORE.id, day, kind: f.kind, planned_kg: +String(f.planned_kg).replace(",", "."),
        batches: +f.batches || 1, notes: f.notes || null, updated_by: null,
        recipe_family_id: f.kind === "recipe" ? f.fam : null, plu: f.kind === "recipe" && fam ? fam.plu : null,
        variant_plu: f.kind === "recipe" && f.variant_plu ? +f.variant_plu : null, raw_material_id: f.kind === "breakdown" ? f.rm : null};
      delete row.updated_by;
      const q = p.id ? sb.from("production_plan").update(row).eq("id", p.id) : sb.from("production_plan").insert(Object.assign(row, {pos: Date.now() % 1e6}));
      const {error} = await q;
      if (error) { $("#pe").textContent = error.message; return; }
      closeSheet(); refresh();
    };
    const d = $("#pdel"); if (d) d.onclick = async () => { await sb.from("production_plan").update({status: "cancelled"}).eq("id", p.id); closeSheet(); refresh(); };
  }

  /* פתיחת מנה – גם בלי רשת: המספר יגיע מהשרת בסנכרון */
  async function startFromPlan(p, fams) {
    const per = p ? Math.round(p.planned_kg / (p.batches || 1) * 1000) / 1000 : "";
    openSheet(`<h3>פתיחת מנה</h3><form id="sf2" class="rc-form">
      ${p ? `<p><b>${esc((fams.find(f => f.family_id === p.recipe_family_id) || {}).name || "פירוק")}</b></p>` :
        `<label>מוצר<select name="fam">${fams.map(f => `<option value="${f.family_id}">${esc(f.name)}</option>`).join("")}</select></label>`}
      <label>ק"ג למנה הזו<input name="kg" inputmode="decimal" value="${per}" required></label>
      <button class="btn amber mob-big">פתיחה</button></form>`);
    $("#sf2").onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const cb = uuid(), fam = p ? null : fams.find(x => x.family_id === f.fam);
      closeSheet();
      await act({type: "open_batch", client_batch: cb, plan_id: p ? p.id : undefined, kind: p ? p.kind : "recipe",
        recipe_family_id: p ? p.recipe_family_id : f.fam, raw_material_id: p ? p.raw_material_id : undefined,
        plu: p ? p.plu : fam && fam.plu, name: fam ? fam.name : "", planned_kg: +String(f.kg).replace(",", ".")});
      location.hash = "#production:b=" + cb;
    };
  }

  /* ---------- בחירת תחנה ועובד (מכשיר משותף) ---------- */
  async function chooseStation() {
    const {data: st, error} = await sb.from("stations").select("*").eq("tenant_id", STORE.tenant_id).eq("active", true).order("default_pos");
    let list = st;
    if (error || !st) list = lsGet("stations_cat", []); else lsSet("stations_cat", st);
    $("#v").innerHTML = head("איזו תחנה?", "#production") + `
      <div class="pd-grid">${(list || []).map(s => `<button class="cube pd-st" data-k="${esc(s.key)}"><b>${esc(s.name)}</b></button>`).join("") || `<div class="empty">אין תחנות מוגדרות. מנהל מגדיר במסך מתכונים ← תחנות.</div>`}
      <button class="cube pd-st" data-k=""><b>כל האצוות</b><span>מסך אצווה מלא</span></button></div></div>`;
    netBadge();
    $$(".pd-st").forEach(b => b.onclick = () => {
      const s = (list || []).find(x => x.key === b.dataset.k);
      lsSet("stations", s ? {key: s.key, name: s.name, scan_input: s.scan_input, weigh_output: s.weigh_output, uses_ingredients: s.uses_ingredients, records: s.records} : {key: "", name: "כל האצוות"});
      location.hash = "#production:st=" + (b.dataset.k || "all");
    });
  }

  /* ---------- מסך התחנה לעובד: האצווה הבאה, כפתורים גדולים ---------- */
  async function station(key) {
    await prods();
    const st = lsGet("stations", {key, name: key});
    const k = key === "all" ? null : key;
    const v = $("#v");
    v.innerHTML = head(esc(st.name || "תחנה"), "#production:station") + `<div class="empty">טוען…</div></div>`;
    const view = await stationData(k);
    const list = PC.overlay(view.data || [], queue()).filter(b => !b.closing && (!k || (PC.nextStep(b.steps) || {}).station_key === k || b.pending));
    v.innerHTML = head(esc(st.name || "תחנה"), "#production:station") + `
      ${view.at ? `<p class="mob-note">אין רשת – מוצג מהמכשיר (${when(view.at)}). מה שתעשו יישלח כשהרשת תחזור.</p>` : ""}
      <div class="pd-batches">${list.map(b => {
        const nx = PC.nextStep(b.steps);
        return `<a class="pd-card big ${b.pending ? "pending" : ""}" href="#production:b=${esc(b.id)}">
          <span class="pd-no num">${esc(b.batch_no)}</span><b>${esc(b.name || pn(b.plu))}</b>
          <span class="num">${kg(b.planned_kg)}</span><span class="mut">${nx ? esc(nx.name) + (nx.status === "claimed" ? (nx.mine ? " · שלך" : " · תפוס") : "") : ""}</span></a>`;
      }).join("") || `<div class="empty">אין עבודה בתחנה הזו כרגע</div>`}</div>
      <button class="btn mob-big" id="rf">רענון</button></div>`;
    netBadge();
    $("#rf").onclick = () => station(key);
    refresh = () => station(key);
  }

  /* ---------- אצווה ---------- */
  async function batch(id) {
    await prods();
    const v = $("#v");
    const st = lsGet("stations", {key: ""});
    v.innerHTML = head("אצווה", "#production" + (st.key ? ":st=" + st.key : "")) + `<div class="empty">טוען…</div></div>`;
    /* עובד: מהתחנה שלו (השרת מחזיר רק את הרכיבים של התחנה); אם האצווה לא שם – מהרשימה הכללית */
    const pick = vw => PC.overlay(vw.data || [], queue()).find(x => x.id === id || x.client_id === id);
    let view = await stationData(st.key && st.key !== "all" ? st.key : null);
    let b = pick(view);
    if (!b && st.key && st.key !== "all") { view = await stationData(null); b = pick(view); }
    if (!b) { v.innerHTML = head("אצווה", "#production") + `<p class="mut">האצווה לא פתוחה (נסגרה, או עוד לא הגיעה למכשיר הזה).</p></div>`; return; }
    const ref = b.client_id || b.id;
    const s = PC.summary(b.inputs, b.outputs);
    const cmp = PC.compare(b.expected, b.outputs, b.planned_kg, s.in_kg);
    const nx = PC.nextStep(b.steps);
    const here = !st.key || (nx && nx.station_key === st.key);
    const lines = (b.lines || []);
    v.innerHTML = head(`<span class="num">${esc(b.batch_no)}</span> ${esc(b.name || pn(b.plu))}`, "#production" + (st.key ? ":st=" + st.key : "")) + `
      ${b.pending ? `<p class="mob-note">נפתחה בלי רשת – המספר יגיע בסנכרון.</p>` : ""}
      <div class="pd-steps">${(b.steps || []).map(x => `<span class="pd-step ${x.status} ${nx && x.pos === nx.pos ? "now" : ""}">${esc(x.name)}${x.status === "skipped" ? " (דילוג)" : ""}</span>`).join("")}</div>

      ${nx ? `<div class="pd-now"><b>${esc(nx.name)}</b>
        ${nx.instructions ? `<p>${esc(nx.instructions)}</p>` : ""}
        ${nx.params && Object.keys(nx.params).length ? `<dl class="facts">${Object.entries(nx.params).map(([k2, x]) => `<dt>${esc(k2)}</dt><dd class="num">${esc(x)}</dd>`).join("")}</dl>` : ""}
        ${b.mix_minutes && /mix|ערבול|עירבול/.test(nx.station_key + nx.name) ? `<p>זמן ערבול: <b class="num">${qn(b.mix_minutes)} דק'</b></p>` : ""}
        ${lines.length ? `<table class="pd-lines"><tbody>${lines.filter(l => !st.key || st.key === "all" || l.station_key === nx.station_key || (l.ground_with_meat && nx.station_key === st.key)).map(l =>
          `<tr><td>${esc(l.name)}${l.ground_with_meat ? ` <span class="tag">נטחן עם הבשר</span>` : ""}</td><td class="num">${qn(l.kg)} ק"ג</td></tr>`).join("")}</tbody></table>` : ""}
        ${(nx.checklist || []).length ? `<div class="pd-check">${nx.checklist.map((c, i) => `<label class="rc-chk"><input type="checkbox" data-ck="${i}"> ${esc(c)}</label>`).join("")}</div>` : ""}
        ${(st.records || []).map(r => `<label>${esc(r.label || r.key)}${r.unit ? ` (${esc(r.unit)})` : ""}<input class="num pd-rec" data-rk="${esc(r.key)}" inputmode="decimal"></label>`).join("")}
        ${here ? `<div class="pd-two">${nx.status !== "claimed" ? `<button class="btn mob-big" id="claim">אני על זה</button>` : ""}<button class="btn amber mob-big" id="done">סיימתי – ${esc(nx.name)}</button></div>`
          : `<p class="mut">האצווה עכשיו בתחנה "${esc(nx.name)}".</p>`}
      </div>` : ""}

      <h3>מה נכנס</h3>
      <div class="pd-scan"><input id="scan" placeholder="סריקת קרטון / ברקוד" autocomplete="off" inputmode="numeric" aria-label="סריקה">
        ${"BarcodeDetector" in window ? `<button class="btn" id="cam">מצלמה</button>` : ""}</div>
      <div class="pd-two"><input id="inkg" class="num" placeholder="ק&quot;ג" inputmode="decimal" aria-label="משקל שנכנס"><button class="btn amber mob-big" id="addin">הוספה</button></div>
      <div class="list">${(b.inputs || []).map(i => `<div class="row"><span class="num">${kg(i.kg)}</span><span class="mut">${esc(i.carton_barcode || i.lot || "")}</span>
        <span class="pill ${i.status === "duplicate" ? "st-bad" : i.pending || i.status === "pending" ? "st-draft" : ""}">${i.status === "duplicate" ? "נסרק כבר" : i.pending ? "ממתין לשליחה" : i.status === "pending" ? "ממתין לזיהוי" : "נקלט"}</span>
        <button class="link" data-rm="${esc(i.client_id || i.id)}">ביטול</button></div>`).join("") || `<p class="mut">עוד לא נסרק כלום</p>`}</div>

      <h3>מה יצא – צפוי מול בפועל</h3>
      <table class="pd-cmp"><thead><tr><th></th><th>צפוי</th><th>בפועל</th><th>%</th></tr></thead><tbody>
        ${cmp.map(c => `<tr class="${c.pct != null && c.pct < 95 ? "low" : ""}"><td>${esc(c.name || (c.plu != null ? pn(c.plu) || c.plu : WASTE[c.waste_kind]))}</td>
          <td class="num">${qn(c.expected)}</td><td class="num">${qn(c.actual)}</td><td class="num">${c.pct == null ? "—" : c.pct + "%"}</td></tr>`).join("")}
      </tbody></table>
      <div class="pd-out">
        <select id="outk" aria-label="מה יצא">${outOptions(b, cmp)}</select>
        <input id="outkg" class="num" placeholder="ק&quot;ג" inputmode="decimal" aria-label="משקל">
        <input id="outu" class="num" placeholder="יח'" inputmode="numeric" aria-label="יחידות">
        <button class="btn amber mob-big" id="addout">שקילה</button></div>
      <div class="list">${(b.outputs || []).map(o => `<div class="row"><span>${esc(o.plu != null ? pn(o.plu) || o.plu : WASTE[o.waste_kind])}</span><span class="num">${kg(o.kg)}${o.units ? ` · ${o.units} יח'` : ""}</span>
        <span class="mut">${o.pending ? "ממתין לשליחה" : ""}</span><button class="link" data-rm="${esc(o.client_id || o.id)}">ביטול</button></div>`).join("")}</div>

      <div class="kpis"><div class="kpi"><span class="k">נכנס</span><b>${qn(s.in_kg)}</b></div><div class="kpi"><span class="k">יצא</span><b>${qn(s.out_kg)}</b></div>
        <div class="kpi"><span class="k">פחת</span><b>${qn(s.waste_kg)}</b><span class="s">חסר ${qn(s.missing_kg)}</span></div>
        <div class="kpi ${s.yield_pct != null && b.expected_yield_pct && s.yield_pct < b.expected_yield_pct - 5 ? "warn" : ""}"><span class="k">תפוקה</span><b>${s.yield_pct == null ? "—" : s.yield_pct + "%"}</b></div></div>
      <button class="btn mob-big" id="close">סגירת האצווה</button>
      ${mgr() && !b.pending ? `<button class="btn danger" id="cancel">ביטול האצווה</button>` : ""}</div>`;
    netBadge();
    refresh = () => batch(id);

    const scan = $("#scan");
    if (scan && !nx) scan.focus();
    const addIn = async () => {
      const k2 = +String($("#inkg").value).replace(",", ".");
      if (!k2) { toast("חסר משקל"); $("#inkg").focus(); return; }
      await act({type: "add_input", batch: ref, carton_barcode: scan.value.trim() || undefined, kg: k2});
      batch(id);
    };
    scan.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); $("#inkg").focus(); } };
    $("#inkg").onkeydown = e => { if (e.key === "Enter") addIn(); };
    $("#addin").onclick = addIn;
    const cam = $("#cam"); if (cam) cam.onclick = () => camScan(code => { scan.value = code; $("#inkg").focus(); });
    $("#addout").onclick = async () => {
      const k2 = +String($("#outkg").value).replace(",", ".");
      if (!k2) { toast("חסר משקל"); return; }
      const sel = $("#outk").value;
      await act(Object.assign({type: "add_output", batch: ref, kg: k2, units: +$("#outu").value || undefined},
        sel.startsWith("w:") ? {waste_kind: sel.slice(2)} : {plu: +sel.slice(2)}));
      batch(id);
    };
    $$("[data-rm]").forEach(x => x.onclick = async () => {
      const qd = queue(), local = qd.find(a => a.id === x.dataset.rm);
      if (local) lsSet("q", qd.filter(a => a.id !== x.dataset.rm));      // עוד לא נשלח – פשוט מוציאים מהתור
      else await act({type: "remove", target: x.dataset.rm});
      batch(id);
    });
    const cl = $("#claim"); if (cl) cl.onclick = async () => { await act({type: "step", batch: ref, pos: nx.pos, action: "claim"}); batch(id); };
    const dn = $("#done"); if (dn) dn.onclick = async () => {
      const data = {};
      $$(".pd-rec").forEach(i => { if (i.value !== "") data[i.dataset.rk] = +i.value.replace(",", "."); });
      const ck = $$("[data-ck]");
      if (ck.length) data.checklist = ck.map(c => ({item: nx.checklist[+c.dataset.ck], ok: c.checked}));
      if (ck.some(c => !c.checked) && !confirm("לא כל הצ'קליסט מסומן. לסיים בכל זאת?")) return;
      await act({type: "step", batch: ref, pos: nx.pos, action: "done", data});
      toast("נרשם"); batch(id);
    };
    $("#close").onclick = async () => {
      if (!(b.outputs || []).length && !confirm("לא נשקל כלום שיצא. לסגור בכל זאת?")) return;
      const notes = prompt("הערה לסגירה (לא חובה)", "") ;
      if (notes === null) return;
      await act({type: "close", batch: ref, notes});
      toast("האצווה נסגרה"); location.hash = "#production" + (st.key ? ":st=" + st.key : "");
    };
    const cn = $("#cancel"); if (cn) cn.onclick = async () => {
      const r = prompt("למה מבטלים?"); if (!r) return;
      await act({type: "cancel_batch", batch: ref, reason: r}); location.hash = "#production";
    };
  }
  function outOptions(b, cmp) {
    const o = cmp.filter(c => c.plu != null).map(c => `<option value="p:${c.plu}">${esc(c.name || pn(c.plu) || c.plu)}</option>`);
    if (b.variant_plu && !cmp.some(c => c.plu === b.variant_plu)) o.push(`<option value="p:${b.variant_plu}">${esc(pn(b.variant_plu) || b.variant_plu)}</option>`);
    Object.entries(WASTE).forEach(([k2, n]) => o.push(`<option value="w:${k2}">${n}</option>`));
    return o.join("");
  }

  /* מצלמה – BarcodeDetector (כרום באנדרואיד). אחרת: סורק חיצוני / הקלדה בשדה */
  async function camScan(done) {
    let stream;
    openSheet(`<div class="cam"><video id="pv" playsinline muted></video><div class="cam-frame"></div><div class="cam-hint">מכוונים לברקוד</div></div><button class="btn mob-big" id="cx">סגירה</button>`);
    const stop = () => { if (stream) stream.getTracks().forEach(t => t.stop()); closeSheet(); };
    $("#cx").onclick = stop;
    try {
      stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: "environment"}});
      const vid = $("#pv"); vid.srcObject = stream; await vid.play();
      const det = new BarcodeDetector();
      const tick = async () => {
        if (!stream.active || !$("#pv")) return;
        const codes = await det.detect(vid).catch(() => []);
        if (codes.length) { stop(); done(codes[0].rawValue); return; }
        requestAnimationFrame(tick);
      };
      tick();
    } catch (e) { stop(); toast("אין גישה למצלמה – אפשר לסרוק בסורק או להקליד"); }
  }

  /* ---------- לא נקלט ---------- */
  function failedScreen() {
    const f = failed();
    $("#v").innerHTML = head("פעולות שלא נקלטו", "#production") + `
      <p class="mut">פעולות שנשלחו מהטלפון והשרת דחה. אפשר לנסות שוב (אחרי תיקון) או לוותר.</p>
      <div class="list">${f.map((a, i) => `<div class="row"><span><b>${esc(typeLabel(a.type))}</b> <span class="num mut">${when(a.at)}</span><br><span class="tag-err">${esc(a.error)}</span></span>
        <span><button class="btn" data-re="${i}">שוב</button> <button class="link" data-x="${i}">ויתור</button></span></div>`).join("") || `<div class="empty">הכול נקלט</div>`}</div></div>`;
    netBadge();
    $$("[data-re]").forEach(b => b.onclick = async () => { const all = failed(); const a = all.splice(+b.dataset.re, 1)[0]; lsSet("failed", all);
      delete a.error; lsSet("q", queue().concat([a])); await flush(); failedScreen(); });
    $$("[data-x]").forEach(b => b.onclick = () => { const all = failed(); all.splice(+b.dataset.x, 1); lsSet("failed", all); failedScreen(); });
  }
  const typeLabel = t => ({open_batch: "פתיחת אצווה", add_input: "סריקה", add_output: "שקילה", remove: "ביטול", step: "תחנה", close: "סגירה", cancel_batch: "ביטול אצווה"}[t] || t);

  /* ---------- אצוות שנסגרו ---------- */
  async function closed() {
    await prods();
    const {data, error} = await sb.from("batches").select("id,batch_no,kind,plu,planned_kg,in_kg,out_kg,waste_kg,missing_kg,yield_pct,expected_yield_pct,closed_at,status")
      .eq("store_id", STORE.id).in("status", ["closed", "cancelled"]).order("closed_at", {ascending: false}).limit(60);
    if (error) throw error;
    $("#v").innerHTML = head("אצוות שנסגרו", "#production") + `<div class="list">${(data || []).map(b => `<button class="row" data-cb="${b.id}"><span><span class="num">${esc(b.batch_no)}</span> ${esc(pn(b.plu) || (b.kind === "breakdown" ? "פירוק" : ""))}<br>
      <span class="mut num">${when(b.closed_at)} · נכנס ${qn(b.in_kg)} · יצא ${qn(b.out_kg)}</span></span>
      <span class="num ${b.yield_pct != null && b.expected_yield_pct != null && b.yield_pct < b.expected_yield_pct - 5 ? "down" : ""}">${b.status === "cancelled" ? "בוטלה" : (b.yield_pct ?? "—") + "%"}${b.expected_yield_pct ? ` <span class="mut">/ ${b.expected_yield_pct}%</span>` : ""}</span></button>`).join("") || `<div class="empty">אין</div>`}</div></div>`;
    netBadge();
    $$("[data-cb]").forEach(x => x.onclick = () => closedDetail((data || []).find(b => b.id === x.dataset.cb)));
  }
  async function closedDetail(b) {
    const {data: outs} = await sb.from("batch_outputs").select("plu,waste_kind,kg,units,status").eq("batch_id", b.id);
    let costs = "";
    if (ROLE === "owner" && b.kind === "breakdown") {
      const {data: c, error} = await sb.rpc("breakdown_costs", {p_batch: b.id});
      if (!error && c) costs = `<h3>עלות לק"ג לכל נתח (לפי שווי מכירה)</h3><table class="pd-cmp"><tbody>${(c.parts || []).map(p => `<tr><td>${esc(pn(p.plu) || p.plu)}</td><td class="num">${qn(p.kg)} ק"ג</td><td class="num">${p.cost_per_kg == null ? "—" : "₪" + p.cost_per_kg}</td></tr>`).join("")}</tbody></table>
        <p class="mut">עלות הכניסה ${c.input_cost == null ? "—" : "₪" + c.input_cost}${c.complete ? "" : " (חסר מחיר מתעודה לחלק מהסריקות)"}</p>`;
    }
    openSheet(`<h3><span class="num">${esc(b.batch_no)}</span></h3>
      <table class="pd-cmp"><tbody>${(outs || []).filter(o => o.status !== "removed").map(o => `<tr><td>${esc(o.plu != null ? pn(o.plu) || o.plu : WASTE[o.waste_kind])}</td><td class="num">${qn(o.kg)} ק"ג</td></tr>`).join("")}</tbody></table>
      <p class="num">נכנס ${qn(b.in_kg)} · יצא ${qn(b.out_kg)} · פחת ${qn(b.waste_kg)} · חסר ${qn(b.missing_kg)}</p>${costs}
      <button class="btn mob-big" onclick="closeSheet()">סגירה</button>`);
  }

  /* ---------- הספק עובדים ---------- */
  async function stats() {
    if (!mgr()) { $("#v").innerHTML = head("הספק ותפוקה", "#production") + `<p class="mut">למנהל ולבעלים.</p></div>`; return; }
    const to = new Date().toLocaleDateString("sv-SE"), from = new Date(Date.now() - 6 * 864e5).toLocaleDateString("sv-SE");
    const [{data, error}, {data: mem}] = await Promise.all([
      sb.rpc("production_worker_stats", {p_store: STORE.id, p_from: from, p_to: to}),
      sb.from("memberships").select("user_id,display_name").eq("tenant_id", STORE.tenant_id)]);
    if (error) throw error;
    const who = id => ((mem || []).find(m => m.user_id === id) || {}).display_name || (id ? "עובד " + String(id).slice(0, 4) : "—");
    $("#v").innerHTML = head("הספק ותפוקה – 7 ימים", "#production") + `
      <p class="mut">שקוף לעובדים: כל אחד רואה את הנתונים שלו. איך מודדים בדיוק – עוד ייקבע.</p>
      <h3>אצוות לפי עובד</h3><table class="pd-cmp"><thead><tr><th>עובד</th><th>אצוות</th><th>נכנס</th><th>תפוקה</th><th>צפי</th><th>ק"ג/שעה</th></tr></thead><tbody>
      ${(data.batches || []).map(w => `<tr><td>${esc(who(w.who))}${w.kind === "breakdown" ? " <span class='tag'>פירוק</span>" : ""}</td><td class="num">${w.batches}</td><td class="num">${qn(w.in_kg)}</td>
        <td class="num ${w.yield_pct != null && w.expected_yield_pct != null && w.yield_pct < w.expected_yield_pct - 5 ? "down" : ""}">${w.yield_pct ?? "—"}%</td><td class="num">${w.expected_yield_pct ?? "—"}%</td><td class="num">${w.kg_per_hour ?? "—"}</td></tr>`).join("") || `<tr><td colspan="6" class="mut">אין עדיין</td></tr>`}</tbody></table>
      <h3>זמן בתחנה</h3><table class="pd-cmp"><thead><tr><th>עובד</th><th>תחנה</th><th>פעמים</th><th>דקות בממוצע</th></tr></thead><tbody>
      ${(data.stations || []).map(s => `<tr><td>${esc(who(s.who))}</td><td>${esc(s.station_key)}</td><td class="num">${s.steps}</td><td class="num">${s.avg_minutes ?? "—"}</td></tr>`).join("") || `<tr><td colspan="4" class="mut">אין עדיין</td></tr>`}</tbody></table></div>`;
    netBadge();
  }

  /* ---------- תפוקות תקניות לפירוק ---------- */
  async function yieldsScreen() {
    await prods();
    const {data, error} = await sb.from("breakdown_yields").select("*").eq("tenant_id", STORE.tenant_id).order("pos");
    if (error) throw error;
    const groups = {};
    (data || []).forEach(y => { (groups[y.raw_material_id] = groups[y.raw_material_id] || []).push(y); });
    $("#v").innerHTML = head("תפוקות תקניות לפירוק", "#production") + `
      <p class="mut">לכל חומר גלם (רבע, פלסטון): מה יוצא ממנו ובאיזה אחוז. ממנו הצפי באצוות פירוק ומדידת הניצולת.</p>
      ${Object.entries(groups).map(([rm, ys]) => { const tot = ys.reduce((a, y) => a + (+y.std_pct || 0), 0);
        return `<div class="what"><b class="num">${esc(rm.slice(0, 8))}</b> <span class="mut">סה"כ ${qn(tot)}%</span>${Math.abs(tot - 100) > 0.5 ? ` <span class="tag warn">לא 100%</span>` : ""}
        <table class="pd-cmp"><tbody>${ys.map(y => `<tr><td>${esc(y.name)}</td><td>${y.plu != null ? `<span class="num">${y.plu}</span>` : WASTE[y.waste_kind]}</td><td class="num">${qn(y.std_pct)}%</td>
        <td><button class="link" data-yd="${y.id}">הסרה</button></td></tr>`).join("")}</tbody></table></div>`; }).join("") || `<div class="empty">אין עדיין</div>`}
      <form id="yf" class="rc-form"><h3>שורה חדשה</h3>
        <label>מזהה חומר הגלם (מקבלת סחורה)<input name="rm" required dir="ltr" list="rml"></label><datalist id="rml">${Object.keys(groups).map(k => `<option value="${k}">`).join("")}</datalist>
        <label>שם החלק<input name="name" required></label>
        <label>קוד מוצר (ריק = פחת)<input name="plu" inputmode="numeric"></label>
        <label>סוג פחת<select name="waste"><option value="">—</option>${Object.entries(WASTE).map(([k2, n]) => `<option value="${k2}">${n}</option>`).join("")}</select></label>
        <label>אחוז תקני<input name="pct" inputmode="decimal" required></label>
        <button class="btn primary">הוספה</button><p class="tag-err" id="ye"></p></form></div>`;
    netBadge();
    $$("[data-yd]").forEach(b => b.onclick = async () => { await sb.from("breakdown_yields").delete().eq("id", b.dataset.yd); yieldsScreen(); });
    $("#yf").onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const {error: er} = await sb.from("breakdown_yields").insert({tenant_id: STORE.tenant_id, raw_material_id: f.rm.trim(), name: f.name,
        plu: f.plu ? +f.plu : null, waste_kind: f.plu ? null : (f.waste || "other"), std_pct: +String(f.pct).replace(",", "."), pos: (data || []).length + 1});
      if (er) { $("#ye").textContent = er.message; return; }
      yieldsScreen();
    };
  }

  registerModule({key: "production", title: "ייצור ותחנות",
    desc: "תוכנית היום, אצווה עם סריקות – צפוי מול בפועל, מסך תחנה לעובד, פירוק, עבודה גם בלי רשת.",
    view: async arg => {
      flush();
      arg = arg || "";
      if (arg.startsWith("day=")) return today(arg.slice(4));
      if (arg === "station") return chooseStation();
      if (arg.startsWith("st=")) return station(arg.slice(3));
      if (arg.startsWith("b=")) return batch(arg.slice(2));
      if (arg === "failed") return failedScreen();
      if (arg === "stats") return stats();
      if (arg === "closed") return closed();
      if (arg === "yields") return yieldsScreen();
      return today();
    }});
})();
