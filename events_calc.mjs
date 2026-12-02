/* שולחן עגול – מנוע מחשבון כמויות לאירוע / מיקס גריל (key: events).
   חישוב טהור, בלי מסך – אותו קובץ במסך (mod_events.js, import דינמי) ובחבר (functions/friend/events_calc.mjs – עותק זהה).
   הועתק אחד־לאחד מ-evcalc.html של האפליקציה הישנה (parbakar/evcalc.html, 15/11). שינויים:
     * "מגשים שלמים בלבד" = שדה במוצר (trays), לא נגזר מ"קפוא". ברירת מחדל: קפוא = מגשים, טרי = יחידות – כמו קודם.
     * משקל ברירת מחדל ליחידה נשמר במוצר עצמו (במקום state.defaults בדפדפן).
     * orderLines – שורות להזמנה נטו (וואטסאפ למלקט), חדש.
   מוצר: {id, name, group, kind:"frozen"|"fresh", unitG, perTray, price (₪ לק"ג כולל מע"מ), plu, serve:"weight"|"portion"|"sliced",
          cuttable, trays (מגשים שלמים בלבד), orderUnit:"auto"|"kg"|"unit"|"tray"}
   מצב:  {guests:{men,women,kids}, rates:{men,women,kids} (גרם גולמי לסועד), avgG (0 = לפי ההרכב), serve:"general"|"platter",
          tables, seats, items:[{pid, mode:"portion"|"weight", per, who:"all"|"adults", share, cut, locked, units, unitG?}],
          discount (%), budget (₪ לסועד, 0 = בלי)} */

export const DEFAULT_RATES = {men: 600, women: 400, kids: 200};

export function newItem(p) {
  return {pid: p.id, mode: p.serve === "portion" ? "portion" : "weight", per: 1, who: "all", share: 1, cut: false, locked: false, units: 0};
}

export function makeCalc(products, state) {
  const byId = new Map(products.map(p => [String(p.id), p]));
  const prod = id => byId.get(String(id));
  const S = state;
  const g = () => S.guests || {men: 0, women: 0, kids: 0};
  const rates = () => S.rates || DEFAULT_RATES;
  const trayOnly = p => p.trays != null ? !!p.trays : p.kind === "frozen";
  const perTray = p => Math.max(1, +p.perTray || 0);
  const guestsTotal = () => (+g().men || 0) + (+g().women || 0) + (+g().kids || 0);
  const adults = () => (+g().men || 0) + (+g().women || 0);
  const activeTables = () => S.serve === "platter" && S.tables > 0 ? S.tables : 0;
  const seatsAt = who => { const t = activeTables(); if (!t) return 0; const all = S.seats > 0 ? S.seats : Math.ceil(guestsTotal() / t); return who === "adults" ? Math.min(all, Math.ceil(adults() / t)) : all; };
  const defaultKg = () => { const G = g(), r = rates(); return ((+G.men || 0) * r.men + (+G.women || 0) * r.women + (+G.kids || 0) * r.kids) / 1000; };
  const targetKg = () => S.avgG > 0 ? S.avgG * guestsTotal() / 1000 : defaultKg();
  const unitOf = it => { const p = prod(it.pid); return !trayOnly(p) && it.unitG > 0 ? it.unitG : +p.unitG; };
  const isPortion = p => p.serve === "portion", isSliced = p => p.serve === "sliced";
  const cutOf = r => r.it.cut && r.p.cuttable ? 2 : 1;
  const items = () => (S.items || []).filter(it => prod(it.pid));

  // סדר: (1) שורות נעולות (2) מנה לכל סועד – לפי מספר הסועדים (ובשולחנות: לפי הסועדים בכל שולחן)
  // (3) לפי משקל, מגשים שלמים (4) לפי משקל, ביחידות – משלים עד ליעד. מגש תמיד מעוגל למעלה; העודף = רזרבה.
  function finish(r, pieces) {
    const p = r.p, tables = activeTables(), c = cutOf(r);
    r.c = c; r.needed = pieces;
    const whole = Math.ceil(pieces / c);
    if (trayOnly(p)) { r.trays = whole > 0 ? Math.ceil(whole / perTray(p)) : 0; r.units = r.trays * perTray(p); }
    else { r.trays = 0; r.units = whole; }
    r.reserve = r.units * c - pieces;
    r.perPlate = tables > 0 ? Math.floor(pieces / tables) : 0;
    r.slicedPlate = tables > 0 && isSliced(p) && r.it.mode !== "portion";
    r.kg = r.units * r.ug / 1000;
  }
  // k = הטיה לפי מחיר: k>0 מעביר משקל למוצרים הזולים, k<0 ליקרים. 0 = החלוקה שנבחרה.
  function compute(k = 0) {
    const T = targetKg(), tables = activeTables();
    const res = items().map(it => ({it, p: prod(it.pid), ug: unitOf(it), units: 0, trays: 0, kg: 0, reserve: 0, needed: 0, perPlate: 0, c: 1, eff: 0}));
    res.forEach(r => { if (r.it.locked) finish(r, r.it.units); });
    res.forEach(r => {
      if (r.it.locked || r.it.mode !== "portion") return;
      const per = Math.max(0, +r.it.per || 0);
      if (tables > 0) finish(r, Math.ceil(per * seatsAt(r.it.who)) * tables);
      else finish(r, Math.ceil(per * (r.it.who === "adults" ? adults() : guestsTotal())));
    });
    const W = res.filter(r => !r.it.locked && r.it.mode === "weight");
    const pref = W.length ? Math.exp(W.reduce((a, r) => a + Math.log(r.p.price), 0) / W.length) : 1;
    W.forEach(r => { r.eff = (+r.it.share || 0) * Math.pow(pref / r.p.price, k); });
    // רצפה: מוצר לא יורד מתחת ל-30% מהחלק שנבחר לו במקור, כדי שההתאמה לתקציב לא תעלים אותו
    { const sE = W.reduce((x, r) => x + r.eff, 0) || 1, sO = W.reduce((x, r) => x + (+r.it.share || 0), 0) || 1;
      W.forEach(r => { r.eff = Math.max(r.eff / sE, 0.3 * (+r.it.share || 0) / sO); }); }
    const usedFixed = res.filter(r => r.it.locked || r.it.mode === "portion").reduce((a, r) => a + r.kg, 0);
    const remain = Math.max(0, T - usedFixed);
    const wTray = W.filter(r => trayOnly(r.p)), wUnit = W.filter(r => !trayOnly(r.p));
    const wSum = W.reduce((a, r) => a + r.eff, 0) || 1;
    W.forEach(r => r.effPct = r.eff / wSum);
    wTray.forEach(r => {
      const want = remain * r.eff / wSum, p = r.p, c = cutOf(r), pieceG = r.ug / c;
      if (want <= 0.0001) { finish(r, 0); return; }
      if (tables > 0) { const pp = Math.max(1, Math.round(want * 1000 / pieceG / tables)); finish(r, pp * tables); }
      else { const trays = Math.max(1, Math.round(want / (p.unitG * perTray(p) / 1000))); finish(r, trays * perTray(p) * c); }
    });
    const left = Math.max(0, remain - wTray.reduce((a, r) => a + r.kg, 0));
    const fSum = wUnit.reduce((a, r) => a + r.eff, 0) || 1;
    wUnit.forEach(r => {
      const want = left * r.eff / fSum, p = r.p, c = cutOf(r);
      let pieces = want > 0.0001 ? Math.ceil(want * 1000 / (r.ug / c)) : 0;
      if (tables > 0 && pieces > 0 && !isSliced(p)) pieces = Math.ceil(pieces / tables) * tables;
      finish(r, pieces);
    });
    return res;
  }
  const discF = () => 1 - (S.discount || 0) / 100;
  const ppOf = res => { const N = guestsTotal(); return N ? res.reduce((a, x) => a + x.kg * x.p.price, 0) * discF() / N : 0; };
  // התאמה לתקציב לסועד: מחפשים הטיה k שנותנת מחיר לסועד קרוב לתקציב
  function solveBudget() {
    const B = S.budget, N = guestsTotal();
    const base = compute(0);
    if (!(B > 0) || !N) return {res: base, base, msg: ""};
    const W = base.filter(r => !r.it.locked && r.it.mode === "weight");
    if (W.length < 2) return {res: base, base, msg: 'כדי להתאים לתקציב צריך לפחות שני מוצרים "לפי משקל" במחירים שונים.', bad: true};
    const lo = compute(-8), hi = compute(8);
    if (ppOf(hi) > B + 0.05) return {res: hi, base, bad: true, msg: `התקציב נמוך מדי למוצרים שנבחרו. המחיר הנמוך ביותר שאפשר להגיע אליו הוא ${nis2(ppOf(hi))} לסועד. כדי לרדת עוד אפשר להוסיף מוצר זול (קציצות, כנפיים), להוריד מוצר יקר, לחתוך פרגיות ל-2 או להוריד את הממוצע לסועד.`};
    if (ppOf(lo) < B - 0.05) return {res: lo, base, bad: true, msg: `התקציב גבוה מהמחיר המקסימלי של המוצרים שנבחרו (${nis2(ppOf(lo))} לסועד). אפשר להוסיף מוצר יקר יותר או להגדיל את הממוצע לסועד.`};
    let a = -8, b = 8, best = base, bd = Math.abs(ppOf(base) - B);
    for (let i = 0; i < 40; i++) { const m = (a + b) / 2, r = compute(m), v = ppOf(r); const d = Math.abs(v - B); if (d < bd) { bd = d; best = r; } if (v > B) a = m; else b = m; }
    return {res: best, base, msg: `✓ התמהיל הותאם לתקציב: ${nis2(ppOf(best))} לסועד (במקום ${nis2(ppOf(base))}). המשקל הכולל לא השתנה, ורק החלוקה בין המוצרים זזה.`};
  }
  // מצב מול היעד – אותם ספים כמו קודם (±5% או חצי ק"ג)
  function status(res) {
    const N = guestsTotal(), T = targetKg(), kg = res.reduce((a, x) => a + x.kg, 0);
    if (!N) return {cls: "", text: "הזינו את מספר הסועדים."};
    if (!res.length) return {cls: "", text: "בחרו מוצרים. הכמויות יחושבו אוטומטית."};
    const d = kg - T;
    if (Math.abs(d) <= Math.max(0.5, T * 0.05)) return {cls: "ok", text: `✓ הכמות מתאימה ליעד (${d >= 0 ? "+" : "−"}${kgs(Math.abs(d))}).`};
    if (d < 0) return {cls: "low", text: `חסרים ${kgs(-d)} כדי להגיע לכמות המומלצת. הוסיפו מוצר "לפי משקל" (קציצות, נקניקיות), או הגדילו מנה לסועד.`};
    return {cls: "high", text: `ההצעה גבוהה ב-${kgs(d)} מהכמות המומלצת. הסיבה היא מנות אישיות, עיגול למגשים שלמים או כמויות ידניות.`};
  }
  function totals(res) {
    const N = guestsTotal(), kg = res.reduce((a, x) => a + x.kg, 0), full = res.reduce((a, x) => a + x.kg * x.p.price, 0), sum = full * discF();
    return {guests: N, targetKg: targetKg(), defaultKg: defaultKg(), kg, sumFull: full, sum, perGuestG: N ? kg * 1000 / N : 0, perGuestNis: N ? sum / N : 0, tables: activeTables()};
  }
  return {prod, trayOnly, perTray, guestsTotal, adults, activeTables, seatsAt, defaultKg, targetKg, unitOf, cutOf, compute, solveBudget, ppOf, discF, status, totals};
}

/* ---------- עיצוב מספרים (כמו במחשבון הישן) ---------- */
export const kgs = kg => (Math.round(kg * 100) / 100).toLocaleString("he-IL", {maximumFractionDigits: 2}) + ' ק"ג';
export const grams = x => Math.round(x).toLocaleString("he-IL") + " גרם";
export const nis0 = n => "₪" + Math.round(n).toLocaleString("he-IL");
export const nis2 = n => "₪" + (Math.round(n * 10) / 10).toLocaleString("he-IL", {minimumFractionDigits: 1, maximumFractionDigits: 1});

/* ---------- הזמנה נטו למלקט (וואטסאפ) ----------
   שורה ראשונה: שם · טלפון · מתי. אחר כך שורה לכל מוצר: "<כמות> <יחידה> <שם>".
   יחידה (auto): מגשים שלמים → חב · מנה לסועד → יח · לפי משקל / נפרס → קג (עיגול ל-0.1). orderUnit במוצר גובר. */
const DAYS = ["א'", "ב'", "ג'", "ד'", "ה'", "ו'", "ש'"];
export function whenText(dateStr, timeStr, today = new Date()) {
  let t = "";
  if (dateStr) {
    const [y, m, d] = String(dateStr).split("-").map(Number);
    const day = new Date(y, m - 1, d), t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const diff = Math.round((day - t0) / 86400000);
    t = diff === 0 ? "להיום" : diff === 1 ? "למחר" : `ליום ${DAYS[day.getDay()]} ${d}/${m}`;
  }
  if (timeStr) t += (t ? " " : "") + "ב-" + timeStr;
  return t;
}
const q1 = v => String(Math.round(v * 10) / 10);
export function lineOf(r) {
  const p = r.p, cut = r.c === 2;
  if (!r.units) return null;
  let u = p.orderUnit && p.orderUnit !== "auto" ? p.orderUnit : null;
  const tray = p.trays != null ? !!p.trays : p.kind === "frozen";
  if (!u) u = tray ? "tray" : (r.it.mode === "portion" || cut) ? "unit" : "kg";
  let q;
  if (u === "tray") q = `${tray ? r.trays : Math.ceil(r.units / Math.max(1, +p.perTray || 1))} חב`;
  else if (u === "unit") q = `${r.units} יח`;
  else q = `${q1(Math.max(r.kg, 0.1))} קג`;
  return `${q} ${p.name}${cut ? " (חתוך ל-2)" : ""}`;
}
export function orderText(customer, res, extras = [], today = new Date()) {
  const head = [customer && customer.name, customer && customer.phone, whenText(customer && customer.date, customer && customer.time, today)]
    .map(x => String(x || "").trim()).filter(Boolean).join(" ");
  const lines = res.map(lineOf).filter(Boolean);
  (extras || []).forEach(x => { const n = String(x.name || "").trim(); if (!n || !(+x.qty > 0)) return;
    const u = {kg: "קג", tray: "חב", unit: "יח"}[x.unit] || "יח"; lines.push(`${q1(+x.qty)} ${u} ${n}`); });
  if (customer && String(customer.note || "").trim()) lines.push(String(customer.note).trim());
  return [head, ...lines].filter(Boolean).join("\n");
}

/* ---------- הצעת מחיר מלאה (כמו "העתקת ההצעה" הישנה) ---------- */
export function quoteText(calc, S, res, storeName, customer) {
  const G = S.guests, N = calc.guestsTotal(), disc = calc.discF(), tables = calc.activeTables();
  let t = `הצעה לאירוע${storeName ? " – " + storeName : ""}\n`;
  if (customer && (customer.name || customer.phone)) t += `${[customer.name, customer.phone].filter(Boolean).join(" ")}\n`;
  t += `סועדים: ${N} (${G.men} גברים, ${G.women} נשים, ${G.kids} ילדים)${tables > 0 ? ` · ${tables} שולחנות × ${calc.seatsAt("all")} סועדים, פלטה באמצע השולחן` : ""}\n\n`;
  let kg = 0, sum = 0;
  res.forEach(r => { if (!r.units) return; const c = r.kg * r.p.price * disc; kg += r.kg; sum += c;
    let line = r.c === 2 ? `• ${r.p.name} חתוך ל-2: ${r.needed} חצאים (${r.units} יח')` : `• ${r.p.name}: ${r.needed} יח'`;
    if (tables > 0) line += r.slicedPlate ? ` (פרוס, כ-${grams(r.kg * 1000 / tables)} לפלטה)` : ` (${r.perPlate} לפלטה)`;
    if (calc.trayOnly(r.p)) line += ` – ${r.trays} מגשים${r.reserve > 0 ? ` (+${r.reserve} רזרבה)` : ""}`;
    t += line + ` – ${kgs(r.kg)} – ${nis0(c)}\n`; });
  t += `\nסה"כ בשר: ${kgs(kg)} (כ-${N ? grams(kg * 1000 / N) : "–"} לסועד)\nסה"כ לתשלום: ${nis0(sum)} כולל מע"מ`;
  if (S.discount > 0) t += ` (כולל ${S.discount}% הנחה)`;
  t += `\n\n* משקל המוצרים הטריים משוער – המחיר הסופי לפי שקילה.`;
  return t;
}

/* ---------- תקציר לחבר: חישוב מלא מתיאור קצר ---------- */
export function summarize(products, state) {
  const calc = makeCalc(products, state), sol = calc.solveBudget(), res = sol.res, tt = calc.totals(res);
  return {
    guests: tt.guests, target_kg: +tt.targetKg.toFixed(2), total_kg: +tt.kg.toFixed(2), per_guest_g: Math.round(tt.perGuestG),
    total_nis: Math.round(tt.sum), per_guest_nis: +tt.perGuestNis.toFixed(1), budget_msg: sol.msg || null, status: calc.status(res).text,
    lines: res.map(r => ({name: r.p.name, mode: r.it.mode, units: r.units, needed: r.needed, trays: calc.trayOnly(r.p) ? r.trays : null,
      reserve: r.reserve || 0, cut: r.c === 2, kg: +r.kg.toFixed(2), nis: Math.round(r.kg * r.p.price * calc.discF()), per_plate: tt.tables ? r.perPlate : null}))
  };
}
