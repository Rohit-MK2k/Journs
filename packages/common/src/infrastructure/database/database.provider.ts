import { Logger, Provider } from '@nestjs/common';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from './schema';

export const DATABASE_CONNECTION = 'DATABASE_CONNECTION';
export type DrizzleDatabase = PostgresJsDatabase<typeof schema>;

const NEST_LIFECYCLE_HOOKS = new Set([
  'onModuleInit',
  'onModuleDestroy',
  'beforeApplicationShutdown',
  'onApplicationShutdown',
]);

/**
 * Creates a proxy client for development environments where DATABASE_URL is not set.
 * Allows NestJS application bootstrap without crashing, but throws an explicit
 * configuration error immediately when any database operation is attempted.
 */
export function createDevDatabaseProxy(): DrizzleDatabase {
  const createThrowingProxy = (path = ''): any => {
    return new Proxy(() => {}, {
      get(_target, prop) {
        if (prop === 'then' || NEST_LIFECYCLE_HOOKS.has(String(prop))) return undefined;
        if (prop === Symbol.toPrimitive || prop === 'toString' || prop === 'valueOf') {
          return () => `[DevDatabaseProxy: ${path || 'root'}]`;
        }
        const newPath = path ? `${path}.${String(prop)}` : String(prop);
        return createThrowingProxy(newPath);
      },
      apply(_target, _thisArg, _argArray) {
        throw new Error(
          `Cannot execute database operation "${path}": DATABASE_URL is not configured in this environment.`
        );
      },
    });
  };

  return createThrowingProxy() as DrizzleDatabase;
}

export const databaseProvider: Provider = {
  provide: DATABASE_CONNECTION,
  useFactory: (): DrizzleDatabase => {
    const databaseUrl = process.env.DATABASE_URL;
    const isDevOrTest =
      process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';

    if (!databaseUrl) {
      if (!isDevOrTest) {
        throw new Error(
          'FATAL: DATABASE_URL environment variable is required outside development/test environments. Deployment aborted.'
        );
      }
      Logger.warn(
        'DATABASE_URL is not configured. Database operations will fail at runtime.',
        'DatabaseProvider'
      );
      return createDevDatabaseProxy();
    }

    // Lazy-require database driver and ORM to prevent ESM loading issues in non-database environments and tests
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const postgresModule = require('postgres');
    const postgres = typeof postgresModule === 'function' ? postgresModule : postgresModule.default;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { drizzle } = require('drizzle-orm/postgres-js');

    const client = postgres(databaseUrl, {
      connect_timeout: 5,
      max: 10,
    });
    return drizzle(client, { schema });
  },
};

