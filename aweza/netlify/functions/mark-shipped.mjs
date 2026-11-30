// POST /.netlify/functions/mark-shipped   (owner only)
// Header: authorization: Bearer <ADMIN_TOKEN>
// Body:   { ref: "AW1A2B3C4D", carrier: "The Courier Guy", number: "TCG123456", url?: "https://..." }
//
// For printers without a shipping webhook (OTC): when the printer replies with a tracking number, the owner runs
//   node scripts/aweza.mjs shipped AW1A2B3C4D --carrier "The Courier Guy" --number TCG123456
// which calls this. It reads the paid order from Paystack and emails the customer their tracking. Sending the same
// ref and number twice sends one email (idempotency key).

import crypto from "node:crypto";
import { loadCatalogue } from "./_lib/catalogue.mjs";
import { paidOrder, printLines } from "./_lib/fulfil/otc.mjs";
import { PaystackError } from "./_lib/paystack.mjs";
import { mailEnabled, sendMail, shippedEmail } from "./_lib/email.mjs";
import { trackToken } from "./_lib/track-token.mjs";
import { json, log, rateLimited, siteOrigin } from "./_lib/http.mjs";

const MAX_BODY = 2 * 1024;
const REF_RE = /^AW[A-Z0-9]{6,12}$/;

export function adminOk(header, token = process.env.ADMIN_TOKEN) {
  if (!token || String(token).length < 24) return false;            // refuse weak or missing tokens outright
  const m = /^Bearer\s+(.+)$/.exec(String(header || "").trim());
  if (!m) return false;
  const a = crypto.createHash("sha256").update(m[1]).digest(), b = crypto.createHash("sha256").update(String(token)).digest();
  return crypto.timingSafeEqual(a, b);
}

const httpsOnly = u => { try { const x = new URL(String(u)); return x.protocol === "https:" ? x.href : null; } catch { return null; } };

export default async function handler(req) {
  if (req.method !== "POST") return json(405, { error: "Method not allowed." }, { allow: "POST" });
  if (rateLimited(req, "admin", 20, 10 * 60 * 1000)) return json(429, { error: "Too many tries." });
  if (!process.env.ADMIN_TOKEN) { log("config_missing", { name: "ADMIN_TOKEN" }); return json(500, { error: "ADMIN_TOKEN is not set in Netlify." }); }
  if (!adminOk(req.headers.get("authorization"))) { log("admin_rejected", {}); return json(401, { error: "Wrong admin token." }); }
  if (!mailEnabled()) return json(500, { error: "Email (RESEND_API_KEY, MAIL_FROM) is not set, so the customer can't be emailed." });

  let input;
  try { const raw = await req.text(); if (raw.length > MAX_BODY) return json(413, { error: "too large" }); input = JSON.parse(raw); }
  catch { return json(400, { error: "bad json" }); }

  const ref = String((input && input.ref) || "").trim().toUpperCase();
  const carrier = String((input && input.carrier) || "").trim().slice(0, 40);
  const number = String((input && input.number) || "").trim().slice(0, 60);
  if (!REF_RE.test(ref)) return json(400, { error: "That isn't an AWEZA order number (AW...)." });
  if (!carrier || !/^[A-Za-z0-9 -]{3,60}$/.test(number)) return json(400, { error: "Give the courier name and the tracking number." });
  const url = httpsOnly(input.url) || "https://t.17track.net/en#nums=" + encodeURIComponent(number);

  let p;
  try { p = await paidOrder(ref); }
  catch (e) { log("mark_shipped_error", { status: e instanceof PaystackError ? e.status : 0 }); return json(503, { error: "Couldn't reach Paystack. Try again in a minute." }); }
  if (!p) return json(404, { error: `No paid order ${ref} in Paystack.` });

  const cat = loadCatalogue();
  const items = printLines(p.order, cat).map(l => ({ name: l.name, size: l.size, qty: l.qty }));
  const mail = shippedEmail({ siteUrl: siteOrigin(req), ref, token: trackToken(ref), first: p.order.customer.firstName, items, shipments: [{ carrier, number, url }], test: p.test, local: true });
  const r = await sendMail({ to: p.order.customer.email, subject: mail.subject, html: mail.html, text: mail.text, idempotencyKey: `shipped:${ref}:${number}` });
  log(r.ok ? "email_sent" : "email_failed", { type: "shipped", status: r.status || 0, test: p.test });
  return r.ok ? json(200, { ok: true, ref, test: p.test }) : json(r.retryable ? 503 : 502, { error: "The email didn't send (Resend HTTP " + r.status + ")." });
}
