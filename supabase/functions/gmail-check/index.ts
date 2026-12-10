import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import * as XLSX from "npm:xlsx@0.18.5";

// Read-only Gmail intake scanner. It never marks mail read, sends mail, or edits Gmail labels.
const env = (key: string) => (Deno.env.get(key) || "").trim();
const SENDER = env("GMAIL_SENDER").toLowerCase();
const ORIGINS = new Set(["https://kaurkai.github.io", "https://godo.tr", "https://www.godo.tr"]);
const KEY = "godo:gmail-intake";
const KEEP_DAYS = 90;
const MAX_ITEMS = 200;
const MAX_BODY_CHARS = 6000;
// Gmail kota tasarrufu: her çalışmada yalnızca değişen konuşmaları oku, uygulamadan gelen çağrıları 10 dakikada bir tara.
const MAX_THREADS_PER_RUN = 12;
const APP_MIN_INTERVAL_MS = 10 * 60 * 1000;
// Kurallı ayıklama her taramada çalışır. Claude analizi için ANTHROPIC_API_KEY gerekir.
const AI_KEY = env("ANTHROPIC_API_KEY");
const AI_MODEL = env("ANTHROPIC_MODEL") || "claude-haiku-5-5";
const AI_PER_RUN = 4;
const AI_TIME_BUDGET_MS = 70_000;
const MAX_ATTACH = 4, MAX_PDF_BYTES = 8 * 1024 * 1024, MAX_IMG_BYTES = 4 * 1024 * 1024, MAX_SHEET_CHARS = 30000;

function headers(origin: string) {
  return { ...(origin && ORIGINS.has(origin) ? { "Access-Control-Allow-Origin": origin } : {}),
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-godo-cron-secret",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin", "Content-Type": "application/json" };
}
function reply(body: unknown, status = 200, origin = "") {
  return new Response(JSON.stringify(body), { status, headers: headers(origin) });
}
function adminKey() {
  const legacy = env("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try { const keys = JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}"); return keys.default || Object.values(keys)[0] || ""; }
  catch { return ""; }
}
function decodeClaims(jwt: string) {
  const part = jwt.split(".")[1];
  if (!part) return {};
  const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
  const json = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(json, (c) => c.charCodeAt(0))));
}
const cleanHeader = (s: unknown) => String(s || "").replace(/[\r\n]/g, " ").trim();
const emailOf = (s: string) => (s.match(/<([^>]+)>/)?.[1] || s).trim().toLowerCase();
function constantTimeEqual(left: string, right: string) {
  const a = new TextEncoder().encode(left), b = new TextEncoder().encode(right);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
const decode64 = (s: string) => {
  const binary = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - s.length % 4) % 4));
  return new TextDecoder("utf-8", { fatal: false }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
};
function htmlText(html: string) {
  return html.replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?\s*>|<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">").replace(/&#39;|&apos;/gi, "'").replace(/&quot;/gi, '"').replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/[\t\u00a0 ]+/g, " ").replace(/\n\s+/g, "\n").trim();
}
type Part = { mimeType?: string; body?: { data?: string; attachmentId?: string; size?: number }; filename?: string; parts?: Part[] };
type Att = { filename: string; mimeType: string; attachmentId: string; size: number };
function collectAttachments(part: Part, out: Att[]) {
  if (part.filename && part.body?.attachmentId) out.push({ filename: part.filename, mimeType: String(part.mimeType || ""), attachmentId: part.body.attachmentId, size: Number(part.body.size || 0) });
  for (const child of part.parts || []) collectAttachments(child, out);
}
function readParts(part: Part, out: { plain: string[]; html: string[]; files: string[] }) {
  if (part.filename) out.files.push(part.filename);
  if (part.body?.data) {
    const text = decode64(part.body.data);
    if (part.mimeType === "text/plain") out.plain.push(text);
    if (part.mimeType === "text/html") out.html.push(text);
  }
  for (const child of part.parts || []) readParts(child, out);
}
function isQuoteRequest(subject: string, body: string) {
  const text = (subject + "\n" + body).normalize("NFKC").toLocaleLowerCase("tr-TR");
  return /\b(teklif|fiyat|fiyatlandırma|teklif talebi|teklifinizi|quotation|quote request|request (?:for )?(?:a )?quote|please quote|pricing|price request|price quote|price|rfq)\b/i.test(text);
}
async function googleAccessToken() {
  const res = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("GMAIL_CLIENT_ID"), client_secret: env("GMAIL_CLIENT_SECRET"),
      refresh_token: env("GMAIL_REFRESH_TOKEN_READ"), grant_type: "refresh_token" }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error("Gmail okuma yetkisi yenilenemedi: " + (data.error || res.status));
  return String(data.access_token);
}
async function gmailJson(token: string, url: string) {
  const res = await fetch(url, { headers: { Authorization: "Bearer " + token } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("Gmail API isteği başarısız (" + res.status + "): " + (data.error?.message || "").slice(0, 240));
  return data;
}
function messageHeaders(msg: { payload?: { headers?: Array<{ name: string; value: string }> } }) {
  return Object.fromEntries((msg.payload?.headers || []).map((h) => [String(h.name).toLowerCase(), String(h.value)]));
}
async function scanInbox(token: string, seen: Record<string, string>) {
  const profile = await gmailJson(token, "https://gmail.googleapis.com/gmail/v1/users/me/profile");
  if (String(profile.emailAddress || "").toLowerCase() !== SENDER) throw new Error("Gmail okuma hesabı GMAIL_SENDER adresiyle eşleşmiyor.");
  const query = new URLSearchParams({ q: "in:inbox newer_than:90d -from:me {teklif fiyat fiyatlandırma quotation quote pricing price rfq}", maxResults: "60" });
  const listing = await gmailJson(token, "https://gmail.googleapis.com/gmail/v1/users/me/threads?" + query);
  const listed = (listing.threads || []) as Array<{ id: string; historyId?: string }>;
  const changed = listed.filter((t) => t.id && seen[t.id] !== String(t.historyId || "")).slice(0, MAX_THREADS_PER_RUN);
  const nextSeen: Record<string, string> = {};
  for (const t of listed) if (seen[t.id]) nextSeen[t.id] = seen[t.id];
  const found: Record<string, unknown>[] = [];
  for (const { id: threadId, historyId } of changed) {
    nextSeen[threadId] = String(historyId || "");
    const thread = await gmailJson(token, "https://gmail.googleapis.com/gmail/v1/users/me/threads/" + encodeURIComponent(threadId) + "?format=full");
    const messages = thread.messages || [];
    if (!messages.length) continue;
    const mapped = messages.map((m: { id: string; internalDate?: string; payload?: Part; snippet?: string }) => {
      const h = messageHeaders(m);
      const parts = { plain: [] as string[], html: [] as string[], files: [] as string[] };
      if (m.payload) readParts(m.payload, parts);
      const body = (parts.plain.join("\n") || parts.html.map(htmlText).join("\n") || String(m.snippet || "")).slice(0, MAX_BODY_CHARS);
      return { id: m.id, date: Number(m.internalDate || 0), from: cleanHeader(h.from), fromEmail: emailOf(h.from || ""),
        mailingList: Boolean(h["list-unsubscribe"] || h["list-id"]), to: cleanHeader(h.to), subject: cleanHeader(h.subject), messageId: cleanHeader(h["message-id"]), body,
        files: [...new Set(parts.files)].slice(0, 20) };
    }).sort((a: { date: number }, b: { date: number }) => a.date - b.date);
    const latest = mapped[mapped.length - 1];
    if (!latest || !latest.fromEmail || latest.fromEmail === SENDER || !latest.messageId) continue;
    const request = mapped.filter((m: { fromEmail: string }) => m.fromEmail !== SENDER).at(-1);
    if (!request || !isQuoteRequest(request.subject, request.body)) continue;
    found.push({ id: request.messageId, threadId, messageId: request.messageId, from: request.from, fromEmail: request.fromEmail,
      subject: request.subject, date: new Date(request.date || Date.now()).toISOString(), text: request.body,
      attachments: request.files, mailingList: request.mailingList, gmailUrl: "https://mail.google.com/mail/u/0/#all/" + encodeURIComponent(threadId),
      isQuoteRequest: true, status: "new" });
  }
  return { found, seen: nextSeen, pending: listed.filter((t) => t.id && nextSeen[t.id] !== String(t.historyId || "")).length };
}
type IntakeItem = Record<string, unknown>;

function rejectionByRule(item: IntakeItem, supplierEmails: Set<string>) {
  const sender = String(item.fromEmail || "").toLowerCase();
  const subject = String(item.subject || "").normalize("NFKC").toLocaleLowerCase("tr-TR");
  const current = String(item.text || "").split(/^(?:>|-{2,}\s*(?:original message|iletilen mesaj)|on .+ wrote:|kimden:|from:)/im, 1)[0]
    .normalize("NFKC").toLocaleLowerCase("tr-TR");
  const reject = (category: string, reason: string) => ({ is_request: false, category, reason, source: "rule" });
  if (/^(?:no[._-]?reply|do[._-]?not[._-]?reply|mailer-daemon|postmaster)(?:[+._-][^@]*)?@/.test(sender) ||
      /@(?:accounts\.google\.com|workspace\.google\.com|accountprotection\.microsoft\.com)$/.test(sender))
    return reject("notification", "Gönderen adresi otomatik sistem bildirimine ait.");
  if (item.mailingList && /(?<![\p{L}\p{N}])(?:bülten(?:i|ler|leri)?|newsletter|kampanya(?:sı|lar|ları)?|campaign|unsubscribe|abonelikten çık)(?![\p{L}\p{N}])/iu.test(subject + "\n" + current))
    return reject("marketing", "Posta listesi üstbilgisi ve bülten veya kampanya ibaresi var.");
  if (/\b(?:rfq|please (?:quote|provide (?:a |your )?quote)|request for quotation|quote request|teklif talebi|fiyat talebi|(?:fiyat|teklif)(?:ınızı|inizi)?\s+(?:verebilir|gönderebilir|iletebilir|alabilir)|teklifinizi rica|fiyatınızı rica)\b/iu.test(subject + "\n" + current))
    return null;
  if (/^(?:e[- ]?fatura|e[- ]?arşiv fatura(?:sı)?|fatura(?:nız)?|ekstre|hesap ekstresi|invoice|account statement|ödeme dekontu)(?:[\s:#\-–]|$)/iu.test(subject))
    return reject("invoice_payment", "Konu satırı fatura, ekstre veya ödeme bildirimiyle başlıyor.");
  if (supplierEmails.has(sender) &&
      /\b(?:teklifimiz|fiyat teklifimiz|fiyat listemiz|our (?:quote|quotation|price list))\b/iu.test(subject + "\n" + current))
    return reject("supplier_offer", "Kayıtlı tedarikçi kendi teklifini veya fiyat listesini gönderdi.");
  return null;
}

async function supplierContacts(admin: ReturnType<typeof createClient>, userId: string) {
  const { data, error } = await admin.from("kv_store").select("value").eq("user_id", userId).eq("key", "godo:suppliers").maybeSingle();
  if (error) throw new Error("Matrix tedarikçi kayıtları okunamadı.");
  const suppliers = JSON.parse(data?.value || "[]");
  const emails = new Set<string>();
  for (const supplier of Array.isArray(suppliers) ? suppliers : []) {
    for (const contact of Array.isArray(supplier?.contacts) ? supplier.contacts : []) {
      const email = String(contact?.email || "").trim().toLowerCase();
      if (email) emails.add(email);
    }
  }
  return emails;
}

function applyRejectionRules(items: IntakeItem[], supplierEmails: Set<string>) {
  let rejected = 0;
  for (const item of items) {
    if (item.status !== "new" || item.quoteId || item.ai) continue;
    const result = rejectionByRule(item, supplierEmails);
    if (!result) continue;
    item.ai = result;
    delete item.aiError;
    rejected++;
  }
  return rejected;
}

// ---------- Talep ajanı ----------
const AI_TOOL = {
  name: "record_analysis",
  description: "E-postanın analiz sonucunu kaydet.",
  input_schema: {
    type: "object",
    properties: {
      is_request: { type: "boolean", description: "Bir müşterinin Godo'dan fiyat/teklif istediği gerçek bir talep (veya mevcut bir teklif talebinin devamı/revizyonu) ise true." },
      category: { type: "string", enum: ["customer_rfq", "followup", "order", "supplier_offer", "invoice_payment", "notification", "marketing", "other"] },
      reason: { type: "string", description: "Sınıflandırmanın tek cümlelik gerekçesi (Türkçe)." },
      summary: { type: "string", description: "Talebin en fazla iki cümlelik Türkçe özeti." },
      company: { type: "string", description: "Talep eden firmanın adı (imza, alan adı veya metinden). Bilinmiyorsa boş." },
      contact_name: { type: "string" }, contact_email: { type: "string" }, contact_phone: { type: "string" },
      deadline: { type: "string", description: "Teklifin veya teslimatın istendiği tarih, YYYY-AA-GG. Yoksa boş." },
      urgency: { type: "string", enum: ["low", "normal", "high"] },
      items: { type: "array", description: "Fiyatı istenen kalemler; e-posta metni ve eklerden.", items: { type: "object", properties: {
        code: { type: "string", description: "Üretici sipariş kodu, metindeki gibi (örn. 6ES7214-1AG40-0XB0). Yoksa boş." },
        description: { type: "string" }, brand: { type: "string" },
        qty: { type: "number", description: "Adet; belirtilmemişse 0." }, unit: { type: "string" },
        source: { type: "string", enum: ["body", "attachment"] } }, required: ["code", "description", "qty"] } },
      notes: { type: "string", description: "Teklifi hazırlayan için önemli notlar (alternatif kabul, sertifika, teslim yeri vb.)." },
    },
    required: ["is_request", "category", "reason", "summary", "items"],
  },
};
const AI_SYSTEM = `Sen Godo Endüstriyel Otomasyon'un (İzmir; Siemens, Phoenix Contact, Wittenstein, Bonfiglioli, Festo, SICK, Birtaş, Lapp, EAE ürünleri satan endüstriyel otomasyon tedarikçisi ve proje firması) gelen kutusundaki e-postaları ayıklayan asistansın.
Görevin: e-postanın bir MÜŞTERİNİN Godo'dan fiyat/teklif istediği gerçek bir talep olup olmadığına karar vermek ve talebi teklif hazırlanabilecek şekilde yapılandırmak.
- is_request=true yalnızca: müşteri ürün/hizmet için fiyat, teklif, fiyat revizyonu istiyorsa ya da mevcut bir teklif talebine yeni kalem/adet/soru ekliyorsa (category followup).
- is_request=false: Godo'ya TEDARİKÇİNİN gönderdiği teklif/fiyat (supplier_offer), sipariş/PO (order), fatura/ödeme/ekstre (invoice_payment), sistem bildirimleri, Google/Microsoft hesap mailleri (notification), bülten/kampanya/reklam (marketing), diğer her şey.
- Godo'nun kendi gönderdiği mesajlar konuşma geçmişinde "GODO" olarak işaretlidir; analiz edilecek mesaj en son dış mesajdır.
- Kalemleri hem e-posta metninden hem eklerden (PDF, Excel, görsel) çıkar. Sipariş kodunu metinde yazıldığı gibi koru, uydurma. Adet yoksa 0 yaz.
- Firma adını imzadan, alan adından veya ekteki antetten çıkar. Tüm metin alanları Türkçe olsun.
Sonucu yalnızca record_analysis aracıyla bildir.`;
const toStd64 = (s: string) => s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - s.length % 4) % 4);
async function attachmentBlocks(token: string, gmailId: string, atts: Att[]) {
  const blocks: unknown[] = [], notes: string[] = [];
  for (const a of atts.slice(0, MAX_ATTACH)) {
    const name = a.filename, low = name.toLowerCase(), mt = a.mimeType.toLowerCase();
    const isPdf = mt === "application/pdf" || low.endsWith(".pdf");
    const isSheet = /\.(xlsx|xlsm|xls|csv)$/.test(low) || mt.includes("spreadsheet") || mt.includes("ms-excel") || mt === "text/csv";
    const isImg = /^image\/(png|jpe?g|gif|webp)$/.test(mt);
    if (!isPdf && !isSheet && !isImg) { notes.push(name + " (okunmadı: desteklenmeyen tür)"); continue; }
    if ((isPdf && a.size > MAX_PDF_BYTES) || (isImg && a.size > MAX_IMG_BYTES) || a.size > 15 * 1024 * 1024) { notes.push(name + " (okunmadı: çok büyük)"); continue; }
    try {
      const data = await gmailJson(token, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(gmailId)}/attachments/${encodeURIComponent(a.attachmentId)}`);
      const b64 = toStd64(String(data.data || ""));
      if (isPdf) { blocks.push({ type: "text", text: `Ek: ${name}` }, { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64 } }); }
      else if (isImg) { blocks.push({ type: "text", text: `Ek (görsel): ${name}` }, { type: "image", source: { type: "base64", media_type: mt === "image/jpg" ? "image/jpeg" : mt, data: b64 } }); }
      else {
        const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const wb = low.endsWith(".csv") ? XLSX.read(new TextDecoder().decode(bin), { type: "string" }) : XLSX.read(bin, { type: "array" });
        let csv = "";
        for (const sn of wb.SheetNames.slice(0, 5)) csv += `--- Sayfa: ${sn} ---\n` + XLSX.utils.sheet_to_csv(wb.Sheets[sn], { blankrows: false }) + "\n";
        blocks.push({ type: "text", text: `Ek (tablo): ${name}\n${csv.slice(0, MAX_SHEET_CHARS)}${csv.length > MAX_SHEET_CHARS ? "\n…(kısaltıldı)" : ""}` });
      }
    } catch (e) { notes.push(name + " (okunamadı: " + (e instanceof Error ? e.message : "hata").slice(0, 80) + ")"); }
  }
  return { blocks, notes };
}
async function analyzeItem(token: string, item: Record<string, unknown>) {
  const thread = await gmailJson(token, "https://gmail.googleapis.com/gmail/v1/users/me/threads/" + encodeURIComponent(String(item.threadId)) + "?format=full");
  const msgs = (thread.messages || []) as Array<{ id: string; internalDate?: string; payload?: Part; snippet?: string }>;
  const view = msgs.map((m) => {
    const h = messageHeaders(m as never); const parts = { plain: [] as string[], html: [] as string[], files: [] as string[] };
    if (m.payload) readParts(m.payload, parts);
    const atts: Att[] = []; if (m.payload) collectAttachments(m.payload, atts);
    return { id: m.id, date: Number(m.internalDate || 0), from: cleanHeader(h.from), fromEmail: emailOf(h.from || ""), messageId: cleanHeader(h["message-id"]),
      subject: cleanHeader(h.subject), body: (parts.plain.join("\n") || parts.html.map(htmlText).join("\n") || String(m.snippet || "")), atts };
  }).sort((a, b) => a.date - b.date);
  const target = view.find((m) => m.messageId === item.messageId) || view.filter((m) => m.fromEmail !== SENDER).at(-1);
  if (!target) throw new Error("Mesaj bulunamadı.");
  const history = view.filter((m) => m !== target && m.date <= target.date).slice(-4)
    .map((m) => `[${m.fromEmail === SENDER ? "GODO" : m.from}] ${new Date(m.date).toISOString().slice(0, 10)}\n${m.body.slice(0, 1500)}`).join("\n\n");
  const { blocks, notes } = await attachmentBlocks(token, target.id, target.atts);
  const text = `${history ? "KONUŞMA GEÇMİŞİ (eskiden yeniye):\n" + history + "\n\n" : ""}ANALİZ EDİLECEK MESAJ\nKimden: ${target.from}\nTarih: ${new Date(target.date).toISOString()}\nKonu: ${target.subject}\nEkler: ${target.atts.map((a) => a.filename).join(", ") || "yok"}${notes.length ? "\nOkunamayan ekler: " + notes.join("; ") : ""}\n\n${target.body.slice(0, 12000)}`;
  const res = await fetch("https://api.anthropic.com/v1/messages", { method: "POST",
    headers: { "x-api-key": AI_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: AI_MODEL, max_tokens: 4096, system: AI_SYSTEM, tools: [AI_TOOL], tool_choice: { type: "tool", name: "record_analysis" },
      messages: [{ role: "user", content: [...blocks, { type: "text", text }] }] }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("Claude API (" + res.status + "): " + String(data?.error?.message || "").slice(0, 200));
  const out = (data.content || []).find((c: { type: string }) => c.type === "tool_use")?.input;
  if (!out || typeof out.is_request !== "boolean") throw new Error("Ajan yanıtı okunamadı.");
  return { ...out, model: AI_MODEL, at: new Date().toISOString(), unreadAttachments: notes };
}
async function runAgent(token: string, items: Record<string, unknown>[]) {
  if (!AI_KEY) return 0;
  const started = Date.now(); let done = 0;
  const queue = items.filter((i) => i.status === "new" && !i.ai && Number(i.aiTries || 0) < 3).slice(0, AI_PER_RUN);
  for (const item of queue) {
    if (Date.now() - started > AI_TIME_BUDGET_MS) break;
    try { item.ai = await analyzeItem(token, item); delete item.aiError; done++; }
    catch (e) { item.aiTries = Number(item.aiTries || 0) + 1; item.aiError = e instanceof Error ? e.message : String(e); }
  }
  return done;
}
function mergeIntake(previous: Record<string, unknown>[], incoming: Record<string, unknown>[]) {
  const byMessage = new Map(previous.map((item) => [String(item.messageId || item.id), item]));
  for (const fresh of incoming) {
    const id = String(fresh.messageId || fresh.id);
    const old = byMessage.get(id);
    byMessage.set(id, old ? { ...fresh, ...old, text: fresh.text, subject: fresh.subject, from: fresh.from, fromEmail: fresh.fromEmail,
      messageId: fresh.messageId, date: fresh.date, attachments: fresh.attachments, mailingList: fresh.mailingList } : fresh);
  }
  const cutoff = Date.now() - KEEP_DAYS * 86400000;
  return [...byMessage.values()].filter((item) => Date.parse(String(item.date || "")) >= cutoff)
    .sort((a, b) => Date.parse(String(b.date || "")) - Date.parse(String(a.date || ""))).slice(0, MAX_ITEMS);
}
type IntakeState = { checkedAt?: string; items?: IntakeItem[]; seen?: Record<string, string> };

async function readIntake(admin: ReturnType<typeof createClient>, userId: string) {
  const { data: row, error } = await admin.from("kv_store").select("value,updated_at").eq("user_id", userId).eq("key", KEY).maybeSingle();
  if (error) throw new Error("Gelen kutusu durumu okunamadı: " + error.message);
  return { row, state: JSON.parse(row?.value || "{}") as IntakeState };
}

async function updateIntake(admin: ReturnType<typeof createClient>, userId: string, change: (current: IntakeState) => IntakeState) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { row, state } = await readIntake(admin, userId);
    const next = change(state);
    if (next === state) return state;
    const value = JSON.stringify(next);
    if (row) {
      const { data, error } = await admin.from("kv_store").update({ value }).eq("user_id", userId).eq("key", KEY)
        .eq("updated_at", row.updated_at).select("updated_at");
      if (error) throw new Error("Gmail talepleri Matrix'e kaydedilemedi: " + error.message);
      if (data?.length) return next;
    } else {
      const { error } = await admin.from("kv_store").insert({ user_id: userId, key: KEY, value });
      if (!error) return next;
      if (error.code !== "23505") throw new Error("Gmail talepleri Matrix'e kaydedilemedi: " + error.message);
    }
  }
  throw new Error("Gmail talepleri eşzamanlı olarak güncellendi. Tarama tekrar denenebilir.");
}

async function getIdentity(req: Request, admin: ReturnType<typeof createClient>) {
  const cronSecret = env("GMAIL_MONITOR_CRON_SECRET");
  const supplied = req.headers.get("x-godo-cron-secret") || "";
  if (cronSecret && supplied && constantTimeEqual(supplied, cronSecret)) {
    const { data: owners, error } = await admin.from("campaigns").select("user_id");
    const ownerIds = [...new Set((owners || []).map((row: { user_id?: string }) => row.user_id).filter(Boolean))] as string[];
    if (error || ownerIds.length !== 1) throw new Error("Düzenli Gmail kontrolü için tek Matrix kampanya hesabı belirlenemedi.");
    const { data, error: userError } = await admin.auth.admin.getUserById(ownerIds[0]);
    if (userError || !data.user) throw new Error("Düzenli tarama için Matrix kullanıcı hesabı doğrulanamadı.");
    return { userId: ownerIds[0], cron: true };
  }
  const authorization = req.headers.get("authorization") || "";
  const jwt = authorization.replace(/^Bearer\s+/i, "");
  if (!jwt || jwt === authorization) throw new Error("Matrix oturumu doğrulanamadı.");
  const { data, error } = await admin.auth.getUser(jwt);
  if (error || !data.user) throw new Error("Matrix oturumu geçersiz veya süresi dolmuş.");
  let claims: Record<string, unknown> = {};
  try { claims = decodeClaims(jwt); } catch { /* getUser verified the token */ }
  if (claims.aal !== "aal2") throw new Error("Gmail taleplerini okumak için iki adımlı doğrulama gerekli.");
  return { userId: data.user.id, cron: false };
}
Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") || "";
  if (origin && !ORIGINS.has(origin)) return new Response("Origin not allowed", { status: 403 });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: headers(origin) });
  if (req.method !== "POST") return reply({ ok: false, error: "Yalnızca POST desteklenir." }, 405, origin);
  try {
    if (!env("SUPABASE_URL") || !adminKey()) throw new Error("Supabase sunucu ayarları eksik.");
    if (!SENDER || !env("GMAIL_CLIENT_ID") || !env("GMAIL_CLIENT_SECRET") || !env("GMAIL_REFRESH_TOKEN_READ"))
      throw new Error("Gmail okuma ayarları eksik. GMAIL_REFRESH_TOKEN_READ secret gerekli.");
    const admin = createClient(env("SUPABASE_URL"), adminKey(), { auth: { persistSession: false } });
    const identity = await getIdentity(req, admin);
    const { state: stored } = await readIntake(admin, identity.userId);
    const lastAt = Date.parse(stored.checkedAt || "") || 0;
    if (!identity.cron && Date.now() - lastAt < APP_MIN_INTERVAL_MS)
      return reply({ ok: true, checkedAt: stored.checkedAt, found: 0, items: stored.items || [], cached: true, agent: !!AI_KEY }, 200, origin);
    const token = await googleAccessToken();
    const scan = await scanInbox(token, stored.seen || {});
    const suppliers = await supplierContacts(admin, identity.userId);
    const checkedAt = new Date().toISOString();
    let rejectedByRules = 0;
    const scanned = await updateIntake(admin, identity.userId, (current) => {
      if (current.checkedAt !== stored.checkedAt && current.checkedAt) return current;
      const items = mergeIntake(current.items || [], scan.found);
      rejectedByRules = applyRejectionRules(items, suppliers);
      return { ...current, checkedAt, items, seen: scan.seen };
    });
    if (scanned.checkedAt !== checkedAt)
      return reply({ ok: true, checkedAt: scanned.checkedAt, found: 0, items: scanned.items || [], cached: true, agent: !!AI_KEY }, 200, origin);

    const analyzedItems = (scanned.items || []).map((item) => ({ ...item }));
    const analyzed = await runAgent(token, analyzedItems);
    const updates = new Map(analyzedItems.filter((item, i) => item.ai !== scanned.items?.[i]?.ai || item.aiTries !== scanned.items?.[i]?.aiTries)
      .map((item) => [item.messageId, item]));
    const result = updates.size ? await updateIntake(admin, identity.userId, (current) => ({
      ...current,
      items: (current.items || []).map((item) => {
        const analysis = updates.get(item.messageId);
        if (!analysis || item.status !== "new" || item.quoteId || item.ai || (!analysis.ai && Number(item.aiTries || 0) >= Number(analysis.aiTries || 0))) return item;
        if (analysis.ai) {
          const updated: IntakeItem = { ...item, ai: analysis.ai };
          delete updated.aiError;
          return updated;
        }
        return { ...item, aiTries: analysis.aiTries, aiError: analysis.aiError };
      }),
    })) : scanned;
    return reply({ ok: true, checkedAt: result.checkedAt, found: scan.found.length, pending: scan.pending, rejectedByRules, analyzed, agent: !!AI_KEY, items: result.items || [] }, 200, origin);
  } catch (error) {
    return reply({ ok: false, error: error instanceof Error ? error.message : "Gmail kontrolü başarısız." }, 400, origin);
  }
});
