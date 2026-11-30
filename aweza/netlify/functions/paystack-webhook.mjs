// POST /.netlify/functions/paystack-webhook
// Receives Paystack events, verifies the signature, and on
// charge.success hands the order to the printer chosen by FULFILMENT (OTC or Printify), idempotently.
// Paystack docs: https://paystack.com/docs/payments/webhooks/
// Paystack retries any non-2xx response, so we return 5xx only when a retry
// could help (printer or email down, rate-limited, misconfigured) and 200 otherwise.

import { loadCatalogue, validateOrder, priceOrder, unpackOrder } from "./_lib/catalogue.mjs";
import { verifyWebhook } from "./_lib/paystack.mjs";
import { provider } from "./_lib/fulfil/index.mjs";
import { json, log, siteOrigin } from "./_lib/http.mjs";
import { mailEnabled, sendMail, confirmationEmail } from "./_lib/email.mjs";
import { trackToken } from "./_lib/track-token.mjs";
import { etaText } from "./_lib/eta.mjs";

const MAX_BODY = 64 * 1024;

export default async function handler(req) {
  if (req.method !== "POST") return json(405, { error: "Method not allowed." }, { allow: "POST" });

  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) {
    log("config_missing", { name: "PAYSTACK_SECRET_KEY" });
    return json(500, { error: "not configured" }); // fail closed; Paystack will retry
  }

  const rawBody = await req.text();
  if (rawBody.length > MAX_BODY) return json(413, { error: "too large" });

  const v = verifyWebhook({
    secret,
    signature: req.headers.get("x-paystack-signature"),
    rawBody,
  });
  if (!v.ok) {
    log("webhook_rejected", { reason: v.reason });
    return json(401, { error: "invalid signature" });
  }

  let event;
  try { event = JSON.parse(rawBody); } catch { return json(400, { error: "bad json" }); }
  const webhookId = (event && event.data && event.data.id) || null;

  if (!event || event.event !== "charge.success") {
    log("webhook_ignored", { webhookId, type: event && String(event.event).slice(0, 40) });
    return json(200, { received: true, ignored: true });
  }

  const payment = event.data || {};
  const meta = payment.metadata || {};
  const checkoutId = payment.reference;   // = our order ref; the idempotency key for the printer
  if (meta.source !== "aweza-web" || !meta.order || !checkoutId || payment.status !== "success") {
    log("webhook_not_ours", { webhookId });
    return json(200, { received: true, ignored: true });
  }
  const ref = typeof meta.ref === "string" ? meta.ref.slice(0, 32) : "";
  const isTest = payment.domain === "test";

  // Rebuild and re-validate the order, then re-price it from the catalogue.
  let order, pricing;
  try {
    const packed = unpackOrder(meta.order);
    order = validateOrder({ ...packed, lines: packed.lines.map(({ id, size, qty }) => ({ id, size, qty })) }, undefined, { skipDrop: true });
    pricing = priceOrder(order.lines, undefined, packed.ref);
    if (String(payment.currency).toUpperCase() !== "ZAR" || payment.amount !== pricing.totalCents || packed.totalCents !== pricing.totalCents) {
      log("manual_review", { ref, checkoutId, reason: "amount_mismatch", paid: payment.amount, expected: pricing.totalCents, quoted: packed.totalCents });
      return json(200, { received: true, status: "manual_review" });
    }
  } catch (e) {
    log("manual_review", { ref, checkoutId, reason: "order_rebuild_failed", message: String(e && e.message).slice(0, 120) });
    return json(200, { received: true, status: "manual_review" });
  }

  const cat = loadCatalogue();
  const label = (isTest ? "TEST-" : "") + (ref || checkoutId).slice(0, 40);

  let ful;
  try { ful = provider(); } catch (e) { log("config_missing", { name: "FULFILMENT" }); return json(503, { error: "fulfilment not configured" }); }

  try {
    const r = await ful.submit({ checkoutId, ref, label, order, pricing, cat, isTest });
    if (r.status === "duplicate") {
      log("duplicate_skipped", { ref, checkoutId, provider: ful.name, orderId: r.id || null });
      return json(200, { received: true, status: "duplicate" });
    }
    log("fulfilment_order_created", { ref, checkoutId, provider: ful.name, orderId: r.id || null, lines: order.lines.length, amount: pricing.totalCents, test: isTest });

    // Order confirmation email. Sent only when the order was freshly created, so a retried webhook cannot
    // send it twice; a failure here never fails the payment.
    if (mailEnabled()) {
      try {
        const names = new Map(cat.products.map(p => [p.id, p.name]));
        const items = pricing.lines.map(l => ({ name: names.get(l.id) || l.name, size: l.size, qty: l.qty, price: l.unit * l.qty * 100 }));
        const mail = confirmationEmail({ siteUrl: siteOrigin(req), ref, token: trackToken(ref), first: order.customer.firstName, items, pricing, eta: etaText(cat.config), test: isTest });
        const m = await sendMail({ to: order.customer.email, subject: mail.subject, html: mail.html, text: mail.text, idempotencyKey: "confirm:" + checkoutId });
        log(m.ok ? "email_sent" : "email_failed", { type: "confirmation", status: m.status || 0, test: isTest });
      } catch (e) { log("email_failed", { type: "confirmation", name: String(e && e.name) }); }
    }
    return json(200, { received: true, status: "created", provider: ful.name });
  } catch (e) {
    const retry = ful.retryable(e);
    log("fulfilment_error", { ref, checkoutId, provider: ful.name, status: (e && e.status) || 0, retryable: retry, code: (e && e.code) || String(e && e.name) });
    if (retry) return json(503, { error: "fulfilment temporarily unavailable" });
    log("manual_review", { ref, checkoutId, reason: "printer_rejected_order", provider: ful.name });
    return json(200, { received: true, status: "manual_review" });
  }
}
