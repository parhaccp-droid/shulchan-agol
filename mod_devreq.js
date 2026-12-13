/* שולחן עגול – בקשות פיתוח (key: devreq). 0352, 09/12.
   כל בקשה שהחבר פתח ("שלח לפיתוח") – ומה קרה איתה: חדשה / בעבודה / הותקנה / נדחתה, הערה, סשן ותאריך התקנה.
   #devreq – הרשימה (בעלים: כל הבקשות של הלקוח ושינוי מצב; כל השאר – רק מה שהם עצמם ביקשו, לקריאה).
   #devreq:<id> – בקשה אחת. הכתיבה רק דרך dev_request_set (בעלים, נבדק במסד).
   0371 (13/12) – בקשה של עובד/מנהל ממתינה לבעלים: הבעלים בוחן, מתקן (dev_request_edit) ושולח / לא שולח (friend_decide). */
"use strict";
(() => {
  const D = {list: null, filter: "open"};
  const T = s => (window.I18N && I18N.t ? I18N.t(s) : s);
  const STATE = {
    awaiting_owner: ["ממתינה לאישור הבעלים", "wait"], not_sent: ["לא נשלחה", ""], expired: ["פג תוקף – לא נשלחה", ""],
    failed: ["השליחה נכשלה", "bad"],
    new: ["חדשה", "wait"], in_work: ["בעבודה", "work"], installed: ["הותקנה", "ok"], rejected: ["נדחתה", ""],
  };
  const OPEN = new Set(["awaiting_owner", "new", "in_work"]);
  const SETTABLE = ["new", "in_work", "installed", "rejected"];
  const isOwner = () => ROLE === "owner" && !(window.TEAM && TEAM.kiosk && TEAM.kiosk());

  async function rpc(fn, args) {
    const {data, error} = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  }
  const dt = iso => iso ? new Date(iso).toLocaleString("he-IL", {day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit"}) : "";
  const day = iso => iso ? new Date(iso).toLocaleDateString("he-IL", {day: "2-digit", month: "2-digit", year: "2-digit"}) : "";
  const pill = s => { const [t, c] = STATE[s] || [s, ""]; return `<span class="pill dr-st ${c}">${esc(T(t))}</span>`; };
  const load = async () => (D.list = await rpc("dev_requests_list", {p_tenant: STORE.tenant_id}) || []);

  async function listView() {
    const v = $("#v");
    v.innerHTML = `<h2>${esc(T("בקשות פיתוח"))}</h2><div class="empty">${esc(T("טוען…"))}</div>`;
    try { await load(); } catch (e) { v.innerHTML = `<h2>${esc(T("בקשות פיתוח"))}</h2><p class="state bad">${esc(e.message)}</p>`; return; }
    if (!/^#devreq$/.test(location.hash)) return;
    const all = D.list;
    const cnt = k => all.filter(r => r.state === k).length;
    const waiting = isOwner() ? all.filter(r => r.state === "awaiting_owner") : [];
    const shown = all.filter(r => D.filter === "all" || (D.filter === "open" ? OPEN.has(r.state) : r.state === D.filter));
    const tabs = [["open", "פתוחות", all.filter(r => OPEN.has(r.state)).length], ["installed", "הותקנו", cnt("installed")],
                  ["rejected", "נדחו", cnt("rejected")], ["all", "הכול", all.length]];
    v.innerHTML = `<h2>${esc(T("בקשות פיתוח"))}</h2>
      <p class="mut">${esc(T(isOwner()
        ? "כל מה שהחבר ביקש לפתח ונשלח אלינו – ומה המצב. בקשה חדשה מגיעה אלינו תוך דקות."
        : "הבקשות שפתחת דרך החבר – ומה קרה איתן."))}</p>
      <div class="dr-sum num">${[["new", "חדשות"], ["in_work", "בעבודה"], ["installed", "הותקנו"]].map(([k, t]) =>
        `<span><b>${cnt(k)}</b> ${esc(T(t))}</span>`).join("")}${cnt("awaiting_owner") ? `<span><b>${cnt("awaiting_owner")}</b> ${esc(T(isOwner() ? "ממתינות לאישורך" : "ממתינות לאישור הבעלים"))}</span>` : ""}</div>
      ${waiting.length ? `<section class="dr-wait"><h3>${esc(T("ממתינות לאישורך"))} <span class="num">${waiting.length}</span></h3>
        <p class="mut">${esc(T("עובדים ביקשו דרך החבר. לבחון, לתקן אם צריך, ולשלוח לפיתוח – או לא."))}</p>
        <div class="dr-list">${waiting.map(row).join("")}</div></section>` : ""}
      <div class="dr-tabs" role="tablist">${tabs.map(([k, t, n]) =>
        `<button type="button" role="tab" class="dr-tab${D.filter === k ? " on" : ""}" data-f="${k}" aria-selected="${D.filter === k}">${esc(T(t))} <span class="num">${n}</span></button>`).join("")}</div>
      ${shown.length ? `<div class="dr-list">${shown.map(row).join("")}</div>`
        : `<div class="empty">${esc(T(all.length ? "אין בקשות כאן" : "עוד אין בקשות פיתוח. כשהחבר לא יודע לעשות משהו – הוא מציע לשלוח בקשה."))}</div>`}`;
    v.querySelectorAll("[data-f]").forEach(b => b.onclick = () => { D.filter = b.dataset.f; listView(); });
  }

  function row(r) {
    const s = STATE[r.state] || [r.state, ""];
    return `<a class="dr-row ${s[1]}" href="#devreq:${esc(r.id)}">
      <div class="dr-h"><b class="dr-title">${esc(r.title)}</b>${pill(r.state)}</div>
      <div class="dr-meta"><span>${esc(r.who || "")}</span><span class="num">${esc(dt(r.sent_at || r.created_at))}</span>
        ${r.installed_at ? `<span>${esc(T("הותקנה"))} <span class="num">${esc(day(r.installed_at))}</span></span>` : ""}</div>
      ${r.note ? `<div class="dr-note">${esc(r.note)}</div>` : ""}
      ${r.decision_note ? `<div class="dr-note">${esc(T("למה לא נשלחה"))}: ${esc(r.decision_note)}</div>` : ""}
    </a>`;
  }

  async function oneView(id) {
    const v = $("#v");
    if (!D.list) { v.innerHTML = `<div class="empty">${esc(T("טוען…"))}</div>`; try { await load(); } catch (e) { v.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; } }
    const r = D.list.find(x => x.id === id);
    if (!r) { v.innerHTML = `<p><a href="#devreq">← ${esc(T("בקשות פיתוח"))}</a></p><div class="empty">${esc(T("הבקשה לא נמצאה"))}</div>`; return; }
    const canSet = isOwner() && SETTABLE.includes(r.state);
    const canSend = isOwner() && r.state === "awaiting_owner";
    v.innerHTML = `<p><a href="#devreq">← ${esc(T("בקשות פיתוח"))}</a></p>
      <div class="dr-one ${(STATE[r.state] || [])[1] || ""}">
        <div class="dr-h"><h2>${esc(r.title)}</h2>${pill(r.state)}</div>
        <div class="dr-meta"><span>${esc(T("ביקש"))}: ${esc(r.who || "")}</span><span class="num">${esc(dt(r.created_at))}</span>
          ${r.sent_at ? `<span>${esc(T("נשלחה"))} <span class="num">${esc(dt(r.sent_at))}</span></span>` : ""}
          ${r.installed_at ? `<span>${esc(T("הותקנה"))} <span class="num">${esc(day(r.installed_at))}</span></span>` : ""}
          <span class="mut num">${esc(String(r.id).slice(0, 8))}</span></div>
        ${r.state === "awaiting_owner" && !canSend ? `<p class="dr-hint">${esc(T("הבקשה מחכה לבעלים: הוא בוחן אותה ושולח לפיתוח. עד אז היא לא מגיעה אלינו."))}${r.expires_at ? ` <span class="num">(${esc(T("עד"))} ${esc(day(r.expires_at))})</span>` : ""}</p>` : ""}
        ${r.decision_note ? `<div class="dr-note"><b>${esc(T("למה לא נשלחה"))}:</b> ${esc(r.decision_note)}</div>` : ""}
        ${r.note && !canSet ? `<div class="dr-note"><b>${esc(T("הערה"))}:</b> ${esc(r.note)}</div>` : ""}
        ${canSend ? `<form class="dr-form" id="drSend">
          <p class="dr-hint">${esc(T("מה ביקשו – אפשר לתקן לפני השליחה."))}</p>
          <label class="dr-f"><span>${esc(T("כותרת"))}</span><input name="title" maxlength="200" required value="${esc(r.title || "")}"></label>
          <label class="dr-f"><span>${esc(T("פירוט – מה צריך ולמה"))}</span><textarea name="details" rows="8" maxlength="8000" required>${esc(r.details || "")}</textarea></label>
          <div class="dr-btns"><button class="btn amber" type="submit" data-act="send">${esc(T("שלח לפיתוח"))}</button>
            <button class="btn" type="button" data-act="nosend">${esc(T("לא לשלוח"))}</button></div>
          <label class="dr-f dr-why" hidden><span>${esc(T("למה לא (מי שביקש יראה)"))}</span><textarea name="why" rows="2" maxlength="500"></textarea>
            <button class="btn" type="button" data-act="nosend-ok">${esc(T("לא לשלוח"))}</button></label>
          <p class="state" id="drSendMsg" role="status"></p>
        </form>`
        : `<details class="dr-det" ${canSet ? "" : "open"}><summary>${esc(T("מה ביקשו"))}</summary><div class="dr-text">${esc(r.details || "")}</div></details>`}
        ${canSet ? `<form class="dr-form" id="drForm">
          <fieldset class="dr-pick"><legend>${esc(T("מצב"))}</legend>${SETTABLE.map(k =>
            `<label class="dr-opt ${STATE[k][1]}"><input type="radio" name="st" value="${k}" ${r.state === k ? "checked" : ""}><span>${esc(T(STATE[k][0]))}</span></label>`).join("")}</fieldset>
          <label class="dr-f"><span>${esc(T("הערה (העובד שביקש רואה אותה)"))}</span><textarea name="note" rows="3" maxlength="2000">${esc(r.note || "")}</textarea></label>
          <label class="dr-f"><span>${esc(T("קישור לסשן"))}</span><input name="sess" dir="ltr" maxlength="300" value="${esc(r.session_link || "")}" placeholder="local_…"></label>
          <label class="dr-f"><span>${esc(T("תאריך התקנה"))}</span><input name="inst" type="date" value="${r.installed_at ? new Date(r.installed_at).toLocaleDateString("en-CA") : ""}"></label>
          <button class="btn amber" type="submit">${esc(T("שמירה"))}</button>
          <p class="state" id="drMsg" role="status"></p>
        </form>` : ""}
      </div>`;
    const s = $("#drSend");
    if (s) {
      const msg = $("#drSendMsg"), btns = () => s.querySelectorAll("button");
      const busy = (on, t) => { btns().forEach(b => b.disabled = on); msg.className = "state " + (on ? "wait" : ""); msg.textContent = t || ""; };
      const done = async t => { await load(); msg.className = "state ok"; msg.textContent = t; setTimeout(() => { if (location.hash === "#devreq:" + r.id) oneView(r.id); }, 700); };
      s.onsubmit = async ev => {
        ev.preventDefault();
        const fd = new FormData(s), title = String(fd.get("title") || "").trim(), details = String(fd.get("details") || "").trim();
        if (!title || !details) { msg.className = "state bad"; msg.textContent = T("חסרה כותרת או פירוט"); return; }
        busy(true, T("שולח…"));
        try {
          if (title !== (r.title || "") || details !== (r.details || "")) await rpc("dev_request_edit", {p_id: r.id, p_title: title, p_details: details});
          const res = await rpc("friend_decide", {p_action: r.id, p_approve: true});
          if (res && res.status === "expired") throw new Error(T("פג התוקף של הבקשה – צריך לבקש מחדש בחבר"));
          await done(T("נשלחה לפיתוח"));
        } catch (e) { busy(false); msg.className = "state bad"; msg.textContent = e.message; }
      };
      s.querySelector("[data-act=nosend]").onclick = () => { s.querySelector(".dr-why").hidden = false; s.querySelector("[name=why]").focus(); };
      s.querySelector("[data-act=nosend-ok]").onclick = async () => {
        busy(true, T("שומר…"));
        try { await rpc("friend_decide", {p_action: r.id, p_approve: false, p_note: String(new FormData(s).get("why") || "").trim() || null}); await done(T("לא נשלחה")); }
        catch (e) { busy(false); msg.className = "state bad"; msg.textContent = e.message; }
      };
    }
    const f = $("#drForm");
    if (!f) return;
    f.onsubmit = async ev => {
      ev.preventDefault();
      const fd = new FormData(f), msg = $("#drMsg"), btn = f.querySelector("button");
      const st = fd.get("st"), inst = fd.get("inst");
      btn.disabled = true; msg.className = "state wait"; msg.textContent = T("שומר…");
      try {
        await rpc("dev_request_set", {p_id: r.id, p_status: st, p_note: String(fd.get("note") || ""), p_session: String(fd.get("sess") || ""),
          p_installed_at: st === "installed" && inst ? new Date(inst + "T12:00:00").toISOString() : null});
        await load();
        msg.className = "state ok"; msg.textContent = T("נשמר");
        setTimeout(() => { if (location.hash === "#devreq:" + r.id) oneView(r.id); }, 600);
      } catch (e) { msg.className = "state bad"; msg.textContent = e.message; }
      btn.disabled = false;
    };
  }

  function view(arg) {
    if (arg) return oneView(arg);
    return listView();
  }

  registerModule({key: "devreq", title: "בקשות פיתוח", desc: "מה החבר ביקש לפתח ונשלח אלינו – ומה המצב של כל בקשה.", view});
  window.DEVREQ = {state: () => D};                 // לבדיקות
})();
