/* שולחן עגול – עורך המדבקות (key: labels). שלב 1א (09/12): מכונות האריזה – צפייה ועריכה, בלי שליחה.
   עריכה כמו במצגת (אפי 09/12): נוגעים בפריט במדבקה → מסגרת עם ריבועים קטנים. גוררים ריבוע = גודל התיבה;
   גוררים את הפריט שנבחר (או לחיצה ארוכה על פריט אחר) = הזזה. סרגל לפריט: גופן −/+, מודגש, יישור, הזזה עדינה, הסתרה.
   המדבקה מתעדכנת מיד בהערכה (חיתוך מהתמונה), ואחרי רגע – התמונה האמיתית מהחנות + החסימות לכל המוצרים שעל הפורמט.
   שום דבר לא נשלח למכונה מכאן (labels_preview = רק תצוגה, 0350). משקלים ותגים – בשלבים הבאים. */
"use strict";
(() => {
  const T = s => (window.I18N && I18N.t ? I18N.t(s) : s);
  const S = {pk: null, machine: null, fmt: null, item: null, layout: null, before: null, after: null, afterKey: "",
             edits: {}, hist: [], sel: null, checks: null, checks0: null, busy: false, live: false, err: "", note: "",
             rot: null, zoom: 1, orig: false, angGuess: 0, seq: 0, timer: 0};
  const FIELDS = [["x", "מימין/שמאל", 0.1], ["y", "מלמטה", 0.1], ["w", "רוחב", 0.1], ["h", "גובה", 0.1], ["size", "גופן", 0.5],
                  ["align", "יישור", 1], ["lines", "שורות", 1]];
  const png = b64 => (b64 ? `data:image/png;base64,${b64}` : "");
  const num = v => `<span class="num">${esc(String(v))}</span>`;
  const r1 = v => Math.round(v * 10) / 10;
  const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

  function reportJson(r) {
    try { const b = r && r.body; return b && typeof b.text === "string" ? JSON.parse(b.text) : b && typeof b === "object" ? b : null; }
    catch (_) { return null; }
  }
  async function loadPk() {
    const {data, error} = await sb.from("agent_reports").select("kind,body,at").eq("store_id", STORE.id).like("kind", "report:packers_%");
    if (error) throw error;
    const pk = {};
    for (const r of data || []) {
      const m = /^report:packers_([0-9A-Za-z-]+)$/.exec(r.kind), j = m && reportJson(r);
      if (j && j.machine) (pk[m[1]] = pk[m[1]] || {items: []}).meta = Object.assign(j, {sent: r.at});
    }
    for (const r of data || []) {
      const m = /^report:packers_([0-9A-Za-z-]+)_(\d+)$/.exec(r.kind), j = m && pk[m[1]] && reportJson(r);
      if (Array.isArray(j)) pk[m[1]].items.push(...j);
    }
    return pk;
  }
  async function waitTask(tid, secs) {
    if (window.saTaskWait) {
      const r = await window.saTaskWait(tid, {secs});
      return r && ["done", "reported", "failed", "rejected"].includes(r.state) ? r : {state: "waiting", result: {}};
    }
    for (let i = 0; i < secs / 2; i++) {
      const {data} = await sb.from("agent_tasks").select("state,result").eq("id", tid).maybeSingle();
      if (data && ["done", "reported", "failed", "rejected"].includes(data.state)) return data;
      await new Promise(ok => setTimeout(ok, 2000));
    }
    return {state: "waiting", result: {}};
  }
  async function preview(edits) {
    const payload = {machine: S.machine, item: +S.item};
    if (edits && Object.keys(edits).length) payload.format_edits = edits;
    const {data, error} = await sb.rpc("labels_preview", {p_store: STORE.id, p_payload: payload});
    if (error) throw new Error(error.message);
    const r = await waitTask(data.id, 90);
    if (r.state === "waiting") throw new Error(T("המחשב בחנות לא ענה – לנסות שוב בעוד רגע"));
    const res = r.result || {};
    if (r.state === "failed" || res.error) throw new Error(res.error || T("החנות לא הצליחה להכין תצוגה"));
    return res;
  }

  /* ---------- בחירה ---------- */
  const machines = () => Object.keys(S.pk || {}).sort();
  const formats = () => (((S.pk[S.machine] || {}).meta || {}).formats || []).filter(f => +f.items > 0).sort((a, b) => a.no - b.no);
  const itemsOf = no => ((S.pk[S.machine] || {}).items || []).filter(i => +i.f === +no).sort((a, b) => a.i - b.i);
  const itemName = i => ((i.n || []).join(" ") || (i.t || []).join(" ") || `${T("פריט")} ${i.i}`);

  /* ---------- גאומטריה: x,y = הפינה השמאלית-תחתונה, y מתחתית המדבקה; זווית 270 = הטקסט נקרא מלמטה למעלה
     (כמו core/aw_label.region_px). "תיבה" = המלבן שהפריט תופס בתמונה, במ"מ מלמעלה-משמאל. ---------- */
  const LBL = () => (S.layout && S.layout.label_mm) || [80, 100];
  const orig = code => ((S.layout || {}).items || []).find(i => String(i.code) === String(code));
  const eff = it => Object.assign({}, it, S.edits[it.code] || {});
  const ang = it => (it.angle != null ? (+it.angle % 360) : S.angGuess);
  const fixedSize = it => !(+it.w > 0 && +it.h > 0);          // ברקוד/תמונה – רק הזזה
  function boxOf(it) {
    const H = LBL()[1], w = +it.w || 30, h = +it.h || 6, x = +it.x, y = +it.y;
    switch (ang(it)) {
      case 90: return {l: x, t: H - y, w: h, h: w};
      case 270: return {l: x - h, t: H - y - w, w: h, h: w};
      case 180: return {l: x - w, t: H - y, w, h};
      default: return {l: x, t: H - y - h, w, h};
    }
  }
  function fromBox(b, it) {
    const H = LBL()[1]; let o;
    switch (ang(it)) {
      case 90: o = {x: b.l, y: H - b.t, w: b.h, h: b.w}; break;
      case 270: o = {x: b.l + b.w, y: H - b.t - b.h, w: b.h, h: b.w}; break;
      case 180: o = {x: b.l + b.w, y: H - b.t, w: b.w, h: b.h}; break;
      default: o = {x: b.l, y: H - b.t - b.h, w: b.w, h: b.h};
    }
    for (const k in o) o[k] = r1(o[k]);
    if (fixedSize(it)) { delete o.w; delete o.h; }
    return o;
  }
  function guessAngle() {                                      // סוכן לפני 1.1.88 לא שולח זווית
    const [W, H] = LBL(), its = ((S.layout || {}).items || []).filter(i => +i.w > 0 && +i.h > 0);
    if (!its.length || its.some(i => i.angle != null)) return 0;
    const fits = (it, a) => { S.angGuess = a; const b = boxOf(it); return b.l >= -1 && b.t >= -1 && b.l + b.w <= W + 1 && b.t + b.h <= H + 1; };
    const r = its.some(i => !fits(i, 0)) && its.every(i => fits(i, 270)) ? 270 : 0;
    S.angGuess = 0; return r;
  }
  function viewRot() {                                          // מסובבים את התצוגה כך שהשם נקרא ישר
    if (S.rot != null) return S.rot;
    const its = (S.layout || {}).items || [];
    const main = its.find(i => [1, 3, 2].includes(+i.code)) || its[0];
    const a = main ? ang(main) : 0;
    return a === 270 ? 90 : a === 90 ? 270 : 0;
  }

  /* ---------- עריכות ---------- */
  function cleanEdits() {
    const out = {};
    for (const [code, e] of Object.entries(S.edits)) {
      const it = orig(code); if (!it) continue;
      const d = {};
      for (const [k, v] of Object.entries(e)) {
        if (k === "print") { if (v === 0) d.remove = 1; continue; }
        if (k === "bold") { if (!!v !== !!it.bold) d.bold = v ? 1 : 0; continue; }
        if (v !== "" && v != null && Math.abs(+v - +it[k]) > 0.05) d[k] = +v;
      }
      if (d.remove) { out[code] = {remove: 1}; continue; }
      if (Object.keys(d).length) out[code] = d;
    }
    return out;
  }
  function change(code, patch) {
    S.hist.push(JSON.stringify(S.edits));
    if (S.hist.length > 60) S.hist.shift();
    S.edits[code] = Object.assign({}, S.edits[code] || {}, patch);
    afterChange();
  }
  function afterChange() {
    const key = JSON.stringify(cleanEdits());
    if (key !== S.afterKey) S.after = null;
    drawStage(); drawTool(); drawRest();
    clearTimeout(S.timer);
    S.timer = setTimeout(livePreview, 1200);
  }
  async function livePreview() {
    const ed = cleanEdits(), key = JSON.stringify(ed), seq = ++S.seq;
    if (!Object.keys(ed).length) { S.after = null; S.afterKey = ""; S.checks = S.checks0; S.live = false; drawStage(); drawRest(); return; }
    if (key === S.afterKey && S.after) return;
    S.live = true; S.err = ""; drawRest();
    try {
      const r = await preview(ed);
      if (seq !== S.seq) return;
      S.after = r.after_png_b64 || null; S.afterKey = key; S.checks = r.label_check || "old";
    } catch (e) { if (seq === S.seq) S.err = e.message || String(e); }
    if (seq !== S.seq) return;
    S.live = false; drawStage(); drawRest();
  }

  function reset() {
    S.layout = S.before = S.after = S.checks = S.checks0 = null; S.edits = {}; S.hist = []; S.sel = null;
    S.err = S.note = ""; S.afterKey = ""; S.rot = null; S.seq++; clearTimeout(S.timer);
  }
  async function open() {
    if (!S.machine || !S.fmt || !S.item) return draw();
    reset(); S.busy = true; draw();
    try {
      const r = await preview(null);
      S.before = r.before_png_b64 || r.preview_png_b64 || null;
      S.layout = r.layout || null;
      S.note = r.note || "";
      S.angGuess = guessAngle();
      const first = S.layout && (S.layout.items || [])[0];
      if (first) {                                              // הבדיקות לפורמט כמו שהוא (מודפס = 1 – בלי שינוי)
        const c = await preview({[first.code]: {print: 1}}).catch(() => null);
        S.checks0 = S.checks = c && c.label_check ? c.label_check : c ? "old" : null;
      }
    } catch (e) { S.err = e.message || String(e); }
    S.busy = false; draw();
  }

  /* ---------- ציור ---------- */
  const blockedCodes = () => {
    const out = new Set();
    if (Array.isArray(S.checks)) for (const c of S.checks) if (c.level === "block") for (const m of String(c.where || "").matchAll(/פריט (\d+)/g)) out.add(m[1]);
    return out;
  };
  function checksHtml() {
    if (S.checks === "old") return `<p class="mut">${esc(T("המחשב בחנות עוד בגרסה בלי בדיקות (לפני 1.1.87)"))}</p>`;
    if (!Array.isArray(S.checks)) return "";
    if (!S.checks.length) return `<div class="lb-ok">✓ ${esc(T("אין בעיות במדבקה"))}</div>`;
    const b = S.checks.filter(x => x.level === "block"), w = S.checks.filter(x => x.level !== "block");
    return `<div class="lb-checks">
      ${b.length ? `<div class="lb-stop">${esc(T("לא יישלח למכונה"))} – ${b.length === 1 ? esc(T("חסימה אחת")) : num(b.length) + " " + esc(T("חסימות"))}</div>` : `<div class="lb-ok">✓ ${esc(T("אין חסימות"))}</div>`}
      <ul>${b.concat(w).map(x => `<li class="${x.level === "block" ? "blk" : "wrn"}"><b>${esc(x.level === "block" ? T("חסום") : T("אזהרה"))}</b>
        <span>${esc(x.where || "")}: ${esc(x.msg || "")}</span><span class="mut">${esc(x.fix || "")}</span></li>`).join("")}</ul></div>`;
  }

  function draw() {
    const v = $("#v"); if (!v) return;
    const ms = machines(), fs = S.machine ? formats() : [], its = S.fmt ? itemsOf(S.fmt) : [];
    v.innerHTML = `<div class="lb"><h2>${esc(T("עיצוב מדבקות ותגים"))}</h2>
      <div class="lb-tabs" role="tablist"><span class="on">${esc(T("מכונות אריזה"))}</span><span class="soon">${esc(T("משקלים – בקרוב"))}</span><span class="soon">${esc(T("תגים – בקרוב"))}</span></div>
      ${!ms.length ? `<p class="mut">${esc(T("אין עדיין נתונים ממכונות האריזה בחנות."))}</p>` : `
      <div class="lb-pick">
        <label>${esc(T("מכונה"))}<select id="lbM"><option value="">—</option>${ms.map(m => `<option value="${esc(m)}"${m === S.machine ? " selected" : ""}>${esc(((S.pk[m].meta || {}).label) || m)}</option>`).join("")}</select></label>
        <label>${esc(T("פורמט"))}<select id="lbF" ${S.machine ? "" : "disabled"}><option value="">—</option>${fs.map(f => `<option value="${f.no}"${+f.no === +S.fmt ? " selected" : ""}>${f.no}${f.name ? " · " + esc(f.name) : ""} (${f.items} ${esc(T("פריטים"))})</option>`).join("")}</select></label>
        <label>${esc(T("פריט לדוגמה"))}<select id="lbI" ${S.fmt ? "" : "disabled"}><option value="">—</option>${its.map(i => `<option value="${i.i}"${+i.i === +S.item ? " selected" : ""}>${i.i} · ${esc(itemName(i))}</option>`).join("")}</select></label>
      </div>`}
      ${S.busy ? `<p class="lb-busy">${esc(T("מבקש מהמחשב בחנות…"))}</p>` : ""}
      ${S.layout && S.before ? `
        <p class="lb-hint">${esc(T("נוגעים בפריט כדי לבחור. גוררים את הריבועים הקטנים כדי לשנות גודל, וגוררים את הפריט כדי להזיז (על פריט אחר – לחיצה ארוכה ואז גרירה). שום דבר לא נשלח למכונה מכאן."))}</p>
        <div class="lb-viewbar">
          <button type="button" class="btn ghost sm" id="lbUndo">↶ ${esc(T("בטל"))}</button>
          <button type="button" class="btn ghost sm" id="lbReset">${esc(T("התחל מחדש"))}</button>
          <button type="button" class="btn ghost sm" id="lbOrig">${esc(T("החזק לראות את המקור"))}</button>
          <button type="button" class="btn ghost sm" id="lbRot" aria-label="${esc(T("סובב תצוגה"))}">⟳ ${esc(T("סובב"))}</button>
          <button type="button" class="btn ghost sm" id="lbZoom">${S.zoom > 1 ? "− " + esc(T("הקטן")) : "+ " + esc(T("הגדל"))}</button>
        </div>
        <div class="lb-stagebox" id="lbStageBox"></div>
        <div id="lbTool"></div>
        <div id="lbRest"></div>
        <details class="lb-nums"><summary>${esc(T("כל הפריטים במספרים (מ\"מ)"))}</summary><div id="lbTable"></div></details>
        ${S.note ? `<details class="lb-note"><summary>${esc(T("הערות לתצוגה"))}</summary><p class="mut">${esc(S.note)}</p></details>` : ""}
        <p class="mut lb-hint">${esc(T("שליחה למכונה – בשלב הבא, דרך החבר ובאישור הבעלים."))}</p>` : `<div id="lbRest"></div>`}</div>`;
    bindTop();
    drawStage(); drawTool(); drawRest();
  }
  function drawRest() {
    const el = $("#lbRest"); if (!el) return;
    const n = Object.keys(cleanEdits()).length;
    el.innerHTML = `${S.err ? `<p class="lb-err">${esc(S.err)}</p>` : ""}
      ${n ? `<p class="lb-status">${S.live ? esc(T("מעדכן מהחנות את התמונה והבדיקות…")) : S.after ? `✓ ${esc(T("התמונה והבדיקות – מהחנות"))}` : esc(T("הערכה – התמונה מהחנות בעוד רגע"))} · ${num(n)} ${esc(T(n === 1 ? "פריט שונה" : "פריטים שונו"))}</p>` : ""}
      ${!n || (S.after && JSON.stringify(cleanEdits()) === S.afterKey) ? checksHtml() : `<p class="mut">${esc(T("הבדיקות לכל המוצרים – יופיעו כשהתמונה מהחנות תגיע"))}</p>`}`;
    drawTable();
  }

  /* הבמה: "נייר" בגודל המדבקה (פיקסלים), מסובב בתוך מסגרת התצוגה */
  let K = 4, PW = 0, PH = 0, ROT = 0;
  function toPaper(ev) {                                       // נקודת מסך → מ"מ על המדבקה
    const st = $("#lbStage").getBoundingClientRect(), sx = ev.clientX - st.left, sy = ev.clientY - st.top;
    let px, py;
    if (ROT === 90) { px = sy; py = PH - sx; } else if (ROT === 270) { px = PW - sy; py = sx; } else { px = sx; py = sy; }
    return [px / K, py / K];
  }
  function viewDelta(dx, dy) {                                  // חץ על המסך → הזזה על המדבקה
    if (ROT === 90) return [dy, -dx];
    if (ROT === 270) return [-dy, dx];
    return [dx, dy];
  }
  function drawStage() {
    const box = $("#lbStageBox"); if (!box || !S.layout) return;
    const [W, H] = LBL(); ROT = viewRot();
    const avail = Math.max(240, box.clientWidth || 320) * S.zoom;
    const vw = ROT ? H : W;
    K = avail / vw; PW = W * K; PH = H * K;
    const SW = ROT ? PH : PW, SH = ROT ? PW : PH;
    const tf = ROT === 90 ? `translate(${PH}px,0) rotate(90deg)` : ROT === 270 ? `translate(0,${PW}px) rotate(-90deg)` : "none";
    const key = JSON.stringify(cleanEdits()), real = S.after && key === S.afterKey && !S.orig;
    const base = S.orig ? S.before : real ? S.after : S.before;
    const blk = blockedCodes();
    const its = (S.layout.items || []);
    const px = b => `left:${b.l * K}px;top:${b.t * K}px;width:${b.w * K}px;height:${b.h * K}px`;
    let holes = "", ghosts = "", boxes = "";
    for (const it0 of its) {
      const it = eff(it0), e = S.edits[it0.code] || {}, b0 = boxOf(it0), b = boxOf(it);
      const moved = Math.abs(b.l - b0.l) + Math.abs(b.t - b0.t) + Math.abs(b.w - b0.w) + Math.abs(b.h - b0.h) > 0.05;
      const restyled = (e.size != null && +e.size !== +it0.size) || (e.bold != null && !!e.bold !== !!it0.bold) || (e.align != null && +e.align !== +it0.align);
      const hidden = e.print === 0;
      if (!real && !S.orig && (moved || restyled || hidden)) {
        holes += `<div class="lb-hole" style="${px(b0)}"></div>`;
        if (!hidden) {
          const sc = +it0.size > 0 && +it.size > 0 ? (+it.size / +it0.size) : 1;
          ghosts += `<div class="lb-ghost" style="${px(b)}"><div style="width:${b0.w * K}px;height:${b0.h * K}px;transform:scale(${sc});
            background-image:url(${png(S.before)});background-size:${PW}px ${PH}px;background-position:${-b0.l * K}px ${-b0.t * K}px"></div></div>`;
        }
      }
      if (S.orig) continue;
      const sel = String(S.sel) === String(it0.code);
      boxes += `<div class="lb-box${sel ? " sel" : ""}${hidden ? " off" : ""}${blk.has(String(it0.code)) ? " blk" : ""}" data-code="${it0.code}" style="${px(b)}">
        ${sel && !fixedSize(it0) && !hidden ? HANDLES.map(h => `<i class="lb-h" data-h="${h}"></i>`).join("") : ""}</div>`;
    }
    box.innerHTML = `<div class="lb-stagewrap${S.zoom > 1 ? " zoom" : ""}"><div class="lb-stage" id="lbStage" style="width:${SW}px;height:${SH}px">
      <div class="lb-paper" id="lbPaper" style="width:${PW}px;height:${PH}px;transform:${tf}">
        <img src="${png(base)}" alt="${esc(T("המדבקה"))}" draggable="false">${holes}${ghosts}${boxes}</div></div></div>`;
    bindStage();
  }

  function drawTool() {
    const el = $("#lbTool"); if (!el) return;
    const it0 = S.sel != null ? orig(S.sel) : null;
    if (!it0) { el.innerHTML = `<p class="mut lb-tip">${esc(T("בחרו פריט במדבקה כדי לערוך אותו."))}</p>`; return; }
    const it = eff(it0), e = S.edits[it0.code] || {}, hidden = e.print === 0, text = +it0.size > 0;
    const al = +it.align === 4 ? 3 : +it.align;
    el.innerHTML = `<div class="lb-tool" role="toolbar" aria-label="${esc(T("עריכת הפריט"))}">
      <div class="lb-tool-h"><b>${esc(it0.what || T("פריט") + " " + it0.code)}</b> <span class="mut">${num(it0.code)}</span>
        <button type="button" class="lb-x" id="lbDesel" aria-label="${esc(T("סגור"))}">✕</button></div>
      ${hidden ? `<button type="button" class="btn amber" data-a="show">${esc(T("החזר למדבקה"))}</button>` : `
      <div class="lb-tool-row">
        ${text ? `<span class="lb-grp"><button type="button" class="lb-tb" data-a="fs-" aria-label="${esc(T("גופן קטן יותר"))}">A−</button>
          <span class="lb-val">${num(it.size)}</span>
          <button type="button" class="lb-tb" data-a="fs+" aria-label="${esc(T("גופן גדול יותר"))}">A+</button></span>
        <button type="button" class="lb-tb${it.bold ? " on" : ""}" data-a="bold" aria-pressed="${!!it.bold}"><b>B</b> ${esc(T("מודגש"))}</button>
        <span class="lb-grp" role="group" aria-label="${esc(T("יישור"))}">
          ${[[3, "ימין"], [2, "מרכז"], [1, "שמאל"]].map(([a, n]) => `<button type="button" class="lb-tb${al === a ? " on" : ""}" data-a="al${a}">${esc(T(n))}</button>`).join("")}</span>` : ""}
      </div>
      <div class="lb-tool-row">
        <span class="lb-grp" role="group" aria-label="${esc(T("הזזה עדינה"))}">
          <button type="button" class="lb-tb" data-a="mv-r" aria-label="${esc(T("ימינה"))}">→</button>
          <button type="button" class="lb-tb" data-a="mv-u" aria-label="${esc(T("למעלה"))}">↑</button>
          <button type="button" class="lb-tb" data-a="mv-d" aria-label="${esc(T("למטה"))}">↓</button>
          <button type="button" class="lb-tb" data-a="mv-l" aria-label="${esc(T("שמאלה"))}">←</button></span>
        <button type="button" class="lb-tb" data-a="undo1">${esc(T("החזר כמו שהיה"))}</button>
        <button type="button" class="lb-tb bad" data-a="hide">${esc(T("הסתר מהמדבקה"))}</button>
      </div>`}</div>`;
    $("#lbDesel").onclick = () => { S.sel = null; drawStage(); drawTool(); };
    el.querySelectorAll("[data-a]").forEach(b => b.onclick = () => toolAct(b.dataset.a));
  }
  function toolAct(a) {
    const it0 = orig(S.sel); if (!it0) return;
    const it = eff(it0), code = it0.code;
    if (a === "show") return change(code, {print: 1});
    if (a === "hide") return change(code, {print: 0});
    if (a === "bold") return change(code, {bold: it.bold ? 0 : 1});
    if (a === "fs-" || a === "fs+") {
      const s = Math.max(5, Math.min(72, Math.round(+it.size) + (a === "fs+" ? 1 : -1)));
      return change(code, {size: s});
    }
    if (/^al\d$/.test(a)) return change(code, {align: +a.slice(2)});
    if (a === "undo1") { S.hist.push(JSON.stringify(S.edits)); delete S.edits[code]; return afterChange(); }
    if (a.startsWith("mv-")) {
      const st = 0.5, [dx, dy] = viewDelta(...({r: [st, 0], l: [-st, 0], u: [0, -st], d: [0, st]})[a.slice(3)]);
      const b = boxOf(it), [W, H] = LBL();
      b.l = Math.max(0, Math.min(W - b.w, b.l + dx)); b.t = Math.max(0, Math.min(H - b.h, b.t + dy));
      return change(code, fromBox(b, it));
    }
  }

  function drawTable() {
    const el = $("#lbTable"); if (!el || !S.layout) return;
    el.innerHTML = `<div class="lb-tablewrap"><table class="lb-table"><thead><tr><th>${esc(T("קוד"))}</th><th>${esc(T("מה"))}</th>${FIELDS.map(f => `<th>${esc(T(f[1]))}</th>`).join("")}</tr></thead>
      <tbody>${(S.layout.items || []).map(it0 => {
        const it = eff(it0), e = S.edits[it0.code] || {};
        return `<tr data-code="${it0.code}" class="${e.print === 0 ? "off" : ""}${String(S.sel) === String(it0.code) ? " sel" : ""}"><td>${num(it0.code)}</td><td class="lb-what">${esc(it0.what || "")}</td>
          ${FIELDS.map(([k, , st]) => `<td><input class="lb-in${e[k] != null && Math.abs(+e[k] - +it0[k]) > 0.05 ? " ch" : ""}" data-k="${k}" type="number" inputmode="decimal" step="${st}" value="${esc(String(it[k]))}" aria-label="${esc(T(FIELDS.find(f => f[0] === k)[1]))} ${it0.code}"></td>`).join("")}</tr>`;
      }).join("")}</tbody></table></div>`;
    el.querySelectorAll("tr[data-code]").forEach(tr => {
      tr.querySelector(".lb-what").onclick = () => { S.sel = tr.dataset.code; drawStage(); drawTool(); drawTable(); $("#lbStageBox").scrollIntoView({block: "nearest", behavior: "smooth"}); };
      tr.querySelectorAll("input").forEach(inp => inp.onchange = () => { if (inp.value !== "") change(tr.dataset.code, {[inp.dataset.k]: +inp.value}); });
    });
  }

  /* ---------- מגע ועכבר ---------- */
  let D = null;                                                 // גרירה פעילה
  function bindStage() {
    const paper = $("#lbPaper"); if (!paper) return;
    paper.onpointerdown = ev => {
      if (ev.button > 0) return;
      const h = ev.target.closest(".lb-h"), bx = ev.target.closest(".lb-box");
      const [mx, my] = toPaper(ev);
      if (h && bx) return startDrag(ev, bx.dataset.code, "resize", h.dataset.h, mx, my);
      if (bx && String(bx.dataset.code) === String(S.sel)) return startDrag(ev, bx.dataset.code, "move", null, mx, my);
      // פריט אחר / רקע: נגיעה = בחירה; לחיצה ארוכה = בחירה + גרירה
      const p0 = {x: ev.clientX, y: ev.clientY, id: ev.pointerId, mx, my, t: Date.now()};
      D = {pending: true, p0, code: bx ? bx.dataset.code : null, timer: bx ? setTimeout(() => {
        if (!D || !D.pending) return;
        S.sel = D.code; drawStage(); drawTool(); drawTable();
        if (navigator.vibrate) try { navigator.vibrate(15); } catch (_) {}
        startDrag(null, D.code, "move", null, p0.mx, p0.my, p0.id);
      }, 380) : 0};
    };
  }
  function startDrag(ev, code, kind, handle, mx, my, pid) {
    if (D && D.timer) clearTimeout(D.timer);
    const it = eff(orig(code));
    D = {code, kind, handle, mx, my, b0: boxOf(it), it, id: ev ? ev.pointerId : pid, moved: false};
    if (ev) { ev.preventDefault(); try { $("#lbPaper").setPointerCapture(ev.pointerId); } catch (_) {} }
  }
  function onMove(ev) {
    if (!D) return;
    if (D.pending) {
      if (Math.hypot(ev.clientX - D.p0.x, ev.clientY - D.p0.y) > 8) { clearTimeout(D.timer); D = null; }   // זו גלילה
      return;
    }
    if (ev.pointerId !== D.id) return;
    const [mx, my] = toPaper(ev), [W, H] = LBL();
    let dx = mx - D.mx, dy = my - D.my;
    if (!D.moved && Math.hypot(dx, dy) * K < 3) return;
    D.moved = true;
    const b = Object.assign({}, D.b0), MIN = 1.5;
    if (D.kind === "move") {
      b.l = Math.max(0, Math.min(W - b.w, b.l + dx)); b.t = Math.max(0, Math.min(H - b.h, b.t + dy));
    } else {
      const h = D.handle;
      if (h.includes("w")) { const l = Math.max(0, Math.min(b.l + b.w - MIN, b.l + dx)); b.w += b.l - l; b.l = l; }
      if (h.includes("e")) b.w = Math.max(MIN, Math.min(W - b.l, b.w + dx));
      if (h.includes("n")) { const t = Math.max(0, Math.min(b.t + b.h - MIN, b.t + dy)); b.h += b.t - t; b.t = t; }
      if (h.includes("s")) b.h = Math.max(MIN, Math.min(H - b.t, b.h + dy));
    }
    D.b = b;
    const el = document.querySelector(`.lb-box[data-code="${CSS.escape(String(D.code))}"]`);
    if (el) Object.assign(el.style, {left: b.l * K + "px", top: b.t * K + "px", width: b.w * K + "px", height: b.h * K + "px"});
    ev.preventDefault();
  }
  function onUp(ev) {
    if (!D) return;
    if (D.pending) {                                            // נגיעה קצרה = בחירה (שוב על אותה נקודה – הפריט שמתחת)
      clearTimeout(D.timer);
      const code = D.code; D = null;
      if (code == null) { if (S.sel != null) { S.sel = null; drawStage(); drawTool(); drawTable(); } return; }
      S.sel = code; drawStage(); drawTool(); drawTable(); return;
    }
    if (ev && ev.pointerId !== D.id) return;
    const d = D; D = null;
    if (d.moved && d.b) change(d.code, fromBox(d.b, d.it));
  }
  document.addEventListener("pointermove", onMove, {passive: false});
  document.addEventListener("pointerup", onUp);
  document.addEventListener("pointercancel", ev => { if (D && D.pending) { clearTimeout(D.timer); D = null; } else if (D && ev.pointerId === D.id) onUp(ev); });
  document.addEventListener("touchmove", ev => { if (D && !D.pending) ev.preventDefault(); }, {passive: false});   // בזמן גרירה – בלי גלילה

  function bindTop() {
    const m = $("#lbM"), f = $("#lbF"), i = $("#lbI");
    if (m) m.onchange = () => { S.machine = m.value || null; S.fmt = S.item = null; reset(); draw(); };
    if (f) f.onchange = () => { S.fmt = f.value || null; const its = S.fmt ? itemsOf(S.fmt) : []; S.item = its.length ? its[0].i : null; open(); };
    if (i) i.onchange = () => { S.item = i.value || null; open(); };
    const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
    on("#lbUndo", () => { if (!S.hist.length) return; S.edits = JSON.parse(S.hist.pop()); afterChange(); });
    on("#lbReset", () => { if (!Object.keys(S.edits).length) return; S.hist.push(JSON.stringify(S.edits)); S.edits = {}; afterChange(); });
    on("#lbRot", () => { S.rot = (viewRot() + 90) % 360; drawStage(); });
    on("#lbZoom", () => { S.zoom = S.zoom > 1 ? 1 : 2; draw(); });
    const o = $("#lbOrig");
    if (o) {
      const set = v => { if (S.orig !== v) { S.orig = v; drawStage(); } };
      o.onpointerdown = () => set(true);
      ["pointerup", "pointerleave", "pointercancel"].forEach(t => o.addEventListener(t, () => set(false)));
    }
  }

  let rz = 0;
  window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if ($("#lbStageBox")) drawStage(); }, 200); });

  async function view() {
    $("#v").innerHTML = `<h2>${esc(T("עיצוב מדבקות ותגים"))}</h2><p class="mut">${esc(T("טוען…"))}</p>`;
    try { S.pk = await loadPk(); } catch (e) { S.pk = {}; S.err = e.message || String(e); }
    if (!S.machine && machines().length) S.machine = machines().includes("012") ? "012" : machines()[0];
    draw();
  }
  registerModule({key: "labels", title: "עיצוב מדבקות ותגים", desc: "מדבקות מכונות האריזה – עריכה בנגיעה ובגרירה, עם בדיקה לכל המוצרים שעל הפורמט.", view});
})();
