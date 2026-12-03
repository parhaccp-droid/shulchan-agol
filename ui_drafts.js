/* שולחן עגול – טיוטות למסכים (0127). אפי 03/12: "יציאה ממסך באמצע – שיישמר כטיוטה, ובפעם הבאה ישאלו
   האם להמשיך עכשיו, לשמור להמשך או למחוק ולהתחיל חדש". משותף לקבלת סחורה (receiving) ולטפסים (safety).
   טעינה (בלי לגעת ב-index.html): המודול מוסיף <script src="ui_drafts.js?v=SA_VERSION"> אם window.DRAFTS חסר.
   שימוש:
     DRAFTS.save(module, key, {title, step, stepName?, data})  // מקומי מיד, לענן אחרי 1.5 שנ' שקט
     await DRAFTS.flush()                                      // לשלוח עכשיו (קורה לבד כשהאפליקציה יורדת לרקע)
     await DRAFTS.list(module) → [{key, title, step, stepName, data, at, local}]   // החדש קודם
     await DRAFTS.remove(module, key)
     DRAFTS.card(drafts, {module, noun | head, onResume(d), onKeep?(d), onDelete?(d)}) → אלמנט: "יש <noun> שלא הסתיימה" + שלוש אפשרויות
       (head = כל הכותרת, למשל "יש טופס שלא הסתיים")
   data = JSON בלבד: צילום = נתיב לקובץ שכבר הועלה (לא התמונה). הבעלים: העובד שנכנס (גם במכשיר המשותף).
   עותק מקומי (localStorage) למקרה שאין רשת: מה שלא הגיע לענן מסומן dirty ונשלח בפעם הבאה; מחיקה בלי רשת
   נשמרת כ"מצבה" ונשלחת אחר כך. בהשוואה מקומי↔ענן: מקומי שלא נשלח גובר; אחרת – הענן (לא סומכים על שעון הטלפון). */
"use strict";
(function () {
  if (window.DRAFTS) return;
  const CSS = `
.drf{display:grid;gap:8px;background:var(--card,#fff);border:1.5px solid var(--amber,#e8a317);border-inline-start:6px solid var(--amber,#e8a317);border-radius:var(--r,2px);padding:12px;margin:0 0 12px}
.drf b{font-size:17px}.drf .drf-sub{font-size:15px;color:var(--ink-2,#62625e)}.drf .num{font-family:var(--f-m,monospace)}
.drf-act{display:grid;grid-template-columns:1fr 1fr;gap:8px}.drf-act .btn{min-height:52px;width:100%}
.drf-act .drf-go{grid-column:1/-1;font-size:18px}.drf-del{color:var(--bad,#d22f27)!important;border-color:var(--bad,#d22f27)!important}
.drf-ask{grid-column:1/-1;display:grid;gap:6px;padding-top:6px;border-top:1px solid var(--rule,#1111111f)}
.drf-ask .drf-yes{background:var(--bad,#d22f27);border-color:var(--bad,#d22f27);color:#fff}`;
  let styled = false;
  const addCss = () => { if (styled) return; styled = true; const s = document.createElement("style"); s.textContent = CSS; document.head.appendChild(s); };
  const escH = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  // STORE ו-sb מוגדרים ב-index.html ב-let/const (לא על window) – גישה ישירה
  const storeId = () => (typeof STORE !== "undefined" && STORE && STORE.id) || null;
  let uid = null;
  async function owner() {
    const emp = window.TEAM && typeof TEAM.employeeId === "function" ? TEAM.employeeId() : null;
    if (emp) return "e:" + emp;
    if (!uid) { try { const {data} = await sb.auth.getSession(); uid = data && data.session && data.session.user ? data.session.user.id : null; } catch (_) {} }
    return "u:" + (uid || "anon");
  }
  const lsKey = async m => `sa.drafts.${storeId()}.${await owner()}.${m}`;
  async function readLocal(m) { try { return JSON.parse(localStorage.getItem(await lsKey(m)) || "{}") || {}; } catch (_) { return {}; } }
  async function writeLocal(m, all) { try { localStorage.setItem(await lsKey(m), JSON.stringify(all)); } catch (_) {} }

  const timers = {}, pending = {};
  function save(m, key, d) {
    if (!storeId() || !key) return;
    const rec = {key: String(key), title: d.title || "", step: d.step == null ? "" : String(d.step), stepName: d.stepName || "",
                 data: d.data || {}, at: new Date().toISOString(), dirty: true};
    const id = m + "|" + rec.key;
    const prev = pending[id] || Promise.resolve();
    pending[id] = prev.then(async () => { const all = await readLocal(m); all[rec.key] = rec; await writeLocal(m, all); });
    clearTimeout(timers[id]);
    timers[id] = setTimeout(() => { delete timers[id]; push(m, rec.key); }, 1500);
  }
  async function push(m, key) {
    await (pending[m + "|" + key] || null);
    const all = await readLocal(m), r = all[key]; if (!r || !r.dirty) return true;
    try {
      if (r.deleted) {
        const {error} = await sb.rpc("ui_draft_delete", {p_store: storeId(), p_module: m, p_key: key}); if (error) throw error;
        const now = await readLocal(m); if (now[key] && now[key].at === r.at) { delete now[key]; await writeLocal(m, now); }
      } else {
        const {error} = await sb.rpc("ui_draft_save", {p_store: storeId(), p_module: m, p_key: key, p_title: r.title,
          p_step: r.step + (r.stepName ? "|" + r.stepName : ""), p_data: r.data}); if (error) throw error;
        const now = await readLocal(m); if (now[key] && now[key].at === r.at) { now[key].dirty = false; await writeLocal(m, now); }
      }
      return true;
    } catch (_) { return false; }   // אין רשת – נשאר dirty ונשלח בפעם הבאה
  }
  async function flush(m) {
    for (const id of Object.keys(timers)) {
      const i = id.indexOf("|"), mm = id.slice(0, i), k = id.slice(i + 1); if (m && mm !== m) continue;
      clearTimeout(timers[id]); delete timers[id]; await push(mm, k);
    }
  }
  const splitStep = s => { s = String(s || ""); const i = s.indexOf("|"); return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1)]; };
  async function list(m) {
    if (!storeId()) return [];
    await flush(m);
    let all = await readLocal(m);
    for (const k of Object.keys(all)) if (all[k].dirty) await push(m, k);
    all = await readLocal(m);
    let cloud = null;
    try { const {data, error} = await sb.rpc("ui_draft_list", {p_store: storeId(), p_module: m}); if (error) throw error; cloud = data || []; } catch (_) {}
    const out = {};
    if (cloud) {
      for (const c of cloud) { const [step, stepName] = splitStep(c.step); out[c.key] = {key: c.key, title: c.title || "", step, stepName, data: c.data || {}, at: c.updated_at, dirty: false}; }
      for (const k of Object.keys(all)) if (all[k].dirty) out[k] = all[k];           // מה שלא הגיע לענן גובר
      await writeLocal(m, out);                                                        // העותק המקומי = הענן (+ מה שלא נשלח)
    } else Object.assign(out, all);                                                    // אין רשת – רק המקומי
    return Object.values(out).filter(r => !r.deleted).map(r => Object.assign({}, r, {local: !!r.dirty}))
      .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }
  async function remove(m, key) {
    const id = m + "|" + key; clearTimeout(timers[id]); delete timers[id];
    await (pending[id] || null);
    const all = await readLocal(m); all[key] = {key, deleted: true, dirty: true, at: new Date().toISOString()}; await writeLocal(m, all);
    return push(m, key);
  }
  const when = at => {
    const d = new Date(at); if (isNaN(d)) return "";
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const day = d >= today ? "היום" : d >= new Date(today - 864e5) ? "אתמול" : d.toLocaleDateString("he-IL", {day: "2-digit", month: "2-digit"});
    return `${day} <span class="num">${d.toLocaleTimeString("he-IL", {hour: "2-digit", minute: "2-digit"})}</span>`;
  };
  // הכרטיס: "המשך עכשיו" / "השאר להמשך" (רק מסתיר את הכרטיס) / "מחק והתחל חדש" (עם אישור)
  function card(drafts, o) {
    addCss(); o = o || {};
    const box = document.createElement("div"); box.className = "drf-list";
    for (const d of drafts) {
      const el = document.createElement("div"); el.className = "drf";
      el.innerHTML = `<b>${escH(o.head || `יש ${o.noun || "עבודה"} שלא הסתיימה`)} – ${escH(d.title || "בלי שם")}</b>
        <span class="drf-sub">${when(d.at)}${d.stepName ? ` · שלב ${escH(d.step)}: ${escH(d.stepName)}` : d.step ? ` · שלב ${escH(d.step)}` : ""}${d.local ? " · שמור רק בטלפון הזה (אין רשת)" : ""}</span>
        <div class="drf-act"><button type="button" class="btn amber drf-go">המשך עכשיו</button>
          <button type="button" class="btn drf-keep">השאר להמשך</button><button type="button" class="btn drf-del">מחק והתחל חדש</button></div>`;
      el.querySelector(".drf-go").onclick = () => o.onResume && o.onResume(d);
      el.querySelector(".drf-keep").onclick = () => { el.remove(); o.onKeep && o.onKeep(d); };
      el.querySelector(".drf-del").onclick = () => {
        if (el.querySelector(".drf-ask")) return;
        const a = document.createElement("div"); a.className = "drf-ask";
        a.innerHTML = `<span>למחוק – ${escH(d.title || "בלי שם")}? מה שמולא יימחק ואי אפשר לשחזר.</span>
          <div class="drf-act"><button type="button" class="btn drf-yes">כן, למחוק</button><button type="button" class="btn drf-no">לא</button></div>`;
        a.querySelector(".drf-no").onclick = () => a.remove();
        a.querySelector(".drf-yes").onclick = async () => { await remove(o.module, d.key); el.remove(); o.onDelete && o.onDelete(d); };
        el.querySelector(".drf-act").after(a);
      };
      box.appendChild(el);
    }
    return box;
  }
  window.DRAFTS = {save, flush, list, remove, card};
  // האפליקציה יורדת לרקע / נסגרת – לשלוח מה שמחכה
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
  // הרשת חזרה – לשלוח מה שנשמר רק בטלפון
  window.addEventListener("online", async () => {
    try {
      const pre = `sa.drafts.${storeId()}.${await owner()}.`;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i); if (!k || !k.startsWith(pre)) continue;
        const m = k.slice(pre.length), all = await readLocal(m);
        for (const key of Object.keys(all)) if (all[key].dirty) await push(m, key);
      }
    } catch (_) {}
  });
})();
