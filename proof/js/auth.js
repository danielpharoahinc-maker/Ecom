// Sign-in. Four ways in: Apple, Google, Microsoft, email.
//
// Local mode (no server configured): signing in creates the account on this
// phone so the whole app can be used and tested today.
// Live mode: the same buttons go through Supabase Auth, which handles the
// Apple, Google and Microsoft (Azure) logins and email magic links.
import { CONFIG, LIVE } from './config.js';
import { uid } from './util.js';

let client = null;

async function sb() {
  if (!LIVE) return null;
  if (client) return client;
  // The library ships inside the app (vendor/), so sign-in never depends on a CDN.
  if (!window.supabase) {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/supabase-2.45.4.js';
      s.onload = resolve;
      s.onerror = () => reject(new Error('Couldn’t load sign-in. Check your connection and try again.'));
      document.head.appendChild(s);
    });
  }
  client = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey);
  return client;
}

// The signed-in Supabase client (null in test mode), for other modules.
export const getClient = () => sb();

const PROVIDER = { apple: 'apple', google: 'google', microsoft: 'azure' };

// Returns a signed-in user after a live redirect comes back, or null.
export async function currentLiveUser() {
  const c = await sb();
  if (!c) return null;
  const { data } = await c.auth.getSession();
  const u = data.session?.user;
  return u ? toUser(u) : null;
}

// provider: 'apple' | 'google' | 'microsoft' | 'email'
// Returns { user } when signed in now, or { pending: true } when the person
// has been sent somewhere else (provider page or their email inbox).
export async function signIn(provider, email = '') {
  const c = await sb();
  if (c) {
    const redirectTo = location.origin + location.pathname;
    if (provider === 'email') {
      await sendEmailCode(email);
      return { pending: true, code: true };
    }
    const { error } = await c.auth.signInWithOAuth({ provider: PROVIDER[provider], options: { redirectTo } });
    if (error) throw error;
    return { pending: true };
  }
  // Local mode.
  return { user: { id: uid(), email, name: '', provider, local: true } };
}

// Email sign-in with a 6-digit code (works in every browser, unlike links,
// which on iPhone often open in a different browser than the one you're in).
// New emails get an account automatically.
const MADE_UP = /@proofapp\.invalid$/;
const toUser = (u) => ({
  id: u.id,
  email: MADE_UP.test(u.email || '') ? '' : u.email || '',
  name: u.user_metadata?.full_name || u.user_metadata?.name || '',
  provider: MADE_UP.test(u.email || '') ? 'name' : u.app_metadata?.provider || 'email',
});

export async function sendEmailCode(email) {
  const c = await sb();
  if (!c) throw new Error('Sign-in server isn’t connected yet.');
  // Supabase's standard email has a sign-in button (link) that opens Proof;
  // a custom email template can also show a 6-digit code. Both work.
  const { error } = await c.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname },
  });
  if (error) throw new Error(friendly(error));
}

// Signed in from the email link, possibly in another tab: the session is
// shared through the browser's storage, so check for it.
export async function signedInElsewhere() {
  const c = await sb();
  if (!c) return null;
  const { data } = await c.auth.getSession();
  return data.session?.user ? toUser(data.session.user) : null;
}

export async function verifyEmailCode(email, code) {
  const c = await sb();
  if (!c) throw new Error('Sign-in server isn’t connected yet.');
  const { data, error } = await c.auth.verifyOtp({ email, token: code, type: 'email' });
  if (error || !data.user) throw new Error(error ? friendly(error) : 'That code didn’t work. Check it and try again.');
  return toUser(data.user);
}

function friendly(error) {
  const m = (error.message || '').toLowerCase();
  if (error.status === 429 || m.includes('rate') || m.includes('seconds')) return 'Too many tries. Wait a minute, then send a new code.';
  if (m.includes('expired') || m.includes('invalid') || m.includes('token')) return 'That code is wrong or has expired. Send a new one.';
  if (m.includes('email')) return 'Check the email address and try again.';
  return 'Couldn’t reach the sign-in server. Check your connection and try again.';
}

export async function signOutLive() {
  forgetName();
  const c = await sb();
  if (c) await c.auth.signOut();
}

// Deletes the account and all its data on the server (stops any subscription first).
export async function deleteAccountLive() {
  const c = await sb();
  if (!c) return { ok: false, error: 'Couldn’t reach Proof’s server. Try again.' };
  const { data, error } = await c.functions.invoke('delete-account', { body: {} });
  if (error || !data?.ok) {
    let msg = data?.error;
    try { if (!msg && error?.context) msg = (await error.context.json()).error; } catch { /* ignore */ }
    return { ok: false, error: msg || 'Couldn’t delete your account. Try again.' };
  }
  return { ok: true };
}

/* ---------- Play first, confirm the email in the background ---------- */

const taken = (e) => /already|registered|exists|taken/i.test(`${e?.message || ''} ${e?.code || ''}`);

// New person: a guest account is created at once so they can start straight away,
// and the email is attached to it. The link in the email confirms it. Nothing is
// blocked while they wait. Returns { user } to carry on now, or { existing: true }
// when that email already has an account (then a sign-in link is sent instead).
export async function startAccount(email) {
  const c = await sb();
  if (!c) throw new Error('Sign-in server isn’t connected yet.');
  const redirectTo = location.origin + location.pathname;
  let { data: { session } } = await c.auth.getSession();
  if (!session) {
    const r = await c.auth.signInAnonymously();
    if (r.error && /anonymous/i.test(r.error.message || '')) { await sendEmailCode(email); return { existing: true }; } // guest accounts not switched on: use the email link
    if (r.error || !r.data.session) throw new Error('Couldn’t start. Check your connection and try again.');
    session = r.data.session;
  }
  const { error } = await c.auth.updateUser({ email }, { emailRedirectTo: redirectTo });
  if (error) {
    if (taken(error)) {
      await c.auth.signOut();
      await sendEmailCode(email);
      return { existing: true };
    }
    // The email couldn't be sent (limits, mail setup). Don't block anyone: they keep playing as a
    // guest, and the Account screen offers to send the confirmation again.
    return { user: { ...toUser(session.user), email }, emailPending: true };
  }
  return { user: { ...toUser(session.user), email } };
}

// Is the email on this account confirmed yet?
export async function emailStatus() {
  const c = await sb();
  if (!c) return { confirmed: true };
  const { data } = await c.auth.getSession();
  const u = data.session?.user;
  if (!u) return { confirmed: true };
  return { confirmed: Boolean(u.email_confirmed_at && u.email), email: u.new_email || u.email || '' };
}

export async function resendConfirmation(email) {
  const c = await sb();
  if (!c) throw new Error('Sign-in server isn’t connected yet.');
  const { error } = await c.auth.updateUser({ email }, { emailRedirectTo: location.origin + location.pathname });
  if (error) throw new Error(friendly(error));
}

/* ---------- Your name is your account ----------
   No email, no link, no code. You type your name once; it becomes your login behind the scenes
   (a hidden email + password worked out from the name), so typing the same name on any phone or
   browser brings you back to the same account, friends and all. The name is also remembered in
   three places on the device so you are not even asked again. Needs "Confirm email" switched OFF
   in Supabase (Authentication > Providers > Email), because these emails are made up. */

// "Daniel  Pharoah" and "daniel pharoah" are the same person.
export const nameKey = (name) => String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '');

async function nameCreds(name) {
  const key = nameKey(name);
  const bytes = new TextEncoder().encode(`proof-name-v1:${key}`);
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { key, email: `${key}@proofapp.invalid`, password: hash.slice(0, 40) };
}

const ME = 'proof:me';
export function rememberName(name) {
  const v = String(name).trim();
  try { localStorage.setItem(ME, v); } catch { /* private mode */ }
  try { document.cookie = `${ME.replace(':', '_')}=${encodeURIComponent(v)}; max-age=31536000; path=/; SameSite=Lax`; } catch { /* ignore */ }
  try { navigator.storage?.persist?.(); } catch { /* ignore */ }
}
export function rememberedName() {
  try { const v = localStorage.getItem(ME); if (v) return v; } catch { /* ignore */ }
  const m = document.cookie.match(/(?:^|; )proof_me=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : '';
}
export function forgetName() {
  try { localStorage.removeItem(ME); } catch { /* ignore */ }
  try { document.cookie = 'proof_me=; max-age=0; path=/'; } catch { /* ignore */ }
}

// Signs in as that name, or creates the account if the name is new. { user, created }.
export async function claimName(name) {
  const full = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (nameKey(full).length < 2) throw new Error('Type your name.');
  const c = await sb();
  if (!c) return { user: { id: uid(), email: '', name: full, provider: 'name', local: true }, created: true };
  const { email, password } = await nameCreds(full);
  const done = (u, created) => { rememberName(full); return { user: { ...toUser(u), name: u.user_metadata?.full_name || full, provider: 'name', email: '' }, created }; };
  let r = await c.auth.signInWithPassword({ email, password });
  if (r.data?.user && r.data.session) return done(r.data.user, false);
  if (r.error && /not confirmed/i.test(r.error.message || '')) throw new Error('Name sign-in needs one setting switched on in Supabase (Confirm email: off).');
  const up = await c.auth.signUp({ email, password, options: { data: { full_name: full } } });
  if (up.error && /already|registered/i.test(up.error.message || '')) { // made a moment ago on another device
    r = await c.auth.signInWithPassword({ email, password });
    if (r.data?.user && r.data.session) return done(r.data.user, false);
  }
  if (up.error) throw new Error(/rate|seconds/i.test(up.error.message || '') ? 'Too many tries. Wait a minute and try again.' : 'Couldn’t reach Proof’s server. Check your connection and try again.');
  if (!up.data.session) throw new Error('Name sign-in needs one setting switched on in Supabase (Confirm email: off).');
  return done(up.data.user, true);
}
