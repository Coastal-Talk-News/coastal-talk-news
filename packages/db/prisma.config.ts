import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'prisma/config';

const apiEnvFile = path.join(
  import.meta.dirname,
  '..',
  '..',
  'apps',
  'api',
  '.env',
);
if (existsSync(apiEnvFile)) {
  process.loadEnvFile(apiEnvFile);
}

export default defineConfig({
  schema: path.join('prisma', 'schema.prisma'),
  migrations: {
    path: path.join('prisma', 'migrations'),
    // Via pnpm exec because Prisma spawns this without node_modules/.bin on PATH.
    seed: 'pnpm exec tsx prisma/seed.ts',
  },
});
