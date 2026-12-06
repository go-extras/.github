import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, X509Certificate } from 'node:crypto';
import { test } from 'node:test';
import {
  cleanupAppleSigning, parseSearchList, quietCommand, selectCertificate,
  selectIdentity, setupAppleSigning, validateAPIKey, validateInputs,
} from '../actions/setup-apple-signing/lib.mjs';

const identity = 'Developer ID Application: Test Publisher (TESTTEAM01)';
const pem = fs.readFileSync(new URL('./fixtures/developer-id.pem', import.meta.url), 'utf8');
const certificate = new X509Certificate(pem);
const fingerprint = certificate.fingerprint.replaceAll(':', '').toUpperCase();
// Test-only private material is generated in memory; no Apple credentials are used.
const apiPrivateKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
const apiKey = apiPrivateKey.export({ type: 'pkcs8', format: 'pem' });
const goodInputs = {
  'certificate-base64': Buffer.from('mock PKCS#12 bytes').toString('base64'),
  'certificate-password': 'private-p12-password',
  'api-key': apiKey,
  'api-key-id': 'TESTKEY001',
  'api-issuer-id': '12345678-1234-4321-8123-123456789abc',
  'team-id': 'TESTTEAM01',
  'signing-identity': identity,
};

function harness(t, failAt) {
  const runnerTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-signing-tests-'));
  t.after(() => fs.rmSync(runnerTemp, { recursive: true, force: true }));
  const calls = [];
  const outputs = {};
  const saved = {};
  const warnings = [];
  const originals = ['/Users/runner/Library/Keychains/login.keychain-db', '/tmp/keychain with spaces.keychain-db'];
  const run = (binary, args) => {
    calls.push({ binary, args });
    if (args[1] === 'store-credentials') {
      const keyFile = args[args.indexOf('--key') + 1];
      assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600);
      assert.equal(fs.statSync(path.dirname(keyFile)).mode & 0o777, 0o700);
      assert.ok(fs.lstatSync(keyFile).isFile());
      assert.equal(fs.readFileSync(keyFile, 'utf8'), apiKey);
      assert.ok(!args.some(value => value.includes('BEGIN PRIVATE KEY')));
    }
    if (args[0] === failAt || args[1] === failAt) throw new Error('Simulated tool failure.');
    if (binary === '/usr/bin/openssl') return execFileSync(binary, args, { encoding: 'utf8' });
    if (args[0] === 'list-keychains' && !args.includes('-s')) return originals.map(value => `    ${JSON.stringify(value)}`).join('\n');
    if (args[0] === 'create-keychain') {
      fs.writeFileSync(args.at(-1), 'mock keychain');
    } else if (args[0] === 'import') {
      assert.equal(fs.statSync(args[1]).mode & 0o777, 0o600);
      assert.equal(fs.statSync(path.dirname(args[1])).mode & 0o777, 0o700);
      assert.equal(fs.readFileSync(args[1], 'utf8'), 'mock PKCS#12 bytes');
    } else if (args[0] === 'find-identity') {
      return `  1) ${fingerprint} "${identity}"\n     1 valid identities found\n`;
    } else if (args[0] === 'find-certificate') {
      return pem;
    }
    return '';
  };
  const options = {
    env: { RUNNER_TEMP: runnerTemp, RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_EVENT_NAME: 'workflow_dispatch' },
    platform: 'darwin', run,
    stateOutput: (name, value) => { saved[name] = value; },
    output: (name, value) => { outputs[name] = value; },
    addMask: () => {}, warning: message => warnings.push(message),
  };
  return { runnerTemp, calls, outputs, saved, warnings, originals, run, options };
}

test('all missing and placeholder inputs fail before any keychain command', t => {
  const h = harness(t);
  for (const name of Object.keys(goodInputs)) {
    for (const value of ['', `REPLACE_ME_${name}`, '  REPLACE_ME  ']) {
      assert.throws(() => setupAppleSigning({ ...goodInputs, [name]: value }, h.options), /missing or still/);
    }
  }
  assert.equal(h.calls.length, 0);
  assert.deepEqual(fs.readdirSync(h.runnerTemp), []);
});

test('rejects malformed certificate encoding, publisher mismatch, and multiline inputs', () => {
  assert.throws(() => validateInputs({ ...goodInputs, 'certificate-base64': 'not_base64' }), /Base64/);
  assert.throws(() => validateInputs({ ...goodInputs, 'team-id': 'SHORT' }), /ten uppercase/);
  assert.throws(() => validateInputs({ ...goodInputs, 'team-id': 'DIFFTEAM01' }), /expected Team ID/);
  assert.throws(() => validateInputs({ ...goodInputs, 'signing-identity': 'Apple Development: Test Publisher (TESTTEAM01)' }), /Developer ID Application/);
  assert.throws(() => validateInputs({ ...goodInputs, 'api-key-id': 'test\nkey' }), /single line/);
  assert.throws(() => validateInputs({ ...goodInputs, 'api-key-id': '../test' }), /api-key-id must/);
  assert.throws(() => validateInputs({ ...goodInputs, 'api-issuer-id': 'not-an-issuer-uuid' }), /issuer UUID/);
});

test('API key validation accepts raw P-256 PKCS#8 PEM and rejects other formats or algorithms', () => {
  assert.doesNotThrow(() => validateAPIKey(apiKey));
  assert.doesNotThrow(() => validateAPIKey(apiKey.replaceAll('\n', '\r\n')));
  assert.throws(() => validateAPIKey(Buffer.from(apiKey).toString('base64')), /raw unencrypted PKCS#8/);
  assert.throws(() => validateAPIKey(apiPrivateKey.export({ type: 'sec1', format: 'pem' })), /raw unencrypted PKCS#8/);
  assert.throws(() => validateAPIKey(apiPrivateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'test-only' })), /raw unencrypted PKCS#8/);
  assert.throws(() => validateAPIKey('-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----'), /not a valid/);
  for (const options of [{ algorithm: 'ec', namedCurve: 'secp384r1' }, { algorithm: 'rsa', modulusLength: 2048 }]) {
    const { algorithm, ...settings } = options;
    const wrongKey = generateKeyPairSync(algorithm, settings).privateKey.export({ type: 'pkcs8', format: 'pem' });
    assert.throws(() => validateAPIKey(wrongKey), /EC P-256/);
  }
});

test('invalid API keys fail before creating a keychain or a temporary file', t => {
  const h = harness(t);
  assert.throws(() => setupAppleSigning({ ...goodInputs, 'api-key': '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----' }, h.options), /not a valid/);
  assert.equal(h.calls.length, 0);
  assert.deepEqual(fs.readdirSync(h.runnerTemp), []);
});

test('rejects pull request events and persistent runners before reading keychains', t => {
  const h = harness(t);
  for (const event of ['pull_request', 'pull_request_target']) {
    assert.throws(() => setupAppleSigning(goodInputs, { ...h.options, env: { ...h.options.env, GITHUB_EVENT_NAME: event } }), /pull request/);
  }
  assert.throws(() => setupAppleSigning(goodInputs, { ...h.options, env: { ...h.options.env, RUNNER_ENVIRONMENT: 'self-hosted' } }), /ephemeral/);
  assert.equal(h.calls.length, 0);
});

test('success selects a unique certificate and removes PKCS#12 and API key files', t => {
  const h = harness(t);
  const result = setupAppleSigning(goodInputs, h.options);
  assert.equal(h.outputs['signing-identity'], fingerprint);
  assert.equal(h.outputs['notary-profile'], 'go-extras-notary');
  assert.equal(h.outputs['keychain-path'], result.keychain);
  assert.equal(h.saved['state-path'], result.stateFile);
  assert.equal(fs.statSync(result.stateFile).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(result.stateFile)).sort(), ['signing.keychain-db', 'state.json']);
  const store = h.calls.find(call => call.args[1] === 'store-credentials');
  const keyFile = path.join(path.dirname(result.stateFile), 'AuthKey_TESTKEY001.p8');
  assert.deepEqual(store.args, ['notarytool', 'store-credentials', 'go-extras-notary', '--key', keyFile, '--key-id', 'TESTKEY001', '--issuer', goodInputs['api-issuer-id'], '--keychain', result.keychain]);
  assert.equal(fs.existsSync(keyFile), false);
  cleanupAppleSigning(result.stateFile, { runnerTemp: h.runnerTemp, run: h.run });
  assert.deepEqual(h.calls.at(-2).args, ['list-keychains', '-d', 'user', '-s', ...h.originals]);
  assert.equal(h.calls.at(-1).args[0], 'delete-keychain');
  assert.deepEqual(fs.readdirSync(h.runnerTemp), []);
  assert.doesNotThrow(() => cleanupAppleSigning(result.stateFile, { runnerTemp: h.runnerTemp, run: h.run }));
});

test('failed import removes temporary private material', t => {
  const h = harness(t, 'import');
  assert.throws(() => setupAppleSigning(goodInputs, h.options), /Simulated tool failure/);
  assert.deepEqual(fs.readdirSync(h.runnerTemp), []);
  assert.equal(h.calls.at(-1).args[0], 'delete-keychain');
  assert.ok(h.saved['state-path']);
});

test('failed API authentication removes the .p8 and restores the original keychain search list', t => {
  const h = harness(t, 'store-credentials');
  assert.throws(() => setupAppleSigning(goodInputs, h.options), /Simulated tool failure/);
  const store = h.calls.find(call => call.args[1] === 'store-credentials');
  assert.equal(fs.existsSync(store.args[store.args.indexOf('--key') + 1]), false);
  assert.deepEqual(h.calls.at(-2).args, ['list-keychains', '-d', 'user', '-s', ...h.originals]);
  assert.deepEqual(fs.readdirSync(h.runnerTemp), []);
});

test('API key file creation refuses to overwrite a substituted existing path', t => {
  const h = harness(t);
  const sentinel = path.join(h.runnerTemp, 'existing-private-file');
  fs.writeFileSync(sentinel, 'keep unchanged');
  const run = (binary, args) => {
    if (args[0] === 'list-keychains' && args[3] === '-s' && args[4].includes('go-extras-apple-signing-')) {
      fs.symlinkSync(sentinel, path.join(path.dirname(args[4]), 'AuthKey_TESTKEY001.p8'));
    }
    return h.run(binary, args);
  };
  assert.throws(() => setupAppleSigning(goodInputs, { ...h.options, run }), error => error.code === 'EEXIST');
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep unchanged');
  assert.deepEqual(fs.readdirSync(h.runnerTemp), ['existing-private-file']);
  assert.ok(!h.calls.some(call => call.args[1] === 'store-credentials'));
});

test('cleanup deletes files even if restoring the search list fails', t => {
  const h = harness(t);
  const result = setupAppleSigning(goodInputs, h.options);
  const run = (binary, args) => {
    if (args[0] === 'list-keychains') throw new Error('Restore failed.');
    return h.run(binary, args);
  };
  assert.throws(() => cleanupAppleSigning(result.stateFile, { runnerTemp: h.runnerTemp, run }), /Restore failed/);
  assert.deepEqual(fs.readdirSync(h.runnerTemp), []);
});

test('cleanup rejects outside paths and substituted state', t => {
  const h = harness(t);
  assert.throws(() => cleanupAppleSigning(path.join(h.runnerTemp, 'state.json'), { runnerTemp: h.runnerTemp, run: h.run }), /outside/);
  const result = setupAppleSigning(goodInputs, h.options);
  const state = JSON.parse(fs.readFileSync(result.stateFile, 'utf8'));
  state.keychain = '/Users/runner/Library/Keychains/login.keychain-db';
  fs.writeFileSync(result.stateFile, JSON.stringify(state));
  assert.throws(() => cleanupAppleSigning(result.stateFile, { runnerTemp: h.runnerTemp, run: h.run }), /invalid/);
  assert.ok(fs.existsSync(path.dirname(result.stateFile)));
});

test('identity lookup rejects absent, duplicate, and invalid identities', () => {
  assert.throws(() => selectIdentity('0 valid identities found', identity), /exactly one/);
  const line = `  1) ${fingerprint} "${identity}"\n`;
  assert.throws(() => selectIdentity(line + line, identity), /exactly one/);
  assert.throws(() => selectIdentity(`${line.trimEnd()} (CSSMERR_TP_CERT_EXPIRED)`, identity), /exactly one/);
});

test('certificate checks reject wrong team and expired credentials', () => {
  assert.throws(() => selectCertificate(pem, fingerprint, identity, 'OTHERTEAM01'), /publisher and Team ID/);
  assert.throws(() => selectCertificate(pem, fingerprint, identity, 'TESTTEAM01', Date.parse(certificate.validTo) + 1), /expired/);
});

test('keychain list parser supports spaces and rejects arbitrary command text', () => {
  assert.deepEqual(parseSearchList('  "/tmp/keychain with spaces"\n'), ['/tmp/keychain with spaces']);
  assert.throws(() => parseSearchList('unquoted junk'), /parse/);
  assert.throws(() => parseSearchList('"-s"'), /Unexpected/);
});

test('subprocess errors never expose credential-bearing command arguments', () => {
  assert.throws(() => quietCommand('/usr/bin/false', ['secret-password-for-test'], 'Import certificate'), error => {
    assert.equal(error.message, "Import certificate failed. Check the credentials and the runner's Apple service access.");
    assert.ok(!error.message.includes('secret-password-for-test'));
    return true;
  });
  assert.throws(() => quietCommand('/usr/bin/false', [apiKey], 'Validate API key'), error => {
    assert.equal(error.message, "Validate API key failed. Check the credentials and the runner's Apple service access.");
    assert.ok(!error.message.includes('PRIVATE KEY'));
    return true;
  });
});
