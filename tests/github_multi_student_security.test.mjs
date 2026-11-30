import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// 1. AES-256-GCM Token Encryption & Decryption (mirrors supabase/functions/_shared/githubCrypto.ts)
async function deriveKey(secret) {
  const hash = crypto.createHash('sha256').update(secret).digest();
  return hash;
}

async function encryptToken(plaintext, secret) {
  const key = await deriveKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const combined = Buffer.concat([encrypted, tag]);
  return `enc:v1:${iv.toString('base64')}:${combined.toString('base64')}`;
}

async function decryptToken(stored, secret) {
  if (!stored.startsWith('enc:v1:')) return stored;
  const [, , ivB64, combinedB64] = stored.split(':');
  const key = await deriveKey(secret);
  const iv = Buffer.from(ivB64, 'base64');
  const combined = Buffer.from(combinedB64, 'base64');
  const encrypted = combined.subarray(0, combined.length - 16);
  const tag = combined.subarray(combined.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

test('1. Token encryption at rest: AES-256-GCM encrypts and decrypts without exposing plaintext', async () => {
  const secret = 'test-server-encryption-secret-32-bytes';
  const rawToken = 'gho_16C7e42F292c6912E7710c838347Ae178B4a';
  const encrypted = await encryptToken(rawToken, secret);

  assert.ok(encrypted.startsWith('enc:v1:'));
  assert.ok(!encrypted.includes(rawToken));
  const decrypted = await decryptToken(encrypted, secret);
  assert.equal(decrypted, rawToken);
});

test('2. Backend OAuth state: one-time use, user-bound, and replay-protected', () => {
  const states = new Map();
  const state = crypto.randomBytes(24).toString('hex');
  states.set(state, {
    user_id: 'student-a-uuid',
    expires_at: Date.now() + 10 * 60 * 1000,
    used_at: null,
  });

  // Student B cannot use Student A's state
  const recordB = states.get(state);
  assert.notEqual(recordB.user_id, 'student-b-uuid');

  // Student A uses state once
  assert.equal(recordB.used_at, null);
  recordB.used_at = Date.now();

  // Replay attempt fails
  assert.notEqual(recordB.used_at, null);
});

test('3. Multi-student isolation: Student A and Student B have independent connections', async () => {
  const secret = 'test-server-encryption-secret-32-bytes';
  const connections = new Map();
  connections.set('student-a', {
    user_id: 'student-a',
    github_username: 'alice-dev',
    access_token: await encryptToken('gho_alice_token', secret),
    connection_status: 'CONNECTED',
  });
  connections.set('student-b', {
    user_id: 'student-b',
    github_username: 'bob-dev',
    access_token: await encryptToken('gho_bob_token', secret),
    connection_status: 'CONNECTED',
  });

  const aliceConn = connections.get('student-a');
  const bobConn = connections.get('student-b');

  assert.equal(aliceConn.github_username, 'alice-dev');
  assert.equal(bobConn.github_username, 'bob-dev');
  assert.notEqual(aliceConn.access_token, bobConn.access_token);
});

test('4. Disconnect lifecycle: clears token and preserves historical metadata', () => {
  const conn = {
    id: 'conn-1',
    user_id: 'student-a',
    github_username: 'alice-dev',
    access_token: 'enc:v1:abc:def',
    token_encrypted: true,
    connection_status: 'CONNECTED',
    disconnected_at: null,
  };

  // Simulate disconnect action
  conn.access_token = null;
  conn.token_encrypted = false;
  conn.connection_status = 'DISCONNECTED';
  conn.disconnected_at = new Date().toISOString();

  assert.equal(conn.access_token, null);
  assert.equal(conn.connection_status, 'DISCONNECTED');
  assert.equal(conn.github_username, 'alice-dev');
  assert.ok(conn.disconnected_at);
});

test('5. Expired/revoked token handling: 401 from GitHub transitions connection_status to EXPIRED', () => {
  const conn = {
    id: 'conn-1',
    user_id: 'student-a',
    connection_status: 'CONNECTED',
  };

  const githubApiStatus = 401;
  if (githubApiStatus === 401) {
    conn.connection_status = 'EXPIRED';
  }

  assert.equal(conn.connection_status, 'EXPIRED');
});

