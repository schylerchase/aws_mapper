// Export kit UI. Collection is performed separately by the engineer's AWS CLI.
function updateGuide() {
  const shell = document.getElementById('kitShell').value;
  const profile = document.getElementById('kitProfile').value.trim();
  const region = document.getElementById('kitRegion').value.trim();
  const validName = shell === 'bash' ? /^\w[\w-]*$/ : /^\w[\w.-]*$/;
  const valid = validName.test(profile) && /^[a-z]{2}(?:-[a-z]+)+-\d+$/.test(region);
  const error = document.getElementById('kitError');
  error.hidden = valid;
  document.getElementById('kitCommands').hidden = !valid;
  error.textContent = valid ? '' : 'Start the profile with a letter, number or underscore. Only letters, numbers, underscores and hyphens are supported in both scripts. Use a region such as us-east-1.';
  document.getElementById('kitRequirements').textContent = shell === 'bash'
    ? 'Requires the AWS CLI, Bash and Python 3.' : 'Requires the AWS CLI and PowerShell 7 or newer (pwsh).';
  if (!valid) return;
  const verify = `aws sts get-caller-identity --profile ${profile} --region ${region}`;
  const collect = shell === 'bash'
    ? `bash ./export-aws-data.sh -p ${profile} -r ${region}`
    : `pwsh -NoProfile -File ./export-aws-data.ps1 -Profile ${profile} -Region ${region}`;
  const runtime = shell === 'bash' ? 'python3 --version' : 'pwsh --version';
  document.getElementById('kitCheck').textContent = `aws --version\n${runtime}\naws configure list-profiles`;
  document.getElementById('kitConfigure').textContent = `aws configure sso --profile ${profile}`;
  document.getElementById('kitLogin').textContent = `aws sso login --profile ${profile}`;
  document.getElementById('kitVerify').textContent = verify;
  document.getElementById('kitRun').textContent = collect;
}

async function saveKit(button) {
  if (button.getAttribute('aria-busy') === 'true') return;
  button.setAttribute('aria-busy', 'true');
  const notify = window.AppModules.beginFileFeedback();
  try {
    const saved = await window.electronAPI.saveCollectionKit();
    if (saved) notify('Saved ' + saved.split(/[\\/]/).pop());
    else notify('Export cancelled', 'cancelled');
  } catch (error) {
    notify('Could not save collection scripts. ' + error.message, 'error');
  } finally {
    button.removeAttribute('aria-busy');
  }
}

export function installCollectionKit(chooseFolder) {
  const guide = document.getElementById('collectionGuide');
  if (/Windows/.test(navigator.userAgent)) document.getElementById('kitShell').value = 'pwsh';
  guide.addEventListener('input', updateGuide);
  guide.addEventListener('change', updateGuide);
  document.querySelectorAll('.kit-download,.kit-help').forEach(button => {
    button.addEventListener('click', event => {
      if (button.matches('.kit-download') && window.electronAPI?.isElectron) {
        event.preventDefault();
        void saveKit(button);
      }
      document.getElementById('exportScriptMenu').style.display = 'none';
      updateGuide();
      guide.showModal();
      guide.scrollTop = 0;
    });
  });
  document.getElementById('kitImport').onclick = () => {
    guide.close();
    chooseFolder();
  };
  document.getElementById('kitChooseFolder').onclick = chooseFolder;
}
