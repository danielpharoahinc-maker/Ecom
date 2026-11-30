# Switching the printer from Printify to OTC Printing

OTC Printing (otcprinting.co.za, Oudtshoorn) prints on demand with no minimum and ships white-label to the customer.
They have **no API and no Shopify app**: they take each order as an email to `info@otcprinting.co.za`. So that is how
the site connects to them.

## How an order flows with `FULFILMENT=otc`

1. Customer pays on Paystack. Paystack calls `paystack-webhook`, which checks the signature and re-prices the order.
2. The site emails a **print order** to `OTC_ORDER_EMAIL`: design code, tee colour, print position, size, quantity,
   then the customer's name, phone, address and courier note. You (`OWNER_EMAIL`) are copied and are the reply-to.
3. The customer gets the usual "Your AWEZA order is in" email.
4. OTC prints (5 to 7 working days), ships with Aramex or The Courier Guy, and **replies to you** with the tracking number.
5. You run one command, and the customer gets the "On its way" email with the tracking link:

   ```
   node scripts/aweza.mjs shipped AW1A2B3C4D --carrier "Aramex" --number 123456789
   ```

6. OTC invoices you. Pay it. (New clients prepay per invoice.)

The tracking page (`#/track`) reads the order from Paystack and shows "Sent to our printer" until then. It does not
show the courier number: the customer has that in their email. (Storing shipping status would need a database. Not
worth it until there are real orders.)

**Test payments (Paystack test keys) never reach OTC.** The print order goes to `OWNER_EMAIL` only, marked
"TEST ORDER. Do not print."

A retried webhook cannot send OTC the same order twice within 24 hours (Resend idempotency key `otc-order:<ref>`).
Paystack only retries when we answer with an error, so in practice an order is sent once.

## Before you switch (only you can do these)

- [ ] Agree terms with OTC: price per tee per size, shipping rate, how they invoice. Get the current PDF price list.
- [ ] Send OTC the artwork, **one file per design, named exactly after the design code**, front and back:
      `signature-lips`, `sweet-cupcake`, `ceo-of-bad-decisions`, `zero-exes`, `captain-save`, `need-a-hug`,
      `black-out`, `time-of-your-life`. Ask them to confirm the print position and size for each.
- [ ] Confirm sizes. The site now sells **S to 3XL** (4XL and 5XL removed). OTC's Classic tee goes XS to 4XL (3XL and
      4XL cost R5 more); ask which sizes the Vic Bay heavyweight comes in, and send their size chart so the size guide
      can be updated (it still shows Printify's garment measurements).
- [ ] Ask about their December closure (expected about 10 December to mid January). Orders in that window wait weeks.
- [ ] Re-price with OTC's real numbers (see the margin maths below) and update `data/products.js`.

Already done in the code: delivery estimate is 7 to 10 working days and the delivery fee is R100 (Aramex, up to 12
tees, charged at cost). **Deploy these only when you switch to OTC**: on Printify, R100 doesn't cover its ~R177 shipping.

## Netlify environment variables

| Name | Value |
| --- | --- |
| `FULFILMENT` | `otc` (leave unset or `printify` to keep Printify) |
| `OTC_ORDER_EMAIL` | `info@otcprinting.co.za`, or the address OTC tells you to use |
| `OWNER_EMAIL` | your email: copy of every order, OTC's replies, and all test orders |
| `ADMIN_TOKEN` | a long random secret, at least 24 characters, for the `shipped` command. Make one with `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"` |
| `RESEND_API_KEY`, `MAIL_FROM` | already needed for customer emails; OTC orders are sent the same way |

Set the same `ADMIN_TOKEN` and `SITE_URL` in your own terminal before running `shipped`. Then run
`node scripts/aweza.mjs doctor --site <your site>` with `FULFILMENT=otc` set to check it all.

## First run

1. With Paystack **test** keys, place a test order. You should get the `[TEST] AWEZA print order` email. Check that it's clear.
2. Forward that test email to OTC and ask: "Is this everything you need?" Adjust before going live.
3. Switch to live keys, place one real order for yourself, and check that OTC prints and ships it.

## OTC prices and margin

OTC's public price list (otcprinting.co.za/price-list-for-t-shirt-printing, last updated August 2023; ask for the
current PDF). Per tee with a front **and** back print on a **white** tee, 1 to 12 tees, A4 print or smaller:

| Tee | Excl. VAT | Incl. 15% VAT (what you pay) |
| --- | --- | --- |
| Vic Bay heavyweight, 185 g, made in SA | R202.50 | R232.88 |
| Classic, 165 g, made in India | R217.50 | R250.13 |
| Mauritian premium, 160 g | R229.50 | R263.93 |

Prints bigger than A4 are priced per design. The AWEZA back prints may be bigger than A4: check with OTC.

Profit per tee = price − OTC tee (incl. VAT) − Paystack fee (about 3%). Delivery is charged at what Aramex costs.
With the Vic Bay tee: single tee at R450 leaves about **R204**; in a 2-for-R800 or 3-for-R1 200 deal (R400 a tee) about **R155**.

## Going back to Printify

Set `FULFILMENT=printify` (or delete it) and redeploy. Nothing else changes.
