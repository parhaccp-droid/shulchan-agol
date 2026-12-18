/* שולחן עגול – נוסח הרכיבים במדבקה לפי ת״י 1145, מתוך המתכון (Label1145).
   מימוש אחד: רץ בדפדפן (מסך המתכונים) וב-node (tools\ing1145.js – לכלים ולבדיקות בחנות).
   הועבר 1:1 מ-tools\card_recipe_style.py from_recipe_1145 (08/12). הבדיקה cloud\tests\label_1145_parity.py
   מריצה את שניהם על כל המתכונים ומוודאת נוסח זהה.

   ההפרדה:
   - כאן – הכללים של התקן: סדר לפי משקל (§8.1), אחוז לרכיב שבשם המוצר (§8.3.1), "תבלינים" רק לתבלינים יבשים (§8.2.1),
     רכיב יחיד בלי אחוז, טחון מתובל = "בשר ושומן <סוג> (X%)".
   - בהגדרת הלקוח (style) – כל מה שנבחר אצל הלקוח: אילו רכיבים הם "תבלינים יבשים" (spice_names), שם תבלין קצר כשהוא בשם המוצר
     (spice_core), שמות לסימון (label_names, own_names), מילים של טחון מתובל (ground_words), רכיבים שמצטרפים לתבלינים,
     מים, רטבים, "מכיל:", מלח של הכשרה (kosher_salt) והחלטות למוצר מסוים (products).
     בלי הגדרה – כל רכיב בשמו, לפי המשקל, כמו שהתקן דורש. אין כאן שום דבר של לקוח מסוים.

   קלט: fromRecipe({name, plu, kosher, lines: [{name, kind, qty_kg, in_weight, label_text}]}, style)
     kind = meat | spice | vegetable | liquid | casing | packaging | other (כמו ingredients.kind בענן).
   פלט: {text: "רכיבים: … .", notes: [...], kosher_salt} או null כשאין משקל. */
"use strict";

const Label1145 = (function () {
  const DEFAULT_STYLE = {spice_names: [], spice_core: {}, label_names: {}, own_names: {}, ground_words: [],
    spices_group_extra: [], omit_water: false, compound: [], contains: {}, kosher_salt: false, products: {}};
  const SPECIES_WORDS = ["בקר", "עוף", "הודו", "כבש", "טלה", "אווז"];
  const PREFIX = "בוהלמש";

  function styleOf(s) {
    const o = {};
    Object.keys(DEFAULT_STYLE).forEach(k => { o[k] = s && s[k] != null ? s[k] : DEFAULT_STYLE[k]; });
    return o;
  }
  const num = v => { const x = parseFloat(String(v == null ? "" : v).trim()); return isNaN(x) ? null : x; };
  /* השוואת כתיב: בלי י/ו ורווחים (שפקה = שיפקה) */
  const sq = s => String(s).replace(/[יו\s]/g, "");
  /* round של Python – חצי לזוגי, על הערך הבינארי המדויק */
  function pyRound(x) {
    const f = Math.floor(x), d = x - f;
    if (d === 0.5) return f % 2 === 0 ? f : f + 1;
    return Math.round(x);
  }
  /* f"{x:.1f}" של Python: הערך המדויק, ובשוויון אמיתי (x×4 אי-זוגי) – לספרה זוגית */
  function fmt1(x) {
    const q = x * 4;
    if (Number.isInteger(q) && q % 2 === 1) {
      const lo = Math.floor(x * 10), hi = lo + 1;
      return ((lo % 2 === 0 ? lo : hi) / 10).toFixed(1);
    }
    return x.toFixed(1);
  }
  const words = pname => pname.split(/[\s()\-'"]+/).filter(Boolean).map(sq);

  /* סוג הבשר של רכיב: עוף / הודו / טלה / בקר (ברירת מחדל) */
  function spOf(name) {
    if (name.includes("עוף") || name.includes("פרגי")) return "עוף";
    if (name.includes("הודו") || name.includes("נקבה")) return "הודו";
    if (["כבש", "טלה", "לייה"].some(w => name.includes(w))) return "טלה";
    return "בקר";
  }

  /* כל המילים של שם התבלין מופיעות בשם המוצר; מותרת אות שימוש אחת לפני (בקינמון), לא חלק ממילה */
  function spiceInName(core, pname) {
    const W = words(pname);
    return core.split(/\s+/).filter(Boolean).every(t => {
      const s = sq(t);
      return W.some(wd => wd === s || (wd.length === s.length + 1 && PREFIX.includes(wd[0]) && wd.slice(1) === s));
    });
  }

  /* רכיב שמופיע בשם המוצר – מילה מול מילה. מילת סוג בשר נחשבת רק לרכיב בשר */
  function inName(label, pname, meat) {
    const skip = new Set(["בשר", "ושומן", "שומן", "טרי", "טרייה", "אבקת", "מרק"].concat(meat ? [] : SPECIES_WORDS));
    const toks = label.split(/[\s()\-]+/).filter(t => t.length >= 3 && !skip.has(t)).map(sq);
    const W = words(pname);
    return toks.some(t => W.some(wd => t === wd || (t.length >= 4 && wd.includes(t))));
  }

  function fromRecipe(input, styleIn) {
    const ST = styleOf(styleIn);
    const isGround = nm => ST.ground_words.some(w => nm.includes(w));
    const name = String(input.name || "").trim();
    const ov = Object.assign({}, (ST.products || {})[String(input.plu)] || {});
    const inc = (input.lines || []).filter(x => x.in_weight !== false);
    const q = x => num(x.qty_kg) || 0;
    const w = inc.reduce((a, x) => a + q(x), 0);
    if (!(w > 0)) return null;
    const pname = String(input.product_name || "") + " " + name;
    const nmOf = x => String(x.name || "").trim();
    const isMeat = x => x.kind === "meat";
    const labelName = x => (x.label_text && String(x.label_text).trim()) || ST.label_names[nmOf(x)] || nmOf(x);
    const hasSalt = inc.some(x => nmOf(x) === "מלח");
    const kosherSalt = !!ST.kosher_salt && !hasSalt && inc.some(isMeat);
    if (kosherSalt) ov.add_salt = true;
    const parts = new Map();                         // שם לסימון → כמות, בסדר ההופעה
    const add = (k, v) => parts.set(k, (parts.get(k) || 0) + v);
    const pop = k => { const v = parts.get(k); parts.delete(k); return v; };
    const meatLabels = new Set(), groundLabels = new Set(), spiceNamed = new Set();
    const ground = isGround(pname + " " + name);
    const plainGround = pname.includes("טחון") && !isGround(pname);
    const spiceSet = new Set(ST.spice_names);
    inc.forEach(x => {
      const nm = nmOf(x);
      let lab;
      if (x.kind === "casing") return;
      if (isMeat(x)) {
        const sp = spOf(nm);
        if (ov.meat_as) lab = ov.meat_as[sp] != null ? ov.meat_as[sp] : "בשר " + sp;
        else if (ground) lab = "__ground_" + sp;
        else if (plainGround) lab = "בשר " + (sp === "טלה" ? "כבש" : sp);
        else lab = labelName(x);
        meatLabels.add(lab);
      } else if (spiceSet.has(nm)) {
        const core = ST.spice_core[nm];
        lab = core && spiceInName(core, pname) ? core : "תבלינים";
        if (lab !== "תבלינים") spiceNamed.add(lab);
      } else {
        lab = (x.label_text && String(x.label_text).trim()) || ST.own_names[nm] || nm;
      }
      add(lab, q(x));
    });
    // טחון מתובל: "בשר ושומן <סוג>" / "שומן <סוג>" (שומן בלבד); נוסח אחד לכל רכיבי הבשר מהסוג – הוא קובע
    [...parts.keys()].filter(k => k.startsWith("__ground_")).forEach(k => {
      const sp = k.slice("__ground_".length);
      const ofSp = inc.filter(x => isMeat(x) && spOf(nmOf(x)) === sp);
      const lean = ofSp.some(x => !nmOf(x).includes("שומן"));
      let lab = (lean ? "בשר ושומן " : "שומן ") + sp;
      const lts = new Set(ofSp.map(x => (x.label_text && String(x.label_text).trim()) || null));
      if (lts.size === 1 && !lts.has(null)) lab = [...lts][0];
      const v = (parts.get(lab) || 0) + pop(k);
      parts.set(lab, v);
      meatLabels.delete(k); meatLabels.add(lab); groundLabels.add(lab);
    });
    // בחירות הלקוח: מצטרפים ל"תבלינים", מים, רוטב → רק מה שחובה להציג ממנו
    const styleNotes = [], keepAfter = [], contains = [], containsUnknown = [], containsFrom = [], mayContain = [], mayFrom = [];
    [...parts.keys()].forEach(lab => {
      const c = ST.contains[lab];
      if (c == null) return;
      if (c.allergens && c.allergens.length) { c.allergens.forEach(a => { if (!contains.includes(a)) contains.push(a); }); containsFrom.push(lab); }
      else containsUnknown.push(lab);
      // "עלול להכיל" מהאריזה של הרכיב (אפי 17/12)
      if (Array.isArray(c.may_contain) && c.may_contain.length) { c.may_contain.forEach(a => { if (!mayContain.includes(a)) mayContain.push(a); }); mayFrom.push(lab); }
    });
    let mayOnly = mayContain.filter(a => !contains.includes(a));
    [...parts.keys()].forEach(lab => {
      if (meatLabels.has(lab) || inName(lab, pname, false)) return;   // רכיב שבשם המוצר – תמיד בשמו ובאחוז
      if (ST.omit_water && lab === "מים") { pop(lab); styleNotes.push("מים – לא נכתבים (בחירת הלקוח)"); return; }
      const comp = ST.compound.find(c => (c.match || []).includes(lab));
      if (comp) {
        const v = (parts.get("תבלינים") || 0) + pop(lab); parts.set("תבלינים", v);
        (comp.keep || []).forEach(k => { if (!keepAfter.includes(k)) keepAfter.push(k); });
        styleNotes.push(lab + " → רק מה שחובה להציג (אלרגנים / תוספים); השאר בתבלינים");
        return;
      }
      if (ST.spices_group_extra.includes(lab)) {
        const v = (parts.get("תבלינים") || 0) + pop(lab); parts.set("תבלינים", v);
        styleNotes.push(lab + " → תבלינים (בחירת הלקוח)");
      }
    });
    const order = [...parts.entries()].map((e, i) => [e[0], e[1], i]).sort((a, b) => (b[1] - a[1]) || (a[2] - b[2]));
    const out = [], quid = [];
    order.forEach(([lab, qq]) => {
      let pct = pyRound(qq / w * 100);
      if (pct < 1) pct = fmt1(qq / w * 100).replace(/0+$/, "").replace(/\.$/, "") || "0";
      const gm = groundLabels.has(lab);
      if (order.length === 1) out.push(lab);
      else if (gm || spiceNamed.has(lab) || (lab !== "תבלינים" && inName(lab, pname, meatLabels.has(lab)))) {
        out.push(lab + " (" + pct + "%)");
        if (!gm) quid.push(lab);
      } else out.push(lab);
    });
    keepAfter.forEach(k => { if (!out.includes(k)) out.push(k); });
    if (ov.add_salt && !parts.has("מלח")) out.push("מלח");
    const text = "רכיבים: " + out.join(", ") + ".";
    // אפי 18/12: "מכיל" / "עלול להכיל" לא בתוך הרכיבים – רק בשורת האלרגנים הנפרדת (allergens_line)
    // אלרגן שכבר כתוב ברשימת הרכיבים (למשל שומשום מהרוטב) – לא "עלול להכיל"
    const shown = (styleIn && styleIn.warnings && styleIn.warnings.allergen_shown) || WARN.allergen_shown;
    mayOnly = mayOnly.filter(a => !(shown[a] || [a]).some(x => text.includes(x)));
    const allergensLine = [contains.length ? "מכיל: " + contains.join(", ") + "." : "",
                           mayOnly.length ? "עלול להכיל: " + mayOnly.join(", ") + "." : ""].filter(Boolean).join(" ");
    const notes = [];
    if (contains.length) notes.push("מכיל – מהאלרגנים של: " + containsFrom.join(", "));
    if (mayOnly.length) notes.push("עלול להכיל – מהאריזה של: " + mayFrom.join(", "));
    if (containsUnknown.length) notes.push("אלרגנים לא ידועים – ממתין לרכיבים מהאריזה: " + containsUnknown.join(", "));
    if (keepAfter.length) notes.push("נשמר כחובה מהרוטב: " + keepAfter.join(", "));
    if (styleNotes.length) notes.push("בחירות הלקוח: " + [...new Set(styleNotes)].join("; "));
    if (quid.length) notes.push("אחוז כי בשם: " + quid.join(", "));
    if (spiceNamed.size) notes.push("תבלין בשם המוצר – בשמו ובאחוז (אפי 08/12): " + [...spiceNamed].sort(cmpPy).join(", "));
    if (parts.has("תבלינים") && !parts.has("מלח") && !ov.add_salt) notes.push("אין מלח במתכון – לא נכתב (אולי בתוך תערובת התבלינים – שאלה 7)");
    if (inc.some(x => x.kind === "casing")) notes.push("מעי לא נכתב (כלל אפי)");
    if (ov.note) notes.push(ov.note);
    if (kosherSalt) notes.push("מלח בסוף – בשר מוכשר" + (input.kosher ? " (" + input.kosher + ")" : "") + ", אין מלח במתכון (כלל אפי 08/12)");
    else if (hasSalt && inc.some(isMeat)) notes.push("מלח במתכון – במקומו לפי המשקל, פעם אחת (אפי 08/12)");
    // allergens – אותו נוסח כמו card_recipe_style.py / recipe_calc בענן: "סויה, סלרי. עלול להכיל: חרדל"
    const allergens = contains.join(", ") + (mayOnly.length ? (contains.length ? ". עלול להכיל: " : "עלול להכיל: ") + mayOnly.join(", ") : "");
    return {text, notes, kosher_salt: kosherSalt, allergens, contains, may_contain: mayOnly, allergens_line: allergensLine};
  }
  /* sorted() של Python על מחרוזות – לפי נקודות הקוד */
  function cmpPy(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  /* ===== אזהרות לפני אישור הנוסח (לא משנות את הנוסח) – מפרט סשן ת״י 1145 (label_1145_warnings_16-12.json),
     אותו חישוב כמו tools\ingredients_from_recipes.py. הגדרת הלקוח יכולה להחליף כל רשימה (style.warnings). ===== */
  const WARN = {
    allergen_words: {"חיטה": "גלוטן (חיטה)", "סולת": "גלוטן (חיטה)", "פירורי לחם": "גלוטן (חיטה)", "קמח": "גלוטן (חיטה)",
      "ביצ": "ביצים", "חרדל": "חרדל", "סויה": "סויה", "שומשום": "שומשום", "טחינה": "שומשום",
      "סלרי": "סלרי", "חלב": "חלב", "גבינ": "חלב", "חמאה": "חלב", "אגוז": "אגוזים", "בוטנ": "בוטנים",
      "שקד": "אגוזים", "פיסטוק": "אגוזים", "דג": "דגים"},
    not_allergen: ["אגוז מוסקט טחון"],
    allergen_shown: {"גלוטן (חיטה)": ["חיטה", "גלוטן"], "ביצים": ["ביצ"], "שומשום": ["שומשום"], "אגוזים": ["אגוז", "שקד"],
      "בוטנים": ["בוטנ"], "דגים": ["דג"]},
    compound_words: ["אבקת", "מרק", "רוטב", "תבלין ל", "תבלין על", "ברביקיו", "חוויג", "קייג'ון", "ראס אל", "ממרח",
      "פירורי לחם", "פילדלפיה", "קארי", "שום גבישי"],
    name_fillings: {"חלווה": ["חלווה", "שומשום"], "טחינה": ["טחינה", "שומשום"], "חציל": ["חציל", ""],
      "גבינ": ["גבינה", "חלב"], "פטרי": ["פטריות", ""], "אורז": ["אורז", ""], "בצל": ["בצל", ""]}};
  /* input כמו ב-fromRecipe (+ allergens, on_label בשורה); text = הנוסח (אחרי תיקון הבעלים, אם תוקן). מחזיר [טקסט…] */
  function warnings(input, styleIn, text) {
    const ST = styleOf(styleIn), W = Object.assign({}, WARN, (styleIn && styleIn.warnings) || {});
    const lines = input.lines || [], nm = l => String(l.name || "").trim();
    const found = new Map(), unknown = [];
    lines.forEach(l => {
      if (l.on_label === false || l.kind === "casing") return;
      const n = nm(l), algs = Array.isArray(l.allergens) ? l.allergens : [];
      const addA = a => { if (!found.has(a)) found.set(a, new Set()); found.get(a).add(n); };
      algs.forEach(addA);
      if (!W.not_allergen.includes(n)) Object.keys(W.allergen_words).forEach(w => { if (n.includes(w) && !(w === "דג" && n.includes("דגנ"))) addA(W.allergen_words[w]); });
      if (l.kind !== "meat" && !algs.length && W.compound_words.some(w => n.includes(w)) && !unknown.includes(n)) unknown.push(n);
    });
    // האלרגן נחשב "כתוב" אם הוא ברכיבים או בשורת האלרגנים הנפרדת (אפי 18/12)
    const fr = fromRecipe(input, styleIn) || {};
    const t = (text == null ? fr.text || "" : String(text)) + " " + (fr.allergens_line || "");
    const out = [];
    const miss = [...found.entries()].filter(([a]) => !(W.allergen_shown[a] || [a]).some(w => t.includes(w)))
      .map(([a, src]) => a + " (מ־" + [...src].sort(cmpPy).join(", ") + ")");
    if (miss.length) out.push("אלרגן לא כתוב בנוסח: " + miss.join("; "));
    const styled = new Set(Object.keys(ST.contains)), own = n => ST.own_names[n] || n;
    const unk = unknown.filter(u => !styled.has(own(u)) && !(u in ST.contains));
    Object.keys(ST.contains).forEach(lab => {
      const c = ST.contains[lab];
      if (!(c.allergens && c.allergens.length) && lines.some(l => own(nm(l)) === lab)) out.push(lab + ": האלרגנים לא ידועים – לצלם את רשימת הרכיבים מהשקית");
    });
    if (unk.length) out.push("תערובת/רכיב מורכב בלי רשימת אלרגנים במסך הרכיבים – לבדוק מהאריזה: " + unk.join(", "));
    const pn = String(input.product_name || "").trim() || String(input.name || "");
    Object.keys(W.name_fillings).forEach(w => {
      const [what, alg] = W.name_fillings[w];
      if (pn.includes(w) && !lines.some(l => nm(l).includes(w))) out.push("בשם המוצר '" + what + "' ואין רכיב כזה במתכון" + (alg ? " (אלרגן: " + alg + ")" : ""));
    });
    // name_mismatch: מילת מילוי רק באחד השמות (המוצר בקופה / המתכון) – אולי זה לא המתכון הנכון
    const pos = String(input.product_name || "").trim(), rec = String(input.name || "").trim();
    if (pos && rec && Object.keys(W.name_fillings).some(w => pos.includes(w) !== rec.includes(w)))
      out.push("שם המתכון '" + rec + "' שונה משם המוצר בקופה '" + pos + "' – לבדוק שזה המתכון הנכון");
    return out;
  }

  /* מה מוצג לבעלים לפני שמירה: הנוסח שיחושב, ומה כתוב היום בכרטיס */
  const norm = t => String(t || "").replace(/\s+/g, " ").trim();
  function same(a, b) { return norm(a) === norm(b); }

  return {fromRecipe, warnings, WARN, same, spOf, inName, spiceInName, pyRound, fmt1, DEFAULT_STYLE};
})();

if (typeof module !== "undefined" && module.exports) module.exports = Label1145;
if (typeof window !== "undefined") window.Label1145 = Label1145;
