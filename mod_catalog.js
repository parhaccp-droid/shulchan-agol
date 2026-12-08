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
    {k: "kosher", he: "כשרות", kind: "seg", opts: ["חלק", "כשר", ""], src: ["store", "kosher"]},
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
    {k: "storage_text", he: "הוראות אחסון", kind: "text", max: 200, src: ["store", "storage_text"]},
    {k: "ingredients", he: "רכיבים", kind: "area", max: 3000, src: ["cloud", "ingredients"]},
    {k: "allergens", he: "אלרגנים", kind: "text", max: 500, src: ["cloud", "allergens"]},
    {k: "nutrition", he: "ערכים תזונתיים ל־100 גרם", kind: "nutrition", src: ["cloud", "nutrition"]}];

  function parseJson(v) {
    if (v == null || v === "") return null;
    if (typeof v === "object") return v;
    try { return JSON.parse(v); } catch (e) { return null; }
  }
  /** ערך השדה מכרטיס המוצר. known=false: הסוכן בחנות עוד לא שולח את השדה (לפני 1.1.38) – לא עורכים אותו. */
  // 0330: מוצר שקיים רק בקופה (store.source = "pos") – אין לו שדות בחנות. טרי/קפוא נשמר לו בענן (למלאי ולחבר, לא למכשירים).
  const POS_ONLY_CLOUD = {storage: ["cloud", "storage"]};
  const isPosOnly = p => ((p && p.store) || {}).source === "pos";
  function fieldValue(p, f) {
    if (isPosOnly(p) && POS_ONLY_CLOUD[f.k]) f = Object.assign({}, f, {src: POS_ONLY_CLOUD[f.k]});
    const box = (p && p[f.src[0]]) || {};
    if (f.src[0] === "store" && !(f.src[1] in box)) return {known: false, value: null};
    let v = box[f.src[1]];
    if (f.kind === "nutrition") v = parseJson(v) || {};
    if (f.kind === "bool") v = v == null ? null : !!v;
    if (f.kind === "seg" || f.kind === "text" || f.kind === "area") v = v == null ? "" : String(v);
    if (f.kind === "days" || f.kind === "group" || f.kind === "tray") v = v === "" || v == null ? null : Number(v);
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
    return {error: "שדה לא מוכר"};
  }
  const sameVal = (f, a, b) => f.kind === "nutrition" ? JSON.stringify(sortObj(a || {})) === JSON.stringify(sortObj(b || {}))
    : (a == null || a === "") && (b == null || b === "") ? true : f.kind === "bool" ? !!a === !!b : String(a) === String(b);
  function sortObj(o) { const r = {}; Object.keys(o).sort().forEach(k => { r[k] = o[k]; }); return r; }
  function showVal(f, v, meta) {
    if (v == null || v === "" || (f.kind === "nutrition" && !Object.keys(v || {}).length)) {
      return f.k === "use_by_days" ? "לפי הכללים" : f.k === "full_name" ? "מהקופה" : "ריק";
    }
    if (f.kind === "bool") return v ? "כן" : "לא";
    if (f.kind === "days") return v === 0 ? "בלי" : `${v} ימים`;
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
    return {fields, changes, errors};
  }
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
    if (ks.some(k => ["ingredients", "allergens", "nutrition", "storage_text", "fat_level"].includes(k))) out.push({where: "מסד המוצרים", what: "נשמר למדבקות עם רכיבים / ערכים. המשקלים לא מדפיסים אותם היום."});
    return out;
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
      for (const it of (x.items || [])) if (itemKey(it, fixed) === String(plu)) out.push({machine: m, label: (x.meta || {}).label || "", item: it.i, fmt: it.f, name: (it.n || []).join(" "), title: (it.t || []).join(" "), use_by: it.u, kosher: it.ks || "", barcode: it.b || ""});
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

  const L = {AUDIENCE, price, unitLabel, qtyLabel, norm, search, groupByCategory, listItems, listPrice, move, shareUrl, tokenFrom,
    phoneIntl, waLink, shareText, cartAdd, cartLines, orderText, draftFromProduct, cardHtml,
    card: {NUTRITION, CARD_FIELDS, isPosOnly, fieldValue, formValue, cardDiff, cardEffects, reportJson, scalesOf, previewGroups, packersOf, itemKey, tagsOf, showVal}};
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
    DEV = {snaps, pk, tags: C.reportJson(by.tags), tagsAt: by.tags && by.tags.at, meta: C.reportJson(by.catalog_meta) || {}};
    DEV_AT = Date.now();
    return DEV;
  }

  async function viewProducts(arg) {
    if (arg) return viewCard(arg);
    const v = $("#v");
    v.innerHTML = `<h2>מוצרים</h2><input type="search" id="pq" placeholder="חיפוש לפי שם, קוד או ברקוד" aria-label="חיפוש" autocomplete="off"><p class="mut" id="pcnt"></p><div class="list" id="ppl"><div class="empty">טוען…</div></div>`;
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
    if (f.kind === "seg") return `<div class="seg pcd-seg" data-k="${f.k}">${f.opts.map(o => `<button type="button" data-v="${esc(o)}" class="${(v || "") === o ? "on" : ""}"${dis}>${o || "—"}</button>`).join("")}</div>`;
    if (f.kind === "bool") return `<label class="pcd-chk"><input type="checkbox" data-k="${f.k}"${v ? " checked" : ""}${dis}> כן</label>`;
    if (f.kind === "days") return `<input type="number" inputmode="numeric" min="0" max="999" data-k="${f.k}" value="${v == null ? "" : v}" placeholder="${f.k === "use_by_days" ? "לפי הכללים" : "—"}"${dis}>`;
    if (f.kind === "group") {
      const gs = Object.entries((meta && meta.groups) || {}).sort((a, b) => +a[0] - +b[0]);
      if (v != null && !gs.some(([n]) => +n === v)) gs.unshift([String(v), ""]);
      return `<select data-k="${f.k}"${dis}>${gs.map(([n, nm]) => `<option value="${n}"${+n === v ? " selected" : ""}>${n}${nm ? " · " + esc(nm) : ""}</option>`).join("")}</select>`;
    }
    if (f.kind === "tray") {
      const ts = (meta && meta.trays) || [];
      return `<select data-k="${f.k}"${dis}><option value="">בלי מגש</option>${ts.map(t => `<option value="${t.id}"${t.id === v ? " selected" : ""}>${esc(t.name)}${t.tare_g ? ` · ${t.tare_g} גרם` : ""}</option>`).join("")}</select>`;
    }
    if (f.kind === "area") return `<textarea data-k="${f.k}" rows="3" maxlength="${f.max}"${dis}>${esc(v || "")}</textarea>`;
    if (f.kind === "nutrition") return `<div class="pcd-nut" data-k="${f.k}">${C.NUTRITION.map(n => `<label><span>${n}</span><input data-n="${esc(n)}" value="${esc((v || {})[n] || "")}" inputmode="decimal" maxlength="40"${dis}></label>`).join("")}</div>`;
    return `<input data-k="${f.k}" value="${esc(v || "")}" maxlength="${f.max}"${dis}>`;
  };
  function readForm(box) {
    const form = {};
    qa("[data-k]", box).forEach(el => {
      const k = el.dataset.k;
      if (el.classList.contains("pcd-seg")) { const on = q1("button.on", el); form[k] = on ? on.dataset.v : ""; }
      else if (el.classList.contains("pcd-nut")) { form[k] = {}; qa("input", el).forEach(i => { form[k][i.dataset.n] = i.value; }); }
      else if (el.type === "checkbox") form[k] = el.checked;
      else form[k] = el.value;
    });
    return form;
  }

  async function viewCard(plu) {
    const v = $("#v");
    v.innerHTML = `<p><a href="#products" class="link">← כל המוצרים</a></p><div class="empty">טוען…</div>`;
    const all = await loadProducts();
    const p = all.find(x => String(x.plu) === String(plu));
    if (!p) { v.innerHTML = `<p><a href="#products" class="link">← כל המוצרים</a></p><p class="mut">המוצר ${esc(plu)} לא נמצא בחנות.</p>`; return; }
    const dev = await loadDev().catch(() => ({snaps: {}, pk: {}, tags: null, meta: {}}));
    const meta = dev.meta || {}, s = p.store || {}, pos = p.pos || {};
    const fixed = (dev.tags && dev.tags.fixed_prefixes) || [];
    const scH = C.scalesOf(p.plu, dev.snaps), pkH = C.packersOf(p.plu, dev.pk, fixed), tgH = C.tagsOf(p.plu, dev.tags);
    const ro = !canPropose(), old = !("full_name_own" in s);
    const scales = Object.keys(dev.snaps).length ? Object.keys(dev.snaps).sort() : (meta.scales || []);
    const packers = Object.keys(dev.pk).length ? Object.keys(dev.pk).sort() : (meta.packers || []);
    const ov = meta.overrides || {};
    const fmtSrc = {rule: "לפי כלל", group: "לפי הקבוצה", product: "במוצר", default: "ברירת מחדל"}[s.fmt_from] || s.fmt_from || "";

    const devRow = (name, kind, on, detail, act) => `<div class="pcd-dev ${on ? "on" : "off"}"><span class="pcd-dot" aria-hidden="true"></span>
      <span class="pcd-dn"><b>${kind} ${esc(name)}</b><span class="mut">${detail}</span></span>${act || ""}</div>`;
    const scRows = scales.map(m => {
      const h = scH.find(x => x.machine === m), o = (ov[m] || {})[String(p.plu)];
      const det = h ? `<span class="num">${esc(h.fmt)}</span> · קבוצה <span class="num">${esc(h.group)}</span> · ${h.use_by ? `<span class="num">${h.use_by}</span> ימים` : "בלי תוקף"}${o ? ` · ${o === "include" ? "נוסף ידנית" : "הוסר ידנית"}` : ""}`
        : `לא במשקל${o === "exclude" ? " · הוסר ידנית" : ""}`;
      const act = ro ? "" : `<span class="pcd-acts">${h ? `<button type="button" class="btn" data-dev="${esc(m)}" data-op="exclude">הסר מ־${esc(m)}</button>` : `<button type="button" class="btn" data-dev="${esc(m)}" data-op="include">הוסף ל־${esc(m)}</button>`}${o ? `<button type="button" class="link" data-dev="${esc(m)}" data-op="group">לפי הקבוצה</button>` : ""}</span>`;
      return devRow(m, "משקל", !!h, det, act);
    }).join("");
    const pkRows = packers.map(m => {
      const hs = pkH.filter(x => x.machine === m), h = hs[0], lab = (((dev.pk[m] || {}).meta) || {}).label || "";
      const more = hs.length > 1 ? ` · <span class="tag warn">הקוד מודפס ב־<span class="num">${hs.length}</span> פריטים: <span class="num">${hs.map(x => x.item).join(", ")}</span></span>` : "";
      const det = h ? `פריט <span class="num">${h.item}</span> · פורמט <span class="num">${h.fmt || "—"}</span> · ${h.use_by ? `<span class="num">${h.use_by}</span> ימים` : "בלי תוקף"}${h.kosher ? " · " + esc(h.kosher) : ""}${more}` : `לא במכונה${lab ? " · " + esc(lab) : ""}`;
      const act = ro ? "" : `<span class="pcd-acts">${h ? `<button type="button" class="btn" data-dev="${esc(m)}" data-op="delete" data-item="${h.item}">הסר מ־${esc(m)}${hs.length > 1 ? ` (פריט ${h.item})` : ""}</button>` : `<button type="button" class="btn" data-dev="${esc(m)}" data-op="create">הקם ב־${esc(m)}</button>`}</span>`;
      return devRow(m, "מכונת אריזה", !!h, det, act);
    }).join("");

    const groups = C.previewGroups(scH, dev.snaps);
    const pvSlots = groups.map(g => ({id: "sc-" + g.machines.join("-"), kind: "scale", machine: g.first.machine, title: `משקל ${g.machines.join(" · ")}`, sub: `${g.first.fmt}${g.machines.length > 1 ? " · אותה מדבקה" : ""}`}))
      .concat(pkH.filter((h, i) => pkH.findIndex(x => x.machine === h.machine) === i)          // פריט ראשון לכל מכונה
        .map(h => ({id: "pk-" + h.machine, kind: "packer", machine: h.machine, item: h.item, title: `מכונת אריזה ${h.machine}`, sub: `פריט ${h.item} · פורמט ${h.fmt || "—"}`})))
      // מכונה שהמוצר עוד לא בה: "איך ייראה אם יוקם" – פורמט לבחירה (ברירת מחדל לפי הכשרות), נתונים מהמסד שלנו
      .concat(packers.filter(m => !pkH.some(h => h.machine === m)).map(m => ({id: "pkn-" + m, kind: "packer_new", machine: m, title: `מכונת אריזה ${m} – אם יוקם`, sub: "עוד לא במכונה"})));

    const tagName = meta.esl_name === "full" ? (s.name || pos.name_short) : (pos.name_short || s.name);
    // 1.1.52: התמונה האמיתית מגיעה משרת התגים (loadTagPreview); הציור המשוער – רק עד שהיא מגיעה / אם אין
    const approx = `<div class="pcd-tag" aria-label="תצוגה משוערת של התג"><span class="pcd-tn">${esc(tagName || "")}</span>
          <span class="pcd-tp num">${pos.price != null ? (pos.price / 100).toFixed(2) : "—"}</span><span class="pcd-tu">₪ ${pos.weighable ? "לק\"ג" : "ליחידה"}</span>
          <span class="pcd-tb num">${esc(p.plu)}</span></div>`;
    const tds = (dev.tags && dev.tags.tag_designs) || {};
    const tagCards = tgH.map(t => { const d = tds[t.tag];
      return `<div class="pcd-tagwrap" data-tag="${esc(t.tag)}">
        <div class="pcd-tagimg">${approx}</div>
        <dl class="facts pcd-tf"><dt>מספר תג</dt><dd class="num">${esc(t.tag)}</dd>
          <dt>מציג</dt><dd>${t.promo ? "מבצע" : t.locked ? "תג נעול: " + esc(t.locked) : "מחיר המוצר"}</dd>
          <dt>עיצוב</dt><dd class="pcd-tdes">${d ? `סוג <span class="num">${esc(d[0])}</span> · עיצוב <span class="num">${esc(d[1])}</span>${d[2] ? "" : " (כנראה)"}` : t.promo && t.promo.location ? esc(t.promo.location) : "לפי שרת התגים"}</dd>
          <dt>עודכן</dt><dd>${t.sent ? `<span class="num">${when(t.sent)}</span>` : "עוד לא נרשם (מגרסה 1.1.38)"}</dd></dl></div>`; }).join("");

    v.innerHTML = `<p><a href="#products" class="link">← כל המוצרים</a></p>
      <div class="pcd-head"><h2>${esc(pname(p))}</h2>
        <p class="mut"><span class="num">${p.plu}</span>${p.barcode ? ` · ברקוד <span class="num">${esc(p.barcode)}</span>` : ""}</p></div>
      <div class="pcd-pos"><div><span class="k">מחיר בקופה</span><b class="num">${pos.price != null ? "₪" + (pos.price / 100).toFixed(2) : "—"}</b><span class="mut">${pos.weighable ? "לק\"ג" : "ליחידה"}</span></div>
        <div><span class="k">שם בקופה</span><b>${esc(pos.name_short || "—")}</b><span class="mut">מהקופה – לא נערך מכאן</span></div>
        <div><span class="k">מדבקה במשקל</span><b class="num">${esc(s.label_fmt || "—")}</b><span class="mut">${esc(fmtSrc)}</span></div></div>
      <div id="pcdPend"></div>
      <h3>איפה המוצר</h3>
      <div class="pcd-devs">${scRows}${pkRows}${devRow("", "תגים", tgH.length > 0, tgH.length ? `<span class="num">${tgH.length}</span> ${tgH.length === 1 ? "תג" : "תגים"}` : "אין תג שמציג את המוצר")}</div>
      ${meta.edit_mode === "report" ? `<p class="mut pcd-note">המחשב בחנות במצב בדיקה לכרטיס המוצר: אחרי אישור יחזור "מה היה משתנה", בלי לשנות כלום.</p>` : ""}
      <h3>מה המכשירים מקבלים</h3>
      ${old ? `<p class="mut pcd-note">חלק מהשדות יופיעו לעריכה אחרי עדכון המחשב בחנות לגרסה 1.1.38.</p>` : ""}
      <form id="pcdF" class="pcd-form" autocomplete="off">
        ${C.CARD_FIELDS.map(f => { const cur = C.fieldValue(p, f);
          if (f.optional && !cur.known) return "";
          return `<div class="pcd-f${f.kind === "nutrition" || f.kind === "area" ? " wide" : ""}"><label>${f.he}${f.k === "use_by_days" && s.use_by != null ? ` <span class="mut">(עכשיו: ${s.use_by ? s.use_by + " ימים" : "בלי"})</span>` : ""}</label>${fieldInput(f, cur, meta, ro)}${f.hint ? `<span class="mut pcd-h">${f.hint}</span>` : ""}<span class="pcd-err" data-err="${f.k}"></span></div>`; }).join("")}
        ${ro ? `<p class="mut">צפייה בלבד. שינויים – בעלים או מנהל.</p>` : `<button class="btn amber mob-big" type="submit">מה ישתנה?</button>`}
      </form>
      ${pvSlots.length ? `<h3>המדבקה</h3>${canPropose() ? "" : `<p class="mut">תצוגה מקדימה – לבעלים ולמנהל.</p>`}<div class="pcd-pvs">${pvSlots.map(x => `<div class="pcd-pv" id="pv-${esc(x.id)}"><div class="pcd-pvh"><b>${esc(x.title)}</b><span class="mut num">${esc(x.sub)}</span></div><div class="pcd-pvb"><span class="mut">${canPropose() ? "מבקש מהחנות…" : ""}</span></div></div>`).join("")}</div>` : ""}
      <h3>תג אלקטרוני</h3>
      ${tagCards ? `<div class="pcd-tags">${tagCards}</div><p class="mut pcd-note" id="pcdTagNote">${canPropose() ? "מבקש משרת התגים את התמונה האמיתית…" : "התג מצויר כאן בקירוב. התמונה האמיתית משרת התגים – לבעלים ולמנהל."}</p>` : `<p class="mut">אין תג שמציג את המוצר. שיוך – במסך "תגים" (סריקת תג ואז מוצר).</p>`}
      <div class="foot"><span>עודכן מהחנות ${when(p.synced_at)}</span><span>${dev.tagsAt ? "תגים " + when(dev.tagsAt) : ""}</span></div>`;

    $$("#pcdF .pcd-seg button").forEach(b => b.onclick = () => { qa("button", b.parentNode).forEach(x => x.classList.toggle("on", x === b)); });
    $("#pcdF").onsubmit = e => { e.preventDefault(); proposeFields(p, meta, {scales: scH.map(h => h.machine), packers: pkH.map(h => h.machine), tags: tgH.length, eslName: meta.esl_name}); };
    $$("#v [data-dev]").forEach(b => b.onclick = () => proposeDevice(p, b.dataset.dev, b.dataset.op, dev, b.dataset.item));
    loadPending(p);
    if (canPropose()) pvSlots.forEach(x => loadPreview(p, x));
    if (canPropose() && tgH.length) loadTagPreview(p, tgH.map(t => t.tag));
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
    if (Object.keys(d.errors).length) { Object.entries(d.errors).forEach(([k, m]) => { const e = $(`#pcdF [data-err="${k}"]`); if (e) e.textContent = m; }); return; }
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
    const he = {include: [`הוסף ל־${m}`, "המוצר ייכנס למשקל בסבב הבא, גם אם הקבוצה שלו לא משויכת אליו"], exclude: [`הסר מ־${m}`, "המוצר יימחק מהמשקל בסבב הבא (גיבוי לפני)"],
      group: [`${m} – לפי הקבוצה`, "מבטל הוספה/הסרה ידנית – המוצר במשקל לפי הקבוצה שלו"],
      delete: [`הסר מ־${m}`, meta.packer_create_delete ? "גיבוי → מחיקת הפריט → קריאה חוזרת ואימות. אפשר להחזיר מהגיבוי." : "הסרה מהמכונה עוד לא נוסתה – תחזור תוכנית בלבד"]}[op];
    const devices = {[m]: op === "delete" ? Object.assign({op: "delete"}, item ? {item: +item} : {}) : op};
    whatChanges(p, {plu: p.plu, devices}, [{where: m, field: "המוצר במכשיר", from: op === "include" ? "לא" : "כן", to: op === "include" ? "כן" : op === "group" ? "לפי הקבוצה" : "לא"}],
      [{where: m, what: he[1]}], `${he[0]}: ${pname(p)}`);
  }
  function whatChanges(p, payload, changes, effects, title) {
    const own = isOwner();
    openSheet(`<div class="card-h"><div><span class="mut">מה ישתנה</span><h2>${esc(pname(p))}</h2></div><button class="link" data-close type="button">סגירה</button></div>
      <div class="what"><table class="pcd-wt"><thead><tr><th>איפה</th><th>מה</th><th>היום</th><th>אחרי</th></tr></thead><tbody>
        ${changes.map(c => `<tr><td>${esc(c.where)}</td><td>${esc(c.field)}</td><td>${esc(c.from)}</td><td><b>${esc(c.to)}</b></td></tr>`).join("")}</tbody></table></div>
      ${effects.length ? `<h3>במכשירים</h3><ul class="pcd-eff">${effects.map(e => `<li><b>${esc(e.where)}</b> – ${esc(e.what)}</li>`).join("")}</ul>` : ""}
      <p class="mut">${own ? "באישור – נשלח למחשב בחנות: גיבוי, כתיבה, קריאה חוזרת ואימות." : "נשלח לאישור הבעלים. עד שהבעלים מאשר – לא משתנה כלום."}</p>
      <div class="pcd-res" id="pcdRes" hidden></div>
      <button class="btn amber mob-big" id="pcdOk" type="button">${own ? "אשר ושלח לחנות" : "שלח לאישור הבעלים"}</button>`);
    $("[data-close]").onclick = closeSheet;
    $("#pcdOk").onclick = async () => {
      const b = $("#pcdOk"); b.disabled = true; b.textContent = "שולח…";
      const {data, error} = await sb.rpc("product_card_propose", {p_store: STORE.id, p_payload: payload, p_title: title.slice(0, 200), p_changes: changes.map(({where, field, from, to}) => ({where, field, from, to}))});
      if (error) { b.disabled = false; b.textContent = own ? "אשר ושלח לחנות" : "שלח לאישור הבעלים"; return toast("לא נשלח: " + error.message); }
      if (!own) { closeSheet(); toast("נשלח לאישור הבעלים"); return loadPending(p); }
      await decide(data.action_id, true, $("#pcdRes"), b);
    };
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
