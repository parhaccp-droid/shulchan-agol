/* שולחן עגול – מדחום דקירה ב-Bluetooth (אפי 10/12: "מודדים, לוחצים על כפתור במדחום, והמדידה נרשמת עם שעה ותאריך").
   עובד בכרום באנדרואיד (Web Bluetooth). אין צורך לגעת במודולים: הרכיב מזהה לבד שדות טמפרטורה במסך
   (טפסי בטיחות, שאלות בקבלה, טמפרטורה במנה בייצור) ומוסיף ליד כל אחד כפתור קטן "מדחום".
   לחיצה על HOLD במדחום (נעילת המדידה) → הערך נכנס לשדה הפעיל (האחרון שנגעו בו, אחרת הראשון הריק)
   ונרשם ביומן בענן (temp_readings, 0370) עם שעה, מדחום, עובד ומסך.
   דגמים (מתאמים):
     inkbird – Inkbird IHT-2PB: שירות 0xFFE0, נתונים ffe4 (notify), פקודות ffe9. מסגרת 55 AA <קוד> <אורך> <נתונים> <סכום>.
               קוד 01 = דגלים (0x04 = HOLD), 02/04/06 = טמפרטורה ‎°C (int16 BE, עשיריות), 08/09/0A = הטמפרטורה הנעולה.
               פוענח בקוד פתוח (github.com/zampix1/ha-inkbird-iht2pb-local, MIT) – לא תיעוד רשמי.
     hts     – שירות Health Thermometer התקני 0x1809 (Comark BT125/BT42/BT48): 2A1E רציף, 2A1C = לחיצה על הכפתור.
   שדה טמפרטורה = input עם data-thermo, או input מספרי ש-placeholder/התווית/היחידה שלו כוללים "°" או "טמפ".
   API: THERMO.connect(), THERMO.disconnect(), THERMO.state(), THERMO.on(fn), THERMO._feed(bytes) (בדיקות). */
"use strict";
(function () {
  if (window.THERMO) return;
  const INK_SVC = "0000ffe0-0000-1000-8000-00805f9b34fb", INK_NOTIFY = "0000ffe4-0000-1000-8000-00805f9b34fb",
        INK_WRITE = "0000ffe9-0000-1000-8000-00805f9b34fb";
  const HTS_SVC = 0x1809, HTS_MEAS = 0x2a1c, HTS_LIVE = 0x2a1e;
  const GET_ALL = new Uint8Array([0x55, 0xaa, 0x19, 0x01, 0x00, 0x19]);
  const SENT = new Set([32767, -32767, 32766, -32768]);
  const LS_LOG = "sa.thermo.log", LS_Q = "sa.thermo.queue", LS_DEV = "sa.thermo.dev";

  const CSS = `
.th-chip{position:fixed;inset-inline-end:12px;bottom:calc(84px + env(safe-area-inset-bottom));z-index:60;display:flex;align-items:center;gap:8px;
  min-height:48px;padding:6px 14px;border:1.5px solid var(--ink,#111);border-radius:var(--r,2px);background:var(--card,#fbfbf9);color:var(--ink,#111);
  font:600 16px var(--f-b,system-ui);cursor:pointer}
.th-chip svg{width:22px;height:22px;flex:none}
.th-chip .th-t{font-family:var(--f-n,monospace);font-size:20px;direction:ltr;unicode-bidi:isolate}
.th-chip.on{border-color:var(--ok,#1f8a4c)}.th-chip.busy{border-color:var(--amber,#e8a317)}.th-chip.err{border-color:var(--bad,#d22f27)}
.th-chip.flash{background:var(--amber,#e8a317);color:#111}
.th-dot{width:10px;height:10px;border-radius:50%;background:var(--ink-2,#62625e)}.on .th-dot{background:var(--ok,#1f8a4c)}
.busy .th-dot{background:var(--amber,#e8a317)}.err .th-dot{background:var(--bad,#d22f27)}
.th-btn{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;margin-inline-start:6px;padding:0 8px;
  border:1px solid var(--rule,#11111133);border-radius:var(--r,2px);background:transparent;color:var(--ink,#111);font:600 14px var(--f-b,system-ui)}
.th-btn svg{width:20px;height:20px}.th-btn.act{border-color:var(--amber,#e8a317);background:var(--amber,#e8a317)}
input.th-got{outline:3px solid var(--amber,#e8a317);outline-offset:1px}
.th-src{display:block;font-size:13px;color:var(--ink-2,#62625e);font-family:var(--f-n,monospace);direction:rtl}
.th-sheet{position:fixed;inset:auto 0 0 0;z-index:61;max-height:80vh;overflow:auto;background:var(--card,#fbfbf9);color:var(--ink,#111);
  border-top:2px solid var(--ink,#111);padding:16px 16px calc(16px + env(safe-area-inset-bottom));display:grid;gap:10px;font:16px var(--f-b,system-ui)}
.th-sheet h3{margin:0;font-size:20px}.th-sheet .mut{color:var(--ink-2,#62625e);font-size:14px}
.th-sheet .btn{min-height:52px}.th-sheet .num{font-family:var(--f-n,monospace)}
.th-sheet ol{margin:0;padding-inline-start:20px;display:grid;gap:4px}
.th-big{font:600 44px var(--f-n,monospace);direction:ltr;text-align:center}
.th-shade{position:fixed;inset:0;z-index:60;background:#0006}`;
  const ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M10 13.5V4a2 2 0 1 1 4 0v9.5a4 4 0 1 1-4 0z"/><path d="M12 9v6.5"/><circle cx="12" cy="17.5" r="1.4" fill="currentColor"/></svg>`;

  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const storeId = () => (typeof STORE !== "undefined" && STORE && STORE.id) || null;
  const empId = () => window.TEAM && typeof TEAM.employeeId === "function" ? TEAM.employeeId() : null;
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => (Math.random() * 16 | 0).toString(16)));
  const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
  const fmt = c => c == null ? "—" : (Math.round(c * 10) / 10).toFixed(1);
  const hhmm = d => d.toLocaleTimeString("he-IL", {hour: "2-digit", minute: "2-digit"});

  // ---------- מצב ----------
  const S = {status: "idle", model: null, name: "", id: "", live: null, probe: 1, hold: null, battery: null, err: "", lastAt: 0};
  let dev = null, chars = {}, poll = null, holdTimer = null, listeners = [], activeInput = null, frames = {}, lastLiveAt = 0, btnPrevMeasured = false;
  const emit = () => { draw(); listeners.forEach(f => { try { f(state()); } catch (_) {} }); };
  const state = () => Object.assign({}, S);
  const supported = () => !!(navigator.bluetooth && navigator.bluetooth.requestDevice);

  // ---------- פענוח Inkbird ----------
  function inkFrames(u8) {
    const out = []; let p = 0;
    while (p + 5 <= u8.length) {
      if (u8[p] !== 0x55 || u8[p + 1] !== 0xaa) { p++; continue; }
      const n = u8[p + 3], end = p + 5 + n; if (end > u8.length) break;
      const f = u8.slice(p, end); let sum = 0; for (let i = 0; i < f.length - 1; i++) sum += f[i];
      if ((sum & 0xff) === f[f.length - 1]) out.push({op: f[2], pl: f.slice(4, 4 + n)});
      p = end;
    }
    return out;
  }
  const i16 = pl => { const v = (pl[0] << 8) | pl[1]; return v & 0x8000 ? v - 0x10000 : v; };
  function inkHandle(u8) {
    let sawFlags = null;
    for (const {op, pl} of inkFrames(u8)) {
      if (op >= 0x02 && op <= 0x07 && pl.length >= 2) {
        const probe = (op - 0x02 >> 1) + 1, f = (op - 0x02) & 1, t = i16(pl);
        frames["t" + probe] = SENT.has(t) ? null : f ? Math.round((t - 320) / 1.8) / 10 : t / 10;
      } else if (op >= 0x08 && op <= 0x0a && pl.length >= 2) {
        const t = i16(pl); frames["h" + (op - 0x07)] = SENT.has(t) ? null : t / 10;
      } else if (op === 0x01 && pl.length) { sawFlags = !!(pl[0] & 0x04); frames.unitC = !!(pl[0] & 0x08); }
      else if (op === 0x0c && pl.length) S.battery = Math.round(((pl[0] >> 5) & 7) / 7 * 100);
    }
    // הדוקר הפעיל: המובנה (1), ואם אין בו קריאה – הראשון שיש בו
    const pr = frames.t1 != null ? 1 : frames.t2 != null ? 2 : frames.t3 != null ? 3 : 1;
    S.probe = pr; S.live = frames["t" + pr] ?? null; lastLiveAt = Date.now();
    if (sawFlags != null) {
      const was = S.hold; S.hold = sawFlags;
      // HOLD עבר מ"לא" ל"כן" = "רשום". בחיבור הראשון (was=null) – רק קובעים בסיס
      if (was === false && sawFlags) { clearTimeout(holdTimer); holdTimer = setTimeout(() => capture(frames["h" + pr] ?? S.live, "hold"), 250); }
    }
    emit();
  }

  // ---------- פענוח 0x1809 (IEEE-11073 FLOAT) ----------
  function htsValue(dv) {
    if (dv.byteLength < 5) return null;
    const flags = dv.getUint8(0), raw = dv.getUint32(1, true);
    if (raw === 0x007fffff) return NaN;                                   // חיישן תקול (לפי מסמך Comark)
    let m = raw & 0xffffff; if (m & 0x800000) m -= 0x1000000;
    let e = (raw >>> 24); if (e & 0x80) e -= 0x100;
    let v = m * Math.pow(10, e); if (flags & 1) v = (v - 32) / 1.8;
    return Math.round(v * 10) / 10;
  }

  // ---------- חיבור ----------
  async function connect(all) {
    if (!supported()) { S.status = "err"; S.err = whyUnsupported(); emit(); return; }
    S.status = "busy"; S.err = ""; emit();
    try {
      dev = await navigator.bluetooth.requestDevice(all ? {acceptAllDevices: true, optionalServices: [INK_SVC, HTS_SVC]}
        : {filters: [{services: [INK_SVC]}, {services: [HTS_SVC]}, {namePrefix: "IHT"}, {namePrefix: "INK"}, {namePrefix: "Ink"}, {namePrefix: "BT"}, {namePrefix: "P250"}],
           optionalServices: [INK_SVC, HTS_SVC]});
      await attach(dev);
    } catch (e) {
      dev = null;
      const m = (e && e.message) || "";
      // רק "המשתמש סגר את הרשימה" שקט; כל השאר – הודעה עם הסיבה והטקסט המקורי של הדפדפן
      if (e && e.name === "NotFoundError" && /cancel/i.test(m)) { S.status = "idle"; S.err = ""; emit(); return; }
      let avail = null; try { avail = navigator.bluetooth.getAvailability ? await navigator.bluetooth.getAvailability() : null; } catch (_) {}
      S.status = "err"; S.err = errHe(e, avail);
      try { console.warn("thermo connect:", e && e.name, m, "availability:", avail); } catch (_) {}
      emit();
    }
  }
  // למה אין Bluetooth בדפדפן הזה
  function whyUnsupported() {
    const ua = navigator.userAgent || "";
    if (/iPhone|iPad|iPod/i.test(ua)) return "באייפון אין Bluetooth בדפדפן – המדחום עובד רק מטלפון אנדרואיד עם כרום.";
    if (!window.isSecureContext) return "הדף לא נפתח בכתובת מאובטחת (https) – לפתוח את שולחן עגול מהכתובת הרגילה.";
    if (/\bwv\b|WhatsApp|FBAN|FBAV|Instagram|Line\//i.test(ua)) return "הדף נפתח בתוך אפליקציה אחרת (למשל וואטסאפ), ושם אין Bluetooth. לפתוח את שולחן עגול בכרום עצמו: ⋮ ← \"פתיחה בכרום\".";
    if (/SamsungBrowser/i.test(ua)) return "זה הדפדפן של סמסונג – אין בו Bluetooth. לפתוח את שולחן עגול בכרום.";
    if (/Firefox|FxiOS/i.test(ua)) return "בפיירפוקס אין Bluetooth בדפדפן – לפתוח את שולחן עגול בכרום.";
    return "הדפדפן הזה לא תומך ב-Bluetooth. לפתוח את שולחן עגול בכרום (ולעדכן את כרום בחנות Play).";
  }
  // מדחום שכבר חובר פעם – חיבור בלי לבחור שוב (כרום 85+, "getDevices")
  async function reconnect() {
    if (!supported() || !navigator.bluetooth.getDevices || S.status === "on" || S.status === "busy") return;
    const want = lsGet(LS_DEV, null); if (!want) return;
    try {
      const list = await navigator.bluetooth.getDevices(); const d = list.find(x => x.id === want.id) || list.find(x => x.name && x.name === want.name);
      if (!d) return;
      S.status = "busy"; emit();
      // המדחום מתעורר רק כשהוא דולק – מחכים לפרסום ממנו (עד 8 שנ') ואז מתחברים
      if (d.watchAdvertisements) {
        await new Promise(res => { const ac = new AbortController(); const t = setTimeout(() => { ac.abort(); res(); }, 8000);
          d.addEventListener("advertisementreceived", () => { clearTimeout(t); ac.abort(); res(); }, {once: true});
          d.watchAdvertisements({signal: ac.signal}).catch(() => { clearTimeout(t); res(); }); });
      }
      dev = d; await attach(d);
    } catch (e) { dev = null; S.status = "idle"; emit(); }
  }
  async function attach(d) {
    d.removeEventListener("gattserverdisconnected", onGone); d.addEventListener("gattserverdisconnected", onGone);
    const gatt = await d.gatt.connect();
    S.name = d.name || "מדחום"; S.id = d.id; S.hold = null; frames = {};
    let svc = null;
    try { svc = await gatt.getPrimaryService(INK_SVC); } catch (_) {}
    if (svc) {
      S.model = "inkbird";
      chars.n = await svc.getCharacteristic(INK_NOTIFY); chars.w = await svc.getCharacteristic(INK_WRITE);
      chars.n.addEventListener("characteristicvaluechanged", e => inkHandle(new Uint8Array(e.target.value.buffer)));
      await chars.n.startNotifications();
      const ask = () => { const w = chars.w; if (!w) return; (w.writeValueWithoutResponse ? w.writeValueWithoutResponse(GET_ALL) : w.writeValue(GET_ALL)).catch(() => {}); };
      ask(); clearInterval(poll); poll = setInterval(ask, 1000);            // לא ידוע אם המדחום שולח לבד – שואלים כל שנייה
    } else {
      let hs = null; try { hs = await gatt.getPrimaryService(HTS_SVC); } catch (_) {}
      if (!hs) { try { gatt.disconnect(); } catch (_) {} throw new Error("UNSUPPORTED"); }
      S.model = "hts"; btnPrevMeasured = false;
      try { const l = await hs.getCharacteristic(HTS_LIVE); l.addEventListener("characteristicvaluechanged", e => {
        const v = htsValue(e.target.value); btnPrevMeasured = false; lastLiveAt = Date.now();
        if (Number.isNaN(v)) { S.live = null; S.err = "החיישן במדחום תקול – להחליף מדחום"; } else { S.live = v; S.err = ""; } emit(); });
        await l.startNotifications(); } catch (_) {}
      const m = await hs.getCharacteristic(HTS_MEAS);
      m.addEventListener("characteristicvaluechanged", e => {
        const v = htsValue(e.target.value);
        if (Number.isNaN(v) || v == null) { S.err = "החיישן במדחום תקול – לא נרשם"; emit(); return; }
        if (btnPrevMeasured) return;                                       // לחיצה שנשלחה פעמיים (לפי מסמך Comark)
        btnPrevMeasured = true; S.live = v; capture(v, "button");
      });
      await m.startNotifications();
      // חיבור רציף בלי עדכון 3 שנ' = תקלה; לא רושמים מדידה ישנה
      clearInterval(poll); poll = setInterval(() => { if (Date.now() - lastLiveAt > 3000 && S.live != null) { S.live = null; emit(); } }, 1000);
    }
    lsSet(LS_DEV, {id: d.id, name: d.name || ""});
    S.status = "on"; S.err = ""; emit();
    flushQueue();
  }
  function onGone() { clearInterval(poll); poll = null; chars = {}; S.status = "idle"; S.live = null; S.hold = null; S.err = "המדחום התנתק (כבוי או רחוק). לחיצה על \"מדחום\" מחברת שוב."; emit(); }
  function disconnect() { const d = dev; dev = null; lsSet(LS_DEV, null); try { d && d.gatt && d.gatt.connected && d.gatt.disconnect(); } catch (_) {} onGone(); S.err = ""; emit(); }
  function errHe(e, avail) {
    const m = (e && e.message) || "", n = (e && e.name) || "", raw = ` (מהדפדפן: ${n}${m ? " – " + m : ""})`;
    if (m === "UNSUPPORTED") return "המכשיר שנבחר הוא לא מדחום שאנחנו מכירים. לבחור שוב – Inkbird IHT-2PB או מדחום עם Bluetooth תקני.";
    if (/globally disabled|policy|blocklist/i.test(m)) return "Bluetooth בדפדפן כבוי בכרום של הטלפון הזה (הגדרה או מדיניות). לעדכן את כרום; אם זה טלפון של העבודה – ייתכן שחסום על ידי מנהל המכשיר." + raw;
    if (/permission|denied|blocked/i.test(m) || n === "NotAllowedError") return "אין לכרום הרשאה ל-Bluetooth. בהגדרות הטלפון ← אפליקציות ← Chrome ← הרשאות: \"מכשירים בקרבת מקום\" ו\"מיקום\" = מותר. אחר כך לסגור את כרום לגמרי ולפתוח שוב." + raw;
    if (avail === false || /adapter|not available|turned off|powered/i.test(m)) return "ה-Bluetooth בטלפון כבוי, או שלכרום אין הרשאה \"מכשירים בקרבת מקום\". להדליק Bluetooth ומיקום, לבדוק את ההרשאה, ולנסות שוב." + raw;
    if (n === "SecurityError" || /gesture|activation/i.test(m)) return "הדפדפן דורש לחיצה ישירה על הכפתור. ללחוץ שוב על \"חבר מדחום\"." + raw;
    if (n === "NotFoundError") return "לא נמצא מדחום. לוודא שהמדחום דולק, קרוב, ושאינו מחובר לטלפון אחר או לאפליקציית Inkbird." + raw;
    if (n === "NetworkError" || /GATT|connect/i.test(m)) return "לא הצלחתי להתחבר. לוודא שהמדחום דולק וקרוב, ושאינו מחובר לטלפון אחר (רק טלפון אחד בכל רגע)." + raw;
    return "החיבור נכשל" + raw;
  }

  // ---------- זיהוי שדות טמפרטורה ----------
  const TEMP_RE = /°|טמפ/;
  function isTempInput(i) {
    if (!(i instanceof HTMLInputElement) || i.type === "hidden" || i.type === "file" || i.disabled || i.readOnly) return false;
    if (i.dataset.thermo === "off") return false;
    if (i.dataset.thermo != null) return true;
    if (i.inputMode !== "decimal" && i.type !== "number") return false;
    if (TEMP_RE.test(i.placeholder || "")) return true;
    const box = i.closest("label, .sf-q, .bt-sec, .rf-q, [data-temp]");
    if (!box) return false;
    const txt = (box.querySelector(".sf-lbl, h3, .sf-num span") ? [...box.querySelectorAll(".sf-lbl, h3, .sf-num span")].map(x => x.textContent).join(" ") : box.textContent) || "";
    return TEMP_RE.test(txt.slice(0, 200));
  }
  const fieldLabel = i => {
    const box = i.closest("label, .sf-q, .bt-sec, [data-temp]"); if (!box) return i.placeholder || i.id || "";
    const l = box.querySelector(".sf-lbl, h3"); return ((l ? l.textContent : box.childNodes[0] && box.childNodes[0].textContent) || "").trim().slice(0, 120);
  };
  const tempInputs = () => [...document.querySelectorAll("input")].filter(i => i.offsetParent !== null && isTempInput(i));
  function decorate() {
    if (!storeId()) return;
    const list = tempInputs();
    for (const i of list) {
      if (i.dataset.thBtn) continue; i.dataset.thBtn = "1";
      const b = document.createElement("button"); b.type = "button"; b.className = "th-btn"; b.innerHTML = ICON;
      b.setAttribute("aria-label", "מילוי מהמדחום"); b.title = "מילוי מהמדחום";
      b.onclick = e => { e.preventDefault(); activeInput = i; markActive();
        if (S.status !== "on") connect(); else if (S.live != null) toast("ללחוץ HOLD במדחום כדי לרשום"); };
      i.after(b);
      i.addEventListener("focus", () => { activeInput = i; markActive(); });
    }
    chipShow(list.length > 0 || S.status === "on" || S.status === "busy");
  }
  function markActive() { document.querySelectorAll(".th-btn").forEach(b => b.classList.toggle("act", b.previousElementSibling === activeInput)); }
  function target() {
    if (activeInput && document.contains(activeInput) && activeInput.offsetParent !== null) return activeInput;
    const list = tempInputs(); return list.find(i => !String(i.value).trim()) || list[0] || null;
  }

  // ---------- רישום ----------
  function capture(c, how) {
    if (c == null || isNaN(c)) { toast("אין קריאה מהדוקר – לבדוק שהדוקר פתוח/מחובר"); return; }
    const at = new Date(), inp = target(), hash = location.hash || "";
    const rec = {client_id: uuid(), value_c: Math.round(c * 10) / 10, measured_at: at.toISOString(), device: S.name, device_id: S.id, model: S.model, probe: S.probe,
                 how, screen: hash.slice(0, 200), field: inp ? (inp.dataset.f || inp.id || "") : "", label: inp ? fieldLabel(inp) : "", filled: !!inp};
    if (inp) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; setter.call(inp, fmt(rec.value_c));
      inp.dispatchEvent(new Event("input", {bubbles: true})); inp.dispatchEvent(new Event("change", {bubbles: true}));
      inp.classList.add("th-got"); setTimeout(() => inp.classList.remove("th-got"), 1500);
      let src = inp.parentElement.querySelector(".th-src[data-for]");
      if (!src || src.dataset.for !== (inp.dataset.f || inp.id || "x")) { src = document.createElement("span"); src.className = "th-src"; src.dataset.for = inp.dataset.f || inp.id || "x"; (inp.nextElementSibling && inp.nextElementSibling.classList.contains("th-btn") ? inp.nextElementSibling : inp).after(src); }
      src.textContent = `נמדד במדחום ${hhmm(at)}`;
      inp.dataset.thermoAt = rec.measured_at;
    }
    const log = lsGet(LS_LOG, []); log.unshift(rec); lsSet(LS_LOG, log.slice(0, 50));
    const q = lsGet(LS_Q, []); q.push(rec); lsSet(LS_Q, q.slice(-500));
    S.lastAt = Date.now(); chipFlash();
    toast(inp ? `נרשם ${fmt(rec.value_c)}° · ${rec.label || "שדה הטמפרטורה"}` : `נרשם ${fmt(rec.value_c)}° ביומן (אין שדה טמפרטורה במסך)`);
    listeners.forEach(f => { try { f(Object.assign(state(), {reading: rec})); } catch (_) {} });
    flushQueue();
  }
  let flushing = false;
  async function flushQueue() {
    if (flushing || !storeId() || typeof sb === "undefined") return; flushing = true;
    try {
      let q = lsGet(LS_Q, []);
      while (q.length) {
        const r = q[0];
        const {error} = await sb.rpc("temp_reading_add", {p_store: storeId(), p_value: r.value_c, p_measured_at: r.measured_at, p_device: r.device || null,
          p_device_id: r.device_id || null, p_model: r.model || null, p_probe: r.probe || null, p_client_id: r.client_id,
          p_context: {screen: r.screen, field: r.field, label: r.label, how: r.how, filled: r.filled, employee: empId()}});
        if (error) { if (/function|does not exist|schema cache/i.test(error.message || "")) break; if (/הרשאה|permission/i.test(error.message || "")) { q.shift(); lsSet(LS_Q, q); continue; } break; }
        q = lsGet(LS_Q, []).filter(x => x.client_id !== r.client_id); lsSet(LS_Q, q);
      }
    } catch (_) {} finally { flushing = false; }
  }

  // ---------- תצוגה ----------
  let chip = null, styled = false, toastEl = null;
  function addCss() { if (styled) return; styled = true; const s = document.createElement("style"); s.textContent = CSS; document.head.appendChild(s); }
  function chipShow(on) {
    addCss();
    if (!chip) { chip = document.createElement("button"); chip.type = "button"; chip.className = "th-chip"; chip.onclick = () => S.status === "on" ? sheet() : S.status === "busy" ? null : connect();
      chip.setAttribute("aria-live", "polite"); document.body.appendChild(chip); }
    chip.hidden = !on; draw();
  }
  function draw() {
    if (!chip) return;
    chip.className = "th-chip " + (S.status === "on" ? "on" : S.status === "busy" ? "busy" : S.status === "err" ? "err" : "") + (Date.now() - S.lastAt < 1500 ? " flash" : "");
    chip.innerHTML = `<span class="th-dot"></span>${ICON}` + (S.status === "on" ? `<span class="th-t">${fmt(S.live)}°</span>${S.hold ? "<span>נעול</span>" : ""}`
      : S.status === "busy" ? "<span>מתחבר…</span>" : "<span>חבר מדחום</span>");
    if (S.status === "err" && S.err) chip.title = S.err;
    if (S.status === "err" && S.err && draw._shown !== S.err) { draw._shown = S.err; errSheet(S.err); } if (S.status !== "err") draw._shown = null;
  }
  function chipFlash() { draw(); setTimeout(draw, 1600); }
  function toast(t, ms) {
    if (typeof window.toast === "function") { try { window.toast(t); return; } catch (_) {} }
    addCss(); if (!toastEl) { toastEl = document.createElement("div"); toastEl.setAttribute("role", "status");
      toastEl.style.cssText = "position:fixed;inset-inline:16px;bottom:calc(72px + env(safe-area-inset-bottom));z-index:62;padding:12px 14px;background:var(--ink,#111);color:var(--paper,#fbfbf9);border-radius:2px;font:16px var(--f-b,system-ui)"; document.body.appendChild(toastEl); }
    toastEl.textContent = t; toastEl.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => { toastEl.hidden = true; }, ms || 3000);
  }
  // תקלה בחיבור – חלון שנשאר עד שסוגרים, עם הסיבה ו"לנסות שוב" (לחיצה = מחווה של המשתמש, כרום דורש)
  function errSheet(msg) {
    addCss();
    document.querySelectorAll(".th-err").forEach(x => x.remove());
    const shade = document.createElement("div"); shade.className = "th-shade th-err";
    const el = document.createElement("div"); el.className = "th-sheet th-err"; el.setAttribute("role", "alertdialog");
    el.innerHTML = `<h3>המדחום לא התחבר</h3><p style="margin:0">${esc(msg)}</p>
      <button type="button" class="btn amber" id="th-retry">לנסות שוב</button><button type="button" class="btn" id="th-x">סגירה</button>`;
    const close = () => { shade.remove(); el.remove(); };
    shade.onclick = close; el.querySelector("#th-x").onclick = close;
    el.querySelector("#th-retry").onclick = () => { close(); connect(); };
    document.body.append(shade, el);
  }
  function sheet() {
    addCss();
    const shade = document.createElement("div"); shade.className = "th-shade";
    const el = document.createElement("div"); el.className = "th-sheet"; el.setAttribute("role", "dialog");
    const close = () => { shade.remove(); el.remove(); listeners = listeners.filter(f => f !== upd); };
    const log = lsGet(LS_LOG, []).slice(0, 8), q = lsGet(LS_Q, []).length;
    el.innerHTML = `<h3>${esc(S.name || "מדחום")}</h3>
      <div class="th-big" id="th-big">${fmt(S.live)}°</div>
      <span class="mut">${S.model === "inkbird" ? "לוחצים HOLD במדחום – המדידה נכנסת לשדה הטמפרטורה במסך ונרשמת ביומן." : "לוחצים על הכפתור במדחום – המדידה נכנסת לשדה ונרשמת ביומן."}
        ${S.battery != null ? ` · סוללה <span class="num">${S.battery}%</span>` : ""}${q ? ` · <span class="num">${q}</span> מדידות מחכות לרשת` : ""}</span>
      ${log.length ? `<b>מדידות אחרונות בטלפון הזה</b><ol>${log.map(r => `<li><span class="num">${fmt(r.value_c)}°</span> · <span class="num">${hhmm(new Date(r.measured_at))}</span> · ${esc(r.label || "ביומן בלבד")}</li>`).join("")}</ol>` : ""}
      <button type="button" class="btn" id="th-off">ניתוק המדחום</button><button type="button" class="btn amber" id="th-close">סגירה</button>`;
    const upd = () => { const b = el.querySelector("#th-big"); if (b) b.textContent = fmt(S.live) + "°"; };
    listeners.push(upd);
    shade.onclick = close; el.querySelector("#th-close").onclick = close; el.querySelector("#th-off").onclick = () => { close(); disconnect(); };
    document.body.append(shade, el);
  }

  // ---------- הפעלה ----------
  let deco = null;
  const mo = new MutationObserver(() => { clearTimeout(deco); deco = setTimeout(decorate, 120); });
  function start() {
    mo.observe(document.body, {childList: true, subtree: true});
    decorate(); setTimeout(reconnect, 1500);
    window.addEventListener("online", flushQueue);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { flushQueue(); if (S.status !== "on") reconnect(); } });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();

  window.THERMO = {connect, disconnect, state, supported, on: f => { listeners.push(f); return () => { listeners = listeners.filter(x => x !== f); }; },
    connectAny: () => connect(true), log: () => lsGet(LS_LOG, []), queue: () => lsGet(LS_Q, []), flush: flushQueue,
    // לבדיקות בלבד: הזנת מסגרות Inkbird / ערך 0x1809 בלי מכשיר
    _feed(bytes) { if (S.status !== "on") { S.status = "on"; S.model = "inkbird"; S.name = "בדיקה"; } inkHandle(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)); },
    _hts(bytes) { return htsValue(new DataView(new Uint8Array(bytes).buffer)); },
    _frame(op, payload) { const b = [0x55, 0xaa, op, payload.length, ...payload]; b.push(b.reduce((a, x) => a + x, 0) & 0xff); return b; },
    _decorate: decorate};
})();
