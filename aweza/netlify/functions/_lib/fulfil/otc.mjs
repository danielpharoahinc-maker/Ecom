// Fulfilment through OTC Printing (George, Western Cape).
//
// OTC has no order API that we know of, so each paid order is sent to them as a print-order email (design code,
// tee colour, size, quantity, ship-to address). The owner is copied on every order and is the reply-to address, so
// OTC's reply with the tracking number lands with the owner, who passes it on with `node scripts/aweza.mjs shipped`.
// If OTC later offers an API or a Shopify-style integration, add it here: only submit() and lookup() need to change.
//
// The order record is the Paystack transaction itself (its metadata carries the packed order), so there is no
// database to run. Environment: OTC_ORDER_EMAIL (where orders go), OWNER_EMAIL (copy, reply-to, and the only
// recipient of test orders), plus the Resend settings email.mjs already needs.

import { mailEnabled, sendMail, printOrderEmail } from "../email.mjs";
import { fetchTransaction, PaystackError } from "../paystack.mjs";
import { unpackOrder } from "../catalogue.mjs";

export const name = "otc";
export const local = true;           // prints and ships inside South Africa

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const configError = msg => Object.assign(new Error(msg), { code: "config" });
class SendError extends Error { constructor(status, retry) { super("print order email failed: HTTP " + status); this.status = status; this.retry = retry; } }

export function retryable(e) {
  if (e && e.code === "config") return true;    // fix the setting and Paystack's retry delivers the order
  if (e instanceof SendError) return e.retry;
  if (e instanceof PaystackError) return true;
  return true;
}

/** One row per design and size, as the printer needs it. */
export function printLines(order, cat) {
  return order.lines.map(l => {
    const p = cat.byId.get(l.id) || {};
    return { design: l.id, name: p.name || l.id, colour: p.colourName || "", size: l.size, qty: l.qty };
  });
}

/** @returns {Promise<{status:"created"|"duplicate", id?:string}>} */
export async function submit({ checkoutId, ref, order, cat, isTest }) {
  const otc = String(process.env.OTC_ORDER_EMAIL || "").trim();
  const owner = String(process.env.OWNER_EMAIL || "").trim();
  if (!mailEnabled()) throw configError("RESEND_API_KEY / MAIL_FROM are not set, so print orders cannot be sent");
  if (!EMAIL_RE.test(owner)) throw configError("OWNER_EMAIL is not set");
  if (!isTest && !EMAIL_RE.test(otc)) throw configError("OTC_ORDER_EMAIL is not set");

  const mail = printOrderEmail({ ref: (isTest ? "TEST-" : "") + ref, lines: printLines(order, cat), customer: order.customer, address: order.address, notes: order.notes, test: isTest });
  const r = await sendMail({
    to: isTest ? owner : otc,                    // test orders never reach the printer
    cc: isTest ? [] : [owner],
    replyTo: owner,
    subject: mail.subject, html: mail.html, text: mail.text,
    idempotencyKey: "otc-order:" + checkoutId,   // a retried webhook cannot send the order twice (Resend keeps keys 24 h)
  });
  if (r.ok) return { status: "created", id: r.id || "" };
  if (r.status === 409) return { status: "duplicate" };
  throw new SendError(r.status, r.retryable);
}

// ---------- tracking ----------

function metaOf(tx) {
  let m = tx && tx.metadata;
  if (typeof m === "string") { try { m = JSON.parse(m); } catch { m = null; } }
  return m && typeof m === "object" ? m : null;
}

/** A paid AWEZA order straight from Paystack: { ref, test, paidAt, order } or null. */
export async function paidOrder(ref) {
  const tx = await fetchTransaction(ref);
  const meta = metaOf(tx);
  if (!tx || tx.status !== "success" || !meta || meta.source !== "aweza-web" || !meta.order) return null;
  let order; try { order = unpackOrder(meta.order); } catch { return null; }
  return { ref, test: tx.domain === "test", paidAt: String(tx.paid_at || tx.paidAt || tx.created_at || "").slice(0, 10), order };
}

export async function lookup(ref, cat) {
  const p = await paidOrder(ref);
  if (!p) return null;
  return {
    email: String(p.order.customer.email || "").toLowerCase(),
    placedAt: p.paidAt,
    items: printLines(p.order, cat).map(l => ({ name: l.name, size: l.size, qty: l.qty })),
    shipments: [],
    // We don't hold OTC's progress anywhere, so say only what is certainly true.
    view: { stage: 0, title: "Sent to our printer", detail: "Your order is with our printer in George. They print it fresh, then hand it to the courier. Your tracking number comes by email the moment it ships.", issue: false },
  };
}
