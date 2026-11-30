// Paystack webhook verification.
// Reference: https://paystack.com/docs/payments/webhooks/
//   header  x-paystack-signature = HMAC-SHA512(secret key, raw request body), hex.
// There is no separate webhook secret: the same secret key that creates transactions signs the events.
// Paystack has no timestamp header, so replays are harmless by design: the order is created idempotently
// (by the fulfilment provider, keyed on the transaction reference) and the amount is re-checked against our own price list.

import crypto from "node:crypto";
import { fetchWithTimeout } from "./http.mjs";

export function signPayload(secret, rawBody) {
  return crypto.createHmac("sha512", String(secret)).update(rawBody).digest("hex");
}

/** @returns {{ ok: true } | { ok: false, reason: string }} */
export function verifyWebhook({ secret, signature, rawBody }) {
  if (!secret || !/^sk_(test|live)_/.test(String(secret))) return { ok: false, reason: "secret_missing" };
  if (!signature) return { ok: false, reason: "headers_missing" };
  const expected = Buffer.from(signPayload(secret, rawBody), "utf8");
  const got = Buffer.from(String(signature).trim().toLowerCase(), "utf8");
  return got.length === expected.length && crypto.timingSafeEqual(got, expected) ? { ok: true } : { ok: false, reason: "bad_signature" };
}

// ---------- reading a transaction back (used as the order record when the printer has no API) ----------
// Reference: https://paystack.com/docs/api/transaction/#verify  GET /transaction/verify/:reference
export class PaystackError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/**
 * The Paystack transaction for one of our order refs, or null if Paystack has none.
 * Throws PaystackError on a network error, 401/403 (bad key) or 5xx, so callers can tell "no such order" from "can't look".
 */
export async function fetchTransaction(reference, ms = 6000) {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) throw Object.assign(new PaystackError(0, "PAYSTACK_SECRET_KEY is not set"), { code: "config" });
  let res;
  try {
    res = await fetchWithTimeout("https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference), {
      headers: { authorization: "Bearer " + key, "user-agent": "AWEZA-Netlify/1.0" },
    }, ms);
  } catch (e) { throw new PaystackError(0, "network: " + String(e && e.name)); }
  const body = await res.json().catch(() => ({}));
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new PaystackError(res.status, "HTTP " + res.status);
  return body && body.data ? body.data : null;
}
