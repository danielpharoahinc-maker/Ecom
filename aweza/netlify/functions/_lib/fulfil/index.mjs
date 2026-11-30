// Which printer fulfils paid orders. One environment variable switches it: FULFILMENT=otc or FULFILMENT=printify.
// Every provider exports the same things:
//   name, local            (local = ships inside South Africa; changes customer email wording)
//   submit(ctx)            ctx = { checkoutId, ref, label, order, pricing, cat, isTest } -> { status: "created"|"duplicate", id? }
//   lookup(ref, cat)       -> { email, placedAt, items, shipments, view: {stage,title,detail,issue} } | null
//   retryable(err)         -> should Paystack retry the webhook?

import * as printify from "./printify.mjs";
import * as otc from "./otc.mjs";

export const PROVIDERS = { printify, otc };

// Printify stays the default until FULFILMENT=otc is set, so deploying this code changes nothing by itself.
export function provider(env = process.env) {
  const want = String(env.FULFILMENT || "printify").trim().toLowerCase();
  const p = PROVIDERS[want];
  if (!p) throw Object.assign(new Error(`Unknown FULFILMENT "${want}" (use otc or printify)`), { code: "config" });
  return p;
}
