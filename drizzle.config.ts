import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './packages/common/src/infrastructure/database/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL || '',
  },
});
