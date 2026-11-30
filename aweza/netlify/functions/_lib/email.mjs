// Customer emails (order confirmed, on its way, delivered) sent through Resend (https://resend.com).
// Switched on by two environment variables: RESEND_API_KEY and MAIL_FROM (e.g. "AWEZA <orders@your-domain>").
// If they are not set, nothing is sent and nothing breaks: the order flow carries on and Printify's own emails
// (if left on) still reach the customer.

import { fetchWithTimeout } from "./http.mjs";

const RESEND_URL = "https://api.resend.com/emails";

export const mailEnabled = () => !!(process.env.RESEND_API_KEY && process.env.MAIL_FROM);

export const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const rand = cents => "R" + String(Math.round(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

/** @returns {{ok:true,id?:string}|{ok:false,retryable:boolean,status:number}} */
export async function sendMail({ to, cc, replyTo, subject, html, text, idempotencyKey }) {
  if (!mailEnabled()) return { ok: false, retryable: false, status: 0, skipped: true };
  const body = { from: process.env.MAIL_FROM, to: [to], subject, html, text };
  const ccList = (Array.isArray(cc) ? cc : [cc]).filter(Boolean);
  if (ccList.length) body.cc = ccList;
  if (replyTo || process.env.MAIL_REPLY_TO) body.reply_to = replyTo || process.env.MAIL_REPLY_TO;
  try {
    const res = await fetchWithTimeout(RESEND_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "content-type": "application/json",
        ...(idempotencyKey ? { "idempotency-key": String(idempotencyKey).slice(0, 200) } : {}),
      },
      body: JSON.stringify(body),
    }, 8000);
    const data = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, id: data && data.id };
    return { ok: false, status: res.status, retryable: res.status === 429 || res.status >= 500 };
  } catch {
    return { ok: false, status: 0, retryable: true };
  }
}

// ---------- templates ----------
const RED = "#d7191f", INK = "#0a0a0a", MUTED = "#555555";

function layout({ preheader, heading, bodyHtml, cta, footer }) {
  const button = cta ? `<p style="margin:26px 0 8px"><a href="${esc(cta.url)}" style="display:inline-block;background:${RED};color:#ffffff;text-decoration:none;font:700 16px/1 Arial,Helvetica,sans-serif;padding:16px 28px;border-radius:999px">${esc(cta.label)}</a></p>` : "";
  return `<!doctype html><html><body style="margin:0;background:#f4f4f2"><span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader || "")}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f2"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px">
<tr><td style="padding:26px 28px 6px;font:400 26px Georgia,'Times New Roman',serif;color:${INK}">AWEZA<sup style="font-size:10px">™</sup></td></tr>
<tr><td style="padding:8px 28px 28px;font:400 16px/1.55 Arial,Helvetica,sans-serif;color:${INK}">
<h1 style="margin:10px 0 14px;font:400 30px/1.1 Georgia,'Times New Roman',serif;color:${INK}">${heading}</h1>
${bodyHtml}${button}
<p style="margin:26px 0 0;font-size:13px;color:${MUTED}">${footer || "Time of your life."}</p>
</td></tr></table></td></tr></table></body></html>`;
}

const itemRows = items => items.map(i => `<tr><td style="padding:6px 0;color:${INK}">${i.qty} × ${esc(i.name)}${i.size ? `, size ${esc(i.size)}` : ""}</td><td align="right" style="padding:6px 0;color:${INK}">${i.price != null ? rand(i.price) : ""}</td></tr>`).join("");
const itemText = items => items.map(i => `  ${i.qty} x ${i.name}${i.size ? ", size " + i.size : ""}${i.price != null ? "  " + rand(i.price) : ""}`).join("\n");
const trackUrl = (siteUrl, ref, token) => `${siteUrl}/#/track/${encodeURIComponent(ref)}${token ? "." + token : ""}`;
const subj = (s, test) => (test ? "[TEST] " : "") + s;

/** Order confirmed. pricing = server pricing (cents); eta = {text} or null. */
export function confirmationEmail({ siteUrl, ref, token, first, items, pricing, eta, test }) {
  const url = trackUrl(siteUrl, ref, token);
  const rows = [["Subtotal", rand(pricing.subtotalCents)]];
  if (pricing.discountCents) rows.push(["Discounts", "-" + rand(pricing.discountCents)]);
  rows.push(["Delivery", pricing.deliveryCents ? rand(pricing.deliveryCents) : "Free"]);
  const totals = rows.map(([k, v]) => `<tr><td style="padding:3px 0;color:${MUTED}">${esc(k)}</td><td align="right" style="padding:3px 0;color:${INK}">${esc(v)}</td></tr>`).join("");
  const html = layout({
    preheader: `Order ${ref} is in. We're printing it now.`,
    heading: `Paid. Good <em style="color:${RED}">decision.</em>`,
    bodyHtml: `<p style="margin:0 0 14px">Hi ${esc(first || "there")}, thanks for your order. We print every tee fresh, then ship it to your door.</p>
<p style="margin:0 0 6px;font-size:13px;letter-spacing:.1em;text-transform:uppercase;color:${MUTED}">Order number</p>
<p style="margin:0 0 18px;font:700 20px 'Courier New',monospace;color:${RED}">${esc(ref)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e3e3e3;border-bottom:1px solid #e3e3e3;margin:0 0 12px">${itemRows(items)}</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${totals}<tr><td style="padding:8px 0 0;font-weight:700">Total</td><td align="right" style="padding:8px 0 0;font:700 20px Georgia,serif;color:${RED}">${rand(pricing.totalCents)}</td></tr></table>
${eta ? `<p style="margin:18px 0 0"><b>Estimated arrival:</b> ${esc(eta)}</p>` : ""}
<p style="margin:12px 0 0;color:${MUTED}">We'll email you again with your tracking number as soon as your parcel ships.</p>`,
    cta: { label: "Track your order", url },
  });
  const text = `Hi ${first || "there"}, thanks for your order. We print every tee fresh, then ship it to your door.\n\nOrder number: ${ref}\n\n${itemText(items)}\n\nTotal: ${rand(pricing.totalCents)}\n${eta ? "Estimated arrival: " + eta + "\n" : ""}\nTrack your order: ${url}\n\nWe'll email you again with your tracking number as soon as your parcel ships.\n\nAWEZA. Time of your life.`;
  return { subject: subj(`Your AWEZA order ${ref} is in`, test), html, text };
}

/** Parcel shipped. shipments = [{carrier, number, url}]. */
export function shippedEmail({ siteUrl, ref, token, first, items, shipments, test, local = false }) {
  const url = trackUrl(siteUrl, ref, token);
  const ships = shipments.map(s => `<div style="background:#f6f6f4;border-radius:10px;padding:14px 16px;margin:0 0 12px"><p style="margin:0 0 4px;font-weight:700">${esc(s.carrier)}</p>${s.number ? `<p style="margin:0 0 8px;color:${MUTED}">Tracking number <b style="font-family:'Courier New',monospace;color:${INK}">${esc(s.number)}</b></p>` : ""}${s.url ? `<a href="${esc(s.url)}" style="color:${RED};font-weight:700">Track the parcel</a>` : ""}</div>`).join("");
  const html = layout({
    preheader: `Order ${ref} is on its way.`,
    heading: `On its <em style="color:${RED}">way.</em>`,
    bodyHtml: `<p style="margin:0 0 14px">Hi ${esc(first || "there")}, your parcel has left the printer and is with the courier.</p>
${ships}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 0">${itemRows(items)}</table>
<p style="margin:14px 0 0;color:${MUTED}">${local ? "Courier updates can take a few hours to show up after it ships. Most parcels arrive within a few working days." : "Courier updates can take a day or two to show up after it ships. International parcels to South Africa can take a while, so please be patient with us."}</p>`,
    cta: { label: "See your order", url },
  });
  const text = `Hi ${first || "there"}, your parcel has left the printer and is with the courier.\n\n${shipments.map(s => `${s.carrier}${s.number ? "\nTracking number: " + s.number : ""}${s.url ? "\nTrack the parcel: " + s.url : ""}`).join("\n\n")}\n\n${itemText(items)}\n\n${local ? "Most parcels arrive within a few working days." : "International parcels to South Africa can take a while."}\n\nSee your order: ${url}\n\nOrder number: ${ref}\nAWEZA. Time of your life.`;
  return { subject: subj(`Your AWEZA order ${ref} is on its way`, test), html, text };
}

/** Parcel delivered. */
export function deliveredEmail({ siteUrl, ref, token, first, test }) {
  const url = trackUrl(siteUrl, ref, token);
  const html = layout({
    preheader: `Order ${ref} has been delivered.`,
    heading: `Delivered. <em style="color:${RED}">Enjoy.</em>`,
    bodyHtml: `<p style="margin:0 0 14px">Hi ${esc(first || "there")}, your AWEZA order has been delivered. We hope you love it.</p><p style="margin:0;color:${MUTED}">Something not right? Reply to this email with your order number (${esc(ref)}) and a photo, and we'll sort it out.</p>`,
    cta: { label: "View your order", url },
  });
  const text = `Hi ${first || "there"}, your AWEZA order has been delivered. We hope you love it.\n\nSomething not right? Reply to this email with your order number (${ref}) and a photo.\n\nView your order: ${url}\n\nAWEZA. Time of your life.`;
  return { subject: subj(`Your AWEZA order ${ref} has been delivered`, test), html, text };
}

/**
 * Print order for the printer (OTC), and a copy for the owner. Plain and scannable: one row per design and size,
 * then exactly where it ships. lines = [{ design, name, colour, size, qty }]. Contains the customer's address, so it
 * goes only to the printer and the owner, never into logs.
 */
export function printOrderEmail({ ref, lines, customer, address, notes, test }) {
  const total = lines.reduce((n, l) => n + l.qty, 0);
  const addr = [address.line1, address.line2, address.suburb, address.city, address.province, address.postalCode].filter(Boolean);
  const cell = "padding:8px 10px;border:1px solid #dcdcdc;text-align:left";
  const rows = lines.map(l => `<tr><td style="${cell}"><b>${esc(l.design)}</b><br><span style="color:${MUTED}">${esc(l.name)}</span></td><td style="${cell}">${esc(l.colour || "")}</td><td style="${cell}">${esc(l.print || "Front + back")}</td><td style="${cell};font-weight:700">${esc(l.size)}</td><td style="${cell};font-weight:700">${l.qty}</td></tr>`).join("");
  const html = `<!doctype html><html><body style="margin:0;padding:20px;font:400 15px/1.5 Arial,Helvetica,sans-serif;color:${INK}">
${test ? `<p style="background:#fff3cd;padding:10px 12px;border-radius:6px;margin:0 0 14px"><b>TEST ORDER. Do not print.</b> This only went to AWEZA.</p>` : ""}
<h1 style="font-size:22px;margin:0 0 4px">AWEZA print order ${esc(ref)}</h1>
<p style="margin:0 0 16px;color:${MUTED}">${total} tee${total === 1 ? "" : "s"}. Artwork: the AWEZA file named after each design code.</p>
<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 18px"><tr><th style="${cell}">Design code</th><th style="${cell}">Tee colour</th><th style="${cell}">Print</th><th style="${cell}">Size</th><th style="${cell}">Qty</th></tr>${rows}</table>
<h2 style="font-size:16px;margin:0 0 6px">Ship to</h2>
<p style="margin:0 0 4px"><b>${esc(customer.firstName)} ${esc(customer.lastName)}</b>, ${esc(customer.phone)}</p>
<p style="margin:0 0 4px">${addr.map(esc).join("<br>")}<br>South Africa</p>
${notes ? `<p style="margin:8px 0 0"><b>Courier note:</b> ${esc(notes)}</p>` : ""}
<p style="margin:20px 0 0">Please ship white-label: no OTC invoice or branding in the parcel.</p>
<p style="margin:10px 0 0">When it ships, please <b>reply to this email with the courier and tracking number</b> so we can send it to the customer. Questions about this order: reply here and quote ${esc(ref)}.</p>
<p style="margin:16px 0 0">Thanks,<br>AWEZA</p>
</body></html>`;
  const text = `${test ? "TEST ORDER. Do not print. This only went to AWEZA.\n\n" : ""}AWEZA print order ${ref}\n${total} tee(s). Artwork: the AWEZA file named after each design code.\n\n${lines.map(l => `  ${l.qty} x ${l.design} (${l.name})${l.colour ? ", " + l.colour : ""}, ${l.print || "front + back"}, size ${l.size}`).join("\n")}\n\nShip to:\n${customer.firstName} ${customer.lastName}, ${customer.phone}\n${addr.join("\n")}\nSouth Africa\n${notes ? "\nCourier note: " + notes + "\n" : ""}\nPlease ship white-label: no OTC invoice or branding in the parcel.\nWhen it ships, please reply with the courier and tracking number. Quote ${ref} in any question about this order.\n\nThanks,\nAWEZA`;
  return { subject: `${test ? "[TEST] " : ""}AWEZA print order ${ref}: ${total} tee${total === 1 ? "" : "s"}`, html, text };
}
