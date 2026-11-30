// First screen. A new person taps "Get started" and goes straight into setup;
// the account comes at the end. Someone who already has an account signs in here
// with their email (and accepts the terms) and gets a link, no code to type.
import { signIn, sendEmailCode, signedInElsewhere, claimName, nameKey } from './auth.js';
import { restoreProfile } from './sync.js';
import { setUser, load } from './state.js';
import { ic, WORDMARK } from './icons.js';
import { $, toast, haptic } from './util.js';
import { LIVE } from './config.js';
import { pendingInvite } from './invite.js';
import { consentHTML, consentOK } from './account.js';
import { proffSVG } from './proff.js';

const EMAIL_OK = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);

export function renderWelcome(root, onDone, opts = {}) {
  if (opts.mode === 'signin') return signinView(root, onDone, opts);
  root.innerHTML = `
  <main class="welcome intro">
    <div class="intro-top" aria-hidden="true">${WORDMARK(34)}</div>
    <div class="intro-stage">
      ${pendingInvite() ? `<p class="invite-banner">${ic('club', 18)}<span>You’re invited to a club. Set up Proof and you’ll be added.</span></p>` : ''}
      <div class="say say-big" aria-live="polite"><h1 class="title"><span data-type></span><i class="caret"></i></h1></div>
      <div class="intro-proff" data-pf>${proffSVG('talk', 210)}</div>
    </div>
    <div class="auth">
      <button class="btn btn-primary" data-start>Let’s go</button>
      <button class="btn btn-quiet" data-have>I’ve used Proof before</button>
    </div>
  </main>`;
  typeLines(root, ['Hi, I’m Proff.', 'This is Proof. I’ll ask you a few quick questions to set it up.']);
  $('[data-start]', root).addEventListener('click', () => { haptic(12); opts.onStart?.(); });
  $('[data-have]', root).addEventListener('click', () => { haptic(8); signinView(root, onDone, { ...opts, canBack: true }); });
}

// Proff types out what he says, then waves. Skipped for people who want less motion.
function typeLines(root, lines) {
  const out = $('[data-type]', root), pf = $('[data-pf]', root);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { out.textContent = lines.join(' '); return; }
  let li = 0, ci = 0, text = '';
  const tick = () => {
    if (!document.body.contains(out)) return;
    const line = lines[li];
    if (ci < line.length) { text += line[ci++]; out.textContent = text; return setTimeout(tick, 32); }
    li++; ci = 0;
    if (li >= lines.length) { pf.innerHTML = proffSVG('cheer', 210); return; }
    pf.innerHTML = proffSVG('talk', 210); text = ''; setTimeout(tick, 650);
  };
  tick();
}

function signinView(root, onDone, opts) {
  root.innerHTML = `
  <main class="welcome">
    <div class="welcome-art" aria-hidden="true"><div class="brand">${WORDMARK(72)}</div></div>
    <div class="welcome-copy"><h1 class="display">Welcome back.</h1><p class="sub">Type your name, the same way as before. That’s it.</p></div>
    <div class="auth">
      <form class="email-form" novalidate>
        ${consentHTML()}
        <label class="sr" for="name">Your first and last name</label>
        <input id="name" type="text" autocomplete="name" autocapitalize="words" spellcheck="false" maxlength="40" placeholder="First and last name" required>
        <p class="form-err" role="alert" hidden></p>
        <button class="btn btn-primary" type="submit" disabled>Continue</button>
      </form>
      ${opts.canBack ? '<button class="btn btn-quiet" data-back>Back</button>' : ''}
    </div>
  </main>`;
  const form = $('.email-form', root), err = $('.form-err', form), btn = form.querySelector('[type=submit]'), nameIn = $('#name', root);
  const NAME_OK = (v) => nameKey(v).length >= 2 && v.trim().split(/\s+/).length >= 2;
  const sync = () => { btn.disabled = !(consentOK(form) && NAME_OK(nameIn.value)); };
  form.addEventListener('input', sync); form.addEventListener('change', sync);
  $('[data-back]', root)?.addEventListener('click', () => renderWelcome(root, onDone, { ...opts, mode: undefined }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!NAME_OK(nameIn.value)) { err.textContent = 'Type your first and last name.'; err.hidden = false; return; }
    err.hidden = true; btn.disabled = true; btn.textContent = 'One moment…';
    try {
      const res = await claimName(nameIn.value);
      await setUser(res.user);
      if (!res.created) await restoreProfile().then((ok) => ok && load()).catch(() => {});
      onDone();
    } catch (e2) { err.textContent = e2.message || 'Couldn’t sign you in. Try again.'; err.hidden = false; btn.disabled = false; btn.textContent = 'Continue'; }
  });
  setTimeout(() => nameIn.focus(), 300);
}

// "Check your email": the link signs you in, and this screen notices by itself.
export function waitForLink(box, email, { onUser, onBack }) {
  box.innerHTML = `
    <div class="wait-step">
      <h2 class="h2">Check your email</h2>
      <p class="sub">Tap the link we sent to <b class="email-shown"></b>. You’ll be signed in.</p>
      <div class="code-links">
        <button type="button" class="link-btn" data-resend disabled>Send again</button>
        <button type="button" class="link-btn" data-change>Use a different email</button>
      </div>
    </div>`;
  $('.email-shown', box).textContent = email; // text, never HTML
  const resend = $('[data-resend]', box);
  let wait = 45, timer;
  const tick = () => { resend.disabled = wait > 0; resend.textContent = wait > 0 ? `Send again in ${wait}s` : 'Send again'; if (wait-- <= 0) clearInterval(timer); };
  const startTimer = () => { wait = 45; clearInterval(timer); tick(); timer = setInterval(tick, 1000); };
  startTimer();
  const watch = setInterval(async () => {
    if (!document.body.contains(box.querySelector('.wait-step'))) return clearInterval(watch);
    const user = await signedInElsewhere().catch(() => null);
    if (user) { clearInterval(watch); clearInterval(timer); onUser(user); }
  }, 2500);
  resend.addEventListener('click', async () => {
    resend.disabled = true;
    try { await sendEmailCode(email); toast('Sent again.'); startTimer(); } catch (e) { toast(e.message); resend.disabled = false; }
  });
  $('[data-change]', box).addEventListener('click', () => { clearInterval(timer); clearInterval(watch); onBack?.(); });
}
