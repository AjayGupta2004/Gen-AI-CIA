import { randomBytes } from 'node:crypto';

const b64 = (n) => randomBytes(n).toString('base64');
const hex = (n) => randomBytes(n).toString('hex');

console.log('# Paste these into .env.local and the Vercel project environment variables.');
console.log('# Generate fresh values per environment. Never commit them.\n');
console.log(`API_KEY_PEPPER=${hex(32)}`);
console.log(`TOKEN_ENCRYPTION_KEY=${b64(32)}`);
console.log(`CRON_SECRET=${hex(24)}`);
