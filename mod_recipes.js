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
    const ex = {}; NUT.forEach(([k]) => { if (k !== "energy_kcal" && exact[k] != null) ex[k] = exact[k]; });
    return {per100, exact, label: labelValues(ex), missing, complete: missing.length === 0 && outKg > 0, inKg: round(t.inKg, 3), outKg: round(outKg, 3)};
  }

  /* ===== הכללים של תקנות הגנה על בריאות הציבור (מזון) (סימון תזונתי), התשע"ז-2017 – זהה ל-private.nut_label (0137) =====
     תקנה 4(א): חלבונים/פחמימות/סוכרים/שומנים (וסיבים) מתחת ל-0.5 גרם → 0; רווי עד 0.1 → "פחות מ-0.1"; טראנס עד 0.5 → "פחות מ-0.5";
     כולסטרול עד 2.5 מ"ג → 0; נתרן מתחת ל-5 מ"ג → 0. תקנה 10: אנרגיה = 4×חלבונים + 4×פחמימות + 9×שומנים, לקלוריה שלמה.
     הספים נבדקים על הערך לפני עיגול. מחזיר טקסט – כמו שמודפס ונשמר בדף המוצר. */
  const fmt = (v, d) => String(round(v, d));
  function labelValues(ex) {
    const o = {};
    NUT.forEach(([k, , , d]) => {
      if (k === "energy_kcal") return;
      const v = num(ex[k]); if (v == null) return;
      if (["fat_g", "protein_g", "carbs_g", "sugars_g", "fiber_g"].includes(k) && v < 0.5) o[k] = "0";
      else if (k === "cholesterol_mg" && v <= 2.5) o[k] = "0";
      else if (k === "sodium_mg" && v < 5) o[k] = "0";
      else if (k === "sat_fat_g" && v <= 0.1) o[k] = "פחות מ-0.1";
      else if (k === "trans_fat_g" && v <= 0.5) o[k] = "פחות מ-0.5";
      else o[k] = fmt(v, d);
    });
    const p = num(ex.protein_g), c = num(ex.carbs_g), f = num(ex.fat_g);
    if (p != null && c != null && f != null) o.energy_kcal = String(Math.round(4 * p + 4 * c + 9 * f));
    return o;
  }
  /* כפיות סוכר (תקנה 4(א)(7)(א)): מ-2 גרם סוכרים; 4 גרם = כפית; החלק: עד 0.125 – לא, עד 0.375 – ¼, עד 0.625 – ½, עד 0.875 – ¾, מעל – 1 */
  function sugarTsp(s) {
    s = num(s); if (s == null || s < 2) return null;
    const x = s / 4, w = Math.floor(x), fr = x - w;
    return w + (fr <= 0.125 ? 0 : fr <= 0.375 ? 0.25 : fr <= 0.625 ? 0.5 : fr <= 0.875 ? 0.75 : 1);
  }
  /* סמל אדום – מזון מוצק ל-100 גרם (תקנה 5): נתרן מעל 400 מ"ג, סוכרים מעל 10 גרם, שומן רווי מעל 4 גרם */
  function redLabel(ex) {
    const o = [];
    if (num(ex.sodium_mg) > 400) o.push("נתרן");
    if (num(ex.sugars_g) > 10) o.push("סוכרים");
    if (num(ex.sat_fat_g) > 4) o.push("שומן רווי");
    return o;
  }

  /* איך מוצג במסך המתכון: הערכים לפי התקנות (labelValues), ושומן עד 2 גרם → רווי/טראנס/כולסטרול "לא חובה" (תקנה 4(א)(2)). */
  function labelDisplay(per100, exact) {
    const x = exact || per100, L = labelValues(x), o = {};
    NUT.forEach(([k]) => { o[k] = L[k] == null ? (per100[k] == null ? null : per100[k]) : (isNaN(+L[k]) ? L[k] : +L[k]); });
    if (x.fat_g != null && x.fat_g <= 2) { o.sat_fat_g = "לא חובה"; o.trans_fat_g = "לא חובה"; o.cholesterol_mg = "לא חובה"; }
    o.sugar_tsp = sugarTsp(x.sugars_g);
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
      const L = nut.label || labelValues(nut.exact || nut.per100);
      NUT.forEach(([k, , , , sk]) => { if (L[k] != null) o.nutrition[sk] = L[k]; });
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

  return {NUT, ALLERGENS, REQUIRED, lineKg, totals, nutrition, labelValues, sugarTsp, redLabel, labelDisplay, labelInfo, toCloud, cost, diffCloud, scale, round};
})();

if (typeof module !== "undefined" && module.exports) module.exports = RC;


/* =============================== המסכים =============================== */
/* מסך המתכונים – העתק של מסך "מתכונים" באפליקציה של פר בקר (rcScreen + כל העטיפות), באותו סדר ובאותן הודעות:
   חיפוש + "פתיחה" + "+ מתכון חדש" → פס כותרת (גרסה, וריאציות, גרסאות קודמות) → פרטים → רכיבי המתכון → אריזה למגש →
   ערכת אריזה → סיכום → ערכים תזונתיים ל-100 גרם → הוראות ייצור → שמירה / שכפול / ביטול / מחיקה.
   השרת: recipe_meta / recipe_load / recipe_save / recipe_delete / recipe_history / ingredient_new / pack_new / kit_new /
   recipe_variant_save / recipe_variant_delete (0136). עלויות – לבעלים בלבד (השרת לא שולח אותן לאחרים).
   0137: "שלב שילוב בייצור" לשורה, תחנות במתכון (route), הוראות הכנה (prep), עיצוב/משטחת, מכונת אריזה, kit_save,
   ערכים לפי התקנות, תיבות חיפוש שנפתחות כלפי מטה, טבלאות שנכנסות ב-375. */
if (typeof registerModule === "function") (function () {
  const KIND = {meat: "בשר", spice: "תבלינים", vegetable: "ירק", liquid: "נוזל", casing: "מעיים", packaging: "חומרי אריזה", other: "אחר"};
  const S = {m: null, ing: {}, pk: {}, kits: {}, cur: null, dirty: false, own: false};
  const LEAVE = "יש שינויים במתכון שלא נשמרו. לצאת בלי לשמור?";
  const rpc = async (fn, args) => { const {data, error} = await sb.rpc(fn, args); if (error) throw new Error(error.message); return data; };
  const pmN = v => { const x = parseFloat(String(v == null ? "" : v).replace(",", ".")); return isNaN(x) ? null : x; };
  const fN = (v, d) => v == null || v === "" || isNaN(v) ? "" : (+v).toLocaleString("he-IL", {maximumFractionDigits: d == null ? 3 : d});
  const money = v => "₪" + (+v || 0).toLocaleString("he-IL", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const ingLbl = x => x ? x.name + (x.code ? " #" + x.code : "") : "";
  const noW = x => !!x && x.in_weight === false;                                  // מעיים / חומרי אריזה / אחר – לא במשקל
  const isBulk = c => String(c.name || "").includes("תפז");
  const leaveOk = () => !S.dirty || confirm(LEAVE);
  let ING = null;                                                                  // למסך הרכיבים הישן (#recipes:ing)
  const isOwner = () => ROLE === "owner";
  const canEdit = () => ROLE === "owner" || ROLE === "manager";
  async function ingredients(force) {
    if (ING && !force) return ING;
    const {data, error} = await sb.from("ingredients").select("*").eq("tenant_id", STORE.tenant_id).order("name");
    if (error) throw error;
    return (ING = data || []);
  }

  /* ---------- נתונים ---------- */
  async function loadMeta() {
    const m = await rpc("recipe_meta", {p_tenant: STORE.tenant_id});
    m.products.sort((a, b) => a.name.localeCompare(b.name, "he"));
    S.m = m; S.own = !!m.owner; S.ing = {}; S.pk = {}; S.kits = {};
    m.ingredients.forEach(x => { S.ing[x.id] = x; });
    m.packs.forEach(x => { S.pk[x.id] = x; });
    m.kits.forEach(k => { S.kits[k.name] = k; });
    await Promise.all([needL1145(), loadStyle()]);
  }

  /* ---------- נוסח הרכיבים במדבקה לפי ת״י 1145 (אפי 16/12, 0390) ----------
     הנוסח מחושב כאן מאותו קוד שהכלים בחנות מריצים (label_1145.js), עם הגדרת הסימון של העסק (label_styles).
     מתכון חדש של מוצר – הבעלים מאשר את הנוסח לפני השמירה; רק נוסח מאושר נכתב לרכיבים בכרטיס (recipe_label_approve). */
  let L1145P = null;
  function needL1145() {
    if (window.Label1145) return Promise.resolve(window.Label1145);
    return L1145P || (L1145P = new Promise(res => {
      const s = document.createElement("script");
      s.src = "label_1145.js?v=" + encodeURIComponent(window.SA_VERSION || "1");
      s.onload = () => res(window.Label1145 || null); s.onerror = () => res(null);
      document.body.appendChild(s);
    }));
  }
  async function loadStyle() {
    if (S.style !== undefined) return;
    try {
      const {data, error} = await sb.from("label_styles").select("style").eq("tenant_id", STORE.tenant_id).maybeSingle();
      S.style = error ? null : (data ? data.style : null); S.styleIn = !error && !!data;
    } catch (_) { S.style = null; S.styleIn = false; }
  }
  async function loadLbl(c) {
    c.lbl = {approved: null, card: null, cardName: ""};
    if (c.family_id) {
      try { const {data} = await sb.from("recipe_label_texts").select("text,auto_text,approved_by_name,approved_at").eq("family_id", c.family_id).maybeSingle(); c.lbl.approved = data || null; } catch (_) { /* לפני 0390 */ }
    }
    if (c.plu) {
      try {
        let q = sb.from("product_copy").select("cloud,store,pos").eq("plu", c.plu).eq("removed", false);
        if (STORE.id) q = q.eq("store_id", STORE.id);
        const {data} = await q.limit(1); const p = (data || [])[0];
        if (p) { c.lbl.card = (p.cloud || {}).ingredients || (p.store || {}).ingredients || null; c.lbl.cardName = (p.store || {}).name || (p.pos || {}).name_short || ""; }
      } catch (_) { /* אין כרטיס */ }
    }
  }
  function lblCalc(c) {
    if (!window.Label1145) return null;
    const lines = c.lines.filter(l => S.ing[l.id] && pmN(l.q) > 0).map(l => { const x = S.ing[l.id];
      return {name: x.name, kind: x.kind, qty_kg: pmN(l.q), in_weight: x.in_weight !== false, on_label: x.on_label !== false,
        label_text: x.label_text, allergens: x.allergens || []}; });
    const input = {plu: c.plu, name: c.name, product_name: (c.lbl || {}).cardName || "", lines};
    const r = window.Label1145.fromRecipe(input, S.style || null);
    if (r) r.input = input;
    return r;
  }
  const dmy = t => { const d = new Date(t); return isNaN(d) ? "" : String(d.getDate()).padStart(2, "0") + "/" + String(d.getMonth() + 1).padStart(2, "0"); };
  function lblBox(c) {
    const head = `<div class="rc2-card rc2-l45" id="rclbl"><div class="rc2-sec rc2-sec-in"><span>נוסח הרכיבים במדבקה</span></div>`;
    if (!window.Label1145) return head + `<p class="mut">החישוב לא נטען – אפשר לרענן את הדף.</p></div>`;
    const r = lblCalc(c);
    if (!r) return "";
    const L = c.lbl || {}, ap = L.approved;
    if (c.lblAuto !== r.text) { c.lblAuto = r.text; c.lblText = r.text; c.lblOk = false; }      // המתכון השתנה → לאשר מחדש
    const same = (a, b) => window.Label1145.same(a, b);
    const st = [];
    if (ap) st.push(same(ap.text, r.text) ? `<div class="rc2-l45-ok">✓ אושר${ap.approved_at ? " ב-<span class=\"num\">" + dmy(ap.approved_at) + "</span>" : ""}${ap.approved_by_name ? " – " + esc(ap.approved_by_name) : ""}</div>`
      : `<div class="rc2-warn">המתכון השתנה מאז האישור. הנוסח שאושר: ${esc(ap.text)}</div>`);
    if (L.card && !same(L.card, r.text) && !(ap && same(L.card, ap.text))) st.push(`<div class="mut">בכרטיס היום: ${esc(L.card)}</div>`);
    const settled = ap && same(ap.text, r.text) && same(ap.text, c.lblText);
    // אזהרות לפני האישור (אלרגן שלא כתוב, תערובת בלי אלרגנים, מילוי בשם בלי רכיב) – על הנוסח שיאושר
    const warns = window.Label1145.warnings(r.input, S.style || null, settled ? ap.text : c.lblText);
    if (warns.length) st.push(`<div class="rc2-warn rc2-l45-w"><b>לבדוק לפני האישור:</b><ul>${warns.map(w => `<li>${esc(w)}</li>`).join("")}</ul></div>`);
    let act = "";
    if (S.own && !settled) {
      act = `<label class="rc2-l45-ed">אפשר לתקן לפני האישור<textarea id="rclbltxt" rows="3">${esc(c.lblText)}</textarea></label>
        <label class="rc2-chk rc2-l45-chk"><input type="checkbox" id="rclblok"${c.lblOk ? " checked" : ""}> ${c.isNew ? "אישרתי את נוסח הרכיבים (חובה לפני שמירה)" : "לעדכן בכרטיס את הנוסח הזה בשמירה"}</label>`;
    } else if (!S.own && !settled) {
      act = `<p class="mut rc2-hint">${c.isNew ? "הבעלים יאשר את נוסח הרכיבים – עד אז הוא לא נכתב לכרטיס." : "שינוי בנוסח – רק באישור הבעלים."}</p>`;
    }
    // 18/12 (אפי): "מכיל" לא בתוך הרכיבים – שורה נפרדת מתחת, רק להצגה (נכתבת לשדה האלרגנים, לא לנוסח)
    const alLine = r.allergens_line ? `<div class="rc2-l45-al">${esc(r.allergens_line)}</div>` : "";
    return head + `<div class="rc2-l45-txt">${esc(settled ? ap.text : r.text)}</div>${alLine}${st.join("")}${act}
      <details class="rc2-rules"><summary>איך חושב</summary><ul>
        <li>ת״י 1145: לפי סדר המשקל במתכון; אחוז לרכיב שמופיע בשם המוצר; "תבלינים" – לתבלינים יבשים בלבד.</li>
        <li>${S.styleIn ? "הגדרות הסימון של העסק גוברות על ברירת המחדל של התקן." : "הגדרות הסימון של העסק עוד לא בענן – כל רכיב בשמו, לפי התקן."}</li>
        ${r.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul></details></div>`;
  }
  function fromLoad(r) {
    return {isNew: false, family_id: r.family_id, recipe_id: r.recipe_id, name: r.name, plu: r.plu, also: (r.also_plu || []).map(Number), ver: r.version,
      unit_g: r.unit_g == null ? "" : +r.unit_g, units: r.units == null ? "" : +r.units, notes: r.notes || "", ins: r.instructions || "",
      kit: r.kit_name || "", variants: r.variants || [],
      lines: (r.lines || []).map(l => ({id: l.ingredient_id || "", q: +l.qty_kg, stage: l.stage || stOf(l.station_key),
        bag: !!l.own_bag, at: l.mix_at_s == null ? "" : +l.mix_at_s})),
      pack: (r.pack || []).map(p => ({id: p.item_id, q: +p.qty})),
      route: r.route || null, shaping: r.shaping || "", fp: (r.former_params || []).map(x => ({k: x.k || "", v: x.v == null ? "" : String(x.v), g: x.g || "former"})),
      fnote: r.former_note || "", diam: r.diameter_mm == null ? "" : +r.diameter_mm, tol: r.tolerance_g == null ? "" : +r.tolerance_g,
      mm: r.mix_machine || "", ms: r.mix_seconds == null ? "" : +r.mix_seconds,
      pm: r.pack_machine || "", pp: r.pack_program || "", ppar: Object.assign({}, r.pack_params || {}), prep: r.prep || null};
  }
  function blank() {
    return {isNew: true, name: "", ver: 1, unit_g: "", units: "", notes: "", ins: "", kit: "", lines: [{id: "", q: "", stage: ""}], pack: [], variants: [],
      route: null, shaping: "", fp: [], fnote: "", diam: "", tol: "", mm: "", ms: "", pm: "", pp: "", ppar: {}, prep: null};
  }
  /* שלב שילוב בייצור – בחירה אחת לכל רכיב */
  const STAGES = [["grind", "טחינה"], ["cut", "חיתוך בשווארמה"], ["mix", "עירבול"], ["form", "עיצוב"]];
  const stOf = k => ({grind: "grind", cut: "cut", mix: "mix", spices: "mix", form: "form"})[k] || "";
  const stDefault = x => !x ? "" : ["packaging", "other"].includes(x.kind) ? "" : x.kind === "casing" ? "form"
    : (x.kind === "meat" || x.ground_with_meat) ? "grind" : "mix";
  const noStage = x => !!x && ["packaging", "other"].includes(x.kind);
  /* זמן בדק':שנ' – "3:45" או מספר שניות */
  const mmss = s => s === "" || s == null || isNaN(+s) ? "" : Math.floor(+s / 60) + ":" + String(Math.round(+s) % 60).padStart(2, "0");
  const secOf = v => { v = String(v == null ? "" : v).trim(); if (!v) return "";
    const m = v.match(/^(\d+)\s*[:.']\s*(\d{1,2})$/); if (m) return +m[1] * 60 + +m[2];
    return /^\d+$/.test(v) ? +v : NaN; };
  /* מכונת המוצר (מהאפליקציה הישנה: "מכונה") – מוצגת בעיצוב; הערבול תמיד במערבל */
  const MACHINES = ["מכונת המבורגר קטנה", "מכונת נקניקיות", "מכונת קבב", "משטחת"];
  /* שורות שנכנסות בעירבול (לסדר ההוספה) */
  const mixLines = c => c.lines.filter(l => l.id && S.ing[l.id] && !noStage(S.ing[l.id]) && (l.stage || stDefault(S.ing[l.id])) === "mix");
  /* התחנות במתכון (קובע אילו מסכים נפתחים בייצור) – כמו private.rc_route_auto */
  const ROUTE = [["spices", "תחנת תבלינים"], ["grind", "שקילת חומרי גלם וחיתוך/טחינה"], ["mix", "עירבול"], ["form", "עיצוב ואריזה"]];
  function routeAuto(c) {
    const L = c.lines.filter(l => S.ing[l.id]), sp = L.some(l => S.ing[l.id].kind === "spice");
    return ROUTE.map(r => r[0]).filter(k => k === "form" || (k === "spices" && sp)
      || (k === "grind" && L.some(l => S.ing[l.id].kind !== "spice" && ["grind", "cut"].includes(l.stage)))
      || (k === "mix" && (sp || L.some(l => l.stage === "mix"))));
  }
  const routeOf = c => c.route && c.route.length ? c.route : routeAuto(c);
  const SHAPING = [["", "—"], ["former", "מעצבת"], ["former_flat", "מעצבת + משטחת"], ["manual", "עיצוב ידני"], ["none", "בלי עיצוב"]];
  const FPG = [["former", "מעצבת"], ["flat", "משטחת"], ["manual", "עיצוב ידני"]];
  const PACK_MACHINES = ["מכונת אריזה", "מכונת סקין", "מכונת ואקום", "אריזה ידנית"];
  /* פרמטרי מכונת הסקין – כמו בלשונית "פריסה ואריזה" באפליקציה */
  const SKIN = ["Pack type", "Preheating (שנ')", "Heating the upper web (שנ')", "Vacuum – die top (mbar)", "Vacuum – die bottom (mbar)",
    "Vacuum time (שנ')", "Sealing time (שנ')", "Ventilating until differential pressure (mbar)"];

  /* ---------- תיבת חיפוש שנפתחת כלפי מטה (עד שיהיה הרכיב המשותף ui_search.js) ---------- */
  let DD = null;
  const norm = s => String(s || "").toLowerCase().replace(/[״"'׳]/g, "").replace(/\s+/g, " ").trim();
  function dropdown(inp, items, pick) {
    // הרכיב המשותף של האפליקציה (ui_search.js) – בתיבה רחבה. בתא צר בטבלה הרשימה שלו ברוחב התא (לא קריא) → הרכיב המקומי, שנפתח רחב
    if (window.UISearch && typeof window.UISearch.combo === "function" && inp.getBoundingClientRect().width >= 240) {
      inp.addEventListener("focus", () => {
        const r = inp.getBoundingClientRect();
        if (r.top > window.innerHeight * 0.45) window.scrollBy({top: r.top - 90});
      });
      window.UISearch.combo(inp, {source: () => items(), onPick: x => pick(x), max: 60});
      return;
    }
    if (!DD) {
      DD = document.createElement("div"); DD.className = "rc2-dd"; DD.setAttribute("role", "listbox"); DD.hidden = true;
      document.body.appendChild(DD);
      window.addEventListener("resize", () => { DD.hidden = true; });
    }
    let shown = [], at = -1;
    const place = () => {
      const r = inp.getBoundingClientRect(), vw = document.documentElement.clientWidth;
      const w = Math.min(Math.max(r.width, 260), vw - 32);
      DD.style.width = w + "px"; DD.style.top = (r.bottom + 2) + "px";
      DD.style.left = Math.max(16, Math.min(r.right - w, vw - 16 - w)) + "px";
      DD.style.maxHeight = Math.max(160, window.innerHeight - r.bottom - 12) + "px";
    };
    const draw = () => {
      const t = norm(inp.value), all = items();
      shown = (t ? all.filter(x => norm(x.label + " " + (x.sub || "")).includes(t)) : all).slice(0, 60);
      at = shown.length ? 0 : -1;
      DD.innerHTML = shown.length ? shown.map((x, i) => `<div class="rc2-ddi${i === at ? " on" : ""}" role="option" data-i="${i}">${esc(x.label)}${x.sub ? `<small>${esc(x.sub)}</small>` : ""}</div>`).join("")
        : `<div class="rc2-ddn">לא נמצא</div>`;
      place(); DD.hidden = false; DD._owner = inp;
    };
    const choose = i => { const x = shown[i]; if (!x) return; DD.hidden = true; pick(x); };
    inp.setAttribute("autocomplete", "off");
    inp.addEventListener("focus", () => {
      const r = inp.getBoundingClientRect();
      if (r.top > window.innerHeight * 0.45) window.scrollBy({top: r.top - 90});
      inp.select(); draw();
    });
    inp.addEventListener("input", draw);
    inp.addEventListener("keydown", e => {
      if (DD.hidden) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); at = Math.max(0, Math.min(shown.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)));
        DD.querySelectorAll(".rc2-ddi").forEach((n, i) => n.classList.toggle("on", i === at));
      } else if (e.key === "Enter") { e.preventDefault(); choose(at); }
      else if (e.key === "Escape") DD.hidden = true;
    });
    inp.addEventListener("blur", () => setTimeout(() => { if (DD._owner === inp) { DD.hidden = true; if (inp.dataset.back != null) inp.value = inp.dataset.back; } }, 180));
    DD.onpointerdown = e => { const n = e.target.closest(".rc2-ddi"); if (n && DD._owner) { e.preventDefault(); DD._pick(+n.dataset.i); } };
    inp.addEventListener("focus", () => { DD._pick = choose; });
  }
  const ingItems = () => S.m.ingredients.map(x => ({id: x.id, label: x.name, sub: (KIND[x.kind] || "") + (x.code ? " · #" + x.code : "")}));
  const pkItems = () => S.m.packs.map(x => ({id: x.id, label: x.name, sub: x.code ? "#" + x.code : ""}));
  const prodItems = () => S.m.products.map(p => ({id: p.family_id, label: p.name, sub: p.plu ? String(p.plu) : ""}));
  async function openFam(fid, name) {
    const b = $("#rcbody");
    if (b) b.innerHTML = `<div class="empty">פותח את ${esc(name || "")}…</div>`;
    try { S.cur = fromLoad(await rpc("recipe_load", {p_family: fid})); S.dirty = false; await loadLbl(S.cur); }
    catch (e) { toast(e.message); }
    render();
  }

  /* עלות אריזה למגש (rcPackTray): כמות ≤ 1.5 → כמות × מחיר; יותר – לא נכלל. מוצר תפזורת – 0 */
  function packTray(c, l) {
    const p = S.pk[l.id]; if (!p || isBulk(c)) return 0;
    const q = pmN(l.q) || 0;
    return q > 1.5 ? 0 : q * (+p.cost || 0);
  }

  /* ---------- המסך ---------- */
  function render() {
    const v = $("#rc2"); if (!v) return;
    const c = S.cur, own = S.own;
    // סעיף 3 (18/12): הגיעו מכרטיס המוצר – קישור חזרה לכרטיס (גם בלי לשמור)
    let h = S.ret ? `<div class="rc2-card rc2-back"><a class="link" href="${esc(S.ret)}" id="rcback">← חזרה לכרטיס המוצר <span class="num">${esc(S.retPlu)}</span></a>
        <span class="mut">אחרי שמירת המתכון חוזרים לכרטיס לבד</span></div>` : "";
    h += `<div class="rc2-card rc2-search">
        <input id="rcsearch" type="search" placeholder="חיפוש מוצר…" aria-label="חיפוש מוצר" value="${c && !c.isNew ? esc(c.name) : ""}">
        <button class="btn ghost" id="rcnew">+ מתכון חדש</button>
        ${canEdit() ? `<button class="btn ghost" id="rcing">רכיבים וערכים תזונתיים</button>` : ""}</div><div id="rcbody">`;
    if (!c) { v.innerHTML = h + `<div class="empty">בחר מוצר או צור מתכון חדש</div></div>`; bindTop(); return; }

    // חישובים – כמו rcRender
    let w = 0, cost = 0, drafts = 0;
    c.lines.forEach(l => { const x = S.ing[l.id]; if (!x) return; const q = pmN(l.q) || 0; cost += q * (+x.cost || 0); if (!noW(x)) w += q; if (x.status === "setup") drafts++; });
    let pk = 0, pkFlag = false;
    c.pack.forEach(l => { pk += packTray(c, l); const p = S.pk[l.id]; if (p && !isBulk(c) && (pmN(l.q) || 0) > 1.5) pkFlag = true; if (p && p.in_setup) drafts++; });
    const perKg = w ? cost / w : 0, uw = pmN(c.unit_g), un = pmN(c.units), net = uw && un ? uw * un / 1000 : 0, tray = perKg * net + pk;
    const kit = c.kit && S.kits[c.kit], kitW = kit && kit.weight_g != null ? +kit.weight_g : null, kitT = kit && kit.tare_g != null ? +kit.tare_g : 0;

    h += `<div class="rc2-sec"><span class="rc2-title">${c.isNew ? (c.from ? "שכפול מ" + esc(c.from) : "מתכון חדש") : esc(c.name)}</span>
        <span class="rc2-chip num">גרסה ${esc(c.isNew ? 1 : c.ver)}</span>
        ${c.isNew ? "" : `<span class="rc2-sp"></span><button class="rc2-b" id="vrbtn">וריאציות${c.variants.length ? ` (${c.variants.length})` : ""}</button><button class="rc2-b" id="rhbtn">גרסאות קודמות</button>`}</div>`;
    if (S.dirty) h += `<div class="rc2-dirty">יש שינויים שלא נשמרו</div>`;

    // פרטים
    h += `<div class="rc2-card rc2-f">
        <label class="full">שם המוצר<input id="rcname" value="${esc(c.name)}"${c.isNew ? "" : " readonly"}></label>
        ${c.isNew ? "" : `<div class="full rc2-plus"><span class="mut">קוד מוצר</span> <span class="rc2-chip num">${esc(c.plu || "—")}</span>
          ${(c.also || []).map(p => `<span class="rc2-chip num">${esc(p)} <button class="rc2-x" data-unplu="${esc(p)}" aria-label="הסרת הקוד">×</button></span>`).join("")}
          <input class="num" id="rcaplu" inputmode="numeric" placeholder="קוד נוסף"><button class="rc2-b" id="rcaplub">הוספה</button>
          <span class="mut rc2-hint">קוד נוסף = מוצר אחר שמשתמש באותו מתכון (סריקה, תיבול, ייצור)</span></div>`}
        <label>משקל יחידה (גרם)<input class="num" inputmode="decimal" data-rf="unit_g" value="${esc(c.unit_g)}"></label>
        <label>יחידות במגש<input class="num" inputmode="decimal" data-rf="units" value="${esc(c.units)}"></label>
        <label class="full">הערות (פנימי – לא מוצג לעובדים)<textarea data-rf="notes" rows="2">${esc(c.notes)}</textarea></label></div>`;

    // רכיבי המתכון – עמודות צרות, שם הרכיב נשבר לשורות
    h += `<div class="rc2-sec"><span>רכיבי המתכון</span></div><div class="rc2-wrap"><table class="rc2-t rc2-tl${own ? " own" : ""}">
      <colgroup><col><col class="c-q"><col class="c-st">${own ? `<col class="c-c">` : ""}<col class="c-x"></colgroup>
      <thead><tr><th>רכיב</th><th>ק"ג</th><th>שלב שילוב בייצור</th>${own ? `<th>עלות</th>` : ""}<th></th></tr></thead><tbody>
      ${c.lines.map((l, i) => {
        const x = S.ing[l.id], q = pmN(l.q);
        const pct = x && q > 0 && w ? (noW(x) ? "לא במשקל" : fN(q / w * 100, q / w < 0.001 ? 3 : q / w < 0.01 ? 2 : 1) + "%") : "";
        const st = noStage(x) ? `<span class="mut">—</span>` : `<select class="rc2-st" data-ls="${i}" aria-label="שלב שילוב בייצור">${l.id ? "" : `<option value=""></option>`}
            ${STAGES.map(([k, n]) => `<option value="${k}"${(l.stage || stDefault(x)) === k ? " selected" : ""}>${n}</option>`).join("")}</select>
            ${x && x.kind === "spice" ? `<div class="rc2-pct">בשקית התבלינים</div>` : ""}`;
        return `<tr><td><div class="rc2-pick" data-li="${i}" tabindex="0" role="button">${x ? esc(x.name) : `<span class="mut">בחר רכיב…</span>`}</div>
            <div class="rc2-pct">${x ? esc(KIND[x.kind] || x.kind) : ""}${x && x.status === "setup" ? ` <span class="rc2-draft">בהקמה</span>` : ""}</div></td>
          <td><input class="rc2-n num" inputmode="decimal" data-lq="${i}" value="${esc(l.q == null || l.q === "" ? "" : +(+l.q).toFixed(4))}" aria-label="כמות בק״ג">${pct ? `<div class="rc2-pct">${pct}</div>` : ""}</td>
          <td>${x ? st : ""}</td>
          ${own ? `<td class="num">${x && x.cost != null && q ? `<b>${fN(q * x.cost, 2)}</b><div class="rc2-pct">${fN(x.cost, 2)} לק"ג</div>` : ""}</td>` : ""}
          <td><button class="rc2-x" data-ld="${i}" aria-label="מחיקת שורה">✕</button></td></tr>`;
      }).join("")}</tbody></table></div>
      <div class="rc2-bar"><button class="btn ghost" id="rcaddl">+ רכיב</button><button class="btn ghost" id="rcnewing">+ רכיב חדש (הקמה)</button></div>`;

    // אריזה למגש
    h += `<div class="rc2-sec"><span>אריזה למגש</span></div><div class="rc2-wrap"><table class="rc2-t rc2-tp">
      <colgroup><col><col class="c-q">${own ? `<col class="c-c">` : ""}<col class="c-x"></colgroup>
      <thead><tr><th>פריט</th><th>כמות</th>${own ? `<th>עלות</th>` : ""}<th></th></tr></thead><tbody>
      ${c.pack.map((l, i) => {
        const x = S.pk[l.id], big = x && !isBulk(c) && (pmN(l.q) || 0) > 1.5;
        return `<tr><td><div class="rc2-pick" data-pi="${i}" tabindex="0" role="button">${x ? esc(x.name) : `<span class="mut">בחר פריט…</span>`}</div>${x && x.in_setup ? `<div><span class="rc2-draft">בהקמה</span></div>` : ""}</td>
          <td><input class="rc2-n num" inputmode="decimal" data-pq="${i}" value="${esc(l.q == null || l.q === "" ? "" : +(+l.q).toFixed(4))}" aria-label="כמות למגש"></td>
          ${own ? `<td class="num">${x ? `<b>${fN(packTray(c, l), 2)}</b>${x.cost != null ? `<div class="rc2-pct">${fN(x.cost, 3)} ליח'</div>` : `<div class="rc2-bad">אין מחיר</div>`}` : ""}${big ? `<div class="rc2-bad">כמות גדולה – לא נכלל</div>` : ""}</td>` : ""}
          <td><button class="rc2-x" data-pd="${i}" aria-label="מחיקת שורה">✕</button></td></tr>`;
      }).join("")}</tbody></table></div>
      ${isBulk(c) ? `<p class="rc2-note">מוצר תפזורת – לא נארז במגש, ולכן עלות האריזה לא נספרת (גם בגיליון).</p>` : ""}
      <div class="rc2-bar"><button class="btn ghost" id="rcaddp">+ פריט אריזה</button>
        <select id="rckit" aria-label="הוספת ערכת אריזה"><option value="">הוספת ערכת אריזה…</option>${Object.keys(S.kits).map(k => `<option>${esc(k)}</option>`).join("")}</select></div>
      <div class="rc2-bar"><button class="btn ghost" id="rcnewpk">+ פריט אריזה חדש (הקמה)</button><button class="btn ghost" id="rcnewkit">+ ערכת אריזה חדשה</button></div>
      <div class="rc2-card rc2-kit"><b>ערכת האריזה של המוצר:</b>
        <select id="rcnkitsel"><option value="">ללא</option>${Object.keys(S.kits).map(k => `<option${k === c.kit ? " selected" : ""}>${esc(k)}</option>`).join("")}</select>
        ${kit ? `<button class="rc2-b" id="rckitedit">עריכת הערכה</button>` : ""}
        ${kit ? kitBox(kit, own) : `<span class="mut rc2-kitinfo">${c.kit ? "הערכה לא נמצאה" : "בחר ערכה כדי לחשב משקל סופי למגש"}</span>`}</div>`;

    // סיכום (עלויות – לבעלים בלבד)
    h += `<div class="rc2-card rc2-sum">
        <div>משקל מתכון<b class="num">${fN(w)} ק"ג</b></div>
        ${own ? `<div>עלות מתכון<b class="num">${money(cost)}</b></div><div>עלות חומרי גלם לק"ג<b class="num">${money(perKg)}</b></div>` : ""}
        <div>נטו למגש<b class="num">${net ? fN(net) + ' ק"ג' : "–"}</b></div>
        ${own ? `<div>אריזה למגש<b class="num">${money(pk)}</b></div><div>עלות למגש<b class="num">${net ? money(tray) : "–"}</b></div>` : ""}
        ${net && kit && kitW != null ? `<div>משקל סופי למגש<b class="num">${fN(net + (kitW - kitT) / 1000)} ק"ג</b></div>` : ""}</div>
      ${own && pkFlag ? `<div class="rc2-dirty">יש פריט אריזה עם כמות גדולה ממגש אחד – כדאי לרשום כמה מגשים מכסה יחידת רכישה</div>` : ""}
      ${own && drafts ? `<div class="rc2-dirty">יש ${drafts} פריטים בהקמה – העלות לא סופית עד סגירת הפריטים</div>` : ""}`;

    // ערכים תזונתיים ל-100 גרם
    h += nutBox(c);

    // נוסח הרכיבים במדבקה (ת״י 1145) – הבעלים מאשר
    h += lblBox(c);

    // הוראות ייצור
    h += prodBox(c);

    // כפתורים
    h += `<div class="rc2-bar"><button class="btn amber" id="rcsave">שמירה</button>${c.isNew ? "" : `<button class="btn ghost" id="rcdup">שכפול כבסיס למתכון חדש</button>`}</div>
      <p class="mut rc2-hint">בשמירה הערכים התזונתיים והאלרגנים מתעדכנים לבד בדף המוצר, ונוסח הרכיבים – רק אחרי שהבעלים אישר אותו. למשקל ולמכונה הם יורדים רק אחרי אישור הבעלים.</p>
      ${!c.isNew && own ? `<div class="rc2-bar"><button class="btn ghost" id="rcapply">מה יש היום בדף המוצר</button></div>` : ""}
      <div class="rc2-bar">${c.isNew ? `<button class="btn ghost" id="rccancel">ביטול</button>` : `<button class="btn ghost rc2-del" id="rcdel">מחיקת המתכון</button>`}</div></div>`;
    v.innerHTML = h;
    bindTop();
    bindRecipe(c);
  }

  /* ערכת אריזה: ממה היא מורכבת, כמה לכל מגש, מחיר, ומשקל */
  function kitBox(k, own) {
    let tot = 0;
    const rows = (k.items || []).map(it => {
      const p = S.pk[it.item_id], q = +it.qty, cst = p && p.cost != null ? q * p.cost : null;
      if (cst != null) tot += cst;
      return `<tr><td>${esc(p ? p.name : "פריט שהוסר")}</td><td class="num">${fN(q, 4)}</td>${own ? `<td class="num">${cst == null ? "—" : fN(cst, 2)}</td>` : ""}</tr>`;
    }).join("");
    const kw = k.weight_g != null ? +k.weight_g : null, kt = k.tare_g != null ? +k.tare_g : 0;
    return `<table class="rc2-kt"><thead><tr><th>פריט בערכה</th><th>למגש</th>${own ? `<th>עלות</th>` : ""}</tr></thead><tbody>${rows}</tbody>
      ${own ? `<tfoot><tr><td>סה"כ למגש</td><td></td><td class="num"><b>${fN(tot, 2)}</b></td></tr></tfoot>` : ""}</table>
      <span class="mut rc2-kitinfo">${kw != null ? `משקל הערכה <span class="num">${fN(kw, 0)}</span> גרם · מנוכה בשקילה <span class="num">${fN(kt, 0)}</span> גרם · נכנס למשקל המגש <span class="num">${fN(kw - kt, 0)}</span> גרם`
        : "לערכה הזו עוד אין משקל – \"עריכת הערכה\" כדי להוסיף"}</span>`;
  }

  /* רכיב עם ערכים אבל בלי ערך מסוים (למשל שומן לייה בלי נתרן) – בחישוב נספר 0. מציגים לפני האישור (מנהל הכרטיס 16/12) */
  const PART_KEYS = [["energy_kcal", "אנרגיה"], ["fat_g", "שומנים"], ["sat_fat_g", "רוויות"], ["trans_fat_g", "טראנס"], ["cholesterol_mg", "כולסטרול"],
    ["sodium_mg", "נתרן"], ["carbs_g", "פחמימות"], ["sugars_g", "סוכרים"], ["protein_g", "חלבונים"]];
  function partNote(inW) {
    const has = (o, k) => o && o[k] != null && o[k] !== "" && !isNaN(+o[k]);
    const out = PART_KEYS.map(([k, he]) => {
      const who = [...new Set(inW.filter(x => x.nutrition && Object.keys(x.nutrition).length && !has(x.nutrition, k)).map(x => x.name))];
      return who.length ? `${he}: ${who.map(esc).join(", ")}` : "";
    }).filter(Boolean);
    return out.length ? `<div class="rc2-warn rc2-part">ערך חסר ברכיב – בחישוב נספר כ־0 (להשלים במסך הרכיבים): ${out.join(" · ")}</div>` : "";
  }
  /* ערכים תזונתיים ל-100 גרם – לפי תקנות הסימון התזונתי (עיגול, כפיות סוכר, סמל אדום) */
  function nutBox(c) {
    const lines = c.lines.filter(l => S.ing[l.id] && pmN(l.q) > 0).map(l => ({ingredient_id: l.id, qty_kg: pmN(l.q)}));
    const w = lines.reduce((a, l) => a + (noW(S.ing[l.ingredient_id]) ? 0 : l.qty_kg), 0);
    if (!w) return "";
    const n = RC.nutrition({base_kg: 10, yield_pct: 100}, lines, S.m.ingredients);
    const d = RC.labelDisplay(n.per100, n.exact);
    const alg = {};
    lines.forEach(l => { const x = S.ing[l.ingredient_id]; if (noW(x)) return;
      (x.allergens || []).forEach(a => { a = String(a).trim(); if (a && !/^(אין|ללא|-)$/.test(a)) alg[a] = 1; }); });
    // פטור מסמל אדום (תקנה 6(א)): רכיב אחד, או רכיב אחד ותבלין אחד
    const inW = lines.map(l => S.ing[l.ingredient_id]).filter(x => !noW(x) && !x.no_nutrition);
    const exempt = inW.filter(x => x.kind !== "spice").length <= 1 && inW.filter(x => x.kind === "spice").length <= 1;
    const red = exempt ? [] : RC.redLabel(n.exact);
    const rows = [["אנרגיה (קלוריות)", d.energy_kcal], ["שומנים (גרם)", d.fat_g], ["מתוכם רוויות (גרם)", d.sat_fat_g, 1],
      ["מתוכם טראנס (גרם)", d.trans_fat_g, 1], ['כולסטרול (מ"ג)', d.cholesterol_mg], ['נתרן (מ"ג)', d.sodium_mg],
      ["פחמימות (גרם)", d.carbs_g], ["מתוכן סוכרים (גרם)", d.sugars_g, 1], ["כפיות סוכר", d.sugar_tsp == null ? "" : d.sugar_tsp, 1],
      ["חלבונים (גרם)", d.protein_g]];
    if (d.fiber_g != null) rows.push(["סיבים תזונתיים (גרם)", d.fiber_g]);
    return `<div class="rc2-card rc2-nut"><div class="rc2-sec rc2-sec-in"><span>ערכים תזונתיים ל-100 גרם</span></div>
      ${red.length ? `<div class="rc2-red">${red.map(r => `<span class="rc2-redb">סמל אדום: ${esc(r)}</span>`).join("")}</div>` : ""}
      <table>${rows.map(r => `<tr${r[2] ? ` class="sub"` : ""}><td>${r[0]}</td><td class="${typeof r[1] === "number" ? "num" : ""}">${esc(typeof r[1] === "number" ? fN(r[1], 2) : r[1] == null ? "" : String(r[1]).replace("מ-", "מ־"))}</td></tr>`).join("")}</table>
      <div class="rc2-alg"><b>אלרגנים:</b> ${Object.keys(alg).length ? esc(Object.keys(alg).join(", ")) : "לא צוינו"}</div>
      ${n.missing.length ? `<div class="rc2-warn">חלקי – אין ערכים תזונתיים ל: ${esc(n.missing.join(", "))}. עד שישלימו – הערכים לא נכתבים לדף המוצר.</div>` : ""}
      ${partNote(inW)}
      <details class="rc2-rules"><summary>לפי מה מחושב</summary><ul>
        <li>תקנות הגנה על בריאות הציבור (מזון) (סימון תזונתי), התשע"ז-2017. ערכים ל-100 גרם מוצר.</li>
        <li>חלבונים, פחמימות, סוכרים ושומנים מתחת ל-0.5 גרם – 0. רווי עד 0.1 – "פחות מ-0.1". טראנס עד 0.5 – "פחות מ-0.5". כולסטרול עד 2.5 מ"ג – 0. נתרן מתחת ל-5 מ"ג – 0.</li>
        <li>שומנים עד 2 גרם – רווי, טראנס וכולסטרול לא חובה.</li>
        <li>אנרגיה = 4 × חלבונים + 4 × פחמימות + 9 × שומנים, לקלוריה שלמה.</li>
        <li>כפיות סוכר – מ-2 גרם סוכרים, 4 גרם = כפית, ברבעי כפית.</li>
        <li>סמל אדום (מוצק): נתרן מעל 400 מ"ג, סוכרים מעל 10 גרם, שומן רווי מעל 4 גרם. פטור: מוצר מרכיב אחד, או רכיב אחד ותבלין אחד${exempt ? " – <b>המוצר הזה פטור</b>" : ""}.</li>
        <li>סטייה מותרת בבדיקת מעבדה: 80%–120% מהמסומן.</li></ul></details></div>`;
  }

  /* הוראות ייצור: התחנות (קובעות אילו מסכים נפתחים בייצור), הוראות הכנה בקצרה, עירבול, עיצוב, אריזה */
  function prodBox(c) {
    const route = routeOf(c), auto = !(c.route && c.route.length);
    const mms = MACHINES.slice();
    (S.m.mix_machines || []).forEach(m => { if (!mms.includes(m.name)) mms.push(m.name); });
    if (c.mm && !mms.includes(c.mm)) mms.push(c.mm);
    const ml = mixLines(c);
    const pms = PACK_MACHINES.slice(); if (c.pm && !pms.includes(c.pm)) pms.push(c.pm);
    const skin = /סקין/.test(c.pm || "");
    const prep = c.prep && c.prep.steps;
    return `<div class="rc2-sec"><span>הוראות ייצור</span></div>
      <div class="rc2-card"><b class="rc2-lbl">התחנות שהמתכון עובר בייצור</b>
        <div class="rc2-route">${ROUTE.map(([k, n]) => `<label class="rc2-cb"><input type="checkbox" data-rt="${k}"${route.includes(k) ? " checked" : ""}${k === "form" ? " disabled" : ""}>${n}</label>`).join("")}</div>
        <p class="rc2-hint">${auto ? "לפי הרכיבים ושלבי השילוב. אפשר לשנות." : `נקבע ידנית. <button class="rc2-b" id="rcrtauto">חזרה לפי הרכיבים</button>`}
          בייצור נפתחים רק המסכים של התחנות המסומנות.</p></div>
      <div class="rc2-card rc2-prep"><b class="rc2-lbl">הוראות הכנה בקצרה (נבנות מהמתכון)</b>
        ${prep && !S.dirty ? `<ol>${prep.map(s => `<li><b>${esc(s.title)}:</b> ${esc(s.text)}</li>`).join("")}</ol>`
          : `<p class="rc2-hint">${c.isNew ? "ייבנו אחרי השמירה הראשונה." : "יתעדכנו אחרי השמירה."}</p>${prep ? `<ol class="rc2-old">${prep.map(s => `<li><b>${esc(s.title)}:</b> ${esc(s.text)}</li>`).join("")}</ol>` : ""}`}</div>
      ${route.includes("mix") ? `<div class="rc2-card rc2-f"><b class="full">עירבול במערבל</b>
        <label>טיימר (דק':שנ')<input class="num" inputmode="numeric" id="rcms" value="${esc(mmss(c.ms))}" placeholder="3:45"></label>
        ${ml.length ? `<div class="full"><b class="rc2-lbl">סדר ההוספה למערבל</b>
          <p class="rc2-hint">0:00 – מפעילים את המערבל ושופכים את שקית התבלינים. "אחרי" ריק = בהתחלה. שקית נפרדת – תבלין שלא נכנס לשקית התבלינים.</p>
          <table class="rc2-mx"><thead><tr><th>רכיב</th><th>שקית נפרדת</th><th>אחרי (דק':שנ')</th></tr></thead><tbody>
          ${ml.map(l => { const i = c.lines.indexOf(l), x = S.ing[l.id];
            return `<tr><td>${esc(x.name)}</td>
              <td>${x.kind === "spice" ? `<input type="checkbox" data-lbag="${i}"${l.bag ? " checked" : ""} aria-label="שקית נפרדת">` : ""}</td>
              <td><input class="num" inputmode="numeric" data-lat="${i}" value="${esc(mmss(l.at))}" placeholder="בהתחלה"></td></tr>`; }).join("")}
          </tbody></table></div>` : ""}</div>` : ""}
      <div class="rc2-card rc2-f"><b class="full">עיצוב</b>
        <label class="full">איך מעצבים<select data-rf="shaping">${SHAPING.map(([k, n]) => `<option value="${k}"${k === (c.shaping || "") ? " selected" : ""}>${n}</option>`).join("")}</select></label>
        <label class="full">מכונה<select data-rf="mm"><option value="">—</option>${mms.map(m => `<option${m === c.mm ? " selected" : ""}>${esc(m)}</option>`).join("")}</select></label>
        ${c.shaping && c.shaping !== "none" ? `<div class="full"><table class="rc2-fp"><thead><tr><th>הגדרה</th><th>ערך</th><th>במכונה</th><th></th></tr></thead><tbody>
          ${c.fp.map((p, i) => `<tr><td><input data-fpk="${i}" value="${esc(p.k)}" placeholder="למשל: עובי (מ״מ)"></td>
            <td><input class="num" data-fpv="${i}" value="${esc(p.v)}"></td>
            <td><select data-fpg="${i}">${FPG.map(([k, n]) => `<option value="${k}"${k === p.g ? " selected" : ""}>${n}</option>`).join("")}</select></td>
            <td><button class="rc2-x" data-fpd="${i}" aria-label="הסרה">✕</button></td></tr>`).join("")}</tbody></table>
          <button class="rc2-b" id="rcfpadd">+ הגדרה</button>
          ${c.shaping === "former_flat" ? `<p class="rc2-hint">במשטחת – מידת העובי.</p>` : ""}</div>
          <label>קוטר (מ"מ)<input class="num" inputmode="decimal" data-rf="diam" value="${esc(c.diam)}"></label>
          <label>סטייה מותרת ביחידה (גרם)<input class="num" inputmode="decimal" data-rf="tol" value="${esc(c.tol)}"></label>
          <label class="full">הערות למעצבת<input data-rf="fnote" value="${esc(c.fnote)}"></label>` : ""}</div>
      <div class="rc2-card rc2-f"><b class="full">אריזה</b>
        <label>מכונת אריזה<select data-rf="pm"><option value="">—</option>${pms.map(m => `<option${m === c.pm ? " selected" : ""}>${esc(m)}</option>`).join("")}</select></label>
        <label>תוכנית במכונה<input data-rf="pp" value="${esc(c.pp)}" placeholder="${skin ? "למשל: P001 skin 125 25" : ""}"></label>
        ${skin ? SKIN.map(k => `<label>${esc(k)}<input class="num" data-pp="${esc(k)}" value="${esc(c.ppar[k] == null ? "" : c.ppar[k])}"></label>`).join("") : ""}</div>
      <div class="rc2-card rc2-instr"><label>הוראות נוספות לעובד (מוצג במסך המנה)
        <textarea id="rcins" placeholder="למשל: טחינה 5 מ״מ, לערבל עד שהתערובת דביקה">${esc(c.ins)}</textarea></label></div>`;
  }

  /* ---------- אירועים ---------- */
  function touch() { S.dirty = true; render(); }
  function bindTop() {
    const s = $("#rcsearch");
    dropdown(s, prodItems, p => {
      if (S.cur && !S.cur.isNew && S.cur.family_id === p.id) return;
      if (leaveOk()) { S.dirty = false; openFam(p.id, p.label); } else s.value = S.cur && !S.cur.isNew ? S.cur.name : "";
    });
    s.dataset.back = s.value;
    const ib = $("#rcing");
    if (ib) ib.onclick = () => { location.hash = "#recipes:ing"; };   // מתכון שלא נשמר נשאר פתוח כשחוזרים (main)
    $("#rcnew").onclick = () => {
      if (!leaveOk()) return;
      S.cur = blank(); S.dirty = true; render(); $("#rcname").focus();
    };
  }
  /* בחירת רכיב / פריט בשורה: התא הופך לתיבת חיפוש שנפתחת כלפי מטה */
  function pickCell(el, items, cur, done) {
    const inp = document.createElement("input");
    inp.className = "rc2-pin"; inp.value = cur; inp.dataset.back = cur; inp.placeholder = "הקלד לחיפוש…";
    el.replaceWith(inp);
    dropdown(inp, items, x => { inp.dataset.back = x.label; done(x); });
    inp.addEventListener("blur", () => setTimeout(() => { if (document.body.contains(inp) && document.activeElement !== inp) render(); }, 220));
    inp.focus();
  }
  function bindRecipe(c) {
    const all = (sel, fn) => $$(sel).forEach(fn);
    if (c.isNew) $("#rcname").onchange = e => { c.name = e.target.value.trim(); touch(); };
    all("[data-rf]", el => { el.onchange = () => { c[el.dataset.rf] = el.value; touch(); }; });
    $("#rcins").onchange = e => { c.ins = e.target.value; touch(); };
    const act = (el, fn) => { el.onclick = fn; el.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); } }; };
    all("[data-li]", el => act(el, () => {
      const l = c.lines[+el.dataset.li];
      pickCell(el, ingItems, S.ing[l.id] ? S.ing[l.id].name : "", x => { l.id = x.id; l.stage = stDefault(S.ing[x.id]); touch();
        const q = $(`[data-lq="${c.lines.indexOf(l)}"]`); if (q && !q.value) q.focus(); });
    }));
    all("[data-lq]", el => { el.onchange = () => { c.lines[+el.dataset.lq].q = pmN(el.value); touch(); }; });
    all("[data-ls]", el => { el.onchange = () => { c.lines[+el.dataset.ls].stage = el.value; touch(); }; });
    all("[data-ld]", el => { el.onclick = () => { c.lines.splice(+el.dataset.ld, 1); touch(); }; });
    all("[data-pi]", el => act(el, () => {
      const l = c.pack[+el.dataset.pi];
      pickCell(el, pkItems, S.pk[l.id] ? S.pk[l.id].name : "", x => { l.id = x.id; touch(); });
    }));
    all("[data-pq]", el => { el.onchange = () => { c.pack[+el.dataset.pq].q = pmN(el.value); touch(); }; });
    all("[data-pd]", el => { el.onclick = () => { c.pack.splice(+el.dataset.pd, 1); touch(); }; });
    all("[data-rt]", el => { el.onchange = () => {
      const cur = routeOf(c).slice(), k = el.dataset.rt;
      const nx = el.checked ? cur.concat(k) : cur.filter(x => x !== k);
      c.route = ROUTE.map(r => r[0]).filter(x => x === "form" || nx.includes(x)); touch(); }; });
    const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
    on("#rcrtauto", () => { c.route = null; touch(); });
    all("[data-fpk]", el => { el.onchange = () => { c.fp[+el.dataset.fpk].k = el.value.trim(); touch(); }; });
    all("[data-fpv]", el => { el.onchange = () => { c.fp[+el.dataset.fpv].v = el.value.trim(); touch(); }; });
    all("[data-fpg]", el => { el.onchange = () => { c.fp[+el.dataset.fpg].g = el.value; touch(); }; });
    all("[data-fpd]", el => { el.onclick = () => { c.fp.splice(+el.dataset.fpd, 1); touch(); }; });
    on("#rcfpadd", () => { c.fp.push({k: "", v: "", g: c.shaping === "manual" ? "manual" : "former"}); touch(); const a = $$("[data-fpk]"); a[a.length - 1].focus(); });
    const ms = $("#rcms");
    if (ms) ms.onchange = () => { const s = secOf(ms.value); if (Number.isNaN(s)) { toast("זמן ערבול: דקות:שניות, למשל 3:45"); ms.value = mmss(c.ms); return; } c.ms = s; touch(); };
    all("[data-lbag]", el => { el.onchange = () => { c.lines[+el.dataset.lbag].bag = el.checked; touch(); }; });
    all("[data-lat]", el => { el.onchange = () => {
      const s = secOf(el.value), l = c.lines[+el.dataset.lat];
      if (Number.isNaN(s)) { toast("זמן: דקות:שניות, למשל 0:30"); el.value = mmss(l.at); return; }
      l.at = s; touch(); }; });
    all("[data-pp]", el => { el.onchange = () => { const v = el.value.trim(); if (v) c.ppar[el.dataset.pp] = v; else delete c.ppar[el.dataset.pp]; touch(); }; });
    $("#rcaddl").onclick = () => { c.lines.push({id: "", q: "", stage: ""}); touch(); const a = $$("[data-li]"); a[a.length - 1].click(); };
    $("#rcaddp").onclick = () => { c.pack.push({id: "", q: 1}); touch(); const a = $$("[data-pi]"); a[a.length - 1].click(); };
    $("#rckit").onchange = e => {
      const k = e.target.value; if (!k || !S.kits[k]) return;
      (S.kits[k].items || []).forEach(x => c.pack.push({id: x.item_id, q: +x.qty}));
      c.kit = k; touch(); toast("נוספה הערכה " + k);
    };
    $("#rcnkitsel").onchange = e => { c.kit = e.target.value; touch(); };
    on("#rckitedit", () => kitForm(S.kits[c.kit]));
    $("#rcnewing").onclick = () => ingForm();
    $("#rcnewpk").onclick = packForm;
    $("#rcnewkit").onclick = () => kitForm(null);
    $("#rcsave").onclick = e => save(e.target);
    const lt = $("#rclbltxt"), lk = $("#rclblok");
    if (lt) lt.onchange = () => { c.lblText = lt.value.trim(); c.lblOk = false; touch(); };
    if (lk) lk.onchange = () => { if (lt) c.lblText = lt.value.trim(); c.lblOk = lk.checked; S.dirty = true; };
    on("#rcdup", () => {
      const nm = prompt("שם למתכון החדש:", c.name + " (עותק)"); if (!nm || !nm.trim()) return;
      if (S.m.products.some(p => p.name === nm.trim())) { toast("כבר קיים מוצר בשם הזה"); return; }
      S.cur = Object.assign(JSON.parse(JSON.stringify(c)), {isNew: true, from: c.name, name: nm.trim(), ver: 1, variants: [], family_id: null, recipe_id: null, prep: null,
        lbl: {}, lblAuto: null, lblText: "", lblOk: false});
      S.dirty = true; render();
    });
    on("#rccancel", () => { S.cur = null; S.dirty = false; render(); });
    on("#rcdel", async () => {
      if (!confirm("למחוק את המתכון של " + c.name + "?\nהמוצר יוסר מרשימת המוצרים, מהמתכונים ומהאריזות. עותק מלא נשמר ב\"היסטוריית מתכונים\" ואפשר לשחזר.")) return;
      try {
        await rpc("recipe_delete", {p_family: c.family_id});
        S.cur = null; S.dirty = false; await loadMeta(); toast("המתכון נמחק"); render();
      } catch (e) { toast(e.message); }
    });
    on("#rcapply", () => {
      if (S.dirty) { toast("קודם לשמור את המתכון"); return; }
      applyPreview({id: c.recipe_id, name: c.name, version: c.ver}).catch(e => toast(e.message));
    });
    on("#vrbtn", vrOpen);
    on("#rhbtn", rhOpen);
    const plink = async (plu, onOff) => {
      try { const r = await rpc("recipe_plu_link", {p_family: c.family_id, p_plu: plu, p_on: onOff}); c.also = (r.also_plu || []).map(Number); render(); toast(onOff ? "נוסף קוד " + plu : "הוסר קוד " + plu); }
      catch (e) { toast(e.message); }
    };
    on("#rcaplub", () => {
      const el = document.getElementById("rcaplu"), v = (el && el.value || "").trim();
      if (!/^[0-9]{1,13}$/.test(v)) { toast("קוד מוצר – ספרות בלבד"); return; }
      plink(+v, true);
    });
    document.querySelectorAll("[data-unplu]").forEach(b => b.onclick = () => plink(+b.dataset.unplu, false));
  }

  /* ---------- שמירה (recipesave) ---------- */
  async function save(b) {
    const c = S.cur;
    if (c.isNew) c.name = $("#rcname").value.trim();
    if (!c.name) { toast("חסר שם מוצר"); return; }
    const lines = c.lines.filter(l => l.id), pack = c.pack.filter(l => l.id);
    if (lines.some(l => !(pmN(l.q) > 0))) { toast("יש רכיב בלי כמות"); return; }
    if (pack.some(l => !(pmN(l.q) > 0))) { toast("יש פריט אריזה בלי כמות"); return; }
    const inMix = l => !noStage(S.ing[l.id]) && (l.stage || stDefault(S.ing[l.id])) === "mix";
    const late = lines.find(l => inMix(l) && l.at !== "" && l.at != null && (c.ms === "" || +l.at > +c.ms));
    if (late) { toast(c.ms === "" ? "יש זמן הוספה – חסר טיימר לערבול" : `${S.ing[late.id].name}: אחרי סוף הערבול (${mmss(c.ms)})`); return; }
    // נוסח הרכיבים: מתכון חדש של הבעלים – רק אחרי אישור (אפי 16/12)
    const lr = lblCalc(c), lblGo = S.own && !!lr && !!c.lblOk && !!c.lblText && c.lblAuto === lr.text;
    if (c.isNew && S.own && lr && !lblGo) {
      toast("לפני השמירה – לאשר את נוסח הרכיבים במדבקה");
      const k = document.getElementById("rclbl"); if (k) k.scrollIntoView({block: "center"});
      return;
    }
    b.disabled = true; b.textContent = "שומר…";
    try {
      const r = await rpc("recipe_save", {p: {mode: c.isNew ? "new" : "save", tenant_id: STORE.tenant_id, family_id: c.family_id || null,
        plu: c.isNew && c.plu ? String(c.plu) : null,                                  // מתכון חדש מכרטיס – עם הקוד של הכרטיס
        from: c.from || "", name: c.name, unit_g: pmN(c.unit_g), units: pmN(c.units), notes: c.notes, instructions: c.ins, kit_name: c.kit || "",
        lines: lines.map(l => ({ingredient_id: l.id, qty_kg: pmN(l.q), stage: noStage(S.ing[l.id]) ? null : (l.stage || stDefault(S.ing[l.id])),
          own_bag: inMix(l) && S.ing[l.id].kind === "spice" && !!l.bag,
          mix_at_s: inMix(l) && l.at !== "" && l.at != null ? +l.at : null})),
        pack: pack.map(l => ({item_id: l.id, qty: pmN(l.q)})),
        route: c.route && c.route.length ? c.route : null, shaping: c.shaping || null,
        former_params: c.shaping && c.shaping !== "none" ? c.fp.filter(p => p.k) : [], former_note: c.fnote,
        diameter_mm: pmN(c.diam), tolerance_g: pmN(c.tol), mix_machine: c.mm, mix_seconds: pmN(c.ms),
        pack_machine: c.pm, pack_program: c.pp, pack_params: /סקין/.test(c.pm || "") ? c.ppar : {}}});
      S.dirty = false;
      let lmsg = "";
      if (lblGo) {
        try { const a = await rpc("recipe_label_approve", {p_family: r.family_id, p_text: c.lblText, p_auto: c.lblAuto}); lmsg = " · נוסח הרכיבים אושר" + (a && a.applied ? ` ונכתב לכרטיס (${a.applied})` : ""); }
        catch (er) { lmsg = " · ⚠ נוסח הרכיבים לא נשמר: " + er.message; }
      }
      await loadMeta();
      S.cur = fromLoad(await rpc("recipe_load", {p_family: r.family_id}));
      await loadLbl(S.cur);
      render();
      toast("המתכון נשמר – גרסה " + r.version + (r.applied ? ` · דף המוצר עודכן (${r.applied})` : "") + lmsg);
      if (S.ret) {                                                                       // סעיף 3: חזרה לכרטיס שממנו הגיעו
        if (c.isNew && S.retPlu && String(r.plu) !== String(S.retPlu)) {
          toast(`⚠ הקוד ${S.retPlu} כבר שייך למתכון אחר – המתכון נשמר בקוד ${r.plu}. בדוק לפני החזרה לכרטיס.`);
          return;
        }
        const back = S.ret; S.ret = null; S.retPlu = null;
        location.hash = back;
      }
    } catch (e) { b.disabled = false; b.textContent = "שמירה"; toast(e.message); }
  }

  /* ---------- הקמה: רכיב / פריט אריזה / ערכת אריזה (בלי תמונות בשלב הזה) ---------- */
  function busy(b, on, txt) { b.disabled = on; b.textContent = on ? "שומר…" : txt; }
  function ingForm() {
    openSheet(`<h3>רכיב חדש (הקמה)</h3><div class="rc2-form">
      <label>שם הרכיב<input id="rcnname" placeholder="למשל: שמן זית כתית"></label>
      <label>סיווג<select id="rcncat"><option value="">בחר…</option>${Object.entries(KIND).map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join("")}</select></label>
      <label>הערה (לא חובה)<textarea id="rcnnote" placeholder="למשל: מגיע לחנות מספק X, בקבוק 1 ליטר"></textarea></label>
      <div class="rc2-bar"><button class="btn amber" id="rcnok">הוספה למתכון</button><button class="btn ghost" id="rcnx">ביטול</button></div></div>`);
    $("#rcnx").onclick = closeSheet; $("#rcnname").focus();
    $("#rcnok").onclick = async e => {
      const b = e.target, name = $("#rcnname").value.trim(), kind = $("#rcncat").value;
      if (!name) { toast("חסר שם רכיב"); return; }
      if (!kind) { toast("בחר סיווג"); return; }
      busy(b, true);
      try {
        const x = await rpc("ingredient_new", {p_tenant: STORE.tenant_id, p_name: name, p_kind: kind, p_note: $("#rcnnote").value.trim()});
        S.m.ingredients.push(x); S.ing[x.id] = x;
        const c = S.cur, empty = c.lines.find(l => !l.id);
        if (empty) { empty.id = x.id; empty.stage = stDefault(x); } else c.lines.push({id: x.id, q: "", stage: stDefault(x)});
        closeSheet(); touch(); toast(`נוסף "${x.name}" – בהקמה. מלא כמות ושמור את המתכון`);
        const a = $$("[data-lq]"); if (a.length) a[a.length - 1].focus();
      } catch (er) { busy(b, false, "הוספה למתכון"); toast(er.message); }
    };
  }
  function packForm() {
    openSheet(`<h3>פריט אריזה חדש (הקמה)</h3><div class="rc2-form">
      <label>שם הפריט<input id="rcnname" placeholder="למשל: מגש שחור 20 סופג"></label>
      <label>הערה (לא חובה)<textarea id="rcnnote" placeholder="ספק, כמה יחידות בקרטון, מחיר אם ידוע…"></textarea></label>
      <label>כמות למגש<input id="rcnq" class="num" inputmode="decimal" value="1"></label>
      <div class="rc2-bar"><button class="btn amber" id="rcnok">הוספה לאריזה של המתכון</button><button class="btn ghost" id="rcnx">ביטול</button></div></div>`);
    $("#rcnx").onclick = closeSheet; $("#rcnname").focus();
    $("#rcnok").onclick = async e => {
      const b = e.target, name = $("#rcnname").value.trim(), q = pmN($("#rcnq").value) || 1;
      if (!name) { toast("חסר שם פריט"); return; }
      busy(b, true);
      try {
        const x = await rpc("pack_new", {p_tenant: STORE.tenant_id, p_name: name, p_note: $("#rcnnote").value.trim()});
        S.m.packs.push(x); S.pk[x.id] = x;
        S.cur.pack.push({id: x.id, q});
        closeSheet(); touch(); toast(`נוסף "${x.name}" – בהקמה. שמור את המתכון`);
      } catch (er) { busy(b, false, "הוספה לאריזה של המתכון"); toast(er.message); }
    };
  }
  /* ערכת אריזה – חדשה (מהאריזה של המתכון) או עריכה של קיימת. פריטים מרשימת פריטי האריזה, כמות למגש, משקל */
  function kitForm(k) {
    const c = S.cur, ed = !!(k && k.id);
    let rows = ed ? (k.items || []).map(x => ({id: x.item_id, q: +x.qty})) : c.pack.filter(l => l.id).map(l => ({id: l.id, q: l.q}));
    if (!rows.length) rows = [{id: "", q: 1}];
    const btn = ed ? "שמירת הערכה" : "שמירת הערכה והחלה על המתכון";
    openSheet(`<h3>${ed ? "עריכת ערכת אריזה" : "ערכת אריזה חדשה"}</h3><div class="rc2-form">
      <label>שם הערכה<input id="rcnname" value="${ed ? esc(k.name) : ""}" placeholder="למשל: סקין 35 עם חבק ומדבקה"></label>
      <div><b class="rc2-lbl">פריטים בערכה (כמות למגש)</b><div id="rcnitems"></div></div>
      <div class="rc2-bar"><button class="btn ghost" id="rcnadd">+ פריט</button></div>
      <div class="rc2-f2"><label>משקל כל הערכה (גרם)<input id="rcnw" class="num" inputmode="decimal" value="${ed && k.weight_g != null ? esc(+k.weight_g) : ""}"></label>
        <label>מתוכו מנוכה בשקילה (גרם)<input id="rcnt" class="num" inputmode="decimal" value="${ed && k.tare_g != null ? esc(+k.tare_g) : ""}"></label></div>
      <p class="mut rc2-hint">מה שלא מנוכה בשקילה במכירה נכנס למשקל הסופי של המגש. אם כל האריזה מנוכה – אותו מספר בשני השדות.${ed ? " שינוי בערכה לא משנה את האריזה של מתכונים שכבר נשמרו – רק את הערכה." : ""}</p>
      <div class="rc2-bar"><button class="btn amber" id="rcnok">${btn}</button><button class="btn ghost" id="rcnx">ביטול</button></div></div>`);
    const draw = () => {
      $("#rcnitems").innerHTML = rows.map((r, i) => `<div class="rc2-krow"><input data-ki="${i}" value="${esc(S.pk[r.id] ? S.pk[r.id].name : "")}" placeholder="פריט אריזה…">
        <input class="num" inputmode="decimal" data-kq="${i}" value="${esc(r.q)}" aria-label="כמות"><button class="rc2-x" data-kd="${i}" aria-label="הסרה">✕</button></div>`).join("");
      $$("[data-ki]").forEach(el => { el.dataset.back = el.value; dropdown(el, pkItems, x => { rows[+el.dataset.ki].id = x.id; el.value = el.dataset.back = x.label; }); });
      $$("[data-kq]").forEach(el => { el.onchange = () => { rows[+el.dataset.kq].q = pmN(el.value); }; });
      $$("[data-kd]").forEach(el => { el.onclick = () => { rows.splice(+el.dataset.kd, 1); draw(); }; });
    };
    draw();
    $("#rcnadd").onclick = () => { rows.push({id: "", q: 1}); draw(); const a = $$("[data-ki]"); a[a.length - 1].focus(); };
    $("#rcnx").onclick = closeSheet;
    $("#rcnok").onclick = async e => {
      const b = e.target, name = $("#rcnname").value.trim(), w = pmN($("#rcnw").value), t = pmN($("#rcnt").value) || 0;
      const items = rows.filter(r => r.id);
      if (!name) { toast("חסר שם ערכה"); return; }
      if (S.kits[name] && (!ed || S.kits[name].id !== k.id)) { toast("כבר קיימת ערכה בשם הזה"); return; }
      if (!items.length) { toast("אין פריטים בערכה"); return; }
      if (items.some(r => !(pmN(r.q) > 0))) { toast("יש פריט בלי כמות"); return; }
      if (!ed && !(w > 0)) { toast("חסר משקל הערכה"); return; }
      if (t > (w || 0)) { toast("המנוכה גדול מהמשקל"); return; }
      busy(b, true);
      try {
        const nk = await rpc("kit_save", {p: {id: ed ? k.id : null, tenant_id: STORE.tenant_id, name,
          items: items.map(r => ({item_id: r.id, qty: pmN(r.q)})), weight_g: w, tare_g: w == null ? null : t}});
        if (ed && k.name !== nk.name) { delete S.kits[k.name]; if (c.kit === k.name) c.kit = nk.name; }
        S.kits[nk.name] = nk; S.m.kits = Object.values(S.kits);
        if (!ed) { c.pack = (nk.items || []).map(x => ({id: x.item_id, q: +x.qty})); c.kit = nk.name; }
        closeSheet(); if (ed) render(); else touch();
        toast(ed ? `הערכה "${nk.name}" נשמרה` : `הערכה "${nk.name}" נשמרה והוחלה על המתכון. שמור את המתכון`);
      } catch (er) { busy(b, false, btn); toast(er.message); }
    };
  }

  /* ---------- וריאציות = מפרטי לקוח ---------- */
  const shapeHe = s => s === "bulk" ? "תפזורת" : "ארוז";
  function vrOpen() {
    const c = S.cur; if (!c || c.isNew) return;
    openSheet(`<h3>וריאציות – ${esc(c.name)}</h3><div id="vrbody"><div class="empty">טוען…</div></div>`);
    rpc("recipe_load", {p_family: c.family_id}).then(r => { c.variants = r.variants || []; vrList(); })
      .catch(e => { const b = $("#vrbody"); if (b) b.innerHTML = `<p class="rc2-bad">${esc(e.message)}</p>`; });
  }
  function vrLine(s) {
    return shapeHe(s.shape) + (s.portion_g ? ` · ${fN(s.portion_g)} גרם למנה` : "") + (s.shape !== "bulk" && s.units_per_pack ? ` · ${s.units_per_pack} במגש` : "")
      + (s.packaging ? ` · ${esc(s.packaging)}` : "") + (s.own_former ? " · מעצבת: משלו" : "");
  }
  function vrList() {
    const b = $("#vrbody"), L = S.cur.variants || []; if (!b) return;
    b.innerHTML = `<p class="mut rc2-hint">ברירת המחדל (בלי וריאציה) = המוצר כמו במתכון. וריאציה נבחרת בתכנון הייצור.</p>
      ${L.length ? L.map((s, i) => `<div class="rc2-vr"><div class="n"><b>${esc(s.name || "")}</b><small>${vrLine(s)}${s.notes ? " · " + esc(s.notes) : ""}</small></div>
        <button class="rc2-b" data-ve="${i}">עריכה</button><button class="rc2-b rc2-del" data-vd="${i}">מחיקה</button></div>`).join("")
        : `<p>אין עדיין וריאציות למוצר הזה.</p>`}
      <div class="rc2-bar"><button class="btn amber" id="vradd">+ וריאציה חדשה</button><button class="btn ghost" id="vrclose">סגירה</button></div>`;
    $$("[data-ve]").forEach(x => { x.onclick = () => vrForm(L[+x.dataset.ve]); });
    $$("[data-vd]").forEach(x => { x.onclick = () => vrDel(L[+x.dataset.vd]); });
    $("#vradd").onclick = () => vrForm(null);
    $("#vrclose").onclick = closeSheet;
  }
  function vrForm(s) {
    const b = $("#vrbody"), e = s || {name: "", shape: "bulk", portion_g: "", units_per_pack: "", packaging: "", own_former: false, notes: ""};
    b.innerHTML = `<div class="rc2-f2">
      <label class="full">שם הווריאציה / לקוח<input id="vrn" value="${esc(e.name || "")}" placeholder="למשל: אופוריה חיפה"></label>
      <label>צורה<select id="vrfm"><option value="packed"${e.shape !== "bulk" ? " selected" : ""}>ארוז</option><option value="bulk"${e.shape === "bulk" ? " selected" : ""}>תפזורת</option></select></label>
      <label>גרם למנה<input id="vrg" class="num" inputmode="decimal" value="${esc(e.portion_g == null ? "" : e.portion_g)}"></label>
      <label class="vr-pk">מנות באריזה<input id="vru" class="num" inputmode="numeric" value="${esc(e.units_per_pack == null ? "" : e.units_per_pack)}"></label>
      <label class="vr-pk">אריזה<input id="vrp" value="${esc(e.packaging || "")}" placeholder="למשל: מגש צלעות"></label>
      <label class="full rc2-cb"><input type="checkbox" id="vrfp"${e.own_former ? " checked" : ""}> פרמטרי מעצבת משלו (אחרת – כמו המוצר)</label>
      <label class="full">הערות<textarea id="vrnote" rows="2">${esc(e.notes || "")}</textarea></label></div>
      <div class="rc2-bar"><button class="btn amber" id="vrsave">שמירה</button><button class="btn ghost" id="vrback">חזרה</button></div>`;
    const pk = () => { const bulk = $("#vrfm").value === "bulk"; $$(".vr-pk").forEach(x => { x.hidden = bulk; }); };
    $("#vrfm").onchange = pk; pk();
    $("#vrback").onclick = vrList;
    $("#vrsave").onclick = async () => {
      const name = $("#vrn").value.trim();
      if (!name) { toast("חסר שם"); return; }
      const btn = $("#vrsave"); btn.disabled = true; btn.textContent = "שומר…";
      try {
        await rpc("recipe_variant_save", {p: {id: s ? s.id : null, family_id: S.cur.family_id, name, shape: $("#vrfm").value,
          portion_g: pmN($("#vrg").value), units_per_pack: pmN($("#vru").value), packaging: $("#vrp").value, own_former: $("#vrfp").checked,
          notes: $("#vrnote").value}});
        toast("✓ נשמר"); vrOpen();
      } catch (er) { btn.disabled = false; btn.textContent = "שמירה"; toast(er.message); }
    };
  }
  async function vrDel(s) {
    if (!confirm(`למחוק את הווריאציה "${s.name}"?`)) return;
    try { await rpc("recipe_variant_delete", {p_id: s.id}); toast("✓ נמחק"); vrOpen(); } catch (e) { toast(e.message); }
  }

  /* ---------- גרסאות קודמות ---------- */
  const sig = lines => JSON.stringify((lines || []).map(l => [String(l.id), Math.round(Number(l.q) * 1e6)]).sort());
  async function rhOpen() {
    const c = S.cur; if (!c || c.isNew) return;
    if (S.dirty && !confirm("יש שינויים שלא נשמרו. לפתוח גרסאות קודמות בכל זאת?")) return;
    openSheet(`<h3>גרסאות קודמות – ${esc(c.name)}</h3><div id="rhbody"><div class="empty">טוען…</div></div>`);
    try { rhList(await rpc("recipe_history", {p_family: c.family_id}) || []); }
    catch (e) { const b = $("#rhbody"); if (b) b.innerHTML = `<p class="rc2-bad">${esc(e.message)}</p>`; }
  }
  function rhList(L) {
    const b = $("#rhbody"), c = S.cur; if (!b) return;
    const H = L.map(h => ({...h, ln: (h.lines || []).map(l => ({id: l.ingredient_id, q: +l.qty_kg, name: l.name, st: l.station_key, stage: l.stage,
      bag: !!l.own_bag, at: l.mix_at_s == null ? "" : +l.mix_at_s}))}));
    const cur = sig(c.lines.filter(l => l.id));
    b.innerHTML = `<p class="mut rc2-hint">בוחרים גרסה → היא נטענת לעורך → בודקים ולוחצים "שמירה". מרגע השמירה היא הגרסה הקובעת (מקבלת מספר גרסה חדש).</p>
      ${H.length ? H.map((h, i) => {
        const same = sig(h.ln) === cur;
        const ch = h.changes || [];
        return `<div class="rc2-vr"><div class="n"><b>גרסה <span class="num">${esc(h.version)}</span></b> · <span class="num">${esc(when(h.at))}</span> · ${esc(h.by)}${h.proposed_by ? ` (הציע: ${esc(h.proposed_by)})` : ""}${h.via ? ` · ${esc(h.via)}` : ""}${same ? ` · <b class="rc2-ok">זהה לנוכחית</b>` : ""}
          <small>${esc(h.action)} · ${h.ln.length} רכיבים${h.unit_g ? ` · ${fN(h.unit_g)} גרם ליחידה` : ""}${h.units ? ` · ${fN(h.units)} במגש` : ""}</small>
          ${ch.length ? `<div class="rc2-chg">${ch.slice(0, 8).map(c => `<div>${esc(c.field)}: <span class="num">${esc(c.from ?? "—")}</span> ← <span class="num">${esc(c.to ?? "—")}</span></div>`).join("")}${ch.length > 8 ? `<div class="mut">ועוד ${ch.length - 8} שינויים</div>` : ""}</div>` : ""}</div>
          <button class="rc2-b" data-rhv="${i}">הצג</button>${same ? "" : `<button class="rc2-b" data-rhl="${i}">טען לעריכה</button>`}</div><div id="rhd${i}"></div>`;
      }).join("") : `<p>אין שמירות קודמות בהיסטוריה למוצר הזה.</p>`}
      <div class="rc2-bar"><button class="btn ghost" id="rhclose">סגירה</button></div>`;
    $$("[data-rhv]").forEach(x => { x.onclick = () => {
      const i = +x.dataset.rhv, h = H[i], d = $("#rhd" + i);
      if (d.innerHTML) { d.innerHTML = ""; return; }
      const now = {}; c.lines.forEach(l => { if (l.id) now[l.id] = Number(l.q); });
      const nm = id => (S.ing[id] && S.ing[id].name) || id;
      d.innerHTML = `<div class="rc2-diff">${h.ln.map(l => {
        const n = now[l.id], diff = n == null ? ` <b class="rc2-bad">(לא בנוכחית)</b>` : (Math.abs(n - l.q) > 1e-9 ? ` <span class="rc2-amb">(עכשיו ${fN(n)})</span>` : "");
        return `<div>${esc(l.name || nm(l.id))}: <span class="num">${fN(l.q)}</span>${diff}</div>`;
      }).join("")}${c.lines.filter(l => l.id && !h.ln.some(y => y.id === l.id)).map(l => `<div class="rc2-ok">${esc(nm(l.id))} – רק בנוכחית (<span class="num">${fN(l.q)}</span>)</div>`).join("")}</div>`;
    }; });
    $$("[data-rhl]").forEach(x => { x.onclick = () => {
      const h = H[+x.dataset.rhl];
      c.lines = h.ln.map(l => ({id: l.id, q: l.q, stage: l.stage || stOf(l.st) || stDefault(S.ing[l.id]), bag: l.bag, at: l.at}));
      if (h.pack) c.pack = h.pack.map(l => ({id: l.item_id, q: +l.qty}));
      if (h.unit_g) c.unit_g = +h.unit_g;
      if (h.units) c.units = +h.units;
      if (h.notes != null) c.notes = h.notes;
      if (h.instructions != null) c.ins = h.instructions;
      S.dirty = true; closeSheet(); render();
      toast("נטענה גרסה " + h.version + " – בדוק ולחץ שמירה כדי לקבע אותה");
    }; });
    $("#rhclose").onclick = closeSheet;
  }

  /* ---------- יציאה עם שינויים שלא נשמרו ---------- */
  document.addEventListener("click", e => {
    const a = e.target && e.target.closest && e.target.closest('a[href^="#"]');
    if (!a || !S.dirty || !$("#rc2") || a.getAttribute("href") === location.hash) return;
    if (!confirm(LEAVE)) { e.preventDefault(); e.stopPropagation(); return; }
    S.dirty = false; S.cur = null;
  }, true);
  window.addEventListener("beforeunload", e => { if (S.dirty && $("#rc2")) { e.preventDefault(); e.returnValue = ""; } });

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

  /* ---------- רכיבים ---------- */
  /* חיפוש גמיש (כמו בחבר): בלי ניקוד/גרשיים/רישיות, כל מילה – חלק ממילה, בלי ה/ו/ב/ל/מ/ש בהתחלה ובלי ים/ות/יות בסוף (עצם/עצמות, מח/מוח) */
  const fz = s => String(s || "").replace(/[֑-ׇ]/g, "").replace(/[״"'׳\-–()]/g, " ").toLowerCase()
    .replace(/[םןץףך]/g, c => ({"ם": "מ", "ן": "נ", "ץ": "צ", "ף": "פ", "ך": "כ"}[c])).replace(/יי/g, "י").replace(/\s+/g, " ").trim();
  const stem = w => w.replace(/^[הובלמש](?=...)/, "").replace(/(יות|ימ|ות)$/, "").replace(/ו/g, "");
  function fuzzyHit(text, q) {
    const t = fz(text), ws = fz(q).split(" ").filter(Boolean);
    if (!ws.length) return true;
    const tw = t.split(" ").map(stem).join(" ");
    return ws.every(w => t.includes(w) || tw.includes(stem(w)));
  }
  /* מחירים במסך הרכיבים (באג אפי 16/12: "המחיר לא נשמר"): השדה תמיד היה ריק, ותעודה של חומר גלם מקושר גוברת על המחיר הידני (rc_ing_cost).
     מציגים: המחיר הידני האחרון, המחיר שהמתכונים מחשבים היום ומאיפה, וחומר הגלם המקושר. */
  let IPX = null;
  async function ingPrices() {
    const x = {manual: {}, cost: {}, rm: {}};
    if (!(isOwner() || ROLE === "manager")) return (IPX = x);
    const [p, m, r] = await Promise.all([
      sb.from("ingredient_prices").select("ingredient_id,price_per_kg,source,at").eq("tenant_id", STORE.tenant_id).order("at", {ascending: false}),
      rpc("recipe_meta", {p_tenant: STORE.tenant_id}).catch(() => null),
      sb.from("raw_materials").select("id,name,code").eq("tenant_id", STORE.tenant_id)]);
    ((p && p.data) || []).slice().sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .forEach(y => { if (!x.manual[y.ingredient_id]) x.manual[y.ingredient_id] = y; });
    ((m && m.ingredients) || []).forEach(y => { if (y.cost != null && y.cost !== "") x.cost[y.id] = +y.cost; });
    ((r && r.data) || []).forEach(y => { x.rm[y.id] = y; });
    return (IPX = x);
  }
  const ymd = t => { const d = new Date(t); return isNaN(d) ? "" : d.toLocaleDateString("he-IL", {day: "2-digit", month: "2-digit", year: "2-digit"}); };
  function priceBox(i) {
    const P = IPX || {manual: {}, cost: {}, rm: {}}, man = i.id && P.manual[i.id], cost = i.id ? P.cost[i.id] : undefined, rm = i.raw_material_id && P.rm[i.raw_material_id];
    const fromDoc = cost != null && (!man || Math.abs(cost - +man.price_per_kg) > 0.005);
    let h = `<fieldset class="rc-fs rc-price"><legend>מחיר לק"ג</legend>`;
    if (i.raw_material_id) h += `<p class="mut">חומר גלם מקושר: <b>${rm ? esc(rm.name) + (rm.code ? ` <span class="num">#${esc(rm.code)}</span>` : "") : "—"}</b></p>`;
    if (cost != null) h += `<p>במתכונים מחושב היום: <b class="num">${money(cost)}</b> – ${fromDoc ? "מהתעודה האחרונה של חומר הגלם" : "המחיר הידני"}</p>`;
    if (fromDoc && man) h += `<p class="tag-err">כל עוד יש מחיר מתעודה לחומר הגלם, המחיר הידני לא נכנס לחישוב. אם חומר הגלם המקושר לא נכון – זו הסיבה.</p>`;
    h += `<label>מחיר ידני לק"ג (נכנס לחישוב רק כשאין מחיר מתעודה)<input name="price" class="num" inputmode="decimal" value="${man ? esc(+man.price_per_kg) : ""}"></label>`;
    if (man) h += `<p class="mut">נשמר לאחרונה: <span class="num">${money(+man.price_per_kg)}</span> ב־<span class="num">${ymd(man.at)}</span>${man.source && man.source !== "manual" ? " (" + esc(man.source) + ")" : ""}</p>`;
    return h + `</fieldset>`;
  }
  async function ingScreen() {
    const [ings] = await Promise.all([ingredients(true), ingPrices().catch(() => null)]);
    $("#v").innerHTML = `<div class="rc"><p><a class="link" href="#recipes">← מתכונים</a></p><h2>רכיבים וערכים תזונתיים</h2>
      <input type="search" id="iq" placeholder="חיפוש רכיב, קוד או אלרגן"><button class="btn amber" id="inew">רכיב חדש</button>
      <div class="list" id="il"></div></div>`;
    const draw = () => {
      const q = $("#iq").value.trim();
      $("#il").innerHTML = ings.filter(i => !q || fuzzyHit([i.name, i.label_text, i.code, (i.allergens || []).join(" ")].join(" "), q)).map(i => {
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
      <label class="rc-chk"><input type="checkbox" name="gwm" ${i.ground_with_meat ? "checked" : ""}> ברירת מחדל כשמוסיפים למתכון: נטחן עם הבשר (בכל מתכון בוחרים שלב שילוב)</label>
      <fieldset class="rc-fs"><legend>ערכים ל־100 גרם</legend><div class="rc-nutin">${RC.NUT.map(([k, nm, u]) => `<label>${nm} <span class="mut">(${u})</span><input name="n_${k}" class="num" inputmode="decimal" value="${n[k] ?? ""}"></label>`).join("")}</div></fieldset>
      <fieldset class="rc-fs"><legend>מכיל</legend><div class="rc-alg">${chk("alg", i.allergens)}</div></fieldset>
      <fieldset class="rc-fs"><legend>עלול להכיל</legend><div class="rc-alg">${chk("may", i.may_contain)}</div></fieldset>
      ${isOwner() || ROLE === "manager" ? priceBox(i) : ""}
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
        const man = IPX && i.id && IPX.manual[i.id];
        let msg = "הרכיב נשמר";
        if (price && !(+price > 0)) throw new Error("מחיר לא תקין: " + price);
        if (price && !(man && Math.abs(+man.price_per_kg - +price) < 0.005)) {
          const {error} = await sb.from("ingredient_prices").insert({tenant_id: STORE.tenant_id, ingredient_id: id, price_per_kg: +price}); if (error) throw error;
          msg = "נשמר. מחיר ידני: " + money(+price) + " לק\"ג";
        }
        ING = null; closeSheet(); await ingScreen(); toast(msg);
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

  /* ---------- הכניסה למסך ---------- */
  async function main(arg) {
    $("#v").innerHTML = `<div class="rc2" id="rc2"><div class="empty">טוען…</div></div>`;
    await loadMeta();
    const fromCard = /^card=(\d{1,13})$/.exec(arg || "");
    if (!fromCard) { S.ret = null; S.retPlu = null; }
    if (!S.dirty) S.cur = null;                    // חזרה למסך עם שינויים שלא נשמרו (כפתור "אחורה") – העורך נשאר כמו שהיה
    if (fromCard) {                                // סעיף 3: #recipes:card=<plu> מכרטיס המוצר → חזרה ל-#products:<plu>:recipe
      const plu = fromCard[1];
      S.ret = `#products:${plu}:recipe`; S.retPlu = plu;
      if (S.cur && String(S.cur.plu || "") === plu) return render();
      let f = null;
      try { f = await rpc("recipe_for_plu", {p_tenant: STORE.tenant_id, p_plu: +plu}); } catch (e) { toast(e.message); }
      if (f && f.family_id) return openFam(f.family_id, f.card_name || "");
      S.cur = Object.assign(blank(), {plu, name: (f && f.card_name) || ""}); S.dirty = true;
      return render();
    }
    if (arg && !S.cur) {
      const p = S.m.products.find(x => x.family_id === arg || x.recipe_id === arg);
      if (p) return openFam(p.family_id, p.name);
    }
    render();
  }

  registerModule({key: "recipes", title: "מתכונים",
    desc: "מתכון לכל מוצר כמו באפליקציה: רכיבים, אריזה, עלויות (לבעלים), ערכים תזונתיים, הוראות ייצור, וריאציות וגרסאות קודמות.",
    view: async arg => {
      if (arg === "ing") return ingScreen();         // עריכת ערכים ואלרגנים של רכיב (לא היה באפליקציה – שם זה היה בגיליון)
      if (arg === "stations") return stationsScreen();
      return main(arg);
    }});
})();
