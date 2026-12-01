/* "החבר" – העוזר בתוך שולחן עגול. צ'אט, כרטיסי "מה ישתנה" עם אישור/דחייה, מונה שימוש לבעלים.
   השיחה עוברת דרך Edge Function "friend" (functions/friend/index.ts) עם החיבור של המשתמש.
   שום שינוי לא קורה בלי לחיצה על "אשר" כאן – והאישור עצמו נבדק שוב במסד (friend_decide). */
"use strict";
(function () {
  const FN = () => `${CFG.url}/functions/v1/friend`;
  const S = { enabled: null, thread: null, busy: false, ctl: null };

  const TOOL_HE = {
    get_sales_today: "בודק את המכירות", search_products: "מחפש מוצרים", get_product: "פותח כרטיס מוצר",
    get_store_status: "בודק את החנות והמכשירים", list_alerts: "קורא התראות", list_team: "בודק את הצוות",
    list_pending_actions: "בודק מה ממתין", query_module: "קורא נתונים", save_my_view: "שומר העדפה",
    propose_product_change: "מכין שינוי במוצר", propose_screen_access: "מכין שינוי הרשאה",
    propose_alert_rule: "מכין כלל התראה", propose_dev_request: "מכין בקשת פיתוח",
  };
  // מי מאשר – זהה ל-PROPOSALS ב-logic.mjs ול-friend_kind_roles במסד
  const APPROVERS = { product_cloud: ["owner", "manager"], alert_rule: ["owner", "manager"], screen_access: ["owner"], dev_request: ["owner"] };
  const KIND_HE = { product_cloud: "כרטיס מוצר", alert_rule: "כלל התראה", screen_access: "הרשאת מסך", dev_request: "בקשת פיתוח" };
  const STATUS_HE = { pending: "ממתין לאישור", applied: "בוצע", failed: "נכשל", rejected: "נדחה", expired: "פג תוקף" };
  const SUGGEST = {
    owner: ["איך המכירות היום מול שבוע שעבר?", "יש מכשיר שלא תקין?", "אילו מוצרים בלי כשרות בכרטיס?", "תן ליאיר לראות את המלאי"],
    manager: ["מה נמכר הכי הרבה היום?", "יש התראות פתוחות?", "אילו מוצרים קפואים בלי סוג מוצר?", "מה ממתין לאישור?"],
    worker: ["מה המחיר של אנטריקוט?", "המשקל תקין?", "יש התראות פתוחות?"],
  };
  const say = (t) => (typeof toast === "function" ? toast(t) : alert(t));

  /* ---------- עיצוב טקסט: הדגשה, רשימות, שורות. קודם escape – אין HTML מהמודל ---------- */
  function fmt(t) {
    const lines = esc(t || "").split("\n");
    let html = "", list = false;
    for (const ln of lines) {
      const m = ln.match(/^\s*(?:[-•*]|\d+\.)\s+(.*)$/);
      if (m) { if (!list) { html += "<ul>"; list = true; } html += `<li>${inline(m[1])}</li>`; continue; }
      if (list) { html += "</ul>"; list = false; }
      html += ln.trim() ? `<p>${inline(ln)}</p>` : "";
    }
    return html + (list ? "</ul>" : "");
  }
  const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(₪\s?[\d,.]+|[\d,.]+\s?(?:ק"ג|ק&quot;ג|%))/g, '<span class="num">$1</span>');

  /* ---------- המסך ---------- */
  async function view(arg) {
    S.thread = arg || null;
    const v = $("#v");
    v.innerHTML = `<div class="fr">
      <div class="fr-head"><h2>החבר</h2>
        <div class="fr-hb"><button class="btn" id="frList" type="button">שיחות</button><button class="btn" id="frNew" type="button">שיחה חדשה</button></div></div>
      <div id="frUsage"></div><div id="frPending"></div>
      <div class="fr-log" id="frLog" aria-live="polite"><div class="empty">טוען…</div></div>
      <div id="frSug" class="fr-sug"></div>
      <form class="fr-in" id="frForm"><textarea id="frText" rows="1" placeholder="כתוב לחבר…" aria-label="הודעה לחבר" enterkeyhint="send"></textarea>
        <button class="btn amber" id="frSend" type="submit" aria-label="שלח">שלח</button></form></div>`;
    $("#frNew").onclick = () => { S.thread = null; history.replaceState(null, "", "#friend"); drawThread(); };
    $("#frList").onclick = threads;
    const ta = $("#frText");
    ta.oninput = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 160) + "px"; };
    ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !matchMedia("(pointer:coarse)").matches) { e.preventDefault(); $("#frForm").requestSubmit(); } };
    $("#frForm").onsubmit = (e) => { e.preventDefault(); send(ta.value); };

    if (S.enabled !== true) await status();   // עד שהופעל – בודקים בכל כניסה
    if (!S.enabled) return pending();
    await Promise.all([usage(), pendingActions(), drawThread()]);
  }

  async function status() {
    try {
      const r = await call({ op: "status", store_id: STORE.id });
      S.enabled = !!(r && r.enabled);
    } catch { S.enabled = false; }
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
    const rows = (data || []).filter((a) => a.thread_id !== S.thread);   // מה שבשיחה הנוכחית – מוצג בתוכה
    box.innerHTML = rows.length ? `<h3>ממתין לאישור (${rows.length})</h3><div class="fr-acts">${rows.map(actionCard).join("")}</div>` : "";
    wire(box);
  }
  function actionCard(a) {
    const can = (APPROVERS[a.kind] || []).includes(ROLE);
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
      ${live ? (can ? `<div class="fr-act-b"><button class="btn" data-no type="button">דחה</button><button class="btn amber" data-yes type="button">${a.kind === "dev_request" ? "שלח לפיתוח" : "אשר"}</button></div>`
        : `<p class="fr-small mut">ממתין לאישור של ${a.kind === "screen_access" || a.kind === "dev_request" ? "הבעלים" : "מנהל או הבעלים"}.</p>`) : ""}
    </article>`;
  }
  function wire(root) {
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
    if (a) { el.outerHTML = actionCard(a); }
    say({ applied: "בוצע ונרשם ביומן", rejected: "נדחה", failed: "לא בוצע – הסיבה בכרטיס", expired: "פג תוקף – לבקש מחדש" }[data && data.status] || "נשמר");
  }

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
    wire(log); scrollDown();
  }
  function bubble(role, text, at) {
    return `<div class="fr-b ${role === "user" ? "me" : "him"}"><div class="fr-t">${role === "user" ? esc(text).replace(/\n/g, "<br>") : fmt(text)}</div>${at ? `<time class="num">${when(at)}</time>` : ""}</div>`;
  }
  const scrollDown = () => { const l = $("#frLog"); if (l) l.lastElementChild && l.lastElementChild.scrollIntoView({ block: "end", behavior: "smooth" }); };

  async function threads() {
    const { data } = await sb.from("friend_threads").select("id,title,updated_at").eq("archived", false).order("updated_at", { ascending: false }).limit(40);
    openSheet(`<h3 style="margin:0">השיחות שלי</h3><div class="list">${(data || []).map((t) =>
      `<a class="row" href="#friend:${esc(t.id)}"><span>${esc(t.title || "שיחה")}</span><span class="mut num" style="font-size:13px">${when(t.updated_at)}</span></a>`).join("") || `<div class="empty">עוד אין שיחות</div>`}</div>
      <button class="btn" type="button" onclick="closeSheet()">סגור</button>`);
  }

  async function send(text) {
    text = String(text || "").trim();
    if (!text || S.busy) return;
    S.busy = true; $("#frSend").disabled = true;
    const ta = $("#frText"); ta.value = ""; ta.style.height = "auto";
    const log = $("#frLog");
    if (!S.thread) log.innerHTML = "";
    $("#frSug").hidden = true;
    log.insertAdjacentHTML("beforeend", bubble("user", text, new Date().toISOString()));
    log.insertAdjacentHTML("beforeend", `<div class="fr-b him live"><div class="fr-t"><span class="fr-typing" aria-label="החבר כותב"><i></i><i></i><i></i></span></div><div class="fr-tool mut"></div></div>`);
    let cur = log.lastElementChild, buf = "";
    scrollDown();
    const paint = () => { cur.querySelector(".fr-t").innerHTML = buf ? fmt(buf) : `<span class="fr-typing"><i></i><i></i><i></i></span>`; };
    try {
      const res = await call({ op: "chat", store_id: STORE.id, thread_id: S.thread, message: text }, true);
      if (!res.body || !(res.headers.get("Content-Type") || "").includes("ndjson")) {
        const j = await res.json().catch(() => ({}));
        if (j.state === "pending_activation") { S.enabled = false; return view(); }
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
          if (ev.t === "thread") { S.thread = ev.id; history.replaceState(null, "", "#friend:" + ev.id); }
          else if (ev.t === "text") { buf += ev.d; paint(); cur.querySelector(".fr-tool").textContent = ""; }
          else if (ev.t === "reset") { buf = ""; paint(); }
          else if (ev.t === "tool") { cur.querySelector(".fr-tool").textContent = (TOOL_HE[ev.name] || "עובד") + "…"; if (buf) { cur.classList.remove("live"); log.insertAdjacentHTML("beforeend", `<div class="fr-b him live"><div class="fr-t"></div><div class="fr-tool mut">${esc(TOOL_HE[ev.name] || "עובד")}…</div></div>`); cur = log.lastElementChild; buf = ""; paint(); } }
          else if (ev.t === "action") { cur.insertAdjacentHTML("beforebegin", actionCard(ev.action)); wire(log); }
          else if (ev.t === "pref") say(`נשמר: ${ev.label}`);
          else if (ev.t === "quota") { if (ev.event === "alert80") say("המכסה החודשית של החבר ב־80%"); usage(); }
          else if (ev.t === "error") { buf += (buf ? "\n\n" : "") + ev.text; paint(); cur.classList.add("err"); }
          scrollDown();
        }
      }
      if (!buf) cur.remove();
    } catch (e) {
      buf = "אין חיבור לחבר כרגע. נסה שוב בעוד רגע."; paint(); cur.classList.add("err");
    } finally {
      if (cur) { cur.classList.remove("live"); const tl = cur.querySelector(".fr-tool"); if (tl) tl.textContent = ""; }
      S.busy = false; const b = $("#frSend"); if (b) b.disabled = false;
      if (ROLE === "owner") usage();
    }
  }

  /* קריאה לפונקציה עם החיבור של המשתמש. raw = להחזיר את ה-Response (להזרמה) */
  async function call(body, raw) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error("צריך להתחבר");
    const res = await fetch(FN(), { method: "POST", headers: { Authorization: `Bearer ${session.access_token}`, apikey: CFG.key, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (raw) return res;
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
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
    const r = location.hash.slice(1).split(":")[0] || "home";
    b.hidden = !STORE || !S.enabled || !["home", "sales", "products", "p", "mods"].includes(r) || !$("#app") || $("#app").hidden;
  }
  window.addEventListener("hashchange", fab);
  setInterval(fab, 1500);

  registerModule({ key: "friend", title: "החבר", desc: "עוזר AI בתוך המערכת: שואלים כל שאלה על העסק, והוא מגדיר ומתאים – עם \"מה ישתנה\" ואישור.", view });
})();
