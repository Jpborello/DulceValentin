import { createHash, createPublicKey, sign, verify } from 'node:crypto';

export function requestCode(project, row) {
  const { id, name, address, capacity } = row;
  return Buffer.from(JSON.stringify(['DV1', project, id, name, address, capacity])).toString('base64url');
}

export function issue(code, privateKey, now = Date.now()) {
  if (privateKey.asymmetricKeyType !== 'ed25519') throw Error('Clave incorrecta');
  const expiry = Math.floor(now / 1000) + 72 * 3600;
  const signature = sign(null, Buffer.from(code + '.' + expiry), privateKey);
  return ['DV1', expiry, signature.toString('base64url')].join('.');
}

export function verifyActivation(code, token, publicKey, now = Date.now()) {
  if (!publicKey || !/^DV1\.[0-9]{10}\.[A-Za-z0-9_-]{86}$/.test(token)) return null;
  const [, expires, signature] = token.split('.');
  const expiry = Number(expires);
  if (expiry <= now / 1000 || expiry > now / 1000 + 72 * 3600 + 120) return null;
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), type: 'spki', format: 'der' });
    if (key.asymmetricKeyType !== 'ed25519' ||
        !verify(null, Buffer.from(code + '.' + expires), key, Buffer.from(signature, 'base64url'))) return null;
    return { expiry, hash: createHash('sha256').update(token).digest('hex') };
  } catch { return null; }
}
