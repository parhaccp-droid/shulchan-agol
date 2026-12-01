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

  const L = {AUDIENCE, price, unitLabel, qtyLabel, norm, search, groupByCategory, listItems, listPrice, move, shareUrl, tokenFrom,
    phoneIntl, waLink, shareText, cartAdd, cartLines, orderText, draftFromProduct, cardHtml};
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
})(typeof window !== "undefined" ? window : globalThis);
