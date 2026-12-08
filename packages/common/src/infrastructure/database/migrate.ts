import * as path from 'path';

export interface MigrationClient {
  end(options?: { timeout?: number }): Promise<void> | void;
}

export interface MigrationDependencies {
  createClient: (databaseUrl: string, options: { max: number }) => MigrationClient;
  createDrizzle: (client: MigrationClient) => unknown;
  executeMigrate: (db: unknown, config: { migrationsFolder: string }) => Promise<void>;
}

function loadDefaultDependencies(): MigrationDependencies {
  // Lazy-require ESM/runtime database modules so Jest CommonJS tests run without evaluating ESM drivers
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const postgresModule = require('postgres');
  const postgres = typeof postgresModule === 'function' ? postgresModule : postgresModule.default;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { drizzle } = require('drizzle-orm/postgres-js');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { migrate } = require('drizzle-orm/postgres-js/migrator');

  return {
    createClient: (databaseUrl, options) => postgres(databaseUrl, options),
    createDrizzle: (client) => drizzle(client),
    executeMigrate: (db, config) => migrate(db, config),
  };
}

function loadHostEnvIfPresent(): void {
  if (process.env.NODE_ENV === 'test') return;
  if (!process.env.DATABASE_URL && typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(path.resolve(process.cwd(), '.env'));
    } catch {
      // Silently proceed when .env is absent (e.g., inside containers)
    }
  }
}

/**
 * Applies Drizzle SQL migrations idempotently using a single-connection client
 * and closes the connection cleanly before returning.
 */
export async function runMigrations(options?: {
  databaseUrl?: string;
  migrationsFolder?: string;
  deps?: MigrationDependencies;
}): Promise<void> {
  loadHostEnvIfPresent();

  const databaseUrl = options?.databaseUrl?.trim() || process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is required to run migrations.');
  }

  const migrationsFolder =
    options?.migrationsFolder ||
    process.env.DRIZZLE_MIGRATIONS_DIR ||
    path.resolve(process.cwd(), 'drizzle');

  const deps = options?.deps ?? loadDefaultDependencies();
  const client = deps.createClient(databaseUrl, { max: 1 });

  try {
    const db = deps.createDrizzle(client);
    await deps.executeMigrate(db, { migrationsFolder });
  } finally {
    await client.end({ timeout: 5 });
  }
}

if (require.main === module) {
  runMigrations()
    .then(() => {
      console.log('Drizzle migrations applied successfully.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Drizzle migration failed:', err);
      process.exit(1);
    });
}
