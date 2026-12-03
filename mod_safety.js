/* שולחן עגול – מודול בטיחות מזון ועקיבות (key: safety).
   טפסים להיום לפי תפקיד, מילוי מהיר בטלפון, חתימת מנהל, היסטוריה ופספוסים, "למבקר" (הדפסה/PDF וקישור),
   עקיבות (מנה/קרטון → קדימה, אצווה → אחורה), והגדרת טפסים ותזמון.
   הטפסים עצמם הם נתונים (form_templates) – אין כאן שום טופס של לקוח מסוים.
   החלק העליון (SafetyLogic) טהור ונבדק ב-node: cloud/tests/safety_logic_test.js */
"use strict";
(function () {

/* ======================= לוגיקה טהורה ======================= */
const SafetyLogic = (() => {
  const h = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const DAYS = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
  const ROLES = {owner: "בעלים", manager: "מנהל", worker: "עובד"};
  const FREQ = {daily: "כל יום", weekly: "פעם בשבוע", on_demand: "לפי הצורך"};
  const STATE = {done: ["ok", "מולא"], open: ["wait", "למלא עכשיו"], later: ["", "מאוחר יותר"], missed: ["bad", "לא מולא בזמן"],
    started: ["wait", "התחיל ולא סיים"], unfinished: ["bad", "התחיל ולא סיים בזמן"]};
  const MOVES = {receive: "קבלה", issue: "הוצאה לייצור", wip_in: "נכנס לתהליך", wip_out: "יצא מתהליך", pack: "אריזה",
                 sale: "מכירה", freeze: "הקפאה", count: "ספירה", adjust: "תיקון"};

  const isEmpty = v => v == null || v === "" || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length);
  const isYes = v => v === "yes" || v === true || v === "true";
  const isNo = v => v === "no" || v === false || v === "false";

  /* זהה ל-private.safety_evaluate ב-0040 (השרת הוא הקובע; כאן – להראות לעובד לפני שליחה) */
  function evaluate(def, answers) {
    answers = answers || {};
    const missing = [], deviations = [];
    let txt = "";
    for (const f of (def && def.fields) || []) {
      const typ = f.type, lbl = f.label || f.id;
      if (typ === "section") { txt += `\n== ${lbl} ==\n`; continue; }
      const v = answers[f.id];
      const req = f.required == null ? (typ === "yesno" || typ === "number") : !!f.required;
      if (isEmpty(v) && req) missing.push(lbl);
      let shown;
      if (isEmpty(v)) shown = "—";
      else if (typ === "yesno") shown = isYes(v) ? "כן" : isNo(v) ? "לא" : String(v);
      else if (typ === "photos") shown = (Array.isArray(v) ? v.length : 0) + " תמונות";
      else shown = typeof v === "string" ? v : JSON.stringify(v);
      if (typ === "number" && f.unit && !isEmpty(v)) shown += " " + f.unit;
      if (answers[f.id + "_note"]) shown += " – " + answers[f.id + "_note"];
      const ph = answers[f.id + "_photos"];
      if (Array.isArray(ph) && ph.length) shown += ` (${ph.length} תמונות ליקוי)`;
      txt += `${lbl}: ${shown}\n`;
      if (typ === "yesno") {
        const bad = f.bad_answer === "yes" ? isYes(v) : isNo(v);
        if (bad) deviations.push({field: f.id, label: lbl, value: isYes(v) ? "כן" : "לא", why: "סומן ליקוי"});
      } else if (typ === "number" && !isEmpty(v)) {
        const n = Number(String(v).trim());
        if (String(v).trim() === "" || isNaN(n)) { missing.push(lbl + " (לא מספר)"); continue; }
        const unit = f.unit ? " " + f.unit : "";
        if (f.min != null && n < Number(f.min)) deviations.push({field: f.id, label: lbl, value: n, why: `מתחת לגבול ${f.min}${unit}`});
        else if (f.max != null && n > Number(f.max)) deviations.push({field: f.id, label: lbl, value: n, why: `מעל הגבול ${f.max}${unit}`});
      } else if (typ === "choice" && !isEmpty(v) && (f.bad_options || []).includes(String(v))) {
        deviations.push({field: f.id, label: lbl, value: String(v), why: "תשובה שמוגדרת כחריגה"});
      }
    }
    return {missing, deviations, text: txt.replace(/^\n+|\n+$/g, "")};
  }

  /* מצב טופס מתוזמן – זהה ל-public.safety_due. now = {date: "YYYY-MM-DD", time: "HH:MM"} בזמן המקומי של הלקוח */
  function dueState(day, now, from, until, done) {
    if (done) return "done";
    const t = s => String(s || "").slice(0, 5);
    if (day < now.date || (day === now.date && t(now.time) > t(until))) return "missed";
    if (day === now.date && t(now.time) < t(from)) return "later";
    return "open";
  }

  function daysLabel(days) {
    const d = [...new Set(days || [])].filter(x => x >= 0 && x <= 6).sort((a, b) => a - b);
    if (!d.length) return "אף יום";
    if (d.length === 7) return "כל יום";
    // רצף → "א׳–ו׳"
    const runs = [];
    for (const x of d) { const r = runs[runs.length - 1]; if (r && x === r[1] + 1) r[1] = x; else runs.push([x, x]); }
    return runs.map(([a, b]) => a === b ? DAYS[a] : b === a + 1 ? `${DAYS[a]}, ${DAYS[b]}` : `${DAYS[a]}–${DAYS[b]}`).join(", ");
  }

  /* כלל התוקף (אפיון 8ט): המוקדם מבין הכלל לבין התוקף של חומרי הגלם */
  function useUntil(ruleUntil, rawDates) {
    const raw = (rawDates || []).filter(Boolean).sort()[0] || null;
    const final = !raw ? (ruleUntil || null) : !ruleUntil ? raw : (raw < ruleUntil ? raw : ruleUntil);
    return {use_until: final, raw_expires_min: raw, shortened: !!raw && (!ruleUntil || raw < ruleUntil)};
  }

  /* קבוצות טפסים לפי group_order/sort_order */
  function groupTemplates(list) {
    const g = new Map();
    for (const t of [...(list || [])].sort((a, b) => (a.group_order - b.group_order) || (a.sort_order - b.sort_order) || String(a.short).localeCompare(String(b.short), "he"))) {
      if (!g.has(t.group_code)) g.set(t.group_code, {code: t.group_code, title: t.group_title, items: []});
      g.get(t.group_code).items.push(t);
    }
    return [...g.values()];
  }

  const photoPath = (tenant, store, isoDate, id, ext) => `${tenant}/${store}/${String(isoDate).slice(0, 7)}/${id}.${ext || "jpg"}`;
  const dmy = iso => { if (!iso) return "—"; const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso); };

  /* כל הנתיבים של תמונות בתשובות (photos + <id>_photos) */
  function photoPaths(answers) {
    const out = [];
    for (const v of Object.values(answers || {})) if (Array.isArray(v)) for (const p of v) if (typeof p === "string" && /\.(jpe?g|png|webp)$/i.test(p)) out.push(p);
    return out;
  }

  /* ---------- עקיבות: מהתוצאה של trace_lot / trace_back ל-HTML ---------- */
  function lineHtml(l) {
    if (!l) return "";
    if (l.type === "batch") return batchHtml(l, "back", 1);
    if (l.type === "unknown") return `<div class="sf-node unk"><span class="sf-k">מנה</span><b class="num">${h(l.lot)}</b><span class="mut">לא נמצאה בקבלת הסחורה</span></div>`;
    const r = l.receipt || {};
    const o = l.origin || {};
    const extra = ["country", "slaughterhouse", "kosher", "plant"].map(k => o[k]).filter(Boolean);
    return `<div class="sf-node rcv"><span class="sf-k">קבלה${l.supplier ? " · " + h(l.supplier) : ""}</span>
      <b>${h(l.raw_material || l.supplier_item || "חומר גלם")}</b>
      <span class="sf-meta">${l.lot ? `מנה <span class="num">${h(l.lot)}</span>` : ""}${l.carton ? ` · קרטון <span class="num">${h(l.carton)}</span>` : ""}${l.qty_kg != null ? ` · <span class="num">${h(l.qty_kg)}</span> ק"ג` : ""}</span>
      <span class="sf-meta">${l.expires_on ? `תוקף <span class="num">${dmy(l.expires_on)}</span>` : "בלי תוקף"}${r.doc_no ? ` · ${r.doc_type === "invoice" ? "חשבונית" : "תעודה"} <span class="num">${h(r.doc_no)}</span>` : ""}${r.received_at ? ` · התקבל <span class="num">${dmy(r.received_at)}</span>` : ""}</span>
      ${extra.length ? `<span class="sf-meta">${extra.map(h).join(" · ")}</span>` : ""}</div>`;
  }
  function batchHtml(b, dir, depth) {
    if (!b) return "";
    const ins = (b.inputs || []).map(i => `<li>${i.kg != null ? `<span class="num">${h(i.kg)}</span> ק"ג · ` : ""}${lineHtml(i.source)}</li>`).join("");
    const outs = (b.outputs || []).map(o => {
      const p = o.product || {};
      const kg = o.kg != null ? o.kg : o.actual_kg != null ? o.actual_kg : o.qty_kg;
      return `<li><b>${h(p.name || o.name || "מוצר")}</b> <span class="num mut">${h(p.plu || o.plu || "")}</span>${kg != null ? ` · <span class="num">${h(kg)}</span> ק"ג` : ""}</li>`;
    }).join("");
    const mv = (b.moves || []).map(m => `<li>${h(MOVES[m.kind] || m.kind || "תנועה")} · <span class="num">${h(m.qty != null ? m.qty : "")}</span> ${h(m.unit || "")} <span class="num mut">${h(dmy(m.at))}</span></li>`).join("");
    const used = (b.used_in || []).map(u => batchHtml(u, "fwd", depth + 1)).join("");
    return `<div class="sf-node bat" style="--d:${depth}"><span class="sf-k">אצווה${b.status === "closed" ? " · נסגרה" : b.status === "open" ? " · פתוחה" : ""}</span>
      <b class="num">${h(b.label || b.id)}</b>${b.at ? `<span class="sf-meta num">${h(dmy(b.at))}</span>` : ""}
      ${b.raw_expires_min ? `<span class="sf-meta">התוקף המוקדם של חומרי הגלם: <span class="num">${dmy(b.raw_expires_min)}</span></span>` : ""}
      ${ins ? `<div class="sf-sub"><span class="sf-k">מה נכנס</span><ul>${ins}</ul></div>` : (dir === "back" ? `<span class="mut">לא נסרקו חומרי גלם לאצווה</span>` : "")}
      ${outs ? `<div class="sf-sub"><span class="sf-k">מה יצא</span><ul>${outs}</ul></div>` : ""}
      ${mv ? `<div class="sf-sub"><span class="sf-k">אריזה, מלאי ומכירה</span><ul>${mv}</ul></div>` : ""}
      ${used ? `<div class="sf-sub"><span class="sf-k">שימש באצוות</span>${used}</div>` : ""}</div>`;
  }
  function traceHtml(res) {
    if (!res) return "";
    const av = res.available || {};
    const notes = [];
    if (!av.receiving) notes.push("מודול קבלת הסחורה עוד לא פעיל – אין מנות מהספקים.");
    if (!av.production) notes.push("מודול הייצור עוד לא פעיל – אין אצוות.");
    const lines = (res.lines || []).map(lineHtml).join("");
    const bats = (res.batches || []).map(b => batchHtml(b, res.direction === "back" ? "back" : "fwd", 0)).join("");
    const empty = !lines && !bats;
    return `${notes.length ? `<div class="mob-note">${notes.map(h).join("<br>")}</div>` : ""}
      ${empty ? `<div class="empty">לא נמצא "${h(res.query)}". בודקים מספר מנה, ברקוד קרטון או מספר אצווה.</div>` : ""}
      ${lines ? `<h3>${res.direction === "back" ? "מנה מהקבלה" : "מאיפה זה הגיע"}</h3><div class="sf-chain">${lines}</div>` : ""}
      ${bats ? `<h3>${res.direction === "back" ? "האצווה ומה נכנס אליה" : "לאן זה הלך"}</h3><div class="sf-chain">${bats}</div>` : ""}`;
  }

  /* טקסט טופס לתצוגה: קישורים ארוכים (תמונות מהאפליקציה הישנה) → "תמונה N" קצר, כדי שלא ימתחו את המסך */
  function textHtml(s) {
    let n = 0;
    return String(s == null ? "" : s).split(/(https?:\/\/[^\s"'<>\],]+)/g)
      .map((p, i) => i % 2 ? `<a href="${h(p)}" target="_blank" rel="noopener noreferrer">תמונה ${++n}</a>` : h(p)).join("");
  }
  /* למבקר: מהחדש לישן – לפי תאריך הטופס, ואז לפי שעת המילוי */
  const newestFirst = rows => [...(rows || [])].sort((a, b) =>
    String(b.for_date || b.date || "").localeCompare(String(a.for_date || a.date || "")) ||
    String(b.filled_at || "").localeCompare(String(a.filled_at || "")) || ((b.no || 0) - (a.no || 0)));

  return {textHtml, newestFirst, h, DAYS, ROLES, FREQ, STATE, MOVES, evaluate, dueState, daysLabel, useUntil, groupTemplates, photoPath, dmy, photoPaths, traceHtml, isYes, isNo};
})();

if (typeof module !== "undefined" && module.exports) { module.exports = SafetyLogic; return; }
if (typeof registerModule !== "function") return;

/* ======================= המסכים (דפדפן) ======================= */
const L = SafetyLogic, h = L.h;
const MGR = () => ["owner", "manager"].includes(ROLE);
const SF = {tpl: null};
const todayISO = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "x" + Date.now().toString(16) + Math.random().toString(16).slice(2));
const say = t => (typeof toast === "function" ? toast(t) : alert(t));
const errText = e => { const m = (e && (e.message || e.error_description || e.details)) || String(e); return /JWT|permission|denied|RLS|policy/i.test(m) ? "אין הרשאה לפעולה הזו" : m; };
const lsGet = k => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } };
const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* פרטי/חסום – בלי טיוטה */ } };
const stopCam = () => { if (typeof camStop === "function") camStop(); };
window.addEventListener("hashchange", stopCam);

/* ---------- טיוטות (אפי 03/12) ----------
   טופס שהתחילו ולא שלחו נשמר: במכשיר מיד (גם בלי רשת), ובענן אחרי 1.5 שנ' שקט – טבלת ui_drafts (0127),
   module 'safety', key = קוד הטופס, לפי העובד (במכשיר משותף – העובד שנכנס) → אפשר להמשיך מטלפון אחר.
   data = {answers, client_id, for_date, corrective}. צילומים – רק הנתיב בדלי (הקובץ כבר הועלה). */
const DR = {t: {}, uid: ""};
const drWho = () => { let k = null; try { k = sb.rest.headers["x-team-session"]; } catch (e) { /* אין */ } return k ? "k" + String(k).slice(0, 12) : "u" + DR.uid; };
const drKey = code => `sf-draft2:${STORE.id}:${drWho()}:${code}`;
async function drUid() { if (DR.uid) return; try { const r = await sb.auth.getSession(); DR.uid = (r.data.session && r.data.session.user.id) || ""; } catch (e) { /* */ } }
async function drPush(code) {
  const v = lsGet(drKey(code)); if (!v || v.synced) return;
  const {data, error} = await sb.rpc("ui_draft_save", {p_store: STORE.id, p_module: "safety", p_key: code, p_title: v.title || code, p_step: null, p_data: v.data});
  if (error) return;                                     // בלי רשת – נשאר במכשיר, נשלח כשתחזור
  const now = lsGet(drKey(code));
  if (now && now.local_at === v.local_at) { now.synced = true; now.updated_at = (data && data.updated_at) || now.updated_at; lsSet(drKey(code), now); }
}
function drSave(code, title, data) {
  const t = new Date().toISOString();
  lsSet(drKey(code), {code, title, data, updated_at: t, local_at: t, synced: false});
  clearTimeout(DR.t[code]); DR.t[code] = setTimeout(() => { delete DR.t[code]; drPush(code); }, 1500);
}
function drFlush() {
  Object.keys(DR.t).forEach(c => { clearTimeout(DR.t[c]); delete DR.t[c]; drPush(c); });
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i), pre = `sf-draft2:${STORE.id}:${drWho()}:`;
    if (k && k.startsWith(pre)) { const v = lsGet(k); if (v && !v.synced) drPush(v.code); } } } catch (e) { /* */ }
}
window.addEventListener("hashchange", drFlush);
window.addEventListener("online", drFlush);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") drFlush(); });
/* כל הטיוטות שלי (מהמכשיר ומהענן – החדשה מביניהן), החדשה ראשונה */
async function drList() {
  await drUid();
  const map = {}, pre = `sf-draft2:${STORE.id}:${drWho()}:`;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(pre)) { const v = lsGet(k); if (v && v.code) map[v.code] = v; } } } catch (e) { /* */ }
  try {
    const {data, error} = await sb.rpc("ui_draft_list", {p_store: STORE.id, p_module: "safety"});
    if (!error) (data || []).forEach(c => {
      const m = map[c.key];
      if (!m || (m.synced && String(c.updated_at) > String(m.updated_at))) {
        map[c.key] = {code: c.key, title: c.title, data: c.data || {}, updated_at: c.updated_at, local_at: c.updated_at, synced: true};
        lsSet(drKey(c.key), map[c.key]);
      }
    });
  } catch (e) { /* בלי רשת – רק מהמכשיר */ }
  return Object.values(map).filter(v => v.data && Object.keys((v.data || {}).answers || {}).length)
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
}
async function drDelete(code) {
  clearTimeout(DR.t[code]); delete DR.t[code];
  lsSet(drKey(code), null);
  try { await sb.rpc("ui_draft_delete", {p_store: STORE.id, p_module: "safety", p_key: code}); } catch (e) { /* השרת מוחק גם כשהטופס נשלח */ }
}
const drWhen = iso => {
  if (!iso) return "";
  const d = new Date(iso), p = x => String(x).padStart(2, "0"), hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const n = Math.round((day(new Date()) - day(d)) / 864e5);
  return n === 0 ? `היום ${hm}` : n === 1 ? `אתמול ${hm}` : `${p(d.getDate())}/${p(d.getMonth() + 1)} ${hm}`;
};
/* "יש טופס שלא הסתיים" → "continue" | "later" | "discard" (מחיקה רק אחרי אישור; סגירה ברקע = "later") */
function drAsk(d, name) {
  return new Promise(resolve => {
    let done = false;
    const sheet = document.getElementById("sheet");
    const mo = sheet && window.MutationObserver ? new MutationObserver(() => { if (sheet.hidden && !done) { done = true; mo.disconnect(); resolve("later"); } }) : null;
    const finish = v => { if (done) return; done = true; if (mo) mo.disconnect(); closeSheet(); resolve(v); };
    const other = d.data && d.data.for_date && d.data.for_date !== todayISO() ? ` · טופס של <span class="num">${L.dmy(d.data.for_date)}</span>` : "";
    const bind = () => document.querySelectorAll("#sheetIn [data-a]").forEach(b => b.onclick = () => {
      const a = b.dataset.a;
      if (a === "discard") return confirmDel();
      if (a === "back") return main();
      finish(a === "yes" ? "discard" : a);
    });
    const main = () => { openSheet(`<div class="sf-dr-sheet" role="dialog" aria-label="טופס שלא הסתיים">
        <h3>יש טופס שלא הסתיים</h3>
        <p><b>${h(name)}</b><br><span class="mut num">${h(drWhen(d.updated_at))}</span>${other}</p>
        <button type="button" class="btn amber mob-big" data-a="continue">המשך עכשיו</button>
        <button type="button" class="btn ghost mob-big" data-a="later">השאר להמשך</button>
        <button type="button" class="btn ghost mob-big sf-dr-del" data-a="discard">מחק והתחל חדש</button></div>`); bind(); };
    const confirmDel = () => { openSheet(`<div class="sf-dr-sheet" role="alertdialog" aria-label="מחיקת טיוטה">
        <h3>למחוק את הטיוטה?</h3><p>כל מה שמולא ב"${h(name)}" יימחק ואי אפשר להחזיר.</p>
        <button type="button" class="btn ghost mob-big sf-dr-del" data-a="yes">כן, למחוק ולהתחיל חדש</button>
        <button type="button" class="btn ghost mob-big" data-a="back">חזרה</button></div>`); bind(); };
    main();
    if (mo) mo.observe(sheet, {attributes: true, attributeFilter: ["hidden"]});
  });
}

async function templates(force) {
  if (SF.tpl && !force) return SF.tpl;
  const {data, error} = await sb.from("form_templates").select("*").eq("tenant_id", STORE.tenant_id).in("status", ["active", "draft"])
    .order("group_order").order("sort_order");
  if (error) throw new Error("לא הצלחתי לטעון את הטפסים: " + errText(error));
  return (SF.tpl = data || []);
}
const canFill = t => (t.fill_roles || []).includes(ROLE);
const navHtml = cur => {
  const items = [["", "טפסים"], ["history", "היסטוריה"], ["trace", "עקיבות"]].concat(MGR() ? [["sign", "לחתימה"], ["audit", "למבקר"], ["setup", "טפסים ותזמון"]] : []);
  return `<nav class="sf-nav sf-noprint" aria-label="בטיחות מזון">${items.map(([k, t]) =>
    `<a href="#safety${k ? ":" + k : ""}"${k === cur ? ' class="on" aria-current="page"' : ""}>${t}</a>`).join("")}</nav>`;
};

/* ---------- להיום ---------- */
async function today() {
  const v = $("#v");
  v.innerHTML = `${navHtml("")}<h2>בטיחות מזון</h2><div class="empty">טוען…</div>`;
  sb.rpc("safety_scan", {p_store: STORE.id}).then(() => {}, () => {});        // רישום פספוסים והסלמה – בשקט
  const [tpl, due, pend] = await Promise.all([
    templates(true),
    sb.rpc("safety_due", {p_store: STORE.id}),
    MGR() ? sb.from("form_entries").select("id,has_deviation", {count: "exact"}).eq("store_id", STORE.id).eq("status", "submitted").limit(200) : Promise.resolve({data: []})]);
  if (due.error) throw new Error(errText(due.error));
  const rows = (due.data || []).filter(r => MGR() || r.mine || r.state === "done");
  rows.sort((a, b) => (b.mine - a.mine) || ((ORDER[a.state] ?? 9) - (ORDER[b.state] ?? 9)));
  const pending = (pend.data || []).length, pendDev = (pend.data || []).filter(x => x.has_deviation).length;
  /* אפי 02/12: כל טפסי הביקורת כקוביות (כמו שיוך תגים), בלי קבלת סחורה והוצאה להפשרה – הם במסך הקבלה ובייצור */
  const inMenu = t => !OUT_OF_MENU(t);
  const forms = L.groupTemplates(tpl.filter(t => t.status === "active" && canFill(t) && inMenu(t)));
  const dueOf = {}; rows.filter(r => r.mine).forEach(r => { const p = dueOf[r.template_code]; if (!p || ORDER[r.state] < ORDER[p.state]) dueOf[r.template_code] = r; });
  const cube = t => {
    const r = dueOf[t.code];
    const [cls, txt] = r ? (L.STATE[r.state] || ["", r.state]) : ["", ""];
    const go = r && r.state === "done" ? `#safety:entry.${r.entry_id}` : `#safety:fill.${t.code}`;
    const sub = r ? `${txt}${r.state !== "done" ? ` · עד <span class="num">${h(String(r.until_time).slice(0, 5))}</span>` : ""}` : h(L.FREQ[t.frequency] || "");
    return `<a class="cube sf-cube ${cls}" href="${go}">${ICON_FORM}<b>${h(t.short)}</b><span class="${r ? "mst " + cls : ""}">${sub}</span></a>`;
  };
  // מנהל: טפסים של אחרים שמתוזמנים להיום (רשימה קצרה, כמו קודם)
  const others = MGR() ? rows.filter(r => !r.mine && inMenu({code: r.template_code, group_code: r.group_code})) : [];
  const card = r => {
    const [cls, txt] = L.STATE[r.state] || ["", r.state];
    const go = r.state === "done" ? `#safety:entry.${r.entry_id}` : `#safety:fill.${r.template_code}`;
    return `<a class="sf-due ${cls}" href="${go}"><span><b>${h(r.short)}</b><br><span class="mut sf-small">${h(r.group_title)} · עד <span class="num">${h(String(r.until_time).slice(0, 5))}</span> · ${h(L.ROLES[r.role] || "")}</span></span><span class="mst ${cls}">${txt}</span></a>`;
  };
  v.innerHTML = `${navHtml("")}<h2>HACCP</h2>
    <div id="sf-drafts"></div>
    ${MGR() && pending ? `<a class="sf-alert ${pendDev ? "bad" : ""}" href="#safety:sign"><b class="num">${pending}</b> טפסים ממתינים לחתימה${pendDev ? ` · <b class="num">${pendDev}</b> עם חריגה` : ""}</a>` : ""}
    ${forms.map(g => `<h3>${h(g.title)}</h3><div class="cubes sf-cubes">${g.items.map(cube).join("")}</div>`).join("")
      || `<div class="empty">אין טפסים פתוחים לתפקיד שלך${MGR() ? ` – אפשר להגדיר ב<a href="#safety:setup">טפסים ותזמון</a>` : ""}.</div>`}
    ${others.length ? `<h3>להיום – של אחרים</h3><div class="mob-list">${others.map(card).join("")}</div>` : ""}`;
  draftsBar(tpl);
}

/* "יש טופס שלא הסתיים – [שם], [שעה]" עם המשך / השאר / מחק */
async function draftsBar(tpl) {
  const el = $("#sf-drafts"); if (!el) return;
  const name = c => { const t = tpl.find(x => x.code === c && x.status === "active"); return t ? t.short : null; };
  const rows = (await drList()).filter(d => name(d.code) && canFill(tpl.find(x => x.code === d.code && x.status === "active")));
  if (!$("#sf-drafts")) return;
  el.innerHTML = rows.map(d => `<div class="sf-dr" data-c="${h(d.code)}">
      <span>יש טופס שלא הסתיים – <b>${h(name(d.code))}</b></span><span class="num mut sf-small">${h(drWhen(d.updated_at))}</span>
      <span class="sf-dr-acts"><a class="btn amber" href="#safety:fill.${h(d.code)}.go">המשך עכשיו</a>
        <button type="button" class="btn ghost" data-a="later">השאר להמשך</button>
        <button type="button" class="btn ghost sf-dr-del" data-a="del">מחק</button></span></div>`).join("");
  el.querySelectorAll(".sf-dr").forEach(row => {
    const c = row.dataset.c;
    row.querySelector('[data-a="later"]').onclick = () => row.remove();
    row.querySelector('[data-a="del"]').onclick = () => {
      openSheet(`<div class="sf-dr-sheet" role="alertdialog" aria-label="מחיקת טיוטה"><h3>למחוק את הטיוטה?</h3>
        <p>כל מה שמולא ב"${h(name(c))}" יימחק ואי אפשר להחזיר.</p>
        <button type="button" class="btn ghost mob-big sf-dr-del" data-a="yes">כן, למחוק</button>
        <button type="button" class="btn ghost mob-big" data-a="no">חזרה</button></div>`);
      $('#sheetIn [data-a="yes"]').onclick = async () => { closeSheet(); await drDelete(c); row.remove(); say("הטיוטה נמחקה"); };
      $('#sheetIn [data-a="no"]').onclick = closeSheet;
    };
  });
}
const ORDER = {missed: 0, unfinished: 0, started: 1, open: 1, later: 2, done: 3};
const OUT_OF_MENU = t => t.group_code === "receive" || /^(recv_|thaw)/.test(String(t.code || ""));
const ICON_FORM = `<svg viewBox="0 0 64 64" aria-hidden="true" class="ico"><g fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><rect x="14" y="10" width="36" height="46" rx="1"/><path d="M24 10V6h16v4"/><path d="M22 26h20M22 36h20M22 46h12"/></g><path d="M37 45l4 4 8-9" fill="none" stroke="var(--amber)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/* ---------- מילוי טופס ---------- */
async function fill(arg) {
  const v = $("#v");
  const resume = /\.go$/.test(arg), code = arg.replace(/\.go$/, "");     // ".go" = "המשך עכשיו" מהפס – בלי לשאול שוב
  const tpl = (await templates()).find(t => t.code === code && t.status === "active");
  if (!tpl) { v.innerHTML = `${navHtml("")}<p class="state bad">הטופס לא נמצא או לא פעיל.</p>`; return; }
  if (!canFill(tpl)) { v.innerHTML = `${navHtml("")}<p class="state bad">לתפקיד שלך אין הרשאה למלא את "${h(tpl.short)}". פנה למנהל.</p>`; return; }
  const def = tpl.definition || {fields: []};
  // טיוטה: מהענן/מהמכשיר; וגם מהגרסה הקודמת (מקומית בלבד, לפי יום)
  const oldKey = `sf-draft:${STORE.id}:${code}:${todayISO()}`, old = lsGet(oldKey);
  if (old && old.answers && Object.keys(old.answers).length) { await drUid(); if (!lsGet(drKey(code))) drSave(code, tpl.short, {answers: old.answers, client_id: old.client_id, for_date: todayISO()}); }
  lsSet(oldKey, null);
  let draft = (await drList()).find(d => d.code === code) || null;
  if (draft && !resume) {
    const a = await drAsk(draft, tpl.short);
    if (a === "later") { if (location.hash.startsWith("#safety:fill")) location.hash = "#safety"; return; }
    if (a === "discard") { await drDelete(code); draft = null; }
  }
  const dd = (draft && draft.data) || {};
  // טיוטה של יום קודם – נשלחת לאותו יום (השרת מקבל עד 7 ימים אחורה); ישנה יותר → היום
  const day = dd.for_date && dd.for_date >= addDays(todayISO(), -7) ? dd.for_date : todayISO();
  const st = {answers: dd.answers || {}, uploads: 0, client_id: dd.client_id || uuid(), dirty: false};
  const save = () => { if (st.dirty && Object.keys(st.answers).length) drSave(code, tpl.short, {answers: st.answers, client_id: st.client_id, for_date: day, corrective: ($("#sf-cat") || {}).value || ""}); };
  const lists = await fieldLists(def);

  const fieldHtml = f => {
    const a = st.answers[f.id];
    const hint = f.hint ? `<span class="sf-hint">${h(f.hint)}</span>` : "";
    const req = (f.required == null ? (f.type === "yesno" || f.type === "number") : f.required) ? ` <span class="sf-req" title="חובה">*</span>` : "";
    const head = `<span class="sf-lbl">${h(f.label)}${req}</span>${hint}`;
    switch (f.type) {
      case "section": return `<h3 class="sf-sec">${h(f.label)}</h3>`;
      case "yesno": return `<div class="sf-q" data-id="${h(f.id)}">${head}
        <div class="seg sf-yn" role="group" aria-label="${h(f.label)}"><button type="button" data-v="yes" class="${L.isYes(a) ? "on" : ""}">כן</button><button type="button" data-v="no" class="${L.isNo(a) ? "on no" : ""}">לא</button></div>
        <div class="sf-def" ${L.isNo(a) && f.bad_answer !== "yes" || (L.isYes(a) && f.bad_answer === "yes") ? "" : "hidden"}>
          <textarea data-note="${h(f.id)}" rows="2" placeholder="מה הליקוי? (לא חובה)">${h(st.answers[f.id + "_note"] || "")}</textarea>
          ${f.photo_on_no !== false ? photoBox(f.id + "_photos", "צילום הליקוי") : ""}</div></div>`;
      case "number": return `<div class="sf-q" data-id="${h(f.id)}">${head}
        <div class="sf-num"><input data-f="${h(f.id)}" inputmode="decimal" autocomplete="off" value="${h(a == null ? "" : a)}" aria-label="${h(f.label)}"><span>${h(f.unit || "")}</span></div>
        <span class="sf-lim mut">${f.min != null || f.max != null ? `טווח תקין: <span class="num" dir="ltr">${h(f.min != null ? f.min : "")} … ${h(f.max != null ? f.max : "")}</span>` : ""}</span></div>`;
      case "photos": return `<div class="sf-q" data-id="${h(f.id)}">${head}${photoBox(f.id, f.hi ? "צילום (ברזולוציה גבוהה)" : "צילום")}</div>`;
      case "supplier": return `<div class="sf-q" data-id="${h(f.id)}">${head}<input data-f="${h(f.id)}" list="sf-sup" value="${h(a || "")}" autocomplete="off" placeholder="שם הספק"></div>`;
      case "thaw": return `<div class="sf-q" data-id="${h(f.id)}">${head}<select data-f="${h(f.id)}"><option value="">בחירה…</option><option ${a === "טרי - לא הופשר" ? "selected" : ""}>טרי - לא הופשר</option>
        ${lists.thaw.map(t => `<option value="${h(t.v)}" ${a === t.v ? "selected" : ""}>${h(t.t)}</option>`).join("")}</select></div>`;
      case "batch": return `<div class="sf-q" data-id="${h(f.id)}">${head}<input data-f="${h(f.id)}" list="sf-bat" value="${h(a || "")}" autocomplete="off" inputmode="numeric" placeholder="מספר אצווה"></div>`;
      case "choice": return `<div class="sf-q" data-id="${h(f.id)}">${head}<div class="seg sf-ch" role="group">${(f.options || []).map(o => `<button type="button" data-v="${h(o)}" class="${a === o ? "on" : ""}">${h(o)}</button>`).join("")}</div></div>`;
      case "date": return `<div class="sf-q" data-id="${h(f.id)}">${head}<input type="date" data-f="${h(f.id)}" value="${h(a || "")}"></div>`;
      default: return `<div class="sf-q" data-id="${h(f.id)}">${head}<textarea data-f="${h(f.id)}" rows="2">${h(a || "")}</textarea></div>`;
    }
  };
  function photoBox(key, label) {
    const list = st.answers[key] || [];
    return `<div class="sf-ph" data-ph="${h(key)}"><label class="btn ghost sf-cam">${h(label)}<input type="file" accept="image/*" capture="environment" multiple hidden></label>
      <span class="sf-phn">${list.length ? `<span class="num">${list.length}</span> תמונות` : ""}</span><div class="sf-thumbs"></div></div>`;
  }

  v.innerHTML = `${navHtml("")}<p class="sf-small mut">${h(tpl.group_title)}</p><h2>${h(tpl.short)}</h2>
    ${draft ? `<p class="sf-small mut">ממשיך טיוטה מ<span class="num">${h(drWhen(draft.updated_at))}</span>${day !== todayISO() ? ` · טופס של <span class="num">${L.dmy(day)}</span>` : ""}</p>` : ""}
    ${def.intro ? `<div class="mob-note">${h(def.intro)}</div>` : ""}
    <form id="sff" class="mob sf-form" novalidate>
      ${(def.fields || []).map(fieldHtml).join("")}
      <div class="sf-q" id="sf-ca" hidden><span class="sf-lbl">פעולה מתקנת</span><span class="sf-hint">אם כבר טיפלת בליקוי – מה נעשה. אחרת המנהל ימלא בחתימה.</span><textarea id="sf-cat" rows="2">${h(dd.corrective || "")}</textarea></div>
      <div id="sf-live" aria-live="polite"></div>
      <div class="sf-bar"><button class="btn amber mob-big" type="submit" id="sfs">שליחה</button></div>
    </form>
    <datalist id="sf-sup">${lists.suppliers.map(s => `<option value="${h(s)}">`).join("")}</datalist>
    <datalist id="sf-bat">${lists.batches.map(s => `<option value="${h(s)}">`).join("")}</datalist>`;

  const form = $("#sff");
  const live = (user = true) => {
    if (user) st.dirty = true;
    const ev = L.evaluate(def, st.answers);
    $("#sf-ca").hidden = !ev.deviations.length;
    $("#sf-live").innerHTML = ev.deviations.length ? `<div class="sf-devs"><b>חריגה – תישלח התראה למנהל</b><ul>${ev.deviations.map(d => `<li>${h(d.label)} – ${h(d.why)}</li>`).join("")}</ul></div>` : "";
    form.querySelectorAll(".sf-num input").forEach(i => {
      const f = def.fields.find(x => x.id === i.dataset.f); const n = Number(i.value);
      i.classList.toggle("bad", i.value.trim() !== "" && (isNaN(n) || (f.min != null && n < f.min) || (f.max != null && n > f.max)));
    });
    save();
  };
  form.addEventListener("click", e => {
    const b = e.target.closest(".sf-yn button, .sf-ch button"); if (!b) return;
    const q = b.closest(".sf-q"), id = q.dataset.id, f = def.fields.find(x => x.id === id);
    st.answers[id] = b.dataset.v;
    q.querySelectorAll(".seg button").forEach(x => x.classList.toggle("on", x === b));
    if (f.type === "yesno") {
      b.classList.toggle("no", b.dataset.v === "no");
      const bad = f.bad_answer === "yes" ? b.dataset.v === "yes" : b.dataset.v === "no";
      const d = q.querySelector(".sf-def"); if (d) d.hidden = !bad;
      if (!bad) { delete st.answers[id + "_note"]; }
      // מעבר אוטומטי לשאלה הבאה – מילוי מהיר באגודל
      if (!bad) { const all = [...form.querySelectorAll(".sf-q")]; const nx = all[all.indexOf(q) + 1]; if (nx) nx.scrollIntoView({behavior: "smooth", block: "center"}); }
    }
    live();
  });
  form.addEventListener("input", e => {
    const t = e.target;
    if (t.dataset.f) st.answers[t.dataset.f] = t.value;
    else if (t.dataset.note) st.answers[t.dataset.note + "_note"] = t.value;
    live();
  });
  form.addEventListener("change", e => {
    const t = e.target;
    if (t.dataset.f) { st.answers[t.dataset.f] = t.value; live(); }
    if (t.type === "file" && t.files.length) { const box = t.closest(".sf-ph"); addPhotos(box, [...t.files]); t.value = ""; }
  });
  async function addPhotos(box, files) {
    const key = box.dataset.ph, f = def.fields.find(x => x.id === key);
    for (const file of files) {
      st.uploads++; $("#sfs").disabled = true; box.querySelector(".sf-phn").textContent = "מעלה…";
      try {
        const blob = await shrink(file, f && f.hi ? 2400 : 1600);
        const p = L.photoPath(STORE.tenant_id, STORE.id, day, uuid());
        const {error} = await sb.storage.from("safety").upload(p, blob, {contentType: "image/jpeg", upsert: false});
        if (error) throw error;
        (st.answers[key] = st.answers[key] || []).push(p);
        const im = document.createElement("img"); im.src = URL.createObjectURL(blob); im.alt = ""; box.querySelector(".sf-thumbs").appendChild(im);
      } catch (e) { say("התמונה לא עלתה: " + errText(e) + ". נסו שוב"); }
      st.uploads--;
    }
    box.querySelector(".sf-phn").innerHTML = (st.answers[key] || []).length ? `<span class="num">${st.answers[key].length}</span> תמונות` : "";
    $("#sfs").disabled = st.uploads > 0; live();
  }
  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (st.uploads) return say("מחכים שהתמונות יעלו…");
    const ev = L.evaluate(def, st.answers);
    if (ev.missing.length) {
      $("#sf-live").innerHTML = `<p class="tag-err">חסר למלא: ${ev.missing.map(h).join(", ")}</p>`;
      const first = [...form.querySelectorAll(".sf-q")].find(q => { const f = def.fields.find(x => x.id === q.dataset.id); return f && ev.missing.includes(f.label); });
      if (first) first.scrollIntoView({behavior: "smooth", block: "center"});
      return;
    }
    $("#sfs").disabled = true; $("#sfs").textContent = "שולח…";
    const {data, error} = await sb.from("form_entries").insert({tenant_id: STORE.tenant_id, store_id: STORE.id, template_id: tpl.id, for_date: day,
      answers: st.answers, corrective_action: ($("#sf-cat").value || "").trim() || null, client_id: st.client_id}).select("id,no,has_deviation,status").single();
    if (error && !/duplicate|unique/i.test(error.message || "")) { $("#sfs").disabled = false; $("#sfs").textContent = "שליחה"; $("#sf-live").innerHTML = `<p class="tag-err">${h(errText(error))}</p>`; return; }
    drDelete(code);
    v.innerHTML = `${navHtml("")}<div class="mob sf-done"><h2>נשלח</h2>
      <p class="ok-msg">"${h(tpl.short)}" נשמר${data ? ` · מספר <span class="num">${data.no}</span>` : ""}.</p>
      ${data && data.has_deviation ? `<div class="sf-devs"><b>נרשמה חריגה ונשלחה התראה למנהל.</b></div>` : ""}
      ${data && data.status === "submitted" ? `<p class="mut">ממתין לחתימת מנהל.</p>` : ""}
      <a class="btn primary mob-big" href="#safety">חזרה לטפסים להיום</a></div>`;
  });
  // תמונות שכבר בטיוטה
  form.querySelectorAll(".sf-ph").forEach(box => { const n = (st.answers[box.dataset.ph] || []).length; if (n) box.querySelector(".sf-phn").innerHTML = `<span class="num">${n}</span> תמונות (מהטיוטה)`; });
  live(false);
}

async function fieldLists(def) {
  const types = new Set((def.fields || []).map(f => f.type));
  const out = {suppliers: [], thaw: [], batches: []};
  const jobs = [];
  if (types.has("supplier")) jobs.push(sb.from("suppliers").select("name").eq("tenant_id", STORE.tenant_id).order("name").limit(500)
    .then(r => { out.suppliers = (r.data || []).map(x => x.name).filter(Boolean); }, () => {}));
  if (types.has("thaw")) {
    const codes = (SF.tpl || []).filter(t => t.definition && t.definition.thaw_id).map(t => t.code);
    if (codes.length) jobs.push(sb.from("form_entries").select("no,for_date,answers").eq("store_id", STORE.id).in("template_code", codes)
      .gte("for_date", addDays(todayISO(), -14)).order("filled_at", {ascending: false}).limit(60)
      .then(r => { out.thaw = (r.data || []).map(e => ({v: "הפשרה " + e.no, t: `הפשרה ${e.no} · ${L.dmy(e.for_date)}${e.answers && e.answers.items ? " · " + String(e.answers.items).slice(0, 40) : ""}`})); }, () => {}));
  }
  if (types.has("batch")) jobs.push(sb.from("batches").select("*").eq("store_id", STORE.id).order("created_at", {ascending: false}).limit(60)
    .then(r => { out.batches = (r.data || []).map(b => b.number || b.batch_no || b.no || b.code).filter(Boolean).map(String); }, () => {}));
  await Promise.all(jobs);
  return out;
}

/* תמונה קטנה יותר לפני העלאה (JPEG) */
function shrink(file, max) {
  return new Promise((ok, bad) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      c.toBlob(b => b ? ok(b) : bad(new Error("לא הצלחתי לעבד את התמונה")), "image/jpeg", 0.82);
    };
    img.onerror = () => bad(new Error("קובץ התמונה לא נפתח"));
    img.src = URL.createObjectURL(file);
  });
}

/* ---------- טופס שמולא (תצוגה + חתימה) ---------- */
async function entryView(id, back) {
  const {data: e, error} = await sb.from("form_entries").select("*").eq("id", id).single();
  if (error || !e) { say("הטופס לא נמצא"); return; }
  const paths = L.photoPaths(e.answers);
  const canSign = MGR() && e.status === "submitted";
  openSheet(`<div class="sf-entry"><div class="card-h"><div><span class="mut sf-small">${h(e.template_snapshot.group_title || "")} · מספר <span class="num">${e.no}</span></span><h2>${h(e.template_snapshot.short || e.template_code)}</h2></div>
      <span class="mst ${e.status === "signed" ? "ok" : e.status === "rejected" ? "bad" : "wait"}">${{signed: "נחתם", rejected: "נדחה", submitted: "ממתין לחתימה"}[e.status]}</span></div>
    ${e.has_deviation ? `<div class="sf-devs"><b>חריגות</b><ul>${(e.deviations || []).map(d => `<li>${h(d.label)} – ${h(d.why)}</li>`).join("")}</ul></div>` : ""}
    <pre class="sf-text">${L.textHtml(e.text_render)}</pre>
    ${paths.length ? `<div class="sf-thumbs big" id="sf-ph"><span class="mut">טוען ${paths.length} תמונות…</span></div>` : ""}
    ${canSign ? `<div class="sf-signbox">
      ${e.has_deviation && !e.corrective_action ? `<label class="sf-lbl" for="sf-cor">פעולה מתקנת (חובה לפני חתימה)</label><textarea id="sf-cor" rows="2"></textarea>` : ""}
      <label class="sf-lbl" for="sf-note">הערה (חובה בדחייה)</label><textarea id="sf-note" rows="2"></textarea>
      <div class="pc-b"><button class="btn amber mob-big" id="sf-ok" type="button">חתימה</button><button class="btn danger mob-big" id="sf-no" type="button">דחייה</button></div>
      <p class="tag-err" id="sf-err"></p></div>` : ""}
    <button class="btn ghost" type="button" onclick="closeSheet()">סגירה</button></div>`);
  if (paths.length) sb.storage.from("safety").createSignedUrls(paths, 900).then(({data}) => {
    const box = $("#sf-ph"); if (!box) return;
    box.innerHTML = (data || []).filter(x => x.signedUrl).map(x => `<a href="${h(x.signedUrl)}" target="_blank" rel="noopener"><img src="${h(x.signedUrl)}" alt="תמונה מהטופס"></a>`).join("") || `<span class="mut">התמונות לא זמינות</span>`;
  });
  const act = async dec => {
    const note = ($("#sf-note").value || "").trim(), cor = $("#sf-cor") ? $("#sf-cor").value.trim() : null;
    const {error: er} = await sb.rpc("safety_sign", {p_entry: e.id, p_decision: dec, p_note: note || null, p_corrective: cor || null});
    if (er) { $("#sf-err").textContent = errText(er); return; }
    closeSheet(); say(dec === "signed" ? "נחתם" : "נדחה – העובד יראה את ההערה"); if (back) back();
  };
  if (canSign) { $("#sf-ok").onclick = () => act("signed"); $("#sf-no").onclick = () => act("rejected"); }
}

/* ---------- לחתימה ---------- */
async function signList() {
  const v = $("#v");
  if (!MGR()) { v.innerHTML = `${navHtml("sign")}<p class="mut">חתימה – למנהל ולבעלים.</p>`; return; }
  v.innerHTML = `${navHtml("sign")}<h2>לחתימה</h2><div class="empty">טוען…</div>`;
  const {data, error} = await sb.from("form_entries").select("id,no,for_date,filled_at,filled_by_name,has_deviation,short:template_snapshot->>short")
    .eq("store_id", STORE.id).eq("status", "submitted").order("has_deviation", {ascending: false}).order("filled_at").limit(200);
  if (error) throw new Error(errText(error));
  v.innerHTML = `${navHtml("sign")}<h2>לחתימה</h2><p class="mut">${(data || []).length} טפסים. חריגות קודם.</p>
    <div class="mob-list">${(data || []).map(e => `<button class="sf-due ${e.has_deviation ? "bad" : "wait"}" data-e="${e.id}" type="button"><span><b>${h(e.short)}</b><br><span class="mut sf-small">${h(e.filled_by_name || "")} · <span class="num">${h(when(e.filled_at))}</span></span></span><span class="mst ${e.has_deviation ? "bad" : "wait"}">${e.has_deviation ? "חריגה" : "לחתימה"}</span></button>`).join("") || `<div class="empty">אין טפסים שממתינים לחתימה.</div>`}</div>`;
  v.querySelectorAll("[data-e]").forEach(b => b.onclick = () => entryView(b.dataset.e, signList));
}

/* ---------- היסטוריה ופספוסים ---------- */
async function historyView(arg) {
  const v = $("#v");
  const days = Number((arg || "").split(".")[1]) || 7;
  const from = addDays(todayISO(), -days + 1);
  v.innerHTML = `${navHtml("history")}<h2>היסטוריה</h2><div class="empty">טוען…</div>`;
  const [ent, mis] = await Promise.all([
    sb.from("form_entries").select("id,no,for_date,filled_at,filled_by_name,has_deviation,status,short:template_snapshot->>short")
      .eq("store_id", STORE.id).gte("for_date", from).order("filled_at", {ascending: false}).limit(500),
    sb.from("form_misses").select("id,template_code,due_date,until_at,escalated_at,resolved_entry_id").eq("store_id", STORE.id).gte("due_date", from).order("due_date", {ascending: false})]);
  if (ent.error) throw new Error(errText(ent.error));
  const tpl = await templates();
  const nameOf = c => (tpl.find(t => t.code === c) || {}).short || c;
  const missOpen = (mis.data || []).filter(m => !m.resolved_entry_id), missLate = (mis.data || []).filter(m => m.resolved_entry_id);
  const byDay = {};
  for (const e of ent.data || []) (byDay[e.for_date] = byDay[e.for_date] || []).push(e);
  v.innerHTML = `${navHtml("history")}<h2>היסטוריה</h2>
    <div class="seg sf-range">${[7, 30, 90].map(d => `<button type="button" data-d="${d}" class="${d === days ? "on" : ""}">${d} ימים</button>`).join("")}</div>
    <div class="kpis sf-kpis"><div class="kpi"><span class="k">טפסים שמולאו</span><b>${(ent.data || []).length}</b></div>
      <div class="kpi ${missOpen.length ? "warn" : ""}"><span class="k">פספוסים</span><b>${missOpen.length}</b><span class="s">${missLate.length} מולאו באיחור</span></div></div>
    ${missOpen.length ? `<h3>לא מולאו</h3><div class="mob-list">${missOpen.map(m => `<div class="sf-due bad"><span><b>${h(nameOf(m.template_code))}</b><br><span class="mut sf-small num">${L.dmy(m.due_date)}${m.escalated_at ? " · הוסלם" : ""}</span></span><span class="mst bad">לא מולא</span></div>`).join("")}</div>` : ""}
    ${Object.keys(byDay).sort().reverse().map(d => `<h3 class="num">${L.dmy(d)}</h3><div class="mob-list">${byDay[d].map(e =>
      `<button class="sf-due ${e.status === "signed" ? "ok" : e.status === "rejected" ? "bad" : e.has_deviation ? "bad" : "wait"}" type="button" data-e="${e.id}"><span><b>${h(e.short)}</b><br><span class="mut sf-small">${h(e.filled_by_name || "")} · <span class="num">${h(when(e.filled_at))}</span> · מס' <span class="num">${e.no}</span></span></span>
       <span class="mst">${e.status === "signed" ? "נחתם" : e.status === "rejected" ? "נדחה" : "ממתין"}${e.has_deviation ? " · חריגה" : ""}</span></button>`).join("")}</div>`).join("") || `<div class="empty">אין טפסים בתקופה.</div>`}`;
  v.querySelectorAll(".sf-range button").forEach(b => b.onclick = () => { location.hash = `#safety:history.${b.dataset.d}`; });
  v.querySelectorAll("[data-e]").forEach(b => b.onclick = () => entryView(b.dataset.e, () => historyView(arg)));
}

/* ---------- למבקר ---------- */
async function audit() {
  const v = $("#v");
  if (!MGR()) { v.innerHTML = `${navHtml("audit")}<p class="mut">למנהל ולבעלים.</p>`; return; }
  const to = todayISO(), from = addDays(to, -30);
  v.innerHTML = `${navHtml("audit")}<h2>למבקר</h2>
    <p class="mut sf-noprint">טפסים חתומים לתקופה. מדפיסים או שומרים כ־PDF מהדפדפן, או שולחים למבקר קישור לצפייה בלבד.</p>
    <form class="sf-period sf-noprint" id="sfa"><label>מתאריך<input type="date" id="sfa-f" value="${from}"></label><label>עד<input type="date" id="sfa-t" value="${to}"></label><button class="btn" type="submit">הצגה</button></form>
    <div class="pc-b sf-noprint"><button class="btn amber" type="button" id="sfa-p">הדפסה / PDF</button><button class="btn" type="button" id="sfa-l">קישור למבקר</button></div>
    <div id="sfa-links" class="sf-noprint"></div>
    <div id="sfa-r" class="sf-report"></div>`;
  const load = async () => {
    const f = $("#sfa-f").value, t = $("#sfa-t").value;
    $("#sfa-r").innerHTML = `<div class="empty">טוען…</div>`;
    const {data, error} = await sb.rpc("safety_audit_entries", {p_store: STORE.id, p_from: f, p_to: t});
    if (error) { $("#sfa-r").innerHTML = `<p class="tag-err">${h(errText(error))}</p>`; return; }
    $("#sfa-r").innerHTML = `<header class="sf-rep-h"><b>${h(STORE.name)}</b> · טפסים חתומים <span class="num" style="white-space:nowrap">${L.dmy(f)}–${L.dmy(t)}</span> · <span class="num">${(data || []).length}</span> טפסים</header>
      ${L.newestFirst(data).map(e => `<article class="sf-rep${e.has_deviation ? " dev" : ""}"><div class="sf-rep-t"><b>${h(e.template_snapshot.title || e.template_snapshot.short)}</b><span class="num">מס' ${e.no} · ${L.dmy(e.for_date)}</span></div>
        <pre class="sf-text">${L.textHtml(e.text_render)}</pre>${e.has_deviation ? `<span class="tag warn">היתה חריגה</span>` : ""}</article>`).join("") || `<div class="empty">אין טפסים חתומים בתקופה.</div>`}`;
  };
  const links = async () => {
    const {data} = await sb.rpc("safety_audit_links", {p_store: STORE.id});
    const live = (data || []).filter(l => !l.revoked_at && new Date(l.expires_at) > new Date());
    $("#sfa-links").innerHTML = live.length ? `<h3>קישורים פעילים</h3><div class="mob-list">${live.map(l => `<div class="sf-due"><span><b>${h(l.label || "מבקר")}</b><br><span class="mut sf-small num">${L.dmy(l.from_date)}–${L.dmy(l.to_date)} · בתוקף עד ${h(when(l.expires_at))}${l.last_used ? " · נצפה " + h(when(l.last_used)) : ""}</span></span><button class="btn danger" type="button" data-rv="${l.id}">ביטול</button></div>`).join("")}</div>` : "";
    $("#sfa-links").querySelectorAll("[data-rv]").forEach(b => b.onclick = async () => { await sb.rpc("safety_audit_revoke", {p_link: b.dataset.rv}); links(); });
  };
  $("#sfa").onsubmit = e => { e.preventDefault(); load(); };
  $("#sfa-p").onclick = () => window.print();
  $("#sfa-l").onclick = () => { openSheet(`<h2>קישור למבקר</h2><p class="mut">המבקר יראה רק טפסים חתומים מהתקופה שנבחרה, בלי תמונות ובלי שום נתון אחר. אפשר לבטל בכל רגע.</p>
    <label class="sf-lbl" for="sfl-n">למי</label><input id="sfl-n" placeholder="למשל: משרד הבריאות – ביקורת">
    <label class="sf-lbl" for="sfl-d">בתוקף ל־(ימים)</label><input id="sfl-d" inputmode="numeric" value="14">
    <button class="btn amber mob-big" type="button" id="sfl-go">יצירת קישור</button><div id="sfl-out"></div>
    <button class="btn ghost" type="button" onclick="closeSheet()">סגירה</button>`);
    $("#sfl-go").onclick = async () => {
      const {data: tok, error} = await sb.rpc("safety_audit_link", {p_store: STORE.id, p_from: $("#sfa-f").value, p_to: $("#sfa-t").value,
        p_days: Number($("#sfl-d").value) || 14, p_label: $("#sfl-n").value.trim() || null});
      if (error) { $("#sfl-out").innerHTML = `<p class="tag-err">${h(errText(error))}</p>`; return; }
      const url = new URL("safety_audit.html", location.href); url.hash = "t=" + tok;
      $("#sfl-out").innerHTML = `<p class="ok-msg">הקישור נוצר. הוא מוצג רק עכשיו – להעתיק ולשלוח.</p><input readonly dir="ltr" value="${h(url.href)}" id="sfl-u"><button class="btn" type="button" id="sfl-c">העתקה</button>`;
      $("#sfl-c").onclick = async () => { try { await navigator.clipboard.writeText(url.href); say("הועתק"); } catch (e) { $("#sfl-u").select(); } };
      links();
    };
  };
  load(); links();
}

/* ---------- עקיבות ---------- */
async function trace(arg) {
  const v = $("#v");
  let dir = (arg || "").startsWith("back") ? "back" : "fwd";
  const q0 = decodeURIComponent((arg || "").split(".").slice(1).join("."));
  v.innerHTML = `${navHtml("trace")}<h2>עקיבות</h2>
    <div class="seg" id="sft-dir"><button type="button" data-d="fwd" class="${dir === "fwd" ? "on" : ""}">מנה / קרטון → לאן הלך</button><button type="button" data-d="back" class="${dir === "back" ? "on" : ""}">אצווה → ממה עשוי</button></div>
    <div class="tscan" id="sft-cam"></div>
    <div id="sft-r"></div>`;
  const run = async code => {
    $("#sft-r").innerHTML = `<div class="empty">מחפש "${h(code)}"…</div>`;
    const r = dir === "back" ? await sb.rpc("trace_back", {p_batch: code}) : await sb.rpc("trace_lot", {p_lot: code});
    if (r.error) { $("#sft-r").innerHTML = `<p class="tag-err">${h(errText(r.error))}</p>`; return; }
    $("#sft-r").innerHTML = L.traceHtml(r.data);
    window.history.replaceState(null, "", `#safety:trace.${dir}.${encodeURIComponent(code)}`);
  };
  const cam = () => { if (typeof camBox === "function") camBox($("#sft-cam"), run, dir === "back" ? "סורקים או מקלידים מספר אצווה" : "סורקים ברקוד קרטון או מקלידים מספר מנה");
    else $("#sft-cam").innerHTML = `<form class="cam-man" id="sft-f"><input autocomplete="off" placeholder="מספר מנה / קרטון / אצווה"><button class="btn" type="submit">חיפוש</button></form>`; };
  const cam2 = () => { cam(); const f = $("#sft-f"); if (f) f.onsubmit = e => { e.preventDefault(); const x = e.target.querySelector("input").value.trim(); if (x) run(x); }; };
  cam2();
  $("#sft-dir").onclick = e => { const b = e.target.closest("button"); if (!b) return; dir = b.dataset.d; $$("#sft-dir button").forEach(x => x.classList.toggle("on", x === b)); cam2(); };
  if (q0) run(q0);
}

/* ---------- טפסים ותזמון ---------- */
async function setup() {
  const v = $("#v");
  if (!MGR()) { v.innerHTML = `${navHtml("setup")}<p class="mut">למנהל ולבעלים.</p>`; return; }
  v.innerHTML = `${navHtml("setup")}<h2>טפסים ותזמון</h2><div class="empty">טוען…</div>`;
  const [tpl, asg] = await Promise.all([templates(true), sb.from("form_assignments").select("*").eq("store_id", STORE.id)]);
  const drafts = tpl.filter(t => t.status === "draft");
  const groups = L.groupTemplates(tpl.filter(t => t.status === "active"));
  const asgOf = c => (asg.data || []).filter(a => a.template_code === c);
  v.innerHTML = `${navHtml("setup")}<h2>טפסים ותזמון</h2>
    <p class="mut">הטפסים נגזרים מתוכנית בטיחות המזון (HACCP) של העסק. טופס חדש מהתוכנית מגיע כטיוטה ומחכה לאישור כאן.</p>
    <div class="pcard"><div class="pc-h"><b>שליחה במייל</b><span id="sf-mst">…</span></div>
      <span class="pc-s">כל טופס חתום נשלח במייל. בטופס קבלה – גם הקטעים מהתעודה (וטרינרית, משרד הבריאות, כשרות).</span>
      <div class="pc-b"><button class="btn" type="button" id="sf-mail">למי נשלח</button></div></div>
    ${drafts.length ? `<h3>טיוטות לאישור</h3><div class="mob-list">${drafts.map(t => `<div class="pcard"><div class="pc-h"><b>${h(t.short)}</b><span>גרסה <span class="num">${t.version}</span>${t.haccp_ref ? " · " + h(t.haccp_ref) : ""}</span></div>
      <span class="pc-s">${h(t.group_title)} · ${(t.definition.fields || []).filter(f => f.type !== "section").length} שאלות · ${h(L.FREQ[t.frequency])}</span>
      <div class="pc-b"><button class="btn" type="button" data-pv="${t.id}">תצוגה</button><button class="btn amber" type="button" data-ap="${t.id}">אישור והפעלה</button></div></div>`).join("")}</div>` : ""}
    ${groups.map(g => `<h3>${h(g.title)}</h3><div class="mob-list">${g.items.map(t => {
      const a = asgOf(t.code);
      return `<div class="pcard ${t.frequency === "on_demand" ? "free" : ""}"><div class="pc-h"><b>${h(t.short)}</b><span>${h(L.FREQ[t.frequency])} · ${t.needs_signature ? "חתימת מנהל" : "בלי חתימה"}</span></div>
        <span class="pc-s">ממלאים: ${(t.fill_roles || []).map(r => L.ROLES[r]).join(", ")}${a.length ? "<br>" + a.map(x => `${h(L.ROLES[x.role] || "משתמש")} · ${h(L.daysLabel(x.days))} · <span class="num">${h(String(x.from_time).slice(0, 5))}–${h(String(x.until_time).slice(0, 5))}</span>${x.active ? "" : " (כבוי)"}`).join("<br>") : ""}</span>
        <div class="pc-b"><button class="btn" type="button" data-pv="${t.id}">תצוגה</button><button class="btn" type="button" data-sc="${h(t.code)}">תזמון</button></div></div>`; }).join("")}</div>`).join("")}`;
  v.querySelectorAll("[data-pv]").forEach(b => b.onclick = () => preview(tpl.find(t => t.id === b.dataset.pv)));
  v.querySelectorAll("[data-ap]").forEach(b => b.onclick = async () => {
    const {error} = await sb.rpc("safety_approve_template", {p_template: b.dataset.ap});
    if (error) return say(errText(error)); say("הטופס הופעל"); setup();
  });
  v.querySelectorAll("[data-sc]").forEach(b => b.onclick = () => schedule(tpl.find(t => t.code === b.dataset.sc && t.status === "active"), asgOf(b.dataset.sc)));
  $("#sf-mail").onclick = () => mailSheet(tpl.filter(t => t.status === "active"));
  sb.from("form_mail_queue").select("status").eq("store_id", STORE.id).gte("created_at", addDays(todayISO(), -7)).then(({data}) => {
    const el = $("#sf-mst"); if (!el) return;
    const c = s => (data || []).filter(x => x.status === s).length;
    el.innerHTML = !data ? "" : `שבוע: <span class="num">${c("sent")}</span> נשלחו${c("pending") + c("sending") ? ` · <span class="num">${c("pending") + c("sending")}</span> ממתינים` : ""}${c("failed") ? ` · <b class="bad-t">${c("failed")} נכשלו</b>` : ""}`;
  });
}

/* ---------- למי נשלחים הטפסים במייל (0130) ---------- */
async function mailSheet(tpl) {
  const [{data: st, error}, {data: q}] = await Promise.all([sb.rpc("form_mail_settings", {p_tenant: STORE.tenant_id}),
    sb.from("form_mail_queue").select("id,entry_id,kind,status,sent_to,last_error,attempts,created_at,sent_at").eq("store_id", STORE.id).order("id", {ascending: false}).limit(12)]);
  if (error) return say(errText(error));
  const M = st.mail || {}, D = M.default || {roles: ["owner"], emails: []}, T = M.templates || {};
  const owner = ROLE === "owner", dis = owner ? "" : "disabled";
  const ruleHtml = (key, r, isDef) => {
    const mode = isDef ? "set" : !r ? "def" : r.off ? "off" : "set";
    return `<div class="sf-mr" data-key="${h(key)}">
      ${isDef ? "" : `<select data-k="mode" ${dis} aria-label="נמענים"><option value="def" ${mode === "def" ? "selected" : ""}>כמו ברירת המחדל</option>
        <option value="set" ${mode === "set" ? "selected" : ""}>נמענים אחרים</option><option value="off" ${mode === "off" ? "selected" : ""}>לא לשלוח</option></select>`}
      <div data-k="set" ${mode === "set" ? "" : "hidden"}>
        <label class="sf-on"><input type="checkbox" data-r="owner" ${dis} ${((r || {}).roles || []).includes("owner") ? "checked" : ""}> הבעלים</label>
        <label class="sf-on"><input type="checkbox" data-r="manager" ${dis} ${((r || {}).roles || []).includes("manager") ? "checked" : ""}> המנהלים</label>
        <input data-k="emails" ${dis} dir="ltr" inputmode="email" placeholder="כתובות נוספות, מופרדות בפסיק" value="${h(((r || {}).emails || []).join(", "))}"></div></div>`;
  };
  const ST = {sent: ["ok", "נשלח"], pending: ["wait", "ממתין"], sending: ["wait", "נשלח עכשיו"], failed: ["bad", "נכשל"], skipped: ["", "לא נשלח"]};
  openSheet(`<h2>שליחה במייל</h2>
    <p class="mut">כל טופס נשלח אחרי החתימה. הבעלים: <span dir="ltr">${h((st.owners || []).join(", ") || "—")}</span>${(st.managers || []).length ? ` · מנהלים: <span dir="ltr">${h(st.managers.join(", "))}</span>` : ""}</p>
    <label class="sf-on"><input type="checkbox" id="sf-men" ${dis} ${M.enabled !== false ? "checked" : ""}> לשלוח טפסים חתומים במייל</label>
    <h3>ברירת מחדל</h3>${ruleHtml("default", D, true)}
    <h3>לפי טופס</h3>${tpl.map(t => `<div class="sf-mt"><b>${h(t.short)}</b>${ruleHtml(t.code, T[t.code], false)}</div>`).join("")}
    ${owner ? `<button class="btn amber mob-big" type="button" id="sf-msave">שמירה</button>` : `<p class="mut">רק הבעלים משנה למי נשלח.</p>`}
    <p class="tag-err" id="sf-mse" role="alert"></p>
    ${owner ? `<button class="btn" type="button" id="sf-mtest">מייל ניסיון אליי</button>` : ""}
    <h3>נשלחו לאחרונה</h3><div class="mob-list">${(q || []).map(x => `<div class="pcard"><div class="pc-h"><b class="${(ST[x.status] || [""])[0]}-t">${(ST[x.status] || ["", x.status])[1]}${x.kind === "test" ? " · ניסיון" : x.kind === "resend" ? " · שוב" : ""}</b>
      <span class="num">${h(L.dmy(String(x.created_at).slice(0, 10)))} ${h(new Date(x.created_at).toTimeString().slice(0, 5))}</span></div>
      <span class="pc-s"><a href="#safety:entry.${h(x.entry_id)}" onclick="closeSheet()">הטופס</a>${x.sent_to ? ` · <span dir="ltr">${h(x.sent_to.join(", "))}</span>` : ""}${x.last_error && x.status !== "sent" ? ` · ${h(x.last_error)}` : ""}</span>
      ${x.status === "failed" || x.status === "skipped" ? `<div class="pc-b"><button class="btn" type="button" data-rs="${h(x.entry_id)}">לשלוח שוב</button></div>` : ""}</div>`).join("") || `<div class="empty">עוד לא נשלח כלום.</div>`}</div>
    <button class="btn ghost" type="button" onclick="closeSheet()">סגירה</button>`);
  document.querySelectorAll(".sf-mr select[data-k=mode]").forEach(s => s.onchange = () => { s.parentElement.querySelector("[data-k=set]").hidden = s.value !== "set"; });
  const call = async (body, okMsg) => {
    const {data, error: e} = await sb.functions.invoke("form-mail", {body});
    let msg = e ? errText(e) : null;
    if (e && e.context && typeof e.context.json === "function") { try { msg = (await e.context.json()).error || msg; } catch (x) { /* */ } }
    if (msg || !data || !data.ok) return say(msg || (data && (data.error || "השליחה נכשלה")) || "השליחה נכשלה");
    say(okMsg + (data.to ? " – " + data.to.join(", ") : ""));
  };
  document.querySelectorAll("[data-rs]").forEach(b => b.onclick = async () => { b.disabled = true; await call({action: "resend", entry_id: b.dataset.rs}, "נשלח שוב"); mailSheet(tpl); });
  const tb = $("#sf-mtest"); if (tb) tb.onclick = async () => { tb.disabled = true; tb.textContent = "שולח…"; await call({action: "test", tenant_id: STORE.tenant_id}, "מייל הניסיון נשלח"); tb.disabled = false; tb.textContent = "מייל ניסיון אליי"; };
  const sv = $("#sf-msave"); if (!sv) return;
  sv.onclick = async () => {
    const read = el => ({roles: [...el.querySelectorAll("[data-r]:checked")].map(x => x.dataset.r),
      emails: el.querySelector("[data-k=emails]").value.split(/[,;\s]+/).map(x => x.trim()).filter(Boolean)});
    const out = {enabled: $("#sf-men").checked, templates: {}};
    for (const el of document.querySelectorAll(".sf-mr")) {
      const mode = el.querySelector("select[data-k=mode]");
      if (el.dataset.key === "default") out.default = read(el);
      else if (mode.value === "off") out.templates[el.dataset.key] = {off: true};
      else if (mode.value === "set") out.templates[el.dataset.key] = read(el);
    }
    if (!out.default.roles.length && !out.default.emails.length) { $("#sf-mse").textContent = "בברירת המחדל צריך לפחות נמען אחד"; return; }
    const {error: e} = await sb.rpc("form_mail_settings_set", {p_tenant: STORE.tenant_id, p_mail: out});
    if (e) { $("#sf-mse").textContent = errText(e); return; }
    closeSheet(); say("נשמר");
  };
}
function preview(t) {
  const fs = (t.definition && t.definition.fields) || [];
  openSheet(`<h2>${h(t.short)}</h2><p class="mut">${h(t.title)} · גרסה <span class="num">${t.version}</span></p>
    ${t.definition.intro ? `<div class="mob-note">${h(t.definition.intro)}</div>` : ""}
    <ol class="sf-pv">${fs.map(f => f.type === "section" ? `</ol><h3>${h(f.label)}</h3><ol class="sf-pv">` :
      `<li>${h(f.label)} <span class="mut sf-small">(${h({yesno: "כן/לא", number: "מספר", photos: "צילום", supplier: "ספק", thaw: "טופס הפשרה", batch: "אצווה", text: "טקסט", choice: "בחירה", date: "תאריך"}[f.type] || f.type)}${f.min != null || f.max != null ? ` <span class="num" dir="ltr">${h(f.min != null ? f.min : "")}…${h(f.max != null ? f.max : "")}${h(f.unit || "")}</span>` : ""})</span></li>`).join("")}</ol>
    <button class="btn ghost" type="button" onclick="closeSheet()">סגירה</button>`);
}
function schedule(t, list) {
  const row = a => `<div class="sf-as" data-id="${h(a.id || "")}">
    <div class="sf-as-h"><select data-k="role" aria-label="למי">${["worker", "manager", "owner"].map(r => `<option value="${r}" ${a.role === r ? "selected" : ""}>${L.ROLES[r]}</option>`).join("")}</select>
      <label class="sf-on"><input type="checkbox" data-k="active" ${a.active !== false ? "checked" : ""}> פעיל</label></div>
    <div class="sf-days">${L.DAYS.map((d, i) => `<button type="button" data-day="${i}" class="${(a.days || []).includes(i) ? "on" : ""}" aria-pressed="${(a.days || []).includes(i)}">${d}</button>`).join("")}</div>
    <div class="sf-times"><label>משעה<input type="time" data-k="from" value="${h(String(a.from_time || "06:00").slice(0, 5))}"></label><label>עד<input type="time" data-k="until" value="${h(String(a.until_time || "15:00").slice(0, 5))}"></label></div>
    ${a.id ? `<button class="btn danger" type="button" data-del>מחיקת התזמון</button>` : ""}</div>`;
  openSheet(`<h2>תזמון</h2><p><b>${h(t.short)}</b> · ${h(L.FREQ[t.frequency])}</p>
    ${t.frequency === "on_demand" ? `<p class="mob-note">הטופס הזה ממולא לפי הצורך. תזמון יהפוך אותו לטופס יומי.</p>` : ""}
    <div id="sf-asl">${list.map(row).join("")}</div>
    <button class="btn" type="button" id="sf-add">הוספת תזמון</button>
    <button class="btn amber mob-big" type="button" id="sf-save">שמירה</button><p class="tag-err" id="sf-se"></p>
    <button class="btn ghost" type="button" onclick="closeSheet()">סגירה</button>`);
  const box = $("#sf-asl");
  box.onclick = e => {
    const d = e.target.closest("[data-day]"); if (d) { d.classList.toggle("on"); d.setAttribute("aria-pressed", d.classList.contains("on")); return; }
    if (e.target.closest("[data-del]")) { const r = e.target.closest(".sf-as"); r.dataset.del = "1"; r.hidden = true; }
  };
  $("#sf-add").onclick = () => box.insertAdjacentHTML("beforeend", row({role: "worker", days: [0, 1, 2, 3, 4, 5], active: true}));
  $("#sf-save").onclick = async () => {
    const ops = [];
    for (const r of box.querySelectorAll(".sf-as")) {
      const rec = {role: r.querySelector('[data-k="role"]').value, active: r.querySelector('[data-k="active"]').checked,
        days: [...r.querySelectorAll("[data-day].on")].map(x => +x.dataset.day), from_time: r.querySelector('[data-k="from"]').value, until_time: r.querySelector('[data-k="until"]').value};
      if (!rec.days.length && !r.dataset.del) { $("#sf-se").textContent = "צריך לבחור לפחות יום אחד"; return; }
      if (rec.until_time <= rec.from_time && !r.dataset.del) { $("#sf-se").textContent = "שעת הסיום צריכה להיות אחרי שעת ההתחלה"; return; }
      if (r.dataset.del && r.dataset.id) ops.push(sb.from("form_assignments").delete().eq("id", r.dataset.id));
      else if (r.dataset.id) ops.push(sb.from("form_assignments").update(rec).eq("id", r.dataset.id));
      else if (!r.dataset.del) ops.push(sb.from("form_assignments").insert(Object.assign(rec, {tenant_id: STORE.tenant_id, store_id: STORE.id, template_code: t.code})));
    }
    if (t.frequency === "on_demand" && ops.length) ops.push(sb.from("form_templates").update({frequency: "daily"}).eq("id", t.id));
    const res = await Promise.all(ops); const bad = res.find(x => x.error);
    if (bad) { $("#sf-se").textContent = errText(bad.error); return; }
    closeSheet(); say("התזמון נשמר"); setup();
  };
}

/* ---------- ניתוב ---------- */
registerModule({
  key: "safety", title: "בטיחות מזון ועקיבות",
  desc: "טפסי HACCP להיום, חתימת מנהל, פספוסים והסלמה, למבקר, ועקיבות מהספק עד המגש.",
  view: async (arg) => {
    stopCam();
    const a = arg || "";
    if (a.startsWith("fill.")) return fill(a.slice(5));
    if (a.startsWith("entry.")) { await today(); return entryView(a.slice(6)); }
    if (a === "sign") return signList();
    if (a.startsWith("history")) return historyView(a);
    if (a === "audit") return audit();
    if (a.startsWith("trace")) return trace(a.slice(6));
    if (a === "setup") return setup();
    return today();
  }
});
})();
