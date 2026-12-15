'use strict';

const pending = new WeakMap();
const validProfile = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/;
const validRegion = /^[a-z]{2}(?:-[a-z0-9]+)+-\d{1,2}$/;

function validate(input) {
  if (typeof input?.region !== 'string' || input.region.length > 64 || !validRegion.test(input.region))
    return 'Choose the AWS region for this scan, such as us-east-1.';
  if (input.mode === 'profile' || input.mode === 'sso') {
    if (typeof input.profile !== 'string' || !validProfile.test(input.profile))
      return 'Choose an existing AWS CLI profile. Use only letters, numbers, dots, hyphens or underscores.';
    return;
  }
  if (input.mode !== 'keys' || typeof input.key !== 'string' || !/^[A-Z0-9]{16,128}$/.test(input.key) ||
      typeof input.secret !== 'string' || !/^[!-~]{16,256}$/.test(input.secret))
    return 'Enter the access key ID and secret access key from the same pair.';
  if (typeof input.token !== 'string' || !/^[!-~]{0,16384}$/.test(input.token) || (input.key.startsWith('ASIA') && !input.token))
    return 'Temporary credentials need the matching session token.';
}

function environment(base, input) {
  const env = { ...base };
  for (const name of Object.keys(env)) {
    if (/^AWS_(?:DEFAULT_PROFILE|PROFILE|ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN|SECURITY_TOKEN|ROLE_ARN|WEB_IDENTITY_TOKEN_FILE|ENDPOINT_URL.*|CLI_HISTORY)$/i.test(name))
      delete env[name];
  }
  env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS = 'true';
  env.AWS_EC2_METADATA_DISABLED = 'true';
  if (input.mode === 'keys') {
    env.AWS_ACCESS_KEY_ID = input.key;
    env.AWS_SECRET_ACCESS_KEY = input.secret;
    if (input.token) env.AWS_SESSION_TOKEN = input.token;
  }
  return env;
}

function discard(sender) {
  const previous = pending.get(sender);
  if (!previous) return;
  pending.delete(sender);
  clearTimeout(previous.timer);
  previous.controller.abort();
  delete previous.scan;
}

function consume(sender, {profile, region}) {
  const scan = pending.get(sender)?.scan;
  discard(sender);
  if (scan && scan.profile === profile && scan.region === region && Date.now() < scan.expires) return scan;
}

async function identify(invoke, env, {region, profile, mode}) {
  if (mode === 'sso') await invoke(['sso', 'login', '--profile', profile], env, 180000);
  const args = ['sts', 'get-caller-identity', '--output', 'json', '--region', region];
  if (profile) args.push('--profile', profile);
  const { stdout } = await invoke(args, env, 30000);
  const {Account, Arn} = JSON.parse(stdout);
  const parts = typeof Arn === 'string' && Arn.split(':');
  if (typeof Account !== 'string' || !/^\d{12}$/.test(Account) || parts[4] !== Account || !parts[5])
    return {error: 'AWS returned an unexpected identity. Ask your administrator to check access.'};
  if (parts[5] === 'root') return {error: 'Root access is not supported. Ask for read-only access.'};
  const principal = parts[5].startsWith('assumed-role/') ? parts[5].split('/').slice(0,2).join('/') : parts[5];
  return {account: Account, principal};
}

function accessError(error, mode) {
  if (error.code === 'ENOENT') return 'PowerShell 7 or AWS CLI was not found. Install both, then restart Mapper.';
  if (error.killed || error.code === 'ABORT_ERR') return 'Sign-in stopped or timed out. Try again.';
  if (mode === 'sso') return 'Sign-in failed. Check the saved SSO profile and complete sign-in in your browser.';
  if (mode === 'profile') return 'Could not verify this AWS profile. Check its name and region, or select SSO to sign in.';
  return 'Could not verify access. Check the key pair, session token, expiration, region and connection.';
}

async function check(sender, input, base, run) {
  discard(sender);
  const error = validate(input);
  if (error) return {error};
  const state = {controller: new AbortController()};
  pending.set(sender, state);
  const invoke = (args, env, timeout) => run(args, {env, windowsHide:true, timeout, signal:state.controller.signal});
  const {region, mode} = input;
  const profile = mode === 'keys' ? undefined : input.profile;
  const env = environment(base, input);
  try {
    const result = await identify(invoke, env, {region, profile, mode});
    if (pending.get(sender) !== state) return {error: 'Account check canceled.'};
    if (result.error) return result;
    state.scan = {env, profile, region, expires: Date.now() + 300000};
    state.timer = setTimeout(() => discard(sender), 300000);
    state.timer.unref();
    return result;
  } catch (cause) {
    return {error: accessError(cause, mode)};
  } finally {
    if (!state.scan && pending.get(sender) === state) pending.delete(sender);
  }
}

module.exports = {check, consume, discard, validProfile};
