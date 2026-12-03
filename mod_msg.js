/* שולחן עגול – הודעות והדרכות לצוות (key: msg). 0200, אפי 03/12.
   שולחים דרך החבר ("תשלח למשה…", "תודיע לכל העובדים ש…"). כאן: לקרוא, לאשר "קראתי והבנתי", לראות מי אישר,
   לשלוח תזכורת, להעביר לספק (השולח בעצמו – וואטסאפ / שיתוף), ולקבוע לכל עובד למי הוא יכול לשלוח (בעלים).
   #msg – רשימה · #msg:<id> – הודעה · #msg:settings – מי שולח למי.
   באנר: עובד שיש לו הדרכה שלא אישר / הודעה שלא פתח – רואה פס למעלה בכל מסך (גם במסופון המשותף, לפי מי שנכנס). */
"use strict";
(() => {
  const M = {box: "inbox", q: "", banner: null, pendAt: 0};
  const T = s => (window.I18N && I18N.t ? I18N.t(s) : s);
  const dt = iso => { if (!iso) return ""; const d = new Date(iso); return isNaN(d) ? iso : d.toLocaleString("he-IL", {day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"}); };
  const dOnly = iso => { if (!iso) return ""; const d = new Date(iso); return isNaN(d) ? iso : d.toLocaleDateString("he-IL", {day: "2-digit", month: "2-digit", year: "2-digit"}); };
  const kioskMode = () => !!(window.TEAM && TEAM.kiosk && TEAM.kiosk());
  const isOwner = () => ROLE === "owner" && !kioskMode();
  const LANG_HE = {he: "עברית", th: "תאילנדית", si: "סינהלית", en: "אנגלית", ru: "רוסית", ar: "ערבית"};
  const CH = {phone: "טלפון", kiosk: "מסופון", none: "אין פוש"};

  async function rpc(fn, args) {
    const {data, error} = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  }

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

  /* ---------- רשימה ---------- */
  async function listView() {
    const v = $("#v");
    v.innerHTML = `<h2>${esc(T("הודעות והדרכות"))}</h2>
      <p class="mut">${esc(T("שולחים דרך החבר: \"תשלח למשה…\", \"תודיע לכל העובדים ש…\"."))}</p>
      <div class="msg-tabs">${[["inbox", "אליי"], ["sent", "ששלחתי"], ["all", "הכול"]].map(([k, t]) =>
        `<button class="${M.box === k ? "on" : ""}" data-box="${k}">${esc(T(t))}</button>`).join("")}
        ${isOwner() ? `<a class="msg-set" href="#msg:settings">${esc(T("מי שולח למי"))}</a>` : ""}</div>
      <input class="msg-q" type="search" placeholder="${esc(T("חיפוש: ספק, מוצר, מילה"))}" value="${esc(M.q)}">
      <div id="msgList"><div class="empty">${esc(T("טוען…"))}</div></div>`;
    v.querySelectorAll("[data-box]").forEach(b => b.onclick = () => { M.box = b.dataset.box; listView(); });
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

  /* ---------- הודעה אחת ---------- */
  async function signed(paths) {
    if (!paths || !paths.length) return [];
    const {data} = await sb.storage.from("safety").createSignedUrls(paths, 3600).catch(() => ({data: null}));
    return (data || []).map(x => x.signedUrl).filter(Boolean);
  }
  async function oneView(id) {
    const v = $("#v");
    v.innerHTML = `<div class="empty">${esc(T("טוען…"))}</div>`;
    let m;
    try { m = await rpc("team_msg_open", {p_id: id}); }
    catch (e) { v.innerHTML = `<p><a href="#msg">→ ${esc(T("הודעות"))}</a></p><p class="state bad">${esc(e.message)}</p>`; return; }
    refreshBanner(true);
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
    v.innerHTML = `<p><a href="#msg">→ ${esc(T("הודעות והדרכות"))}</a></p>
      <article class="msg-card${isTr ? " tr" : ""}">
        <div class="msg-head">${isTr ? `<span class="pill msg-tr">${esc(T("הדרכה"))}</span>` : ""}
          <b>${esc(T("מאת"))} ${esc(m.from)}</b><span class="mut">${esc(T("אל"))} ${esc(m.to || "")}</span>
          <span class="mut num">${esc(dt(m.at))}</span></div>
        <div class="msg-body" data-noi18n>${esc(m.text).replace(/\n/g, "<br>")}</div>
        ${m.translated ? `<details class="msg-orig"><summary>${esc(T("המקור"))} (${esc(LANG_HE[m.original_lang] || m.original_lang)})</summary><div data-noi18n>${esc(m.original).replace(/\n/g, "<br>")}</div></details>` : ""}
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
    v.innerHTML = `<p><a href="#msg">→ ${esc(T("הודעות והדרכות"))}</a></p><h2>${esc(T("מי שולח למי"))}</h2>
      <p class="mut">${esc(T("\"אחראי\" = כל אחד יכול לשלוח אליו. \"רק לאחראים\" = שולח רק לבעלים ולאחראים."))}</p>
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
    if (arg === "settings") return settingsView();
    if (arg && /^[0-9a-f-]{36}$/.test(arg)) return oneView(arg);
    return listView();
  }

  registerModule({key: "msg", title: "הודעות והדרכות", desc: "הודעות לצוות עם תיעוד, והדרכות עם \"קראתי והבנתי\".", view});
})();
