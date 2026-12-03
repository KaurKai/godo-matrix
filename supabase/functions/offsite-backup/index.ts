import { createClient } from "npm:@supabase/supabase-js@2.45.4";

// Godo Matrix dış yedek: Supabase'teki son tam yedeği her gece Furkan'ın kendi
// Gmail kutusuna .json.gz eki olarak gönderir (Supabase'ten bağımsız ikinci kopya).
//  - Zamanlayıcı: x-offsite-backup-secret başlığı (Vault sırrı) ile çağırır.
//  - Uygulama: oturum açmış kullanıcı (aal2) "Şimdi e-postayla gönder" ile çağırır.
// Gizli değerler Supabase Secrets/Vault'tan okunur; hiçbiri yanıt olarak döndürülmez.

const env = (k: string) => (Deno.env.get(k) || "").trim();
const SENDER = env("GMAIL_SENDER");
const ORIGINS = new Set(["https://kaurkai.github.io", "https://godo.tr", "https://www.godo.tr"]);
const cors = (o: string) => ({
  ...(ORIGINS.has(o) ? { "Access-Control-Allow-Origin": o } : {}),
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  Vary: "Origin",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
});
const json = (b: unknown, o: string, s = 200) => new Response(JSON.stringify(b), { status: s, headers: cors(o) });

function adminKey() {
  const legacy = env("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try { const m = JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}"); return String(m.default || Object.values(m)[0] || ""); } catch { return ""; }
}
const SB = () => createClient(env("SUPABASE_URL"), adminKey(), { auth: { persistSession: false } });
function claims(t: string) {
  try { const p = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p + "=".repeat((4 - p.length % 4) % 4)), (c) => c.charCodeAt(0)))); } catch { return {}; }
}

const b64 = (bytes: Uint8Array) => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); };
const b64utf8 = (t: string) => b64(new TextEncoder().encode(t));
const wrap76 = (s: string) => s.replace(/.{1,76}/g, (m) => m + "\r\n").trimEnd();
const hdr = (t: string) => /^[\x20-\x7e]*$/.test(t) ? t : "=?UTF-8?B?" + b64utf8(t) + "?=";
const b64url = (ascii: string) => btoa(ascii).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function gzip(text: string) {
  const cs = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(cs).arrayBuffer());
}
function mime(to: string, subject: string, text: string, files: { name: string; bytes: Uint8Array }[]) {
  const mx = "mx_" + crypto.randomUUID().replace(/-/g, "");
  const parts = [`--${mx}`, 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", wrap76(b64utf8(text))];
  for (const f of files) parts.push(`--${mx}`, `Content-Type: application/gzip; name="${f.name}"`, `Content-Disposition: attachment; filename="${f.name}"`, "Content-Transfer-Encoding: base64", "", wrap76(b64(f.bytes)));
  parts.push(`--${mx}--`, "");
  return [`From: ${hdr("Godo Matrix Yedek")} <${SENDER}>`, `To: ${to}`, `Subject: ${hdr(subject)}`, `Message-ID: <${crypto.randomUUID()}@godo.tr>`, "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${mx}"`].join("\r\n") + "\r\n\r\n" + parts.join("\r\n");
}
async function gmailSend(raw: string) {
  const t = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("GMAIL_CLIENT_ID"), client_secret: env("GMAIL_CLIENT_SECRET"), refresh_token: env("GMAIL_REFRESH_TOKEN_SEND"), grant_type: "refresh_token" }) });
  const tj = await t.json().catch(() => ({}));
  if (!t.ok || !tj.access_token) throw new Error("Google yetkisi alınamadı: " + (tj.error || t.status));
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: "Bearer " + tj.access_token, "Content-Type": "application/json" }, body: JSON.stringify({ raw: b64url(raw) }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Gmail gönderim hatası: " + (j.error?.message || r.status));
  return String(j.id || "");
}

const fmtTR = (iso: string) => new Date(iso).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" });
const dayTR = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Europe/Istanbul" });

async function sendFor(sb: ReturnType<typeof SB>, userId: string, kind: string, minRows = 0) {
  const { data: bk, error } = await sb.from("kv_backups").select("id,created_at,kind,row_count,size_bytes,data").eq("user_id", userId).order("id", { ascending: false }).limit(1).maybeSingle();
  if (error || !bk) throw new Error("Gönderilecek yedek bulunamadı.");
  if (Number(bk.row_count) < minRows) return null;
  const { data: docs } = await sb.from("e_documents").select("*").eq("user_id", userId);
  const day = dayTR(bk.created_at);
  const kvFile = await gzip(JSON.stringify({ format: "godo-matrix-backup", version: 1, createdAt: bk.created_at, kind: bk.kind, rowCount: bk.row_count, data: bk.data }));
  const edFile = await gzip(JSON.stringify({ format: "godo-matrix-edocuments", createdAt: new Date().toISOString(), rows: docs || [] }));
  const text = [
    "Godo Matrix otomatik dış yedeği.",
    "",
    `Yedek zamanı: ${fmtTR(bk.created_at)} (${bk.kind === "daily" ? "gece yedeği" : bk.kind})`,
    `Kayıt sayısı: ${bk.row_count} · ham boyut ${(Number(bk.size_bytes) / 1048576).toFixed(1)} MB`,
    `e-Belge kaydı: ${(docs || []).length}`,
    "",
    "Geri yükleme: Matrix › Ayarlar › Yedekler › \"Dosyadan geri yükle\" ile .json.gz dosyasını doğrudan seçebilirsin.",
    "Bu e-posta silinmediği sürece Supabase hesabından bağımsız bir kopya olarak durur.",
  ].join("\n");
  const raw = mime(SENDER, `Godo Matrix yedeği ${day}`, text, [
    { name: `godo-matrix-yedek-${day}.json.gz`, bytes: kvFile },
    { name: `godo-matrix-ebelgeler-${day}.json.gz`, bytes: edFile },
  ]);
  const id = await gmailSend(raw);
  await sb.from("offsite_backup_log").insert({ user_id: userId, backup_id: bk.id, kind, ok: true, bytes: kvFile.length + edFile.length, gmail_id: id });
  return { backupId: bk.id, bytes: kvFile.length + edFile.length, rows: bk.row_count };
}

Deno.serve(async (req) => {
  const o = req.headers.get("origin") || "";
  if (o && !ORIGINS.has(o)) return new Response("Origin not allowed", { status: 403 });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(o) });
  if (req.method !== "POST") return json({ ok: false, error: "Yalnızca POST." }, o, 405);
  if (!SENDER) return json({ ok: false, error: "Gönderici e-posta tanımlı değil." }, o, 500);
  const sb = SB();
  const secret = req.headers.get("x-offsite-backup-secret");
  if (secret) {
    const { data, error } = await sb.rpc("verify_offsite_backup_secret", { p_candidate: secret });
    if (error || data !== true) return json({ ok: false, error: "Zamanlayıcı doğrulanamadı." }, o, 401);
    const { data: users } = await sb.from("allowed_signups").select("email");
    const allowed = new Set((users || []).map((u: { email: string }) => String(u.email).toLowerCase()));
    const { data: list } = await sb.auth.admin.listUsers({ perPage: 200 });
    const results: unknown[] = [];
    for (const u of list?.users || []) {
      if (!u.email || !allowed.has(u.email.toLowerCase())) continue;
      try { const r = await sendFor(sb, u.id, "cron", 10); if (r) results.push({ ok: true, ...r }); }
      catch (e) {
        const msg = e instanceof Error ? e.message : "hata";
        await sb.from("offsite_backup_log").insert({ user_id: u.id, kind: "cron", ok: false, error: msg.slice(0, 300) });
        results.push({ ok: false });
      }
    }
    return json({ ok: true, count: results.length }, o);
  }
  const tok = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!tok) return json({ ok: false, error: "Matrix oturumu gerekli." }, o, 401);
  const { data: ud, error: ue } = await sb.auth.getUser(tok);
  if (ue || !ud.user) return json({ ok: false, error: "Matrix oturumu geçersiz." }, o, 401);
  if (claims(tok).aal !== "aal2") return json({ ok: false, error: "İki adımlı doğrulama gerekli." }, o, 403);
  try { return json({ ok: true, ...(await sendFor(sb, ud.user.id, "manual")) }, o); }
  catch (e) {
    const msg = e instanceof Error ? e.message : "hata";
    await sb.from("offsite_backup_log").insert({ user_id: ud.user.id, kind: "manual", ok: false, error: msg.slice(0, 300) });
    return json({ ok: false, error: msg }, o, 500);
  }
});
