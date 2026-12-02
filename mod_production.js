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

  /* ---------- נתונים עם זיכרון (מוצג מיד, מתעדכן ברקע) ---------- */
  async function cached(key, fn, args, draw) {
    const c = lsGet("c_" + key, null);
    if (c) draw(c, true);
    try { const d = await rpc(fn, args); lsSet("c_" + key, d); draw(d, false); return d; }
    catch (e) { if (!c) throw e; toast("אין חיבור – מוצג מהטלפון"); return c; }
  }
  async function me() { if (!ME) ME = await rpc("prod_me", {p_store: STORE.id}).catch(() => lsGet("me", null)); if (ME) lsSet("me", ME); return ME || {}; }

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
    $("#v").innerHTML = head(esc(ST_NAME[st]), "#production:td") + `<div class="pl-busy"><b>העמדה תפוסה</b>
      <p>${esc(r.by || "עובד אחר")} עובד/ת עכשיו ב${esc(ST_SHORT[st])}.</p><p class="mut">אם לא תהיה פעולה 3 דקות – העמדה תשתחרר.</p>
      <button class="btn mob-big" id="pl-retry">לנסות שוב</button>
      ${r.can_force ? `<button class="btn ghost mob-big" id="pl-force">לשחרר ולהיכנס (מנהל)</button>` : ""}</div></div>`;
    $("#pl-retry").onclick = () => station(st);
    const f = $("#pl-force"); if (f) f.onclick = async () => { await rpc("prod_station_lock", {p_store: STORE.id, p_station: st, p_op: "force"}); lockSt = st; station(st); };
  }

  /* =============================== תפריט "ייצור" (pfScreen) =============================== */
  async function menu() {
    const m = await me();
    const soon = (t) => `<button class="pl-row soon" data-soon="1"><span>${t} <span class="mut">(בקרוב)</span></span><span class="pl-arr">‹</span></button>`;
    const link = (t, h) => `<a class="pl-row" href="${h}"><span>${t}</span><span class="pl-arr">‹</span></a>`;
    const items = [];
    items.push(soon("הוצאת בשר לייצור"));
    if (m.spices || m.grind || m.mix || m.pack || m.plan || m.run) items.push(link("טחונים", "#production:td"));
    items.push(soon("תבלון"), soon("פריסה ואריזה מחדש"), soon("עיבודים"));
    if ((m.plan || m.boss) && typeof MODULES !== "undefined" && MODULES.safety) items.push(link("דוחות עקיבות לחתימה", "#safety"));
    if (m.run || m.plan) items.push(soon("פירוק רבעי עגל"));
    const mgr = [];
    if (m.plan) mgr.push(link("תכנון ייצור", "#production:pm"));
    if (m.recipes && typeof MODULES !== "undefined" && MODULES.recipes) mgr.push(link("מתכונים", "#recipes"));
    $("#v").innerHTML = head("ייצור", false) + `<div class="pl-list">${items.join("")}</div>
      ${mgr.length ? `<h3>ניהול ייצור</h3><div class="pl-list">${mgr.join("")}</div>` : ""}</div>`;
    qDraw();
    $$("[data-soon]").forEach(b => b.onclick = () => toast("ניגע בזה בהמשך"));
  }

  /* תת־תפריט "טחונים" (tdScreen) */
  async function td() {
    const m = await me();
    const link = (t, h) => `<a class="pl-row" href="${h}"><span>${t}</span><span class="pl-arr">‹</span></a>`;
    const it = [];
    if (m.spices) it.push(link("תחנת תבלינים", "#production:sp"));
    if (m.grind) it.push(link("עמדת טחינה/חיתוך", "#production:st=grind"));
    if (m.mix) it.push(link("עמדת עירבול", "#production:st=mix"));
    if (m.pack) it.push(link("עמדת עיצוב ואריזה", "#production:st=pack"));
    if (m.plan) it.push(link("כל השלבים במסך אחד (למנהל)", "#production:plan"));
    $("#v").innerHTML = head("טחונים") + `<div class="pl-list">${it.join("") || `<div class="empty">אין לך הרשאה לאף עמדה</div>`}</div></div>`;
    qDraw();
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
    $("#v").innerHTML = head("ייצור לפי תוכנית", "#production:td") + `<div class="empty">טוען את התוכנית…</div></div>`;
    await cached("day_" + d, "prod_day", {p_store: STORE.id, p_date: d}, (r) => {
      $("#v").innerHTML = head("ייצור לפי תוכנית", "#production:td") + daysBar(r.days, d, x => `#production:plan=${x}`) +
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
    if (!m[st]) { $("#v").innerHTML = head(esc(ST_NAME[st]), "#production:td") + `<p class="mut">אין לך הרשאה לעמדה הזו.</p></div>`; return; }
    const lk = await lock(st);
    if (!lk.ok) return busyScreen(st, lk);
    const d = date || ME.today;
    $("#v").innerHTML = head(esc(ST_NAME[st]), "#production:td") + `<div class="empty">טוען…</div></div>`;
    await cached("day_" + d, "prod_day", {p_store: STORE.id, p_date: d}, (r) => {
      const items = r.items.filter(it => st !== "mix" || it.info.has_spices);     // בעירבול – רק מוצרים עם תבלינים
      const pend = lsGet("pend", {});
      $("#v").innerHTML = head(esc(ST_NAME[st]), "#production:td") + `<span id="stmark" data-st="${st}"></span>` + daysBar(r.days, d, x => `#production:st=${st},${x}`) +
        (items.length ? items.map(it => {
          const trays = it.info.tray_net_kg && st !== "pack" && !/תערובת|טחון|נקניק|מרגז|צ'וריסוס/.test(it.product) && (it.info.pack || []).some(x => /סקין/.test(x))
            ? Math.ceil(it.info.batch_kg / it.info.tray_net_kg) : 0;
          return `<div class="pl-item"><h3>${it.order}. ${esc(it.product)}</h3>
            <p class="mut"><span class="num">${it.batches}</span> מנות × <span class="num">${qn(it.info.batch_kg)}</span> ק"ג${it.notes ? `<br>הערה: ${esc(it.notes)}` : ""}</p>
            ${trays ? `<p class="pl-skin">🧺 להכין מראש: <b class="num">${trays}</b> מגשי סקין (<span class="num">${Math.ceil(trays / 4)}</span> פלסטונים) – לכל מנה</p>` : ""}
            <div class="pl-bts">${it.list.map(l => {
              const p = pend[`${it.id},${l.n}`] || {};
              const s = PC.stState(st, Object.assign({}, l, p), it.info.has_spices);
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
    if (st && !ME[st]) { toast("אין לך הרשאה לעמדה הזו"); location.hash = "#production:td"; return; }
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
    else if (l.batch_id) b = {id: l.batch_id, client_id: l.client_id, checks: l.checks || {}, temp: l.temp, temp2: l.temp2, info: l.snap || it.info, status: l.status === "הסתיימה" ? "closed" : "open"};
    if (!b) {
      const client = uuid();
      try { b = await rpc("prod_batch_start", {p_store: STORE.id, p_plan: planId, p_n: n, p_client: client, p_station: st || null}); }
      catch (e) {
        if (!/Failed to fetch|NetworkError/i.test(e.message)) { $("#v").innerHTML = head("מנה", st ? `#production:st=${st}` : "#production:plan") + `<p class="tag-err">${esc(e.message)}</p></div>`; return; }
        // בלי רשת – הטלפון פותח את המנה בעצמו ושולח ברקע (כמו optSnap באפליקציה)
        b = {id: null, client_id: client, checks: {}, temp: null, temp2: null, info: it.info, status: "open"};
        bg("prod_batch_start", {p_store: STORE.id, p_plan: planId, p_n: n, p_client: client, p_station: st || null}, `התחלת מנה – ${it.product} ${n}`);
      }
      lsSet("open_" + planId + "_" + n, {at: Date.now(), b});
    }
    BT = {plan: planId, n, st, it, ref: b.client_id || b.id, checks: Object.assign({}, b.checks), temp: b.temp, temp2: b.temp2, info: b.info || it.info, status: b.status, draft: {}};
    guard(true);
    renderBatch();
  }
  function localStorageDays() { const o = {}; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(`sa_pl_c_day_`) && k.endsWith(STORE.id)) o[k] = JSON.parse(localStorage.getItem(k)).items; } } catch {} return o; }

  function row(key, name, sub, q) {
    const on = !!BT.checks[key];
    return `<button class="bt-row ${on ? "on" : ""}" data-k="${esc(key)}"><span class="bt-box">${on ? "✓" : ""}</span><span class="bt-n"><b>${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>${q != null ? `<span class="bt-q num">${esc(q)}</span>` : ""}</button>`;
  }
  function renderBatch() {
    const {it, n, st, info} = BT, S = PC.sections(info), show = s => !st || st === s;
    const sp = info.spec;
    const tray = info.tray_net_kg && (info.pack || []).some(x => /סקין/.test(x)) && !/תערובת|טחון|נקניק|מרגז|צ'וריסוס/.test(info.name || "") ? Math.ceil(info.batch_kg / info.tray_net_kg) : 0;
    const temp = BT.temp, hasMeat = S.grind.length > 0;
    let h = `<div id="pl-batch">`;
    if (tray && st !== "pack") h += `<p class="pl-skin">🧺 להכין מראש: <b class="num">${tray}</b> מגשי סקין (<span class="num">${Math.ceil(tray / 4)}</span> פלסטונים) – למנה ${n}</p>`;
    if (sp) h += `<p class="pl-spec">לקוח: ${esc(specText(sp))}</p>`;
    h += `<div class="bt-pct"><span>משקל המנה <b class="num">${qn(info.batch_kg)} ק"ג</b></span><span>אחוז המנה <b class="num">${qn(info.pct_of_full)}%</b></span></div>`;
    if (show("grind")) {
      h += `<div class="bt-sec"><h3>${st ? "" : "1. "}טמפרטורת הבשר לפני טחינה</h3>${temp != null ? `<span class="tag ok">נרשם ${qn(temp)}°</span>` : ""}
        <div class="bt-temp"><input id="bttemp" inputmode="decimal" placeholder="°C" value="${temp ?? ""}"><button class="btn" id="pm1">+/−</button><button class="btn amber" id="tsave">שמירה</button></div></div>`;
      h += `<div class="bt-sec"><h3>${st ? "" : "2. "}${S.cut ? "טחינה / חיתוך" : "טחינה"} – מנה ${n}</h3><span class="bt-tot num">${qn(S.groundKg)} ק"ג</span>
        ${S.grind.map(p => row("w:" + p.id, p.name, p.cut ? "בשר – לחיתוך במכונת השווארמה (לא לטחון)" : p.kind === "meat" ? (/שומן/.test(p.name) ? "שומן" : "בשר") : "ירק – נטחן עם הבשר", kg(p.kg))).join("") || `<p class="mut">אין רכיבים לטחינה במוצר הזה</p>`}</div>`;
    }
    if (show("mix") && (info.has_spices || !st)) {
      const secs = info.mix_seconds;
      h += `<div class="bt-sec"><h3>${st ? "" : "3. "}ערבול</h3><span class="bt-tot">${esc(info.mix_machine || "מכונה לא הוגדרה")}</span>
        ${row("m:meat", "תערובת טחונה לתוך המערבל", "", kg(S.groundKg))}
        ${S.mixVeg.map(p => row("w:" + p.id, p.name, "ירק", kg(p.kg))).join("")}
        ${row("m:start", "הפעלת המערבל", secs ? `מפעיל טיימר של ${PC.mmss(secs)}` : "צריך להגדיר זמן ערבול", null)}
        <div class="bt-timer num" id="bttimer">${PC.mmss(BT.left != null ? BT.left : secs)}</div>
        ${!secs ? `<div class="bt-mach"><p>אין זמן ערבול למוצר הזה. באיזו מכונה עובדים וכמה זמן לערבל?</p>
          <select id="mach"><option value="">מכונה…</option>${(ME.machines || []).map(m => `<option data-s="${m.secs || ""}" ${BT.draft.machine === m.name ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select>
          <input id="msecs" inputmode="numeric" placeholder="שניות" value="${esc(BT.draft.secs || "")}">
          <button class="btn amber" id="msave">${ME.plan ? "שמירה למוצר" : "להשתמש עכשיו"}</button></div>` : ""}
        ${info.has_spices ? row("m:spice", `שפיכת שקית התבלינים – מנה ${n}`, (it.list.find(x => x.n === n) || {}).bag === "מוכנה" ? `השקית הוכנה ✓ ${(it.list.find(x => x.n === n) || {}).bag_by || ""}` : "מתחנת התבלינים", kg(info.spice_kg)) : ""}
        ${S.liquids.map(p => row("w:" + p.id, p.name, "נוזל – אחרי שהתבלינים קצת התערבבו", kg(p.kg))).join("")}
        ${S.others.map(p => row("w:" + p.id, p.name, "אחר", kg(p.kg))).join("")}</div>`;
    }
    if (show("pack")) {
      const req = [info.unit_g ? `משקל יחידה: ${qn(info.unit_g)} גרם${info.tolerance_g ? ` (±${qn(info.tolerance_g)})` : ""}` : "", info.diameter_mm ? `קוטר: ${qn(info.diameter_mm)} מ"מ` : "",
        info.units ? `יחידות במגש: ${info.units}` : "", info.unit_g && info.units ? `משקל מגש: ${qn(info.unit_g * info.units)} גרם` : "",
        (info.pack || []).length ? `אריזה: ${info.pack.join(", ")}` : "", info.former_note || ""].filter(Boolean);
      h += `<div class="bt-sec"><h3>${st ? "" : "4. "}מעצבת ואריזה</h3>${req.length ? `<ul class="bt-req">${req.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${S.shape.length ? `<p class="bt-sub">נכנס בשלב העיצוב:</p>${S.shape.map(p => row("w:" + p.id, p.name, "נכנס בעיצוב – לא מתערבל", kg(p.kg))).join("")}` : ""}
        ${S.casing.map((c, i) => row("w:cas" + i, c.name, "מעיים", qn(c.q))).join("")}
        ${row("f:check", "בדקתי משקל וקוטר מול הדרישה", "", null)}${row("f:pack", "מגש, כמות במגש ואריזה נכונים", "", null)}
        <div class="bt-fp"><b>פרמטרים במעצבת</b>${(info.former_params || []).length ? `<table class="bt-fpt">${info.former_params.map(x => `<tr><td>${esc(x.k)}</td><td class="num">${esc(x.v)}</td></tr>`).join("")}</table>` : `<p class="mut">עוד לא הוזנו פרמטרים למוצר הזה</p>`}
          ${info.former_photo ? `<img class="bt-fpimg" src="${esc(info.former_photo)}" alt="צילום הלוח">` : ""}
          ${ME.plan || ME.recipes ? `<button class="btn" id="fpedit">עדכון פרמטרים</button>` : ""}</div></div>`;
    }
    const notes = [sp ? `לקוח: ${specText(sp)}` : "", it.notes || "", info.instructions || ""].filter(Boolean);
    if (notes.length) h += `<div class="bt-sec"><h3>הערות והוראות</h3>${notes.map(x => `<p>${esc(x)}</p>`).join("")}</div>`;
    const needT2 = hasMeat && BT.temp2 == null && st !== "mix";
    if (needT2) h += `<div class="bt-sec" id="t2card"><h3>טמפרטורה אחרי טחינה</h3><div class="bt-temp"><input id="bttemp2" inputmode="decimal" placeholder="°C"><button class="btn" id="pm2">+/−</button></div></div>`;
    const fin = st === "grind" ? (info.has_spices ? "סיום טחינה – להעביר לעירבול" : "סיום טחינה – להעביר לעיצוב ואריזה")
      : st === "mix" ? "סיום עירבול – להעביר לעיצוב ואריזה" : "סיום המנה";
    h += BT.status === "closed" ? `<p class="ok-msg">המנה הסתיימה ✓</p>` : `<button class="btn amber mob-big pl-fin" id="btfin">${fin}</button>`;
    h += `</div>`;
    $("#v").innerHTML = head(`${esc(it.product)} – מנה ${n}${st ? ` · ${ST_SHORT[st]}` : ` מתוך ${it.batches}`}`, st ? `#production:st=${st}` : "#production:plan") + h + `</div>`;
    qDraw();
    bindBatch(S, needT2, hasMeat);
  }
  const pm = id => { const i = $(id); if (!i) return; const v = i.value.trim(); i.value = v.startsWith("-") ? v.slice(1) : "-" + v; };
  function bindBatch(S, needT2, hasMeat) {
    const {st, info} = BT;
    $$(".bt-row").forEach(b => b.onclick = () => {
      const k = b.dataset.k, off = !!BT.checks[k];
      if (off) delete BT.checks[k]; else BT.checks[k] = "✓";
      b.classList.toggle("on", !off); b.querySelector(".bt-box").textContent = off ? "" : "✓";
      bqPush(k, off); saveLocal();
      if (k === "m:start" && !off) startTimer();
    });
    const p1 = $("#pm1"); if (p1) p1.onclick = () => pm("#bttemp");
    const p2 = $("#pm2"); if (p2) p2.onclick = () => pm("#bttemp2");
    const ts = $("#tsave"); if (ts) ts.onclick = () => {
      const v = String($("#bttemp").value).replace(",", ".").trim();
      if (v === "" || isNaN(+v)) { toast("יש להזין טמפרטורה"); return; }
      BT.temp = +v; saveLocal();
      bg("prod_batch_step", {p_store: STORE.id, p_batch: BT.ref, p: {temp: +v}}, "טמפרטורה לפני טחינה");
      toast(ME.max_temp != null && +v > ME.max_temp ? `הטמפרטורה מעל ${ME.max_temp}° – נשלחה הודעה למנהל` : "הטמפרטורה נשמרה");
      renderBatch();
    };
    const mach = $("#mach"); if (mach) mach.onchange = () => { const o = mach.selectedOptions[0]; BT.draft.machine = mach.value; if (!$("#msecs").value && o && o.dataset.s) $("#msecs").value = o.dataset.s; };
    const ms = $("#msave"); if (ms) ms.onclick = () => {
      const secs = +$("#msecs").value; if (!secs) { toast("יש להזין זמן ערבול בשניות"); return; }
      BT.info = Object.assign({}, BT.info, {mix_seconds: secs, mix_machine: $("#mach").value || BT.info.mix_machine}); saveLocal();
      bg("prod_set_machine", {p_family: BT.it.family_id, p_machine: $("#mach").value, p_secs: secs}, "זמן ערבול למוצר");
      if (ME.plan) toast("נשמר למוצר"); renderBatch();
    };
    const fe = $("#fpedit"); if (fe) fe.onclick = formerSheet;
    const fin = $("#btfin"); if (fin) fin.onclick = () => finish(needT2, hasMeat);
  }
  function saveLocal() { lsSet("open_" + BT.plan + "_" + BT.n, {at: Date.now(), b: {id: null, client_id: BT.ref, checks: BT.checks, temp: BT.temp, temp2: BT.temp2, info: BT.info, status: BT.status}}); }
  function startTimer() {
    const secs = BT.info.mix_seconds; if (!secs) return;
    clearInterval(mixT); BT.left = secs; timerOn = true;
    const end = Date.now() + secs * 1000;
    mixT = setInterval(() => {
      BT.left = Math.max(0, Math.round((end - Date.now()) / 1000));
      const el = $("#bttimer"); if (el) el.textContent = PC.mmss(BT.left);
      if (BT.left <= 0) {
        clearInterval(mixT); timerOn = false; if (el) el.classList.add("done");
        beep(); if (navigator.vibrate) navigator.vibrate([400, 200, 400, 200, 400]); toast("לעצור את הערבול!");
      }
    }, 250);
  }
  function beep() {
    try { const a = new (window.AudioContext || window.webkitAudioContext)();
      for (let i = 0; i < 5; i++) { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; o.connect(g); g.connect(a.destination);
        g.gain.value = .3; o.start(a.currentTime + i * .5); o.stop(a.currentTime + i * .5 + .3); } } catch {}
  }
  function finish(needT2, hasMeat) {
    const {st, info} = BT;
    if ((!st || st === "grind") && hasMeat && BT.temp == null) { toast("חסרה טמפרטורה לפני טחינה"); return; }
    if (st === "mix" && !BT.checks["m:start"]) { toast('קודם צריך להפעיל את המערבל ולסמן "הפעלת המערבל"'); const r = document.querySelector('[data-k="m:start"]'); if (r) r.scrollIntoView({block: "center"}); return; }
    let t2 = null;
    if (needT2) {
      const v = String(($("#bttemp2") || {}).value || "").replace(",", ".").trim();
      if (v === "" || isNaN(+v) || +v < -30 || +v > 15) { $("#t2card").classList.add("err"); toast("חסרה טמפרטורה אחרי טחינה"); return; }
      t2 = +v;
    }
    const open = $$(".bt-row:not(.on)").length;
    if (open && !confirm(`יש ${open} סעיפים שלא סומנו. לסיים בכל זאת?`)) return;
    bqFlush();
    const p = {}; if (t2 != null) p.temp2 = t2;
    if (st) p.stage = st; else p.done = true;
    bg("prod_batch_step", {p_store: STORE.id, p_batch: BT.ref, p}, st ? `סיום ${ST_SHORT[st]}` : "סיום המנה");
    const pend = lsGet("pend", {}); const k = `${BT.plan},${BT.n}`; pend[k] = Object.assign(pend[k] || {}, st === "grind" ? {grind: true, mix: !info.has_spices} : st === "mix" ? {mix: true} : {status: "הסתיימה"}, st ? {[st]: true} : {});
    lsSet("pend", pend); localStorage.removeItem(LSK("open_" + BT.plan + "_" + BT.n));
    toast(st && st !== "pack" ? "נשמר – המנה עוברת לעמדה הבאה" : "המנה הסתיימה");
    guard(false); location.hash = st ? `#production:st=${st}` : "#production:plan";
  }
  function formerSheet() {
    const rows = (BT.info.former_params || []).map(x => ({k: x.k, v: x.v}));
    const draw = () => {
      openSheet(`<h3>פרמטרים במעצבת – ${esc(BT.info.name)}</h3><p class="mut">שם הפרמטר (כמו על הלוח) והערך</p>
        <div class="fp-rows">${rows.map((r, i) => `<div class="fp-r"><input data-i="${i}" data-f="k" placeholder="למשל cm³ (נפח מנה)" value="${esc(r.k)}"><input data-i="${i}" data-f="v" placeholder="ערך" value="${esc(r.v)}"></div>`).join("")}</div>
        <button class="btn" id="fpadd">+ עוד פרמטר</button><button class="btn amber mob-big" id="fpsave">שמירה</button><button class="btn ghost" onclick="closeSheet()">ביטול</button>`);
      $$(".fp-r input").forEach(i => i.oninput = () => { rows[+i.dataset.i][i.dataset.f] = i.value; });
      $("#fpadd").onclick = () => { rows.push({k: "", v: ""}); draw(); };
      $("#fpsave").onclick = async () => {
        const list = rows.filter(r => r.k.trim()).map(r => ({k: r.k.trim(), v: r.v.trim()}));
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
    if (!m.spices) { $("#v").innerHTML = head("תחנת תבלינים", "#production:td") + `<p class="mut">אין לך הרשאה לתחנת התבלינים.</p></div>`; return; }
    const d = date || ME.today;
    $("#v").innerHTML = head("תחנת תבלינים", "#production:td") + `<div class="empty">טוען…</div></div>`;
    await cached("sp_" + d, "prod_spice_day", {p_store: STORE.id, p_date: d}, r => {
      const bagsLocal = lsGet("bags", {});
      const left = r.items.reduce((a, it) => a + it.list.filter(l => (bagsLocal[`${it.id},${l.n}`] || l.status) !== "מוכנה").length, 0);
      $("#v").innerHTML = head("תחנת תבלינים", "#production:td") + `<p class="pl-sum">${left ? `נשארו <b class="num">${left}</b> שקיות להכין` : "כל השקיות מוכנות ✓"}</p>` +
        daysBar(r.days, d, x => `#production:sp=${x}`) +
        (r.items.length ? r.items.map(it => `<div class="pl-item"><h3>${it.order}. ${esc(it.product)}</h3>
          <p class="mut"><span class="num">${it.batches}</span> מנות × <span class="num">${qn(it.info.batch_kg)}</span> ק"ג · שקית: <span class="num">${qn(it.info.spice_kg)}</span> ק"ג${it.notes ? `<br>הערה: ${esc(it.notes)}` : ""}</p>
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
    SP = {plan: planId, n, d, it, checks: Object.assign({}, l.checks), status: (lsGet("bags", {})[`${planId},${n}`]) || l.status};
    const draw = () => {
      const ready = SP.status === "מוכנה", info = it.info;
      $("#v").innerHTML = head(`${esc(it.product)} – שקית ${n} מתוך ${it.batches}`, `#production:sp=${d}`) +
        `<div class="bt-pct"><span>משקל המנה <b class="num">${qn(info.batch_kg)} ק"ג</b></span><span>אחוז המנה <b class="num">${qn(info.pct_of_full)}%</b></span></div>
        <div class="bt-sec"><h3>שקילת תבלינים – מנה של ${qn(info.batch_kg)} ק"ג</h3>${ready ? `<span class="tag ok">מוכנה ✓</span>` : ""}
        ${(info.spices || []).map(s => { const k = "s:" + s.id, on = !!SP.checks[k];
          return `<button class="bt-row ${on ? "on" : ""}" data-k="${esc(k)}"><span class="bt-box">${on ? "✓" : ""}</span><span class="bt-n"><b>${esc(s.name)}</b></span><span class="bt-q num">${kg(s.kg)}</span></button>`; }).join("")}
        <p class="bt-total">סה"כ בשקית <b class="num">${kg(info.spice_kg)}</b></p></div>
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
        const miss = (info.spices || []).filter(s => !SP.checks["s:" + s.id]).length;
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
  }

  /* =============================== תכנון ייצור (pmScreen) =============================== */
  let PM = null;
  async function pmScreen(date) {
    const m = await me();
    if (!m.plan) { $("#v").innerHTML = head("תכנון ייצור") + `<p class="mut">רק מי שיש לו הרשאת תכנון.</p></div>`; return; }
    if (PM && PM.dirty && PM.date !== date && !confirm("יש שינויים בתוכנית שלא נשמרו. לצאת בלי לשמור?")) { location.hash = "#production:pm=" + PM.date; return; }
    const d = date || addDays(ME.today, 1);
    $("#v").innerHTML = head("תכנון ייצור") + `<div class="empty">טוען…</div></div>`;
    const r = await rpc("prod_plan_get", {p_store: STORE.id, p_date: d});
    PM = {date: d, rows: r.rows.map(x => Object.assign({}, x)), products: r.products, month: r.month, dirty: false, cal: d.slice(0, 7)};
    pmRender();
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
      const locked = r.started > 0;
      return `<tr><td><input class="num pm-o" data-i="${i}" data-f="order" value="${r.order ?? ""}"></td>
        <td class="pm-prod"><input list="pm-dl" data-i="${i}" data-f="product" value="${esc(p ? p.name : r.product || "")}" ${locked ? `disabled title="כבר התחילו לייצר"` : ""}>
          ${!p && r.product ? `<small class="tag-err">מוצר לא מוכר</small>` : ""}
          ${p && p.specs.length ? `<select data-i="${i}" data-f="spec_id" ${locked ? "disabled" : ""}><option value="">ברירת מחדל (כמו היום)</option>${p.specs.map(s => `<option value="${s.id}" ${s.id === r.spec_id ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select>` : ""}</td>
        <td class="num">${p ? p.version : ""}</td><td class="num mut">${c ? qn(c.tot) : ""}</td><td class="num mut">${p ? qn(p.full_kg) : ""}</td>
        <td><input class="num pm-n" data-i="${i}" data-f="batches" inputmode="numeric" value="${r.batches ?? ""}"></td>
        <td><input class="num pm-n" data-i="${i}" data-f="pct" inputmode="decimal" placeholder="100" value="${r.pct && +r.pct !== 100 ? r.pct : ""}"></td>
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
    $("#v").innerHTML = head("תכנון ייצור") + cal + `<h3>תוכנית ל${dayLong(PM.date)}</h3>${PM.dirty ? `<p class="mob-note">יש שינויים שלא נשמרו</p>` : ""}
      <datalist id="pm-dl">${PM.products.map(p => `<option value="${esc(p.name)}"></option>`).join("")}</datalist>
      <div class="pm-wrap"><table class="pm-t"><thead><tr><th>סדר העבודה</th><th>מוצר</th><th>גרסה</th><th>סה"כ כמות לייצר (ק"ג)</th><th>גודל מנה מלאה</th><th>מספר מנות</th><th>אחוז מהמנה</th><th>גודל מנה בפועל</th><th>הערות</th>
        ${cols.map(id => `<th class="k-${kinds[id]}">${esc(names[id])}</th>`).join("")}<th>תבלינים (סה"כ)</th><th></th></tr>
        <tr class="pm-sum"><td></td><td>סה"כ</td><td></td><td class="num">${qn(sumKg)}</td><td colspan="5"></td>${cols.map(id => `<td class="num">${qn(tot[id])}</td>`).join("")}<td class="num">${qn(sumSp)}</td><td></td></tr></thead>
        <tbody>${body || `<tr><td colspan="${11 + cols.length}" class="empty">אין מוצרים בתוכנית ליום הזה</td></tr>`}</tbody></table></div>
      <div class="pm-bar"><button class="btn" id="pmadd">+ הוספת מוצר</button><button class="btn" id="pmsort">מיון לפי סדר העבודה</button></div>
      <div class="pm-bar"><button class="btn amber mob-big" id="pmsave">שמירת התוכנית</button><button class="btn ghost" id="pmprint">הדפסת תוכנית</button></div>
      ${PM.rows.some(r => r.id) ? `<div class="pm-bar"><button class="btn" id="pmmove">העברת היום לתאריך אחר</button><button class="btn danger" id="pmdelday">מחיקת יום הייצור</button></div><div id="pmpanel"></div>` : ""}</div>`;
    qDraw(); pmBind();
  }
  function pmBind() {
    $$(".pm-t [data-f]").forEach(el => el.onchange = () => {
      const r = PM.rows[+el.dataset.i], f = el.dataset.f;
      if (f === "product") { const p = PM.products.find(x => x.name === el.value.trim()); r.product = el.value.trim(); r.family_id = p ? p.family_id : null; r.spec_id = null; }
      else if (f === "spec_id") r.spec_id = el.value || null;
      else if (f === "notes") r.notes = el.value;
      else r[f] = el.value === "" ? (f === "pct" ? 100 : null) : +String(el.value).replace(",", ".");
      PM.dirty = true; pmRender();
    });
    $$("[data-del]").forEach(b => b.onclick = () => {
      const r = PM.rows[+b.dataset.del];
      if (r.started && !confirm(`כבר התחילו לייצר ${r.started} מנות של ${r.product}. השורה תסומן "בוטל" אחרי השמירה. להמשיך?`)) return;
      PM.rows.splice(+b.dataset.del, 1); PM.dirty = true; pmRender();
    });
    $("#pmadd").onclick = () => { PM.rows.push({order: Math.max(0, ...PM.rows.map(r => +r.order || 0)) + 1, batches: 1, pct: 100}); PM.dirty = true; pmRender();
      const ins = $$('[data-f="product"]'); if (ins.length) ins[ins.length - 1].focus(); };
    $("#pmsort").onclick = () => { PM.rows.sort((a, b) => (+a.order || 999) - (+b.order || 999)); PM.rows.forEach((r, i) => { r.order = i + 1; }); PM.dirty = true; pmRender(); };
    $("#pmprev").onclick = () => { const [y, m] = PM.cal.split("-").map(Number); const d = new Date(y, m - 2, 1); PM.cal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; pmRender(); };
    $("#pmnext").onclick = () => { const [y, m] = PM.cal.split("-").map(Number); const d = new Date(y, m, 1); PM.cal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; pmRender(); };
    $("#pmsave").onclick = async () => {
      PM.rows = PM.rows.filter(r => r.family_id || (r.product || "").trim());     // שורה ריקה לגמרי – לא נשמרת
      const bad = PM.rows.find(r => !r.family_id); if (bad) { toast(`מוצר לא מוכר: ${bad.product || "(ריק)"}`); return; }
      const nob = PM.rows.find(r => !(+r.batches > 0)); if (nob) { toast(`חסר מספר מנות ל${nob.product || prodBy(nob.family_id).name}`); return; }
      const b = $("#pmsave"); b.disabled = true; b.textContent = "שומר…";
      try {
        await rpc("prod_plan_save", {p_store: STORE.id, p_date: PM.date, p_rows: PM.rows.map(r => ({id: r.id || null, order: r.order, family_id: r.family_id,
          batches: r.batches, pct: r.pct || 100, notes: r.notes || null, spec_id: r.spec_id || null, product: r.product}))});
        toast(`תוכנית הייצור ל-${PM.date.split("-").reverse().join("/")} נשמרה`); PM.dirty = false; pmScreen(PM.date);
      } catch (e) { b.disabled = false; b.textContent = "שמירת התוכנית"; toast(e.message); }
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
  function printHtml(title, head, rows, total) {
    const w = window.open("", "_blank"); if (!w) { toast("הדפדפן חסם חלון הדפסה"); return; }
    w.document.write(`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
      @page{size:landscape;margin:10mm}body{font:12px Arial,sans-serif;color:#111}h1{font-size:18px;margin:0 0 8px}table{border-collapse:collapse;width:100%}
      th,td{border:1px solid #999;padding:3px 5px;text-align:center}th{background:#eee}.k-meat{color:#c00000}.k-vegetable{color:#5f9e2f}.k-liquid{color:#5b7fc4}
      tr.tot td{font-weight:bold;background:#f6f6f6}td.l{text-align:right}.f{margin-top:8px;color:#555}</style></head><body>
      <h1>${esc(title)}</h1><table><thead>${head}</thead><tbody>${rows}${total}</tbody></table>
      <p class="f">הודפס ע"י ${esc(ME.name || "")} · ${new Date().toLocaleString("he-IL")}</p><script>window.print()<\/script></body></html>`);
    w.document.close();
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
    desc: "תוכנית ייצור, תחנת תבלינים, עמדות טחינה/עירבול/אריזה ומסך מנה – כמו באפליקציה של פר בקר.",
    view: async arg => {
      qFlush();
      arg = arg || "";
      const [k, v] = arg.split("=");
      if (!arg) return menu();
      if (k === "td") return td();
      if (k === "plan") return planScreen(v);
      if (k === "st") { const [s, d] = (v || "").split(","); return station(s, d); }
      if (k === "b") return batchScreen(v);
      if (k === "sp") return spices(v);
      if (k === "bag") return bag(v);
      if (k === "pm") return pmScreen(v);
      return menu();
    }});
})();

