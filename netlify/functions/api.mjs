import { getStore } from "@netlify/blobs";
import { createHash, timingSafeEqual } from "node:crypto";
const store = () => getStore({ name: "site", consistency: "strong" });
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const sha = t => createHash("sha256").update(t).digest();
const empty = () => ({ total: 0, days: {}, sites: {} });

export default async (req) => {
  const path = new URL(req.url).pathname, s = store();
  if (path === "/data.js") {
    const c = (await s.get("config", { type: "json" })) || { theme: "auto" };
    const { updates = [], ...cfg } = c;
    return new Response(`window.SITE_CONFIG=${JSON.stringify(cfg)};window.SITE_UPDATES=${JSON.stringify(updates)};`,
      { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" } });
  }
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const text = await req.text();
  if (text.length > 200000) return json({ error: "size" }, 413);
  let body; try { body = JSON.parse(text); } catch { return json({ error: "json" }, 400); }

  if (path === "/api/msg") {
    const cut = (k, n) => String(body[k] || "").slice(0, n);
    if (body.bot || !cut("message", 9).trim()) return json({}, 400);
    if ((await s.list({ prefix: "msg/" })).blobs.length >= 500) return json({ error: "full" }, 507);
    await s.setJSON(`msg/${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, { type: cut("type", 20), name: cut("name", 80), contact: cut("contact", 120), message: cut("message", 3000), date: new Date().toISOString(), read: false });
    return json({ ok: true });
  }

  if (path === "/api/hit") {
    const host = String(body.host || "");
    if (host && !/^[a-z0-9.-]{3,80}$/.test(host)) return json({}, 400);
    for (let i = 0; i < 5; i++) {
      const cur = await s.getWithMetadata("stats", { type: "json" });
      const d = cur?.data || empty();
      if (host) { if (d.sites[host] || Object.keys(d.sites).length < 300) d.sites[host] = (d.sites[host] || 0) + 1; }
      else { const day = new Date().toISOString().slice(0, 10); if (["ar", "fr", "en"].includes(body.lang)) { d.langs ||= {}; d.langs[body.lang] = (d.langs[body.lang] || 0) + 1; } d.total++; d.days[day] = (d.days[day] || 0) + 1; }
      const r = await s.setJSON("stats", d, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
      if (r.modified) break;
    }
    return json({ ok: true });
  }

  const pass = process.env.ADMIN_PASSWORD || "";
  if (pass.length < 8) return json({ error: "setup" }, 503);
  if (!timingSafeEqual(sha(req.headers.get("x-password") || ""), sha(pass))) return json({ error: "auth" }, 401);
  if (body.action === "save") await s.setJSON("config", body.config);
  const id = String(body.id || "");
  if (id.startsWith("msg/") && body.action === "del") await s.delete(id);
  if (id.startsWith("msg/") && body.action === "read") { const m = await s.get(id, { type: "json" }); if (m) await s.setJSON(id, { ...m, read: true }); }
  const keys = (await s.list({ prefix: "msg/" })).blobs.map(b => b.key).sort().reverse().slice(0, 100);
  const messages = await Promise.all(keys.map(async k => ({ id: k, ...(await s.get(k, { type: "json" })) })));
  return json({ messages, config: (await s.get("config", { type: "json" })) || { theme: "auto" }, stats: (await s.get("stats", { type: "json" })) || empty() });
};
export const config = { path: ["/data.js", "/api/hit", "/api/msg", "/api/admin"], rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ["ip", "domain"] } };
