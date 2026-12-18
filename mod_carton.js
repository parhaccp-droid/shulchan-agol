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
                            unit: "kg", poll: "", mock: false, src: "serial"}, LS.get("scale", {}));   // src: serial = כבל למחשב, net = דרך החנות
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
    live() { return this.mock || ((this.port || this.net) && Date.now() - this.at < 3000); },
    /* ---- דרך החנות: ראש שקילה במתאם רשת, הסוכן במחשב בחנות קורא אותו; העמדה שואלת אותו ב-HTTPS ברשת החנות ---- */
    net: false, netRun: false,
    netCfg() { return LS.get("net", {}); },
    async netCall(path, opt = {}) {
      const n = this.netCfg(); if (!n.base) throw new Error(T("לא הוגדרה כתובת המחשב בחנות"));
      const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), opt.timeout || 4000);
      try {
        const r = await fetch("https://" + n.base + path, {method: opt.body ? "POST" : "GET", signal: ctl.signal, cache: "no-store",
          headers: Object.assign({"Content-Type": "application/json"}, n.token && !opt.noAuth ? {Authorization: "Bearer " + n.token} : {}),
          body: opt.body ? JSON.stringify(opt.body) : undefined});
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { const e = new Error(j.error || ("HTTP " + r.status)); e.status = r.status; throw e; }
        return j;
      } catch (e) {
        if (e.name === "AbortError") throw new Error(T("המחשב בחנות לא עונה – לבדוק שהעמדה מחוברת לרשת של החנות"));
        if (e instanceof TypeError) throw new Error(T("אין חיבור למחשב בחנות ({0}) – לבדוק את הרשת, ושאישור החנות מותקן במכשיר", [n.base]));
        throw e;
      } finally { clearTimeout(tm); }
    },
    async netLoop() {
      if (this.netRun) return; this.netRun = true; this.net = true; this.bytes = 0; this.raw = [];
      const wait = ms => new Promise(r => setTimeout(r, ms));
      while (this.cfg().src === "net" && !this.mock && this.netCfg().token) {
        try {
          const n = this.netCfg();
          const r = await this.netCall("/station/weight" + (n.scale ? "?scale=" + encodeURIComponent(n.scale) : ""), {timeout: 2500});
          this.bytes++; this.raw = [JSON.stringify({g: r.g, st: r.dev_stable, age: r.age_ms, live: r.live})];
          if (r.live && r.g != null) { this.err = ""; this.set(r.g, r.dev_stable); }
          else { this.err = r.connected ? T("ראש השקילה מחובר למתאם אבל לא שולח משקל") : T("ראש השקילה לא מחובר למתאם ברשת") + (r.err ? " (" + r.err + ")" : ""); this.emit(); }
        } catch (e) { this.err = e.message; this.raw = [e.message]; this.emit(); await wait(e.status === 401 ? 5000 : 1500); }
        await wait(250);
      }
      this.netRun = false; this.net = false; this.emit();
    },
  };
  (async () => {   // חיבור אוטומטי: דרך החנות, או לפורט שכבר אושר בכרום
    if (SC.cfg().mock) return SC.startMock();
    if (SC.cfg().src === "net") return SC.netLoop();
    if ("serial" in navigator && (await navigator.serial.getPorts()).length) SC.connect(false);
  })();
  /* חיבור מחדש לבד (אפי 15/12: "למה בכל התחברות צריך להתחבר לראש שקילה?"): כשהכבל חוזר, וכל 10 שנ' כשאין חיבור –
     לפורט שכרום כבר מכיר (אושר פעם אחת, או מותר במדיניות SerialAllowUsbDevicesForUrls במחשב העמדה). בלי חלון בחירה. */
  if ("serial" in navigator) {
    const again = async () => {
      const c = SC.cfg(); if (c.mock || c.src === "net" || SC.port || SC.busy) return;
      if (!(await navigator.serial.getPorts()).length) return;
      SC.busy = true; try { await SC.connect(false); } finally { SC.busy = false; }
    };
    navigator.serial.addEventListener("connect", () => setTimeout(again, 500));
    navigator.serial.addEventListener("disconnect", () => { if (SC.port) SC.close().catch(() => {}); });
    setInterval(again, 10000);
  }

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
  const P128 = P;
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
  // ברקוד ארוך (כמו במדבקות היבוא, 0212 private.ctn_long_code): ברקוד המוצר 13 + נטו 5 (ק"ג × 100)
  function longCode(L) {
    const d = String(L.barcode || "").replace(/\D/g, "");
    const p13 = d.startsWith("019") ? d.slice(3, 15) + gs1chk(d.slice(3, 15)) : String(L.plu).padStart(13, "0");
    return p13 + String(Math.min(99999, Math.round((+L.net_g || 0) / 10))).padStart(5, "0");
  }

  /* ---- QR (מצב בתים, גרסאות 1–10, תיקון שגיאות L/M) – בלי ספרייה חיצונית, עובד גם בלי רשת ---- */
  const QR_EC = {   // [סה"כ מילים, מילות תיקון לבלוק, [[בלוקים, מילות נתונים], ...]]
    M: [null, [26, 10, [[1, 16]]], [44, 16, [[1, 28]]], [70, 26, [[1, 44]]], [100, 18, [[2, 32]]], [134, 24, [[2, 43]]],
        [172, 16, [[4, 27]]], [196, 18, [[4, 31]]], [242, 22, [[2, 38], [2, 39]]], [292, 22, [[3, 36], [2, 37]]], [346, 26, [[4, 43], [1, 44]]]],
    L: [null, [26, 7, [[1, 19]]], [44, 10, [[1, 34]]], [70, 15, [[1, 55]]], [100, 20, [[1, 80]]], [134, 26, [[1, 108]]],
        [172, 18, [[2, 68]]], [196, 20, [[2, 78]]], [242, 24, [[2, 97]]], [292, 30, [[2, 116]]], [346, 18, [[2, 68], [2, 69]]]]};
  const QR_ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  function gfMul(a, b) { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((b >>> i) & 1) * a; } return z & 255; }
  function rsEc(data, n) {
    const div = new Array(n).fill(0); div[n - 1] = 1; let root = 1;
    for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) { div[j] = gfMul(div[j], root); if (j + 1 < n) div[j] ^= div[j + 1]; } root = gfMul(root, 2); }
    const r = new Array(n).fill(0);
    data.forEach(b => { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= gfMul(c, f); }); });
    return r;
  }
  function qrMatrix(text, prefer = "M") {
    const bytes = [...new TextEncoder().encode(text)];
    let ver = 0, ecl = prefer;
    const fits = (e, v) => { const t = QR_EC[e][v]; const dataN = t[2].reduce((s, [n, k]) => s + n * k, 0); return 4 + (v < 10 ? 8 : 16) + 8 * bytes.length <= dataN * 8; };
    const first = e => { for (let v = 1; v <= 10; v++) if (fits(e, v)) return v; return 0; };
    const vm = first("M"), vl = first("L");   // M כשנכנס עד גרסה 3 (קטן בתיבה), אחרת L
    if (prefer === "M" && vm && vm <= 3) { ver = vm; ecl = "M"; } else if (vl) { ver = vl; ecl = "L"; } else if (vm) { ver = vm; ecl = "M"; }
    if (!ver) throw new Error("QR: התוכן ארוך מדי");
    const [, ecN, groups] = QR_EC[ecl][ver], dataN = groups.reduce((s, [n, k]) => s + n * k, 0);
    // ביטים: 0100 + אורך + בתים + סיום + ריפוד
    const bits = []; const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
    put(4, 4); put(bytes.length, ver < 10 ? 8 : 16); bytes.forEach(b => put(b, 8));
    put(0, Math.min(4, dataN * 8 - bits.length)); while (bits.length % 8) bits.push(0);
    const cw = []; for (let i = 0; i < bits.length; i += 8) cw.push(bits.slice(i, i + 8).reduce((a, b) => a * 2 + b, 0));
    for (let p = 0; cw.length < dataN; p++) cw.push(p % 2 ? 0x11 : 0xEC);
    // בלוקים + תיקון שגיאות, שזורים
    const blocks = []; let at = 0;
    groups.forEach(([n, k]) => { for (let i = 0; i < n; i++) { const d = cw.slice(at, at + k); at += k; blocks.push([d, rsEc(d, ecN)]); } });
    const all = [], maxK = Math.max(...blocks.map(b => b[0].length));
    for (let i = 0; i < maxK; i++) blocks.forEach(b => { if (i < b[0].length) all.push(b[0][i]); });
    for (let i = 0; i < ecN; i++) blocks.forEach(b => all.push(b[1][i]));
    // מטריצה
    const N = 17 + 4 * ver, M = [...Array(N)].map(() => new Array(N).fill(false)), F = [...Array(N)].map(() => new Array(N).fill(false));
    const set = (x, y, v) => { M[y][x] = v; F[y][x] = true; };
    const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= N || y >= N) continue; const d = Math.max(Math.abs(dx), Math.abs(dy)); set(x, y, d !== 2 && d !== 4); } };
    for (let i = 0; i < N; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    finder(3, 3); finder(N - 4, 3); finder(3, N - 4);
    const al = QR_ALIGN[ver];
    al.forEach((a, i) => al.forEach((b, j) => { if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(a + dx, b + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }));
    const fmtBits = mask => { const data = ({L: 1, M: 0}[ecl] << 3) | mask; let r = data; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537); return ((data << 10) | r) ^ 0x5412; };
    const drawFmt = mask => { const b = fmtBits(mask), g = i => ((b >>> i) & 1) === 1;
      for (let i = 0; i <= 5; i++) set(8, i, g(i)); set(8, 7, g(6)); set(8, 8, g(7)); set(7, 8, g(8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, g(i));
      for (let i = 0; i < 8; i++) set(N - 1 - i, 8, g(i)); for (let i = 8; i < 15; i++) set(8, N - 15 + i, g(i)); set(8, N - 8, true); };
    drawFmt(0);
    if (ver >= 7) { let r = ver; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25); const b = (ver << 12) | r;
      for (let i = 0; i < 18; i++) { const v = ((b >>> i) & 1) === 1, a = N - 11 + i % 3, c = Math.floor(i / 3); set(a, c, v); set(c, a, v); } }
    let k = 0;
    for (let right = N - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < N; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j, y = ((right + 1) & 2) === 0 ? N - 1 - vert : vert;
        if (!F[y][x] && k < all.length * 8) { M[y][x] = ((all[k >>> 3] >>> (7 - (k & 7))) & 1) === 1; k++; }
      }
    }
    const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => x * y % 2 + x * y % 3 === 0,
      (x, y) => (x * y % 2 + x * y % 3) % 2 === 0, (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0];
    const apply = m => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (!F[y][x] && MASKS[m](x, y)) M[y][x] = !M[y][x]; };
    const penalty = () => { let p = 0, dark = 0;
      for (let y = 0; y < N; y++) for (let r = 0; r < 2; r++) { let run = 1;
        for (let x = 1; x <= N; x++) { const a = r ? M[x - 1] && M[x - 1][y] : M[y][x - 1], b = x < N ? (r ? M[x][y] : M[y][x]) : null;
          if (b === a) run++; else { if (run >= 5) p += run - 2; run = 1; } } }
      for (let y = 0; y < N - 1; y++) for (let x = 0; x < N - 1; x++) { const c = M[y][x]; if (c === M[y][x + 1] && c === M[y + 1][x] && c === M[y + 1][x + 1]) p += 3; }
      M.forEach(r => r.forEach(v => { if (v) dark++; })); return p + Math.floor(Math.abs(dark * 20 - N * N * 10) / (N * N)) * 10; };
    let best = 0, bestP = Infinity;
    for (let m = 0; m < 8; m++) { apply(m); drawFmt(m); const p = penalty(); if (p < bestP) { bestP = p; best = m; } apply(m); }
    apply(best); drawFmt(best);
    return M;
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
  /* ---- הגדרות הדפסה: חלון הדפסה של הדפדפן / מדפסת תוויות דרך החנות (ZPL); גודל 100×150 או 99×80 ---- */
  // rotate = סיבוב המדבקה במעלות עם כיוון השעון: 0 / 90 / 180 / 270 (פעם true = 90)
  const PR = {cfg: () => { const c = Object.assign({mode: "browser", size: "99x80", rotate: 0}, LS.get("print", {}));
                           c.rotate = c.rotate === true ? 90 : ([0, 90, 180, 270].includes(+c.rotate) ? +c.rotate : 0); return c; }};
  const SIZES = {"100x150": [100, 150], "99x80": [99, 80]};

  // המדבקה כתמונה בנקודות המדפסת (8 נק'/מ"מ = 203dpi): אותה תמונה לתצוגה, לחלון ההדפסה ול-ZPL
  // 99×80 = הגליל של מכונת האריזה 012 (מודפס מראש: לוגו, תיבות, עיגולי נתרן/שומן רווי). כל נתון בתיבה שלו,
  // והעיגולים מכוסים בשחור (כמו שהמכונה עושה למוצר בלי סימון). תיבות בנקודות (8 לכל מ"מ), לפי packer_012_ALL.
  const ROLL = {name: [186, 18, 592, 122], sub: [186, 142, 592, 40], qr: [186, 195, 115, 120], dates: [311, 195, 122, 120],
                info: [186, 326, 247, 299], net: [445, 195, 333, 274], code: [445, 479, 160, 146], kosher: [611, 479, 167, 146],
                cover: [[20, 139, 157, 141], [20, 282, 157, 141]], coverKey: ["נתרן", "שומן רווי"]};
  async function rollCanvas(L) {
    const W = 792, H = 640, HEB = '"IBM Plex Sans Hebrew", Arial, sans-serif', MONO = '"IBM Plex Mono", "Courier New", monospace';
    try { await Promise.all([`700 40px ${HEB}`, `400 20px ${HEB}`, `700 40px ${MONO}`].map(f => document.fonts.load(f))); } catch (e) { /* גופן חלופי */ }
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const x = cv.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, W, H); x.fillStyle = "#000";
    const font = (w, px, fam) => { x.font = `${w} ${px}px ${fam || HEB}`; };
    const txt = (s, xx, y, align, mw, rtl = true) => { x.direction = rtl ? "rtl" : "ltr"; x.textAlign = align; x.fillText(s, xx, y, mw); };
    const fitPx = (s, w, px, min, mw, fam) => { let p = px; font(w, p, fam); while (p > min && x.measureText(s).width > mw) { p -= 1; font(w, p, fam); } return p; };
    const wrap = (s, mw) => { const out = []; let line = "";
      String(s).split(/\s+/).forEach(wd => { const t = line ? line + " " + wd : wd; if (x.measureText(t).width > mw && line) { out.push(line); line = wd; } else line = t; });
      if (line) out.push(line); return out; };
    const P = 8;   // ריווח פנימי בתיבה
    // הסמל האדום (0214): העיגול נשאר פתוח רק כשהמוצר "גבוה" בו (המתכון / הערכים בכרטיס). בלי מידע – מכוסה כמו קודם.
    const red = Array.isArray(L.red) ? L.red : [];
    ROLL.cover.forEach(([a, b, w, h], i) => { if (!red.includes(ROLL.coverKey[i])) x.fillRect(a, b, w, h); });
    // שם המוצר: הכי גדול שנכנס בתיבה (קריא מרחוק במקפיא) – שורה אחת, ואם ארוך – שתי שורות
    { const [bx, by, bw, bh] = ROLL.name, name = String(L.name || ""), mw = bw - 2 * P;
      const one = fitPx(name, 700, 104, 20, mw);
      if (one >= 58) txt(name, bx + bw - P, by + bh / 2 + one * 0.36, "right", mw);
      else { let p = 56, ls; for (; p >= 30; p -= 2) { font(700, p); ls = wrap(name, mw); if (ls.length <= 2 && ls.every(s => x.measureText(s).width <= mw)) break; }
             const lh = p * 1.05, y0 = by + (bh - 2 * lh) / 2 + p * 0.85;
             ls.slice(0, 2).forEach((s, i) => txt(s, bx + bw - P, y0 + i * lh, "right", mw)); } }
    // מתחת לקו (אפי 15/12): הווריאציה מודגשת + הסוג שלה ("תפזורת · כ־230 גרם מנה"). הקוד והאצווה – בתיבת קוד המוצר למטה
    { const [bx, by, bw] = ROLL.sub, R = bx + bw - P, mw = bw - 2 * P;
      if (L.spec) { fitPx(String(L.spec), 700, 30, 16, mw * 0.55); const sw = Math.min(mw * 0.55, x.measureText(String(L.spec)).width);
                    txt(String(L.spec), R, by + 30, "right", mw * 0.55);
                    if (L.spec_type) { fitPx("   ·   " + L.spec_type, 400, 24, 14, mw - sw); txt("   ·   " + L.spec_type, R - sw, by + 30, "right", mw - sw); } }
      else if (L.spec_type) { font(400, 24); txt(L.spec_type, R, by + 30, "right", mw); } }
    // QR: הברקוד המלא של הקרטון (ייצור, תוקף, משקל, קוד מוצר, מספר קרטון)
    { const [bx, by, bw, bh] = ROLL.qr, q = qrMatrix(L.barcode), n = q.length, m = Math.floor(Math.min(bw, bh) - 12) / n | 0 || 1;
      const ox = bx + Math.round((bw - n * m) / 2), oy = by + Math.round((bh - n * m) / 2);
      q.forEach((row, yy) => row.forEach((v, xx) => { if (v) x.fillRect(ox + xx * m, oy + yy * m, m, m); })); }
    // תאריכים
    { const [bx, by, bw] = ROLL.dates, cx = bx + bw / 2;
      font(400, 17); txt("תאריך ייצור", cx, by + 22, "center", bw - 8);
      font(700, 25, MONO); txt(dmy(L.produced_on).replace(/\//g, "."), cx, by + 52, "center", bw - 10, false);
      font(400, 17); txt("לשימוש עד", cx, by + 80, "center", bw - 8);
      font(700, 25, MONO); txt(dmy(L.expires_on).replace(/\//g, "."), cx, by + 110, "center", bw - 10, false); }
    // משקל נטו + מגשים/קרטון + ברקוד ארוך (מוצר + משקל)
    { const [bx, by, bw, bh] = ROLL.net, R = bx + bw - P, cx = bx + bw / 2;
      font(400, 20); txt("משקל נטו", R, by + 26, "right", bw - 2 * P);
      const kg = kg3(L.net_g); font(700, 66, MONO); const kw = x.measureText(kg).width; font(700, 28); const uw = x.measureText('ק"ג').width + 12;
      const sx = cx - (kw + uw) / 2;
      font(700, 66, MONO); txt(kg, sx, by + 92, "left", kw + 2, false); font(700, 28); txt('ק"ג', sx + kw + uw, by + 92, "right", uw);
      font(400, 20); txt(`${L.tray_n ? L.tray_n + " מגשים   ·   " : ""}קרטון ${String(L.serial).padStart(8, "0")}`, cx, by + 126, "center", bw - 2 * P);
      // Code 128 רגיל (בלי FNC1), כמו הברקוד בן 18 הספרות במדבקות היבוא
      const code = longCode(L), codes = [105]; for (let i = 0; i < code.length; i += 2) codes.push(+code.slice(i, i + 2));
      { let sum = codes[0]; for (let i = 1; i < codes.length; i++) sum += codes[i] * i; codes.push(sum % 103, 106); }
      const mods = codes.reduce((s, c) => s + [...P128[c]].reduce((a, d) => a + +d, 0), 0);
      const mw = Math.max(1, Math.min(3, Math.floor((bw - 2 * P - 20) / mods)));
      const top = by + 140, bot = by + bh - 34; let bxx = Math.round(cx - mods * mw / 2);
      // L.bwr = הקטנת פס בנקודות (דרך חלון ההדפסה של Windows הפסים "מתנפחים" ומתחברים – אפי 15/12)
      codes.forEach(c => { const pt = P128[c]; for (let i = 0; i < pt.length; i++) { const wd = +pt[i] * mw; if (i % 2 === 0) x.fillRect(bxx, top, Math.max(1, wd - (L.bwr || 0)), bot - top); bxx += wd; } });
      font(400, 18, MONO); txt(code, cx, by + bh - 12, "center", bw - 2 * P, false); }
    // אחסון + יצרן
    { const [bx, by, bw, bh] = ROLL.info, R = bx + bw - P, mw = bw - 2 * P;
      const frozen = /קפוא|frozen/i.test((L.storage || "") + " " + (L.storage_text || "") + " " + (L.name || ""));
      let y = by + P;
      // הכותרת בפס שחור: השם השני של המוצר כמו על המגש ("מוצר בשר בקר טחון קפוא מתובל"); אין – "מוצר קפוא" לקפוא
      const head = String(L.name2 || "").trim() || (frozen ? "מוצר קפוא" : "");
      if (head) {
        const hp = fitPx(head, 700, 30, 19, mw - 12);
        let hl = [head], hh = 44;
        if (x.measureText(head).width > mw - 12) { font(700, 24); hl = wrap(head, mw - 12).slice(0, 2); hh = 64; }
        x.fillRect(bx + P, y, mw, hh); x.fillStyle = "#fff";
        if (hl.length === 1) { font(700, hp); txt(head, bx + bw / 2, y + 22 + hp * 0.36, "center", mw - 12); }
        else hl.forEach((s, i) => txt(s, bx + bw / 2, y + 27 + i * 28, "center", mw - 12));
        x.fillStyle = "#000"; y += hh + 12;
      }
      // המלל של המוצר כמו על המגש (רכיבים, אחסון, אזהרות) – הכי גדול שנכנס בתיבה; אין → הוראת האחסון מהכרטיס
      const iso2 = s => String(s).replace(/-?\d+(?:[.,–-]\d+)?\s*°C/g, m => "⁦" + m + "⁩");   // טמפרטורה משמאל לימין
      let paras = (L.reg || []).filter(Boolean).map(iso2);
      if (!paras.length) { const st = L.storage_text || (frozen ? "לשמור בהקפאה -18°C עד השימוש. אין להפשיר ולהקפיא שנית." : ""); if (st) paras = [iso2(st)]; }
      // ההודעות המיוחדות ("הוכשר והומלח כדין") – מתחת ללוגו הכשרות (אפי 15/12); היצרן כבר מודפס בגליל
      const makerPx = 17, makerLines = [];
      const room = by + bh - P - y - makerLines.length * (makerPx + 4) - (makerLines.length ? 6 : 0);
      let px = 21, lay = [];
      for (; px >= 10; px--) {
        font(px >= 16 ? 700 : 400, px); lay = []; let hh = 0;
        paras.forEach((p, i) => { wrap(p, mw).forEach(s => { lay.push(s); hh += px + 4; }); if (i < paras.length - 1) { lay.push(""); hh += 4; } });
        if (hh <= room) break;
      }
      font(px >= 16 ? 700 : 400, px);
      lay.forEach(s => { if (s) { txt(s, R, y + px, "right", mw); y += px + 4; } else y += 4; });
      if (makerLines.length) { font(700, makerPx); let my = by + bh - P - makerLines.length * (makerPx + 4) + makerPx; makerLines.forEach(s => { txt(s, R, my, "right", mw); my += makerPx + 4; }); } }
    // קוד מוצר בגדול + האצווה מתחתיו
    { const [bx, by, bw, bh] = ROLL.code, cx = bx + bw / 2;
      font(400, 18); txt("קוד מוצר", cx, by + 24, "center", bw - 8);
      const yc = L.batch ? by + 82 : by + bh / 2 + 34;
      fitPx(String(L.plu), 700, L.batch ? 50 : 56, 24, bw - 16, MONO); txt(String(L.plu), cx, yc, "center", bw - 16, false);
      if (L.batch) { font(400, 16); txt("אצווה", cx, by + bh - 34, "center", bw - 8);
                     fitPx(String(L.batch), 700, 22, 12, bw - 12, MONO); txt(String(L.batch), cx, by + bh - 10, "center", bw - 12, false); } }
    // כשרות: לוגו הרבנות (0214, כמו על המגש); אין לוגו – המילה במסגרת
    const logo = L.kosher && L.kosher_logo ? await new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = L.kosher_logo; }) : null;
    // מתחת ללוגו: ההודעות המיוחדות של המוצר ("הוכשר והומלח כדין") – עד שתי שורות
    const notes = (Array.isArray(L.notes) ? L.notes : []).filter(Boolean).join(" ");
    const [kx, ky, kw, kh] = ROLL.kosher;
    let nl = [], npx = 17;
    if (notes) { for (; npx >= 12; npx--) { font(700, npx); nl = wrap(notes, kw - 12); if (nl.length <= 2 && nl.every(t => x.measureText(t).width <= kw - 12)) break; } nl = nl.slice(0, 2); }
    const lh = nl.length ? nl.length * (npx + 3) + 6 : 0, lby = ky + 6, lbh = kh - 12 - lh;
    if (logo) { const sc = Math.min((kw - 14) / logo.width, lbh / logo.height);
      const w = logo.width * sc, h = logo.height * sc; x.imageSmoothingEnabled = true;
      x.drawImage(logo, kx + (kw - w) / 2, lby + (lbh - h) / 2, w, h); }
    else if (L.kosher) { const cx = kx + kw / 2, p = fitPx(L.kosher, 700, nl.length ? 40 : 48, 20, kw - 50);
      const tw = x.measureText(L.kosher).width + 30, th = p + 26;
      x.lineWidth = 4; x.strokeRect(cx - tw / 2, lby + (lbh - th) / 2, tw, th); txt(L.kosher, cx, lby + (lbh + p * 0.72) / 2, "center", kw - 50); }
    if (nl.length) { font(700, npx); let ny = ky + kh - 6 - lh + 6 + npx; nl.forEach(t => { txt(t, kx + kw / 2, ny, "center", kw - 12); ny += npx + 3; }); }
    return cv;
  }
  async function labelCanvas(L, size) {
    if ((size || "99x80") === "99x80") return rollCanvas(L);
    const [wmm, hmm] = SIZES[size] || SIZES["99x80"], DP = 8;
    const W = wmm * DP, H = hmm * DP, M = 16, R = W - M, CW = W - 2 * M;
    const HEB = '"IBM Plex Sans Hebrew", Arial, sans-serif', MONO = '"IBM Plex Mono", "Courier New", monospace';
    try { await Promise.all([`700 40px ${HEB}`, `400 20px ${HEB}`, `700 40px ${MONO}`].map(f => document.fonts.load(f))); } catch (e) { /* גופן חלופי */ }
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const x = cv.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, W, H); x.fillStyle = "#000"; x.strokeStyle = "#000";
    const font = (w, px, fam) => { x.font = `${w} ${px}px ${fam || HEB}`; };
    const tR = (s, xr, y, mw) => { x.direction = "rtl"; x.textAlign = "right"; x.fillText(s, xr, y, mw); };
    const tL = (s, xl, y, mw) => { x.direction = "ltr"; x.textAlign = "left"; x.fillText(s, xl, y, mw); };
    const tC = (s, xc, y, mw, rtl = true) => { x.direction = rtl ? "rtl" : "ltr"; x.textAlign = "center"; x.fillText(s, xc, y, mw); };
    const fit = (s, w, px, min, fam) => { let p = px; font(w, p, fam); while (p > min && x.measureText(s).width > CW) { p -= 2; font(w, p, fam); } return p; };
    const box = (x0, y0, w, h, lw = 3) => { x.lineWidth = lw; x.strokeRect(x0 + lw / 2, y0 + lw / 2, w - lw, h - lw); };
    const small = H < 900;                                   // 99×80 – צפוף יותר
    let y = M;
    // שורה עליונה: החנות + כשרות
    font(700, small ? 32 : 36); tR(L.store || "", R, y + 34, CW * 0.65);
    if (L.kosher) { font(700, small ? 28 : 32); const kw = x.measureText(L.kosher).width + 24; box(M, y, kw, 46); tC(L.kosher, M + kw / 2, y + 34, kw - 12); }
    y += 54; x.fillRect(M, y, CW, 4); y += 12;
    // שם המוצר: שורה אחת, ואם ארוך – שתיים
    const name = String(L.name || "");
    let p = fit(name, 700, small ? 58 : 66, 40);
    if (x.measureText(name).width > CW) {
      const words = name.split(/\s+/); let a = words.slice(), b = [];
      font(700, small ? 46 : 52);
      while (a.length > 1 && x.measureText(a.join(" ")).width > CW) b.unshift(a.pop());
      tR(a.join(" "), R, y + (small ? 44 : 50), CW); tR(b.join(" "), R, y + (small ? 92 : 104), CW); y += small ? 104 : 118;
    } else { tR(name, R, y + p, CW); y += p + 14; }
    // קוד + אצווה
    font(400, small ? 24 : 28); tR(`${L.plu}${L.batch ? "  ·  אצווה " + L.batch : ""}`, R, y + 24, CW); y += 36;
    // אחסון (פס שחור)
    const frozen = /קפוא|frozen/i.test((L.storage || "") + " " + (L.storage_text || "") + " " + name);
    const st = frozen ? "מוצר קפוא · לשמור בהקפאה -18°C · אין להפשיר ולהקפיא שנית" : (L.storage_text || "");
    if (st) { x.fillRect(M, y, CW, small ? 40 : 46); x.fillStyle = "#fff"; font(700, small ? 24 : 28); tC(st, W / 2, y + (small ? 29 : 33), CW - 16); x.fillStyle = "#000"; y += small ? 48 : 56; }
    // תאריכים + נטו
    const bh = small ? 100 : 120, g = 8, dw = Math.round(CW * 0.26), nw = CW - 2 * dw - 2 * g;
    const cell = (x0, w, k, v, vpx) => { box(x0, y, w, bh); font(400, small ? 20 : 24); tR(k, x0 + w - 10, y + (small ? 26 : 30), w - 16);
      font(700, vpx, MONO); tC(v, x0 + w / 2, y + bh - (small ? 16 : 20), w - 12, false); };
    cell(R - dw, dw, "תאריך ייצור", dmy(L.produced_on), small ? 38 : 44);
    cell(R - 2 * dw - g, dw, "לשימוש עד", dmy(L.expires_on), small ? 38 : 44);
    box(M, y, nw, bh, 5); font(400, small ? 20 : 24); tR('משקל נטו (ק"ג)', M + nw - 10, y + (small ? 26 : 30), nw - 16);
    font(700, small ? 62 : 72, MONO); tC(kg3(L.net_g), M + nw / 2, y + bh - (small ? 14 : 18), nw - 16, false);
    y += bh + 8;
    // קרטון / מגשים / יצרן
    font(400, small ? 22 : 26);
    tR(`קרטון ${String(L.serial).padStart(8, "0")}${L.tray_n ? "  ·  " + L.tray_n + " מגשים" : ""}${L.maker ? "  ·  " + L.maker : ""}`, R, y + 22, CW); y += 34;
    // ברקוד GS1-128: רוחב מודול שלם בנקודות (קריא בסורק), ממורכז
    const {segs, hri} = barcodeParts(L.barcode), codes = c128(segs);
    const mods = codes.reduce((s, c) => s + [...P[c]].reduce((a, d) => a + +d, 0), 0);
    const mw = Math.max(1, Math.min(4, Math.floor(CW / mods)));
    const hriY = H - M - 2, barBot = hriY - (small ? 26 : 30), barTop = Math.max(y + 4, barBot - (small ? 150 : 220));
    let bx = Math.round((W - mods * mw) / 2);
    codes.forEach(c => { const pt = P[c]; for (let i = 0; i < pt.length; i++) { const wd = +pt[i] * mw; if (i % 2 === 0) x.fillRect(bx, barTop, wd, barBot - barTop); bx += wd; } });
    font(400, small ? 22 : 24, MONO); tC(hri, W / 2, hriY, CW, false);
    return cv;
  }
  function rotated(cv, deg = 90) {   // סיבוב המדבקה לכיוון שהמדפסת מוציאה (אפי 15/12: לכל הכיוונים)
    if (!deg) return cv;
    if (deg !== 90) { const o = document.createElement("canvas"), side = deg === 180;
      o.width = side ? cv.width : cv.height; o.height = side ? cv.height : cv.width;
      const x = o.getContext("2d");
      if (side) { x.translate(o.width, o.height); x.rotate(Math.PI); } else { x.translate(0, o.height); x.rotate(-Math.PI / 2); }
      x.drawImage(cv, 0, 0); return o; }
    const o = document.createElement("canvas"); o.width = cv.height; o.height = cv.width;
    const x = o.getContext("2d"); x.translate(o.width, 0); x.rotate(Math.PI / 2); x.drawImage(cv, 0, 0); return o;
  }
  // ZPL: תמונה בשחור-לבן (^GFA) בדחיסת ASCII של זברה (חזרות, "," = סוף שורה ריק, ":" = כמו השורה הקודמת)
  function acs(s) {
    let o = "";
    for (let i = 0; i < s.length;) {
      let j = i; while (j < s.length && s[j] === s[i]) j++;
      let n = j - i;
      if (n > 1) { while (n >= 20) { const t = Math.min(400, Math.floor(n / 20) * 20); o += String.fromCharCode(102 + t / 20); n -= t; } if (n > 0) o += String.fromCharCode(70 + n); }
      o += s[i]; i = j;
    }
    return o;
  }
  function canvasZpl(cv) {
    const W = cv.width, H = cv.height, rb = Math.ceil(W / 8), d = cv.getContext("2d").getImageData(0, 0, W, H).data;
    let out = "", prev = null;
    for (let y = 0; y < H; y++) {
      let hex = "";
      for (let b = 0; b < rb; b++) {
        let v = 0;
        for (let i = 0; i < 8; i++) { const px = b * 8 + i; if (px < W) { const o = (y * W + px) * 4; if (d[o + 3] > 0 && d[o] * 0.299 + d[o + 1] * 0.587 + d[o + 2] * 0.114 < 128) v |= 128 >> i; } }
        hex += (v < 16 ? "0" : "") + v.toString(16).toUpperCase();
      }
      if (hex === prev) { out += ":"; continue; }
      prev = hex;
      const t = hex.replace(/0+$/, "");
      out += acs(t) + (t.length < hex.length ? "," : "");
    }
    return `^XA^PW${W}^LL${H}^LH0,0^FO0,0^GFA,${rb * H},${rb * H},${rb},${out}^FS^PQ1^XZ`;
  }
  /* שחור-לבן נקי לפני ההדפסה (אפי 15/12: "המלל מטושטש ויש נקודות קטנות על כל המדבקה"): הקנבס מצייר טקסט עם החלקה
     (פיקסלים אפורים בשולי האותיות, וגם הלוגו מ-JPG). דרך הדפסת Windows הדרייבר של זברה הופך אפור לרשת נקודות (dithering)
     והאותיות נראות מטושטשות. כאן כל פיקסל נהיה שחור או לבן – כמו שהמדפסת התרמית מדפיסה בפועל, בלי ניחוש של הדרייבר. */
  function bw(cv, thr = 170) {
    const x = cv.getContext("2d"), im = x.getImageData(0, 0, cv.width, cv.height), d = im.data;
    for (let i = 0; i < d.length; i += 4) { const v = d[i + 3] < 128 ? 255 : (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114 < thr ? 0 : 255); d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
    x.putImageData(im, 0, 0); return cv;
  }
  async function labelImage(L) { const c = PR.cfg(); const cv = bw(await labelCanvas(L, c.size)); return c.rotate ? rotated(cv, c.rotate) : cv; }
  function printFrame(html, css) {
    let f = document.getElementById("crt-print");
    if (!f) { f = document.createElement("iframe"); f.id = "crt-print"; f.style.cssText = "position:fixed;width:0;height:0;border:0;left:-10px"; document.body.appendChild(f); }
    const d = f.contentDocument;
    d.open(); d.write(`<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>${css}</style></head><body>${html}</body></html>`); d.close();
    setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { say(T("ההדפסה נכשלה – לבדוק את המדפסת")); } }, 250);
  }
  // מחזיר true אם המדבקה נשלחה, אחרת את הסיבה (בחלון הדפדפן – תמיד true; את ההדפסה עצמה מאשרים בחלון)
  /* זברה ישירות (אפי 15/12): Zebra Browser Print – תוכנה חינמית של זברה שמותקנת במחשב של העמדה ומקבלת ZPL מהדפדפן
     (http://127.0.0.1:9100). כך המדבקה יוצאת נקודה-בנקודה, בלי הדרייבר של Windows (שמוסיף נקודות ומחבר פסים בברקוד). */
  const ZB = {
    base: "http://127.0.0.1:9100",
    async call(path, opt = {}, ms = 4000) {
      const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
      try { const r = await fetch(this.base + path, Object.assign({signal: ac.signal}, opt)); if (!r.ok) throw new Error("HTTP " + r.status); return await r.text(); }
      finally { clearTimeout(t); }
    },
    async device() {
      try { const t = await this.call("/default?type=printer"); if (t && t.trim().startsWith("{")) return JSON.parse(t); } catch (e) { /* */ }
      try { const t = await this.call("/available"); const j = JSON.parse(t || "{}"); return (j.printer || [])[0] || null; } catch (e) { return null; }
    },
    async write(zpl) {
      const d = await this.device();
      if (!d) throw new Error(T("תוכנת זברה (Browser Print) לא עונה במחשב הזה – לבדוק שהיא מותקנת ופועלת, ושהמדפסת מחוברת"));
      await this.call("/write", {method: "POST", headers: {"Content-Type": "text/plain;charset=UTF-8"}, body: JSON.stringify({device: d, data: zpl})}, 15000);
      return true;
    }
  };
  /* copies – כמה עותקים זהים (אפי 16/12: בתפזורת המדבקה יוצאת פעמיים). ZPL: ^PQn (זברה ישירות ודרך החנות);
     חלון הדפסה: n עמודים באותה הדפסה. */
  const zplCopies = (zpl, n) => n > 1 ? zpl.replace(/\^PQ\d+(?=\^XZ$)/, "^PQ" + n) : zpl;
  const pages = (html, n) => n > 1 ? Array.from({length: n}, (_, i) => `<div style="${i < n - 1 ? "break-after:page;page-break-after:always" : ""}">${html}</div>`).join("") : html;
  async function printLabel(L, copies = 1) {
    const c = PR.cfg(), n = Math.max(1, Math.min(9, Math.round(+copies) || 1));
    if (c.mode === "zebra") {
      try { return await ZB.write(zplCopies(canvasZpl(await labelImage(L)), n)); } catch (e) { return e.name === "AbortError" ? T("תוכנת זברה לא ענתה בזמן") : e.message; }
    }
    if (c.mode === "net") {
      try {
        const zpl = zplCopies(canvasZpl(await labelImage(L)), n);
        await SC.netCall("/station/print", {body: {printer: SC.netCfg().printer || null, zpl}, timeout: 15000});
        return true;
      } catch (e) { return e.message; }
    }
    if (c.size === "100x150" && !c.rotate)
      return printFrame(pages(labelHtml(L), n), LABEL_CSS), true;
    const [w, h] = SIZES[c.size] || SIZES["99x80"], [pw, ph] = c.rotate === 90 || c.rotate === 270 ? [h, w] : [w, h];
    const src = (await labelImage(Object.assign({}, L, {bwr: 1}))).toDataURL("image/png");
    printFrame(pages(`<img src="${src}" alt="">`, n), `@page{size:${pw}mm ${ph}mm;margin:0}html,body{margin:0;background:#fff}img{width:${pw}mm;height:${ph}mm;display:block;image-rendering:pixelated}`);
    return true;
  }
  // תפזורת (קרטון בלי מגשים) – כמה עותקים: הגדרה ללקוח carton_station.bulk_copies (ברירת מחדל 1)
  const bulkCopies = () => Math.max(1, Math.min(9, Math.round(+(HOME && HOME.cfg && HOME.cfg.bulk_copies)) || 1));
  const SAMPLE = () => ({store: STORE.name || "החנות", kosher: "כשר", name: "חזה עוף טרי – הדפסת ניסיון", plu: 123, batch: "A17",
    produced_on: iso(new Date()), expires_on: addDays(iso(new Date()), 5), net_g: 12345, tray_n: 12, serial: 1,
    maker: "יצרן: " + (STORE.name || "החנות"), barcode: localBarcode(null, 123, iso(new Date()), addDays(iso(new Date()), 5), 12345, 1)});
  // המלל הרגולטורי של המוצר (כמו על המגש במכונת האריזה) – 0212 carton_reg_texts; נשמר במכשיר להדפסה בלי רשת
  // 0214: {texts, notes (הודעות מיוחדות 2/3 – "הוכשר והומלח כדין"), name2 (השם השני – "מוצר בשר בקר טחון קפוא מתובל")}
  async function regTexts(plu) {
    try { const r = await rpc("carton_reg_texts", {p_store: S(), p_plu: plu});
          const o = {texts: (r && r.texts) || [], notes: (r && r.notes) || [], name2: (r && r.name2) || ""}; LS.set("reg2_" + plu, o); return o; }
    catch (e) { return LS.get("reg2_" + plu, null) || {texts: LS.get("reg_" + plu, []), notes: [], name2: ""}; }
  }
  // לוגו הכשרות (0214 carton_logos) – נשמר במכשיר לפי המילה, גם להדפסה חוזרת ובלי רשת
  const kosherLogo = (k, png) => { if (!k) return null; if (png) LS.set("logo_" + k, png); return png || LS.get("logo_" + k, null); };
  function labelFrom(c, info) {
    const s = (c && c.label) || {};
    const L = Object.assign({store: STORE.name || "", maker: s.maker || ("יצרן: " + (STORE.name || "")), kosher: info && info.kosher,
                          storage: info && info.storage, storage_text: info && info.storage_text, batch: info && info.batch && info.batch.batch_no,
                          reg: (info && info.reg) || [], notes: (info && info.notes) || [], name2: (info && info.name2) || "",
                          red: info && info.red ? info.red.red : undefined, spec: info && info.spec && info.spec.name,
                          spec_type: info && info.spec ? specTypeHe(info.spec) : ""},
                         s, {barcode: c.barcode, serial: c.serial, plu: c.plu, name: c.name, net_g: c.net_g, tray_n: c.tray_n,
                             produced_on: c.produced_on, expires_on: c.expires_on});
    L.kosher_logo = kosherLogo(L.kosher, info && info.kosher_logo);
    return L;
  }

  /* =================================================================================
     תור בלי רשת + מספרים סידוריים לעמדה
     ================================================================================= */
  const station = () => LS.get("station", "") || (LS.set("station", "עמדה " + Math.floor(Math.random() * 90 + 10)), LS.get("station"));
  /* ---------- מי אורז (0213, אפי 15/12): בעמדה (משתמש "קרטונים") בוחרים עובד מרשימה עם תמונות; הקרטון נרשם על שמו.
     בעמדה – חובה לפני הדפסה. בעלים/מנהל מהטלפון – רשות (בלי בחירה = על שמו, כמו קודם). */
  const PACK = {staff: LS.get("staff", []), loaded: false};
  const packer = () => LS.get("packer", null);
  const mustPacker = () => !!window.SA_STATION;
  async function loadStaff() {
    if (PACK.loaded) return;
    try { const s = await rpc("carton_staff", {p_store: S()}); PACK.staff = s || []; LS.set("staff", PACK.staff.map(e => ({id: e.id, name: e.name, photo: e.photo, language: e.language || "he"}))); PACK.loaded = true;
          const p = packer(); if (p && !PACK.staff.some(e => e.id === p.id)) LS.set("packer", null); }
    catch (e) { /* בלי רשת – הרשימה השמורה */ }
  }
  const avatar = (e, cls = "") => e && e.photo ? `<img class="crt-av ${cls}" src="${esc(e.photo)}" alt="">`
    : `<span class="crt-av ${cls}" aria-hidden="true">${esc(((e && e.name) || "?").trim().split(/\s+/).map(w => w[0]).slice(0, 2).join(""))}</span>`;
  function drawWho() {
    const w = $("#crt-who"); if (!w) return;
    const p = packer();
    if (!p && !mustPacker() && !PACK.staff.length) { w.innerHTML = ""; return; }
    w.innerHTML = p
      ? `<button class="crt-whob" id="crt-whob">${avatar(p)}<span><span class="k">${esc(T("אורז עכשיו"))}</span><b>${esc(p.name)}</b></span><span class="link">${esc(T("החלפה"))}</span></button>`
      : `<button class="crt-whob ${mustPacker() ? "need" : ""}" id="crt-whob">${avatar(null)}<span><span class="k">${esc(T("מי אורז?"))}</span><b>${esc(T("לבחור את העובד"))}</b></span></button>`;
    $("#crt-whob").onclick = () => pickPacker();
  }
  function pickPacker(after) {
    const list = PACK.staff;
    openSheet(`<h3>${esc(T("מי אורז עכשיו?"))}</h3>
      ${list.length ? `<div class="crt-staff">${list.map(e => `<button class="crt-sp" data-pk="${esc(e.id)}">${avatar(e, "big")}<b>${esc(e.name)}</b></button>`).join("")}</div>`
        : `<p class="mut">${esc(T("אין רשימת עובדים – צריך רשת בפעם הראשונה"))}</p>`}
      ${!mustPacker() && packer() ? `<p><button class="btn ghost" id="crt-spn">${esc(T("בלי בחירה (על שמי)"))}</button></p>` : ""}`);
    $$("#sheet [data-pk]").forEach(b => b.onclick = () => {
      const e = list.find(x => x.id === b.dataset.pk); LS.set("packer", {id: e.id, name: e.name, photo: e.photo, language: e.language || "he"});
      LS.set("lang_he", false); closeSheet(); drawWho(); applyLang(); if (after) after();
    });
    const n = $("#crt-spn"); if (n) n.onclick = () => { LS.set("packer", null); closeSheet(); drawWho(); applyLang(); };
  }
  /* שפת העובד (אפי 15/12): עובד שבחר את השם שלו – העמדה עוברת לשפה שלו (מכרטיס העובד). למעלה כפתור "עברית"
     (לעזור לו אם הסתבך) וכפתור חזרה לשפה שלו. */
  const LNAME = {th: "ภาษาไทย", si: "සිංහල"};
  const packerLang = () => { const p = packer(); return p && p.language && p.language !== "he" && window.I18N && I18N.supported && I18N.supported(p.language) ? p.language : null; };
  function applyLang() {
    // בלי אורז נבחר ולא בעמדה (טלפון של מנהל) – השפה של מי שנכנס, לא נוגעים
    if (window.I18N && I18N.setLang && (packer() || mustPacker())) { const l = packerLang(); I18N.setLang(l && !LS.get("lang_he", false) ? l : "he"); }
    drawLangBtn();
  }
  function drawLangBtn() {
    const w = $("#crt-lang"); if (!w) return;
    const l = packerLang();
    if (!l) { w.innerHTML = ""; return; }
    const he = LS.get("lang_he", false);
    w.innerHTML = `<button class="btn ghost crt-langb" id="crt-langb" data-noi18n>${he ? esc(LNAME[l] || l) : "עברית"}</button>`;
    $("#crt-langb").onclick = () => { LS.set("lang_he", !he); applyLang(); };
  }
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
    if (d.length === 13 && fixed.some(p => d.startsWith(p))) return {plu: +d.slice(7), ean: d};   // 7290003702459 → 702459 (6 הספרות האחרונות, כמו pos.fixed_prefixes)
    if (d.length >= 1 && d.length <= 8 && d === String(raw).trim()) return {plu: +d};
    return {q: String(raw || "").trim()};
  }
  let PROD = null;
  async function products() {
    if (PROD) return PROD;
    try {
      // meat: לא "רק מהקופה" (אפי 16/12 – בלי בילי בי חרדל וכו' בחיפוש בעמדה); מוצרי המשקלים/המכונות והפנימיים (source internal) – כן
      const p = (await loadProducts()).map(x => ({plu: +x.plu, name: pname(x), barcode: x.barcode, meat: !(x.store && x.store.source === "pos")}));
      // אותו מוצר פעמיים (אפי 15/12): הקופה מייצאת גם ברקוד קבוע (7290003702459) כמוצר נפרד מהקוד (702459) – מציגים רק את הקוד
      const codes = new Set(p.map(x => x.plu));
      PROD = p.filter(x => { const s = String(x.plu); return !(s.length === 13 && s.startsWith("72") && codes.has(+s.slice(7))); });
    } catch (e) { PROD = []; }
    return PROD;
  }
  // 0232: הפריטים שסומנו בכרטיס "נארז בעמדה" (העמדה = מכשיר ב"לאן נשלח"). null = הענן עוד בלי 0232 → בלי סינון.
  let ITEMS = null;
  async function stationItems() {
    if (ITEMS) return ITEMS;
    try { const r = await rpc("carton_station_items", {p_store: S()}); ITEMS = {plus: new Set((r.plus || []).map(Number)), admin: !!r.admin}; }
    catch (e) { ITEMS = {plus: null, admin: false}; }
    return ITEMS;
  }
  const inStation = (it, plu) => !it.plus || it.plus.has(+plu);
  // תמונות המוצרים מהקטלוג (0214 carton_images) – לאריחים ולמסך המוצר; נשמרות במכשיר
  let IMGS = LS.get("imgs", {});
  async function loadImages() { try { IMGS = await rpc("carton_images", {p_store: S()}) || {}; LS.set("imgs", IMGS); } catch (e) { /* השמורות */ } }
  const imgOf = plu => IMGS[String(plu)] || null;
  /* איך אומרים את שם המוצר בכתב של העובד (0216, אפי 15/12): עובד ששפתו לא עברית רואה מתחת לשם העברי את ההגייה
     בכתב שלו ("המבורגר אנגוס" → "හම්බුර්ගෙර් අන්ගුස්"). חסר → פונקציית הקצה product-say יוצרת ושומרת לכל הלקוח. */
  const SAY = {lang: null, map: {}, asked: new Set(), busy: false};
  const sayLang = () => (window.I18N && I18N.on && I18N.lang && I18N.lang !== "he" ? I18N.lang : null);
  async function loadSay() {
    const l = sayLang(); if (!l) { SAY.lang = null; return; }
    if (SAY.lang !== l) { SAY.lang = l; SAY.map = LS.get("say_" + l, {}); SAY.asked = new Set(); }
    try { SAY.map = await rpc("carton_say", {p_store: S(), p_lang: l}) || {}; LS.set("say_" + l, SAY.map); } catch (e) { /* השמורות */ }
  }
  // שלוש שורות (אפי 15/12): עברית / תרגום (m) / ההגייה העברית בכתב העובד (s)
  const sayRec = (plu, name) => { if (!SAY.lang) return null; const m = SAY.map[String(plu)]; return m && m.n === String(name || "").trim() ? m : null; };
  const sayOf = (plu, name) => { const r = sayRec(plu, name); return r && r.m ? r.s : null; };
  const sayHtml = (plu, name) => { const r = sayRec(plu, name); if (!r) return "";
    return (r.m ? `<span class="crt-mean" lang="${SAY.lang}" data-noi18n>${esc(r.m)}</span>` : "") + `<span class="crt-say" lang="${SAY.lang}" data-noi18n>🗣 ${esc(r.s)}</span>`; };
  // אחרי ציור: מה שמופיע במסך ועוד אין לו הגייה – בקשה אחת (עד 60), ואז ציור מחדש
  async function askSay(redraw) {
    const l = SAY.lang; if (!l || SAY.busy) return;
    const items = [], seen = new Set();
    $$("[data-say-plu]").forEach(el => { const plu = el.dataset.sayPlu, name = (el.dataset.sayName || "").trim();
      const k = l + ":" + plu + ":" + name; if (!name || seen.has(k) || SAY.asked.has(k) || sayOf(plu, name)) return; seen.add(k); items.push({plu: +plu, name}); });
    if (!items.length) return;
    items.slice(0, 60).forEach(it => SAY.asked.add(l + ":" + it.plu + ":" + it.name));
    SAY.busy = true;
    try {
      const headers = {}; try { const k = sb.rest && sb.rest.headers && sb.rest.headers["x-team-session"]; if (k) headers["x-team-session"] = k; } catch (_) { /* */ }
      const {data} = await sb.functions.invoke("product-say", {body: {store_id: S(), lang: l, items: items.slice(0, 60)}, headers});
      if (data && data.ok && data.say && Object.keys(data.say).length && SAY.lang === l) {
        items.forEach(it => { const v = data.say[String(it.plu)]; if (v) SAY.map[String(it.plu)] = typeof v === "string" ? {n: it.name, s: v} : {n: it.name, s: v.s, m: v.m}; });
        LS.set("say_" + l, SAY.map); if (redraw) redraw();
      }
    } catch (e) { /* בלי הגייה – לא חוסם */ } finally { SAY.busy = false; }
  }
  window.addEventListener("sa-lang", async () => { await loadSay(); if ($("#crt-main")) { drawMain(); askSay(drawMain); } });
  const thumb = plu => imgOf(plu) ? `<img class="crt-th" src="${esc(imgOf(plu))}" alt="" loading="lazy">` : "";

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

  async function stationView(plu, plan) {
    const v = $("#v");
    if (!HOME || !v.querySelector(".crt-st")) v.innerHTML = `<p class="state wait">${esc(T("טוען…"))}</p>`;
    if (!HOME) {
      try { HOME = await rpc("carton_home", {p_store: S()}); } catch (e) { v.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
      ensureBlock(); flushQueue(); loadImages().then(() => { const q = $("#crt-q"); if (!F && $("#crt-main") && !(q && q.value)) drawMain(); });
    }
    qwLoad().then(h => { const q = $("#crt-q"); if (h && h.open && !F && $("#crt-main") && !$(".crt-qopen") && !(q && q.value)) drawMain(); });
    if (plu) {
      let info; try { info = await rpc("carton_product", {p_store: S(), p_plu: +plu, p_plan: plan || null}); } catch (e) { v.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
      const rg = await regTexts(+plu); info.reg = rg.texts; info.notes = rg.notes; info.name2 = rg.name2;
      kosherLogo(info.kosher, info.kosher_logo);
      if (F && F.plu === +plu && (F.plan || null) === (plan || null)) F.info = info; else { F = newF(info); F.plan = plan || null; }
    } else F = null;
    v.innerHTML = `<div class="crt crt-st">
      <div class="crt-whorow"><div class="crt-who" id="crt-who"></div><div class="crt-lang" id="crt-lang"></div></div>
      <div class="crt-top" id="crt-top"></div>
      <div id="crt-main" class="crt-main"></div>
      <div class="crt-foot">
        <a class="btn ghost" href="#carton:thaw">${esc(T("הוצאה להפשרה"))}</a>
        <a class="btn ghost" href="#carton:out">${esc(T("יציאת קרטון"))}</a>
        <a class="btn ghost" href="#carton:day">${esc(T("קרטוני היום / הדפס שוב"))}</a>
        ${F && F.had ? `<a class="btn ghost" href="#carton:close=${F.plu}">${esc(T("סיום אריזה של המוצר"))}</a>` : ""}
        <a class="btn ghost" href="#carton:set">${esc(T("ראש השקילה"))}</a></div></div>`;
    drawWho(); drawTop(); drawMain(); applyLang();
    if (sayLang()) loadSay().then(() => { if ($("#crt-main") && !($("#crt-q") && $("#crt-q").value)) drawMain(); });
    loadStaff().then(() => { drawWho(); if (mustPacker() && !packer() && PACK.staff.length && !$("#sheet .crt-staff")) pickPacker(); });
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
        <div class="crt-cv"><b class="num" id="crt-bot">—</b><button class="btn amber" id="crt-tare" data-key="0">${esc(T("טרה"))}</button></div></div>
      ${trays ? `<div class="crt-cell"><div class="k">${esc(T("מגשים"))} <span id="crt-trp"></span> <kbd class="crt-kbd">+/−</kbd></div>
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
      if (p.mode === "plan") {
        const kgLeft = Math.max(0, p.kg * 1000 - (packing && net > 0 ? net : 0));
        fc.innerHTML = `<b class="num">${kg3(kgLeft)}</b> ${esc(T("ק\"ג"))}<div class="mut sm">${esc(T("מתוך {0} ק\"ג שיוצרו", [kg3(p.made_kg * 1000)]))}</div>`;
      } else if (!p.mode || p.mode === "none") fc.innerHTML = `<b class="ok-t">${esc(T("נארז כולו ✓"))}</b>`;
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
        ? `<span>${esc(T("מגש"))}${tr.tray_name ? `: <b data-noi18n>${esc(tr.tray_name)}</b>` : ""} · ${+tr.g ? `<span class="num">${+tr.g}</span> ${esc(T("ג'"))}` : esc(T("בלי הורדת טרה"))}</span>
           <span class="mut">${esc(tr.variant ? T("מהווריאציה במתכון") : tr.source === "catalog" ? T("מכרטיס המוצר") : T("נשקל בעמדה"))}</span>
           ${tr.source === "station" && HOME.admin ? `<button class="btn ghost" id="crt-tw">${esc(T("שקול שוב"))}</button>` : ""}
           <button class="btn ghost" id="crt-nt">${esc(T("בלי מגשים"))}</button>`
        : `<span class="bad-t">${esc(T("משקל מגש ריק לא ידוע"))}${tr.tray_name ? ` (<span data-noi18n>${esc(tr.tray_name)}</span>)` : ""} – ${esc(T("הנטו כולל את המגשים"))}</span>
           <button class="btn amber" id="crt-tw">${esc(T("שקול מגש ריק"))}</button><button class="btn ghost" id="crt-nt">${esc(T("בלי מגשים"))}</button>`;
    const pimg = i.img || imgOf(F.plu);
    box.innerHTML = `<div class="crt-pgrid ${pimg ? "" : "noimg"}">${pimg ? `<img class="crt-pimg" src="${esc(pimg)}" alt="">` : ""}<div class="crt-pbody">
      <div class="crt-prod" data-say-plu="${F.plu}" data-say-name="${esc(i.name || "")}"><h2 data-noi18n>${esc(i.name)}</h2>${sayHtml(F.plu, i.name)}<span class="num mut">${F.plu}</span>
        ${i.spec ? `<span class="pill crt-spec">${esc(T("וריאציה"))}: <b data-noi18n>${esc(i.spec.name)}</b>${specType(i.spec) ? " · " + esc(specType(i.spec)) : ""}</span>` : ""}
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
      <button class="btn amber huge" id="crt-print-b" data-key="Enter" disabled>${esc(T("הדפס מדבקה"))}</button>
      <div class="crt-hint mut" id="crt-ph"></div></div></div>`;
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
    askSay(() => { const h = $(".crt-prod[data-say-plu]"); if (h && F && !h.querySelector(".crt-say,.crt-mean")) { const v = sayHtml(F.plu, F.info.name); if (v) h.querySelector("h2").insertAdjacentHTML("afterend", v); } });
  }
  async function drawPick(box) {
    const q = LS.get("queue", []);
    const tile = (p, extra) => `<button class="crt-tile" data-plu="${p.plu}" data-say-plu="${p.plu}" data-say-name="${esc(p.name || "")}">${thumb(p.plu)}<b data-noi18n>${esc(p.name || p.plu)}</b>${sayHtml(p.plu, p.name)}<span class="num mut">${p.plu}</span>${extra || ""}</button>`;
    // 0214 (אפי 15/12): קודם מה שיוצר בימים האחרונים ועוד לא נארז בקרטונים – עם הווריאציה, יום הייצור והיתרה
    const made = (HOME.produced || []).map(prodTile);
    const pend = HOME.pending.map(p => tile(p, `<span class="crt-pend">${esc(T("ממתין"))}: <span class="num">${p.mode === "trays" ? p.n + " " + T("מגשים") : kg3(p.kg * 1000) + " " + T("ק\"ג") + " · " + p.n + " " + T("מגשים")}</span>${p.old_n ? ` · <span class="mut">${esc(T("כולל מאתמול"))}</span>` : ""}</span>`));
    const seen = new Set(HOME.pending.map(p => p.plu));
    // אפי 15/12: למעלה מה שיוצר, אחר כך הקפואים ממכונות האריזה, אחר כך מה שנארז לאחרונה. כל השאר – בחיפוש.
    (HOME.produced || []).forEach(p => seen.add(+p.plu));
    const rec = HOME.recent.filter(r => !seen.has(+r.plu)).map(r => tile(r));
    box.innerHTML = `
      <form id="crt-f" class="crt-search"><input id="crt-q" autocomplete="off" placeholder="${esc(T("סרוק מגש / קוד / שם מוצר"))}"><button class="btn">${esc(T("חפש"))}</button></form>
      <div id="crt-res"></div>
      ${q.length ? `<p class="state wait">${esc(T("{0} קרטונים ממתינים לשליחה (בלי רשת)", [q.length]))} <button class="btn ghost" id="crt-fl">${esc(T("שלח עכשיו"))}</button></p>` : ""}
      ${made.length ? `<h3>${esc(T("יוצר ומחכה לקרטונים"))}</h3><div class="crt-tiles">${made.join("")}</div>` : ""}
      <div id="crt-bulk"></div>
      ${pend.length ? `<h3>${esc(T("ממתין לאריזה"))}</h3><div class="crt-tiles">${pend.join("")}</div>` : ""}
      ${rec.length ? `<h3>${esc(T("נארזו לאחרונה"))}</h3><div class="crt-tiles">${rec.join("")}</div>` : ""}
      <div class="crt-today mut">${esc(T("היום"))}: <span class="num">${HOME.today_n}</span> ${esc(T("קרטונים"))} · <span class="num">${kg3(HOME.today_kg * 1000)}</span> ${esc(T("ק\"ג"))}</div>`;
    const inp = box.querySelector("#crt-q"); setTimeout(() => inp.focus(), 50);
    box.querySelector("#crt-f").onsubmit = async e => { e.preventDefault(); await onInput(inp.value); inp.select(); };
    inp.oninput = () => { if (!/^\d+$/.test(inp.value.trim()) && inp.value.trim().length >= 2) search(inp.value.trim()); };
    box.querySelectorAll("[data-plu]").forEach(b => b.onclick = () => (location.hash = "#carton:p=" + b.dataset.plu + (b.dataset.plan ? "&plan=" + b.dataset.plan : "")));
    const fl = box.querySelector("#crt-fl"); if (fl) fl.onclick = async () => { await flushQueue(); HOME = null; stationView(null); };
    if (qwOpen()) box.insertAdjacentHTML("afterbegin", qwTile());          // 0231: פירוק רבע פתוח – למעלה
    // 0235: הקפאה בתפזורת שממתינה לקרטון (מסך הייצור, 0149s). ענן בלי 0235 → לא מוצג.
    rpc("carton_bulk_wait", {p_store: S()}).then(list => {
      const el = box.querySelector("#crt-bulk"); if (!el || !Array.isArray(list) || !list.length) return;
      el.innerHTML = `<h3>${esc(T("ממתין מהקפאה בתפזורת"))}</h3><div class="crt-tiles">${list.map(p => tile(p,
        `<span class="crt-pend">${esc(T("ממתין"))}: <span class="num">${kg3(+p.kg * 1000)}</span> ${esc(T("ק\"ג"))}${p.first_at ? ` · <span class="mut">${esc(T("מ־"))}<span class="num">${dmy(String(p.first_at).slice(0, 10)).slice(0, 5)}</span></span>` : ""}</span>`)).join("")}</div>`;
      el.querySelectorAll("[data-plu]").forEach(b => b.onclick = () => (location.hash = "#carton:p=" + b.dataset.plu));
      askSay(() => {});
    }).catch(() => {});
    askSay(() => { const q2 = $("#crt-q"); if (!F && $("#crt-main") && !(q2 && q2.value)) drawMain(); });
  }
  /* סוג הווריאציה (אפי 15/12): "תפזורת · כ־230 גרם מנה" / "מגש 4 יח׳ · כ־230 גרם מנה" – מ-recipe_variants (0215) */
  function specType(p) {
    if (!p) return "";
    const a = [];
    if (p.shape === "bulk") a.push(T("תפזורת")); else if (p.shape === "packed") a.push(+p.units_per_pack > 0 ? T("מגש {0} יח׳", [+p.units_per_pack]) : T("במגשים"));
    if (+p.portion_g > 0) a.push(T("כ־{0} גרם מנה", [Math.round(+p.portion_g)]));
    return a.join(" · ");
  }
  // על המדבקה – תמיד בעברית (גם כשהמסך בשפת העובד)
  function specTypeHe(p) {
    const a = [];
    if (p.shape === "bulk") a.push("תפזורת"); else if (p.shape === "packed") a.push(+p.units_per_pack > 0 ? `מגש ${+p.units_per_pack} יח׳` : "במגשים");
    if (+p.portion_g > 0) a.push(`כ־${Math.round(+p.portion_g)} גרם מנה`);
    return a.join(" · ");
  }
  function prodTile(p) {
    return `<button class="crt-tile crt-made" data-plu="${p.plu}" data-plan="${esc(p.plan_id)}" data-say-plu="${p.plu}" data-say-name="${esc(p.name || "")}">${thumb(p.plu)}<b data-noi18n>${esc(p.name || p.plu)}</b>${sayHtml(p.plu, p.name)}
      ${p.spec ? `<span class="crt-spec" data-noi18n>${esc(p.spec)}</span>` : ""}${specType(p) ? `<span class="mut sm">${esc(specType(p))}</span>` : ""}<span class="num mut">${p.plu}</span>
      <span class="crt-pend">${esc(T("ייצור"))} <span class="num">${dmy(p.produced).slice(0, 5)}</span> · ${esc(T("נשאר"))} <span class="num">${kg3(p.left_kg * 1000)}</span> ${esc(T("ק\"ג"))}</span></button>`;
  }
  async function search(q) {
    const res = $("#crt-res"); if (!res) return;
    const list = await products(), it = await stationItems();
    const words = q.split(/\s+/).filter(Boolean);
    const hit = (name, plu, spec) => words.every(w => (name || "").includes(w) || (spec || "").includes(w) || String(plu).startsWith(w));
    // קודם מה שיוצר ומחכה לקרטונים (עם הווריאציה), אחר כך כל המוצרים
    const made = (HOME && HOME.produced || []).filter(p => hit(p.name, p.plu, p.spec));
    // 0232: רק מה שסומן בכרטיס "נארז בעמדה" (בלי 0232 בענן – כמו קודם: מוצרי בשר)
    const hits = list.filter(p => (it.plus ? it.plus.has(+p.plu) : p.meat !== false) && hit(p.name, p.plu)).slice(0, 12);
    res.innerHTML = made.length || hits.length
      ? `${made.length ? `<div class="crt-tiles">${made.map(prodTile).join("")}</div>` : ""}
         ${hits.length ? `<div class="crt-tiles">${hits.map(p => `<button class="crt-tile" data-plu="${p.plu}" data-say-plu="${p.plu}" data-say-name="${esc(p.name || "")}">${thumb(p.plu)}<b data-noi18n>${esc(p.name)}</b>${sayHtml(p.plu, p.name)}<span class="num mut">${p.plu}</span></button>`).join("")}</div>` : ""}`
      : `<p class="mut">${esc(T("לא נמצא – לנסות חלק מהשם או את הקוד"))}</p>`;
    res.querySelectorAll("[data-plu]").forEach(b => b.onclick = () => (location.hash = "#carton:p=" + b.dataset.plu + (b.dataset.plan ? "&plan=" + b.dataset.plan : "")));
    askSay(() => { const q2 = $("#crt-q"); if (q2 && q2.value.trim() === q) search(q); });
  }
  async function notMarked(plu, it) {
    const res = $("#crt-res"); if (!res) return;
    const p = (await products()).find(x => +x.plu === +plu);
    const nm = p ? p.name : String(plu);
    res.innerHTML = `<div class="card crt-unmarked"><b data-noi18n>${esc(nm)}</b> <span class="num mut">${plu}</span>
      <p>${esc(T("המוצר לא מסומן בכרטיס כ\"נארז בעמדה\""))}</p>
      ${it.admin ? `<button class="btn" id="crt-mark">${esc(T("לסמן ולהמשיך"))}</button>` : `<p class="mut">${esc(T("לבקש ממנהל לסמן בכרטיס המוצר"))}</p>`}</div>`;
    const b = res.querySelector("#crt-mark");
    if (b) b.onclick = async () => {
      b.disabled = true;
      try { await rpc("card_station_set", {p_store: S(), p_plu: +plu, p: {station: "include"}}); ITEMS = null; location.hash = "#carton:p=" + plu; }
      catch (e) { b.disabled = false; say(e.message || String(e)); }
    };
  }
  async function onInput(raw) {
    const c = codeOf(raw);
    if (c.carton) { LS.set("outscan", raw); location.hash = "#carton:out"; return; }
    if (c.plu) {
      // מוצר שיוצר ומחכה לקרטונים – ישר לייצור שלו (יום, תוקף, וריאציה); כמה ייצורים → לבחור
      const m = (HOME && HOME.produced || []).filter(p => +p.plu === +c.plu);
      if (m.length === 1) { location.hash = "#carton:p=" + c.plu + "&plan=" + m[0].plan_id; return; }
      if (m.length > 1) { const res = $("#crt-res"); if (res) { res.innerHTML = `<p class="mut">${esc(T("יש כמה ייצורים של המוצר – לבחור"))}</p><div class="crt-tiles">${m.map(prodTile).join("")}</div>`;
        res.querySelectorAll("[data-plu]").forEach(b => b.onclick = () => (location.hash = "#carton:p=" + b.dataset.plu + "&plan=" + b.dataset.plan)); return; } }
      // 0232: קוד שלא סומן "נארז בעמדה" – לא נארז כאן. מנהל יכול לסמן מכאן (נרשם בכרטיס).
      const it = await stationItems();
      const queued = (HOME && HOME.pending || []).some(p => +p.plu === +c.plu);   // מגש קפוא שממתין לאריזה – תמיד
      if (!queued && !inStation(it, c.plu)) { notMarked(c.plu, it); return; }
      location.hash = "#carton:p=" + c.plu; return;
    }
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
    if (s.startsWith("plan:")) return T("ייצור {0}", [dmy(s.slice(5))]);
    if (s === "today") return T("היום");
    if (s === "manual") return T("הוזן ידנית");
    return s;
  }
  /* שינוי תאריך (אפי 15/12): שני התאריכים במסך אחד. משנים ייצור → התוקף זז איתו לפי ימי התוקף של המוצר
     (המבורגר אנגוס 120 יום: ייצור יום אחד קודם → תוקף יום אחד קודם). תוקף אחר – רק אחרי סימון "תוקף אחר". */
  const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  function pickDate(k) {
    const d = F.dates, info = F.info.dates || {};
    let prod = d.produced || HOME.today;
    const span = info.days > 0 ? +info.days : (d.expires && d.produced ? daysBetween(d.produced, d.expires) : null);
    let exp = d.expires || (span != null ? addDays(prod, span) : null);
    let own = span == null || (d.expires && daysBetween(prod, d.expires) !== span);
    openSheet(`<h3>${esc(T("תאריכים"))}</h3>
      <div class="crt-d2">
        <div class="crt-dbox"><div class="mut">${esc(T("תאריך ייצור"))}</div><div class="num crt-dbig" id="crt-dpv"></div>
          <div class="crt-dpick"><button class="btn ghost sq" data-p="-1">−1</button><input type="date" id="crt-dp" class="num"><button class="btn ghost sq" data-p="1">+1</button></div></div>
        <div class="crt-dbox" id="crt-deb"><div class="mut">${esc(T("לשימוש עד"))}</div><div class="num crt-dbig" id="crt-dev"></div>
          <div class="mut sm" id="crt-dew"></div>
          <div class="crt-dpick" id="crt-dei"><button class="btn ghost sq" data-e="-1">−1</button><input type="date" id="crt-de" class="num"><button class="btn ghost sq" data-e="1">+1</button></div></div>
      </div>
      ${span != null ? `<label class="crt-own"><input type="checkbox" id="crt-down"> ${esc(T("תוקף אחר (לא {0} ימים מהייצור)", [span]))}</label>` : ""}
      <button class="btn amber crt-lg" id="crt-ds">${esc(T("שמור"))}</button>`);
    const ip = $("#crt-dp"), ie = $("#crt-de"), cb = $("#crt-down");
    const draw = () => {
      if (!own && span != null) exp = addDays(prod, span);
      ip.value = prod; ie.value = exp || ""; $("#crt-dpv").textContent = dmy(prod); $("#crt-dev").textContent = exp ? dmy(exp) : "—";
      $("#crt-dew").textContent = !own && span != null ? T("{0} ימים מהייצור – זז לבד", [span]) : T("נקבע ידנית");
      $("#crt-dei").hidden = !own; $("#crt-deb").classList.toggle("off", !own); if (cb) cb.checked = own;
    };
    $$("#sheet [data-p]").forEach(b => b.onclick = () => { prod = addDays(prod, +b.dataset.p); draw(); });
    $$("#sheet [data-e]").forEach(b => b.onclick = () => { exp = addDays(exp || prod, +b.dataset.e); draw(); });
    ip.onchange = () => { if (ip.value) prod = ip.value; draw(); };
    ie.onchange = () => { if (ie.value) exp = ie.value; draw(); };
    if (cb) cb.onchange = () => { own = cb.checked; draw(); };
    draw();
    $("#crt-ds").onclick = () => {
      if (!prod || !exp) return say(T("חסר תאריך"));
      if (exp < prod) return say(T("התוקף לפני תאריך הייצור"));
      if (prod !== d.produced) { d.produced = prod; d.src.produced = "manual"; }
      if (exp !== d.expires) { d.expires = exp; d.src.expires = own ? "manual" : "product_days:" + span; }
      closeSheet(); drawMain(); tick();
    };
    void k;
  }
  async function doPrint() {
    if (mustPacker() && !packer()) return pickPacker(() => doPrint());
    const pk = packer();
    const btn = $("#crt-print-b"); if (btn) { btn.dataset.busy = "1"; btn.disabled = true; btn.textContent = T("מדפיס…"); }
    const d = F.dates, info = F.info, b = bottom(), net = Math.round(productNet());
    const label = {store: STORE.name || "", maker: "יצרן: " + (STORE.name || ""), kosher: info.kosher, storage: info.storage,
                   storage_text: info.storage_text, batch: info.batch && info.batch.batch_no, reg: info.reg || [],
                   notes: info.notes || [], name2: info.name2 || "", red: (info.red && info.red.red) || [],
                   spec: (info.spec && info.spec.name) || null, spec_type: info.spec ? specTypeHe(info.spec) : "", plan_id: (info.plan && info.plan.plan_id) || null};
    if (pk) { label.packer_id = pk.id; label.packer_name = pk.name; }
    const json = {client_id: F.client_id, plu: F.plu, name: info.name, net_g: net, tray_n: F.no_trays ? null : F.tray_n, no_trays: !!F.no_trays,
                  tray_n_source: F.no_trays ? "none" : (F.tray_src || "none"), bottom_g: b && b.g, tray_tare_g: F.no_trays ? null : trayG(),
                  produced_on: d.produced, expires_on: d.expires, dates_source: d.src, dates_confirmed: true,
                  batch_id: info.batch && info.batch.id, station: station(), label};
    let carton;
    try {
      const res = await rpc("carton_create", {p_store: S(), p_json: json});
      carton = res.carton;
      // מה שיוצר (תוכנית הייצור): הצפי = מה שיוצר פחות הקרטונים, לא מדבקות המכונה
      F.info.pending = F.info.plan ? Object.assign({}, F.info.pending, {kg: Math.max(0, +F.info.pending.kg - net / 1000)}) : res.pending;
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
    printLabel(labelFrom(carton, info), F.no_trays ? bulkCopies() : 1).then(r => { if (r !== true) say(T("הקרטון נרשם אבל המדבקה לא יצאה: {0}. להדפיס שוב מ\"קרטוני היום\"", [r])); });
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
    v.innerHTML = `<div class="crt"><div class="crt-prod"><a class="link" href="#carton${F ? ":p=" + F.plu + (F.plan ? "&plan=" + F.plan : "") : ""}">${esc(T("← העמדה"))}</a><h2>${esc(T("יציאת קרטון"))}</h2></div>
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
    v.innerHTML = `<div class="crt"><div class="crt-prod"><a class="link" href="#carton${F ? ":p=" + F.plu + (F.plan ? "&plan=" + F.plan : "") : ""}">${esc(T("← העמדה"))}</a><h2>${esc(T("קרטוני היום"))}</h2></div><div id="crt-dl"><p class="state wait">${esc(T("טוען…"))}</p></div></div>`;
    if (!HOME) try { HOME = await rpc("carton_home", {p_store: S()}); } catch (e) { /* */ }
    let rows; try { rows = await rpc("carton_day", {p_store: S(), p_day: null}); } catch (e) { $("#crt-dl").innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    $("#crt-dl").innerHTML = rows.length ? `<table class="crt-tbl crt-lg">${rows.map(c => `<tr class="${c.status === "cancelled" ? "x" : ""}">
        <td class="num">${String(c.serial).padStart(8, "0")}</td><td data-noi18n>${esc(c.name)}</td><td class="num">${kg3(c.net_g)}</td>
        <td class="num">${dmy(c.expires_on)}</td><td>${esc(stName(c.status))}</td><td class="mut">${esc(c.by_name || "")}</td>
        <td>${c.status !== "cancelled" ? `<button class="btn ghost" data-rp="${c.id}">${esc(T("הדפס שוב"))}</button>` : ""}
            ${c.status === "storage" ? `<button class="btn ghost" data-cx="${c.id}">${esc(T("מחיקה"))}</button>` : ""}</td></tr>`).join("")}</table>`
      : `<p class="mut">${esc(T("עוד לא נשקלו קרטונים היום"))}</p>`;
    $$("#crt-dl [data-rp]").forEach(b => b.onclick = async () => {
      try { const r = await rpc("carton_reprint", {p_store: S(), p_id: b.dataset.rp}); const p = await printLabel(labelFrom(r.carton, null), r.carton.tray_n == null ? bulkCopies() : 1); if (p !== true) say(p); } catch (e) { say(e.message); }
    });
    $$("#crt-dl [data-cx]").forEach(b => b.onclick = async () => {
      // מחיקה לתיקון (אפי 15/12): הקרטון מסומן "בוטל", יורד מהמלאי, ונשאר ברשימה מחוק – לתיעוד
      const why = prompt(T("למחוק את הקרטון? הוא יירד מהמלאי. מה הסיבה? (למשל: משקל שגוי, מוצר שגוי)")); if (!why || why.trim().length < 2) return;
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
    /* אין יתרה (אפי 16/12, 702459 המבורגר אנגוס: "יתרה 0.000 · 0 מגשים" והמסך דרש לחלק): אין מה לחלק – האריזה נסגרה.
       כמה שנארז מעבר לייצור – רק לידיעה. אין רישום: הריבוע "יוצר ומחכה" יורד לבד כשנארז 95% ומעלה. */
    if (!(+p.n > 0) && !(+p.kg > 0) && !p.labels) {
      const pl = info.plan || {}, over = +pl.made_kg > 0 && +pl.packed_kg > +pl.made_kg ? +pl.packed_kg - +pl.made_kg : 0;
      v.innerHTML = `<div class="crt"><div class="crt-prod"><a class="link" href="#carton">${esc(T("← העמדה"))}</a>
          <h2 data-noi18n>${esc(info.name)}</h2><span class="num mut">${plu}</span></div>
        <p class="state ok crt-lg">${esc(T("אין יתרה – האריזה של המוצר הסתיימה"))}</p>
        ${over > 0.0005 ? `<p class="mut">${esc(T("נארז {0} ק\"ג יותר ממה שיוצר", [kg3(over * 1000)]))}</p>` : ""}
        <button class="btn amber huge" id="crt-cls">${esc(T("סגור"))}</button></div>`;
      $("#crt-cls").onclick = () => { if (F && +F.plu === +plu) F = null; location.hash = "#carton"; };
      return;
    }
    const A =[["shop", T("שארית לחנות")], ["keep", T("נשאר במחסן להמשך")], ["waste", T("פסולת")], ["unknown", T("לא ידוע")]];
    const parts = {shop: 0, keep: 0, waste: 0, unknown: 0};
    v.innerHTML = `<div class="crt"><div class="crt-prod"><a class="link" href="#carton:p=${plu}${F && F.plan && +F.plu === +plu ? "&plan=" + F.plan : ""}">${esc(T("← חזרה"))}</a>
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
    const c = SC.cfg(), n = SC.netCfg(), pc = PR.cfg();
    const src = c.mock ? "mock" : c.src === "net" ? "net" : "serial";
    const opt = (list, cur) => (list || []).map(o => `<option value="${esc(o.name)}" ${o.name === cur ? "selected" : ""}>${esc(o.label || o.name)}</option>`).join("");
    v.innerHTML = `<div class="crt"><div class="crt-prod"><a class="link" href="#carton${F ? ":p=" + F.plu + (F.plan ? "&plan=" + F.plan : "") : ""}">${esc(T("← העמדה"))}</a><h2>${esc(T("ראש השקילה"))}</h2></div>
      ${scaleHtml(false)}
      <div class="crt-row crt-src">${[["serial", "כבל למחשב"], ["net", "דרך החנות (רשת)"], ["mock", "משקל הדגמה"]].map(([k, t]) =>
        `<label><input type="radio" name="crt-src" value="${k}" ${src === k ? "checked" : ""}> ${esc(T(t))}</label>`).join("")}</div>
      ${src === "net" ? (n.token ? `<div class="crt-form">
          <p class="mut">${esc(T("מצומד למחשב בחנות"))} <b class="num" dir="ltr">${esc(n.base)}</b>${n.site ? " · " + esc(n.site) : ""}</p>
          <label>${esc(T("ראש שקילה"))} <select id="crt-nsc">${opt(n.scales, n.scale)}</select></label>
          <label>${esc(T("מדפסת"))} <select id="crt-npr">${opt(n.printers, n.printer)}</select></label>
          <button class="btn ghost" id="crt-unpair">${esc(T("צימוד מחדש"))}</button></div>`
        : `<div class="crt-form">
          <p class="mut">${esc(T("בעלים מפיק קוד במסך הניהול של החנות (תפריט ← עמדות שקילה). העמדה צריכה להיות ברשת של החנות, ואישור החנות מותקן בה (כמו בטלפונים)."))}</p>
          <label>${esc(T("כתובת המחשב בחנות"))} <input id="crt-nb" class="num" dir="ltr" placeholder="10.0.0.0:8443" value="${esc(n.base || "")}"></label>
          <label>${esc(T("קוד מהמסך"))} <input id="crt-ncode" class="num" dir="ltr" inputmode="numeric" maxlength="6"></label>
          <label>${esc(T("שם העמדה"))} <input id="crt-nname" value="${esc(station())}"></label>
          <button class="btn amber" id="crt-pair">${esc(T("צימוד"))}</button>
          <a class="link" id="crt-ntest" target="_blank" rel="noopener">${esc(T("בדיקת חיבור (נפתח בלשונית)"))}</a></div>`) : ""}
      ${src === "serial" ? `<div class="crt-row"><button class="btn amber" id="crt-con">${esc(T("חבר ראש שקילה"))}</button></div>` : ""}
      <h2>${esc(T("הדפסה"))}</h2>
      <div class="crt-form">
        <label>${esc(T("לאן"))} <select id="crt-pm"><option value="browser" ${pc.mode !== "net" ? "selected" : ""}>${esc(T("חלון הדפסה של המחשב"))}</option>
          <option value="zebra" ${pc.mode === "zebra" ? "selected" : ""}>${esc(T("זברה ישירות (Zebra Browser Print) – הכי חד"))}</option>
          <option value="net" ${pc.mode === "net" ? "selected" : ""}>${esc(T("מדפסת תוויות דרך החנות"))}</option></select></label>
        <div class="mut" id="crt-zbs"></div>
        <label>${esc(T("גודל מדבקה"))} <select id="crt-psz">${Object.keys(SIZES).map(k => `<option value="${k}" ${pc.size === k ? "selected" : ""}>${SIZES[k][0]}×${SIZES[k][1]} ${esc(T("מ\"מ"))}</option>`).join("")}</select></label>
        <label>${esc(T("סיבוב המדבקה"))} <select id="crt-prot">${[[0, "בלי סיבוב"], [90, "רבע סיבוב ימינה"], [180, "הפוך (חצי סיבוב)"], [270, "רבע סיבוב שמאלה"]].map(([d, t]) => `<option value="${d}" ${pc.rotate === d ? "selected" : ""}>${esc(T(t))}</option>`).join("")}</select></label>
        <button class="btn" id="crt-ptest">${esc(T("הדפסת ניסיון"))}</button></div>
      <div class="crt-prev"><img id="crt-pimg" alt=""></div>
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
    if ($("#crt-con")) $("#crt-con").onclick = async () => { const c2 = SC.cfg(); c2.mock = false; LS.set("scale", c2); SC.mock = false;
      if (!(await SC.connect(true))) say(SC.err || T("החיבור נכשל")); };
    $$("input[name=crt-src]").forEach(r => r.onchange = async () => {
      const c2 = SC.cfg(), k = r.value; c2.mock = k === "mock"; if (k !== "mock") c2.src = k; LS.set("scale", c2);
      if (k === "mock") { if (SC.port) await SC.close(); SC.startMock(); }
      else { SC.mock = false; if (k === "net") { if (SC.port) await SC.close(); SC.netLoop(); } else if ("serial" in navigator && (await navigator.serial.getPorts()).length) SC.connect(false); }
      setView();
    });
    const nb = $("#crt-nb"), nt = $("#crt-ntest");
    if (nb && nt) { const u = () => { const b = nb.value.trim(); nt.href = b ? "https://" + b + "/station/info" : "#"; }; nb.oninput = u; u(); }
    if ($("#crt-pair")) $("#crt-pair").onclick = async () => {
      const base = nb.value.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, ""), code = $("#crt-ncode").value.trim(), name = $("#crt-nname").value.trim();
      if (!base || !/^\d{6}$/.test(code)) return say(T("צריך כתובת וקוד בן 6 ספרות"));
      LS.set("net", {base});
      try {
        const r = await SC.netCall("/station/pair", {body: {code, name}, noAuth: true, timeout: 6000});
        LS.set("net", {base, token: r.token, site: r.site, scales: r.scales, printers: r.printers,
                       scale: (r.scales[0] || {}).name || "", printer: (r.printers[0] || {}).name || ""});
        if (name) LS.set("station", name);
        say(T("העמדה צומדה לחנות")); SC.netLoop(); setView();
      } catch (e) { say(e.message); }
    };
    if ($("#crt-unpair")) $("#crt-unpair").onclick = () => { if (!confirm(T("לבטל את הצימוד בעמדה הזו? צריך קוד חדש מהמסך של החנות"))) return; LS.set("net", {base: n.base}); setView(); };
    const nsel = (id, key) => { const s = $(id); if (s) s.onchange = () => { LS.set("net", Object.assign(SC.netCfg(), {[key]: s.value})); }; };
    nsel("#crt-nsc", "scale"); nsel("#crt-npr", "printer");
    const prev = async () => { const img = $("#crt-pimg"); if (img) img.src = (await labelImage(SAMPLE())).toDataURL("image/png"); };
    const pset = () => { const m = $("#crt-pm").value;
      if (m === "net" && !SC.netCfg().token) { $("#crt-pm").value = "browser"; return say(T("קודם לצמד את העמדה לחנות (למעלה: דרך החנות)")); }
      LS.set("print", {mode: m, size: $("#crt-psz").value, rotate: +$("#crt-prot").value}); prev(); };
    $("#crt-pm").onchange = pset; $("#crt-psz").onchange = pset; $("#crt-prot").onchange = pset;
    // האם תוכנת זברה מותקנת במחשב הזה
    ZB.device().then(d => { const z = $("#crt-zbs"); if (!z) return;
      z.textContent = d ? T("נמצאה מדפסת זברה במחשב: {0}", [d.name || d.uid || ""]) + (PR.cfg().mode !== "zebra" ? " – " + T("מומלץ לבחור \"זברה ישירות\"") : "")
                        : (PR.cfg().mode === "zebra" ? T("תוכנת זברה (Browser Print) לא עונה במחשב הזה") : ""); });
    $("#crt-ptest").onclick = async () => { const r = await printLabel(SAMPLE()); say(r === true ? T("נשלחה מדבקת ניסיון") : r); };
    prev();
    $("#crt-scs").onclick = () => { LS.set("scale", Object.assign(SC.cfg(), {baud: +$("#crt-baud").value || 9600, rx: $("#crt-rx").value, stableRx: $("#crt-srx").value,
      unstableRx: $("#crt-urx").value, unit: $("#crt-unit").value, poll: $("#crt-poll").value}));
      if (SC.port) SC.connect(false).then(ok => say(ok ? T("נשמר וחובר מחדש") : (SC.err || T("החיבור נכשל")))); else say(T("נשמר")); };
    const rawT = setInterval(() => {
      const r = $("#crt-raw"); if (!r) return clearInterval(rawT);
      $("#crt-bytes").textContent = SC.bytes + (SC.port && SC.info ? " · " + SC.info + " · " + (SC.cfg().baud) : "");
      r.textContent = SC.port || SC.net ? (SC.raw.join("").slice(-600) || T("מחובר – לא הגיע כלום מהמשקל")) : T("לא מחובר");
    }, 500);
  }

  /* =================================================================================
     הוצאה להפשרה (0218, אפי 16/12): קרטון שלם → סורקים. חלק מקרטון → סורקים (גם בטלפון, ליד המקפיא),
     והקרטון "ממתין לשקילה"; בעמדה נוגעים בו ושוקלים את מה שהוצא. "סיום ההוצאה" מנפיק את טופס ההפשרה.
     אותו טופס יומי ואותן שורות כמו "הוצאת בשר לייצור" במסך הייצור (mout_rows / mout_thaw).
     זיהוי המדבקה – אותו זיהוי של מסך הייצור (PX מ-mod_production.js), עם הנתונים מ-carton_thaw_cfg.
     ================================================================================= */
  const TH = {cfg: null, list: null, cur: null, w: null, tare: 0, off: null};
  async function thawCfg(force) {
    if (TH.cfg && !force && Date.now() - TH.cfg._at < 600000) return TH.cfg;
    try { const c = await rpc("carton_thaw_cfg", {p_store: S()}); c._at = Date.now(); TH.cfg = c; LS.set("thawcfg", c); }
    catch (e) { TH.cfg = TH.cfg || LS.get("thawcfg", null); if (!TH.cfg) throw e; }
    return TH.cfg;
  }
  const thMat = id => ((TH.cfg && TH.cfg.mats) || []).find(m => m.id === id);
  const thClean = s => String(s || "").replace(/[^֐-׿a-zA-Z0-9 ]/g, "").replace(/\s+/g, " ").trim();
  async function thawView() {
    const v = $("#v");
    if (TH.off) { TH.off(); TH.off = null; }
    v.innerHTML = `<div class="crt crt-thaw"><div class="crt-prod"><a class="link" href="#carton">${esc(T("← העמדה"))}</a><h2>${esc(T("הוצאה להפשרה"))}</h2>
        <span class="mut" id="crt-thd"></span></div>
      <div id="crt-thscan"></div><div id="crt-thcard"></div>
      <div id="crt-thw"></div>
      <div id="crt-thwait"></div><div id="crt-throws"></div><div id="crt-thfin"></div></div>`;
    const host = $("#crt-thscan");
    if (typeof camBox === "function") camBox(host, code => thawScan(code), T("ברקוד הקרטון בתוך המסגרת"));
    else { host.innerHTML = `<form id="crt-thf" class="crt-search"><input id="crt-thq" autocomplete="off" placeholder="${esc(T("סרוק את מדבקת הקרטון"))}"><button class="btn">${esc(T("הוספה"))}</button></form>`;
      const inp = $("#crt-thq"); setTimeout(() => inp.focus(), 50); $("#crt-thf").onsubmit = e => { e.preventDefault(); thawScan(inp.value); inp.value = ""; }; }
    thawCfg().catch(e => say(e.message));
    await thawLoad();
  }
  async function thawLoad() {
    try { TH.list = await rpc("carton_thaw_list", {p_store: S()}); } catch (e) { const b = $("#crt-thwait"); if (b) b.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    thawDraw();
  }
  function thawDraw() {
    const L = TH.list; if (!L || !$("#crt-thd")) return;
    $("#crt-thd").innerHTML = `${esc(T("לייצור של"))} <b class="num">${dmy(L.date)}</b>${L.thaw && L.thaw.number ? ` · ${esc(T("טופס הפשרה"))} <b class="num">${esc(L.thaw.number)}</b>` : ""}`;
    const W = L.waiting || [];
    $("#crt-thwait").innerHTML = W.length ? `<h3>${esc(T("ממתינים לשקילה"))} (<span class="num">${W.length}</span>)</h3>
      <p class="mut">${esc(T("נוגעים בקרטון, שמים על ראש השקילה את מה שהוצא ממנו, ושומרים"))}</p>
      <div class="crt-thtiles">${W.map(r => `<button class="crt-thtile ${TH.w && TH.w.id === r.id ? "on" : ""}" data-w="${r.id}">
        <b data-noi18n>${esc(r.name || r.material)}</b><span data-noi18n>${esc(r.material)}${r.supplier ? " · " + esc(r.supplier) : ""}</span>
        <span class="mut">${r.carton_kg ? esc(T("קרטון")) + ` <span class="num">${(+r.carton_kg).toFixed(2)}</span> ` + esc(T("ק\"ג")) + " · " : ""}${esc(r.part ? T("חלק מהקרטון") : T("קרטון שלם בלי משקל"))}</span>
        <span class="mut sm">${esc(r.at)} · ${esc(r.worker || "")}${r.prod_date !== L.date ? " · " + esc(T("לייצור של")) + " " + dmy(r.prod_date) : ""}</span></button>`).join("")}</div>` : "";
    $$("#crt-thwait [data-w]").forEach(b => b.onclick = () => thawWeigh(W.find(r => r.id === b.dataset.w)));
    const R = L.rows || [], tot = R.reduce((s, r) => s + (+r.kg || 0), 0), locked = L.thaw && L.thaw.state === "approved";
    $("#crt-throws").innerHTML = R.length ? `<h3>${esc(T("מה יצא להפשרה"))}</h3><table class="crt-tbl">${R.map(r => `<tr>
        <td data-noi18n>${esc(r.material)}${r.name && r.name !== r.material ? `<br><span class="mut sm">${esc(r.name)}</span>` : ""}</td>
        <td class="num">${r.kg != null ? (+r.kg).toFixed(2) : "—"}</td><td>${esc(r.wait ? T("ממתין לשקילה") : r.part ? T("חלק") : T("שלם"))}</td>
        <td class="mut sm">${esc(r.at)} · ${esc(r.worker || "")}</td>
        <td>${!locked && (r.mine || L.admin) ? `<button class="btn ghost" data-thx="${r.id}">${esc(T("מחיקה"))}</button>` : ""}${!locked && !r.wait && r.src === "station" ? `<button class="btn ghost" data-thk="${r.id}">${esc(T("משקל"))}</button>` : ""}</td></tr>`).join("")}
        <tr class="tot"><td>${esc(T("סה\"כ"))} <span class="num">${R.length}</span></td><td class="num">${tot.toFixed(2)}</td><td></td><td></td><td></td></tr></table>`
      : `<p class="mut">${esc(T("עוד לא יצא כלום להפשרה ליום הזה"))}</p>`;
    $$("#crt-throws [data-thx]").forEach(b => b.onclick = async () => { if (!confirm(T("למחוק את הקרטון מההוצאה?"))) return;
      try { await rpc("carton_thaw_delete", {p_store: S(), p_id: b.dataset.thx}); thawLoad(); } catch (e) { say(e.message); } });
    $$("#crt-throws [data-thk]").forEach(b => b.onclick = () => thawWeigh(R.find(r => r.id === b.dataset.thk)));
    const waitHere = W.filter(r => r.prod_date === L.date).length;
    const open = (L.open || []).filter(x => x.state !== "approved");
    $("#crt-thfin").innerHTML = (R.length && !locked ? `<button class="btn amber huge" id="crt-thok" ${waitHere ? "disabled" : ""}>${esc(T("סיום ההוצאה – הנפקת טופס"))}</button>
        ${waitHere ? `<p class="mut">${esc(T("קודם לשקול את {0} הקרטונים שממתינים", [waitHere]))}</p>` : ""}` : "")
      + open.map(x => `<p class="state wait">${esc(T("טופס הפשרה פתוח לייצור של"))} <b class="num">${dmy(x.date)}</b>${x.number ? " (" + esc(x.number) + ")" : ""}
          <button class="btn" data-thfd="${x.date}">${esc(T("סיום ההוצאה"))}</button></p>`).join("");
    const fin = async d => {
      if (!confirm(T("לסיים את ההוצאה להפשרה ולהנפיק את הטופס? אחרי זה אי אפשר להוסיף לטופס הזה"))) return;
      try { const r = await rpc("carton_thaw_finish", {p_store: S(), p_date: d}); say(T("טופס הפשרה {0} הונפק", [r.number || ""])); TH.w = null; thawLoad(); }
      catch (e) { say(e.message); }
    };
    const ok = $("#crt-thok"); if (ok) ok.onclick = () => fin(L.date);
    $$("#crt-thfin [data-thfd]").forEach(b => b.onclick = () => fin(b.dataset.thfd));
  }

  // ---------- סריקה ----------
  async function thawScan(raw) {
    raw = String(raw || "").trim(); const box = $("#crt-thcard"); if (!raw || !box) return;
    box.innerHTML = `<p class="state wait">${esc(T("מחפש…"))}</p>`;
    let C = null; try { C = await thawCfg(); } catch (e) { /* בלי זיהוי מדבקות – רק מהקבלה */ }
    let rec = null;
    if (C && typeof PX !== "undefined") { try { const p = PX.parseLabel(C, raw); if (p && p.kind !== "unknown") rec = PX.record(C, p); } catch (e) { /* */ } }
    let lk = {recv: {}, taken: {n: 0}}; try { lk = await rpc("carton_thaw_lookup", {p_store: S(), p_barcode: raw}); } catch (e) { box.innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    const rv = lk.recv || {}, tk = lk.taken || {n: 0};
    if (tk.full) { box.innerHTML = `<div class="card bad"><b>${esc(T("הקרטון הזה כבר יצא שלם להפשרה"))}</b><p class="mut">${esc(tk.last || "")}</p></div>`; return; }
    const name = (rec && rec.name) || rv.item || "", sup = (rec && rec.sup) || rv.supplier || "";
    const kg = (rec && +rec.kg > 0 ? +rec.kg : null) || (+rv.kg > 0 ? +rv.kg : null) || (+tk.carton_kg > 0 ? +tk.carton_kg : null);
    const exp = (rec && rec.expiry) || rv.expires_on || "", lot = (rec && rec.lot) || rv.lot || "";
    const info = [rec && rec.slaughter ? T("שחיטה") + " " + dmy(rec.slaughter) : "", exp ? T("תוקף") + " " + dmy(exp) : "", lot ? T("אצווה") + " " + lot : ""].filter(Boolean).join(" · ");
    const key = (rec && rec.code) || thClean(name);
    const map = (C && C.map) || {};
    let mat = (rv.raw_material_id && C && C.rm && C.rm[rv.raw_material_id]) || (rec && rec.code && map[rec.code]) || (name && map[thClean(name)]) || "";
    TH.cur = {raw, name, sup, kg, exp, info, key, mat, tk};
    thawCard();
  }
  function thawCard() {
    const c = TH.cur, box = $("#crt-thcard"); if (!c || !box) return;
    const left = c.tk.n && c.kg ? Math.max(0, c.kg - (+c.tk.kg || 0)) : null;
    const m = thMat(c.mat);
    box.innerHTML = `<div class="card ${c.name ? "ok" : "wait"} crt-ocard">
      <div class="crt-oh"><b data-noi18n>${esc(c.name || T("מדבקה לא מוכרת"))}</b><span class="num mut" dir="ltr">${esc(c.raw)}</span></div>
      <div class="crt-ofacts">${c.sup ? `<span data-noi18n>${esc(c.sup)}</span>` : ""}
        <span>${esc(T("משקל הקרטון"))} <b class="num">${c.kg ? c.kg.toFixed(2) : "—"}</b></span>${c.info ? `<span>${esc(c.info)}</span>` : ""}</div>
      ${c.tk.n ? `<p class="state wait">${esc(T("כבר יצא מהקרטון הזה"))}: <b class="num">${(+c.tk.kg || 0).toFixed(2)}</b> ${esc(T("ק\"ג"))}${+c.tk.wait ? " + " + esc(T("{0} ממתינים לשקילה", [c.tk.wait])) : ""}${left != null ? ` · ${esc(T("נשאר בערך"))} <b class="num">${left.toFixed(2)}</b>` : ""}</p>` : ""}
      <div class="crt-thmat">${esc(T("איזה בשר"))}: ${m ? `<b data-noi18n>${esc(m.name)}</b> <button class="btn ghost" id="crt-thmc">${esc(T("שינוי"))}</button>` : `<button class="btn amber" id="crt-thmc">${esc(T("לבחור איזה בשר"))}</button>`}</div>
      <div class="crt-obtns"><button class="btn amber crt-lg" id="crt-thall" ${m ? "" : "disabled"}>${esc(c.tk.n ? T("כל מה שנשאר בקרטון") : T("כל הקרטון"))}${!(c.tk.n ? left != null && !+c.tk.wait : c.kg) ? "<br><small>" + esc(T("נשקל אחר כך בעמדה")) + "</small>" : ""}</button>
        <button class="btn crt-lg" id="crt-thpart" ${m ? "" : "disabled"}>${esc(T("חלק – לשקול אחר כך"))}</button></div></div>`;
    $("#crt-thmc").onclick = thawPickMat;
    $("#crt-thall").onclick = () => thawSave(false);
    $("#crt-thpart").onclick = () => thawSave(true);
  }
  function thawPickMat() {
    const box = $("#crt-thcard"), mats = (TH.cfg && TH.cfg.mats) || [];
    box.insertAdjacentHTML("beforeend", `<div class="card crt-thpick"><input id="crt-thmq" placeholder="${esc(T("חיפוש"))}" autocomplete="off"><div id="crt-thml" class="crt-thml"></div></div>`);
    const draw = () => { const q = $("#crt-thmq").value.trim();
      $("#crt-thml").innerHTML = mats.filter(x => !q || x.name.includes(q)).map(x => `<button class="btn ghost" data-m="${x.id}" data-noi18n>${esc(x.name)}</button>`).join("") || `<p class="mut">${esc(T("אין"))}</p>`;
      $$("#crt-thml [data-m]").forEach(b => b.onclick = () => { TH.cur.mat = b.dataset.m; TH.cur.picked = true; thawCard(); }); };
    $("#crt-thmq").oninput = draw; draw(); $("#crt-thmq").focus();
  }
  async function thawSave(part) {
    const c = TH.cur; if (!c || !c.mat) return;
    const row = {client_id: uuid(), barcode: c.raw, part, kg: c.kg, ingredient_id: c.mat, supplier: c.sup, carton_name: c.name, info: c.info, expiry: c.exp || null,
                 key: c.picked && c.key ? c.key : ""};
    try {
      const r = await rpc("carton_thaw_scan", {p_store: S(), p_row: row});
      $("#crt-thcard").innerHTML = `<p class="state ok">${esc(r.row.wait ? T("נרשם – ממתין לשקילה בעמדה: {0}", [c.name || r.row.material]) : T("נרשם: {0} – {1} ק\"ג", [c.name || r.row.material, (+r.row.kg).toFixed(2)]))}</p>`;
      TH.cur = null; if (TH.cfg && row.key) TH.cfg.map[row.key] = c.mat;
      thawLoad();
    } catch (e) { say(e.message); }
  }

  // ---------- שקילה של מה שהוצא ----------
  function thawWeigh(r) {
    if (!r) return; TH.w = r; thawDraw();
    const box = $("#crt-thw"); if (!box) return;
    if (TH.off) { TH.off(); TH.off = null; }
    TH.tare = 0;
    box.innerHTML = `<div class="card crt-thwc"><div class="crt-oh"><b data-noi18n>${esc(r.name || r.material)}</b>
        <span class="mut">${r.carton_kg ? esc(T("קרטון")) + ` <span class="num">${(+r.carton_kg).toFixed(2)}</span> ` + esc(T("ק\"ג")) : ""}</span></div>
      <p class="mut">${esc(T("שמים על ראש השקילה את מה שהוצא מהקרטון"))}</p>
      ${scaleHtml(true)}
      <div class="crt-row"><button class="btn" id="crt-thtare" data-key="0">${esc(T("טרה (כלי ריק)"))}</button>
        <input id="crt-thman" class="num crt-kg" inputmode="decimal" placeholder="${esc(T("או להקליד ק\"ג"))}"></div>
      <div class="crt-obtns"><button class="btn amber huge" id="crt-thws" data-key="Enter" disabled>${esc(T("שמור"))}</button><button class="btn ghost" id="crt-thwx">${esc(T("ביטול"))}</button></div></div>`;
    const net = g => Math.max(0, g - TH.tare);
    const btn = $("#crt-thws"), man = $("#crt-thman");
    const state = () => { const mv = parseFloat((man.value || "").replace(",", "."));
      btn.disabled = !(mv > 0 || (SC.live() && SC.stable && net(SC.g) > 0)); };
    TH.off = bindScale(box, net, state);
    man.oninput = state;
    $("#crt-thtare").onclick = () => { if (!SC.live() || !SC.stable) return say(T("צריך משקל יציב")); TH.tare = SC.g; state(); };
    $("#crt-thwx").onclick = () => { if (TH.off) { TH.off(); TH.off = null; } TH.w = null; box.innerHTML = ""; thawDraw(); };
    btn.onclick = async () => {
      const mv = parseFloat((man.value || "").replace(",", "."));
      const kg = mv > 0 ? mv : Math.round(net(SC.g)) / 1000;
      if (!(kg > 0)) return;
      if (r.carton_kg && kg > +r.carton_kg * 1.05 && !confirm(T("{0} ק\"ג – יותר ממשקל הקרטון ({1}). בטוח?", [kg.toFixed(2), (+r.carton_kg).toFixed(2)]))) return;
      try { await rpc("carton_thaw_weigh", {p_store: S(), p_id: r.id, p_kg: kg}); say(T("נשמר: {0} ק\"ג", [kg.toFixed(2)]));
        if (TH.off) { TH.off(); TH.off = null; } TH.w = null; box.innerHTML = ""; thawLoad(); }
      catch (e) { say(e.message); }
    };
    box.scrollIntoView({behavior: "smooth", block: "start"});
  }

  /* =================================================================================
     פירוק רבעים בעמדה (0231, אפי 17/12): נתחים שלא נשקלים במכונת האריזה. כל הנתחים; טרי.
     המדבקה – זהה למדבקת מכונת האריזה (הסוכן מצייר את הפורמט של הפריט ב-012, qw_label) + פרטי הרבע במקום פנוי:
     שחיטת …, מספר ותאריך שחיטה, משחטה, ספק, הרבע. פריט שלא במכונה / סוכן ישן / כשרות הרבע שונה מהכרטיס →
     מדבקה של העמדה (אותם פרטים, ברקוד שקיל של הקופה, הכשרות של הרבע).
     ================================================================================= */
  const QW = {home: null, plu: null, name: null, tare: 0, off: null, busy: false};
  async function qwLoad() { try { QW.home = await rpc("qw_home", {p_store: S()}); } catch (e) { QW.home = null; } return QW.home; }
  const qwOpen = () => QW.home && QW.home.open;
  function qwTile() {
    const o = qwOpen(); if (!o) return "";
    return `<a class="crt-qopen" href="#carton:q"><b>${esc(T("פירוק פתוח"))}: <span data-noi18n>${esc(o.part)}</span></b>
      <span class="mut">${esc(o.supplier || "")}${o.slaughter_no ? " · " + esc(T("שחיטה")) + " " + esc(o.slaughter_no) : ""} · ${esc(T("לשקול נתחים מהרבע"))}</span></a>`;
  }
  const shechitaText = s => !s ? "" : /^(שחיטת|בד"ץ|בד״ץ|רבנות|הרבנות)/.test(s) ? s : "שחיטת " + s;
  function qwInfoLines(o) {                          // על המדבקה – תמיד בעברית
    return [shechitaText(o.shechita), o.slaughter_no ? "מס' שחיטה " + o.slaughter_no : "", o.slaughter_date ? "ת. שחיטה " + dmy(o.slaughter_date) : "",
            o.slaughterhouse ? "משחטה: " + o.slaughterhouse : "", o.supplier ? "ספק: " + o.supplier : "", o.part ? "מקור: " + o.part : ""].filter(Boolean);
  }
  async function qwView() {
    const v = $("#v");
    if (QW.off) { QW.off(); QW.off = null; }
    v.innerHTML = `<p class="state wait">${esc(T("טוען…"))}</p>`;
    await qwLoad();
    const o = qwOpen();
    if (!o) { v.innerHTML = `<div class="crt"><a class="link" href="#carton">${esc(T("← העמדה"))}</a><p class="state wait">${esc(T("אין פירוק פתוח. פותחים פירוק במסך הייצור (פירוק רבעים)."))}</p></div>`; return; }
    v.innerHTML = `<div class="crt crt-q"><div class="crt-prod"><a class="link" href="#carton">${esc(T("← העמדה"))}</a>
        <h2>${esc(T("פירוק"))}: <span data-noi18n>${esc(o.part)}</span></h2><div id="crt-qinfo"></div></div>
      <div id="crt-qw"></div>
      <form id="crt-qf" class="crt-search"><input id="crt-qq" autocomplete="off" placeholder="${esc(T("איזה נתח? שם או קוד"))}"><button class="btn">${esc(T("חפש"))}</button></form>
      <div id="crt-qres"></div><div id="crt-qlist"></div></div>`;
    qwInfo(); qwList();
    const inp = $("#crt-qq"); setTimeout(() => inp.focus(), 50);
    const go = () => qwSearch(inp.value.trim());
    inp.oninput = () => { if (inp.value.trim().length >= 2 || /^\d+$/.test(inp.value.trim())) go(); };
    $("#crt-qf").onsubmit = e => { e.preventDefault(); go(); };
    applyLang();
  }
  function qwInfo() {
    const o = qwOpen(), box = $("#crt-qinfo"); if (!o || !box) return;
    const f = [o.supplier, o.slaughter_no ? T("שחיטה") + " " + o.slaughter_no : "", o.slaughter_date ? T("ת. שחיטה") + " " + dmy(o.slaughter_date) : "",
               o.slaughterhouse ? T("משחטה") + ": " + o.slaughterhouse : "", o.kosher || "", shechitaText(o.shechita)].filter(Boolean);
    box.innerHTML = `<p class="crt-qfacts" data-noi18n>${f.map(esc).join(" · ")}</p>
      ${!o.kosher || !o.shechita ? `<p class="state wait">${esc(T("חסרים פרטי כשרות לרבע – כדאי למלא לפני השקילה"))}</p>` : ""}
      <button class="btn ghost" id="crt-qed">${esc(T("פרטי הרבע למדבקה"))}</button><div id="crt-qedb"></div>`;
    $("#crt-qed").onclick = qwEdit;
  }
  function qwEdit() {
    const o = qwOpen(), box = $("#crt-qedb"); if (!o || !box) return;
    const opt = (v, cur) => `<option ${v === (cur || "") ? "selected" : ""}>${esc(v)}</option>`;
    box.innerHTML = `<div class="card crt-qed">
      <label>${esc(T("כשרות"))}<select id="qe-k">${opt("", o.kosher)}${opt("חלק", o.kosher)}${opt("כשר", o.kosher)}</select></label>
      <label>${esc(T("שחיטה (עטרה, מחפוד…)"))}<input id="qe-s" list="qe-sl" value="${esc(o.shechita || "")}" autocomplete="off">
        <datalist id="qe-sl"><option>עטרה</option><option>מחפוד</option><option>הרבנות לכשרות ארצית</option><option>בד"ץ</option></datalist></label>
      <label>${esc(T("משחטה"))}<input id="qe-h" value="${esc(o.slaughterhouse || "")}" autocomplete="off"></label>
      <label>${esc(T("מספר שחיטה"))}<input id="qe-n" value="${esc(o.slaughter_no || "")}" autocomplete="off"></label>
      <label>${esc(T("תאריך שחיטה"))}<input id="qe-d" type="date" value="${esc(o.slaughter_date || "")}"></label>
      ${o.kosher_note ? `<p class="mut sm" data-noi18n>${esc(T("מהקבלה"))}: ${esc(o.kosher_note)}</p>` : ""}
      <div class="crt-obtns"><button class="btn amber" id="qe-ok">${esc(T("שמור"))}</button><button class="btn ghost" id="qe-x">${esc(T("ביטול"))}</button></div></div>`;
    $("#qe-x").onclick = () => { box.innerHTML = ""; };
    $("#qe-ok").onclick = async () => {
      try {
        const r = await rpc("qw_set_info", {p_store: S(), p_quarter: o.quarter_id, p: {kosher: $("#qe-k").value, shechita: $("#qe-s").value,
          slaughterhouse: $("#qe-h").value, slaughter_no: $("#qe-n").value, slaughter_date: $("#qe-d").value || null}});
        QW.home.open = Object.assign({}, QW.home.open, r); box.innerHTML = ""; qwInfo(); say(T("נשמר"));
      } catch (e) { say(e.message); }
    };
  }
  async function qwSearch(q) {
    const res = $("#crt-qres"); if (!res) return;
    if (!q) { res.innerHTML = ""; return; }
    const words = q.split(/\s+/).filter(Boolean);
    const hits = (await products()).filter(p => p.meat !== false && words.every(w => (p.name || "").includes(w) || String(p.plu).startsWith(w))).slice(0, 12);
    res.innerHTML = hits.length ? `<div class="crt-tiles">${hits.map(p => `<button class="crt-tile" data-qp="${p.plu}">${thumb(p.plu)}<b data-noi18n>${esc(p.name)}</b><span class="num mut">${p.plu}</span></button>`).join("")}</div>`
      : `<p class="mut">${esc(T("לא נמצא – לנסות חלק מהשם או את הקוד"))}</p>`;
    $$("#crt-qres [data-qp]").forEach(b => b.onclick = () => { const p = hits.find(x => String(x.plu) === b.dataset.qp); qwWeigh(p); });
  }
  function qwWeigh(p) {
    const box = $("#crt-qw"); if (!box || !p) return;
    if (QW.off) { QW.off(); QW.off = null; }
    QW.plu = p.plu; QW.name = p.name; QW.tare = 0;
    $("#crt-qres").innerHTML = ""; $("#crt-qq").value = "";
    box.innerHTML = `<div class="card crt-thwc"><div class="crt-oh"><b data-noi18n>${esc(p.name)}</b><span class="num mut">${p.plu}</span></div>
      ${scaleHtml(true)}
      <div class="crt-row"><button class="btn" id="crt-thtare" data-key="0">${esc(T("טרה (מגש / שקית ריקה)"))}</button>
        <input id="crt-qman" class="num crt-kg" inputmode="decimal" placeholder="${esc(T("או להקליד ק\"ג"))}"></div>
      <div class="crt-obtns"><button class="btn amber huge" id="crt-thws" data-key="Enter" disabled>${esc(T("שקילה והדפסה"))}</button><button class="btn ghost" id="crt-qx">${esc(T("נתח אחר"))}</button></div>
      <p id="crt-qmsg" class="mut"></p></div>`;
    const net = g => Math.max(0, g - QW.tare);
    const btn = $("#crt-thws"), man = $("#crt-qman");
    const state = () => { const mv = parseFloat((man.value || "").replace(",", "."));
      btn.disabled = QW.busy || !(mv > 0 || (SC.live() && SC.stable && net(SC.g) > 0)); };
    QW.off = bindScale(box, net, state);
    man.oninput = state;
    $("#crt-thtare").onclick = () => { if (!SC.live() || !SC.stable) return say(T("צריך משקל יציב")); QW.tare = SC.g; state(); };
    $("#crt-qx").onclick = () => { if (QW.off) { QW.off(); QW.off = null; } box.innerHTML = ""; $("#crt-qq").focus(); };
    btn.onclick = async () => {
      const mv = parseFloat((man.value || "").replace(",", "."));
      const kg = mv > 0 ? mv : Math.round(net(SC.g)) / 1000;
      if (!(kg > 0) || QW.busy) return;
      QW.busy = true; state();
      const cid = uuid();
      try {
        const args = {quarter_id: qwOpen().quarter_id, plu: p.plu, kg, tare_g: QW.tare ? Math.round(QW.tare) : null, client_id: cid, station: station()};
        let r = await rpc("qw_weigh", {p_store: S(), p: args});
        if (r.need_confirm) {
          if (!confirm(T("הכשרות של הרבע ({0}) שונה מהכשרות בכרטיס של {1} ({2}). להדפיס לפי הרבע?", [r.quarter, p.name, r.card]))) { QW.busy = false; state(); return; }
          r = await rpc("qw_weigh", {p_store: S(), p: Object.assign(args, {confirm_kosher: true})});
        }
        $("#crt-qmsg").textContent = T("נשקל {0} ק\"ג – מדפיס…", [kg.toFixed(3)]);
        man.value = "";
        const pr = await qwPrint(r.weigh, r.label, r.info);
        $("#crt-qmsg").textContent = pr === true ? T("הודפס: {0} – {1} ק\"ג", [p.name, kg.toFixed(3)]) : T("נשמר, אבל ההדפסה נכשלה: {0}", [pr]);
        keyBeep(990);
        await qwLoad(); qwList();
      } catch (e) { say(e.message); }
      QW.busy = false; state();
    };
    box.scrollIntoView({behavior: "smooth", block: "start"});
  }
  function qwList() {
    const box = $("#crt-qlist"), h = QW.home; if (!box || !h) return;
    const W = h.weighs || [];
    box.innerHTML = W.length ? `<h3>${esc(T("נשקל בעמדה בפירוק הזה"))} (<span class="num">${W.length}</span> · <span class="num">${(+h.sum.kg).toFixed(3)}</span> ${esc(T("ק\"ג"))})</h3>
      <table class="crt-tbl">${W.map(w => `<tr><td data-noi18n>${esc(w.name || w.plu)}</td><td class="num">${(+w.kg).toFixed(3)}</td>
        <td class="mut sm">${esc(String(w.at).slice(11, 16))} · ${esc(w.by || "")}</td>
        <td><button class="btn ghost" data-qr="${w.id}">${esc(T("הדפס שוב"))}</button><button class="btn ghost" data-qc="${w.id}">${esc(T("ביטול"))}</button></td></tr>`).join("")}</table>`
      : `<p class="mut">${esc(T("עוד לא נשקל כלום בעמדה בפירוק הזה"))}</p>`;
    $$("#crt-qlist [data-qr]").forEach(b => b.onclick = async () => {
      const w = W.find(x => String(x.id) === b.dataset.qr);
      const pr = await qwPrint(w, {name: w.name, kg: +w.kg, total: +w.total, price: w.kg > 0 ? +w.total / +w.kg : null, barcode: w.barcode,
                                   pack_date: String(w.at).slice(0, 10), kosher: qwOpen().kosher}, qwOpen());
      if (pr !== true) say(pr);
    });
    $$("#crt-qlist [data-qc]").forEach(b => b.onclick = async () => {
      const why = prompt(T("לבטל את השקילה? המשקל יורד מהמלאי. סיבה:")); if (why === null) return;
      try { await rpc("qw_cancel", {p_store: S(), p_id: +b.dataset.qc, p_reason: why || null}); await qwLoad(); qwList(); } catch (e) { say(e.message); }
    });
  }
  // הסוכן מצייר את מדבקת המכונה (PNG, 8 נק'/מ"מ). null → מדבקה של העמדה
  async function qwAgentPng(weighId) {
    try {
      const t = await rpc("qw_label", {p_store: S(), p_id: weighId});
      for (let i = 0; i < 30; i++) {
        await new Promise(ok => setTimeout(ok, 700));
        const r = await rpc("qw_label_result", {p_store: S(), p_task: t.id});
        if (["done", "reported", "failed"].includes(r.state)) return r.result && r.result.print_png_b64 ? r.result : null;
      }
    } catch (e) { /* בלי סוכן – מדבקה של העמדה */ }
    return null;
  }
  const loadImg = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
  // המקום הפנוי הגדול במדבקה: רצועה לכל הגובה או פס לכל הרוחב
  function freeBox(cv) {
    const W = cv.width, H = cv.height, d = cv.getContext("2d").getImageData(0, 0, W, H).data;
    const dark = (x, y) => { const o = (y * W + x) * 4; return d[o + 3] > 0 && d[o] < 128; };
    const col = Array.from({length: W}, (_, x) => { for (let y = 0; y < H; y += 2) if (dark(x, y)) return false; return true; });
    const row = Array.from({length: H}, (_, y) => { for (let x = 0; x < W; x += 2) if (dark(x, y)) return false; return true; });
    const run = a => { let b = [0, 0], s = -1; a.forEach((e, i) => { if (e) { if (s < 0) s = i; if (i - s + 1 > b[1] - b[0]) b = [s, i + 1]; } else s = -1; }); return b; };
    const c = run(col), r = run(row);
    const cb = {x: c[0], y: 0, w: c[1] - c[0], h: H}, rb = {x: 0, y: r[0], w: W, h: r[1] - r[0]};
    const best = cb.w * cb.h >= rb.w * rb.h ? cb : rb;
    return best.w >= 100 && best.h >= 100 ? best : null;       // לפחות ~12 מ"מ
  }
  function drawLines(cv, box, lines) {
    const x = cv.getContext("2d"); x.setTransform(1, 0, 0, 1, 0, 0); const pad = 8, lh0 = Math.min(30, Math.floor((box.h - pad * 2) / Math.max(1, lines.length)));
    x.fillStyle = "#000"; x.textAlign = "right"; x.textBaseline = "top"; x.direction = "rtl";
    lines.forEach((t, i) => {
      let fs = lh0 - 4;
      do { x.font = `700 ${fs}px "IBM Plex Sans Hebrew", Arial, sans-serif`; } while (x.measureText(t).width > box.w - pad * 2 && --fs > 10);
      x.fillText(t, box.x + box.w - pad, box.y + pad + i * lh0);
    });
  }
  function ean13Bits(code) {
    const Lc = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
    const Rc = Lc.map(s => s.replace(/./g, c => c === "0" ? "1" : "0")), Gc = Rc.map(s => s.split("").reverse().join(""));
    const par = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"][+code[0]];
    let b = "101"; for (let i = 0; i < 6; i++) b += (par[i] === "L" ? Lc : Gc)[+code[1 + i]];
    b += "01010"; for (let i = 7; i < 13; i++) b += Rc[+code[i]]; return b + "101";
  }
  // המדבקה של העמדה לנתח (99×80, 8 נק'/מ"מ) – כשאין מדבקת מכונה
  function qwCanvas(L, o) {
    const cv = document.createElement("canvas"); cv.width = 792; cv.height = 640;
    const x = cv.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, 792, 640); x.fillStyle = "#000"; x.direction = "rtl"; x.textAlign = "right"; x.textBaseline = "top";
    const F = (w, s) => (x.font = `${w} ${s}px "IBM Plex Sans Hebrew", Arial, sans-serif`);
    const fit = (t, w, s, wt = 700) => { do F(wt, s); while (x.measureText(t).width > w && --s > 12); };
    fit(L.name || "", 760, 64); x.fillText(L.name || "", 776, 16);
    F(400, 26); x.fillText([STORE.name || "", L.kosher ? "כשרות: " + L.kosher : ""].filter(Boolean).join(" · "), 776, 96);
    const row = (lbl, val, y) => { F(400, 26); x.fillText(lbl, 776, y); F(700, 40); x.textAlign = "left"; x.fillText(val, 300, y - 6); x.textAlign = "right"; };
    row("משקל ק\"ג", (+L.kg).toFixed(3), 150);
    if (L.price) row("מחיר לק\"ג ₪", (+L.price).toFixed(2), 200);
    if (L.total) row("סה\"כ לתשלום ₪", (+L.total).toFixed(2), 250);
    F(400, 24); x.fillText(`תאריך אריזה ${dmy(L.pack_date)}${L.use_by ? "   לשימוש עד " + dmy(L.use_by) : ""}`, 776, 310);
    if (L.storage_text) { fit(L.storage_text, 760, 22, 400); x.fillText(L.storage_text, 776, 342); }
    drawLines(cv, {x: 300, y: 380, w: 484, h: 250}, qwInfoLines(o));
    if (L.barcode && /^\d{13}$/.test(L.barcode)) {
      const bits = ean13Bits(L.barcode), m = 3, bx = 24, by = 400;
      for (let i = 0; i < bits.length; i++) if (bits[i] === "1") x.fillRect(bx + i * m, by, m, i < 3 || (i >= 45 && i < 50) || i >= 92 ? 170 : 160);
      F(400, 24); x.textAlign = "center"; x.direction = "ltr"; x.fillText(L.barcode, bx + 95 * m / 2, by + 174);
    }
    return cv;
  }
  async function printCv(cv, copies = 1) {
    const c = PR.cfg(), n = Math.max(1, Math.min(9, copies));
    const out = c.rotate ? rotated(bw(cv), c.rotate) : bw(cv);
    if (c.mode === "zebra") { try { return await ZB.write(zplCopies(canvasZpl(out), n)); } catch (e) { return e.name === "AbortError" ? T("תוכנת זברה לא ענתה בזמן") : e.message; } }
    if (c.mode === "net") { try { await SC.netCall("/station/print", {body: {printer: SC.netCfg().printer || null, zpl: zplCopies(canvasZpl(out), n)}, timeout: 15000}); return true; } catch (e) { return e.message; } }
    const [pw, ph] = c.rotate === 90 || c.rotate === 270 ? [80, 99] : [99, 80];
    printFrame(pages(`<img src="${out.toDataURL("image/png")}" alt="">`, n), `@page{size:${pw}mm ${ph}mm;margin:0}html,body{margin:0;background:#fff}img{width:${pw}mm;height:${ph}mm;display:block;image-rendering:pixelated}`);
    return true;
  }
  async function qwPrint(w, L, info) {
    const o = Object.assign({}, qwOpen() || {}, info || {});
    let cv = null;
    // כשרות הרבע שונה מהכרטיס – מדבקת המכונה הייתה מציירת את סמל הכרטיס; אז מדבקה של העמדה
    const kosherSame = !w.kosher_confirmed;
    if (kosherSame) {
      const r = await qwAgentPng(w.id);
      if (r) {
        const img = await loadImg("data:image/png;base64," + r.print_png_b64);
        let m = document.createElement("canvas"); m.width = img.naturalWidth; m.height = img.naturalHeight;
        const mx = m.getContext("2d"); mx.fillStyle = "#fff"; mx.fillRect(0, 0, m.width, m.height); mx.drawImage(img, 0, 0);
        if (m.height > m.width) m = rotated(m, 90);           // המדבקה במכונה לאורך (הטקסט קורא מלמעלה למטה) – בעמדה לרוחב (99×80)
        const fb = freeBox(m);
        if (fb) drawLines(m, fb, qwInfoLines(o)); else say(T("אין מקום פנוי במדבקה לפרטי הרבע"));
        cv = m;
      }
    }
    if (!cv) cv = qwCanvas(L, o);
    return printCv(cv, 1);
  }

  /* =================================================================================
     ניתוב
     ================================================================================= */
  function view(arg) {
    if (typeof camStop === "function") camStop();
    if (QW.off && arg !== "q") { QW.off(); QW.off = null; }
    const a = arg || "";
    if (a === "q") return qwView();
    if (a === "out") return outView();
    if (a === "thaw") return thawView();
    if (a === "day") return dayView();
    if (a === "set") return setView();
    if (a.startsWith("p=")) { const [p, pl] = a.slice(2).split("&plan="); return stationView(p, pl || null); }
    if (a.startsWith("close=")) return closeProductView(a.slice(6));
    return stationView(null);
  }
  /* ---------- קיצורי מקלדת נומרית (אפי 16/12): 0 = טרה, Enter = הדפסה/שמירה, + / − = מגשים ----------
     רק במקלדת הנומרית (e.code), לא כשמקלידים בשדה, צליל קצר כשהפעולה בוצעה. */
  let KEY_LAST_GO = 0;
  function keyBeep(hz) {
    try { const A = keyBeep.a || (keyBeep.a = new (window.AudioContext || window.webkitAudioContext)());
      const o = A.createOscillator(), g = A.createGain(); o.frequency.value = hz; g.gain.value = 0.08;
      o.connect(g); g.connect(A.destination); o.start(); o.stop(A.currentTime + 0.09); } catch (e) {}
  }
  function keyPress(id) {
    const b = document.getElementById(id);
    if (!b || b.disabled || !b.offsetParent) return false;
    b.click(); return true;
  }
  // ניווט בחצים של המקלדת הנומרית (אפי 16/12): 8/2/4/6 = למעלה/למטה/שמאל/ימין בין הכפתורים והאריחים במסך,
  // Enter = לחיצה על מה שמסומן (במסך השקילה Enter נשאר הדפסה), נקודה = חזרה למסך הראשי של העמדה.
  const NAV = {Numpad8: [0, -1], Numpad2: [0, 1], Numpad4: [-1, 0], Numpad6: [1, 0]};
  function navItems() {
    const v = document.getElementById("v"); if (!v) return [];
    return [...v.querySelectorAll("button:not([disabled]), a[href], .crt-tile")].filter(x => {
      const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !x.closest("[hidden]");
    });
  }
  function navMove(dx, dy) {
    const all = navItems(); if (!all.length) return false;
    const cur = document.activeElement && all.includes(document.activeElement) ? document.activeElement : null;
    if (!cur) { all[0].focus(); all[0].scrollIntoView({block: "nearest"}); return true; }
    const c = cur.getBoundingClientRect(), cx = c.left + c.width / 2, cy = c.top + c.height / 2;
    let best = null, bd = Infinity;
    for (const x of all) {
      if (x === cur) continue;
      const r = x.getBoundingClientRect(), px = r.left + r.width / 2 - cx, py = r.top + r.height / 2 - cy;
      const along = px * dx + py * dy; if (along <= 4) continue;              // רק בכיוון המבוקש
      const side = Math.abs(dx ? py : px), d = along + side * 2;
      if (d < bd) { bd = d; best = x; }
    }
    if (best) { best.focus(); best.scrollIntoView({block: "nearest", behavior: "smooth"}); }
    return !!best;
  }
  function onStationKey(e) {
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    if (!/^Numpad(\d|Enter|Add|Subtract|Decimal)$/.test(e.code)) return;
    if (!location.hash.startsWith("#carton") && !document.getElementById("crt-top") && !document.getElementById("crt-thws")) return;
    const t = e.target, tag = t && t.tagName;
    const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable);
    // חצים: מחוץ לשדה – תמיד; בתוך שדה – רק כש-NumLock כבוי (אז המקש שולח חץ ולא ספרה)
    if (NAV[e.code] && (!typing || /^Arrow/.test(e.key))) {
      if (navMove(...NAV[e.code])) { e.preventDefault(); keyBeep(440); }
      return;
    }
    if (typing) return;
    const weigh = document.getElementById("crt-print-b") || document.getElementById("crt-thws");
    if (e.code === "NumpadDecimal") { if (location.hash !== "#carton") { e.preventDefault(); location.hash = "#carton"; } return; }
    if (e.code === "NumpadEnter" && !weigh) {
      const a = document.activeElement, v = document.getElementById("v");
      if (a && v && v.contains(a) && a !== v) { e.preventDefault(); a.click(); keyBeep(990); }
      return;
    }
    if (!document.getElementById("crt-top") && !document.getElementById("crt-thws")) return;
    if (!/^Numpad(0|Enter|Add|Subtract)$/.test(e.code)) return;
    const thaw = !!document.getElementById("crt-thws");
    let done = false;
    if (e.code === "Numpad0") done = keyPress(thaw ? "crt-thtare" : "crt-tare") && (keyBeep(660), true);
    else if (e.code === "NumpadEnter") {
      if (Date.now() - KEY_LAST_GO < 2000) { e.preventDefault(); return; }   // לחיצה כפולה לא מדפיסה פעמיים
      done = keyPress(thaw ? "crt-thws" : "crt-print-b");
      if (done) { KEY_LAST_GO = Date.now(); keyBeep(990); }
    } else if (!thaw) done = keyPress(e.code === "NumpadAdd" ? "crt-tp" : "crt-tm") && (keyBeep(520), true);
    if (done || e.code === "NumpadEnter") e.preventDefault();
  }
  if (!window.__crtKeys) { window.__crtKeys = true; document.addEventListener("keydown", onStationKey); }

  if (window.CTN_TEST) window.CTN_TEST = {labelCanvas, longCode, qrMatrix, canvasZpl, localBarcode, printLabel, bulkCopies, onStationKey, resetKeys: () => { KEY_LAST_GO = 0; }, setHome: h => { HOME = h; }};   // לבדיקות בלבד
  registerModule({key: "carton", title: "עמדת קרטונים", desc: "שקילת קרטונים, מדבקה ויציאה מהמלאי", view});
})();
