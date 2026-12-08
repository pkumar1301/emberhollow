// Online features: accounts (avatar name + password and/or email codes), online saves, leaderboards and feedback.
// The game works without them: guests keep browser profiles, and every online call fails softly.
const Online = (() => {
  const TOKEN_KEY = 'emberhollow.token.v1';
  const ACCOUNT_KEY = 'emberhollow.account.v1';     // { key, name, email, hasPassword }
  const CLOUD_KEY = 'emberhollow.cloud.';            // + key -> { base, pending } for the account's save
  const PROMPT_KEY = 'emberhollow.emailPromptLater';
  const $ = id => document.getElementById(id);
  const readLocal = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
  const writeLocal = (key, value) => {
    try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ }
  };
  let token = null;
  try { token = localStorage.getItem(TOKEN_KEY); } catch { token = null; }
  let account = token ? readLocal(ACCOUNT_KEY) : null;
  if (!account) token = null;
  let hooks = null;

  function setToken(t) {
    token = t || null;
    try { if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ }
  }
  async function api(path, { method = 'GET', body, auth = true } = {}) {
    const headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (auth && token) headers.Authorization = 'Bearer ' + token;
    let r;
    try { r = await fetch('/api/' + path, { method, headers, body: body ? JSON.stringify(body) : undefined }); }
    catch { const e = new Error('Could not reach the server. Check your connection.'); e.status = 0; throw e; }
    const data = await r.json().catch(() => null);
    if (!r.ok) {
      const e = new Error(data?.error || (r.status === 404 ? 'Online features are not available on this copy of the game.' : `Something went wrong (${r.status}).`));
      e.status = r.status; e.savedAt = data?.savedAt;
      throw e;
    }
    return data;
  }
  const profileId = () => account ? 'account-' + account.key : null;
  const cloud = () => readLocal(CLOUD_KEY + account.key) ?? { base: null, pending: false };
  const setCloud = value => writeLocal(CLOUD_KEY + account.key, value);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // ---------- Online saves ----------
  let pushTimer = null, pushing = null, conflict = null;
  function signedInProfile(profile) { return !!account && profile?.id === profileId(); }

  // Called after every successful browser save of the account's profile.
  function saved(profile, manual) {
    if (!signedInProfile(profile)) return;
    setCloud({ ...cloud(), pending: true });
    // At most one online save a minute while playing (the free database allows about 500,000 commands a month).
    if (manual) { clearTimeout(pushTimer); pushTimer = null; push(); } else if (!pushTimer) pushTimer = setTimeout(() => { pushTimer = null; push(); }, 60000);
  }
  async function push(force = false) {
    if (!account || conflict && !force) return false;
    if (pushing) return pushing;
    const profile = hooks.readProfile(profileId());
    if (!profile?.progress) return false;
    pushing = (async () => {
      try {
        const r = await api('save', { method: 'PUT', body: { progress: profile.progress, base: cloud().base, force } });
        setCloud({ base: r.savedAt, pending: false });
        conflict = null;
        return true;
      } catch (err) {
        if (err.status === 401) expire();
        else if (err.status === 409) { conflict = err.savedAt; hooks.note('This village was saved later on another device. Open Account to choose which save to keep.'); renderAccount(); }
        return false;
      } finally { pushing = null; }
    })();
    return pushing;
  }
  async function loadCloud() {
    const r = await api('save');
    if (!r.save) return null;
    const progress = hooks.validate(r.save.progress);
    const profile = hooks.writeProfile(profileId(), account.name, r.save.progress);
    setCloud({ base: r.save.savedAt, pending: false });
    conflict = null;
    return { profile, progress };
  }

  // After sign-in: pick the newest of the online save and this browser's copy, then open it.
  async function afterSignIn(r) {
    account = { key: r.key, name: r.name, email: r.email || null, hasPassword: r.hasPassword !== false };
    writeLocal(ACCOUNT_KEY, account);
    conflict = null;
    const local = hooks.readProfile(profileId()), meta = cloud();
    const remote = r.save;
    let note;
    if (local?.progress && meta.pending && (!remote || remote.savedAt === meta.base)) {
      // Changes made here while signed out (or offline) that never reached the server.
      hooks.open(local, hooks.validate(local.progress));
      push();
      note = `Welcome back, ${r.name}. Your village from this browser is being saved online.`;
    } else if (remote) {
      const profile = hooks.writeProfile(profileId(), r.name, remote.progress);
      setCloud({ base: remote.savedAt, pending: false });
      hooks.open(profile, hooks.validate(remote.progress));
      note = `Welcome back, ${r.name}. Your village is restored from your account.`;
    } else {
      const current = hooks.current();
      if (current) {
        // A new account (or one with no village yet) keeps the game being played now.
        const profile = hooks.writeProfile(profileId(), r.name, current);
        hooks.open(profile, hooks.validate(current), true);
        setCloud({ base: null, pending: true });
        push();
        note = `Signed in as ${r.name}. This village now saves to your account.`;
      } else {
        hooks.writeProfile(profileId(), r.name, null);
        note = `Signed in as ${r.name}. Start a story and it will save to your account.`;
      }
    }
    renderAccount();
    hooks.note(note);
    hooks.signedInChanged?.();
    reportPending();
  }
  function expire() {
    setToken(null); account = null; writeLocal(ACCOUNT_KEY, null);
    renderAccount(); hooks.render();
    hooks.note('Your sign-in expired. Sign in again to keep saving online. This browser keeps your progress.');
  }
  async function signOut() {
    hooks.persist();
    await push();
    setToken(null); account = null; conflict = null; writeLocal(ACCOUNT_KEY, null);
    renderAccount(); hooks.render();
    hooks.signedInChanged?.();
    hooks.note('Signed out. Your village stays in this browser, and online.');
  }

  // ---------- Results ----------
  const posted = new Set();
  async function reportResult(village) {
    const c = village?.campaign;
    const summary = c && Campaign.resultSummary(c);
    if (!summary) return;
    const tag = `${summary.status}:${summary.day}:${summary.wave}`;
    if (c.resultPosted === tag || posted.has(tag + summary.seed)) return;
    if (!account) { hooks.note('Sign in from the menu to post this result to the leaderboard.'); return; }
    posted.add(tag + summary.seed);
    try {
      const r = await api('result', { method: 'POST', body: summary });
      c.resultPosted = tag;
      hooks.persist();
      const board = { victory: 'Victory score', furthest: 'Furthest reached' }[r.board];
      hooks.note(`${board}: ${formatValue(r.board, r.value)} (${r.approach}). ${r.rank.week ? `#${r.rank.week} this week · ` : ''}${r.rank.all ? `#${r.rank.all} all time.` : ''}`);
    } catch (err) {
      posted.delete(tag + summary.seed);
      if (err.status === 401) expire(); else hooks.note(`The result was not posted: ${err.message}`);
    }
  }
  function reportPending() {
    const v = hooks.village();
    if (v?.campaign && v.campaign.status !== 'active') reportResult(v);
  }

  // ---------- Account dialog ----------
  let mode = 'signin', codeStep = null, linkStep = null;
  function flash(text) { $('acctNote').textContent = text; }
  const busy = (form, on) => form.querySelectorAll('button,input').forEach(el => { el.disabled = on; });
  function link(text, fn) { const b = document.createElement('button'); b.type = 'button'; b.className = 'link'; b.textContent = text; b.onclick = fn; return b; }
  function setMode(m) { mode = m; codeStep = null; $('codeInput').value = ''; $('acctHint').textContent = ''; renderAccount(); }

  function renderAccount() {
    const button = $('accountButton');
    if (button) button.textContent = account ? account.name : 'Sign in';
    if (!$('account')) return;
    $('acctOut').hidden = !!account;
    $('acctIn').hidden = !account;
    $('acctForm').hidden = mode === 'code';
    $('codeForm').hidden = mode !== 'code';
    $('acctEmail').hidden = mode !== 'signup';
    $('acctPass').placeholder = mode === 'signup' ? 'Password (or skip and use email)' : 'Password';
    $('acctPass').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
    $('acctSubmit').textContent = mode === 'signup' ? 'Create account' : 'Sign in';
    $('acctTitle').textContent = account ? 'Your account' : mode === 'signup' ? 'Create an account' : 'Sign in';
    $('codeEmail').hidden = !!codeStep; $('codeInput').hidden = !codeStep;
    $('codeSubmit').textContent = codeStep ? (codeStep.signup ? 'Create account' : 'Sign in') : 'Email me a code';
    if (mode === 'signup' && !$('acctHint').textContent) $('acctHint').textContent = 'Your avatar name appears on the leaderboard. Add an email to recover the account if you forget your password, or skip the password and sign in with emailed codes.';
    $('acctLinks').replaceChildren(...(
      mode === 'signin' ? [link('New here? Create an account', () => setMode('signup')), link('Forgot password? Email me a code', () => setMode('code'))]
      : mode === 'signup' ? [link('Already have an account? Sign in', () => setMode('signin'))]
      : [codeStep ? link('Send a new code', () => { codeStep = null; $('codeInput').value = ''; renderAccount(); }) : null,
         link('Sign in with a password', () => setMode('signin')), link('Create an account', () => setMode('signup'))].filter(Boolean)));
    if (!account) return;
    $('acctLabel').textContent = account.name;
    $('acctConflict').hidden = !conflict;
    if (conflict) $('acctConflictText').textContent = `Your account has a village saved on another device at ${new Date(conflict).toLocaleString()}, later than the one playing here.`;
    const later = readLocal(PROMPT_KEY) === account.name;
    $('emailForm').hidden = !!account.email || (later && !linkStep);
    $('emailAskText').textContent = linkStep ? `We sent a code to ${linkStep.masked}. Enter it to finish.`
      : account.hasPassword ? 'Add an email so you can get back in if you forget your password.' : 'Add an email to sign in with codes.';
    $('emailNew').hidden = !!linkStep; $('emailCode').hidden = !linkStep;
    $('emailSubmit').textContent = linkStep ? 'Verify' : 'Send code';
    $('emailLater').hidden = !!linkStep;
    $('acctEmailLine').textContent = account.email ? `Recovery email: ${account.email} · you can also sign in with an emailed code.` : later ? 'No recovery email. ' : '';
    if (!account.email && later) $('acctEmailLine').append(link('Add one', () => { writeLocal(PROMPT_KEY, null); renderAccount(); }));
    $('pwSummary').textContent = account.hasPassword ? 'Change password' : 'Set a password (optional)';
  }
  function openAccount(startMode) {
    hooks.stop();
    flash('');
    if (startMode && !account) setMode(startMode); else renderAccount();
    $('account').showModal();
  }

  // Used by the title screen's own sign-in card. Resolve with a message for the card, or reject with an Error.
  async function signIn(name, password) {
    const r = await api('account', { method: 'POST', body: { action: 'login', name, password }, auth: false });
    setToken(r.token);
    await afterSignIn(r);
    return r;
  }
  async function signUp(name, password, email) {
    const r = await api('account', { method: 'POST', body: { action: 'signup', name, password, email }, auth: false });
    if (r.codeSent) {
      // Email-only account: finish with the emailed code in the account dialog.
      mode = 'code'; codeStep = { email, signup: true };
      $('codeEmail').value = email;
      $('acctHint').textContent = `We sent a 6-digit code to ${r.email}. Enter it to create ${name}. Check spam too.`;
      openAccount();
      $('codeInput').focus();
      return r;
    }
    setToken(r.token);
    await afterSignIn(r);
    if (email && r.emailSent) linkStep = { email, masked: r.email || email };
    return r;
  }

  async function submitAccount(e) {
    e.preventDefault();
    const name = $('acctName').value.trim(), password = $('acctPass').value, email = $('acctEmail').value.trim();
    if (mode === 'signin' && (!name || !password)) return flash('Enter your avatar name and password.');
    if (mode === 'signup' && !name) return flash('Pick an avatar name.');
    if (mode === 'signup' && !password && !email) return flash('Choose a password, or give an email to sign in with codes.');
    busy($('acctForm'), true);
    try {
      if (mode === 'signin') {
        const r = await api('account', { method: 'POST', body: { action: 'login', name, password }, auth: false });
        setToken(r.token);
        $('acctPass').value = '';
        await afterSignIn(r);
        flash('');
      } else {
        const r = await api('account', { method: 'POST', body: { action: 'signup', name, password, email }, auth: false });
        if (r.codeSent) {
          mode = 'code'; codeStep = { email, signup: true };
          $('codeEmail').value = email;
          $('acctHint').textContent = `We sent a 6-digit code to ${r.email}. Enter it to create ${name}. Check spam too.`;
          renderAccount(); $('codeInput').focus();
          return;
        }
        setToken(r.token);
        $('acctPass').value = ''; $('acctEmail').value = '';
        await afterSignIn(r);
        if (email && r.emailSent) { linkStep = { email, masked: r.email || email }; renderAccount(); }
        flash(r.emailError ? `Account created. ${r.emailError}` : 'Account created.');
      }
    } catch (err) { flash(err.message); }
    finally { busy($('acctForm'), false); }
  }
  async function submitCode(e) {
    e.preventDefault();
    busy($('codeForm'), true);
    try {
      if (!codeStep) {
        const email = $('codeEmail').value.trim();
        if (!email) return flash('Enter the email linked to your avatar.');
        const r = await api('account', { method: 'POST', body: { action: 'code-send', email }, auth: false });
        codeStep = { email, signup: false };
        $('acctHint').textContent = r.message;
        renderAccount(); $('codeInput').focus();
        return;
      }
      const r = await api('account', { method: 'POST', body: { action: 'code-verify', email: codeStep.email, code: $('codeInput').value }, auth: false });
      setToken(r.token);
      const hadPassword = r.hasPassword;
      codeStep = null; mode = 'signin';
      await afterSignIn(r);
      if (hadPassword) { $('pwBox').open = true; flash('Signed in. Forgot your password? Set a new one below.'); }
    } catch (err) { flash(err.message); }
    finally { busy($('codeForm'), false); }
  }
  async function submitEmail(e) {
    e.preventDefault();
    busy($('emailForm'), true);
    try {
      if (!linkStep) {
        const email = $('emailNew').value.trim();
        if (!email) return flash('Enter an email address.');
        const r = await api('account', { method: 'POST', body: { action: 'email-add', email } });
        linkStep = { email, masked: r.email };
        renderAccount(); $('emailCode').focus();
        return;
      }
      const r = await api('account', { method: 'POST', body: { action: 'code-verify', email: linkStep.email, code: $('emailCode').value } });
      account.email = r.email; linkStep = null; $('emailNew').value = ''; $('emailCode').value = '';
      writeLocal(ACCOUNT_KEY, account);
      renderAccount();
      flash('Email added. You can now sign in with a code if you forget your password.');
    } catch (err) { if (err.status === 401) expire(); else flash(err.message); }
    finally { busy($('emailForm'), false); }
  }
  async function submitPassword(e) {
    e.preventDefault();
    try {
      await api('account', { method: 'POST', body: { action: 'password', password: $('pwNew').value } });
      account.hasPassword = true; $('pwNew').value = ''; $('pwBox').open = false;
      writeLocal(ACCOUNT_KEY, account);
      renderAccount(); flash('Password saved.');
    } catch (err) { if (err.status === 401) expire(); else flash(err.message); }
  }
  async function resolveConflict(useOnline) {
    try {
      if (useOnline) {
        const loaded = await loadCloud();
        if (loaded) hooks.open(loaded.profile, loaded.progress);
        flash('Loaded the newer village from your account.');
      } else {
        await push(true);
        flash('Your account now has the village from this browser.');
      }
      renderAccount();
    } catch (err) { flash(err.message); }
  }

  // ---------- Leaderboards ----------
  const BOARDS = { victory: 'Victory score', fast: 'Fastest victory', furthest: 'Furthest reached' };
  const BOARD_HELP = {
    victory: 'Victories only. 10,000 for the win, plus 20 per point of Town Center health, 25 per resident and soldier alive, 500 if your guardian fought the final wave, and 5 for every day under Day 700.',
    fast: 'Victories only. The village day on which the third invasion wave was beaten. Fewer days rank higher.',
    furthest: 'Lost villages. Ranked by how far the village got (Level 2, 3 or 4, then invasion waves beaten), then by days survived.'
  };
  const APPROACHES = { all: 'All approaches', dragon: 'Dragon', military: 'Military', hybrid: 'Hybrid' };
  const PERIODS = { week: 'This week', month: 'This month', year: 'This year', all: 'All time' };
  const state = { board: 'victory', approach: 'all', period: 'week' };
  let request = 0;
  function formatValue(board, v) {
    if (board === 'fast') return `Day ${v}`;
    if (board === 'furthest') {
      const stage = Math.floor(v / 10000), day = v % 10000;
      const where = stage <= 4 ? `Level ${stage}` : `Level 4 · ${stage - 4} ${stage - 4 === 1 ? 'wave' : 'waves'} held`;
      return `${where} · Day ${day}`;
    }
    return Number(v).toLocaleString();
  }
  async function loadBoard() {
    const n = ++request;
    for (const [id, key] of [['lbTabs', 'board'], ['lbPeriods', 'period']]) $(id).querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.value === state[key])));
    $('lbApproach').value = state.approach;
    $('lbHelp').textContent = BOARD_HELP[state.board];
    $('lbNote').textContent = 'Loading…';
    try {
      const r = await api('leaderboard?' + new URLSearchParams(state));
      if (n !== request) return;
      $('lbRows').innerHTML = r.top.map(row => `<tr${row.you ? ' class="you"' : ''}><td>#${row.rank}</td><td>${esc(row.name)}</td><td>${esc(formatValue(state.board, row.value))}</td></tr>`).join('');
      const label = PERIODS[state.period] + (state.period === 'all' ? '' : ` (${r.periodId}, UTC)`);
      $('lbNote').textContent = !r.top.length ? `No results yet for ${PERIODS[state.period].toLowerCase()}.`
        : label + (r.me ? ` · You are #${r.me.rank} with ${formatValue(state.board, r.me.value)}` : account ? ' · You are not on this board yet' : ' · Sign in to post your results');
    } catch (err) {
      if (n !== request) return;
      $('lbRows').innerHTML = '';
      $('lbNote').textContent = err.message;
    }
  }
  function openLeaderboard() {
    hooks.stop();
    const v = hooks.village()?.campaign;
    const summary = v && Campaign.resultSummary(v);
    if (summary) state.board = summary.status === 'victory' ? 'victory' : 'furthest';
    $('leaderboard').showModal();
    loadBoard();
  }

  // ---------- Feedback ----------
  function openFeedback() {
    hooks.stop();
    $('fbNote').textContent = '';
    $('feedback').showModal();
  }
  async function sendFeedback(e) {
    e.preventDefault();
    const message = $('fbMessage').value.trim();
    if (message.length < 3) { $('fbNote').textContent = 'Write a few words first.'; return; }
    const rating = $('fbForm').querySelector('input[name=fbRating]:checked')?.value;
    const v = hooks.village(), c = v?.campaign;
    const context = c ? `Level ${c.level} · Day ${c.day}${c.status !== 'active' ? ' · ' + c.status : ''}` : v ? `Opening · Day ${v.day}` : '';
    $('fbSend').disabled = true;
    $('fbNote').textContent = 'Sending…';
    try {
      await api('feedback', { method: 'POST', body: { message, rating, contact: $('fbContact').value, context } });
      $('fbForm').reset();
      $('fbNote').textContent = 'Thank you! Your feedback was sent.';
      setTimeout(() => { if ($('fbNote').textContent.startsWith('Thank')) $('feedback').close(); }, 1800);
    } catch (err) { $('fbNote').textContent = err.message; }
    finally { $('fbSend').disabled = false; }
  }

  function init(h) {
    hooks = h;
    $('lbTabs').innerHTML = Object.entries(BOARDS).map(([k, t]) => `<button type="button" data-value="${k}">${t}</button>`).join('');
    $('lbPeriods').innerHTML = Object.entries(PERIODS).map(([k, t]) => `<button type="button" data-value="${k}">${t}</button>`).join('');
    $('lbApproach').innerHTML = Object.entries(APPROACHES).map(([k, t]) => `<option value="${k}">${t}</option>`).join('');
    $('lbTabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { state.board = b.dataset.value; loadBoard(); } });
    $('lbPeriods').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { state.period = b.dataset.value; loadBoard(); } });
    $('lbApproach').addEventListener('change', () => { state.approach = $('lbApproach').value; loadBoard(); });
    $('acctForm').addEventListener('submit', submitAccount);
    $('codeForm').addEventListener('submit', submitCode);
    $('emailForm').addEventListener('submit', submitEmail);
    $('pwForm').addEventListener('submit', submitPassword);
    $('emailLater').addEventListener('click', () => { writeLocal(PROMPT_KEY, account?.name); renderAccount(); });
    $('acctSignout').addEventListener('click', signOut);
    $('acctUseOnline').addEventListener('click', () => resolveConflict(true));
    $('acctKeepHere').addEventListener('click', () => resolveConflict(false));
    $('fbForm').addEventListener('submit', sendFeedback);
    document.addEventListener('visibilitychange', () => { if (document.hidden && account && cloud().pending) push(); });
    renderAccount();
    // Signed in from an earlier visit: check the token and the online save in the background.
    if (account) api('account', { method: 'POST', body: { action: 'me' } }).then(me => {
      account = { ...account, email: me.email, hasPassword: me.hasPassword };
      writeLocal(ACCOUNT_KEY, account); renderAccount();
      if (cloud().pending) push();
    }).catch(err => { if (err.status === 401) expire(); });
  }

  return {
    init, api, saved, push, reportResult, openAccount, openLeaderboard, openFeedback, renderAccount, formatValue, signIn, signUp, signOut,
    profileId, signedIn: () => !!account, name: () => account?.name ?? null
  };
})();
