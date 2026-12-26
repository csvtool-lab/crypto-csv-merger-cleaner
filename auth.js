(() => {
  'use strict';

  const RESEND_COOLDOWN_SEC = 60;

  const el = {
    btnOpen: document.getElementById('btn-auth-open'),
    userEmail: document.getElementById('auth-user-email'),
    btnSignOut: document.getElementById('btn-auth-signout'),
    modal: document.getElementById('auth-modal'),
    btnClose: document.getElementById('btn-auth-close'),
    status: document.getElementById('auth-status'),
    stepEmail: document.getElementById('auth-step-email'),
    formEmail: document.getElementById('auth-form-email'),
    inputEmail: document.getElementById('auth-input-email'),
    btnSend: document.getElementById('btn-auth-send'),
    stepCode: document.getElementById('auth-step-code'),
    sentTo: document.getElementById('auth-sent-to'),
    formCode: document.getElementById('auth-form-code'),
    inputCode: document.getElementById('auth-input-code'),
    btnVerify: document.getElementById('btn-auth-verify'),
    btnResend: document.getElementById('btn-auth-resend'),
    btnChangeEmail: document.getElementById('btn-auth-change-email')
  };

  if (!el.modal || !el.btnOpen) return;

  let client = null;
  let currentSession = null;
  let pendingEmail = '';
  let cooldownRemaining = 0;
  let cooldownTimer = null;
  let initProblem = '';
  let isPro = false;
  let entitlementUserId = '';
  let entitlementSeq = 0;

  function emitAuthChange() {
    window.dispatchEvent(new CustomEvent('csv-cleaner:auth-change', {
      detail: {
        isSignedIn: Boolean(currentSession && currentSession.user),
        isPro: Boolean(currentSession && currentSession.user && isPro),
        user: currentSession ? currentSession.user : null
      }
    }));
  }

  function clearEntitlement() {
    entitlementSeq += 1;
    isPro = false;
    entitlementUserId = '';
    emitAuthChange();
  }

  async function fetchProEntitlement(user) {
    if (!client || !user || !user.id) {
      clearEntitlement();
      return false;
    }

    const reqSeq = ++entitlementSeq;
    const targetUserId = user.id;

    try {
      // Strictly read-only query against public.pro_entitlements (no client writes)
      const { data, error } = await client
        .from('pro_entitlements')
        .select('status, plan')
        .eq('user_id', targetUserId)
        .eq('status', 'active')
        .eq('plan', 'lifetime')
        .limit(1);

      // Ignore stale responses if the user signed out or switched accounts mid-flight
      if (
        reqSeq !== entitlementSeq ||
        !currentSession ||
        !currentSession.user ||
        currentSession.user.id !== targetUserId
      ) {
        return false;
      }

      if (error) {
        console.warn('[auth.js] Failed to check pro entitlement:', error);
        isPro = false;
        entitlementUserId = targetUserId;
        emitAuthChange();
        return false; // fail-closed
      }

      const row = Array.isArray(data) ? data[0] : null;
      isPro = Boolean(row && row.status === 'active' && row.plan === 'lifetime');
      entitlementUserId = targetUserId;
      emitAuthChange();
      return isPro;
    } catch (err) {
      if (
        reqSeq === entitlementSeq &&
        currentSession &&
        currentSession.user &&
        currentSession.user.id === targetUserId
      ) {
        console.warn('[auth.js] Entitlement request failed:', err);
        isPro = false;
        entitlementUserId = targetUserId;
        emitAuthChange();
      }
      return false; // fail-closed
    }
  }

  function setStatus(message, kind = 'info') {
    if (!message) {
      el.status.hidden = true;
      el.status.textContent = '';
      el.status.className = 'auth-status';
      return;
    }
    el.status.textContent = message;
    el.status.className = `auth-status auth-status-${kind}`;
    el.status.hidden = false;
  }

  function setStep(step) {
    const isCode = step === 'code';
    el.stepEmail.hidden = isCode;
    el.stepCode.hidden = !isCode;
    if (isCode) {
      el.sentTo.textContent = pendingEmail;
      el.inputCode.value = '';
      setTimeout(() => el.inputCode.focus(), 0);
    } else {
      setTimeout(() => el.inputEmail.focus(), 0);
    }
  }

  function stopCooldown() {
    clearInterval(cooldownTimer);
    cooldownTimer = null;
    cooldownRemaining = 0;
    el.btnResend.disabled = false;
    el.btnResend.textContent = 'Resend Link';
  }

  function startCooldown(seconds = RESEND_COOLDOWN_SEC) {
    stopCooldown();
    cooldownRemaining = seconds;
    el.btnResend.disabled = true;
    el.btnResend.textContent = `Resend (${cooldownRemaining}s)`;
    cooldownTimer = setInterval(() => {
      cooldownRemaining -= 1;
      if (cooldownRemaining <= 0) {
        stopCooldown();
      } else {
        el.btnResend.textContent = `Resend (${cooldownRemaining}s)`;
      }
    }, 1000);
  }

  function updateAuthUI(session) {
    currentSession = session || null;
    const user = currentSession && currentSession.user ? currentSession.user : null;
    const email = user ? user.email : '';

    if (email && user) {
      el.btnOpen.hidden = true;
      el.userEmail.textContent = email;
      el.userEmail.title = `Signed in as ${email}`;
      el.userEmail.hidden = false;
      el.btnSignOut.hidden = false;

      // Clear any previous account's Pro flag synchronously before querying the new user
      if (user.id !== entitlementUserId) {
        isPro = false;
        entitlementUserId = user.id;
        emitAuthChange();
        fetchProEntitlement(user);
      }
    } else {
      el.btnOpen.hidden = false;
      el.userEmail.textContent = '';
      el.userEmail.hidden = true;
      el.btnSignOut.hidden = true;
      clearEntitlement();
    }
  }

  function openAuthModal() {
    el.modal.hidden = false;
    if (initProblem) {
      el.btnSend.disabled = true;
      el.inputEmail.disabled = true;
      setStatus(initProblem, 'error');
      return;
    }
    el.btnSend.disabled = false;
    el.inputEmail.disabled = false;
    setStatus('');
    setStep(pendingEmail ? 'code' : 'email');
  }

  function closeAuthModal() {
    el.modal.hidden = true;
  }

  function validateConfig() {
    const cfg = window.CSV_CLEANER_SUPABASE_CONFIG || {};
    const url = String(cfg.url || '').trim();
    const key = String(cfg.publishableKey || '').trim();

    if (/^sb_secret_/i.test(key)) {
      return { ok: false, reason: 'Refused to initialize: never use a Supabase Secret key in frontend code.' };
    }

    const isPlaceholder =
      !url ||
      !key ||
      url.includes('YOUR_SUPABASE_URL') ||
      key.includes('YOUR_SUPABASE_PUBLISHABLE_KEY');

    if (isPlaceholder) {
      return {
        ok: false,
        reason: 'Supabase is not configured yet. Add your Project URL and Publishable key in supabase-config.js.'
      };
    }

    if (!/^https:\/\/.+/i.test(url)) {
      return { ok: false, reason: 'Invalid Supabase URL in supabase-config.js (expected https://...).' };
    }

    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      return {
        ok: false,
        reason: 'Supabase SDK failed to load. Check your internet connection; local CSV cleaning still works normally.'
      };
    }

    return { ok: true, url, key };
  }

  async function initClient() {
    const check = validateConfig();
    if (!check.ok) {
      initProblem = check.reason;
      if (check.reason.includes('Refused')) {
        console.error('[auth.js]', check.reason);
      }
      return;
    }

    try {
      client = window.supabase.createClient(check.url, check.key, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      });

      const { data, error } = await client.auth.getSession();
      if (error) {
        console.warn('[auth.js] Failed to restore session:', error);
      } else if (data) {
        updateAuthUI(data.session);
      }

      client.auth.onAuthStateChange((_event, session) => {
        updateAuthUI(session);
      });
    } catch (err) {
      initProblem = 'Failed to initialize Supabase client. Local CSV cleaning still works normally.';
      console.error('[auth.js]', err);
    }
  }

  async function sendOtp(email) {
    if (!client) {
      setStatus(initProblem || 'Supabase client is unavailable.', 'error');
      return;
    }

    el.btnSend.disabled = true;
    el.btnResend.disabled = true;
    setStatus('Sending sign-in link…', 'info');

    try {
      const { error } = await client.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: true, emailRedirectTo: window.location.origin + window.location.pathname }
      });
      if (error) {
        setStatus(error.message || 'Could not send sign-in link.', 'error');
        return;
      }

      pendingEmail = email;
      setStep('code');
      startCooldown();
      setStatus('Sign-in link sent. Open it in this browser to sign in (check spam folder too).', 'success');
    } catch (err) {
      setStatus(err && err.message ? err.message : 'Network error while sending link.', 'error');
    } finally {
      el.btnSend.disabled = false;
      if (cooldownRemaining <= 0) {
        el.btnResend.disabled = false;
      }
    }
  }

  async function verifyOtp(code) {
    if (!client || !pendingEmail) {
      setStatus('Please request a verification code first.', 'error');
      return;
    }

    el.btnVerify.disabled = true;
    setStatus('Verifying code…', 'info');

    try {
      const { data, error } = await client.auth.verifyOtp({
        email: pendingEmail,
        token: code,
        type: 'email'
      });
      if (error) {
        setStatus(error.message || 'Invalid or expired code.', 'error');
        return;
      }

      if (!data || !data.session) {
        setStatus('Verification completed without an active session. Please try again.', 'error');
        return;
      }

      updateAuthUI(data.session);
      await fetchProEntitlement(data.session.user);
      pendingEmail = '';
      stopCooldown();
      setStatus('Signed in successfully.', 'success');
      setTimeout(closeAuthModal, 600);
    } catch (err) {
      setStatus(err && err.message ? err.message : 'Network error while verifying code.', 'error');
    } finally {
      el.btnVerify.disabled = false;
    }
  }

  async function signOut() {
    if (!client) return;
    el.btnSignOut.disabled = true;
    try {
      const { error } = await client.auth.signOut();
      if (error) {
        console.error('[auth.js] Sign out failed:', error);
        el.btnSignOut.title = `Sign out failed: ${error.message || 'Please try again.'}`;
        return;
      }
      el.btnSignOut.title = '';
      pendingEmail = '';
      el.inputEmail.value = '';
      el.inputCode.value = '';
      stopCooldown();
      updateAuthUI(null);
    } catch (err) {
      console.error('[auth.js] Sign out failed:', err);
      el.btnSignOut.title = 'Sign out failed. Please try again.';
    } finally {
      el.btnSignOut.disabled = false;
    }
  }

  // Event bindings (strictly scoped to auth controls and #auth-modal)
  el.btnOpen.addEventListener('click', openAuthModal);
  el.btnClose.addEventListener('click', closeAuthModal);
  el.btnSignOut.addEventListener('click', signOut);

  el.modal.addEventListener('click', e => {
    if (e.target === el.modal) closeAuthModal();
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !el.modal.hidden) closeAuthModal();
  });

  el.formEmail.addEventListener('submit', e => {
    e.preventDefault();
    const email = el.inputEmail.value.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setStatus('Please enter a valid email address.', 'error');
      return;
    }
    sendOtp(email);
  });

  el.formCode.addEventListener('submit', async e => {
    e.preventDefault();
    const code = el.inputCode.value.replace(/\s+/g, '');
    if (/^\d{8}$/.test(code)) { verifyOtp(code); return; }
    if (client) {
      const { data } = await client.auth.getSession();
      if (data && data.session) { updateAuthUI(data.session); closeAuthModal(); return; }
    }
    setStatus('Not signed in yet. Open the sign-in link from your email in this browser, then try again.', 'info');
  });

  el.btnResend.addEventListener('click', () => {
    if (cooldownRemaining > 0 || !pendingEmail) return;
    sendOtp(pendingEmail);
  });

  el.btnChangeEmail.addEventListener('click', () => {
    pendingEmail = '';
    stopCooldown();
    setStatus('');
    setStep('email');
  });

  // Expose minimal read-only auth interface (no mutation of CSV app logic)
  window.csvCleanerAuth = {
    getSession: () => currentSession,
    getUser: () => (currentSession ? currentSession.user : null),
    isSignedIn: () => Boolean(currentSession && currentSession.user),
    isPro: () => Boolean(currentSession && currentSession.user && isPro),
    refreshEntitlement: () => fetchProEntitlement(currentSession ? currentSession.user : null),
    openAuthModal,
    signOut
  };

  initClient();
})();
