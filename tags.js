/* שולחן עגול – מסכי התגים בענן. העתק של מסכי התגים בחנות (admin_ui/app.js: mTags, mTagProd, mTagPromo...),
   אותו מראה ואותה זרימה. ההבדל היחיד: במקום לקרוא לשרת בחנות, כל פעולה נשמרת בענן כמשימה
   (member_tag_task), והמחשב בחנות מבצע אותה מיד (פעמון, 0111; בלעדיו – תוך כחצי דקה) דרך אותו קוד בדיוק. מה כל תג מציג –
   מהתמונה שהמחשב בחנות שולח (report:tags). */
"use strict";
const q1 = (s, el = document) => el.querySelector(s), qa = (s, el = document) => [...el.querySelectorAll(s)];
const money = v => v == null ? "" : (v / 100).toFixed(2);
function toast(t) { const el = $("#toast"); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, 3500); }
const canPromo = () => ["owner", "manager"].includes(ROLE);

/* ---------- נתונים: מוצרים ותמונת התגים מהחנות ---------- */
let TP = null, TAGS = null, PTS = null;
async function tProducts() {
  if (TP) return TP;
  const all = await loadProducts();
  return (TP = all.map(p => ({plu: p.plu, name: pname(p), price: p.pos && p.pos.price, group: p.store && p.store.group, barcode: p.barcode})));
}
async function loadTags(force) {
  if (TAGS && !force) return TAGS;
  const {data} = await sb.from("agent_reports").select("body,at").eq("store_id", STORE.id).eq("kind", "report:tags").order("at", {ascending: false}).limit(1);
  TAGS = null;
  try { if (data && data[0]) TAGS = Object.assign(JSON.parse(data[0].body.text), {sent: data[0].at}); } catch (e) { /* ריק */ }
  TAGS = TAGS || {tagmap: {}, esl_assign: true, promo_tags: false, locked: {}, codes: [], links: {}};
  PTS = TAGS.ptags || null;
  return TAGS;
}
/* מה התג מציג – כמו /api/esl/tag בחנות, מהתמונה האחרונה */
function tagLookup(t) {
  const item = (TAGS.tagmap || {})[t] || null, out = {tag: t, item};
  if (TAGS.promo_tags) {
    out.locked = (TAGS.locked || {})[t] || null;
    const p = PTS && PTS.promos.find(x => x.tags.some(y => y.tag === t));
    out.promo_link = (TAGS.links || {})[t] || (p ? {promo_id: p.promo_id, location: p.tags.find(y => y.tag === t).location} : null);
    if (item && (TAGS.codes || []).includes(item)) out.promo_code = true;
  }
  return out;
}
/* המתנה למשימה בחנות (0111 – פעמון): מאזינים לערוץ task-<מזהה> ב-Realtime, וברגע שהמצב משתנה קוראים את
   התוצאה (select רגיל עם RLS – בערוץ עצמו אין שום נתון). גיבוי: בדיקה כל 2 שניות עד שהערוץ מחובר, ואחר כך
   כל 6 שניות. בלי Realtime (או לפני שהמיגרציה רצה) – בדיוק כמו קודם. משותף לכל המסכים: window.saTaskWait.
   מחזיר את השורה ({state, result}) או את האחרונה שנקראה כשנגמר הזמן. onState(state) – לכל שינוי מצב. */
const TASK_FINAL = ["done", "reported", "failed", "rejected"];
function saTaskWait(id, {secs = 120, onState} = {}) {
  return new Promise(resolve => {
    let fin = false, ch = null, timer = null, last = null, live = false, row = null;
    const end = Date.now() + secs * 1000;
    const note = st => { if (st && st !== last) { last = st; try { onState && onState(st); } catch (_) {} } };
    const finish = () => { if (fin) return; fin = true; clearTimeout(timer); if (ch) { try { sb.removeChannel(ch); } catch (_) {} } resolve(row); };
    const check = async () => {
      if (fin) return;
      try { const {data} = await sb.from("agent_tasks").select("state,result").eq("id", id).maybeSingle(); if (data) row = data; } catch (_) {}
      if (row) note(row.state);
      if ((row && TASK_FINAL.includes(row.state)) || Date.now() >= end) finish();
    };
    const loop = async () => { await check(); if (!fin) timer = setTimeout(loop, live ? 6000 : 2000); };
    try {
      ch = sb.channel("task-" + id)
        .on("broadcast", {event: "state"}, m => { const st = m && m.payload && m.payload.state; note(st); if (TASK_FINAL.includes(st)) check(); })
        .subscribe(s => { if (s === "SUBSCRIBED") { live = true; check(); } });
    } catch (_) { ch = null; }
    timer = setTimeout(loop, 700);
  });
}
window.saTaskWait = saTaskWait;
function taskOutcome(r) {
  const st = r && r.state, res = (r && r.result) || {};
  if (st === "done") return Object.assign({ok: true}, res);
  if (st === "failed" || st === "rejected") return Object.assign({}, res, {ok: false, msg: res.msg || res.error || "לא בוצע"});
  return null;
}
/* פעולה → משימה בענן → מחכים שהמחשב בחנות יבצע */
async function runTask(kind, payload) {
  const {data, error} = await sb.rpc("member_tag_task", {p_store_id: STORE.id, p_kind: kind, p_payload: payload});
  if (error) return {ok: false, msg: error.message};
  return taskOutcome(await saTaskWait(data.id, {secs: 120}))
    || {ok: false, msg: "המחשב בחנות לא ענה. המשימה תבוצע כשיתחבר (עד 30 דקות)", pending: true};
}
/* שליחה בלי לחכות (אפי 01/12): המשימה יוצאת לחנות, המשתמש ממשיך לתג הבא, והתוצאה מגיעה כהודעה כשהיא מוכנה */
const BG = {n: 0};
async function sendTaskBg(kind, payload, label, onDone) {
  const {data, error} = await sb.rpc("member_tag_task", {p_store_id: STORE.id, p_kind: kind, p_payload: payload});
  if (error) return {ok: false, msg: error.message};
  BG.n++; bgDraw();
  (async () => {
    const r = taskOutcome(await saTaskWait(data.id, {secs: 180}))
      || {ok: false, msg: "המחשב בחנות לא ענה. זה יבוצע כשיתחבר (עד 30 דקות)", pending: true};
    BG.n--; bgDraw();
    try { onDone(r); } catch (_) {}
    if (!r.ok) toast(`${label}: ${r.msg || "לא הצליח"}`);
  })();
  return {ok: true};
}
/* פס קטן למעלה: כמה פעולות עוד בדרך לחנות */
function bgDraw() {
  let el = document.getElementById("tagsBg");
  if (!el) { el = document.createElement("div"); el.id = "tagsBg"; el.className = "cloud-wait"; el.setAttribute("role", "status");
    el.style.cssText = "position:sticky;top:0;z-index:5;padding:6px 10px;background:var(--card);border-bottom:1px solid var(--rule);font-size:14px"; }
  const v = document.getElementById("v");
  if (BG.n > 0 && v && !v.contains(el)) v.prepend(el);
  el.textContent = BG.n > 0 ? `בדרך לחנות: ${BG.n} פעולות – אפשר להמשיך לעבוד` : "";
  el.hidden = BG.n === 0;
}

/* ---------- ניתוב: #tags / #tags:prod / #tags:promo ---------- */
async function tags(sec) {
  camStop();
  const v = $("#v");
  v.innerHTML = `<div class="mob" id="mob"><div class="empty">טוען…</div></div>`;
  const box = $("#mob");
  const body = html => { box.innerHTML = html; };
  try {
    await loadTags(true);
    if (sec === "prod") return await mTagProd(body);
    if (sec === "promo") return await mTagPromo(body);
    if (sec === "nfc") return await mTagNfcTest(body);
    return mTags(body);
  } catch (e) { body(`<p class="tag-err">${esc(e.message)}</p>`); }
}
window.addEventListener("hashchange", () => { if (!location.hash.startsWith("#tags")) camStop(); });

/* תגי מחיר ומבצעים: שתי קוביות – שיוך תג למוצר / שיוך תג למבצע */
const ICON_TAG = `<svg viewBox="0 0 64 64" aria-hidden="true" class="ico"><path d="M8 30V10a2 2 0 0 1 2-2h20l26 26-22 22z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><circle cx="19" cy="19" r="4" fill="none" stroke="currentColor" stroke-width="3"/><path d="M27 37l9-9M32 42l9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>`;
const ICON_PROMO = `<svg viewBox="0 0 64 64" aria-hidden="true" class="ico"><path d="M8 30V10a2 2 0 0 1 2-2h20l26 26-22 22z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><circle cx="19" cy="19" r="4" fill="none" stroke="currentColor" stroke-width="3"/><path d="M28 42l12-14" stroke="var(--amber)" stroke-width="3.5" stroke-linecap="round"/><circle cx="29" cy="31" r="3" fill="var(--amber)"/><circle cx="39" cy="40" r="3" fill="var(--amber)"/></svg>`;
const ICON_NFC = `<svg viewBox="0 0 24 24" aria-hidden="true" class="ico-s"><path d="M6 8a8 8 0 0 1 0 8M10 5.5a12 12 0 0 1 0 13M14 3a16 16 0 0 1 0 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
const ICON_LOCK =`<svg viewBox="0 0 24 24" aria-hidden="true" class="ico-s"><rect x="5" y="11" width="14" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
const ICON_DESIGN = `<svg viewBox="0 0 64 64" aria-hidden="true" class="ico"><rect x="8" y="14" width="40" height="30" rx="1" fill="none" stroke="currentColor" stroke-width="3"/><path d="M15 24h18M15 32h12" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M52 18l6 6-18 18h-6v-6z" fill="none" stroke="var(--amber)" stroke-width="3" stroke-linejoin="round"/></svg>`;
function mTags(body) {
  const tg = TAGS.esl_assign !== false, pt = TAGS.promo_tags && canPromo();
  body(`<div class="cubes">
      ${tg ? `<a class="cube" href="#tags:prod">${ICON_TAG}<b>שיוך תג למוצר</b><span>סורקים מוצר ותג – התג מציג את המוצר והמחיר מהקופה</span></a>` : ""}
      ${pt ? `<a class="cube" href="#tags:promo">${ICON_PROMO}<b>שיוך תג למבצע</b><span>המבצעים מהקופה – מחליפים, מוסיפים או מסירים תג</span></a>` : ""}
      <div class="cube soon" aria-disabled="true">${ICON_DESIGN}<b>עיצוב תגים</b><span class="pill">בקרוב</span></div>
    </div>${tqHtml()}
    <p class="cloud-wait">מהענן: כל שיוך נשלח למחשב בחנות ומתבצע תוך כדקה.${TAGS.sent ? ` מצב התגים עודכן ${when(TAGS.sent)}.` : " עוד לא התקבל מצב התגים מהחנות."}</p>
    ${tg && (nfcOk() || /Android/i.test(navigator.userAgent || "")) ? `<p class="cloud-wait"><a href="#tags:nfc">בדיקת NFC – הצמדת הטלפון לתג</a></p>` : ""}`);
}

/* ---------- NFC: זיהוי תג בהצמדת הטלפון (0112, אפי 01/12) ----------
   Web NFC – רק כרום באנדרואיד, רק ב-https, רק כשהמסך דלוק והדף פתוח בחזית. אייפון – לא נתמך (הכפתור לא מוצג).
   מכל הצמדה מקבלים serialNumber (ה-UID של שבב ה-NFC) ורשומות NDEF אם יש. איך מגיעים ממנו למספר התג:
     1. מיפוי שנלמד (טבלה esl_nfc בענן, לכל סניף) – UID → מספר תג.
     2. אם ב-NDEF כתוב מספר תג (9 ספרות, או ברקוד 12) – משתמשים בו (עדיפות למספר שהחנות מכירה).
     3. אחרת – "לימוד": סורקים פעם אחת את הברקוד של התג, והמיפוי נשמר לכל הטלפונים של החנות. */
const nfcOk = () => "NDEFReader" in window && window.isSecureContext;
let NFCMAP = null, NFC_NOTABLE = false;
async function loadNfcMap(force) {
  if (NFCMAP && !force) return NFCMAP;
  NFCMAP = {};
  const {data, error} = await sb.from("esl_nfc").select("uid,tag").eq("store_id", STORE.id);
  NFC_NOTABLE = !!error;                                   // לפני שהמיגרציה רצה – בלי מיפוי ובלי לימוד
  (data || []).forEach(r => NFCMAP[r.uid] = r.tag);
  return NFCMAP;
}
const nfcUid = s => { const h = String(s || "").replace(/[^0-9a-f]/gi, "").toLowerCase(); return h.length >= 8 && h.length % 2 === 0 ? h.match(/../g).join(":") : ""; };
const hexOf = (dv, max = 64) => { if (!dv) return ""; const b = new Uint8Array(dv.buffer, dv.byteOffset, Math.min(dv.byteLength, max)); return [...b].map(x => x.toString(16).padStart(2, "0")).join(" ") + (dv.byteLength > max ? " …" : ""); };
/* רשומת NDEF → אובייקט פשוט (סוג, טקסט אם אפשר, hex של ההתחלה) */
function nfcRec(r) {
  const o = {type: r.recordType, media: r.mediaType || "", id: r.id || "", enc: r.encoding || "", lang: r.lang || "", len: r.data ? r.data.byteLength : 0};
  try {
    if (r.data && ["text", "url", "absolute-url"].includes(r.recordType)) o.text = new TextDecoder(r.encoding || "utf-8").decode(r.data);
    else if (r.data && /^(text\/|application\/(json|xml))/.test(r.mediaType || "")) o.text = new TextDecoder().decode(r.data);
    else if (r.recordType === "smart-poster" && r.toRecords) o.sub = r.toRecords().map(nfcRec);
  } catch (_) { /* לא טקסט */ }
  if (r.data && o.text == null) o.hex = hexOf(r.data);
  return o;
}
const nfcTexts = recs => recs.flatMap(r => [r.text || "", r.id || "", ...(r.sub ? nfcTexts(r.sub) : [])]).filter(Boolean);
/* מספר תג מתוך ה-NDEF, אם יש: מעדיפים מספר שהחנות מכירה (tagmap) */
function nfcTagFromNdef(recs) {
  const nums = nfcTexts(recs).join(" ").match(/\d{9,12}/g) || [];
  const ids = [...new Set(nums.map(n => n.length === 12 ? n.slice(-9) : n.length === 9 ? n : "").filter(Boolean))];
  const known = ids.filter(t => TAGS && TAGS.tagmap && TAGS.tagmap[t]);
  return known[0] || (ids.length === 1 ? ids[0] : "");
}
/* הצמדה → {uid, recs, tag, how} */
function nfcResolve(ev) {
  const uid = nfcUid(ev.serialNumber), recs = [...((ev.message && ev.message.records) || [])].map(nfcRec);
  let tag = "", how = "";
  if (uid && NFCMAP && NFCMAP[uid]) { tag = NFCMAP[uid]; how = "learned"; }
  else { tag = nfcTagFromNdef(recs); if (tag) how = "ndef"; }
  return {uid, serial: ev.serialNumber || "", recs, tag, how};
}
async function nfcLearn(uid, tag, recs) {
  const {data, error} = await sb.rpc("esl_nfc_learn", {p_store_id: STORE.id, p_uid: uid, p_tag: tag, p_ndef: JSON.stringify(recs || []).slice(0, 500)});
  if (error) return {ok: false, msg: error.message};
  if (NFCMAP) { Object.keys(NFCMAP).forEach(k => { if (NFCMAP[k] === data.tag) delete NFCMAP[k]; }); NFCMAP[data.uid] = data.tag; }
  return data;
}
/* קורא NFC שרץ עד camStop (מעבר מסך). onRead(ev) לכל הצמדה. חייב להתחיל מלחיצה (הרשאה בפעם הראשונה).
   readingerror = הטלפון הרגיש תג, אבל כרום לא הצליח לקרוא ממנו NDEF. כך נראה תג שאינו בפורמט NDEF (אפליקציית NFC
   רגילה כן תראה את ה-UID שלו, כי היא קוראת את השבב ישירות; Web NFC לא יכול). אין בו serialNumber. */
async function nfcStart(onRead, onErr) {
  const ac = new AbortController(), rd = new NDEFReader();
  rd.onreading = ev => { if (navigator.vibrate) navigator.vibrate([40, 40, 40]); onRead(ev); };
  rd.onreadingerror = ev => { if (navigator.vibrate) navigator.vibrate(200); onErr(ev); };
  await rd.scan({signal: ac.signal});
  return () => ac.abort();
}
/* למה אין NFC בדפדפן הזה (ריק = יש) */
function nfcWhy() {
  const u = navigator.userAgent || "";
  if (/iPhone|iPad|iPod/i.test(u)) return "באייפון אתרים לא יכולים לקרוא NFC – רק סריקת ברקוד";
  if (!window.isSecureContext) return "צריך לפתוח את האפליקציה בכתובת המאובטחת (https)";
  if (!("NDEFReader" in window)) return notChrome() ? "הדפדפן הזה לא קורא NFC – לפתוח את האפליקציה בכרום" : /Android/i.test(u) ? "הדפדפן לא קורא NFC – לעדכן את כרום" : "NFC עובד רק בטלפון אנדרואיד עם כרום";
  return "";
}
/* כפתור "הצמד לתג" בתוך camBox + שורת אבחון (לצילום מסך). onTag(tag) – אותו מסלול כמו ברקוד של תג.
   onRaw(r) לכל קריאה, ו-onRaw({event:"error"}) לכל שגיאת קריאה. */
function nfcButton(el, cam, onTag, onRaw, force) {
  const why = nfcWhy();
  if (why) {                                                // באנדרואיד (או במסך הבדיקה) – אומרים למה אין, לא מסתירים
    if (force || /Android/i.test(navigator.userAgent || "")) el.insertAdjacentHTML("beforeend", `<div class="nfc"><div class="nfc-d num">NFC: לא נתמך – ${esc(why)}</div></div>`);
    return;
  }
  el.insertAdjacentHTML("beforeend", `<div class="nfc"><button class="btn nfc-b" type="button">${ICON_NFC} הצמד לתג (NFC)</button><div class="nfc-s" aria-live="polite"></div><div class="nfc-d num" aria-live="polite"></div></div>`);
  const box = q1(".nfc", el), btn = q1(".nfc-b", box), st = q1(".nfc-s", box), dg = q1(".nfc-d", box);
  const say = (h, cls = "") => { st.innerHTML = h; st.className = "nfc-s " + cls; };
  const D = {state: "כבוי – ללחוץ על הכפתור", reads: 0, errs: 0, last: "", perm: ""};
  const diag = () => { dg.textContent = `NFC: ${D.state} · קריאות ${D.reads} · שגיאות ${D.errs}${D.last ? " · אחרון: " + D.last : ""}${D.perm ? " · הרשאה: " + D.perm : ""}`; };
  const perm = async () => { try { const p = await navigator.permissions.query({name: "nfc"}); D.perm = {granted: "מאושר", denied: "חסום", prompt: "לא נשאל"}[p.state] || p.state; } catch (_) { D.perm = ""; } diag(); };
  diag(); perm();
  btn.onclick = async () => {
    if (cam.nfcStop) return;
    btn.disabled = true; D.state = "מפעיל…"; diag();
    // scan() חייב לצאת מיד מהלחיצה: כרום מאשר בקשת הרשאה רק בשניות הראשונות אחרי לחיצה. המתנה לרשת קודם
    // (טעינת המיפוי) גרמה ל-"NFC permission request denied" בלי לשאול בכלל (צילום אפי 03/12). המיפוי נטען במקביל.
    const mapP = loadNfcMap().catch(() => null);
    try {
      cam.nfcStop = await nfcStart(async ev => {
        await mapP;
        const r = nfcResolve(ev);
        D.reads++; D.state = "ממתין"; D.last = r.uid ? "UID " + r.uid + (r.recs.length ? ` + ${r.recs.length} רשומות` : " בלי רשומות") : "בלי UID"; diag();
        try { onRaw && onRaw(r); } catch (_) {}
        if (r.tag) { cam.learn = null; say(`זוהה תג <b class="num">${esc(r.tag)}</b>${r.how === "ndef" ? " (מתוך ה-NFC)" : ""}`, "ok"); return onTag(r.tag); }
        if (!r.uid) return say("הטלפון לא קיבל מספר מהתג. אפשר לסרוק את הברקוד", "bad");
        if (NFC_NOTABLE) return say(`התג עוד לא מוכר (NFC <span class="num">${esc(r.uid)}</span>). הלימוד עוד לא פעיל – לסרוק את הברקוד`, "bad");
        cam.learn = r;
        say(`תג חדש ל-NFC. <b>עכשיו סורקים את הברקוד שעל אותו תג</b> – ומהפעם הבאה הצמדה תספיק`, "warn");
      }, () => {
        D.errs++; D.state = "ממתין"; D.last = "שגיאת קריאה (התג לא NDEF?)"; diag();
        try { onRaw && onRaw({event: "error", n: D.errs}); } catch (_) {}
        say(D.errs < 2 ? "הטלפון הרגיש את התג אבל לא הצליח לקרוא אותו. להצמיד שוב ולהחזיק 2 שניות בלי לזוז"
          : "<b>התג הזה לא בפורמט שהדפדפן יודע לקרוא (NDEF).</b> אפליקציית NFC רגילה קוראת את השבב ישירות – אתר לא יכול. בתג הזה לסרוק את הברקוד", "bad");
      });
      D.state = "ממתין להצמדה"; diag(); perm();
      btn.innerHTML = `${ICON_NFC} מחכה להצמדה – הגב של הטלפון אל התג`;
      btn.classList.add("on");
      const stop = cam.stop;
      cam.stop = () => { try { cam.nfcStop(); } catch (_) {} stop(); };
    } catch (e) {
      btn.disabled = false;
      const n = e && e.name;
      D.state = "שגיאה " + (n || "") + (e && e.message ? " – " + String(e.message).slice(0, 80) : ""); diag(); perm();
      try { onRaw && onRaw({event: "start_error", name: n || "", msg: String((e && e.message) || "").slice(0, 200)}); } catch (_) {}
      say(n === "NotAllowedError" ? (D.perm === "חסום" ? "NFC חסום לאתר: בכרום ⋮ ← הגדרות ← הגדרות אתר ← NFC ← לאפשר" : "כרום לא שאל על NFC. ללחוץ שוב על הכפתור ולאשר. אם לא נשאלים – בכרום ⋮ ← הגדרות ← הגדרות אתר ← NFC ← לאפשר")
        : n === "NotReadableError" ? "ה-NFC בטלפון כבוי – להדליק בהגדרות (חיבורים → NFC)"
        : n === "NotSupportedError" ? "בטלפון הזה אין NFC, או שהוא כבוי" : "NFC לא זמין: " + esc(e.message || n), "bad");
    }
  };
}
/* ברקוד של תג שנסרק בזמן לימוד → שומרים UID → תג, וממשיכים כרגיל */
async function nfcMaybeLearn(cam, tag, el) {
  const r = cam && cam.learn;
  if (!r || !tag) return;
  cam.learn = null;
  const st = q1(".nfc-s", el), out = await nfcLearn(r.uid, tag, r.recs);
  if (st) { st.className = "nfc-s " + (out.ok ? "ok" : "bad");
    st.innerHTML = out.ok ? `נלמד: NFC <span class="num">${esc(out.uid)}</span> = תג <b class="num">${esc(out.tag)}</b>${out.replaced_tag ? ` (היה תג ${esc(out.replaced_tag)})` : ""}` : "הלימוד לא נשמר: " + esc(out.msg); }
}

/* ---------- בדיקת NFC: מציג כל מה שנקרא מהתג, ושומר ביומן בענן (esl_nfc_reads) ---------- */
async function mTagNfcTest(body) {
  body(`<div class="tscan"><div class="pc-sub"><button class="link" type="button" id="nfback">← תגים</button><b>בדיקת NFC</b></div>
    ${nfcOk() ? `<p class="mob-note">1. לוחצים "הצמד לתג" ומאשרים NFC.<br>2. מצמידים את גב הטלפון לתג ומחזיקים 2 שניות.<br>3. אם כתוב "תג חדש" – סורקים את הברקוד של אותו תג.<br>4. מצלמים את השורה האפורה "NFC: …" ושולחים. אם המספרים בה לא זזו אחרי הצמדה – הדפדפן לא מקבל את התג בכלל.</p>`
      : `<p class="tag-err">${esc(nfcWhy())}</p><p class="nfc-d num">NFC: לא נתמך · ${esc((navigator.userAgent || "").replace(/^Mozilla\/5\.0 /, "").slice(0, 140))}</p>`}
    <div id="nfcam"></div><div id="nflog" class="mob-list"></div></div>`);
  $("#nfback").onclick = () => { location.hash = "#tags"; };
  if (!nfcOk()) return;
  await tProducts();
  const log = $("#nflog");
  const show = (r, saved) => {
    const t = r.tag ? tagNowText(tagLookup(r.tag)).txt : "";
    log.insertAdjacentHTML("afterbegin", `<div class="mcard nfc-r">
      <span class="mut num">${new Date().toLocaleTimeString("he-IL")}${saved ? " · נשמר ביומן" : ""}</span>
      <span>מספר NFC (UID): <b class="num" dir="ltr">${esc(r.serial || "— אין —")}</b></span>
      <span>תג: ${r.tag ? `<b class="num">${esc(r.tag)}</b> · ${r.how === "learned" ? "מהלימוד" : "מתוך ה-NFC"}${t ? " · " + esc(t) : ""}` : `<span class="mut">לא מזוהה</span>`}</span>
      <span>רשומות NDEF: <b class="num">${r.recs.length}</b></span>
      ${r.recs.map((x, i) => `<pre class="nfc-pre" dir="ltr">${esc(JSON.stringify(Object.assign({n: i + 1}, x), null, 1))}</pre>`).join("")}</div>`);
  };
  const cam = camBox($("#nfcam"), c => { const t = tagIdOf(c); if (t) toast(`ברקוד תג ${t}`); }, "לימוד: מכוונים את הברקוד של התג לתוך המסגרת", {nfc: true});
  const orig = cam.onRaw;
  cam.onRaw = async r => {
    const ua = navigator.userAgent.slice(0, 200);
    const rec = r.event ? Object.assign({ua}, r) : {event: "read", uid: r.uid, serial: r.serial, records: r.recs, tag: r.tag, how: r.how, ua};
    let saved = false;
    try { const {error} = await sb.rpc("esl_nfc_log", {p_store_id: STORE.id, p_body: rec}); saved = !error; } catch (_) {}
    if (r.event) log.insertAdjacentHTML("afterbegin", `<div class="mcard nfc-r"><span class="mut num">${new Date().toLocaleTimeString("he-IL")}${saved ? " · נשמר ביומן" : ""}</span>
      <span class="tag-err">${r.event === "error" ? `שגיאת קריאה מס' <span class="num">${r.n}</span> – הטלפון הרגיש תג, הדפדפן לא קרא ממנו NDEF` : `ה-NFC לא הופעל: ${esc(r.name)} ${esc(r.msg)}`}</span></div>`);
    else show(r, saved);
    if (orig) orig(r);
  };
}

/* ---------- מצלמה קטנה עם מסגרת: מזהים ברקוד רק בתוך המסגרת ---------- */
let CAM = null;
function camStop() { if (CAM) { CAM.stop(); CAM = null; } }

/* ---------- סורק מובנה (מסופון; אפי 03/12: "יש סורק ברקוד מובנה וכשהמצלמה פתוחה הוא לא נותן לסרוק") ----------
   סורק מובנה "מקליד" את הברקוד כמו מקלדת, מהר מאוד, ובסוף Enter. במצב "יש לי סורק מובנה" (נשמר במכשיר; במכשיר
   המשותף – דלוק כברירת מחדל) המצלמה לא נפתחת לבד, כדי שלא תתפוס את הסורק, ובמקומה שדה סריקה עם פוקוס קבוע.
   בנוסף – בכל מצב – מאזין להקלדה מהירה בכל הדף: רצף של 4+ תווים, פחות מ-50ms בין תו לתו, ואחריו Enter
   (או 6+ תווים ושקט) = סריקה. הברקוד נקלט גם בלי פוקוס, ואם נפל לתוך שדה אחר – השדה מוחזר למה שהיה. */
const wedgeOn = () => { const v = camPref.get("wedge"); if (v === "1") return true; if (v === "0") return false; return !!(window.TEAM && TEAM.kiosk && TEAM.kiosk()); };
const WEDGE = {buf: "", t0: 0, last: 0, el: null, val: null, timer: 0};
function wedgeReset() { WEDGE.buf = ""; WEDGE.el = null; WEDGE.val = null; clearTimeout(WEDGE.timer); }
function wedgeFire() {
  const code = WEDGE.buf, el = WEDGE.el, val = WEDGE.val;
  wedgeReset();
  if (el && val != null && el.value !== val) { el.value = val; el.dispatchEvent(new Event("input", {bubbles: true})); }   // לא להשאיר את הברקוד בשדה אחר
  if (CAM && CAM.scan) CAM.scan(code, "wedge");
}
document.addEventListener("keydown", e => {
  if (!CAM || !CAM.scan) return;
  const t = e.target, now = performance.now();
  if (t && t.classList && t.classList.contains("scan-in")) return;                 // שדה הסריקה שלנו – מטופל שם
  if (e.key === "Enter") {
    const n = WEDGE.buf.length, fast = n >= 4 && now - WEDGE.last < 120 && (WEDGE.last - WEDGE.t0) / Math.max(1, n - 1) < 50;
    if (fast) { e.preventDefault(); e.stopPropagation(); wedgeFire(); } else wedgeReset();
    return;
  }
  if (!e.key || e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) { if (e.key !== "Shift") wedgeReset(); return; }
  if (!WEDGE.buf || now - WEDGE.last > 50) {                                        // רצף חדש
    wedgeReset(); WEDGE.t0 = now;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) { WEDGE.el = t; WEDGE.val = t.value; }
  }
  WEDGE.buf += e.key; WEDGE.last = now;
  clearTimeout(WEDGE.timer);
  WEDGE.timer = setTimeout(() => {                                                    // סורק בלי Enter: 6+ תווים מהירים ושקט
    const n = WEDGE.buf.length;
    if (n >= 6 && (WEDGE.last - WEDGE.t0) / (n - 1) < 35) wedgeFire(); else wedgeReset();
  }, 180);
}, true);

/* opts.nfc – כפתור "הצמד לתג" ושורת האבחון. רק במסכי התגים; בייצור/קבלה/מלאי/בטיחות – לא (אפי 03/12). */
function camBox(host, onCode, hint, opts = {}) {
  camStop();
  const wedge = wedgeOn(), kbd = camPref.get("kbd") === "1";
  // הכול בתוך עטיפה אחת: מסך הייצור מעביר את ילדי המכולה למכולה חדשה בכל ציור מחדש, והעטיפה עוברת שלמה
  // אפי 03/12 (.15): במסופון הסריקה לא נקלטה, אבל בשדה שנגעו בו – כן. סורקים באנדרואיד מכניסים את הטקסט דרך המקלדת
  // של המכשיר, רק לשדה עם פוקוס. לכן: שורת מצב שמראה אם השדה מוכן, נגיעה בכל מקום מחזירה אליו, וכפתור "מקלדת".
  host.innerHTML = `<div class="cam-wrap${wedge ? " wedge" : ""}">
    ${wedge ? `<div class="scan-w"><form class="scan-f"><input class="scan-in" inputmode="${kbd ? "text" : "none"}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="done"
        placeholder="סורקים בסורק של המכשיר…" aria-label="סריקה בסורק המובנה"></form>
      <button class="btn" type="button" data-camopen>פתח מצלמה</button></div>
      <div class="scan-st"><span class="scan-s"></span><button class="btn scan-kb${kbd ? " on" : ""}" type="button" data-kbd>מקלדת</button></div>` : ""}
    <div class="cam"${wedge ? " hidden" : ""}><video playsinline muted></video><div class="cam-frame"></div><div class="cam-hint">${esc(hint)}</div></div>
    <form class="cam-man"><input inputmode="numeric" autocomplete="off" placeholder="או להקליד מספר" aria-label="הקלדה ידנית של ברקוד"><button class="btn" type="submit">הוספה</button></form>
    <label class="scan-tg"><input type="checkbox"${wedge ? " checked" : ""}> יש לי סורק ברקוד מובנה (מסופון)</label></div>`;
  const el = host.firstElementChild;
  const video = q1("video", el), frame = q1(".cam-frame", el), man = q1(".cam-man", el);
  let stream = null, alive = true, last = "", lastAt = 0, camTok = null;
  const hit = (v, src) => {
    v = String(v || "").trim();
    if (!v) return;
    if (src === "cam" && v === last && Date.now() - lastAt < 2500) return;          // אותו ברקוד שוב ושוב מהמצלמה – פעם אחת
    last = v; lastAt = Date.now();
    if (navigator.vibrate) navigator.vibrate(60);
    if (cam.learn && tagIdOf(v)) nfcMaybeLearn(cam, tagIdOf(v), el);   // לימוד NFC: הברקוד של התג שהוצמד
    if (src === "cam" && wedge) camClose();                              // במצב סורק מובנה – המצלמה נסגרת אחרי סריקה
    onCode(v);
  };
  man.onsubmit = e => { e.preventDefault(); const i = q1("input", man); const v = i.value.trim(); i.value = ""; last = ""; if (v) hit(v, "man"); };
  const cam = {stop() { alive = false; camTok = null; camKill(cam.stream); if (stream && stream !== cam.stream) camKill(stream); },
               learn: null, onRaw: null, stream: null, root: el, scan: (v, src) => hit(v, src || "wedge")};
  CAM = cam;
  q1(".scan-tg input", el).onchange = e => { camPref.set("wedge", e.target.checked ? "1" : "0"); if (CAM === cam && el.parentNode) camBox(el.parentNode, onCode, hint, opts); };
  if (opts.nfc) nfcButton(el, cam, t => { last = ""; hit(t, "nfc"); }, r => cam.onRaw && cam.onRaw(r));
  // שדה הסריקה: פוקוס קבוע (בלי לגנוב משדה אחר שהמשתמש בחר), Enter או רצף מהיר ושקט = סריקה
  const sin = q1(".scan-in", el);
  if (sin) {
    let t0 = 0, tm = 0;
    const take = () => { clearTimeout(tm); const v = sin.value.trim(); sin.value = ""; t0 = 0; if (v) hit(v, "wedge"); };
    q1(".scan-f", el).onsubmit = e => { e.preventDefault(); take(); };
    sin.addEventListener("input", () => {
      const now = performance.now(); if (!t0) t0 = now;
      clearTimeout(tm);
      tm = setTimeout(() => { const n = sin.value.trim().length; if (n >= 6 && (performance.now() - 180 - t0) / n < 35) take(); else if (!n) t0 = 0; }, 180);
    });
    const st = q1(".scan-s", el), stw = q1(".scan-st", el);
    const show = () => {                                                               // שורת מצב: מוכן / לגעת בשדה
      const ok = document.activeElement === sin;
      stw.classList.toggle("ok", ok);
      st.textContent = ok ? "✓ מוכן – סורקים בכפתור של הסורק" : "לגעת בשדה הכתום ואז לסרוק";
    };
    const grab = () => { if (CAM === cam && el.isConnected) { sin.focus({preventScroll: true}); show(); } };
    const refocus = () => setTimeout(() => {
      if (CAM !== cam || !el.isConnected) return;
      const a = document.activeElement;
      if (!a || a === document.body || a === sin) grab(); else show();
    }, 250);
    sin.addEventListener("blur", () => { show(); refocus(); });
    sin.addEventListener("focus", show);
    el.addEventListener("click", e => { if (!e.target.closest("input,button,select,textarea,label,a")) grab(); });
    stw.addEventListener("click", e => { if (!e.target.closest("[data-kbd]")) grab(); });
    // חזרה למסך / לאפליקציה – הפוקוס חוזר לשדה (אם לא נבחר שדה אחר)
    const back = () => { if (CAM !== cam || !el.isConnected) return removeEventListener("focus", back), document.removeEventListener("visibilitychange", back);
                         if (!document.hidden) refocus(); };
    addEventListener("focus", back); document.addEventListener("visibilitychange", back);
    // "מקלדת": inputmode רגיל, למקרה שהסורק של המכשיר לא כותב לשדה בלי מקלדת, או כדי להקליד ביד. נשמר במכשיר.
    q1("[data-kbd]", el).onclick = e => {
      const on = sin.getAttribute("inputmode") === "none";
      sin.setAttribute("inputmode", on ? "text" : "none"); camPref.set("kbd", on ? "1" : "0");
      e.currentTarget.classList.toggle("on", on);
      sin.blur(); sin.focus({preventScroll: true}); show();                            // בתוך הלחיצה – כך המקלדת נפתחת/נסגרת
    };
    setTimeout(grab, 50);
    show();
  }
  const off = msg => { q1(".cam", el).classList.add("off"); q1(".cam-hint", el).textContent = msg; };
  if (!window.isSecureContext) { off("המצלמה עובדת רק בחיבור המאובטח (https). אפשר להקליד מספר"); return cam; }
  if (!("BarcodeDetector" in window)) { off(notChrome() ? "הדפדפן הזה לא סורק. לפתוח את האפליקציה בכרום. אפשר להקליד מספר" : "הדפדפן הזה לא סורק (באנדרואיד – כרום). אפשר להקליד מספר"); if (wedge) q1(".cam", el).hidden = true; const b = q1("[data-camopen]", el); if (b) b.hidden = true; return cam; }
  if (notChrome()) q1(".cam", el).insertAdjacentHTML("afterend", `<p class="cam-note">מומלץ לפתוח את האפליקציה בכרום – שם הסריקה הכי טובה</p>`);
  // מצב סורק מובנה: מצלמה רק בלחיצה, ונסגרת אחרי סריקה
  function camClose() {
    camTok = null; camKill(cam.stream); cam.stream = null;
    const c = q1(".cam", el); if (c) { c.hidden = true; c.classList.remove("off"); }
    const ctl = q1(".cam-ctl", el); if (ctl) ctl.remove();
    const b = q1("[data-camopen]", el); if (b) b.textContent = "פתח מצלמה";
    if (sin) sin.focus({preventScroll: true});
  }
  const ob = q1("[data-camopen]", el);
  if (ob) ob.onclick = () => { if (camTok) return camClose(); q1(".cam", el).hidden = false; ob.textContent = "סגור מצלמה"; startCam(); };
  if (!wedge) startCam();
  return cam;
  function startCam() {
  const tok = camTok = {};
  const live = () => alive && camTok === tok;
  (async () => {
    try {
      stream = await camOpen(video, live, cam, el);
      if (!stream) return;
      const det = new BarcodeDetector({formats: await BarcodeDetector.getSupportedFormats()});
      const cv = document.createElement("canvas"), cx = cv.getContext("2d", {willReadFrequently: true});
      const loop = async () => {
        if (!live()) return;
        try {
          const vw = video.videoWidth, vh = video.videoHeight;
          if (vw && vh) {
            const vr = video.getBoundingClientRect(), fr = frame.getBoundingClientRect();
            const sc = Math.max(vr.width / vw, vr.height / vh), ox = (vw * sc - vr.width) / 2, oy = (vh * sc - vr.height) / 2;
            const sx = (fr.left - vr.left + ox) / sc, sy = (fr.top - vr.top + oy) / sc, sw = fr.width / sc, sh = fr.height / sc;
            cv.width = Math.max(1, Math.round(sw)); cv.height = Math.max(1, Math.round(sh));
            cx.drawImage(video, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
            let r = await det.detect(cv);
            if (!r.length && live()) { invertCanvas(cv, cx); r = await det.detect(cv); }
            if (r.length && live()) hit(r[0].rawValue, "cam");
          }
        } catch (e) { /* פריים לא מוכן */ }
        if (live()) setTimeout(loop, 150);
      };
      loop();
    } catch (e) {
      if (!live()) return;
      const n = e && e.name;
      off(n === "NotAllowedError" ? "אין הרשאה למצלמה: בכרום ⋮ ← הגדרות ← הגדרות אתר ← מצלמה ← לאפשר. אפשר להקליד מספר"
        : n === "NotReadableError" || n === "AbortError" ? "המצלמה לא נפתחה – אולי אפליקציה אחרת משתמשת בה. לסגור אותה וללחוץ כאן כדי לנסות שוב. אפשר להקליד מספר"
        : n === "NotFoundError" || n === "OverconstrainedError" ? "לא נמצאה מצלמה מתאימה. ללחוץ כאן כדי לנסות שוב. אפשר להקליד מספר"
        : "אין גישה למצלמה: " + (e.message || n) + ". ללחוץ כאן כדי לנסות שוב. אפשר להקליד מספר");
      const box = q1(".cam", el);
      if (n !== "NotAllowedError" && box) { box.style.cursor = "pointer"; box.onclick = () => { if (CAM === cam && el.parentNode) { if (wedge) { box.onclick = null; box.classList.remove("off"); startCam(); } else camBox(el.parentNode, onCode, hint, opts); } }; }
    }
  })();
  }
}
const tagIdOf = c => { const t = String(c).replace(/\D/g, ""); return t.length === 9 ? t : t.length === 12 ? t.slice(-9) : ""; };

/* ---------- מצלמה לסריקה (אפי 03/12: "לא מצליח לעשות זום ולהתמקד על הברקוד") ----------
   משותף לכל מי שקורא ל-camBox (תגים, קבלה, ייצור, מלאי, בטיחות).
   * מצלמה אחורית ראשית: בטלפונים עם כמה מצלמות כרום לפעמים בוחר את הרחבה/מאקרו, שלא מתמקדות מקרוב.
     מעדיפים "camera2 0, facing back" (הראשית בכרום באנדרואיד), וכפתור "מצלמה" עובר בין האחוריות. הבחירה נזכרת.
   * רזולוציה 1920 כשאפשר, פוקוס רציף, זום התחלתי 2x (זום של המצלמה; אם אין – זום תצוגה, והחיתוך לזיהוי זז איתו).
   * 1x/2x/3x, פנס כשיש, והקשה על התמונה = פוקוס בנקודה. */
const notChrome = () => { const u = navigator.userAgent || ""; return /Android/i.test(u) && (!/Chrome\//.test(u) || /SamsungBrowser|MiuiBrowser|HuaweiBrowser|HeyTapBrowser|OPR\/|EdgA|YaBrowser|UCBrowser|; wv\)/.test(u)); };
const camPref = {get(k) { try { return localStorage.getItem("sa_cam_" + k); } catch (_) { return null; } },
                 set(k, v) { try { localStorage.setItem("sa_cam_" + k, v); } catch (_) {} }};
async function camBacks() {
  try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "videoinput" && !/front|user|קדמי/i.test(d.label || "")); }
  catch (_) { return []; }
}
/* פתיחה עמידה (אפי 03/12 13:35: "Could not start video source" במסך הייצור אחרי .10):
   * פתיחה אחת בכל פעם (CAMQ), וכל זרם שנשאר פתוח ממסך קודם נסגר לפני שפותחים חדש (CAMLIVE).
   * נסיגה מדורגת: מצלמה שמורה → אחורית 1920 → אחורית 1280 → אחורית בלי גודל → כל מצלמה. בין ניסיונות – הפסקה,
     כי טלפונים משחררים את המצלמה באיחור. "אין הרשאה" לא מנסים שוב.
   * פוקוס וזום רק אחרי שנפתחה (camTune → applyConstraints), אף פעם לא בבקשת הפתיחה. */
const CAMLIVE = new Set();
let CAMQ = Promise.resolve();
const camWait = ms => new Promise(r => setTimeout(r, ms));
const camKill = s => { if (s) { s.getTracks().forEach(t => t.stop()); CAMLIVE.delete(s); } };
async function camTry(list) {
  let err = null;
  for (let i = 0; i < list.length; i++) {
    try { const s = await navigator.mediaDevices.getUserMedia({video: list[i], audio: false}); CAMLIVE.add(s); return s; }
    catch (e) {
      err = e;
      if (e && (e.name === "NotAllowedError" || e.name === "SecurityError")) throw e;
      await camWait(350);
    }
  }
  throw err || new Error("camera");
}
const camLadder = deviceId => [
  ...(deviceId ? [{deviceId: {exact: deviceId}, width: {ideal: 1920}, height: {ideal: 1080}}, {deviceId: {exact: deviceId}}] : []),
  {facingMode: {ideal: "environment"}, width: {ideal: 1920}, height: {ideal: 1080}},
  {facingMode: {ideal: "environment"}, width: {ideal: 1280}},
  {facingMode: "environment"},
  true
];
function camOpen(video, alive, cam, el, deviceId) {
  const run = CAMQ.then(() => camOpen1(video, alive, cam, el, deviceId));
  CAMQ = run.catch(() => {});
  return run;
}
async function camOpen1(video, alive, cam, el, deviceId) {
  if (!alive()) return null;
  // זרמים שנשארו ממסך קודם (או מהמצלמה הקודמת במעבר) – לסגור ולחכות שהטלפון ישחרר
  const old = [...CAMLIVE];
  if (old.length) { old.forEach(camKill); cam.stream = null; await camWait(300); }
  const saved = deviceId || camPref.get("dev");
  let s;
  try { s = await camTry(camLadder(saved)); }
  catch (e) { if (saved && !deviceId) camPref.set("dev", ""); throw e; }
  if (!alive()) { camKill(s); return null; }
  const lab0 = (s.getVideoTracks()[0] || {}).label || "";
  if (saved && s.getVideoTracks()[0] && s.getVideoTracks()[0].getSettings && s.getVideoTracks()[0].getSettings().deviceId !== saved && !deviceId) camPref.set("dev", "");
  // בפעם הראשונה (בלי בחירה שמורה): אם נפתחה אחורית שאינה הראשית – מנסים לעבור לראשית. לא הצליח → חוזרים למה שעבד.
  if (!saved) {
    const backs = await camBacks();
    const main = backs.find(d => /camera2 0\b|camera 0\b/i.test(d.label || ""));
    if (main && main.deviceId && !/camera2 0\b|camera 0\b/i.test(lab0) && /back|environment|אחורי/i.test(lab0 + " " + (main.label || ""))) {
      camKill(s); await camWait(300);
      try { s = await camTry([{deviceId: {exact: main.deviceId}, width: {ideal: 1920}, height: {ideal: 1080}}, {deviceId: {exact: main.deviceId}}]); }
      catch (_) { await camWait(300); s = await camTry(camLadder(null)); }
      if (!alive()) { camKill(s); return null; }
    }
  }
  if (cam.stream && cam.stream !== s) camKill(cam.stream);
  cam.stream = s;
  video.srcObject = s; await video.play();
  await camTune(s.getVideoTracks()[0], video, cam, el);
  return s;
}
/* פוקוס, זום, פנס וכפתורים – לפי מה שהמצלמה מאפשרת */
async function camTune(track, video, cam, el) {
  const caps = (track && track.getCapabilities) ? track.getCapabilities() : {};
  const set = async c => { try { await track.applyConstraints({advanced: [c]}); return true; } catch (_) { return false; } };
  const fm = caps.focusMode || [];
  if (fm.includes("continuous")) await set({focusMode: "continuous"});
  const hw = caps.zoom && caps.zoom.max > caps.zoom.min ? caps.zoom : null;
  const zmax = hw ? Math.min(hw.max, 4) : 3;
  const levels = [1, 2, 3].filter(z => z <= zmax + 0.01 && (!hw || z >= hw.min - 0.01));
  const zoom = async z => {
    z = Math.max(1, Math.min(z, zmax));
    if (hw) { video.style.transform = ""; await set({zoom: Math.max(hw.min, z)}); }
    else video.style.transform = z > 1 ? `scale(${z})` : "";      // זום תצוגה: החיתוך לזיהוי (getBoundingClientRect) זז איתו
    cam.zoom = z; camPref.set("zoom", String(z));
    qa(".cam-ctl [data-z]", el).forEach(b => b.classList.toggle("on", +b.dataset.z === z));
  };
  const backs = (await camBacks()).filter(d => d.deviceId);
  const torch = !!caps.torch;
  const box = q1(".cam", el);
  let ctl = q1(".cam-ctl", el);
  if (!ctl) { box.insertAdjacentHTML("afterend", `<div class="cam-ctl" role="group" aria-label="מצלמה"></div>`); ctl = q1(".cam-ctl", el); }
  ctl.innerHTML = levels.map(z => `<button type="button" class="btn" data-z="${z}" aria-label="זום ${z}">${z}x</button>`).join("")
    + (torch ? `<button type="button" class="btn" data-torch aria-pressed="false">פנס</button>` : "")
    + (backs.length > 1 ? `<button type="button" class="btn" data-sw>מצלמה ${backs.findIndex(d => d.deviceId === (track.getSettings && track.getSettings().deviceId)) + 1 || 1}/${backs.length}</button>` : "");
  qa("[data-z]", ctl).forEach(b => b.onclick = () => zoom(+b.dataset.z));
  const tb = q1("[data-torch]", ctl);
  if (tb) tb.onclick = async () => { const on = tb.getAttribute("aria-pressed") !== "true"; if (await set({torch: on})) { tb.setAttribute("aria-pressed", String(on)); tb.classList.toggle("on", on); } };
  const sw = q1("[data-sw]", ctl);
  if (sw) sw.onclick = async () => {
    const cur = track.getSettings ? track.getSettings().deviceId : "", i = backs.findIndex(d => d.deviceId === cur);
    const next = backs[(i + 1) % backs.length];
    camPref.set("dev", next.deviceId);
    sw.disabled = true;
    try { await camOpen(video, () => CAM === cam, cam, el, next.deviceId); } catch (_) { sw.disabled = false; }
  };
  // הקשה על התמונה: פוקוס בנקודה (אם נתמך), ואחר כך חזרה לרציף
  box.onclick = async e => {
    const r = box.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const ring = document.createElement("span"); ring.className = "cam-tap"; ring.style.left = (x * 100) + "%"; ring.style.top = (y * 100) + "%";
    box.appendChild(ring); setTimeout(() => ring.remove(), 900);
    const c = {};
    if (caps.pointsOfInterest || "pointsOfInterest" in (track.getSettings ? track.getSettings() : {})) c.pointsOfInterest = [{x, y}];
    if (fm.includes("single-shot")) c.focusMode = "single-shot"; else if (fm.includes("manual") && fm.includes("continuous")) c.focusMode = "continuous";
    if (Object.keys(c).length) { await set(c); if (fm.includes("continuous")) setTimeout(() => set({focusMode: "continuous"}), 1500); }
  };
  const saved = +camPref.get("zoom");
  await zoom(saved >= 1 && saved <= zmax ? saved : Math.min(2, zmax));
}
function invertCanvas(cv, cx) {
  const im = cx.getImageData(0, 0, cv.width, cv.height), d = im.data;
  for (let i = 0; i < d.length; i += 4) { d[i] = 255 - d[i]; d[i + 1] = 255 - d[i + 1]; d[i + 2] = 255 - d[i + 2]; }
  cx.putImageData(im, 0, 0);
}
/* מוצר מקוד / ברקוד / שם – כמו mfind בחנות */
function mfind(q) {
  q = (q || "").trim();
  if (!q || !TP) return [];
  const digits = q.replace(/\D/g, ""), FIXED = TAGS.fixed_prefixes || ["729"];
  let code = null;
  if (/^\d{13}$/.test(q) && q.startsWith("2")) code = +q.slice(1, 7);
  else if (/^\d{8,14}$/.test(q) && FIXED.some(f => q.startsWith(f))) code = +q.slice(-6);
  return TP.filter(r => (code && r.plu === code) || (digits && digits === q && String(r.plu) === String(+q)) ||
    (/^\d+$/.test(q) && r.barcode === q) || (!/^\d+$/.test(q) && (r.name || "").includes(q))).slice(0, 30);
}
function productOf(find, code) { const r = find(code); return r.length === 1 ? r[0] : null; }

function tagNowText(r) {
  if (r.locked) return {txt: `נעול – ${r.locked}`, kind: "lock"};
  if (r.promo_link && r.promo_link.promo_id) {
    const p = PTS && PTS.promos.find(x => x.promo_id === r.promo_link.promo_id);
    return {txt: `מבצע: ${p ? p.name : "מבצע " + r.promo_link.promo_id}${r.promo_link.location ? " · " + ((PTS && PTS.locations[r.promo_link.location]) || r.promo_link.location) : ""}`, kind: "promo"};
  }
  if (r.promo_code) return {txt: `קוד מבצע ${r.item}`, kind: "promo"};
  if (r.item) {
    const cur = TP && TP.find(x => String(x.plu) === String(r.item));
    return {txt: cur ? `${cur.name} (${cur.plu})` : `פריט ${r.item}`, kind: cur ? "product" : "item", plu: String(r.item)};
  }
  return {txt: "לא משויך", kind: "free"};
}

/* ---------- תור שיוכים ברקע: ממשיכים לסרוק בזמן שהשיוך נשלח ---------- */
const TQ = {jobs: [], busy: false};
function tqHtml() { return `<div id="tq" class="tq" aria-live="polite">${tqInner()}</div>`; }
function tqInner() {
  const n = s => TQ.jobs.filter(j => j.st === s).length, bad = TQ.jobs.filter(j => j.st === "bad");
  if (!TQ.jobs.length) return "";
  return `<div class="tq-sum"><span class="mst ok">✔ ${n("ok")}</span>${n("wait") + n("run") ? `<span class="mst wait">בשליחה ${n("wait") + n("run")}</span>` : ""}${bad.length ? `<span class="mst bad">נכשלו ${bad.length}</span>` : ""}</div>` +
    bad.map(j => `<div class="tq-bad"><span><b class="num">${esc(j.tag)}</b> → ${esc(j.name)}<br><span class="mut">${esc(j.msg || "")}</span></span><button class="btn" type="button" data-retry="${j.id}">שוב</button></div>`).join("");
}
function tqDraw() {
  const el = $("#tq");
  if (!el) return;
  el.innerHTML = tqInner();
  qa("[data-retry]", el).forEach(b => b.onclick = () => { const j = TQ.jobs.find(x => x.id === +b.dataset.retry); if (j) { j.st = "wait"; j.tries = 0; tqRun(); } });
}
function tqAdd(job) { TQ.jobs.push(Object.assign({id: Date.now() + Math.random(), st: "wait", tries: 0}, job)); tqDraw(); tqRun(); }
async function tqRun() {
  if (TQ.busy) return;
  TQ.busy = true;
  try {
    for (;;) {
      const j = TQ.jobs.find(x => x.st === "wait");
      if (!j) break;
      j.st = "run"; tqDraw();
      const r = await runTask("esl_assign", {plu: j.plu, tag: j.tag, name: j.name});
      if (r.ok) { j.st = "ok"; if (TAGS) TAGS.tagmap[j.tag] = String(j.plu); }
      else { j.msg = r.msg; j.st = r.pending ? "bad" : (++j.tries < 2 ? "wait" : "bad"); }
      if (j.st === "wait") await new Promise(res => setTimeout(res, 4000));
      tqDraw();
    }
  } finally { TQ.busy = false; }
}

/* ---------- שיוך תג למוצר: מצלמה קטנה, כרטיס מוצר וכרטיס תג, אישור → נשלח ברקע והמסך מתאפס ---------- */
async function mTagProd(body) {
  body(`<div class="tscan"><div id="tcam"></div>
      <div class="tcards"><div class="tcard" id="tcP"></div><div class="tcard" id="tcT"></div></div>
      <div id="twarn"></div>
      <div class="tbar"><button class="btn mob-big" type="button" id="tfin">סיום</button><button class="btn amber mob-big" type="button" id="tok" disabled>אישור</button></div>
      ${tqHtml()}</div>`);
  await tProducts();
  let S = {p: null, tag: "", info: null};
  const draw = () => {
    const p = S.p, t = S.info && tagNowText(S.info);
    $("#tcP").innerHTML = `<span class="tcl">מוצר</span>` + (p ? `<b>${esc(p.name)}</b><span class="num">${p.plu} · ${money(p.price)} ₪</span><span class="mut">${p.group ? "קבוצה " + esc(p.group) : "בלי קבוצה"}</span>`
      : `<span class="mut">סורקים את הברקוד של המוצר</span>`);
    $("#tcP").classList.toggle("set", !!p);
    $("#tcT").innerHTML = `<span class="tcl">תג</span>` + (S.tag ? `<b class="num">${esc(S.tag)}</b><span class="mut">${t ? "מציג עכשיו: " + esc(t.txt) : ""}</span>`
      : `<span class="mut">סורקים את הברקוד שעל התג</span>`);
    $("#tcT").classList.toggle("set", !!S.tag);
    const w = [];
    if (t && t.kind === "lock") w.push(`<p class="tag-err">${ICON_LOCK} התג נעול – לא משמש לתגי מחיר</p>`);
    else if (t && t.kind === "promo") w.push(`<p class="tag warn">זה תג מבצע – אחרי השיוך הוא יציג את המוצר והמבצע יישאר בלי התג הזה</p>`);
    if (p && t && t.plu === String(p.plu)) w.push(`<p class="tag ok">התג כבר מציג את המוצר הזה</p>`);
    $("#twarn").innerHTML = w.join("");
    $("#tok").disabled = !(p && S.tag) || (t && t.kind === "lock");
  };
  const reset = () => { S = {p: null, tag: "", info: null}; draw(); };
  const onCode = c => {
    const t = tagIdOf(c);
    if (t) { S.tag = t; S.info = tagLookup(t); return draw(); }
    const p = productOf(mfind, c);
    if (!p) return toast(`לא נמצא מוצר לברקוד ${c}`);
    S.p = p; draw();
  };
  camBox($("#tcam"), onCode, "מכוונים את הברקוד לתוך המסגרת", {nfc: true});
  $("#tfin").onclick = () => { location.hash = "#tags"; };
  $("#tok").onclick = () => {
    const t = S.info && tagNowText(S.info);
    if (t && t.plu === String(S.p.plu)) { toast(`התג ${S.tag} כבר מציג את ${S.p.name}`); return reset(); }
    tqAdd({plu: S.p.plu, tag: S.tag, name: S.p.name});
    toast(`נשלח ברקע: תג ${S.tag} → ${S.p.name}`);
    reset();
  };
  draw();
}

/* ---------- שיוך תג למבצע: רשימת המבצעים מהקופה – החלף / הוסף תג / עיצוב / הסר מהתג ---------- */
function pcPrice(p) {
  const pr = `<b class="pc-pr num">${esc(String(p.TXT2))}</b>`;
  return p.kind === "qty" ? `<span class="num pc-q">${esc(String(p.TXT4))}</span> ${esc(p.TXT)} ${pr} <span class="pc-c">${esc(p.TXT3)}</span>`
    : `${esc(p.TXT)} ${pr} <span class="pc-c">${esc(p.TXT3)}</span>`;
}
function pcHead(st, p) {
  if (!p.tags.length) return `<span class="tag warn">אין תג – המבצע לא מוצג</span>`;
  const byLoc = {};
  p.tags.forEach(t => (byLoc[t.location] ||= []).push(t));
  return Object.entries(byLoc).map(([l, ts]) => `<span class="pc-loc"><b>${esc(st.locations[l] || l)}</b> · עיצוב <span class="num">${ts[0].design ?? "—"}</span></span>`).join(" ");
}
async function mTagPromo(body, qv) {
  if (!canPromo()) return body(`<p class="tag-err">אין הרשאה לתגי מבצע</p>`);
  const st = PTS;
  if (!st) return body(`<p class="mut">עוד לא התקבל מהחנות מצב תגי המבצע. נסו שוב בעוד כמה דקות.</p>`);
  body(`<div class="pc-top"><input type="search" id="pcq" placeholder="חיפוש מבצע" aria-label="חיפוש מבצע" value="${esc(qv || "")}"></div>
    ${st.mode === "write" ? "" : '<p class="mob-note">מצב בדיקה: השיוך נשמר אצלנו, אבל שום דבר לא נשלח לשרת התגים.</p>'}
    <div id="pcl" class="mob-list"></div>`);
  const draw = () => {
    const qq = $("#pcq").value.trim();
    const ps = st.promos.filter(p => !qq || p.name.includes(qq));
    $("#pcl").innerHTML = ps.map(p => `<div class="pcard ${p.tags.length ? "on" : "none"}" data-pid="${esc(p.promo_id)}">
        <div class="pc-h"><span>${pcHead(st, p)}</span><span class="num pc-tags">${p.tags.map(t => esc(t.tag)).join(" · ")}</span></div>
        <b class="pc-n">${esc(p.name)}</b>
        <div class="pc-p">${pcPrice(p)}</div>
        <p class="pc-s">${esc(p.TXT1)}</p>
        ${p.txt1_too_long ? `<p class="pc-s" style="color:var(--bad)">האותיות הקטנות ארוכות מדי לשרת התגים – התג לא יתעדכן. לקצר בכללי המבצעים.</p>` : ""}
        <div class="pc-b">${p.tags.length ? `<button class="btn" type="button" data-act="replace">החלף</button><button class="btn" type="button" data-act="add">הוסף תג</button>
          <button class="btn" type="button" data-act="design">עיצוב</button><button class="btn danger" type="button" data-act="remove">הסר מהתג</button>`
          : `<button class="btn amber" type="button" data-act="add">שיוך תג</button>`}</div></div>`).join("")
      || '<div class="mut">אין מבצעים פעילים בקופה</div>';
    if (!qq) {
      $("#pcl").insertAdjacentHTML("beforeend", (st.free_tags.length ? `<h3>תגים פנויים (המבצע שלהם הסתיים)</h3>` + st.free_tags.map(t => `<div class="pcard free">
          <div class="pc-h"><span>${esc(t.location_name)}</span><span class="num pc-tags">${esc(t.tag)}</span></div>
          <span class="mut">${t.ended_name ? "היה: " + esc(t.ended_name) + " – " : ""}מחכה למבצע חדש</span>
          <div class="pc-b"><button class="btn danger" type="button" data-free="${esc(t.tag)}">הסר מהתג</button></div></div>`).join("") : "")
        + st.locked.map(x => `<div class="pcard locked"><div class="pc-h"><span>${ICON_LOCK} נעול${x.item ? ` · פריט <span class="num">${esc(x.item)}</span>` : ""}</span><span class="num pc-tags">${esc(x.tag)}</span></div>
          <b class="pc-n">${esc(x.name)}</b>${x.text ? `<p class="pc-s">${esc(x.text)}</p>` : ""}<span class="mut">תג קבוע – לא משנים אותו מכאן</span></div>`).join(""));
    }
    qa("#pcl [data-act]").forEach(b => b.onclick = () => {
      const p = st.promos.find(x => x.promo_id === b.closest("[data-pid]").dataset.pid), a = b.dataset.act;
      if (a === "replace" || a === "add") return mPromoScan(body, st, p, a);
      if (a === "design") return promoDesign(body, st, p);
      if (a === "remove") return promoRemove(body, st, p);
    });
    qa("#pcl [data-free]").forEach(b => b.onclick = () => promoRemove(body, st, null, b.dataset.free));
  };
  $("#pcq").oninput = draw; draw();
}
const backToPromos = async (body) => { camStop(); closeSheet(); await loadTags(true); mTagPromo(body); };
function removeNote(st) {
  return st.empty_item ? `התג יחזור לברירת המחדל (פריט <span class="num">${esc(st.empty_item)}</span> – לוגו)`
    : "התג ייצא מהרשימה, אבל ימשיך להציג את המבצע עד ששייכים אותו למשהו אחר (לא הוגדר פריט ברירת מחדל)";
}
const waitMsg = '<p class="cloud-wait">נשלח למחשב בחנות… בדרך כלל לוקח עד דקה (המחשב בחנות מבצע ומחכה לאישור משרת התגים). אפשר להשאיר את המסך פתוח.</p>';

/* החלף / הוסף תג: למעלה מצלמה, למטה המבצע; אחרי סריקה – מה התג מציג עכשיו ומה יקרה; "שמור" → חזרה לרשימה */
function mPromoScan(body, st, p, mode) {
  const rep = mode === "replace";
  body(`<div class="tscan"><div class="pc-sub"><button class="link" type="button" id="psback">← מבצעים</button><b>${rep ? "החלפת תג" : "הוספת תג"}</b></div>
      <div id="pscam"></div>
      <div class="pcard on mini"><b class="pc-n">${esc(p.name)}</b><div class="pc-p">${pcPrice(p)}</div>
        <span class="mut">${p.tags.length ? "התגים עכשיו: " + p.tags.map(t => `<span class="num">${esc(t.tag)}</span> (${esc(t.location_name)})`).join(", ") : "אין תג עדיין"}</span></div>
      <div class="tcard" id="psT"></div><div id="psloc"></div><div id="pswhat"></div>
      <div class="tbar"><button class="btn mob-big" type="button" id="pscancel">ביטול</button><button class="btn amber mob-big" type="button" id="pssave" disabled>שמור</button></div></div>`);
  let S = {tag: "", info: null, loc: "", busy: false};
  const draw = () => {
    const t = S.info && tagNowText(S.info);
    $("#psT").innerHTML = `<span class="tcl">תג</span>` + (S.tag ? `<b class="num">${esc(S.tag)}</b><span class="mut">${t ? "מציג עכשיו: " + esc(t.txt) : ""}</span>`
      : `<span class="mut">סורקים את הברקוד שעל התג</span>`);
    $("#psT").classList.toggle("set", !!S.tag);
    $("#psloc").innerHTML = S.tag ? `<div class="seg" role="radiogroup" aria-label="איפה התג תלוי">${Object.entries(st.locations).map(([k, n]) =>
      `<button type="button" role="radio" aria-checked="${S.loc === k}" class="${S.loc === k ? "on" : ""}" data-l="${k}">${esc(n)}</button>`).join("")}</div>` : "";
    qa("#psloc [data-l]").forEach(b => b.onclick = () => { S.loc = b.dataset.l; draw(); });
    const w = [];
    if (t && t.kind === "lock") w.push(`<p class="tag-err">${ICON_LOCK} התג נעול – אי אפשר לשייך אותו למבצע</p>`);
    else if (S.tag) {
      const already = p.tags.find(x => x.tag === S.tag);
      if (t && t.kind === "product") w.push(`<p class="tag warn">זה תג מחיר של מוצר – אחרי השמירה המוצר יישאר בלי התג הזה</p>`);
      if (!S.loc) w.push(`<p class="tag warn">לבחור איפה התג תלוי (במקפיא התצוגה הפוכה)</p>`);
      const others = p.tags.filter(x => x.tag !== S.tag);
      w.push(`<div class="what"><b>מה יקרה בשמירה:</b><ul><li>תג <span class="num">${esc(S.tag)}</span> יציג את "${esc(p.name)}"${S.loc ? " · " + esc(st.locations[S.loc]) : ""}${already ? " (כבר על המבצע – רק מיקום/רענון)" : ""}</li>
        ${rep && others.length ? others.map(o => `<li>תג <span class="num">${esc(o.tag)}</span>: ${removeNote(st)}</li>`).join("") : ""}
        ${!rep && others.length ? `<li>התגים האחרים של המבצע נשארים: ${others.map(o => `<span class="num">${esc(o.tag)}</span>`).join(", ")}</li>` : ""}</ul></div>`);
    }
    if (S.busy) w.push(waitMsg);
    $("#pswhat").innerHTML = w.join("");
    $("#pssave").disabled = !S.tag || !S.loc || S.busy || (t && t.kind === "lock");
  };
  const onCode = c => {
    const t = tagIdOf(c);
    if (!t) return toast("זה לא ברקוד של תג (9 ספרות, או 12)");
    const known = p.tags.find(x => x.tag === t), info = tagLookup(t);
    S = {tag: t, info, loc: (known && known.location) || (info.promo_link && info.promo_link.location) || (p.tags[0] && p.tags[0].location) || "", busy: false};
    draw();
  };
  camBox($("#pscam"), onCode, "מכוונים את הברקוד של התג לתוך המסגרת", {nfc: true});
  $("#psback").onclick = $("#pscancel").onclick = () => backToPromos(body);
  $("#pssave").onclick = async () => {
    S.busy = true; draw();
    const tagNo = S.tag;
    const sent = await sendTaskBg("promo_link", {promo: p.promo_id, tag: tagNo, location: S.loc, mode: rep ? "replace" : "add", name: p.name},
      `תג ${tagNo}`, r => {
        if (!r.ok) return;
        const fr = (r.freed || []).filter(f => f.ok).map(f => f.tag), bad = (r.freed || []).filter(f => !f.ok);
        toast(`✔ תג ${r.tag || tagNo} → ${r.promo || p.name}${r.location_name ? " · " + r.location_name : ""}${fr.length ? ` · פונו: ${fr.join(", ")}` : ""}${bad.length ? ` · לא פונו: ${bad.map(f => f.tag).join(", ")}` : ""}${r.msg ? " (" + r.msg + ")" : ""}`);
      });
    if (!sent.ok) { toast(sent.msg || "לא הצליח"); S.busy = false; draw(); return; }
    toast(`נשלח לחנות: תג ${tagNo} → ${p.name}. אפשר להמשיך`);
    backToPromos(body);
  };
  draw();
}

/* עיצוב: לכל תג של המבצע – חלביה / מקפיא. "ק"ג ב-" / "רק ב-" נקבע לבד מהמבצע */
function promoDesign(body, st, p) {
  openSheet(`<div class="card-h"><div><span class="mut">עיצוב התג</span><h2>${esc(p.name)}</h2></div><button class="link" data-close type="button">סגירה</button></div>
    <p class="mut">"${esc(p.kind_name)}" נקבע לבד מהמבצע. כאן בוחרים רק איפה כל תג תלוי – במקפיא התצוגה הפוכה.</p>
    <div class="mob-list">${p.tags.map(t => `<div class="mcard"><b class="num">${esc(t.tag)}</b><span class="mut">עכשיו: ${esc(t.location_name)} · עיצוב <span class="num">${t.design ?? "—"}</span></span>
      <div class="seg">${Object.entries(st.locations).map(([k, n]) => `<button type="button" class="${t.location === k ? "on" : ""}" data-t="${esc(t.tag)}" data-l="${k}" ${t.location === k ? "disabled" : ""}>${esc(n)}</button>`).join("")}</div></div>`).join("")}</div><div id="shw"></div>`);
  qa("#sheetIn [data-close]").forEach(b => b.onclick = closeSheet);
  qa("#sheetIn [data-t]").forEach(b => b.onclick = async () => {
    qa("#sheetIn [data-t]").forEach(x => x.disabled = true);
    const t = b.dataset.t, l = b.dataset.l;
    const sent = await sendTaskBg("promo_location", {tag: t, location: l}, `תג ${t}`,
      r => { if (r.ok) toast(`✔ תג ${r.tag || t} → ${r.location_name || st.locations[l]}${r.msg ? " (" + r.msg + ")" : ""}`); });
    toast(sent.ok ? `נשלח לחנות: תג ${t}. אפשר להמשיך` : (sent.msg || "לא הצליח"));
    closeSheet(); backToPromos(body);
  });
}

/* הסר מהתג: התג חוזר לברירת המחדל (לוגו) */
function promoRemove(body, st, p, oneTag) {
  const tgs = oneTag ? [{tag: oneTag, location_name: ""}] : p.tags;
  openSheet(`<div class="card-h"><div><span class="mut">הסרה מהתג</span><h2>${p ? esc(p.name) : "תג פנוי"}</h2></div><button class="link" data-close type="button">ביטול</button></div>
    <p>${removeNote(st)}.</p>${p && p.tags.length === 1 ? `<p class="tag-err">זה התג היחיד של "${esc(p.name)}" – המבצע לא יוצג על אף תג.</p>` : ""}
    <div class="mob-list">${tgs.map(t => `<div class="mcard"><b class="num">${esc(t.tag)}</b>${t.location_name ? `<span class="mut">${esc(t.location_name)}</span>` : ""}
      <button class="btn danger mob-big" type="button" data-rm="${esc(t.tag)}">להסיר מהתג הזה</button></div>`).join("")}</div><div id="shw"></div>`);
  qa("#sheetIn [data-close]").forEach(b => b.onclick = closeSheet);
  qa("#sheetIn [data-rm]").forEach(b => b.onclick = async () => {
    qa("#sheetIn [data-rm]").forEach(x => x.disabled = true);
    const t = b.dataset.rm;
    const sent = await sendTaskBg("promo_unlink", {tag: t}, `הסרת תג ${t}`,
      r => { if (r.ok) toast(`✔ תג ${r.tag || t} הוסר${r.msg ? " (" + r.msg + ")" : ""}`); });
    toast(sent.ok ? `נשלח לחנות: הסרת תג ${t}. אפשר להמשיך` : `לא הוסר: ${sent.msg || ""}`);
    closeSheet(); backToPromos(body);
  });
}
