/* שולחן עגול – מודול צוות והתראות (team).
   מסכים: #team (מרכז התראות) · #team:people · #team:emp-<id> · #team:rules · #team:rule-<id|new> ·
          #team:summary · #team:summary-<id> · #team:me · #team:kiosk (מכשיר משותף) · #team:alert-<id>
   הנתונים: טבלאות ופונקציות של 0060_team.sql (RLS לפי לקוח ותפקיד). הפוש: פונקציית הקצה push + sw_push.js.
   למודולים אחרים: window.TEAM.can('cost.raw'), TEAM.employeeId() (גם עובד שנכנס במכשיר המשותף). */
"use strict";
(function () {
  // =====================================================================================
  // לוגיקה טהורה (נבדקת ב-node: cloud/tests/team_test.mjs)
  // =====================================================================================
  const T = {};
  T.DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
  T.DAY_SHORT = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
  // מסכים לפי לשוניות התפריט (אפי 02/12). הבעלים מסמן לכל עובד: לשונית שלמה, או רק חלק מהפעולות שבה.
  // מפתחות הייצור = ההרשאות של 0135/0140 (private.prod_can בודק אותן ב-memberships.screens).
  T.SCREEN_GROUPS = [
    ["ראשי", { home: "מסך ראשי (מכשירים)", friend: "החבר" }],
    ["חנות", { sales: "מכירות", tags: "תגים", cooling: "קירור", scalevid: "סרטוני משקל", profit: "רווחיות", events: "מחשבון אירוע ומיקס גריל" }],
    ["מלאי", { receiving: "קבלת סחורה", "receiving.today": "הסחורה שהתקבלה היום", inventory: "ניתוח מלאי (כולל ספירה)", "inventory.count": "ספירת מלאי בלבד", "inventory.orders": "ספקים והזמנות", "stock.carton": "עמדת שקילת קרטונים" }],
    ["HACCP", { safety: "טפסי HACCP" }],
    // לפי סדר הכפתורים במסך הייצור (אפי 03/12): ניהול ייצור → טחונים (הוצאת בשר ותחנות) → עופות → רבעים.
    ["ייצור", { production: "מסך הייצור (כניסה בלבד)", "production.plan": "תכנון ייצור", recipes: "מתכונים",
      "production.thaw": "הוצאת בשר לייצור", "production.spices": "תחנת תבלינים", "production.grind": "עמדת טחינה/חיתוך",
      "production.mix": "עמדת עירבול", "production.pack": "עמדת עיצוב ואריזה", "production.run": "כל העמדות",
      "production.scan": "סריקה (פירוק ואריזת עופות)", "production.quarters": "פירוק רבעי עגל וטלה" }],
    ["אקסטרות", { products: "כרטיס מוצר", catalog: "קטלוג מכירה", team: "צוות והתראות" }],
  ];
  T.SCREENS = Object.assign({}, ...T.SCREEN_GROUPS.map(g => g[1]));
  T.PERMS = { "sales.view": "מכירות בכמויות", "sales.money": "מכירות בכסף", "cost.raw": "עלות חומר גלם",
    "cost.product": "עלות מוצר ורווחיות", "receiving.view": "צפייה בקבלת סחורה", "receiving.edit": "קבלת סחורה",
    "inventory.view": "צפייה במלאי", "inventory.edit": "תנועות וספירות מלאי", "inventory.order": "המלצות הזמנה",
    "recipes.view": "צפייה במתכונים", "recipes.edit": "בניית מתכונים", "production.plan": "תוכנית ייצור",
    "production.run": "עבודה בייצור", "safety.fill": "מילוי טפסים", "safety.sign": "חתימה על טפסים",
    "tags.edit": "החלפת תגים", "products.edit": "עריכת כרטיס מוצר", "alerts.manage": "ניהול כל ההתראות",
    "labels.approve": "אישור מדבקות ספקים", "team.workers": "ניהול עובדים (קוד, תמונה, משמרות)" };
  T.SECTIONS = { sales: "מכירות מול שבוע שעבר", profit: "רווחיות וירידות", exceptions: "חריגות",
    batches_open: "אצוות לא סגורות", receiving_open: "קבלת סחורה לא סגורה", alerts_open: "התראות פתוחות",
    low_stock: "מלאי נמוך", devices: "מכשירים וגיבוי", pending: "ממתין לאישור", tomorrow: "מחר – ייצור והזמנות" };
  T.MONEY_SECTIONS = ["profit"];
  // הרשאות לפי נושא (0180): ללא / רואה / מציע / קובע
  T.ACCESS = [["none", "ללא"], ["view", "רואה"], ["propose", "מציע"], ["set", "קובע"]];
  T.ACCESS_WORD = Object.fromEntries(T.ACCESS);
  T.ACCESS_NOTE = { view: "צפייה בלבד – אין כאן שינויים.", propose: "שינוי שתעשה כאן נשלח לבעלים לאישור, ונכנס רק אחרי שאישר." };
  // מה השתנה (רק נושאים שהרמה שלהם זזה)
  T.accessDiff = (before, want) => Object.fromEntries(Object.entries(want || {}).filter(([k, v]) => (before || {})[k] !== v));
  // אזהרות לפני שמירה: מידע של בעלים
  T.accessWarn = ch => {
    const w = [];
    if (["view", "propose", "set"].includes(ch.sales)) w.push("מכירות – מידע של הבעלים. לוודא שזה מכוון.");
    if (["view", "propose", "set"].includes(ch.profit)) w.push("רווחיות ועלויות – מידע של הבעלים. לוודא שזה מכוון.");
    if (["propose", "set"].includes(ch.team)) w.push("צוות – מי שקובע כאן מנהל עובדים (קוד, משמרות).");
    return w;
  };
  // ערך בכרטיס "מה ישתנה": אובייקט (למשל שדות מוצר) → "כשרות: חלק; אחסון: טרי"
  T.FIELD_HE = { kosher: "כשרות", storage: "אחסון", prep: "סוג מוצר", ingredients: "רכיבים", allergens: "אלרגנים",
    nutrition: "ערכים תזונתיים", origin: "ארץ מקור", manufacturer: "יצרן", description: "תיאור", notes: "הערות",
    name: "שם", price: "מחיר", qty: "כמות", kg: "ק״ג", status: "מצב", active: "פעיל", title: "כותרת" };
  T.changeValue = x => {
    if (x == null || x === "") return "—";
    if (typeof x === "boolean") return x ? "כן" : "לא";
    if (Array.isArray(x)) return x.map(T.changeValue).join(", ") || "—";
    if (typeof x === "object") return Object.entries(x).map(([k, v]) => `${T.FIELD_HE[k] || k}: ${T.changeValue(v)}`).join("; ") || "—";
    return String(x);
  };
  // הרשאת פעולה שנוספה לעובד פותחת את המסך שלה (0181) – זהה ל-private.team_perm_screens
  T.PERM_SCREEN = { "receiving.view": ["receiving", "view"], "receiving.edit": ["receiving", "set"],
    "inventory.view": ["inventory", "view"], "inventory.edit": ["inventory.count", "set"], "inventory.order": ["inventory.orders", "set"],
    "recipes.view": ["recipes", "view"], "recipes.edit": ["recipes", "set"], "production.plan": ["production.plan", "set"],
    "production.run": ["production", "set"], "safety.fill": ["safety", "set"], "safety.sign": ["safety", "set"],
    "tags.edit": ["tags", "set"], "products.edit": ["products", "set"] };   // מכירות ורווחיות – אף פעם לא מהרשאה
  const RANK = { none: 0, view: 1, propose: 2, set: 3 };
  // מה העובד יראה בפועל: [{k, level}] לפי סדר התפריט. o = {legacy, overrides, permsAdd, permsRemove, screensRemove}
  T.seesNow = o => {
    const lv = {};
    const put = (k, l) => { if (!(k in T.SCREENS)) return; if (!lv[k] || RANK[l] > RANK[lv[k]]) lv[k] = l; };
    const legacy = o.legacy || [];
    if (legacy.includes("*")) return Object.keys(T.SCREENS).map(k => ({ k, level: "set" }));
    legacy.forEach(k => put(k, ["sales", "profit"].includes(k) ? "view" : "set"));
    (o.permsAdd || []).filter(p => !(o.permsRemove || []).includes(p)).forEach(p => {
      const m = T.PERM_SCREEN[p];
      if (m && !(o.screensRemove || []).includes(m[0]) && !legacy.includes(m[0])) put(m[0], m[1]);
    });
    Object.entries(o.overrides || {}).forEach(([k, l]) => { if (!(k in T.SCREENS)) return; if (l === "none") delete lv[k]; else lv[k] = l; });
    return Object.keys(T.SCREENS).filter(k => lv[k]).map(k => ({ k, level: lv[k] }));
  };
  // פעולה מסומנת שהמסך שלה סגור → אזהרה בכרטיס
  T.permWarnings = (perms, sees) => {
    const open = new Set(sees.map(x => x.k));
    return (perms || []).filter(p => T.PERM_SCREEN[p] && !open.has(T.PERM_SCREEN[p][0]))
      .map(p => `סימנת "${T.PERMS[p] || p}", אבל המסך "${T.SCREENS[T.PERM_SCREEN[p][0]]}" סגור לעובד – הפעולה לא תעבוד עד שפותחים אותו.`);
  };
  // ---- טבלת ההרשאות (0182): צפייה · כתיבה · בלי אישור ----
  // שורה → רמה: בלי אישור = קובע, כתיבה = מציע (לאישור בעלים), צפייה = רואה
  T.rowLevel = r => (r.s ? "set" : r.w ? "propose" : r.v ? "view" : "none");
  T.levelRow = l => ({ v: ["view", "propose", "set"].includes(l), w: ["propose", "set"].includes(l), s: l === "set" });
  // תלות בין העמודות: בלי אישור ⇒ כתיבה ⇒ צפייה; ביטול צפייה מבטל הכול
  T.rowFix = (r, col) => {
    const o = { v: !!r.v, w: !!r.w, s: !!r.s };
    if (col === "s" && o.s) { o.w = o.v = true; }
    if (col === "w" && o.w) o.v = true;
    if (col === "w" && !o.w) o.s = false;
    if (col === "v" && !o.v) o.w = o.s = false;
    return o;
  };
  T.LEVEL_HE = { none: "—", view: "צפייה", propose: "כתיבה באישור", set: "כתיבה בלי אישור" };
  T.VIEW_ONLY = ["sales", "profit"];                       // אין מה לכתוב שם
  T.EXTRA = { "safety.sign": "חתימה על טפסי HACCP", "labels.approve": "אישור מדבקות ספקים",
    "alerts.manage": "ניהול כל ההתראות", "team.workers": "ניהול עובדים (קוד, תמונה, משמרות)" };
  T.GROUP_HE = { "בלי מסך": "מכונות", "בטיחות מזון": "HACCP" };     // כמו בתפריט התחתון
  // תבניות מוכנות – ממלאות את הטבלה, הבעלים מתקן ושומר
  T.TEMPLATES = {
    prod_worker: { t: "עובד ייצור", levels: { production: "set", "production.run": "set", safety: "set" }, extra: [] },
    warehouse: { t: "מחסנאי", levels: { receiving: "set", inventory: "set", "inventory.count": "set", "inventory.orders": "propose",
      tags: "set", safety: "set", products: "view", machine_support: "view" }, extra: [] },
    manager: { t: "מנהל", levels: { home: "view", friend: "set", tags: "set", events: "set", receiving: "set", inventory: "set",
      "inventory.count": "set", "inventory.orders": "set", safety: "set", production: "set", "production.plan": "set", recipes: "propose",
      "production.run": "set", products: "set", catalog: "set", team: "set", scale_formats: "propose", packer_formats: "propose",
      machine_support: "set", shaper_settings: "propose" }, extra: ["safety.sign", "labels.approve", "alerts.manage", "team.workers"] },
  };
  // "ככה X יראה": [[לשונית, [שם (רמה)…]]] – רק מסכים פתוחים, לפי סדר התפריט; ונושאי מכונות בנפרד
  T.previewRows = (topics, levels) => {
    const out = [];
    for (const t of topics) {
      const l = levels[t.key] || "none"; if (l === "none") continue;
      const g = T.GROUP_HE[t.group] || t.group;
      let row = out.find(x => x[0] === g); if (!row) out.push(row = [g, []]);
      row[1].push(t.title + (l === "view" ? " (צפייה)" : l === "propose" ? " (באישור)" : ""));
    }
    return out;
  };
  // הנושא של המסך הפתוח: #production:grind → production.grind; #p:16 → products
  T.routeTopic = (hash, acc) => {
    const [r, arg] = String(hash || "").replace(/^#/, "").split(":");
    if (!acc || !r) return null;
    if (r === "p") return "products";
    const sub = arg ? `${r}.${String(arg).split(/[-_]/)[0]}` : null;
    if (sub && sub in acc) return sub;
    return r in acc ? r : null;
  };
  T.LEVEL = { fail: { cls: "bad", word: "תקלה" }, warn: { cls: "wait", word: "לתשומת לב" }, info: { cls: "info", word: "לידיעה" } };
  T.STATUS = { open: "פתוח", acked: "בטיפול", closed: "טופל" };
  T.URGENCY = { now: "מיידי", today: "היום", summary: "בסיכום היום" };
  T.KINDS = [["*", "כל ההתראות"], ["profit_*", "רווחיות"], ["safety_deviation", "חריגה בטופס בטיחות"],
    ["safety_escalate", "הסלמה מבטיחות מזון"], ["safety_*", "בטיחות מזון"], ["receiving_label", "מדבקת ספק לאישור"],
    ["receiving_label_retake", "לצלם שוב מדבקה"], ["inventory_*", "מלאי"], ["order_due", "המלצת הזמנה"], ["production", "ייצור"]];
  T.LANGS = { he: "עברית", en: "English", ar: "العربية", ru: "Русский", th: "ไทย", si: "සිංහල" };

  // תזכורות (0094)
  T.REPEAT = { once: "פעם אחת", daily: "כל יום", weekly: "כל שבוע" };
  T.daysText = days => (days || []).map(d => T.DAY_SHORT[d]).join(" ");

  T.kindLabel = k => { if (k === "reminder") return "תזכורת"; const f = T.KINDS.find(x => x[0] === k); if (f) return f[1];
    const p = T.KINDS.find(x => x[0].endsWith("*") && x[0] !== "*" && String(k || "").startsWith(x[0].slice(0, -1)));
    return p ? p[1] : "התראה"; };

  // תבנית + תוספות − הסרות ('*' = הכול) – זהה ל-private.team_list
  T.effList = (base, add, rem) => {
    const all = [...(base || []), ...(add || [])];
    if (all.includes("*")) return ["*"];
    return [...new Set(all)].filter(x => !(rem || []).includes(x)).sort();
  };
  // מה לשמור בכרטיס כדי שהרשימה האפקטיבית תהיה wanted
  T.diffFromRole = (roleList, wanted) => {
    const r = roleList || [], w = wanted || [];
    if (r.includes("*")) return { add: [], remove: [] };
    return { add: w.filter(x => !r.includes(x)).sort(), remove: r.filter(x => !w.includes(x)).sort() };
  };

  T.toMin = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "")); return m ? +m[1] * 60 + +m[2] : null; };
  // במשמרת? (אותו כלל כמו private.team_on_shift; כולל משמרת שחוצה חצות). בלי משמרות = תמיד.
  T.onShiftAt = (shifts, dow, hhmm) => {
    if (!shifts || typeof shifts !== "object" || !Object.keys(shifts).length) return true;
    const t = T.toMin(hhmm);
    for (const [a, b] of shifts[dow] || []) {
      const A = T.toMin(a), B = T.toMin(b);
      if (A < B && t >= A && t < B) return true;
      if (A >= B && t >= A) return true;
    }
    for (const [a, b] of shifts[(dow + 6) % 7] || []) {
      const A = T.toMin(a), B = T.toMin(b);
      if (A >= B && t < B) return true;
    }
    return false;
  };
  T.shiftsText = shifts => {
    if (!shifts || !Object.keys(shifts).length) return "בלי משמרות (תמיד מקבל/ת)";
    const parts = [];
    for (let d = 0; d < 7; d++) for (const [a, b] of shifts[d] || []) parts.push(`${T.DAY_SHORT[d]} ${a}–${b}`);
    return parts.length ? parts.join(" · ") : "בלי משמרות (תמיד מקבל/ת)";
  };
  // שורות טופס (7 ימים, משמרת ראשונה) + משמרות נוספות שהיו → אובייקט משמרות (null = בלי משמרות)
  T.shiftsFromRows = (rows, prev) => {
    const out = {};
    rows.forEach((r, d) => {
      const extra = ((prev && prev[d]) || []).slice(1);
      const first = r && T.toMin(r.from) != null && T.toMin(r.to) != null && r.from !== r.to ? [[r.from, r.to]] : [];
      const all = [...first, ...extra];
      if (all.length) out[d] = all;
    });
    return Object.keys(out).length ? out : null;
  };
  // אותו כלל כמו team_employee_set_pin (0150): הקוד לא חובה, והעובד בוחר כל קוד של ספרות (אפי 02/12) – עד 8
  T.PIN_MAX = 8;
  T.pinProblem = pin => {
    const p = String(pin || "");
    if (!/^\d{1,8}$/.test(p)) return "קוד של ספרות בלבד (עד 8)";
    return null;
  };
  T.escText = (esc, roleTitle) => (esc || []).map(s => `אחרי ${s.after_min >= 60 && s.after_min % 60 === 0 ? `${s.after_min / 60} שע׳` : `${s.after_min} דק׳`} → ${(s.roles || []).map(roleTitle).join(", ")}`).join(" · ");
  T.ruleText = (r, roleTitle) => {
    const who = [...(r.target_roles || []).map(roleTitle), ...((r.target_employees || []).length ? [`${r.target_employees.length} עובדים`] : [])].join(", ");
    const lvl = r.min_level === "info" ? "" : r.min_level === "warn" ? " (מלתשומת לב ומעלה)" : " (תקלות בלבד)";
    return `${T.kindLabel(r.event_kind)}${lvl} → ${who} · ${T.URGENCY[r.urgency] || r.urgency}` +
      ((r.escalate || []).length ? ` · הסלמה: ${T.escText(r.escalate, roleTitle)}` : "");
  };
  T.b64uToBytes = s => {
    const b = String(s).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(s).length + 3) % 4);
    const bin = typeof atob === "function" ? atob(b) : Buffer.from(b, "base64").toString("binary");
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  // תמיכה בפוש במכשיר: אייפון דורש iOS 16.4+ ופתיחה מהאייקון במסך הבית
  T.pushSupport = env => {
    const ua = env.ua || "";
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && env.touch);
    if (ios) {
      const m = /OS (\d+)[_.](\d+)/.exec(ua);
      const v = m ? +m[1] + +m[2] / 100 : 0;
      if (m && v < 16.04) return { ok: false, reason: "ios_old" };
      if (!env.standalone) return { ok: false, reason: "ios_home" };
    }
    if (!env.sw || !env.push || !env.notif) return { ok: false, reason: "no_support" };
    return { ok: true, reason: "ok" };
  };
  T.PUSH_REASON = {
    ios_old: "באייפון התראות עובדות מ־iOS 16.4 ומעלה. צריך לעדכן את הטלפון.",
    ios_home: "באייפון: לפתוח את האתר בספארי ← כפתור השיתוף ← \"הוספה למסך הבית\", ואז להיכנס מהאייקון שנוסף וללחוץ כאן שוב.",
    no_support: "הדפדפן הזה לא תומך בהתראות. בטלפון אנדרואיד – כרום; באייפון – ספארי עם הוספה למסך הבית.",
  };
  T.idleLeft = (last, idleSec, now) => Math.max(0, Math.ceil((last + idleSec * 1000 - now) / 1000));
  // "מה ישתנה" – רשימת שינויים בין שני מצבים
  T.changes = (before, after, labels) => Object.keys(labels)
    .filter(k => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null))
    .map(k => ({ field: labels[k], from: before[k], to: after[k] }));

  // ---------- שפות במכשיר המשותף ----------
  T.I18N = {
    he: { who: "מי עובד/ת עכשיו?", pin: "הקוד שלך", enter: "כניסה", out: "יציאה", hello: "שלום", wrong: "קוד שגוי",
      left: "נשארו {n} ניסיונות", locked: "נעול ל־{n} דקות", nopin: "אין לך קוד עדיין – לפנות למנהל", my: "מה אפשר לעשות",
      alerts: "ההתראות שלי", auto: "יציאה אוטומטית בעוד {n} שניות", photo: "צילום תמונה שלי", ok: "קראתי", back: "חזרה",
      clear: "מחיקה", none: "אין עובדים במכשיר הזה עדיין",
      notice: "כל פעולה שלך במערכת נרשמת עם השם שלך והשעה – קבלת סחורה, ייצור, טפסים – כדי לדעת מי עשה מה ולשפר את העבודה. אפשר לבקש מהמנהל לראות מה נרשם עליך." },
    en: { who: "Who's working now?", pin: "Your code", enter: "Enter", out: "Sign out", hello: "Hello", wrong: "Wrong code",
      left: "{n} tries left", locked: "Locked for {n} min", nopin: "You don't have a code yet – ask the manager", my: "What you can do",
      alerts: "My alerts", auto: "Auto sign-out in {n} s", photo: "Take my photo", ok: "I've read this", back: "Back",
      clear: "Clear", none: "No workers on this device yet",
      notice: "Every action you take in the system is recorded with your name and the time – receiving, production, forms – so we know who did what and can improve the work. You can ask the manager to see what was recorded about you." },
    ar: { who: "مَن يعمل الآن؟", pin: "الرمز الخاص بك", enter: "دخول", out: "خروج", hello: "مرحبا", wrong: "رمز خاطئ",
      left: "تبقّى {n} محاولات", locked: "مقفل لمدة {n} دقائق", nopin: "ليس لديك رمز بعد – توجّه إلى المدير", my: "ما يمكنك فعله",
      alerts: "تنبيهاتي", auto: "خروج تلقائي بعد {n} ثانية", photo: "التقاط صورتي", ok: "قرأت", back: "رجوع",
      clear: "مسح", none: "لا يوجد عمال على هذا الجهاز بعد",
      notice: "كل عمل تقوم به في النظام يُسجَّل باسمك والوقت – استلام البضائع، الإنتاج، النماذج – لمعرفة من فعل ماذا وتحسين العمل. يمكنك أن تطلب من المدير رؤية ما سُجِّل عنك." },
    ru: { who: "Кто сейчас работает?", pin: "Ваш код", enter: "Войти", out: "Выйти", hello: "Здравствуйте", wrong: "Неверный код",
      left: "Осталось попыток: {n}", locked: "Заблокировано на {n} мин", nopin: "У вас ещё нет кода – обратитесь к менеджеру", my: "Что можно сделать",
      alerts: "Мои уведомления", auto: "Автовыход через {n} с", photo: "Сфотографировать меня", ok: "Прочитал(а)", back: "Назад",
      clear: "Стереть", none: "На этом устройстве ещё нет работников",
      notice: "Каждое ваше действие в системе записывается с вашим именем и временем – приёмка, производство, формы – чтобы знать, кто что сделал, и улучшать работу. Вы можете попросить менеджера показать, что записано о вас." },
    th: { who: "ใครกำลังทำงานอยู่?", pin: "รหัสของคุณ", enter: "เข้าสู่ระบบ", out: "ออกจากระบบ", hello: "สวัสดี", wrong: "รหัสไม่ถูกต้อง",
      left: "เหลืออีก {n} ครั้ง", locked: "ล็อก {n} นาที", nopin: "คุณยังไม่มีรหัส – ติดต่อผู้จัดการ", my: "สิ่งที่คุณทำได้",
      alerts: "การแจ้งเตือนของฉัน", auto: "ออกอัตโนมัติใน {n} วินาที", photo: "ถ่ายรูปของฉัน", ok: "อ่านแล้ว", back: "กลับ",
      clear: "ลบ", none: "ยังไม่มีพนักงานในเครื่องนี้",
      notice: "ทุกการทำงานของคุณในระบบจะถูกบันทึกพร้อมชื่อและเวลา – การรับสินค้า การผลิต แบบฟอร์ม – เพื่อให้รู้ว่าใครทำอะไรและปรับปรุงการทำงาน คุณสามารถขอให้ผู้จัดการแสดงสิ่งที่บันทึกเกี่ยวกับคุณได้" },
    si: { who: "දැන් වැඩ කරන්නේ කවුද?", pin: "ඔබගේ කේතය", enter: "ඇතුළු වන්න", out: "පිටවන්න", hello: "ආයුබෝවන්", wrong: "වැරදි කේතයක්",
      left: "තව උත්සාහ {n}ක් ඉතිරියි", locked: "මිනිත්තු {n}කට අගුළු දමා ඇත", nopin: "ඔබට තවම කේතයක් නැත – කළමනාකරු හමුවන්න", my: "ඔබට කළ හැකි දේ",
      alerts: "මගේ දැනුම්දීම්", auto: "තත්පර {n}කින් ස්වයංක්‍රීයව පිටවේ", photo: "මගේ ඡායාරූපය ගන්න", ok: "කියෙව්වා", back: "ආපසු",
      clear: "මකන්න", none: "මෙම උපාංගයේ තවම සේවකයින් නැත",
      notice: "පද්ධතියේ ඔබ කරන සෑම ක්‍රියාවක්ම ඔබගේ නම සහ වේලාව සමඟ සටහන් වේ – භාණ්ඩ ලැබීම, නිෂ්පාදනය, පෝරම – කවුද කුමක් කළේදැයි දැන ගැනීමට සහ වැඩ වැඩිදියුණු කිරීමට. ඔබ ගැන සටහන් වූ දේ බැලීමට කළමනාකරුගෙන් ඉල්ලිය හැක." },
  };
  T.t = (lang, key, vars) => {
    const s = (T.I18N[lang] && T.I18N[lang][key]) || T.I18N.he[key] || key;
    return s.replace(/\{(\w+)\}/g, (_, k) => (vars && vars[k] != null ? vars[k] : ""));
  };
  T.dirOf = lang => (lang === "he" || lang === "ar" ? "rtl" : "ltr");

  if (typeof module !== "undefined" && module.exports) { module.exports = T; return; }

  // =====================================================================================
  // מסכים (דפדפן)
  // =====================================================================================
  let ME = null, ROLES = [], EMPS = null;
  const K = { token: null, emp: null, idle: 90, last: 0, touched: 0, timer: null, staff: null, notice: null, device: "" };
  const EMP_COLS = "id,user_id,store_ids,name,role_key,screens_add,screens_remove,perms_add,perms_remove,language,photo,has_pin,shared_device,shifts,phone,email,active,left_at,tracking_ack_at";
  const say = t => (typeof toast === "function" ? toast(t) : alert(t));
  const tid = () => STORE.tenant_id;
  async function rpc(fn, args) {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  }
  const roleOf = k => ROLES.find(r => r.key === k);
  const roleTitle = k => (roleOf(k) || {}).title || k;
  const isOwner = () => ME && ME.base_role === "owner";
  const isMgr = () => ME && (ME.base_role === "owner" || ME.base_role === "manager");
  const can = p => !!ME && ((ME.perms || []).includes("*") || (ME.perms || []).includes(p));
  const initials = n => String(n || "?").trim().split(/\s+/).slice(0, 2).map(w => w[0]).join("");
  const avatar = (e, cls = "") => e.photo ? `<img class="tm-av ${cls}" src="${esc(e.photo)}" alt="">` : `<span class="tm-av ${cls}" aria-hidden="true">${esc(initials(e.name))}</span>`;
  const fail = e => say("הפעולה נכשלה: " + (e && e.message || e));

  async function loadMe(force) {
    if (ME && !force) return ME;
    ME = await rpc("team_me", { p_tenant: tid() });
    const { data } = await sb.from("team_roles").select("key,title,base_role,screens,perms,summary_sections,sort").eq("tenant_id", tid()).order("sort");
    ROLES = data || [];
    return ME;
  }

  function nav(on) {
    const items = [["alerts", "התראות"], isOwner() && ["approvals", "לאישור"], ["reminders", "תזכורות"], isMgr() && ["people", "צוות"], isMgr() && ["rules", "כללים"], ["summary", "סיכום יום"], ["me", "הטלפון שלי"]].filter(Boolean);
    return `<h2>צוות והתראות</h2><nav class="tm-nav" aria-label="צוות והתראות">${items.map(([k, t]) => `<a href="#team:${k}" class="${k === on ? "on" : ""}">${t}</a>`).join("")}</nav>`;
  }

  async function view(arg) {
    const v = $("#v");
    if (!ME) v.innerHTML = `<h2>צוות והתראות</h2><div class="empty">טוען…</div>`;
    try { await loadMe(); } catch (e) {
      v.innerHTML = `<h2>צוות והתראות</h2><p class="state bad">${esc(e.message)}</p><p class="mut">אם זה מופיע מיד אחרי עדכון – מודול הצוות עוד לא הותקן בענן (0060).</p>`;
      return;
    }
    if (!ME.ok) { v.innerHTML = `<h2>צוות והתראות</h2><p class="state bad">${esc(ME.error || "אין כרטיס עובד")}</p>`; return; }
    arg = arg || "alerts";
    if (ME.is_device) {
      document.body.classList.add("tm-kiosk-on");
      if (K.token && (arg === "alerts" || arg.startsWith("alert-"))) return alerts("open", true);
      if (arg === "me") return mePage(true);
      return kiosk();
    }
    document.body.classList.remove("tm-kiosk-on");
    if (arg.startsWith("alert-")) return alertOne(+arg.slice(6));
    if (arg.startsWith("emp-")) return empCard(arg.slice(4));
    if (arg.startsWith("rule-")) return ruleEdit(arg.slice(5));
    if (arg.startsWith("summary-")) return summaryOne(+arg.slice(8));
    if (arg === "reminder-new") return reminderNew();
    return ({ alerts: () => alerts(), approvals, reminders: () => reminders(), people, rules, summary, me: () => mePage(false), kiosk: () => kiosk() }[arg] || (() => alerts()))();
  }

  // ---------------------------------------------------------------- לאישור (בעלים): הצעות מהחבר ומעובדים ברמת "מציע"
  async function approvals() {
    if (!isOwner()) return alerts();
    const v = $("#v");
    v.innerHTML = nav("approvals") + `<div class="empty">טוען…</div>`;
    let rows;
    try { rows = await rpc("team_approvals", { p_tenant: tid() }); }
    catch (e) { v.innerHTML = nav("approvals") + `<p class="state bad">${esc(e.message)}</p><p class="mut">אם זה מופיע מיד אחרי עדכון – ההרשאות לפי נושא עוד לא הותקנו בענן (0180).</p>`; return; }
    const val = T.changeValue;
    v.innerHTML = nav("approvals") + `<p class="mut">שינויים שעובד הציע (או החבר הכין) ומחכים לאחד הבעלים. אישור מבצע את השינוי מיד; דחייה – לא משנה כלום.</p>
      <div class="tm-list" id="tmAp">${rows.length ? rows.map(a => `<article class="tm-al wait">
        <div class="tm-al-h"><span class="tm-lv">${esc(a.by || "החבר")}</span><span class="num mut">${when(a.created_at)}</span></div>
        <p class="tm-al-d">${esc(a.title)}</p>
        ${a.summary ? `<div class="tm-al-to">${esc(a.summary)}</div>` : ""}
        ${(a.changes || []).length ? `<div class="what"><ul>${a.changes.slice(0, 12).map(c => `<li><b>${esc(c.where || "")}${c.field ? " · " + esc(c.field) : ""}:</b> ${esc(val(c.from))} ← ${esc(val(c.to))}</li>`).join("")}</ul></div>` : ""}
        <div class="tm-al-b"><button type="button" class="btn amber" data-ok="${a.id}">אישור</button><button type="button" class="btn" data-no="${a.id}">דחייה</button></div>
      </article>`).join("") : `<div class="empty">אין שינויים שמחכים לאישור.</div>`}</div>`;
    $("#tmAp").onclick = async ev => {
      const b = ev.target.closest("button[data-ok],button[data-no]"); if (!b) return;
      const ok = !!b.dataset.ok, id = b.dataset.ok || b.dataset.no;
      b.disabled = true;
      try {
        const r = await rpc("friend_decide", { p_action: id, p_approve: ok, p_note: null });
        say(r && r.status === "applied" ? "אושר ובוצע" : r && r.status === "failed" ? "לא בוצע: " + (r.error || "") : ok ? "אושר" : "נדחה");
        approvals();
      } catch (e) { b.disabled = false; fail(e); }
    };
  }

  // ---------------------------------------------------------------- הרשאות לפי נושא בכרטיס העובד (בעלים)
  async function accessBlock(e, role, effS, effP) {
    const box = $("#tmAcc"); if (!box) return;
    let a;
    try { a = await rpc("team_access_of", { p_employee: e.id }); }
    catch (_) {                                   // 0180 עוד לא בענן – התצוגה הישנה (מסכים בלבד)
      box.innerHTML = `<fieldset class="tm-fs"><legend>מה רואה בתפריט (מעל התבנית של ${esc(role.title)})</legend>
        ${T.SCREEN_GROUPS.map(([g, items]) => `<div class="tm-sg"><b class="tm-sg-h">${esc(g)}</b><div class="tm-checks">${Object.entries(items).map(([k, n]) => `<label class="tm-chk"><input type="checkbox" data-scr="${k}" ${effS.includes("*") || effS.includes(k) ? "checked" : ""}> ${esc(n)}</label>`).join("")}</div></div>`).join("")}</fieldset>`;
      return null;
    }
    // טבלה אחת (אפי 03/12): כל מסך – צפייה · כתיבה · בלי אישור. נושאי מכונות בקבוצה נפרדת. פעולות מיוחדות – תיבות מתחת.
    if ($("#tmPerms")) $("#tmPerms").remove();             // "הרשאות פעולה" הישנות – נגזרות מהטבלה בשרת (0182)
    const groups = [];
    for (const t of a.topics) { const gn = T.GROUP_HE[t.group] || t.group; let g = groups.find(x => x[0] === gn); if (!g) groups.push(g = [gn, []]); g[1].push(t); }
    const extraNow = Object.keys(T.EXTRA).filter(p => effP.includes("*") || effP.includes(p));
    const cb = (k, c, on, dis) => `<td><input type="checkbox" data-c="${c}" ${on ? "checked" : ""} ${dis ? "disabled" : ""} aria-label="${esc(k)} – ${c === "v" ? "צפייה" : c === "w" ? "כתיבה" : "בלי אישור"}"></td>`;
    box.innerHTML = `<fieldset class="tm-fs tm-atf"><legend>מה ${esc(e.name)} רואה ומה מותר לו</legend>
      <p class="mut tm-note" style="margin:0 0 8px"><b>צפייה</b> – רואה את המסך והנתונים, בלי כפתורי שמירה. <b>כתיבה</b> – יכול לשנות; השינוי מגיע אליך ל"לאישור". <b>בלי אישור</b> – נשמר מיד. מסך בלי סימון – לא מופיע אצלו.</p>
      <div class="tm-tpl"><span class="mut">תבנית מוכנה:</span>${Object.entries(T.TEMPLATES).map(([k, x]) => `<button type="button" class="btn" data-tpl="${k}">${esc(x.t)}</button>`).join("")}</div>
      <table class="tm-at"><thead><tr><th scope="col">מסך</th><th scope="col">צפייה</th><th scope="col">כתיבה</th><th scope="col">בלי אישור</th></tr></thead>
      <tbody>${groups.map(([g, ts]) => `<tr class="tm-at-g"><th colspan="4" scope="rowgroup">${esc(g)}</th></tr>${ts.map(t => {
        const r = T.levelRow(a.levels[t.key]), vo = T.VIEW_ONLY.includes(t.key);
        return `<tr data-topic="${esc(t.key)}"><th scope="row">${esc(t.title)}</th>${cb(t.title, "v", r.v)}${cb(t.title, "w", r.w && !vo, vo)}${cb(t.title, "s", r.s && !vo, vo)}</tr>`;
      }).join("")}`).join("")}</tbody></table>
      <div class="tm-sg"><b class="tm-sg-h">פעולות מיוחדות</b><div class="tm-checks">${Object.entries(T.EXTRA).map(([k, n]) => `<label class="tm-chk"><input type="checkbox" data-extra="${k}" ${extraNow.includes(k) ? "checked" : ""}> ${esc(n)}</label>`).join("")}</div></div>
      <div class="tm-sees" id="tmSees" aria-live="polite"></div>
      <div class="tm-actions"><button class="btn amber" type="button" id="tmAccSave">שמירת הרשאות</button></div></fieldset>`;
    const rows = () => [...box.querySelectorAll("tr[data-topic]")];
    const readRow = tr => Object.fromEntries(["v", "w", "s"].map(c => [c, tr.querySelector(`[data-c=${c}]`).checked]));
    const writeRow = (tr, r) => ["v", "w", "s"].forEach(c => { const x = tr.querySelector(`[data-c=${c}]`); x.checked = !x.disabled && !!r[c]; });
    const want = () => Object.fromEntries(rows().map(tr => [tr.dataset.topic, T.rowLevel(readRow(tr))]));
    const extras = () => [...box.querySelectorAll("[data-extra]")].filter(x => x.checked).map(x => x.dataset.extra);
    const preview = () => {
      const pr = T.previewRows(a.topics, want());
      const name = ($("#tmF") && $("#tmF").name.value.trim()) || e.name;
      $("#tmSees").innerHTML = `<b>ככה ${esc(name)} יראה:</b> ${pr.length ? pr.map(([g, xs]) => `<span class="tm-sees-g"><b>${esc(g)}</b>: ${esc(xs.join(", "))}</span>`).join("") : "שום מסך – רק ההתראות שלו"}
        ${pr.some(([g]) => g === "אקסטרות") ? "" : `<br><span class="mut">בלי לשונית אקסטרות. ההתראות שלו מגיעות אליו בכל מקרה.</span>`}`;
    };
    box.querySelector(".tm-at").addEventListener("change", ev => {
      const x = ev.target.closest("[data-c]"); if (!x) return;
      const tr = x.closest("tr"); writeRow(tr, T.rowFix(readRow(tr), x.dataset.c)); preview();
    });
    box.querySelector(".tm-tpl").onclick = ev => {
      const b = ev.target.closest("[data-tpl]"); if (!b) return;
      const tp = T.TEMPLATES[b.dataset.tpl];
      rows().forEach(tr => writeRow(tr, T.levelRow(tp.levels[tr.dataset.topic] || "none")));
      box.querySelectorAll("[data-extra]").forEach(x => { x.checked = tp.extra.includes(x.dataset.extra); });
      preview(); say(`מולא לפי "${tp.t}" – אפשר לתקן, ואז לשמור`);
    };
    preview();
    $("#tmAccSave").onclick = () => {
      const w = want(), ex = extras();
      const ch = T.accessDiff(a.levels, w);
      const exAdd = ex.filter(p => !extraNow.includes(p)), exRem = extraNow.filter(p => !ex.includes(p));
      if (!Object.keys(ch).length && !exAdd.length && !exRem.length) return say("אין שינוי");
      const title = k => (a.topics.find(t => t.key === k) || {}).title || k;
      openSheet(`<h3>מה ישתנה – ${esc(e.name)}</h3><div class="what"><ul>${Object.entries(ch).map(([k, v]) => `<li><b>${esc(title(k))}:</b> ${T.LEVEL_HE[a.levels[k]] || "—"} ← ${T.LEVEL_HE[v]}</li>`).join("")}
          ${exAdd.map(p => `<li><b>${esc(T.EXTRA[p])}:</b> מותר</li>`).join("")}${exRem.map(p => `<li><b>${esc(T.EXTRA[p])}:</b> לא מותר</li>`).join("")}</ul></div>
        ${T.accessWarn(ch).map(x => `<p class="mob-note">${esc(x)}</p>`).join("")}
        <button class="btn amber mob-big" id="tmOk" type="button">אישור ושמירה</button><button class="btn mob-big" type="button" onclick="closeSheet()">ביטול</button>`);
      $("#tmOk").onclick = async () => {
        try {
          try { await rpc("team_access_save", { p_employee: e.id, p_levels: w, p_extra: ex }); }
          catch (x) { if (!/team_access_save|PGRST202|function/i.test(String(x.message || x))) throw x; await rpc("team_access_set", { p_employee: e.id, p_levels: ch }); }
          closeSheet(); say("ההרשאות נשמרו"); EMPS = null; empCard(e.id);
        } catch (x) { fail(x); }
      };
    };
    return a;
  }

  // ---------------------------------------------------------------- מצב "רואה" / "מציע" בכל המסכים
  // השרת חוסם בכל מקרה (0180). כאן רק הממשק: כפתורי שינוי נעלמים, ופס שמסביר.
  let ACC = null;
  async function loadAccess() {
    try { ACC = await rpc("team_my_access", { p_tenant: tid() }); } catch (_) { ACC = null; }
    applyAccessMode();
  }
  function applyAccessMode() {
    const ownerHere = isOwner() && !K.emp;
    const t = ownerHere ? null : T.routeTopic(location.hash, ACC);
    const lvl = t && t !== "team" && ACC ? ACC[t] : null;
    document.body.classList.toggle("tm-ro", lvl === "view");
    document.body.classList.toggle("tm-prop", lvl === "propose");
    let bar = $("#tmAccBar");
    if (lvl === "view" || lvl === "propose") {
      if (!bar) { bar = document.createElement("div"); bar.id = "tmAccBar"; bar.className = "tm-accbar"; bar.setAttribute("role", "status"); document.body.appendChild(bar); }
      bar.textContent = T.ACCESS_NOTE[lvl];
      bar.classList.toggle("prop", lvl === "propose");
    } else if (bar) bar.remove();
  }
  window.addEventListener("hashchange", applyAccessMode);

  // ---------------------------------------------------------------- מרכז התראות
  // 09/12 (אפי, "ערמת התראות"): סינון לפי חשיבות, קיבוץ לפי סוג עם "סגור הכול", "טופל" בנגיעה אחת / החלקה + "בטל",
  // בלי טעינה מחדש של כל הרשימה.
  let ALERT_ST = "open", ALERT_LV = "", ALERT_ROWS = [], ALERT_OPEN_G = new Set();
  const GROUP_NAME = { profit_drop: "רווחיות – מתחת לעלות / ירדה", profit_pos_cost: "עלויות שגויות בקופה",
    profit_pos_price: "מחיר שהורד בקופה", profit_pos_manual: "הנחה ידנית בקופה", safety_missed: "טופס לא מולא",
    production_not_cut: "סחורה שעוד לא נפרסה", production_noscan: "נארז בלי סריקה", production_expiry: "תוקף בייצור",
    production_tray_late: "מגש עם תוקף אחרי הפלסטון", receiving_label: "מדבקת ספק לאישור", receiving_link_ask: "לא נמצא חומר גלם בקבלה",
    receiving_links: "פריטי ספק שקושרו", team_msg: "הודעות", team_training: "הדרכות", store_back: "הקשר עם החנות חזר" };
  const groupName = k => GROUP_NAME[k] || T.kindLabel(k);
  async function alerts(st, kioskMode) {
    ALERT_ST = st || ALERT_ST;
    const v = $("#v");
    const head = kioskMode ? `<p><a class="link" href="#team:kiosk">← ${esc(T.t(K.emp.language, "back"))}</a></p><h2>${esc(T.t(K.emp.language, "alerts"))}</h2>` : nav("alerts");
    v.innerHTML = head + `<div class="seg tm-seg" role="tablist">${["open", "acked", "closed"].map(s => `<button type="button" data-s="${s}" class="${s === ALERT_ST ? "on" : ""}">${T.STATUS[s]}</button>`).join("")}</div>
      <div class="tm-lvf" id="tmLv"></div>
      <div class="tm-list" id="tmL"><div class="empty">טוען…</div></div>`;
    v.querySelectorAll(".tm-seg button").forEach(b => b.onclick = () => alerts(b.dataset.s, kioskMode));
    try { ALERT_ROWS = await rpc("team_alerts", { p_tenant: tid(), p_status: ALERT_ST, p_limit: 300 }) || []; }
    catch (e) { $("#tmL").innerHTML = `<p class="state bad">${esc(e.message)}</p>`; return; }
    drawAlerts(kioskMode);
  }
  function drawAlerts(kioskMode) {
    const L = $("#tmL"), F = $("#tmLv"); if (!L) return;
    const cnt = { fail: 0, warn: 0, info: 0 };
    ALERT_ROWS.forEach(a => { cnt[a.level] = (cnt[a.level] || 0) + 1; });
    if (ALERT_LV && !cnt[ALERT_LV]) ALERT_LV = "";
    F.innerHTML = ALERT_ROWS.length ? [["", "הכול", ALERT_ROWS.length], ["fail", "תקלה", cnt.fail], ["warn", "לתשומת לב", cnt.warn], ["info", "לידיעה", cnt.info]]
      .filter(x => x[0] === "" || x[2]).map(([lv, t, n]) => `<button type="button" class="tm-chip ${lv ? T.LEVEL[lv].cls : ""} ${lv === ALERT_LV ? "on" : ""}" data-lv="${lv}" aria-pressed="${lv === ALERT_LV}">${t} <b class="num">${n}</b></button>`).join("") : "";
    F.querySelectorAll("[data-lv]").forEach(b => b.onclick = () => { ALERT_LV = b.dataset.lv; drawAlerts(kioskMode); });
    const rows = ALERT_ROWS.filter(a => !ALERT_LV || a.level === ALERT_LV);
    if (!rows.length) {
      L.innerHTML = `<div class="empty">${ALERT_ST === "open" ? "אין התראות פתוחות." : ALERT_ST === "acked" ? "אין התראות בטיפול." : "אין התראות שטופלו."}</div>`;
    } else {
      // קבוצות לפי סוג, בסדר: תקלה → אזהרה → מידע, ובתוך כל רמה – החדשה למעלה
      const rank = { fail: 0, warn: 1, info: 2 }, groups = new Map();
      rows.forEach(a => { const g = groups.get(a.kind) || []; g.push(a); groups.set(a.kind, g); });
      const list = [...groups.entries()].sort((x, y) => (rank[x[1][0].level] ?? 3) - (rank[y[1][0].level] ?? 3)
        || String(y[1][0].created_at).localeCompare(String(x[1][0].created_at)));
      const canBulk = ALERT_ST !== "closed";
      L.innerHTML = list.map(([k, g]) => {
        if (g.length === 1) return alertCard(g[0]);
        const open = ALERT_OPEN_G.has(k), Lv = T.LEVEL[g[0].level] || T.LEVEL.info;
        return `<section class="tm-grp ${Lv.cls}" data-g="${esc(k)}">
          <div class="tm-grp-h"><button type="button" class="tm-grp-t" data-gt="${esc(k)}" aria-expanded="${open}">
            <span>${esc(groupName(k))}</span> <b class="num">${g.length}</b><i aria-hidden="true">${open ? "▴" : "▾"}</i></button>
            ${canBulk ? `<button type="button" class="btn" data-gall="${esc(k)}">סגור הכול</button>` : ""}</div>
          ${open ? `<div class="tm-list">${g.map(a => alertCard(a)).join("")}</div>` : `<p class="tm-grp-s">${esc(String(g[0].detail).split("\n")[0])}${g.length > 1 ? ` · ועוד ${g.length - 1}` : ""}</p>`}
        </section>`;
      }).join("");
      L.querySelectorAll("[data-gt]").forEach(b => b.onclick = () => {
        const k = b.dataset.gt; ALERT_OPEN_G.has(k) ? ALERT_OPEN_G.delete(k) : ALERT_OPEN_G.add(k); drawAlerts(kioskMode); });
      L.querySelectorAll("[data-gall]").forEach(b => b.onclick = () => closeGroup(b.dataset.gall, kioskMode));
    }
    bindAlertButtons(L, () => alerts(ALERT_ST, kioskMode), { quick: true, redraw: () => drawAlerts(kioskMode) });
    bindSwipe(L, kioskMode);
  }
  // סגירה מהירה: מוציאים מהרשימה מיד, "בטל" 5 שניות מחזיר
  function quickClose(ids, label, kioskMode) {
    const set = new Set(ids), gone = ALERT_ROWS.filter(a => set.has(a.id));
    if (!gone.length) return;
    ALERT_ROWS = ALERT_ROWS.filter(a => !set.has(a.id));
    drawAlerts(kioskMode);
    const note = gone.length > 1 ? "נסגר בקבוצה" : null;
    const done = Promise.allSettled(gone.map(a => rpc("team_alert_set", { p_alert: a.id, p_status: "closed", p_note: note })));
    done.then(r => {
      const bad = r.map((x, i) => x.status === "rejected" ? gone[i] : null).filter(Boolean);
      if (bad.length) { ALERT_ROWS = ALERT_ROWS.concat(bad); drawAlerts(kioskMode); fail(r.find(x => x.status === "rejected").reason); }
      bellTick();
    });
    undoBar(label, async () => {
      await done;
      await Promise.allSettled(gone.map(a => rpc("team_alert_set", { p_alert: a.id, p_status: ALERT_ST === "acked" ? "acked" : "open", p_note: null })));
      alerts(ALERT_ST, kioskMode);
    });
  }
  function closeGroup(k, kioskMode) {
    const g = ALERT_ROWS.filter(a => a.kind === k && (!ALERT_LV || a.level === ALERT_LV));
    const fails = g.filter(a => a.level === "fail").length;
    openSheet(`<h3>לסגור ${g.length} התראות "${esc(groupName(k))}"?</h3>
      ${fails ? `<p class="state bad">${fails} מהן תקלה – לוודא שטופלו.</p>` : ""}
      <button class="btn amber mob-big" id="tmGOk" type="button">סגור את כל ${g.length}</button><button class="btn mob-big" type="button" onclick="closeSheet()">ביטול</button>`);
    $("#tmGOk").onclick = () => { closeSheet(); quickClose(g.map(a => a.id), `נסגרו ${g.length} – ${groupName(k)}`, kioskMode); };
  }
  let undoTimer = null;
  function undoBar(text, onUndo) {
    let bar = $("#tmUndo");
    if (!bar) { bar = document.createElement("div"); bar.id = "tmUndo"; bar.className = "tm-undo"; bar.setAttribute("role", "status"); document.body.appendChild(bar); }
    bar.innerHTML = `<span>${esc(text)}</span><button type="button">בטל</button>`;
    bar.hidden = false;
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => { bar.hidden = true; }, 5000);
    bar.querySelector("button").onclick = () => { clearTimeout(undoTimer); bar.hidden = true; onUndo().catch(fail); };
  }
  // החלקה ימינה/שמאלה על כרטיס פתוח = טופל
  function bindSwipe(root, kioskMode) {
    if (ALERT_ST === "closed") return;
    root.querySelectorAll("article.tm-al[data-aid]").forEach(card => {
      let x0 = null, y0 = 0, dx = 0;
      card.addEventListener("touchstart", e => { const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; dx = 0; card.style.transition = "none"; }, { passive: true });
      card.addEventListener("touchmove", e => {
        if (x0 === null) return; const t = e.touches[0]; dx = t.clientX - x0;
        if (Math.abs(t.clientY - y0) > Math.abs(dx)) { x0 = null; card.style.transform = ""; return; }
        card.style.transform = `translateX(${dx}px)`; card.classList.toggle("tm-swipe", Math.abs(dx) > 90);
      }, { passive: true });
      card.addEventListener("touchend", () => {
        card.style.transition = ""; const id = +card.dataset.aid;
        if (x0 !== null && Math.abs(dx) > 90) { const a = ALERT_ROWS.find(r => r.id === id); quickClose([id], "טופל" + (a ? ` – ${groupName(a.kind)}` : ""), kioskMode); }
        else { card.style.transform = ""; card.classList.remove("tm-swipe"); }
        x0 = null;
      });
    });
  }
  // 0134e / 0134g: כפתור למסך שבו מטפלים. הכתובת מהשרת (a.go – למדבקה עצמה), אחרת לפי הסוג
  const GO_KIND = {receiving_link_ask: ["#receiving:link", "לתיקון"], receiving_label: ["#receiving:labels", "לאישור המדבקה"],
                   receiving_label_retake: [null, "לצילום"]};
  function alertCard(a, full) {
    const L = T.LEVEL[a.level] || T.LEVEL.info;
    const meta = [a.store_name, T.kindLabel(a.kind), a.urgency && T.URGENCY[a.urgency], a.group_count ? `+${a.group_count} דומות` : "", a.step ? `הסלמה שלב ${a.step}` : ""].filter(Boolean);
    const sent = (a.sent_to || []).length ? `נשלח אל: ${a.sent_to.join(", ")}` : (a.urgency === "summary" ? "יופיע בסיכום היום" : "עוד לא נשלח לאף אחד");
    const btn = (act, t, cls = "") => `<button type="button" class="btn ${cls}" data-act="${act}" data-id="${a.id}">${t}</button>`;
    let b = "";
    if (a.status === "open" && a.kind === "reminder") b = btn("done", "בוצע", "amber") + btn("remind", "הזכר לי שוב");
    else if (a.status === "open") b = btn("take", "אני מטפל/ת", "amber") + btn("close", "טופל") + btn("remind", "הזכר לי");
    else if (a.status === "acked") b = btn("close", "טופל", "amber") + btn("remind", "הזכר לי");
    else if (can("alerts.manage")) b = btn("reopen", "לפתוח מחדש");
    const go = a.status !== "closed" && GO_KIND[a.kind], href = go && (a.go || go[0]);   // קישור ישיר למסך שבו מטפלים
    if (href && /^#[\w:~-]+$/.test(href)) b = `<a class="btn amber" href="${esc(href)}">${go[1]}</a>` + b;
    return `<article class="tm-al ${L.cls}" data-aid="${a.id}">
      <div class="tm-al-h"><span class="tm-lv">${L.word}</span><a class="num mut" href="#team:alert-${a.id}">${when(a.created_at)}</a></div>
      <p class="tm-al-d">${esc(a.detail)}</p>
      <div class="tm-al-m">${meta.map(x => `<span>${esc(x)}</span>`).join("")}</div>
      <div class="tm-al-to">${esc(sent)}</div>
      ${a.handled_by ? `<div class="tm-al-by">${a.status === "closed" ? "טופל" : a.status === "acked" ? "בטיפול" : "טופל ונפתח מחדש"} · ${esc(a.handled_by)} · <span class="num">${when(a.handled_at)}</span>${a.note ? ` – ${esc(a.note)}` : ""}</div>` : ""}
      ${full && a.rule_name ? `<div class="tm-al-to">הכלל: ${esc(a.rule_name)}</div>` : ""}
      <div class="tm-al-b">${b}</div></article>`;
  }
  function bindAlertButtons(root, reload, opt = {}) {
    root.onclick = async ev => {
      const b = ev.target.closest("button[data-act]"); if (!b) return;
      const id = +b.dataset.id, act = b.dataset.act;
      // ברשימה: בלי טעינה מחדש – מוציאים/מעדכנים רק את הכרטיס
      const dropRow = () => { ALERT_ROWS = ALERT_ROWS.filter(r => r.id !== id); opt.redraw(); };
      try {
        if (opt.quick && (act === "close" || act === "done")) {
          const a = ALERT_ROWS.find(r => r.id === id);
          quickClose([id], (act === "done" ? "בוצע" : "טופל") + (a ? ` – ${groupName(a.kind)}` : ""));
        }
        else if (act === "take") { await rpc("team_alert_set", { p_alert: id, p_status: "acked", p_note: null }); say("סומן: בטיפול שלך"); opt.quick ? dropRow() : reload(); }
        else if (act === "reopen") { await rpc("team_alert_set", { p_alert: id, p_status: "open", p_note: null }); say("נפתח מחדש"); opt.quick ? dropRow() : reload(); }
        else if (act === "done") { await rpc("team_alert_set", { p_alert: id, p_status: "closed", p_note: null }); say("סומן: בוצע"); bellTick(); reload(); }
        else if (act === "close") {
          openSheet(`<h3>סימון "טופל"</h3><label class="tm-f">מה נעשה? (לא חובה)<textarea id="tmNote" rows="3" maxlength="500"></textarea></label>
            <button class="btn amber mob-big" id="tmOk" type="button">טופל</button><button class="btn mob-big" type="button" onclick="closeSheet()">ביטול</button>`);
          $("#tmOk").onclick = async () => {
            try { await rpc("team_alert_set", { p_alert: id, p_status: "closed", p_note: $("#tmNote").value }); closeSheet(); say("סומן: טופל"); reload(); } catch (e) { fail(e); }
          };
        } else if (act === "remind") {
          openSheet(`<h3>להזכיר לי בעוד</h3><div class="seg">${[[15, "רבע שעה"], [60, "שעה"], [180, "3 שעות"], [720, "12 שעות"]].map(([m, t]) => `<button type="button" data-m="${m}">${t}</button>`).join("")}</div>
            <button class="btn mob-big" type="button" onclick="closeSheet()">ביטול</button>`);
          $$("#sheetIn [data-m]").forEach(x => x.onclick = async () => {
            try { await rpc("team_alert_remind", { p_alert: id, p_minutes: +x.dataset.m }); closeSheet(); say("אזכיר לך"); } catch (e) { fail(e); }
          });
        }
      } catch (e) { fail(e); }
    };
  }
  async function alertOne(id) {
    const v = $("#v");
    v.innerHTML = nav("alerts") + `<div class="empty">טוען…</div>`;
    const rows = await rpc("team_alerts", { p_tenant: tid(), p_status: null, p_limit: 500 });
    const a = rows.find(x => x.id === id);
    if (!a) { v.innerHTML = nav("alerts") + `<p class="mut">ההתראה לא נמצאה (או שאין לך הרשאה לראות אותה).</p>`; return; }
    let timeline = "";
    if (isMgr()) {
      const { data: ds } = await sb.from("alert_deliveries").select("employee_id,reason,step,state,due_at,sent_at,error").eq("alert_id", id).order("id");
      const names = await empNames();
      const RS = { route: "נשלח", escalate: "הסלמה", remind: "תזכורת" };
      const ST = { queued: "ממתין לשליחה", sending: "בשליחה", sent: "נשלח", partial: "נשלח לחלק מהמכשירים", no_sub: "אין התראות בטלפון", failed: "נכשל", skipped: "בוטל – טופל לפני" };
      timeline = (ds || []).length ? `<h3>מה נשלח</h3><div class="tm-list">${ds.map(d => `<div class="row"><span>${esc(names[d.employee_id] || "עובד")} · ${RS[d.reason] || d.reason}${d.step ? ` ${d.step}` : ""}<br><span class="mut" style="font-size:13px">${ST[d.state] || d.state}${d.error ? ` – ${esc(d.error)}` : ""}</span></span><b class="num">${when(d.sent_at || d.due_at)}</b></div>`).join("")}</div>` : "";
    }
    v.innerHTML = nav("alerts") + `<p><a class="link" href="#team:alerts">← כל ההתראות</a></p><div class="tm-list" id="tmL">${alertCard(a, true)}</div>${timeline}`;
    bindAlertButtons($("#tmL"), () => alertOne(id));
  }
  async function empNames() {
    if (!EMPS) { const { data } = await sb.from("employees").select(EMP_COLS).eq("tenant_id", tid()).order("name"); EMPS = data || []; }
    return Object.fromEntries(EMPS.map(e => [e.id, e.name]));
  }

  // ---------------------------------------------------------------- תזכורות (0094)
  let REM_SCOPE = "active";
  async function reminders(scope) {
    REM_SCOPE = scope || REM_SCOPE;
    const v = $("#v");
    v.innerHTML = nav("reminders") + `<div class="tm-actions"><a class="btn amber" href="#team:reminder-new">תזכורת חדשה</a></div>
      <div class="seg tm-seg" role="tablist">${[["active", "פעילות"], ["all", "כולל שנשלחו ובוטלו"]].map(([s, t]) => `<button type="button" data-s="${s}" class="${s === REM_SCOPE ? "on" : ""}">${t}</button>`).join("")}</div>
      <p class="tm-note mut">כאן מופיעות התזכורות שקבעת ושמיועדות לך. אפשר גם לבקש מהחבר: "תזכיר לי ביום ראשון ב-9 לבדוק…".</p>
      <div class="tm-list" id="tmL"><div class="empty">טוען…</div></div>`;
    v.querySelectorAll(".tm-seg button").forEach(b => b.onclick = () => reminders(b.dataset.s));
    let rows;
    try { rows = await rpc("reminders_list", { p_tenant: tid(), p_scope: REM_SCOPE, p_limit: 200 }); }
    catch (e) { $("#tmL").innerHTML = `<p class="state bad">${esc(e.message)}</p><p class="mut">אם זה מופיע מיד אחרי עדכון – התזכורות עוד לא הותקנו בענן (0094).</p>`; return; }
    const ST = { active: "פעילה", sent: "נשלחה", cancelled: "בוטלה" };
    $("#tmL").innerHTML = rows.length ? rows.map(r => `<article class="tm-al ${r.status === "active" ? "wait" : "info"}">
        <div class="tm-al-h"><span class="tm-lv">${esc(ST[r.status] || r.status)}</span><span class="num mut">${r.next_local ? esc(r.next_local.slice(8, 10) + "." + r.next_local.slice(5, 7) + " " + r.next_local.slice(11)) : r.last_sent_at ? "נשלחה " + when(r.last_sent_at) : ""}</span></div>
        <p class="tm-al-d">${esc(r.text)}</p>
        <div class="tm-al-m">${[r.when_he || T.REPEAT[r.repeat] || r.repeat, `ל${r.to_name || "—"}`, r.mine_created ? "" : `מ${r.by_name}`, r.source === "friend" ? "דרך החבר" : "", r.sent_count ? `נשלחה ${r.sent_count} פעמים` : ""].filter(Boolean).map(x => `<span>${esc(x)}</span>`).join("")}</div>
        ${r.status === "active" && (r.mine_created || isOwner() || (r.for_me && r.target_employee)) ? `<div class="tm-al-b"><button type="button" class="btn" data-cancel="${esc(r.id)}">ביטול</button></div>` : ""}
      </article>`).join("")
      : `<div class="empty">${REM_SCOPE === "active" ? "אין תזכורות פעילות." : "אין תזכורות."}</div>`;
    $("#tmL").onclick = async ev => {
      const b = ev.target.closest("[data-cancel]"); if (!b) return;
      if (!confirm("לבטל את התזכורת?")) return;
      try { await rpc("reminder_cancel", { p_id: b.dataset.cancel }); say("התזכורת בוטלה"); reminders(); } catch (e) { fail(e); }
    };
  }
  const localDate = (plus = 0) => new Date(Date.now() + plus * 864e5).toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
  async function reminderNew() {
    const v = $("#v");
    let who = `<option value="me">אני</option>`;
    if (isMgr()) {
      try { await empNames(); } catch (_) { /* בלי רשימה – רק לעצמי */ }
      const people = (EMPS || []).filter(e => e.active && e.role_key !== "device" && e.id !== ME.employee_id);
      const roles = ROLES.filter(r => r.key !== "device");
      who += people.length ? `<optgroup label="עובד">${people.map(e => `<option value="${esc(e.id)}">${esc(e.name)}</option>`).join("")}</optgroup>` : "";
      who += `<optgroup label="כל מי שבתפקיד">${roles.map(r => `<option value="${esc(r.key)}">${esc(r.title)} – כולם</option>`).join("")}</optgroup>`;
    }
    v.innerHTML = nav("reminders") + `<p><a class="link" href="#team:reminders">← התזכורות</a></p><h3>תזכורת חדשה</h3>
      <form class="tm-form" id="tmRm" autocomplete="off">
        <label class="tm-f">מה להזכיר<textarea name="text" rows="2" maxlength="300" required placeholder="למשל: לבדוק את הטמפרטורה במקרר 2"></textarea></label>
        <label class="tm-f">למי<select name="to">${who}</select></label>
        <div class="tm-lbl">חזרה</div>
        <div class="seg" data-g="rep">${Object.entries(T.REPEAT).map(([k, t]) => `<button type="button" data-v="${k}" class="${k === "once" ? "on" : ""}">${t}</button>`).join("")}</div>
        <label class="tm-f" id="tmRmD">תאריך<input type="date" name="date" value="${localDate(1)}" min="${localDate(0)}"></label>
        <fieldset class="tm-fs" id="tmRmW" hidden><legend>באילו ימים</legend><div class="tm-checks">${T.DAYS.map((d, i) => `<label class="tm-chk"><input type="checkbox" data-day="${i}">יום ${d}</label>`).join("")}</div></fieldset>
        <label class="tm-f">שעה<input type="time" name="time" value="09:00" required></label>
        <p class="tm-note mut" id="tmRmN">${isMgr() ? "" : "עובד קובע תזכורות לעצמו. תזכורת לאחרים – בעלים או מנהל."}</p>
        <button class="btn amber mob-big" type="submit">שמירה</button>
      </form>`;
    const f = $("#tmRm");
    let rep = "once";
    f.querySelectorAll(".seg[data-g=rep] button").forEach(b => b.onclick = () => {
      rep = b.dataset.v;
      f.querySelectorAll(".seg[data-g=rep] button").forEach(x => x.classList.toggle("on", x === b));
      $("#tmRmD").hidden = rep !== "once";
      $("#tmRmW").hidden = rep !== "weekly";
    });
    f.onsubmit = async ev => {
      ev.preventDefault();
      const days = [...f.querySelectorAll("[data-day]")].filter(x => x.checked).map(x => +x.dataset.day);
      if (rep === "weekly" && !days.length) return say("צריך לבחור לפחות יום אחד");
      try {
        const r = await rpc("reminder_create", { p_tenant: tid(), p_text: f.text.value, p_to: f.to.value,
          p_date: rep === "once" ? f.date.value : null, p_time: f.time.value, p_repeat: rep, p_days: rep === "weekly" ? days : null,
          p_store: (typeof STORE !== "undefined" && STORE && STORE.id) || null, p_check_only: false });
        say(`נשמר: ${r.to_name} · ${r.when_he}`);
        location.hash = "#team:reminders";
      } catch (e) { fail(e); }
    };
  }

  // פעמון: כל דקה (כשהמסך גלוי) – מריץ תזכורות שהגיע זמנן (גיבוי ל-pg_cron) ומראה כמה פתוחות לי
  let BELL_SEEN = null, bellTimer = null;
  async function bellTick() {
    if (typeof STORE === "undefined" || !STORE || (ME && ME.is_device && !K.emp)) return;
    let r; try { r = await rpc("reminders_tick", { p_tenant: tid() }); } catch (_) { return; }   // 0094 עוד לא בענן – שקט
    let b = $("#tmBell");
    if (!b) {
      const out = $("#out"); if (!out) return;
      out.insertAdjacentHTML("beforebegin", `<a id="tmBell" class="tm-bell" href="#team:alerts" aria-label="תזכורות"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15L6 17zM10 21h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg><b class="num"></b></a>`);
      b = $("#tmBell");
    }
    const n = +r.open || 0;
    b.classList.toggle("on", n > 0);
    b.querySelector("b").textContent = n ? String(n) : "";
    b.setAttribute("aria-label", n ? `${n} תזכורות פתוחות` : "אין תזכורות פתוחות");
    const latest = (r.latest || [])[0];
    if (latest && BELL_SEEN !== null && latest.id > BELL_SEEN) say(latest.detail);
    BELL_SEEN = Math.max(BELL_SEEN || 0, latest ? latest.id : 0);
  }
  function startBell() {
    if (bellTimer) return;
    bellTick();
    bellTimer = setInterval(() => { if (!document.hidden) bellTick(); }, 60000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) bellTick(); });
  }

  // ---------------------------------------------------------------- צוות
  async function people() {
    if (!isMgr()) return alerts();
    const v = $("#v");
    v.innerHTML = nav("people") + `<div class="empty">טוען…</div>`;
    const [{ data: emps, error }, inv] = await Promise.all([
      sb.from("employees").select(EMP_COLS).eq("tenant_id", tid()).order("name"),
      isOwner() ? sb.from("team_invites").select("id,email,employee_id,sent_at,created_at").eq("tenant_id", tid()).is("accepted_at", null).is("cancelled_at", null) : Promise.resolve({ data: [] }),
    ]);
    if (error) { v.innerHTML = nav("people") + `<p class="state bad">${esc(error.message)}</p>`; return; }
    EMPS = emps || [];
    const pending = new Map((inv.data || []).map(i => [i.employee_id, i]));
    const active = EMPS.filter(e => e.active && e.role_key !== "device");
    const devices = EMPS.filter(e => e.role_key === "device" && (e.active || pending.has(e.id)));
    const waiting = EMPS.filter(e => !e.active && pending.has(e.id) && e.role_key !== "device");
    const left = EMPS.filter(e => !e.active && !pending.has(e.id) && e.role_key !== "device");
    const card = e => {
      const chips = [roleTitle(e.role_key), pending.has(e.id) ? "ממתין להזמנה" : "", e.shared_device ? "במכשיר המשותף" : "",
        e.shared_device || !e.user_id ? (e.has_pin ? "יש קוד" : "אין קוד") : "", e.shifts ? "משמרות" : "", e.language !== "he" ? T.LANGS[e.language] || e.language : ""].filter(Boolean);
      return `<a class="tm-p ${e.active ? "" : "off"}" href="#team:emp-${e.id}">${avatar(e)}<span class="tm-p-t"><b>${esc(e.name)}</b><span>${chips.map(c => `<i class="tm-chip">${esc(c)}</i>`).join("")}</span></span></a>`;
    };
    v.innerHTML = nav("people") + `
      <div class="tm-actions">
        ${isOwner() ? `<button class="btn amber" type="button" id="tmInv">הזמנה במייל</button>` : ""}
        <button class="btn" type="button" id="tmKw">עובד במכשיר משותף</button>
        ${isOwner() ? `<button class="btn" type="button" id="tmDev">מכשיר משותף חדש</button>` : ""}
      </div>
      <h3>בצוות (${active.length})</h3><div class="tm-people">${active.map(card).join("") || `<div class="empty">אין עדיין</div>`}</div>
      ${waiting.length ? `<h3>הוזמנו ועוד לא נכנסו (${waiting.length})</h3><div class="tm-people">${waiting.map(e => card(e) + (isOwner() ? `<button class="link tm-cancel" type="button" data-inv="${pending.get(e.id).id}">ביטול ההזמנה ל־${esc(pending.get(e.id).email)}</button>` : "")).join("")}</div>` : ""}
      ${devices.length ? `<h3>מכשירים משותפים</h3><div class="tm-people">${devices.map(card).join("")}</div>` : ""}
      ${left.length ? `<details class="tm-left"><summary>עזבו (${left.length})</summary><div class="tm-people">${left.map(card).join("")}</div></details>` : ""}
      <p class="mut tm-note">עלות חומר גלם רואים: בעלים, מנהל ייצור ומנהל מחסן. עלות מוצר ורווחיות: בעלים בלבד. אפשר לפתוח או לסגור לעובד מסוים בכרטיס שלו.</p>`;
    if ($("#tmInv")) $("#tmInv").onclick = () => inviteSheet(false);
    if ($("#tmDev")) $("#tmDev").onclick = () => inviteSheet(true);
    $("#tmKw").onclick = kioskWorkerSheet;
    v.querySelectorAll("[data-inv]").forEach(b => b.onclick = async () => {
      const { error: e } = await sb.from("team_invites").update({ cancelled_at: new Date().toISOString() }).eq("id", b.dataset.inv);
      if (e) return fail(e);
      say("ההזמנה בוטלה"); people();
    });
  }
  function roleOptions(sel, forWorkersOnly, includeDevice) {
    return ROLES.filter(r => (includeDevice ? r.key === "device" : r.key !== "device") && (!forWorkersOnly || r.base_role === "worker"))
      .map(r => `<option value="${esc(r.key)}" ${r.key === sel ? "selected" : ""}>${esc(r.title)}</option>`).join("");
  }
  function inviteSheet(device) {
    openSheet(`<h3>${device ? "מכשיר משותף חדש" : "הזמנה לצוות"}</h3>
      ${device ? `<p class="mut">מכשיר משותף (טאבלט/טלפון בייצור) נכנס פעם אחת עם מייל ייעודי – למשל כתובת נוספת שלך. אחר כך העובדים בוחרים את עצמם בתמונה ומקישים קוד.</p>` : ""}
      <label class="tm-f">מייל<input id="tmEm" type="email" dir="ltr" autocomplete="off" required></label>
      <label class="tm-f">${device ? "שם המכשיר (למשל \"טאבלט חדר טחינה\")" : "שם"}<input id="tmNm" maxlength="60"></label>
      ${device ? `<input type="hidden" id="tmRole" value="device">` : `<label class="tm-f">תפקיד<select id="tmRole">${roleOptions("store_worker", false, false)}</select></label>`}
      <p class="tag-err" id="tmErr"></p>
      <button class="btn amber mob-big" id="tmGo" type="button">${device ? "הוספה" : "שליחת הזמנה"}</button>
      <button class="btn mob-big" type="button" onclick="closeSheet()">ביטול</button>`);
    $("#tmGo").onclick = async () => {
      $("#tmErr").textContent = "";
      try {
        const r = await rpc("team_invite", { p_tenant: tid(), p_email: $("#tmEm").value, p_name: $("#tmNm").value, p_role_key: $("#tmRole").value, p_store_ids: null });
        if (r.status === "invited") {
          const { data, error } = await sb.functions.invoke("team-invite", { body: { invite_id: r.invite_id, redirect_to: location.origin + location.pathname } });
          if (error || !data || !data.ok) say("ההזמנה נשמרה, אבל המייל לא נשלח" + (data && data.error ? `: ${data.error}` : " – שליחת המיילים עוד לא הופעלה בענן"));
          else say("נשלח מייל הזמנה. כשהמשתמש יגדיר סיסמה – הוא בצוות");
        } else say("נוסף לצוות (המשתמש כבר רשום)");
        closeSheet(); EMPS = null; people();
      } catch (e) { $("#tmErr").textContent = e.message; }
    };
  }
  function kioskWorkerSheet() {
    openSheet(`<h3>עובד במכשיר משותף</h3><p class="mut">עובד בלי טלפון משלו: בוחר את עצמו בתמונה ומקיש קוד אישי במכשיר המשותף.</p>
      <label class="tm-f">שם<input id="tmNm" maxlength="60"></label>
      <label class="tm-f">תפקיד<select id="tmRole">${roleOptions("prod_worker", true, false)}</select></label>
      <label class="tm-f">שפה<select id="tmLang">${Object.entries(T.LANGS).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>
      <p class="tag-err" id="tmErr"></p>
      <button class="btn amber mob-big" id="tmGo" type="button">הוספה</button><button class="btn mob-big" type="button" onclick="closeSheet()">ביטול</button>`);
    $("#tmGo").onclick = async () => {
      const name = $("#tmNm").value.trim();
      if (!name) { $("#tmErr").textContent = "חסר שם"; return; }
      const { data, error } = await sb.from("employees").insert({ tenant_id: tid(), name, role_key: $("#tmRole").value, language: $("#tmLang").value, shared_device: true }).select("id").single();
      if (error) { $("#tmErr").textContent = error.message; return; }
      closeSheet(); EMPS = null; say("נוסף. עכשיו לקבוע לו קוד"); location.hash = "#team:emp-" + data.id;
    };
  }

  /* קישור הצטרפות אישי – לשלוח לעובד בוואטסאפ (בלי מייל). חד-פעמי, 7 ימים. קישור חדש מבטל את הקודם. */
  async function joinLinkSheet(e) {
    let r;
    try { r = await rpc("team_join_link", { p_employee: e.id }); } catch (err) { return fail(err); }
    const url = `${location.origin}${location.pathname}#join:${r.token}`;
    const text = `שלום ${r.name}, זה הקישור שלך להצטרפות למערכת של ${r.tenant}:\n${url}\n\nבפתיחה: מקלידים מספר טלפון ובוחרים סיסמה. אחר כך נכנסים עם הטלפון והסיסמה. הקישור בתוקף 7 ימים.`;
    const d = String(r.phone || e.phone || "").replace(/\D/g, "");
    const intl = /^0[5-9]\d{7,8}$/.test(d) ? "972" + d.slice(1) : /^972\d{8,9}$/.test(d) ? d : "";
    const wa = `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
    openSheet(`<h3>קישור הצטרפות – ${esc(r.name)}</h3>
      <p class="mut">שלח לעובד. הקישור אישי, לשימוש פעם אחת, בתוקף 7 ימים. יצירת קישור חדש מבטלת את הקודם.</p>
      <textarea id="tmJt" rows="6" readonly style="width:100%;font:inherit;font-size:15px;padding:10px;border:1px solid var(--rule);border-radius:var(--r);background:var(--card)">${esc(text)}</textarea>
      <a class="btn amber mob-big" href="${esc(wa)}" target="_blank" rel="noopener" style="text-decoration:none;display:grid;place-items:center">שליחה בוואטסאפ${intl ? "" : " (בחירת איש קשר)"}</a>
      <button class="btn mob-big" type="button" id="tmJc">העתקה</button>
      <button class="btn mob-big" type="button" onclick="closeSheet()">סגירה</button>`);
    $("#tmJc").onclick = async () => {
      try { await navigator.clipboard.writeText(text); say("הועתק – אפשר להדביק בכל הודעה"); }
      catch { const t = $("#tmJt"); t.focus(); t.select(); say("סמן והעתק ידנית"); }
    };
  }

  /* קישור לאיפוס סיסמה – לעובד שכבר נרשם (בעיקר מי שנרשם עם טלפון ואין לו מייל). חד-פעמי, 24 שעות.
     קישור חדש מבטל את הקודם. אחרי האיפוס כל החיבורים הקודמים של העובד מתנתקים (0097). */
  async function resetLinkSheet(e) {
    let r;
    try { r = await rpc("team_reset_link", { p_employee: e.id }); } catch (err) { return fail(err); }
    const url = `${location.origin}${location.pathname}#reset:${r.token}`;
    const text = `שלום ${r.name}, זה הקישור לבחירת סיסמה חדשה במערכת של ${r.tenant}:\n${url}\n\nפותחים, בוחרים סיסמה חדשה ונכנסים. הקישור לפעם אחת ובתוקף 24 שעות.`;
    const d = String(r.phone || e.phone || "").replace(/\D/g, "");
    const intl = /^0[5-9]\d{7,8}$/.test(d) ? "972" + d.slice(1) : /^972\d{8,9}$/.test(d) ? d : "";
    const wa = `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
    openSheet(`<h3>קישור לאיפוס סיסמה – ${esc(r.name)}</h3>
      <p class="mut">שלח לעובד בלבד. מי שמחזיק בקישור יכול לבחור סיסמה לחשבון הזה. לפעם אחת, בתוקף 24 שעות. קישור חדש מבטל את הקודם.
        אחרי האיפוס העובד מתנתק בכל המכשירים ונכנס מחדש עם הסיסמה החדשה.</p>
      <textarea id="tmRt" rows="6" readonly style="width:100%;font:inherit;font-size:15px;padding:10px;border:1px solid var(--rule);border-radius:var(--r);background:var(--card)">${esc(text)}</textarea>
      <a class="btn amber mob-big" href="${esc(wa)}" target="_blank" rel="noopener" style="text-decoration:none;display:grid;place-items:center">שליחה בוואטסאפ${intl ? "" : " (בחירת איש קשר)"}</a>
      <button class="btn mob-big" type="button" id="tmRc">העתקה</button>
      <button class="btn mob-big" type="button" onclick="closeSheet()">סגירה</button>`);
    $("#tmRc").onclick = async () => {
      try { await navigator.clipboard.writeText(text); say("הועתק – אפשר להדביק בכל הודעה"); }
      catch { const t = $("#tmRt"); t.focus(); t.select(); say("סמן והעתק ידנית"); }
    };
  }

  async function empCard(id) {
    const v = $("#v");
    if (!isMgr()) return alerts();
    v.innerHTML = nav("people") + `<div class="empty">טוען…</div>`;
    const { data: e, error } = await sb.from("employees").select(EMP_COLS).eq("id", id).single();
    if (error || !e) { v.innerHTML = nav("people") + `<p class="state bad">העובד לא נמצא</p>`; return; }
    const role = roleOf(e.role_key) || { screens: [], perms: [], base_role: "worker" };
    const canEdit = isOwner() || (can("team.workers") && role.base_role === "worker");
    const own = isOwner();
    const isDev = e.role_key === "device";
    const effS = T.effList(role.screens, e.screens_add, e.screens_remove);
    const effP = T.effList(role.perms, e.perms_add, e.perms_remove);
    const sh = e.shifts || {};
    const dis = canEdit ? "" : "disabled";
    v.innerHTML = nav("people") + `<p><a class="link" href="#team:people">← הצוות</a></p>
      <div class="tm-emp-h">${avatar(e, "big")}<div><h2 style="margin:0">${esc(e.name)}</h2><span class="mut">${esc(roleTitle(e.role_key))}${e.active ? "" : " · לא פעיל"}${e.email ? ` · <span dir="ltr">${esc(e.email)}</span>` : ""}</span></div></div>
      <form class="tm-form" id="tmF" onsubmit="return false">
        <label class="tm-f">שם<input name="name" value="${esc(e.name)}" maxlength="60" ${dis}></label>
        ${isDev ? "" : `<label class="tm-f">תפקיד<select name="role_key" ${dis}>${roleOptions(e.role_key, !own, false)}</select></label>`}
        <label class="tm-f">שפה<select name="language" ${dis}>${Object.entries(T.LANGS).map(([k, n]) => `<option value="${k}" ${k === e.language ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        ${isDev || role.base_role !== "worker" ? "" : `<label class="tm-chk"><input type="checkbox" name="shared_device" ${e.shared_device ? "checked" : ""} ${dis}> מופיע/ה במכשיר המשותף (בחירה בתמונה; קוד – לא חובה)</label>`}
        <label class="tm-f">טלפון (לא חובה)<input name="phone" value="${esc(e.phone || "")}" dir="ltr" inputmode="tel" maxlength="30" ${dis}></label>
        ${isDev ? "" : `<fieldset class="tm-fs"><legend>משמרות – התראות "מיידי" מגיעות רק במשמרת (ריק בכל הימים = תמיד)</legend>
          <div class="tm-days">${T.DAYS.map((d, i) => { const r = (sh[i] || [])[0] || ["", ""]; return `<span class="tm-day">${d}</span><input type="time" data-d="${i}" data-k="from" value="${esc(r[0])}" ${dis} aria-label="${d} מ־"><input type="time" data-d="${i}" data-k="to" value="${esc(r[1])}" ${dis} aria-label="${d} עד">`; }).join("")}</div></fieldset>`}
        ${own && !isDev ? `<div id="tmAcc">${role.screens.includes("*") ? `<p class="mut tm-note">בעלים – רואה וקובע הכול.</p>` : `<div class="empty">טוען הרשאות…</div>`}</div>
          <fieldset class="tm-fs" id="tmPerms"><legend>הרשאות פעולה (לראות ≠ לערוך)</legend>
          <div class="tm-checks">${Object.entries(T.PERMS).map(([k, n]) => `<label class="tm-chk"><input type="checkbox" data-perm="${k}" ${effP.includes("*") || effP.includes(k) ? "checked" : ""} ${role.perms.includes("*") ? "disabled" : ""}> ${n}</label>`).join("")}</div></fieldset>` : ""}
        <p class="mut tm-note">${effP.includes("*") || effP.includes("cost.raw") ? "רואה עלות חומר גלם." : "לא רואה עלויות."} ${effP.includes("*") || effP.includes("cost.product") ? "רואה רווחיות." : ""}</p>
      </form>
      <div class="tm-actions">
        ${canEdit ? `<button class="btn amber" type="button" id="tmSave">${own && !isDev ? "שמירת פרטים" : "שמירה"}</button>` : ""}
        ${canEdit && !isDev && !e.user_id ? `<button class="btn" type="button" id="tmJoin">קישור הצטרפות (וואטסאפ)</button>` : ""}
        ${canEdit && !isDev && e.user_id && e.active && role.base_role !== "owner" && e.id !== ME.employee_id ? `<button class="btn" type="button" id="tmReset">קישור לאיפוס סיסמה (וואטסאפ)</button>` : ""}
        ${canEdit && !isDev && (e.shared_device || !e.user_id || own) ? `<button class="btn" type="button" id="tmPin">${e.has_pin ? "החלפת / הסרת קוד" : "קוד (לא חובה)"}</button>` : ""}
        ${canEdit ? `<label class="btn" style="cursor:pointer">תמונה<input type="file" accept="image/*" capture="user" id="tmPh" hidden></label>` : ""}
        ${canEdit && e.id !== ME.employee_id ? `<button class="btn ${e.active ? "danger" : ""}" type="button" id="tmAct">${e.active ? (isDev ? "ניתוק המכשיר" : "העובד עזב") : "החזרה לצוות"}</button>` : ""}
      </div>
      <p class="mut tm-note">${e.active ? "" : `לא פעיל מ־${when(e.left_at)}. ההיסטוריה נשמרת.`}</p>`;
    if (own && !isDev && !role.screens.includes("*")) accessBlock(e, role, effS, effP);
    if (!canEdit) return;
    if ($("#tmJoin")) $("#tmJoin").onclick = () => joinLinkSheet(e);
    if ($("#tmReset")) $("#tmReset").onclick = () => resetLinkSheet(e);
    const collect = () => {
      const f = $("#tmF");
      const rk = f.role_key ? f.role_key.value : e.role_key;
      const nr = roleOf(rk) || role;
      const out = { name: f.name.value.trim(), role_key: rk, language: f.language.value, phone: f.phone.value.trim() || null,
        shared_device: f.shared_device ? f.shared_device.checked : e.shared_device };
      if (!isDev) out.shifts = T.shiftsFromRows(T.DAYS.map((_, i) => ({ from: f.querySelector(`[data-d="${i}"][data-k=from]`).value, to: f.querySelector(`[data-d="${i}"][data-k=to]`).value })), e.shifts);
      if (own && !isDev) {
        const scrBoxes = [...f.querySelectorAll("[data-scr]")];      // רק בתצוגה הישנה (לפני 0180) – אחרת המסכים נקבעים ברמות
        const ws = scrBoxes.filter(x => x.checked).map(x => x.dataset.scr);
        const permBoxes = [...f.querySelectorAll("[data-perm]")];    // רק בתצוגה הישנה – בטבלה (0182) ההרשאות נשמרות ב"שמירת הרשאות"
        const wp = permBoxes.filter(x => x.checked).map(x => x.dataset.perm);
        // תפקיד שהשתנה → מתחילים מהתבנית החדשה (בלי תוספות ישנות), אחרת – מה שסומן
        if (rk !== e.role_key) { out.screens_add = []; out.screens_remove = []; out.perms_add = []; out.perms_remove = []; }
        else {
          if (permBoxes.length) { const dp = T.diffFromRole(nr.perms, wp); out.perms_add = dp.add; out.perms_remove = dp.remove; }
          if (scrBoxes.length) { const ds = T.diffFromRole(nr.screens, ws); out.screens_add = ds.add; out.screens_remove = ds.remove; }
        }
      }
      return out;
    };
    $("#tmSave").onclick = () => {
      const after = collect();
      const before = { name: e.name, role_key: e.role_key, language: e.language, phone: e.phone || null, shared_device: e.shared_device,
        shifts: e.shifts, screens_add: e.screens_add, screens_remove: e.screens_remove, perms_add: e.perms_add, perms_remove: e.perms_remove };
      const fmt = (k, x) => k === "role_key" ? roleTitle(x) : k === "language" ? T.LANGS[x] || x : k === "shifts" ? T.shiftsText(x)
        : k === "shared_device" ? (x ? "כן" : "לא") : Array.isArray(x) ? (x.length ? x.map(y => T.SCREENS[y] || T.PERMS[y] || y).join(", ") : "—") : (x ?? "—");
      const LBL = { name: "שם", role_key: "תפקיד", language: "שפה", phone: "טלפון", shared_device: "במכשיר המשותף", shifts: "משמרות",
        screens_add: "מסכים שנפתחו", screens_remove: "מסכים שנסגרו", perms_add: "הרשאות שנוספו", perms_remove: "הרשאות שהוסרו" };
      const keys = Object.keys(LBL).filter(k => k in after && JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));
      if (!keys.length) return say("אין שינוי");
      openSheet(`<h3>מה ישתנה – ${esc(e.name)}</h3><div class="what"><ul>${keys.map(k => `<li><b>${LBL[k]}:</b> ${esc(fmt(k, before[k]))} ← ${esc(fmt(k, after[k]))}</li>`).join("")}</ul></div>
        ${after.role_key !== e.role_key ? `<p class="mut">התפקיד קובע מסכים והרשאות. תוספות אישיות קודמות מתאפסות.</p>` : ""}
        <button class="btn amber mob-big" id="tmOk" type="button">אישור ושמירה</button><button class="btn mob-big" type="button" onclick="closeSheet()">ביטול</button>`);
      $("#tmOk").onclick = async () => {
        const patch = Object.fromEntries(keys.map(k => [k, after[k]]));
        const { error: er } = await sb.from("employees").update(patch).eq("id", e.id);
        if (er) return fail(er);
        closeSheet(); EMPS = null; say("נשמר"); empCard(e.id);
      };
    };
    if ($("#tmPin")) $("#tmPin").onclick = () => pinSheet(e.id, e.name, e.has_pin);
    if ($("#tmPh")) $("#tmPh").onchange = async ev => {
      const f = ev.target.files && ev.target.files[0]; if (!f) return;
      try {
        const d = await photoFromFile(f);
        const { error: er } = await sb.from("employees").update({ photo: d }).eq("id", e.id);
        if (er) throw er;
        say("התמונה נשמרה"); EMPS = null; empCard(e.id);
      } catch (x) { fail(x); }
    };
    if ($("#tmAct")) $("#tmAct").onclick = async () => {
      const turnOff = e.active;
      if (turnOff && !confirm(isDev ? `לנתק את המכשיר "${e.name}"? העובדים לא יוכלו להיכנס בו עד שיחובר מחדש.` : `לסמן ש${e.name} עזב/ה? הכניסה נחסמת מיד, וכל ההיסטוריה נשמרת.`)) return;
      const { error: er } = await sb.from("employees").update({ active: !turnOff }).eq("id", e.id);
      if (er) return fail(er);
      EMPS = null; say(turnOff ? "כובה" : "הוחזר לצוות"); empCard(e.id);
    };
  }
  // קוד במכשיר המשותף – לא חובה (אפי 02/12). בלי קוד: לוחצים על התמונה ונכנסים. עם קוד: כל קוד של ספרות שהעובד בוחר.
  function pinSheet(empId, name, hasPin) {
    openSheet(`<h3>קוד אישי – ${esc(name)}</h3><p class="mut">לא חובה. בלי קוד – נכנסים במכשיר המשותף בלחיצה על התמונה. עם קוד – כל קוד של ספרות (עד ${T.PIN_MAX}). הקוד לא נשמר בגלוי ואי אפשר לראות אותו אחר כך.</p>
      <label class="tm-f">קוד<input id="tmP1" type="password" inputmode="numeric" autocomplete="new-password" maxlength="${T.PIN_MAX}" dir="ltr"></label>
      <label class="tm-f">שוב<input id="tmP2" type="password" inputmode="numeric" autocomplete="new-password" maxlength="${T.PIN_MAX}" dir="ltr"></label>
      <p class="tag-err" id="tmErr"></p>
      <button class="btn amber mob-big" id="tmGo" type="button">שמירת הקוד</button>
      ${hasPin ? `<button class="btn mob-big" id="tmNoPin" type="button">בלי קוד (הסרת הקוד)</button>` : ""}
      <button class="btn mob-big" type="button" onclick="closeSheet()">ביטול</button>`);
    const done = msg => { closeSheet(); say(msg); EMPS = null; if (ME && ME.employee_id === empId) ME.has_pin = msg === "הקוד נשמר"; if (location.hash.includes("emp-")) empCard(empId); else if (location.hash.includes("team:me")) mePage(false); };
    $("#tmGo").onclick = async () => {
      const p = $("#tmP1").value;
      const bad = T.pinProblem(p) || (p !== $("#tmP2").value ? "הקודים לא זהים" : null);
      if (bad) { $("#tmErr").textContent = bad; return; }
      try { await rpc("team_employee_set_pin", { p_employee: empId, p_pin: p }); done("הקוד נשמר"); }
      catch (e) { $("#tmErr").textContent = e.message; }
    };
    if ($("#tmNoPin")) $("#tmNoPin").onclick = async () => {
      try { await rpc("team_employee_set_pin", { p_employee: empId, p_pin: null }); done("הקוד הוסר – נכנסים בלי קוד"); }
      catch (e) { $("#tmErr").textContent = e.message; }
    };
  }
  // תמונה קטנה (ריבוע 192) – נשמרת בכרטיס העובד (עד ~60KB)
  function photoFromFile(file) {
    return new Promise((res, rej) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const s = Math.min(img.width, img.height), c = document.createElement("canvas");
        c.width = c.height = 192;
        c.getContext("2d").drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 192, 192);
        URL.revokeObjectURL(url);
        let q = 0.8, d = c.toDataURL("image/jpeg", q);
        while (d.length > 58000 && q > 0.3) { q -= 0.1; d = c.toDataURL("image/jpeg", q); }
        d.length > 58000 ? rej(new Error("התמונה גדולה מדי")) : res(d);
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("לא הצלחתי לקרוא את התמונה")); };
      img.src = url;
    });
  }

  // ---------------------------------------------------------------- כללים
  async function rules() {
    if (!isMgr()) return alerts();
    const v = $("#v");
    v.innerHTML = nav("rules") + `<div class="empty">טוען…</div>`;
    const { data, error } = await sb.from("notify_rules").select("*").eq("tenant_id", tid()).order("priority").order("created_at");
    if (error) { v.innerHTML = nav("rules") + `<p class="state bad">${esc(error.message)}</p>`; return; }
    v.innerHTML = nav("rules") + `
      <p class="mut">כל התראה עוברת אותו מסלול: אירוע ← כלל ← תפקיד ← פתוח / בטיפול / טופל. הכלל הספציפי ביותר קובע. אם אין אף אחד במשמרת – עוברים מיד לשלב ההסלמה הבא.</p>
      ${isOwner() ? `<div class="tm-actions"><a class="btn amber" href="#team:rule-new">כלל חדש</a></div>` : ""}
      <div class="tm-list">${(data || []).map(r => `<a class="tm-rule ${r.active ? "" : "off"}" href="${isOwner() ? `#team:rule-${r.id}` : "#team:rules"}">
        <b>${esc(r.name)}</b><span>${esc(T.ruleText(r, roleTitle))}</span>${r.active ? "" : `<i class="tm-chip">כבוי</i>`}</a>`).join("") || `<div class="empty">אין כללים – הכול הולך לבעלים לפי הרמה.</div>`}</div>
      <h3>בדיקה: למי תגיע התראה?</h3>
      <div class="tm-form"><label class="tm-f">סוג<select id="tmPk">${T.KINDS.map(([k, n]) => `<option value="${esc(k === "*" ? "other" : k.replace("*", "x"))}">${esc(n)}</option>`).join("")}</select></label>
        <div class="seg" id="tmPl">${["info", "warn", "fail"].map(l => `<button type="button" data-l="${l}" class="${l === "warn" ? "on" : ""}">${T.LEVEL[l].word}</button>`).join("")}</div>
        <button class="btn" type="button" id="tmPv">מה יקרה?</button><div id="tmPo"></div></div>`;
    let lvl = "warn";
    $$("#tmPl button").forEach(b => b.onclick = () => { lvl = b.dataset.l; $$("#tmPl button").forEach(x => x.classList.toggle("on", x === b)); });
    $("#tmPv").onclick = async () => {
      try {
        const p = await rpc("team_rule_preview", { p_tenant: tid(), p_kind: $("#tmPk").value, p_level: lvl, p_store: STORE.id, p_source: "cloud" });
        $("#tmPo").innerHTML = `<div class="what"><b>${esc(p.rule_name)}</b> · ${T.URGENCY[p.urgency]}<ul>${(p.steps || []).map((s, i) => `<li>${i === 0 ? "מיד" : `אחרי ${s.after_min} דק׳ אם עדיין פתוח`}: ${(s.recipients || []).length ? s.recipients.map(r => `${esc(r.name)}${r.on_shift ? "" : " (לא במשמרת עכשיו)"}`).join(", ") : `<span class="mut">אף אחד בתפקיד ${esc((s.roles || []).map(roleTitle).join(", "))}</span>`}</li>`).join("")}</ul>
          ${p.urgency === "summary" ? `<span class="mut">בלי התראה לטלפון – יופיע בסיכום היום.</span>` : ""}</div>`;
      } catch (e) { $("#tmPo").innerHTML = `<p class="state bad">${esc(e.message)}</p>`; }
    };
  }
  async function ruleEdit(id) {
    if (!isOwner()) return rules();
    const v = $("#v");
    let r = { name: "", event_kind: "*", min_level: "warn", target_roles: [], target_employees: [], urgency: "today", escalate: [], group_min: 30, respect_shift: true, active: true, priority: 100 };
    if (id !== "new") {
      const { data, error } = await sb.from("notify_rules").select("*").eq("id", id).single();
      if (error) { v.innerHTML = nav("rules") + `<p class="state bad">${esc(error.message)}</p>`; return; }
      r = data;
    }
    const known = T.KINDS.some(k => k[0] === r.event_kind);
    const rolesNoDev = ROLES.filter(x => x.key !== "device");
    const escRows = [0, 1, 2].map(i => r.escalate[i] || { after_min: "", roles: [] });
    v.innerHTML = nav("rules") + `<p><a class="link" href="#team:rules">← כל הכללים</a></p><h2>${id === "new" ? "כלל חדש" : esc(r.name)}</h2>
      <form class="tm-form" id="tmR" onsubmit="return false">
        <label class="tm-f">שם הכלל<input name="name" value="${esc(r.name)}" maxlength="80" required></label>
        <label class="tm-f">על איזה אירוע<select name="kind">${T.KINDS.map(([k, n]) => `<option value="${esc(k)}" ${k === r.event_kind ? "selected" : ""}>${esc(n)}</option>`).join("")}<option value="__other" ${known ? "" : "selected"}>סוג אחר (קוד)</option></select></label>
        <label class="tm-f" id="tmOk2" ${known ? "hidden" : ""}>קוד האירוע<input name="kind_other" dir="ltr" value="${known ? "" : esc(r.event_kind)}" maxlength="60"></label>
        <span class="tm-lbl">מאיזו רמה</span><div class="seg" data-g="min_level">${["info", "warn", "fail"].map(l => `<button type="button" data-v="${l}" class="${r.min_level === l ? "on" : ""}">${T.LEVEL[l].word}</button>`).join("")}</div>
        <span class="tm-lbl">דחיפות</span><div class="seg" data-g="urgency">${["now", "today", "summary"].map(u => `<button type="button" data-v="${u}" class="${r.urgency === u ? "on" : ""}">${T.URGENCY[u]}</button>`).join("")}</div>
        <fieldset class="tm-fs"><legend>מי מקבל</legend><div class="tm-checks">${rolesNoDev.map(x => `<label class="tm-chk"><input type="checkbox" data-role="${esc(x.key)}" ${r.target_roles.includes(x.key) ? "checked" : ""}> ${esc(x.title)}</label>`).join("")}</div></fieldset>
        <fieldset class="tm-fs"><legend>הסלמה – אם עדיין "פתוח" (דקות מפתיחת ההתראה)</legend>
          ${escRows.map((s, i) => `<div class="tm-esc"><input type="number" min="1" max="10080" inputmode="numeric" data-esc-min="${i}" value="${esc(s.after_min)}" placeholder="דקות" aria-label="דקות לשלב ${i + 1}">
            <select data-esc-role="${i}" aria-label="תפקיד לשלב ${i + 1}"><option value="">—</option>${rolesNoDev.map(x => `<option value="${esc(x.key)}" ${(s.roles || [])[0] === x.key ? "selected" : ""}>${esc(x.title)}</option>`).join("")}</select></div>`).join("")}
        </fieldset>
        <label class="tm-chk"><input type="checkbox" name="respect_shift" ${r.respect_shift ? "checked" : ""}> רק למי שבמשמרת (מחוץ למשמרת – "היום" מחכה לתחילת המשמרת, "מיידי" עובר להסלמה)</label>
        <label class="tm-f">קיבוץ: אותה התראה שוב תוך (דקות) – בלי פוש נוסף<input name="group_min" type="number" min="0" max="1440" value="${esc(r.group_min)}"></label>
        <label class="tm-chk"><input type="checkbox" name="active" ${r.active ? "checked" : ""}> פעיל</label>
        <p class="tag-err" id="tmErr"></p>
      </form>
      <div class="tm-actions"><button class="btn amber" type="button" id="tmSave">שמירה</button>${id !== "new" ? `<button class="btn danger" type="button" id="tmDel">מחיקה</button>` : ""}</div>`;
    const f = $("#tmR");
    f.kind.onchange = () => { $("#tmOk2").hidden = f.kind.value !== "__other"; };
    $$("#tmR .seg").forEach(g => g.querySelectorAll("button").forEach(b => b.onclick = () => { g.querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); }));
    $("#tmSave").onclick = async () => {
      const segv = g => (f.querySelector(`.seg[data-g=${g}] .on`) || {}).dataset.v;
      const esc_ = [0, 1, 2].map(i => ({ after_min: +f.querySelector(`[data-esc-min="${i}"]`).value, roles: [f.querySelector(`[data-esc-role="${i}"]`).value] }))
        .filter(s => s.after_min > 0 && s.roles[0]);
      const row = { tenant_id: tid(), name: f.name.value.trim(), event_kind: f.kind.value === "__other" ? f.kind_other.value.trim() : f.kind.value,
        min_level: segv("min_level"), urgency: segv("urgency"),
        target_roles: [...f.querySelectorAll("[data-role]")].filter(x => x.checked).map(x => x.dataset.role),
        escalate: esc_, respect_shift: f.respect_shift.checked, group_min: +f.group_min.value || 0, active: f.active.checked };
      if (!row.name) { $("#tmErr").textContent = "חסר שם לכלל"; return; }
      const q = id === "new" ? sb.from("notify_rules").insert(row) : sb.from("notify_rules").update((({ tenant_id, ...x }) => x)(row)).eq("id", id);
      const { error } = await q;
      if (error) { $("#tmErr").textContent = error.message; return; }
      say("הכלל נשמר. התראות שכבר פתוחות ממשיכות לפי הכלל הקודם."); location.hash = "#team:rules";
    };
    if ($("#tmDel")) $("#tmDel").onclick = async () => {
      if (!confirm("למחוק את הכלל?")) return;
      const { error } = await sb.from("notify_rules").delete().eq("id", id);
      if (error) return fail(error);
      say("נמחק"); location.hash = "#team:rules";
    };
  }

  // ---------------------------------------------------------------- סיכום יום
  async function summary() {
    const v = $("#v");
    v.innerHTML = nav("summary") + `<div class="empty">טוען…</div>`;
    const role = roleOf(ME.role_key) || { summary_sections: [] };
    const [pv, prefs, past, st] = await Promise.all([
      sb.functions.invoke("daily-summary", { body: { action: "preview", tenant_id: tid(), store_id: STORE.id, store_name: STORE.name } }).catch(e => ({ error: e })),
      sb.from("daily_summary_prefs").select("enabled,sections").eq("employee_id", ME.employee_id).maybeSingle(),
      sb.from("team_summaries").select("id,day,title,body").eq("employee_id", ME.employee_id).order("day", { ascending: false }).limit(14),
      isOwner() ? sb.from("team_store_settings").select("*").eq("store_id", STORE.id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const p = prefs.data || {};
    const enabled = p.enabled !== false;
    const cur = p.sections || role.summary_sections || [];
    const preview = pv && pv.data && pv.data.ok ? pv.data : null;
    const lvlCls = { ok: "ok", warn: "wait", bad: "bad" };
    const secs = Object.entries(T.SECTIONS).filter(([k]) => isOwner() || !T.MONEY_SECTIONS.includes(k));
    const s = st.data;
    v.innerHTML = nav("summary") + `
      <p class="mut">התראה אחת בערב, אחרי סגירת החנות, עם מה שרלוונטי לתפקיד שלך.</p>
      <h3>הסיכום שלי עכשיו</h3>
      ${preview ? `<div class="tm-lines">${preview.lines.map(l => `<div class="tm-line ${lvlCls[l.level] || ""}">${esc(l.text)}</div>`).join("") || `<div class="empty">אין סעיפים</div>`}</div>`
        : `<p class="mut">התצוגה המקדימה תעבוד אחרי שפונקציית הסיכום תופעל בענן.</p>`}
      <h3>מה ייכלל</h3>
      <form class="tm-form" id="tmS" onsubmit="return false">
        <label class="tm-chk"><input type="checkbox" name="enabled" ${enabled ? "checked" : ""}> לקבל סיכום יום</label>
        <div class="tm-checks">${secs.map(([k, n]) => `<label class="tm-chk"><input type="checkbox" data-sec="${k}" ${cur.includes(k) ? "checked" : ""}> ${n}</label>`).join("")}</div>
        ${isOwner() ? "" : `<p class="mut tm-note">בסיכום של מנהל אין סכומי כסף – רק כמויות.</p>`}
        <div class="tm-actions"><button class="btn amber" type="button" id="tmSv">שמירה</button><button class="btn" type="button" id="tmDef">חזרה לברירת המחדל של התפקיד</button></div>
      </form>
      ${(past.data || []).length ? `<h3>סיכומים קודמים</h3><div class="tm-list">${past.data.map(x => `<a class="row" href="#team:summary-${x.id}"><span>${esc(x.body)}</span><b class="num">${esc(x.day.split("-").reverse().slice(0, 2).join("/"))}</b></a>`).join("")}</div>` : ""}
      ${s ? `<h3>החנות (בעלים)</h3><form class="tm-form" id="tmSt" onsubmit="return false">
        <fieldset class="tm-fs"><legend>שעת סגירה (ריק = סגור, בלי סיכום)</legend><div class="tm-days tm-days1">${T.DAYS.map((d, i) => `<span class="tm-day">${d}</span><input type="time" data-close="${i}" value="${esc((s.close_times || {})[i] || "")}" aria-label="סגירה ביום ${d}">`).join("")}</div></fieldset>
        <label class="tm-f">הסיכום נשלח כמה דקות אחרי הסגירה<input name="delay" type="number" min="0" max="240" value="${esc(s.summary_delay_min)}"></label>
        <label class="tm-f">מכשיר משותף: יציאה אוטומטית אחרי (שניות בלי שימוש)<input name="idle" type="number" min="20" max="3600" value="${esc(s.kiosk_idle_sec)}"></label>
        <label class="tm-f">הודעת שקיפות לעובדים (ריק = הנוסח הרגיל, מתורגם לשפת העובד)<textarea name="notice" rows="3" maxlength="600">${esc(s.tracking_notice || "")}</textarea></label>
        <p class="mut tm-note">על רישום פעולות של עובדים: מומלץ לבדוק מול יועץ את חובת ההודעה לעובדים לפי החוק.</p>
        <div class="tm-actions"><button class="btn amber" type="button" id="tmStSv">שמירת הגדרות החנות</button></div></form>` : ""}`;
    const save = async sections => {
      try { await rpc("team_summary_prefs_set", { p_tenant: tid(), p_enabled: $("#tmS").enabled.checked, p_sections: sections }); say("נשמר"); summary(); } catch (e) { fail(e); }
    };
    $("#tmSv").onclick = () => {
      const pick = [...$$("#tmS [data-sec]")].filter(x => x.checked).map(x => x.dataset.sec);
      const same = JSON.stringify([...pick].sort()) === JSON.stringify([...(role.summary_sections || [])].sort());
      save(same ? null : Object.keys(T.SECTIONS).filter(k => pick.includes(k)));
    };
    $("#tmDef").onclick = () => save(null);
    if ($("#tmStSv")) $("#tmStSv").onclick = async () => {
      const f = $("#tmSt"), ct = {};
      for (let i = 0; i < 7; i++) { const x = f.querySelector(`[data-close="${i}"]`).value; ct[i] = x || null; }
      const { error } = await sb.from("team_store_settings").update({ close_times: ct, summary_delay_min: +f.delay.value || 0,
        kiosk_idle_sec: Math.max(20, +f.idle.value || 90), tracking_notice: f.notice.value.trim() || null }).eq("store_id", STORE.id);
      if (error) return fail(error);
      say("הגדרות החנות נשמרו");
    };
  }
  async function summaryOne(id) {
    const v = $("#v");
    const { data: s, error } = await sb.from("team_summaries").select("*").eq("id", id).maybeSingle();
    if (error || !s) { v.innerHTML = nav("summary") + `<p class="mut">הסיכום לא נמצא.</p>`; return; }
    const lvlCls = { ok: "ok", warn: "wait", bad: "bad" };
    v.innerHTML = nav("summary") + `<p><a class="link" href="#team:summary">← סיכום יום</a></p><h2>${esc(s.title)}</h2>
      <p class="mut num">${esc(s.day.split("-").reverse().join("/"))}</p>
      <div class="tm-lines">${(s.lines || []).map(l => `<div class="tm-line ${lvlCls[l.level] || ""}">${esc(l.text)}</div>`).join("") || `<div class="tm-line">${esc(s.body)}</div>`}</div>`;
  }

  // ---------------------------------------------------------------- הטלפון שלי (פוש, שפה, קוד, תמונה)
  const pushEnv = () => ({ ua: navigator.userAgent, touch: navigator.maxTouchPoints > 1,
    standalone: !!(window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true,
    sw: "serviceWorker" in navigator, push: "PushManager" in window, notif: "Notification" in window });
  async function currentSub() {
    if (!("serviceWorker" in navigator)) return null;
    const reg = await navigator.serviceWorker.getRegistration("./");
    return reg && reg.pushManager ? reg.pushManager.getSubscription() : null;
  }
  async function enablePush() {
    const sup = T.pushSupport(pushEnv());
    if (!sup.ok) throw new Error(T.PUSH_REASON[sup.reason]);
    // ההרשאה קודם (באייפון חייבים לבקש ישר מהלחיצה)
    const perm = await Notification.requestPermission();
    if (perm !== "granted") throw new Error("ההתראות נחסמו. לאפשר אותן בהגדרות הדפדפן לאתר הזה, ולנסות שוב.");
    const { data, error } = await sb.functions.invoke("push", { body: { action: "public_key" } });
    if (error || !data) throw new Error("שירות ההתראות עוד לא הופעל בענן");
    if (!data.ready) throw new Error("ממתין להפעלה: מפתחות ההתראות עוד לא הוגדרו בענן");
    const reg = await navigator.serviceWorker.register("sw_push.js", { scope: "./" });
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: T.b64uToBytes(data.key) });
    await rpc("team_push_subscribe", { p_tenant: tid(), p_sub: sub.toJSON(), p_label: deviceLabel(), p_ua: navigator.userAgent.slice(0, 200) });
    try { localStorage.setItem("tm_sub_sync", String(Date.now())); } catch (_) { /* בלי אחסון – לא נורא */ }
  }
  function deviceLabel() {
    const ua = navigator.userAgent;
    const os = /iPhone/.test(ua) ? "אייפון" : /iPad/.test(ua) ? "אייפד" : /Android/.test(ua) ? "אנדרואיד" : /Windows/.test(ua) ? "מחשב Windows" : /Mac/.test(ua) ? "מק" : "מכשיר";
    const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /Firefox\//.test(ua) ? "Firefox" : "";
    return `${os}${br ? " · " + br : ""}`;
  }
  async function mePage(deviceMode) {
    const v = $("#v");
    v.innerHTML = (deviceMode ? `<p><a class="link" href="#team:kiosk">← מסך העובדים</a></p><h2>התראות במכשיר הזה</h2>` : nav("me")) + `<div class="empty">טוען…</div>`;
    const sup = T.pushSupport(pushEnv());
    let sub = null; try { sub = await currentSub(); } catch (_) { sub = null; }
    const { data: key } = await sb.functions.invoke("push", { body: { action: "public_key" } }).catch(() => ({ data: null }));
    const { data: subs } = await sb.from("push_subscriptions").select("id,label,created_at,last_ok_at,fail_count").order("created_at");
    const perm = "Notification" in window ? Notification.permission : "unsupported";
    const state = !key ? ["wait", "שירות ההתראות עוד לא הופעל בענן"] : !key.ready ? ["wait", "ממתין להפעלה – מפתחות ההתראות עוד לא הוגדרו"]
      : !sup.ok ? ["bad", T.PUSH_REASON[sup.reason]] : perm === "denied" ? ["bad", "ההתראות חסומות בדפדפן – לאפשר בהגדרות האתר"]
      : sub ? ["ok", "המכשיר הזה מקבל התראות"] : ["wait", "המכשיר הזה עוד לא מקבל התראות"];
    v.innerHTML = (deviceMode ? `<p><a class="link" href="#team:kiosk">← מסך העובדים</a></p><h2>התראות במכשיר הזה</h2>` : nav("me")) + `
      <div class="card ${state[0]}"><span class="k">התראות בטלפון</span><span class="n">${esc(state[1])}</span></div>
      <div class="tm-actions">
        ${sub ? `<button class="btn" type="button" id="tmTest">שליחת התראת בדיקה</button><button class="btn" type="button" id="tmOff">הפסקה במכשיר הזה</button>`
          : `<button class="btn amber mob-big" type="button" id="tmOn">הפעלת התראות במכשיר הזה</button>`}
      </div>
      <p class="tag-err" id="tmErr"></p>
      <p class="mut tm-note">התראות מגיעות רק כפוש של האפליקציה – בלי מייל ובלי הודעות. באייפון: iOS 16.4 ומעלה, ורק אחרי "הוספה למסך הבית" ופתיחה מהאייקון.</p>
      ${(subs || []).length ? `<h3>המכשירים שלי</h3><div class="tm-list">${subs.map(s => `<div class="row"><span>${esc(s.label || "מכשיר")}<br><span class="mut" style="font-size:13px">נרשם ${when(s.created_at)}${s.last_ok_at ? ` · התראה אחרונה ${when(s.last_ok_at)}` : ""}${s.fail_count ? ` · ${s.fail_count} כישלונות` : ""}</span></span><button class="btn danger" type="button" data-del="${s.id}">הסרה</button></div>`).join("")}</div>` : ""}
      ${deviceMode ? "" : `<h3>אני</h3><div class="tm-form">
        <label class="tm-f">שפת הממשק<select id="tmLg">${Object.entries(T.LANGS).map(([k, n]) => `<option value="${k}" ${k === ME.language ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        <p class="mut tm-note">משמרות: ${esc(T.shiftsText(ME.shifts))}</p>
        <div class="tm-actions"><button class="btn" type="button" id="tmMyPin">${ME.has_pin ? "החלפת הקוד שלי" : "קוד אישי למכשיר המשותף"}</button>
          <label class="btn" style="cursor:pointer">התמונה שלי<input type="file" accept="image/*" capture="user" id="tmMyPh" hidden></label></div></div>`}`;
    const err = m => { $("#tmErr").textContent = m; };
    if ($("#tmOn")) $("#tmOn").onclick = async () => { err(""); try { await enablePush(); say("ההתראות הופעלו"); mePage(deviceMode); } catch (e) { err(e.message); } };
    if ($("#tmTest")) $("#tmTest").onclick = async () => {
      err("");
      const { data, error } = await sb.functions.invoke("push", { body: { action: "test", tenant_id: tid() } });
      if (error || !data || !data.ok) return err((data && data.error) || "השליחה נכשלה");
      say(data.waiting ? "נשמר – יישלח כשההתראות יופעלו בענן" : "נשלחה התראת בדיקה");
    };
    if ($("#tmOff")) $("#tmOff").onclick = async () => {
      try { const s = await currentSub(); if (s) { await rpc("team_push_unsubscribe", { p_tenant: tid(), p_endpoint: s.endpoint }); await s.unsubscribe(); } say("ההתראות הופסקו במכשיר הזה"); mePage(deviceMode); }
      catch (e) { err(e.message); }
    };
    v.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
      const { error } = await sb.from("push_subscriptions").delete().eq("id", b.dataset.del);
      if (error) return fail(error);
      say("הוסר"); mePage(deviceMode);
    });
    if ($("#tmLg")) $("#tmLg").onchange = async ev => { try { await rpc("team_me_update", { p_tenant: tid(), p_language: ev.target.value, p_photo: null }); ME.language = ev.target.value; say("נשמר"); if (window.I18N) I18N.setLang(ME.language); } catch (e) { fail(e); } };
    if ($("#tmMyPin")) $("#tmMyPin").onclick = () => pinSheet(ME.employee_id, ME.name, ME.has_pin);
    if ($("#tmMyPh")) $("#tmMyPh").onchange = async ev => {
      const f = ev.target.files && ev.target.files[0]; if (!f) return;
      try { await rpc("team_me_update", { p_tenant: tid(), p_language: null, p_photo: await photoFromFile(f) }); say("התמונה נשמרה"); } catch (e) { fail(e); }
    };
  }

  // ---------------------------------------------------------------- מכשיר משותף
  function setKioskToken(tok) {
    try {
      if (tok) sb.rest.headers["x-team-session"] = tok;
      else delete sb.rest.headers["x-team-session"];
    } catch (_) { /* גרסת supabase-js בלי rest.headers – הכניסה תעבוד, הפעולות יירשמו על המכשיר */ }
    // מודולים ששומרים "מי אני" (למשל הייצור) מאפסים אותו – אחרת נשארות ההרשאות של העובד הקודם / של המכשיר
    try { window.dispatchEvent(new CustomEvent("team-actor", { detail: Object.assign({ employee_id: K.emp ? K.emp.id : null }, K.emp ? { language: K.emp.language || "he" } : {}) })); } catch (_) { /* */ }
  }
  async function kioskLogout(silent) {
    if (K.timer) { clearInterval(K.timer); K.timer = null; }
    const had = !!K.token;
    K.token = null; K.emp = null;
    setTimeout(loadAccess, 0);
    setKioskToken(null);
    const bar = $("#tmKbar"); if (bar) bar.remove();
    if (had) { try { await rpc("team_kiosk_logout", { p_tenant: tid() }); } catch (_) { /* הסשן יפוג לבד */ } }
    if (!silent) { if (location.hash !== "#team:kiosk") location.hash = "#team:kiosk"; else kiosk(); }
  }
  function kioskTick() {
    const left = T.idleLeft(K.last, K.idle, Date.now());
    const bar = $("#tmKbar");
    if (bar) bar.querySelector(".tm-kleft").textContent = left <= 20 ? T.t(K.emp.language, "auto", { n: left }) : "";
    if (left <= 0) return kioskLogout(false);
    // מאריכים בשרת רק אם היה שימוש מאז ההארכה האחרונה (לכל היותר פעם בדקה)
    if (K.last > K.touched && Date.now() - K.touched > 60000) {
      K.touched = Date.now();
      rpc("team_kiosk_touch", { p_tenant: tid() }).then(r => { if (r && r.ok === false) kioskLogout(false); }).catch(() => {});
    }
  }
  ["pointerdown", "keydown", "touchstart"].forEach(t => document.addEventListener(t, () => { if (K.token) K.last = Date.now(); }, { passive: true }));

  async function kiosk() {
    const v = $("#v");
    document.body.classList.add("tm-kiosk-on");
    if (K.token && K.emp) return kioskHome();
    v.innerHTML = `<div class="empty">טוען…</div>`;
    let d;
    try { d = await rpc("team_kiosk_staff", { p_tenant: tid() }); }
    catch (e) { v.innerHTML = `<h2>מכשיר משותף</h2><p class="state bad">${esc(e.message)}</p>`; return; }
    K.idle = d.idle_sec || 90; K.notice = d.notice; K.staff = d.staff || []; K.device = d.device;
    v.innerHTML = `<div class="tm-kiosk">
      <div class="tm-k-h"><h2>${esc(T.t("he", "who"))}</h2><span class="mut">${esc(d.device)}</span></div>
      <div class="tm-kgrid">${K.staff.map(s => `<button type="button" class="tm-kcard" data-id="${s.id}" ${s.locked ? "disabled" : ""}>${avatar(s, "big")}<b>${esc(s.name)}</b>${s.locked ? `<span class="mut">${esc(T.t(s.language, "locked", { n: 5 }))}</span>` : ""}</button>`).join("")
        || `<div class="empty">${esc(T.t("he", "none"))}</div>`}</div>
      <p class="tm-k-f"><a class="link" href="#team:me">התראות במכשיר הזה</a></p></div>`;
    // בלי קוד – נכנסים מיד (אפי 02/12: הקוד לא חובה); עם קוד – מקלדת
    v.querySelectorAll(".tm-kcard").forEach(b => b.onclick = async () => {
      const emp = K.staff.find(s => s.id === b.dataset.id);
      if (emp.has_pin) return pinPad(emp);
      b.disabled = true;
      try { const r = await rpc("team_kiosk_login", { p_tenant: tid(), p_employee: emp.id, p_pin: null }); if (r.ok) return kioskIn(r); if (r.error === "no_pin") return say(T.t(emp.language || "he", "nopin")); say(T.t(emp.language || "he", "wrong")); }
      catch (e) { fail(e); }
      finally { b.disabled = false; }
    });
  }
  function kioskIn(r) {
    K.token = r.token; K.emp = r.employee; K.idle = r.idle_sec || K.idle; K.last = Date.now(); K.touched = Date.now();
    setKioskToken(r.token);
    loadAccess();                                  // ההרשאות של העובד שנכנס (לא של המכשיר)
    if (K.timer) clearInterval(K.timer);
    K.timer = setInterval(kioskTick, 1000);
    kioskBar();
    kioskHome();
  }
  function pinPad(emp) {
    const v = $("#v"), L = emp.language || "he";
    let pin = "";
    const draw = msg => {
      v.innerHTML = `<div class="tm-kiosk" dir="${T.dirOf(L)}" lang="${esc(L)}">
        <p><button type="button" class="link" id="tmBk">← ${esc(T.t(L, "back"))}</button></p>
        <div class="tm-pin-h">${avatar(emp, "big")}<h2>${esc(emp.name)}</h2><span>${esc(T.t(L, "pin"))}</span></div>
        <div class="tm-dots" aria-live="polite">${Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<i class="${i < pin.length ? "on" : ""}"></i>`).join("")}</div>
        <p class="tag-err" role="alert">${esc(msg || "")}</p>
        <div class="tm-pad" dir="ltr">${["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "enter"].map(k => `<button type="button" data-k="${k}" class="${k === "enter" ? "amber" : ""}">${k === "clear" ? esc(T.t(L, "clear")) : k === "enter" ? esc(T.t(L, "enter")) : k}</button>`).join("")}</div></div>`;
      $("#tmBk").onclick = () => kiosk();
      v.querySelectorAll(".tm-pad button").forEach(b => b.onclick = () => press(b.dataset.k));
    };
    const press = async k => {
      if (k === "clear") { pin = ""; return draw(); }
      if (k !== "enter") { if (pin.length < T.PIN_MAX) pin += k; return draw(); }
      if (!pin.length) return draw(T.t(L, "pin"));
      let r;
      try { r = await rpc("team_kiosk_login", { p_tenant: tid(), p_employee: emp.id, p_pin: pin }); }
      catch (e) { pin = ""; return draw(e.message); }
      pin = "";
      if (!r.ok) {
        const m = r.error === "wrong" ? `${T.t(L, "wrong")} · ${T.t(L, "left", { n: r.left })}` : r.error === "locked" ? T.t(L, "locked", { n: r.minutes || 5 })
          : r.error === "no_pin" ? T.t(L, "nopin") : T.t(L, "wrong");
        return draw(m);
      }
      kioskIn(r);
    };
    draw();
  }
  function kioskBar() {
    let bar = $("#tmKbar");
    if (!bar) { bar = document.createElement("div"); bar.id = "tmKbar"; bar.className = "tm-kbar"; document.body.appendChild(bar); }
    const L = K.emp.language;
    bar.setAttribute("dir", T.dirOf(L));
    bar.innerHTML = `<b>${esc(K.emp.name)}</b><span class="tm-kleft" aria-live="polite"></span><button type="button" class="btn amber" id="tmKout">${esc(T.t(L, "out"))}</button>`;
    $("#tmKout").onclick = () => kioskLogout(false);
  }
  function kioskHome() {
    const v = $("#v"), e = K.emp, L = e.language || "he";
    const scr = (e.screens || []).filter(s => s !== "team" && s !== "*");
    const title = k => (typeof MODULES !== "undefined" && MODULES[k] && MODULES[k].title) || T.SCREENS[k] || k;
    v.innerHTML = `<div class="tm-kiosk" dir="${T.dirOf(L)}" lang="${esc(L)}">
      <h2>${esc(T.t(L, "hello"))}, ${esc(e.name)}</h2>
      ${e.tracking_ack_at ? "" : `<div class="mob-note" id="tmNotice"><p>${esc(K.notice || T.t(L, "notice"))}</p><button class="btn amber" type="button" id="tmAck">${esc(T.t(L, "ok"))}</button></div>`}
      <h3>${esc(T.t(L, "my"))}</h3>
      <div class="cubes tm-kgo">${window.SA_MENUS ? window.SA_MENUS().map(m => `<a class="cube" href="${esc(m.href)}">${m.ico || ""}<b>${esc(m.label)}</b></a>`).join("")
        : scr.map(k => `<a class="cube" href="#${esc(k)}"><b>${esc(title(k))}</b></a>`).join("")}
        <a class="cube" href="#team:alerts"><b>${esc(T.t(L, "alerts"))}</b></a></div>
      ${e.photo ? "" : `<p><label class="btn" style="cursor:pointer">${esc(T.t(L, "photo"))}<input type="file" accept="image/*" capture="user" id="tmKph" hidden></label></p>`}</div>`;
    if ($("#tmAck")) $("#tmAck").onclick = async () => { try { await rpc("team_me_ack_tracking", { p_tenant: tid() }); e.tracking_ack_at = new Date().toISOString(); $("#tmNotice").remove(); } catch (x) { fail(x); } };
    if ($("#tmKph")) $("#tmKph").onchange = async ev => {
      const f = ev.target.files && ev.target.files[0]; if (!f) return;
      try { await rpc("team_me_update", { p_tenant: tid(), p_language: null, p_photo: await photoFromFile(f) }); e.photo = true; say("✓"); kioskHome(); } catch (x) { fail(x); }
    };
  }

  // =====================================================================================
  // רישום המודול + חיבורים כלליים
  // =====================================================================================
  registerModule({ key: "team", title: "צוות והתראות", desc: "כל עובד בטלפון שלו או במכשיר משותף, התראות עם הסלמה, סיכום יום בערב.", view });

  // למודולים אחרים
  window.TEAM = {
    me: () => ME,
    can: p => (K.emp ? ((K.emp.perms || []).includes("*") || (K.emp.perms || []).includes(p)) : can(p)),
    employeeId: () => (K.emp ? K.emp.id : ME && ME.employee_id) || null,
    kiosk: () => !!K.emp,
    // מסכים של העובד שנכנס במכשיר המשותף (null = לא במצב מכשיר משותף). index.html מסנן לפיהם.
    kioskScreens: () => (K.emp ? (K.emp.screens || []) : null),
    // הרשאות לפי נושא (0180): level('recipes') → none/view/propose/set; canWrite('recipes') → רק "קובע".
    // null = עוד לא נטען / 0180 לא בענן → המודול מתנהג כמו קודם (השרת עדיין חוסם).
    level: topic => (isOwner() && !K.emp ? "set" : ACC ? (ACC[topic] || "none") : null),
    canWrite: topic => (isOwner() && !K.emp) || !ACC || ACC[topic] === "set",
    access: () => ACC,
  };

  // manifest – נדרש להוספה למסך הבית (ולפוש באייפון). עדיף שיהיה גם ב-index.html.
  if (!document.querySelector('link[rel="manifest"]')) {
    const l = document.createElement("link"); l.rel = "manifest"; l.href = "manifest_team.json"; document.head.appendChild(l);
  }
  // לחיצה על התראה כשהאתר פתוח → מעבר למסך שלה
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", ev => {
      const d = ev.data || {};
      if (d.type === "team-open" && typeof d.url === "string" && d.url.startsWith("#")) location.hash = d.url;
      if (d.type === "team-resubscribe") resyncPush(true);
    });
  }
  // המנוי ברשומות השרת מתעדכן פעם ביום (אם הדפדפן החליף אותו)
  async function resyncPush(force) {
    try {
      if (!("Notification" in window) || Notification.permission !== "granted") return;
      let last = 0; try { last = +localStorage.getItem("tm_sub_sync") || 0; } catch (_) { last = 0; }
      if (!force && Date.now() - last < 86400000) return;
      const s = await currentSub(); if (!s) return;
      await rpc("team_push_subscribe", { p_tenant: tid(), p_sub: s.toJSON(), p_label: deviceLabel(), p_ua: navigator.userAgent.slice(0, 200) });
      try { localStorage.setItem("tm_sub_sync", String(Date.now())); } catch (_) { /* */ }
    } catch (_) { /* לא חוסם */ }
  }
  // אחרי הכניסה: מכשיר משותף → ישר למסך העובדים; ורענון המנוי
  let waited = 0;
  const boot = setInterval(async () => {
    waited += 500;
    if (typeof STORE === "undefined" || !STORE) { if (waited > 120000) clearInterval(boot); return; }
    clearInterval(boot);
    try {
      await loadMe();
      if (ME && ME.is_device && !location.hash.startsWith("#team")) location.hash = "#team:kiosk";
      resyncPush(false);
      startBell();
      loadAccess();
    } catch (_) { /* המודול עוד לא מותקן בענן – שקט */ }
  }, 500);
  if (sb && sb.auth) sb.auth.onAuthStateChange(ev => { if (ev === "SIGNED_OUT") { ME = null; EMPS = null; ACC = null; applyAccessMode(); BELL_SEEN = null; const bl = $("#tmBell"); if (bl) bl.remove(); kioskLogout(true); document.body.classList.remove("tm-kiosk-on"); } });
})();
