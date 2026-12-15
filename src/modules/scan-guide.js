const byId = id => document.getElementById(id);

function addInputs() {
  byId('scanForm').insertAdjacentHTML('afterbegin', `
    <label for="scanMethod">Sign in with</label>
    <select id="scanMethod">
      <option value="keys">Access keys · no SSO required</option>
      <option value="profile">Saved AWS profile</option>
      <option value="sso">Single sign-on (SSO) · saved profile</option>
    </select>
    <fieldset id="scanKeyFields">
      <details><summary>How do I get access keys?</summary>
        <p>Ask the account administrator for approved read-only access, the expected 12-digit account ID and region. Prefer temporary credentials. Never use root keys.</p>
        <p>If approved for your IAM user, open the AWS console account menu → Security credentials → Access keys → Create access key → Command Line Interface (CLI). Follow the prompts and choose Show. The secret appears only once. If blocked, ask the administrator.</p>
        <a href="https://docs.aws.amazon.com/IAM/latest/UserGuide/access-key-self-managed.html" target="_blank" rel="noopener noreferrer">AWS access key instructions</a>
      </details>
      <label for="scanKey">Access key ID</label>
      <input id="scanKey" type="password" maxlength="128" autocomplete="off" spellcheck="false">
      <label for="scanSecret">Secret access key</label>
      <input id="scanSecret" type="password" maxlength="256" autocomplete="off" spellcheck="false">
      <label for="scanToken">Session token (optional)</label>
      <input id="scanToken" type="password" maxlength="16384" autocomplete="off" spellcheck="false" aria-describedby="scanTokenHelp">
      <p id="scanTokenHelp">Leave blank if you only received an access key ID and secret access key. Required for temporary credentials.</p>
    </fieldset>
    <p id="scanProfileHelp" hidden></p>
    <datalist id="scanProfiles"></datalist>
    <datalist id="scanRegions"></datalist>`);
  byId('scanProfile').setAttribute('list','scanProfiles');
  byId('scanProfile').placeholder = 'Choose or enter a profile name';
  const region = byId('scanRegion');
  region.setAttribute('list','scanRegions');
  region.placeholder = 'Choose or enter a region, e.g. us-east-1';
  const regions = 'us-east-1 us-east-2 us-west-1 us-west-2 ca-central-1 eu-central-1 eu-west-1 eu-west-2 ap-southeast-1 ap-southeast-2 ap-northeast-1 ap-south-1 sa-east-1';
  byId('scanRegions').append(...regions.split(' ').map(name => new Option(name, name)));
  region.insertAdjacentHTML('afterend', `
    <details class="scan-setup"><summary>Windows setup and permissions</summary>
      <p>Install <a href="https://awscli.amazonaws.com/AWSCLIV2-User.msi" target="_blank" rel="noopener noreferrer">AWS CLI v2 for Windows</a> and <a href="https://learn.microsoft.com/en-us/powershell/scripting/install/install-powershell-on-windows" target="_blank" rel="noopener noreferrer">PowerShell 7</a> using their installers. Restart Mapper. No terminal commands are needed.</p>
      <p>Checking your account confirms identity only. Collection needs read permissions for the supported services. Scan each region separately.</p>
    </details>
    <p role="status" id="scanIdentity"></p>`);
}

function toggleFields() {
  const mode = byId('scanMethod').value;
  const keys = mode === 'keys';
  byId('scanKeyFields').hidden = !keys;
  byId('scanProfile').hidden = keys;
  byId('scanProfile').labels[0].hidden = keys;
  byId('scanProfileHelp').hidden = keys;
  byId('scanProfileHelp').textContent = mode === 'sso'
    ? 'Choose a configured SSO profile. Check account opens your browser for sign-in.'
    : 'Choose a profile already configured on this computer. If you have keys instead, choose Access keys above.';
  if (!keys) loadProfiles();
}

async function loadProfiles() {
  try {
    const names = await window.electronAPI.scanProfiles();
    byId('scanProfiles').replaceChildren(...names.map(name => new Option(name, name)));
  } catch {
    byId('scanProfileHelp').textContent = 'Could not list profiles. Enter an existing profile name or check Windows setup.';
  }
}

function clearKeys() {
  for (const input of byId('scanKeyFields').querySelectorAll('input')) input.value = '';
}

function readRequest() {
  const mode = byId('scanMethod').value;
  const region = byId('scanRegion').value.trim();
  if (mode !== 'keys') return {mode, region, profile:byId('scanProfile').value.trim()};
  return {mode, region, key:byId('scanKey').value.trim(), secret:byId('scanSecret').value.trim(),
    token:byId('scanToken').value.trim()};
}

export function installScanGuide(api) {
  if (!api.checkScanIdentity) return null;
  document.documentElement.dataset.guidedDesktop = '';
  const design = document.createElement('button');
  design.type = 'button';
  design.className = 'btn-cta secondary';
  design.textContent = 'Design';
  design.addEventListener('click', () => byId('designToggle').click());
  byId('landingDemo').after(design);
  addInputs();
  const form = byId('scanForm'), dialog = byId('scanModal');
  const start = byId('scanStart'), status = byId('scanIdentity');
  let generation = 0, checked = false, timer;
  function reset() {
    if (checked || start.disabled) api.discardScanIdentity();
    clearTimeout(timer);
    generation++;
    checked = false;
    start.disabled = false;
    start.textContent = 'Check account';
    status.textContent = '';
  }
  function expire() {
    reset();
    status.textContent = 'Account check expired. Check the account again.';
  }
  function showResult(result, region) {
    if (result.error) {
      status.textContent = result.error;
      if (/install|not found/i.test(result.error)) form.querySelector('.scan-setup').open = true;
      return;
    }
    checked = true;
    timer = setTimeout(expire, 300000);
    clearKeys();
    status.textContent = 'Account ' + result.account + ' · ' + region + '\n' + result.principal +
      '\nStart only if these match the account and access you expected.';
    start.textContent = 'Start scan';
  }
  async function verify() {
    if (start.disabled) return;
    const request = readRequest(), current = ++generation;
    start.disabled = true;
    status.textContent = request.mode === 'sso' ? 'Finish sign-in in your browser…' : 'Checking account…';
    try {
      const result = await api.checkScanIdentity(request);
      if (current === generation && dialog.open) showResult(result, request.region);
    } catch {
      if (current === generation) status.textContent = 'Account check failed. Check setup and try again.';
    } finally {
      if (current === generation) start.disabled = false;
    }
  }
  byId('scanMethod').addEventListener('change', () => { reset(); clearKeys(); toggleFields(); });
  form.addEventListener('input', reset);
  dialog.addEventListener('close', () => { reset(); clearKeys(); });
  toggleFields();
  reset();
  return {ready: () => checked, verify, focus: () => byId('scanMethod').focus(),
    consume() { checked = false; clearTimeout(timer); reset(); }};
}
