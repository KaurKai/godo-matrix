import { createClient } from "npm:@supabase/supabase-js@2.45.4";

// Matrix'te hazırlanan satış faturasını Nilvera'da GİB'e gitmeyen bir taslak olarak açar,
// Nilvera'nın kendi görüntüsüyle önizletir ve yalnız kullanıcı onayıyla keser.
// Taslak kaydı (e_documents, status=draft) edocument-gateway "prepare" ile oluşturulur.
const env = (k: string) => (Deno.env.get(k) || "").trim();
const KEY = env("NILVERA_API_KEY");
const BASE = env("NILVERA_ENV").toLowerCase() === "test" ? "https://apitest.nilvera.com" : "https://api.nilvera.com";
const ORIGINS = new Set(["https://kaurkai.github.io", "https://godo.tr", "https://www.godo.tr"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const obj = (v: unknown): Record<string, any> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, any> : {};
const list = (p: any): any[] => Array.isArray(p) ? p : Array.isArray(p?.Content) ? p.Content : [];
const hdr = (o: string) => ({ ...(ORIGINS.has(o) ? { "Access-Control-Allow-Origin": o } : {}), "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin", "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
const reply = (b: unknown, o: string, s = 200) => new Response(JSON.stringify(b), { status: s, headers: hdr(o) });
function adminKey() { if (env("SUPABASE_SERVICE_ROLE_KEY")) return env("SUPABASE_SERVICE_ROLE_KEY"); try { const k = JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}"); return String(k.default || Object.values(k)[0] || ""); } catch { return ""; } }
function claims(t: string): Record<string, unknown> { try { const p = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p + "=".repeat((4 - p.length % 4) % 4)), c => c.charCodeAt(0)))); } catch { return {}; } }

async function nilvera(path: string, method = "GET", body?: unknown, accept = "application/json") {
  if (!KEY) throw new Error("Nilvera API anahtarı sunucuda tanımlı değil.");
  const r = await fetch(BASE + path, { method, headers: { Authorization: "Bearer " + KEY, Accept: accept, ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: "error", signal: AbortSignal.timeout(25000) });
  const raw = await r.text();
  if (accept !== "application/json") { if (!r.ok) throw Object.assign(new Error("Nilvera HTTP " + r.status), { status: r.status }); return raw; }
  let parsed: any = null; try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = raw; }
  if (!r.ok) { const e: any = new Error(String(parsed?.Message || parsed?.message || "Nilvera HTTP " + r.status).replace(/Bearer\s+\S+/g, "").slice(0, 300)); e.status = r.status; if (Array.isArray(parsed?.Errors)) e.nilveraErrors = parsed.Errors.slice(0, 12); throw e; }
  return parsed;
}
const LABELS: Record<string, string> = { "CompanyInfo.City": "Şirket ili", "CompanyInfo.District": "Şirket ilçesi", "CustomerInfo.City": "Alıcı ili", "CustomerInfo.District": "Alıcı ilçesi", CustomerAlias: "Alıcı posta kutusu etiketi", "InvoiceInfo.InvoiceSerieOrNumber": "Fatura seri ön eki", "CustomerInfo.TaxOffice": "Alıcı vergi dairesi", "CustomerInfo.TaxNumber": "Alıcı VKN/TCKN", "CustomerInfo.Address": "Alıcı adresi", "CompanyInfo.TaxOffice": "Şirket vergi dairesi", "CompanyInfo.Address": "Şirket adresi" };
function errText(e: unknown) {
  const l = (e as any)?.nilveraErrors;
  if (Array.isArray(l) && l.length) return l.map((x: any) => { const f = String(x?.Description || "").replace(/^(EInvoice|ArchiveInvoice)\./, ""); return (LABELS[f] || f || "Alan") + ": " + String(x?.Detail || x?.Message || "geçersiz"); }).join(" · ").slice(0, 600);
  return e instanceof Error ? e.message : "Nilvera isteği başarısız.";
}

// ---- il / ilçe ----
const CITIES = ["Adana","Adıyaman","Afyonkarahisar","Ağrı","Aksaray","Amasya","Ankara","Antalya","Ardahan","Artvin","Aydın","Balıkesir","Bartın","Batman","Bayburt","Bilecik","Bingöl","Bitlis","Bolu","Burdur","Bursa","Çanakkale","Çankırı","Çorum","Denizli","Diyarbakır","Düzce","Edirne","Elazığ","Erzincan","Erzurum","Eskişehir","Gaziantep","Giresun","Gümüşhane","Hakkari","Hatay","Iğdır","Isparta","İstanbul","İzmir","Kahramanmaraş","Karabük","Karaman","Kars","Kastamonu","Kayseri","Kilis","Kırıkkale","Kırklareli","Kırşehir","Kocaeli","Konya","Kütahya","Malatya","Manisa","Mardin","Mersin","Muğla","Muş","Nevşehir","Niğde","Ordu","Osmaniye","Rize","Sakarya","Samsun","Şanlıurfa","Siirt","Sinop","Şırnak","Sivas","Tekirdağ","Tokat","Trabzon","Tunceli","Uşak","Van","Yalova","Yozgat","Zonguldak"];
const fold = (v: unknown) => String(v || "").toLocaleLowerCase("tr-TR").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ı/g, "i").replace(/i̇/g, "i").replace(/ö/g, "o").replace(/ş/g, "s").replace(/ü/g, "u").replace(/[^a-z0-9]/g, "");
const title = (v: string) => v.toLocaleLowerCase("tr-TR").replace(/(^|[\s-])(\S)/g, (_m, a, b) => a + b.toLocaleUpperCase("tr-TR"));
const city = (v: unknown) => { const f = fold(v); return f ? CITIES.find(c => fold(c) === f) || "" : ""; };
const L = "A-Za-zÇĞİÖŞÜçğıöşü";
function fromAddress(address: unknown) {
  const t = String(address || "").replace(/\s+/g, " ").trim(); if (!t) return { city: "", district: "" };
  const m = t.match(new RegExp(`([${L}.]+(?:\\s[${L}.]+)?)\\s*[\\/–—-]\\s*([${L}]+)\\s*\\.?$`));
  if (m) { const c = city(m[2]); if (c) return { city: c, district: title(m[1].split(" ").pop() || "") }; }
  const w = t.split(/[\s,\/–—-]+/).filter(Boolean);
  for (let i = w.length - 1; i >= 0; i--) { const c = city(w[i]); if (c) { const d = i > 0 ? w[i - 1] : ""; return { city: c, district: d.length >= 3 && new RegExp(`^[${L}]+$`).test(d) && !/^(no|kat|daire|mah|mahallesi|cad|caddesi|sok|sokak|osb|mosb)$/i.test(d) ? title(d) : "" }; } }
  return { city: "", district: "" };
}
function placed(p: Record<string, any>) { const a = fromAddress(p.address); return { ...p, address: String(p.address || "").replace(/\s*[\r\n]+\s*/g, " ").trim(), city: city(p.city) || String(p.city || "").trim() || a.city, district: String(p.district || "").trim() || a.district }; }

// ---- Nilvera modeli ----
const unit = (u: unknown) => ({ adet: "C62", ad: "C62", pcs: "C62", c62: "C62", saat: "HUR", gün: "DAY", gun: "DAY", metre: "MTR", m: "MTR", kg: "KGM", set: "SET", paket: "PK", kutu: "BX" } as Record<string, string>)[String(u || "").trim().toLocaleLowerCase("tr-TR")] || (String(u || "").length <= 3 && u ? String(u).toUpperCase() : "C62");
const trDate = (d: unknown) => String(d || "").slice(0, 10).split("-").reverse().join(".");
const trMoney = (n: number) => n.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function invoiceNotes(s: any): string[] {
  if (Array.isArray(s.custom_notes)) return s.custom_notes.map((x: unknown) => String(x || "").slice(0, 300)).filter(Boolean);
  const fx = obj(s.currency_conversion), src = String(fx.source_currency || s.currency || "TRY").toUpperCase(), rate = Number(fx.rate || 0);
  const bal = s.account_balance === null || s.account_balance === undefined ? null : Number(s.account_balance);
  return [
    s.source?.customer_order_no ? "Sipariş No: " + s.source.customer_order_no + (s.source?.order_no ? " · Godo sipariş: " + s.source.order_no : "") : (s.source?.order_no ? "Godo sipariş: " + s.source.order_no : ""),
    s.ordered_by ? "Siparişi veren: " + String(s.ordered_by).slice(0, 80) : "",
    src !== "TRY" && rate > 0 ? "Kur: 1 " + src + " = " + rate.toLocaleString("tr-TR", { minimumFractionDigits: 4, maximumFractionDigits: 4 }) + " TL (TCMB döviz satış" + (fx.rate_date ? ", " + trDate(fx.rate_date) : "") + ")" : "",
    s.payment_due_date ? "Ödeme tarihi: " + trDate(s.payment_due_date) + (s.payment_term_days ? " (" + s.payment_term_days + " gün vade)" : "") : "",
    bal !== null && Number.isFinite(bal) ? "Cari bakiyeniz (bu fatura dahil): " + trMoney(bal) + " TL" : "",
    "Vadesinde yapılmayan ödemelere yasal gecikme faizi uygulanacaktır.",
  ].filter(Boolean);
}
function payload(s: any, xslt = "") {
  const issue = new Date(String(s.issue_date) + "T12:00:00+03:00").toISOString(), archive = s.document_type === "e_archive_invoice";
  const party = (p: any) => ({ TaxNumber: String(p.taxNo || "").replace(/\D/g, ""), Name: String(p.legalName || p.name || ""), TaxOffice: String(p.taxOffice || ""), Address: String(p.address || ""), Country: "Türkiye", City: String(p.city || ""), District: String(p.district || ""), ...(p.phone ? { Phone: String(p.phone) } : {}), ...(p.email ? { Mail: String(p.email) } : {}) });
  const lines = (Array.isArray(s.lines) ? s.lines : []).map((l: any, i: number) => ({ Index: String(i + 1), SellerCode: null, Name: String(l.product_code || "").trim() || l.description, Description: l.description, Quantity: Number(l.quantity), UnitType: unit(l.unit), Price: Number(l.unit_price), AllowanceTotal: 0, KDVPercent: Number(l.tax_rate || 0), KDVTotal: Number((Number(l.quantity) * Number(l.unit_price) * Number(l.tax_rate || 0) / 100).toFixed(2)) }));
  const b = s.vat_buckets || {};
  const info: Record<string, unknown> = { UUID: crypto.randomUUID(), InvoiceType: String(s.invoice_type || "SATIS"), ...(Number(s.vat_rate) === 0 ? { TaxExemptionReasonInfo: { KDVExemptionReasonCode: String(s.vat_exemption_code || "") } } : {}), ...(archive ? {} : { InvoiceProfile: s.invoice_profile || "TEMELFATURA" }), InvoiceSerieOrNumber: String(s.invoice_serie), IssueDate: issue, CurrencyCode: "TRY", ExchangeRate: 1, ...(s.invoice_type === "IADE" && s.return_ref?.invoice_no ? { ReturnInvoiceInfo: [{ InvoiceNumber: String(s.return_ref.invoice_no), IssueDate: new Date(String(s.return_ref.date || s.issue_date) + "T12:00:00+03:00").toISOString() }] } : {}), ...(s.internal_dispatch_number ? { DespatchDocumentReference: [{ IssueDate: issue, Value: String(s.internal_dispatch_number) }] } : {}), ...((s.source?.customer_order_no || s.source?.order_no) ? { OrderReference: { IssueDate: s.source?.customer_order_date ? new Date(String(s.source.customer_order_date) + "T12:00:00+03:00").toISOString() : issue, Value: String(s.source.customer_order_no || s.source.order_no) } } : {}), LineExtensionAmount: Number(s.net_amount || 0), PayableAmount: Number(s.gross_amount || 0), KdvTotal: Number(s.vat_amount || 0), GeneralKDV1Total: Number(b["1"] || 0), GeneralKDV8Total: Number(b["8"] || 0), GeneralKDV10Total: Number(b["10"] || 0), GeneralKDV18Total: Number(b["18"] || 0), GeneralKDV20Total: Number(b["20"] || 0) };
  const inv = { InvoiceInfo: info, CompanyInfo: party(s.issuer), CustomerInfo: party(s.customer), InvoiceLines: lines, Notes: invoiceNotes(s) };
  if (xslt) (inv.InvoiceInfo as Record<string, unknown>).TemplateBase64String = xslt;
  return archive ? { ArchiveInvoice: inv } : { EInvoice: inv, CustomerAlias: s.customer_alias };
}
const base = (t: string) => t === "e_archive_invoice" ? "/earchive" : "/einvoice";
const dropDraft = async (t: string, u: string) => { try { await nilvera(base(t) + "/Draft", "DELETE", [u]); } catch { /* yoksay */ } };
const draftHtml = (t: string, u: string) => nilvera(base(t) + "/Draft/" + encodeURIComponent(u) + "/html", "GET", undefined, "text/html") as Promise<string>;
async function issuedNumber(t: string, u: string) {
  const path = t === "e_archive_invoice" ? "/earchive/Invoices" : "/einvoice/Sale";
  for (let i = 0; i < 4; i++) {
    if (i) await new Promise(r => setTimeout(r, 1500 * i));
    try { const row = list(await nilvera(path + "?Page=1&PageSize=25")).find((x: any) => String(x?.UUID || "").toLowerCase() === u.toLowerCase()); const n = String(row?.InvoiceNumber || "").trim(); if (n.length > 3) return n; } catch { /* tekrar dene */ }
  }
  return "";
}
function financial(s: any) {
  const c = obj(s.currency_conversion);
  return { currency: "TRY", vatRate: Number(s.vat_rate || 0), netAmount: Number(s.net_amount || 0), vatAmount: Number(s.vat_amount || 0), totalAmount: Number(s.gross_amount || 0), sourceCurrency: String(c.source_currency || s.currency || "TRY"), sourceNetAmount: Number(c.source_net_amount || s.net_amount || 0), currencyConversion: { rate: Number(c.rate || 1), rateDate: String(c.rate_date || s.issue_date || ""), requestedRateDate: String(c.requested_rate_date || ""), source: String(c.rate_source || ""), field: String(c.rate_field || "") }, lines: (Array.isArray(s.lines) ? s.lines : []).map((l: any) => ({ quoteItemId: String(l.quote_item_id || ""), code: String(l.product_code || ""), desc: String(l.description || ""), qty: Number(l.quantity || 0), unitPrice: Number(l.unit_price || 0), currency: "TRY", vatRate: Number(l.tax_rate || 0) })) };
}

// ---- Düzeltme faturaları: kur farkı (SATIS) ve tedarikçiye iade (IADE) ----
const r2 = (n: number) => Math.round(n * 100) / 100;
async function adjustPrepare(admin: any, uid: string, body: Record<string, any>, origin: string) {
  const kind = String(body.kind || ""), partyType = String(body.partyType || ""), partyId = String(body.partyId || "");
  if (!["kur_farki", "iade"].includes(kind)) return reply({ ok: false, error: "Düzeltme türü geçersiz." }, origin, 400);
  if (!["customer", "supplier"].includes(partyType) || !partyId) return reply({ ok: false, error: "Cari seçilmedi." }, origin, 400);
  const key = String(body.idempotencyKey || "").trim();
  if (!key || key.length > 160) return reply({ ok: false, error: "idempotencyKey gerekli." }, origin, 400);
  const issueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.issueDate || "")) ? String(body.issueDate) : new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Istanbul" });
  const ref = obj(body.ref), refNo = String(ref.invoiceNo || "").trim().slice(0, 40), refDate = /^\d{4}-\d{2}-\d{2}$/.test(String(ref.date || "")) ? String(ref.date) : "";
  if (kind === "iade" && (!refNo || !refDate)) return reply({ ok: false, error: "İade için iade edilen faturanın numarası ve tarihi gerekli." }, origin, 400);
  const lines = (Array.isArray(body.lines) ? body.lines : []).slice(0, 100).map((l: any) => ({
    quote_item_id: "", product_code: String(l.product_code || "").slice(0, 80), description: String(l.description || "").slice(0, 300),
    quantity: Number(l.quantity), unit: String(l.unit || "Adet").slice(0, 10), unit_price: r2(Number(l.unit_price)), tax_rate: Number(l.tax_rate),
  })).filter((l: any) => l.quantity > 0 && l.unit_price > 0 && [0, 1, 8, 10, 18, 20].includes(l.tax_rate) && (l.product_code || l.description));
  if (!lines.length) return reply({ ok: false, error: "Geçerli satır yok." }, origin, 400);
  const { data: existing } = await admin.from("e_documents").select("id,status,provider_metadata,document_type").eq("user_id", uid).eq("idempotency_key", key).maybeSingle();
  if (existing) {
    const rm = String(obj(existing.provider_metadata).remoteDraftUuid || "");
    if (existing.status === "draft" && rm) { try { return reply({ ok: true, document: existing, html: await draftHtml(String(existing.document_type), rm) }, origin); } catch { /* aşağıda hata */ } }
    return reply({ ok: false, error: "Bu düzeltme için zaten bir kayıt var (" + existing.status + ")." }, origin, 409);
  }
  const rows = await Promise.all(["godo:company", partyType === "customer" ? "godo:customers" : "godo:suppliers"].map(k => admin.from("kv_store").select("value").eq("user_id", uid).eq("key", k).maybeSingle()));
  const company = obj(JSON.parse(rows[0].data?.value || "{}"));
  const party = (JSON.parse(rows[1].data?.value || "[]") as any[]).find(x => String(x?.id || "") === partyId);
  if (!party) return reply({ ok: false, error: "Cari bulunamadı." }, origin, 404);
  const pick = (src: any, f: string[]) => Object.fromEntries(f.filter(k => src[k] !== undefined && src[k] !== null).map(k => [k, src[k]]));
  const issuer = placed(pick(company, ["name", "legalName", "taxOffice", "taxNo", "address", "phone", "email", "website", "city", "district", "postalCode", "country"]));
  const customer = placed({ ...pick(party, ["name", "taxOffice", "taxNo", "address", "phone", "email", "city", "district", "postalCode"]), legalName: String(party.name || ""), taxNo: String(party.taxNo || "").replace(/\D/g, "") });
  const miss: string[] = [];
  if (!issuer.city || !issuer.district) miss.push("şirket il/ilçe");
  if (!customer.city || !customer.district) miss.push("cari il/ilçe (adresin sonunda İlçe / İl yazmalı)");
  if (!/^\d{10,11}$/.test(customer.taxNo)) miss.push("cari VKN/TCKN");
  if (miss.length) return reply({ ok: false, error: "Eksik bilgi: " + miss.join(", ") + "." }, origin);
  const aliases = list(await nilvera("/general/GlobalCompany/Check/TaxNumber/" + encodeURIComponent(customer.taxNo) + "?globalUserType=Invoice")).map((x: any) => String(x?.Name || "").trim()).filter(Boolean);
  const type = aliases.length ? "e_invoice" : "e_archive_invoice";
  const serie = String((type === "e_archive_invoice" ? company.eArchiveSerie : company.eInvoiceSerie) || (type === "e_invoice" ? "GEF" : "")).trim().toUpperCase();
  if (!/^[A-Z0-9]{3}$/.test(serie)) return reply({ ok: false, error: (type === "e_archive_invoice" ? "Alıcı e-Fatura mükellefi değil; e-Arşiv" : "e-Fatura") + " seri ön eki Ayarlar › Şirket Bilgileri’nde tanımlı değil." }, origin);
  const buckets: Record<string, number> = {}; let net = 0, vat = 0;
  for (const l of lines) { const n = r2(l.quantity * l.unit_price), v = r2(n * l.tax_rate / 100); net += n; vat += v; buckets[String(l.tax_rate)] = r2((buckets[String(l.tax_rate)] || 0) + v); }
  net = r2(net); vat = r2(vat);
  const rates = [...new Set(lines.map((l: any) => l.tax_rate))];
  const notes = (Array.isArray(body.notes) ? body.notes : []).map((x: unknown) => String(x || "").slice(0, 300)).filter(Boolean).slice(0, 8);
  if (kind === "kur_farki") notes.push("Vadesinde yapılmayan ödemelere yasal gecikme faizi uygulanacaktır.");
  const snap: Record<string, any> = {
    document_type: type, direction: "outbound", adjustment: { kind, partyType, partyId, ref: { invoiceNo: refNo || null, date: refDate || null, sourceId: String(ref.sourceId || "").slice(0, 120) || null } },
    source: { kind: "adjustment" }, issuer, customer, issue_date: issueDate, currency: "TRY", vat_rate: rates.length === 1 ? rates[0] : null,
    invoice_type: kind === "iade" ? "IADE" : "SATIS", invoice_profile: "TEMELFATURA", invoice_serie: serie, customer_alias: type === "e_invoice" ? aliases[0] : null,
    net_amount: net, vat_amount: vat, gross_amount: r2(net + vat), vat_buckets: buckets, lines, custom_notes: notes,
    return_ref: kind === "iade" ? { invoice_no: refNo, date: refDate } : null,
  };
  if (rates.includes(0)) return reply({ ok: false, error: "Düzeltme faturasında %0 KDV desteklenmiyor." }, origin, 400);
  const { data: saved, error: saveErr } = await admin.from("e_documents").insert({
    user_id: uid, document_type: type, direction: "outbound", source_kind: "adjustment", source_id: (kind + ":" + (snap.adjustment.ref.sourceId || refNo || partyId)).slice(0, 120),
    source_revision: 1, status: "draft", idempotency_key: key, document_number: null, issue_date: issueDate, currency: "TRY", total_amount: snap.gross_amount, payload_snapshot: snap,
  }).select("id,status,document_type,source_kind,source_id,payload_snapshot").single();
  if (saveErr || !saved) return reply({ ok: false, error: "Düzeltme taslağı kaydedilemedi." }, origin, 500);
  let created = "";
  try {
    let xslt = "";
    try { const t = await admin.from("kv_store").select("value").eq("user_id", uid).eq("key", type === "e_archive_invoice" ? "godo:nilvera-xslt:earchive" : "godo:nilvera-xslt:einvoice").maybeSingle(); const raw = String(t.data?.value || ""); if (raw.includes("xsl:stylesheet")) { const by = new TextEncoder().encode(raw); let bin = ""; for (let i = 0; i < by.length; i += 32768) bin += String.fromCharCode(...by.subarray(i, i + 32768)); xslt = btoa(bin); } } catch { xslt = ""; }
    const r = await nilvera(base(type) + "/Draft/Create", "POST", payload(snap, xslt));
    created = String(r?.UUID || "").trim(); if (!UUID_RE.test(created)) throw new Error("Nilvera taslak kimliği dönmedi.");
    const meta = { remoteDraftUuid: created, remoteDraftCreatedAt: new Date().toISOString() };
    await admin.from("e_documents").update({ provider_metadata: meta, provider_key: "nilvera" }).eq("user_id", uid).eq("id", saved.id).eq("status", "draft");
    await admin.from("e_document_events").upsert({ user_id: uid, document_id: saved.id, event_key: "remote-draft:" + created, event_type: "remote_draft_created", to_status: "draft", event_data: { provider: "nilvera", adjustment: kind } }, { onConflict: "document_id,event_key", ignoreDuplicates: true });
    return reply({ ok: true, document: { ...saved, provider_metadata: meta }, html: await draftHtml(type, created) }, origin);
  } catch (e) {
    if (created) await dropDraft(type, created);
    await admin.from("e_documents").delete().eq("user_id", uid).eq("id", saved.id).eq("status", "draft");
    return reply({ ok: false, error: "Nilvera düzeltme faturasını kabul etmedi — " + errText(e) }, origin);
  }
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") || "";
  if (origin && !ORIGINS.has(origin)) return new Response("Origin not allowed", { status: 403 });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: hdr(origin) });
  if (req.method !== "POST") return reply({ ok: false, error: "Yalnızca POST." }, origin, 405);
  try {
    const auth = req.headers.get("authorization") || "", jwt = auth.replace(/^Bearer\s+/i, "");
    if (!jwt || jwt === auth) return reply({ ok: false, error: "Matrix oturumu gerekli." }, origin, 401);
    const admin = createClient(env("SUPABASE_URL"), adminKey(), { auth: { persistSession: false } });
    const { data: who, error: authError } = await admin.auth.getUser(jwt);
    if (authError || !who.user) return reply({ ok: false, error: "Matrix oturumu geçersiz." }, origin, 401);
    if (claims(jwt).aal !== "aal2") return reply({ ok: false, error: "e-Belge işlemi için iki adımlı doğrulama gerekli." }, origin, 403);
    const uid = who.user.id, body = obj(await req.json().catch(() => ({}))), action = String(body.action || ""), id = String(body.documentId || "").trim();
    if (action === "adjust_prepare") return await adjustPrepare(admin, uid, body, origin);
    if (!UUID_RE.test(id)) return reply({ ok: false, error: "documentId gerekli." }, origin, 400);
    const event = (key: string, type: string, to: string) => admin.from("e_document_events").upsert({ user_id: uid, document_id: id, event_key: key, event_type: type, to_status: to, event_data: { provider: "nilvera" } }, { onConflict: "document_id,event_key", ignoreDuplicates: true });
    const { data: doc } = await admin.from("e_documents").select("id,status,direction,document_type,source_kind,source_id,payload_snapshot,provider_metadata").eq("user_id", uid).eq("id", id).maybeSingle();
    if (!doc || doc.direction !== "outbound" || !["shipment", "adjustment"].includes(doc.source_kind) || !["e_invoice", "e_archive_invoice"].includes(doc.document_type)) return reply({ ok: false, error: "Fatura taslağı bulunamadı." }, origin, 404);
    const type = String(doc.document_type), meta = obj(doc.provider_metadata), remote = String(meta.remoteDraftUuid || "");

    if (action === "discard") {
      if (doc.status !== "draft") return reply({ ok: true, discarded: false }, origin);
      if (remote) await dropDraft(type, remote);
      await admin.from("e_documents").delete().eq("user_id", uid).eq("id", id).eq("status", "draft");
      return reply({ ok: true, discarded: true }, origin);
    }
    if (action === "view") {
      if (doc.status !== "draft" || !remote) return reply({ ok: false, error: "Bu taslağın Nilvera önizlemesi yok." }, origin);
      try { return reply({ ok: true, html: await draftHtml(type, remote) }, origin); } catch (e) { return reply({ ok: false, error: "Nilvera taslağı açılamadı — " + errText(e) }, origin); }
    }

    if (action === "attach") {
      if (doc.status !== "draft") return reply({ ok: false, error: "Bu kayıt taslak durumunda değil." }, origin, 409);
      if (remote) { try { return reply({ ok: true, html: await draftHtml(type, remote), snapshot: doc.payload_snapshot, provider_metadata: meta }, origin); } catch { /* yeniden aç */ } }
      if (doc.source_kind === "adjustment") return reply({ ok: false, error: "Bu düzeltme faturasının Nilvera taslağı açılamadı; Vazgeç deyip yeniden hazırlayın." }, origin);
      const snap = obj(doc.payload_snapshot);
      const [companyRow, customerRow, shipmentRow, cashRow] = await Promise.all(["godo:company", "godo:customers", "godo:shipments", "godo:cash-moves"].map(k => admin.from("kv_store").select("value").eq("user_id", uid).eq("key", k).maybeSingle()));
      const company = obj(JSON.parse(companyRow.data?.value || "{}"));
      const allShipments = JSON.parse(shipmentRow.data?.value || "[]") as any[];
      const shipment = allShipments.find(s => String(s?.id) === String(doc.source_id)) || {};
      const cari = (JSON.parse(customerRow.data?.value || "[]") as any[]).find(c => String(c?.id || "") === String(shipment?.customer?.customerId || "")) || {};
      const issuer = placed({ ...obj(snap.issuer), city: company.city || obj(snap.issuer).city, district: company.district || obj(snap.issuer).district });
      const sc = obj(snap.customer);
      const customer = placed({ ...sc, taxNo: String(sc.taxNo || "").replace(/\D/g, "") || String(cari.taxNo || ""), taxOffice: sc.taxOffice || cari.taxOffice || "", legalName: sc.legalName || cari.name || sc.name, city: cari.city || sc.city, district: cari.district || sc.district });
      // Cari bakiye (TL): bu müşterinin kesilmiş TL faturalarının açık kalanı − dağıtılmamış avans + bu fatura
      let accountBalance: number | null = null;
      try {
        const cid = String(shipment?.customer?.customerId || ""), tax = String(customer.taxNo || "");
        const mine = (x: any) => (cid && String(x?.customer?.customerId || "") === cid) || (!cid && tax && String(x?.customer?.taxNo || "").replace(/\D/g, "") === tax);
        let open = 0;
        for (const x of allShipments) { if (!mine(x) || String(x?.id) === String(doc.source_id) || !x?.invoiceSnapshot || x.invoiceSnapshot.currency !== "TRY") continue; const paid = (Array.isArray(x.payments) ? x.payments : []).reduce((a: number, p: any) => a + (Number(p?.tlAmount ?? p?.amount) || 0), 0); open += Math.max(0, (Number(x.invoiceSnapshot.totalAmount) || 0) - paid); }
        const adv = (JSON.parse(cashRow.data?.value || "[]") as any[]).filter(m => m?.kind === "in" && cid && String(m?.partyKey || "") === cid && (m?.currency || "₺") === "₺").reduce((a, m) => a + (Number(m?.unallocated) || 0), 0);
        accountBalance = Math.round((open - adv + (Number(snap.gross_amount) || 0)) * 100) / 100;
      } catch { accountBalance = null; }
      let customerOrderNo = "", customerOrderDate = "", orderedBy = "";
      try { const qr = await admin.from("kv_store").select("value").eq("user_id", uid).eq("key", "godo:quote:" + String(shipment?.orderId || "")).maybeSingle(); const qv = obj(JSON.parse(qr.data?.value || "{}")); customerOrderNo = String(qv.customerSasNo || "").trim().slice(0, 60); customerOrderDate = /^\d{4}-\d{2}-\d{2}$/.test(String(qv.customerSasDate || "")) ? String(qv.customerSasDate) : ""; orderedBy = String(obj(qv.customer).contactName || "").trim(); } catch { /* yoksay */ }
      const miss: string[] = [];
      if (!issuer.city) miss.push("şirket ili"); if (!issuer.district) miss.push("şirket ilçesi");
      if (!customer.city) miss.push("alıcı ili"); if (!customer.district) miss.push("alıcı ilçesi");
      const serie = String((type === "e_archive_invoice" ? company.eArchiveSerie : company.eInvoiceSerie) || (type === "e_invoice" ? "GEF" : "")).trim().toUpperCase();
      const fail = async (msg: string) => { await admin.from("e_documents").delete().eq("user_id", uid).eq("id", id).eq("status", "draft"); return reply({ ok: false, error: msg }, origin); };
      if (miss.length) return await fail("Fatura hazırlanamadı: " + miss.join(", ") + " bulunamadı. Ayarlar › Şirket Bilgileri’ne veya cari kartına il ve ilçe yazın.");
      if (!/^[A-Z0-9]{3}$/.test(serie)) return await fail((type === "e_archive_invoice" ? "e-Arşiv" : "e-Fatura") + " seri ön eki (3 karakter) Ayarlar › Şirket Bilgileri’nde tanımlı değil.");
      let created = "";
      try {
        const taxNo = String(customer.taxNo || "").replace(/\D/g, "");
        const aliases = list(await nilvera("/general/GlobalCompany/Check/TaxNumber/" + encodeURIComponent(taxNo) + "?globalUserType=Invoice")).map((x: any) => String(x?.Name || "").trim()).filter(Boolean);
        if (type === "e_invoice" && !aliases.length) return await fail("Alıcı e-Fatura mükellefi değil; e-Arşiv seçin.");
        if (type === "e_archive_invoice" && aliases.length) return await fail("Alıcı e-Fatura mükellefi; e-Fatura seçin.");
        const given = String(snap.customer_alias || "").trim();
        if (given && aliases.length && !aliases.includes(given)) return await fail("Girilen alıcı etiketi Nilvera kayıtlarında yok: " + given);
        const shipTerm = parseInt(String(shipment?.termDays ?? "")), termDays = Number.isInteger(shipTerm) ? shipTerm : parseInt(String(cari?.paymentTermDays ?? "")), issueDay = String(snap.issue_date || "").slice(0, 10);
        let dueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(shipment?.dueDateOverride || "")) ? String(shipment.dueDateOverride) : "";
        if (!dueDate && Number.isInteger(termDays) && termDays >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(issueDay)) { const dd = new Date(issueDay + "T12:00:00Z"); dd.setUTCDate(dd.getUTCDate() + termDays); dueDate = dd.toISOString().slice(0, 10); }
        const next = { ...snap, payment_due_date: dueDate || null, payment_term_days: Number.isInteger(termDays) && termDays > 0 && !shipment?.dueDateOverride ? termDays : null, source: { ...obj(snap.source), customer_order_no: customerOrderNo || null, customer_order_date: customerOrderDate || null }, ordered_by: orderedBy || String(shipment?.customer?.contactName || "") || null, account_balance: accountBalance, issuer, customer, invoice_serie: serie, customer_alias: type === "e_invoice" ? (given || aliases[0]) : null };
        let xslt = "";
        try { const t = await admin.from("kv_store").select("value").eq("user_id", uid).eq("key", type === "e_archive_invoice" ? "godo:nilvera-xslt:earchive" : "godo:nilvera-xslt:einvoice").maybeSingle(); const raw = String(t.data?.value || ""); if (raw.includes("xsl:stylesheet")) { const bytes = new TextEncoder().encode(raw); let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); xslt = btoa(bin); } } catch { xslt = ""; }
        const r = await nilvera(base(type) + "/Draft/Create", "POST", payload(next, xslt));
        created = String(r?.UUID || "").trim(); if (!UUID_RE.test(created)) throw new Error("Nilvera taslak kimliği dönmedi.");
        const m2 = { ...meta, remoteDraftUuid: created, remoteDraftCreatedAt: new Date().toISOString() };
        const { error } = await admin.from("e_documents").update({ payload_snapshot: next, provider_metadata: m2, provider_key: "nilvera" }).eq("user_id", uid).eq("id", id).eq("status", "draft");
        if (error) throw new Error("Nilvera taslağı Matrix kaydına bağlanamadı.");
        await event("remote-draft:" + created, "remote_draft_created", "draft");
        return reply({ ok: true, html: await draftHtml(type, created), snapshot: next, provider_metadata: m2 }, origin);
      } catch (e) {
        if (created) await dropDraft(type, created);
        return await fail("Nilvera faturayı kabul etmedi — " + errText(e));
      }
    }

    if (action === "send") {
      if (body.confirmSend !== true) return reply({ ok: false, error: "Kesim için açık onay gerekli." }, origin, 400);
      if (doc.status !== "draft" || !remote) return reply({ ok: false, error: "Bu taslak kesime uygun değil. Olası tekrar engellendi." }, origin, 409);
      const { data: claim } = await admin.from("e_documents").update({ status: "sending", last_error: null, provider_document_id: remote, ettn: remote }).eq("user_id", uid).eq("id", id).eq("status", "draft").select("id").maybeSingle();
      if (!claim) return reply({ ok: false, error: "Belge başka bir işlem tarafından alındı." }, origin, 409);
      await event("send-claim:" + remote, "send_confirmed", "sending");
      const snap = obj(doc.payload_snapshot);
      try {
        await nilvera(base(type) + "/Draft/ConfirmAndSend", "POST", type === "e_archive_invoice" ? [remote] : [{ UUID: remote, Alias: snap.customer_alias || null }]);
      } catch (e) {
        const st = Number((e as any)?.status || 0);
        if (st >= 400 && st < 500 && st !== 409) {
          await admin.from("e_documents").update({ status: "draft", provider_document_id: null, ettn: null, last_error: ("Nilvera kesmedi: " + errText(e)).slice(0, 500) }).eq("user_id", uid).eq("id", id).eq("status", "sending");
          await event("send-refused:" + Date.now(), "provider_send_refused", "draft");
          return reply({ ok: false, error: "Nilvera faturayı kesmedi, belge gönderilmedi — " + errText(e) }, origin);
        }
        await admin.from("e_documents").update({ last_error: "Kesim sonucu belirsiz; tekrar göndermeden önce Nilvera’dan eşitleyin." }).eq("user_id", uid).eq("id", id);
        await event("send-uncertain", "send_result_uncertain", "sending");
        return reply({ ok: false, uncertain: true, error: "Kesim sonucu belirsiz. Çift fatura riskine karşı tekrar gönderim kilitlendi; birkaç dakika sonra “Nilvera’dan eşitle”ye basın." }, origin, 202);
      }
      const number = await issuedNumber(type, remote), now = new Date().toISOString();
      const m2 = { ...meta, submittedAt: now, sourceSyncStatus: number ? "pending" : "awaiting_provider_number" };
      const { data: done } = await admin.from("e_documents").update({ status: "submitted", document_number: number || null, submitted_at: now, attempt_count: 1, last_error: null, provider_metadata: m2 }).eq("user_id", uid).eq("id", id).select("id,status,document_type,provider_document_id,document_number,submitted_at").single();
      await event("submitted:" + remote, "provider_submitted", "submitted");
      let synced = false;
      if (number && doc.source_kind === "adjustment") {
        await admin.from("e_documents").update({ provider_metadata: { ...m2, sourceSyncStatus: "client" } }).eq("user_id", uid).eq("id", id);
        return reply({ ok: true, document: done, sourceSynced: false, adjustment: true }, origin);
      }
      if (number) {
        const out = await admin.rpc("matrix_sync_shipment_edocument_fx", { p_user_id: uid, p_shipment_id: String(doc.source_id), p_document_type: type, p_document_number: number, p_issue_date: String(snap.issue_date), p_invoice_snapshot: financial(snap) });
        synced = !out.error && out.data?.updated === true;
        if (synced) await admin.from("e_documents").update({ provider_metadata: { ...m2, sourceSyncStatus: "synced", sourceSyncedAt: now } }).eq("user_id", uid).eq("id", id);
      }
      return reply({ ok: true, document: done, sourceSynced: synced }, origin);
    }
    return reply({ ok: false, error: "Bilinmeyen işlem." }, origin, 400);
  } catch (e) {
    return reply({ ok: false, error: e instanceof Error ? e.message : "Sunucu hatası." }, origin, 500);
  }
});
