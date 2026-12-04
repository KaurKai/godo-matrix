import { createClient } from "npm:@supabase/supabase-js@2.45.4";

// Matrix sevkiyatından Nilvera e-İrsaliye taslağı açar, Nilvera görüntüsüyle önizletir,
// yalnız kullanıcı onayıyla GİB'e gönderir ve resmi irsaliye numarasını sevkiyata yazar.
// İşlemler: prepare (taslak kaydı + Nilvera taslağı), view, discard, send.
const env = (k: string) => (Deno.env.get(k) || "").trim();
const KEY = env("NILVERA_API_KEY");
const BASE = env("NILVERA_ENV").toLowerCase() === "test" ? "https://apitest.nilvera.com" : "https://api.nilvera.com";
const ORIGINS = new Set(["https://kaurkai.github.io", "https://godo.tr", "https://www.godo.tr"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const obj = (v: unknown): Record<string, any> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, any> : {};
const list = (p: any): any[] => Array.isArray(p) ? p : Array.isArray(p?.Content) ? p.Content : [];
const str = (v: unknown, max = 300) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const hdr = (o: string) => ({ ...(ORIGINS.has(o) ? { "Access-Control-Allow-Origin": o } : {}), "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin", "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
const reply = (b: unknown, o: string, s = 200) => new Response(JSON.stringify(b), { status: s, headers: hdr(o) });
function adminKey() { if (env("SUPABASE_SERVICE_ROLE_KEY")) return env("SUPABASE_SERVICE_ROLE_KEY"); try { const k = JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}"); return String(k.default || Object.values(k)[0] || ""); } catch { return ""; } }
function claims(t: string): Record<string, unknown> { try { const p = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p + "=".repeat((4 - p.length % 4) % 4)), c => c.charCodeAt(0)))); } catch { return {}; } }
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

async function nilvera(path: string, method = "GET", body?: unknown, accept = "application/json") {
  if (!KEY) throw new Error("Nilvera API anahtarı sunucuda tanımlı değil.");
  const r = await fetch(BASE + path, { method, headers: { Authorization: "Bearer " + KEY, Accept: accept, ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: "error", signal: AbortSignal.timeout(25000) });
  const raw = await r.text();
  if (r.status === 403) throw Object.assign(new Error("Nilvera API anahtarında e-İrsaliye yetkisi yok. Nilvera › Ayarlar › API'de anahtara e-İrsaliye iznini ekleyin."), { status: 403 });
  if (accept !== "application/json") { if (!r.ok) throw Object.assign(new Error("Nilvera HTTP " + r.status), { status: r.status }); return raw; }
  let parsed: any = null; try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = raw; }
  if (!r.ok) { const e: any = new Error(String(parsed?.Message || parsed?.message || "Nilvera HTTP " + r.status).replace(/Bearer\s+\S+/g, "").slice(0, 300)); e.status = r.status; if (Array.isArray(parsed?.Errors)) e.nilveraErrors = parsed.Errors.slice(0, 12); throw e; }
  return parsed;
}
const LABELS: Record<string, string> = { "DespatchSupplierInfo.City": "Şirket ili", "DespatchSupplierInfo.District": "Şirket ilçesi", "DeliveryCustomerInfo.City": "Alıcı ili", "DeliveryCustomerInfo.District": "Alıcı ilçesi", "DeliveryCustomerInfo.TaxNumber": "Alıcı VKN/TCKN", "DeliveryCustomerInfo.Address": "Alıcı adresi", CustomerAlias: "Alıcı irsaliye etiketi", "DespatchInfo.DespatchSerieOrNumber": "İrsaliye seri ön eki", "ShipmentDetail.ShipmentInfo.LicensePlateID": "Araç plakası" };
function errText(e: unknown) {
  const l = (e as any)?.nilveraErrors;
  if (Array.isArray(l) && l.length) return l.map((x: any) => { const f = String(x?.Description || "").replace(/^EDespatch\./, ""); return (LABELS[f] || f || "Alan") + ": " + String(x?.Detail || x?.Message || "geçersiz"); }).join(" · ").slice(0, 600);
  return e instanceof Error ? e.message : "Nilvera isteği başarısız.";
}

// ---- il / ilçe / posta kodu ----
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
const postal = (address: unknown) => { const m = String(address || "").match(/\b(0[1-9]|[1-7]\d|8[01])\d{3}\b/g) || []; return m.length ? m[m.length - 1] : ""; };
function placed(p: Record<string, any>) { const a = fromAddress(p.address); const address = String(p.address || "").replace(/\s*[\r\n]+\s*/g, " ").trim(); return { ...p, address, city: city(p.city) || str(p.city, 60) || a.city, district: str(p.district, 60) || a.district, postalCode: str(p.postalCode, 10) || postal(address) }; }

// ---- Nilvera EDespatch modeli ----
const unit = (u: unknown) => ({ adet: "C62", ad: "C62", pcs: "C62", c62: "C62", saat: "HUR", metre: "MTR", m: "MTR", kg: "KGM", set: "SET", paket: "PK", kutu: "BX" } as Record<string, string>)[String(u || "").trim().toLocaleLowerCase("tr-TR")] || "C62";
const plate = (v: unknown) => String(v || "").toLocaleUpperCase("tr-TR").replace(/[^0-9A-Z]/g, "");
function party(p: any) {
  return { Name: str(p.legalName || p.name, 250), TaxNumber: String(p.taxNo || "").replace(/\D/g, ""), TaxOffice: str(p.taxOffice, 100), Address: str(p.address, 400), District: str(p.district, 60), City: str(p.city, 60), Country: "Türkiye", ...(str(p.postalCode, 10) ? { PostalCode: str(p.postalCode, 10) } : {}), ...(p.phone ? { Phone: str(p.phone, 40) } : {}), ...(p.email ? { Email: str(p.email, 120) } : {}) };
}
function payload(s: any, xslt = "") {
  const d = obj(s.dispatch), time = /^\d{2}:\d{2}$/.test(String(d.despatchTime || "")) ? String(d.despatchTime) : "09:00", issue = String(s.issue_date) + "T" + time + ":00";
  const own = d.mode !== "carrier";
  const shipmentInfo: Record<string, unknown> = {};
  if (plate(d.licensePlate)) shipmentInfo.LicensePlateID = plate(d.licensePlate);
  if (own) shipmentInfo.DriverPerson = [{ FirstName: str(d.driverFirstName, 60), LastName: str(d.driverLastName, 60), TaxNumber: String(d.driverTaxNumber || "").replace(/\D/g, "") }];
  const delivery: Record<string, unknown> = { AddressInfo: { Address: str(d.deliveryAddress, 400), District: str(d.deliveryDistrict, 60), City: str(d.deliveryCity, 60), Country: "Türkiye", PostalCode: str(d.deliveryPostalCode, 10) } };
  if (!own) delivery.CarrierInfo = { Name: str(d.carrierName, 250), TaxNumber: String(d.carrierTaxNumber || "").replace(/\D/g, ""), Address: str(d.carrierAddress, 400), District: str(d.carrierDistrict, 60), City: str(d.carrierCity, 60), Country: "Türkiye", PostalCode: str(d.carrierPostalCode, 10) };
  const notes = [
    s.source?.customer_order_no ? "Sipariş No: " + s.source.customer_order_no + (s.source?.order_no ? " · Godo sipariş: " + s.source.order_no : "") : (s.source?.order_no ? "Godo sipariş: " + s.source.order_no : ""),
    str(d.note, 500),
  ].filter(Boolean);
  return {
    EDespatch: {
      DespatchInfo: { UUID: crypto.randomUUID(), DespatchType: "SEVK", DespatchProfile: "TEMELIRSALIYE", DespatchSerieOrNumber: String(s.despatch_serie), IssueDate: issue, ActualDespatchDateTime: String(s.issue_date) + "T" + time + ":00", CurrencyCode: "TRY", PayableAmount: 0, ...(xslt ? { TemplateBase64String: xslt } : {}) },
      DespatchSupplierInfo: party(s.issuer),
      DeliveryCustomerInfo: party(s.customer),
      ShipmentDetail: { ShipmentInfo: shipmentInfo, Delivery: delivery, ...(plate(d.trailerPlate) ? { TransportEquipment: [plate(d.trailerPlate)] } : {}) },
      DespatchLines: (Array.isArray(s.lines) ? s.lines : []).map((l: any) => ({ Name: str(l.product_code || l.description, 250), Description: str(l.description, 500), SellerCode: str(l.product_code, 100), DeliveredQuantity: Number(l.quantity), DeliveredUnitType: unit(l.unit), DeliveredUnitName: "Adet", QuantityPrice: 0, LineTotal: 0 })),
      ...(s.source?.customer_order_no ? { OrderReference: { ID: String(s.source.customer_order_no), IssueDate: (DAY_RE.test(String(s.source.customer_order_date || "")) ? s.source.customer_order_date : s.issue_date) + "T00:00:00" } } : {}),
      Notes: notes,
    },
    CustomerAlias: s.customer_alias || null,
  };
}
const dropDraft = async (u: string) => { try { await nilvera("/edespatch/Draft", "DELETE", [u]); } catch { /* yoksay */ } };
const draftHtml = (u: string) => nilvera("/edespatch/Draft/" + encodeURIComponent(u) + "/html", "GET", undefined, "text/html") as Promise<string>;
async function issuedNumber(u: string) {
  for (let i = 0; i < 4; i++) {
    if (i) await new Promise(r => setTimeout(r, 1500 * i));
    try { const row = list(await nilvera("/edespatch/Sale?Page=1&PageSize=25")).find((x: any) => String(x?.UUID || "").toLowerCase() === u.toLowerCase()); const n = String(row?.DespatchNumber || row?.Number || "").trim(); if (n.length > 3) return n; } catch { /* tekrar dene */ }
  }
  return "";
}
async function pickSerie(company: Record<string, any>) {
  const own = String(company.eDespatchSerie || "").trim().toUpperCase();
  if (/^[A-Z0-9]{3}$/.test(own)) return own;
  try {
    const rows = list(await nilvera("/edespatch/Series?Page=1&PageSize=50"));
    const active = rows.filter((x: any) => x?.IsActive !== false);
    const pick = active.find((x: any) => x?.IsDefault) || active[0];
    const name = String(pick?.Name || pick?.Serie || pick?.Prefix || "").trim().toUpperCase();
    if (/^[A-Z0-9]{3}$/.test(name)) return name;
  } catch (e) { if ((e as any)?.status === 403) throw e; }
  return "";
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
    const uid = who.user.id, body = obj(await req.json().catch(() => ({}))), action = String(body.action || "");
    const kv = async (k: string, fallback: string) => { const r = await admin.from("kv_store").select("value").eq("user_id", uid).eq("key", k).maybeSingle(); return JSON.parse(r.data?.value || fallback); };

    // ---------- respond: gelen e-İrsaliyeye kabul / ret yanıtı ----------
    if (action === "respond") {
      const id = String(body.documentId || "").trim(), response = String(body.response || ""), reason = String(body.reason || "").trim().slice(0, 300);
      if (!/^[0-9a-f-]{36}$/i.test(id) || !["accept", "reject"].includes(response) || body.confirmResponse !== true) return reply({ ok: false, error: "Geçersiz yanıt isteği." }, origin, 400);
      if (response === "reject" && reason.length < 3) return reply({ ok: false, error: "Ret için gerekçe yazın." }, origin, 400);
      const { data: doc } = await admin.from("e_documents").select("id,status,direction,document_type,provider_document_id,provider_metadata").eq("user_id", uid).eq("id", id).maybeSingle();
      if (!doc || doc.direction !== "inbound" || doc.document_type !== "e_despatch" || !doc.provider_document_id) return reply({ ok: false, error: "Gelen e-İrsaliye bulunamadı." }, origin, 404);
      const ev = (k: string, t: string, st: string, extra: Record<string, unknown> = {}) => admin.from("e_document_events").upsert({ user_id: uid, document_id: id, event_key: k, event_type: t, to_status: st, event_data: { provider: "nilvera", ...extra } }, { onConflict: "document_id,event_key", ignoreDuplicates: true });
      const { data: claim } = await admin.from("e_documents").update({ status: "responding", last_error: null }).eq("user_id", uid).eq("id", id).in("status", ["received", "awaiting_response"]).select("id").maybeSingle();
      if (!claim) return reply({ ok: false, error: "Bu irsaliye yanıt beklemiyor ya da başka bir işlemde." }, origin, 409);
      await ev("response-claim:" + Date.now(), "inbound_response_confirmed", "responding", { response });
      try {
        const rows = list(await nilvera("/edespatch/AnswerSeries?Page=1&PageSize=50")).filter((x: any) => x?.IsActive !== false);
        const serie = String((rows.find((x: any) => x?.IsDefault) || rows[0])?.Name || "").trim().toUpperCase();
        if (!/^[A-Z0-9]{3}$/.test(serie)) throw Object.assign(new Error("Nilvera'da e-İrsaliye yanıt serisi tanımlı değil."), { status: 400 });
        const result = await nilvera("/edespatch/Purchase/SendAnswer", "POST", { DespatchUUID: String(doc.provider_document_id), Serie: serie, DeliveryDateTime: new Date().toISOString(), AcceptAll: response === "accept", RejectAll: response === "reject", ...(reason ? { Notes: [reason] } : {}) });
        const meta = { ...obj(doc.provider_metadata), response, responseAt: new Date().toISOString(), responseSerie: serie, responseResult: String(typeof result === "string" ? result : JSON.stringify(result || "")).slice(0, 240) };
        await admin.from("e_documents").update({ status: response === "accept" ? "responded" : "rejected", last_error: null, provider_metadata: meta }).eq("user_id", uid).eq("id", id);
        await ev("response-sent:" + response, "inbound_response_sent", response === "accept" ? "responded" : "rejected", { response });
        return reply({ ok: true }, origin);
      } catch (e) {
        const st = Number((e as any)?.status || 0), uncertain = !st || st >= 500 || st === 409;
        const msg = uncertain ? "Yanıt sonucu belirsiz; tekrar göndermeden önce Nilvera’dan eşitleyin." : "Nilvera yanıtı kabul etmedi — " + errText(e);
        await admin.from("e_documents").update({ status: uncertain ? "response_uncertain" : "awaiting_response", last_error: msg.slice(0, 500) }).eq("user_id", uid).eq("id", id).eq("status", "responding");
        await ev(uncertain ? "response-uncertain:" + Date.now() : "response-failed:" + Date.now(), "inbound_response_result", uncertain ? "response_uncertain" : "awaiting_response");
        return reply({ ok: false, uncertain, error: msg }, origin);
      }
    }

    // ---------- prepare: sevkiyattan taslak ----------
    if (action === "prepare") {
      const shipmentId = String(body.shipmentId || "").trim(), d = obj(body.dispatch);
      if (!shipmentId) return reply({ ok: false, error: "Sevkiyat seçilmedi." }, origin, 400);
      const [company, customers, shipments] = await Promise.all([kv("godo:company", "{}"), kv("godo:customers", "[]"), kv("godo:shipments", "[]")]);
      const shipment = (shipments as any[]).find(s => String(s?.id) === shipmentId);
      if (!shipment) return reply({ ok: false, error: "Sevkiyat bulunamadı." }, origin, 404);
      if (str(shipment.officialIrsaliyeNo)) return reply({ ok: false, error: "Bu sevkiyatın e-İrsaliyesi zaten kesilmiş: " + str(shipment.officialIrsaliyeNo) }, origin, 409);
      const { data: open } = await admin.from("e_documents").select("id,status").eq("user_id", uid).eq("document_type", "e_despatch").eq("direction", "outbound").eq("source_id", shipmentId).in("status", ["draft", "queued", "sending", "submitted", "accepted"]);
      if ((open || []).some(x => x.status !== "draft")) return reply({ ok: false, error: "Bu sevkiyat için gönderilmiş bir e-İrsaliye var. Numarası gelmediyse e-Belgeler'den durumu sorgulayın." }, origin, 409);
      for (const x of open || []) { const { data: old } = await admin.from("e_documents").select("provider_metadata").eq("id", x.id).maybeSingle(); const u = String(obj(old?.provider_metadata).remoteDraftUuid || ""); if (u) await dropDraft(u); await admin.from("e_documents").delete().eq("user_id", uid).eq("id", x.id).eq("status", "draft"); }

      const cari = (customers as any[]).find(c => String(c?.id || "") === String(shipment?.customer?.customerId || "")) || {};
      const sc = obj(shipment.customer);
      const issuer = placed({ name: company.legalName || company.name, legalName: company.legalName || company.name, taxNo: company.taxNo, taxOffice: company.taxOffice, address: company.address, city: company.city, district: company.district, postalCode: company.postalCode, phone: company.phone, email: company.email });
      const customer = placed({ name: cari.name || sc.name, legalName: cari.name || sc.name, taxNo: String(cari.taxNo || sc.taxNo || "").replace(/\D/g, ""), taxOffice: cari.taxOffice || sc.taxOffice, address: cari.address || sc.address, city: cari.city || sc.city, district: cari.district || sc.district, postalCode: cari.postalCode, phone: sc.phone });
      const issueDate = DAY_RE.test(String(d.issueDate || "")) ? String(d.issueDate) : today();
      const miss: string[] = [];
      if (issueDate > today()) miss.push("irsaliye tarihi ileri bir gün olamaz");
      if (!/^\d{10}$/.test(String(issuer.taxNo || "").replace(/\D/g, "")) || !issuer.address) miss.push("şirket VKN/adresi (Ayarlar › Şirket Bilgileri)");
      if (!issuer.city || !issuer.district) miss.push("şirket il/ilçe");
      if (!customer.name) miss.push("alıcı unvanı");
      if (!/^\d{10,11}$/.test(customer.taxNo)) miss.push("alıcı 10/11 haneli VKN/TCKN");
      if (!customer.address) miss.push("alıcı adresi");
      if (!customer.city || !customer.district) miss.push("alıcı il/ilçe (cari kartı)");
      const mode = d.mode === "carrier" ? "carrier" : "own";
      if (mode === "own") {
        if (!plate(d.licensePlate)) miss.push("araç plakası");
        if (!str(d.driverFirstName) || !str(d.driverLastName)) miss.push("sürücü adı soyadı");
        if (!/^\d{11}$/.test(String(d.driverTaxNumber || "").replace(/\D/g, ""))) miss.push("sürücü 11 haneli TCKN");
      } else {
        if (!str(d.carrierName)) miss.push("taşıyıcı firma unvanı");
        if (!/^\d{10,11}$/.test(String(d.carrierTaxNumber || "").replace(/\D/g, ""))) miss.push("taşıyıcı VKN");
        if (!city(d.carrierCity) || !str(d.carrierDistrict)) miss.push("taşıyıcı il/ilçe");
        if (!str(d.carrierAddress)) miss.push("taşıyıcı adresi");
        if (!/^\d{5}$/.test(String(d.carrierPostalCode || "").replace(/\D/g, ""))) miss.push("taşıyıcı posta kodu (5 hane)");
      }
      const delivery = { address: str(d.deliveryAddress, 400) || customer.address, city: city(d.deliveryCity) || customer.city, district: str(d.deliveryDistrict, 60) || customer.district, postalCode: String(d.deliveryPostalCode || "").replace(/\D/g, "") || postal(d.deliveryAddress) || customer.postalCode };
      if (!delivery.address || !delivery.city || !delivery.district) miss.push("teslimat adresi il/ilçe");
      if (!/^\d{5}$/.test(delivery.postalCode)) miss.push("teslimat posta kodu (5 hane)");
      if (!/^\d{5}$/.test(String(customer.postalCode || ""))) customer.postalCode = delivery.postalCode;
      const lines = (Array.isArray(shipment.lines) ? shipment.lines : []).map((l: any) => ({ product_code: str(l.code, 100), description: str(l.desc || l.code, 500), quantity: Number(l.qty) || 0, unit: l.unit || "Adet", quote_item_id: String(l.quoteItemId || "") })).filter((l: any) => l.quantity > 0);
      if (!lines.length || lines.some((l: any) => !l.product_code)) miss.push("kalem ürün kodları");
      if (miss.length) return reply({ ok: false, error: "e-İrsaliye hazırlanamadı. Eksik/geçersiz: " + miss.join(", ") + "." }, origin);

      let customerOrderNo = "", customerOrderDate = "";
      try { const qv = obj(await kv("godo:quote:" + String(shipment.orderId || ""), "{}")); customerOrderNo = str(qv.customerSasNo, 60); customerOrderDate = DAY_RE.test(String(qv.customerSasDate || "")) ? String(qv.customerSasDate) : ""; } catch { /* yoksay */ }

      const serie = await pickSerie(company);
      if (!serie) return reply({ ok: false, error: "e-İrsaliye seri ön eki bulunamadı. Nilvera portalında e-İrsaliye serisi tanımlayın ya da Ayarlar › Şirket Bilgileri'ne 3 karakterlik e-İrsaliye serisini yazın." }, origin);
      const aliases = list(await nilvera("/general/GlobalCompany/Check/TaxNumber/" + encodeURIComponent(customer.taxNo) + "?globalUserType=DespatchAdvice")).map((x: any) => String(x?.Name || "").trim()).filter(Boolean);
      const given = str(d.customerAlias, 200), GIB_ALIAS = "urn:mail:irsaliyepk@gib.gov.tr";   // kayıtlı olmayan alıcı: GİB sanal posta kutusu
      if (given && aliases.length && !aliases.includes(given)) return reply({ ok: false, error: "Girilen alıcı etiketi Nilvera kayıtlarında yok: " + given }, origin);
      const snap = {
        document_type: "e_despatch", direction: "outbound", issue_date: issueDate, currency: "TRY", gross_amount: 0, net_amount: 0,
        source: { kind: "shipment", id: shipmentId, order_no: str(shipment.orderNo, 60), internal_no: str(shipment.irsaliyeNo, 60), customer_order_no: customerOrderNo || null, customer_order_date: customerOrderDate || null },
        issuer, customer, lines, despatch_serie: serie, customer_alias: given || aliases[0] || GIB_ALIAS, receiver_registered: aliases.length > 0,
        dispatch: { mode, despatchTime: /^\d{2}:\d{2}$/.test(String(d.despatchTime || "")) ? String(d.despatchTime) : "09:00", licensePlate: plate(d.licensePlate), trailerPlate: plate(d.trailerPlate), driverFirstName: str(d.driverFirstName, 60), driverLastName: str(d.driverLastName, 60), driverTaxNumber: String(d.driverTaxNumber || "").replace(/\D/g, ""), carrierName: str(d.carrierName, 250), carrierTaxNumber: String(d.carrierTaxNumber || "").replace(/\D/g, ""), carrierCity: city(d.carrierCity), carrierDistrict: str(d.carrierDistrict, 60), carrierAddress: str(d.carrierAddress, 400), carrierPostalCode: String(d.carrierPostalCode || "").replace(/\D/g, ""), deliveryAddress: delivery.address, deliveryCity: delivery.city, deliveryDistrict: delivery.district, deliveryPostalCode: delivery.postalCode, note: str(d.note, 500) },
      };
      const { data: doc, error: insErr } = await admin.from("e_documents").insert({ user_id: uid, document_type: "e_despatch", direction: "outbound", source_kind: "shipment", source_id: shipmentId, status: "draft", provider_key: "nilvera", issue_date: issueDate, currency: "TRY", total_amount: 0, idempotency_key: "despatch:" + shipmentId + ":" + crypto.randomUUID(), payload_snapshot: snap, provider_metadata: {} }).select("id,status,document_type,direction,source_kind,source_id,issue_date,currency,total_amount,payload_snapshot,provider_metadata,created_at").single();
      if (insErr || !doc) return reply({ ok: false, error: "Taslak kaydı oluşturulamadı." }, origin, 500);
      let created = "";
      try {
        let xslt = "";
        try { const t = await admin.from("kv_store").select("value").eq("user_id", uid).eq("key", "godo:nilvera-xslt:edespatch").maybeSingle(); const raw = String(t.data?.value || ""); if (raw.includes("xsl:stylesheet")) { const bytes = new TextEncoder().encode(raw); let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); xslt = btoa(bin); } } catch { xslt = ""; }
        const r = await nilvera("/edespatch/Draft/Create", "POST", payload(snap, xslt));
        created = String(r?.UUID || "").trim(); if (!UUID_RE.test(created)) throw new Error("Nilvera taslak kimliği dönmedi.");
        const meta = { remoteDraftUuid: created, remoteDraftCreatedAt: new Date().toISOString() };
        await admin.from("e_documents").update({ provider_metadata: meta }).eq("user_id", uid).eq("id", doc.id);
        await admin.from("e_document_events").upsert({ user_id: uid, document_id: doc.id, event_key: "remote-draft:" + created, event_type: "remote_draft_created", to_status: "draft", event_data: { provider: "nilvera" } }, { onConflict: "document_id,event_key", ignoreDuplicates: true });
        return reply({ ok: true, document: { ...doc, provider_metadata: meta }, snapshot: snap, html: await draftHtml(created) }, origin);
      } catch (e) {
        if (created) await dropDraft(created);
        await admin.from("e_documents").delete().eq("user_id", uid).eq("id", doc.id).eq("status", "draft");
        return reply({ ok: false, error: "Nilvera e-İrsaliyeyi kabul etmedi — " + errText(e) }, origin);
      }
    }

    // ---------- belge üzerinden işlemler ----------
    const id = String(body.documentId || "").trim();
    if (!UUID_RE.test(id)) return reply({ ok: false, error: "documentId gerekli." }, origin, 400);
    const event = (key: string, type: string, to: string) => admin.from("e_document_events").upsert({ user_id: uid, document_id: id, event_key: key, event_type: type, to_status: to, event_data: { provider: "nilvera" } }, { onConflict: "document_id,event_key", ignoreDuplicates: true });
    const { data: doc } = await admin.from("e_documents").select("id,status,direction,document_type,source_kind,source_id,payload_snapshot,provider_metadata,provider_document_id,document_number").eq("user_id", uid).eq("id", id).maybeSingle();
    if (!doc || doc.direction !== "outbound" || doc.source_kind !== "shipment" || doc.document_type !== "e_despatch") return reply({ ok: false, error: "e-İrsaliye taslağı bulunamadı." }, origin, 404);
    const meta = obj(doc.provider_metadata), remote = String(meta.remoteDraftUuid || ""), snap = obj(doc.payload_snapshot);

    if (action === "discard") {
      if (doc.status !== "draft") return reply({ ok: true, discarded: false }, origin);
      if (remote) await dropDraft(remote);
      await admin.from("e_documents").delete().eq("user_id", uid).eq("id", id).eq("status", "draft");
      return reply({ ok: true, discarded: true }, origin);
    }
    if (action === "view") {
      if (doc.status !== "draft" || !remote) return reply({ ok: false, error: "Bu taslağın Nilvera önizlemesi yok." }, origin);
      try { return reply({ ok: true, html: await draftHtml(remote), snapshot: snap, provider_metadata: meta }, origin); } catch (e) { return reply({ ok: false, error: "Nilvera taslağı açılamadı — " + errText(e) }, origin); }
    }
    if (action === "sync") {
      // Gönderilmiş ama numarası sevkiyata yazılamamış irsaliye için tekrar dene
      if (!doc.provider_document_id) return reply({ ok: false, error: "Belge henüz gönderilmemiş." }, origin);
      const number = String(doc.document_number || "") || await issuedNumber(String(doc.provider_document_id));
      if (!number) return reply({ ok: false, error: "Nilvera irsaliye numarasını henüz vermedi; birkaç dakika sonra tekrar deneyin." }, origin);
      const out = await admin.rpc("matrix_sync_shipment_edocument_fx", { p_user_id: uid, p_shipment_id: String(doc.source_id), p_document_type: "e_despatch", p_document_number: number, p_issue_date: String(snap.issue_date), p_invoice_snapshot: null });
      const synced = !out.error && out.data?.updated === true, now = new Date().toISOString();
      await admin.from("e_documents").update({ document_number: number, provider_metadata: { ...meta, sourceSyncStatus: synced ? "synced" : "failed", sourceSyncedAt: now } }).eq("user_id", uid).eq("id", id);
      return reply({ ok: synced, number, error: synced ? undefined : "Sevkiyata yazılamadı: " + String(out.data?.reason || out.error?.message || "") }, origin);
    }
    if (action === "send") {
      if (body.confirmSend !== true) return reply({ ok: false, error: "Gönderim için açık onay gerekli." }, origin, 400);
      if (doc.status !== "draft" || !remote) return reply({ ok: false, error: "Bu taslak gönderime uygun değil. Olası tekrar engellendi." }, origin, 409);
      const { data: claim } = await admin.from("e_documents").update({ status: "sending", last_error: null, provider_document_id: remote, ettn: remote }).eq("user_id", uid).eq("id", id).eq("status", "draft").select("id").maybeSingle();
      if (!claim) return reply({ ok: false, error: "Belge başka bir işlem tarafından alındı." }, origin, 409);
      await event("send-claim:" + remote, "send_confirmed", "sending");
      try {
        await nilvera("/edespatch/Draft/ConfirmAndSend", "POST", [{ UUID: remote, Alias: snap.customer_alias || null }]);
      } catch (e) {
        const st = Number((e as any)?.status || 0);
        if (st >= 400 && st < 500 && st !== 409) {
          await admin.from("e_documents").update({ status: "draft", provider_document_id: null, ettn: null, last_error: ("Nilvera göndermedi: " + errText(e)).slice(0, 500) }).eq("user_id", uid).eq("id", id).eq("status", "sending");
          await event("send-refused:" + Date.now(), "provider_send_refused", "draft");
          return reply({ ok: false, error: "Nilvera e-İrsaliyeyi göndermedi — " + errText(e) }, origin);
        }
        await admin.from("e_documents").update({ last_error: "Gönderim sonucu belirsiz; tekrar göndermeden önce Nilvera’dan kontrol edin." }).eq("user_id", uid).eq("id", id);
        await event("send-uncertain", "send_result_uncertain", "sending");
        return reply({ ok: false, uncertain: true, error: "Gönderim sonucu belirsiz. Çift irsaliye riskine karşı tekrar gönderim kilitlendi; birkaç dakika sonra e-Belgeler'den durumu kontrol edin." }, origin, 202);
      }
      const number = await issuedNumber(remote), now = new Date().toISOString();
      const m2 = { ...meta, submittedAt: now, sourceSyncStatus: number ? "pending" : "awaiting_provider_number" };
      const { data: done } = await admin.from("e_documents").update({ status: "submitted", document_number: number || null, submitted_at: now, attempt_count: 1, last_error: null, provider_metadata: m2 }).eq("user_id", uid).eq("id", id).select("id,status,document_type,provider_document_id,document_number,submitted_at").single();
      await event("submitted:" + remote, "provider_submitted", "submitted");
      let synced = false;
      if (number) {
        const out = await admin.rpc("matrix_sync_shipment_edocument_fx", { p_user_id: uid, p_shipment_id: String(doc.source_id), p_document_type: "e_despatch", p_document_number: number, p_issue_date: String(snap.issue_date), p_invoice_snapshot: null });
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
