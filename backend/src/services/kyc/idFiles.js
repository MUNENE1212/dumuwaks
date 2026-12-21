const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { encryptionKeyBuffer } = require('../../utils/encryption');

/**
 * ID photos on our own disk, each encrypted with AES-256-GCM. They never go to
 * the media host and never have a public address. KYC_DIR must be outside the
 * release folder, or a deploy would lose them; without it, uploads are closed.
 */
const SIDES = ['front', 'back', 'selfie'];
const key = crypto.hkdfSync('sha256', encryptionKeyBuffer, 'dumuwaks', 'id-photos-v1', 32);
const NAME = /^[a-f0-9]{32}\.bin$/;

const dir = () => process.env.KYC_DIR || (process.env.NODE_ENV === 'production' ? null : path.join(__dirname, '../../../private/kyc'));
const isOpen = () => Boolean(dir());

function kindOf(buffer) {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

async function save(buffer) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(key), iv);
  const body = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const name = `${crypto.randomBytes(16).toString('hex')}.bin`;
  await fs.mkdir(dir(), { recursive: true, mode: 0o700 });
  await fs.writeFile(path.join(dir(), name), Buffer.concat([iv, cipher.getAuthTag(), body]), { mode: 0o600, flag: 'wx' });
  return name;
}

async function read(name) {
  if (!NAME.test(name || '')) throw new Error('bad file name');
  const raw = await fs.readFile(path.join(dir(), name));
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(key), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
}

/** Already gone counts as removed; any other error is thrown, so it is retried. */
async function remove(name) {
  if (!NAME.test(name || '')) return;
  await fs.rm(path.join(dir(), name), { force: true });
}

module.exports = { SIDES, isOpen, kindOf, save, read, remove };
