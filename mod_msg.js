/* שולחן עגול – הודעות והדרכות לצוות (key: msg). 0200 (אפי 03/12) + שיחות כמו בוואטסאפ 0215 (אפי 07/12).
   #msg – רשימת השיחות · #msg:c.<שיחה> – שיחה (בועות, תמונות, הדרכה עם "קראתי והבנתי", שליחה עם תרגום לשפת כל אחד)
   #msg:new – שיחה חדשה · #msg:group – קבוצה חדשה · #msg:search – חיפוש בכל ההודעות (ספק / מוצר / מילה)
   #msg:<הודעה> – מפוש ישן / מהבאנר → לשיחה שלה · #msg:d.<הודעה> – פרטי הודעה (מי קרא, תזכורת, העברה לספק)
   #msg:settings – מי שולח למי (בעלים).
   באנר: עובד שיש לו הדרכה שלא אישר / הודעה שלא פתח – רואה פס למעלה בכל מסך (גם במסופון המשותף, לפי מי שנכנס).
   אין מחיקה ואין עריכה של הודעה שנשלחה (אפי). */
"use strict";
(() => {
  const M = {box: "all", q: "", cq: "", scope: "mine", banner: null, pendAt: 0, poll: null, chat: null, pics: []};
  const T = s => (window.I18N && I18N.t ? I18N.t(s) : s);
  const dt = iso => { if (!iso) return ""; const d = new Date(iso); return isNaN(d) ? iso : d.toLocaleString("he-IL", {day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"}); };
  const dOnly = iso => { if (!iso) return ""; const d = new Date(iso); return isNaN(d) ? iso : d.toLocaleDateString("he-IL", {day: "2-digit", month: "2-digit", year: "2-digit"}); };
  const hm = iso => new Date(iso).toLocaleTimeString("he-IL", {hour: "2-digit", minute: "2-digit"});
  const dayKey = iso => new Date(iso).toLocaleDateString("en-CA");
  const ago = iso => {                                     // ברשימה: היום = שעה, אתמול, אחרת תאריך
    if (!iso) return "";
    const k = dayKey(iso), now = new Date(), y = new Date(now - 864e5);
    if (k === dayKey(now)) return hm(iso);
    if (k === dayKey(y)) return T("אתמול");
    return new Date(iso).toLocaleDateString("he-IL", {day: "2-digit", month: "2-digit"});
  };
  const dayTitle = iso => {
    const k = dayKey(iso), now = new Date();
    if (k === dayKey(now)) return T("היום");
    if (k === dayKey(new Date(now - 864e5))) return T("אתמול");
    return new Date(iso).toLocaleDateString("he-IL", {weekday: "long", day: "numeric", month: "numeric"});
  };
  const kioskMode = () => !!(window.TEAM && TEAM.kiosk && TEAM.kiosk());
  const isOwner = () => ROLE === "owner" && !kioskMode();
  const LANG_HE = {he: "עברית", th: "תאילנדית", si: "סינהלית", en: "אנגלית", ru: "רוסית", ar: "ערבית", am: "אמהרית", ti: "תיגרינית", uk: "אוקראינית", fr: "צרפתית"};
  const CH = {phone: "טלפון", kiosk: "מסופון", none: "אין פוש"};
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const initials = s => String(s || "?").split("·")[0].trim().split(/\s+/).slice(0, 2).map(w => w[0]).join("");
  const nl = s => esc(s).replace(/\n/g, "<br>");

  async function rpc(fn, args) {
    const {data, error} = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  }
  const stopPoll = () => { if (M.poll) clearInterval(M.poll); M.poll = null; };
  window.addEventListener("hashchange", () => { if (!/^#msg:c\./.test(location.hash)) stopPoll(); });

  /* ---------- באנר "יש לך הדרכה לאישור" ---------- */
  async function refreshBanner(force) {
    if (!STORE) return;
    if (!force && Date.now() - M.pendAt < 30000) return;
    M.pendAt = Date.now();
    let p = null;
    try { p = await rpc("team_msg_pending", {p_tenant: STORE.tenant_id}); } catch (_) { return; }   // 0200 לא מותקן – בשקט
    const n = (+p.training || 0) + (+p.unread || 0);
    const onMsg = /^#msg/.test(location.hash);
    if (!n || onMsg) { if (M.banner) M.banner.remove(); M.banner = null; return; }
    const first = (p.items || [])[0];
    const txt = p.training ? (p.training === 1 ? "יש לך הדרכה לאישור" : `יש לך ${p.training} הדרכות לאישור`)
                           : (p.unread === 1 ? "יש לך הודעה חדשה" : `יש לך ${p.unread} הודעות חדשות`);
    if (!M.banner) {
      M.banner = document.createElement("a");
      M.banner.className = "msg-banner";
      document.body.appendChild(M.banner);
    }
    M.banner.href = first ? "#msg:" + first.id : "#msg";
    M.banner.innerHTML = `<b>${esc(T(txt))}</b><span>${esc(T("לפתוח"))} ←</span>`;
  }
  window.addEventListener("hashchange", () => refreshBanner(true));
  window.addEventListener("team-actor", () => setTimeout(() => refreshBanner(true), 300));
  setInterval(() => refreshBanner(false), 60000);
  setTimeout(() => refreshBanner(true), 2500);

  /* ---------- רשימת השיחות ---------- */
  async function chatsView() {
    const v = $("#v");
    v.innerHTML = `<div class="mc-top"><h2>${esc(T("שיחות"))}</h2><a class="btn amber mc-new" href="#msg:new">+ ${esc(T("שיחה חדשה"))}</a></div>
      ${isOwner() ? `<div class="msg-tabs">${[["mine", "השיחות שלי"], ["all", "כל הצוות"]].map(([k, t]) =>
        `<button class="${M.scope === k ? "on" : ""}" data-scope="${k}">${esc(T(t))}</button>`).join("")}
        <a class="msg-set" href="#msg:settings">${esc(T("מי שולח למי"))}</a></div>` : ""}
      <input class="msg-q" type="search" placeholder="${esc(T("חיפוש שיחה"))}" value="${esc(M.cq)}">
      <div id="mcList"><div class="empty">${esc(T("טוען…"))}</div></div>
      <p class="mc-foot"><a href="#msg:search">${esc(T("חיפוש בכל ההודעות לפי ספק, מוצר או מילה"))} ←</a></p>`;
    v.querySelectorAll("[data-scope]").forEach(b => b.onclick = () => { M.scope = b.dataset.scope; chatsView(); });
    let data;
    try { data = await rpc("team_chat_list", {p_tenant: STORE.tenant_id, p_scope: isOwner() ? M.scope : "mine"}); }
    catch (e) { $("#mcList").innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    M.list = data;
    const draw = () => {
      const q = M.cq.trim();
      const rows = (data.chats || []).filter(c => !q || (c.title || "").includes(q) || (c.last_text || "").includes(q));
      const box = $("#mcList"); if (!box) return;
      if (!data.me) { box.innerHTML = `<div class="empty">${esc(T(data.note || "אין כרטיס עובד"))}</div>`; return; }
      if (!rows.length) {
        box.innerHTML = `<div class="empty">${esc(T(q ? "לא נמצאה שיחה" : "אין עדיין שיחות. \"שיחה חדשה\" – כדי לכתוב למנהל או לעובד."))}</div>`; return;
      }
      box.innerHTML = rows.map(c => {
        const prev = (c.last_mine ? T("אני") + ": " : c.kind === "group" && c.last_from ? c.last_from + ": " : "")
          + (c.last_photos && (!c.last_text || c.last_text === "📷") ? "📷 " + T("תמונה") : (c.last_photos ? "📷 " : "") + (c.last_text || ""));
        return `<a class="mc-row${c.unread ? " new" : ""}${c.member ? "" : " outside"}" href="#msg:c.${esc(c.id)}">
          <span class="mc-av${c.kind === "group" ? " grp" : ""}" aria-hidden="true">${c.everyone ? "★" : esc(initials(c.title))}</span>
          <span class="mc-mid"><b class="mc-name" data-noi18n>${esc(c.title || "")}</b>
            <span class="mc-prev" data-noi18n>${c.last_kind === "training" ? `<span class="pill msg-tr">${esc(T("הדרכה"))}</span> ` : ""}${esc(prev)}</span></span>
          <span class="mc-side"><span class="mut num">${esc(ago(c.last_at))}</span>
            ${c.training_open ? `<span class="pill msg-new">${esc(T("לאשר"))}</span>` : c.unread ? `<span class="mc-badge num">${c.unread}</span>` : ""}
            ${c.member ? "" : `<span class="mut mc-ro">${esc(T("צפייה"))}</span>`}</span></a>`;
      }).join("");
    };
    draw();
    let tm = null;
    v.querySelector(".msg-q").oninput = e => { clearTimeout(tm); tm = setTimeout(() => { M.cq = e.target.value; draw(); }, 200); };
  }

  /* ---------- שיחה חדשה / קבוצה ---------- */
  async function newView() {
    const v = $("#v");
    v.innerHTML = `<p><a href="#msg">→ ${esc(T("שיחות"))}</a></p><h2>${esc(T("שיחה חדשה"))}</h2><div id="mcPeople"><div class="empty">${esc(T("טוען…"))}</div></div>`;
    let data;
    try { data = await rpc("team_chat_list", {p_tenant: STORE.tenant_id, p_scope: "mine"}); }
    catch (e) { $("#mcPeople").innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    const ppl = data.people || [];
    const can = ppl.filter(p => p.can_open), cant = ppl.filter(p => !p.can_open);
    $("#mcPeople").innerHTML = `${data.can_group ? `<div class="mc-acts"><button class="btn ghost" data-all>★ ${esc(T("כל העובדים"))}</button>
        <a class="btn ghost" href="#msg:group">+ ${esc(T("קבוצה חדשה"))}</a></div>` : ""}
      <div class="mc-people">${can.map(p => `<button class="mc-row" data-emp="${esc(p.id)}"><span class="mc-av" aria-hidden="true">${esc(initials(p.name))}</span>
        <span class="mc-mid"><b class="mc-name" data-noi18n>${esc(p.name)}</b><span class="mc-prev">${esc(p.role || "")}</span></span>
        <span class="mc-side">${p.chat_id ? `<span class="mut">${esc(T("שיחה קיימת"))}</span>` : ""}</span></button>`).join("")}</div>
      ${cant.length ? `<p class="mut mc-note">${esc(T("לשאר הצוות אפשר לכתוב רק אם הם כתבו לך קודם. הבעלים קובע מי כותב למי."))}</p>
        <div class="mc-people dim">${cant.map(p => `<div class="mc-row"><span class="mc-av" aria-hidden="true">${esc(initials(p.name))}</span>
          <span class="mc-mid"><b class="mc-name" data-noi18n>${esc(p.name)}</b><span class="mc-prev">${esc(p.role || "")}</span></span></div>`).join("")}</div>` : ""}`;
    const open = async (emp, btn) => {
      if (btn) btn.disabled = true;
      try { const r = await rpc("team_chat_open", {p_tenant: STORE.tenant_id, p_emp: emp}); location.hash = "#msg:c." + r.id; }
      catch (e) { if (btn) btn.disabled = false; alert(e.message); }
    };
    v.querySelectorAll("[data-emp]").forEach(b => b.onclick = () => open(b.dataset.emp, b));
    const all = v.querySelector("[data-all]"); if (all) all.onclick = () => open(null, all);
  }

  async function groupView() {
    const v = $("#v");
    v.innerHTML = `<p><a href="#msg:new">→ ${esc(T("שיחה חדשה"))}</a></p><h2>${esc(T("קבוצה חדשה"))}</h2><div class="empty">${esc(T("טוען…"))}</div>`;
    let data;
    try { data = await rpc("team_chat_list", {p_tenant: STORE.tenant_id, p_scope: "mine"}); } catch (e) { v.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    if (!data.can_group) { v.innerHTML = `<p><a href="#msg">→ ${esc(T("שיחות"))}</a></p><p class="state bad">${esc(T("קבוצה חדשה פותח רק מי שמוגדר \"שולח לכולם\"."))}</p>`; return; }
    v.innerHTML = `<p><a href="#msg:new">→ ${esc(T("שיחה חדשה"))}</a></p><h2>${esc(T("קבוצה חדשה"))}</h2>
      <label class="mc-lbl">${esc(T("שם הקבוצה"))}<input class="msg-q mc-title" maxlength="40" placeholder="${esc(T("למשל: ייצור בוקר"))}"></label>
      <div class="mc-people">${(data.people || []).map(p => `<label class="mc-row mc-pick"><input type="checkbox" value="${esc(p.id)}">
        <span class="mc-av" aria-hidden="true">${esc(initials(p.name))}</span>
        <span class="mc-mid"><b class="mc-name" data-noi18n>${esc(p.name)}</b><span class="mc-prev">${esc(p.role || "")}</span></span></label>`).join("")}</div>
      <button class="btn amber mc-make">${esc(T("פתיחת הקבוצה"))}</button>`;
    v.querySelector(".mc-make").onclick = async e => {
      const ids = [...v.querySelectorAll(".mc-pick input:checked")].map(x => x.value);
      e.target.disabled = true;
      try { const r = await rpc("team_chat_group_create", {p_tenant: STORE.tenant_id, p_title: v.querySelector(".mc-title").value, p_members: ids}); location.hash = "#msg:c." + r.id; }
      catch (er) { e.target.disabled = false; alert(er.message); }
    };
  }

  /* ---------- שיחה ---------- */
  async function signed(paths) {
    if (!paths || !paths.length) return [];
    const {data} = await sb.storage.from("safety").createSignedUrls(paths, 3600).catch(() => ({data: null}));
    return (data || []).map(x => x.signedUrl).filter(Boolean);
  }

  function bubble(m, chat, urls) {
    const isTr = m.kind === "training";
    const about = [m.supplier, m.product, m.expires_on ? T("תוקף") + " " + dOnly(m.expires_on) : "", m.lot ? T("אצווה") + " " + m.lot : ""].filter(Boolean).join(" · ");
    let tick = "";
    if (m.mine && m.counts) {
      const c = m.counts;
      tick = isTr ? `<span class="mc-tick${c.ack >= c.to ? " all" : ""}">${esc(T("אישרו"))} ${c.ack}/${c.to}</span>`
        : chat.kind === "pair" ? `<span class="mc-tick${c.read >= c.to ? " all" : ""}" title="${esc(T(c.read >= c.to ? "נקרא" : "נשלח"))}">${c.read >= c.to ? "✓✓" : "✓"}</span>`
        : `<span class="mc-tick${c.read >= c.to ? " all" : ""}">${c.read >= c.to ? "✓✓" : "✓ " + c.read + "/" + c.to}</span>`;
    }
    const ack = !isTr || !m.to_me ? "" : m.ack_at
      ? `<div class="mc-ackd">✓ ${esc(T("אישרת שקראת והבנת"))}</div>`
      : `<button class="btn amber mc-ack" data-ack="${esc(m.id)}">${esc(T("קראתי והבנתי"))}</button>`;
    const pics = (m.media || []).map((p, i) => urls[p] ? `<a href="${esc(urls[p])}" target="_blank" rel="noopener"><img src="${esc(urls[p])}" alt="" loading="lazy"></a>` : "").join("");
    const showText = m.text && !(m.text === "📷" && (m.media || []).length);
    return `<div class="mc-b${m.mine ? " me" : ""}${isTr ? " tr" : ""}" data-id="${esc(m.id)}">
      ${!m.mine && chat.kind === "group" ? `<div class="mc-from" data-noi18n>${esc(m.from)}</div>` : ""}
      ${!m.mine && chat.kind === "pair" && !chat.member ? `<div class="mc-from" data-noi18n>${esc(m.from)}</div>` : ""}
      ${isTr ? `<div><span class="pill msg-tr">${esc(T("הדרכה"))}</span></div>` : ""}
      ${pics ? `<div class="mc-pics">${pics}</div>` : ""}
      ${showText ? `<div class="mc-txt" data-noi18n>${nl(m.text)}</div>` : ""}
      ${m.original && m.translated ? `<details class="mc-orig"><summary>${esc(T("תורגם"))} · ${esc(T("המקור"))}</summary><div data-noi18n>${nl(m.original)}</div></details>`
        : m.original && !m.translated && m.original_lang !== chat.my_lang ? `<div class="mc-orig mut">${esc(T("לא תורגם"))} (${esc(LANG_HE[m.original_lang] || m.original_lang)})</div>` : ""}
      ${about ? `<div class="mc-about" data-noi18n>${esc(about)}</div>` : ""}
      ${ack}
      <div class="mc-meta"><a class="num" href="#msg:d.${esc(m.id)}">${esc(hm(m.at))}</a>${tick}</div></div>`;
  }

  async function threadView(id, keepScroll) {
    const v = $("#v");
    if (!keepScroll) v.innerHTML = `<div class="empty">${esc(T("טוען…"))}</div>`;
    let t;
    try { t = await rpc("team_chat_thread", {p_chat: id, p_before: null, p_limit: M.lim || 60}); }
    catch (e) { stopPoll(); v.innerHTML = `<p><a href="#msg">→ ${esc(T("שיחות"))}</a></p><p class="state bad">${esc(e.message)}</p>`; return; }
    if (location.hash !== "#msg:c." + id) return;
    const chat = t.chat, msgs = t.messages || [];
    const lastId = msgs.length ? msgs[msgs.length - 1].id : "";
    if (keepScroll && M.chat && M.chat.id === id && M.chat.lastId === lastId && M.chat.sig === JSON.stringify(msgs.map(m => [m.ack_at, m.counts]))) return;
    M.chat = {id, lastId, sig: JSON.stringify(msgs.map(m => [m.ack_at, m.counts]))};
    if (msgs.some(m => m.to_me && !m.read_at)) rpc("team_chat_read", {p_chat: id}).then(() => refreshBanner(true)).catch(() => {});
    const paths = [...new Set(msgs.flatMap(m => m.media || []))];
    const list = await signed(paths);
    const urls = Object.fromEntries(paths.map((p, i) => [p, list[i]]));
    let last = "", html = "";
    for (const m of msgs) {
      const k = dayKey(m.at);
      if (k !== last) { html += `<div class="mc-day"><span>${esc(dayTitle(m.at))}</span></div>`; last = k; }
      html += bubble(m, chat, urls);
    }
    const sub = chat.kind === "group" ? `${chat.n_members} ${T("משתתפים")}` : "";
    const box = v.querySelector(".mc-msgs");
    const atBottom = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    if (keepScroll && box) {
      box.innerHTML = (t.more ? `<button class="btn ghost mc-more">${esc(T("הודעות קודמות"))}</button>` : "") + (html || `<div class="empty">${esc(T("אין עדיין הודעות"))}</div>`);
    } else {
      v.innerHTML = `<div class="mc-thread">
        <div class="mc-head"><a class="mc-back" href="#msg" aria-label="${esc(T("חזרה"))}">→</a>
          <span class="mc-av${chat.kind === "group" ? " grp" : ""}" aria-hidden="true">${chat.everyone ? "★" : esc(initials(chat.title))}</span>
          <span class="mc-mid"><b class="mc-name" data-noi18n>${esc(chat.title || "")}</b>${sub ? `<span class="mc-prev">${esc(sub)}</span>` : ""}</span>
          ${chat.member ? "" : `<span class="pill">${esc(T("צפייה בלבד"))}</span>`}</div>
        <div class="mc-msgs">${t.more ? `<button class="btn ghost mc-more">${esc(T("הודעות קודמות"))}</button>` : ""}${html || `<div class="empty">${esc(T("אין עדיין הודעות. כתבו כאן למטה."))}</div>`}</div>
        ${chat.member ? composer(chat) : `<p class="mut mc-ro-note">${esc(T("אתה רואה את השיחה הזו כבעלים, אבל לא חבר בה – אי אפשר לכתוב בה."))}</p>`}</div>`;
      wireComposer(chat);
    }
    const b2 = v.querySelector(".mc-msgs");
    if (!keepScroll || atBottom) b2.scrollTop = b2.scrollHeight;
    const more = v.querySelector(".mc-more"); if (more) more.onclick = () => { M.lim = (M.lim || 60) + 60; threadView(id, true); };
    v.querySelectorAll("[data-ack]").forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { await rpc("team_msg_ack", {p_id: b.dataset.ack}); refreshBanner(true); threadView(id, true); }
      catch (e) { b.disabled = false; alert(e.message); }
    });
    if (!keepScroll) {
      stopPoll();
      M.poll = setInterval(() => { if (location.hash === "#msg:c." + id && !document.hidden) threadView(id, true); else if (location.hash !== "#msg:c." + id) stopPoll(); }, 10000);
    }
  }

  function composer(chat) {
    return `<div class="mc-comp">
      <div class="mc-chips"></div>
      ${chat.can_training ? `<label class="mc-trsw"><input type="checkbox" class="mc-istr"> ${esc(T("הדרכה – לאשר \"קראתי והבנתי\""))}</label>` : ""}
      <div class="mc-row2">
        <label class="mc-cam" aria-label="${esc(T("תמונה"))}">📷<input type="file" accept="image/*" multiple hidden></label>
        <textarea rows="1" maxlength="2000" placeholder="${esc(T("הודעה"))}"></textarea>
        <button class="mc-send" aria-label="${esc(T("שליחה"))}">${esc(T("שלח"))}</button></div>
      <div class="mc-status mut"></div></div>`;
  }

  function wireComposer(chat) {
    const v = $("#v");
    const c = v.querySelector(".mc-comp"); if (!c) return;
    M.pics = [];
    const ta = c.querySelector("textarea"), send = c.querySelector(".mc-send"), st = c.querySelector(".mc-status"), chips = c.querySelector(".mc-chips");
    const grow = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight + 2, 140) + "px"; ta.style.overflowY = ta.scrollHeight > 140 ? "auto" : "hidden"; };
    ta.oninput = grow;
    const drawChips = () => {
      chips.innerHTML = M.pics.map((p, i) => `<span class="mc-chip"><img src="${p.url}" alt=""><button data-x="${i}" aria-label="${esc(T("הסרה"))}">×</button></span>`).join("");
      chips.querySelectorAll("[data-x]").forEach(b => b.onclick = () => { URL.revokeObjectURL(M.pics[+b.dataset.x].url); M.pics.splice(+b.dataset.x, 1); drawChips(); });
    };
    c.querySelector(".mc-cam input").onchange = async e => {
      for (const f of [...e.target.files]) {
        if (M.pics.length >= 6) { alert(T("עד 6 תמונות")); break; }
        try { const blob = await shrink(f, 1600); M.pics.push({blob, url: URL.createObjectURL(blob)}); } catch (er) { alert(er.message); }
      }
      e.target.value = ""; drawChips();
    };
    send.onclick = async () => {
      const text = ta.value.trim();
      if (!text && !M.pics.length) return;
      const kind = c.querySelector(".mc-istr") && c.querySelector(".mc-istr").checked ? "training" : "message";
      send.disabled = true; ta.disabled = true;
      try {
        const media = [];
        for (let i = 0; i < M.pics.length; i++) {
          st.textContent = T("מעלה תמונה") + ` ${i + 1}/${M.pics.length}…`;
          const path = `${STORE.tenant_id}/${STORE.id}/msg/${crypto.randomUUID()}.jpg`;
          const {error} = await sb.storage.from("safety").upload(path, M.pics[i].blob, {contentType: "image/jpeg", upsert: false});
          if (error) throw new Error(T("התמונה לא עלתה") + ": " + error.message);
          media.push(path);
        }
        const base = {p_chat: chat.id, p_text: text, p_media: media, p_kind: kind, p_store: STORE.id};
        const chk = await rpc("team_chat_send", {...base, p_check_only: true});
        let tr = {}, untranslated = false;
        if (text && (chk.missing_translations || []).length) {
          st.textContent = T("מתרגם ל") + chk.missing_he + "…";
          const r = await translate(chat.id, text);
          if (r && r.ok) tr = r.translations || {};
          const still = (chk.missing_translations || []).filter(l => !tr[l]);
          if (still.length) {
            if (!confirm(`${T("לא הצלחתי לתרגם ל")}${still.map(l => LANG_HE[l] || l).join(", ")}${r && r.message ? ` (${r.message})` : ""}.\n${T("לשלוח בלי תרגום? הם יראו את ההודעה בשפה שבה כתבת.")}`)) throw new Error("");
            untranslated = true;
          }
        }
        st.textContent = T("שולח…");
        await rpc("team_chat_send", {...base, p_translations: tr, p_allow_untranslated: untranslated || !text});
        M.pics.forEach(p => URL.revokeObjectURL(p.url)); M.pics = [];
        ta.value = ""; grow(); drawChips(); st.textContent = "";
        const tsw = c.querySelector(".mc-istr"); if (tsw) tsw.checked = false;
        await threadView(chat.id, true);
        const b = v.querySelector(".mc-msgs"); if (b) b.scrollTop = b.scrollHeight;
      } catch (e) {
        st.textContent = "";
        if (e.message) alert(e.message);
      }
      send.disabled = false; ta.disabled = false; ta.focus();
    };
  }

  async function translate(chatId, text) {
    const headers = {};
    try { const k = sb.rest && sb.rest.headers && sb.rest.headers["x-team-session"]; if (k) headers["x-team-session"] = k; } catch (_) { /* אין */ }
    const {data, error} = await sb.functions.invoke("team-translate", {body: {chat_id: chatId, text, store_id: STORE.id}, headers}).catch(e => ({error: e}));
    if (error) return {ok: false, message: T("שירות התרגום לא זמין")};
    return data;
  }

  /* תמונה קטנה יותר לפני העלאה (JPEG) */
  function shrink(file, max) {
    return new Promise((ok, bad) => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const cv = document.createElement("canvas"); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        URL.revokeObjectURL(img.src);
        cv.toBlob(b => b ? ok(b) : bad(new Error(T("לא הצלחתי לעבד את התמונה"))), "image/jpeg", 0.82);
      };
      img.onerror = () => bad(new Error(T("קובץ התמונה לא נפתח")));
      img.src = URL.createObjectURL(file);
    });
  }

  async function chatOf(id) {
    try { const {data} = await sb.from("team_messages").select("chat_id").eq("id", id).maybeSingle(); return data; } catch (_) { return null; }
  }
  /* ---------- הודעה מפוש / מהבאנר → לשיחה שלה ---------- */
  async function toChat(id) {
    const data = await chatOf(id);
    if (data && data.chat_id) { location.replace("#msg:c." + data.chat_id); return; }
    return oneView(id);
  }

  /* ---------- חיפוש בכל ההודעות ---------- */
  async function searchView() {
    const v = $("#v");
    v.innerHTML = `<p><a href="#msg">→ ${esc(T("שיחות"))}</a></p><h2>${esc(T("חיפוש בהודעות"))}</h2>
      <div class="msg-tabs">${[["inbox", "אליי"], ["sent", "ששלחתי"], ["all", "הכול"]].map(([k, t]) =>
        `<button class="${M.box === k ? "on" : ""}" data-box="${k}">${esc(T(t))}</button>`).join("")}</div>
      <input class="msg-q" type="search" placeholder="${esc(T("חיפוש: ספק, מוצר, מילה"))}" value="${esc(M.q)}">
      <div id="msgList"><div class="empty">${esc(T("טוען…"))}</div></div>`;
    v.querySelectorAll("[data-box]").forEach(b => b.onclick = () => { M.box = b.dataset.box; searchView(); });
    let tm = null;
    v.querySelector(".msg-q").oninput = e => { clearTimeout(tm); tm = setTimeout(() => { M.q = e.target.value; fill(); }, 350); };
    fill();
  }
  async function fill() {
    const box = $("#msgList"); if (!box) return;
    let rows;
    try { rows = await rpc("team_msg_list", {p_tenant: STORE.tenant_id, p_box: M.box, p_query: M.q || null, p_limit: 100}); }
    catch (e) { box.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    if (!rows.length) { box.innerHTML = `<div class="empty">${esc(T("אין הודעות"))}</div>`; return; }
    box.innerHTML = rows.map(m => {
      const todo = m.mine && (m.kind === "training" ? !m.ack_at : !m.read_at);
      const tag = m.kind === "training" ? `<span class="pill msg-tr">${esc(T("הדרכה"))}</span>` : "";
      const acks = m.kind === "training" && (m.sent_by_me || isOwner()) ? `<span class="pill">${m.n_ack}/${m.n_to} ${esc(T("אישרו"))}</span>` : "";
      const about = [m.supplier, m.product, m.expires_on ? T("תוקף") + " " + dOnly(m.expires_on) : ""].filter(Boolean).join(" · ");
      return `<a class="row msg-row${todo ? " todo" : ""}" href="#msg:${esc(m.id)}">
        <div class="msg-main"><div class="msg-top">${tag}<b class="msg-from">${esc(m.sent_by_me ? T("אל") + " " + (m.to || "") : m.from)}</b>
          <span class="mut num">${esc(dt(m.at))}</span>${m.photos ? `<span class="mut">📷 ${m.photos}</span>` : ""}</div>
          <div class="msg-txt" data-noi18n>${esc(m.text)}</div>${about ? `<div class="mut msg-about" data-noi18n>${esc(about)}</div>` : ""}</div>
        <div class="msg-side">${acks}${todo ? `<span class="pill msg-new">${esc(T(m.kind === "training" ? "לאשר" : "חדש"))}</span>` : ""}</div></a>`;
    }).join("");
  }

  /* ---------- פרטי הודעה אחת (מי קרא, תזכורת, העברה לספק) ---------- */
  async function oneView(id) {
    const v = $("#v");
    v.innerHTML = `<div class="empty">${esc(T("טוען…"))}</div>`;
    let m;
    try { m = await rpc("team_msg_open", {p_id: id}); }
    catch (e) { v.innerHTML = `<p><a href="#msg">→ ${esc(T("שיחות"))}</a></p><p class="state bad">${esc(e.message)}</p>`; return; }
    refreshBanner(true);
    const cm = await chatOf(id);
    const back = cm && cm.chat_id ? `#msg:c.${cm.chat_id}` : "#msg";
    const urls = await signed(m.media);
    const about = [
      m.supplier && [T("ספק"), m.supplier], m.product && [T("מוצר"), m.product + (m.plu ? ` (${m.plu})` : "")],
      m.expires_on && [T("תוקף"), dOnly(m.expires_on)], m.lot && [T("אצווה"), m.lot],
      m.ref && m.ref.at && [T(m.ref.kind === "carton" ? "קרטון מקבלה" : "נסרק בייצור"), dt(m.ref.at) + (m.ref.kg ? ` · ${m.ref.kg} ק"ג` : "")],
    ].filter(Boolean);
    const isTr = m.kind === "training";
    const ackBtn = !m.mine ? "" : m.ack_at
      ? `<p class="state ok">✓ ${esc(T(isTr ? "אישרת שקראת והבנת" : "סימנת שראית"))} · <span class="num">${esc(dt(m.ack_at))}</span></p>`
      : `<button class="btn amber msg-ack">${esc(T(isTr ? "קראתי והבנתי" : "ראיתי"))}</button>`;
    v.innerHTML = `<p><a href="${esc(back)}">→ ${esc(T(cm && cm.chat_id ? "לשיחה" : "שיחות"))}</a></p>
      <article class="msg-card${isTr ? " tr" : ""}">
        <div class="msg-head">${isTr ? `<span class="pill msg-tr">${esc(T("הדרכה"))}</span>` : ""}
          <b>${esc(T("מאת"))} ${esc(m.from)}</b><span class="mut">${esc(T("אל"))} ${esc(m.to || "")}</span>
          <span class="mut num">${esc(dt(m.at))}</span></div>
        <div class="msg-body" data-noi18n>${nl(m.text)}</div>
        ${m.translated ? `<details class="msg-orig"><summary>${esc(T("המקור"))} (${esc(LANG_HE[m.original_lang] || m.original_lang)})</summary><div data-noi18n>${nl(m.original)}</div></details>` : ""}
        ${urls.length ? `<div class="msg-imgs">${urls.map(u => `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt=""></a>`).join("")}</div>` : ""}
        ${about.length ? `<dl class="msg-about-dl" data-noi18n>${about.map(([k, x]) => `<dt>${esc(k)}</dt><dd>${esc(x)}</dd>`).join("")}</dl>` : ""}
        ${ackBtn}
      </article>
      <div id="msgMgr"></div>`;
    const ab = v.querySelector(".msg-ack");
    if (ab) ab.onclick = async () => {
      ab.disabled = true;
      try { await rpc("team_msg_ack", {p_id: m.id}); refreshBanner(true); oneView(m.id); }
      catch (e) { ab.disabled = false; alert(e.message); }
    };
    if (m.recipients || m.can_forward || (m.manage && m.translations && Object.keys(m.translations).length)) mgrPart(m, urls);
  }

  function mgrPart(m, urls) {
    const box = $("#msgMgr");
    const rs = m.recipients || [];
    const isTr = m.kind === "training";
    const done = r => isTr ? r.ack_at : r.read_at;
    const waiting = rs.filter(r => !done(r));
    const tr = m.translations && Object.keys(m.translations).length
      ? `<details class="msg-orig"><summary>${esc(T("התרגומים שנשלחו"))}</summary>${Object.entries(m.translations).map(([l, x]) =>
          `<p><b>${esc(LANG_HE[l] || l)}:</b> <span data-noi18n>${esc(x)}</span></p>`).join("")}</details>` : "";
    box.innerHTML = `${rs.length ? `<h3>${esc(T(isTr ? "מי אישר" : "מי קרא"))} <span class="mut num">${rs.length - waiting.length}/${rs.length}</span></h3>
      <div class="msg-recips">${rs.map(r => `<div class="row"><span>${esc(r.name)} <span class="mut">${esc(LANG_HE[r.lang] || r.lang)} · ${esc(T(CH[r.channel] || r.channel))}</span></span>
        <span class="${done(r) ? "state ok" : "state wait"} num">${done(r) ? "✓ " + esc(dt(done(r))) : esc(T(r.read_at ? "נפתח, לא אישר" : "עוד לא"))}</span></div>`).join("")}</div>
      ${waiting.length && m.manage ? `<button class="btn ghost msg-remind">${esc(T("תזכורת למי שעוד לא"))} (${waiting.length})</button>` : ""}` : ""}
      ${tr}
      ${m.can_forward ? `<h3>${esc(T("להעביר לספק"))} – ${esc(m.supplier)}</h3>
        ${m.forwarded_at ? `<p class="mut">${esc(T("הועבר"))} ${esc(dt(m.forwarded_at))} · ${esc(m.forwarded_by || "")}</p>` : ""}
        <button class="btn ghost msg-fwd">${esc(T(m.forwarded_at ? "להעביר שוב" : "העבר לספק"))}</button>
        <p class="mut">${esc(T("נפתח וואטסאפ / שיתוף עם הטקסט והתמונות – אתה בוחר את הספק ושולח בעצמך."))}</p>` : ""}`;
    const rb = box.querySelector(".msg-remind");
    if (rb) rb.onclick = async () => {
      rb.disabled = true;
      try {
        const r = await rpc("team_msg_remind", {p_id: m.id});
        alert(r.sent ? `${T("נשלחה תזכורת ל")}: ${(r.to || []).join(", ")}${r.no_push && r.no_push.length ? `\n${T("בלי פוש")}: ${r.no_push.join(", ")}` : ""}` : (r.note || ""));
      } catch (e) { alert(e.message); }
      rb.disabled = false;
    };
    const fb = box.querySelector(".msg-fwd");
    if (fb) fb.onclick = () => forward(m, urls);
  }

  async function forward(m, urls) {
    const lines = [m.original];
    if (m.product) lines.push(`מוצר: ${m.product}`);
    if (m.expires_on) lines.push(`תוקף: ${dOnly(m.expires_on)}`);
    if (m.lot) lines.push(`אצווה: ${m.lot}`);
    lines.push(`${STORE.name} · ${dOnly(m.at)}`);
    const text = lines.join("\n");
    let via = null;
    try {
      const files = [];
      for (let i = 0; i < urls.length; i++) {
        const b = await (await fetch(urls[i])).blob();
        files.push(new File([b], `photo-${i + 1}.${(b.type.split("/")[1] || "jpg").replace("jpeg", "jpg")}`, {type: b.type || "image/jpeg"}));
      }
      if (navigator.share && (!files.length || (navigator.canShare && navigator.canShare({files})))) {
        await navigator.share(files.length ? {text, files} : {text});
        via = "share";
      }
    } catch (e) {
      if (e && e.name === "AbortError") return;                      // בוטל – לא נרשם
    }
    if (!via) {
      const ph = String(m.supplier_phone || "").replace(/\D/g, "").replace(/^0/, "972");
      window.open(`https://wa.me/${ph}?text=${encodeURIComponent(text)}`, "_blank", "noopener");
      via = "whatsapp";
    }
    try { await rpc("team_msg_forwarded", {p_id: m.id, p_via: via}); } catch (_) {}
    oneView(m.id);
  }

  /* ---------- מי שולח למי (בעלים) ---------- */
  async function settingsView() {
    const v = $("#v");
    if (!isOwner()) { v.innerHTML = `<p class="state bad">${esc(T("רק הבעלים"))}</p>`; return; }
    let s;
    try { s = await rpc("team_msg_settings", {p_tenant: STORE.tenant_id}); } catch (e) { v.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    v.innerHTML = `<p><a href="#msg">→ ${esc(T("שיחות"))}</a></p><h2>${esc(T("מי שולח למי"))}</h2>
      <p class="mut">${esc(T("\"לכולם\" = פותח שיחה עם כל אחד וגם קבוצות. \"רק לאחראים\" = פותח שיחה רק עם הבעלים, המנהלים ומי שמסומן \"אחראי\". לכל אחד – תמיד אפשר לענות למי שכתב לו."))}</p>
      <div class="msg-recips">${s.employees.map(e => `<div class="row msg-setrow" data-id="${esc(e.id)}">
        <span><b>${esc(e.name)}</b> <span class="mut">${esc(e.role)} · ${esc(LANG_HE[e.lang] || e.lang)} · ${esc(T(CH[e.channel] || e.channel))}</span></span>
        <span class="msg-ctl"><select class="msg-scope">${[["all", "לכולם"], ["leads", "רק לאחראים"], ["none", "לא שולח"]].map(([k, t]) =>
          `<option value="${k}"${e.scope === k ? " selected" : ""}>${esc(T(t))}</option>`).join("")}</select>
        <label><input type="checkbox" class="msg-lead"${e.lead ? " checked" : ""}> ${esc(T("אחראי"))}</label></span></div>`).join("")}</div>`;
    v.querySelectorAll(".msg-setrow").forEach(row => {
      const save = async () => {
        row.classList.add("saving");
        try { await rpc("team_msg_set", {p_emp: row.dataset.id, p_scope: row.querySelector(".msg-scope").value, p_lead: row.querySelector(".msg-lead").checked}); row.classList.remove("saving"); }
        catch (e) { alert(e.message); settingsView(); }
      };
      row.querySelector(".msg-scope").onchange = save;
      row.querySelector(".msg-lead").onchange = save;
    });
  }

  function view(arg) {
    stopPoll();
    const a = String(arg || "");
    if (a === "settings") return settingsView();
    if (a === "new") return newView();
    if (a === "group") return groupView();
    if (a === "search") return searchView();
    if (a.startsWith("c.") && UUID.test(a.slice(2))) { M.lim = 60; return threadView(a.slice(2)); }
    if (a.startsWith("d.") && UUID.test(a.slice(2))) return oneView(a.slice(2));
    if (UUID.test(a)) return toChat(a);
    return chatsView();
  }

  registerModule({key: "msg", title: "הודעות והדרכות", desc: "שיחות עם הצוות כמו בוואטסאפ, כל אחד בשפה שלו, והדרכות עם \"קראתי והבנתי\".", view});
})();
