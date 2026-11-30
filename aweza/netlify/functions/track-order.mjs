// POST /.netlify/functions/track-order
// Body: { ref: "AW1A2B3C4D", email: "customer@example.com" }
// Looks the order up with the printer in use (Printify by label, or for OTC the paid Paystack transaction), checks the
// email matches the one on the order, and returns only safe fields: a stage, items, and tracking links. Never the address or phone.

import { loadCatalogue } from "./_lib/catalogue.mjs";
import { provider } from "./_lib/fulfil/index.mjs";
import { json, log, rateLimited } from "./_lib/http.mjs";
import { tokenOk } from "./_lib/track-token.mjs";

const MAX_BODY = 2 * 1024;
const NOT_FOUND = "We couldn't find an order with those details. Check the order number and the email you used. If you only just paid, give it a few minutes and try again.";
const REF_RE = /^AW[A-Z0-9]{6,12}$/;

function sameOrigin(req) {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const allowed = new Set([new URL(req.url).origin]);
  try { if (process.env.SITE_URL) allowed.add(new URL(process.env.SITE_URL).origin); } catch { /* ignore */ }
  return allowed.has(origin);
}

export default async function handler(req) {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" }, { allow: "POST" });
  if (!sameOrigin(req)) return json(403, { error: "Forbidden" });
  if (rateLimited(req, "track", 12, 10 * 60 * 1000)) return json(429, { error: "Too many tries. Please wait a few minutes and try again." });

  let input;
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY) return json(413, { error: "That request is too large." });
    input = JSON.parse(raw);
  } catch { return json(400, { error: "Something is off with that request. Refresh and try again." }); }

  const ref = String((input && input.ref) || "").trim().toUpperCase().replace(/\s+/g, "");
  const email = String((input && input.email) || "").trim().toLowerCase();
  const token = typeof (input && input.token) === "string" ? input.token.trim() : "";
  const viaToken = !!token && REF_RE.test(ref) && tokenOk(ref, token);        // the private link from the customer's email
  if (!REF_RE.test(ref) || (!viaToken && (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254))) return json(404, { error: NOT_FOUND });

  try {
    const cat = loadCatalogue();
    const o = await provider().lookup(ref, cat);
    if (!o || (!viaToken && (!o.email || o.email !== email))) { log("track_miss", { found: !!o }); return json(404, { error: NOT_FOUND }); }
    const d = o.view;
    log("track_ok", { stage: d.stage, shipments: o.shipments.length });
    return json(200, { ref, stage: d.stage, title: d.title, detail: d.detail, issue: d.issue, placedAt: o.placedAt || "", items: o.items, shipments: o.shipments });
  } catch (e) {
    log("track_error", { status: e && e.status, name: e && e.name });
    return json(503, { error: "Tracking is temporarily unavailable. Please try again in a few minutes." });
  }
}
