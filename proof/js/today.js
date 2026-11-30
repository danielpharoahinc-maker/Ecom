// Today: four things only. Header, your goals, today's plan,
// and a box to talk (or type) your plan. Say "gym at 6, then school,
// work on the business after school and read before bed" and it becomes a list.
import { S, hydrateMedia, signOut, resetEverything, getPlan, savePlan, saveProfile } from './state.js';
import { startTour } from './proff.js';
import { reminderSettings } from './reminders.js';
import { commitment } from './data.js';
import { sfx } from './fx.js';
import { buddyLine } from './proff-brain.js';
import { proffSVG, openAsk } from './proff.js';
import { openConnectClaude } from './connect.js';
import { lockinLog } from './lockin.js';
import { openAchievements } from './wardrobe.js';
import { doneToday, streak, needFor } from './stats.js';
import { openGoals } from './goals.js';
import { focusLine } from './review.js';
import { openCapture } from './capture.js';
import { openProof } from './proofview.js';
import { paywall, planState, subscriptionSheet, trialBanner, daysLeft } from './billing.js';
import { openSheet, confirmSheet } from './sheet.js';
import { signOutLive, deleteAccountLive, emailStatus, resendConfirmation, getClient } from './auth.js';
import { parsePlan } from './planner.js';
import { getDictation } from './speech.js';
import { ic } from './icons.js';
import { esc, fmtDay, fmtClock, emit, haptic, toast, feel } from './util.js';
import { LIVE } from './config.js';

let dictation; // resolved once, reused
const dictationReady = getDictation().then((d) => { dictation = d; return d; });

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening';
}

export async function renderToday(el) {
  const P = S.profile;
  const done = doneToday(S.proofs);
  const st = streak(S.proofs, P);
  const total = P.commitments.length, need = needFor(total);
  const have = P.commitments.filter((k) => done.has(k)).length;
  const banner = trialBanner();
  const plan = await getPlan();
  const todayStr = new Date().toDateString();
  const proofFor = (k) => S.proofs.find((p) => p.cKey === k && new Date(p.ts).toDateString() === todayStr);
  const left = plan.filter((i) => !i.done).length;
  const todays = S.proofs.filter((p) => new Date(p.ts).toDateString() === todayStr);
  const nextKey = P.commitments.find((k) => !done.has(k));
  const fresh = (p) => p && p.ts > Date.now() - 9000; // just proven: play the little celebration

  el.innerHTML = `
  <header class="page-top">
    <div>
      <p class="date">${fmtDay(Date.now())}</p>
      <h1 class="title">${greeting()}, ${esc(P.name)}</h1>
    </div>
    <button class="avatar" data-settings aria-label="Account">${esc(P.name[0].toUpperCase())}</button>
  </header>

  ${(() => { const b = buddyLine(); return b ? `<button class="buddy" data-buddy aria-label="Ask Proff"><span class="buddy-pf">${proffSVG(b.pose, 46)}</span><span class="buddy-say">${esc(b.text)}</span></button>` : ''; })()}
  <section class="next-up ${have >= need ? 'kept' : ''}" aria-label="What to do next">
    <p class="nu-state">${have >= total ? `${ic('check', 16, 2.6)} Every goal done. Perfect day.` : have >= need ? `${ic('check', 16, 2.6)} Streak kept for today` : `${need - have} more to keep today’s streak`}</p>
    ${nextKey ? `<button class="btn ${have >= need ? 'btn-secondary' : 'btn-primary'} nu-btn" data-capture="${nextKey}">${ic('camera', 22)}<span>${have >= need ? 'Keep going: ' : ''}Prove ${esc(commitment(nextKey).label)}</span></button>` : ''}
    <p class="nu-sub">${have} of ${total} proven</p>
  </section>

  <section class="cm-sec" aria-label="Your goals">
    <div class="sec-h">
      <h2 class="headline">Your goals</h2>
      <span class="streak-line ${st ? 'on' : ''}">${ic('flame', 15)}<b class="streak-n">${st}</b> day streak</span>
    </div>
    <p class="need-line"><button class="link-btn" data-goals>Edit goals</button></p>
    ${focusLine()}
    <div class="cm-list">
      ${P.commitments.map((k) => {
        const c = commitment(k); const p = proofFor(k);
        return `<button class="cm ${p ? 'done' : ''} ${k === nextKey ? 'next' : ''} ${fresh(p) ? 'pop' : ''}" data-capture="${k}" aria-label="${c.label}: ${p ? 'proven today, add another' : 'post proof'}">
          <span class="cm-ic">${p ? ic('check', 18, 2.4) : ic(c.icon, 20)}</span>
          <span class="cm-txt"><b>${c.label}</b>${p ? `<small>Proven at ${fmtClock(p.ts)}</small>` : ''}</span>
          <span class="cm-go">${ic(p ? 'plus' : 'camera', 18)}</span>
        </button>`;
      }).join('')}
    </div>
  </section>

  ${banner ? banner.html : ''}

  <section class="plan-sec" aria-label="Today's plan">
    ${plan.length ? `
      <div class="sec-h"><h2 class="headline">Today’s plan</h2><span class="dim">${left ? `${left} to go` : 'All done'}</span></div>
      <ul class="plan-list">${plan.map((it) => {
        const c = it.cKey ? commitment(it.cKey) : null;
        return `<li class="pi ${it.done ? 'done' : ''}" data-id="${it.id}">
          <button class="pi-check" data-check aria-label="${it.done ? 'Mark not done' : 'Mark done'}">${it.done ? ic('check', 14, 2.6) : ''}</button>
          <span class="pi-body">${it.when ? `<span class="pi-when">${esc(it.when)}</span>` : ''}<span class="pi-text">${esc(it.text)}</span></span>
          ${c ? `<span class="pi-tag" title="${c.label}">${ic(c.icon, 15)}</span>` : ''}
          <button class="pi-x" data-del aria-label="Remove">${ic('close', 14)}</button>
        </li>`;
      }).join('')}</ul>` : `
      <div class="plan-empty">
        <h2 class="headline">What’s the plan today?</h2>
      </div>`}

    <form class="talkbox" data-talkbox>
      <label class="sr" for="plan-in">Add to your plan</label>
      <textarea id="plan-in" rows="1" placeholder="${plan.length ? 'Add more' : 'Talk or type your plan'}" enterkeyhint="done"></textarea>
      <button type="button" class="talk-mic" data-mic aria-label="Talk your plan" hidden>${ic('mic', 22)}</button>
      <button type="submit" class="talk-send" data-send aria-label="Add to plan" hidden>${ic('check', 20, 2.4)}</button>
    </form>
  </section>

  <section class="day-sec" aria-label="Your day in photos">
    <div class="sec-h"><h2 class="headline">Your day</h2></div>
    <div class="day-strip">
      <button class="ds-add" data-moment aria-label="Add a photo from your day">${ic('plus', 20, 2.2)}<span>Moment</span></button>

    </div>
  </section>`;

  hydrateMedia(el);
  el.querySelector('[data-buddy]')?.addEventListener('click', () => openAsk());
  el.querySelectorAll('[data-capture]').forEach((b) => b.addEventListener('click', () => openCapture({ cKey: b.dataset.capture })));
  el.querySelector('[data-settings]').addEventListener('click', settings);
  el.querySelector('[data-sub]')?.addEventListener('click', () => banner.open());
  el.querySelector('[data-goals]').addEventListener('click', openGoals);
  el.querySelector('[data-moment]').addEventListener('click', () => openCapture({ cKey: 'moment' }));
  el.querySelectorAll('.ds-shot').forEach((b) => b.addEventListener('click', () => openProof(b.dataset.open)));
  bindPlan(el, plan, done);
  bindTalk(el, plan);
}

function bindPlan(el, plan, done) {
  el.querySelectorAll('.pi').forEach((row) => {
    const it = plan.find((x) => x.id === row.dataset.id);
    row.querySelector('[data-check]').addEventListener('click', async () => {
      haptic();
      // Ticking a linked item that hasn't been proven yet: offer to prove it.
      if (!it.done && it.cKey && !done.has(it.cKey)) return proveIt(it, plan, el);
      it.done = !it.done;
      await savePlan(plan);
      renderToday(el);
    });
    row.querySelector('[data-del]').addEventListener('click', async () => {
      await savePlan(plan.filter((x) => x.id !== it.id));
      renderToday(el);
    });
  });
}

function proveIt(it, plan, el) {
  const c = commitment(it.cKey);
  openSheet(`
    <h2 class="h2">Prove it?</h2>
    <div class="stack">
      <button class="btn btn-primary" data-prove>${ic('camera', 20)}<span>Post proof</span></button>
      <button class="btn btn-quiet" data-tick>Just tick it off</button>
    </div>`, {
    onMount(body, close) {
      body.querySelector('[data-prove]').addEventListener('click', () => { close(); openCapture({ cKey: it.cKey }); });
      body.querySelector('[data-tick]').addEventListener('click', async () => {
        it.done = true; await savePlan(plan); close(); renderToday(el);
      });
    },
  });
}

function bindTalk(el, plan) {
  const form = el.querySelector('[data-talkbox]');
  const input = form.querySelector('textarea');
  const mic = form.querySelector('[data-mic]');
  const send = form.querySelector('[data-send]');
  let base = '';
  let listening = false;

  const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 140)}px`; };
  const sync = () => { send.hidden = !input.value.trim(); mic.hidden = !dictation || !!input.value.trim() && !listening; };
  input.addEventListener('input', () => { grow(); sync(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });

  const commit = async () => {
    const text = input.value.trim();
    if (!text) return;
    const items = parsePlan(text, S.profile.commitments);
    if (!items.length) return toast('Couldn’t find any plans in that. Try “gym at 6, then read”.');
    await savePlan([...(await getPlan()), ...items]);
    haptic(15);
    toast(items.length === 1 ? 'Added to your plan' : `${items.length} things added to your plan`);
    renderToday(el);
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); if (listening) dictation.stop(); commit(); });

  dictationReady.then((d) => {
    if (!d || !el.contains(form)) return;
    sync();
    d.on('partial', (t) => { if (listening) { input.value = (base + t).trim(); grow(); } });
    d.on('final', (t) => { if (listening) { base = `${(base + t).trim()} `; input.value = base.trim(); grow(); } });
    d.on('state', (s) => {
      const was = listening;
      listening = s === 'listening';
      form.classList.toggle('live', listening);
      mic.innerHTML = listening ? ic('stop', 20, 2) : ic('mic', 22);
      mic.setAttribute('aria-label', listening ? 'Stop and add' : 'Talk your plan');
      if (s === 'denied') toast('Microphone is off. You can type your plan instead.');
      if (was && !listening && el.contains(form)) commit();
      sync();
    });
    mic.addEventListener('click', () => {
      haptic(12);
      if (listening) return d.stop();
      base = input.value ? `${input.value.trim()} ` : '';
      input.placeholder = 'Listening…';
      d.start(); // straight from the click
    });
  });
}

function settings() {
  const u = S.user;
  openSheet(`
    <h2 class="h2">Account</h2>
    <div class="set-row"><span class="avatar">${esc(S.profile.name[0].toUpperCase())}</span>
      <span><b>${esc(S.profile.name)}</b><small>${esc(u?.email || (u?.provider === 'name' ? 'Your name is your account' : `Signed in with ${u?.provider || 'Proof'}`))}</small></span></div>
    <button class="set-row set-plan" data-plan-row><span><b>${{ trial: 'Free trial', 'trial-free': 'Free trial', active: 'Proof Pro', cancelled: 'Pro (cancelled)', ended: 'Trial over' }[planState().kind]}</b><small>${planState().kind === 'active' ? 'Renews until you cancel' : planState().kind === 'ended' ? 'Pick a plan to keep posting' : `${daysLeft()} ${daysLeft() === 1 ? 'day' : 'days'} left`}</small></span><span class="btn-pill">Manage</span></button>
    <div class="set-row confirm-row" data-confirm hidden><span><b>Confirm your email</b></span><button class="btn-pill" data-resend-confirm>Resend</button></div>
    ${LIVE ? '' : '<p class="fine">Test version: your proof is saved in this browser only.</p>'}
    <div class="stack">
      <button class="btn btn-secondary" data-edit-goals>${ic('target', 20)}<span>Your goals</span></button>
      <button class="btn btn-secondary" data-ach>${ic('flame', 20)}<span>Achievements and skins</span></button>
      <button class="btn btn-secondary" data-notion>${ic('copy', 20)}<span>Send today’s log to Notion</span></button>
      <button class="btn btn-secondary" data-claude>${ic('sparkle', 20)}<span>Connect Claude</span></button>
      <button class="btn btn-secondary" data-rem>${ic('clock', 20)}<span>Reminders</span></button>
      <button class="btn btn-secondary" data-tour>Show me around again</button>
      <button class="btn btn-secondary" data-sounds>${S.profile.sounds ? 'Sounds: on' : 'Sounds: off'}</button>
      <button class="btn btn-secondary" data-proff>${S.profile.hideProff ? 'Show Proff' : 'Hide Proff'}</button>
      <button class="btn btn-secondary" data-out>${ic('logout', 20)}<span>Switch account</span></button>
      <button class="btn btn-quiet danger" data-reset>${ic('trash', 18)}<span>Delete my account and data</span></button>
    </div>
    <p class="fine legal-links"><a href="terms.html" target="_blank" rel="noopener">Terms</a> · <a href="privacy.html" target="_blank" rel="noopener">Privacy</a> · <a href="refunds.html" target="_blank" rel="noopener">Refunds</a></p>`, {
    onMount(body, close) {
      if (LIVE) emailStatus().then((s) => {
        if (s.confirmed || !S.user?.email) return;
        const row = body.querySelector('[data-confirm]'); row.hidden = false;
        row.querySelector('button').addEventListener('click', async (e) => {
          e.currentTarget.disabled = true;
          try { await resendConfirmation(S.user.email); toast('Sent. Check your email.'); } catch (err) { toast(err.message); }
          e.currentTarget.disabled = false;
        });
      }).catch(() => {});
      body.querySelector('[data-plan-row]').addEventListener('click', () => { close(); setTimeout(subscriptionSheet, 320); });
      body.querySelector('[data-edit-goals]').addEventListener('click', () => { close(); setTimeout(openGoals, 320); });
      body.querySelector('[data-tour]').addEventListener('click', () => { close(); setTimeout(() => startTour(), 320); });
      body.querySelector('[data-ach]').addEventListener('click', () => { close(); setTimeout(() => openAchievements('ach'), 320); });
      body.querySelector('[data-notion]').addEventListener('click', async (e) => {
        const btn = e.currentTarget; btn.disabled = true; haptic(10);
        const copy = async (why) => { try { await navigator.clipboard.writeText(lockinLog()); toast(`${why} I copied the log. Paste it into your Lock-in plan in Notion.`); } catch { toast('Couldn’t copy. Try again.'); } };
        try {
          const c = LIVE ? await getClient().catch(() => null) : null;
          const { data } = c ? await c.functions.invoke('notion-log', { body: {} }) : { data: null };
          if (data?.status === 'ok') { toast('Sent to Notion'); feel('good'); }
          else await copy(data?.status === 'not_configured' ? 'Notion isn’t connected yet.' : 'Couldn’t reach Notion.');
        } finally { btn.disabled = false; }
      });
      body.querySelector('[data-claude]').addEventListener('click', () => { close(); setTimeout(openConnectClaude, 320); });
      body.querySelector('[data-rem]').addEventListener('click', () => { close(); setTimeout(() => reminderSettings(), 320); });
      body.querySelector('[data-sounds]').addEventListener('click', async (e) => {
        await saveProfile({ ...S.profile, sounds: !S.profile.sounds });
        e.currentTarget.textContent = S.profile.sounds ? 'Sounds: on' : 'Sounds: off';
        sfx('stamp');
      });
      body.querySelector('[data-proff]').addEventListener('click', async () => {
        await saveProfile({ ...S.profile, hideProff: !S.profile.hideProff });
        close(); emit('proof:changed');
      });
      body.querySelector('[data-out]').addEventListener('click', async () => {
        await signOutLive(); await signOut(); close(); emit('proof:route');
      });
      body.querySelector('[data-reset]').addEventListener('click', async () => {
        close();
        const ok = await confirmSheet('Delete your account?', LIVE ? 'Your account, every proof, photo, voice note, club membership and reminder is deleted from our servers and this phone. Any subscription is cancelled first. This can’t be undone.' : 'Every proof, photo, voice note and plan in this browser goes. This can’t be undone.', 'Delete everything');
        if (!ok) return;
        if (LIVE) {
          const r = await deleteAccountLive();
          if (!r.ok) return toast(r.error);
        }
        await signOutLive().catch(() => {}); await resetEverything(); emit('proof:route'); toast('Your data is deleted');
      });
    },
  });
}
