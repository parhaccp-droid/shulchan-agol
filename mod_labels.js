/* שולחן עגול – עורך המדבקות (key: labels). שלב 1א (09/12): מכונות האריזה – צפייה ועריכה, בלי שליחה.
   בוחרים מכונה → פורמט → פריט לדוגמה. החנות מחזירה את המדבקה כמו שתודפס ואת רשימת הפריטים בפורמט (מיקום במ"מ).
   משנים מיקום / גודל / יישור / שורות / הדגשה / הדפסה → "הצג אחרי השינוי" → לפני/אחרי + החסימות (1.1.87, core/label_check)
   לכל המוצרים שעל הפורמט. שום דבר לא נשלח למכונה מכאן (labels_preview = רק תצוגה, 0350).
   משקלים ותגים – בשלבים הבאים. */
"use strict";
(() => {
  const T = s => (window.I18N && I18N.t ? I18N.t(s) : s);
  const S = {pk: null, machine: null, fmt: null, item: null, layout: null, before: null, after: null, edits: {}, checks: null,
             busy: false, err: "", note: ""};
  const FIELDS = [["x", "מימין/שמאל", 0, 120, 0.1], ["y", "מלמטה", 0, 200, 0.1], ["w", "רוחב", 0, 120, 0.1], ["h", "גובה", 0, 200, 0.1],
                  ["size", "גופן", 5, 72, 0.5], ["align", "יישור", 1, 4, 1], ["lines", "שורות", 0, 9, 1]];
  const ALIGN = {1: "שמאל", 2: "מרכז", 3: "ימין", 4: "ימין"};
  const png = b64 => (b64 ? `data:image/png;base64,${b64}` : "");
  const num = v => `<span class="num">${esc(String(v))}</span>`;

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

  function reset() { S.layout = S.before = S.after = S.checks = null; S.edits = {}; S.err = S.note = ""; }

  async function open() {
    if (!S.machine || !S.fmt || !S.item) return draw();
    reset(); S.busy = true; draw();
    try {
      const r = await preview(null);
      S.before = r.before_png_b64 || r.preview_png_b64 || null;
      S.layout = r.layout || null;
      S.note = r.note || "";
      // הבדיקות לפורמט כמו שהוא: "הדפסה = 1" בפריט מודפס = בלי שינוי בקובץ; החנות מריצה את החסימות לכל המוצרים
      const first = S.layout && (S.layout.items || [])[0];
      if (first) {
        const c = await preview({[first.code]: {print: 1}}).catch(() => null);
        S.checks = c && c.label_check ? c.label_check : c ? "old" : null;
      }
    } catch (e) { S.err = e.message || String(e); }
    S.busy = false; draw();
  }
  async function showAfter() {
    const ed = cleanEdits();
    if (!Object.keys(ed).length) { S.after = null; S.err = T("לא שונה כלום"); return draw(); }
    S.busy = true; S.err = ""; draw();
    try {
      const r = await preview(ed);
      S.after = r.after_png_b64 || null;
      S.checks = r.label_check || "old";
    } catch (e) { S.err = e.message || String(e); }
    S.busy = false; draw();
  }
  function cleanEdits() {
    const out = {};
    const by = Object.fromEntries(((S.layout || {}).items || []).map(i => [i.code, i]));
    for (const [code, e] of Object.entries(S.edits)) {
      const it = by[code]; if (!it) continue;
      const d = {};
      for (const [k, v] of Object.entries(e)) {
        if (k === "print") { if (v === 0) d.remove = 1; continue; }
        if (k === "bold") { if (!!v !== !!it.bold) d.bold = v ? 1 : 0; continue; }
        if (v !== "" && v != null && +v !== +it[k]) d[k] = +v;
      }
      if (Object.keys(d).length) out[code] = d;
    }
    return out;
  }

  /* ---------- ציור ---------- */
  function checksHtml() {
    if (S.checks === "old") return `<p class="mut">${esc(T("המחשב בחנות עוד בגרסה בלי בדיקות (לפני 1.1.87)"))}</p>`;
    if (!Array.isArray(S.checks)) return "";
    if (!S.checks.length) return `<div class="lb-ok">✓ ${esc(T("אין בעיות – אפשר יהיה לשלוח"))}</div>`;
    const b = S.checks.filter(x => x.level === "block"), w = S.checks.filter(x => x.level !== "block");
    return `<div class="lb-checks">
      ${b.length ? `<div class="lb-stop">${esc(T("לא יישלח למכונה"))} – ${b.length === 1 ? esc(T("חסימה אחת")) : num(b.length) + " " + esc(T("חסימות"))}</div>` : `<div class="lb-ok">✓ ${esc(T("אין חסימות"))}</div>`}
      <ul>${b.concat(w).map(x => `<li class="${x.level === "block" ? "blk" : "wrn"}"><b>${esc(x.level === "block" ? T("חסום") : T("אזהרה"))}</b>
        <span>${esc(x.where || "")}: ${esc(x.msg || "")}</span><span class="mut">${esc(x.fix || "")}</span></li>`).join("")}</ul></div>`;
  }
  function rowHtml(it) {
    const e = S.edits[it.code] || {};
    const val = k => (e[k] != null ? e[k] : it[k]);
    const ch = k => (e[k] != null && +e[k] !== +it[k] ? " ch" : "");
    const printed = e.print !== 0;
    return `<tr data-code="${it.code}" class="${printed ? "" : "off"}">
      <td>${num(it.code)}</td><td class="lb-what">${esc(it.what || "")}</td>
      ${FIELDS.map(([k, , lo, hi, st]) => `<td><input class="lb-in${ch(k)}" data-k="${k}" type="number" inputmode="decimal" min="${lo}" max="${hi}" step="${st}" value="${esc(String(val(k)))}"
        aria-label="${esc(T(FIELDS.find(f => f[0] === k)[1]))} ${it.code}" ${k === "align" ? `title="${esc(Object.entries(ALIGN).map(([a, n]) => a + "=" + n).join(", "))}"` : ""}></td>`).join("")}
      <td><input type="checkbox" data-k="bold" ${(e.bold != null ? e.bold : it.bold) ? "checked" : ""} aria-label="${esc(T("מודגש"))} ${it.code}"></td>
      <td><input type="checkbox" data-k="print" ${printed ? "checked" : ""} aria-label="${esc(T("מודפס"))} ${it.code}"></td></tr>`;
  }
  function draw() {
    const v = $("#v"); if (!v) return;
    const ms = machines(), fs = S.machine ? formats() : [], its = S.fmt ? itemsOf(S.fmt) : [];
    const nEd = Object.keys(cleanEdits()).length;
    v.innerHTML = `<div class="lb"><h2>${esc(T("עיצוב מדבקות ותגים"))}</h2>
      <div class="lb-tabs" role="tablist"><span class="on">${esc(T("מכונות אריזה"))}</span><span class="soon">${esc(T("משקלים – בקרוב"))}</span><span class="soon">${esc(T("תגים – בקרוב"))}</span></div>
      <p class="mut lb-hint">${esc(T("צפייה ועריכה לניסיון. שום דבר לא נשלח למכונה מהמסך הזה."))}</p>
      ${!ms.length ? `<p class="mut">${esc(T("אין עדיין נתונים ממכונות האריזה בחנות."))}</p>` : `
      <div class="lb-pick">
        <label>${esc(T("מכונה"))}<select id="lbM"><option value="">—</option>${ms.map(m => `<option value="${esc(m)}"${m === S.machine ? " selected" : ""}>${esc(((S.pk[m].meta || {}).label) || m)}</option>`).join("")}</select></label>
        <label>${esc(T("פורמט"))}<select id="lbF" ${S.machine ? "" : "disabled"}><option value="">—</option>${fs.map(f => `<option value="${f.no}"${+f.no === +S.fmt ? " selected" : ""}>${f.no}${f.name ? " · " + esc(f.name) : ""} (${f.items} ${esc(T("פריטים"))})</option>`).join("")}</select></label>
        <label>${esc(T("פריט לדוגמה"))}<select id="lbI" ${S.fmt ? "" : "disabled"}><option value="">—</option>${its.map(i => `<option value="${i.i}"${+i.i === +S.item ? " selected" : ""}>${i.i} · ${esc(itemName(i))}</option>`).join("")}</select></label>
      </div>`}
      ${S.busy ? `<p class="lb-busy">${esc(T("מבקש מהמחשב בחנות…"))}</p>` : ""}
      ${S.err ? `<p class="lb-err">${esc(S.err)}</p>` : ""}
      ${S.before ? `<div class="lb-imgs">
        <figure><figcaption>${esc(T("עכשיו"))}</figcaption><img src="${png(S.before)}" alt="${esc(T("המדבקה עכשיו"))}"></figure>
        ${S.after ? `<figure class="after"><figcaption>${esc(T("אחרי השינוי"))}</figcaption><img src="${png(S.after)}" alt="${esc(T("המדבקה אחרי השינוי"))}"></figure>` : ""}
      </div>${S.note ? `<details class="lb-note"><summary>${esc(T("הערות לתצוגה"))}</summary><p class="mut">${esc(S.note)}</p></details>` : ""}` : ""}
      ${checksHtml()}
      ${S.layout ? `<h3>${esc(T("הפריטים בפורמט"))} <span class="mut">(${esc(T("מ\"מ; גובה נמדד מתחתית המדבקה"))}, ${num((S.layout.label_mm || []).join("×"))})</span></h3>
        <div class="lb-tablewrap"><table class="lb-table"><thead><tr><th>${esc(T("קוד"))}</th><th>${esc(T("מה"))}</th>${FIELDS.map(f => `<th>${esc(T(f[1]))}</th>`).join("")}<th>${esc(T("מודגש"))}</th><th>${esc(T("מודפס"))}</th></tr></thead>
        <tbody>${(S.layout.items || []).map(rowHtml).join("")}</tbody></table></div>
        <div class="lb-bar">
          <button type="button" class="btn amber" id="lbGo" ${S.busy || !nEd ? "disabled" : ""}>${esc(T("הצג אחרי השינוי"))}${nEd ? ` (${nEd})` : ""}</button>
          <button type="button" class="btn ghost" id="lbUndo" ${nEd ? "" : "disabled"}>${esc(T("בטל שינויים"))}</button>
        </div>
        <p class="mut lb-hint">${esc(T("שליחה למכונה – בשלב הבא, דרך החבר ובאישור הבעלים."))}</p>` : ""}</div>`;
    bind();
  }
  function bind() {
    const m = $("#lbM"), f = $("#lbF"), i = $("#lbI");
    if (m) m.onchange = () => { S.machine = m.value || null; S.fmt = S.item = null; reset(); draw(); };
    if (f) f.onchange = () => { S.fmt = f.value || null; const its = S.fmt ? itemsOf(S.fmt) : []; S.item = its.length ? its[0].i : null; open(); };
    if (i) i.onchange = () => { S.item = i.value || null; open(); };
    $$(".lb-table tr[data-code]").forEach(tr => {
      const code = tr.dataset.code;
      tr.querySelectorAll("input").forEach(inp => {
        inp.onchange = () => {
          const e = S.edits[code] = S.edits[code] || {};
          const k = inp.dataset.k;
          if (k === "print") e.print = inp.checked ? 1 : 0;
          else if (k === "bold") e.bold = inp.checked ? 1 : 0;
          else e[k] = inp.value;
          S.after = null; draw();
        };
      });
    });
    const go = $("#lbGo"); if (go) go.onclick = showAfter;
    const un = $("#lbUndo"); if (un) un.onclick = () => { S.edits = {}; S.after = null; S.err = ""; draw(); };
  }

  async function view() {
    $("#v").innerHTML = `<h2>${esc(T("עיצוב מדבקות ותגים"))}</h2><p class="mut">${esc(T("טוען…"))}</p>`;
    try { S.pk = await loadPk(); } catch (e) { S.pk = {}; S.err = e.message || String(e); }
    if (!S.machine && machines().length) S.machine = machines().includes("012") ? "012" : machines()[0];
    draw();
  }
  registerModule({key: "labels", title: "עיצוב מדבקות ותגים", desc: "מדבקות מכונות האריזה – צפייה ועריכה לניסיון, עם בדיקה לכל המוצרים שעל הפורמט.", view});
})();
