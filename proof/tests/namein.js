// Your name is your account: first time creates it, any new browser with the same name gets the SAME account back,
// and a remembered name signs back in silently. A fake Supabase keeps accounts by email like the real one does.
const { chromium, devices } = require('playwright');
const SUPA = 'https://kfnetfsyvhyysjjhpwue.supabase.co';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const server = { users: new Map(), signups: 0, signins: 0 };
const sess = (u) => ({ access_token: 'a.b.c', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r' + u.id, user: u });
const mock = async (r) => {
  const u = new URL(r.request().url()), m = r.request().method(); if (m === 'OPTIONS') return r.fulfill({ status: 200, headers: cors });
  const J = (o, s = 200) => r.fulfill({ status: s, headers: cors, contentType: 'application/json', body: JSON.stringify(o) });
  const body = JSON.parse(r.request().postData() || '{}');
  if (u.pathname.endsWith('/auth/v1/token')) { const x = server.users.get(body.email); if (!x || x.pw !== body.password) return J({ code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400); server.signins++; return J(sess(x.user)); }
  if (u.pathname.endsWith('/auth/v1/signup')) { if (server.users.has(body.email)) return J({ code: 422, error_code: 'user_already_exists', msg: 'User already registered' }, 422); const user = { id: 'u' + (server.users.size + 1), aud: 'authenticated', email: body.email, app_metadata: { provider: 'email' }, user_metadata: body.data || {} }; server.users.set(body.email, { pw: body.password, user }); server.signups++; return J(sess(user)); }
  if (u.pathname.endsWith('/auth/v1/user')) return J([...server.users.values()][0]?.user || {});
  if (u.pathname.endsWith('/logout')) return r.fulfill({ status: 204, headers: cors, body: '' });
  if (u.pathname === '/rest/v1/profiles' && m === 'GET') return J([]);
  if (['/rest/v1/proofs', '/rest/v1/respects', '/rest/v1/clubs'].includes(u.pathname) && m === 'GET') return J([]);
  if (u.pathname.startsWith('/rest/v1/rpc/')) return J([]);
  return r.fulfill({ status: 201, headers: cors, body: '' });
};
const tick = async (p, t = 400) => p.waitForTimeout(t);
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const fresh = async () => { const ctx = await b.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block', permissions: ['camera', 'microphone'] }); await ctx.route(`${SUPA}/**`, mock); const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); await p.goto('http://localhost:8765/'); return { ctx, p, errs }; };
  // 1. first time on a phone: onboarding, name step creates the account
  let { ctx, p, errs } = await fresh();
  await p.click('[data-start]'); await p.waitForSelector('.ob');
  await p.locator('.choice').first().click(); await p.click('[data-next]'); await tick(p); await p.locator('.choice').nth(2).click(); await p.click('[data-next]'); await tick(p);
  for (const k of ['train', 'build', 'faith']) await p.locator(`.ctile[data-k="${k}"]`).click(); await p.click('[data-next]'); await tick(p);
  await p.waitForSelector('.wheel'); await tick(p, 700); await p.locator('.wheel li.on').click(); await tick(p); await p.click('[data-next]'); await p.waitForSelector('.acct');
  console.log('no email field:', (await p.locator('#email').count()) === 0, '| name field present:', (await p.locator('#name').count()) === 1);
  await p.fill('#name', 'Daniel'); await p.check('[name=agree]'); console.log('first name only -> Continue disabled:', await p.locator('.acct [type=submit]').isDisabled());
  await p.fill('#name', 'Daniel Pharoah'); console.log('first + last -> enabled:', !(await p.locator('.acct [type=submit]').isDisabled()));
  await p.click('.acct [type=submit]'); await p.waitForSelector('[data-perm]', { timeout: 8000 });
  console.log('1. account created from the name: signups =', server.signups, '| email sent to server is made-up:', [...server.users.keys()][0]);
  const remembered = await p.evaluate(() => localStorage.getItem('proof:me') + ' | cookie ' + document.cookie.includes('proof_me='));
  console.log('   remembered on device:', remembered, '| errors', errs.length); await ctx.close();
  // 2. Safari forgot everything: a brand-new browser, same name typed in different case
  ({ ctx, p, errs } = await fresh());
  await p.waitForSelector('[data-have]'); await p.click('[data-have]'); await p.waitForSelector('#name');
  await p.fill('#name', 'daniel  PHAROAH'); await p.check('[name=agree]'); await p.click('.email-form [type=submit]');
  await p.waitForFunction(() => !document.querySelector('.welcome'), null, { timeout: 8000 }).catch(() => {});
  const id = await p.evaluate(async () => { const m = await import('/js/state.js'); await m.load(); return m.S.user?.id; });
  console.log('2. new browser, same name -> same account:', id === 'u1', '(id', id + ')', '| new signups =', server.signups - 1, '| errors', errs.length);
  // 3. remembered name, login token lost: opens straight in, no typing
  await p.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('sb-')) localStorage.removeItem(k); });
  const before = server.signins; await p.reload(); await tick(p, 1500);
  console.log('3. login token wiped, name remembered -> signed back in silently:', server.signins > before, '| shows welcome screen:', (await p.locator('.welcome').count()) > 0);
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
