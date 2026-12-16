/* =====================================================================================
   שולחן עגול – תמונת מוצר אחידה (0395 + פונקציית הקצה product-photo). נטען רק בלחיצה מהכרטיס.
   window.ProductPhoto.open({sb, store, plu, name, onDone(url)})
   צילום → Claude מאתר מדבקות ומספרים → המספרים מוסתרים כאן (canvas) → Gemini מייצר סצנה →
   המדבקה האמיתית מוחזרת כאן (opencv.js, ORB + הומוגרפיה) → Claude בודק → בחירה → catalog_items.image_url.
   הפיקסלים לא יוצאים מהדפדפן לפני שהמספרים הוסתרו (חוץ מהצילום ל-Claude, לניתוח).
   ===================================================================================== */
(function () {
  "use strict";
  const MAX = 1568;                      // גודל מקסימלי לצילום (גם Claude רואה עד 1568)
  const OPENCV = "vendor/opencv-4.10.0.js";      // עותק של https://docs.opencv.org/4.10.0/opencv.js (Apache 2.0) באתר שלנו – נטען רק כאן
  const MODE_HE = {flat: "אריזה שוכבת", tall: "אריזה עומדת", bare: "בלי אריזה"};
  const H = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));

  /* ---------- עזרי תמונה ---------- */
  async function fileToCanvas(file, max = MAX) {
    let bmp;
    try { bmp = await createImageBitmap(file, {imageOrientation: "from-image"}); }
    catch (e) { bmp = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); }); }
    const w0 = bmp.width, h0 = bmp.height, k = Math.min(1, max / Math.max(w0, h0));
    const c = document.createElement("canvas"); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    return c;
  }
  function urlToCanvas(url) {
    return new Promise((res, rej) => {
      const i = new Image(); i.crossOrigin = "anonymous";
      i.onload = () => { const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext("2d").drawImage(i, 0, 0); res(c); };
      i.onerror = () => rej(new Error("התמונה לא נטענה")); i.src = url;
    });
  }
  const b64 = (c, q = 0.9) => c.toDataURL("image/jpeg", q).split(",")[1];
  const copy = c => { const d = document.createElement("canvas"); d.width = c.width; d.height = c.height; d.getContext("2d").drawImage(c, 0, 0); return d; };

  // צבע הרקע סביב הקופסה (חציון של פס דק מסביב) – כדי שההסתרה לא תיראה כמו טלאי
  function ringColor(ctx, x0, y0, x1, y1, W, Hh) {
    const pad = 3, px = [];
    const take = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= Hh) return; const d = ctx.getImageData(x, y, 1, 1).data; px.push([d[0], d[1], d[2]]); };
    const step = Math.max(1, Math.round((x1 - x0) / 24));
    for (let x = x0 - pad; x <= x1 + pad; x += step) { take(x, y0 - pad); take(x, y1 + pad); }
    const stepY = Math.max(1, Math.round((y1 - y0) / 8));
    for (let y = y0; y <= y1; y += stepY) { take(x0 - pad, y); take(x1 + pad, y); }
    if (!px.length) return [236, 236, 234];
    px.sort((a, b) => (a[0] + a[1] + a[2]) - (b[0] + b[1] + b[2]));
    return px[Math.floor(px.length * 0.6)];            // קצת מעל החציון – הנייר, לא הדיו
  }
  function inkColor(ctx, x0, y0, x1, y1) {
    const d = ctx.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)).data; let best = 765, c = [20, 20, 20];
    for (let i = 0; i < d.length; i += 16) { const s = d[i] + d[i + 1] + d[i + 2]; if (s < best) { best = s; c = [d[i], d[i + 1], d[i + 2]]; } }
    return c;
  }
  const maskOf = t => String(t || "").replace(/[0-9]/g, "x");

  // מסתיר מספרים: קופסה בצבע המדבקה + אותו מספר תווים ב-x, באותה זווית
  function maskNumbers(canvas, boxes) {
    const ctx = canvas.getContext("2d", {willReadFrequently: true}), W = canvas.width, Hh = canvas.height;
    for (const b of boxes || []) {
      let x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
      const h = y1 - y0, padX = Math.round(Math.max(3, h * 0.25)), padY = Math.round(Math.max(2, h * 0.18));
      x0 = Math.max(0, x0 - padX); x1 = Math.min(W - 1, x1 + padX); y0 = Math.max(0, y0 - padY); y1 = Math.min(Hh - 1, y1 + padY);
      if (x1 - x0 < 3 || y1 - y0 < 3) continue;
      const bg = ringColor(ctx, x0, y0, x1, y1, W, Hh), ink = inkColor(ctx, x0, y0, x1, y1);
      ctx.fillStyle = `rgb(${bg.join(",")})`; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      const text = b.mask || maskOf(b.text); if (!text) continue;
      const ang = -(+b.angle || 0) * Math.PI / 180, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const tilt = Math.abs(+b.angle || 0) > 8;
      const len = tilt ? Math.max(x1 - x0, y1 - y0) * 0.9 : (x1 - x0) * 0.9;
      const lh = tilt ? Math.min(x1 - x0, y1 - y0) * 0.42 : (y1 - y0) * 0.72;
      let fs = Math.max(8, lh);
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
      ctx.font = `700 ${fs}px Arial, sans-serif`;
      const tw = ctx.measureText(text).width; if (tw > len) { fs *= len / tw; ctx.font = `700 ${fs}px Arial, sans-serif`; }
      ctx.fillStyle = `rgb(${ink.join(",")})`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(text, 0, 0); ctx.restore();
    }
    return canvas;
  }

  /* ---------- opencv.js (נטען פעם אחת, רק כשצריך) ---------- */
  let cvP = null;
  function loadCv() {
    if (cvP) return cvP;
    cvP = new Promise((res, rej) => {
      // opencv.js הוא "thenable" – אסור להחזיר אותו ישר מ-Promise (לולאה אינסופית); עוטפים באובייקט
      const done = m => { window.cv = m; res({cv: m}); };
      const ready = () => { const c = window.cv; if (c && c.Mat) done(c); else if (c && typeof c.then === "function") c.then(m => { try { delete m.then; } catch (e) { /* */ } done(m); }); else if (c) c.onRuntimeInitialized = () => done(window.cv); };
      if (window.cv) return ready();
      const s = document.createElement("script"); s.src = window.PP_OPENCV_URL || OPENCV; s.async = true;
      s.onload = ready; s.onerror = () => { cvP = null; rej(new Error("רכיב התמונות לא נטען – לבדוק אינטרנט")); };
      document.head.appendChild(s);
    });
    return cvP;
  }

  // אליפסה חסומה בתוך מרובע (פינות: עליונה-שמאלית, עליונה-ימנית, תחתונה-ימנית, תחתונה-שמאלית)
  function ellipseIn(q, k = 1.1) {   // k – קצת יותר גדול, כדי לכסות את השוליים של המדבקה שהמודל צייר
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const c = [(q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4];
    const r = mid(q[1], q[2]), b = mid(q[2], q[3]), u = [(r[0] - c[0]) * k, (r[1] - c[1]) * k], v = [(b[0] - c[0]) * k, (b[1] - c[1]) * k], out = [];
    for (let i = 0; i < 40; i++) { const t = i / 40 * 2 * Math.PI; out.push([Math.round(c[0] + Math.cos(t) * u[0] + Math.sin(t) * v[0]), Math.round(c[1] + Math.cos(t) * u[1] + Math.sin(t) * v[1])]); }
    return out;
  }

  // מחזיר את המדבקות האמיתיות (מהצילום המוסתר) לתמונה שנוצרה. מחזיר כמה אזורים הודבקו.
  function overlayZones(cv, src, gen, zones) {
    const S = cv.imread(src), G = cv.imread(gen), sg = new cv.Mat(), gg = new cv.Mat();
    cv.cvtColor(S, sg, cv.COLOR_RGBA2GRAY); cv.cvtColor(G, gg, cv.COLOR_RGBA2GRAY);
    const orb = new cv.ORB(8000), kg = new cv.KeyPointVector(), dg = new cv.Mat(), none = new cv.Mat();
    orb.detectAndCompute(gg, none, kg, dg);
    const out = G.clone(); let pasted = 0; const info = [];
    for (const z of zones || []) {
      let pts = (z.pts || []).map(p => [p.x, p.y]); if (pts.length < 3) continue;
      if (z.kind === "sticker" && pts.length === 4) pts = ellipseIn(pts);          // מדבקה עגולה – רק העיגול, לא הריבוע סביבו
      const m = cv.Mat.zeros(S.rows, S.cols, cv.CV_8UC1);
      const poly = cv.matFromArray(pts.length, 1, cv.CV_32SC2, pts.flat()), pv = new cv.MatVector(); pv.push_back(poly);
      cv.fillPoly(m, pv, new cv.Scalar(255));
      const big = new cv.Mat(), ker = cv.Mat.ones(31, 31, cv.CV_8U); cv.dilate(m, big, ker);
      const ks = new cv.KeyPointVector(), ds = new cv.Mat(); orb.detectAndCompute(sg, big, ks, ds);
      let H = null, inl = 0;
      if (ds.rows >= 10 && dg.rows >= 10) {
        const bf = new cv.BFMatcher(cv.NORM_HAMMING, false), mm = new cv.DMatchVectorVector(); bf.knnMatch(ds, dg, mm, 2);
        const a = [], b = [];
        for (let i = 0; i < mm.size(); i++) { const v = mm.get(i); if (v.size() < 2) continue; const x = v.get(0), y = v.get(1);
          if (x.distance < 0.75 * y.distance) { const p = ks.get(x.queryIdx).pt, q = kg.get(x.trainIdx).pt; a.push(p.x, p.y); b.push(q.x, q.y); } }
        if (a.length / 2 >= 12) {
          const A = cv.matFromArray(a.length / 2, 1, cv.CV_32FC2, a), B = cv.matFromArray(b.length / 2, 1, cv.CV_32FC2, b), msk = new cv.Mat();
          const h = cv.findHomography(A, B, cv.RANSAC, 6.0, msk);
          for (let i = 0; i < msk.rows; i++) inl += msk.data[i] ? 1 : 0;
          if (!h.empty() && inl >= 15) H = h; else h.delete();
          A.delete(); B.delete(); msk.delete();
        }
        bf.delete(); mm.delete();
      }
      info.push({kind: z.kind, inliers: inl, ok: !!H});
      if (H) {
        const ws = new cv.Mat(), wm = new cv.Mat(), dsize = new cv.Size(G.cols, G.rows);
        cv.warpPerspective(S, ws, H, dsize, cv.INTER_AREA); cv.warpPerspective(m, wm, H, dsize);
        // שפיות: הגודל של המדבקה אחרי ההעברה סביר
        const area = cv.countNonZero(wm);
        if (area > 200 && area < G.cols * G.rows * 0.6) {
          const er = new cv.Mat(), k3 = cv.Mat.ones(3, 3, cv.CV_8U); cv.erode(wm, er, k3); cv.GaussianBlur(er, er, new cv.Size(5, 5), 0);
          const gMean = cv.mean(G, er), sMean = cv.mean(ws, er);
          const gain = [0, 1, 2].map(c => Math.max(0.7, Math.min(1.4, (gMean[c] + 1) / (sMean[c] + 1)))).map(x => 0.5 + 0.5 * x);
          const o = out.data, w = ws.data, al = er.data;
          for (let i = 0, j = 0; j < al.length; i += 4, j++) { const t = al[j] / 255; if (!t) continue;
            for (let c = 0; c < 3; c++) o[i + c] = Math.round(o[i + c] * (1 - t) + Math.min(255, w[i + c] * gain[c]) * t); }
          pasted++; er.delete(); k3.delete();
        }
        ws.delete(); wm.delete(); H.delete();
      }
      m.delete(); poly.delete(); pv.delete(); big.delete(); ker.delete(); ks.delete(); ds.delete();
    }
    const res = document.createElement("canvas"); res.width = G.cols; res.height = G.rows; cv.imshow(res, out);
    [S, G, sg, gg, kg, dg, none, out].forEach(x => x.delete()); orb.delete();
    return {canvas: res, pasted, info};
  }

  /* ---------- השרת ---------- */
  function apiOf(o) {
    if (o.api) return o.api;
    const client = o.sb || (typeof sb !== "undefined" ? sb : null);           // eslint-disable-line no-undef
    return async (action, body) => {
      const {data, error} = await client.functions.invoke("product-photo", {body: Object.assign({action}, body)});
      if (error) {
        let m = error.message || "השרת לא ענה";
        try { const j = await error.context.json(); if (j && j.message) m = j.message; } catch (e) { /* בלי גוף */ }
        throw new Error(m);
      }
      return data;
    };
  }

  /* ---------- המסך ---------- */
  function css() {
    if (document.getElementById("pp-css")) return;
    const s = document.createElement("style"); s.id = "pp-css";
    s.textContent = `
.pp{position:fixed;inset:0;z-index:60;background:var(--paper,#fbfbf9);color:var(--ink,#111);overflow:auto;font-family:var(--f-b,sans-serif);direction:rtl}
.pp-in{max-width:760px;margin:0 auto;padding:14px max(14px,env(safe-area-inset-right)) calc(24px + env(safe-area-inset-bottom));display:grid;gap:14px}
.pp-hd{display:flex;align-items:center;justify-content:space-between;gap:10px;border-bottom:2px solid var(--ink,#111);padding-bottom:8px}
.pp-hd h2{margin:0;font-family:var(--f-d);font-size:30px;line-height:1}
.pp-hd small{display:block;color:var(--ink-2,#62625e);font-size:14px}
.pp-x{background:none;border:1px solid var(--rule,#ccc);border-radius:var(--r,2px);font-size:22px;width:44px;height:44px;cursor:pointer;color:inherit}
.pp-tips{margin:0;padding:0 18px 0 0;color:var(--ink-2,#62625e);line-height:1.7}
.pp-btn{min-height:52px;border-radius:var(--r,2px);border:1px solid var(--ink,#111);background:var(--card,#fff);color:inherit;font:600 17px var(--f-b);padding:0 18px;cursor:pointer;display:inline-grid;place-items:center}
.pp-btn.go{background:var(--amber,#e8a317);color:var(--amber-ink,#111);border-color:var(--amber,#e8a317)}
.pp-btn:disabled{opacity:.45;cursor:default}
.pp-row{display:flex;flex-wrap:wrap;gap:10px}
.pp-seg{display:grid;grid-template-columns:repeat(3,1fr);gap:0;border:1px solid var(--ink,#111);border-radius:var(--r,2px);overflow:hidden}
.pp-seg button{min-height:52px;border:0;border-inline-start:1px solid var(--rule,#ccc);background:var(--card,#fff);color:inherit;font:600 16px var(--f-b);cursor:pointer}
.pp-seg button:first-child{border-inline-start:0}.pp-seg button.on{background:var(--amber,#e8a317);color:var(--amber-ink,#111)}
.pp-img{width:100%;height:auto;display:block;border:1px solid var(--rule,#ccc);border-radius:var(--r,2px);background:var(--rule-2,#eee)}
.pp-wait{display:flex;gap:10px;align-items:center;font-weight:600}
.pp-wait i{width:14px;height:14px;border-radius:50%;background:var(--amber,#e8a317);animation:pp-b 1s infinite alternate}
@keyframes pp-b{to{opacity:.2}}
.pp-err{border-inline-start:4px solid var(--bad,#d22f27);padding:8px 12px;background:var(--card,#fff)}
.pp-warn{border-inline-start:4px solid var(--wait,#e8a317);padding:8px 12px;background:var(--card,#fff)}
.pp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}
.pp-c{border:1px solid var(--rule,#ccc);border-radius:var(--r,2px);background:var(--card,#fff);padding:8px;display:grid;gap:8px}
.pp-c.ok{border-color:var(--ok,#1f8a4c)}.pp-c.bad{border-color:var(--bad,#d22f27)}
.pp-st{font-weight:700}.pp-c.ok .pp-st{color:var(--ok,#1f8a4c)}.pp-c.bad .pp-st{color:var(--bad,#d22f27)}
.pp-c ul{margin:0;padding:0 18px 0 0;font-size:14px}
.pp-mut{color:var(--ink-2,#62625e);font-size:14px}
.pp-num{font-family:var(--f-n,monospace)}
.pp-file{position:absolute;width:1px;height:1px;opacity:0}`;
    document.head.appendChild(s);
  }

  function open(o) {
    css();
    const api = apiOf(o);
    const st = {job: null, src: null, masked: null, a: null, mode: "flat", gens: [], finals: {}, round: 0, chosen: null, prev: null};
    const root = document.createElement("div"); root.className = "pp"; root.setAttribute("role", "dialog"); root.setAttribute("aria-label", "תמונה אחידה");
    document.body.appendChild(root);
    const close = () => { if (st.job && !st.chosen) api("discard", {job: st.job}).catch(() => {}); root.remove(); };
    const frame = inner => {
      root.innerHTML = `<div class="pp-in"><div class="pp-hd"><div><h2>תמונה אחידה</h2><small>${H(o.name || "")} · <span class="pp-num">${H(o.plu)}</span></small></div>
        <button type="button" class="pp-x" aria-label="סגירה">×</button></div>${inner}</div>`;
      root.querySelector(".pp-x").onclick = close;
    };
    const wait = t => frame(`<div class="pp-wait" role="status"><i></i><span>${H(t)}</span></div>`);
    const err = (t, back) => { frame(`<div class="pp-err" role="alert">${H(t)}</div><div class="pp-row"><button type="button" class="pp-btn" id="ppBack">${back ? "חזרה" : "לצלם שוב"}</button></div>`);
      root.querySelector("#ppBack").onclick = back || shoot; };

    /* 1. צילום */
    function shoot() {
      st.job = null;
      frame(`<ul class="pp-tips"><li>מלמעלה, בזווית קלה</li><li>בלי סנוור על המדבקה</li><li>כל המדבקה בתוך התמונה</li><li>מוצר אחד בצילום</li></ul>
        <div class="pp-row"><label class="pp-btn go">צלם<input class="pp-file" type="file" accept="image/*" capture="environment" id="ppCam"></label>
        <label class="pp-btn">מהגלריה<input class="pp-file" type="file" accept="image/*" id="ppGal"></label></div>
        <p class="pp-mut">המספרים במדבקה (משקל, מחיר, תאריכים) יוסתרו לפני שהצילום נשלח ליצירת התמונה.</p>`);
      const on = e => { const f = e.target.files && e.target.files[0]; if (f) begin(f); };
      root.querySelector("#ppCam").onchange = on; root.querySelector("#ppGal").onchange = on;
    }

    /* 2. ניתוח והסתרה */
    async function begin(file) {
      wait("בודק את הצילום…");
      try {
        st.src = await fileToCanvas(file);
        loadCv().catch(() => {});                                   // מתחיל לטעון ברקע
        const r = await api("begin", {store_id: o.store, plu: o.plu, image: b64(st.src, 0.92), w: st.src.width, h: st.src.height});
        if (!r || !r.ok) return err((r && r.message) || "הבדיקה נכשלה");
        st.job = r.job; st.begin = r; st.a = r.analysis || {}; st.mode = st.a.mode || "flat"; st.prev = r.image_url || null;
        st.masked = maskNumbers(copy(st.src), st.a.numbers);
        review(r);
      } catch (e) { err(e.message || String(e)); }
    }
    function review(r) {
      const a = st.a, n = (a.numbers || []).length;
      frame(`${a.photo_ok === false ? `<div class="pp-warn" role="alert"><b>הצילום בעייתי:</b> ${H(a.problem || "")}</div>` : ""}
        <img class="pp-img" id="ppMasked" alt="הצילום אחרי הסתרת המספרים">
        <p class="pp-mut">${n ? `הוסתרו <span class="pp-num">${n}</span> מספרים.` : "לא נמצאו מספרים להסתרה."} ${a.label_name ? `במדבקה: ${H(a.label_name)}` : ""}</p>
        <div class="pp-seg" role="group" aria-label="סוג המוצר">${["flat", "tall", "bare"].map(m => `<button type="button" data-m="${m}" class="${m === st.mode ? "on" : ""}" aria-pressed="${m === st.mode}">${MODE_HE[m]}</button>`).join("")}</div>
        <div class="pp-row"><button type="button" class="pp-btn go" id="ppGo">צור תמונה</button><button type="button" class="pp-btn" id="ppRe">לצלם שוב</button></div>
        <p class="pp-mut">נוצרות 2 תמונות (כחצי דקה). עלות משוערת: <span class="pp-num">${(0.07 + 0.03).toFixed(2)}$</span>. החודש: <span class="pp-num">${(+r.spent || 0).toFixed(2)}$</span> מתוך <span class="pp-num">${H(r.cap)}$</span>.</p>`);
      root.querySelector("#ppMasked").src = st.masked.toDataURL("image/jpeg", 0.85);
      root.querySelectorAll(".pp-seg button").forEach(b => b.onclick = () => { st.mode = b.dataset.m; root.querySelectorAll(".pp-seg button").forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", String(x === b)); }); });
      root.querySelector("#ppGo").onclick = generate;
      root.querySelector("#ppRe").onclick = () => { api("discard", {job: st.job}).catch(() => {}); shoot(); };
    }

    /* 3. יצירה + החזרת המדבקה + בדיקה */
    async function generate() {
      wait("מכין 2 תמונות… (כחצי דקה)");
      try {
        let r = await api("generate", {job: st.job, mode: st.mode, image: b64(st.masked, 0.92), w: st.masked.width, h: st.masked.height});
        if (r && r.leaks) {                                         // נשארו מספרים – מסתירים ושולחים שוב (פעם אחת)
          maskNumbers(st.masked, r.leaks.map(l => Object.assign({}, l, {mask: maskOf(l.text)})));
          wait("הסתרתי עוד מספרים, מכין תמונות…");
          r = await api("generate", {job: st.job, mode: st.mode, image: b64(st.masked, 0.92), w: st.masked.width, h: st.masked.height, skip_leaks: true});
        }
        if (!r || !r.ok) return err((r && r.message) || "היצירה נכשלה", () => review(st.begin));
        st.round = r.round;
        wait("מחזיר את המדבקה האמיתית…");
        const cv = st.mode === "bare" ? null : await loadCv().then(x => x.cv).catch(() => null);
        const finals = [];
        for (const g of r.gens) {
          const gen = await urlToCanvas(g.url);
          let fin = gen, ov = null;
          if (cv && (st.a.zones || []).length) { try { ov = overlayZones(cv, st.masked, gen, st.a.zones); if (ov.pasted) fin = ov.canvas; } catch (e) { console.warn("overlay", e); } }
          st.finals[g.i] = {canvas: fin, overlay: !!(ov && ov.pasted), info: ov && ov.info};
          finals.push({i: g.i, image: b64(fin, 0.9), overlay: !!(ov && ov.pasted)});
        }
        wait("בודק את התמונות…");
        const c = await api("check", {job: st.job, finals});
        (c.results || []).forEach(x => { if (st.finals[x.i]) Object.assign(st.finals[x.i], {ok: x.ok, check: x.check}); });
        results();
      } catch (e) { err(e.message || String(e)); }
    }

    /* 4. בחירה */
    function results() {
      const ids = Object.keys(st.finals).map(Number).sort((a, b) => b - a);
      const card = i => { const f = st.finals[i], c = f.check || {}, probs = c.problems || [];
        return `<div class="pp-c ${f.ok ? "ok" : "bad"}"><img class="pp-img" data-i="${i}" alt="תמונה ${i + 1}">
          <span class="pp-st">${f.ok ? "✓ עברה בדיקה" : "✗ לא עברה בדיקה"}</span>
          ${probs.length ? `<ul>${probs.map(p => `<li>${H(p)}</li>`).join("")}</ul>` : ""}
          ${f.overlay ? "" : st.mode === "bare" ? "" : `<span class="pp-mut">המדבקה לא הוחזרה – כמו שהמודל צייר אותה</span>`}
          <button type="button" class="pp-btn${f.ok ? " go" : ""}" data-pick="${i}">לשמור בכרטיס</button></div>`; };
      frame(`<div class="pp-grid">${ids.map(card).join("")}</div>
        <div class="pp-row">${st.round < 3 ? `<button type="button" class="pp-btn" id="ppMore">עוד ${st.round === 2 ? "סבב אחרון" : "סבב"}</button>` : ""}<button type="button" class="pp-btn" id="ppRe">לצלם שוב</button></div>
        <p class="pp-mut">תמונה שלא עברה בדיקה אפשר לשמור, אבל כדאי להסתכל עליה היטב.</p>`);
      root.querySelectorAll("img[data-i]").forEach(im => { im.src = st.finals[im.dataset.i].canvas.toDataURL("image/jpeg", 0.85); });
      root.querySelectorAll("[data-pick]").forEach(b => b.onclick = () => choose(+b.dataset.pick));
      const m = root.querySelector("#ppMore"); if (m) m.onclick = generate;
      root.querySelector("#ppRe").onclick = () => { api("discard", {job: st.job}).catch(() => {}); shoot(); };
    }
    async function choose(i) {
      const f = st.finals[i];
      if (!f.ok && !confirm("התמונה לא עברה בדיקה. לשמור בכל זאת?")) return;
      wait("שומר בכרטיס…");
      try {
        const r = await api("choose", {job: st.job, i});
        if (!r || !r.ok) return err((r && r.message) || "השמירה נכשלה", results);
        st.chosen = r.url;
        if (o.onDone) try { o.onDone(r.url); } catch (e) { /* הכרטיס יתעדכן ברענון */ }
        frame(`<img class="pp-img" src="${H(r.url)}" alt="התמונה החדשה"><p><b>נשמר בכרטיס.</b></p>
          <div class="pp-row"><button type="button" class="pp-btn go" id="ppOk">סיום</button>${r.prev !== undefined ? `<button type="button" class="pp-btn" id="ppUndo">${r.prev ? "לחזור לתמונה הקודמת" : "להסיר את התמונה"}</button>` : ""}</div>`);
        root.querySelector("#ppOk").onclick = () => root.remove();
        const u = root.querySelector("#ppUndo");
        if (u) u.onclick = async () => { u.disabled = true;
          try { const x = await api("revert", {job: st.job}); if (!x || !x.ok) throw new Error((x && x.message) || "לא הוחזר");
            if (o.onDone) try { o.onDone(x.url || null); } catch (e) { /* */ }
            root.remove(); } catch (e) { u.disabled = false; alert(e.message || e); } };
      } catch (e) { err(e.message || String(e), results); }
    }

    shoot();
    return {close};
  }

  window.ProductPhoto = {open, _test: {maskNumbers, overlayZones, loadCv, fileToCanvas, urlToCanvas, maskOf}};
})();
