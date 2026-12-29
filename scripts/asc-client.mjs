#!/usr/bin/env node
// App Store Connect API helper used by device registration and ad hoc profiles.
import { readFileSync } from 'node:fs';
import { createSign } from 'node:crypto';

const b64url = (buf) =>
  Buffer.from(buf).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

export function makeAscJwt({ keyId, issuerId, privateKey }) {
  const header = { alg: 'ES256', kid: keyId, typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const payload = { iss: issuerId, iat: now, exp: now + 600, aud: 'appstoreconnect-v1' };
  const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const signer = createSign('SHA256');
  signer.update(signingInput);
  signer.end();
  const sig = signer.sign({ key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${signingInput}.${b64url(sig)}`;
}

export function loadAscAuth(env = process.env) {
  const keyId = env.ASC_KEY_ID;
  const issuerId = env.ASC_ISSUER_ID;
  const keyPath = env.ASC_KEY_P8;
  if (!keyId || !issuerId || !keyPath) {
    throw new Error('Set ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8');
  }
  return { keyId, issuerId, privateKey: readFileSync(keyPath.replace(/^~/, env.HOME || ''), 'utf8') };
}

export async function ascRequest(method, path, { body, auth = loadAscAuth(), fetchImpl = fetch } = {}) {
  const base = process.env.ASC_BASE || 'https://api.appstoreconnect.apple.com';
  const res = await fetchImpl(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${makeAscJwt(auth)}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  if (!res.ok) {
    const detail = json?.errors ? JSON.stringify(json.errors) : text;
    const error = new Error(`ASC ${method} ${path} → HTTP ${res.status}: ${detail}`);
    error.status = res.status;
    error.body = json;
    throw error;
  }
  return json;
}

export async function ascListAll(path, options) {
  const items = [];
  let next = path;
  while (next) {
    const page = await ascRequest('GET', next, options);
    items.push(...(page.data || []));
    const href = page.links?.next;
    next = href ? href.replace(/^https:\/\/api\.appstoreconnect\.apple\.com/, '') : null;
  }
  return items;
}
