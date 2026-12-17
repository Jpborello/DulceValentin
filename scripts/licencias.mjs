import { generateKeyPairSync, createPrivateKey } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { issue, requestCode } from '../src/lib/branchLicense.mjs';

const folder = join(homedir(), '.dulce-proveedor');
const file = join(folder, 'firma.pem');
const [action, code, confirmation] = process.argv.slice(2);
const passphrase = process.env.DV_FIRMA_PASSWORD;
const project = 'revrbrrzlnweuxwhpgei';
if (action === 'iniciar') {
  if (!passphrase || passphrase.length < 16) throw Error('Definí DV_FIRMA_PASSWORD de 16 caracteres o más en tu sesión local.');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase }), {flag:'wx', mode:0o600});
  console.log('DV_LICENSE_PUBLIC_KEY=' + publicKey.export({type:'spki',format:'der'}).toString('base64'));
} else if (action === 'revisar' || action === 'firmar') {
  const [, tenant, id, name, address, capacity] = JSON.parse(Buffer.from(code, 'base64url').toString());
  if (tenant !== project || !Number.isInteger(capacity) || capacity < 1 || capacity > 12 ||
      requestCode(project, { id, name, address, capacity }) !== code) throw Error('Solicitud incorrecta');
  console.log(JSON.stringify({id, name, address, capacity, cajas:1}, null, 2));
  if (action === 'firmar') {
    if (!passphrase || confirmation !== id) throw Error('Revisá los datos y confirmá con el ID de solicitud.');
    console.log(issue(code, createPrivateKey({key:readFileSync(file),passphrase})));
  }
} else {
  console.log('node scripts/licencias.mjs iniciar | revisar CODIGO | firmar CODIGO ID');
}
