/* שולחן עגול – מודול מתכונים (key: recipes).
   בניית מתכון, גרסאות (טיוטה → מאושר → קודם), ערכים תזונתיים ואלרגנים מחושבים מהרכיבים,
   "מה ישתנה" בדף המוצר לפני כתיבה, ותמחור במתכון לפי המחיר האחרון עם רגישות (בעלים בלבד).
   החישובים (RC) טהורים ונבדקים ב-node: cloud/tests/recipes_production_calc.test.js.
   אותו אלגוריתם בדיוק נמצא ב-SQL (private.recipe_calc ב-0030) – שינוי כאן = שינוי שם. */
"use strict";

const RC = (function () {
  /* שדות הערכים התזונתיים ל-100 גרם (לפי תקנות הסימון בישראל). המפתחות = השמות ב-product_copy.cloud.nutrition */
  /* [מפתח ברכיב, שם במסך, יחידה, ספרות אחרי הנקודה, המפתח בדף המוצר בחנות (nutrition בסוכן – store.py/product_info.py)] */
  const NUT = [
    ["energy_kcal", "אנרגיה", "קק\"ל", 0, "אנרגיה"], ["protein_g", "חלבונים", "גרם", 1, "חלבונים"], ["carbs_g", "פחמימות", "גרם", 1, "פחמימות"],
    ["sugars_g", "מתוכן סוכרים", "גרם", 1, "סוכרים"], ["fat_g", "שומנים", "גרם", 1, "שומנים"], ["sat_fat_g", "מתוכם שומן רווי", "גרם", 1, "שומן רווי"],
    ["trans_fat_g", "מתוכם שומן טראנס", "גרם", 1, "שומן טראנס"], ["cholesterol_mg", "כולסטרול", "מ\"ג", 0, "כולסטרול"], ["sodium_mg", "נתרן", "מ\"ג", 0, "נתרן"],
    ["fiber_g", "סיבים תזונתיים", "גרם", 1, "סיבים תזונתיים"]];
  /* אלרגנים לפי התקנות. נתונים, לא הגבלה – רכיב יכול לשאת כל טקסט */
  const ALLERGENS = ["גלוטן", "חלב", "ביצים", "סויה", "בוטנים", "אגוזים", "שומשום", "חרדל", "סלרי", "דגים",
    "סרטנים", "רכיכות", "תורמוסים", "סולפיטים"];

  const num = v => (v === null || v === undefined || v === "" || isNaN(+v)) ? null : +v;
  const round = (v, d) => { if (v == null) return null; const p = Math.pow(10, d); return Math.round(v * p) / p; };

  /* כמות של שורה במתכון בק"ג לגודל הבסיס: qty_kg אם יש, אחרת pct מגודל הבסיס */
  function lineKg(line, baseKg) {
    const q = num(line.qty_kg);
    if (q != null) return q;
    const p = num(line.pct);
    return p != null && num(baseKg) ? p * baseKg / 100 : 0;
  }

  /* סך הכניסה ואחוז כל שורה */
  function totals(recipe, lines) {
    const kgs = lines.map(l => lineKg(l, recipe.base_kg));
    const inKg = kgs.reduce((a, b) => a + b, 0);
    const yieldPct = num(recipe.yield_pct) || 100;
    return {inKg, outKg: inKg * yieldPct / 100, yieldPct,
      pcts: kgs.map(k => inKg ? round(k / inKg * 100, 2) : 0), kgs};
  }

  /* "יש ערכים" לרכיב = לפחות אחד מהשדות האלה מולא. רכיב בלי ערכים בכלל → חסר → הערכים לא נשלחים למדבקה (לא 0). */
  const REQUIRED = ["protein_g", "carbs_g", "sugars_g", "fat_g", "sat_fat_g", "trans_fat_g", "cholesterol_mg", "sodium_mg"];

  /* ערכים תזונתיים ל-100 גרם מוצר מוגמר – כמו בגיליון "סימון תזונתי" של פר בקר:
     ממוצע משוקלל של הערכים של הרכיבים לפי הכמות, רק על שורות שנספרות במשקל
     (מעיים, חומרי אריזה וכו' – in_weight=false – לא נספרים).
     תא ריק ברכיב שיש לו ערכים = 0 (כך הגיליון מדפיס היום: טראנס ריק → "פחות מ-0.5").
     סיבים – רק אם לפחות לרכיב אחד יש (אין במדבקה של היום).
     תוספת כללית: yield_pct < 100 (איבוד מים בתהליך) מרכז את הערכים. ברירת מחדל 100 = בדיוק כמו היום.
     אנרגיה = 4×חלבונים + 4×פחמימות + 9×שומנים. */
  function nutrition(recipe, lines, ingredients) {
    const byId = indexBy(ingredients);
    const t = totals(recipe, lines);
    const sum = {};
    NUT.forEach(([k]) => { sum[k] = 0; });
    const missing = [];
    let wKg = 0, fiber = false;
    lines.forEach((l, i) => {
      const ing = byId[l.ingredient_id];
      const kg = t.kgs[i];
      if (!kg || (ing && ing.in_weight === false)) return;
      wKg += kg;
      if (ing && ing.no_nutrition) return;               // מים/קרח – תורמים משקל בלבד
      const n = (ing && ing.nutrition) || {};
      if (!REQUIRED.some(k => num(n[k]) != null)) { missing.push(ing ? ing.name : (l.name || "רכיב לא מזוהה")); return; }
      if (num(n.fiber_g) != null) fiber = true;
      NUT.forEach(([k]) => { sum[k] += (num(n[k]) || 0) * kg; });
    });
    const outKg = wKg * (num(recipe.yield_pct) || 100) / 100;
    const per100 = {}, exact = {};
    NUT.forEach(([k, , , d]) => { exact[k] = outKg ? sum[k] / outKg : null; per100[k] = exact[k] == null ? null : round(exact[k], d); });
    if (!fiber) { per100.fiber_g = null; exact.fiber_g = null; }
    if (per100.protein_g != null && per100.carbs_g != null && per100.fat_g != null)
      per100.energy_kcal = Math.round(4 * sum.protein_g / outKg + 4 * sum.carbs_g / outKg + 9 * sum.fat_g / outKg);
    else per100.energy_kcal = null;
    return {per100, exact, missing, complete: missing.length === 0 && outKg > 0, inKg: round(t.inKg, 3), outKg: round(outKg, 3)};
  }

  /* איך מוצג במדבקה (כללי העיגול של האפליקציה): מתחת לסף = 0; שומן ≤ 2 → רווי/טראנס/כולסטרול "לא חובה";
     רווי מתחת ל-0.1 → "פחות מ-0.1", טראנס מתחת ל-0.5 → "פחות מ-0.5"; כפיות סוכר = סוכרים ÷ 4 ברבעים. */
  /* הספים נבדקים על הערך לפני עיגול (exact), כמו בגיליון: 0.47 סוכרים → 0, לא 0.5. בלי exact – על הערך המעוגל. */
  function labelDisplay(per100, exact) {
    const p = Object.assign({}, per100), o = {}, x = exact || per100;
    const z = (k, lim) => { if (x[k] != null && x[k] < lim) p[k] = 0; };
    z("fat_g", 0.5); z("protein_g", 0.5); z("carbs_g", 0.5); z("sugars_g", 0.5); z("fiber_g", 0.5);
    z("cholesterol_mg", 2.5); z("sodium_mg", 5);
    NUT.forEach(([k]) => { o[k] = p[k]; });
    if (x.fat_g != null && x.fat_g <= 2) { o.sat_fat_g = "לא חובה"; o.trans_fat_g = "לא חובה"; o.cholesterol_mg = "לא חובה"; }
    else {
      if (x.sat_fat_g != null && x.sat_fat_g < 0.1) o.sat_fat_g = "פחות מ-0.1";
      if (x.trans_fat_g != null && x.trans_fat_g < 0.5) o.trans_fat_g = "פחות מ-0.5";
    }
    o.sugar_tsp = p.sugars_g == null || p.sugars_g < 2 ? null : Math.round(p.sugars_g / 4 * 4) / 4;   // "רק מ-2 גרם"
    return o;
  }

  /* רשימת רכיבים למדבקה: בסדר יורד לפי כמות (כמו שהחוק דורש), רכיבים זהים מאוחדים,
     label_text של הרכיב (למשל "תערובת תבלינים (מלח, פפריקה)") גובר על השם.
     אלרגנים = איחוד; "עלול להכיל" = איחוד פחות מה שכבר "מכיל". */
  function labelInfo(recipe, lines, ingredients) {
    const byId = indexBy(ingredients);
    const t = totals(recipe, lines);
    const agg = new Map();
    const allergens = new Set(), may = new Set();
    lines.forEach((l, i) => {
      const ing = byId[l.ingredient_id] || {};
      const text = (ing.label_text || ing.name || l.name || "").trim();
      if (!text || ing.on_label === false) return;       // חומרי אריזה וכו' – לא ברשימת הרכיבים
      agg.set(text, (agg.get(text) || 0) + t.kgs[i]);
      (ing.allergens || []).forEach(a => allergens.add(a));
      (ing.may_contain || []).forEach(a => may.add(a));
    });
    allergens.forEach(a => may.delete(a));
    const parts = [...agg.entries()].sort((a, b) => (RC_r6(b[1]) - RC_r6(a[1])) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return {ingredients_text: parts.map(p => p[0]).join(", "),
      allergens: sortHe([...allergens]), may_contain: sortHe([...may])};
  }

  /* תמחור במתכון: לכל שורה מחיר לק"ג (המחיר האחרון שנקלט, או ידני), ואפשר לשנות מחיר או כמות לבדיקת רגישות.
     overrides = {<line id>: {price, qty_kg}}. עלות לק"ג מוצר = סך העלות / המשקל היוצא. */
  function cost(recipe, lines, prices, overrides) {
    overrides = overrides || {};
    const rows = lines.map(l => {
      const o = overrides[l.id] || {};
      const kg = num(o.qty_kg) != null ? num(o.qty_kg) : lineKg(l, recipe.base_kg);
      const p = prices[l.id] || {};
      const price = num(o.price) != null ? num(o.price) : num(p.price);
      return {id: l.id, kg, price, source: num(o.price) != null ? "בדיקה" : (p.source || null),
        total: price == null ? null : kg * price};
    });
    const inKg = rows.reduce((a, r) => a + r.kg, 0);
    const outKg = inKg * (num(recipe.yield_pct) || 100) / 100;
    const total = rows.reduce((a, r) => a + (r.total || 0), 0);
    const missing = rows.filter(r => r.price == null && r.kg > 0).map(r => r.id);
    return {rows, inKg: round(inKg, 3), outKg: round(outKg, 3), total: round(total, 2),
      perKg: outKg ? round(total / outKg, 2) : null, complete: missing.length === 0, missing};
  }

  /* מה המתכון כותב לדף המוצר (product_copy.cloud) – בדיוק השדות שהסוכן מכיר (cloud_fields: ingredients, allergens, nutrition):
     ingredients = טקסט; allergens = טקסט ("גלוטן, סויה. עלול להכיל: שומשום"); nutrition = {שם בעברית: "ערך"} כמו בחנות.
     ערכים לא שלמים → nutrition לא נכתב בכלל (לא 0). מספרים כטקסט, כמו שהחנות שומרת. */
  function toCloud(nut, lab) {
    const o = {ingredients: lab.ingredients_text,
      allergens: lab.allergens.join(", ") + (lab.may_contain.length ? (lab.allergens.length ? ". " : "") + "עלול להכיל: " + lab.may_contain.join(", ") : "")};
    if (nut.complete) {
      o.nutrition = {};
      NUT.forEach(([k, , , , sk]) => { if (nut.per100[k] != null) o.nutrition[sk] = String(nut.per100[k]); });
    }
    return o;
  }

  /* השוואה בין מה שבדף המוצר היום לבין מה שהמתכון יכתוב – רשימת "מה ישתנה" */
  function diffCloud(current, next) {
    current = current || {};
    const out = [];
    const s = v => v == null || v === "" ? null : String(v);
    ["ingredients", "allergens"].forEach(k => {
      if (s(current[k]) !== s(next[k])) out.push({field: k, from: s(current[k]), to: s(next[k])});
    });
    if (next.nutrition) {
      const cn = current.nutrition || {}, nn = next.nutrition;
      const keys = [...new Set([...Object.keys(cn), ...Object.keys(nn)])];
      keys.forEach(k => { if (s(cn[k]) !== s(nn[k])) out.push({field: "nutrition." + k, from: s(cn[k]), to: s(nn[k])}); });
    }
    return out;
  }

  /* כמויות לאצווה: כמו באפליקציה – היחס = משקל המנה ÷ משקל המתכון, כשמשקל המתכון = רק שורות שנספרות במשקל
     (מעיים/אריזה לא). כל שורה (גם מעיים) מוכפלת ביחס. כמו batch_open ב-SQL. */
  function scale(recipe, lines, plannedKg, ingredients) {
    const byId = indexBy(ingredients);
    const t = totals(recipe, lines);
    const wKg = lines.reduce((a, l, i) => a + ((byId[l.ingredient_id] || {}).in_weight === false ? 0 : t.kgs[i]), 0);
    const f = wKg ? plannedKg / wKg : 0;
    return lines.map((l, i) => ({id: l.id, ingredient_id: l.ingredient_id, kg: round(t.kgs[i] * f, 3)}));
  }

  function RC_r6(v) { return Math.round(v * 1e6); }
  function indexBy(arr) { const o = {}; (arr || []).forEach(x => { o[x.id] = x; }); return o; }
  /* מיון כמו ב-SQL (order by ... collate "C" לא מתאים לעברית; כאן ובשרת – לפי סדר תווי Unicode, כדי ששניהם יתנו אותה תוצאה) */
  function sortHe(a) { return a.sort((x, y) => x < y ? -1 : x > y ? 1 : 0); }

  return {NUT, ALLERGENS, REQUIRED, lineKg, totals, nutrition, labelDisplay, labelInfo, toCloud, cost, diffCloud, scale, round};
})();

if (typeof module !== "undefined" && module.exports) module.exports = RC;

/* =============================== המסכים =============================== */
if (typeof registerModule === "function") (function () {
  const ST = {status: {draft: "טיוטה", approved: "מאושר", retired: "גרסה קודמת"}};
  const isOwner = () => ROLE === "owner";
  const fmtKg = v => v == null ? "—" : `${qn(RC.round(v, 3))} ק"ג`;
  const money2 = v => v == null ? "—" : "₪" + (+v).toLocaleString("he-IL", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  let ING = null;

  async function ingredients(force) {
    if (ING && !force) return ING;
    const {data, error} = await sb.from("ingredients").select("*").eq("tenant_id", STORE.tenant_id).order("name");
    if (error) throw error;
    return (ING = data || []);
  }
  async function recipeFull(id) {
    const [{data: r, error}, {data: lines}, {data: stations}] = await Promise.all([
      sb.from("recipes").select("*").eq("id", id).single(),
      sb.from("recipe_lines").select("*").eq("recipe_id", id).order("pos"),
      sb.from("recipe_stations").select("*").eq("recipe_id", id).order("pos"),
      null]);
    if (error) throw error;
    const {data: variants} = await sb.from("recipe_variants").select("*").eq("family_id", r.family_id).order("plu");
    return {r, lines: lines || [], stations: stations || [], variants: variants || []};
  }
  const rpc = async (fn, args) => { const {data, error} = await sb.rpc(fn, args); if (error) throw new Error(error.message); return data; };

  /* ---------- רשימת המתכונים ---------- */
  async function list() {
    const v = $("#v");
    v.innerHTML = `<div class="rc"><h2>מתכונים</h2><div class="empty">טוען…</div></div>`;
    const [{data, error}, products] = await Promise.all([
      sb.from("recipes").select("id,family_id,name,plu,version,status,updated_at,approved_at").eq("tenant_id", STORE.tenant_id).order("name"),
      loadProducts().catch(() => [])]);
    if (error) throw error;
    const fam = new Map();
    for (const r of data || []) {
      const f = fam.get(r.family_id) || {versions: []};
      f.versions.push(r);
      fam.set(r.family_id, f);
    }
    const rows = [...fam.values()].map(f => {
      f.versions.sort((a, b) => b.version - a.version);
      f.cur = f.versions.find(x => x.status === "approved") || f.versions[0];
      f.draft = f.versions.find(x => x.status === "draft");
      return f;
    });
    const pn = plu => { const p = products.find(x => String(x.plu) === String(plu)); return p ? pname(p) : ""; };
    v.innerHTML = `<div class="rc"><h2>מתכונים</h2>
      <input type="search" id="rq" placeholder="חיפוש מתכון או קוד מוצר" aria-label="חיפוש">
      <div class="rc-bar"><a class="btn amber" href="#recipes:new">מתכון חדש</a><a class="btn" href="#recipes:ing">רכיבים</a><a class="btn" href="#recipes:stations">תחנות</a></div>
      <div class="list" id="rl"></div></div>`;
    const draw = () => {
      const q = $("#rq").value.trim();
      const show = rows.filter(f => !q || f.cur.name.includes(q) || String(f.cur.plu).startsWith(q));
      $("#rl").innerHTML = show.map(f => `<a class="row rc-row" href="#recipes:${f.cur.id}">
          <span><b class="rc-name">${esc(f.cur.name)}</b><br><span class="mut num">${esc(f.cur.plu)}</span> <span class="mut">${esc(pn(f.cur.plu))}</span></span>
          <span class="rc-st"><span class="pill st-${f.cur.status}">${ST.status[f.cur.status]} · גרסה ${f.cur.version}</span>${f.draft && f.draft.id !== f.cur.id ? `<span class="pill st-draft">טיוטה ${f.draft.version}</span>` : ""}</span></a>`).join("")
        || `<div class="empty">${rows.length ? "לא נמצא" : "עוד אין מתכונים. מתחילים ב\"מתכון חדש\"."}</div>`;
    };
    $("#rq").oninput = draw; draw();
  }

  /* ---------- מתכון חדש ---------- */
  async function create() {
    const products = await loadProducts().catch(() => []);
    $("#v").innerHTML = `<div class="rc"><p><a class="link" href="#recipes">← מתכונים</a></p><h2>מתכון חדש</h2>
      <form id="nf" class="rc-form">
        <label>שם המתכון<input name="name" required></label>
        <label>קוד המוצר (מהקופה)<input name="plu" inputmode="numeric" required list="plus"></label>
        <datalist id="plus">${products.slice(0, 3000).map(p => `<option value="${p.plu}">${esc(pname(p))}</option>`).join("")}</datalist>
        <label>גודל בסיס (ק"ג חומרים שנכנסים)<input name="base_kg" inputmode="decimal" value="10" required></label>
        <label>תפוקה בתהליך (% מהמשקל שנכנס שיוצא)<input name="yield_pct" inputmode="decimal" value="100"></label>
        <p class="mut">מתכון חדש נפתח כטיוטה. כתיבה לדף המוצר – רק אחרי אישור ו"מה ישתנה".</p>
        <button class="btn primary mob-big">יצירה</button><p class="tag-err" id="ne"></p></form></div>`;
    $("#nf").onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      try {
        const id = await rpc("recipe_create", {p_tenant: STORE.tenant_id, p_name: f.name.trim(), p_plu: +f.plu,
          p_base_kg: +f.base_kg, p_yield_pct: +f.yield_pct || 100});
        location.hash = "#recipes:" + id;
      } catch (err) { $("#ne").textContent = err.message; }
    };
  }

  /* ---------- מתכון ---------- */
  async function show(id) {
    const v = $("#v");
    v.innerHTML = `<div class="rc"><div class="empty">טוען…</div></div>`;
    const [{r, lines, stations, variants}, ings, products, versions] = await Promise.all([
      recipeFull(id), ingredients(), loadProducts().catch(() => []), null]);
    const {data: fam} = await sb.from("recipes").select("id,version,status,approved_at,change_note").eq("family_id", r.family_id).order("version", {ascending: false});
    const editable = r.status === "draft";
    const byId = Object.fromEntries(ings.map(i => [i.id, i]));
    const t = RC.totals(r, lines);
    const nut = RC.nutrition(r, lines, ings);
    const lab = RC.labelInfo(r, lines, ings);
    const pn = plu => { const p = products.find(x => String(x.plu) === String(plu)); return p ? pname(p) : ""; };

    v.innerHTML = `<div class="rc"><p><a class="link" href="#recipes">← מתכונים</a></p>
      <div class="rc-head"><h2>${esc(r.name)}</h2><span class="pill st-${r.status}">${ST.status[r.status]} · גרסה ${r.version}</span></div>
      <p class="mut"><span class="num">${esc(r.plu)}</span> ${esc(pn(r.plu))} · בסיס ${fmtKg(r.base_kg)} · תפוקה בתהליך <span class="num">${qn(r.yield_pct)}%</span>
        ${editable ? `<button class="link" id="rhead">עריכה</button>` : ""}</p>

      <h3>רכיבים</h3>
      <div class="rc-lines">${lines.map((l, i) => {
        const ing = byId[l.ingredient_id] || {};
        return `<div class="rc-line" data-id="${l.id}">
          <span class="rc-ln"><b>${esc(ing.name || l.raw_material_name || "—")}</b>
            ${l.ground_with_meat ? `<span class="tag">נטחן עם הבשר</span>` : ""}${l.station_key ? `<span class="tag">${esc(stationName(stations, l.station_key))}</span>` : ""}
            ${(ing.allergens || []).map(a => `<span class="tag warn">${esc(a)}</span>`).join("")}</span>
          <span class="num rc-q">${fmtKg(t.kgs[i])}</span><span class="num mut rc-p">${t.pcts[i]}%</span>
          ${editable ? `<button class="btn rc-x" data-del="${l.id}" aria-label="הסרה">הסרה</button>` : ""}</div>`;
      }).join("") || `<div class="empty">אין רכיבים עדיין</div>`}</div>
      <p class="mut num">נכנס ${fmtKg(t.inKg)} · יוצא ${fmtKg(t.outKg)}</p>
      ${editable ? `<button class="btn mob-big" id="addl">הוספת רכיב</button>` : ""}

      <h3>תחנות (לפי הסדר)</h3>
      <ol class="rc-st-list">${stations.map(s => `<li><b>${esc(s.name)}</b>${s.instructions ? ` – <span class="mut">${esc(s.instructions)}</span>` : ""}${paramsText(s.params)}
        ${editable ? `<button class="link" data-sdel="${s.id}">הסרה</button>` : ""}</li>`).join("") || `<li class="mut">אין תחנות – העובדים יראו רק את רשימת הרכיבים</li>`}</ol>
      ${editable ? `<button class="btn" id="adds">הוספת תחנה</button>` : ""}

      <h3>למדבקה (מחושב מהרכיבים)</h3>
      <div class="rc-label">
        <p><b>רכיבים:</b> ${esc(lab.ingredients_text) || "—"}</p>
        <p><b>אלרגנים:</b> ${lab.allergens.map(esc).join(", ") || "אין"}${lab.may_contain.length ? ` · <b>עלול להכיל:</b> ${lab.may_contain.map(esc).join(", ")}` : ""}</p>
        <table class="rc-nut"><caption>ערכים תזונתיים ל־100 גרם (כמו שיודפס)</caption>${RC.NUT.map(([k, n, u]) => { const d = RC.labelDisplay(nut.per100, nut.exact)[k];
          return `<tr><th>${n}</th><td class="num">${d == null ? "—" : typeof d === "string" ? esc(d) : qn(d)}</td><td>${typeof d === "string" ? "" : u}</td></tr>`; }).join("")}</table>
        ${nut.missing.length ? `<p class="mob-note">חסרים ערכים תזונתיים ל: ${nut.missing.map(esc).join(", ")}. עד שמשלימים ברכיבים – הערכים לא נשלחים למדבקה.</p>` : ""}
      </div>

      <h3>וריאציות (אותו מתכון, קוד אחר)</h3>
      <div class="list">${variants.map(x => `<div class="row"><span><span class="num">${esc(x.plu)}</span> ${esc(x.name || pn(x.plu))}<br><span class="mut">${esc(x.notes || "")}</span></span>
        ${canEdit() ? `<button class="link" data-vdel="${x.id}">הסרה</button>` : ""}</div>`).join("") || `<p class="mut">אין. וריאציה = אותם רכיבים וכמויות, אריזה או מדבקה אחרת. שינוי ברכיבים = מוצר חדש עם מתכון משלו.</p>`}</div>
      ${canEdit() ? `<button class="btn" id="addv">הוספת וריאציה</button>` : ""}

      ${isOwner() ? `<h3>תמחור במתכון</h3><div id="cost" class="rc-cost"><div class="empty">טוען מחירים…</div></div>` : ""}

      <h3>גרסאות</h3>
      <div class="list">${(fam || []).map(x => `<a class="row" href="#recipes:${x.id}"><span>גרסה <span class="num">${x.version}</span> · ${ST.status[x.status]}<br><span class="mut">${esc(x.change_note || "")}</span></span><span class="num mut">${when(x.approved_at)}</span></a>`).join("")}</div>

      <div class="rc-actions">
        ${editable && isOwner() ? `<button class="btn amber mob-big" id="appr">אישור הגרסה</button>` : ""}
        ${editable && !isOwner() ? `<p class="mut">הטיוטה ממתינה לאישור הבעלים.</p>` : ""}
        ${r.status === "approved" && canEdit() ? `<button class="btn mob-big" id="newv">גרסה חדשה (טיוטה)</button>` : ""}
        ${r.status === "approved" && isOwner() ? `<button class="btn amber mob-big" id="apply">מה ישתנה בדף המוצר</button>` : ""}
        ${r.status === "retired" && isOwner() ? `<button class="btn mob-big" id="restore">חזרה לגרסה הזו</button>` : ""}
      </div><p class="tag-err" id="re"></p></div>`;

    const err = e => { $("#re").textContent = e.message || e; };
    const on = (sel, fn) => { const el = $(sel); if (el) el.onclick = () => fn().catch(err); };
    on("#addl", () => addLine(r, ings, stations));
    on("#adds", () => addStation(r, stations));
    on("#addv", () => addVariant(r, products));
    on("#rhead", () => editHead(r));
    on("#newv", async () => { const nid = await rpc("recipe_new_version", {p_recipe: r.id}); location.hash = "#recipes:" + nid; });
    on("#appr", () => approve(r));
    on("#apply", () => applyPreview(r));
    on("#restore", async () => {
      if (!confirm("להחזיר את גרסה " + r.version + " כגרסה המאושרת? הגרסה המאושרת היום תישמר כגרסה קודמת.")) return;
      await rpc("recipe_restore_version", {p_recipe: r.id}); toast("הגרסה הוחזרה. עכשיו – \"מה ישתנה בדף המוצר\""); show(r.id);
    });
    $$("[data-del]").forEach(b => b.onclick = async () => { const {error} = await sb.from("recipe_lines").delete().eq("id", b.dataset.del); if (error) return err(error); show(r.id); });
    $$("[data-sdel]").forEach(b => b.onclick = async () => { const {error} = await sb.from("recipe_stations").delete().eq("id", b.dataset.sdel); if (error) return err(error); show(r.id); });
    $$("[data-vdel]").forEach(b => b.onclick = async () => { const {error} = await sb.from("recipe_variants").delete().eq("id", b.dataset.vdel); if (error) return err(error); show(r.id); });
    if (isOwner()) costing(r, lines, byId).catch(e => { $("#cost").innerHTML = `<p class="mut">${esc(e.message)}</p>`; });
  }
  const canEdit = () => ROLE === "owner" || ROLE === "manager";   // מנהל: רק אם הבעלים פתח לו "מתכונים" – נאכף ב-RLS
  const stationName = (stations, key) => (stations.find(s => s.station_key === key) || {}).name || key;
  function paramsText(p) {
    if (!p || !Object.keys(p).length) return "";
    return ` <span class="mut num">${Object.entries(p).map(([k, x]) => `${esc(k)}: ${esc(x)}`).join(" · ")}</span>`;
  }

  async function editHead(r) {
    openSheet(`<h3>פרטי המתכון</h3><form id="hf" class="rc-form">
      <label>שם<input name="name" value="${esc(r.name)}" required></label>
      <label>גודל בסיס (ק"ג)<input name="base_kg" inputmode="decimal" value="${esc(r.base_kg)}"></label>
      <label>תפוקה בתהליך (%)<input name="yield_pct" inputmode="decimal" value="${esc(r.yield_pct)}"></label>
      <label>זמן ערבול (דקות)<input name="mix_minutes" inputmode="decimal" value="${esc(r.mix_minutes ?? "")}"></label>
      <label>מה השתנה בגרסה הזו<input name="change_note" value="${esc(r.change_note || "")}"></label>
      <button class="btn primary mob-big">שמירה</button><p class="tag-err" id="he"></p></form>`);
    $("#hf").onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const {error} = await sb.from("recipes").update({name: f.name, base_kg: +f.base_kg, yield_pct: +f.yield_pct || 100,
        mix_minutes: f.mix_minutes === "" ? null : +f.mix_minutes, change_note: f.change_note}).eq("id", r.id);
      if (error) { $("#he").textContent = error.message; return; }
      closeSheet(); show(r.id);
    };
  }

  async function addLine(r, ings, stations) {
    openSheet(`<h3>הוספת רכיב</h3><form id="lf2" class="rc-form">
      <label>רכיב<input name="ing" list="ingl" required placeholder="שם הרכיב"></label>
      <datalist id="ingl">${ings.map(i => `<option value="${esc(i.name)}"></option>`).join("")}</datalist>
      <div class="seg rc-seg"><label><input type="radio" name="mode" value="kg" checked> ק"ג</label><label><input type="radio" name="mode" value="pct"> אחוז</label></div>
      <label>כמות<input name="qty" inputmode="decimal" required></label>
      <label>באיזו תחנה נכנס<select name="station"><option value="">—</option>${stations.map(s => `<option value="${esc(s.station_key)}">${esc(s.name)}</option>`).join("")}</select></label>
      <label class="rc-chk"><input type="checkbox" name="gwm"> נטחן עם הבשר</label>
      <p class="mut">רכיב שלא קיים – נוצר עכשיו, וצריך להשלים לו ערכים ואלרגנים במסך "רכיבים".</p>
      <button class="btn primary mob-big">הוספה</button><p class="tag-err" id="le2"></p></form>`);
    $("#lf2").onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      try {
        let ing = ings.find(i => i.name === f.ing.trim());
        if (!ing) {
          const {data, error} = await sb.from("ingredients").insert({tenant_id: STORE.tenant_id, name: f.ing.trim()}).select().single();
          if (error) throw error;
          ing = data; ING = null;
        }
        const row = {tenant_id: STORE.tenant_id, recipe_id: r.id, ingredient_id: ing.id, station_key: f.station || null,
          ground_with_meat: !!f.gwm, pos: Date.now() % 1e9};
        if (f.mode === "pct") row.pct = +String(f.qty).replace(",", "."); else row.qty_kg = +String(f.qty).replace(",", ".");
        const {error} = await sb.from("recipe_lines").insert(row);
        if (error) throw error;
        closeSheet(); show(r.id);
      } catch (err) { $("#le2").textContent = err.message; }
    };
  }

  async function addStation(r, stations) {
    const {data: cat} = await sb.from("stations").select("*").eq("tenant_id", STORE.tenant_id).order("default_pos");
    openSheet(`<h3>הוספת תחנה</h3><form id="sf" class="rc-form">
      <label>תחנה<select name="key" required>${(cat || []).map(s => `<option value="${esc(s.key)}">${esc(s.name)}</option>`).join("")}</select></label>
      ${(cat || []).length ? "" : `<p class="mob-note">עוד אין תחנות מוגדרות. מגדירים במסך "תחנות".</p>`}
      <label>הוראות לעובד<input name="instructions"></label>
      <label>פרמטרים (למשל: מהירות=3, לחץ=2)<input name="params"></label>
      <button class="btn primary mob-big">הוספה</button><p class="tag-err" id="se"></p></form>`);
    $("#sf").onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const s = (cat || []).find(x => x.key === f.key);
      const params = {};
      String(f.params || "").split(/[,،]/).map(x => x.split("=")).forEach(([k, x]) => { if (k && x != null && k.trim()) params[k.trim()] = x.trim(); });
      const {error} = await sb.from("recipe_stations").insert({tenant_id: STORE.tenant_id, recipe_id: r.id, station_key: f.key,
        name: s ? s.name : f.key, instructions: f.instructions || null, params, pos: stations.length + 1});
      if (error) { $("#se").textContent = error.message; return; }
      closeSheet(); show(r.id);
    };
  }

  async function addVariant(r, products) {
    openSheet(`<h3>וריאציה</h3><form id="vf" class="rc-form">
      <p class="mut">אותו מתכון בדיוק – רק אריזה, מגש, משקל מנה או מדבקה אחרים. קוד מוצר משלה.</p>
      <label>קוד המוצר<input name="plu" inputmode="numeric" required list="vplus"></label>
      <datalist id="vplus">${products.slice(0, 3000).map(p => `<option value="${p.plu}">${esc(pname(p))}</option>`).join("")}</datalist>
      <label>שם / לקוח (לא חובה)<input name="name"></label>
      <div class="seg rc-seg"><label><input type="radio" name="shape" value="packed" checked> ארוז</label><label><input type="radio" name="shape" value="bulk"> תפזורת</label></div>
      <label>גרם למנה<input name="portion_g" inputmode="decimal"></label><label>מנות באריזה<input name="units_per_pack" inputmode="numeric"></label>
      <label>אריזה / מגש<input name="packaging"></label><label>הערות<input name="notes"></label>
      <button class="btn primary mob-big">שמירה</button><p class="tag-err" id="ve"></p></form>`);
    $("#vf").onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const bulk = f.shape === "bulk";
      const {error} = await sb.from("recipe_variants").insert({tenant_id: STORE.tenant_id, family_id: r.family_id,
        plu: +f.plu, name: f.name || null, notes: f.notes || null, shape: f.shape,
        portion_g: f.portion_g ? +f.portion_g : null, units_per_pack: bulk ? 0 : (f.units_per_pack ? +f.units_per_pack : null),
        packaging: bulk ? "תפזורת – בלי מגש" : (f.packaging || null)});
      if (error) { $("#ve").textContent = error.message; return; }
      closeSheet(); show(r.id);
    };
  }

  async function approve(r) {
    const note = prompt("מה השתנה בגרסה הזו? (נשמר בהיסטוריה)", r.change_note || "");
    if (note === null) return;
    await rpc("recipe_approve", {p_recipe: r.id, p_note: note});
    toast("הגרסה אושרה. הגרסה הקודמת נשמרה.");
    show(r.id);
  }

  /* "מה ישתנה" בדף המוצר → אישור → כתיבה ל-product_copy.cloud (ומשם משימה ממתינה לחנות, שגם היא דורשת אישור) */
  async function applyPreview(r) {
    const prev = await rpc("recipe_preview_apply", {p_recipe: r.id});
    const items = prev.items || [];
    const changes = items.filter(i => i.changes.length);
    openSheet(`<h3>מה ישתנה – ${esc(r.name)} גרסה ${r.version}</h3>
      ${prev.complete ? "" : `<p class="mob-note">חסרים ערכים תזונתיים לרכיבים: ${(prev.missing || []).map(esc).join(", ")}. הערכים לא ייכתבו – רק רכיבים ואלרגנים.</p>`}
      ${changes.length ? changes.map(i => `<div class="what"><b><span class="num">${esc(i.plu)}</span> ${esc(i.name || "")}</b> <span class="mut">${esc(i.store_name || "")}</span>
        <table class="rc-diff">${i.changes.map(c => `<tr><th>${esc(fieldName(c.field))}</th><td class="from">${esc(show1(c.from))}</td><td>←</td><td class="to">${esc(show1(c.to))}</td></tr>`).join("")}</table></div>`).join("")
        : `<p class="ok-msg">דף המוצר כבר תואם למתכון. אין מה לשנות.</p>`}
      ${items.filter(i => i.missing_product).map(i => `<p class="tag-err">המוצר ${esc(i.plu)} לא נמצא בחנות – לא ייכתב.</p>`).join("")}
      <p class="mut">אחרי האישור: נשמר גיבוי של מה שהיה, ובחנות נפתחת משימה שממתינה לאישור שלך לפני שמשהו נכתב למשקל או למכונה.</p>
      ${changes.length ? `<button class="btn amber mob-big" id="doap">אישור וכתיבה לדף המוצר</button>` : ""}
      <button class="btn mob-big" onclick="closeSheet()">סגירה</button><p class="tag-err" id="ae"></p>`);
    const b = $("#doap");
    if (b) b.onclick = async () => {
      try {
        b.disabled = true;
        const res = await rpc("recipe_apply", {p_recipe: r.id});
        closeSheet(); toast(`נכתב ל־${res.products} מוצרים. גיבוי ${res.apply_id}`); PRODUCTS = null;
      } catch (e) { b.disabled = false; $("#ae").textContent = e.message; }
    };
  }
  function fieldName(f) {
    if (f === "ingredients") return "רכיבים";
    if (f === "allergens") return "אלרגנים";
    return f.startsWith("nutrition.") ? f.slice(10) : f;
  }
  function show1(v) { return v == null || v === "" ? "—" : Array.isArray(v) ? v.join(", ") || "—" : String(v); }

  /* תמחור במתכון – בעלים בלבד. המחירים מהשרת (recipe_cost_inputs), החישוב והרגישות כאן */
  async function costing(r, lines, byId) {
    const data = await rpc("recipe_cost_inputs", {p_recipe: r.id});
    const prices = {};
    (data.lines || []).forEach(x => { prices[x.line_id] = {price: x.price_per_kg, source: x.source, at: x.at}; });
    const ov = {};
    const draw = () => {
      const c = RC.cost(r, lines, prices, ov);
      const sale = data.sale_price_per_kg;
      $("#cost").innerHTML = `<table class="rc-ct"><thead><tr><th>רכיב</th><th>ק"ג</th><th>₪ לק"ג</th><th>עלות</th></tr></thead><tbody>
        ${c.rows.map(x => { const l = lines.find(y => y.id === x.id); const ing = byId[l.ingredient_id] || {};
          return `<tr><td>${esc(ing.name || "—")}<br><span class="mut">${esc(x.source || "אין מחיר")}${prices[x.id] && prices[x.id].at ? " · " + when(prices[x.id].at) : ""}</span></td>
            <td><input class="num rc-in" data-k="qty_kg" data-id="${x.id}" inputmode="decimal" value="${RC.round(x.kg, 3)}"></td>
            <td><input class="num rc-in" data-k="price" data-id="${x.id}" inputmode="decimal" value="${x.price == null ? "" : RC.round(x.price, 2)}"></td>
            <td class="num">${x.total == null ? "—" : money2(x.total)}</td></tr>`; }).join("")}</tbody></table>
        <div class="kpis"><div class="kpi"><span class="k">עלות לק"ג מוצר</span><b>${money2(c.perKg)}</b><span class="s">${c.complete ? "" : "חסרים מחירים – העלות חלקית"}</span></div>
        ${sale ? `<div class="kpi ${c.perKg && sale / 1.18 < c.perKg * 1.2 ? "warn" : ""}"><span class="k">מחיר בקופה לק"ג (לפני מע"מ)</span><b>${money2(sale / 1.18)}</b>
          <span class="s">${c.perKg ? `רווח גולמי ${Math.round((1 - c.perKg / (sale / 1.18)) * 100)}%` : ""}</span></div>` : ""}</div>
        ${Object.keys(ov).length ? `<button class="btn" id="ovr">חזרה למחירים האמיתיים</button><p class="mut">בדיקת רגישות – לא נשמר.</p>` : `<p class="mut">אפשר לשנות כמות או מחיר כדי לראות את ההשפעה. לא נשמר.</p>`}`;
      $$(".rc-in").forEach(i => i.onchange = () => {
        const id = i.dataset.id; ov[id] = ov[id] || {};
        ov[id][i.dataset.k] = i.value === "" ? null : +i.value.replace(",", ".");
        draw();
      });
      const rr = $("#ovr"); if (rr) rr.onclick = () => { Object.keys(ov).forEach(k => delete ov[k]); draw(); };
    };
    draw();
  }

  /* ---------- רכיבים ---------- */
  async function ingScreen() {
    const ings = await ingredients(true);
    $("#v").innerHTML = `<div class="rc"><p><a class="link" href="#recipes">← מתכונים</a></p><h2>רכיבים</h2>
      <input type="search" id="iq" placeholder="חיפוש רכיב"><button class="btn amber" id="inew">רכיב חדש</button>
      <div class="list" id="il"></div></div>`;
    const draw = () => {
      const q = $("#iq").value.trim();
      $("#il").innerHTML = ings.filter(i => !q || i.name.includes(q)).map(i => {
        const has = i.no_nutrition || (i.nutrition && Object.keys(i.nutrition).length);
        return `<button class="row" data-i="${i.id}"><span><b>${esc(i.name)}</b><br>${(i.allergens || []).map(a => `<span class="tag warn">${esc(a)}</span>`).join("")}</span>
          <span class="pill ${has ? "" : "st-draft"}">${has ? "ערכים מלאים" : "חסרים ערכים"}</span></button>`;
      }).join("") || `<div class="empty">אין רכיבים</div>`;
      $$("[data-i]").forEach(b => b.onclick = () => editIng(ings.find(i => i.id === b.dataset.i)));
    };
    $("#iq").oninput = draw; draw();
    $("#inew").onclick = () => editIng({name: "", nutrition: {}, allergens: [], may_contain: []});
  }
  function editIng(i) {
    const n = i.nutrition || {};
    const chk = (name, arr) => RC.ALLERGENS.map(a => `<label class="rc-chk"><input type="checkbox" name="${name}" value="${esc(a)}" ${(arr || []).includes(a) ? "checked" : ""}> ${esc(a)}</label>`).join("");
    openSheet(`<h3>${i.id ? "רכיב" : "רכיב חדש"}</h3><form id="if" class="rc-form">
      <label>שם<input name="name" value="${esc(i.name)}" required></label>
      <label>איך מופיע במדבקה (אם שונה מהשם)<input name="label_text" value="${esc(i.label_text || "")}" placeholder="למשל: תערובת תבלינים (מלח, פפריקה)"></label>
      <label class="rc-chk"><input type="checkbox" name="no_nutrition" ${i.no_nutrition ? "checked" : ""}> בלי ערכים (מים, קרח)</label>
      <label class="rc-chk"><input type="checkbox" name="not_weight" ${i.in_weight === false ? "checked" : ""}> לא נספר במשקל המנה (מעיים, אריזה)</label>
      <label class="rc-chk"><input type="checkbox" name="off_label" ${i.on_label === false ? "checked" : ""}> לא מופיע ברשימת הרכיבים במדבקה</label>
      <label class="rc-chk"><input type="checkbox" name="gwm" ${i.ground_with_meat ? "checked" : ""}> נטחן עם הבשר (ברירת מחדל לכל מתכון)</label>
      <fieldset class="rc-fs"><legend>ערכים ל־100 גרם</legend><div class="rc-nutin">${RC.NUT.map(([k, nm, u]) => `<label>${nm} <span class="mut">(${u})</span><input name="n_${k}" class="num" inputmode="decimal" value="${n[k] ?? ""}"></label>`).join("")}</div></fieldset>
      <fieldset class="rc-fs"><legend>מכיל</legend><div class="rc-alg">${chk("alg", i.allergens)}</div></fieldset>
      <fieldset class="rc-fs"><legend>עלול להכיל</legend><div class="rc-alg">${chk("may", i.may_contain)}</div></fieldset>
      ${isOwner() || ROLE === "manager" ? `<label>מחיר ידני לק"ג (רק כשאין קליטה מתעודה)<input name="price" class="num" inputmode="decimal"></label>` : ""}
      <button class="btn primary mob-big">שמירה</button><p class="tag-err" id="ie"></p></form>`);
    $("#if").onsubmit = async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const nut = {};
      RC.NUT.forEach(([k]) => { const x = String(fd.get("n_" + k) || "").replace(",", ".").trim(); if (x !== "") nut[k] = +x; });
      const row = {tenant_id: STORE.tenant_id, name: String(fd.get("name")).trim(), label_text: String(fd.get("label_text") || "").trim() || null,
        no_nutrition: !!fd.get("no_nutrition"), in_weight: !fd.get("not_weight"), on_label: !fd.get("off_label"),
        ground_with_meat: !!fd.get("gwm"), nutrition: nut, allergens: fd.getAll("alg"), may_contain: fd.getAll("may")};
      try {
        let id = i.id;
        if (id) { const {error} = await sb.from("ingredients").update(row).eq("id", id); if (error) throw error; }
        else { const {data, error} = await sb.from("ingredients").insert(row).select("id").single(); if (error) throw error; id = data.id; }
        const price = String(fd.get("price") || "").replace(",", ".").trim();
        if (price) { const {error} = await sb.from("ingredient_prices").insert({tenant_id: STORE.tenant_id, ingredient_id: id, price_per_kg: +price}); if (error) throw error; }
        ING = null; closeSheet(); ingScreen();
      } catch (err) { $("#ie").textContent = err.message; }
    };
  }

  /* ---------- קטלוג התחנות של הלקוח (נתונים, לא קוד) ---------- */
  async function stationsScreen() {
    const {data, error} = await sb.from("stations").select("*").eq("tenant_id", STORE.tenant_id).order("default_pos");
    if (error) throw error;
    $("#v").innerHTML = `<div class="rc"><p><a class="link" href="#recipes">← מתכונים</a></p><h2>תחנות</h2>
      <p class="mut">התחנות של העסק. כל מתכון בוחר את התחנות שלו ואת הסדר שלהן.</p>
      <div class="list">${(data || []).map(s => `<div class="row"><span><b>${esc(s.name)}</b><br><span class="mut">${s.scan_input ? "סריקת חומר גלם · " : ""}${s.weigh_output ? "שקילת תוצר · " : ""}${s.uses_ingredients ? "שוקלים רכיבים" : ""}</span></span><span class="num mut">${esc(s.key)}</span></div>`).join("") || `<div class="empty">אין תחנות</div>`}</div>
      ${canEdit() ? `<form id="stf" class="rc-form"><h3>תחנה חדשה</h3><label>שם<input name="name" required></label><label>מזהה קצר (אותיות לועזיות)<input name="key" required pattern="[a-z0-9_]+" dir="ltr"></label>
        <label class="rc-chk"><input type="checkbox" name="scan_input"> סורקים בה חומר גלם</label><label class="rc-chk"><input type="checkbox" name="uses_ingredients"> שוקלים בה רכיבים (תבלינים)</label><label class="rc-chk"><input type="checkbox" name="weigh_output"> שוקלים בה את מה שיצא</label>
        <label class="rc-chk"><input type="checkbox" name="grinds"> טוחנים בה (מקבלת גם "נטחן עם הבשר")</label>
        <fieldset class="rc-fs"><legend>מדידה בתחנה (לא חובה)</legend>
          <label>מה מודדים<input name="rec_label" placeholder="למשל: טמפרטורה לפני טחינה"></label>
          <label>יחידה<input name="rec_unit" placeholder="°C"></label><label>מקסימום (מעליו – התראה)<input name="rec_max" inputmode="decimal"></label></fieldset>
        <button class="btn primary">הוספה</button><p class="tag-err" id="ste"></p></form>` : ""}</div>`;
    const f = $("#stf");
    if (f) f.onsubmit = async e => {
      e.preventDefault();
      const x = Object.fromEntries(new FormData(f));
      const records = x.rec_label ? [{key: "m1", label: x.rec_label, unit: x.rec_unit || "", ...(x.rec_max ? {max: +x.rec_max} : {})}] : [];
      const {error: er} = await sb.from("stations").insert({tenant_id: STORE.tenant_id, key: x.key, name: x.name, scan_input: !!x.scan_input,
        uses_ingredients: !!x.uses_ingredients, weigh_output: !!x.weigh_output, grinds: !!x.grinds, records, default_pos: (data || []).length + 1});
      if (er) { $("#ste").textContent = er.message; return; }
      stationsScreen();
    };
  }

  registerModule({key: "recipes", title: "מתכונים", roles: ["owner", "manager"],
    desc: "מתכון לכל מוצר עם גרסאות, ערכים תזונתיים ואלרגנים מחושבים לדף המוצר, ותמחור לפי המחיר האחרון.",
    view: async arg => {
      if (!arg) return list();
      if (arg === "new") return create();
      if (arg === "ing") return ingScreen();
      if (arg === "stations") return stationsScreen();
      return show(arg);
    }});
})();
