// Fulfilment through Printify: the order is created by API and Printify reports shipping by webhook.
// This is the original AWEZA flow, moved behind the shared fulfilment interface (see index.mjs).

import { createOrder, findExistingOrder, findOrderByLabel, sendToProduction, isDuplicateError, PrintifyError } from "../printify.mjs";
import { log } from "../http.mjs";

export const name = "printify";
export const local = false;          // ships from the US

/** Is this error worth a Paystack retry? */
export function retryable(e) {
  if (e && e.code === "config") return true;
  if (!(e instanceof PrintifyError)) return true;               // network, timeout
  return e.status === 429 || e.status >= 500 || e.status === 401 || e.status === 403;
}

/** @returns {Promise<{status:"created"|"duplicate", id?:string}>} */
export async function submit({ checkoutId, ref, label, order, cat, isTest }) {
  const existing = await findExistingOrder({ externalId: checkoutId, label });
  if (existing) return { status: "duplicate", id: existing.id };

  const { customer: c, address: a } = order;
  const body = {
    external_id: checkoutId,
    label,
    line_items: order.lines.map(l => {
      const pv = cat.variants[l.id];
      return { product_id: pv.printify_product_id, variant_id: pv.sizes[l.size].variant_id, quantity: l.qty };
    }),
    shipping_method: 1,
    // Printify emails the customer when it ships. Set PRINTIFY_NOTIFY_CUSTOMER=false once our own emails are confirmed working.
    send_shipping_notification: process.env.PRINTIFY_NOTIFY_CUSTOMER !== "false",
    address_to: {
      first_name: c.firstName, last_name: c.lastName, email: c.email, phone: c.phone,
      country: "ZA", region: a.province, address1: a.line1,
      address2: [a.line2, a.suburb].filter(Boolean).join(", "),
      city: a.city, zip: a.postalCode,
    },
  };

  let created;
  try { created = await createOrder(body); }
  catch (e) { if (isDuplicateError(e)) return { status: "duplicate" }; throw e; }

  if (process.env.PRINTIFY_AUTO_SEND === "true" && !isTest && created.id) {
    try { await sendToProduction(created.id); log("sent_to_production", { ref, printifyOrderId: created.id }); }
    catch (e) { log("send_to_production_failed", { ref, printifyOrderId: created.id, status: e && e.status }); }   // owner approves by hand
  }
  return { status: "created", id: created.id };
}

// ---------- tracking ----------

const httpsOnly = u => { try { const x = new URL(String(u)); return x.protocol === "https:" ? x.href : null; } catch { return null; } };
const prettyCarrier = c => String(c || "").replace(/[-_]+/g, " ").trim().replace(/\b\w/g, m => m.toUpperCase()).slice(0, 40) || "Courier";

/** Turn a Printify order into a stage the customer understands. */
export function describeOrder(o) {
  const ships = (Array.isArray(o.shipments) ? o.shipments : []).filter(s => s && (s.number || s.url));
  const status = String(o.status || "");
  const allDelivered = ships.length > 0 && ships.every(s => s.delivered_at);
  if (status === "canceled") return { stage: -1, title: "Cancelled", detail: "This order was cancelled. If you didn't ask for that, message us and we'll sort it out.", issue: true };
  if (allDelivered) return { stage: 3, title: "Delivered", detail: "Your order has been delivered. Enjoy.", issue: false };
  if (ships.length || status === "fulfilled" || status === "partially-fulfilled") {
    return { stage: 2, title: status === "partially-fulfilled" ? "Part of your order is on its way" : "On its way", detail: ships.length ? "Your parcel has left the printer. Use the tracking details below." : "Your order has been printed and is being handed to the courier. Tracking appears here as soon as it is added.", issue: false };
  }
  if (["in-production", "sending-to-production", "sending_to_production_delegate", "sending_to_production_delegate_sync"].includes(status)) {
    return { stage: 1, title: "Being printed", detail: "Your tee is being printed just for you. Tracking appears here once it ships.", issue: false };
  }
  if (["has-issues", "on-hold", "unfulfillable", "source-check-failed", "payment-not-received"].includes(status)) {
    return { stage: 0, title: "We're checking your order", detail: "Something needs a quick look on our side. We'll be in touch by email if we need anything from you.", issue: true };
  }
  return { stage: 0, title: "Order received", detail: "We have your order and it's about to go to print.", issue: false };
}

export function itemsOf(o, cat) {
  const out = [];
  for (const li of Array.isArray(o.line_items) ? o.line_items : []) {
    let name = "", size = "";
    for (const [slug, pv] of Object.entries(cat.variants)) {
      if (String(pv.printify_product_id) !== String(li.product_id)) continue;
      const p = cat.byId.get(slug); name = p ? p.name : slug;
      size = Object.entries(pv.sizes).find(([, v]) => Number(v.variant_id) === Number(li.variant_id))?.[0] || "";
      break;
    }
    out.push({ name: name || "AWEZA tee", size, qty: Number(li.quantity) || 1 });
  }
  return out;
}

export const shipmentsOf = o => (Array.isArray(o.shipments) ? o.shipments : []).filter(s => s && (s.number || s.url)).map(s => ({
  carrier: prettyCarrier(s.carrier),
  number: s.number ? String(s.number).slice(0, 60) : "",
  url: httpsOnly(s.url) || (s.number ? "https://t.17track.net/en#nums=" + encodeURIComponent(String(s.number).slice(0, 60)) : null),
  deliveredAt: s.delivered_at ? String(s.delivered_at).slice(0, 10) : "",
}));

/** The order behind one of our refs, in the shape track-order shows, or null. */
export async function lookup(ref, cat) {
  // Test-mode orders are labelled TEST-<ref>; try the live label first.
  const o = (await findOrderByLabel(ref)) || (await findOrderByLabel("TEST-" + ref));
  if (!o) return null;
  return {
    email: o.address_to && String(o.address_to.email || "").trim().toLowerCase(),
    placedAt: o.created_at ? String(o.created_at).slice(0, 10) : "",
    items: itemsOf(o, cat),
    shipments: shipmentsOf(o),
    view: describeOrder(o),
  };
}
