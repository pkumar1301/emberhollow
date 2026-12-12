// The opening uses illustrated story panels and the same village state as the raid.
const STORY_SCENES = [
  ['The closed gate', 'A bell rings once. Beyond the gate, people call through the smoke. The doors close. A thread of gold appears between the stones. You reach for it.'],
  ['Under an open sky', 'You wake with sweat on your brow. A wounded golden dragon is watching the valley. “I found you beneath the gatehouse. The kingdom fell to the other dragon and its army. I could carry one person clear. I was fleeing too.”'],
  ['A light in the window', '“There is an abandoned village below. Its hall still stands, and there are supplies inside. I will keep watch while my presence helps. Take charge of the village. Give people a reason to come home.”']
];

const OPENING_LESSONS = {
  stockpile: ['Claim the stockpile', 'Open the Town Center and collect the supplies.', 'hall'],
  homes: ['Build the first hearth', 'Select the housing plot, build a house, then advance time. Next day moves one day. Resume runs construction at the chosen speed and pauses when the work is ready.', 'homes'],
  refugees: ['A knock at the gate', 'A light in the new house draws survivors out of the trees. Inspect the Village gate and decide when to welcome them.', 'wall'],
  farm: ['Plant the grain field', 'Use the supplies to build the grain field. Advance a day to finish it.', 'farm'],
  farmers: ['Assign farmers', 'Press + to assign three farmers. The harvest changes with each worker.', 'farm'],
  oven: ['Build the Provisioner', 'Build the oven to turn grain into provisions.', 'oven'],
  bakers: ['Staff the oven', 'Assign two bakers. Check grain use and provisions made in the table.', 'oven'],
  wood: ['Build the Woodcutters', 'Open the timber plot to start construction.', 'wood'],
  woodcutters: ['Staff the Woodcutters', 'Assign one woodcutter. Timber arrives as time advances.', 'wood'],
  quarry: ['Build the Quarry', 'Open the stone plot to start construction.', 'quarry'],
  quarrymen: ['Staff the Quarry', 'Assign one quarry worker. Leave a worker free for training.', 'quarry'],
  scout: ['Tracks on the road', 'A scout followed fresh tracks above the valley. Open the warning when ready to hear the report.', 'warning'],
  prepare: ['Prepare for the first raid', 'Check the Barracks, wall, and dragon. Orders that finish before contact can help defend the village.', 'warning'],
  aftermath: ['What the village remembers', 'Read the report, inspect the wall, then revisit the memory when ready.', 'report'],
  memory: ['Memory recovered', 'Open the Town Center to review and confirm the Level 2 costs.', 'hall']
};

const STAFF_MILESTONES = {
  farmers: ['farmers', 3, 'oven'],
  bakers: ['bakers', 2, 'wood'],
  woodcutters: ['woodcutters', 1, 'quarry'],
  quarrymen: ['quarrymen', 1, 'scout']
};

function escapeText(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

// The prologue film plays first on a new story; when it ends the player names the village.
// The illustrated panels remain as a read-it-instead option and as the fallback if the film cannot play.
function showPrologue(step = 'video') {
  const dialog = $('story');
  dialog.dataset.scene = String(step);
  const content = $('storyContent');
  if (step === 'video') {
    content.innerHTML = `<small>PROLOGUE</small><h2 id="storyTitle">The Last Hearth</h2>
      <video id="prologueVideo" src="prologue.mp4" controls playsinline preload="auto" aria-label="The Last Hearth prologue"></video>
      <div class="actions">${button('story-3', 'Skip to naming')}${button('story-0', 'Read the illustrated prologue instead')}${button('title', 'Back to the title screen')}</div>
      <p id="storyStatus" role="status"></p>`;
    const video = $('prologueVideo'), status = $('storyStatus');
    video.addEventListener('ended', () => showPrologue(3), { once: true });
    video.addEventListener('error', () => {
      video.hidden = true;
      status.textContent = 'The prologue film could not load. Read the illustrated prologue or skip to naming.';
    }, { once: true });
    if (!dialog.open) dialog.showModal();
    // The player has just clicked, so the film can usually start with sound; if the browser blocks it, the controls stay.
    video.play()?.catch(() => { status.textContent = 'Press play to watch the prologue.'; });
    return;
  }
  if (step < STORY_SCENES.length) {
    const [title, passage] = STORY_SCENES[step];
    content.innerHTML = `<small>PROLOGUE · ${step + 1}/3</small><h2 id="storyTitle">${title}</h2>
      <p>${passage}</p><div class="actions">${button(`story-${step + 1}`, 'Continue')}
      ${button('story-3', 'Skip to naming')}${button('title', 'Back to the title screen')}</div><p id="storyStatus" role="status"></p>`;
  } else {
    content.innerHTML = `<small>THE LAST HEARTH</small><h2 id="storyTitle">Name your settlement</h2>
      <details><summary>Story recap</summary><p>A wounded golden dragon rescued you when the kingdom fell. In a distant valley, an abandoned village offers a place to begin again.</p></details>
      <form id="newVillageForm">
        <label>Chief name <input name="chief" maxlength="32" required value="Chief"></label>
        <label>Village name <input name="village" maxlength="32" required value="${DEFAULT_VILLAGE_NAME}"></label>
        <button type="submit">Take charge</button>
      </form>
      <div class="actions">${button('profiles', 'Profiles &amp; saves')}${Online.signedIn() ? '' : button('account', 'Sign in')}</div>
      <p>${activeProfile ? `Profile: ${escapeText(activeProfile.name)}` : Online.signedIn() ? `Signed in as ${escapeText(Online.name())}. This village will save to your account.` : 'Your chief name will also label your browser profile. Sign in to save it online and post to the leaderboard.'}</p>`;
  }
  if (!dialog.open) dialog.showModal();
}

// The title screen: the game, an account card (sign in, create an account, or play as a guest),
// and Continue for a village already saved in this browser or online.
let titleTab = 'signin';
function savedSummary(profile) {
  const v = profile?.progress?.village;
  if (!v) return null;
  const level = v.campaign?.level ?? v.level ?? 1;
  const status = v.campaign?.status === 'victory' ? ' · Victory' : v.campaign?.status === 'defeat' ? ' · Fallen' : '';
  return `${escapeText(v.villageName ?? DEFAULT_VILLAGE_NAME)} · Level ${level} · Day ${v.campaign?.day ?? v.day}${status}`;
}
function showTitle(tab = titleTab) {
  titleTab = tab;
  const dialog = $('story');
  dialog.dataset.scene = 'title';
  let latest = null, accountProfile = null;
  try {
    const { profiles } = VillageSaves.list();
    accountProfile = Online.signedIn() ? profiles.find(p => p.id === Online.profileId()) : null;
    latest = profiles.find(p => p.progress?.village && p.id !== accountProfile?.id && !p.id.startsWith('account-')) ?? null;
  } catch { /* browser storage unavailable: play still works */ }
  const signup = tab === 'signup';
  let card;
  if (Online.signedIn()) {
    const summary = savedSummary(accountProfile);
    card = `<p class="title-welcome">Signed in as<strong>${escapeText(Online.name())}</strong></p>
      ${summary ? `<button class="title-primary" data-action="profile-open:${escapeText(accountProfile.id)}">Continue your village<small>${summary}</small></button>
        <button class="title-secondary" data-action="title-restart">Start a new story</button>`
      : `<button class="title-primary" data-action="title-guest">Begin the story<small>Your village will save to your account</small></button>`}
      <p class="title-note">Your village saves online, so you can continue on another computer. Finished villages post to the leaderboard.</p>
      <p class="title-row"><button class="link" data-action="account">Account settings</button><button class="link" data-action="title-signout">Sign out</button></p>`;
  } else {
    card = `<div class="title-tabs" role="tablist" aria-label="Account">
        <button role="tab" aria-selected="${!signup}" data-action="title-tab:signin">Sign in</button>
        <button role="tab" aria-selected="${signup}" data-action="title-tab:signup">Create account</button>
      </div>
      <form id="titleAuth" class="title-form" novalidate>
        <label>Avatar name<input name="name" maxlength="18" autocomplete="username" required></label>
        <label>Password${signup ? ' <span>6+ characters</span>' : ''}<input name="password" type="password" maxlength="100" autocomplete="${signup ? 'new-password' : 'current-password'}"></label>
        ${signup ? `<label>Email <span>optional, for recovery or password-free sign-in</span><input name="email" type="email" maxlength="254" autocomplete="email"></label>` : ''}
        <button type="submit" class="title-primary">${signup ? 'Create account and play' : 'Sign in and play'}</button>
        <p id="titleStatus" class="title-status" role="status"></p>
      </form>
      ${signup ? '<p class="title-note">Your avatar name appears on the leaderboard. A village you are already playing comes with you.</p>'
        : '<p class="title-row"><button class="link" data-action="account-code">Forgot your password? Sign in with an emailed code</button></p>'}
      <div class="title-or"><span>or</span></div>
      <button class="title-secondary" data-action="title-guest">Play as a guest</button>
      <p class="title-note">Guest villages save in this browser only and do not appear on the leaderboard. You can create an account later and keep your village.</p>`;
  }
  $('storyContent').innerHTML = `<div class="title-screen">
      <div class="title-hero">
        <small>EMBERHOLLOW</small>
        <h2 id="storyTitle">The Last Hearth</h2>
        <p class="title-tagline">Rebuild a fallen village under a wounded dragon’s watch. Trust the dragon, raise an army, or both, then hold the hearth through the final invasion.</p>
        ${latest ? `<button class="title-continue" data-action="profile-open:${escapeText(latest.id)}">Continue ${escapeText(latest.name)}<small>${savedSummary(latest)} · this browser</small></button>` : ''}
      </div>
      <div class="title-card">${card}</div>
    </div>
    <nav class="title-links" aria-label="More">
      ${button('leaderboard', 'Leaderboard')}${button('profiles', 'Profiles &amp; saves')}${button('checkpoint', 'First raid practice')}${button('feedback', 'Send feedback')}
    </nav>`;
  if (!dialog.open) dialog.showModal();
  if (!Online.signedIn()) dialog.querySelector('#titleAuth input[name=name]')?.focus();
}

async function submitTitleAuth(form) {
  const status = $('titleStatus');
  const name = form.name.value.trim(), password = form.password.value, email = form.email?.value.trim() ?? '';
  const signup = titleTab === 'signup';
  if (!name) return void (status.textContent = 'Enter your avatar name.');
  if (!signup && !password) return void (status.textContent = 'Enter your password.');
  if (signup && !password && !email) return void (status.textContent = 'Choose a password, or give an email to sign in with emailed codes.');
  if (signup && password && password.length < 6) return void (status.textContent = 'Passwords need at least 6 characters.');
  form.querySelectorAll('input,button').forEach(el => { el.disabled = true; });
  status.textContent = signup ? 'Creating your account…' : 'Signing in…';
  try {
    if (signup) await Online.signUp(name, password, email);
    else await Online.signIn(name, password);
    // If the account had a village it is now open; otherwise refresh the title screen for the signed-in player.
    if ($('story').open && $('story').dataset.scene === 'title') showTitle();
  } catch (error) {
    form.querySelectorAll('input,button').forEach(el => { el.disabled = false; });
    status.textContent = error.message;
  }
}

function showMemory() {
  $('story').dataset.scene = 'memory';
  $('storyContent').innerHTML = `<small>FIRST MEMORY</small><h2 id="storyTitle">The colors at the gate</h2>
    <p>That night, the sound of the raid horn brings the gate back to you. This time you see the colors on the cloaks of those left outside. They belonged to your kingdom.</p>
    <div class="actions">${button('return-memory', 'Return to the village')}</div>`;
  $('story').showModal();
}
