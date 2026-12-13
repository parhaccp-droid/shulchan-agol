/* =====================================================================================
   עמדת שקילת קרטונים (#carton) – 0210. אפיון: docs\עמדת שקילת קרטונים – אפיון (04-12).md
   מסכים: בית (איזה מוצר?) → תחתית (איפוס) → מילוי (נטו + מגשים) → סגירה (תאריכים + בדיקת סגירה + הדפסה).
   ועוד: יציאת קרטון (#carton:out), קרטוני היום (#carton:day), סיום אריזה (#carton:close=PLU), הגדרות (#carton:set).
   ראש השקילה: Web Serial בכרום (העמדה), או משקל הדגמה במסך. הטרה בתוכנה – לא בראש השקילה.
   מדבקה 100×150 מ"מ ב-HTML/SVG, GS1-128 (אותו ברקוד כמו ב-SQL: private.ctn_barcode).
   ===================================================================================== */
"use strict";
if (typeof registerModule === "function") (() => {
  const T = (s, v) => (window.I18N && I18N.t ? I18N.t(s, v) : (v ? s.replace(/\{(\d)\}/g, (m, i) => v[i]) : s));
  const say = t => (typeof toast === "function" ? toast(t) : alert(t));
  async function rpc(fn, args) { const {data, error} = await sb.rpc(fn, args); if (error) throw new Error(error.message); return data; }
  const S = () => STORE.id;
  const kg3 = g => (Math.round(g) / 1000).toFixed(3);
  const dmy = d => d ? d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(2, 4) : "—";
  const iso = d => d.toISOString().slice(0, 10);
  const addDays = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return iso(d); };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, c =>
    (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)));
  const LS = {get: (k, d) => { try { return JSON.parse(localStorage.getItem("sa_ctn_" + k)) ?? d; } catch (e) { return d; } },
              set: (k, v) => localStorage.setItem("sa_ctn_" + k, JSON.stringify(v))};

  let HOME = null;          // carton_home
  let F = null;             // הקרטון שבעבודה

  /* =================================================================================
     ראש השקילה
     ================================================================================= */
  const SC = {
    g: 0, stable: false, dev: null, at: 0, hist: [], port: null, reader: null, mock: false, err: "", listeners: new Set(),
    cfg() {
      return Object.assign({baud: 9600, rx: "([-+]?\\s*\\d+(?:[.,]\\d+)?)\\s*(kg|g)?", stableRx: "\\bST\\b", unstableRx: "\\bUS\\b",
                            unit: "kg", poll: "", mock: false}, LS.get("scale", {}));
    },
    on(f) { this.listeners.add(f); return () => this.listeners.delete(f); },
    emit() {
      // יציב = המשקל לא זז יותר מ-±2 ג' מהרגע שהשתנה, לפחות stable_ms
      const now = Date.now(), ms = (HOME && HOME.cfg && +HOME.cfg.stable_ms) || 1500;
      if (this.ref == null || Math.abs(this.g - this.ref) > 2) { this.ref = this.g; this.since = now; }
      this.stable = this.dev !== false && now - this.since >= ms;
      this.listeners.forEach(f => { try { f(); } catch (e) { /* מסך שנסגר */ } });
    },
    set(g, devStable) { this.g = Math.round(g); this.dev = devStable; this.at = Date.now(); this.emit(); },
    parse(line) {
      const c = this.cfg(); const m = line.match(new RegExp(c.rx, "i")); if (!m) return;
      let v = parseFloat(m[1].replace(/\s/g, "").replace(",", ".")); if (!isFinite(v)) return;
      const unit = (m[2] || c.unit || "kg").toLowerCase();
      const g = unit === "g" ? v : v * 1000;
      let st = null;
      if (c.unstableRx && new RegExp(c.unstableRx, "i").test(line)) st = false;
      else if (c.stableRx && new RegExp(c.stableRx, "i").test(line)) st = true;
      this.set(g, st);
    },
    bytes: 0, raw: [],
    async close() {   // סוגר את היציאה הפתוחה (לפני בחירה מחדש / מהירות אחרת)
      const p = this.port; this.port = null;
      try { if (this.reader) await this.reader.cancel(); } catch (e) { /* */ }
      try { if (p) await p.close(); } catch (e) { /* */ }
      this.reader = null;
    },
    async connect(pick) {
      this.err = "";
      if (!("serial" in navigator)) { this.err = T("הדפדפן לא תומך בחיבור לראש שקילה – כרום או אדג' במחשב בלבד"); return false; }
      try {
        let port = (await navigator.serial.getPorts())[0];
        if (!port || pick) port = await navigator.serial.requestPort();
        if (this.port) await this.close();   // אותה יציאה כבר פתוחה – סוגרים ופותחים מחדש עם ההגדרות
        const c = this.cfg();
        try { await port.open({baudRate: +c.baud || 9600}); }
        catch (e) {
          if (/already open/i.test(e.message || "")) { try { await port.close(); } catch (e2) { /* */ } await port.open({baudRate: +c.baud || 9600}); }
          else throw e;
        }
        try { await port.setSignals({dataTerminalReady: true, requestToSend: true}); } catch (e) { /* לא כל מתאם תומך */ }
        try { const i = port.getInfo(); this.info = i.usbVendorId ? "USB " + i.usbVendorId.toString(16).padStart(4, "0") + ":" + (i.usbProductId || 0).toString(16).padStart(4, "0") : T("לא USB (יציאה רגילה / בלוטות')"); } catch (e) { this.info = ""; }
        this.port = port; this.mock = false; this.bytes = 0; this.raw = []; this.loop(); this.pollLoop();
        return true;
      } catch (e) {
        const m = e.message || String(e);
        this.err = /No port selected/i.test(m) ? T("לא נבחרה יציאה")
          : /Failed to open/i.test(m) ? T("היציאה תפוסה – תוכנה אחרת במחשב משתמשת במשקל. לסגור אותה ולנסות שוב")
          : m;
        return false;
      }
    },
    async loop() {
      const dec = new TextDecoder(); let buf = ""; const port = this.port;
      while (port && this.port === port && port.readable) {
        this.reader = port.readable.getReader();
        try {
          for (;;) {
            const {value, done} = await this.reader.read(); if (done) break;
            this.bytes += value.length;
            this.raw.push(Array.from(value, b => b >= 32 && b < 127 ? String.fromCharCode(b) : b === 13 ? "␍" : b === 10 ? "␊\n" : "<" + b.toString(16).padStart(2, "0") + ">").join(""));
            if (this.raw.length > 40) this.raw.splice(0, this.raw.length - 40);
            buf += dec.decode(value, {stream: true});
            const parts = buf.split(/[\r\n\x02\x03]+/); buf = parts.pop();
            parts.filter(Boolean).forEach(l => this.parse(l));
            if (buf.length > 200) buf = buf.slice(-100);
          }
        } catch (e) { this.err = e.message; } finally { this.reader.releaseLock(); }
      }
    },
    async pollLoop() {
      const c = this.cfg(); if (!c.poll || !this.port || !this.port.writable) return;
      const cmd = new TextEncoder().encode(c.poll.replace(/\\r/g, "\r").replace(/\\n/g, "\n"));
      const port = this.port;
      while (port && this.port === port && port.writable) {
        const w = port.writable.getWriter(); try { await w.write(cmd); } catch (e) { break; } finally { w.releaseLock(); }
        await new Promise(r => setTimeout(r, 250));
      }
    },
    startMock() { this.mock = true; if (!this.port) setInterval(() => { if (this.mock && !this.port) this.set(this.g, null); }, 200); },
    live() { return this.mock || (this.port && Date.now() - this.at < 3000); },
  };
  (async () => {   // חיבור אוטומטי לפורט שכבר אושר בכרום
    if (SC.cfg().mock) return SC.startMock();
    if ("serial" in navigator && (await navigator.serial.getPorts()).length) SC.connect(false);
  })();

  function scaleHtml(big = true) {
    return `<div class="crt-w ${big ? "crt-lg" : ""}"><div class="crt-wv num" id="crt-wv">—</div>
      <div class="crt-ws"><span id="crt-st" class="crt-dot"></span><span id="crt-stt"></span></div></div>
      <div id="crt-mock"></div>`;
  }
  function mockHtml() {
    if (!SC.mock) return "";
    return `<div class="crt-mockbar"><span class="mut">${esc(T("משקל הדגמה"))}</span>
      ${[[-1000, "−1 ק\"ג"], [-100, "−100 ג'"], [100, "+100 ג'"], [500, "+500 ג'"], [1000, "+1 ק\"ג"], [5000, "+5 ק\"ג"]]
        .map(([d, t]) => `<button class="btn ghost" data-mk="${d}">${t}</button>`).join("")}
      <button class="btn ghost" data-mk="z">0</button></div>`;
  }
  // מציג את המשקל: f(g) מחזיר את המספר להצגה (ברוטו / נטו)
  function bindScale(v, f, after) {
    const m = v.querySelector("#crt-mock"); if (m) { m.innerHTML = mockHtml();
      m.querySelectorAll("[data-mk]").forEach(b => b.onclick = () => SC.set(b.dataset.mk === "z" ? 0 : Math.max(0, SC.g + +b.dataset.mk), null)); }
    const draw = () => {
      const wv = v.querySelector("#crt-wv"); if (!wv) return off();
      const live = SC.live();
      wv.textContent = live ? kg3(f ? f(SC.g) : SC.g) : "—";
      const st = v.querySelector("#crt-st"), stt = v.querySelector("#crt-stt");
      st.className = "crt-dot " + (!live ? "bad" : SC.stable ? "ok" : "wait");
      stt.textContent = !live ? (SC.err || T("ראש השקילה לא מחובר")) : SC.stable ? T("יציב") : T("לא יציב");
      if (after) after();
    };
    const off = SC.on(draw); draw();
    return off;
  }

  /* =================================================================================
     ברקוד GS1-128 (כמו private.ctn_barcode) ומדבקה
     ================================================================================= */
  const P = ["212222","222122","222221","121223","121322","131222","122213","122312","132212","221213","221312","231212","112232","122132","122231","113222","123122","123221","223211","221132","221231","213212","223112","312131","311222","321122","321221","312212","322112","322211","212123","212321","232121","111323","131123","131321","112313","132113","132311","211313","231113","231311","112133","112331","132131","113123","113321","133121","313121","211331","231131","213113","213311","213131","311123","311321","331121","312113","312311","332111","314111","221411","431111","111224","111422","121124","121421","141122","141221","112214","112412","122114","122411","142112","142211","241211","221114","413111","241112","134111","111242","121142","121241","114212","124112","124211","411212","421112","421211","212141","214121","412121","111143","111341","131141","114113","114311","411113","411311","113141","114131","311141","411131","211412","211214","211232","2331112"];
  function c128(segments) {
    const codes = [105, 102]; let set = "C";
    segments.forEach((s, i) => {
      if (i > 0) { if (set === "B") { codes.push(99); set = "C"; } codes.push(102); }
      let d = s;
      if (set === "B" && d.length >= 2) { codes.push(99); set = "C"; }
      while (d.length >= 2) { codes.push(+d.slice(0, 2)); d = d.slice(2); }
      if (d.length === 1) { codes.push(100); set = "B"; codes.push(d.charCodeAt(0) - 32); }
    });
    let sum = codes[0]; for (let i = 1; i < codes.length; i++) sum += codes[i] * i;
    codes.push(sum % 103, 106); return codes;
  }
  function barsSvg(codes) {
    let x = 10, bars = "";
    codes.forEach(c => { const p = P[c]; for (let i = 0; i < p.length; i++) { const w = +p[i]; if (i % 2 === 0) bars += `<rect x="${x}" y="0" width="${w}" height="1"/>`; x += w; } });
    return `<svg viewBox="0 0 ${x + 10} 1" preserveAspectRatio="none" fill="#000">${bars}</svg>`;
  }
  const gs1chk = d => { let s = 0; [...d].reverse().forEach((c, i) => s += +c * (i % 2 === 0 ? 3 : 1)); return (10 - s % 10) % 10; };
  // מהמחרוזת ששמורה בקרטון (FNC1 = \x1d) → קטעים לקוד ולשורה הקריאה
  function barcodeParts(bc) {
    const segs = bc.split("\x1d");
    const d = bc.replace(/\D/g, "");
    let hri;
    if (d.startsWith("01")) hri = `(01)${d.slice(2, 16)}(11)${d.slice(18, 24)}(17)${d.slice(26, 32)}(3103)${d.slice(36, 42)}(21)${d.slice(44)}`;
    else { const m = segs[0].match(/^11(\d{6})17(\d{6})3103(\d{6})240(\d+)$/), s = (segs[1] || "").slice(2);
           hri = m ? `(11)${m[1]}(17)${m[2]}(3103)${m[3]}(240)${m[4]}(21)${s}` : d; }
    return {segs, hri};
  }
  function localBarcode(gtin, plu, prod, exp, netG, serial) {   // זהה ל-private.ctn_barcode – להדפסה בלי רשת
    const y = s => s.slice(2, 4) + s.slice(5, 7) + s.slice(8, 10);
    const dt = "11" + y(prod) + "17" + y(exp) + "3103" + String(netG).padStart(6, "0"), s = String(serial).padStart(8, "0");
    if (gtin) { const body = "9" + gtin.slice(0, 12); return "01" + body + gs1chk(body) + dt + "21" + s; }
    return dt + "240" + plu + "\x1d" + "21" + s;
  }
  function labelHtml(L) {
    const {segs, hri} = barcodeParts(L.barcode);
    const frozen = /קפוא|frozen/i.test((L.storage || "") + " " + (L.storage_text || "") + " " + L.name);
    return `<div class="crt-label" dir="rtl">
      <div class="l-top"><span class="l-store">${esc(L.store || "")}</span>${L.kosher ? `<span class="l-kosher">${esc(L.kosher)}</span>` : ""}</div>
      <div><div class="l-name">${esc(L.name)}</div><div class="l-sub"><span class="l-mono">${esc(L.plu)}</span>${L.batch ? ` · אצווה <span class="l-mono">${esc(L.batch)}</span>` : ""}</div></div>
      ${frozen ? `<div class="l-frozen">מוצר קפוא · לשמור בהקפאה ‎-18°C · אין להפשיר ולהקפיא שנית</div>`
               : L.storage_text ? `<div class="l-frozen">${esc(L.storage_text)}</div>` : ""}
      <div class="l-grid">
        <div class="l-box"><div class="k">תאריך ייצור</div><div class="v l-mono">${dmy(L.produced_on)}</div></div>
        <div class="l-box"><div class="k">לשימוש עד</div><div class="v l-mono">${dmy(L.expires_on)}</div></div>
        <div class="l-box l-net"><div><div class="k">משקל נטו</div><div class="k">${L.tray_n ? L.tray_n + " מגשים · " : ""}קרטון <span class="l-mono">${esc(String(L.serial).padStart(8, "0"))}</span></div></div>
          <div class="v l-mono">${kg3(L.net_g)} ק"ג</div></div>
      </div>
      ${L.maker ? `<div class="l-txt">${esc(L.maker)}</div>` : ""}
      <div class="l-bc">${barsSvg(c128(segs))}<div class="l-hri">${esc(hri)}</div></div>
    </div>`;
  }
  const LABEL_CSS = `@page{size:100mm 150mm;margin:0}html,body{margin:0;background:#fff}
    .crt-label{width:100mm;height:150mm;box-sizing:border-box;padding:3mm 3.5mm;display:flex;flex-direction:column;gap:1.6mm;overflow:hidden;
      font-family:"IBM Plex Sans Hebrew",Arial,sans-serif;color:#000;background:#fff}
    .l-mono{font-family:"IBM Plex Mono",monospace}.l-top{display:flex;justify-content:space-between;align-items:center;border-bottom:.5mm solid #000;padding-bottom:1mm}
    .l-store{font-weight:700;font-size:4.2mm}.l-kosher{border:.5mm solid #000;padding:.4mm 2mm;font-weight:700;font-size:3.6mm}
    .l-name{font-size:6.6mm;font-weight:700;line-height:1.1}.l-sub{font-size:3mm}
    .l-frozen{background:#000;color:#fff;font-weight:700;font-size:3.4mm;padding:.8mm 2mm;text-align:center}
    .l-grid{display:grid;grid-template-columns:1fr 1fr;gap:1.2mm}.l-box{border:.35mm solid #000;padding:.8mm 1.5mm}
    .l-box .k{font-size:2.6mm}.l-box .v{font-size:5mm;font-weight:700}.l-net{grid-column:span 2;display:flex;justify-content:space-between;align-items:baseline}
    .l-net .v{font-size:9mm}.l-txt{font-size:2.45mm;line-height:1.3}.l-bc{margin-top:auto;text-align:center}
    .l-bc svg{width:100%;height:16mm;display:block}.l-hri{font-family:"IBM Plex Mono",monospace;font-size:2.55mm;direction:ltr;margin-top:.6mm}`;
  function printLabel(L) {
    let f = document.getElementById("crt-print");
    if (!f) { f = document.createElement("iframe"); f.id = "crt-print"; f.style.cssText = "position:fixed;width:0;height:0;border:0;left:-10px"; document.body.appendChild(f); }
    const d = f.contentDocument;
    d.open(); d.write(`<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>${LABEL_CSS}</style></head><body>${labelHtml(L)}</body></html>`); d.close();
    setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { say(T("ההדפסה נכשלה – לבדוק את המדפסת")); } }, 150);
  }
  function labelFrom(c, info) {
    const s = (c && c.label) || {};
    return Object.assign({store: STORE.name || "", maker: s.maker || ("יצרן: " + (STORE.name || "")), kosher: info && info.kosher,
                          storage: info && info.storage, storage_text: info && info.storage_text, batch: info && info.batch && info.batch.batch_no},
                         s, {barcode: c.barcode, serial: c.serial, plu: c.plu, name: c.name, net_g: c.net_g, tray_n: c.tray_n,
                             produced_on: c.produced_on, expires_on: c.expires_on});
  }

  /* =================================================================================
     תור בלי רשת + מספרים סידוריים לעמדה
     ================================================================================= */
  const station = () => LS.get("station", "") || (LS.set("station", "עמדה " + Math.floor(Math.random() * 90 + 10)), LS.get("station"));
  async function ensureBlock() {
    const b = LS.get("block", null);
    if (b && b.next <= b.to && b.to - b.next >= 5) return;
    try { const r = await rpc("carton_serial_block", {p_store: S(), p_station: station(), p_n: 50});
          LS.set("block", {from: r.from, to: r.to, next: r.from}); } catch (e) { /* בלי רשת – ננסה שוב */ }
  }
  function takeSerial() {
    const b = LS.get("block", null); if (!b || b.next > b.to) return null;
    const s = b.next; b.next++; LS.set("block", b); return s;
  }
  async function flushQueue() {
    const q = LS.get("queue", []); if (!q.length) return;
    const left = [];
    for (const it of q) {
      try { await rpc("carton_create", {p_store: it.store, p_json: it.json}); }
      catch (e) { if (/fetch|network|Failed|offline/i.test(e.message)) left.push(it); else { left.push(Object.assign(it, {err: e.message})); } }
    }
    LS.set("queue", left);
  }
  window.addEventListener("online", () => flushQueue());

  /* =================================================================================
     זיהוי מה שנסרק
     ================================================================================= */
  function codeOf(raw) {
    const d = String(raw || "").replace(/[^\d]/g, "");
    const fixed = ["729"];
    if (/^(01|11)\d{20,}/.test(d) && d.length >= 30) return {carton: raw};
    if (d.length === 13 && d[0] === "2") return {plu: +d.slice(1, 7)};
    if (d.length === 13 && fixed.some(p => d.startsWith(p))) return {plu: +d.slice(6, 12), ean: d};
    if (d.length >= 1 && d.length <= 8 && d === String(raw).trim()) return {plu: +d};
    return {q: String(raw || "").trim()};
  }
  let PROD = null;
  async function products() {
    if (PROD) return PROD;
    try { const p = await loadProducts(); PROD = p.map(x => ({plu: +x.plu, name: pname(x), barcode: x.barcode})); } catch (e) { PROD = []; }
    return PROD;
  }

  /* =================================================================================
     מסך העמדה – הכול במסך אחד (אפי 04/12):
     למעלה תמיד: נטו, התחתית (טרה), מגשים, צפי לאריזה. למטה: המוצר, המגש, התאריכים, הדפסה.
     אין סוגי קרטון ואין שקילת סגירה – הנטו נקבע ברגע שמסיימים למלא.
     ================================================================================= */
  let OFF_TICK = null;
  const bottom = () => LS.get("bottom", null);                // {g} – התחתית שעל המשקל (טרה), נשמרת בעמדה
  const trayG = () => (F && F.info && F.info.tare && F.info.tare.g != null ? +F.info.tare.g : null);
  const inCarton = () => { const b = bottom(); return b ? SC.g - b.g : null; };
  function productNet() {
    const c = inCarton(); if (c == null) return null;
    const tg = trayG();
    return c - (F && !F.no_trays && F.tray_n && tg ? F.tray_n * tg : 0);
  }
  function trayModel() {
    const i = F.info, tr = i.tray || {};
    const c = tr.cartons || {}, l = tr.labels || {};
    let avg = null, cv = null, src = "";
    if (c.n >= 3 && c.avg_g) { avg = +c.avg_g; cv = c.cv; src = T("מהקרטונים האחרונים"); }
    else if (l.n >= 3 && l.avg_g) { avg = +l.avg_g; cv = l.cv; src = T("ממדבקות מכונת האריזה"); }
    else if (tr.recipe_g) { avg = +tr.recipe_g; src = T("מהמתכון"); }
    return {tareG: trayG(), avg, cv: cv == null ? null : +cv, src};
  }
  function guess(cartonG) {
    const m = trayModel(); if (!m.avg || cartonG <= 0) return null;
    const x = cartonG / (m.avg + (m.tareG || 0)), n = Math.max(1, Math.round(x)), frac = x - Math.floor(x);
    return {n, alt: frac >= 0.35 && frac <= 0.65 ? (frac >= .5 ? n - 1 : n + 1) : null,
            unsure: (m.cv != null && m.cv > 0.15) || (frac >= 0.35 && frac <= 0.65)};
  }
  function newF(info) {
    return {plu: +info.plu, info, tray_n: null, tray_src: null, unsure: false, alt: null, client_id: uuid(),
            no_trays: !!(info.settings && info.settings.no_trays), had: !!(info.pending && info.pending.mode !== "none"),
            dates: {produced: info.dates.produced, expires: info.dates.expires, src: info.dates.source || {}},
            last: null, waitEmpty: false, lastNet: 0};
  }

  async function stationView(plu) {
    const v = $("#v");
    if (!HOME || !v.querySelector(".crt-st")) v.innerHTML = `<p class="state wait">${esc(T("טוען…"))}</p>`;
    if (!HOME) {
      try { HOME = await rpc("carton_home", {p_store: S()}); } catch (e) { v.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
      ensureBlock(); flushQueue();
    }
    if (plu) {
      let info; try { info = await rpc("carton_product", {p_store: S(), p_plu: +plu}); } catch (e) { v.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
      if (F && F.plu === +plu) F.info = info; else F = newF(info);
    } else F = null;
    v.innerHTML = `<div class="crt crt-st">
      <div class="crt-top" id="crt-top"></div>
      <div id="crt-main" class="crt-main"></div>
      <div class="crt-foot">
        <a class="btn ghost" href="#carton:out">${esc(T("יציאת קרטון"))}</a>
        <a class="btn ghost" href="#carton:day">${esc(T("קרטוני היום / הדפס שוב"))}</a>
        ${F && F.had ? `<a class="btn ghost" href="#carton:close=${F.plu}">${esc(T("סיום אריזה של המוצר"))}</a>` : ""}
        <a class="btn ghost" href="#carton:set">${esc(T("ראש השקילה"))}</a></div></div>`;
    drawTop(); drawMain();
    if (OFF_TICK) OFF_TICK();
    const off = OFF_TICK = SC.on(() => { if (!$("#crt-top")) { OFF_TICK = null; return off(); } tick(); });
    tick();
  }

  // ---------- הפס העליון: נבנה פעם אחת, המספרים מתעדכנים ב-tick ----------
  function drawTop() {
    const top = $("#crt-top"); if (!top) return;
    const prod = !!F, trays = prod && !F.no_trays;
    top.innerHTML = `
      <div class="crt-cell crt-cnet"><div class="k">${esc(prod ? T("נטו מוצר") : T("נטו בקרטון"))}</div>
        <div class="num crt-big" id="crt-net">—</div>
        <div class="crt-ws"><span id="crt-st" class="crt-dot"></span><span id="crt-stt"></span><span class="mut" id="crt-gr"></span></div></div>
      <div class="crt-cell"><div class="k">${esc(T("תחתית הקרטון (טרה)"))}</div>
        <div class="crt-cv"><b class="num" id="crt-bot">—</b><button class="btn amber" id="crt-tare">${esc(T("טרה"))}</button></div></div>
      ${trays ? `<div class="crt-cell"><div class="k">${esc(T("מגשים"))} <span id="crt-trp"></span></div>
        <div class="crt-cv crt-trays-row"><button class="btn ghost sq" id="crt-tm">−</button><b class="num crt-n" id="crt-trn">—</b><button class="btn ghost sq" id="crt-tp">+</button></div>
        <div id="crt-alt"></div></div>` : ""}
      ${prod && F.had ? `<div class="crt-cell crt-fc"><div class="k">${esc(T("צפי לאריזה"))}</div><div id="crt-fc" class="crt-fcv"></div></div>` : ""}
      <div id="crt-mock" class="crt-mockw"></div>`;
    const m = $("#crt-mock"); if (SC.mock) { m.innerHTML = mockHtml();
      m.querySelectorAll("[data-mk]").forEach(b => b.onclick = () => SC.set(b.dataset.mk === "z" ? 0 : Math.max(0, SC.g + +b.dataset.mk), null)); }
    $("#crt-tare").onclick = () => {
      if (!SC.live() || !SC.stable) return say(T("צריך משקל יציב"));
      if (SC.g > (+HOME.cfg.zero_max_g || 3000) && !confirm(T("{0} ג' על המשקל – זו באמת רק תחתית ריקה?", [SC.g]))) return;
      LS.set("bottom", {g: SC.g, at: Date.now()});
      if (F) { F.waitEmpty = false; F.tray_src = null; }
      tick();
    };
    if (trays) {
      const setN = d => { F.tray_n = Math.max(0, (F.tray_n || 0) + d); F.tray_src = "manual"; tick(); };
      $("#crt-tm").onclick = () => setN(-1); $("#crt-tp").onclick = () => setN(1);
    }
  }
  function tick() {
    const live = SC.live(), b = bottom();
    const st = $("#crt-st"), stt = $("#crt-stt"); if (!st) return;
    st.className = "crt-dot " + (!live ? "bad" : SC.stable ? "ok" : "wait");
    stt.textContent = !live ? (SC.err || T("ראש השקילה לא מחובר")) : SC.stable ? T("יציב") : T("לא יציב");
    $("#crt-bot").textContent = b ? b.g + " " + T("ג'") : T("לא נעשתה");
    const c = inCarton();
    // מגשים: ניחוש מהמשקל, אלא אם העובד שינה
    if (F && !F.no_trays && F.tray_src !== "manual") {
      const g = c != null && c > 0 && !F.waitEmpty ? guess(c) : null;
      F.tray_n = g ? g.n : (c != null && c <= 20 ? 0 : F.tray_n); F.tray_src = g ? "guess" : null; F.unsure = !!(g && g.unsure); F.alt = g && g.alt;
    }
    const net = F ? productNet() : c;
    $("#crt-net").textContent = !live || c == null ? "—" : kg3(net);
    $("#crt-gr").textContent = F && !F.no_trays && F.tray_n && trayG() && c != null
      ? " · " + T("בקרטון {0} − מגשים {1}", [kg3(c), kg3(F.tray_n * trayG())]) : "";
    if (F && !F.no_trays) {
      $("#crt-trn").textContent = F.tray_n ?? "—";
      $("#crt-trp").innerHTML = F.tray_src === "guess" ? `<span class="pill ${F.unsure ? "wait" : ""}">${esc(F.unsure ? T("ניחוש – לספור") : T("ניחוש"))}</span>` : "";
      const alt = $("#crt-alt");
      const want = F.tray_src === "guess" && F.alt ? String(F.alt) : "";
      if (alt.dataset.v !== want) { alt.dataset.v = want;
        alt.innerHTML = want ? `<button class="btn ghost" id="crt-altb">${esc(T("או {0}?", [want]))}</button>` : "";
        if (want) $("#crt-altb").onclick = () => { F.tray_n = +want; F.tray_src = "manual"; tick(); }; }
    }
    // צפי לאריזה – מתעדכן לפי הקרטון שעל המשקל
    const fc = $("#crt-fc");
    if (fc && F) {
      const p = F.info.pending || {}, packing = !F.waitEmpty && c != null && c > 20;
      if (!p.mode || p.mode === "none") fc.innerHTML = `<b class="ok-t">${esc(T("נארז כולו ✓"))}</b>`;
      else {
        const nLeft = Math.max(0, p.n - (packing ? (F.tray_n || 0) : 0));
        const kgLeft = Math.max(0, p.kg * 1000 - (packing && net > 0 ? net : 0));
        fc.innerHTML = p.mode === "trays"
          ? `<b class="num">${nLeft}</b> ${esc(T("מגשים"))}<div class="mut sm">${esc(T("מתוך {0}", [p.n]))}</div>`
          : `<b class="num">${kg3(kgLeft)}</b> ${esc(T("ק\"ג"))} · <span class="num">${nLeft}</span> ${esc(T("מגשים"))}<div class="mut sm">${esc(T("מתוך {0} ק\"ג", [kg3(p.kg * 1000)]))}</div>`;
      }
    }
    // אחרי הדפסה: מחכים שהקרטון יורד מהמשקל (לא להדפיס את אותו קרטון פעמיים)
    if (F && F.waitEmpty && c != null && c < Math.max(100, F.lastNet * 0.3)) F.waitEmpty = false;
    printState();
  }
  function printState() {
    const btn = $("#crt-print-b"), h = $("#crt-ph"); if (!btn || !F) return;
    const net = productNet(), d = F.dates;
    const why = !SC.live() ? T("ראש השקילה לא מחובר")
      : !bottom() ? T("שים תחתית קרטון ריקה ולחץ טרה")
      : F.waitEmpty ? T("הודפס ✓ – הורד את הקרטון ושים תחתית חדשה")
      : !(net > 0) ? T("מלא את הקרטון")
      : !SC.stable ? T("מחכה למשקל יציב…")
      : !d.produced || !d.expires ? T("חסר תאריך – לגעת בתאריך כדי לבחור")
      : "";
    btn.disabled = !!why || btn.dataset.busy === "1";
    h.textContent = why;
  }

  // ---------- החלק התחתון: מוצר / חיפוש ----------
  function drawMain() {
    const box = $("#crt-main"); if (!box) return;
    if (!F) return drawPick(box);
    const i = F.info, d = F.dates, tr = i.tare || {};
    const trayLine = F.no_trays
      ? `<span>${esc(T("בלי מגשים (תפזורת)"))}</span> <button class="btn ghost" id="crt-wt">${esc(T("עם מגשים"))}</button>`
      : tr.g != null
        ? `<span>${esc(T("מגש"))}${tr.tray_name ? `: <b data-noi18n>${esc(tr.tray_name)}</b>` : ""} · <span class="num">${+tr.g}</span> ${esc(T("ג'"))}</span>
           <span class="mut">${esc(tr.source === "catalog" ? T("מכרטיס המוצר") : T("נשקל בעמדה"))}</span>
           ${tr.source === "station" && HOME.admin ? `<button class="btn ghost" id="crt-tw">${esc(T("שקול שוב"))}</button>` : ""}
           <button class="btn ghost" id="crt-nt">${esc(T("בלי מגשים"))}</button>`
        : `<span class="bad-t">${esc(T("משקל מגש ריק לא ידוע"))}${tr.tray_name ? ` (<span data-noi18n>${esc(tr.tray_name)}</span>)` : ""} – ${esc(T("הנטו כולל את המגשים"))}</span>
           <button class="btn amber" id="crt-tw">${esc(T("שקול מגש ריק"))}</button><button class="btn ghost" id="crt-nt">${esc(T("בלי מגשים"))}</button>`;
    box.innerHTML = `
      <div class="crt-prod"><h2 data-noi18n>${esc(i.name)}</h2><span class="num mut">${F.plu}</span>
        ${i.kosher ? `<span class="pill">${esc(i.kosher)}</span>` : ""}${i.storage ? `<span class="pill">${esc(i.storage)}</span>` : ""}
        ${i.batch ? `<span class="mut">${esc(T("מנה"))} <span class="num">${esc(i.batch.batch_no)}</span></span>` : ""}
        <a class="btn ghost crt-other" href="#carton">${esc(T("מוצר אחר"))}</a></div>
      ${F.last ? `<div class="state ok crt-lastp">${esc(T("הודפס ✓ קרטון"))} <span class="num">${String(F.last.serial).padStart(8, "0")}</span> · <span class="num">${kg3(F.last.net_g)}</span> ${esc(T("ק\"ג"))}${F.last.tray_n ? ` · <span class="num">${F.last.tray_n}</span> ${esc(T("מגשים"))}` : ""}${F.last.offline ? " · " + esc(T("בלי רשת – יישלח כשהרשת תחזור")) : ""}</div>` : ""}
      <div class="crt-tray">${trayLine}</div><div id="crt-twp"></div>
      <div class="crt-dates">
        <div class="crt-date" data-k="produced"><div class="mut">${esc(T("תאריך ייצור"))}</div><div class="num crt-dv">${dmy(d.produced)}</div>
          <div class="mut sm">${esc(srcText(d.src.produced))}</div></div>
        <div class="crt-date ${d.expires ? "" : "need"}" data-k="expires"><div class="mut">${esc(T("לשימוש עד"))}</div><div class="num crt-dv">${dmy(d.expires)}</div>
          <div class="mut sm">${esc(d.expires ? srcText(d.src.expires) : T("חובה – אין ימי תוקף בכרטיס המוצר"))}</div></div>
      </div>
      <button class="btn amber huge" id="crt-print-b" disabled>${esc(T("הדפס מדבקה"))}</button>
      <div class="crt-hint mut" id="crt-ph"></div>`;
    box.querySelectorAll(".crt-date").forEach(b => b.onclick = () => pickDate(b.dataset.k));
    const nt = $("#crt-nt"); if (nt) nt.onclick = () => { F.no_trays = true; F.tray_n = null; F.tray_src = "none"; drawTop(); drawMain(); tick(); };
    const wt = $("#crt-wt"); if (wt) wt.onclick = () => { F.no_trays = false; F.tray_src = null; drawTop(); drawMain(); tick(); };
    const tw = $("#crt-tw"); if (tw) tw.onclick = trayWeigh;
    $("#crt-print-b").onclick = () => {
      if (F.tray_src === "guess" && F.unsure && !confirm(T("מספר המגשים הוא ניחוש לא בטוח ({0}). ספרת? לאשר?", [F.tray_n]))) return;
      const c = F.info.tray && F.info.tray.cartons, net = productNet();
      if (c && c.n >= 3 && c.avg_g && F.tray_n && (net / F.tray_n > 2 * c.avg_g || net / F.tray_n < c.avg_g / 2)
          && !confirm(T("המשקל רחוק מאוד מהרגיל למוצר הזה. בטוח?"))) return;
      doPrint();
    };
    printState();
  }
  async function drawPick(box) {
    const q = LS.get("queue", []);
    const tile = (p, extra) => `<button class="crt-tile" data-plu="${p.plu}"><b data-noi18n>${esc(p.name || p.plu)}</b><span class="num mut">${p.plu}</span>${extra || ""}</button>`;
    const pend = HOME.pending.map(p => tile(p, `<span class="crt-pend">${esc(T("ממתין"))}: <span class="num">${p.mode === "trays" ? p.n + " " + T("מגשים") : kg3(p.kg * 1000) + " " + T("ק\"ג") + " · " + p.n + " " + T("מגשים")}</span>${p.old_n ? ` · <span class="mut">${esc(T("כולל מאתמול"))}</span>` : ""}</span>`));
    const seen = new Set(HOME.pending.map(p => p.plu));
    const bat = HOME.batches.filter(b => !seen.has(b.plu) && (seen.add(b.plu), true)).map(b => tile(b, `<span class="mut">${esc(T("מנה"))} <span class="num">${esc(b.batch_no)}</span></span>`));
    const rec = HOME.recent.filter(r => !seen.has(r.plu)).map(r => tile(r));
    box.innerHTML = `
      <form id="crt-f" class="crt-search"><input id="crt-q" autocomplete="off" placeholder="${esc(T("סרוק מגש / קוד / שם מוצר"))}"><button class="btn">${esc(T("חפש"))}</button></form>
      <div id="crt-res"></div>
      ${q.length ? `<p class="state wait">${esc(T("{0} קרטונים ממתינים לשליחה (בלי רשת)", [q.length]))} <button class="btn ghost" id="crt-fl">${esc(T("שלח עכשיו"))}</button></p>` : ""}
      ${pend.length ? `<h3>${esc(T("ממתין לאריזה"))}</h3><div class="crt-tiles">${pend.join("")}</div>` : ""}
      ${bat.length ? `<h3>${esc(T("נארזו היום"))}</h3><div class="crt-tiles">${bat.join("")}</div>` : ""}
      ${rec.length ? `<h3>${esc(T("אחרונים בעמדה"))}</h3><div class="crt-tiles">${rec.join("")}</div>` : ""}
      <div class="crt-today mut">${esc(T("היום"))}: <span class="num">${HOME.today_n}</span> ${esc(T("קרטונים"))} · <span class="num">${kg3(HOME.today_kg * 1000)}</span> ${esc(T("ק\"ג"))}</div>`;
    const inp = box.querySelector("#crt-q"); setTimeout(() => inp.focus(), 50);
    box.querySelector("#crt-f").onsubmit = async e => { e.preventDefault(); await onInput(inp.value); inp.select(); };
    inp.oninput = () => { if (!/^\d+$/.test(inp.value.trim()) && inp.value.trim().length >= 2) search(inp.value.trim()); };
    box.querySelectorAll("[data-plu]").forEach(b => b.onclick = () => (location.hash = "#carton:p=" + b.dataset.plu));
    const fl = box.querySelector("#crt-fl"); if (fl) fl.onclick = async () => { await flushQueue(); HOME = null; stationView(null); };
  }
  async function search(q) {
    const res = $("#crt-res"); if (!res) return;
    const list = await products();
    const words = q.split(/\s+/).filter(Boolean);
    const hits = list.filter(p => words.every(w => (p.name || "").includes(w) || String(p.plu).startsWith(w))).slice(0, 12);
    res.innerHTML = hits.length ? `<div class="crt-tiles">${hits.map(p => `<button class="crt-tile" data-plu="${p.plu}"><b data-noi18n>${esc(p.name)}</b><span class="num mut">${p.plu}</span></button>`).join("")}</div>`
                                : `<p class="mut">${esc(T("לא נמצא – לנסות חלק מהשם או את הקוד"))}</p>`;
    res.querySelectorAll("[data-plu]").forEach(b => b.onclick = () => (location.hash = "#carton:p=" + b.dataset.plu));
  }
  async function onInput(raw) {
    const c = codeOf(raw);
    if (c.carton) { LS.set("outscan", raw); location.hash = "#carton:out"; return; }
    if (c.plu) { location.hash = "#carton:p=" + c.plu; return; }
    if (c.q) search(c.q);
  }

  // ---------- שקילת מגש ריק (כשאין משקל בכרטיס המוצר) ----------
  function trayWeigh() {
    const p = $("#crt-twp"); if (!p) return;
    if (!SC.live()) return say(T("ראש השקילה לא מחובר"));
    const base = SC.g;
    p.innerHTML = `<div class="card crt-twbox"><b>${esc(T("שקילת מגש ריק"))}</b>
      <p>${esc(T("הנח על המשקל מגשים ריקים (עם היריעה והמדבקה) – כמה שיותר, למשל 5 – ובחר כמה הנחת."))}</p>
      <div class="crt-cv"><span>${esc(T("על המשקל"))}:</span> <b class="num" id="crt-twg">0</b> ${esc(T("ג'"))}</div>
      <div class="crt-quick">${[1, 2, 3, 5, 10].map(n => `<button class="btn ghost ${n === 5 ? "on" : ""}" data-tn="${n}">${n}</button>`).join("")}</div>
      <div class="crt-row"><button class="btn amber" id="crt-tws">${esc(T("שמור"))}</button><button class="btn ghost" id="crt-twc">${esc(T("ביטול"))}</button></div></div>`;
    let n = 5;
    p.querySelectorAll("[data-tn]").forEach(b => b.onclick = () => { n = +b.dataset.tn; p.querySelectorAll("[data-tn]").forEach(x => x.classList.toggle("on", x === b)); });
    const off = SC.on(() => { const el = $("#crt-twg"); if (!el) return off(); el.textContent = SC.g - base; });
    $("#crt-twc").onclick = () => { off(); p.innerHTML = ""; };
    $("#crt-tws").onclick = async () => {
      if (!SC.stable) return say(T("צריך משקל יציב"));
      const g = Math.round((SC.g - base) / n * 10) / 10;
      if (!(g > 0)) return say(T("לא נשקל כלום – להניח את המגשים על המשקל"));
      if (!confirm(T("{0} מגשים = {1} ג' → מגש אחד {2} ג'. לשמור?", [n, SC.g - base, g]))) return;
      try {
        const r = await rpc("carton_tray_weigh", {p_store: S(), p_plu: F.plu, p_g: g});
        const t = r.tare || {};
        F.info.tare = {g: t.g, source: t.source, tray_id: t.tray_id, tray_name: t.name, catalog_g: t.catalog_g, station_g: t.station_g};
        off(); say(T("נשמר – הורד את המגשים מהמשקל")); F.tray_src = null; drawMain(); tick();
      } catch (e) { say(e.message); }
    };
  }

  function srcText(s) {
    if (!s) return T("לבחור תאריך");
    if (s.startsWith("batch:")) return T("מנה {0}", [s.slice(6)]);
    if (s.startsWith("packer:")) { const p = s.split(":"); return T("מכונת אריזה {0}", [p[1]]) + (p[2] ? ", " + p.slice(2).join(":") : ""); }
    if (s.startsWith("product_days:")) return T("כרטיס המוצר: {0} ימים", [s.split(":")[1]]);
    if (s === "today") return T("היום");
    if (s === "manual") return T("הוזן ידנית");
    return s;
  }
  function pickDate(k) {
    const d = F.dates, cur = d[k] || (k === "expires" ? addDays(d.produced, 1) : HOME.today);
    openSheet(`<h3>${esc(k === "produced" ? T("תאריך ייצור") : T("לשימוש עד"))}</h3>
      <div class="crt-dpick"><button class="btn ghost sq" data-n="-1">−1</button><input type="date" id="crt-di" value="${cur}" class="num">
        <button class="btn ghost sq" data-n="1">+1</button></div>
      ${k === "expires" ? `<div class="crt-quick">${[1, 2, 3, 7, 30, 90, 180, 365].map(n => `<button class="btn ghost" data-a="${n}">+${n}</button>`).join("")}</div>
        <p class="mut">${esc(T("+ימים מתאריך הייצור"))}</p>` : ""}
      <button class="btn amber crt-lg" id="crt-ds">${esc(T("שמור"))}</button>`);
    const inp = $("#crt-di");
    $$("#sheet [data-n]").forEach(b => b.onclick = () => (inp.value = addDays(inp.value || cur, +b.dataset.n)));
    $$("#sheet [data-a]").forEach(b => b.onclick = () => (inp.value = addDays(d.produced, +b.dataset.a)));
    $("#crt-ds").onclick = () => { if (!inp.value) return; d[k] = inp.value; d.src[k] = "manual"; closeSheet(); drawMain(); tick(); };
  }
  async function doPrint() {
    const btn = $("#crt-print-b"); if (btn) { btn.dataset.busy = "1"; btn.disabled = true; btn.textContent = T("מדפיס…"); }
    const d = F.dates, info = F.info, b = bottom(), net = Math.round(productNet());
    const label = {store: STORE.name || "", maker: "יצרן: " + (STORE.name || ""), kosher: info.kosher, storage: info.storage,
                   storage_text: info.storage_text, batch: info.batch && info.batch.batch_no};
    const json = {client_id: F.client_id, plu: F.plu, name: info.name, net_g: net, tray_n: F.no_trays ? null : F.tray_n,
                  tray_n_source: F.no_trays ? "none" : (F.tray_src || "none"), bottom_g: b && b.g, tray_tare_g: F.no_trays ? null : trayG(),
                  produced_on: d.produced, expires_on: d.expires, dates_source: d.src, dates_confirmed: true,
                  batch_id: info.batch && info.batch.id, station: station(), label};
    let carton;
    try {
      const res = await rpc("carton_create", {p_store: S(), p_json: json});
      carton = res.carton; F.info.pending = res.pending;
    } catch (e) {
      if (!/fetch|network|Failed|offline/i.test(e.message)) { say(e.message); if (btn) { btn.dataset.busy = ""; btn.textContent = T("הדפס מדבקה"); printState(); } return; }
      // בלי רשת: מספר מהבלוק של העמדה, הדפסה עכשיו, קליטה כשהרשת חוזרת
      const ser = takeSerial();
      if (!ser) { say(T("אין רשת ואין מספרים שמורים לעמדה – אי אפשר להדפיס")); if (btn) { btn.dataset.busy = ""; btn.textContent = T("הדפס מדבקה"); printState(); } return; }
      json.serial = ser;
      const q = LS.get("queue", []); q.push({store: S(), json}); LS.set("queue", q);
      carton = {serial: ser, plu: F.plu, name: info.name, net_g: net, tray_n: json.tray_n, produced_on: d.produced, expires_on: d.expires,
                barcode: localBarcode(null, F.plu, d.produced, d.expires, net, ser), label, offline: true};
    }
    printLabel(labelFrom(carton, info));
    // הקרטון הבא מאותו מוצר: אותם תאריכים (כבר אושרו), אותה תחתית
    F.last = carton; F.lastNet = net; F.waitEmpty = true; F.client_id = uuid(); F.tray_src = null;
    if (HOME) { HOME.today_n++; HOME.today_kg = +HOME.today_kg + net / 1000; }
    drawMain(); tick();
  }

  /* =================================================================================
     יציאת קרטון
     ================================================================================= */
  let OUTLIST = [];
  function outView() {
    const v = $("#v");
    v.innerHTML = `<div class="crt"><div class="crt-prod"><a class="link" href="#carton${F ? ":p=" + F.plu : ""}">${esc(T("← העמדה"))}</a><h2>${esc(T("יציאת קרטון"))}</h2></div>
      <form id="crt-of" class="crt-search"><input id="crt-oq" autocomplete="off" placeholder="${esc(T("סרוק את מדבקת הקרטון"))}"><button class="btn">${esc(T("חפש"))}</button></form>
      <div id="crt-card"></div><div id="crt-ol"></div></div>`;
    const inp = $("#crt-oq"); setTimeout(() => inp.focus(), 50);
    $("#crt-of").onsubmit = e => { e.preventDefault(); find(inp.value); inp.value = ""; };
    const pre = LS.get("outscan", null); if (pre) { LS.set("outscan", null); find(pre); }
    drawList();
  }
  async function find(code) {
    const box = $("#crt-card"); if (!code) return;
    let r; try { r = await rpc("carton_find", {p_store: S(), p_code: code}); } catch (e) { box.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    if (!r.found) { box.innerHTML = `<p class="state bad">${esc(T("הקרטון לא נמצא – זה קרטון שלנו?"))}</p>`; return; }
    const c = r.carton;
    if (c.status !== "storage") {
      box.innerHTML = `<div class="card bad"><b data-noi18n>${esc(c.name)}</b><p>${esc(T("הקרטון יצא כבר ב-{0} על ידי {1}", [when(c.out_at), c.out_name || ""]))} (${esc(stName(c.status))})</p></div>`; return; }
    box.innerHTML = `<div class="card ${r.expired ? "bad" : r.older ? "wait" : "ok"} crt-ocard">
      <div class="crt-oh"><b data-noi18n>${esc(c.name)}</b><span class="num mut">${c.plu} · ${String(c.serial).padStart(8, "0")}</span></div>
      <div class="crt-ofacts"><span>${esc(T("משקל"))} <b class="num">${kg3(c.net_g)}</b></span><span>${esc(T("לשימוש עד"))} <b class="num">${dmy(c.expires_on)}</b></span>
        <span>${esc(T("במחסן מהמוצר"))}: <b class="num">${r.in_storage}</b></span></div>
      ${r.expired ? `<p class="state bad">${esc(T("פג תוקף!"))}</p>` : ""}
      ${r.older ? `<p class="state wait">${esc(T("יש קרטון ישן יותר מאותו מוצר: {0}, תוקף {1}", [String(r.older.serial).padStart(8, "0"), dmy(r.older.expires_on)]))}</p>` : ""}
      <div class="crt-obtns"><button class="btn amber crt-lg" data-to="shop">${esc(T("לחנות"))}</button>
        <button class="btn crt-lg" data-to="customer">${esc(T("ללקוח בחוץ"))}</button>
        ${HOME && HOME.admin ? `<button class="btn ghost crt-lg" data-to="waste">${esc(T("פסולת / פג תוקף"))}</button>` : ""}</div>
      <div id="crt-oref" hidden><input id="crt-orefi" placeholder="${esc(T("למי / מספר תעודה (לא חובה)"))}" value="${esc(LS.get("lastref", ""))}">
        <button class="btn amber" id="crt-ook">${esc(T("אישור"))}</button></div></div>`;
    box.querySelectorAll("[data-to]").forEach(b => b.onclick = async () => {
      const to = b.dataset.to;
      if (to === "customer") { $("#crt-oref").hidden = false; $("#crt-orefi").focus(); $("#crt-ook").onclick = () => out(c, to, $("#crt-orefi").value.trim()); return; }
      if (to === "waste") { const why = prompt(T("סיבה (חובה)")); if (!why || why.trim().length < 2) return; return out(c, to, null, why.trim()); }
      out(c, to);
    });
  }
  const stName = s => ({shop: T("לחנות"), customer: T("ללקוח"), waste: T("פסולת"), cancelled: T("בוטל"), storage: T("במחסן")}[s] || s);
  async function out(c, to, ref, why) {
    try {
      const r = await rpc("carton_out", {p_store: S(), p_code: c.barcode, p_to: to, p_ref: ref || null, p_reason: why || null});
      if (!r.ok && r.already) { say(T("הקרטון יצא כבר")); return; }
      if (ref) LS.set("lastref", ref);
      OUTLIST.unshift({serial: c.serial, name: c.name, plu: c.plu, net_g: c.net_g, exp: c.expires_on, to, ref: ref || ""});
      $("#crt-card").innerHTML = `<p class="state ok">${esc(T("נרשם: {0} – {1}", [c.name, stName(to)]))}</p>`;
      drawList();
    } catch (e) { say(e.message); }
  }
  function drawList() {
    const box = $("#crt-ol"); if (!box || !OUTLIST.length) return;
    const groups = {}; OUTLIST.forEach(x => { const k = x.to + "|" + x.ref; (groups[k] = groups[k] || []).push(x); });
    box.innerHTML = Object.entries(groups).map(([k, xs]) => {
      const [to, ref] = k.split("|"), tot = xs.reduce((s, x) => s + x.net_g, 0);
      return `<div class="card"><b>${esc(stName(to))}${ref ? " · " + esc(ref) : ""}</b>
        <table class="crt-tbl">${xs.map(x => `<tr><td data-noi18n>${esc(x.name)}</td><td class="num">${String(x.serial).padStart(8, "0")}</td><td class="num">${dmy(x.exp)}</td><td class="num">${kg3(x.net_g)}</td></tr>`).join("")}
        <tr class="tot"><td>${esc(T("סה\"כ"))} ${xs.length} ${esc(T("קרטונים"))}</td><td></td><td></td><td class="num">${kg3(tot)}</td></tr></table>
        <button class="btn ghost" data-copy="${esc(k)}">${esc(T("העתק רשימת משלוח"))}</button></div>`;
    }).join("");
    box.querySelectorAll("[data-copy]").forEach(b => b.onclick = () => {
      const xs = groups[b.dataset.copy];
      const txt = xs.map(x => `${x.name}\t${x.plu}\t${String(x.serial).padStart(8, "0")}\t${dmy(x.exp)}\t${kg3(x.net_g)}`).join("\n")
        + `\nסה"כ\t${xs.length} קרטונים\t\t\t${kg3(xs.reduce((s, x) => s + x.net_g, 0))}`;
      navigator.clipboard.writeText(txt).then(() => say(T("הועתק")));
    });
  }

  /* =================================================================================
     קרטוני היום: הדפס שוב / ביטול
     ================================================================================= */
  async function dayView() {
    const v = $("#v");
    v.innerHTML = `<div class="crt"><div class="crt-prod"><a class="link" href="#carton${F ? ":p=" + F.plu : ""}">${esc(T("← העמדה"))}</a><h2>${esc(T("קרטוני היום"))}</h2></div><div id="crt-dl"><p class="state wait">${esc(T("טוען…"))}</p></div></div>`;
    if (!HOME) try { HOME = await rpc("carton_home", {p_store: S()}); } catch (e) { /* */ }
    let rows; try { rows = await rpc("carton_day", {p_store: S(), p_day: null}); } catch (e) { $("#crt-dl").innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    $("#crt-dl").innerHTML = rows.length ? `<table class="crt-tbl crt-lg">${rows.map(c => `<tr class="${c.status === "cancelled" ? "x" : ""}">
        <td class="num">${String(c.serial).padStart(8, "0")}</td><td data-noi18n>${esc(c.name)}</td><td class="num">${kg3(c.net_g)}</td>
        <td class="num">${dmy(c.expires_on)}</td><td>${esc(stName(c.status))}</td><td class="mut">${esc(c.by_name || "")}</td>
        <td>${c.status !== "cancelled" ? `<button class="btn ghost" data-rp="${c.id}">${esc(T("הדפס שוב"))}</button>` : ""}
            ${HOME && HOME.admin && c.status === "storage" ? `<button class="btn ghost" data-cx="${c.id}">${esc(T("ביטול"))}</button>` : ""}</td></tr>`).join("")}</table>`
      : `<p class="mut">${esc(T("עוד לא נשקלו קרטונים היום"))}</p>`;
    $$("#crt-dl [data-rp]").forEach(b => b.onclick = async () => {
      try { const r = await rpc("carton_reprint", {p_store: S(), p_id: b.dataset.rp}); printLabel(labelFrom(r.carton, null)); } catch (e) { say(e.message); }
    });
    $$("#crt-dl [data-cx]").forEach(b => b.onclick = async () => {
      const why = prompt(T("סיבת הביטול (חובה)")); if (!why || why.trim().length < 2) return;
      try { await rpc("carton_cancel", {p_store: S(), p_id: b.dataset.cx, p_reason: why.trim()}); say(T("הקרטון בוטל")); dayView(); } catch (e) { say(e.message); }
    });
  }

  /* =================================================================================
     סיום אריזה של מוצר – מה נעשה ביתרה
     ================================================================================= */
  async function closeProductView(plu) {
    const v = $("#v");
    v.innerHTML = `<p class="state wait">${esc(T("טוען…"))}</p>`;
    let info; try { info = await rpc("carton_product", {p_store: S(), p_plu: +plu}); } catch (e) { v.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    const p = info.pending, trays = p.mode === "trays";
    const A = [["shop", T("שארית לחנות")], ["keep", T("נשאר במחסן להמשך")], ["waste", T("פסולת")], ["unknown", T("לא ידוע")]];
    const parts = {shop: 0, keep: 0, waste: 0, unknown: 0};
    v.innerHTML = `<div class="crt"><div class="crt-prod"><a class="link" href="#carton:p=${plu}">${esc(T("← חזרה"))}</a>
        <h2 data-noi18n>${esc(info.name)}</h2><span class="num mut">${plu}</span></div>
      <h3>${esc(T("סיום אריזה – מה נעשה ביתרה?"))}</h3>
      <div class="crt-pbar">${esc(T("יתרה"))}: <b class="num">${trays ? p.n + " " + T("מגשים") : kg3(p.kg * 1000) + " " + T("ק\"ג") + " · " + p.n + " " + T("מגשים")}</b></div>
      ${!p.labels ? `<p class="mut">${esc(T("אין מגשי מכונה ממתינים. אפשר לרשום שארית לחנות (ארוז ביד) – במגשים או בק\"ג."))}</p>` : ""}
      <div class="crt-parts">${A.map(([k, t]) => `<div class="crt-part"><span>${esc(t)}</span>
        <button class="btn ghost sq" data-k="${k}" data-d="-1">−</button><b class="num" id="crt-p-${k}">0</b><button class="btn ghost sq" data-k="${k}" data-d="1">+</button>
        <span class="mut">${esc(T("מגשים"))}</span>${!p.labels && k === "shop" ? ` <input id="crt-shopkg" class="num crt-kg" inputmode="decimal" placeholder="${esc(T("או ק\"ג"))}">` : ""}</div>`).join("")}</div>
      ${p.labels ? `<button class="btn ghost" id="crt-allshop">${esc(T("הכול לחנות"))}</button>` : ""}
      <input id="crt-note" placeholder="${esc(T("הערה (לא חובה)"))}">
      <div id="crt-sum" class="mut"></div>
      <button class="btn amber huge" id="crt-cls">${esc(T("שמור"))}</button></div>`;
    const draw = () => { A.forEach(([k]) => $("#crt-p-" + k).textContent = parts[k]);
      const used = parts.shop + parts.keep + parts.waste + parts.unknown;
      $("#crt-sum").textContent = p.labels ? T("חולקו {0} מתוך {1} מגשים", [used, p.n]) + (used < p.n ? " · " + T("השאר יישאר ממתין") : "") : ""; };
    v.querySelectorAll("[data-k]").forEach(b => b.onclick = () => { parts[b.dataset.k] = Math.max(0, parts[b.dataset.k] + +b.dataset.d); draw(); });
    const all = $("#crt-allshop"); if (all) all.onclick = () => { parts.shop = p.n; parts.keep = parts.waste = parts.unknown = 0; draw(); };
    draw();
    $("#crt-cls").onclick = async () => {
      const kgShop = $("#crt-shopkg") ? parseFloat(($("#crt-shopkg").value || "").replace(",", ".")) : 0;
      const list = A.map(([k]) => ({answer: k, n: parts[k], kg: k === "shop" && kgShop > 0 ? kgShop : 0})).filter(x => x.n > 0 || x.kg > 0);
      if (!list.length) return say(T("לבחור כמה מגשים לכל תשובה"));
      try {
        const r = await rpc("carton_pack_close", {p_store: S(), p_plu: +plu, p_parts: list, p_note: $("#crt-note").value.trim() || null});
        say(r.parts.some(x => x.answer === "unknown") ? T("נשמר – ההפרש נשלח למנהל") : T("נשמר"));
        location.hash = "#carton";
      } catch (e) { say(e.message); }
    };
  }

  /* =================================================================================
     הגדרות העמדה
     ================================================================================= */
  async function setView() {
    const v = $("#v");
    if (!HOME) try { HOME = await rpc("carton_home", {p_store: S()}); } catch (e) { v.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    const c = SC.cfg();
    v.innerHTML = `<div class="crt"><div class="crt-prod"><a class="link" href="#carton${F ? ":p=" + F.plu : ""}">${esc(T("← העמדה"))}</a><h2>${esc(T("ראש השקילה"))}</h2></div>
      ${scaleHtml(false)}
      <div class="crt-row"><button class="btn amber" id="crt-con">${esc(T("חבר ראש שקילה"))}</button>
        <label><input type="checkbox" id="crt-mk" ${c.mock ? "checked" : ""}> ${esc(T("משקל הדגמה (בלי ראש שקילה)"))}</label></div>
      <details><summary>${esc(T("הגדרות תקשורת (טכנאי)"))}</summary>
        <div class="crt-form"><label>${esc(T("מהירות"))} <input id="crt-baud" class="num" value="${esc(c.baud)}"></label>
        <label>${esc(T("תבנית משקל"))} <input id="crt-rx" class="num" dir="ltr" value="${esc(c.rx)}"></label>
        <label>${esc(T("סימן יציב"))} <input id="crt-srx" class="num" dir="ltr" value="${esc(c.stableRx)}"></label>
        <label>${esc(T("סימן לא יציב"))} <input id="crt-urx" class="num" dir="ltr" value="${esc(c.unstableRx)}"></label>
        <label>${esc(T("יחידה כשאין"))} <select id="crt-unit"><option ${c.unit === "kg" ? "selected" : ""}>kg</option><option ${c.unit === "g" ? "selected" : ""}>g</option></select></label>
        <label>${esc(T("פקודת בקשה"))} <input id="crt-poll" class="num" dir="ltr" value="${esc(c.poll)}" placeholder="W\\r\\n"></label>
        <button class="btn" id="crt-scs">${esc(T("שמור וחבר מחדש"))}</button></div>
        <div class="mut">${esc(T("מה המשקל שולח"))}: <span class="num" id="crt-bytes">0</span> ${esc(T("בתים"))}</div>
        <pre class="crt-raw" id="crt-raw" dir="ltr"></pre></details>
      <p class="mut">${esc(T("פרטי המוצרים (מגש, משקל מגש, ימי תוקף, כשרות) – מכרטיס המוצר. אין כאן הגדרות מוצר."))}</p>
      <p class="mut">${esc(T("עמדה"))}: <span data-noi18n>${esc(station())}</span> · ${esc(T("מספרים שמורים לעבודה בלי רשת"))}: <span class="num">${(() => { const b = LS.get("block", null); return b ? Math.max(0, b.to - b.next + 1) : 0; })()}</span></p>
      </div>`;
    bindScale(v);
    $("#crt-con").onclick = async () => { const c2 = SC.cfg(); c2.mock = false; LS.set("scale", c2); SC.mock = false;
      if (!(await SC.connect(true))) say(SC.err || T("החיבור נכשל")); };
    $("#crt-mk").onchange = e => { const c2 = SC.cfg(); c2.mock = e.target.checked; LS.set("scale", c2); if (c2.mock) SC.startMock(); else SC.mock = false; setView(); };
    $("#crt-scs").onclick = () => { LS.set("scale", Object.assign(SC.cfg(), {baud: +$("#crt-baud").value || 9600, rx: $("#crt-rx").value, stableRx: $("#crt-srx").value,
      unstableRx: $("#crt-urx").value, unit: $("#crt-unit").value, poll: $("#crt-poll").value}));
      if (SC.port) SC.connect(false).then(ok => say(ok ? T("נשמר וחובר מחדש") : (SC.err || T("החיבור נכשל")))); else say(T("נשמר")); };
    const rawT = setInterval(() => {
      const r = $("#crt-raw"); if (!r) return clearInterval(rawT);
      $("#crt-bytes").textContent = SC.bytes + (SC.port && SC.info ? " · " + SC.info + " · " + (SC.cfg().baud) : "");
      r.textContent = SC.port ? (SC.raw.join("").slice(-600) || T("מחובר – לא הגיע כלום מהמשקל")) : T("לא מחובר");
    }, 500);
  }

  /* =================================================================================
     ניתוב
     ================================================================================= */
  function view(arg) {
    if (typeof camStop === "function") camStop();
    const a = arg || "";
    if (a === "out") return outView();
    if (a === "day") return dayView();
    if (a === "set") return setView();
    if (a.startsWith("p=")) return stationView(a.slice(2));
    if (a.startsWith("close=")) return closeProductView(a.slice(6));
    return stationView(null);
  }
  registerModule({key: "carton", title: "עמדת קרטונים", desc: "שקילת קרטונים, מדבקה ויציאה מהמלאי", view});
})();
