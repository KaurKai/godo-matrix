import { createClient } from "npm:@supabase/supabase-js@2.45.4";
// Alacak hatırlatma maili: oturum açmış (aal2) kullanıcının onayladığı maili GMAIL_SENDER adresinden gönderir.
const env = (k: string) => (Deno.env.get(k) || "").trim();
const SENDER = env("GMAIL_SENDER");
// Hatırlatmalar muhasebe adresinden gider (Gmail'de "Farklı adresten gönder" takma adı olmalı), yetkili kişi CC'de.
const FROM = env("DUNNING_FROM") || "muhasebe@godo.tr";
const CC = env("DUNNING_CC") || "furkan.ozbent@godo.tr";
const ORIGINS = new Set(["https://kaurkai.github.io", "https://godo.tr", "https://www.godo.tr"]);
const cors = (o: string) => ({ ...(ORIGINS.has(o) ? { "Access-Control-Allow-Origin": o } : {}), "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin", "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
const json = (b: unknown, o: string, s = 200) => new Response(JSON.stringify(b), { status: s, headers: cors(o) });
function adminKey() { const l = env("SUPABASE_SERVICE_ROLE_KEY"); if (l) return l; try { const m = JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}"); return String(m.default || Object.values(m)[0] || ""); } catch { return ""; } }
function claims(t: string) { try { const p = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p + "=".repeat((4 - p.length % 4) % 4)), (c) => c.charCodeAt(0)))); } catch { return {}; } }
const b64 = (bytes: Uint8Array) => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); };
const b64utf8 = (t: string) => b64(new TextEncoder().encode(t));
const wrap76 = (s: string) => s.replace(/.{1,76}/g, (m) => m + "\r\n").trimEnd();
const hdr = (t: string) => /^[\x20-\x7e]*$/.test(t) ? t : "=?UTF-8?B?" + b64utf8(t) + "?=";
const b64url = (ascii: string) => btoa(ascii).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

Deno.serve(async (req) => {
  const o = req.headers.get("origin") || "";
  if (o && !ORIGINS.has(o)) return new Response("Origin not allowed", { status: 403 });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(o) });
  if (req.method !== "POST") return json({ ok: false, error: "Yalnızca POST." }, o, 405);
  try {
    const tok = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!tok) return json({ ok: false, error: "Matrix oturumu gerekli." }, o, 401);
    const sb = createClient(env("SUPABASE_URL"), adminKey(), { auth: { persistSession: false } });
    const { data: ud, error: ue } = await sb.auth.getUser(tok);
    if (ue || !ud.user) return json({ ok: false, error: "Matrix oturumu geçersiz." }, o, 401);
    if (claims(tok).aal !== "aal2") return json({ ok: false, error: "İki adımlı doğrulama gerekli." }, o, 403);
    if (!SENDER) return json({ ok: false, error: "Gönderici e-posta tanımlı değil." }, o, 500);
    const body = await req.json().catch(() => ({}));
    const to = String(body.to || "").trim(), subject = String(body.subject || "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
    const html = String(body.html || ""), text = String(body.text || "");
    if (!EMAIL.test(to)) return json({ ok: false, error: "Alıcı e-posta adresi geçersiz." }, o, 400);
    if (!subject || !html || html.length > 200000 || text.length > 50000) return json({ ok: false, error: "Mail içeriği geçersiz." }, o, 400);
    const mx = "mx_" + crypto.randomUUID().replace(/-/g, "");
    const raw = [`From: ${hdr(env("DUNNING_FROM_NAME") || "Muhasebe Sorumlusu")} <${FROM}>`, `To: ${to}`, ...(CC && CC.toLowerCase() !== to.toLowerCase() ? [`Cc: ${CC}`] : []), `Reply-To: ${FROM}`, `Subject: ${hdr(subject)}`, `Message-ID: <${crypto.randomUUID()}@godo.tr>`, "MIME-Version: 1.0", `Content-Type: multipart/alternative; boundary="${mx}"`].join("\r\n") + "\r\n\r\n" +
      [`--${mx}`, 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", wrap76(b64utf8(text || subject)),
       `--${mx}`, 'Content-Type: text/html; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", wrap76(b64utf8(`<!DOCTYPE html><html><body>${html}</body></html>`)), `--${mx}--`, ""].join("\r\n");
    const t = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: env("GMAIL_CLIENT_ID"), client_secret: env("GMAIL_CLIENT_SECRET"), refresh_token: env("GMAIL_REFRESH_TOKEN_SEND"), grant_type: "refresh_token" }) });
    const tj = await t.json().catch(() => ({}));
    if (!t.ok || !tj.access_token) return json({ ok: false, error: "Gmail bağlantısı kopuk (" + (tj.error || t.status) + "). Gmail yetkisi yenilenmeli." }, o, 502);
    const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: "Bearer " + tj.access_token, "Content-Type": "application/json" }, body: JSON.stringify({ raw: b64url(raw) }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return json({ ok: false, error: "Gmail gönderim hatası: " + (j.error?.message || r.status) }, o, 502);
    return json({ ok: true, id: String(j.id || ""), from: FROM, cc: CC }, o);
  } catch (e) { return json({ ok: false, error: e instanceof Error ? e.message : "Sunucu hatası." }, o, 500); }
});
