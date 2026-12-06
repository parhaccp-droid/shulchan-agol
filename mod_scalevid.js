/* שולחן עגול – סרטוני משקל (key: scalevid). 0300, 06/12 (סוכן 1.1.57).
   מסך הלקוח במשקלים מנגן רשימת שידור קבועה: 20.mp4 = סרטון המבצעים, ו-1.mp4…10.mp4 = מקומות לסרטוני תדמית.
   #scalevid        – סרטוני תדמית: המקומות במשקל (מה מתנגן בכל מקום), ספריית הסרטונים, העלאה עם תצוגה ב-768×996.
   #scalevid:design – עיצוב סרטון המבצעים: זמנים, מילים, צבעים, סדר הקבוצות ומבצעים מוסתרים + תצוגה אמיתית מהחנות.
   שום דבר לא עולה למשקל בלי אישור הבעלים (friend_decide). מנהל – שולח לאישור. בחנות: גיבוי → העלאה → בדיקת sha256. */
"use strict";
(() => {
  const W = 768, H = 996, MAX_MB = 50;
  const T = s => (window.I18N && I18N.t ? I18N.t(s) : s);
  const say = t => (typeof toast === "function" ? toast(t) : alert(t));
  const FIT = {cover: "חיתוך למילוי המסך", blur: "כל התמונה, רקע מטושטש", black: "כל התמונה, שוליים שחורים"};
  const COLORS = [["text", "שם ומחיר", "#FFFFFF"], ["soft", "טקסט משני", "#F6EADE"], ["accent", "עיגול החיסכון וקווים", "#E8A317"],
                  ["badge_text", "כתב בעיגול", "#111111"], ["old", "המחיר הקודם", "#AAA09C"], ["strike", "קו על המחיר הקודם", "#C8181E"],
                  ["tint", "גוון הרקע", "#060000"]];
  const ALL = "*";
  const S = {machine: null, rep: null, promo: null, live: {}, lib: [], staged: {}, busy: false, thumbs: {}, design: null, urls: {}};
  const owner = () => ROLE === "owner" && !(window.TEAM && TEAM.kiosk && TEAM.kiosk());

  async function rpc(fn, args) {
    const {data, error} = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  }
  async function report(kind) {
    const r = await lastReport(kind);
    if (!r) return null;
    try { return Object.assign(JSON.parse(r.body.text), {sent: r.at}); } catch (_) { return null; }
  }
  async function waitTask(tid, secs, onState) {
    if (window.saTaskWait) {
      const r = await window.saTaskWait(tid, {secs, onState});
      return r && ["done", "reported", "failed", "rejected"].includes(r.state) ? r : {state: "waiting", result: {}};
    }
    for (let i = 0; i < secs / 2; i++) {
      const {data} = await sb.from("agent_tasks").select("state,result").eq("id", tid).maybeSingle();
      if (data && ["done", "reported", "failed", "rejected"].includes(data.state)) return data;
      await new Promise(ok => setTimeout(ok, 2000));
    }
    return {state: "waiting", result: {}};
  }
  // משימה לחנות (מצב / המרה / תצוגה) והמתנה לתוצאה – "reported" עם running = עוד רץ ברקע בחנות
  // "reported" עם running = החנות קיבלה ועוד עובדת ברקע (המרה / העלאה). מחכים לתוצאה הסופית עד secs.
  const running = r => r && r.state === "reported" && r.result && r.result.running;
  async function waitFinal(tid, secs) {
    const end = Date.now() + secs * 1000;
    let r = await waitTask(tid, secs);
    while (running(r) && Date.now() < end) {
      await new Promise(ok => setTimeout(ok, 2500));
      const {data} = await sb.from("agent_tasks").select("state,result").eq("id", tid).maybeSingle();
      if (data) r = data;
    }
    return running(r) ? {state: "waiting", result: {}} : r;
  }
  async function storeTask(fn, kind, payload, secs) {
    const t = await rpc(fn, {p_store: STORE.id, p_kind: kind, p_payload: payload});
    return waitFinal(t.task_id, secs);
  }
  const hm = iso => (iso ? new Date(iso).toLocaleString("he-IL", {day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"}) : "—");
  const secs = v => (v == null ? "" : `${Math.round(v)} ${T("שנ׳")}`);
  const mb = b => (b == null ? "" : (b / 1048576).toFixed(b > 10485760 ? 0 : 1) + "MB");
  const jpg = b64 => `data:image/jpeg;base64,${b64}`;

  /* ---------- טעינה ---------- */
  async function load() {
    const [rep, promo, lib] = await Promise.all([report("report:scale_videos"), report("report:promo_screen"),
      sb.from("scale_videos").select("*").eq("store_id", STORE.id).is("deleted_at", null).order("sort")]);
    S.rep = rep; S.promo = promo; S.lib = (lib && lib.data) || [];
    const ms = Object.keys((rep && rep.machines) || (promo && promo.machines) || {}).sort();
    // ברירת מחדל: כל המשקלים בבת אחת (אפי 06/12) – אותו שינוי, כרטיס אחד
    if (!S.machine || (S.machine !== ALL && !ms.includes(S.machine)) || (S.machine === ALL && ms.length < 2)) S.machine = ms.length > 1 ? ALL : (ms[0] || null);
  }
  const machines = () => Object.keys((S.rep && S.rep.machines) || (S.promo && S.promo.machines) || {}).sort();
  // המשקלים שהשינוי חל עליהם. הראשון = הבסיס שמוצג (ממנו "מה יש עכשיו" להחלפת סדר)
  const targets = () => (S.machine === ALL ? machines() : S.machine ? [S.machine] : []);
  const base = () => targets()[0] || null;
  const libBySha = () => Object.fromEntries(S.lib.filter(v => v.prepared && v.prepared.sha256).map(v => [v.prepared.sha256, v]));
  const libById = id => S.lib.find(v => v.id === id);

  function head(tab) {
    const ms = machines();
    return `<h2>${esc(T("סרטוני משקל"))}</h2>
      <div class="sv-tabs" role="tablist">
        <a role="tab" href="#scalevid" class="${tab === "slots" ? "on" : ""}">${esc(T("סרטוני תדמית"))}</a>
        <a role="tab" href="#scalevid:design" class="${tab === "design" ? "on" : ""}">${esc(T("עיצוב סרטון המבצעים"))}</a>
      </div>
      ${ms.length > 1 ? `<div class="sv-mach"><button type="button" data-m="${ALL}" class="${S.machine === ALL ? "on" : ""}">${esc(T(ms.length === 2 ? "שניהם" : "כל המשקלים"))}</button>${ms.map(m => `<button type="button" data-m="${esc(m)}" class="${m === S.machine ? "on" : ""}">${esc(T("משקל"))} <span class="num">${esc(m)}</span></button>`).join("")}</div>` : ""}`;
  }
  function bindHead(redraw) {
    $$(".sv-mach [data-m]").forEach(b => b.onclick = () => { S.machine = b.dataset.m; S.staged = {}; redraw(); });
  }

  /* =====================================================================================
     סרטוני תדמית – המקומות במשקל
     ===================================================================================== */
  function stateOf(m) {
    const live = S.live[m];
    const rep = S.rep && S.rep.machines && S.rep.machines[m];
    return live || rep || null;
  }
  const machineState = () => stateOf(base());
  // מפתח להשוואה בין משקלים: ריק / אין קובץ / sha
  function keyOf(n) { return n.kind === "empty" ? "empty" : n.kind === "missing" ? "missing" : n.sha; }
  // במשקלים האחרים (לא הבסיס) – מקום שהתוכן בו שונה מהבסיס: [{m, label}]
  function diffsAt(f) {
    const ts = targets(); if (ts.length < 2) return [];
    const k0 = keyOf(nowIn(f, stateOf(ts[0])));
    return ts.slice(1).map(m => ({m, n: nowIn(f, stateOf(m))})).filter(x => keyOf(x.n) !== k0)
      .map(x => ({m: x.m, label: nameOf(x.n)}));
  }
  function nameOf(a) { return a.kind === "empty" ? T("ריק") : a.kind === "missing" ? T("אין קובץ") : a.kind === "lib" && a.lib ? a.lib.name : T("סרטון אחר"); }
  // מה יש עכשיו במקום (לפני שינויים): {kind: empty|lib|scale|missing, lib, sha}
  function nowIn(f, st) {
    const e = st && st.files && st.files[f];
    if (!e || e.missing) return {kind: "missing"};
    if (e.empty) return {kind: "empty", sha: e.sha256};
    const lv = libBySha()[e.sha256];
    return lv ? {kind: "lib", lib: lv, sha: e.sha256} : {kind: "scale", sha: e.sha256, thumbs: e.thumbs || S.thumbs[e.sha256]};
  }
  // מה יהיה אחרי השינויים שסומנו
  function after(f, st) {
    const s = S.staged[f];
    if (!s) return nowIn(f, st);
    if (s.empty) return {kind: "empty", staged: true};
    if (s.video) return {kind: "lib", lib: libById(s.video.id), staged: true};
    if (s.scale_sha) { const lv = libBySha()[s.scale_sha]; return lv ? {kind: "lib", lib: lv, staged: true} : {kind: "scale", sha: s.scale_sha, thumbs: S.thumbs[s.scale_sha], staged: true}; }
    return nowIn(f, st);
  }
  // התוכן הנוכחי של מקום – כ"מפרט" שאפשר לשים במקום אחר (להחלפה בין מקומות)
  function specOf(a) {
    if (a.kind === "empty" || a.kind === "missing") return {empty: true};
    if (a.kind === "lib" && a.lib) return {video: videoSpec(a.lib)};
    return {scale_sha: a.sha};
  }
  function videoSpec(v) {
    return {id: v.id, fit: v.fit, image_seconds: v.image_seconds, start: Number(v.start_s) || 0, max_seconds: v.max_seconds};
  }

  function slotCard(it, st, files) {
    if (it.kind === "promo") {
      return `<div class="sv-slot promo"><div class="sv-frame"><span>${esc(T("סרטון המבצעים"))}</span></div>
        <div class="sv-cap"><b class="num">${it.pos}</b><bdi dir="ltr" class="mut num">${esc(it.file)}</bdi></div></div>`;
    }
    const a = after(it.file, st);
    const th = a.kind === "lib" ? (a.lib && a.lib.prepared && (a.lib.prepared.thumbs || [])[0]) : (a.thumbs || [])[0];
    const label = a.kind === "empty" ? T("ריק") : a.kind === "missing" ? T("אין קובץ") : a.kind === "lib" ? (a.lib ? a.lib.name : T("סרטון")) : T("סרטון במשקל");
    const i = files.indexOf(it.file);
    const dif = a.staged ? [] : diffsAt(it.file);
    return `<button type="button" class="sv-slot ${a.kind}${a.staged ? " staged" : ""}${dif.length ? " differs" : ""}" data-f="${esc(it.file)}">
      <div class="sv-frame">${th ? `<img alt="" src="${jpg(th)}">` : `<span>${esc(label)}</span>`}</div>
      <div class="sv-cap"><b class="num">${it.pos}</b><span class="sv-name">${esc(label)}</span>${a.staged ? `<span class="pill sv-new">${esc(T("שינוי"))}</span>` : ""}</div>
      ${dif.map(d => `<small class="sv-diff">${esc(T("במשקל"))} <span class="num">${esc(d.m)}</span>: ${esc(d.label)}</small>`).join("")}
      <span class="sv-move">${i > 0 ? `<i data-mv="-1" title="${esc(T("להחליף עם המקום הקודם"))}">▶</i>` : ""}${i >= 0 && i < files.length - 1 ? `<i data-mv="1" title="${esc(T("להחליף עם המקום הבא"))}">◀</i>` : ""}</span>
    </button>`;
  }

  async function slotsView() {
    const v = $("#v");
    v.innerHTML = head("slots") + `<div class="empty">${esc(T("טוען…"))}</div>`;
    try { await load(); } catch (e) { v.innerHTML = head("slots") + `<p class="state bad">${esc(e.message)}</p>`; return; }
    if (!/^#scalevid$/.test(location.hash)) return;
    drawSlots();
    if (targets().some(m => !S.live[m])) refresh(true);
  }

  function drawSlots() {
    const v = $("#v");
    if (!S.machine) {
      v.innerHTML = head("slots") + `<p class="mut">${esc(T("עוד לא הגיע דוח מהמחשב בחנות. סרטוני התדמית דורשים סוכן בגרסה 1.1.57 ומעלה."))}</p>`;
      return;
    }
    const st = machineState();
    const files = (S.rep && S.rep.files) || ["1.mp4", "2.mp4", "3.mp4", "4.mp4", "5.mp4", "6.mp4", "7.mp4", "8.mp4", "9.mp4", "10.mp4"];
    const lay = (st && st.layout && st.layout.length ? st.layout : files.map((f, i) => ({pos: i + 1, file: f, kind: "slot"})));
    const ts = targets(), multi = ts.length > 1;
    const wm = (S.rep && S.rep.mode === "write" && S.rep.write_machines) || [];
    const on = ts.filter(m => wm.includes(m)), offW = ts.filter(m => !wm.includes(m));
    const n = Object.keys(S.staged).length;
    const pill = !offW.length ? `<span class="pill ok-pill">${esc(T("העלאה למשקל פעילה"))}</span>`
      : !on.length ? `<span class="pill wait-pill">${esc(T("מצב בדיקה – שום דבר לא עולה למשקל"))}</span>`
      : `<span class="pill ok-pill">${esc(T("העלאה פעילה"))}: <span class="num">${esc(on.join(", "))}</span></span><span class="pill wait-pill">${esc(T("מצב בדיקה"))}: <span class="num">${esc(offW.join(", "))}</span></span>`;
    const readLine = ts.map(m => { const s = stateOf(m);
      return `<span class="mut">${multi ? `${esc(T("משקל"))} <span class="num">${esc(m)}</span>: ` : ""}${s && s.off ? esc(T("לא עונה (כבוי?) – המצב האחרון")) : esc(T("נקרא")) + " " + esc(hm(s && s.at))}${s && s.free_mb != null ? ` · <span class="num">${s.free_mb}MB</span> ${esc(T("פנויים"))}` : ""}</span>`; }).join("");
    const difF = multi ? files.filter(f => !S.staged[f] && diffsAt(f).length) : [];
    const layKey = s => JSON.stringify(((s && s.layout) || []).map(x => x.file));
    const layDiff = multi && ts.slice(1).some(m => stateOf(m) && stateOf(m).layout && layKey(stateOf(m)) !== layKey(st));
    v.innerHTML = head("slots") + `
      <p class="sv-top">${pill}${readLine}
        <button type="button" class="link" id="svRef">${esc(T("רענן מהמשקל"))}</button>
      </p>
      ${multi ? `<p class="sv-both">${esc(T("כל שינוי כאן חל על"))} ${ts.length === 2 ? esc(T("שני המשקלים")) : esc(T("כל המשקלים"))} (<span class="num">${esc(ts.join(" + "))}</span>) ${esc(T("– כרטיס אחד. מוצג משקל"))} <span class="num">${esc(ts[0])}</span>.</p>` : ""}
      ${layDiff ? `<p class="state bad">${esc(T("רשימת השידור שונה בין המשקלים – הסדר כאן הוא של משקל"))} ${esc(ts[0])}. ${esc(T("כדאי לבחור משקל אחד."))}</p>` : ""}
      ${difF.length ? `<div class="sv-difbar"><span>${esc(T("המשקלים שונים במקומות"))}: <b class="num">${esc(difF.map(f => f.replace(".mp4", "")).join(", "))}</b></span>
        <button type="button" class="link" id="svAlign">${esc(T("להשוות את"))} ${esc(ts.slice(1).join(", "))} ${esc(T("למשקל"))} ${esc(ts[0])}</button></div>` : ""}
      <p class="mut sv-hint">${esc(T("הסדר כמו שהמשקל מנגן. סרטון המבצעים נעול. לוחצים על מקום כדי לשים בו סרטון או לרוקן, והחצים מחליפים בין מקומות."))}${st && st.playlist_name ? ` ${esc(T("רשימת השידור"))}: <b>${esc(st.playlist_name)}</b>.` : ""}</p>
      <div class="sv-strip">${lay.map(it => slotCard(it, st, files)).join("")}</div>
      <div class="sv-bar" ${n ? "" : "hidden"}>
        <b>${n} ${esc(T(n === 1 ? "שינוי" : "שינויים"))}</b>
        <button type="button" class="btn amber" id="svApply">${esc(T(owner() ? "העלה למשקל" : "שלח לאישור הבעלים"))}</button>
        <button type="button" class="link" id="svUndo">${esc(T("בטל שינויים"))}</button>
      </div>
      <div class="sv-res${S.res && S.res.m === S.machine ? " " + S.res.cls : ""}" id="svRes" ${S.res && S.res.m === S.machine ? "" : "hidden"}>${S.res && S.res.m === S.machine ? S.res.html : ""}</div>
      <h3>${esc(T("ספריית הסרטונים"))}</h3>
      <div class="sv-lib">${S.lib.map(libCard).join("") || `<p class="mut">${esc(T("עוד אין סרטונים. מעלים סרטון או תמונה, ורואים בדיוק איך זה ייראה במסך הלקוח."))}</p>`}</div>
      <label class="btn sv-up"><input type="file" id="svFile" accept="video/*,image/*" hidden>${esc(T("העלאת סרטון או תמונה"))}</label>
      <p class="mut sv-foot">${esc(T("מסך הלקוח במשקל: 768×996, אנכי, בלי קול. ההמרה נעשית במחשב בחנות. עד"))} ${MAX_MB}MB ${esc(T("לקובץ."))}</p>`;
    bindHead(drawSlots);
    $("#svRef").onclick = () => refresh(false);
    const al = $("#svAlign");
    if (al) al.onclick = () => { difF.forEach(f => { S.staged[f] = specOf(nowIn(f, st)); }); drawSlots(); };
    $$(".sv-slot[data-f]").forEach(b => b.onclick = e => {
      const mv = e.target.closest("[data-mv]");
      if (mv) { e.stopPropagation(); return swap(b.dataset.f, +mv.dataset.mv, files, st); }
      slotSheet(b.dataset.f, st);
    });
    if (n) { $("#svApply").onclick = () => apply(st); $("#svUndo").onclick = () => { S.staged = {}; drawSlots(); }; }
    $$(".sv-lib [data-act]").forEach(b => b.onclick = () => libAct(b.dataset.id, b.dataset.act));
    $("#svFile").onchange = e => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (f) uploadSheet(f); };
  }

  async function refresh(quiet) {
    const m = S.machine, ts = targets();
    const b = $("#svRef"); if (b) { b.disabled = true; b.textContent = T("קורא מהמשקל…"); }
    try {
      const r = await storeTask("scale_videos_task", "scale_videos_state", {machines: ts, thumbs: true}, 90 + 60 * (ts.length - 1));
      if (r.state === "done" && r.result && r.result.machines) {
        for (const mm of ts) {
          const st = r.result.machines[mm];
          if (!st) continue;
          S.live[mm] = st.off ? Object.assign({off: true}, st.last || {}) : st;
          Object.values(st.files || {}).forEach(e => { if (e.thumbs && e.sha256) S.thumbs[e.sha256] = e.thumbs; });
        }
        if (r.result.mode) S.rep = Object.assign({}, S.rep || {}, {mode: r.result.mode, write_machines: r.result.write_machines, files: r.result.files});
      } else if (!quiet) say(T("לא הצלחתי לקרוא מהמשקל: ") + ((r.result && r.result.error) || T("המחשב בחנות לא ענה")));
    } catch (e) { if (!quiet) say(e.message); }
    if (/^#scalevid$/.test(location.hash) && S.machine === m) drawSlots();
  }

  function swap(f, dir, files, st) {
    const i = files.indexOf(f), j = i + dir;
    if (i < 0 || j < 0 || j >= files.length) return;
    const g = files[j];
    const a = after(f, st), b = after(g, st);
    const dif = [f, g].filter(x => !S.staged[x] && diffsAt(x).length);
    if (dif.length && !confirm(T("במשקל") + " " + targets().slice(1).join(", ") + " " + T("יש במקומות") + " " + dif.join(", ") + " " +
        T("תוכן אחר. ההחלפה תשים בכל המשקלים את מה שיש במשקל") + " " + base() + ". " + T("להמשיך?"))) return;
    S.staged[f] = specOf(b); S.staged[g] = specOf(a);
    clean(st);
    drawSlots();
  }
  // שינוי שמחזיר את מה שכבר יש – לא שינוי (רק אם כך בכל המשקלים שהשינוי חל עליהם)
  const isNow = (s, n) => (s.empty && n.kind === "empty") || (s.scale_sha && s.scale_sha === n.sha) || (s.video && n.kind === "lib" && n.lib && n.lib.id === s.video.id);
  function clean() {
    for (const [f, s] of Object.entries(S.staged)) {
      if (targets().every(m => isNow(s, nowIn(f, stateOf(m))))) delete S.staged[f];
    }
  }

  function slotSheet(f, st) {
    const a = after(f, st), ready = S.lib.filter(v => v.prepared);
    openSheet(`<div class="sv-sheet"><h3>${esc(T("מקום"))} <bdi dir="ltr" class="num">${esc(f)}</bdi></h3>
      <p>${esc(T("עכשיו"))}${targets().length > 1 ? ` (${esc(T("משקל"))} <span class="num">${esc(base())}</span>)` : ""}: <b>${esc(a.kind === "empty" ? T("ריק") : a.kind === "lib" && a.lib ? a.lib.name : a.kind === "missing" ? T("אין קובץ") : T("סרטון במשקל"))}</b></p>
      ${diffsAt(f).map(x => `<p class="sv-diff">${esc(T("במשקל"))} <span class="num">${esc(x.m)}</span>: <b>${esc(x.label)}</b></p>`).join("")}
      ${targets().length > 1 ? `<p class="mut">${esc(T("מה שבוחרים כאן יעלה לכל המשקלים"))} (<span class="num">${esc(targets().join(" + "))}</span>).</p>` : ""}
      ${ready.length ? `<p class="mut">${esc(T("לשים כאן:"))}</p><div class="sv-pick">${ready.map(v => `<button type="button" data-id="${esc(v.id)}">
        <img alt="" src="${(v.prepared.thumbs || [])[0] ? jpg(v.prepared.thumbs[0]) : ""}"><span>${esc(v.name)}</span><small class="num mut">${esc(secs(v.prepared.seconds))}</small></button>`).join("")}</div>`
        : `<p class="mut">${esc(T("אין עדיין סרטונים מוכנים בספרייה – מעלים סרטון למטה במסך."))}</p>`}
      <div class="sv-row">${a.kind !== "empty" ? `<button type="button" class="btn ghost" id="svEmpty">${esc(T("רוקן את המקום"))}</button>` : ""}
        ${S.staged[f] ? `<button type="button" class="btn ghost" id="svKeep">${esc(T("בטל את השינוי כאן"))}</button>` : ""}
        <button type="button" class="link" data-close>${esc(T("סגור"))}</button></div></div>`);
    $("[data-close]").onclick = closeSheet;
    $$(".sv-pick [data-id]").forEach(b => b.onclick = () => { S.staged[f] = {video: videoSpec(libById(b.dataset.id))}; clean(st); closeSheet(); drawSlots(); });
    const e = $("#svEmpty"); if (e) e.onclick = () => { S.staged[f] = {empty: true}; clean(st); closeSheet(); drawSlots(); };
    const k = $("#svKeep"); if (k) k.onclick = () => { delete S.staged[f]; closeSheet(); drawSlots(); };
  }

  async function signed(path) {
    const {data, error} = await sb.storage.from("promo-media").createSignedUrl(path, 3600);
    if (error || !data) throw new Error(T("לא הצלחתי ליצור קישור לקובץ: ") + ((error && error.message) || ""));
    return data.signedUrl;
  }

  async function apply(st) {
    const ts = targets(), files = Object.keys(S.staged);
    if (!files.length || !ts.length) return;
    const slots = [];
    for (const f of files) {
      const s = S.staged[f];
      if (s.video) {
        const lv = libById(s.video.id);
        slots.push({file: f, video: Object.assign({}, s.video, {url: await signed(lv.path)})});
      } else slots.push(Object.assign({file: f}, s));
    }
    const toName = f => { const a = after(f, st); return a.kind === "empty" ? "ריק" : a.lib ? a.lib.name : "סרטון שכבר במשקל"; };
    const lines = files.map(f => `${f}: ${toName(f)}`);
    // שורה לכל משקל ולכל מקום: מה יש בו עכשיו → מה יהיה ("כבר שם" כשאין שינוי במשקל הזה)
    const changes = ts.flatMap(mm => files.map(f => {
      const n = nowIn(f, stateOf(mm));
      return {where: `משקל ${mm}`, field: f, from: n.kind === "empty" ? "ריק" : n.kind === "missing" ? "אין קובץ" : n.lib ? n.lib.name : "סרטון שכבר במשקל",
              to: toName(f) + (isNow(S.staged[f], n) ? " (כבר שם – בלי שינוי)" : "")};
    }));
    const where = ts.length > 1 ? `במשקלים ${ts.join(" + ")}` : `במשקל ${ts[0]}`;
    const title = `סרטוני תדמית ${where}: ${lines.join(" · ")}`.slice(0, 200);
    const box = $("#svRes"), btn = $("#svApply");
    S.res = null;
    btn.disabled = true; btn.textContent = T("שולח…");
    try {
      const {data: ins, error} = await sb.from("friend_actions").insert({tenant_id: STORE.tenant_id, store_id: STORE.id, kind: "scale_videos",
        title, summary: lines.join("\n"), changes, payload: {machines: ts, slots}}).select("id").single();
      if (error) throw new Error(error.message);
      if (!owner()) { S.staged = {}; drawSlots(); say(T("נשלח לאישור הבעלים")); return; }
      const d = await rpc("friend_decide", {p_action: ins.id, p_approve: true});
      if (!d || d.status !== "applied") throw new Error((d && d.error) || T("לא בוצע"));
      box.hidden = false; box.className = "sv-res wait"; box.textContent = T(ts.length > 1 ? "נשלח למחשב בחנות – משקל אחרי משקל: גיבוי, העלאה ובדיקה. כמה דקות לכל סרטון…" : "נשלח למחשב בחנות – גיבוי, העלאה ובדיקה. כמה דקות לכל סרטון…");
      btn.remove();
      const r = await waitFinal(d.result && d.result.task_id, 1800 * ts.length);
      showApply(box, r);
      if (r.state === "done") { S.staged = {}; ts.forEach(mm => { S.live[mm] = null; }); await load(); refresh(true); }
    } catch (e) {
      btn.disabled = false; btn.textContent = T(owner() ? "העלה למשקל" : "שלח לאישור הבעלים");
      box.hidden = false; box.className = "sv-res bad"; box.textContent = e.message;
    }
  }
  function showApply(box, r) {
    const res = r.result || {};
    const head = {done: ["ok", "הועלה ונבדק במשקל"], reported: ["wait", "מצב בדיקה – זה מה שהיה משתנה. שום דבר לא עלה למשקל."], failed: ["bad", "לא הושלם"],
                  rejected: ["bad", "המחשב בחנות דחה"], waiting: ["wait", "המחשב בחנות עוד עובד. התוצאה תופיע כשרועננים."]}[r.state] || ["wait", r.state];
    const st = {done: "הועלה ואומת", same: "כבר שם – בלי שינוי", skipped: "בלי שינוי", failed: "נכשל", reported: "היה משתנה"};
    const rows = (res.results || []).flatMap(x => [`<li><b>${esc(T("משקל"))} ${esc(x.machine)}</b>${x.why ? " – " + esc(x.why) : ""}</li>`].concat((x.slots || []).map(s =>
      `<li><span class="num">${esc(s.file)}</span> – ${esc(T(st[s.state] || s.state))}${s.would ? " (" + esc(s.would) + ")" : ""}${s.why ? ": " + esc(s.why) : ""}</li>`)));
    const html = `<b>${esc(T(head[1]))}</b>${res.error ? `<p>${esc(res.error)}</p>` : ""}${rows.length ? `<ul>${rows.join("")}</ul>` : ""}`;
    S.res = {m: S.machine, cls: head[0], html};          // נשאר על המסך גם אחרי הרענון מהמשקל
    box.hidden = false; box.className = "sv-res " + head[0];
    box.innerHTML = html;
  }

  /* ---------- הספרייה ---------- */
  function libCard(v) {
    const p = v.prepared, th = p && (p.thumbs || [])[0];
    return `<div class="sv-item"><div class="sv-frame sm">${th ? `<img alt="" src="${jpg(th)}">` : `<span>${esc(T(p ? "" : "ממתין להמרה"))}</span>`}</div>
      <div class="sv-meta"><b>${esc(v.name)}</b>
        <span class="mut">${esc(T(FIT[v.fit] || v.fit))}${v.media === "image" ? " · " + esc(T("תמונה")) + " " + esc(secs(v.image_seconds)) : ""}</span>
        ${p ? `<span class="mut num">${esc(secs(p.seconds))} · ${esc(mb(p.size))}</span>` : `<span class="state wait">${esc(T("עוד לא הומר בחנות"))}</span>`}
        <span class="sv-acts"><button type="button" class="link" data-act="view" data-id="${esc(v.id)}">${esc(T("תצוגה"))}</button>
          <button type="button" class="link" data-act="edit" data-id="${esc(v.id)}">${esc(T("התאמה למסך"))}</button>
          <button type="button" class="link" data-act="del" data-id="${esc(v.id)}">${esc(T("מחק"))}</button></span></div></div>`;
  }
  async function libAct(id, act) {
    const v = libById(id); if (!v) return;
    if (act === "del") {
      if (!confirm(T("למחוק את") + ` "${v.name}" ` + T("מהספרייה? במשקל הוא נשאר עד שמחליפים את המקום."))) return;
      try { await rpc("scale_video_delete", {p_id: id}); S.lib = S.lib.filter(x => x.id !== id); drawSlots(); } catch (e) { say(e.message); }
      return;
    }
    if (act === "view") return viewSheet(v);
    if (act === "edit") return editSheet(v);
  }
  function framesHtml(p) {
    return (p && p.thumbs || []).map(t => `<div class="sv-frame"><img alt="" src="${jpg(t)}"></div>`).join("");
  }
  async function viewSheet(v) {
    openSheet(`<div class="sv-sheet"><h3>${esc(v.name)}</h3>
      <p class="mut">${esc(T("כך זה ייראה במסך הלקוח (768×996) – תמונות מהקובץ שהומר בחנות, בתחילה, באמצע ובסוף."))}</p>
      <div class="sv-frames">${framesHtml(v.prepared) || `<p class="mut">${esc(T("עוד לא הומר בחנות."))}</p>`}</div>
      <div class="sv-row">${v.prepared ? "" : `<button type="button" class="btn" id="svPrep">${esc(T("המר עכשיו בחנות"))}</button>`}<button type="button" class="link" data-close>${esc(T("סגור"))}</button></div>
      <div class="sv-res" id="svPrepRes" hidden></div></div>`);
    $("[data-close]").onclick = closeSheet;
    const b = $("#svPrep"); if (b) b.onclick = () => prepare(v, $("#svPrepRes"), b);
  }
  function editSheet(v) {
    openSheet(`<div class="sv-sheet"><h3>${esc(v.name)}</h3>
      <label class="sv-f">${esc(T("שם"))}<input id="svName" value="${esc(v.name)}" maxlength="80"></label>
      ${fitPicker(v.fit)}
      ${v.media === "image" ? `<label class="sv-f">${esc(T("כמה שניות להציג את התמונה"))}<input id="svImgS" type="number" min="2" max="60" value="${v.image_seconds}"></label>`
        : `<div class="sv-two"><label class="sv-f">${esc(T("להתחיל משנייה"))}<input id="svStart" type="number" min="0" step="0.5" value="${Number(v.start_s) || 0}"></label>
           <label class="sv-f">${esc(T("אורך מרבי (שנ׳)"))}<input id="svMax" type="number" min="2" max="600" value="${v.max_seconds}"></label></div>`}
      <div class="sv-row"><button type="button" class="btn amber" id="svSave">${esc(T("שמור והמר בחנות"))}</button><button type="button" class="link" data-close>${esc(T("ביטול"))}</button></div>
      <div class="sv-res" id="svPrepRes" hidden></div></div>`);
    $("[data-close]").onclick = closeSheet;
    $("#svSave").onclick = async () => {
      const patch = {name: $("#svName").value.trim() || v.name, fit: ($("input[name=svFit]:checked") || {}).value || v.fit};
      if ($("#svImgS")) patch.image_seconds = Math.min(60, Math.max(2, parseInt($("#svImgS").value, 10) || 8));
      if ($("#svStart")) { patch.start = Math.max(0, Math.round((parseFloat($("#svStart").value) || 0) * 10) / 10); patch.max_seconds = Math.min(600, Math.max(2, parseInt($("#svMax").value, 10) || 120)); }
      const b = $("#svSave"); b.disabled = true;
      try {
        const r = await rpc("scale_video_update", {p_id: v.id, p_patch: patch});
        Object.assign(v, {name: patch.name, fit: patch.fit, image_seconds: patch.image_seconds || v.image_seconds,
                          start_s: patch.start != null ? patch.start : v.start_s, max_seconds: patch.max_seconds || v.max_seconds});
        if (r.redo) { v.prepared = null; await prepare(v, $("#svPrepRes"), b); } else { closeSheet(); drawSlots(); }
      } catch (e) { b.disabled = false; say(e.message); }
    };
  }
  function fitPicker(cur) {
    return `<fieldset class="sv-fit"><legend>${esc(T("התאמה למסך"))}</legend>${Object.entries(FIT).map(([k, t]) =>
      `<label><input type="radio" name="svFit" value="${k}" ${k === cur ? "checked" : ""}> ${esc(T(t))}</label>`).join("")}</fieldset>`;
  }

  // המרה בחנות → התמונות המדויקות → נשמר בספרייה
  async function prepare(v, box, btn) {
    box.hidden = false; box.className = "sv-res wait"; box.textContent = T("ממיר במחשב בחנות לגודל מסך הלקוח…");
    if (btn) btn.disabled = true;
    try {
      const t = await rpc("scale_videos_task", {p_store: STORE.id, p_kind: "scale_video_prepare", p_payload: {video: Object.assign(videoSpec(v), {url: await signed(v.path)})}});
      const r = await waitFinal(t.task_id, 900);
      if (r.state !== "done") throw new Error((r.result && r.result.error) || T("המחשב בחנות עוד לא סיים. אפשר לסגור ולחזור – ההמרה ממשיכה."));
      await rpc("scale_video_set_prepared", {p_id: v.id, p_task: t.task_id});
      v.prepared = r.result;
      box.className = "sv-res ok";
      box.innerHTML = `<b>${esc(T("מוכן"))} – ${esc(secs(r.result.seconds))}, ${esc(mb(r.result.size))}</b><div class="sv-frames">${framesHtml(r.result)}</div>`;
      if (btn) btn.remove();
      drawSlots();
    } catch (e) {
      box.className = "sv-res bad"; box.textContent = e.message;
      if (btn) btn.disabled = false;
    }
  }

  /* ---------- העלאה: תצוגה מיידית בטלפון (768:996) → העלאה → המרה בחנות ---------- */
  function uploadSheet(f) {
    const img = /^image\//.test(f.type), vid = /^video\//.test(f.type);
    if (!img && !vid) return say(T("רק סרטון או תמונה"));
    if (f.size > MAX_MB * 1048576) return say(T("הקובץ גדול מ-") + MAX_MB + "MB. " + T("אפשר לקצר אותו בטלפון ולנסות שוב."));
    const url = URL.createObjectURL(f);
    const media = img ? `<img alt="" src="${url}">` : `<video src="${url}" muted autoplay loop playsinline></video>`;
    openSheet(`<div class="sv-sheet"><h3>${esc(T("סרטון חדש למסך הלקוח"))}</h3>
      <div class="sv-prev-wrap"><div class="sv-prev fit-blur" id="svPrev"><div class="bg">${media}</div><div class="fg">${media}</div></div>
        <div class="sv-prev-side">
          <label class="sv-f">${esc(T("שם"))}<input id="svName" value="${esc((f.name || "").replace(/\.[^.]+$/, "").slice(0, 80))}" maxlength="80"></label>
          ${fitPicker("blur")}
          ${img ? `<label class="sv-f">${esc(T("כמה שניות להציג"))}<input id="svImgS" type="number" min="2" max="60" value="8"></label>`
            : `<div class="sv-two"><label class="sv-f">${esc(T("להתחיל משנייה"))}<input id="svStart" type="number" min="0" step="0.5" value="0"></label>
               <label class="sv-f">${esc(T("אורך מרבי (שנ׳)"))}<input id="svMax" type="number" min="2" max="600" value="120"></label></div>`}
          <p class="mut">${esc(T("התצוגה כאן – מהטלפון. אחרי ההעלאה המחשב בחנות ממיר, ותראו תמונות מהקובץ שיעלה למשקל."))}</p>
        </div></div>
      <div class="sv-row"><button type="button" class="btn amber" id="svGo">${esc(T("העלה לספרייה"))}</button><button type="button" class="link" data-close>${esc(T("ביטול"))}</button></div>
      <div class="sv-res" id="svPrepRes" hidden></div></div>`);
    $("[data-close]").onclick = () => { URL.revokeObjectURL(url); closeSheet(); };
    $$("input[name=svFit]").forEach(r => r.onchange = () => { $("#svPrev").className = "sv-prev fit-" + r.value; });
    $("#svGo").onclick = async () => {
      const b = $("#svGo"); b.disabled = true; b.textContent = T("מעלה…");
      const box = $("#svPrepRes");
      try {
        const ext = (img ? ({"image/png": "png", "image/webp": "webp"}[f.type] || "jpg")
                         : ({"video/quicktime": "mov", "video/webm": "webm", "video/x-m4v": "m4v"}[f.type] || "mp4"));
        const fid = "sv" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        const path = `${STORE.tenant_id}/${STORE.id}/${fid}.${ext}`;
        const {error} = await sb.storage.from("promo-media").upload(path, f, {contentType: f.type, upsert: false});
        if (error) throw new Error(T("ההעלאה נכשלה: ") + error.message);
        const fit = ($("input[name=svFit]:checked") || {}).value || "blur";
        const imgS = $("#svImgS") ? Math.min(60, Math.max(2, parseInt($("#svImgS").value, 10) || 8)) : 8;
        const start = $("#svStart") ? Math.max(0, Math.round((parseFloat($("#svStart").value) || 0) * 10) / 10) : 0;
        const maxS = $("#svMax") ? Math.min(600, Math.max(2, parseInt($("#svMax").value, 10) || 120)) : 120;
        const r = await rpc("scale_video_add", {p_store: STORE.id, p_name: $("#svName").value.trim() || T("סרטון"), p_path: path,
                                                p_media: img ? "image" : "video", p_fit: fit, p_image_seconds: imgS, p_start: start, p_max_seconds: maxS});
        const v = {id: r.id, name: $("#svName").value.trim() || T("סרטון"), path, media: img ? "image" : "video", fit, image_seconds: imgS,
                   start_s: start, max_seconds: maxS, prepared: null};
        S.lib.push(v);
        b.textContent = T("הועלה");
        await prepare(v, box, null);
        b.remove();
      } catch (e) { b.disabled = false; b.textContent = T("העלה לספרייה"); box.hidden = false; box.className = "sv-res bad"; box.textContent = e.message; }
    };
  }

  /* =====================================================================================
     עיצוב סרטון המבצעים
     ===================================================================================== */
  async function designView() {
    const v = $("#v");
    v.innerHTML = head("design") + `<div class="empty">${esc(T("טוען…"))}</div>`;
    try { await load(); } catch (e) { v.innerHTML = head("design") + `<p class="state bad">${esc(e.message)}</p>`; return; }
    if (!/^#scalevid:design$/.test(location.hash)) return;
    S.design = JSON.parse(JSON.stringify((S.promo && S.promo.design) || {}));
    drawDesign();
  }
  function gTitle(g) {
    const c = ((S.promo && S.promo.categories) || []).find(x => x.key === g);
    return c ? c.title : g === "other" ? T("מבצעים נוספים") : g;
  }
  function groupsOf(m) {
    const rows = ((S.promo && S.promo.machines && S.promo.machines[m]) || {}).promos || [];
    const g = [...new Set(rows.map(r => r.group).filter(Boolean))];
    const ord = ((S.design.order || {})[m]) || [];
    return ord.filter(x => g.includes(x)).concat(g.filter(x => !ord.includes(x)));
  }
  function drawDesign() {
    const v = $("#v"), d = S.design, m = base(), ts = targets(), multi = ts.length > 1;
    if (!S.promo) { v.innerHTML = head("design") + `<p class="mut">${esc(T("עוד לא הגיע דוח של סרטון המבצעים מהמחשב בחנות."))}</p>`; return; }
    const pm = (S.promo.machines || {})[m] || {};
    // המבצעים להסתרה – מכל המשקלים שהשינוי חל עליהם (בלי כפולים)
    const rows = [...new Map(ts.flatMap(mm => (((S.promo.machines || {})[mm] || {}).promos || [])).map(r => [r.name, r])).values()];
    const hidden = new Set(d.hidden || []);
    const col = d.colors || {};
    const gs = groupsOf(m);
    const num = (k, t, step, min, max) => `<label class="sv-f">${esc(T(t))}<input type="number" data-k="${k}" step="${step}" min="${min}" max="${max}" value="${esc(d[k])}"></label>`;
    const txt = (k, t, n) => `<label class="sv-f">${esc(T(t))}<input data-k="${k}" maxlength="${n}" value="${esc(d[k] || "")}"></label>`;
    v.innerHTML = head("design") + `
      <p class="sv-top"><span class="mut">${esc(T("נבנה לאחרונה"))}: ${esc(hm(pm.built && pm.built.built_at))}${pm.built && pm.built.promos != null ? ` · ${pm.built.promos} ${esc(T("מבצעים"))} · ${esc(secs(pm.built.seconds))}` : ""}</span>
        ${ts.map(mm => `${multi ? `<span class="mut">${esc(T("משקל"))} <span class="num">${esc(mm)}</span></span>` : ""}${S.promo.mode === "write" && (S.promo.publish_machines || []).includes(mm) ? `<span class="pill ok-pill">${esc(T("העלאה למשקל פעילה"))}</span>` : `<span class="pill wait-pill">${esc(T("מצב בדיקה – נבנה בחנות, לא עולה למשקל"))}</span>`}`).join("")}</p>
      ${multi ? `<p class="sv-both">${esc(T("העיצוב יישמר ויעלה ל"))}${ts.length === 2 ? esc(T("שני המשקלים")) : esc(T("כל המשקלים"))} (<span class="num">${esc(ts.join(" + "))}</span>). ${esc(T("התצוגה המקדימה – של משקל"))} <span class="num">${esc(m)}</span>.</p>` : ""}
      <h3>${esc(T("זמנים"))}</h3>
      <div class="sv-grid">${num("hero_seconds", "שניות לכל מבצע", 0.5, 2, 15)}${num("list_seconds", "שניות למסך רשימה (0 = בלי)", 0.5, 0, 15)}${num("list_rows", "שורות במסך רשימה", 1, 4, 12)}</div>
      <h3>${esc(T("עיגול החיסכון"))}</h3>
      <div class="sv-grid">${num("badge_min", "חיסכון מינימלי לעיגול (₪)", 1, 0, 1000)}
        <label class="sv-f">${esc(T("מעל כמה אחוז – 'מבצע שיגעון'"))}<input type="number" id="svCrazy" min="5" max="95" step="1" value="${Math.round((d.crazy_pct || 0.25) * 100)}"></label>
        ${txt("badge_word", "המילה בעיגול", 14)}
        <label class="sv-f">${esc(T("מילים במבצע שיגעון"))}<input id="svCrazyW" maxlength="26" value="${esc((d.crazy_words || []).join(" "))}"></label>
        ${txt("fixed_word", "לפני מחיר קבוע", 10)}${txt("qty_word", "לפני כמות", 6)}</div>
      <label class="sv-chk"><input type="checkbox" id="svPhotos" ${d.photos !== false ? "checked" : ""}> ${esc(T("תמונות מוצר בשקופיות"))}</label>
      <h3>${esc(T("צבעים"))}</h3>
      <div class="sv-colors">${COLORS.map(([k, t, def]) => `<label class="sv-col"><input type="color" data-c="${k}" value="${esc((col[k] || def).toLowerCase())}"><span>${esc(T(t))}</span>${col[k] ? `<button type="button" class="link" data-cr="${k}">${esc(T("ברירת מחדל"))}</button>` : ""}</label>`).join("")}</div>
      ${multi && gs.length > 1 ? `<h3>${esc(T("סדר הקבוצות"))}</h3><p class="mut">${esc(T("הסדר נקבע לכל משקל בנפרד – בוחרים למעלה משקל אחד."))}</p>` : ""}
      ${!multi && gs.length > 1 ? `<h3>${esc(T("סדר הקבוצות במשקל"))} <span class="num">${esc(m)}</span></h3>
        <div class="sv-order">${gs.map((g, i) => `<div class="row"><span data-g="${esc(g)}">${esc(gTitle(g))}</span><span>${i ? `<button type="button" class="link" data-up="${i}">▲</button>` : ""}${i < gs.length - 1 ? `<button type="button" class="link" data-up="${i + 1}">▼</button>` : ""}</span></div>`).join("")}</div>` : ""}
      ${rows.length ? `<h3>${esc(T("המבצעים בסרטון"))}</h3><div class="sv-promos">${rows.map(r => `<label class="sv-chk"><input type="checkbox" data-h="${esc(r.name)}" ${hidden.has(r.name) ? "" : "checked"}> ${esc(r.name)} <span class="mut num">${esc(r.offer || "")} ₪${esc(r.price)}</span></label>`).join("")}</div>` : ""}
      <div class="sv-row"><button type="button" class="btn" id="svPrev">${esc(T("תצוגה מקדימה מהחנות"))}</button>
        <button type="button" class="btn amber" id="svPub">${esc(T(owner() ? "שמור והעלה למשקל" : "שלח לאישור הבעלים"))}</button></div>
      <div class="sv-res" id="svDRes" hidden></div>
      <div class="sv-frames" id="svDFr"></div>`;
    bindHead(drawDesign);
    const read = () => {
      $$("[data-k]").forEach(i => { d[i.dataset.k] = i.type === "number" ? Number(i.value) : i.value.trim(); });
      d.crazy_pct = Math.min(95, Math.max(5, Number($("#svCrazy").value) || 25)) / 100;
      d.crazy_words = $("#svCrazyW").value.trim().split(/\s+/).filter(Boolean).slice(0, 2);
      d.photos = $("#svPhotos").checked;
      d.hidden = [...hidden];
    };
    $$("[data-c]").forEach(i => i.onchange = () => { d.colors = Object.assign({}, d.colors || {}, {[i.dataset.c]: i.value.toUpperCase()}); });
    $$("[data-cr]").forEach(b => b.onclick = () => { read(); const c = Object.assign({}, d.colors || {}); delete c[b.dataset.cr]; d.colors = c; drawDesign(); });
    $$("[data-h]").forEach(i => i.onchange = () => { if (i.checked) hidden.delete(i.dataset.h); else hidden.add(i.dataset.h); });
    $$("[data-up]").forEach(b => b.onclick = () => {
      read(); const i = +b.dataset.up, g = gs.slice(); [g[i - 1], g[i]] = [g[i], g[i - 1]];
      d.order = Object.assign({}, d.order || {}, {[m]: g}); drawDesign();
    });
    $("#svPrev").onclick = async () => {
      read();
      const box = $("#svDRes"), fr = $("#svDFr"), b = $("#svPrev");
      b.disabled = true; box.hidden = false; box.className = "sv-res wait"; box.textContent = T("בונה תצוגה במחשב בחנות…"); fr.innerHTML = "";
      try {
        const r = await storeTask("promo_screen_task", "promo_screen_preview", {machines: [m], count: 8, design: designPayload(d)}, 120);
        if (r.state !== "done") throw new Error((r.result && r.result.error) || T("המחשב בחנות לא ענה"));
        box.className = "sv-res ok"; box.textContent = `${r.result.slides} ${T("שקופיות")} · ${secs(r.result.seconds)}`;
        fr.innerHTML = (r.result.previews || []).map(t => `<div class="sv-frame"><img alt="" src="${jpg(t)}"></div>`).join("");
      } catch (e) { box.className = "sv-res bad"; box.textContent = e.message; }
      b.disabled = false;
    };
    $("#svPub").onclick = async () => {
      read();
      const box = $("#svDRes"), b = $("#svPub");
      b.disabled = true; b.textContent = T("שולח…");
      try {
        const {data: ins, error} = await sb.from("friend_actions").insert({tenant_id: STORE.tenant_id, store_id: STORE.id, kind: "promo_screen",
          title: `סרטון המבצעים ${multi ? "במשקלים " + ts.join(" + ") : "במשקל " + m} – עיצוב חדש`, summary: "שינוי עיצוב ממסך סרטוני משקל", payload: {machines: ts, design: designPayload(d)}}).select("id").single();
        if (error) throw new Error(error.message);
        if (!owner()) { b.textContent = T("נשלח"); say(T("נשלח לאישור הבעלים")); return; }
        const res = await rpc("friend_decide", {p_action: ins.id, p_approve: true});
        if (!res || res.status !== "applied") throw new Error((res && res.error) || T("לא בוצע"));
        box.hidden = false; box.className = "sv-res wait"; box.textContent = T("נשלח לחנות – בונה סרטון, מגבה ומעלה. כמה דקות…");
        const r = await waitFinal(res.result && res.result.task_id, 1800);
        const ok = r.state === "done";
        box.className = "sv-res " + (ok ? "ok" : r.state === "failed" ? "bad" : "wait");
        box.textContent = ok ? T("נבנה, הועלה ונבדק במשקל") : r.state === "reported" ? T("נשמר ונבנה. מצב בדיקה – לא עלה למשקל.") : ((r.result && (r.result.error || (r.result.results || []).map(x => x.why).filter(Boolean).join(" · "))) || T("המחשב בחנות עוד עובד"));
        b.textContent = T("נשלח");
      } catch (e) { b.disabled = false; b.textContent = T(owner() ? "שמור והעלה למשקל" : "שלח לאישור הבעלים"); box.hidden = false; box.className = "sv-res bad"; box.textContent = e.message; }
    };
  }
  // רק השדות שהחנות מכירה (0260/0300 בודקות שוב)
  function designPayload(d) {
    const keys = ["hidden", "hero_seconds", "list_seconds", "list_rows", "badge_min", "crazy_pct", "badge_word", "crazy_words", "fixed_word", "qty_word",
                  "background", "extra", "order", "photos", "colors"];
    return Object.fromEntries(keys.filter(k => d[k] !== undefined).map(k => [k, d[k]]));
  }

  function view(arg) {
    if (arg === "design") return designView();
    return slotsView();
  }
  registerModule({key: "scalevid", title: "סרטוני משקל", desc: "סרטוני תדמית ועיצוב סרטון המבצעים במסך הלקוח במשקלים.",
                  roles: ["owner", "manager"], view});
})();
