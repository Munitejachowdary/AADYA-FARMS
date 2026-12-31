(() => {
  const $ = selector => document.querySelector(selector);
  const form = $('form');
  const fields = form.elements;
  const status = $('[role=status]');
  const token = new URLSearchParams(location.hash.slice(1)).get('setup');
  const saved = location.search === '?saved=1';
  history.replaceState(null, "", location.pathname);
  function showForm(config) {
    const setup = !!token;
    $('#emailRow').hidden = fields.email.disabled = setup;
    fields.password.autocomplete = setup ? 'new-password' : 'current-password';
    fields.password.minLength = setup ? 10 : 1;
    $('#confirmRow').hidden = fields.confirmation.disabled = !setup;
    $('#rememberRow').hidden = setup;
    $('#back').hidden = !setup;
    $('#help').hidden = setup;
    if (config.setupUrl && !setup) {
      $('#setup').href = config.setupUrl;
      $('#setup').hidden = false;
    }
    if (setup) {
      $('h1').textContent = 'Set your password';
      $('#hint').textContent = 'Use at least 10 characters. This signs out your other sessions.';
      $('#submit').textContent = 'Save password';
    } else if (config.google) {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.onload = () => {
        window.google.accounts.id.initialize({ client_id: config.google, nonce: config.nonce,
          callback: result => submit({ action: 'google', credential: result.credential }) });
        $('#googleButton').hidden = false;
        window.google.accounts.id.renderButton($('#googleButton'), { theme: 'outline', size: 'large' });
      };
      document.head.appendChild(script);
    }
    $('#submit').disabled = false;
    if (saved) status.textContent = 'Password saved. Sign in with your new password.';
  }
  $('#show').onclick = () => {
    const reveal = fields.password.type === 'password';
    fields.password.type = reveal ? 'text' : 'password';
    $('#show').textContent = reveal ? 'Hide' : 'Show';
  };
  async function submit(body) {
    if ($('#submit').disabled) return;
    $('#submit').disabled = true;
    status.textContent = 'Please wait…';
    try {
      const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, remember: fields.remember.checked }) });
      const result = await response.json();
      if (result.needCode) {
        $('#codeRow').hidden = fields.code.disabled = false;
        fields.code.value = '';
        fields.code.focus();
      }
      if (!response.ok) throw new Error(result.error || 'Unable to sign in.');
      location.replace(token ? '/login.html?saved=1' : '/ledger/index.html');
    } catch (error) {
      status.textContent = error.message;
      $('#submit').disabled = false;
    }
  }
  form.onsubmit = event => {
    event.preventDefault();
    const password = fields.password.value;
    if (token && password !== fields.confirmation.value) {
      status.textContent = 'Passwords do not match.';
      return;
    }
    submit(token ? { action: 'set-password', token, password } : { action: 'login', email: fields.email.value, password, ...(fields.code.disabled ? {} : { code: fields.code.value }) });
  };
  fetch('/api/auth', { cache: 'no-store' }).then(async response => {
    if (!response.ok) throw new Error();
    const config = await response.json();
    if (!config.direct) return location.replace('/ledger/index.html');
    showForm(config);
  }).catch(() => { status.textContent = 'Sign-in is unavailable. Please reload or contact the farm owner.'; });
})();
