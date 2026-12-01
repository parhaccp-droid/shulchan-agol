/* שולחן עגול – Service Worker להתראות (Web Push). רק התראות: בלי מטמון ובלי עבודה בלי רשת.
   הפוש מגיע מפונקציית הקצה push כ-JSON: {title, body, url, tag, urgency}. */
"use strict";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : "" }; }
  const title = d.title || "שולחן עגול";
  const opts = {
    body: d.body || "",
    dir: "rtl",
    lang: "he",
    tag: d.tag || undefined,
    renotify: !!d.tag,
    requireInteraction: d.urgency === "now",     // תקלה מיידית נשארת עד שנוגעים בה
    silent: d.urgency === "summary",
    data: { url: typeof d.url === "string" && d.url.startsWith("#") ? d.url : "#team" },
  };
  e.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const hash = (e.notification.data && e.notification.data.url) || "#team";
  const target = self.registration.scope + hash;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of list) {
      if (c.url.startsWith(self.registration.scope)) {
        await c.focus();
        c.postMessage({ type: "team-open", url: hash });   // המסך עובר ל-hash (mod_team מאזין)
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});

// הדפדפן החליף מנוי – המסך ירשום מחדש בכניסה הבאה (team_push_subscribe). כאן רק מודיעים לחלונות פתוחים.
self.addEventListener("pushsubscriptionchange", (e) => {
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((list) => list.forEach((c) => c.postMessage({ type: "team-resubscribe" }))));
});
