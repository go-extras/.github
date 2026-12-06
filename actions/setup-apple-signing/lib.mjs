import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createPrivateKey, randomBytes, randomUUID, X509Certificate } from 'node:crypto';

const PREFIX = 'go-extras-apple-signing-';
const INPUT_NAMES = [
  'certificate-base64', 'certificate-password', 'api-key',
  'api-key-id', 'api-issuer-id', 'team-id', 'signing-identity',
];

export function readInputs(env = process.env) {
  return Object.fromEntries(INPUT_NAMES.map(name => [name, env[`INPUT_${name.toUpperCase()}`] ?? '']));
}

export function validateInputs(inputs) {
  for (const name of INPUT_NAMES) {
    const value = inputs[name];
    if (typeof value !== 'string' || value.trim() === '' || value.trim().startsWith('REPLACE_ME')) {
      throw new Error(`Apple signing input ${name} is missing or still a REPLACE_ME placeholder. Update the organization Actions settings.`);
    }
    if (!['certificate-base64', 'api-key'].includes(name) && /[\r\n\0]/.test(value)) {
      throw new Error(`Apple signing input ${name} must be a single line.`);
    }
  }
  if (!/^[A-Z0-9]{10}$/.test(inputs['team-id'])) {
    throw new Error('team-id must contain exactly ten uppercase letters or digits.');
  }
  const identity = inputs['signing-identity'];
  if (!identity.startsWith('Developer ID Application: ') || !identity.endsWith(`(${inputs['team-id']})`)) {
    throw new Error('signing-identity must be a Developer ID Application identity for the expected Team ID.');
  }
  if (!/^[A-Z0-9]{10}$/.test(inputs['api-key-id'])) {
    throw new Error('api-key-id must contain exactly ten uppercase letters or digits.');
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inputs['api-issuer-id'])) {
    throw new Error('api-issuer-id must be the App Store Connect team issuer UUID.');
  }
  validateAPIKey(inputs['api-key']);
  const encoded = inputs['certificate-base64'].replace(/\s/g, '');
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded) || encoded === '') {
    throw new Error('certificate-base64 is not valid Base64. Export the certificate and private key together as PKCS#12.');
  }
  return Buffer.from(encoded, 'base64');
}

export function validateAPIKey(value) {
  const pem = value.trim();
  if (!/^-----BEGIN PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END PRIVATE KEY-----$/.test(pem)) {
    throw new Error('api-key must contain the raw unencrypted PKCS#8 PEM (.p8), including its BEGIN and END PRIVATE KEY lines. Do not Base64-encode it.');
  }
  let key;
  try {
    key = createPrivateKey({ key: pem, format: 'pem', type: 'pkcs8' });
  } catch {
    // Crypto parse errors must not echo any supplied private-key material.
    throw new Error('api-key is not a valid unencrypted PKCS#8 private key.');
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('api-key must be an EC P-256 App Store Connect team private key.');
  }
}

export function commandFile(filename, name, value) {
  if (!filename) throw new Error('A required GitHub Actions command file is unavailable.');
  const delimiter = `go_extras_${randomUUID()}`;
  fs.appendFileSync(filename, `${name}<<${delimiter}\n${value}\n${delimiter}\n`, { encoding: 'utf8' });
}

export function mask(value) {
  if (!value) return;
  process.stdout.write(`::add-mask::${value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}\n`);
}

export function quietCommand(executable, args, label, options = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('INPUT_') && !name.startsWith('APPLE_')));
  try {
    return execFileSync(executable, args, {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000,
      maxBuffer: 8 * 1024 * 1024, env, ...options,
    });
  } catch {
    // execFileSync's default error embeds the command, including password arguments.
    throw new Error(`${label} failed. Check the credentials and the runner's Apple service access.`);
  }
}

export function parseSearchList(output) {
  return output.split('\n').map(line => line.trim()).filter(Boolean).map(line => {
    let value;
    try { value = JSON.parse(line); } catch { throw new Error('Unable to parse the original user keychain search list.'); }
    if (typeof value !== 'string' || !path.isAbsolute(value) || /[\r\n\0]/.test(value)) {
      throw new Error('Unexpected path in the original user keychain search list.');
    }
    return value;
  });
}

export function selectIdentity(output, expectedName) {
  const matches = [...output.matchAll(/^\s*\d+\)\s+([A-Fa-f0-9]{40})\s+"([^"\r\n]+)"\s*$/gm)]
    .filter(match => match[2] === expectedName);
  if (matches.length !== 1) {
    throw new Error('The imported keychain must contain exactly one valid signing identity matching signing-identity. Export its certificate and private key together.');
  }
  return matches[0][1].toUpperCase();
}

export function selectCertificate(pem, fingerprint, expectedName, teamId, now = Date.now()) {
  const matches = (pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [])
    .map(value => ({ pem: value, certificate: new X509Certificate(value) }))
    .filter(({ certificate }) => certificate.fingerprint.replaceAll(':', '').toUpperCase() === fingerprint);
  if (matches.length !== 1) throw new Error('Unable to identify the public certificate for the imported private key.');
  const selected = matches[0];
  const fields = selected.certificate.subject.split('\n');
  if (!fields.includes(`CN=${expectedName}`) || !fields.includes(`OU=${teamId}`)) {
    throw new Error('The selected certificate does not match the expected publisher and Team ID.');
  }
  const expiry = Date.parse(selected.certificate.validTo);
  const validFrom = Date.parse(selected.certificate.validFrom);
  if (!Number.isFinite(expiry) || !Number.isFinite(validFrom) || expiry <= now || validFrom > now) {
    throw new Error('The selected Developer ID certificate is expired or is not valid yet.');
  }
  return { ...selected, expiry };
}

function saveState(stateFile, state) {
  fs.writeFileSync(stateFile, `${JSON.stringify(state)}\n`, { mode: 0o600 });
}

function validateStateLocation(stateFile, runnerTemp) {
  const tempRoot = fs.realpathSync(runnerTemp);
  const directory = path.dirname(path.resolve(stateFile));
  if (path.basename(stateFile) !== 'state.json' || path.dirname(directory) !== tempRoot ||
      !path.basename(directory).startsWith(PREFIX)) {
    throw new Error('Refusing to clean up a path outside this action\'s temporary directory.');
  }
  if (!fs.existsSync(directory)) return null;
  if (fs.lstatSync(directory).isSymbolicLink() || fs.lstatSync(stateFile).isSymbolicLink() || fs.realpathSync(directory) !== directory) {
    throw new Error('Refusing to clean up a substituted signing state path.');
  }
  return directory;
}

export function cleanupAppleSigning(stateFile, { runnerTemp = process.env.RUNNER_TEMP, run = quietCommand } = {}) {
  if (!stateFile) return;
  const directory = validateStateLocation(stateFile, runnerTemp);
  if (!directory) return; // Early cleanup already completed.
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  if (state.version !== 1 || state.directory !== directory ||
      state.keychain !== path.join(directory, 'signing.keychain-db') ||
      !Array.isArray(state.originalSearchList) || state.originalSearchList.some(value => typeof value !== 'string' || !path.isAbsolute(value) || /[\r\n\0]/.test(value))) {
    throw new Error('Refusing to use invalid signing cleanup state.');
  }
  const failures = [];
  if (state.searchListChanged) {
    try { run('/usr/bin/security', ['list-keychains', '-d', 'user', '-s', ...state.originalSearchList], 'Restore original keychain search list'); }
    catch (error) { failures.push(error.message); }
  }
  if (state.keychainMayExist) {
    try { run('/usr/bin/security', ['delete-keychain', state.keychain], 'Delete temporary signing keychain'); }
    catch (error) { failures.push(error.message); }
  }
  fs.rmSync(directory, { recursive: true, force: true });
  if (failures.length) throw new Error(failures.join(' '));
}

export function setupAppleSigning(inputs, {
  env = process.env, platform = process.platform, run = quietCommand,
  stateOutput = (name, value) => commandFile(env.GITHUB_STATE, name, value),
  output = (name, value) => commandFile(env.GITHUB_OUTPUT, name, value),
  addMask = mask, warning = message => process.stdout.write(`::warning::${message}\n`),
} = {}) {
  const certificateBytes = validateInputs(inputs);
  if (platform !== 'darwin' || env.RUNNER_ENVIRONMENT !== 'github-hosted') {
    throw new Error('Apple signing requires an ephemeral GitHub-hosted macOS runner.');
  }
  if (['pull_request', 'pull_request_target'].includes(env.GITHUB_EVENT_NAME)) {
    throw new Error('Apple signing credentials must not be used by a pull request workflow.');
  }
  if (!env.RUNNER_TEMP) throw new Error('RUNNER_TEMP is required.');
  for (const name of ['certificate-base64', 'certificate-password', 'api-key']) addMask(inputs[name]);
  const originalSearchList = parseSearchList(run('/usr/bin/security', ['list-keychains', '-d', 'user'], 'Read original keychain search list'));
  const tempRoot = fs.realpathSync(env.RUNNER_TEMP);
  const directory = fs.mkdtempSync(path.join(tempRoot, PREFIX));
  fs.chmodSync(directory, 0o700);
  const stateFile = path.join(directory, 'state.json');
  const keychain = path.join(directory, 'signing.keychain-db');
  const state = { version: 1, directory, keychain, originalSearchList, searchListChanged: false, keychainMayExist: false };
  saveState(stateFile, state);
  try {
    // Persist cleanup information before the first keychain mutation.
    stateOutput('state-path', stateFile);
    output('state-path', stateFile);
    const password = randomBytes(32).toString('hex');
    addMask(password);
    state.keychainMayExist = true;
    saveState(stateFile, state);
    run('/usr/bin/security', ['create-keychain', '-p', password, keychain], 'Create temporary signing keychain');
    run('/usr/bin/security', ['set-keychain-settings', '-lut', '7200', keychain], 'Configure temporary keychain');
    run('/usr/bin/security', ['unlock-keychain', '-p', password, keychain], 'Unlock temporary signing keychain');
    const p12 = path.join(directory, 'certificate.p12');
    fs.writeFileSync(p12, certificateBytes, { mode: 0o600 });
    try {
      run('/usr/bin/security', ['import', p12, '-k', keychain, '-P', inputs['certificate-password'], '-T', '/usr/bin/codesign', '-T', '/usr/bin/security'], 'Import PKCS#12 certificate and private key');
    } finally {
      fs.rmSync(p12, { force: true });
      certificateBytes.fill(0);
    }
    run('/usr/bin/security', ['set-key-partition-list', '-S', 'apple-tool:,apple:', '-s', '-k', password, keychain], 'Authorize Apple signing tools');
    const fingerprint = selectIdentity(run('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning', keychain], 'Find valid signing identity'), inputs['signing-identity']);
    const selected = selectCertificate(run('/usr/bin/security', ['find-certificate', '-a', '-p', keychain], 'Read public signing certificate'), fingerprint, inputs['signing-identity'], inputs['team-id']);
    const certificateFile = path.join(directory, 'certificate.pem');
    fs.writeFileSync(certificateFile, selected.pem, { mode: 0o600 });
    const certificateText = run('/usr/bin/openssl', ['x509', '-in', certificateFile, '-noout', '-text'], 'Check Developer ID certificate type');
    if (!/^\s*1\.2\.840\.113635\.100\.6\.1\.13\s*:/m.test(certificateText)) {
      throw new Error('The selected certificate is not a Developer ID Application certificate.');
    }
    fs.rmSync(certificateFile, { force: true });
    if (selected.expiry - Date.now() < 30 * 24 * 60 * 60 * 1000) warning('The Developer ID certificate expires within 30 days. Rotate the organization certificate secrets.');
    state.searchListChanged = true;
    saveState(stateFile, state);
    run('/usr/bin/security', ['list-keychains', '-d', 'user', '-s', keychain, ...originalSearchList], 'Add temporary keychain to search list');
    const profile = 'go-extras-notary';
    const apiKeyFile = path.join(directory, `AuthKey_${inputs['api-key-id']}.p8`);
    try {
      fs.writeFileSync(apiKeyFile, `${inputs['api-key'].trim()}\n`, { mode: 0o600, flag: 'wx' });
      run('/usr/bin/xcrun', ['notarytool', 'store-credentials', profile, '--key', apiKeyFile, '--key-id', inputs['api-key-id'], '--issuer', inputs['api-issuer-id'], '--keychain', keychain], 'Validate and store App Store Connect team API credentials');
    } finally {
      fs.rmSync(apiKeyFile, { force: true });
    }
    output('keychain-path', keychain);
    output('notary-profile', profile);
    output('signing-identity', fingerprint);
    return { keychain, profile, fingerprint, stateFile };
  } catch (error) {
    try { cleanupAppleSigning(stateFile, { runnerTemp: tempRoot, run }); }
    catch { warning('Signing setup failed and cleanup reported an error. This ephemeral runner must not be reused.'); }
    throw error;
  } finally {
    certificateBytes.fill(0);
  }
}
