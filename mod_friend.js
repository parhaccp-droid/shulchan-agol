/* "החבר" – העוזר בתוך שולחן עגול. צ'אט, כרטיסי "מה ישתנה" עם אישור/דחייה, מונה שימוש לבעלים.
   השיחה עוברת דרך Edge Function "friend" (functions/friend/index.ts) עם החיבור של המשתמש.
   שום שינוי לא קורה בלי לחיצה על "אשר" כאן – והאישור עצמו נבדק שוב במסד (friend_decide). */
"use strict";
(function () {
  // 09/12 – "חבר חדש (ניסוי)": אותו מסך, הפונקציה friend2 (סוכן אצל Anthropic). רק למשתמשים שהשרת פתח להם (FRIEND2_USERS).
  const V2KEY = "sa_friend_v2";
  const FN = () => `${CFG.url}/functions/v1/${S.v2 ? "friend2" : "friend"}`;
  const S = { enabled: null, thread: null, busy: false, ctl: null, v2: true, v2ok: null };   // 09/12 לילה (אפי): החבר החדש לכולם; הישן – רק כגיבוי כשהחדש לא זמין
  const TOOL_HE = {
    get_sales_today: "בודק את המכירות", search_products: "מחפש מוצרים", get_product: "פותח כרטיס מוצר",
    get_store_status: "בודק את החנות והמכשירים", list_alerts: "קורא התראות", list_team: "בודק את הצוות",
    list_pending_actions: "בודק מה ממתין", query_module: "קורא נתונים", save_my_view: "שומר העדפה",
    propose_product_change: "מכין שינוי במוצר", propose_screen_access: "מכין שינוי הרשאה",
    propose_alert_rule: "מכין כלל התראה", propose_dev_request: "מכין בקשת פיתוח",
    propose_label_image: "מכין תמונה למדבקה", get_scale_state: "בודק מה יש במשקלים",              // 0093
    preview_label: "מצייר את המדבקה בחנות", propose_scale_format: "מכין שינוי בפורמט המשקל",
    create_reminder: "קובע תזכורת", list_reminders: "בודק תזכורות", cancel_reminder: "מבטל תזכורת",   // 0094
    get_packer_items: "קורא את מכונות האריזה", get_packer_formats: "בודק פורמטים במכונה",          // 0095
    preview_packer_label: "מצייר את המדבקה בחנות", propose_packer_change: "מכין שינוי במכונת האריזה",
    get_packer_task: "בודק מה קרה בחנות",
    get_label_profile: "בודק אם אני מכיר את המדבקה", set_label_background: "שומר את עיצוב המדבקה",
    calibrate_label: "משווה לצילום של המדבקה", sync_label_profiles: "שולח את פרופילי המדבקה לחנות",
    get_promo_screen: "בודק את סרטון המבצעים", preview_promo_screen: "בונה תצוגה של סרטון המבצעים",   // 0260
    propose_promo_screen: "מכין עדכון לסרטון המבצעים",
    agent_knowledge: "קורא במדריך", agent_memory: "בודק מה למדתי על החנות", agent_work: "עובד", agent_resume: "ממשיך מאיפה שעצרתי",   // 09/12 – החבר החדש
    read_data: "מחפש בנתונים", describe_data: "בודק אילו נתונים יש",
  };
  // מי מאשר – זהה ל-PROPOSALS ב-logic.mjs ול-friend_kind_roles במסד
  const APPROVERS = { product_cloud: ["owner", "manager"], alert_rule: ["owner", "manager"], screen_access: ["owner"], employee_screen: ["owner"], dev_request: ["owner"], label_image: ["owner"], scale_format: ["owner"], reminder: ["owner", "manager"], promo_screen: ["owner"],
    packer_change: ["owner"], recipe_change: ["owner"], esl_design: ["owner"],   // 05/12: שלושת אלה חסרו – בכרטיס לא היה כפתור "אשר"
    tag_display: ["owner"], scale_videos: ["owner"], scale_format_trial: ["owner", "manager", "worker"],
    device_change: ["owner"], device_knowledge: ["owner"], recipe_new: ["owner"], tag_change: ["owner", "manager"], product_edit: ["owner"], cooling_action: ["owner"], esl_item_design: ["owner"], scale_screen: ["owner"] };   // 0322 – שיוך תג / תג מבצע מהחבר   // 0320, 0321 (מתכון חדש) – גישה כללית למכשירים   // 07/12: גם אלה חסרו (כרטיס "תג תצוגה" בלי "אשר")
  // 07/12 – סוג שלא ברשימה = הבעלים מאשר (השרת בודק את ההרשאה בכל מקרה) – שכרטיס חדש לא יישאר שוב בלי כפתור
  const approvers = (kind) => APPROVERS[kind] || ["owner"];
  const KIND_HE = { tag_display: "תג תצוגה", scale_format_trial: "פורמט ניסיוני במשקל", scale_videos: "סרטוני תדמית במשקל", promo_screen: "סרטון המבצעים במשקל", packer_change: "מכונת אריזה", recipe_change: "מתכון", esl_design: "עיצוב תגים", product_cloud: "כרטיס מוצר", alert_rule: "כלל התראה", screen_access: "הרשאת מסך", employee_screen: "הרשאת מסך לעובד", dev_request: "בקשת פיתוח", label_image: "תמונה במדבקה", scale_format: "פורמט במשקל", reminder: "תזכורת", device_change: "שינוי במכשיר", device_knowledge: "ידע על מכשיר", recipe_new: "מתכון חדש", tag_change: "שינוי תג", product_edit: "מוצר במכונת אריזה", cooling_action: "בקר קירור", esl_item_design: "עיצוב תג למוצרים", scale_screen: "מסך הלקוח במשקל" };
  // מצב משימה בחנות (תמונה במדבקה) – friend_task_state
  const TASK_HE = { approved: "ממתין למחשב בחנות…", delivered: "המחשב בחנות עובד על זה…", reported: "הוכן בחנות – מצב דיווח, לא נכתב למשקל",
    done: "בוצע במשקל ואומת – אפשר להדפיס את מוצר הניסיון", failed: "נכשל בחנות", rejected: "החנות דחתה את המשימה" };
  const STATUS_HE = { pending: "ממתין לאישור", applied: "בוצע", failed: "נכשל", rejected: "נדחה", expired: "פג תוקף" };
  const SUGGEST = {
    owner: ["איך המכירות היום מול שבוע שעבר?", "יש מכשיר שלא תקין?", "אילו מוצרים בלי כשרות בכרטיס?", "תן ליאיר לראות את המלאי"],
    manager: ["מה נמכר הכי הרבה היום?", "יש התראות פתוחות?", "אילו מוצרים קפואים בלי סוג מוצר?", "מה ממתין לאישור?"],
    worker: ["מה המחיר של אנטריקוט?", "המשקל תקין?", "יש התראות פתוחות?"],
  };
  const say = (t) => (typeof toast === "function" ? toast(t) : alert(t));
  // סוג תמונה לפי תחילת ה-base64 (סוכן 1.1.39 שולח WebP; קודם PNG) – כמו b64Mime ב-logic.mjs
  const b64Type = (b) => { const s = String(b || ""); return s.startsWith("UklGR") ? "image/webp" : s.startsWith("/9j/") ? "image/jpeg" : s.startsWith("R0lGOD") ? "image/gif" : "image/png"; };

  /* ---------- עיצוב טקסט: הדגשה, רשימות, שורות. קודם escape – אין HTML מהמודל ---------- */
  function fmt(t) {
    const lines = esc(t || "").split("\n");
    let html = "", list = false, block = null;
    // ``` … ``` = טקסט להעתקה (הזמנה לוואטסאפ, 0160): כמו שהוא, עם "העתק" ו"שלח בוואטסאפ"
    const flush = () => { if (block) html += `<div class="fr-copy"><pre>${block.join("\n")}</pre><div class="fr-copy-b">` +
      `<button type="button" class="btn sm" data-frcopy="copy">העתק</button><button type="button" class="btn ghost sm" data-frcopy="print">הדפס</button>` +
      `<button type="button" class="btn ghost sm" data-frcopy="wa">שלח בוואטסאפ</button></div></div>`; block = null; };
    // 09/12 (אפי) – טבלת markdown (| a | b |) = טבלה אמיתית, RTL, מספרים ב-Mono
    let tbl = null;
    const cells = (ln) => ln.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    const isSep = (ln) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(ln);
    const isNum = (c) => /^[-+−‎]?[\d.,]+\s*(%|₪|ק"ג|ק&quot;ג|גר?'?|יח'?)?$|^₪\s*[\d.,]+$/.test(c.replace(/\*\*/g, ""));
    const flushT = () => {
      if (!tbl) return;
      const [head, ...body] = tbl.sep ? tbl.rows : [null, ...tbl.rows];
      const td = (c, tag) => `<${tag}${isNum(c) ? ' class="num"' : ""}>${inline(c)}</${tag}>`;
      html += `<div class="fr-tbl"><table>${head ? `<thead><tr>${head.map((c) => td(c, "th")).join("")}</tr></thead>` : ""}` +
        `<tbody>${body.map((r) => `<tr>${r.map((c) => td(c, "td")).join("")}</tr>`).join("")}</tbody></table></div>`;
      tbl = null;
    };
    for (const ln of lines) {
      if (/^\s*```/.test(ln)) { flushT(); if (block) flush(); else { if (list) { html += "</ul>"; list = false; } block = []; } continue; }
      if (block) { block.push(ln); continue; }
      if (/^\s*\|.*\|\s*$/.test(ln)) {
        if (list) { html += "</ul>"; list = false; }
        if (!tbl) tbl = { rows: [], sep: false };
        if (isSep(ln)) { if (tbl.rows.length === 1) tbl.sep = true; continue; }
        tbl.rows.push(cells(ln)); continue;
      }
      flushT();
      const m = ln.match(/^\s*(?:[-•*]|\d+\.)\s+(.*)$/);
      if (m) { if (!list) { html += "<ul>"; list = true; } html += `<li>${inline(m[1])}</li>`; continue; }
      if (list) { html += "</ul>"; list = false; }
      html += ln.trim() ? `<p>${inline(ln)}</p>` : "";
    }
    flushT(); flush();   // בלוק שעוד לא נסגר (בזמן ההקלדה) – מוצג כבר כבלוק
    return html + (list ? "</ul>" : "");
  }
  // "הדפס" – עמוד נקי: שורה ראשונה = כותרת, שאר השורות = רשימה ממוספרת (אפי 03/12 – רשימת מוצרים להדפסה)
  function printList(t) {
    const rows = t.split("\n").map((s) => s.trim()).filter(Boolean);
    const e = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const title = rows.length > 1 ? rows.shift() : "";
    const day = new Date().toLocaleDateString("he-IL");
    const html = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${e(title || "רשימה")}</title>` +
      `<style>@page{margin:14mm}body{font-family:"IBM Plex Sans Hebrew",Arial,sans-serif;color:#111;margin:0;font-size:12.5pt}` +
      `h1{font-size:17pt;margin:0 0 2mm}.d{color:#62625E;font-size:10pt;margin-bottom:5mm}` +
      `ol{margin:0;padding-inline-start:9mm;columns:2;column-gap:10mm}li{break-inside:avoid;padding:1.2mm 0;border-bottom:.2mm solid #ddd}` +
      `@media (max-width:500px){ol{columns:1}}</style></head><body>` +
      (title ? `<h1>${e(title)}</h1>` : "") + `<div class="d">${e(day)}</div><ol>${rows.map((r) => `<li>${e(r)}</li>`).join("")}</ol>` +
      `<script>window.onload=()=>{setTimeout(()=>window.print(),150)}<\/script></body></html>`;
    const w = window.open("", "_blank");
    if (w) { w.document.open(); w.document.write(html); w.document.close(); return; }
    // חלון נחסם – הדפסה דרך מסגרת נסתרת
    const f = document.createElement("iframe");
    f.style.cssText = "position:fixed;width:0;height:0;border:0;left:0;bottom:0";
    document.body.appendChild(f);
    f.contentDocument.open(); f.contentDocument.write(html.replace(/<script>[\s\S]*<\/script>/, "")); f.contentDocument.close();
    setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 2000); }, 200);
  }
  // העתקה / וואטסאפ מבלוק ``` – האזנה אחת לכל המסך (גם בבועות שנבנות מחדש)
  if (!window.__frCopy) {
    window.__frCopy = true;
    document.addEventListener("click", async (e) => {
      const b = e.target.closest && e.target.closest("[data-frcopy]");
      if (!b) return;
      const pre = b.closest(".fr-copy").querySelector("pre"), t = pre.textContent.replace(/\s+$/, "");
      if (b.dataset.frcopy === "wa") { window.open("https://wa.me/?text=" + encodeURIComponent(t), "_blank", "noopener"); return; }
      if (b.dataset.frcopy === "print") { printList(t); return; }
      try { await navigator.clipboard.writeText(t); b.textContent = "הועתק ✓"; setTimeout(() => (b.textContent = "העתק"), 1800); }
      catch (_) { const r = document.createRange(); r.selectNodeContents(pre); const s = getSelection(); s.removeAllRanges(); s.addRange(r); b.textContent = "סמנו והעתיקו"; }
    });
  }
  const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(₪\s?[\d,.]+|[\d,.]+\s?(?:ק"ג|ק&quot;ג|%))/g, '<span class="num">$1</span>');

  /* ---------- המסך ----------
     אותו חבר בשני מקומות (אותו קוד):
       * מסך מלא – #friend[:שיחה] (view). השיחה בכתובת.
       * משולב – בתוך מסך אחר, למשל מסך הבית (FRIEND.mount(host, {embedded:true})). הכתובת לא משתנה,
         השיחה האחרונה נשמרת בזיכרון (S.homeThread), והדף לא נגלל לסוף בפתיחה – כדי שהבאנר שמעל יישאר גלוי.
     בכל רגע יש רק חבר אחד במסך (#v מתחלף בכל מעבר). */
  const view = (arg) => mount($("#v"), { thread: arg || null });
  async function mount(host, opt = {}) {
    S.embedded = !!opt.embedded; S.host = host; S.opt = opt;
    S.thread = S.embedded ? (S.homeThread || recall()) : (opt.thread || recall());
    if (!S.embedded && !opt.thread && S.thread) history.replaceState(null, "", "#friend:" + S.thread);   // 16/12 (אפי) – חזרה למסך = השיחה הפעילה
    host.innerHTML = `<div class="fr${S.embedded ? " fr-emb" : ""}">
      <div class="fr-head">${S.embedded ? `<h3 class="fr-title">החבר</h3>` : `<h2>החבר</h2>`}
        <div class="fr-hb"><button class="btn" id="frV2" type="button" hidden>${S.v2 ? "לחבר הרגיל" : "חבר חדש (ניסוי)"}</button><button class="btn" id="frList" type="button">שיחות</button><button class="btn" id="frNew" type="button">שיחה חדשה</button></div></div>
      <div id="frUsage"></div><div id="frPending"></div>
      <div class="fr-log" id="frLog" aria-live="polite"><div class="empty">טוען…</div></div>
      <div id="frSug" class="fr-sug"></div>
      <div class="fr-att" id="frAtt" hidden></div>
      <form class="fr-in" id="frForm">
        <button class="btn fr-ico" id="frClip" type="button" aria-label="צירוף תמונה, קובץ או סרטון" title="צירוף"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 6.5v10a4.5 4.5 0 0 1-9 0V5a3 3 0 0 1 6 0v10.5a1.5 1.5 0 0 1-3 0V6.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
        <input type="file" id="frFile" multiple hidden accept="image/*,video/*,application/pdf,.pdf,.csv,.txt,.xlsx,.xls,text/csv,text/plain,.ttf,.otf">
        <textarea id="frText" rows="1" placeholder="כתוב לחבר…" aria-label="הודעה לחבר" enterkeyhint="send"></textarea>
        <button class="btn amber" id="frSend" type="submit" aria-label="שלח">שלח</button></form></div>`;
    screenOff(); screenOn();   // מסך חדש – מחברים מחדש את הגלילה לסוף ואת המקלדת
    $("#frNew").onclick = () => { S.thread = null; S.homeThread = null; forget(); if (!S.embedded) history.replaceState(null, "", "#friend"); drawThread(); };
    $("#frList").onclick = threads;
    const ta = $("#frText");
    ta.oninput = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 160) + "px"; };
    ta.onfocus = ta.onblur = () => { if (S.onVV) setTimeout(S.onVV, 60); };
    ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !matchMedia("(pointer:coarse)").matches) { e.preventDefault(); $("#frForm").requestSubmit(); } };
    $("#frForm").onsubmit = (e) => { e.preventDefault(); send(ta.value); };
    S.att = []; drawAtt();
    $("#frClip").onclick = () => $("#frFile").click();
    $("#frFile").onchange = async (e) => { const fs = [...e.target.files]; e.target.value = ""; for (const f of fs) await addFile(f); };

    if (S.enabled !== true) await status();   // עד שהופעל – בודקים בכל כניסה
    if (S.v2 && !S.enabled) { setV2(false); return; }   // החבר החדש לא זמין למשתמש הזה – חוזרים לרגיל
    if (!S.enabled) return pending();
    v2Button();
    await Promise.all([usage(), pendingActions(), drawThread()]);
  }

  async function status() {
    try {
      const r = await call({ op: "status", store_id: STORE.id });
      S.enabled = !!(r && r.enabled);
    } catch { S.enabled = false; }
  }

  /* 09/12 – מתג "חבר חדש (ניסוי)": מופיע רק כשהשרת של friend2 אומר שהמשתמש הזה בניסוי. מעבר = שיחה חדשה. */
  async function v2Button() {
    const b = $("#frV2"); if (!b) return;
    if (!S.v2 && S.v2ok === null && ROLE === "owner") {
      S.v2ok = false;
      try {
        const { data: { session } } = await sb.auth.getSession();
        const r = await fetch(`${CFG.url}/functions/v1/friend2`, { method: "POST",
          headers: { Authorization: `Bearer ${session.access_token}`, apikey: CFG.key, "Content-Type": "application/json" },
          body: JSON.stringify({ op: "status", store_id: STORE.id }) });
        const j = r.ok ? await r.json() : null;
        S.v2ok = !!(j && j.enabled);
      } catch (_) { S.v2ok = false; }
    }
    const btn = $("#frV2"); if (!btn) return;
    btn.hidden = true;   // 09/12 לילה: בלי מתג – החבר החדש לכולם
    btn.onclick = () => setV2(!S.v2);
  }
  function setV2(on) {
    S.v2 = !!on;

    S.enabled = null; S.thread = null; S.homeThread = null;
    if (!S.embedded) history.replaceState(null, "", "#friend");
    mount(S.host || $("#v"), { ...(S.opt || {}), thread: null });
  }

  /* מצב "ממתין להפעלה" – כשאין מפתח (או שהפונקציה עוד לא נפרסה) */
  function pending() {
    $("#frLog").innerHTML = `<div class="fr-wait">
      <svg class="fr-seat" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="30" fill="currentColor"/><g fill="currentColor"><rect x="52" y="8" width="16" height="14"/><rect x="98" y="53" width="14" height="16"/><rect x="52" y="98" width="16" height="14"/></g><rect x="8" y="53" width="14" height="16" class="fr-amber"/></svg>
      <b>החבר ממתין להפעלה</b>
      <p>הכיסא שלו כבר ליד השולחן. ברגע שהמערכת תחובר לשירות, אפשר יהיה לשאול כל שאלה על העסק – ולבקש שינויים שיופיעו כאן ככרטיס "מה ישתנה" לאישור.</p>
      ${ROLE === "owner" ? `<p class="mut">מה חסר: מפתח לשירות של Claude שמוגדר בענן. זה נעשה פעם אחת אצלנו – אין צורך לעשות כלום בטלפון.</p>` : `<p class="mut">הבעלים יקבל הודעה כשהחבר יופעל.</p>`}
      <div class="fr-sug off">${(SUGGEST[ROLE] || SUGGEST.worker).map((q) => `<span>${esc(q)}</span>`).join("")}</div></div>`;
    $("#frForm").hidden = true; $("#frSug").hidden = true; $("#frList").hidden = true; $("#frNew").hidden = true;
  }

  /* ---------- מונה שימוש – בעלים בלבד ---------- */
  async function usage() {
    const box = $("#frUsage"); if (!box || ROLE !== "owner") return;
    const month = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" }).slice(0, 7) + "-01";
    const [{ data: u }, { data: pl }] = await Promise.all([
      sb.from("friend_usage").select("cost_usd,quota_usd,extra_usd,topups,requests,blocked_at").eq("tenant_id", STORE.tenant_id).eq("month", month).maybeSingle(),
      sb.from("friend_plan").select("auto_topup,topup_usd,monthly_quota_usd").eq("tenant_id", STORE.tenant_id).maybeSingle()]);
    const used = +(u && u.cost_usd) || 0, cap = ((u ? +u.quota_usd : pl ? +pl.monthly_quota_usd : 20) || 0) + (+(u && u.extra_usd) || 0);
    const pct = cap > 0 ? Math.min(100, Math.round(used / cap * 100)) : 0;
    const auto = pl ? pl.auto_topup : true;
    const lvl = u && u.blocked_at ? "bad" : pct >= 80 ? "warn" : "";
    box.innerHTML = `<details class="fr-use ${lvl}"><summary><span>שימוש החודש</span><span class="num">${pct}%</span><span class="fr-bar"><i style="width:${Math.max(2, pct)}%"></i></span></summary>
      <dl class="facts"><dt>נוצל</dt><dd class="num">$${used.toFixed(2)} מתוך $${cap.toFixed(2)}</dd>
        <dt>פניות</dt><dd class="num">${(u && u.requests) || 0}</dd>
        ${u && u.topups ? `<dt>נרכש החודש</dt><dd class="num">${u.topups} × $${(+pl.topup_usd).toFixed(0)}</dd>` : ""}</dl>
      <label class="fr-auto"><input type="checkbox" id="frAuto" ${auto ? "checked" : ""}> רכישה אוטומטית כשהמכסה נגמרת – כדי שהעבודה לא תיעצר</label>
      <p class="mut fr-small">${auto ? "ב־80% תגיע התראה. אפשר לבטל כאן בכל רגע." : "כבוי: כשהמכסה תיגמר החבר ייעצר עד החודש הבא."}</p></details>`;
    if (u && u.blocked_at) box.querySelector("details").open = true;
    $("#frAuto").onchange = async (e) => {
      const on = e.target.checked;
      if (!pl) { say("ההגדרה תיפתח אחרי השיחה הראשונה עם החבר"); e.target.checked = !on; return; }
      const { error } = await sb.from("friend_plan").update({ auto_topup: on }).eq("tenant_id", STORE.tenant_id);
      if (error) { say("לא נשמר: " + error.message); e.target.checked = !on; return; }
      say(on ? "רכישה אוטומטית הודלקה" : "רכישה אוטומטית כובתה"); usage();
    };
  }

  /* ---------- "מה ישתנה" ---------- */
  async function pendingActions() {
    const box = $("#frPending"); if (!box) return;
    const { data } = await sb.from("friend_actions").select("id,kind,title,summary,changes,status,created_at,expires_at,result,thread_id")
      .eq("tenant_id", STORE.tenant_id).eq("status", "pending").order("created_at", { ascending: false }).limit(20);
    // מה שבשיחה הנוכחית – מוצג בתוכה. כרטיס בלי שיחה (נוצר מחוץ לחבר) – תמיד כאן (06/12: בשיחה חדשה null === null הסתיר אותו)
    const rows = (data || []).filter((a) => !a.thread_id || a.thread_id !== S.thread);
    box.innerHTML = rows.length ? `<h3>ממתין לאישור (${rows.length})</h3><div class="fr-acts">${rows.map(actionCard).join("")}</div>` : "";
    wire(box);
  }
  function actionCard(a) {
    const can = approvers(a.kind).includes(ROLE);
    const ch = Array.isArray(a.changes) ? a.changes : [];
    const live = a.status === "pending";
    return `<article class="fr-act ${esc(a.status)}" data-a="${esc(a.id)}">
      <div class="fr-act-h"><span class="tag">${esc(KIND_HE[a.kind] || a.kind)}</span><span class="fr-st">${esc(STATUS_HE[a.status] || a.status)}</span></div>
      <b>${esc(a.title)}</b>
      ${a.summary ? `<p class="mut">${esc(a.summary)}</p>` : ""}
      <div class="what"><span class="tcl">מה ישתנה</span>${ch.length ? `<table class="fr-diff"><tbody>${ch.map((c) => `<tr><th>${esc(c.field)}${c.where ? `<small>${esc(c.where)}</small>` : ""}</th>
        <td class="fr-from">${c.from == null ? `<span class="mut">ריק</span>` : esc(c.from)}</td><td aria-hidden="true">←</td><td class="fr-to">${esc(c.to ?? "ריק")}</td></tr>`).join("")}</tbody></table>` : ""}</div>
      ${a.kind === "product_cloud" && live ? `<p class="fr-small mut">אחרי האישור – יורד לחנות במשימה שהבעלים מאשר.</p>` : ""}
      ${a.status === "failed" && a.result && a.result.error ? `<p class="tag-err">${esc(a.result.error)}</p>` : ""}
      ${(a.kind === "label_image" || a.kind === "scale_format") && live ? `<p class="fr-small mut">אחרי האישור – יורד למחשב בחנות, שמגבה, כותב רק לפורמט זמני או לפורמט הניסיון, ומאמת בקריאה חוזרת.</p>` : ""}
      ${a.status === "applied" && a.result && a.result.task_id ? `<div class="fr-task" data-task="${esc(a.id)}" data-kind="${esc(a.kind)}"><p class="fr-small mut">בודק מה קורה בחנות…</p></div>` : ""}
      ${live ? (can ? `<div class="fr-act-b"><button class="btn" data-no type="button">דחה</button><button class="btn amber" data-yes type="button">${a.kind === "dev_request" ? "שלח לפיתוח" : "אשר"}</button></div>`
        : `<p class="fr-small mut">ממתין לאישור של ${a.kind === "screen_access" || a.kind === "employee_screen" || a.kind === "dev_request" ? "הבעלים" : "מנהל או הבעלים"}.</p>`) : ""}
    </article>`;
  }
  // תמונה במדבקה: מצב המשימה בחנות ותצוגה מקדימה (רענון כל 5 שניות עד מצב סופי, עד 5 דקות)
  function watchTask(box, n = 0) {
    if (!box.isConnected) return;
    sb.rpc("friend_task_state", { p_action: box.dataset.task }).then(({ data, error }) => {
      if (!box.isConnected) return;
      if (error) { box.innerHTML = `<p class="fr-small mut">${esc(error.message)}</p>`; return; }
      const st = data && data.state, r = (data && data.result) || {};
      const fin = ["reported", "done", "failed", "rejected"].includes(st);
      const fm = r.format || r.slot, im = (r.image && r.image.mm) || r.mm, len = r.length_mm || r.height_mm;
      const facts = [fm && r.machine ? `${fm} במשקל ${r.machine}` : "", r.op === "temp_create" && r.plu ? `מוצר ניסיון ${r.plu} (היה ${r.orig_format})` : "",
        r.op === "restore" && r.back_to ? `מוצר ${r.plu} חזר ל-${r.back_to}` : "", im ? `תמונה ${im[0]}×${im[1]} מ"מ` : "",
        len ? `אורך המדבקה ${len[0]}→${len[1]} מ"מ` : "", r.verified ? "אומת בקריאה חוזרת" : "",
        r.backup ? "יש גיבוי" : ""].filter(Boolean).join(" · ");
      const scaleish = ["label_image", "scale_format", "scale_format_trial"].includes(box.dataset.kind || "label_image");
      const stHe = st === "done" && !scaleish ? "בוצע בחנות" : st === "reported" && !scaleish ? "הוכן בחנות – מצב דיווח, לא נכתב" : TASK_HE[st];
      box.innerHTML = `<p class="fr-small"><b>${esc(stHe || "ממתין למחשב בחנות…")}</b></p>
        ${facts ? `<p class="fr-small mut num">${esc(facts)}</p>` : ""}
        ${r.error ? `<p class="tag-err">${esc(r.error)}</p>` : ""}
        ${r.note ? `<p class="fr-small mut">${esc(r.note)}</p>` : ""}
        ${r.preview_png_b64 ? `<img class="fr-preview" tabindex="0" alt="תצוגה מקדימה של המדבקה" src="data:${b64Type(r.preview_png_b64)};base64,${r.preview_png_b64.replace(/[^A-Za-z0-9+/=]/g, "")}" style="display:block;max-width:100%;width:228px;border:1px solid currentColor;border-radius:2px;background:#fff;margin-top:6px">` : ""}`;
      if (!fin && n < 90) setTimeout(() => watchTask(box, n + 1), n < 60 ? 2000 : 5000);   // 0111: הסוכן מתחיל מיד – בודקים כל 2 שניות
    });
  }
  function wire(root) {
    root.querySelectorAll(".fr-task[data-task]").forEach((b) => watchTask(b));
    root.querySelectorAll(".fr-act[data-a]").forEach((el) => {
      const id = el.dataset.a;
      const yes = el.querySelector("[data-yes]"), no = el.querySelector("[data-no]");
      if (yes) yes.onclick = () => decide(el, id, true);
      if (no) no.onclick = () => decide(el, id, false);
    });
  }
  async function decide(el, id, approve) {
    el.querySelectorAll("button").forEach((b) => (b.disabled = true));
    const { data, error } = await sb.rpc("friend_decide", { p_action: id, p_approve: approve });
    if (error) { say(error.message); el.querySelectorAll("button").forEach((b) => (b.disabled = false)); return; }
    const { data: a } = await sb.from("friend_actions").select("id,kind,title,summary,changes,status,result,thread_id").eq("id", id).single();
    if (a) {
      const parent = el.parentElement; el.outerHTML = actionCard(a);
      const nb = parent && parent.querySelector(`.fr-task[data-task="${CSS.escape(id)}"]`);
      if (nb) watchTask(nb);
    }
    say({ applied: "בוצע ונרשם ביומן", rejected: "נדחה", failed: "לא בוצע – הסיבה בכרטיס", expired: "פג תוקף – לבקש מחדש" }[data && data.status] || "נשמר");
    if (approve && a && (a.status === "applied" || a.status === "failed")) followAfter(a);
  }

  /* אפי 06/12: אחרי "אשר" החבר ממשיך לבד. אם האישור הוריד משימה לחנות – מחכים שתסתיים (done / דווח / נכשל),
     ואז שולחים לחבר followup=<כרטיס>. השרת בונה את ההודעה מהמסד; בשיחה מופיע "✓ אישרתי: …". */
  const FINAL = ["reported", "done", "failed", "rejected"];
  async function followAfter(a) {
    if (!a.thread_id || a.thread_id !== S.thread) return;          // כרטיס משיחה אחרת – בלי המשך אוטומטי
    S.followed = S.followed || new Set();
    if (S.followed.has(a.id)) return; S.followed.add(a.id);
    if (a.status === "applied" && a.result && a.result.task_id) {
      for (let n = 0; n < 180; n++) {                                 // עד ~7 דקות (2 שנ', ואחרי דקה – 5 שנ')
        await new Promise((r) => setTimeout(r, n < 30 ? 2000 : 5000));
        if (S.thread !== a.thread_id) return;
        const { data } = await sb.rpc("friend_task_state", { p_action: a.id });
        if (data && (FINAL.includes(data.state) || data.state == null)) break;
      }
    }
    if (S.thread !== a.thread_id) return;
    send("", { followup: a.id, shown: `✓ אישרתי: ${a.title || ""}` });
  }

  /* 16/12 (אפי) – "השיחה הפעילה": שלחו הודעה, עברו למסך אחר וחזרו → החבר פותח את אותה שיחה (עם התשובה, או "עדיין עובד").
     נשמר בזיכרון ובמכשיר (גם אם האפליקציה נסגרה ברקע), לכל חנות; פעילה = הודעה ב־30 הדקות האחרונות. "שיחה חדשה" שוכח. */
  const LAST_MIN = 30;
  const lastKey = () => "sa_fr_last_" + (STORE && STORE.id);
  function remember(id) {
    if (!id) return;
    S.homeThread = id;
    try { localStorage.setItem(lastKey(), JSON.stringify({ id, at: Date.now() })); } catch (_) {}
  }
  function recall() {
    try {
      const r = JSON.parse(localStorage.getItem(lastKey()) || "null");
      return r && r.id && Date.now() - r.at < LAST_MIN * 60000 ? r.id : null;
    } catch (_) { return null; }
  }
  function forget() { try { localStorage.removeItem(lastKey()); } catch (_) {} }

  /* ---------- שיחה ---------- */
  async function drawThread() {
    const log = $("#frLog"); if (!log) return;
    const sug = $("#frSug");
    if (!S.thread) {
      log.innerHTML = `<div class="fr-hello"><svg class="fr-seat" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="30" fill="currentColor"/><g fill="currentColor"><rect x="52" y="8" width="16" height="14"/><rect x="98" y="53" width="14" height="16"/><rect x="52" y="98" width="16" height="14"/></g><rect x="8" y="53" width="14" height="16" class="fr-amber"/></svg>
        <b>שלום, מה נבדוק?</b><span class="mut">שאלות על העסק – מיד. שינויים – בכרטיס "מה ישתנה", ורק אחרי שתאשר.</span></div>`;
      sug.hidden = false;
      sug.innerHTML = (SUGGEST[ROLE] || SUGGEST.worker).map((q) => `<button type="button" class="fr-chip">${esc(q)}</button>`).join("");
      sug.querySelectorAll(".fr-chip").forEach((b) => (b.onclick = () => send(b.textContent)));
      return;
    }
    sug.hidden = true;
    log.innerHTML = `<div class="empty">טוען…</div>`;
    const [{ data: msgs }, { data: acts }] = await Promise.all([
      sb.from("friend_messages").select("id,role,text,created_at").eq("thread_id", S.thread).in("role", ["user", "assistant"]).order("id").limit(400),
      sb.from("friend_actions").select("id,kind,title,summary,changes,status,result,created_at").eq("thread_id", S.thread).order("created_at")]);
    const items = [...(msgs || []).filter((m) => m.text).map((m) => ({ at: m.created_at, html: bubble(m.role, m.text, m.created_at) })),
      ...(acts || []).map((a) => ({ at: a.created_at, html: actionCard(a) }))].sort((x, y) => new Date(x.at) - new Date(y.at));
    log.innerHTML = items.map((i) => i.html).join("") || `<div class="empty">השיחה ריקה</div>`;
    wire(log); scrollDown(!S.embedded || S.stick);   // משולב: לא מושכים את הדף לסוף בפתיחה (הבאנר למעלה)
    if (!S.busy) watch(S.thread, 0);
    else waitBubble(true);   // 09/12 (אפי) – חזרו למסך בזמן שהתשובה עוד נכתבת: "עדיין עובד", ובסוף – השיחה מצוירת מחדש (send/finally)
  }

  /* 09/12 (אפי) – תשובה שעוד רצה ברקע (יצאו מהמסך באמצע) או שנקטעה:
     רץ (busy_until בעתיד) → "החבר עדיין עובד…" ובדיקה כל 4 שנ', וכשמוכן – השיחה מצוירת מחדש עם התשובה.
     נקטעה (לא רץ ואין תשובה) → ממשיכים מאותה נקודה (resume), עד פעמיים ברצף. */
  const unfinishedRow = (r) => !!r && (r.role === "user" || r.role === "tool" ||
    (r.role === "assistant" && Array.isArray(r.content) && r.content.some((b) => b && b.type === "tool_use")));
  function waitBubble(t) {
    const log = $("#frLog"); if (!log) return;
    let w = $("#frWait");
    if (!t) { if (w) w.remove(); return; }
    if (!w) { log.insertAdjacentHTML("beforeend", `<div class="fr-b him live" id="frWait"><div class="fr-t"></div><div class="fr-tool mut"></div></div>`); w = $("#frWait"); scrollDown(); }
    w.querySelector(".fr-t").innerHTML = t === true ? `<span class="fr-typing" aria-label="החבר כותב"><i></i><i></i><i></i></span>` : `<p>${esc(t)}</p>`;
    w.querySelector(".fr-tool").textContent = t === true ? "החבר עדיין עובד על התשובה – אפשר לצאת מהמסך, היא תחכה כאן" : "";
    if (t !== true) w.classList.remove("live");
  }
  async function watch(tid, n) {
    clearTimeout(S.watchT);
    if (!tid || S.thread !== tid || !$("#frLog") || S.busy) return;
    const [{ data: th }, { data: last }] = await Promise.all([
      sb.from("friend_threads").select("busy_until").eq("id", tid).maybeSingle(),
      sb.from("friend_messages").select("role,content,created_at").eq("thread_id", tid).order("id", { ascending: false }).limit(1).maybeSingle()]);
    if (S.thread !== tid || S.busy || !$("#frLog")) return;
    if (!unfinishedRow(last)) { S.resumes = 0; if (n) drawThread(); else waitBubble(false); return; }
    const running = th && th.busy_until && new Date(th.busy_until) > Date.now();
    const fresh = last && Date.now() - new Date(last.created_at) < 15000;
    if ((running || fresh) && n < 90) { waitBubble(true); S.watchT = setTimeout(() => watch(tid, n + 1), 4000); return; }
    if ((S.resumes || 0) >= 2) { waitBubble("התשובה נעצרה באמצע. כתוב \"המשך\" ואמשיך מאותה נקודה."); return; }
    S.resumes = (S.resumes || 0) + 1; waitBubble(false);
    send("", { resume: true });
  }
  function bubble(role, text, at, att) {
    // תמונה שצורפה: בבועה – התמונה הקטנה; בהגדלה – התמונה ששלחנו (עד 1568 פיקסלים), שמורה בזיכרון בלבד
    const files = (att || []).length ? `<div class="fr-files">${att.map((a) => a.thumb
      ? `<img src="${a.thumb}" alt="${esc(a.name)}" tabindex="0"${a.data && /^image\//.test(a.media_type || "") ? ` data-full="${keepFull(`data:${a.media_type};base64,${a.data}`)}"` : ""}>`
      : `<span class="fr-file">${esc(a.label || a.name)}</span>`).join("")}</div>` : "";
    const body = role === "user" ? (text ? `<div class="fr-t">${esc(text).replace(/\n/g, "<br>")}</div>` : "") : `<div class="fr-t">${fmt(text)}</div>`;
    return `<div class="fr-b ${role === "user" ? "me" : "him"}${role === "user" && /^✓ אישרתי: /.test(text || "") ? " auto" : ""}">${files}${body}${at ? `<time class="num">${when(at)}</time>` : ""}</div>`;
  }

  /* ---------- צירופים: תמונה, סרטון (כמה פריימים), PDF, טקסט/CSV, אקסל ---------- */
  const LIM = { files: 10, imgSide: 1568, videoFrames: 6, frameSide: 1024, pdfBytes: 8e6, textChars: 150000, totalB64: 14e6 };
  const kb = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1e3)) + " KB";
  const b64len = () => (S.att || []).reduce((s, a) => s + (a.data ? a.data.length : 0) + (a.text ? a.text.length : 0), 0);

  function drawAtt() {
    const box = $("#frAtt"); if (!box) return;
    const a = S.att || [];
    box.hidden = !a.length && !S.preparing;
    box.innerHTML = a.map((x, i) => `<span class="fr-chipf">${x.thumb ? `<img src="${x.thumb}" alt="">` : ""}<span>${esc(x.label || x.name)}</span>
      ${x.raw ? `<button type="button" class="fr-pm${x.promo ? " on" : ""}" data-pm="${i}" aria-pressed="${x.promo ? "true" : "false"}">${x.promo ? "✓ " : ""}למסך הלקוח</button>` : ""}
      <button type="button" data-rm="${i}" aria-label="הסר ${esc(x.name)}">×</button></span>`).join("") + (S.preparing ? `<span class="fr-chipf mut">מכין…</span>` : "");
    box.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => { S.att.splice(+b.dataset.rm, 1); drawAtt(); }));
    // 0260: סרטון מקורי לסרטון המבצעים – עולה לדלי promo-media רק כשמסמנים (בעלים/מנהל)
    box.querySelectorAll("[data-pm]").forEach((b) => (b.onclick = () => { const x = S.att[+b.dataset.pm]; x.promo = !x.promo; drawAtt(); }));
  }

  async function addFile(f) {
    if ((S.att || []).length >= LIM.files) { say(`אפשר עד ${LIM.files} קבצים בהודעה אחת`); return; }
    S.preparing = true; drawAtt();
    try {
      const t = (f.type || "").toLowerCase(), n = f.name || "קובץ", ext = (n.split(".").pop() || "").toLowerCase();
      let items = [];
      if (t.startsWith("image/")) items = [await imageItem(f, n)];
      else if (t.startsWith("video/")) items = await videoItems(f, n);
      else if (t === "application/pdf" || ext === "pdf") {
        if (f.size > LIM.pdfBytes) throw new Error(`הקובץ ${n} גדול מדי (${kb(f.size)}). עד ${kb(LIM.pdfBytes)}.`);
        items = [{ kind: "pdf", name: n, media_type: "application/pdf", data: await fileB64(f), label: `${n} · ${kb(f.size)}` }];
        items = items.concat(await pdfPageImages(f, n));   // עיצוב מדבקה ב-PDF → גם תמונה של כל עמוד (עד 4) – רקע לפרופיל המדבקה (0101)
      } else if (["ttf", "otf"].includes(ext)) {             // 0103: גופן של המכונה – לתצוגה המדויקת (לא נשלח לבינה)
        if (f.size > LIM.pdfBytes) throw new Error(`קובץ הגופן ${n} גדול מדי (${kb(f.size)}). עד ${kb(LIM.pdfBytes)}.`);
        if (!/^[A-Za-z0-9 ._()-]{1,80}\.(ttf|otf)$/i.test(n)) throw new Error(`שם קובץ הגופן ${n} – צריך אותיות לועזיות וספרות בלבד`);
        items = [{ kind: "font", name: n, data: await fileB64(f), label: `גופן: ${n} · ${kb(f.size)}` }];
      } else if (["xlsx", "xls"].includes(ext) || /spreadsheet|excel/.test(t)) items = [await excelItem(f, n)];
      else if (t.startsWith("text/") || ["csv", "txt", "tsv", "json"].includes(ext)) {
        let s = await f.text(); const cut = s.length > LIM.textChars; if (cut) s = s.slice(0, LIM.textChars);
        items = [{ kind: "text", name: n, text: s + (cut ? "\n…(הקובץ נחתך)" : ""), label: `${n} · ${kb(f.size)}` }];
      } else throw new Error(`סוג הקובץ ${n} לא נתמך. אפשר תמונה, סרטון, PDF, אקסל, CSV או גופן (‎.ttf/.otf).`);
      S.att = (S.att || []).concat(items);
      if (b64len() > LIM.totalB64) { S.att = S.att.slice(0, S.att.length - items.length); throw new Error("זה יותר מדי לשליחה אחת. שלח קודם את מה שכבר צירפת."); }
    } catch (e) { say(e.message || "לא הצלחתי לקרוא את הקובץ"); }
    finally { S.preparing = false; drawAtt(); }
  }

  const fileB64 = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = () => no(new Error("לא הצלחתי לקרוא את הקובץ")); r.readAsDataURL(f); });
  function toJpeg(src, w, h, side) {
    const k = Math.min(1, side / Math.max(w, h)), c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0, c.width, c.height);
    const url = c.toDataURL("image/jpeg", 0.85);
    const tc = document.createElement("canvas"), tk = Math.min(1, 160 / Math.max(c.width, c.height));
    tc.width = Math.round(c.width * tk); tc.height = Math.round(c.height * tk); tc.getContext("2d").drawImage(c, 0, 0, tc.width, tc.height);
    return { data: url.split(",")[1], thumb: tc.toDataURL("image/jpeg", 0.7) };
  }
  async function imageItem(f, n) {
    let bmp;
    try { bmp = await createImageBitmap(f, { imageOrientation: "from-image" }); }
    catch { bmp = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error(`לא הצלחתי לפתוח את התמונה ${n}`)); i.src = URL.createObjectURL(f); }); }
    const j = toJpeg(bmp, bmp.width, bmp.height, LIM.imgSide);
    return { kind: "image", name: n, media_type: "image/jpeg", data: j.data, thumb: j.thumb, label: n };
  }
  async function videoItems(f, n) {
    const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = URL.createObjectURL(f);
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error(`לא הצלחתי לפתוח את הסרטון ${n}`)); });
    const dur = isFinite(v.duration) && v.duration > 0 ? v.duration : 1, N = Math.max(1, Math.min(LIM.videoFrames, Math.ceil(dur / 2)));
    const out = [];
    for (let i = 0; i < N; i++) {
      const at = N === 1 ? Math.min(0.5, dur / 2) : (dur * (i + 0.5)) / N;
      await new Promise((ok) => { v.onseeked = ok; v.currentTime = at; setTimeout(ok, 3000); });
      const j = toJpeg(v, v.videoWidth, v.videoHeight, LIM.frameSide);
      out.push({ kind: "image", name: `${n} – תמונה ${i + 1} מתוך ${N} (שנייה ${at.toFixed(1)})`, media_type: "image/jpeg", data: j.data, thumb: j.thumb, label: i ? `+${i}` : `סרטון ${n}` });
    }
    if (out[0] && (ROLE === "owner" || ROLE === "manager") && f.size <= 60e6) out[0].raw = f;   // 0260 – אפשר לשלוח גם את הקובץ עצמו למסך הלקוח
    URL.revokeObjectURL(v.src);
    return out;
  }
  /* עמודים ראשונים של PDF כתמונה (pdf.js) – כדי שהחבר יוכל לשמור עיצוב מדבקה כרקע. נכשל → רק ה-PDF, בלי הודעה */
  async function pdfPageImages(f, n, maxPages = 4) {
    try {
      const base = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
      if (!window.pdfjsLib) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = base + "pdf.min.js"; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.js";
      const raw = new Uint8Array(await f.arrayBuffer());
      const trims = pdfTrimBoxes(raw);
      const doc = await window.pdfjsLib.getDocument({ data: raw.slice() }).promise;
      const out = [];
      for (let p = 1; p <= Math.min(maxPages, doc.numPages); p++) {
        const page = await doc.getPage(p), v0 = page.getViewport({ scale: 1 });
        /* גבולות המדבקה (TrimBox): קובץ של בית דפוס כולל שוליים, גלישה (bleed) וסימני חיתוך – חותכים בדיוק לקו החיתוך */
        const tb = trims.length === doc.numPages ? trims[p - 1] : (trims.length && trims.every((t) => t.join() === trims[0].join()) ? trims[0] : null);
        const tw = tb ? Math.abs(tb[2] - tb[0]) : v0.width, th = tb ? Math.abs(tb[3] - tb[1]) : v0.height;
        const vp = page.getViewport({ scale: Math.min(6, LIM.imgSide / Math.max(tw, th)) });
        const c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: g, viewport: vp }).promise;
        let src = c, cut = false;
        if (tb) {
          const [ax, ay, bx, by] = vp.convertToViewportRectangle(tb);
          const x = Math.max(0, Math.round(Math.min(ax, bx))), y = Math.max(0, Math.round(Math.min(ay, by)));
          const w = Math.min(c.width - x, Math.round(Math.abs(bx - ax))), h = Math.min(c.height - y, Math.round(Math.abs(by - ay)));
          if (w > 20 && h > 20 && (w < c.width - 2 || h < c.height - 2)) {
            src = document.createElement("canvas"); src.width = w; src.height = h;
            src.getContext("2d").drawImage(c, x, y, w, h, 0, 0, w, h); cut = true;
          }
        }
        const j = toJpeg(src, src.width, src.height, LIM.imgSide);
        const mm = cut ? ` – חתוך לגבולות המדבקה ${Math.round(tw / 72 * 25.4)}×${Math.round(th / 72 * 25.4)} מ"מ` : "";
        out.push({ kind: "image", name: `${n} – עמוד ${p} (תמונה${mm})`, media_type: "image/jpeg", data: j.data, thumb: j.thumb, label: `עמוד ${p}` });
      }
      return out;
    } catch { return []; }
  }
  /* /TrimBox [x0 y0 x1 y1] מתוך הקובץ (pdf.js לא חושף אותו). לפי סדר הופעה – משמש רק כשמספרם = מספר העמודים או שכולם זהים */
  function pdfTrimBoxes(raw) {
    try {
      const txt = new TextDecoder("latin1").decode(raw);
      return [...txt.matchAll(/\/TrimBox\s*\[\s*([-\d.\s]+?)\s*\]/g)]
        .map((m) => m[1].split(/\s+/).map(Number))
        .filter((a) => a.length === 4 && a.every(Number.isFinite) && a[2] !== a[0] && a[3] !== a[1]);
    } catch { return []; }
  }
  async function excelItem(f, n) {
    if (!window.XLSX) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"; s.onload = ok; s.onerror = () => no(new Error("לא הצלחתי לטעון את קורא האקסל")); document.head.appendChild(s); });
    const wb = window.XLSX.read(await f.arrayBuffer(), { type: "array" });
    let s = wb.SheetNames.map((sh) => `### גיליון: ${sh}\n` + window.XLSX.utils.sheet_to_csv(wb.Sheets[sh], { blankrows: false })).join("\n\n");
    const cut = s.length > LIM.textChars; if (cut) s = s.slice(0, LIM.textChars) + "\n…(הקובץ נחתך)";
    return { kind: "text", name: n, text: s, label: `${n} · ${wb.SheetNames.length} גיליונות` };
  }

  /* דיבור → טקסט: דרך המיקרופון של מקלדת הטלפון (גוגל), לא כפתור במסך – החלטת אפי 01/12 */

  /* ניקוי התיבה אחרי שליחה. במקלדת של גוגל המילה שבאמצע הקלדה ("composition") חוזרת לתיבה
     אחרי שרוקנו אותה – לכן מסיימים את ההקלדה (blur), מרוקנים, ומרוקנים שוב אחרי רגע. */
  function clearBox(ta) {
    const empty = () => { ta.value = ""; ta.style.height = "auto"; };
    const wasFocused = document.activeElement === ta;
    if (wasFocused) ta.blur();
    empty();
    requestAnimationFrame(empty);
    setTimeout(() => { empty(); if (wasFocused && !matchMedia("(pointer:coarse)").matches) ta.focus(); }, 80);
  }
  /* גלילה לסוף השיחה. הגלילה היא של הדף כולו, ושורת הכתיבה נדבקת מעל הלשוניות – לכן גוללים לתחתית הדף
     (שם השורה יושבת במקומה, מיד אחרי ההודעה האחרונה) ולא scrollIntoView של ההודעה, שמשאיר אותה מאחורי השורה.
     "דבוק לסוף" (S.stick): כל עוד המשתמש בתחתית – כל גדילה (הזרמה, כרטיס, תמונה, מקלדת) מחזירה לסוף;
     גלל למעלה לקרוא – לא מושכים אותו. */
  const atEnd = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80;
  const toEnd = (smooth) => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  const scrollDown = (force) => { if (force) S.stick = true; if (S.stick) toEnd(false); };

  /* מצב המסך בטלפון: המקלדת מקטינה את התוכן (interactive-widget=resizes-content) כדי שהשורה תעלה איתה,
     וכשהמקלדת פתוחה – הלשוניות מוסתרות והשורה יורדת לתחתית. רק במסך החבר; ביציאה הכול חוזר. */
  const VP = document.querySelector('meta[name="viewport"]');
  const VP0 = VP ? VP.getAttribute("content") : "";
  function screenOn() {
    if (S.on) return; S.on = true; S.stick = !S.embedded; S.vvMax = 0;   // משולב: נדבק לסוף רק אחרי שליחה / גלילה לתחתית
    document.documentElement.classList.add("fr-on");
    if (VP && !/interactive-widget/.test(VP0)) VP.setAttribute("content", VP0 + ", interactive-widget=resizes-content");
    // תזוזה למעלה = המשתמש גולל לקרוא (אנחנו גוללים רק למטה). חוזר לתחתית = נדבק שוב.
    // שינוי גובה המסך (מקלדת נסגרת) מזיז את הגלילה בעצמו – לא נחשב.
    S.lastY = window.scrollY;
    S.onScroll = () => {
      const y = window.scrollY;
      // תוכן שהתקצר (צירוף שנשלח, תיבה שהתכווצה) מקצץ את הגלילה למעלה – אבל משאיר אותנו בתחתית בדיוק
      const atMax = y >= document.documentElement.scrollHeight - window.innerHeight - 1;
      if (y < S.lastY - 1 && !atMax && Date.now() - (S.vvAt || 0) > 400) S.stick = false;
      else if (y > S.lastY && atEnd()) S.stick = true;
      S.lastY = y;
    };
    S.onVV = () => {
      S.vvAt = Date.now();
      const vv = window.visualViewport, h = vv ? vv.height : window.innerHeight;
      if (h > S.vvMax) S.vvMax = h;
      const kb = h < S.vvMax - 120 && document.activeElement && document.activeElement.id === "frText";
      document.documentElement.classList.toggle("fr-kb", !!kb);
      if (S.stick) requestAnimationFrame(() => toEnd(false));
    };
    S.onRot = () => { S.vvMax = 0; };
    window.addEventListener("scroll", S.onScroll, { passive: true });
    (window.visualViewport || window).addEventListener("resize", S.onVV);
    window.addEventListener("orientationchange", S.onRot);
    // לפני שמושכים לסוף – בודקים קודם אם המשתמש גלל למעלה (אירוע ה-scroll עוד לא הגיע באותה מסגרת)
    S.ro = new ResizeObserver(() => { S.onScroll(); if (S.stick) { toEnd(false); S.lastY = window.scrollY; } });
    const fr = document.querySelector("#v .fr"); if (fr) S.ro.observe(fr);
    S.onVV();
  }
  function screenOff() {
    if (!S.on) return; S.on = false;
    document.documentElement.classList.remove("fr-on", "fr-kb");
    if (VP) VP.setAttribute("content", VP0);
    window.removeEventListener("scroll", S.onScroll);
    (window.visualViewport || window).removeEventListener("resize", S.onVV);
    window.removeEventListener("orientationchange", S.onRot);
    if (S.ro) S.ro.disconnect();
  }
  // יציאה מהחבר: מסך אחר שאינו החבר המלא, ואינו מסך הבית עם החבר המשולב (שם mount מחבר מחדש)
  window.addEventListener("hashchange", () => {
    const r = location.hash.slice(1).split(":")[0] || "home";
    if (r === "friend") return;
    if (r !== "home") S.embedded = false;
    if (!S.embedded) screenOff();
  });

  /* ---------- הגדלת תמונה: מסך מלא, צביטה / גלגלת / + −, גרירה, מעבר בין לפני–אחרי.
     "חזור" של הטלפון סוגר (pushState בלי לשנות את הכתובת – בלי hashchange, כך שהמסך לא נטען מחדש).
     מציגים את המקור עצמו (naturalWidth) – לא את הגודל שבבועה. ---------- */
  const FULL = new Map(); let fullN = 0;
  function keepFull(url) { const k = "f" + (++fullN); FULL.set(k, url); return k; }
  const LB = { el: null, list: [], i: 0, s: 1, fit: 1, x: 0, y: 0, nw: 0, nh: 0, pts: new Map(), last: null, tap: null, pushed: false };
  const zoomable = (img) => !!(img && img.tagName === "IMG" && img.closest("#v .fr") && !img.closest(".fr-chipf, .fr-lb"));
  document.addEventListener("click", (e) => { const img = e.target.closest && e.target.closest("img"); if (zoomable(img)) { e.preventDefault(); lbOpen(img); } });
  document.addEventListener("keydown", (e) => {
    if (LB.el && !LB.el.hidden) {
      if (e.key === "Escape") { e.preventDefault(); lbClose(); }
      else if (e.key === "ArrowLeft" || e.key === "ArrowRight") lbGo(e.key === "ArrowLeft" ? 1 : -1);   // ימין לשמאל: שמאלה = הבאה
      else if (e.key === "+" || e.key === "=") lbZoom(1.5);
      else if (e.key === "-") lbZoom(1 / 1.5);
      return;
    }
    if ((e.key === "Enter" || e.key === " ") && zoomable(document.activeElement)) { e.preventDefault(); lbOpen(document.activeElement); }
  });
  window.addEventListener("popstate", () => { if (LB.pushed) { LB.pushed = false; lbHide(); } });
  window.addEventListener("hashchange", () => { LB.pushed = false; lbHide(); });
  window.addEventListener("resize", () => { if (LB.el && !LB.el.hidden) lbFit(); });

  function lbBuild() {
    if (LB.el) return;
    const d = document.createElement("div");
    d.className = "fr-lb"; d.hidden = true;
    d.setAttribute("role", "dialog"); d.setAttribute("aria-modal", "true"); d.setAttribute("aria-label", "תמונה בגודל מלא");
    d.innerHTML = `<div class="fr-lb-top"><div class="fr-lb-cap"></div><button type="button" class="fr-lb-x" aria-label="סגור">×</button></div>
      <div class="fr-lb-tabs" role="tablist"></div>
      <div class="fr-lb-stage"><img alt="" draggable="false"></div>
      <div class="fr-lb-bar">
        <button type="button" data-go="-1" aria-label="התמונה הקודמת">›</button>
        <button type="button" data-z="out" aria-label="הקטן">−</button>
        <button type="button" data-z="fit" class="num" aria-label="התאם למסך"></button>
        <button type="button" data-z="in" aria-label="הגדל">+</button>
        <button type="button" data-go="1" aria-label="התמונה הבאה">‹</button></div>`;
    document.body.appendChild(d); LB.el = d;
    d.querySelector(".fr-lb-x").onclick = lbClose;
    d.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => lbGo(+b.dataset.go)));
    d.querySelector('[data-z="in"]').onclick = () => lbZoom(1.5);
    d.querySelector('[data-z="out"]').onclick = () => lbZoom(1 / 1.5);
    d.querySelector('[data-z="fit"]').onclick = () => lbFit();
    const st = d.querySelector(".fr-lb-stage"), img = st.querySelector("img");
    img.onload = () => { lbErr(""); LB.nw = img.naturalWidth || 1; LB.nh = img.naturalHeight || 1; lbFit(); };
    img.onerror = () => lbErr("התמונה לא נטענה. סגור ונסה שוב, או בקש מהחבר לצייר אותה מחדש.");
    const pos = (e) => { const r = st.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    st.addEventListener("wheel", (e) => { e.preventDefault(); const p = pos(e); lbZoomAt(Math.exp(-e.deltaY * 0.0015), p.x, p.y); }, { passive: false });
    st.addEventListener("pointerdown", (e) => {
      try { st.setPointerCapture(e.pointerId); } catch (_) {}
      LB.pts.set(e.pointerId, pos(e)); LB.last = null; LB.moved = false;
    });
    st.addEventListener("pointermove", (e) => {
      if (!LB.pts.has(e.pointerId)) return;
      const prev = LB.pts.get(e.pointerId), p = pos(e); LB.pts.set(e.pointerId, p);
      if (Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y) > 0) LB.moved = true;
      if (LB.pts.size === 1) { LB.x += p.x - prev.x; LB.y += p.y - prev.y; lbApply(); return; }
      const [a, b] = [...LB.pts.values()], mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      if (LB.last) { LB.x += mid.x - LB.last.mid.x; LB.y += mid.y - LB.last.mid.y; lbZoomAt(dist / LB.last.dist, mid.x, mid.y); }
      LB.last = { mid, dist };
    });
    const up = (e) => {
      if (!LB.pts.has(e.pointerId)) return;
      const p = LB.pts.get(e.pointerId), single = LB.pts.size === 1;
      LB.pts.delete(e.pointerId); LB.last = null;
      if (!single || LB.moved || e.type === "pointercancel") return;
      // הקשה כפולה: מגדיל פי 2.5 במקום ההקשה, או חוזר להתאמה למסך
      const now = Date.now();
      if (LB.tap && now - LB.tap.t < 320 && Math.hypot(p.x - LB.tap.x, p.y - LB.tap.y) < 30) {
        LB.tap = null; if (LB.s > LB.fit * 1.05) lbFit(); else lbZoomAt(2.5, p.x, p.y);
      } else LB.tap = { t: now, x: p.x, y: p.y };
    };
    st.addEventListener("pointerup", up); st.addEventListener("pointercancel", up);
  }
  function lbOpen(img) {
    lbBuild();
    const grp = img.closest(".fr-pics, .fr-files"), imgs = grp ? [...grp.querySelectorAll("img")] : [img];
    LB.list = imgs.map((im) => {
      const fig = im.closest("figure"), cap = fig && fig.querySelector("figcaption");
      return { src: (im.dataset.full && FULL.get(im.dataset.full)) || im.currentSrc || im.src, cap: ((cap && cap.textContent) || im.alt || "").trim() };
    });
    LB.i = Math.max(0, imgs.indexOf(img));
    LB.back = document.activeElement;
    LB.el.hidden = false; document.documentElement.classList.add("fr-lb-on");
    if (!LB.pushed) { history.pushState({ frLb: 1 }, ""); LB.pushed = true; }
    lbShow();
    LB.el.querySelector(".fr-lb-x").focus();
  }
  function lbShow() {
    const it = LB.list[LB.i], many = LB.list.length > 1, d = LB.el;
    d.querySelector(".fr-lb-cap").textContent = it.cap + (many ? ` (${LB.i + 1} מתוך ${LB.list.length})` : "");
    const tabs = d.querySelector(".fr-lb-tabs");
    tabs.hidden = !many;
    tabs.innerHTML = many ? LB.list.map((x, i) => `<button type="button" role="tab" aria-selected="${i === LB.i}" data-i="${i}" title="${esc(x.cap)}">${esc((x.cap || "").split(/\s[–-]\s/)[0] || `תמונה ${i + 1}`)}</button>`).join("") : "";
    tabs.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => { LB.i = +b.dataset.i; lbShow(); }));
    d.querySelectorAll("[data-go]").forEach((b) => (b.hidden = !many));
    const img = d.querySelector(".fr-lb-stage img");
    img.alt = it.cap; img.style.visibility = "hidden";
    if (img.getAttribute("src") === it.src && img.complete) img.onload(); else img.src = it.src;
  }
  function lbGo(k) { if (LB.list.length < 2) return; LB.i = (LB.i + k + LB.list.length) % LB.list.length; lbShow(); }
  function lbErr(t) {
    const st = LB.el.querySelector(".fr-lb-stage"); let e = st.querySelector(".fr-lb-err");
    if (!t) { if (e) e.remove(); return; }
    if (!e) { e = document.createElement("div"); e.className = "fr-lb-err"; st.appendChild(e); }
    e.textContent = t;
  }
  function lbFit(n = 0) {
    const st = LB.el.querySelector(".fr-lb-stage"), W = st.clientWidth, H = st.clientHeight;
    if ((!W || !H) && n < 10) { requestAnimationFrame(() => lbFit(n + 1)); return; }   // הבמה עוד לא קיבלה גודל
    if (!W || !H) return;
    LB.fit = Math.min(W / LB.nw, H / LB.nh) * 0.96;
    LB.s = LB.fit; LB.x = (W - LB.nw * LB.s) / 2; LB.y = (H - LB.nh * LB.s) / 2; lbApply();
    LB.el.querySelector(".fr-lb-stage img").style.visibility = "";
  }
  function lbZoom(f) { const st = LB.el.querySelector(".fr-lb-stage"); lbZoomAt(f, st.clientWidth / 2, st.clientHeight / 2); }
  function lbZoomAt(f, cx, cy) {
    const max = Math.max(LB.fit * 8, 6), ns = Math.min(max, Math.max(LB.fit, LB.s * f));
    LB.x = cx - (cx - LB.x) * (ns / LB.s); LB.y = cy - (cy - LB.y) * (ns / LB.s); LB.s = ns; lbApply();
  }
  function lbApply() {
    const st = LB.el.querySelector(".fr-lb-stage"), W = st.clientWidth, H = st.clientHeight, w = LB.nw * LB.s, h = LB.nh * LB.s;
    LB.x = w <= W ? (W - w) / 2 : Math.min(0, Math.max(W - w, LB.x));
    LB.y = h <= H ? (H - h) / 2 : Math.min(0, Math.max(H - h, LB.y));
    const img = st.querySelector("img");
    img.style.transform = `translate(${LB.x}px,${LB.y}px) scale(${LB.s})`;
    img.classList.toggle("px", LB.s >= 2);   // הגדלה של מדבקה: פיקסלים חדים ולא מטושטשים
    LB.el.querySelector('[data-z="fit"]').textContent = Math.round(LB.s * 100) + "%";
  }
  function lbHide() {
    if (!LB.el || LB.el.hidden) return;
    LB.el.hidden = true; LB.pts.clear(); document.documentElement.classList.remove("fr-lb-on");
    if (LB.back && LB.back.isConnected) LB.back.focus({ preventScroll: true });
  }
  function lbClose() { if (LB.pushed) history.back(); else lbHide(); }

  async function threads() {
    const { data } = await sb.from("friend_threads").select("id,title,updated_at").eq("archived", false).order("updated_at", { ascending: false }).limit(40);
    openSheet(`<h3 style="margin:0">השיחות שלי</h3><div class="list">${(data || []).map((t) =>
      `<a class="row" href="#friend:${esc(t.id)}" data-th="${esc(t.id)}"><span>${esc(t.title || "שיחה")}</span><span class="mut num" style="font-size:13px">${when(t.updated_at)}</span></a>`).join("") || `<div class="empty">עוד אין שיחות</div>`}</div>
      <button class="btn" type="button" onclick="closeSheet()">סגור</button>`);
    // משולב (מסך הבית): השיחה נפתחת במקום, בלי לעבור למסך החבר
    if (S.embedded) document.querySelectorAll("#sheetIn [data-th]").forEach((a) => (a.onclick = (e) => {
      e.preventDefault(); closeSheet(); S.thread = S.homeThread = a.dataset.th; remember(a.dataset.th); S.stick = true; drawThread();
    }));
  }

  /* 0260: סרטונים שסומנו "למסך הלקוח" → הדלי הפרטי promo-media (<tenant>/<store>/<id>.<ext>) → צירוף promo_media עם הנתיב.
     העלאה שנכשלה – ההודעה יוצאת בלי הקובץ (התמונות מהסרטון עדיין נשלחות) ומופיעה הערה. */
  async function promoUploads(att, cur) {
    const out = [];
    for (const x of att) {
      if (!x.raw || !x.promo) continue;
      const f = x.raw, ext = ((f.name || "").split(".").pop() || "").toLowerCase();
      const e = ["mp4", "mov", "webm", "m4v"].includes(ext) ? ext : (f.type === "video/quicktime" ? "mov" : f.type === "video/webm" ? "webm" : "mp4");
      const id = "v" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const path = `${STORE.tenant_id}/${STORE.id}/${id}.${e}`;
      const tl = cur && cur.querySelector(".fr-tool"); if (tl) tl.textContent = `מעלה את הסרטון ${f.name || ""} (${kb(f.size)})…`;
      const { error } = await sb.storage.from("promo-media").upload(path, f, { contentType: f.type || "video/mp4", upsert: false });
      if (tl) tl.textContent = "";
      if (error) { say("לא הצלחתי להעלות את הסרטון למסך הלקוח: " + error.message); continue; }
      out.push({ kind: "promo_media", name: f.name || "סרטון", path });
    }
    return out;
  }

  async function send(text, opt) {
    text = String(text || "").trim();
    const fu = opt && opt.followup;
    const rs = !!(opt && opt.resume);   // 09/12 – המשך תשובה שנקטעה, בלי הודעה חדשה
    if (S.busy) { if (fu) (S.queue = S.queue || []).push([text, opt]); return; }   // המשך אחרי אישור – מחכה שהתשובה הנוכחית תסתיים
    if (!fu && !rs && S.preparing) { say("רגע – עוד מכין את הקובץ"); return; }
    const att = fu || rs ? [] : (S.att || []).slice();
    if (!fu && !rs && !text && !att.length) return;
    if (rs && !S.thread) return;
    if (!$("#frLog")) return;
    clearTimeout(S.watchT); waitBubble(false);
    if (!rs) S.resumes = 0;
    S.busy = true; $("#frSend").disabled = true;
    if (!fu && !rs) { const ta = $("#frText"); clearBox(ta); S.att = []; drawAtt(); }
    const log = $("#frLog");
    if (!S.thread) log.innerHTML = "";
    $("#frSug").hidden = true;
    if (!rs) log.insertAdjacentHTML("beforeend", bubble("user", fu ? opt.shown : text, new Date().toISOString(), att));
    log.insertAdjacentHTML("beforeend", `<div class="fr-b him live"><div class="fr-t"><span class="fr-typing" aria-label="החבר כותב"><i></i><i></i><i></i></span></div><div class="fr-tool mut"></div></div>`);
    let cur = log.lastElementChild, buf = "", gotDone = false, gotErr = false;
    const tid = S.thread;
    remember(tid);
    if (rs) cur.querySelector(".fr-tool").textContent = "ממשיך מאיפה שעצרתי…";
    scrollDown(true);
    const paint = () => { cur.querySelector(".fr-t").innerHTML = buf ? fmt(buf) : `<span class="fr-typing"><i></i><i></i><i></i></span>`; };
    try {
      const extra = fu || rs ? [] : await promoUploads(att, cur);
      const res = await call(rs ? { op: "resume", store_id: STORE.id, thread_id: S.thread }
        : { op: "chat", store_id: STORE.id, thread_id: S.thread, message: text, ...(fu ? { followup: fu } : {}),
        attachments: att.map(({ kind, name, media_type, data, text: t }) => ({ kind, name, media_type, data, text: t })).concat(extra) }, true);
      if (res.status === 413) { buf = "הקבצים גדולים מדי לשליחה אחת. נסה פחות קבצים, או קובץ קטן יותר."; paint(); cur.classList.add("err"); return; }
      if (!res.body || !(res.headers.get("Content-Type") || "").includes("ndjson")) {
        const j = await res.json().catch(() => ({}));
        if (j.state === "duplicate") { cur.remove(); cur = null; const me = [...log.querySelectorAll(".fr-b.me.auto")].pop(); if (me) me.remove(); return; }   // כבר המשכנו מהכרטיס הזה
        if (j.state === "busy" || j.state === "finished") { cur.remove(); cur = null; gotDone = true; S.after = () => (j.state === "busy" ? watch(tid, 1) : drawThread()); return; }   // 09/12 – resume: עוד רץ / כבר נגמר
        if (j.state === "pending_activation") { S.enabled = false; return mount(S.host || $("#v"), S.opt || {}); }
        buf = j.text || j.error || "לא התקבלה תשובה"; paint(); cur.classList.add(j.state === "quota" ? "warn" : "err");
        if (j.state === "quota") usage();
        return;
      }
      const rd = res.body.getReader(), dec = new TextDecoder();
      let rest = "";
      for (;;) {
        const { value, done } = await rd.read();
        if (done) break;
        rest += dec.decode(value, { stream: true });
        const lines = rest.split("\n"); rest = lines.pop();
        for (const ln of lines) {
          if (!ln.trim()) continue;
          let ev; try { ev = JSON.parse(ln); } catch { continue; }
          if (ev.t === "thread") {
            remember(ev.id);
            if (S.thread === tid) {   // לא פתחו בינתיים שיחה אחרת
              S.thread = ev.id;
              if (!S.embedded && /^#friend(:|$)/.test(location.hash)) history.replaceState(null, "", "#friend:" + ev.id);
              if (!log.isConnected && $("#frLog")) drawThread();
            }
          }
          else if (ev.t === "text") { buf += ev.d; paint(); cur.querySelector(".fr-tool").textContent = ""; }
          else if (ev.t === "reset") { buf = ""; paint(); }
          else if (ev.t === "tool") { cur.querySelector(".fr-tool").textContent = (TOOL_HE[ev.name] || "עובד") + "…"; if (buf) { cur.classList.remove("live"); log.insertAdjacentHTML("beforeend", `<div class="fr-b him live"><div class="fr-t"></div><div class="fr-tool mut">${esc(TOOL_HE[ev.name] || "עובד")}…</div></div>`); cur = log.lastElementChild; buf = ""; paint(); } }
          else if (ev.t === "action") { cur.insertAdjacentHTML("beforebegin", actionCard(ev.action)); wire(log); }
          else if (ev.t === "images") {   // 0095 – תצוגה מקדימה של מדבקה מהחנות (לפני / אחרי)
            const pics = (ev.images || []).filter((p) => /^data:image\/(png|webp|jpeg|gif);base64,[A-Za-z0-9+/=]+$/.test(p.src || ""));
            if (pics.length) cur.insertAdjacentHTML("beforebegin", `<div class="fr-pics">${pics.map((p) =>
              `<figure><img src="${p.src}" alt="${esc(p.caption || "")}" tabindex="0"><figcaption>${esc(p.caption || "")}</figcaption></figure>`).join("")}${
              ev.note ? `<div class="mut fr-pics-note">${esc(ev.note)}</div>` : ""}</div>`);
          }
          else if (ev.t === "pref") say(`נשמר: ${ev.label}`);
          else if (ev.t === "quota") { if (ev.event === "alert80") say("המכסה החודשית של החבר ב־80%"); usage(); }
          else if (ev.t === "error") { gotErr = true; buf += (buf ? "\n\n" : "") + ev.text; paint(); cur.classList.add("err"); }
          else if (ev.t === "done") gotDone = true;
          scrollDown();
        }
      }
      if (!buf) cur.remove();
      // 09/12 – החיבור נסגר בלי "done" ובלי שגיאה = נקטע באמצע (זמן CPU / רשת). בודקים בשיחה וממשיכים לבד.
      if (!gotDone && !gotErr) S.after = () => watch(tid || S.thread, 0);
    } catch (e) {
      // החיבור נפל – החבר ממשיך לעבוד בשרת. אם כבר יש שיחה – מחכים לתשובה שם במקום להציג שגיאה
      if (S.thread) { if (!buf) cur.remove(); S.after = () => watch(S.thread, 0); }
      else { buf = "אין חיבור לחבר כרגע. נסה שוב בעוד רגע."; paint(); cur.classList.add("err"); }
    } finally {
      if (cur && cur.isConnected) { cur.classList.remove("live"); const tl = cur.querySelector(".fr-tool"); if (tl) tl.textContent = ""; }
      S.busy = false; const b = $("#frSend"); if (b) b.disabled = false;
      // 09/12 (אפי) – יצאו מהמסך באמצע וחזרו: הבועה שנכתבה כבר לא על המסך → מציירים את השיחה מהשרת (עם התשובה)
      if (!log.isConnected && $("#frLog") && S.thread) S.after = () => drawThread();   // drawThread → watch אם עוד רץ / נקטע
      if (gotDone && !gotErr) answered(tid || S.thread, buf, log.isConnected);
      if (ROLE === "owner") usage();
      const af = S.after; S.after = null;
      const nx = S.queue && S.queue.shift();
      if (nx) setTimeout(() => send(nx[0], nx[1]), 0);
      else if (af) setTimeout(af, 1500);
    }
  }

  /* קריאה לפונקציה עם החיבור של המשתמש. raw = להחזיר את ה-Response (להזרמה) */
  async function call(body, raw) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error("צריך להתחבר");
    const headers = { Authorization: `Bearer ${session.access_token}`, apikey: CFG.key, "Content-Type": "application/json" };
    // 0185: במכשיר המשותף – העובד שנכנס (כמו ב-mod_team.js), כדי שהחבר יענה לפי ההרשאות שלו
    const kiosk = sb.rest && sb.rest.headers && sb.rest.headers["x-team-session"];
    if (kiosk) headers["x-team-session"] = kiosk;
    const res = await fetch(FN(), { method: "POST", headers, body: JSON.stringify(body) });
    if (raw) return res;
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  }

  /* 09/12 (אפי) – "התקבלה תשובה": מי שיצא מהמסך של החבר (או מהאפליקציה) באמצע לא צריך לחכות.
     במסך אחר באפליקציה – הודעה קטנה למטה, לחיצה פותחת את השיחה. האפליקציה ברקע – התראה בטלפון (אם ההתראות מופעלות). */
  function answered(tid, text, onScreen) {
    if (!tid) return;
    const line = String(text || "").replace(/[*#_`>|]/g, "").split("\n").map((s) => s.trim()).find(Boolean) || "התשובה מחכה בשיחה";
    const url = "#friend:" + tid;
    if (document.hidden) {
      try {
        if ("Notification" in window && Notification.permission === "granted" && navigator.serviceWorker)
          navigator.serviceWorker.getRegistration().then((r) => r && r.showNotification("החבר ענה", { body: line.slice(0, 140), dir: "rtl", lang: "he", tag: "friend-" + tid, data: { url } })).catch(() => {});
      } catch (_) { /* */ }
      return;
    }
    if (onScreen || $("#frLog")) return;   // רואים את השיחה – אין צורך
    let el = document.getElementById("frDone");
    if (!el) { el = document.createElement("button"); el.type = "button"; el.id = "frDone"; el.className = "toast fr-done"; el.style.cssText = "border:0;border-inline-start:4px solid #E8A317;font:inherit;font-weight:600;font-size:16px;min-height:48px;cursor:pointer;text-align:start"; document.body.appendChild(el); }
    el.textContent = "החבר ענה – לחיצה לפתיחה";
    el.title = line;
    el.hidden = false;
    el.onclick = () => { el.hidden = true; location.hash = url; };
    clearTimeout(answered.t); answered.t = setTimeout(() => { el.hidden = true; }, 10000);
  }

  /* כפתור קבוע לחבר מכל מסך (לא במסך החבר עצמו) */
  function fab() {
    if (STORE && S.enabled === null && !S.checking) { S.checking = true; status().finally(() => { S.checking = false; fab(); }); }
    let b = document.getElementById("frFab");
    if (!b) {
      b = document.createElement("a"); b.id = "frFab"; b.className = "fr-fab"; b.href = "#friend"; b.setAttribute("aria-label", "החבר");
      b.innerHTML = `<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="30" fill="currentColor"/><rect x="8" y="53" width="14" height="16" class="fr-amber"/></svg><span>החבר</span>`;
      document.body.appendChild(b);
    }
    // רק במסכי צפייה – לא מעל כפתורים קבועים של מסכי עבודה (תגים, מודולים אחרים)
    // החבר כבר במסך (משולב בבית) – בלי כפתור
    const r = location.hash.slice(1).split(":")[0] || "home";
    b.hidden = !STORE || !S.enabled || !["home", "sales", "products", "p", "mods"].includes(r) || !$("#app") || $("#app").hidden
      || !!document.querySelector("#v .fr");
  }
  window.addEventListener("hashchange", fab);
  setInterval(fab, 1500);

  // למסכים אחרים (מסך הבית): FRIEND.mount(host, {embedded: true})
  window.FRIEND = { mount };
  registerModule({ key: "friend", title: "החבר", desc: "עוזר AI בתוך המערכת: שואלים כל שאלה על העסק, והוא מגדיר ומתאים – עם \"מה ישתנה\" ואישור.", view });
  // מסך הבית שנטען לפני הקובץ הזה – מחכה לחבר במקום שלו
  const wait = document.getElementById("homeFriend");
  if (wait && !wait.querySelector(".fr")) mount(wait, { embedded: true });
})();
