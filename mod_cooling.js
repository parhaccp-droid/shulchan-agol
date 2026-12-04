/* שולחן עגול – קירור (key: cooling). 0220, 04/12.
   חדרי קירור והקפאה מבקרי Evco: הסוכן בחנות קורא כל דקה ושולח לענן. כאן:
   #cooling – כל החדרים במבט אחד (טמפרטורה, נקודת קביעה, מאייד, הפשרה, מדחס, התראות, קו 24 שעות).
   #cooling:<בקר> – גרף 24 שעות / 7 ימים, הגדרות החדר (בעלים/מנהל), שליטה (בעלים) והתראות.
   שליטה: נשלחת כמשימה לסוכן. בחנות היא כבויה עד הניסוי – חוזר "מה היה נעשה", בלי לגעת בבקר. */
"use strict";
(() => {
  const C = {data: null, timer: null, hours: 24};
  const T = s => (window.I18N && I18N.t ? I18N.t(s) : s);
  const OUT = {0: "מדחס", 1: "הפשרה", 2: "מאוורר"};
  const KIND = {chill: "קירור", freeze: "הקפאה", "": "—"};

  async function rpc(fn, args) {
    const {data, error} = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  }
  // bdi + ltr: המינוס נשאר לפני המספר גם בתוך טקסט עברי ("קביעה −19.0°")
  const deg = v => (v == null ? "—" : `<bdi dir="ltr">${Number(v).toFixed(1).replace("-", "−")}°</bdi>`);
  const ago = iso => {
    if (!iso) return "אין קריאה";
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    return m < 1 ? "עכשיו" : m < 60 ? `לפני ${m} דק׳` : `לפני ${Math.floor(m / 60)} ש׳ ${m % 60} דק׳`;
  };
  const hm = iso => new Date(iso).toLocaleString("he-IL", {day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"});

  // מצב החדר: bad = חם / התראה / לא עונה; wait = מעל הסף אבל עוד לא עבר זמן ההשהיה, או הפשרה; ok
  function stateOf(u) {
    const L = u.last || {};
    const stale = !u.last_at || Date.now() - new Date(u.last_at) > 10 * 60000;
    if (!u.active) return {c: "", t: "לא במעקב"};
    if (stale) return {c: "bad", t: "לא עונה"};
    if (u.alarm_text) return {c: "bad", t: u.alarm_text};
    if (L.t1 != null && L.t1 > u.hi) {
      const mins = u.hot_since ? Math.round((Date.now() - new Date(u.hot_since)) / 60000) : 0;
      return mins >= u.delay_min ? {c: "bad", t: `חם ${mins} דק׳`} : {c: "wait", t: `מעל הסף ${mins} דק׳`};
    }
    if (L.defrost) return {c: "wait", t: "הפשרה"};
    return {c: "ok", t: "תקין"};
  }

  // קו קטן: 24 שעות, עם קו הסף
  function spark(pts, hi, w = 260, h = 46) {
    if (!pts || pts.length < 2) return `<div class="cool-spark empty mut">${esc(T("עוד אין היסטוריה"))}</div>`;
    const vs = pts.map(p => +p[1]).concat([+hi]);
    const lo = Math.min(...vs), top = Math.max(...vs), span = (top - lo) || 1;
    const x0 = pts[0][0], x1 = pts[pts.length - 1][0] || x0 + 1;
    const X = t => ((t - x0) / ((x1 - x0) || 1)) * (w - 4) + 2, Y = v => h - 3 - ((v - lo) / span) * (h - 6);
    const d = pts.map((p, i) => `${i ? "L" : "M"}${X(p[0]).toFixed(1)},${Y(+p[1]).toFixed(1)}`).join("");
    return `<svg class="cool-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" x2="${w}" y1="${Y(+hi).toFixed(1)}" y2="${Y(+hi).toFixed(1)}" class="cool-hi"/>
      <path d="${d}" class="cool-line"/></svg>`;
  }

  // גיל הנתונים בשניות – לפי שעון השרת (לא שעון הטלפון)
  function ageSec() {
    const us = (C.data && C.data.units) || [];
    const last = us.map(u => u.last_at).filter(Boolean).sort().pop();
    if (!last) return null;
    return Math.max(0, Math.round((new Date(C.data.now) - new Date(last)) / 1000));
  }
  // "חי" = קריאה מהבקרים ב-30 השניות האחרונות. אחרת – מחכים לחנות / עדכון רגיל כל דקה.
  function liveBadge() {
    const a = ageSec(), L = C.data.live;
    const asked = L && (new Date(C.data.now) - new Date(L.at)) < 40000;
    if (a != null && a <= 30) return `<span class="cool-live on"><i></i>${esc(T("חי"))}</span><span class="mut num">${esc(T("עודכן לפני"))} ${a} ${esc(T("שנ׳"))}</span>`;
    if (asked) return `<span class="cool-live wait"><i></i>${esc(T("מתחבר לחנות…"))}</span><span class="mut">${esc(T("עודכן"))} ${esc(T(ago(new Date(Date.now() - (a || 0) * 1000))))}</span>`;
    return `<span class="cool-live"><i></i>${esc(T("עדכון כל דקה"))}</span><span class="mut">${esc(T("עודכן"))} ${a == null ? esc(T("אין קריאה")) : esc(T(ago(new Date(Date.now() - a * 1000))))}</span>`;
  }
  const load = async () => { C.data = await rpc("cooling_view", {p_store: STORE.id}); return C.data; };

  /* ---------- כל החדרים ---------- */
  async function listView(quiet) {
    const v = $("#v");
    if (!C.data) v.innerHTML = `<h2>${esc(T("קירור"))}</h2><div class="empty">${esc(T("טוען…"))}</div>`;
    try { await load(); }
    catch (e) { if (!quiet) v.innerHTML = `<h2>${esc(T("קירור"))}</h2><p class="state bad">${esc(e.message)}</p>`; return; }
    if (!/^#cooling$/.test(location.hash)) return;
    if (quiet && C.edit) { const lb = $("#coolLive"); if (lb) lb.innerHTML = liveBadge(); return; }   // לא לדרוס עריכת שמות
    const us = C.data.units || [];
    if (!us.length) {
      v.innerHTML = `<h2>${esc(T("קירור"))}</h2><p class="mut">${esc(T("עוד לא הגיעו קריאות מהמחשב בחנות. החבילה \"קירור\" בסוכן צריכה להיות דלוקה."))}</p>`;
      return;
    }
    const st = us.map(stateOf);
    const nBad = st.filter(s => s.c === "bad").length, nWait = st.filter(s => s.c === "wait").length;
    const sum = nBad ? `<b class="cool-sum bad">${nBad} ${esc(T(nBad === 1 ? "חדר דורש טיפול" : "חדרים דורשים טיפול"))}</b>`
              : `<b class="cool-sum ok">${esc(T("כל החדרים תקינים"))}</b>`;
    const open = (C.data.alerts || []).filter(a => a.status !== "closed");
    v.innerHTML = `<div class="cool-head"><h2>${esc(T("קירור"))}</h2>
        ${C.data.manage ? `<button class="btn ghost" id="coolNames">${esc(T(C.edit ? "סיום" : "שמות החדרים"))}</button>` : ""}</div>
      <p class="cool-top">${sum}<span class="mut">${us.length} ${esc(T("חדרים"))}${nWait ? " · " + nWait + " " + esc(T("בהמתנה")) : ""}</span><span id="coolLive" class="cool-livebox">${liveBadge()}</span></p>
      ${C.edit ? `<p class="cool-note">${esc(T("כתבו לכל בקר את שם המקרר. נשמר מיד כשיוצאים מהתיבה."))}</p>` : ""}
      ${open.length && !C.edit ? `<div class="cool-alerts">${open.map(a => `<div class="cool-al ${a.level === "fail" ? "bad" : "wait"}"><b>${esc(a.detail)}</b><span class="mut num">${esc(hm(a.at))}</span></div>`).join("")}</div>` : ""}
      <div class="cool-grid${C.edit ? " editing" : ""}">${us.map((u, i) => card(u, st[i])).join("")}</div>
      <p class="mut cool-foot">${esc(T("הנתונים מהבקרים עצמם דרך המחשב בחנות: כל דקה לשמירה, וכל כמה שניות כשהמסך פתוח. קו מקווקו = הסף שלנו להתראת חם."))}</p>`;
    const nb = $("#coolNames");
    if (nb) nb.onclick = () => { C.edit = !C.edit; listView(); };
    if (C.edit) bindNames();
  }

  function bindNames() {
    document.querySelectorAll(".cool-rename").forEach(inp => {
      const save = async () => {
        const n = inp.value.trim(), u = +inp.dataset.unit, old = inp.dataset.old;
        if (!n || n === old) { inp.value = old; return; }
        const msg = inp.parentElement.querySelector(".cool-rn-msg");
        inp.disabled = true;
        try {
          await rpc("cooling_unit_rename", {p_store: STORE.id, p_unit: u, p_name: n});
          inp.dataset.old = n; msg.textContent = T("נשמר ✓"); msg.className = "cool-rn-msg ok";
          const x = (C.data.units || []).find(z => z.unit === u); if (x) x.name = n;
        } catch (e) { msg.textContent = e.message; msg.className = "cool-rn-msg bad"; inp.value = old; }
        inp.disabled = false;
      };
      inp.onchange = save;
      inp.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); inp.blur(); } };
    });
  }

  function card(u, s) {
    const L = u.last || {};
    const outs = Object.entries(OUT).filter(([b]) => L.outputs != null && (L.outputs >> b & 1));
    const door = L.inputs != null && (L.inputs >> 2 & 1);
    if (C.edit) return `<div class="cool-card cool-editing">
      <label class="cool-rn"><span class="mut num">${esc(T("בקר"))} ${u.unit} · ${esc(T(KIND[u.kind] || "—"))} · ${deg(L.t1)}</span>
        <input class="cool-rename" data-unit="${u.unit}" data-old="${esc(u.name)}" value="${esc(u.name)}" maxlength="40" placeholder="${esc(T("למשל: מקרר בשר טרי"))}">
        <span class="cool-rn-msg"></span></label></div>`;
    return `<a class="cool-card ${s.c}" href="#cooling:${u.unit}">
      <div class="cool-h"><b class="cool-name">${esc(u.name)}</b><span class="pill cool-st">${esc(T(s.t))}</span></div>
      <div class="cool-t num">${deg(L.t1)}</div>
      <div class="cool-meta num"><span>${esc(T("קביעה"))} ${deg(L.sp)}</span>${L.t2 != null ? `<span>${esc(T("מאייד"))} ${deg(L.t2)}</span>` : ""}<span>${esc(T("סף"))} ${deg(u.hi)}</span></div>
      ${spark(u.spark, u.hi)}
      <div class="cool-foot2"><span class="num mut">24${esc(T("ש׳"))}: ${deg(u.min24)} … ${deg(u.max24)}</span>
        <span class="cool-pills">${outs.map(([b, t]) => `<span class="pill${b === "1" ? " cool-dfp" : ""}">${esc(T(t))}</span>`).join("")}${door ? `<span class="pill cool-door">${esc(T("דלת"))}</span>` : ""}</span></div>
    </a>`;
  }

  /* ---------- חדר אחד ---------- */
  function oneTop(u) {
    const s = stateOf(u), L = u.last || {};
    const outs = Object.entries(OUT).filter(([b]) => L.outputs != null && (L.outputs >> b & 1)).map(([, t]) => t);
    const door = L.inputs != null && (L.inputs >> 2 & 1);
    return `<div class="cool-one ${s.c}">
        <div class="cool-h"><h2>${esc(u.name)}</h2><span class="pill cool-st">${esc(T(s.t))}</span></div>
        <p class="cool-top"><span class="cool-livebox">${liveBadge()}</span></p>
        <div class="cool-big num">${deg(L.t1)}</div>
        <div class="cool-pills">${outs.map(t => `<span class="pill">${esc(T(t))}</span>`).join("")}${door ? `<span class="pill cool-door">${esc(T("דלת"))}</span>` : ""}</div>
        <dl class="cool-dl num">
          <dt>${esc(T("נקודת קביעה"))}</dt><dd>${deg(L.sp)}</dd>
          <dt>${esc(T("מאייד"))}</dt><dd>${deg(L.t2)}</dd>
          <dt>${esc(T("הסף שלנו לחם"))}</dt><dd>${deg(u.hi)} · ${u.delay_min} ${esc(T("דק׳"))}</dd>
          <dt>${esc(T("ספים בבקר"))}</dt><dd>${deg(u.a1)} … ${deg(u.a4)}</dd>
          <dt>${esc(T("בקר מספר"))}</dt><dd>${u.unit}</dd>
        </dl>
      </div>`;
  }

  async function oneView(unit, quiet) {
    const v = $("#v");
    if (!C.data || quiet) { try { await load(); } catch (e) { if (!quiet) v.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; } }
    if (location.hash !== "#cooling:" + unit) return;
    const u = (C.data.units || []).find(x => String(x.unit) === String(unit));
    if (!u) { v.innerHTML = `<p class="mut">${esc(T("החדר לא נמצא"))}</p><a href="#cooling">${esc(T("חזרה"))}</a>`; return; }
    const top = $(".cool-one");
    if (quiet && top) { top.outerHTML = oneTop(u); return; }   // רק המספרים – בלי לגעת בגרף ובטפסים
    v.innerHTML = `<p><a href="#cooling" class="mut">→ ${esc(T("כל החדרים"))}</a></p>
      ${oneTop(u)}
      <div class="cool-range">${[[24, "24 שעות"], [168, "7 ימים"], [720, "30 יום"]].map(([h, t]) =>
        `<button data-h="${h}" class="${C.hours === h ? "on" : ""}">${esc(T(t))}</button>`).join("")}</div>
      <div id="coolChart" class="cool-chart"><div class="empty">${esc(T("טוען…"))}</div></div>
      ${C.data.manage ? settingsForm(u) : ""}
      ${C.data.owner ? controlBox(u) : ""}
      ${alertsOf(u)}`;
    v.querySelectorAll("[data-h]").forEach(b => b.onclick = () => { C.hours = +b.dataset.h; oneView(unit); });
    chart(u);
    bindSettings(u);
    bindControl(u);
  }

  async function chart(u) {
    const box = $("#coolChart"); if (!box) return;
    let pts;
    try { pts = await rpc("cooling_history", {p_store: STORE.id, p_unit: u.unit, p_hours: C.hours}); }
    catch (e) { box.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    if (!pts.length) { box.innerHTML = `<div class="empty">${esc(T("אין נתונים בטווח הזה"))}</div>`; return; }
    const w = 640, h = 220, pl = 36, pr = 6, pt = 8, pb = 22;
    const all = pts.flatMap(p => [p[1], p[2]]).filter(x => x != null).map(Number).concat([+u.hi]);
    let lo = Math.floor(Math.min(...all)), hi = Math.ceil(Math.max(...all)); if (hi - lo < 4) { lo -= 2; hi += 2; }
    const x0 = pts[0][0], x1 = pts[pts.length - 1][0];
    const X = t => pl + ((t - x0) / ((x1 - x0) || 1)) * (w - pl - pr), Y = v => pt + (1 - (v - lo) / (hi - lo)) * (h - pt - pb);
    const path = k => { let d = "", pen = false; for (const p of pts) { if (p[k] == null) { pen = false; continue; } d += (pen ? "L" : "M") + X(p[0]).toFixed(1) + "," + Y(+p[k]).toFixed(1); pen = true; } return d; };
    const defr = pts.filter(p => p[3] > 0).map(p => `<rect x="${(X(p[0]) - 1).toFixed(1)}" y="${pt}" width="3" height="${h - pt - pb}" class="cool-dfr"/>`).join("");
    const ticks = []; const step = Math.max(1, Math.round((hi - lo) / 5));
    for (let v = Math.ceil(lo); v <= hi; v += step) ticks.push(`<line x1="${pl}" x2="${w - pr}" y1="${Y(v)}" y2="${Y(v)}" class="cool-grid-l"/><text x="${pl - 4}" y="${Y(v) + 4}" class="cool-ax">${String(v).replace("-", "−")}</text>`);
    const tl = [0, .25, .5, .75, 1].map(f => { const t = x0 + f * (x1 - x0); const d = new Date(t * 1000);
      const lab = C.hours <= 48 ? d.toLocaleTimeString("he-IL", {hour: "2-digit", minute: "2-digit"}) : d.toLocaleDateString("he-IL", {day: "2-digit", month: "2-digit"});
      return `<text x="${X(t)}" y="${h - 6}" class="cool-ax" text-anchor="middle">${lab}</text>`; }).join("");
    box.innerHTML = `<svg viewBox="0 0 ${w} ${h}" class="cool-svg" role="img" aria-label="${esc(T("גרף טמפרטורה"))}">
      ${ticks.join("")}${defr}
      <line x1="${pl}" x2="${w - pr}" y1="${Y(+u.hi)}" y2="${Y(+u.hi)}" class="cool-hi"/>
      <path d="${path(2)}" class="cool-line2"/><path d="${path(1)}" class="cool-line"/>${tl}</svg>
      <p class="cool-legend mut"><span class="k1"></span>${esc(T("חדר"))} <span class="k2"></span>${esc(T("מאייד"))} <span class="k3"></span>${esc(T("סף חם"))} <span class="k4"></span>${esc(T("הפשרה"))}</p>`;
  }

  function settingsForm(u) {
    return `<details class="cool-box"><summary>${esc(T("הגדרות החדר"))}</summary>
      <div class="cool-form">
        <label>${esc(T("שם"))}<input id="cfName" maxlength="40" value="${esc(u.name)}"></label>
        <label>${esc(T("סוג"))}<select id="cfKind">${Object.entries(KIND).map(([k, t]) => `<option value="${k}"${u.kind === k ? " selected" : ""}>${esc(T(t))}</option>`).join("")}</select></label>
        <label>${esc(T("התראת חם מעל (°)"))}<input id="cfHi" type="number" step="0.5" inputmode="decimal" value="${u.hi_set ?? ""}" placeholder="${esc(String(u.hi))}"></label>
        <label>${esc(T("אחרי כמה דקות"))}<input id="cfDelay" type="number" min="0" max="240" value="${u.delay_min}"></label>
        <label>${esc(T("סדר"))}<input id="cfSort" type="number" value="${u.sort}"></label>
        <label class="cool-chk"><input id="cfActive" type="checkbox"${u.active ? " checked" : ""}> ${esc(T("במעקב (מתריע)"))}</label>
        ${C.data.owner ? `<label>${esc(T("שינוי נקודת קביעה מרחוק – מינימום"))}<input id="cfSpMin" type="number" step="0.5" value="${u.sp_min ?? ""}"></label>
        <label>${esc(T("מקסימום"))}<input id="cfSpMax" type="number" step="0.5" value="${u.sp_max ?? ""}"></label>` : ""}
        <button class="btn" id="cfSave">${esc(T("שמירה"))}</button><p class="err" id="cfErr"></p>
      </div></details>`;
  }
  function bindSettings(u) {
    const b = $("#cfSave"); if (!b) return;
    const num = id => { const el = $(id); if (!el) return undefined; const x = el.value.trim(); return x === "" ? null : Number(x); };
    b.onclick = async () => {
      b.disabled = true; $("#cfErr").textContent = "";
      try {
        const args = {p_store: STORE.id, p_unit: u.unit, p_name: $("#cfName").value, p_kind: $("#cfKind").value,
          p_hi: num("#cfHi"), p_delay: num("#cfDelay"), p_sort: num("#cfSort"), p_active: $("#cfActive").checked};
        if (C.data.owner) { args.p_sp_min = num("#cfSpMin"); args.p_sp_max = num("#cfSpMax"); }
        await rpc("cooling_unit_save", args);
        C.data = null; oneView(u.unit);
      } catch (e) { $("#cfErr").textContent = e.message; b.disabled = false; }
    };
  }

  function controlBox(u) {
    const tasks = (C.data.tasks || []).filter(k => k.unit === u.unit);
    const ST = {approved: "נשלח", delivered: "בחנות", reported: "לא בוצע – השליטה כבויה", done: "בוצע ואומת", failed: "נכשל", rejected: "נדחה"};
    return `<details class="cool-box"><summary>${esc(T("שליטה מרחוק"))}</summary>
      <p class="cool-note">${esc(T("בשלב הזה השליטה כבויה במחשב בחנות. בקשה תירשם, ותחזור תשובה \"מה היה נעשה\" – בלי לגעת בבקר. מדליקים אחרי הניסוי."))}</p>
      <div class="cool-ctl">
        <button data-act="defrost">${esc(T("הפשרה עכשיו"))}</button>
        <button data-act="setpoint">${esc(T("נקודת קביעה…"))}</button>
        <button data-act="on">${esc(T("הדלקה"))}</button>
        <button data-act="off" class="danger">${esc(T("כיבוי"))}</button>
      </div><p class="err" id="ccErr"></p>
      ${tasks.length ? `<div class="cool-tasks">${tasks.map(k => `<div class="row"><span>${esc(k.title)}</span><span class="mut num">${esc(hm(k.at))} · ${esc(T(ST[k.state] || k.state))}</span></div>`).join("")}</div>` : ""}
    </details>`;
  }
  function bindControl(u) {
    document.querySelectorAll(".cool-ctl [data-act]").forEach(b => b.onclick = async () => {
      const act = b.dataset.act; let val = null;
      if (act === "setpoint") {
        if (u.sp_min == null || u.sp_max == null) { $("#ccErr").textContent = T("קודם לקבוע בהגדרות החדר טווח מותר לנקודת קביעה."); return; }
        const s = prompt(`${T("נקודת קביעה חדשה")} (${u.sp_min}…${u.sp_max})`, (u.last || {}).sp ?? "");
        if (s == null || s.trim() === "") return; val = Number(s);
      }
      const what = {defrost: "להכניס להפשרה", on: "להדליק", off: "לכבות", setpoint: `לשנות נקודת קביעה ל-${val}°`}[act];
      if (!confirm(`${u.name}: ${what}?`)) return;
      try { await rpc("cooling_action_request", {p_store: STORE.id, p_unit: u.unit, p_action: act, p_value: val}); C.data = null; oneView(u.unit); }
      catch (e) { $("#ccErr").textContent = e.message; }
    });
  }

  function alertsOf(u) {
    const al = (C.data.alerts || []).filter(a => a.unit === u.unit);
    if (!al.length) return "";
    return `<h3>${esc(T("התראות – 7 ימים"))}</h3><div class="cool-alerts">${al.map(a =>
      `<div class="cool-al ${a.status === "closed" ? "" : a.level === "fail" ? "bad" : "wait"}"><b>${esc(a.detail)}</b><span class="mut num">${esc(hm(a.at))}${a.status === "closed" ? " · " + esc(T("נסגרה")) : ""}</span></div>`).join("")}</div>`;
  }

  /* ---------- "חי" ----------
     כל עוד המסך פתוח וגלוי: בקשה לסוכן (cooling_live) מיד וכל 60 שנ' → הסוכן קורא כל ~10 שנ' למשך 2 דק'.
     המסך מתרענן כל 5 שנ' כשהנתונים חיים, וכל 30 שנ' כשלא (למשל המחשב בחנות כבוי). */
  const onCooling = () => /^#cooling/.test(location.hash);
  const visible = () => document.visibilityState !== "hidden";
  function askLive() {
    if (!onCooling() || !visible()) return;
    C.liveAt = Date.now();
    rpc("cooling_live", {p_store: STORE.id}).catch(() => {});
  }
  function tick() {
    if (!onCooling()) { stop(); return; }
    if (!visible()) return;
    if (Date.now() - (C.liveAt || 0) > 60000) askLive();
    const a = C.data ? ageSec() : null, fresh = a != null && a <= 60;
    if (!fresh && Date.now() - (C.lastRefresh || 0) < 30000) return;
    const ae = document.activeElement;
    if (ae && /INPUT|SELECT|TEXTAREA/.test(ae.tagName) && !ae.classList.contains("cool-rename")) return;   // לא לדרוס עריכה
    C.lastRefresh = Date.now();
    const u = location.hash.split(":")[1];
    u ? oneView(u, true) : listView(true);
  }
  function stop() {
    clearInterval(C.timer); C.timer = null;
    document.removeEventListener("visibilitychange", C.onVis || (() => {}));
  }
  function view(arg) {
    stop();
    C.edit = false;
    C.lastRefresh = Date.now();
    C.onVis = () => { if (visible() && onCooling()) { askLive(); tick(); } };
    document.addEventListener("visibilitychange", C.onVis);
    C.timer = setInterval(tick, 5000);
    askLive();
    if (arg && /^\d+$/.test(arg)) return oneView(arg);
    return listView();
  }

  registerModule({key: "cooling", title: "קירור", desc: "חדרי קירור והקפאה מבקרי Evco – טמפרטורה, התראות והיסטוריה.", view});
})();
