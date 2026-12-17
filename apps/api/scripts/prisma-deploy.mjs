import { execSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const rawUrl = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL || '';
const directUrl = rawUrl.includes('-pooler.') ? rawUrl.replace('-pooler.', '.') : rawUrl;

execSync('npx prisma migrate deploy --schema=prisma/schema.prisma', {
  stdio: 'inherit',
  env: {
    ...process.env,
    ...(directUrl ? { DATABASE_URL: directUrl } : {}),
  },
});
