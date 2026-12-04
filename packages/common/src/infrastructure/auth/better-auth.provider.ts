import { Logger, Provider } from '@nestjs/common';
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'http';
import { DATABASE_CONNECTION, type DrizzleDatabase } from '../database/database.provider';
import * as schema from '../database/schema';

export const BETTER_AUTH = 'BETTER_AUTH';

export interface AuthSession {
  user: {
    id: string;
    email?: string | null;
    name?: string | null;
    image?: string | null;
  };
}

export interface BetterAuthInstance {
  getSessionFromHeaders(headers: IncomingHttpHeaders): Promise<AuthSession | null>;
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void;
}

export interface BetterAuthLoader {
  betterAuth: (options: Record<string, any>) => any;
  drizzleAdapter: (db: DrizzleDatabase, config: Record<string, any>) => any;
  fromNodeHeaders: (headers: IncomingHttpHeaders) => Headers;
  toNodeHandler: (auth: any) => (req: IncomingMessage, res: ServerResponse) => Promise<void> | void;
  bearer: () => any;
}

function defaultBetterAuthLoader(): BetterAuthLoader {
  // Lazy-require ESM better-auth modules so Jest CommonJS test suites do not evaluate them unless configured
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { betterAuth } = require('better-auth');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { drizzleAdapter } = require('better-auth/adapters/drizzle');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { fromNodeHeaders, toNodeHandler } = require('better-auth/node');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { bearer } = require('better-auth/plugins');

  return { betterAuth, drizzleAdapter, fromNodeHeaders, toNodeHandler, bearer };
}

/**
 * Fallback Better Auth instance used only in development/test when required
 * environment variables are absent, keeping module compilation functional while
 * rejecting unconfigured runtime auth requests clearly.
 */
export function createDevBetterAuthProxy(missingVars: string[]): BetterAuthInstance {
  const reason = `Better Auth is not configured (missing: ${missingVars.join(', ')}).`;
  return {
    async getSessionFromHeaders(): Promise<AuthSession | null> {
      return null;
    },
    handler(_req: IncomingMessage, res: ServerResponse): void {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: reason }));
    },
  };
}

/**
 * Builds the Better Auth runtime instance using Drizzle ORM and Google OAuth.
 * Enforces a fail-closed policy outside development/test environments.
 */
export function createBetterAuthInstance(
  db: DrizzleDatabase,
  loader?: BetterAuthLoader,
): BetterAuthInstance {
  const isDevOrTest =
    process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';

  const missingVars: string[] = [];
  if (!process.env.DATABASE_URL) missingVars.push('DATABASE_URL');
  if (!process.env.BETTER_AUTH_SECRET) missingVars.push('BETTER_AUTH_SECRET');
  if (!process.env.GOOGLE_CLIENT_ID) missingVars.push('GOOGLE_CLIENT_ID');
  if (!process.env.GOOGLE_CLIENT_SECRET) missingVars.push('GOOGLE_CLIENT_SECRET');

  if (missingVars.length > 0) {
    if (!isDevOrTest) {
      throw new Error(
        `FATAL: Missing required Better Auth environment variables outside development/test: ${missingVars.join(', ')}. Deployment aborted.`,
      );
    }
    Logger.warn(
      `Better Auth missing configuration (${missingVars.join(', ')}). Auth endpoints will return 503 until configured.`,
      'BetterAuthProvider',
    );
    return createDevBetterAuthProxy(missingVars);
  }

  const resolvedLoader = loader ?? defaultBetterAuthLoader();
  const baseURL = process.env.BETTER_AUTH_URL || 'http://localhost:3000';
  const trustedOrigins = process.env.BETTER_AUTH_TRUSTED_ORIGINS
    ? process.env.BETTER_AUTH_TRUSTED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
    : [baseURL];

  const auth = resolvedLoader.betterAuth({
    database: resolvedLoader.drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        ...schema,
        user: schema.users,
        session: schema.sessions,
        account: schema.accounts,
        verification: schema.verifications,
      },
    }),
    basePath: '/api/auth',
    baseURL,
    secret: process.env.BETTER_AUTH_SECRET,
    trustedOrigins,
    emailAndPassword: {
      enabled: false,
    },
    socialProviders: {
      google: {
        clientId: process.env.GOOGLE_CLIENT_ID!,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      },
    },
    plugins: [resolvedLoader.bearer()],
  });

  const nodeHandler = resolvedLoader.toNodeHandler(auth);

  return {
    async getSessionFromHeaders(headers: IncomingHttpHeaders): Promise<AuthSession | null> {
      const result = await auth.api.getSession({
        headers: resolvedLoader.fromNodeHeaders(headers),
      });
      if (!result || !result.user?.id) {
        return null;
      }
      return result as AuthSession;
    },
    handler: nodeHandler,
  };
}

export const betterAuthProvider: Provider = {
  provide: BETTER_AUTH,
  useFactory: (db: DrizzleDatabase): BetterAuthInstance => createBetterAuthInstance(db),
  inject: [DATABASE_CONNECTION],
};
