/* שולחן עגול – קטלוג מכירה (key: catalog).
   מסך עריכה: חיפוש, כרטיס מוצר עם תמונה ותיאור, הצגה/הסתרה, סידור בקטגוריה, "מה יראה הלקוח".
   קטלוגים לשיתוף: ללקוחות פרטיים / מסעדות / מבצעים – קישור, "שתף בוואטסאפ", קישור חדש, הפסקת שיתוף.
   הלוגיקה הטהורה (CatalogLogic) משותפת לעמוד ללקוח (catalog.html) ולבדיקות node (cloud/tests/catalog_logic.test.js).
   אין כאן שום דבר של לקוח מסוים – קטגוריות, טקסטים ומחירים הם נתונים. */
"use strict";
(function (root) {
  /* ================================================================= לוגיקה טהורה */
  const AUDIENCE = {private: "לקוחות פרטיים", restaurant: "מסעדות", promo: "מבצעים", other: "אחר"};

  const price = agorot => agorot == null || isNaN(+agorot) ? "" : "₪" + (Math.round(+agorot) / 100).toFixed(2);
  const unitLabel = u => u === "kg" ? "לק\"ג" : "ליח'";
  const qtyLabel = (q, u) => u === "kg" ? `${+(+q).toFixed(2)} ק"ג` : `${+q} יח'`;

  /* חיפוש בעברית: בלי ניקוד וגרשיים, אותיות סופיות = רגילות */
  const FINALS = {"ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ"};
  function norm(s) {
    return String(s == null ? "" : s).replace(/[֑-ׇ]/g, "").replace(/["'״׳`]/g, "")
      .replace(/[ךםןףץ]/g, c => FINALS[c]).replace(/\s+/g, " ").trim().toLowerCase();
  }

  function score(it, q) {
    if (!q) return 1;
    const t = norm(it.title), n = norm(q);
    if (String(it.plu) === q.trim()) return 100;
    let s = 0;
    if (t === n) s += 50; else if (t.startsWith(n)) s += 20; else if (t.includes(n)) s += 10;
    if (norm(it.category).includes(n)) s += 4;
    if (norm([].concat(it.tags || [], it.uses || []).join(" ")).includes(n)) s += 3;
    if (norm(it.description).includes(n) || norm(it.cut).includes(n)) s += 2;
    if (norm(it.store_name).includes(n)) s += 1;
    return s;
  }
  /* כל המילים צריכות להופיע (בכל שדה) */
  function search(items, q) {
    const words = norm(q).split(" ").filter(Boolean);
    if (!words.length) return items.slice();
    return items.map(it => {
      const hay = norm([it.title, it.category, it.description, it.cut, it.store_name, String(it.plu)]
        .concat(it.tags || [], it.uses || []).join(" "));
      if (!words.every(w => hay.includes(w))) return null;
      return [it, score(it, q)];
    }).filter(Boolean).sort((a, b) => b[1] - a[1] || (a[0].sales_rank || 1e9) - (b[0].sales_rank || 1e9)
      || String(a[0].title).localeCompare(String(b[0].title), "he")).map(x => x[0]);
  }

  /* קבוצות לפי קטגוריה: לפי סדר שהוגדר, אחר כך לפי א"ב. בתוך קטגוריה: sort ואז שם */
  function groupByCategory(items, order) {
    order = order || [];
    const m = new Map();
    items.forEach(it => { const c = it.category || "אחר"; if (!m.has(c)) m.set(c, []); m.get(c).push(it); });
    const pos = c => { const i = order.indexOf(c); return i < 0 ? 1e6 : i; };
    return [...m.keys()].sort((a, b) => pos(a) - pos(b) || a.localeCompare(b, "he"))
      .map(c => ({category: c, items: m.get(c).sort((a, b) => (a.sort || 0) - (b.sort || 0) || String(a.title).localeCompare(String(b.title), "he"))}));
  }

  /* מה יופיע בקטלוג לשיתוף – אותו סינון כמו catalog_public ב-SQL */
  function listItems(list, items) {
    const cats = list.categories && list.categories.length ? list.categories : null;
    return items.filter(it => it.visible && !it.missing_in_store
      && (!list.item_ids || list.item_ids.includes(it.id))
      && (!cats || cats.includes(it.category)));
  }

  /* מחיר בקטלוג: מחיר לרשימה → מחיר ידני → מחיר הקופה; מוסתר אם הקטלוג או המוצר מסתירים */
  function listPrice(list, it) {
    if (!list.show_prices || it.show_price === false) return null;
    const p = list.prices && list.prices[String(it.plu)];
    if (p != null && p !== "") return +p;
    return it.price_override != null ? +it.price_override : (it.pos_price != null ? +it.pos_price : (it.price != null ? +it.price : null));
  }

  /* סידור מחדש: מזיז מוצר אחד למעלה/למטה בתוך הקטגוריה. מחזיר [{id, sort}] רק למה שהשתנה */
  function move(catItems, id, dir) {
    const arr = catItems.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0));
    const i = arr.findIndex(x => x.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= arr.length) return [];
    [arr[i], arr[j]] = [arr[j], arr[i]];
    const out = [];
    arr.forEach((x, k) => { const s = (k + 1) * 10; if (x.sort !== s) out.push({id: x.id, sort: s}); });
    return out;
  }

  /* קישור ושיתוף. הטוקן אחרי # – לא נשלח לשרת האתר ולא נשמר ביומנים שלו */
  function shareUrl(pageUrl, token) {
    const base = String(pageUrl).split("#")[0].split("?")[0].replace(/[^/]*$/, "");
    return base + "catalog.html#t=" + encodeURIComponent(token);
  }
  function tokenFrom(loc) {
    const h = String(loc.hash || "").replace(/^#/, ""), s = String(loc.search || "").replace(/^\?/, "");
    for (const part of (h + "&" + s).split("&")) {
      const [k, v] = part.split("=");
      if (k === "t" && v && /^[A-Za-z0-9_-]{24,64}$/.test(decodeURIComponent(v))) return decodeURIComponent(v);
    }
    return null;
  }
  /* 050-1234567 → 972501234567 (וואטסאפ דורש בינלאומי בלי +) */
  function phoneIntl(p) {
    let d = String(p || "").replace(/[^\d]/g, "");
    if (!d) return "";
    if (d.startsWith("00")) d = d.slice(2);
    else if (d.startsWith("0")) d = "972" + d.slice(1);
    return d;
  }
  function waLink(text, phone) {
    const ph = phoneIntl(phone);
    return "https://wa.me/" + (ph ? ph : "") + "?text=" + encodeURIComponent(text);
  }
  function shareText(list, url, storeName) {
    const lines = [`*${list.name}*${storeName ? " – " + storeName : ""}`];
    if (list.intro) lines.push(list.intro);
    lines.push("", "לקטלוג: " + url);
    return lines.join("\n");
  }

  /* הזמנה מהעמוד ללקוח */
  const step = u => u === "kg" ? 0.5 : 1;
  function cartAdd(cart, plu, unit, dir) {
    const c = Object.assign({}, cart), cur = +(c[plu] || 0);
    const next = Math.max(0, Math.round((cur + dir * step(unit)) * 100) / 100);
    if (next) c[plu] = next; else delete c[plu];
    return c;
  }
  function cartLines(cart, items) {
    const by = {}; items.forEach(it => { by[String(it.plu)] = it; });
    return Object.keys(cart).filter(k => by[k] && cart[k] > 0).map(k => {
      const it = by[k], q = +cart[k];
      return {plu: it.plu, title: it.title, unit: it.unit, qty: q, total: it.price != null ? Math.round(it.price * q) : null};
    });
  }
  function orderText(cart, items, list) {
    const ls = cartLines(cart, items);
    if (!ls.length) return "";
    const known = ls.every(l => l.total != null);
    const sum = ls.reduce((a, l) => a + (l.total || 0), 0);
    const out = [`שלום${list && list.store ? " " + list.store : ""}, אני רוצה להזמין:`];
    ls.forEach(l => out.push(`• ${l.title} – ${qtyLabel(l.qty, l.unit)}`));
    if (known && sum) out.push("", `סה"כ משוער: ${price(sum)} (לפי שקילה בפועל)`);
    return out.join("\n");
  }

  /* מוצר מהחנות → טיוטה בקטלוג (ללקוח חדש בלי ייבוא): כל מה שידוע, מוסתר עד שבודקים */
  function draftFromProduct(p) {
    const s = p.store || {}, pos = p.pos || {};
    const name = s.name || pos.name_short || String(p.plu);
    return {plu: p.plu, title: String(name).slice(0, 120), category: (s.group || "אחר").trim() || "אחר",
      unit: pos.weighable === true || pos.weighable === 1 || pos.weighable === "1" ? "kg" : "unit",
      visible: false, status: "draft"};
  }

  /* כרטיס מוצר – אותו HTML במסך העריכה ("מה יראה הלקוח") ובעמוד ללקוח */
  function cardHtml(it, opt, esc) {
    opt = opt || {};
    const e = esc || (s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c])));
    const pr = opt.price !== undefined ? opt.price : it.price;
    const img = it.image || it.image_url;
    const badges = [];
    if (it.best_seller) badges.push(`<span class="cg-b best">רב מכר</span>`);
    if (it.storage) badges.push(`<span class="cg-b ${it.storage === "קפוא" ? "frz" : "frs"}">${e(it.storage)}</span>`);
    if (it.kosher) badges.push(`<span class="cg-b">${e(it.kosher)}</span>`);
    const more = (it.ingredients || it.allergens) ? `<details class="cg-more"><summary>רכיבים ואלרגנים</summary>
        ${it.ingredients ? `<p><b>רכיבים:</b> ${e(it.ingredients)}</p>` : ""}${it.allergens ? `<p><b>אלרגנים:</b> ${e(it.allergens)}</p>` : ""}</details>` : "";
    const add = opt.order ? `<div class="cg-add" data-plu="${e(it.plu)}">${opt.qty ? `<button type="button" class="cg-q" data-d="-1" aria-label="פחות">−</button><b class="num">${e(qtyLabel(opt.qty, it.unit))}</b><button type="button" class="cg-q" data-d="1" aria-label="עוד">+</button>`
        : `<button type="button" class="cg-q wide" data-d="1">הוסף להזמנה</button>`}</div>` : "";
    return `<article class="cg-card${it.available === false ? " out" : ""}">
      <div class="cg-img${img ? "" : " noimg"}">${img ? `<img src="${e(img)}" alt="${e(it.title)}" loading="lazy">` : `<span class="cg-ph" aria-hidden="true">${e(it.title)}</span>`}</div>
      <div class="cg-body">
        <div class="cg-badges">${badges.join("")}</div>
        <h4 class="cg-t">${e(it.title)}</h4>
        ${it.description ? `<p class="cg-d">${e(it.description)}</p>` : ""}
        ${(it.uses || []).length ? `<p class="cg-u">${(it.uses || []).map(u => `<span>${e(u)}</span>`).join("")}</p>` : ""}
        ${more}
        <div class="cg-foot">${it.available === false ? `<span class="cg-out">אזל כרגע</span>` : pr != null ? `<span class="cg-p num">${price(pr)}</span><span class="cg-pu">${unitLabel(it.unit)}</span>` : `<span class="cg-pu">מחיר בתיאום</span>`}</div>
        ${it.available === false ? "" : add}
      </div></article>`;
  }

  /* ================================================================= כרטיס מוצר מלא (מסך "מוצרים") – לוגיקה טהורה
     המקור: product_copy (pos = קופה, store = מסד המוצרים בחנות, cloud = רכיבים/אלרגנים/ערכים), והדוחות שהסוכן שולח:
     scales_<משקל>, packers_<מכונה>(+_1.._n), tags, catalog_meta. העריכה = הצעת product_edit → אישור הבעלים → החנות. */
  const NUTRITION = ["אנרגיה", "שומנים", "שומן רווי", "טראנס", "כולסטרול", "נתרן", "פחמימות", "סוכרים", "סיבים תזונתיים", "חלבונים"];
  // זהה ל-core/product_edit.FIELDS בסוכן ול-private.product_edit_check (0110)
  const CARD_FIELDS = [
    {k: "full_name", he: "שם מלא", kind: "text", max: 120, src: ["store", "full_name_own"], hint: "ריק = השם המלא מהקופה"},
    {k: "group_no", he: "קבוצה", kind: "group", src: ["store", "group"]},
    // 1.1.98 + 0397: "חלק אור" (במכשירים כמו חלק – אותו פורמט ולוגו). מוצג רק כשהחנות כבר מכירה אותו (catalog_meta של 1.1.98)
    {k: "kosher", he: "כשרות", kind: "seg", opts: ["חלק", "כשר", "חלק אור", ""], src: ["store", "kosher"],
     needs: {"חלק אור": m => !!m && "esl_overrides" in m}},
    {k: "storage", he: "טרי / קפוא", kind: "seg", opts: ["טרי", "קפוא", ""], src: ["store", "storage"]},
    {k: "prep", he: "סוג מוצר", kind: "seg", opts: ["גולמי", "מתובל", "טחון", "טחון מתובל", ""], src: ["store", "prep"]},
    // 0330 (08/12): שדה של הענן, כמו הרכיבים – נשמר גם למוצר שקיים רק בקופה
    {k: "fat_level", he: "רמת שומן", kind: "seg", opts: ["נמוכה", "בינונית", "רגילה", "גבוהה", ""], src: ["cloud", "fat_level"]},
    {k: "use_by_days", he: "תוקף במשקלים", kind: "days", src: ["store", "use_by_own"], hint: "ריק = לפי הכללים · 0 = בלי \"לשימוש עד\""},
    {k: "packer_use_by_days", he: "תוקף במכונות האריזה", kind: "days", src: ["store", "packer_use_by"]},
    // 0331 (08/12): "עדיף להשתמש לפני סוף" – אפשרות של הלקוח. מוצג רק כשהחנות שולחת את השדה (catalog.allow_best_before)
    {k: "date_style", he: "סגנון התאריך", kind: "seg", opts: ["לשימוש עד", "עדיף להשתמש לפני סוף", ""], src: ["store", "date_style"], optional: true,
     hint: "עדיף להשתמש לפני סוף = חודש ושנה בלבד (מתאים לקפוא). במשקלים – בלי תאריך עד שיהיה פורמט חודש/שנה"},
    {k: "pack_date", he: "תאריך אריזה במדבקה", kind: "bool", src: ["store", "pack_date"]},
    {k: "pack_time", he: "שעת אריזה במדבקה", kind: "bool", src: ["store", "pack_time"]},
    {k: "tray_id", he: "מגש", kind: "tray", src: ["store", "tray_id"]},
    // 1.1.104 (18/12): גודל מנה / מנות במגש. מוצג רק כשהחנות שולחת את השדות. "מהמתכון" = שווה לווריאציה במתכון (portion_g / units_per_pack)
    {k: "portion_g", he: "גודל מנה (גרם)", kind: "int", min: 1, max: 99999, src: ["store", "portion_g"], optional: true, recipeKey: "portion_g", hint: "ריק = לא ידוע"},
    {k: "portions_per_tray", he: "מנות במגש", kind: "int", min: 1, max: 999, src: ["store", "portions_per_tray"], optional: true, recipeKey: "units_per_pack", hint: "ריק = לא ידוע"},
    {k: "storage_text", he: "הוראות אחסון", kind: "text", max: 200, src: ["store", "storage_text"]},
    {k: "ingredients", he: "רכיבים", kind: "area", max: 3000, src: ["cloud", "ingredients"]},
    {k: "allergens", he: "אלרגנים", kind: "text", max: 500, src: ["cloud", "allergens"]},
    {k: "nutrition", he: "ערכים תזונתיים ל־100 גרם", kind: "nutrition", src: ["cloud", "nutrition"]},
    // כרטיס מוצר אחד (16/12, מבנה הנתונים שלב 1): סימונים שמזינים את מנוע הכללים. עד שהמחשב בחנות שולח אותם ב-store – נעולים.
    {k: "thawed", he: "מופשר", kind: "bool", src: ["store", "thawed"], stage1: true, hint: "10 ימים מההפשרה + שני הכיתובים. \"טרי\" בשם חוסם שליחה"},
    {k: "pack_kind", he: "אריזה", kind: "seg", opts: ["retail", "block", ""], labels: {retail: "קמעונאי (מנות)", block: "גוש"}, src: ["store", "pack_kind"], stage1: true},
    {k: "species", he: "סוג בשר", kind: "seg", opts: ["בקר", "כבש", "עוף", "הודו", "אווז", "דגים", "אחר", ""], src: ["store", "species"], stage1: true},
    {k: "cut_class", he: "סוג נתח", kind: "seg", opts: ["רגיל", "אחורי", "כבד", "לב", "מוח", "אשכים", "חלקי פנים", ""], aliases: {"פנים": "חלקי פנים", "חלק פנים": "חלקי פנים", "נתח אחורי": "אחורי"}, src: ["store", "cut_class"], stage1: true, hint: "אחורי → \"נוקר\"; כבד / לב → \"לא מוכשר – לצלייה בלבד\""},
    {k: "has_ground", he: "יש בו טחון / שומן טחון", kind: "bool", src: ["store", "has_ground"], stage1: true},
    {k: "dry_aged", he: "יישון יבש", kind: "bool", src: ["store", "dry_aged"], stage1: true},
    {k: "no_use_by", he: "בלי תוקף – רק יום שחיטה", kind: "bool", src: ["store", "no_use_by"], stage1: true},
    {k: "use_by_override", he: "חריגה מהכלל בתוקף", kind: "override", src: ["store", "use_by_override"], stage1: true, hint: "ריק = לפי הכלל. החריגה מסומנת בכרטיס"},
    {k: "sentences", he: "משפטים שנבחרו ידנית", kind: "sentences", src: ["store", "sentences"], stage1: true, hint: "בלי בחירה – הכלל קובע"},
    // סעיף 6 (18/12): רק כשהלקוח הדליק בסוכן (catalog_meta.scale_print_details, 1.1.100); בפר בקר כבוי – לא מוצג
    {k: "print_details_scale", he: "להדפיס במשקל גם ערכים תזונתיים ורכיבים", kind: "bool", src: ["store", "print_details_scale"], needMeta: "scale_print_details", optional: true,
      hint: "מסומן = המשקל מדפיס את המוצר בפורמט עם ערכים ורכיבים. רק כשסוג המוצר דורש ערכים"}];
  /** באיזו לשונית כל שדה. "top" = הפרטים הראשיים מעל הלשוניות, "marks" = סימונים לכללים (נפתח מתחת לפרטים) */
  const FIELD_TAB = {full_name: "top", group_no: "top", kosher: "top", storage: "top", prep: "top", fat_level: "top",
    thawed: "marks", pack_kind: "marks", species: "marks", cut_class: "marks", has_ground: "marks", dry_aged: "marks",
    use_by_days: "useby", packer_use_by_days: "useby", date_style: "useby", pack_date: "useby", pack_time: "useby", no_use_by: "useby", use_by_override: "useby",
    tray_id: "tray", portion_g: "tray", portions_per_tray: "tray", storage_text: "text", sentences: "text", ingredients: "ingr", allergens: "ingr", nutrition: "ingr", print_details_scale: "scale"};
  const TABS = [["recipe", "מתכון"], ["scale", "מדבקות משקל"], ["packer", "מכונות אריזה"], ["carton", "עמדת קרטונים"], ["text", "מלל"], ["ingr", "רכיבים ואלרגנים"],
    ["variants", "וריאציות"], ["tray", "מגש"], ["useby", "תוקף"], ["tag", "תג"], ["history", "היסטוריה"]];

  function parseJson(v) {
    if (v == null || v === "") return null;
    if (typeof v === "object") return v;
    try { return JSON.parse(v); } catch (e) { return null; }
  }
  /** ערך השדה מכרטיס המוצר. known=false: הסוכן בחנות עוד לא שולח את השדה (לפני 1.1.38) – לא עורכים אותו. */
  // 0330: מוצר שקיים רק בקופה (store.source = "pos") – אין לו שדות בחנות. טרי/קפוא נשמר לו בענן (למלאי ולחבר, לא למכשירים).
  const POS_ONLY_CLOUD = {storage: ["cloud", "storage"]};
  const NONE_WORDS = ["none", "בלי", "ללא"];   // חריגה בתוקף "בלי תאריך" (card_rules._override_days)
  const isPosOnly = p => ((p && p.store) || {}).source === "pos";
  function fieldValue(p, f) {
    if (isPosOnly(p) && POS_ONLY_CLOUD[f.k]) f = Object.assign({}, f, {src: POS_ONLY_CLOUD[f.k]});
    const box = (p && p[f.src[0]]) || {};
    if (f.src[0] === "store" && !(f.src[1] in box)) return {known: false, value: null};
    let v = box[f.src[1]];
    if (f.kind === "nutrition") v = parseJson(v) || {};
    if (f.kind === "override") { const o = parseJson(v) || {}, one = x => x == null || x === "" ? null : NONE_WORDS.includes(String(x).trim()) ? "none" : Number(x); v = {packer: one(o.packer), scale: one(o.scale)}; if (v.packer == null && v.scale == null) v = null; }
    if (f.kind === "sentences") v = (parseJson(v) || []).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
    if (f.kind === "bool") v = v == null ? null : !!v;
    if (f.kind === "seg" || f.kind === "text" || f.kind === "area") v = v == null ? "" : String(v);
    if (f.aliases && f.aliases[v]) v = f.aliases[v];   // ערך ישן ("חלקי פנים") = הערך של המנוע ("פנים") – כמו CUT_ALIASES ב-card_rules.py
    if (f.kind === "days" || f.kind === "group" || f.kind === "tray" || f.kind === "int") v = v === "" || v == null ? null : Number(v);
    return {known: true, value: v};
  }
  /** ערך מהטופס → הערך שנשלח (כמו normalize בסוכן). שגיאה → {error}. */
  function formValue(f, raw) {
    if (f.kind === "text" || f.kind === "area") {
      const s = String(raw == null ? "" : raw).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
      return s.length > f.max ? {error: `עד ${f.max} תווים`} : {value: s};
    }
    if (f.kind === "seg") return f.opts.includes(raw || "") ? {value: raw || ""} : {error: "ערך לא מוכר"};
    if (f.kind === "days") {
      if (raw === "" || raw == null) return {value: null};
      const d = Number(raw);
      return Number.isInteger(d) && d >= 0 && d <= 999 ? {value: d} : {error: "ימים: מספר שלם 0–999"};
    }
    if (f.kind === "int") {
      if (raw === "" || raw == null) return {value: null};
      const d = Number(raw);
      return Number.isInteger(d) && d >= f.min && d <= f.max ? {value: d} : {error: `מספר שלם ${f.min}–${f.max}`};
    }
    if (f.kind === "bool") return {value: !!raw};
    if (f.kind === "group" || f.kind === "tray") {
      if (raw === "" || raw == null) return f.kind === "tray" ? {value: null} : {error: "לבחור קבוצה"};
      return {value: Number(raw)};
    }
    if (f.kind === "nutrition") {
      const out = {};
      for (const k of NUTRITION) { const s = String((raw || {})[k] == null ? "" : raw[k]).trim(); if (s) out[k] = s.slice(0, 40); }
      return {value: out};
    }
    if (f.kind === "override") {
      const o = {};
      for (const w of ["packer", "scale"]) {
        const s = String((raw || {})[w] == null ? "" : raw[w]).trim();
        if (s === "") { o[w] = null; continue; }
        if (NONE_WORDS.includes(s)) { o[w] = "none"; continue; }   // 1.1.93: "none" = בלי תאריך
        const d = Number(s);
        if (!Number.isInteger(d) || d < 0 || d > 999) return {error: "ימים: מספר שלם 0–999"};
        o[w] = d;
      }
      return {value: o.packer == null && o.scale == null ? null : o};
    }
    if (f.kind === "sentences") return {value: [...new Set((raw || []).map(Number).filter(Number.isInteger))].sort((a, b) => a - b)};
    return {error: "שדה לא מוכר"};
  }
  const sameVal = (f, a, b) => f.kind === "nutrition" ? JSON.stringify(sortObj(a || {})) === JSON.stringify(sortObj(b || {}))
    : f.kind === "override" ? JSON.stringify(a || null) === JSON.stringify(b || null)
    : f.kind === "sentences" ? JSON.stringify(a || []) === JSON.stringify(b || [])
    : (a == null || a === "") && (b == null || b === "") ? true : f.kind === "bool" ? !!a === !!b : String(a) === String(b);
  function sortObj(o) { const r = {}; Object.keys(o).sort().forEach(k => { r[k] = o[k]; }); return r; }
  function showVal(f, v, meta) {
    if (v == null || v === "" || (f.kind === "nutrition" && !Object.keys(v || {}).length) || (f.kind === "sentences" && !v.length)) {
      return f.k === "use_by_days" || f.kind === "override" || f.kind === "sentences" ? "לפי הכללים" : f.k === "full_name" ? "מהקופה" : "ריק";
    }
    if (f.kind === "override") return [v.packer != null && `מכונות האריזה ${ovrHe(v.packer)}`, v.scale != null && `משקלים ${ovrHe(v.scale)}`].filter(Boolean).join(" · ");
    if (f.kind === "sentences") return `${v.length} ${v.length === 1 ? "משפט" : "משפטים"}`;
    if (f.kind === "seg" && f.labels && f.labels[v]) return f.labels[v];
    if (f.kind === "bool") return v ? "כן" : "לא";
    if (f.kind === "days") return v === 0 ? "בלי" : `${v} ימים`;
    if (f.kind === "int") return f.k === "portion_g" ? `${v} ג׳` : String(v);
    if (f.kind === "group") { const n = meta && meta.groups && meta.groups[String(v)]; return n ? `${v} · ${n}` : String(v); }
    if (f.kind === "tray") { const t = meta && (meta.trays || []).find(x => x.id === v); return t ? t.name : String(v); }
    if (f.kind === "nutrition") return Object.entries(v).map(([k, x]) => `${k} ${x}`).join(", ");
    const s = String(v); return s.length > 60 ? s.slice(0, 60) + "…" : s;
  }
  /** form: {שדה: ערך גולמי}. מחזיר {fields: {שדה: ערך}, changes: [{field, he, from, to}], errors: {שדה: למה}} */
  function cardDiff(p, form, meta) {
    const fields = {}, changes = [], errors = {};
    for (const f of CARD_FIELDS) {
      if (!(f.k in form)) continue;
      const cur = fieldValue(p, f);
      if (!cur.known) continue;
      const nv = formValue(f, form[f.k]);
      if (nv.error) { errors[f.k] = nv.error; continue; }
      if (sameVal(f, cur.value, nv.value)) continue;
      fields[f.k] = nv.value;
      changes.push({where: "מסד המוצרים", field: f.he, key: f.k, from: showVal(f, cur.value, meta), to: showVal(f, nv.value, meta)});
    }
    // רמת שומן – רק לטחון / טחון מתובל, טרי או קפוא (אפי 16/12)
    if (!errors.fat_level) {
      const prep = "prep" in form ? form.prep : (p.store || {}).prep;
      const fat = "fat_level" in fields ? fields.fat_level : fieldValue(p, CARD_FIELDS.find(f => f.k === "fat_level")).value;
      if (fat && !fatApplies(prep)) errors.fat_level = "רמת שומן רק לטחון או טחון מתובל – לנקות אותה או לשנות את סוג המוצר";
    }
    return {fields, changes, errors};
  }
  /** רמת שומן שייכת רק לטחונים (טחון / טחון מתובל), טריים או קפואים – אפי 16/12 */
  const GROUND_PREP = ["טחון", "טחון מתובל"];
  function fatApplies(prep) { return GROUND_PREP.includes(prep || ""); }
  /** על אילו מכשירים השינוי משפיע (להסבר בכרטיס "מה ישתנה"). where: {scales:[], packers:[], tags:n, eslName} */
  function cardEffects(fields, where, meta) {
    const out = [], ks = Object.keys(fields || {});
    const sc = (where.scales || []).join(" · "), pk = (where.packers || []);
    const toScale = ["full_name", "group_no", "kosher", "storage", "prep", "use_by_days", "pack_date", "pack_time", "tray_id", "date_style"];
    if (sc && ks.some(k => toScale.includes(k))) out.push({where: `משקל ${sc}`, what: "מתעדכן לבד בסבב הבא (גיבוי לפני כתיבה, אימות אחרי). כשרות / אחסון / סוג מוצר משנים פורמט ותוקף לפי הכללים."});
    if (ks.includes("group_no") && meta && meta.device_groups) {
      const g = Number(fields.group_no);
      for (const s of (meta.scales || [])) {
        const inNew = (meta.device_groups[s] || []).includes(g), inNow = (where.scales || []).includes(s);
        if (inNew !== inNow) out.push({where: `משקל ${s}`, what: inNew ? "המוצר ייכנס למשקל (הקבוצה החדשה משויכת אליו)" : "המוצר ייצא מהמשקל (הקבוצה החדשה לא משויכת אליו)"});
      }
    }
    if (where.tags && ks.some(k => (k === "full_name" && where.eslName === "full") || k === "group_no")) out.push({where: `תגים (${where.tags})`, what: "מתעדכנים לבד מהמסד"});
    if (pk.length && ks.some(k => ["full_name", "packer_use_by_days", "kosher", "date_style"].includes(k))) out.push({where: `מכונת אריזה ${pk.join(" · ")}`, what: "לא מתעדכנת לבד – אחרי השמירה אפשר לעדכן את הפריט במכונה (החבר → מכונות אריזה)"});
    if (sc && ks.includes("print_details_scale")) out.push({where: `משקל ${sc}`, what: fields.print_details_scale ? "המוצר יודפס בפורמט עם ערכים ורכיבים (בסבב הבא, גיבוי לפני)" : "המוצר חוזר לפורמט הרגיל, בלי ערכים ורכיבים"});
    if (ks.some(k => ["ingredients", "allergens", "nutrition", "storage_text", "fat_level"].includes(k))) out.push({where: "מסד המוצרים", what: "נשמר למדבקות עם רכיבים / ערכים. המשקלים לא מדפיסים אותם היום."});
    if (ks.some(k => k === "portion_g" || k === "portions_per_tray")) out.push({where: "מסד המוצרים", what: "גודל המנה / מספר המנות נשמר בכרטיס. אף מכשיר לא משתנה."});
    const marks = ["thawed", "pack_kind", "species", "cut_class", "has_ground", "dry_aged", "no_use_by", "use_by_override", "sentences"];
    if (ks.some(k => marks.includes(k))) out.push({where: "מנוע הכללים", what: "התוקף, הכשרות, האחסון והאלרגנים מחושבים מחדש. מה שמשתנה במכשירים – בכרטיס \"מה ישתנה\" נפרד, לפני כל שליחה."});
    return out;
  }

  /* ---------- כרטיס מוצר אחד (16/12): מה המכשיר מדפיס מול מה שבכרטיס ---------- */
  const flat = x => String(x == null ? "" : x).replace(/[\s‎‏]+/g, " ").trim();
  const tight = x => flat(x).replace(/[\s.,·:;\-–°"'״׳()]/g, "");          // שם בשתי שורות במכונה נשבר באמצע מילה
  const daysHe = d => d == null || d === "" ? "בלי" : `${d} ${+d === 1 ? "יום" : "ימים"}`;
  const ovrHe = d => d === "none" ? "בלי תאריך" : `${d} ${+d === 1 ? "יום" : "ימים"}`;   // חריגה בתוקף (כמו _override_days במנוע)
  /** הטקסטים שהמכונה מדפיסה לפריט: [{k, he, no, text}] מתוך המילון packers_<m>_texts */
  const TXT_KINDS = [["s", "spm", "הודעה מיוחדת"], ["s2", "spm2", "הודעה 2"], ["s3", "spm3", "הודעה 3"], ["c2", "cmn2", "שם שני"], ["g", "ing", "רכיבים"]];
  function machineTexts(h, dic) {
    const out = [], t = (h && h.texts) || {};
    dic = dic || {};
    for (const [k, d, he] of TXT_KINDS) if (t[k] != null) out.push({k, he, no: t[k], text: ((dic[d] || {})[String(t[k])]) ?? null});
    for (const [n, no] of Object.entries(t.x || {}).sort((a, b) => +a[0] - +b[0])) out.push({k: "x" + n, he: `טקסט ${n}`, no, text: ((dic.cmt || {})[String(no)]) ?? null});
    return out;
  }
  /** הבדלים בין הכרטיס למכשירים: {מפתח: [{field, card, dev}]}. מפתח = "202" או "012 · פריט 512".
      משווים רק מה שידוע בשני הצדדים, כדי לא להתריע על מה שלא נקרא. */
  function deviceDiffs(p, scH, pkH, texts) {
    const s = (p && p.store) || {}, out = {};
    // take = מה לכתוב בטופס הכרטיס כדי "לקבל מהמכשיר לכרטיס" (רק שדות שהכרטיס עורך)
    const add = (key, field, card, dev, take) => (out[key] = out[key] || []).push(Object.assign({field, card, dev}, take ? {take} : {}));
    for (const h of scH || []) {
      if (s.name && h.name && tight(h.name) !== tight(s.name)) add(h.machine, "שם", s.name, h.name, {k: "full_name", v: flat(h.name)});
      if (s.label_fmt && h.fmt && String(h.fmt) !== String(s.label_fmt)) add(h.machine, "פורמט", s.label_fmt, h.fmt);
      if ("use_by" in s && (s.use_by || null) !== (h.use_by || null)) add(h.machine, "תוקף", daysHe(s.use_by), daysHe(h.use_by), {k: "use_by_days", v: h.use_by == null ? 0 : +h.use_by});
      if (s.group != null && h.group != null && +s.group !== +h.group) add(h.machine, "קבוצה", s.group, h.group, {k: "group_no", v: +h.group});
    }
    const many = {};
    (pkH || []).forEach(h => { many[h.machine] = (many[h.machine] || 0) + 1; });
    for (const h of pkH || []) {
      const key = many[h.machine] > 1 ? `${h.machine} · פריט ${h.item}` : h.machine;
      if (s.name && h.name && tight(h.name) !== tight(s.name)) add(key, "שם", s.name, h.name, {k: "full_name", v: flat(h.name)});
      if (s.packer_use_by != null && h.use_by != null && +s.packer_use_by !== +h.use_by) add(key, "תוקף", daysHe(s.packer_use_by), daysHe(h.use_by), {k: "packer_use_by_days", v: +h.use_by});
      if (s.kosher && h.kosher && flat(s.kosher) !== flat(h.kosher)) add(key, "כשרות", s.kosher, h.kosher, ["חלק", "כשר"].includes(flat(h.kosher)) ? {k: "kosher", v: flat(h.kosher)} : null);
      // הוראות האחסון לא נבדקות כאן: ב-012 ההודעה המיוחדת (SPM0) מחזיקה בפועל את רמת השומן ("רמת שומן רגילה"),
      // והאחסון מגיע מטקסטי הפורמט (CMT0). ההשוואה תיכנס עם ספריית המשפטים (שלב 4), כשידוע איזה טקסט הוא האחסון.
    }
    return out;
  }
  /** תוצאת מנוע הכללים (שלב 4). הממשק: side-session-notes "כרטיס מוצר – ממשק בין המסך למנוע הכללים".
      1) store.rules – הסוכן חישב בחנות; 2) window.CardRules.evaluate(p, ctx); 3) null = עוד לא מחובר. */
  function rulesOf(p, ctx) {
    const s = (p && p.store) || {};
    if (s.rules && typeof s.rules === "object") return {from: "store", r: normRules(s.rules)};
    const CR = root.CardRules;
    if (CR && typeof CR.evaluate === "function") {
      try { return {from: "web", r: normRules(CR.evaluate(p, ctx || {}) || {})}; } catch (e) { return {from: "error", r: {}, error: String((e && e.message) || e)}; }
    }
    return null;
  }
  const DEV_HE = {packer: "מכונות האריזה", scale: "משקלים", esl: "תגים"};
  /** התוצאה כמו שהסוכן 1.1.93 שולח (card_rules.compact: v, use_by.{packer,scale}.{days,none,anchor,text_he,rule_label,source},
      labels.{packer,scale}: [טקסט], blocks: [{level, devices, msg}], exceptions: [טקסט], contains) → המבנה שהמסך מציג.
      גם המבנה הראשון של הממשק (version, sentences, blocks/warns כטקסט) עובר כמו שהוא. */
  function normRules(r) {
    r = r || {};
    const out = Object.assign({}, r);
    out.version = r.version || r.v || "";
    const ub = {};
    Object.entries(r.use_by || {}).forEach(([d, u]) => { u = u || {};
      ub[d] = Object.assign({}, u, {rule: u.rule_label || (typeof u.rule === "string" ? u.rule : "") || (u.source === "unmatched" ? "אין כלל שמתאים" : "")}); });
    out.use_by = ub;
    const devs = list => { const l = (list || []).filter(d => DEV_HE[d]); return l.length && l.length < 2 ? ` (${l.map(d => DEV_HE[d]).join(", ")})` : ""; };
    const txt = b => typeof b === "string" ? b : `${(b && b.msg) || ""}${devs(b && b.devices)}`;
    const objs = (r.blocks || []).filter(b => b && typeof b === "object");
    out.blocks = (r.blocks || []).filter(b => typeof b === "string").concat(objs.filter(b => b.level === "block").map(txt));
    out.warns = (r.warns || []).map(txt).concat(objs.filter(b => b.level !== "block").map(txt));
    if (!r.sentences && r.labels) {          // משפט שמופיע בשני המכשירים – פעם אחת
      const seen = new Map();
      Object.entries(r.labels).forEach(([d, l]) => (l || []).forEach(t => { const x = seen.get(t) || {text: t, source: "rule", devices: []}; x.devices.push(d); seen.set(t, x); }));
      out.sentences = [...seen.values()].map(x => Object.assign(x, {rule: x.devices.length < 2 ? DEV_HE[x.devices[0]] || "" : ""}));
    }
    if (!r.allergens && r.contains) out.allergens = {contains: r.contains};
    out.exceptions = (r.exceptions || []).map(x => typeof x === "string" ? x : (x && x.msg) || "");
    return out;
  }
  const FROM_HE = {slaughter: "מיום השחיטה", pack: "מיום האריזה", thaw: "מיום ההפשרה", grind: "מיום הטחינה"};
  function useByText(u) {
    if (!u) return "";
    if (u.text_he) return u.text_he;       // 1.1.93: הנוסח מהמנוע
    if (u.none || u.days === 0) return "בלי \"לשימוש עד\"";
    if (u.days == null) return "";
    return `${daysHe(u.days)}${u.from && FROM_HE[u.from] ? " " + FROM_HE[u.from] : ""}`;
  }
  function reportJson(r) { try { return r && r.body && JSON.parse(r.body.text); } catch (e) { return null; } }
  /** מה יש במשקלים: [{machine, label, fmt, group, use_by, name}] */
  function scalesOf(plu, snaps) {
    const out = [];
    for (const [m, s] of Object.entries(snaps || {})) {
      const row = ((s && s.products) || []).find(r => String(r[0]) === String(plu));
      if (row) out.push({machine: m, label: s.label || "", fmt: row[1], group: row[2], use_by: row[3], name: row[4]});
    }
    return out.sort((a, b) => a.machine.localeCompare(b.machine));
  }
  /** משקלים זהים (אותו פורמט, אותו שם ותוקף, אותה הגדרת פורמט) = תצוגה אחת */
  function previewGroups(hits, snaps) {
    const g = new Map();
    for (const h of hits) {
      const f = Object.assign({}, ((snaps[h.machine] || {}).formats || {})[h.fmt] || {}); delete f.products;
      const key = JSON.stringify([h.fmt, h.name, h.use_by, sortObj(f)]);
      if (!g.has(key)) g.set(key, []);
      g.get(key).push(h);
    }
    return [...g.values()].map(list => ({machines: list.map(x => x.machine), first: list[0]}));
  }
  /** מה יש במכונות האריזה: pk = {מכונה: {meta, items}} → [{machine, item, ...}] לפי הקוד שבברקוד */
  /** הקוד בקופה מברקוד שהמכונה מדפיסה: k מהסוכן, ואם אין – ברקוד קבוע של החנות (pos.fixed_prefixes, למשל 729…)
      = 6 הספרות האחרונות, כמו בקופה. (באג 02/12: 702190 מרגז בברקוד 7290003702190 נראה "לא במכונה".) */
  function itemKey(it, fixed) {
    if (it.k) return String(it.k);
    const b = String(it.b || "");
    if (/^\d{13}$/.test(b) && (fixed || []).some(x => b.startsWith(String(x)))) return b.slice(-6).replace(/^0+/, "") || null;
    return null;
  }
  function packersOf(plu, pk, fixed) {
    const out = [];
    for (const [m, x] of Object.entries(pk || {})) {
      for (const it of (x.items || [])) if (itemKey(it, fixed) === String(plu)) out.push({machine: m, label: (x.meta || {}).label || "", item: it.i, fmt: it.f, name: (it.n || []).join(" "), title: (it.t || []).join(" "), use_by: it.u, kosher: it.ks || "", barcode: it.b || "",
        lines: it.n || [], texts: {s: it.s, s2: it.s2, s3: it.s3, g: it.g, c2: it.c2, x: it.x || null}});
    }
    // כמה פריטים על אותו קוד: קודם זה שמספר הפריט שלו = הקוד
    return out.sort((a, b) => a.machine.localeCompare(b.machine) || (String(b.item) === String(plu)) - (String(a.item) === String(plu)));
  }
  /** תגים שמציגים את המוצר: [{tag, sent, promo, locked}] */
  function tagsOf(plu, t) {
    if (!t || !t.tagmap) return [];
    return Object.entries(t.tagmap).filter(([, i]) => String(i) === String(plu)).map(([tag]) => ({
      tag, sent: (t.esl_sent || {})[String(plu)] || null, promo: (t.links || {})[tag] || null, locked: (t.locked || {})[tag] || null}));
  }

  /** שורת "באתר" בכרטיס – מתוך site_product_get (סשן הזמנות האתר). מחזיר מה להציג, בלי HTML.
      null = אין מה להציג (הפונקציה לא קיימת עדיין / לא באתר ואין מה לעשות). */
  const SITE_STATE = {new: "ממתין לשליחה לאתר", error: "השליחה לאתר נכשלה", done: "עודכן באתר"};
  function siteView(r) {
    if (!r || typeof r !== "object") return null;
    if (!r.on_site) return {on: false, text: "לא באתר", state: "off", btn: null, hint: "", task: "", img: ""};
    const st = r.status || "";
    const text = r.status_he || {active: "מוצג באתר", draft: "מוסתר באתר", out_of_stock: "אזל באתר", discontinued: "הופסק באתר", archived: "בארכיון באתר"}[st] || st;
    // "להציג" רק אם אנחנו הסתרנו, או שבאתר יש תמונה וקטגוריה (רזי 17/12: כ-4,000 טיוטות הן פריטי קופה בלי תמונה – לא להעלות).
    // can_show מהשרת כשיהיה; עד אז – רק מה שאנחנו הסתרנו (issue "has" / משימת הסתרה שבוצעה)
    const weHid = r.issue === "has" || !!(r.task && r.task.want === "draft" && r.task.state === "done");
    const canShow = r.can_show != null ? !!r.can_show : weHid;
    const btn = !r.can_edit ? null : st === "active" ? {to: "draft", he: "להסתיר"}
      : st === "draft" || st === "out_of_stock" ? (canShow ? {to: "active", he: "להציג"} : {to: "active", he: "להציג", off: "באתר אין לזה תמונה וקטגוריה – קודם מוסיפים אותן אצל רזי"}) : null;
    const hint = r.manual ? "מנוהל ידנית באתר – בלי התראות"
      : r.issue === "empty" ? "מוצג באתר ואין מלאי"
      : r.issue === "has" ? "מוסתר באתר ויש מלאי"
      : r.known === false ? "המלאי לא ידוע" : "";
    const t = r.task, task = !t ? "" : (SITE_STATE[t.state] || t.state || "") + (t.want ? ` (${t.want === "active" ? "להציג" : t.want === "draft" ? "להסתיר" : t.want})` : "") + (t.state === "error" && t.error ? ": " + t.error : "");
    return {on: true, text, state: r.issue && !r.manual ? "bad" : st === "active" ? "ok" : "off", btn, hint, issue: r.issue || null, task, taskState: t ? t.state : "", taskAt: t ? t.at : null,
      sku: r.sku || "", img: r.image_url || "", have: r.have, known: r.known !== false,
      // "להעלות את התמונה לאתר" (site_product_image_push, 0391): רק כשהשרת אומר שיש תמונה שלנו ששונה מהאתר
      push: !!(r.can_edit && r.can_push_image),
      imgTask: r.image_task ? ({new: "התמונה ממתינה לשליחה לאתר", error: "שליחת התמונה לאתר נכשלה", done: "התמונה עודכנה באתר"}[r.image_task.state] || r.image_task.state || "")
        + (r.image_task.state === "error" && r.image_task.error ? ": " + r.image_task.error : "") : "",
      imgTaskState: r.image_task ? r.image_task.state : "", imgTaskAt: r.image_task ? r.image_task.at : null};
  }

  /* ---------- לאן נשלח – שלב א, תצוגה בלבד (מנהל הכרטיס, אפי 17/12). המפרט: docs "לאן נשלח, שלב א" ----------
     "צריך להישלח?" למשקל m / לתגים: כרטיס פעיל + בקופה + (overrides[m][plu] = include, או הקבוצה ב-device_groups[m] ובלי exclude).
     תגים: device_groups[esl_device], ומ-1.1.98 גם overrides[esl_device]. בלי device_groups בדוח (סוכן ישן) → want: null = לא ידוע, בלי ⚠.
     1.1.98: new_cards_need_mark + new_cards → כרטיס חדש בלי סימון = mark (○ ענבר); store.source = "internal" → לא נשלח (hard). */
  function wantOn(p, meta, dev) {
    const s = (p && p.store) || {}, g = s.group == null ? null : +s.group;
    const dg = (meta || {}).device_groups;
    if (!dg || !(dev in dg)) return {want: null, why: ""};
    // hard = שום סימון לא ישנה (הסוכן שולח רק מוצרים פעילים שבקופה) – בלי כפתור "הוסף ל…"
    if (!p.store || s.source === "pos" || s.active === false) return {want: false, why: "כרטיס לא פעיל", hard: true};
    // 1.1.98: כרטיס פנימי (בלי קופה – וואקום, תפזורת) עולה עם store.source = "internal" ו-pos ריק. משקלים ותגים לא מקבלים אותו
    if (s.source === "internal") return {want: false, why: "קוד פנימי – בלי קופה", hard: true};
    if (!p.pos || !Object.keys(p.pos).length) return {want: false, why: "אין בקופה", hard: true};
    // overrides – למשקלים, ומ-1.1.98 גם לתגים (meta.overrides[esl_device], esl_overrides). = catalog.selected בסוכן
    const o = (((meta.overrides || {})[dev]) || {})[String(p.plu)];
    if (o === "exclude") return {want: false, why: "הוסר ידנית"};
    if (o === "include") return {want: true, why: "סומן ידנית"};
    // 1.1.98: כרטיס חדש (לא היה במסד ביום ההדלקה) לא נשלח לשום מכשיר עד שמסמנים "הוסף ל…"
    if (meta.new_cards_need_mark && (meta.new_cards || []).map(Number).includes(Number(p.plu))) return {want: false, why: "", mark: true};
    // unsure: product_copy עוד בלי active (עד גרסת הסוכן הבאה) – כרטיס לא פעיל בחנות נראה כאן פעיל (702383, 17/12)
    if (g != null && (dg[dev] || []).map(Number).includes(g)) return {want: true, why: "לפי הקבוצה", unsure: !("active" in s)};
    return {want: false, why: g == null ? "אין קבוצה" : "הקבוצה לא משויכת"};
  }
  /** משבצת אחת: on = נמצא במכשיר; diffN = שדות שונים מהכרטיס (רק כשנמצא). kind: scale | tag.
      → {state: ok|bad|off|warn, text, why} */
  function destCell(w, on, diffN, kind, nTags) {
    const where = kind === "tag" ? "בתגים" : "במשקל";
    const base = kind === "tag"
      ? (on ? {state: "ok", text: `${nTags} ${nTags === 1 ? "תג" : "תגים"}`} : {state: "off", text: "אין תג"})
      : !on ? {state: "off", text: "לא במשקל"} : diffN ? {state: "bad", text: diffN === 1 ? "שדה אחד שונה מהכרטיס" : `${diffN} שדות שונים מהכרטיס`} : {state: "ok", text: "כמו בכרטיס"};
    if (!w || w.want == null) return Object.assign(base, {why: ""});
    if (w.mark && !on) return {state: "newcard", text: "כרטיס חדש", why: "צריך לסמן לאן"};
    if (w.mark) return {state: "warn", text: `${kind === "tag" ? "על תג" : where} אבל לא סומן`, why: "כרטיס חדש – צריך לסמן לאן"};
    if (w.want && on) return Object.assign(base, {why: w.why});
    if (!w.want && !on) return {state: "off", text: base.text, why: w.why};
    if (!w.want && on) return {state: "warn", text: `${kind === "tag" ? "על תג" : where} אבל לא אמור להיות`, why: w.why};
    // צריך ולא נמצא. בתגים: הפריט נשלח לשרת התגים לפי הקבוצה, ותג על המדף הוא שיוך נפרד – לא פער
    if (kind === "tag") return {state: "off", text: "נשלח לשרת התגים, אין תג", why: w.why};
    if (w.unsure) return {state: "off", text: "לא במשקל", why: "לא ידוע אם פעיל"};
    return {state: "warn", text: "אמור להיות במשקל ולא נמצא", why: w.why};
  }
  /** 1.1.99 (שלב ג של מכונות האריזה): הסימון בכרטיס למכונה 012/013 – include = ייפתח, exclude = יימחק, בלי סימון = לא נוגעים.
      pm = meta של packers_<m> (card_devices = התוכנית של הסבב: create/delete/warn/failed/mode/write_allowed);
      ovm = meta.overrides[m] אם catalog_meta ישלח גם למכונות (היום – רק משקלים ותגים).
      → {sup: הסוכן תומך, mark: include|exclude|null, pend: create|delete|"", warn, failed, live} */
  function packerMark(plu, pm, ovm) {
    pm = pm || {};
    if (!("card_devices" in pm)) return {sup: false, mark: null, pend: "", warn: "", failed: "", live: false};
    const cd = pm.card_devices || {}, k = String(plu), has = l => (l || []).some(x => String(x.plu) === k);
    const w = (cd.warn || []).find(x => String(x.plu) === k);
    const f = Object.entries(cd.failed || {}).find(([key]) => key.split(":")[1] === k);
    let mark = ovm && ovm[k] || null;
    if (!mark) mark = has(cd.create) ? "include" : has(cd.delete) || has(cd.blocked_delete) ? "exclude"
      : w ? (/להוספה/.test(w.why) ? "include" : /להסרה/.test(w.why) ? "exclude" : null) : null;
    return {sup: true, mark, pend: has(cd.create) ? "create" : has(cd.delete) ? "delete" : "", warn: w ? w.why : "",
      failed: f ? String(f[1]) : "", live: !!cd.write_allowed, mode: cd.mode || ""};
  }
  /** משבצת אתר מ-site_product_get / שורה של site_catalog_view */
  function siteCell(r) {
    if (!r) return {state: "none", text: "", why: ""};
    if (!r.on_site && !r.status) return {state: "off", text: "לא באתר", why: ""};
    const st = r.status || "";
    return st === "active" ? {state: "ok", text: "מוצג באתר", why: ""}
      : {state: "off", text: {draft: "מוסתר באתר", out_of_stock: "אזל באתר", discontinued: "הופסק באתר", archived: "בארכיון באתר"}[st] || st, why: ""};
  }

  /* ---------- עמדת שקילת הקרטונים = עוד מכשיר (טבלה סופית 18/12, סעיף 4) ----------
     מהענן בלבד, דרך הפונקציות של סשן העמדה (0232): card_station_get / card_station_set / card_station_list.
     station = include | exclude | null (null = לא סומן = לא בעמדה). weighed_30d.n = כמה קרטונים נשקלו ב-30 יום.
     d = התשובה של card_station_get (או שורה מ-card_station_list), null = הפונקציה עוד לא בענן. → {state, text, why} כמו destCell */
  const CTN_FIELDS = [
    {k: "retail_gtin", he: "ברקוד קמעונאי לקרטון", kind: "gtin", hint: "13 ספרות. ריק = קרטון פנימי"},
    {k: "no_trays", he: "תפזורת – בלי מגשים", kind: "bool"},
    {k: "use_days", he: "ימי תוקף לקרטון", kind: "int", hint: "ריק = מהכרטיס (מכונת אריזה, אחרת משקלים)"},
    {k: "tray_tare_g", he: "משקל מגש ריק בעמדה (גרם)", kind: "num", hint: "רק כשאין מגש בכרטיס", noTray: true}];
  function cartonCell(d) {
    if (!d) return {state: "off", text: "עוד לא בענן", why: ""};
    const n = +((d.weighed_30d || {}).n != null ? d.weighed_30d.n : d.weighed_30d_n || 0);
    const w = n ? `נשקלו ${n} ב־30 יום` : "";
    if (d.station === "include") return {state: "ok", text: "נארז בעמדה", why: w || "סומן בכרטיס"};
    if (d.station === "exclude") return n ? {state: "warn", text: "נשקל בעמדה אבל הוסר", why: w} : {state: "off", text: "לא בעמדה", why: "הוסר ידנית"};
    return n ? {state: "warn", text: "נשקל בעמדה אבל לא סומן", why: w} : {state: "off", text: "לא בעמדה", why: ""};
  }  /** ערך מהטופס של העמדה → {value} או {error} */
  function cartonVal(f, raw) {
    if (f.kind === "bool") return {value: !!raw};
    const s = String(raw == null ? "" : raw).trim();
    if (s === "") return {value: null};
    if (f.kind === "gtin") { const g = s.replace(/\D/g, ""); return g.length === 13 ? {value: g} : {error: "13 ספרות"}; }
    const n = Number(s);
    if (f.kind === "int") return Number.isInteger(n) && n >= 0 && n <= 1500 ? {value: n} : {error: "מספר שלם 0–1500"};
    return Number.isFinite(n) && n >= 0 && n < 100000 ? {value: Math.round(n * 10) / 10} : {error: "מספר לא תקין"};
  }
  /** מה ישתנה בעמדה: cp = השורה היום, form = {k: raw}. → {json, changes, errors} */
  function cartonDiff(cp, form) {
    const json = {}, changes = [], errors = {}, cur = cp || {};
    const show = (f, v) => v == null || v === "" ? "—" : f.kind === "bool" ? (v ? "כן" : "לא") : String(v);
    for (const f of CTN_FIELDS) {
      if (!(f.k in form)) continue;
      const nv = cartonVal(f, form[f.k]);
      if (nv.error) { errors[f.k] = nv.error; continue; }
      const was = f.kind === "bool" ? !!cur[f.k] : cur[f.k] == null ? null : f.kind === "gtin" ? String(cur[f.k]) : Number(cur[f.k]);
      if (was === nv.value) continue;
      json[f.k] = nv.value; changes.push({where: "עמדת קרטונים", field: f.he, from: show(f, was), to: show(f, nv.value)});
    }
    return {json, changes, errors};
  }
  /** כרטיס חדש (1.1.98: new_cards) – בתהליך ההקמה מתחילים מהמתכון */
  /** גודל מנה / מנות במגש מול הווריאציה במתכון: שווה → "מהמתכון"; ריק בכרטיס → "במתכון: X"; שונה → "במתכון: X" (כתום). null = אין במתכון */
  function recipeMark(card, rec, unit) {
    if (rec == null || rec === "" || !(+rec > 0)) return null;
    const r = +rec, u = unit || "";
    if (card != null && card !== "" && +card === r) return {text: "מהמתכון", state: "ok"};
    return {text: `במתכון: ${r}${u}`, state: card == null || card === "" ? "info" : "warn"};
  }
  function isNewCard(p, meta) { return ((meta || {}).new_cards || []).map(Number).includes(Number(p && p.plu)); }
  /** המעבר לכרטיס המתכון (סעיף 3): מסך המתכונים פותח את המתכון של המוצר, או מתכון חדש עם הקוד, ומחזיר ל-#products:<plu>:recipe */
  const recipeHash = plu => `#recipes:card=${plu}`;
  /* ---------- משקלים: להדפיס גם ערכים / רכיבים (סעיף 6) – רק כשהלקוח הדליק את זה בסוכן (בפר בקר כבוי) ---------- */
  const SC_INFO = {meta: "scale_print_details", field: "print_details_scale"};   // סוכן 1.1.100 (מנהל הכרטיס 18/12)

  const L = {AUDIENCE, price, unitLabel, qtyLabel, norm, search, groupByCategory, listItems, listPrice, move, shareUrl, tokenFrom,
    phoneIntl, waLink, shareText, cartAdd, cartLines, orderText, draftFromProduct, cardHtml,
    card: {NUTRITION, GROUND_PREP, fatApplies, ovrHe, normRules, CARD_FIELDS, FIELD_TAB, TABS, isPosOnly, fieldValue, formValue, cardDiff, cardEffects, reportJson, scalesOf, previewGroups, packersOf, itemKey, tagsOf, showVal,
      machineTexts, deviceDiffs, rulesOf, useByText, daysHe, siteView, wantOn, destCell, packerMark, siteCell,
      CTN_FIELDS, cartonCell, cartonVal, cartonDiff, isNewCard, recipeHash, SC_INFO, recipeMark}};
  root.CatalogLogic = L;
  if (typeof module !== "undefined" && module.exports) module.exports = L;
  if (typeof registerModule !== "function") return;     // עמוד הלקוח / node – בלי מסך העריכה

  /* ================================================================= מסך העריכה (בתוך שולחן עגול) */
  const canEdit = () => ROLE === "owner" || ROLE === "manager";
  let ITEMS = null, LISTS = null, ORDER = [], FILTER = "all", Q = "";

  async function loadItems(force) {
    if (ITEMS && !force) return ITEMS;
    const out = [];
    for (let from = 0; ; from += 1000) {
      const {data, error} = await sb.from("catalog_view").select("*").eq("store_id", STORE.id).order("category").order("sort").range(from, from + 999);
      if (error) throw error;
      out.push(...data); if (data.length < 1000) break;
    }
    const {data: t} = await sb.from("tenants").select("settings").eq("id", STORE.tenant_id).maybeSingle();
    ORDER = (t && t.settings && t.settings.catalog && t.settings.catalog.category_order) || [];
    return (ITEMS = out);
  }
  async function loadLists(force) {
    if (LISTS && !force) return LISTS;
    const {data, error} = await sb.from("catalog_lists").select("*").eq("store_id", STORE.id).order("created_at");
    if (error) throw error;
    return (LISTS = data);
  }

  const seg = on => `<div class="seg" role="tablist"><button type="button" data-go="catalog" class="${on === "items" ? "on" : ""}">מוצרים</button><button type="button" data-go="catalog:lists" class="${on === "lists" ? "on" : ""}">קטלוגים לשיתוף</button></div>`;
  const bindSeg = () => $$("#v [data-go]").forEach(b => b.onclick = () => { location.hash = "#" + b.dataset.go; });
  const FILTERS = [["all", "הכול"], ["shown", "מוצגים"], ["hidden", "מוסתרים"], ["noimg", "בלי תמונה"], ["draft", "לבדיקה"], ["best", "רבי מכר"]];
  const passes = it => FILTER === "all" || (FILTER === "shown" && it.visible) || (FILTER === "hidden" && !it.visible)
    || (FILTER === "noimg" && !it.image_url) || (FILTER === "draft" && it.status === "draft") || (FILTER === "best" && it.best_seller);

  async function viewItems() {
    const v = $("#v");
    v.innerHTML = `<h2>קטלוג מכירה</h2>${seg("items")}<div class="empty">טוען…</div>`; bindSeg();
    const items = await loadItems();
    if (!items.length) {
      v.innerHTML = `<h2>קטלוג מכירה</h2>${seg("items")}<div class="mob-note" style="margin-top:12px">הקטלוג עוד ריק.${canEdit()
        ? ` אפשר ליצור טיוטה מכל המוצרים בחנות – כל מוצר נכנס מוסתר, עם השם והקבוצה שלו, ואז מוסיפים תיאור ותמונה ומסמנים מה מוצג.</div>
        <button class="btn amber mob-big" id="cgSeed" type="button" style="margin-top:10px">צור טיוטה מהמוצרים בחנות</button>` : "</div>"}`;
      bindSeg();
      const b = $("#cgSeed"); if (b) b.onclick = seedFromStore;
      return;
    }
    const shown = items.filter(i => i.visible).length;
    v.innerHTML = `<h2>קטלוג מכירה</h2>${seg("items")}
      <p class="mut cg-stat"><span class="num">${shown}</span> מוצגים ללקוחות · <span class="num">${items.length - shown}</span> מוסתרים · <span class="num">${items.filter(i => i.image_url).length}</span> עם תמונה · <span class="num">${items.filter(i => i.status === "draft").length}</span> לבדיקה</p>
      <div class="pc-top"><input type="search" id="cgQ" placeholder="חיפוש: שם, קוד, נתח, שימוש…" aria-label="חיפוש מוצר" autocomplete="off" value="${esc(Q)}"></div>
      <div class="cg-chips" role="group" aria-label="סינון">${FILTERS.map(([k, t]) => `<button type="button" data-f="${k}" class="${FILTER === k ? "on" : ""}">${t}</button>`).join("")}</div>
      <div id="cgList"></div>`;
    bindSeg();
    $("#cgQ").oninput = e => { Q = e.target.value; drawList(); };
    $$("#v [data-f]").forEach(b => b.onclick = () => { FILTER = b.dataset.f; $$("#v [data-f]").forEach(x => x.classList.toggle("on", x === b)); drawList(); });
    drawList();
  }

  function drawList() {
    const rows = search(ITEMS.filter(passes), Q);
    const groups = Q ? [{category: `${rows.length} תוצאות`, items: rows.slice(0, 120)}] : groupByCategory(rows, ORDER);
    const ed = canEdit();
    $("#cgList").innerHTML = groups.map(g => `<h3>${esc(g.category)} <span class="num mut">${g.items.length}</span></h3>
      <div class="cg-rows">${g.items.map(it => `<div class="cg-row${it.visible ? "" : " off"}" data-id="${it.id}">
        <button type="button" class="cg-open" data-open="${it.id}">
          <span class="cg-th">${it.image_url ? `<img src="${esc(it.image_url)}" alt="" loading="lazy">` : ""}</span>
          <span class="cg-rt"><b>${esc(it.title)}</b><span class="mut cg-rs"><span class="num">${it.plu}</span>${it.price != null ? ` · <span class="num">${price(it.price)}</span> ${unitLabel(it.unit)}` : ""}${it.best_seller ? ` · <span class="tag warn">רב מכר</span>` : ""}${!it.visible ? ` · <span class="tag">מוסתר</span>` : ""}${it.status === "draft" ? ` · <span class="tag">לבדיקה</span>` : ""}${it.available === false ? ` · <span class="tag">אזל</span>` : ""}${it.missing_in_store ? ` · <span class="tag warn">לא בקופה</span>` : ""}</span></span>
        </button>
        ${ed ? `<span class="cg-act">${Q ? "" : `<button type="button" class="cg-ib" data-mv="-1" aria-label="הזז למעלה">▲</button><button type="button" class="cg-ib" data-mv="1" aria-label="הזז למטה">▼</button>`}
          <button type="button" class="cg-ib eye${it.visible ? " on" : ""}" data-vis aria-pressed="${it.visible}" aria-label="${it.visible ? "מוצג – לחיצה מסתירה" : "מוסתר – לחיצה מציגה"}">${it.visible ? "מוצג" : "מוסתר"}</button></span>` : ""}
      </div>`).join("")}</div>`).join("") || `<div class="empty">לא נמצא</div>`;
    $$("#cgList [data-open]").forEach(b => b.onclick = () => openItem(b.dataset.open));
    $$("#cgList [data-vis]").forEach(b => b.onclick = () => toggleVisible(b.closest(".cg-row").dataset.id));
    $$("#cgList [data-mv]").forEach(b => b.onclick = () => reorder(b.closest(".cg-row").dataset.id, +b.dataset.mv));
  }

  async function toggleVisible(id) {
    const it = ITEMS.find(x => x.id === id); if (!it) return;
    const {error} = await sb.from("catalog_items").update({visible: !it.visible}).eq("id", id);
    if (error) return toast("לא נשמר: " + error.message);
    it.visible = !it.visible; drawList();
  }
  async function reorder(id, dir) {
    const it = ITEMS.find(x => x.id === id); if (!it) return;
    const ch = move(ITEMS.filter(x => x.category === it.category), id, dir);
    for (const c of ch) {
      const {error} = await sb.from("catalog_items").update({sort: c.sort}).eq("id", c.id);
      if (error) return toast("הסידור לא נשמר: " + error.message);
      ITEMS.find(x => x.id === c.id).sort = c.sort;
    }
    drawList();
  }

  async function seedFromStore() {
    const b = $("#cgSeed"); b.disabled = true; b.textContent = "יוצר…";
    try {
      const rows = (await loadProducts()).map(p => Object.assign(draftFromProduct(p), {tenant_id: STORE.tenant_id, store_id: STORE.id}));
      for (let i = 0; i < rows.length; i += 200) {
        const {error} = await sb.from("catalog_items").upsert(rows.slice(i, i + 200), {onConflict: "tenant_id,store_id,plu", ignoreDuplicates: true});
        if (error) throw error;
      }
      toast(`נוצרה טיוטה: ${rows.length} מוצרים (מוסתרים)`);
      await loadItems(true); viewItems();
    } catch (e) { b.disabled = false; b.textContent = "צור טיוטה מהמוצרים בחנות"; toast("לא נוצר: " + (e.message || e)); }
  }

  /* ---------- כרטיס מוצר ---------- */
  const csv = a => (a || []).join(", ");
  const uncsv = s => String(s || "").split(/[,،]/).map(x => x.trim()).filter(Boolean);

  function openItem(id) {
    const it = ITEMS.find(x => x.id === id); if (!it) return;
    const ed = canEdit(), dis = ed ? "" : " disabled";
    const cats = [...new Set(ORDER.concat(ITEMS.map(x => x.category)))];
    openSheet(`<div class="cg-sheet">
      <div class="card-h"><h2>${esc(it.title)}</h2><button type="button" class="btn" id="cgX">סגירה</button></div>
      <p class="mut cg-facts"><span class="num">${it.plu}</span> · בקופה: ${esc(it.store_name || "—")} · ${it.pos_price != null ? `<span class="num">${price(it.pos_price)}</span> ${unitLabel(it.unit)}` : "אין מחיר"}${it.kosher ? " · " + esc(it.kosher) : ""}${it.storage ? " · " + esc(it.storage) : ""}${it.prep ? " · " + esc(it.prep) : ""}</p>
      <div class="cg-photo">${it.image_url ? `<img src="${esc(it.image_url)}" alt="">` : `<span class="mut">אין תמונה</span>`}
        ${ed ? `<label class="btn" style="display:inline-grid;place-items:center">${it.image_url ? "החלפת תמונה" : "הוספת תמונה"}<input type="file" id="cgFile" accept="image/*" hidden></label>` : ""}</div>
      <form id="cgF" class="cg-form">
        <label>שם שיווקי<input name="title" maxlength="120" value="${esc(it.title)}" required${dis}></label>
        <label>קטגוריה<input name="category" maxlength="60" list="cgCats" value="${esc(it.category)}" required${dis}></label>
        <datalist id="cgCats">${cats.map(c => `<option value="${esc(c)}">`).join("")}</datalist>
        <label>תיאור<textarea name="description" rows="4" maxlength="2000"${dis}>${esc(it.description)}</textarea></label>
        <label>שימוש מומלץ <span class="mut">(מופרד בפסיקים)</span><input name="uses" value="${esc(csv(it.uses))}"${dis}></label>
        <label>תגיות <span class="mut">(רב מכר, חדש, לשבת…)</span><input name="tags" value="${esc(csv(it.tags))}"${dis}></label>
        <label>רכיבים<textarea name="ingredients" rows="2" maxlength="2000"${dis}>${esc(it.ingredients)}</textarea></label>
        <label>אלרגנים<input name="allergens" maxlength="500" value="${esc(it.allergens)}"${dis}></label>
        <label>מחיר בקטלוג ₪ <span class="mut">(ריק = מחיר הקופה)</span><input name="price_override" inputmode="decimal" dir="ltr" value="${it.price_override != null ? (it.price_override / 100).toFixed(2) : ""}"${dis}></label>
        <div class="cg-checks">
          <label><input type="checkbox" name="visible"${it.visible ? " checked" : ""}${dis}> מוצג ללקוחות</label>
          <label><input type="checkbox" name="available"${it.available !== false ? " checked" : ""}${dis}> במלאי</label>
          <label><input type="checkbox" name="show_price"${it.show_price !== false ? " checked" : ""}${dis}> להציג מחיר</label>
          <label><input type="checkbox" name="best_seller"${it.best_seller ? " checked" : ""}${dis}> רב מכר</label>
          <label><input type="checkbox" name="approved"${it.status === "approved" ? " checked" : ""}${dis}> התיאור נבדק</label>
        </div>
        <p class="err" id="cgE" role="alert"></p>
        ${ed ? `<button class="btn amber mob-big" type="submit">שמירה</button>` : `<p class="mut">צפייה בלבד – עריכה לבעלים ולמנהל.</p>`}
      </form>
      <h3>מה יראה הלקוח</h3><div class="cg-grid cg-pre" id="cgPre"></div>
    </div>`);
    const f = $("#cgF");
    const read = () => {
      const fd = new FormData(f), num = String(fd.get("price_override") || "").replace(",", ".").trim();
      return {title: String(fd.get("title") || "").trim(), category: String(fd.get("category") || "").trim(),
        description: String(fd.get("description") || "").trim(), uses: uncsv(fd.get("uses")), tags: uncsv(fd.get("tags")),
        ingredients: String(fd.get("ingredients") || "").trim(), allergens: String(fd.get("allergens") || "").trim(),
        price_override: num === "" ? null : Math.round(parseFloat(num) * 100),
        visible: !!fd.get("visible"), available: !!fd.get("available"), show_price: !!fd.get("show_price"),
        best_seller: !!fd.get("best_seller"), status: fd.get("approved") ? "approved" : "draft"};
    };
    const preview = () => {
      const r = read(), p = r.show_price ? (r.price_override != null && !isNaN(r.price_override) ? r.price_override : it.pos_price) : null;
      $("#cgPre").innerHTML = cardHtml(Object.assign({}, it, r), {price: p}, esc);
    };
    preview(); f.oninput = preview;
    $("#cgX").onclick = closeSheet;
    f.onsubmit = async e => {
      e.preventDefault(); $("#cgE").textContent = "";
      const r = read();
      if (!r.title || !r.category) { $("#cgE").textContent = "חסר שם או קטגוריה"; return; }
      if (r.price_override != null && (isNaN(r.price_override) || r.price_override < 0)) { $("#cgE").textContent = "המחיר לא תקין – מספר בשקלים, למשל 89.90"; return; }
      const {error} = await sb.from("catalog_items").update(r).eq("id", it.id);
      if (error) { $("#cgE").textContent = "לא נשמר: " + error.message; return; }
      Object.assign(it, r, {price: r.price_override != null ? r.price_override : it.pos_price});
      toast("נשמר"); closeSheet(); drawList();
    };
    const fi = $("#cgFile"); if (fi) fi.onchange = () => uploadPhoto(it, fi.files[0]);
  }

  /* תמונה: מקטינים בטלפון ל-1200 פיקסל JPEG, מעלים לדלי catalog/<לקוח>/<מוצר>/<זמן>.jpg */
  async function shrink(file) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    return new Promise(res => c.toBlob(res, "image/jpeg", 0.85));
  }
  async function uploadPhoto(it, file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) return toast("צריך קובץ תמונה");
    toast("מעלה תמונה…");
    try {
      const blob = await shrink(file);
      const path = `${STORE.tenant_id}/${it.id}/${Date.now()}.jpg`;
      const up = await sb.storage.from("catalog").upload(path, blob, {contentType: "image/jpeg", upsert: false});
      if (up.error) throw up.error;
      const url = sb.storage.from("catalog").getPublicUrl(path).data.publicUrl;
      const {error} = await sb.from("catalog_items").update({image_url: url}).eq("id", it.id);
      if (error) throw error;
      it.image_url = url; toast("התמונה נשמרה"); openItem(it.id); drawList();
    } catch (e) { toast("התמונה לא נשמרה: " + (e.message || e)); }
  }

  /* ---------- קטלוגים לשיתוף ---------- */
  async function viewLists() {
    const v = $("#v");
    v.innerHTML = `<h2>קטלוג מכירה</h2>${seg("lists")}<div class="empty">טוען…</div>`; bindSeg();
    const [lists, items] = await Promise.all([loadLists(), loadItems()]);
    v.innerHTML = `<h2>קטלוג מכירה</h2>${seg("lists")}
      <p class="mut">קטלוג = עמוד יפה ללקוח עם המוצרים שסימנתם "מוצג". נשלח בקישור, והלקוח יכול להזמין ישר בוואטסאפ.</p>
      <div class="mob-list">${lists.map(l => {
        const n = listItems(l, items).length;
        return `<div class="pcard${l.shared ? "" : " free"}" data-l="${l.id}">
          <div class="pc-h"><b>${esc(AUDIENCE[l.audience] || l.audience)}</b><span class="mst ${l.shared ? "ok" : "wait"}">${l.shared ? "משותף" : "לא משותף"}</span></div>
          <div class="pc-n">${esc(l.name)}</div>
          <div class="pc-s"><span class="num">${n}</span> מוצרים${l.show_prices ? "" : " · בלי מחירים"}${l.categories ? " · " + l.categories.length + " קטגוריות" : ""} · נצפה <span class="num">${l.views}</span> פעמים${l.last_viewed_at ? " · אחרון " + when(l.last_viewed_at) : ""}</div>
          <div class="pc-b">${(l.shared || canEdit()) ? `<button type="button" class="btn amber" data-wa>שתף בוואטסאפ</button><button type="button" class="btn" data-copy>העתק קישור</button>` : ""}
            ${l.shared ? `<a class="btn" style="display:grid;place-items:center;text-decoration:none" target="_blank" rel="noopener" href="${esc(shareUrl(location.href, l.share_token))}">פתח</a>` : ""}
            ${canEdit() ? `<button type="button" class="btn" data-edit>עריכה</button>` : ""}</div>
        </div>`;
      }).join("") || `<div class="empty">אין עדיין קטלוגים לשיתוף</div>`}</div>
      ${canEdit() ? `<button type="button" class="btn primary mob-big" id="cgNew" style="margin-top:12px">קטלוג חדש</button>` : ""}`;
    bindSeg();
    const nb = $("#cgNew"); if (nb) nb.onclick = () => editList(null);
    $$("#v [data-l]").forEach(card => {
      const l = lists.find(x => x.id === card.dataset.l);
      const q = s => card.querySelector(s);
      if (q("[data-wa]")) q("[data-wa]").onclick = () => share(l, "wa");
      if (q("[data-copy]")) q("[data-copy]").onclick = () => share(l, "copy");
      if (q("[data-edit]")) q("[data-edit]").onclick = () => editList(l);
    });
  }

  async function share(l, how) {
    if (!l.shared) {
      if (!canEdit()) return toast("הקטלוג לא משותף");
      const {error} = await sb.from("catalog_lists").update({shared: true}).eq("id", l.id);
      if (error) return toast("לא הופעל: " + error.message);
      l.shared = true; toast("השיתוף הופעל – הקישור עובד");
    }
    const url = shareUrl(location.href, l.share_token);
    if (how === "copy") {
      try { await navigator.clipboard.writeText(url); toast("הקישור הועתק"); } catch { prompt("העתיקו את הקישור:", url); }
    } else {
      window.open(waLink(shareText(l, url, STORE.name)), "_blank", "noopener");
    }
    viewLists();
  }

  function editList(l) {
    const isNew = !l;
    l = l || {name: "", audience: "private", intro: "", categories: null, show_prices: true, contact_phone: "", shared: false, expires_at: null};
    const cats = [...new Set(ORDER.concat((ITEMS || []).map(x => x.category)))];
    const sel = l.categories || [];
    openSheet(`<div class="card-h"><h2>${isNew ? "קטלוג חדש" : esc(l.name)}</h2><button type="button" class="btn" id="clX">סגירה</button></div>
      <form id="clF" class="cg-form">
        <label>שם<input name="name" maxlength="80" required value="${esc(l.name)}" placeholder="למשל: הקטלוג שלנו"></label>
        <div><span class="cg-lbl">למי</span><div class="seg" id="clAud">${Object.entries(AUDIENCE).map(([k, t]) => `<button type="button" data-a="${k}" class="${l.audience === k ? "on" : ""}">${t}</button>`).join("")}</div></div>
        <label>משפט פתיחה<textarea name="intro" rows="2" maxlength="1000">${esc(l.intro)}</textarea></label>
        <label>וואטסאפ להזמנות <span class="mut">(ריק = בלי כפתור הזמנה)</span><input name="contact_phone" inputmode="tel" dir="ltr" value="${esc(l.contact_phone)}" placeholder="050-0000000"></label>
        <div><span class="cg-lbl">קטגוריות <span class="mut">(בלי סימון = הכול)</span></span><div class="cg-checks">${cats.map(c => `<label><input type="checkbox" name="cat" value="${esc(c)}"${sel.includes(c) ? " checked" : ""}> ${esc(c)}</label>`).join("")}</div></div>
        <div class="cg-checks"><label><input type="checkbox" name="show_prices"${l.show_prices ? " checked" : ""}> להציג מחירים</label>
          <label><input type="checkbox" name="shared"${l.shared ? " checked" : ""}> הקישור פעיל</label></div>
        <label>הקישור פג בתאריך <span class="mut">(ריק = לא פג)</span><input name="expires_at" type="date" dir="ltr" value="${l.expires_at ? String(l.expires_at).slice(0, 10) : ""}"></label>
        <p class="err" id="clE" role="alert"></p>
        <button class="btn amber mob-big" type="submit">${isNew ? "יצירה" : "שמירה"}</button>
        ${isNew ? "" : `<div class="pc-b"><button type="button" class="btn" id="clRot">קישור חדש (הישן מפסיק)</button><button type="button" class="btn danger" id="clDel">מחיקת הקטלוג</button></div>`}
      </form>`);
    let aud = l.audience;
    $$("#clAud [data-a]").forEach(b => b.onclick = () => { aud = b.dataset.a; $$("#clAud [data-a]").forEach(x => x.classList.toggle("on", x === b)); });
    $("#clX").onclick = closeSheet;
    $("#clF").onsubmit = async e => {
      e.preventDefault();
      const fd = new FormData(e.target), ph = String(fd.get("contact_phone") || "").replace(/[^\d+]/g, "");
      const ex = String(fd.get("expires_at") || "");
      const row = {name: String(fd.get("name") || "").trim(), audience: aud, intro: String(fd.get("intro") || "").trim(),
        contact_phone: ph, categories: fd.getAll("cat").length ? fd.getAll("cat") : null,
        show_prices: !!fd.get("show_prices"), shared: !!fd.get("shared"), expires_at: ex ? ex + "T23:59:59" : null};
      if (!row.name) { $("#clE").textContent = "חסר שם"; return; }
      if (ph.length > 16) { $("#clE").textContent = "מספר הטלפון ארוך מדי"; return; }
      const res = isNew ? await sb.from("catalog_lists").insert(Object.assign(row, {tenant_id: STORE.tenant_id, store_id: STORE.id}))
        : await sb.from("catalog_lists").update(row).eq("id", l.id);
      if (res.error) { $("#clE").textContent = "לא נשמר: " + res.error.message; return; }
      toast("נשמר"); closeSheet(); await loadLists(true); viewLists();
    };
    if (!isNew) {
      $("#clRot").onclick = async () => {
        if (!confirm("ליצור קישור חדש? מי שקיבל את הקישור הישן לא יוכל לפתוח אותו.")) return;
        const {error} = await sb.rpc("catalog_rotate_token", {p_list_id: l.id});
        if (error) return toast("לא הוחלף: " + error.message);
        toast("נוצר קישור חדש"); closeSheet(); await loadLists(true); viewLists();
      };
      $("#clDel").onclick = async () => {
        if (!confirm(`למחוק את "${l.name}"? הקישור יפסיק לעבוד. המוצרים לא נמחקים.`)) return;
        const {error} = await sb.from("catalog_lists").delete().eq("id", l.id);
        if (error) return toast("לא נמחק: " + error.message);
        toast("נמחק"); closeSheet(); await loadLists(true); viewLists();
      };
    }
  }

  registerModule({key: "catalog", title: "קטלוג מכירה", desc: "כרטיס שיווקי לכל מוצר, וקטלוג יפה ללקוחות ולמסעדות – בקישור ובוואטסאפ.",
    view: async arg => { if (arg === "lists") return viewLists(); return viewItems(); }});

  /* ================================================================= מסך "מוצרים": רשימה + כרטיס מוצר מלא
     נרשם כמודול "products" – מחליף את המסך הבסיסי ב-index.html (שנשאר כגיבוי אם הקובץ הזה לא נטען).
     קישורים ישנים #p:<קוד> מועברים ל-#products:<קוד>. */
  const C = L.card;
  const q1 = (s, r) => (r || document).querySelector(s), qa = (s, r) => [...(r || document).querySelectorAll(s)];
  const isOwner = () => ROLE === "owner" && !(window.TEAM && TEAM.kiosk && TEAM.kiosk());
  const canPropose = () => ROLE === "owner" || ROLE === "manager";
  let DEV = null, DEV_AT = 0;
  const PV = {};                                       // תצוגות מקדימות שכבר הגיעו: "<plu>|<מכונה>" → {png, at, info}

  async function loadDev(force) {
    if (DEV && !force && Date.now() - DEV_AT < 60000) return DEV;
    const {data, error} = await sb.from("agent_reports").select("kind,body,at").eq("store_id", STORE.id)
      .or("kind.like.report:scales_*,kind.like.report:packers_*,kind.eq.report:tags,kind.eq.report:catalog_meta");
    if (error) throw error;
    const by = {}; (data || []).forEach(r => { by[r.kind.slice(7)] = r; });
    const snaps = {}, pk = {};
    for (const [k, r] of Object.entries(by)) {
      const j = C.reportJson(r); if (!j) continue;
      let m;
      if ((m = /^scales_([0-9A-Za-z_-]+)$/.exec(k)) && j.products) snaps[m[1]] = Object.assign(j, {sent: r.at});
      else if ((m = /^packers_([0-9A-Za-z-]+)$/.exec(k)) && j.machine) (pk[m[1]] = pk[m[1]] || {items: []}).meta = Object.assign(j, {sent: r.at});
    }
    for (const [k, r] of Object.entries(by)) {                // חלקים של מכונות האריזה
      const m = /^packers_([0-9A-Za-z-]+)_(\d+)$/.exec(k);
      if (m && pk[m[1]]) { const j = C.reportJson(r); if (Array.isArray(j)) pk[m[1]].items.push(...j); }
    }
    const texts = {};                                          // 1.1.91: הטקסטים המלאים של המכונה (packers_<m>_texts, _texts_2…)
    for (const [k, r] of Object.entries(by)) {
      const m = /^packers_([0-9A-Za-z-]+)_texts(?:_\d+)?$/.exec(k); if (!m) continue;
      const j = C.reportJson(r); if (!j || typeof j !== "object") continue;
      const t = texts[m[1]] = texts[m[1]] || {};
      for (const [d, v] of Object.entries(j)) if (v && typeof v === "object") t[d] = Object.assign(t[d] || {}, v);
    }
    DEV = {snaps, pk, texts, tags: C.reportJson(by.tags), tagsAt: by.tags && by.tags.at, meta: C.reportJson(by.catalog_meta) || {}};
    DEV_AT = Date.now();
    return DEV;
  }

  /* ---------- מסך ריכוז "מה נשלח לאן" (#products:where) – שלב א, תצוגה בלבד ----------
     שורה לכל פריט, עמודה לכל יעד. אתר – קריאה אחת לכל החנות (site_catalog_view, 0391); בלי הרשאה / בלי הפונקציה – בלי עמודה. */
  let WHERE_F = {gaps: true, dest: "", group: "", q: ""};
  async function viewWhere() {
    const v = $("#v");
    v.innerHTML = `<p class="pcx-back"><a href="#products" class="link">← כל המוצרים</a></p><h2>מה נשלח לאן</h2><div class="empty">טוען…</div>`;
    const all = await loadProducts();
    const dev = await loadDev().catch(() => ({snaps: {}, pk: {}, tags: null, meta: {}}));
    const meta = dev.meta || {}, fixed = (dev.tags && dev.tags.fixed_prefixes) || [];
    const scales = Object.keys(dev.snaps).length ? Object.keys(dev.snaps).sort() : (meta.scales || []);
    const packers = Object.keys(dev.pk).length ? Object.keys(dev.pk).sort() : (meta.packers || []);
    const onSc = {}, onPk = {}, nTag = {};
    scales.forEach(m => { onSc[m] = new Set(((dev.snaps[m] || {}).products || []).map(r => String(r[0]))); });
    packers.forEach(m => { onPk[m] = new Set(((dev.pk[m] || {}).items || []).map(i => C.itemKey(i, fixed)).filter(Boolean)); });
    Object.values((dev.tags && dev.tags.tagmap) || {}).forEach(i => { if (i) nTag[String(i)] = (nTag[String(i)] || 0) + 1; });
    let site = null;
    try {
      const {data, error} = await sb.rpc("site_catalog_view", {p_store: STORE.id});
      if (!error && data && Array.isArray(data.rows)) { site = {}; data.rows.forEach(r => { if (r.plu != null && (!site[String(r.plu)] || r.status === "active")) site[String(r.plu)] = r; }); }
    } catch (e) { /* בלי עמודת אתר */ }
    let ctn = null;                                            // עמדת הקרטונים (0232): card_station_list – בלי הפונקציה, בלי עמודה
    try {
      const {data, error} = await sb.rpc("card_station_list", {p_store: STORE.id});
      if (!error && Array.isArray(data)) { ctn = {}; data.forEach(r => { if (r.plu != null) ctn[String(r.plu)] = r; }); }
    } catch (e) { /* בלי עמודת עמדה */ }
    const esl = meta.esl_device || "esl";
    const D = scales.map(m => ({k: "s" + m, he: m, kind: "scale", m})).concat(packers.map(m => ({k: "p" + m, he: m, kind: "packer", m})),
      ctn ? [{k: "ctn", he: "עמדה", kind: "ctn"}] : [], [{k: "tag", he: "תגים", kind: "tag"}], site ? [{k: "site", he: "אתר", kind: "site"}] : []);
    const rowOf = p => {
      const k = String(p.plu), c = {};
      D.forEach(d => {
        if (d.kind === "scale") c[d.k] = C.destCell(C.wantOn(p, meta, d.m), onSc[d.m].has(k), 0, "scale");
        else if (d.kind === "packer") c[d.k] = onPk[d.m].has(k) ? {state: "ok", text: "במכונה", why: "לפי מה שבמכונה"} : {state: "off", text: "לא במכונה", why: ""};
        else if (d.kind === "tag") c[d.k] = C.destCell(C.wantOn(p, meta, esl), !!nTag[k], 0, "tag", nTag[k] || 0);
        else if (d.kind === "ctn") c[d.k] = C.cartonCell(ctn[k] || {station: null});
        else c[d.k] = C.siteCell(site[k] ? {on_site: true, status: site[k].status} : {on_site: false});
      });
      // gap = ⚠, או כרטיס חדש שמחכה לסימון (1.1.98)
      return {p, c, warn: D.some(d => c[d.k].state === "warn" || c[d.k].state === "newcard"), mark: D.some(d => c[d.k].state === "newcard"),
        any: D.some(d => c[d.k].state === "ok" || c[d.k].state === "warn")};
    };
    const rows = all.map(rowOf).filter(r => r.any || r.mark || (r.p.store && r.p.store.source !== "pos"));
    const nMark = rows.filter(r => r.mark).length;
    const sum = D.map(d => ({d, ok: rows.filter(r => r.c[d.k].state === "ok").length, no: rows.filter(r => r.c[d.k].state === "off" || r.c[d.k].state === "newcard").length, w: rows.filter(r => r.c[d.k].state === "warn").length}));
    const groups = [...new Set(rows.map(r => (r.p.store || {}).group).filter(g => g != null))].sort((a, b) => a - b);
    const sym = c => `<span class="pw-c ${c.state}" title="${esc(c.text + (c.why ? " · " + c.why : ""))}">${c.state === "warn" ? "⚠" : c.state === "ok" ? "✓" : "○"}</span>`;
    v.innerHTML = `<p class="pcx-back"><a href="#products" class="link">← כל המוצרים</a></p><h2>מה נשלח לאן</h2>
      <p class="mut">תצוגה בלבד. ✓ נשלח · ○ לא נשלח · <b class="pw-w">⚠</b> צריך ולא נמצא, או נמצא ולא צריך. מכונות האריזה – לפי מה שבמכונה.${meta.new_cards_need_mark ? ` <span class="pw-c newcard">○</span> כרטיס חדש – לא נשלח לשום מכשיר עד שמסמנים לאן.` : ""}</p>
      ${nMark ? `<p class="pcx-alert"><b><span class="num">${nMark}</span> ${nMark === 1 ? "כרטיס חדש מחכה" : "כרטיסים חדשים מחכים"} לסימון לאן לשלוח – בכרטיס, "הוסף ל…"</b></p>` : ""}
      <div class="pw-sum">${sum.map(x => `<div><b>${x.d.kind === "scale" ? "משקל " : x.d.kind === "packer" ? "מכונה " : ""}<span class="num">${esc(x.d.he)}</span></b>
        <span><span class="num">${x.ok}</span> נשלח · <span class="num">${x.no}</span> לא${x.w ? ` · <b class="pw-w"><span class="num">${x.w}</span> ⚠</b>` : ""}</span></div>`).join("")}</div>
      ${site ? "" : `<p class="mut pcd-note">עמודת האתר מופיעה רק למי שיש לו מסך המכירות. בכל כרטיס רואים את האתר.</p>`}
      <div class="pw-f"><label class="pcd-chk"><input type="checkbox" id="pwGaps"${WHERE_F.gaps ? " checked" : ""}> רק פערים</label>
        <select id="pwDest" aria-label="יעד"><option value="">כל היעדים</option>${D.map(d => `<option value="${d.k}"${WHERE_F.dest === d.k ? " selected" : ""}>${d.kind === "scale" ? "משקל " : d.kind === "packer" ? "מכונה " : ""}${esc(d.he)}</option>`).join("")}</select>
        <select id="pwGrp" aria-label="קבוצה"><option value="">כל הקבוצות</option>${groups.map(g => `<option value="${g}"${String(WHERE_F.group) === String(g) ? " selected" : ""}>${g}${(meta.groups || {})[String(g)] ? " · " + esc(meta.groups[String(g)]) : ""}</option>`).join("")}</select>
        <input type="search" id="pwQ" placeholder="חיפוש לפי שם או קוד" value="${esc(WHERE_F.q)}" autocomplete="off"></div>
      <p class="mut" id="pwN"></p>
      <div class="pcx-tw"><table class="pcd-wt pw-t"><thead><tr><th>פריט</th>${D.map(d => `<th>${esc(d.he)}</th>`).join("")}</tr></thead><tbody id="pwB"></tbody></table></div>`;
    const draw = () => {
      const q = WHERE_F.q.trim();
      const list = rows.filter(r => (!WHERE_F.gaps || (WHERE_F.dest ? ["warn", "newcard"].includes(r.c[WHERE_F.dest].state) : r.warn))
        && (!WHERE_F.dest || WHERE_F.gaps || r.c[WHERE_F.dest].state !== "off")
        && (WHERE_F.group === "" || String((r.p.store || {}).group) === String(WHERE_F.group))
        && (!q || pname(r.p).includes(q) || String(r.p.plu).startsWith(q)));
      $("#pwN").textContent = `${list.length} פריטים${list.length > 400 ? " · מוצגים 400 הראשונים" : ""}`;
      $("#pwB").innerHTML = list.slice(0, 400).map(r => `<tr data-plu="${esc(r.p.plu)}"><td><a class="link" href="#products:${esc(r.p.plu)}">${esc(pname(r.p))}</a> <span class="mut num">${esc(r.p.plu)}</span></td>${D.map(d => `<td>${sym(r.c[d.k])}</td>`).join("")}</tr>`).join("")
        || `<tr><td colspan="${D.length + 1}" class="mut">${WHERE_F.gaps ? "אין פערים" : "לא נמצא"}</td></tr>`;
      qa("#pwB tr[data-plu]").forEach(tr => tr.onclick = e => { if (!e.target.closest("a")) location.hash = "#products:" + tr.dataset.plu; });
    };
    $("#pwGaps").onchange = e => { WHERE_F.gaps = e.target.checked; draw(); };
    $("#pwDest").onchange = e => { WHERE_F.dest = e.target.value; draw(); };
    $("#pwGrp").onchange = e => { WHERE_F.group = e.target.value; draw(); };
    $("#pwQ").oninput = e => { WHERE_F.q = e.target.value; draw(); };
    draw();
  }

  async function viewProducts(arg) {
    if (arg === "where") return viewWhere();
    if (arg) return viewCard(arg);
    const v = $("#v");
    v.innerHTML = `<h2>מוצרים</h2><p><a class="link" href="#products:where">מה נשלח לאן – משקלים, מכונות, תגים ואתר</a></p><input type="search" id="pq" placeholder="חיפוש לפי שם, קוד או ברקוד" aria-label="חיפוש" autocomplete="off"><p class="mut" id="pcnt"></p><div class="list" id="ppl"><div class="empty">טוען…</div></div>`;
    const all = await loadProducts();
    const dev = await loadDev().catch(() => null);
    const onSc = new Set(), onPk = new Set(), onTag = new Set();
    if (dev) {
      Object.values(dev.snaps).forEach(s => (s.products || []).forEach(r => onSc.add(String(r[0]))));
      const fixed = (dev.tags && dev.tags.fixed_prefixes) || [];
      Object.values(dev.pk).forEach(x => (x.items || []).forEach(i => { const k = C.itemKey(i, fixed); if (k) onPk.add(k); }));
      Object.values((dev.tags && dev.tags.tagmap) || {}).forEach(i => i && onTag.add(String(i)));
    }
    const draw = () => {
      const q = $("#pq").value.trim();
      const rows = all.filter(p => !q || pname(p).includes(q) || String(p.plu).startsWith(q) || String(p.barcode || "").includes(q)).slice(0, 80);
      $("#pcnt").textContent = `${all.length} מוצרים${q ? ` · ${rows.length} תואמים` : ""}`;
      $("#ppl").innerHTML = rows.map(p => { const k = String(p.plu);
        const chips = [onSc.has(k) && "משקל", onPk.has(k) && "אריזה", onTag.has(k) && "תג"].filter(Boolean);
        return `<a class="row" href="#products:${p.plu}"><span>${esc(pname(p))}<br><span class="mut" style="font-size:13px"><span class="num">${p.plu}</span>${chips.length ? " · " + chips.join(" · ") : ""}</span></span><b class="num">${p.pos && p.pos.price != null ? "₪" + (p.pos.price / 100).toFixed(2) : ""}</b></a>`; }).join("") || `<div class="empty">לא נמצא</div>`;
    };
    $("#pq").oninput = draw; draw();
  }

  const fieldInput = (f, cur, meta, ro) => {
    const v = cur.value, dis = ro || !cur.known ? " disabled" : "";
    if (f.kind === "seg") return `<div class="seg pcd-seg" data-k="${f.k}">${f.opts.filter(o => !(f.needs && f.needs[o]) || f.needs[o](meta) || (v || "") === o).map(o => `<button type="button" data-v="${esc(o)}" class="${(v || "") === o ? "on" : ""}"${dis}>${esc((f.labels && f.labels[o]) || o || "—")}</button>`).join("")}</div>`;
    if (f.kind === "bool") return `<label class="pcd-chk"><input type="checkbox" data-k="${f.k}"${v ? " checked" : ""}${dis}> כן</label>`;
    if (f.kind === "days") return `<input type="number" inputmode="numeric" min="0" max="999" data-k="${f.k}" value="${v == null ? "" : v}" placeholder="${f.k === "use_by_days" ? "לפי הכללים" : "—"}"${dis}>`;
    if (f.kind === "int") return `<input type="number" inputmode="numeric" min="${f.min}" max="${f.max}" step="1" data-k="${f.k}" value="${v == null ? "" : v}" placeholder="—"${dis}>`;
    if (f.kind === "group") {
      const gs =Object.entries((meta && meta.groups) || {}).sort((a, b) => +a[0] - +b[0]);
      if (v != null && !gs.some(([n]) => +n === v)) gs.unshift([String(v), ""]);
      return `<select data-k="${f.k}"${dis}>${gs.map(([n, nm]) => `<option value="${n}"${+n === v ? " selected" : ""}>${n}${nm ? " · " + esc(nm) : ""}</option>`).join("")}</select>`;
    }
    if (f.kind === "tray") {
      const ts = (meta && meta.trays) || [];
      return `<select data-k="${f.k}"${dis}><option value="">בלי מגש</option>${ts.map(t => `<option value="${t.id}"${t.id === v ? " selected" : ""}>${esc(t.name)}${t.tare_g ? ` · ${t.tare_g} גרם` : ""}</option>`).join("")}</select>`;
    }
    if (f.kind === "area") return `<textarea data-k="${f.k}" rows="3" maxlength="${f.max}"${dis}>${esc(v || "")}</textarea>`;
    if (f.kind === "nutrition") return `<div class="pcd-nut" data-k="${f.k}">${C.NUTRITION.map(n => `<label><span>${n}</span><input data-n="${esc(n)}" value="${esc((v || {})[n] || "")}" inputmode="decimal" maxlength="40"${dis}></label>`).join("")}</div>`;
    if (f.kind === "override") { const o = v || {};
      return `<div class="pcd-ovr" data-k="${f.k}">${[["packer", "מכונות האריזה"], ["scale", "משקלים"]].map(([w, he]) => `<label><span>${he}</span><input type="text" inputmode="numeric" maxlength="4" data-o="${w}" value="${o[w] == null ? "" : o[w] === "none" ? "בלי" : o[w]}" placeholder="לפי הכלל"${dis}></label>`).join("")}</div>`; }
    if (f.kind === "sentences") {
      const lib = (meta && meta.sentences) || [];
      if (!lib.length) return `<p class="mut pcd-h">ספריית המשפטים תגיע מהמחשב בחנות (מבנה הנתונים, שלב 1). עד אז – המשפטים לפי הכלל.</p>`;
      const KIND = {storage: "אחסון", kosher: "כשרות", allergen: "אלרגנים", thawed: "מופשר", legal: "חוק", other: "אחר"};
      const by = {}; lib.filter(x => x.active !== false || (v || []).includes(x.id)).forEach(x => { (by[x.kind] = by[x.kind] || []).push(x); });
      return `<div class="pcd-sen" data-k="${f.k}">${Object.entries(by).map(([k, xs]) => `<fieldset><legend>${esc(KIND[k] || k)}</legend>${xs.map(x => `<label class="pcd-chk"><input type="checkbox" data-id="${x.id}"${(v || []).includes(x.id) ? " checked" : ""}${dis}> ${esc(x.text)}</label>`).join("")}</fieldset>`).join("")}</div>`;
    }
    return `<input data-k="${f.k}" value="${esc(v || "")}" maxlength="${f.max}"${dis}>`;
  };
  function readForm(box) {
    const form = {};
    qa("[data-k]", box).forEach(el => {
      const k = el.dataset.k;
      if (el.classList.contains("pcd-seg")) { const on = q1("button.on", el); form[k] = on ? on.dataset.v : ""; }
      else if (el.classList.contains("pcd-nut")) { form[k] = {}; qa("input", el).forEach(i => { form[k][i.dataset.n] = i.value; }); }
      else if (el.classList.contains("pcd-ovr")) { form[k] = {}; qa("input", el).forEach(i => { form[k][i.dataset.o] = i.value; }); }
      else if (el.classList.contains("pcd-sen")) form[k] = qa("input:checked", el).map(i => +i.dataset.id);
      else if (el.type === "checkbox") form[k] = el.checked;
      else form[k] = el.value;
    });
    return form;
  }
  /** כתיבת ערך לטופס (בשביל "לקבל מהמכשיר לכרטיס") */
  function setForm(box, k, v) {
    const el = q1(`[data-k="${k}"]`, box); if (!el || el.disabled) return false;
    if (el.classList.contains("pcd-seg")) { const b = qa("button", el).find(x => x.dataset.v === String(v)); if (!b || b.disabled) return false; qa("button", el).forEach(x => x.classList.toggle("on", x === b)); return true; }
    if (el.type === "checkbox") el.checked = !!v; else el.value = v == null ? "" : v;
    return true;
  }

  /* ---------- כרטיס מוצר אחד עם לשוניות (16/12, שלב 3) ----------
     למעלה: שם, קודים, מחיר מהקופה, סימנים, המכשירים במבט אחד (ירוק = כמו בכרטיס, אדום = מדפיס אחרת, מקווקו = לא במכשיר)
     והפרטים הראשיים לעריכה. מתחת – לשוניות. טופס אחד לכל הלשוניות; שמירה אחת דרך "מה ישתנה".
     מנהל משנה והבעלים מקבל התראה (product_card_save, כשייפתח בענן); עד אז – product_card_propose (אישור הבעלים). */
  let CARD_TAB = "scale";
  const RC = {};                                         // מתכון / אריזות לכל מוצר – פעם אחת לכל פתיחה של המסך
  const SRC_HE = {card: "בכרטיס", cloud: "מהענן", device_revert: "הסוכן – החזרה במכשיר", import: "ייבוא", rule: "לפי כלל", override: "חריגה בכרטיס"};
  const src = (t, own) => `<span class="pcx-src${own ? " own" : ""}">${esc(t)}</span>`;

  async function viewCard(arg) {
    const [plu, tabArg] = String(arg).split(":");
    if (tabArg && C.TABS.some(t => t[0] === tabArg)) CARD_TAB = tabArg;
    const v = $("#v");
    v.innerHTML = `<p><a href="#products" class="link">← כל המוצרים</a></p><div class="empty">טוען…</div>`;
    const all = await loadProducts();
    const p = all.find(x => String(x.plu) === String(plu));
    if (!p) { v.innerHTML = `<p><a href="#products" class="link">← כל המוצרים</a></p><p class="mut">המוצר ${esc(plu)} לא נמצא בחנות.</p>`; return; }
    const dev = await loadDev().catch(() => ({snaps: {}, pk: {}, texts: {}, tags: null, meta: {}}));
    const meta = dev.meta || {}, s = p.store || {}, pos = p.pos || {};
    const fixed = (dev.tags && dev.tags.fixed_prefixes) || [];
    const scH = C.scalesOf(p.plu, dev.snaps), pkH = C.packersOf(p.plu, dev.pk, fixed), tgH = C.tagsOf(p.plu, dev.tags);
    const ro = !canPropose(), old = !("full_name_own" in s);
    const scales = Object.keys(dev.snaps).length ? Object.keys(dev.snaps).sort() : (meta.scales || []);
    const packers = Object.keys(dev.pk).length ? Object.keys(dev.pk).sort() : (meta.packers || []);
    const ov = meta.overrides || {};
    // סעיף 3: כרטיס חדש נפתח במתכון (כרטיס → מתכון → חזרה → שמירה). חזרה מהמתכון – גם ללשונית המתכון
    const back = readBack(p.plu);
    if (back) CARD_TAB = "recipe"; else if (!tabArg && C.isNewCard(p, meta)) CARD_TAB = "recipe";
    const fmtSrc = {rule: "לפי כלל", group: "לפי הקבוצה", product: "במוצר", default: "ברירת מחדל"}[s.fmt_from] || s.fmt_from || "";
    const diffs = C.deviceDiffs(p, scH, pkH, dev.texts || {});
    const rules = C.rulesOf(p, {});
    const R = (rules && rules.r) || {};
    const trays = meta.trays || [];
    const fieldsOf = tab => C.CARD_FIELDS.filter(f => C.FIELD_TAB[f.k] === tab);
    const fieldBlock = f => {
      const cur = C.fieldValue(p, f);
      if (f.optional && !cur.known) return "";
      if (f.needMeta && !meta[f.needMeta]) return "";        // אפשרות שהלקוח לא הדליק (סעיף 6)
      const wide = ["nutrition", "area", "sentences", "override"].includes(f.kind) ? " wide" : "";
      const now = f.k === "use_by_days" && s.use_by !== undefined ? ` <span class="mut">(בפועל: ${C.daysHe(s.use_by)})</span>` : "";
      const lock = f.stage1 && !cur.known ? `<span class="mut pcd-h pcx-lock">ייפתח לעריכה אחרי עדכון המחשב בחנות (מבנה הנתונים, שלב 1)</span>` : "";
      const fatOff = f.k === "fat_level" && !C.fatApplies(s.prep);   // רמת שומן – רק לטחונים
      const fatWarn = fatOff && cur.value ? `<span class="pcd-h pcx-warn-t">רמת שומן רק לטחון או טחון מתובל – לנקות או לשנות את סוג המוצר</span>` : "";
      return `<div class="pcd-f${wide}${f.stage1 && !cur.known ? " locked" : ""}" data-f="${f.k}"${fatOff && !cur.value ? " hidden" : ""}>${fatWarn}<label>${f.he}${now}${f.recipeKey ? ` <span class="pcx-recsrc" data-recsrc="${f.k}"></span>` : ""}</label>${fieldInput(f, cur, meta, ro)}${f.hint ? `<span class="mut pcd-h">${f.hint}</span>` : ""}${lock}<span class="pcd-err" data-err="${f.k}"></span></div>`;
    };
    const fields = tab => `<div class="pcd-form">${fieldsOf(tab).map(fieldBlock).join("")}</div>`;
    const keysOf = m => Object.keys(diffs).filter(k => k === m || k.startsWith(m + " · "));
    const nDiff = m => keysOf(m).reduce((a, k) => a + diffs[k].length, 0);

    /* ---- המכשירים במבט אחד ---- */
    /* "לאן נשלח" (שלב א, תצוגה בלבד): נמצא? + צריך להישלח? עם הסיבה. ⚠ ענבר = צריך ולא נמצא / נמצא ולא צריך */
    const cell = (label, c, tab, id) => `<button type="button" class="pcx-dev ${c.state}" data-tab="${tab}"${id ? ` id="${id}"` : ""}><i aria-hidden="true">${c.state === "warn" ? "⚠" : ""}</i><b>${label}</b><small>${esc(c.text)}</small>${c.why ? `<em>${esc(c.why)}</em>` : ""}</button>`;
    const cells = scales.map(m => cell(`משקל <span class="num">${esc(m)}</span>`, C.destCell(C.wantOn(p, meta, m), scH.some(h => h.machine === m), nDiff(m), "scale"), "scale"))
      .concat(packers.map(m => { const hs = pkH.filter(h => h.machine === m), n = nDiff(m);
        const x = C.packerMark(p.plu, ((dev.pk[m] || {}).meta) || {}, ov[m]);
        const why = x.pend === "create" ? "סומן – ייפתח" : x.pend === "delete" ? "סומן – יימחק" : x.warn || x.failed ? "סימון – לבדוק"
          : x.mark === "include" ? "סומן להוספה" : x.mark === "exclude" ? "סומן להסרה" : "לפי מה שבמכונה";
        return cell(`מכונה <span class="num">${esc(m)}</span>`, {state: x.pend || x.warn || x.failed ? "warn" : !hs.length ? "off" : n ? "bad" : "ok", text: !hs.length ? "לא במכונה" : n ? (n === 1 ? "שדה אחד שונה מהכרטיס" : `${n} שדות שונים מהכרטיס`) : hs.length > 1 ? `${hs.length} פריטים` : "כמו בכרטיס", why}, "packer"); }))
      .concat([cell("עמדת קרטונים", {state: "off", text: "…", why: ""}, "carton", "pxCtnCell")])
      .concat([cell("תגים", C.destCell(C.wantOn(p, meta, meta.esl_device || "esl"), tgH.length > 0, 0, "tag", tgH.length), "tag")])
      .concat([cell("אתר", {state: "off", text: "…", why: ""}, "site", "pxSiteCell")]).join("");

    const chips = [s.kosher, s.storage, s.prep, pos.weighable ? "שקיל" : pos.weighable === false ? "יחידות" : "", s.thawed ? "מופשר" : "",
      s.pack_kind === "block" ? "גוש" : s.pack_kind === "retail" ? "קמעונאי" : "", s.dry_aged ? "יישון יבש" : "", (s.fat_level || (p.cloud || {}).fat_level) && C.fatApplies(s.prep) ? "שומן " + (s.fat_level || p.cloud.fat_level) : "",
      s.source === "internal" ? "קוד פנימי – בלי קופה" : ""]
      .filter(Boolean).map((c, i) => `<span class="pcx-chip${i < 3 ? "" : " soft"}">${esc(c)}</span>`).join("");
    const blocks = (R.blocks || []).map(b => `<div class="pcx-alert bad" role="alert"><b>${esc(b)}</b></div>`).join("")
      + (R.warns || []).map(w => `<div class="pcx-alert"><b>${esc(w)}</b></div>`).join("");
    const dk = Object.keys(diffs);
    const firstTab = dk.some(k => scales.includes(k)) && !dk.some(k => packers.some(m => k === m || k.startsWith(m + " · "))) ? "scale" : "packer";
    const diffAlert = dk.length ? `<div class="pcx-alert"><b>${dk.length === 1 ? "מקום אחד במכשירים מדפיס" : `<span class="num">${dk.length}</span> מקומות במכשירים מדפיסים`} אחרת מהכרטיס: ${dk.map(k => `<span class="num">${esc(k)}</span>`).join(" · ")}</b>
      <button type="button" class="btn ghost" data-tab="${firstTab}">לפירוט</button></div>` : "";

    /* ---- טבלת הבדלים למכשירים ---- */
    const diffTable = ms => {
      const ks = dk.filter(k => ms.some(m => k === m || k.startsWith(m + " · ")));
      if (!ks.length) return "";
      return `<h3>מה המכשיר מדפיס מול הכרטיס</h3><div class="pcx-tw"><table class="pcd-wt pcx-diff"><thead><tr><th>מכשיר</th><th>מה</th><th>בכרטיס</th><th>במכשיר</th>${ro ? "" : "<th></th>"}</tr></thead><tbody>
        ${ks.map(k => diffs[k].map((d, i) => `<tr>${i ? "<td></td>" : `<td class="num">${esc(k)}</td>`}<td>${esc(d.field)}</td><td>${esc(d.card)}</td><td class="pcx-bad">${esc(d.dev)}</td>
          ${ro ? "" : `<td>${d.take ? `<button type="button" class="link" data-take="${esc(d.take.k)}" data-val="${esc(d.take.v)}">לקבל לכרטיס</button>` : ""}</td>`}</tr>`).join("")).join("")}</tbody></table></div>
        <p class="mut pcd-note">הכרטיס קובע (החלטת אפי). השליחה למכשירים, כולל החזרה לבד למה שבכרטיס, נבנית בשלבים 5–7 ותצא רק באישור. "לקבל לכרטיס" ממלא את השדה כאן – ונשמר רק דרך "מה ישתנה".</p>`;
    };

    /* ---- משקלים ---- */
    const scRows = scales.map(m => {
      const h = scH.find(x => x.machine === m), o = (ov[m] || {})[String(p.plu)], w = C.wantOn(p, meta, m);
      const det = h ? `פורמט <span class="num">${esc(h.fmt)}</span> · קבוצה <span class="num">${esc(h.group)}</span> · ${h.use_by ? `<span class="num">${h.use_by}</span> ימים` : "בלי תוקף"}${o ? ` · ${o === "include" ? "נוסף ידנית" : "הוסר ידנית"}` : ""}`
        : `לא במשקל${o === "exclude" ? " · הוסר ידנית" : w.mark ? " · כרטיס חדש – צריך לסמן לאן" : w.hard ? " · " + esc(w.why) : ""}`;
      const act = ro || (!h && w.hard) ? "" : `<span class="pcd-acts">${h ? `<button type="button" class="btn ghost" data-dev="${esc(m)}" data-op="exclude">הסר מ־${esc(m)}</button>` : `<button type="button" class="btn ghost" data-dev="${esc(m)}" data-op="include">הוסף ל־${esc(m)}</button>`}${o ? `<button type="button" class="link" data-dev="${esc(m)}" data-op="group">לפי הקבוצה</button>` : ""}</span>`;
      return devRow(m, "משקל", !!h, det, act, nDiff(m));
    }).join("");
    /* מכונות אריזה: מ-1.1.99 (card_devices בדוח המכונה) – הוסף / הסר = סימון בכרטיס (include/exclude), החבילה פותחת/מוחקת בסבב שלה.
       במכונות אין "לפי הקבוצה" – "בטל סימון" (group) = לא נוגעים במה שבמכונה. פריט כפול (הקוד ב-2 פריטים) – נשאר "הסר פריט N" (op delete) */
    const pkMarkRow = (m, hs, lab) => {
      const pm = ((dev.pk[m] || {}).meta) || {}, x = C.packerMark(p.plu, pm, ov[m]);
      const off = x.live ? "" : " (רק דוח – הכתיבה למכונה עוד כבויה)";
      const st = x.failed ? ` · <span class="tag warn">נכשל: ${esc(x.failed)}</span>`
        : x.warn ? ` · <span class="tag warn">${esc(x.warn)}</span>`
        : x.pend === "create" ? ` · סומן להוספה – ייפתח בסבב הבא${off}` : x.pend === "delete" ? ` · סומן להסרה – יימחק בסבב הבא${off}`
        : x.mark === "include" ? " · סומן להוספה" : x.mark === "exclude" ? " · סומן להסרה" : "";
      const btn = (op, t, item) => `<button type="button" class="btn ghost" data-dev="${esc(m)}" data-op="${op}"${item ? ` data-item="${item}"` : ""}>${t}</button>`;
      const unmark = x.mark ? `<button type="button" class="link" data-dev="${esc(m)}" data-op="group">בטל סימון</button>` : "";
      if (!hs.length) return devRow(m, "מכונת אריזה", false, `לא במכונה${lab ? " · " + esc(lab) : ""}${st}`,
        ro ? "" : `<span class="pcd-acts">${x.mark === "include" ? "" : btn("include", `הוסף ל־${esc(m)}`)}${unmark}</span>`, 0);
      return hs.map((h, i) => devRow(m, "מכונת אריזה", true,
        `פריט <span class="num">${h.item}</span> · ${esc(h.name)} · פורמט <span class="num">${h.fmt || "—"}</span> · ${h.use_by ? `<span class="num">${h.use_by}</span> ימים` : "בלי תוקף"}${h.kosher ? " · " + esc(h.kosher) : ""}${i === 0 && hs.length > 1 ? ` · <span class="tag warn">הקוד מודפס ב־<span class="num">${hs.length}</span> פריטים</span>` : ""}${i === 0 ? st : ""}`,
        ro ? "" : `<span class="pcd-acts">${hs.length > 1 ? btn("delete", `הסר פריט ${h.item}`, h.item) : x.mark === "exclude" ? "" : btn("exclude", `הסר מ־${esc(m)}`)}${i === 0 ? unmark : ""}</span>`,
        (diffs[hs.length > 1 ? `${m} · פריט ${h.item}` : m] || []).length)).join("");
    };
    const pkRows = packers.map(m => {
      const hs = pkH.filter(x => x.machine === m), lab = (((dev.pk[m] || {}).meta) || {}).label || "";
      if ("card_devices" in (((dev.pk[m] || {}).meta) || {})) return pkMarkRow(m, hs, lab);
      if (!hs.length) return devRow(m, "מכונת אריזה", false, `לא במכונה${lab ? " · " + esc(lab) : ""}`, ro ? "" : `<span class="pcd-acts"><button type="button" class="btn ghost" data-dev="${esc(m)}" data-op="create">הקם ב־${esc(m)}</button></span>`, 0);
      return hs.map((h, i) => devRow(m, "מכונת אריזה", true,
        `פריט <span class="num">${h.item}</span> · ${esc(h.name)} · פורמט <span class="num">${h.fmt || "—"}</span> · ${h.use_by ? `<span class="num">${h.use_by}</span> ימים` : "בלי תוקף"}${h.kosher ? " · " + esc(h.kosher) : ""}${i === 0 && hs.length > 1 ? ` · <span class="tag warn">הקוד מודפס ב־<span class="num">${hs.length}</span> פריטים</span>` : ""}`,
        ro ? "" : `<span class="pcd-acts"><button type="button" class="btn ghost" data-dev="${esc(m)}" data-op="delete" data-item="${h.item}">הסר מ־${esc(m)}${hs.length > 1 ? ` (פריט ${h.item})` : ""}</button></span>`,
        (diffs[hs.length > 1 ? `${m} · פריט ${h.item}` : m] || []).length)).join("");
    }).join("");

    const groups = C.previewGroups(scH, dev.snaps);
    const pvSc = groups.map(g => ({id: "sc-" + g.machines.join("-"), kind: "scale", machine: g.first.machine, title: `משקל ${g.machines.join(" · ")}`, sub: `${g.first.fmt}${g.machines.length > 1 ? " · אותה מדבקה" : ""}`}));
    const pvPk = pkH.filter((h, i) => pkH.findIndex(x => x.machine === h.machine) === i)
      .map(h => ({id: "pk-" + h.machine, kind: "packer", machine: h.machine, item: h.item, title: `מכונת אריזה ${h.machine}`, sub: `פריט ${h.item} · פורמט ${h.fmt || "—"}`}))
      .concat(packers.filter(m => !pkH.some(h => h.machine === m)).map(m => ({id: "pkn-" + m, kind: "packer_new", machine: m, title: `מכונת אריזה ${m} – אם יוקם`, sub: "עוד לא במכונה"})));
    const pvHtml = list => !list.length ? "" : `<h3>המדבקה</h3>${canPropose() ? "" : `<p class="mut">תצוגה מקדימה – לבעלים ולמנהל.</p>`}<div class="pcd-pvs">${list.map(x => `<div class="pcd-pv" id="pv-${esc(x.id)}"><div class="pcd-pvh"><b>${esc(x.title)}</b><span class="mut num">${esc(x.sub)}</span></div><div class="pcd-pvb"><span class="mut">${canPropose() ? "מבקש מהחנות…" : ""}</span></div></div>`).join("")}</div>`;

    /* ---- תג ---- */
    const tagName = meta.esl_name === "full" ? (s.name || pos.name_short) : (pos.name_short || s.name);
    const approx = `<div class="pcd-tag" aria-label="תצוגה משוערת של התג"><span class="pcd-tn">${esc(tagName || "")}</span>
          <span class="pcd-tp num">${pos.price != null ? (pos.price / 100).toFixed(2) : "—"}</span><span class="pcd-tu">₪ ${pos.weighable ? "לק\"ג" : "ליחידה"}</span>
          <span class="pcd-tb num">${esc(p.plu)}</span></div>`;
    /* "לאן נשלח" לתגים (1.1.98, esl_overrides): הוסף לתגים / הסר מהתגים / לפי הקבוצה – devices: {<esl_device>: include|exclude|group}.
       "נשלח" = הפריט בקובץ לשרת התגים; תג על המדף = שיוך נפרד (מסך "תגים") */
    const eslDev = meta.esl_device || "esl", tgW = C.wantOn(p, meta, eslDev), tgO = (ov[eslDev] || {})[String(p.plu)];
    const tgAct = ro || !meta.esl_overrides || (!tgW.want && tgW.hard) ? "" : `<span class="pcd-acts">${tgW.want
      ? `<button type="button" class="btn ghost" data-dev="${esc(eslDev)}" data-op="exclude">הסר מהתגים</button>`
      : `<button type="button" class="btn ghost" data-dev="${esc(eslDev)}" data-op="include">הוסף לתגים</button>`}${tgO ? `<button type="button" class="link" data-dev="${esc(eslDev)}" data-op="group">לפי הקבוצה</button>` : ""}</span>`;
    const tgSend = tgW.want == null ? "" : `<div class="pcd-devs">${devRow("", "שרת התגים", !!tgW.want,
      `${tgW.want ? "נשלח" : "לא נשלח"}${tgW.mark ? " · כרטיס חדש – צריך לסמן לאן" : tgW.why ? " · " + esc(tgW.why) : ""}`, tgAct, 0)}</div>`;
    const tds = (dev.tags && dev.tags.tag_designs) || {};
    const tagCards = tgH.map(t => { const d = tds[t.tag];
      return `<div class="pcd-tagwrap" data-tag="${esc(t.tag)}">
        <div class="pcd-tagimg">${approx}</div>
        <dl class="facts pcd-tf"><dt>מספר תג</dt><dd class="num">${esc(t.tag)}</dd>
          <dt>מציג</dt><dd>${t.promo ? "מבצע" : t.locked ? "תג נעול: " + esc(t.locked) : "מחיר המוצר"}</dd>
          <dt>עיצוב</dt><dd class="pcd-tdes">${d ? `סוג <span class="num">${esc(d[0])}</span> · עיצוב <span class="num">${esc(d[1])}</span>${d[2] ? "" : " (כנראה)"}` : t.promo && t.promo.location ? esc(t.promo.location) : "לפי שרת התגים"}</dd>
          <dt>עודכן</dt><dd>${t.sent ? `<span class="num">${when(t.sent)}</span>` : "עוד לא נרשם"}</dd></dl></div>`; }).join("");

    /* ---- מלל: מה כל מכשיר מדפיס ---- */
    const noRules = `<p class="mut pcd-note pcx-norules">מנוע הכללים (תוקף, כשרות, אחסון, אלרגנים) עוד לא מחובר – מוצג מה ששמור בכרטיס היום.</p>`;
    const ruleSent = (R.sentences || []).length ? `<h3>משפטים על המדבקה</h3><ul class="pcx-sent">${R.sentences.map(x => `<li>${esc(x.text)} ${src(x.source === "card" ? "נבחר בכרטיס" : x.rule ? "כלל: " + x.rule : "לפי כלל", x.source === "card")}</li>`).join("")}</ul>` : "";
    const pkTexts = pkH.map(h => { const ts = C.machineTexts(h, (dev.texts || {})[h.machine]);
      if (!ts.length) return "";
      return `<div class="pcx-mt"><h4>מכונה <span class="num">${esc(h.machine)}</span> · פריט <span class="num">${h.item}</span></h4><dl>${ts.map(x => `<dt>${esc(x.he)} <span class="num mut">${esc(x.no)}</span></dt><dd>${x.text == null ? `<span class="mut">הטקסט לא נקרא</span>` : esc(x.text) || `<span class="mut">ריק</span>`}</dd>`).join("")}</dl></div>`; }).join("");
    const scTexts = groups.map(g => { const f = (((dev.snaps[g.first.machine] || {}).formats) || {})[g.first.fmt] || {};
      const tx = Object.entries(f.texts || {}).sort((a, b) => parseInt(a[0].replace(/\D/g, "")) - parseInt(b[0].replace(/\D/g, ""))).map(([, t]) => t).filter(Boolean);
      return tx.length ? `<div class="pcx-mt"><h4>משקל <span class="num">${esc(g.machines.join(" · "))}</span> · פורמט <span class="num">${esc(g.first.fmt)}</span>${f.name ? " · " + esc(f.name) : ""}</h4><p>${tx.map(esc).join(" · ")}</p></div>` : ""; }).join("");

    /* ---- רכיבים ---- */
    const ingTexts = pkH.map(h => { const g = C.machineTexts(h, (dev.texts || {})[h.machine]).find(x => x.k === "g");
      return g && g.text ? `<div class="pcx-mt"><h4>רכיבים במכונה <span class="num">${esc(h.machine)}</span> · פריט <span class="num">${h.item}</span></h4><p>${esc(g.text)}</p></div>` : ""; })
      .filter((x, i, a) => x && a.indexOf(x) === i).join("");
    const al = R.allergens || {};
    const ruleAl = al.text || al.base || (al.contains || []).length ? `<div class="pcx-rule"><b>לפי הכלל:</b> ${esc(al.text || [al.base, (al.contains || []).length ? "מכיל: " + al.contains.join(", ") : ""].filter(Boolean).join(" "))}</div>` : "";

    /* ---- תוקף ---- */
    const ru = R.use_by || {};
    const cardU = (k, d) => d === undefined ? "—" : C.daysHe(d);
    const pkU = pkH.map(h => `<span class="num">${esc(h.machine)}</span>${pkH.filter(x => x.machine === h.machine).length > 1 ? ` פריט <span class="num">${h.item}</span>` : ""}: ${C.daysHe(h.use_by)}`).join("<br>") || "—";
    const scU = scH.map(h => `<span class="num">${esc(h.machine)}</span>: ${C.daysHe(h.use_by)}`).join("<br>") || "—";
    const ovr = C.fieldValue(p, C.CARD_FIELDS.find(f => f.k === "use_by_override")).value;
    const mark = (rule, card) => rule && rule.days !== undefined && card !== undefined && (rule.none ? card != null && card !== 0 : rule.days != null && +rule.days !== +(card || 0)) ? ` ${src("חריגה מהכלל")}` : "";
    const usebyTable = `<div class="pcx-tw"><table class="pcd-wt pcx-ub"><thead><tr><th></th><th>מכונות האריזה</th><th>משקלים בחנות</th></tr></thead><tbody>
      <tr><td>לפי הכלל</td>${rules ? `<td>${esc(C.useByText(ru.packer)) || "—"}${ru.packer && ru.packer.rule ? `<br><span class="mut">${esc(ru.packer.rule)}</span>` : ""}</td><td>${esc(C.useByText(ru.scale)) || "—"}${ru.scale && ru.scale.rule ? `<br><span class="mut">${esc(ru.scale.rule)}</span>` : ""}</td>` : `<td colspan="2" class="mut">מנוע הכללים עוד לא מחובר</td>`}</tr>
      <tr><td>בכרטיס</td><td>${cardU("packer", s.packer_use_by)}${mark(ru.packer, s.packer_use_by)}</td><td>${cardU("scale", s.use_by)}${s.use_by_own ? ` ${src("נקבע במוצר", true)}` : s.use_by !== undefined ? ` ${src("לפי כלל הפורמט")}` : ""}${mark(ru.scale, s.use_by)}</td></tr>
      ${ovr ? `<tr><td>חריגה בכרטיס</td><td>${ovr.packer == null ? "—" : C.ovrHe(ovr.packer)}</td><td>${ovr.scale == null ? "—" : C.ovrHe(ovr.scale)}</td></tr>` : ""}
      <tr><td>במכשירים היום</td><td>${pkU}</td><td>${scU}</td></tr></tbody></table></div>
      ${(R.exceptions || []).filter(Boolean).length ? `<h3>מה הכרטיס קובע במקום הכלל</h3><ul class="pcx-sent">${R.exceptions.filter(Boolean).map(x => `<li>${esc(x)} ${src("חריגה מהכלל", true)}</li>`).join("")}</ul>` : ""}`;

    /* ---- מגש ---- */
    const tray = trays.find(t => t.id === s.tray_id);

    const panels = {
      recipe: `<div id="pxRecipe"><div class="empty">טוען את המתכון…</div></div>`,
      scale: `<div class="pcx-fmt"><span class="k">מדבקה במשקל לפי הכרטיס</span> <b class="num">${esc(s.label_fmt || "—")}</b> <span class="mut">${esc(fmtSrc)}</span></div>${fieldsOf("scale").map(fieldBlock).join("") ? fields("scale") : ""}
        <div class="pcd-devs">${scRows || `<p class="mut">אין משקלים מחוברים.</p>`}</div>${diffTable(scales)}${pvHtml(pvSc)}
        ${meta.edit_mode === "report" ? `<p class="mut pcd-note">המחשב בחנות במצב בדיקה לכרטיס המוצר: אחרי אישור יחזור "מה היה משתנה", בלי לשנות כלום.</p>` : ""}`,
      packer: `<div class="pcd-devs">${pkRows || `<p class="mut">אין מכונות אריזה מחוברות.</p>`}</div>${diffTable(packers)}${pvHtml(pvPk)}`,
      carton: `<div id="pxCtn"><div class="empty">טוען את הגדרות העמדה…</div></div>`,
      text: `${fields("text")}${rules ? ruleSent : noRules}${pkTexts || scTexts ? `<h3>מה כל מכשיר מדפיס היום</h3><div class="pcx-mts">${pkTexts}${scTexts}</div>` : ""}
        <p class="mut pcd-note">משפט נכתב פעם אחת בספרייה ונבחר כאן. תיקון בספרייה מתעדכן בכל המוצרים, ונשלח למכשירים דרך "מה ישתנה".</p>`,
      ingr: `${fields("ingr")}<div id="pxIngRec"></div>${rules ? ruleAl : ""}${ingTexts ? `<h3>מה המכונה מדפיסה היום</h3><div class="pcx-mts">${ingTexts}</div>` : ""}
        <p class="mut pcd-note">אזהרת אלרגנים בסיסית (נוסח א׳) על כל קפוא ועל כל מתובל טרי. מה שהמתכון מוסיף ("מכיל: גלוטן") – מהמתכון. ערכים תזונתיים רק למוצרים עם מתכון.</p>`,
      variants: `<div id="pxVar"><div class="empty">טוען…</div></div>`,
      tray: `${fields("tray")}<p class="pcx-fmt"><span class="k">משקל מגש ריק</span> <b class="num">${tray && tray.tare_g ? tray.tare_g + " ג׳" : "—"}</b> <span class="mut">נקבע פעם אחת על סוג המגש</span></p>
        ${meta.tare_devices ? `<p class="pcx-fmt"><span class="k">הטרה יורדת ב</span> ${Object.entries(meta.tare_devices).map(([m, on]) => `משקל <span class="num">${esc(m)}</span>: ${on ? "כן" : "לא"}`).join(" · ")} · עמדת קרטונים: כן <span class="mut">(הגדרה ללקוח, בסוכן)</span></p>` : ""}
        <div id="pxPack"></div>
        <p class="mut pcd-note">הכרטיס קובע את המגש, והמכונה מקבלת ממנו. חריג: טחונים ומתובלים עם מתכון – המגש מאריזות המוצר שהוגדרו. המגש שבמכונה (שדה 51) עוד לא נשלח לענן, ולכן אין כאן השוואה למכונה.</p>`,
      useby: `${usebyTable}${rules ? "" : noRules}${fields("useby")}`,
      tag: tgSend + (tagCards ? `<div class="pcd-tags">${tagCards}</div><p class="mut pcd-note" id="pcdTagNote">${canPropose() ? "מבקש משרת התגים את התמונה האמיתית…" : "התג מצויר כאן בקירוב. התמונה האמיתית משרת התגים – לבעלים ולמנהל."}</p>` : `<p class="mut">אין תג שמציג את המוצר. שיוך – במסך "תגים" (סריקת תג ואז מוצר).</p>`),
      history: `<div id="pxHist"><div class="empty">טוען…</div></div>`};

    const tabDot = t => (t === "scale" && scales.some(nDiff)) || (t === "packer" && packers.some(nDiff)) ? `<span class="pcx-dot bad" aria-label="יש הבדלים"></span>` : "";
    v.innerHTML = `<p class="pcx-back"><a href="#products" class="link">← כל המוצרים</a></p>
      <form id="pcdF" class="pcx" autocomplete="off" novalidate>
      <section class="pcx-top">
        <div class="pcx-head"><div class="pcx-pic"><figure class="pcx-photo" id="pxPhoto"><span class="mut">אין תמונה</span></figure>
          ${isOwner() ? `<button type="button" class="btn ghost" id="pxPhotoBtn" hidden>צלם תמונה אחידה</button>` : ""}</div><div><h2>${esc(pname(p))}</h2>
          <div class="pcx-codes"><span>קוד <span class="num">${esc(p.plu)}</span></span>${p.barcode && String(p.barcode) !== String(p.plu) ? `<span>ברקוד <span class="num">${esc(p.barcode)}</span></span>` : ""}${s.group != null ? `<span>קבוצה <span class="num">${esc(s.group)}</span>${(meta.groups || {})[String(s.group)] ? " · " + esc(meta.groups[String(s.group)]) : ""}</span>` : ""}<span>בקופה: ${esc(pos.name_short || "—")}</span><span id="pxVarOf"></span></div></div>
          <div class="pcx-price"><b class="num">${pos.price != null ? "₪" + (pos.price / 100).toFixed(2) : "—"}</b><small>${s.source === "internal" && pos.price == null ? "קוד פנימי – בלי מחיר" : `${pos.weighable ? "לק\"ג" : "ליחידה"} · מהקופה`}</small></div></div>
        ${chips ? `<div class="pcx-chips">${chips}</div>` : ""}
        <div class="pcx-kpis"><div><b id="pxRecName">…</b><span>מתכון</span></div><div><b>${esc(tray ? tray.name : "—")}</b><span>מגש</span></div>
          <div><b>${C.daysHe(s.packer_use_by)} · ${C.daysHe(s.use_by)}</b><span>תוקף: מכונות · משקלים</span></div></div>
        <div class="pcx-devs">${cells}</div>
        <div class="pcx-site" id="pxSite" hidden></div>
      </section>
      ${blocks}${diffAlert}
      <div id="pcdPend"></div>
      <section class="pcx-main"><h3>פרטים ראשיים</h3>
        ${old ? `<p class="mut pcd-note">חלק מהשדות יופיעו לעריכה אחרי עדכון המחשב בחנות לגרסה 1.1.38.</p>` : ""}
        ${fields("top")}
        <details class="pcx-marks"><summary>סימונים לכללים – מופשר, גוש או קמעונאי, סוג בשר ונתח, טחון, יישון</summary>${fields("marks")}</details>
      </section>
      <nav class="pcx-tabs" role="tablist" aria-label="לשוניות הכרטיס">${C.TABS.map(([k, he]) => `<button type="button" role="tab" class="pcx-tab" data-t="${k}" aria-selected="${k === CARD_TAB}">${he}${tabDot(k)}<span class="pcx-dot dirty" hidden></span></button>`).join("")}</nav>
      ${C.TABS.map(([k]) => `<section class="pcx-panel" role="tabpanel" data-t="${k}"${k === CARD_TAB ? "" : " hidden"}>${panels[k]}</section>`).join("")}
      ${ro ? `<p class="mut pcx-ro">צפייה בלבד. שינוי בכרטיס – מנהל או הבעלים.</p>` : `<div class="pcx-save" id="pxSave" hidden><span id="pxSaveN"></span><button type="button" class="btn ghost" id="pxUndo">ביטול</button><button class="btn amber" type="submit">מה ישתנה?</button></div>`}
      </form>
      <div class="foot"><span>עודכן מהחנות ${when(p.synced_at)}</span><span>${dev.tagsAt ? "תגים " + when(dev.tagsAt) : ""}</span>${rules ? `<span>כללים: ${rules.from === "store" ? "מהחנות" : rules.from === "web" ? "בדפדפן" : "שגיאה"}${R.version ? " · " + esc(R.version) : ""}</span>` : ""}</div>`;

    const form = $("#pcdF");
    const dirty = () => {
      if (ro) return;
      const d = C.cardDiff(p, readForm(form), meta), keys = Object.keys(d.fields);
      $("#pxSave").hidden = !d.changes.length;
      $("#pxSaveN").innerHTML = d.changes.length ? `<b class="num">${d.changes.length}</b> ${d.changes.length === 1 ? "שינוי שלא נשמר" : "שינויים שלא נשמרו"}` : "";
      qa(".pcx-tab", form).forEach(b => { q1(".pcx-dot.dirty", b).hidden = !keys.some(k => C.FIELD_TAB[k] === b.dataset.t); });
      qa(".pcd-f", form).forEach(x => x.classList.toggle("changed", keys.includes(x.dataset.f)));
    };
    const fatSync = () => {   // סוג המוצר השתנה בטופס: רמת שומן מופיעה רק לטחון / טחון מתובל, ומתנקה כשהמוצר כבר לא טחון
      const box = q1('[data-f="fat_level"]', form); if (!box || ro) return;
      const on = C.fatApplies(readForm(form).prep);
      if (!on) { qa("button", box).forEach(x => x.classList.toggle("on", x.dataset.v === "")); const w = q1(".pcx-warn-t", box); if (w) w.remove(); }
      box.hidden = !on;
    };
    qa(".pcd-seg button", form).forEach(b => b.onclick = () => { qa("button", b.parentNode).forEach(x => x.classList.toggle("on", x === b)); if (b.parentNode.dataset.k === "prep") fatSync(); dirty(); });
    form.addEventListener("input", dirty); form.addEventListener("change", dirty);
    form.onsubmit = e => { e.preventDefault(); if (!ro) proposeFields(p, meta, {scales: scH.map(h => h.machine), packers: pkH.map(h => h.machine), tags: tgH.length, eslName: meta.esl_name}); };
    const u = $("#pxUndo"); if (u) u.onclick = () => viewCard(`${p.plu}:${CARD_TAB}`);
    qa("[data-take]", v).forEach(b => b.onclick = () => {
      const k = b.dataset.take, tab = C.FIELD_TAB[k];
      if (!setForm(form, k, b.dataset.val)) return toast("השדה הזה נעול לעריכה");
      dirty(); toast("מולא בכרטיס – לשמור דרך \"מה ישתנה\"");
      if (tab && tab !== "top" && tab !== "marks") show(tab);
      const el = q1(`[data-f="${k}"]`, form); if (el) el.scrollIntoView({block: "center", behavior: "smooth"});
    });
    qa("[data-dev]", v).forEach(b => b.onclick = () => proposeDevice(p, b.dataset.dev, b.dataset.op, dev, b.dataset.item));
    const opened = new Set();
    const show = t => {
      CARD_TAB = t;
      qa(".pcx-tab", form).forEach(b => b.setAttribute("aria-selected", String(b.dataset.t === t)));
      qa(".pcx-panel", form).forEach(x => { x.hidden = x.dataset.t !== t; });
      try { history.replaceState(null, "", `#products:${p.plu}:${t}`); } catch (e) { /* בלי היסטוריה (קובץ מקומי) */ }
      if (opened.has(t)) return; opened.add(t);
      if (t === "scale" && canPropose()) pvSc.forEach(x => loadPreview(p, x));
      if (t === "packer" && canPropose()) pvPk.forEach(x => loadPreview(p, x));
      if (t === "tag" && canPropose() && tgH.length) loadTagPreview(p, tgH.map(x => x.tag));
      if (t === "variants") loadVariants(p, meta);
      if (t === "history") loadHistory(p, meta);
    };
    qa("[data-tab]", v).forEach(b => b.onclick = () => { if (b.dataset.tab === "site") { const x = $("#pxSite"); if (x && !x.hidden) x.scrollIntoView({block: "center", behavior: "smooth"}); return; }
      show(b.dataset.tab); q1(".pcx-tabs", form).scrollIntoView({block: "start", behavior: "smooth"}); });
    qa(".pcx-tab", form).forEach(b => b.onclick = () => show(b.dataset.t));
    qa(".pcx-tab", form).forEach(b => b.onkeydown = e => {          // חצים בין הלשוניות (RTL: ימינה = הקודמת)
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const bs = qa(".pcx-tab", form), i = bs.indexOf(b), j = (i + (e.key === "ArrowLeft" ? 1 : -1) + bs.length) % bs.length;
      bs[j].focus(); show(bs[j].dataset.t);
    });
    loadPending(p);
    loadPhoto(p); loadSite(p);
    { const c = $("#pxCtnCell"), t = q1('.pcx-tab[data-t="carton"]', form); if (c) c.style.display = "none"; if (t) t.style.display = "none"; }
    loadCarton(p, ro);
    if (back) restoreBack(p, form, back, dirty);
    show(CARD_TAB);
    loadRecipe(p).then(r => drawRecipe(p, r, meta)).catch(e => { const b = $("#pxRecipe"); if (b) b.innerHTML = `<p class="mut">המתכון לא נטען: ${esc(e.message || e)}</p>`; });
  }

  function devRow(name, kind, on, detail, act, nd) {
    return `<div class="pcd-dev ${on ? "on" : "off"}${nd ? " diff" : ""}"><span class="pcd-dot" aria-hidden="true"></span>
      <span class="pcd-dn"><b>${kind} ${esc(name)}</b><span class="mut">${detail}</span>${nd ? `<span class="pcx-bad pcd-h">${nd} ${nd === 1 ? "שדה שונה" : "שדות שונים"} מהכרטיס</span>` : ""}</span>${act || ""}</div>`;
  }

  /* ---------- סעיף 3: כרטיס → מתכון → חזרה לכרטיס באותו מקום → שמירה ----------
     לפני המעבר: מה שהוקלד בכרטיס ולא נשמר → sessionStorage (sa_card_back_<plu>, עד 6 שעות). מסך המתכונים פותח את
     #recipes:card=<plu> ומחזיר ל-#products:<plu>:recipe. בחזרה – הטופס חוזר כמו שהיה, ופס "חזרת מהמתכון – לשמור את הכרטיס". */
  const BACK_KEY = plu => "sa_card_back_" + plu;
  function readBack(plu) {
    try {
      const j = JSON.parse(sessionStorage.getItem(BACK_KEY(plu)) || "null");
      if (!j) return null;
      sessionStorage.removeItem(BACK_KEY(plu));
      return Date.now() - (j.at || 0) < 6 * 3600e3 ? j : null;
    } catch (e) { return null; }
  }
  function goRecipe(p) {
    const form = $("#pcdF");
    try { sessionStorage.setItem(BACK_KEY(p.plu), JSON.stringify({at: Date.now(), form: form ? readForm(form) : {}})); } catch (e) { /* בלי אחסון – רק המעבר */ }
    delete RC[p.plu];                                        // המתכון החדש / המעודכן ייטען מחדש בחזרה
    location.hash = C.recipeHash(p.plu);
  }
  function restoreBack(p, form, back, dirty) {
    const f = back.form || {};
    for (const [k, v] of Object.entries(f)) {
      const el = q1(`[data-k="${k}"]`, form); if (!el || el.disabled) continue;
      if (el.classList.contains("pcd-nut")) qa("input", el).forEach(i => { if (v && i.dataset.n in v) i.value = v[i.dataset.n]; });
      else if (el.classList.contains("pcd-ovr")) qa("input", el).forEach(i => { if (v && i.dataset.o in v) i.value = v[i.dataset.o]; });
      else if (el.classList.contains("pcd-sen")) qa("input", el).forEach(i => { i.checked = (v || []).includes(+i.dataset.id); });
      else setForm(form, k, v);
    }
    const n = C.cardDiff(p, readForm(form), {}).changes.length;
    const bar = $("#pcdPend");                                // לפני – loadPending ממלא את #pcdPend מחדש
    if (bar) bar.insertAdjacentHTML("beforebegin", `<div class="pcx-alert" id="pxBack" role="status"><b>חזרת מהמתכון.${n ? ` <span class="num">${n}</span> ${n === 1 ? "שינוי שהקלדת בכרטיס חזר" : "שינויים שהקלדת בכרטיס חזרו"} –` : ""} לשמור את הכרטיס: "מה ישתנה?"</b></div>`);
    dirty();
  }

  /* ---------- סעיף 4: עמדת שקילת הקרטונים – עוד מכשיר בכרטיס (0232 של סשן העמדה) ---------- */
  async function loadCarton(p, ro) {
    const box = $("#pxCtn"), cellEl = $("#pxCtnCell"), tab = q1('.pcx-tab[data-t="carton"]');
    let r;
    try { r = await sb.rpc("card_station_get", {p_store: STORE.id, p_plu: Number(p.plu)}); } catch (e) { r = {error: e}; }
    if (!$("#pxCtn")) return;                                  // עברו לכרטיס אחר בזמן הטעינה
    const d = r.error ? null : r.data || {}, c = C.cartonCell(d);
    if (cellEl) { cellEl.style.display = ""; cellEl.className = `pcx-dev ${c.state}`; q1("small", cellEl).textContent = c.text; q1("i", cellEl).textContent = c.state === "warn" ? "⚠" : "";
      let em = q1("em", cellEl); if (c.why) { if (!em) em = cellEl.appendChild(document.createElement("em")); em.textContent = c.why; } else if (em) em.remove(); }
    if (tab) tab.style.display = "";
    if (!d) { box.innerHTML = `<p class="mut">העמדה כמכשיר בכרטיס עוד לא בענן. אחרי שהעדכון של העמדה ירוץ בענן – כאן: נארז בעמדה, ברקוד קמעונאי, תפזורת, תוקף ומגש.</p>`; return; }
    const ed = !ro && !!d.can_edit, st = d.station || null, tr = d.tray || {}, w = d.weighed_30d || {};
    const act = !ed ? "" : `<span class="pcd-acts">${st === "include" ? `<button type="button" class="btn ghost" data-ctn="exclude">הסר מהעמדה</button>` : `<button type="button" class="btn ghost" data-ctn="include">הוסף לעמדה</button>`}${st ? `<button type="button" class="link" data-ctn="unmark">בטל סימון</button>` : ""}</span>`;
    const fieldsHere = C.CTN_FIELDS.filter(f => !f.noTray || tr.tray_id == null);
    const input = f => { const v = d[f.k], dis = ed ? "" : " disabled";
      return f.kind === "bool" ? `<label class="pcd-chk"><input type="checkbox" data-ck="${f.k}"${v ? " checked" : ""}${dis}> ${f.he}</label>`
        : `<label>${f.he}</label><input data-ck="${f.k}" inputmode="numeric" value="${esc(v == null ? "" : v)}"${dis}>`; };
    const trSrc = {catalog: "מהכרטיס", card: "מהכרטיס", station: "נשקל בעמדה"}[tr.source] || tr.source || "";
    box.innerHTML = `<div class="pcd-devs">${devRow("", "עמדת קרטונים", st === "include", `${esc(c.text)}${c.why ? " · " + esc(c.why) : ""}${w.last ? ` · אחרון <span class="num">${when(w.last)}</span>` : ""}`, act, 0)}</div>
      <dl class="facts pcx-rf"><dt>מגש</dt><dd>${tr.tray_id != null ? `${esc(tr.name || "")}${tr.g != null ? ` · <span class="num">${+tr.g}</span> ג׳` : " · עוד לא נשקל"}${trSrc ? ` <span class="mut">(${esc(trSrc)})</span>` : ""}` : `<span class="mut">אין מגש בכרטיס – לפי המשקל שבעמדה</span>`}</dd>
        ${d.raw_material_id ? `<dt>חומר גלם</dt><dd>${esc(d.raw_name || d.raw_material_id)}</dd>` : ""}</dl>
      <div class="pcd-form">${fieldsHere.map(f => `<div class="pcd-f" data-cf="${f.k}">${input(f)}${f.hint ? `<span class="mut pcd-h">${f.hint}</span>` : ""}<span class="pcd-err" data-cerr="${f.k}"></span></div>`).join("")}</div>
      ${ed ? `<button type="button" class="btn amber" id="pxCtnSave">מה ישתנה בעמדה?</button>` : ro ? "" : `<p class="mut">שינוי בעמדה – בעלים או מנהל.</p>`}
      <p class="mut pcd-note">העמדה מקבלת מהכרטיס את השם, הכשרות, המגש והתוקף. כאן רק מה שמיוחד לעמדה. נשמר בענן מיד ונרשם בהיסטוריה של הכרטיס – אין כתיבה למכשיר בחנות.</p>`;
    qa("[data-ctn]", box).forEach(b => b.onclick = () => proposeCarton(p, d, {station: {include: "include", exclude: "exclude", unmark: null}[b.dataset.ctn]}, b.dataset.ctn));
    const sv = $("#pxCtnSave"); if (sv) sv.onclick = () => {
      const form = {}; qa("[data-ck]", box).forEach(el => { form[el.dataset.ck] = el.type === "checkbox" ? el.checked : el.value; });
      qa("[data-cerr]", box).forEach(e => { e.textContent = ""; });
      const x = C.cartonDiff(d, form);
      if (Object.keys(x.errors).length) { Object.entries(x.errors).forEach(([k, m]) => { const e = q1(`[data-cerr="${k}"]`, box); if (e) e.textContent = m; }); return toast("יש שדה לא תקין – מסומן באדום"); }
      if (!x.changes.length) return toast("לא שונה כלום");
      proposeCarton(p, d, x.json, "", x.changes);
    };
  }
  function proposeCarton(p, d, json, op, changes) {
    const he = v => v === "include" ? "נארז בעמדה" : v === "exclude" ? "הוסר מהעמדה" : "בלי סימון (לא בעמדה)";
    changes = changes || [{where: "עמדת קרטונים", field: "נארז בעמדה", from: he((d || {}).station || null), to: he(json.station)}];
    const what = op === "include" ? "המוצר יופיע בעמדת השקילה וייארז בה." : op === "exclude" ? "המוצר לא ייארז יותר בעמדה. קרטונים שכבר נשקלו נשארים." : op === "unmark" ? "מבטל את הסימון – בלי סימון המוצר לא בעמדה." : "ההגדרות מתעדכנות בעמדה מהשקילה הבאה.";
    openSheet(`<div class="card-h"><div><span class="mut">מה ישתנה</span><h2>${esc(pname(p))}</h2></div><button class="link" data-close type="button">סגירה</button></div>
      <div class="what"><table class="pcd-wt"><thead><tr><th>איפה</th><th>מה</th><th>היום</th><th>אחרי</th></tr></thead><tbody>
        ${changes.map(c => `<tr><td>${esc(c.where)}</td><td>${esc(c.field)}</td><td>${esc(c.from)}</td><td><b>${esc(c.to)}</b></td></tr>`).join("")}</tbody></table></div>
      <ul class="pcd-eff"><li><b>עמדת קרטונים</b> – ${esc(what)}</li></ul>
      <button class="btn amber mob-big" id="pcdCtnOk" type="button">שמירה</button>`);
    $("[data-close]").onclick = closeSheet;
    $("#pcdCtnOk").onclick = async () => {
      const b = $("#pcdCtnOk"); b.disabled = true; b.textContent = "שומר…";
      const {error} = await sb.rpc("card_station_set", {p_store: STORE.id, p_plu: Number(p.plu), p: json});
      if (error) { b.disabled = false; b.textContent = "שמירה"; return toast("לא נשמר: " + error.message); }
      closeSheet(); toast("נשמר בעמדה"); loadCarton(p, !canPropose());
    };
  }
  /* ---------- מתכון, אריזות ווריאציות ייצור (מהענן, קריאה בלבד) ---------- */
  async function loadRecipe(p) {
    if (RC[p.plu]) return RC[p.plu];
    const T = STORE.tenant_id, out = {recipe: null, lines: [], family: [], packs: [], via: ""};
    const {data: vs} = await sb.from("recipe_variants").select("family_id,plu,name,shape,portion_g,units_per_pack,packaging,tray_net_kg").eq("tenant_id", T).eq("plu", p.plu);
    const fam = vs && vs[0] && vs[0].family_id;
    let q = sb.from("recipes").select("id,family_id,plu,name,version,status,base_kg,yield_pct,tray_net_kg,mix_minutes,notes,approved_at,updated_at").eq("tenant_id", T).neq("status", "retired");
    q = fam ? q.eq("family_id", fam) : q.eq("plu", p.plu);
    const {data: rs, error} = await q;
    if (error) throw error;
    const r = (rs || []).find(x => x.status === "approved") || (rs || [])[0] || null;
    out.recipe = r; out.via = r && String(r.plu) !== String(p.plu) ? "variant" : "";
    out.draft = !!(rs || []).find(x => x.status === "draft") && r && r.status === "approved";
    if (r) {
      const {data: ls} = await sb.from("recipe_lines").select("id,pos,qty_kg,pct,station_key,notes,ingredient_id,raw_material_id").eq("recipe_id", r.id).order("pos");
      const ings = [...new Set((ls || []).map(l => l.ingredient_id).filter(Boolean))], raws = [...new Set((ls || []).map(l => l.raw_material_id).filter(Boolean))];
      const [a, b, st] = await Promise.all([ings.length ? sb.from("ingredients").select("id,name").in("id", ings) : {data: []}, raws.length ? sb.from("raw_materials").select("id,name").in("id", raws) : {data: []}, sb.from("stations").select("key,name").eq("tenant_id", T)]);
      const stn = {}; ((st && st.data) || []).forEach(x => { stn[x.key] = x.name; });
      const nm = {}; [...(a.data || []), ...(b.data || [])].forEach(x => { nm[x.id] = x.name; });
      out.lines = (ls || []).map(l => Object.assign({}, l, {name: nm[l.raw_material_id] || nm[l.ingredient_id] || "—",
        station: l.station_key ? stn[l.station_key] || l.station_key : "",
        pctx: l.pct != null ? +l.pct : l.qty_kg != null && r.base_kg ? (+l.qty_kg / +r.base_kg) * 100 : null}));
      const {data: fs} = await sb.from("recipe_variants").select("plu,name,shape,portion_g,units_per_pack,packaging,tray_net_kg").eq("tenant_id", T).eq("family_id", r.family_id);
      out.family = fs || [];
    }
    const {data: pm} = await sb.from("pack_materials").select("item_id,qty_per_pack").eq("tenant_id", T).eq("plu", p.plu);
    if ((pm || []).length) {
      const {data: rm} = await sb.from("raw_materials").select("id,name").in("id", pm.map(x => x.item_id));
      const nm = {}; (rm || []).forEach(x => { nm[x.id] = x.name; });
      out.packs = pm.map(x => ({name: nm[x.item_id] || x.item_id, qty: +x.qty_per_pack}));
    }
    return (RC[p.plu] = out);
  }
  function drawRecipe(p, rc, meta) {
    const all = PRODUCTS || [], nameOf = plu => { const x = all.find(y => String(y.plu) === String(plu)); return x ? pname(x) : ""; };
    const r = rc.recipe, box = $("#pxRecipe"), chip = $("#pxRecName");
    // סעיף 3: עורך / בעלים – כפתור למתכון שחוזר לכרטיס (#recipes:card=<plu>); צפייה בלבד – קישור למסך המתכונים
    const recBtn = has => canPropose() ? `<button type="button" class="btn ${has ? "ghost" : "amber"} pcx-link" data-rgo>${has ? "עריכת המתכון" : "מתכון חדש למוצר"} – וחזרה לכרטיס</button>` : `<a class="btn ghost pcx-link" href="#recipes">למסך המתכונים</a>`;
    if (chip) chip.textContent = r ? r.name : "אין";
    if (box) box.innerHTML = !r ? `<p>אין מתכון למוצר הזה.</p><p class="mut pcd-note">בשר גולמי – בלי ערכים תזונתיים (החלטת אפי: ערכים רק למוצרים עם מתכון). מתכון חדש נפתח מכאן, וחוזרים לכרטיס לשמור.</p>${recBtn(false)}`
      : `<div class="pcx-rh"><b>${esc(r.name)}</b> ${src(r.status === "approved" ? "מאושר" : "טיוטה")} <span class="mut">גרסה <span class="num">${r.version}</span>${r.approved_at ? " · אושר " + when(r.approved_at) : ""}</span>${rc.draft ? ` ${src("יש טיוטה חדשה")}` : ""}</div>
        ${rc.via === "variant" ? `<p class="pcx-rule">המוצר הזה הוא וריאציה של המתכון של <a class="link" href="#products:${r.plu}">${esc(nameOf(r.plu) || r.name)} · <span class="num">${r.plu}</span></a>. הרכיבים והערכים – משם.</p>` : ""}
        ${rc.lines.length ? `<div class="pcx-tw"><table class="pcd-wt"><thead><tr><th>רכיב</th><th>%</th><th>תחנה</th></tr></thead><tbody>${rc.lines.map(l => `<tr><td>${esc(l.name)}${l.notes ? `<br><span class="mut">${esc(l.notes)}</span>` : ""}</td><td class="num">${l.pctx == null ? "—" : (+l.pctx).toFixed(l.pctx < 10 ? 2 : 1)}</td><td>${esc(l.station || "")}</td></tr>`).join("")}</tbody></table></div>` : `<p class="mut">אין שורות במתכון.</p>`}
        <dl class="facts pcx-rf"><dt>תפוקה</dt><dd class="num">${r.yield_pct != null ? (+r.yield_pct) + "%" : "—"}</dd><dt>נטו למגש</dt><dd class="num">${r.tray_net_kg != null ? (+r.tray_net_kg).toFixed(3) + " ק\"ג" : "—"}</dd>${r.mix_minutes ? `<dt>ערבוב</dt><dd class="num">${+r.mix_minutes} דק׳</dd>` : ""}</dl>
        ${rc.family.length > 1 ? `<h3>מוצרים מאותו מתכון</h3><div class="list">${rc.family.map(f => `<a class="row" href="#products:${f.plu}"><span>${esc(nameOf(f.plu) || f.name || "")}<br><span class="mut" style="font-size:13px"><span class="num">${f.plu}</span>${f.packaging ? " · " + esc(f.packaging) : ""}${f.portion_g ? ` · מנה <span class="num">${+f.portion_g}</span> ג׳` : ""}${f.units_per_pack ? ` · <span class="num">${f.units_per_pack}</span> במגש` : ""}${f.shape === "bulk" ? " · תפזורת" : ""}</span></span></a>`).join("")}</div>` : ""}
        <p class="mut pcd-note">המתכון נערך במסך המתכונים. ממנו לכרטיס: רכיבים, אלרגנים, ערכים תזונתיים, ובטחונים ומתובלים – גם המגש.</p>${recBtn(true)}`;
    if (box) qa("[data-rgo]", box).forEach(b => b.onclick = () => goRecipe(p));
    // גודל מנה / מנות במגש (1.1.104): סימון "מהמתכון" לפי הווריאציה של המוצר הזה במתכון
    const mine = (rc.family || []).find(f => String(f.plu) === String(p.plu));
    C.CARD_FIELDS.filter(f => f.recipeKey).forEach(f => {
      const el = q1(`[data-recsrc="${f.k}"]`); if (!el) return;
      const m = mine ? C.recipeMark(C.fieldValue(p, f).value, mine[f.recipeKey], f.k === "portion_g" ? " ג׳" : "") : null;
      el.innerHTML = m ? `<span class="pcx-src${m.state === "warn" ? " pcx-warn-t" : m.state === "ok" ? "" : " own"}">${esc(m.text)}</span>` : "";
    });
    const ir = $("#pxIngRec");
    if (ir && r && rc.lines.length) {
      const names = rc.lines.slice().sort((a, b) => (b.pctx || 0) - (a.pctx || 0)).map(l => l.name);
      ir.innerHTML = `<div class="pcx-rule"><b>מהמתכון "${esc(r.name)}" (לפי הכמות):</b> ${names.map(esc).join(", ")}</div>`;
    }
    const pk = $("#pxPack");
    if (pk) pk.innerHTML = rc.packs.length ? `<h3>אריזות המוצר בענן ${src("לפי המתכון")}</h3><ul class="pcx-sent">${rc.packs.map(x => `<li>${esc(x.name)} <span class="mut num">× ${+x.qty.toFixed(3)}</span></li>`).join("")}</ul>` : `<p class="mut pcd-note">לא הוגדרו אריזות למוצר בענן.</p>`;
  }

  /* ---------- וריאציות: product_variants (מבנה הנתונים שלב 1) ---------- */
  async function loadVariants(p, meta) {
    const box = $("#pxVar"); if (!box) return;
    const all = PRODUCTS || [], nameOf = plu => { const x = all.find(y => String(y.plu) === String(plu)); return x ? pname(x) : ""; };
    const trayName = id => { const t = (meta.trays || []).find(x => x.id === id); return t ? t.name : id == null ? "" : String(id); };
    const {data, error} = await sb.from("product_variants").select("*").eq("store_id", STORE.id).or(`parent_plu.eq.${p.plu},plu.eq.${p.plu}`);
    const rc = await loadRecipe(p).catch(() => ({family: []}));
    const prod = (rc.family || []).filter(f => String(f.plu) !== String(p.plu));
    const prodHtml = prod.length ? `<h3>וריאציות ייצור מהמתכון ${src("מהמתכון")}</h3><div class="list">${prod.map(f => `<a class="row" href="#products:${f.plu}"><span>${esc(nameOf(f.plu) || f.name || "")}<br><span class="mut" style="font-size:13px"><span class="num">${f.plu}</span>${f.packaging ? " · " + esc(f.packaging) : ""}${f.portion_g ? ` · מנה <span class="num">${+f.portion_g}</span> ג׳` : ""}</span></span></a>`).join("")}</div>` : "";
    const rule = `<p class="mut pcd-note">וריאציה = גרסת אריזה בתוך הכרטיס. הכול זהה לראשי (שם, רכיבים, אלרגנים, כשרות, ערכים) חוץ מצורת האריזה, המגש, גודל המנה ומספר המנות – ומה שכתוב בווריאציה גובר. המוצר הראשי בסדרה 7290003, הווריאציות ב־7280003 (כשאפשר – אותו מספר רץ). בכל מכשיר וריאציה היא פריט רגיל עם הברקוד שלה.</p>`;
    if (error) {
      box.innerHTML = `<div class="pcx-alert soft"><b>טבלת הווריאציות עוד לא קיימת בענן.</b><span>היא תיפתח עם המיגרציה של מבנה הנתונים (שלב 1, באישור אפי), ותתמלא מהדוח "מה ישתנה" (שלב 2).</span></div>${prodHtml}${rule}`;
      return;
    }
    const me = (data || []).find(x => String(x.plu) === String(p.plu));
    const kids = (data || []).filter(x => String(x.parent_plu) === String(p.plu));
    const of = $("#pxVarOf");
    if (me && of) of.innerHTML = `וריאציה של <a class="link" href="#products:${me.parent_plu}">${esc(nameOf(me.parent_plu))} · <span class="num">${me.parent_plu}</span></a>`;
    box.innerHTML = `${me ? `<p class="pcx-rule">המוצר הזה הוא וריאציה של <a class="link" href="#products:${me.parent_plu}">${esc(nameOf(me.parent_plu) || "")} · <span class="num">${me.parent_plu}</span></a>.</p>` : ""}
      ${kids.length ? `<div class="pcx-tw"><table class="pcd-wt"><thead><tr><th>וריאציה</th><th>ברקוד</th><th>טרי / קפוא</th><th>מגש</th><th>מנה</th><th></th></tr></thead><tbody>${kids.map(x => `<tr${x.active === false ? ' class="pcx-off"' : ""}>
        <td><a class="link" href="#products:${x.plu}">${esc(nameOf(x.plu) || x.kind || "")}</a><br><span class="mut"><span class="num">${x.plu}</span>${x.kind ? " · " + esc(x.kind) : ""}</span></td>
        <td class="num">${esc(x.barcode || "")}</td><td>${esc(x.storage || "כמו הראשי")}</td><td>${esc(trayName(x.tray_id) || "כמו הראשי")}</td>
        <td>${x.portion_g ? `<span class="num">${+x.portion_g}</span> ג׳` : ""}${x.units_per_pack ? ` × <span class="num">${x.units_per_pack}</span>` : ""}</td><td>${x.active === false ? "לא פעיל" : ""}</td></tr>`).join("")}</tbody></table></div>`
        : me ? "" : `<p class="mut">אין וריאציות למוצר הזה.</p>`}
      ${prodHtml}${rule}
      ${canPropose() && !me ? `<button type="button" class="btn ghost" disabled title="ייפתח עם שלב 7">הוספת וריאציה – בקרוב</button>` : ""}`;
  }

  /* ---------- תמונה בראש הכרטיס: catalog_items.image_url (סניף + קוד), אחרת תמונת האתר.
     "צלם תמונה אחידה" (בעלים) – product_photo.js של סשן התמונות, נטען רק בלחיצה ---------- */
  let PHOTO = {main: null};
  function photoShow(url, from) {
    const f = $("#pxPhoto"); if (!f) return;
    f.innerHTML = url ? `<img src="${esc(url)}" alt="" loading="lazy">${from ? `<figcaption class="mut">${esc(from)}</figcaption>` : ""}` : `<span class="mut">אין תמונה</span>`;
  }
  let photoJs = null;
  const photoLib = () => photoJs || (photoJs = new Promise((ok, no) => {
    if (window.ProductPhoto) return ok(window.ProductPhoto);
    const v = encodeURIComponent(window.SA_VERSION || String(Date.now() >> 22));
    const s = document.createElement("script"); s.src = `product_photo.js?v=${v}`;
    s.onload = () => window.ProductPhoto ? ok(window.ProductPhoto) : no(new Error("no ProductPhoto"));
    s.onerror = () => no(new Error("load failed"));
    document.head.appendChild(s);
  }).catch(e => { photoJs = null; throw e; }));
  let photoOk = null;
  const PHOTO_BTN = true;   // אפי 16/12 לילה "2": דלוק לבעלים (בלי מפתח Gemini "צור תמונה" מחזיר הודעה שהמפתח חסר)
  const photoReady = () => !PHOTO_BTN && !window.ProductPhotoTest ? Promise.resolve(false) : window.ProductPhoto ? Promise.resolve(true) : photoOk || (photoOk =
    fetch(`product_photo.js?v=${encodeURIComponent(window.SA_VERSION || "")}`, {method: "HEAD", cache: "no-store"}).then(r => r.ok, () => { photoOk = null; return false; }));
  async function loadPhoto(p) {
    PHOTO = {main: null};
    const mine = PHOTO, cloudImg = (p.cloud || {}).image_url || null;
    if (cloudImg) { mine.main = cloudImg; photoShow(cloudImg); }
    try {
      const {data} = await sb.from("catalog_items").select("image_url").eq("store_id", STORE.id).eq("plu", p.plu).maybeSingle();
      if (mine !== PHOTO) return;   // עברו לכרטיס אחר
      if (data && data.image_url) { mine.main = data.image_url; photoShow(data.image_url); }
    } catch (e) { /* בלי קטלוג – נשארת תמונת האתר אם יש */ }
    const b = $("#pxPhotoBtn");
    if (b && (await photoReady()) && mine === PHOTO) b.hidden = false;   // מסך הצילום עוד לא עלה לאתר – בלי כפתור; כשיעלה – יופיע לבד
    if (b) b.onclick = async () => {
      b.disabled = true;
      try {
        const PP = await photoLib();
        PP.open({store: STORE.id, tenant: STORE.tenant_id, plu: p.plu, name: pname(p), image_url: mine.main,
          onDone(url) { if (mine !== PHOTO) return; mine.main = url || null; photoShow(url || null); loadSite(p, true); }});   // תמונה חדשה → אולי "להעלות את התמונה לאתר"   // null = התמונה הוסרה ("לחזור לתמונה הקודמת"); ההודעה – במסך הצילום
      } catch (e) { toast("מסך הצילום לא נטען. לרענן ולנסות שוב."); }
      b.disabled = false;
    };
  }

  /* ---------- באתר: site_product_get / site_product_set_status (סשן הזמנות האתר, 0391). בלי הפונקציה – השורה לא מוצגת ---------- */
  function siteCellSet(r) {
    const b = $("#pxSiteCell"); if (!b) return;
    if (!r) { b.hidden = true; return; }      // בלי site_product_get – בלי משבצת
    const c = C.siteCell(r);
    b.className = "pcx-dev " + c.state;
    q1("small", b).textContent = c.text;
  }
  async function loadSite(p, again) {
    const box = $("#pxSite"); if (!box) return;
    let r;
    try {
      const {data, error} = await sb.rpc("site_product_get", {p_store: STORE.id, p_plu: Number(p.plu)});
      if (error) throw error;
      r = data;
    } catch (e) { box.hidden = true; siteCellSet(null); return; }   // הפונקציה עוד לא בענן / אין גישה – בלי שורה
    siteCellSet(r);
    const s = C.siteView(r);
    if (!s || !s.on) { box.hidden = true; return; }   // מוצר שלא באתר – בלי שורה (רוב מוצרי הקופה)
    if (s.img && !PHOTO.main) photoShow(s.img, "מהאתר");   // אין תמונה בקטלוג – תמונת האתר בתיבה שבראש הכרטיס
    box.innerHTML = `<div class="pcx-sr"><span class="pcx-sd ${s.state}" aria-hidden="true"></span><b>${esc(s.text)}</b>
        ${s.sku && s.sku.replace(/^0+/, "") !== String(p.plu) ? `<span class="mut">מק״ט באתר <span class="num">${esc(s.sku)}</span></span>` : ""}
        ${s.known && s.have != null ? `<span class="mut">מלאי <span class="num">${esc(String(+(+s.have).toFixed(3)))}</span>${(p.pos || {}).weighable ? " ק״ג" : ""}</span>` : ""}
        ${s.btn ? `<button type="button" class="btn ghost" id="pxSiteBtn" data-to="${s.btn.to}"${s.btn.off ? " disabled" : ""}>${s.btn.he}</button>` : ""}</div>
      ${s.btn && s.btn.off ? `<div class="mut pcx-st">${esc(s.btn.off)}</div>` : ""}
      ${s.push ? `<div class="pcx-sr"><button type="button" class="btn ghost" id="pxSiteImg">להעלות את התמונה לאתר</button></div>` : ""}
      ${s.imgTask ? `<div class="mut pcx-st${s.imgTaskState === "error" ? " pcx-bad" : ""}">${esc(s.imgTask)}${s.imgTaskAt ? ` · <span class="num">${when(s.imgTaskAt)}</span>` : ""}</div>` : ""}
      ${s.hint ? `<div class="pcx-sh${s.issue ? " bad" : ""}">${esc(s.hint)}</div>` : ""}
      ${s.task ? `<div class="mut pcx-st${s.taskState === "error" ? " pcx-bad" : ""}">${esc(s.task)}${s.taskAt ? ` · <span class="num">${when(s.taskAt)}</span>` : ""}</div>` : ""}
`;
    box.hidden = false;
    const b = $("#pxSiteBtn");
    const ib = $("#pxSiteImg");
    if (ib) ib.onclick = async () => {
      if (!confirm(`להעלות את התמונה שבכרטיס של "${pname(p)}" לאתר? היא תחליף את התמונה שבאתר.`)) return;
      ib.disabled = true;
      const {data, error} = await sb.rpc("site_product_image_push", {p_store: STORE.id, p_plu: Number(p.plu)});
      if (error) { ib.disabled = false; return toast(error.code === "42501" ? "רק בעלים או מנהל יכולים לשנות את האתר" : error.message || "התמונה לא נשלחה"); }
      toast(data && data.write === "off" ? "ממתין: השליחה לאתר כבויה" : "התמונה נשלחה לאתר");
      loadSite(p, true);
    };
    if (b && !b.disabled) b.onclick = async () => {
      const show = b.dataset.to === "active";
      if (!confirm(show ? `להציג את "${pname(p)}" באתר?` : `להסתיר את "${pname(p)}" באתר? לקוחות לא יוכלו להזמין אותו.`)) return;
      b.disabled = true;
      const {data, error} = await sb.rpc("site_product_set_status", {p_store: STORE.id, p_plu: Number(p.plu), p_status: b.dataset.to});
      if (error) { b.disabled = false; return toast(error.code === "42501" ? "רק בעלים או מנהל יכולים לשנות את האתר" : error.message || "השינוי לא נשלח"); }
      toast(data && data.write === "off" ? "ממתין: השליחה לאתר כבויה" : show ? "נשלח לאתר: להציג" : "נשלח לאתר: להסתיר");
      loadSite(p, true);
    };
  }

  /* ---------- היסטוריה: product_history (כל שמירה = גרסה, "חזור לגרסה הזו"); עד שהיא קיימת – השינויים דרך האישורים ---------- */
  async function loadHistory(p, meta) {
    const box = $("#pxHist"); if (!box) return;
    const F = {}; C.CARD_FIELDS.forEach(f => { F[f.k] = f; });
    const {data, error} = await sb.from("product_history").select("*").eq("store_id", STORE.id).eq("plu", p.plu).order("at", {ascending: false}).limit(60);
    if (!error) {
      const rows = data || [];
      box.innerHTML = !rows.length ? `<p class="mut">עוד לא נשמרו גרסאות למוצר הזה. כל שמירה מעכשיו נרשמת כאן – מי, מתי ומה.</p>`
        : `<ol class="pcx-hist">${rows.map(h => { const b = parseJson(h.before) || {}, a = parseJson(h.after) || {};
          const ks = [...new Set(Object.keys(a).concat(Object.keys(b)))];
          const canRev = canPropose() && ks.some(k => F[k] && C.fieldValue(p, F[k]).known);
          return `<li><div class="pcx-hh"><b class="num">${when(h.at)}</b><span>${esc(h.who || "")}</span>${src(SRC_HE[h.source] || h.source || "")}</div>
            <ul>${ks.map(k => { const f = F[k]; return `<li>${esc(f ? f.he : k)}: ${esc(f ? C.showVal(f, b[k], meta) : String(b[k] ?? "ריק"))} ← <b>${esc(f ? C.showVal(f, a[k], meta) : String(a[k] ?? "ריק"))}</b></li>`; }).join("")}</ul>
            ${canRev ? `<button type="button" class="btn ghost" data-rev="${esc(h.id)}">חזור לגרסה שלפני השינוי</button>` : ""}</li>`; }).join("")}</ol>`;
      qa("[data-rev]", box).forEach(btn => btn.onclick = () => {
        const h = rows.find(x => String(x.id) === btn.dataset.rev); if (!h) return;
        const b = parseJson(h.before) || {};
        const form = {}; Object.entries(b).forEach(([k, val]) => { if (F[k]) form[k] = F[k].kind === "nutrition" || F[k].kind === "override" ? val || {} : F[k].kind === "bool" ? !!val : val == null ? "" : val; });
        const d = C.cardDiff(p, form, meta);
        if (!d.changes.length) return toast("הכרטיס כבר כמו הגרסה הזו");
        whatChanges(p, {plu: p.plu, fields: d.fields, revert_of: h.id}, d.changes, C.cardEffects(d.fields, {}, meta), `${pname(p)}: חזרה לגרסה מ־${when(h.at)}`);
      });
      return;
    }
    const {data: fa} = await sb.from("friend_actions").select("id,title,changes,status,created_at").eq("store_id", STORE.id)
      .eq("kind", "product_edit").eq("payload->>plu", String(p.plu)).order("created_at", {ascending: false}).limit(30);
    const ST = {pending: "ממתין לאישור", applied: "אושר", rejected: "נדחה", failed: "נכשל", expired: "פג"};
    box.innerHTML = `<div class="pcx-alert soft"><b>שמירת הגרסאות בכרטיס עוד לא פועלת בענן.</b><span>היא תיפתח עם המיגרציה של מבנה הנתונים (שלב 1, באישור אפי). עד אז – השינויים שנשלחו דרך הכרטיס, בלי "חזור לגרסה".</span></div>
      ${(fa || []).length ? `<ol class="pcx-hist">${fa.map(a => `<li><div class="pcx-hh"><b class="num">${when(a.created_at)}</b>${src(ST[a.status] || a.status)}</div><span>${esc(a.title || "")}</span>
        ${(a.changes || []).length ? `<ul>${a.changes.map(c => `<li>${esc(c.field || "")}: ${esc(c.from ?? "")} ← <b>${esc(c.to ?? "")}</b></li>`).join("")}</ul>` : ""}</li>`).join("")}</ol>` : `<p class="mut">לא נשלחו שינויים למוצר הזה.</p>`}`;
  }

  /* ---------- התג כמו שהוא באמת: משימת esl_preview – שרת התגים מצייר (סוג התג, העיצוב שנבחר, נתוני המוצר) ---------- */
  async function loadTagPreview(p, tags) {
    const key = `tag|${p.plu}|${tags.join(",")}`, note = () => $("#pcdTagNote");
    const put = r => {
      (r.previews || []).forEach(pv => (pv.tags || []).forEach(tg => {
        const w = q1(`.pcd-tagwrap[data-tag="${tg}"]`); if (!w) return;
        const box = q1(".pcd-tagimg", w), des = q1(".pcd-tdes", w);
        if (pv.png_b64) box.innerHTML = `<img class="pcd-tagreal" src="data:image/png;base64,${pv.png_b64}" alt="התג כמו שהוא מוצג" width="${(pv.size || [])[0] || ""}">`;
        if (des && pv.type) des.innerHTML = `סוג <span class="num">${esc(pv.type)}</span>${pv.size_name ? ` (<span class="num">${esc(pv.size_name)}</span>)` : ""} · עיצוב <span class="num">${esc(pv.design)}</span>${pv.sure === false ? " – העיצוב שנבחר לא קיים בסוג הזה, מוצג 1" : ""}`;
        if (pv.error) box.insertAdjacentHTML("beforeend", `<span class="pcd-h pcd-warn">${esc(pv.error)}</span>`);
      }));
      const n = note(); if (!n) return;
      n.textContent = r.error ? r.error + " – מוצג ציור משוער." : (r.previews || []).some(x => x.png_b64) ? "כך התג נראה – התמונה צוירה עכשיו בשרת התגים, עם המחיר והשם שיש בו." : "מוצג ציור משוער.";
    };
    if (PV[key] && Date.now() - PV[key].at < 300000) return put(PV[key]);
    try {
      const {data, error} = await sb.rpc("tag_preview", {p_store: STORE.id, p_payload: {plu: Number(p.plu), tags}});
      if (error) throw error;
      const r = await waitTask(data.task_id, 90), res = r.result || {};
      const out = {at: Date.now(), previews: res.previews || [],
        error: r.state === "waiting" ? "המחשב בחנות לא ענה תוך דקה וחצי"
          : r.state !== "done" ? (/סוג לא מוכר/.test(res.error || "") ? "המחשב בחנות עוד בגרסה בלי תצוגת תגים (מ־1.1.52)" : (res.error || "לא התקבלה תמונה")) : ""};
      if (out.error || !out.previews.some(x => x.png_b64)) out.at = 0;     // לא שומרים כישלון
      PV[key] = out; put(out);
    } catch (e) { put({error: "לא התקבלה תמונה: " + (e.message || e)}); }
  }

  /* ---------- "מה ישתנה" → אישור הבעלים → החנות ---------- */
  function proposeFields(p, meta, where) {
    $$("#pcdF [data-err]").forEach(e => { e.textContent = ""; });
    const d = C.cardDiff(p, readForm($("#pcdF")), meta);
    if (Object.keys(d.errors).length) {
      Object.entries(d.errors).forEach(([k, m]) => { const e = $(`#pcdF [data-err="${k}"]`); if (e) e.textContent = m; });
      const k0 = Object.keys(d.errors)[0], t = C.FIELD_TAB[k0], tb = t && $(`#pcdF .pcx-tab[data-t="${t}"]`);   // השגיאה בלשונית אחרת → פותחים אותה
      if (tb) tb.click();
      const el = $(`#pcdF [data-f="${k0}"]`); if (el) el.scrollIntoView({block: "center"});
      return toast("יש שדה לא תקין – מסומן באדום");
    }
    if (!d.changes.length) return toast("לא שונה כלום");
    whatChanges(p, {plu: p.plu, fields: d.fields}, d.changes, C.cardEffects(d.fields, where, meta), `${pname(p)}: ${d.changes.map(c => c.field).join(", ")}`);
  }
  function proposeCreate(p, m, f, meta) {
    whatChanges(p, {plu: p.plu, devices: {[m]: Object.assign({op: "create"}, f ? {fmt: +f} : {})}},
      [{where: `מכונת אריזה ${m}`, field: "פריט חדש", from: "אין", to: `${pname(p)}${f ? " · פורמט " + f : ""}`}],
      [{where: `מכונת אריזה ${m}`, what: (meta || {}).packer_create_delete ? "גיבוי → כתיבת פריט אחד → קריאה חוזרת ואימות" : "הקמה במכונה עוד לא נוסתה – תחזור תוכנית \"מה היה נכתב\", בלי לכתוב"}],
      `הקם ב־${m}: ${pname(p)}`);
  }
  function proposeDevice(p, m, op, dev, item) {
    const meta = dev.meta || {};
    if (op === "create") {
      const pre = PV[`${p.plu}|${m}|new`];             // הפורמט שנבחר בתצוגה "אם יוקם" – אותו דבר שיוקם
      if (pre && pre.fmt) return proposeCreate(p, m, pre.fmt, meta);
      const fm = (((dev.pk[m] || {}).meta) || {}).formats || [];
      openSheet(`<div class="card-h"><div><span class="mut">הקמה במכונת אריזה ${esc(m)}</span><h2>${esc(pname(p))}</h2></div><button class="link" data-close type="button">סגירה</button></div>
        <p class="mut">הפריט נבנה לפי פריט קיים במכונה על אותו פורמט (הוראות אחסון וטקסטים קבועים כמו בו). שם, מחיר, תוקף וכשרות – מהמוצר. רכיבים ותמונות – לא מועתקים.</p>
        <label class="pcd-lbl">פורמט במכונה ${esc(m)}</label>
        <select id="pcdFmt"><option value="">כמו רוב הפריטים</option>${fm.filter(f => f.items).map(f => `<option value="${f.no}">${f.no} · ${esc(f.name || "")} (${f.items} פריטים)</option>`).join("")}</select>
        <button class="btn amber mob-big" id="pcdGo" type="button" style="margin-top:12px">מה ישתנה?</button>`);
      $("[data-close]").onclick = closeSheet;
      $("#pcdGo").onclick = () => { const f = $("#pcdFmt").value; closeSheet();
        whatChanges(p, {plu: p.plu, devices: {[m]: Object.assign({op: "create"}, f ? {fmt: +f} : {})}},
          [{where: `מכונת אריזה ${m}`, field: "פריט חדש", from: "אין", to: `${pname(p)}${f ? " · פורמט " + f : ""}`}],
          [{where: `מכונת אריזה ${m}`, what: meta.packer_create_delete ? "גיבוי → כתיבת פריט אחד → קריאה חוזרת ואימות" : "הקמה במכונה עוד לא נוסתה – תחזור תוכנית \"מה היה נכתב\", בלי לכתוב"}],
          `הקם ב־${m}: ${pname(p)}`); };
      return;
    }
    const isTag = m === (meta.esl_device || "esl");   // 1.1.98: גם התגים מקבלים הוסף / הסר / לפי הקבוצה
    const isPk = op !== "delete" && (m in (dev.pk || {}) || (meta.packers || []).includes(m));   // 1.1.99: סימון בכרטיס למכונה
    const pkLive = !!((((dev.pk || {})[m] || {}).meta || {}).card_devices || {}).write_allowed;
    const he = isPk
      ? {include: [`הוסף ל־${m}`, `המכונה ${m} תקבל את המוצר: אם אין פריט שמדפיס את הקוד – ייפתח פריט חדש לפי פריט דומה במכונה (גיבוי → כתיבה → אימות). ${pkLive ? "בסבב הבא של המכונה." : "היום רק דוח – הכתיבה למכונה עוד כבויה, יופיע \"ייפתח\"."}`],
         exclude: [`הסר מ־${m}`, `הפריט שמדפיס את הקוד יימחק מהמכונה ${m} (גיבוי לפני, אפשר להחזיר). אם הקוד מודפס ביותר מפריט אחד – לא נמחק לבד. ${pkLive ? "בסבב הבא של המכונה." : "היום רק דוח – הכתיבה למכונה עוד כבויה, יופיע \"יימחק\"."}`],
         group: [`${m} – בטל סימון`, "מבטל את הסימון בכרטיס – מה שבמכונה נשאר כמו שהוא, לא נפתח ולא נמחק"]}[op]
      : isTag
      ? {include: ["הוסף לתגים", "המוצר יישלח לשרת התגים בסבב הבא, גם אם הקבוצה שלו לא משויכת לתגים. כדי שתג יציג אותו – שיוך במסך \"תגים\"."],
         exclude: ["הסר מהתגים", "המוצר לא יישלח יותר לשרת התגים (שם ומחיר לא יתעדכנו). תג שכבר מציג אותו לא מתרוקן – משייכים לו מוצר אחר במסך \"תגים\"."],
         group: ["תגים – לפי הקבוצה", "מבטל הוספה/הסרה ידנית – המוצר נשלח לתגים לפי הקבוצה שלו"]}[op]
      : {include: [`הוסף ל־${m}`, "המוצר ייכנס למשקל בסבב הבא, גם אם הקבוצה שלו לא משויכת אליו"], exclude: [`הסר מ־${m}`, "המוצר יימחק מהמשקל בסבב הבא (גיבוי לפני)"],
      group: [`${m} – לפי הקבוצה`, "מבטל הוספה/הסרה ידנית – המוצר במשקל לפי הקבוצה שלו"],
      delete: [`הסר מ־${m}`, meta.packer_create_delete ? "גיבוי → מחיקת הפריט → קריאה חוזרת ואימות. אפשר להחזיר מהגיבוי." : "הסרה מהמכונה עוד לא נוסתה – תחזור תוכנית בלבד"]}[op];
    const where = isTag ? "תגים" : isPk ? `מכונת אריזה ${m}` : m;
    const devices = {[m]: op === "delete" ? Object.assign({op: "delete"}, item ? {item: +item} : {}) : op};
    whatChanges(p, {plu: p.plu, devices}, [isPk
        ? {where: `מכונת אריזה ${m}`, field: "סימון בכרטיס", from: "—", to: op === "include" ? "להוסיף למכונה" : op === "exclude" ? "להסיר מהמכונה" : "בלי סימון"}
        : {where, field: isTag ? "נשלח לשרת התגים" : "המוצר במכשיר", from: op === "include" ? "לא" : "כן", to: op === "include" ? "כן" : op === "group" ? "לפי הקבוצה" : "לא"}],
      [{where, what: he[1]}], `${he[0]}: ${pname(p)}`);
  }
  function whatChanges(p, payload, changes, effects, title) {
    const own = isOwner();
    openSheet(`<div class="card-h"><div><span class="mut">מה ישתנה</span><h2>${esc(pname(p))}</h2></div><button class="link" data-close type="button">סגירה</button></div>
      <div class="what"><table class="pcd-wt"><thead><tr><th>איפה</th><th>מה</th><th>היום</th><th>אחרי</th></tr></thead><tbody>
        ${changes.map(c => `<tr><td>${esc(c.where)}</td><td>${esc(c.field)}</td><td>${esc(c.from)}</td><td><b>${esc(c.to)}</b></td></tr>`).join("")}</tbody></table></div>
      ${effects.length ? `<h3>במכשירים</h3><ul class="pcd-eff">${effects.map(e => `<li><b>${esc(e.where)}</b> – ${esc(e.what)}</li>`).join("")}</ul>` : ""}
      <p class="mut">${own ? "באישור – נשלח למחשב בחנות: גיבוי, כתיבה, קריאה חוזרת ואימות. נשמר כגרסה, ואפשר לחזור אליה." : "מנהל שומר, והבעלים מקבל התראה על השינוי (החלטת אפי). אם השמירה הישירה עוד לא פתוחה בענן – זה נשלח לאישור הבעלים, ועד שהבעלים מאשר לא משתנה כלום."}</p>
      <div class="pcd-res" id="pcdRes" hidden></div>
      <button class="btn amber mob-big" id="pcdOk" type="button">${own ? "אשר ושלח לחנות" : "שמירה"}</button>`);
    $("[data-close]").onclick = closeSheet;
    $("#pcdOk").onclick = async () => {
      const b = $("#pcdOk"); b.disabled = true; b.textContent = "שולח…";
      const {data, error, via} = await sendCard(payload, title, changes, isPosOnly(p));
      if (error) { b.disabled = false; b.textContent = own ? "אשר ושלח לחנות" : "שמירה"; return toast("לא נשלח: " + error.message); }
      if (via === "save" && data && data.mode === "direct") {          // נשמר מיד (בעלים / מנהל) – הבעלים מקבל התראה בשרת
        b.remove(); toast(own ? "נשמר" : "נשמר. הבעלים קיבל התראה");
        const box = $("#pcdRes"); box.hidden = false; box.className = "pcd-res wait"; box.textContent = "נשלח למחשב בחנות – מחכה לתשובה…";
        return showResult(box, await waitTask(data.task_id, 120));
      }
      if (!own) { closeSheet(); toast("נשלח לאישור הבעלים"); return loadPending(p); }
      await decide(data.action_id, true, $("#pcdRes"), b);
    };
  }
  /** שמירה מהכרטיס. product_card_save (0385): בעלים ומנהל שומרים ישר, השרת רושם גרסה ב-product_history
      ושולח התראה לבעלים כשמנהל שמר. מחזיר {mode: "direct", task_id, history_id}.
      → product_card_propose (מנהל = אישור הבעלים) כשהמוצר קיים רק בקופה (השרת דוחה אותו ב-save), או כשהפונקציה חסרה בענן.
      propose לא מכיר revert_of – יורד ממנה. */
  async function sendCard(payload, title, changes, posOnly) {
    const args = {p_store: STORE.id, p_payload: payload, p_title: String(title).slice(0, 200), p_changes: changes.map(({where, field, from, to}) => ({where, field, from, to}))};
    if (!posOnly) {
      const r = await sb.rpc("product_card_save", args);
      const msg = r.error ? `${r.error.code || ""} ${r.error.message || ""}` : "";
      const back = r.error && (/PGRST202|42883|Could not find the function/i.test(msg) || /קיים רק בקופה/.test(msg));
      if (!back) return Object.assign({via: "save"}, r);
    }
    const pa = Object.assign({}, args, {p_payload: Object.assign({}, payload)}); delete pa.p_payload.revert_of;
    return Object.assign({via: "propose"}, await sb.rpc("product_card_propose", pa));
  }
  async function decide(aid, yes, box, btn) {
    const {data, error} = await sb.rpc("friend_decide", {p_action: aid, p_approve: yes});
    if (error || !data) { if (btn) { btn.disabled = false; btn.textContent = "לנסות שוב"; } return toast("לא אושר: " + ((error && error.message) || "")); }
    if (!yes) { toast("נדחה"); return; }
    if (data.status !== "applied") { box.hidden = false; box.className = "pcd-res bad"; box.textContent = data.error || "לא בוצע (" + data.status + ")"; if (btn) btn.remove(); return; }
    if (btn) btn.remove();
    box.hidden = false; box.className = "pcd-res wait"; box.textContent = "נשלח למחשב בחנות – מחכה לתשובה…";
    const r = await waitTask(data.result && data.result.task_id, 120);
    showResult(box, r);
  }
  async function waitTask(tid, secs) {
    if (!tid) return {state: "failed", result: {error: "לא נוצרה משימה"}};
    if (window.saTaskWait) {   // 0111 – פעמון: התוצאה ברגע שהחנות מסיימת (tags.js)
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
  function showResult(box, r) {
    const res = r.result || {};
    const ch = (res.changes || []).map(c => `<li>${esc(c.he || c.field)}: ${esc(c.from == null ? "ריק" : c.from)} → <b>${esc(c.to == null ? "ריק" : c.to)}</b></li>`).join("");
    const dv = Object.entries(res.devices || {}).map(([m, d]) => `<li><b>${esc(m)}</b>: ${d.error ? "שגיאה – " + esc(d.error) : d.kind === "scale" ? (d.on_scale_after ? "יהיה במשקל" : "לא יהיה במשקל") : d.op === "create" ? `פריט ${esc(d.item)} לפי פריט ${esc(d.template_item)}${d.would_write === false || d.written === false ? " (תוכנית בלבד – הקמה במכונה עוד כבויה)" : d.verified ? " – הוקם ואומת" : ""}` : `פריט ${esc(d.item)}${d.would_write === false || d.written === false ? " (תוכנית בלבד)" : d.verified ? " – נמחק ואומת" : ""}`}</li>`).join("");
    const head = {done: ["ok", "בוצע בחנות"], reported: ["wait", "מצב בדיקה – זה מה שהיה משתנה. שום דבר לא שונה."], failed: ["bad", "לא בוצע"], rejected: ["bad", "המחשב בחנות דחה"], waiting: ["wait", "המחשב בחנות עוד לא ענה. התוצאה תופיע כאן בפעם הבאה שתפתח את הכרטיס."]}[r.state] || ["wait", r.state];
    box.hidden = false; box.className = "pcd-res " + head[0];
    box.innerHTML = `<b>${head[1]}</b>${res.error ? `<p>${esc(res.error)}</p>` : ""}${res.errors ? `<p>${esc(Object.entries(res.errors).map(([k, m]) => k + ": " + m).join(" · "))}</p>` : ""}${ch || dv ? `<ul>${ch}${dv}</ul>` : ""}${res.note ? `<p class="mut">${esc(res.note)}</p>` : ""}${res.backup ? `<p class="mut">גיבוי: <span class="num">${esc(res.backup)}</span></p>` : ""}`;
    if (r.state === "done") { PRODUCTS = null; DEV = null; }
  }
  async function loadPending(p) {
    const box = $("#pcdPend"); if (!box) return;
    const {data} = await sb.from("friend_actions").select("id,title,changes,status,result,created_at").eq("store_id", STORE.id)
      .eq("kind", "product_edit").eq("payload->>plu", String(p.plu)).order("created_at", {ascending: false}).limit(5);
    const rows = (data || []).filter(a => a.status === "pending" || (a.status === "applied" && Date.now() - new Date(a.created_at) < 86400000));
    if (!rows.length) { box.innerHTML = ""; return; }
    box.innerHTML = `<h3>שינויים אחרונים</h3>${rows.map(a => `<div class="mcard pcd-pa" data-aid="${a.id}"><b>${esc(a.title)}</b><span class="mut">${a.status === "pending" ? "ממתין לאישור הבעלים" : "אושר"} · <span class="num">${when(a.created_at)}</span></span>
      ${a.status === "pending" && isOwner() ? `<span class="pcd-acts"><button type="button" class="btn amber" data-yes>אשר ושלח</button><button type="button" class="btn" data-no>דחה</button></span>` : ""}
      ${a.status === "applied" && a.result && a.result.task_id ? `<button type="button" class="link" data-res="${esc(a.result.task_id)}">מה קרה בחנות?</button>` : ""}<div class="pcd-res" hidden></div></div>`).join("")}`;
    $$("#pcdPend [data-yes]").forEach(b => b.onclick = () => { const c = b.closest("[data-aid]"); b.disabled = true; decide(c.dataset.aid, true, q1(".pcd-res", c), b); });
    $$("#pcdPend [data-no]").forEach(b => b.onclick = async () => { const c = b.closest("[data-aid]"); await decide(c.dataset.aid, false); loadPending(p); });
    $$("#pcdPend [data-res]").forEach(b => b.onclick = async () => { const c = b.closest("[data-aid]"); showResult(q1(".pcd-res", c), await waitTask(b.dataset.res, 2)); });
  }

  /* ---------- תצוגה מקדימה: משימת scale_preview / packer_preview (קריאה בלבד בחנות) ---------- */
  async function loadPreview(p, x, fmt) {
    const isNew = x.kind === "packer_new";
    const key = `${p.plu}|${x.machine}${isNew ? "|new" : ""}`, box = () => $(`#pv-${x.id} .pcd-pvb`);
    const put = r => { const b = box(); if (!b) return;
      const pick = isNew && (r.formats || []).length ? `<label class="pcd-lbl">פורמט ${r.auto ? "(לפי הכשרות – הנפוץ במכונה)" : ""}</label>
        <select class="pcd-nf">${r.formats.map(f => `<option value="${f.no}"${+f.no === +r.fmt ? " selected" : ""}>${f.no}${f.name ? " · " + esc(f.name) : ""} (${f.items} פריטים)</option>`).join("")}</select>` : "";
      if (r.png) b.innerHTML = `${pick}<img src="data:image/png;base64,${r.png}" alt="תצוגה מקדימה של המדבקה">${r.note ? `<span class="mut pcd-h">${esc(r.note)}</span>` : ""}
        ${(r.notes || []).map(n => `<span class="pcd-h pcd-warn">${esc(n)}</span>`).join("")}
        ${isNew && canPropose() ? `<button type="button" class="btn pcd-mk">הקם ב־${esc(x.machine)} בפורמט הזה</button>` : ""}`;
      else b.innerHTML = `${pick}<span class="mut">${esc(r.error || "אין תצוגה")}</span>`;
      const sel = q1(".pcd-nf", b);
      if (sel) sel.onchange = () => { PV[key] = null; b.innerHTML = `<span class="mut">מבקש מהחנות…</span>`; loadPreview(p, x, sel.value); };
      const mk = q1(".pcd-mk", b);
      if (mk) mk.onclick = () => proposeCreate(p, x.machine, r.fmt, (DEV && DEV.meta) || {});
    };
    if (PV[key] && Date.now() - PV[key].at < 600000) return put(PV[key]);
    try {
      const rq = x.kind === "scale" ? await sb.rpc("friend_request_preview", {p_store: STORE.id, p_machine: x.machine, p_plu: p.plu})
        : await sb.rpc("friend_packer_preview", {p_store: STORE.id, p_payload: Object.assign({machine: x.machine, key: String(p.plu)}, x.item ? {item: x.item} : {}, fmt ? {changes: {fmt: +fmt}} : {})});
      if (rq.error) throw rq.error;
      const tid = rq.data.task_id || rq.data.id;
      const r = await waitTask(tid, 60), res = r.result || {};
      const png = res.preview_png_b64 || res.before_png_b64;
      const warn = [].concat(res.warnings || [], (res.warnings && res.warnings.before) || []).filter(w => typeof w === "string");
      PV[key] = {at: Date.now(), png, note: r.state === "waiting" ? "" : [res.label_profile && res.label_profile.status_he, warn.join(" · ")].filter(Boolean).join(" · "),
        error: png ? "" : r.state === "waiting" ? "המחשב בחנות לא ענה – לנסות שוב אחר כך"
          : isNew && /לא נמצא בברקוד/.test(res.error || "") ? "המחשב בחנות עוד בגרסה בלי \"אם יוקם\" (מ־1.1.45)" : (res.error || "אין תצוגה"),
        formats: res.formats || [], fmt: res.format || fmt || null, auto: !!res.format_auto, notes: res.notes || []};
      if (!png) PV[key].at = 0;                    // לא שומרים כישלון
      put(PV[key]);
    } catch (e) { put({error: "לא התקבלה תצוגה: " + (e.message || e)}); }
  }

  registerModule({key: "products", title: "כרטיס מוצר מכל מקום", desc: "כל מה שהמכשירים מקבלים מכל מוצר, עריכה באישור הבעלים, המדבקה בכל מכונה והתג.",
    view: arg => viewProducts(arg)});
  const fromOld = () => { const m = /^#p:(\d+)$/.exec(location.hash); if (m) location.replace("#products:" + m[1]); };
  window.addEventListener("hashchange", fromOld); fromOld();
})(typeof window !== "undefined" ? window : globalThis);
