import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'http';
import {
  createBetterAuthInstance,
  type BetterAuthLoader,
} from '../../../src/infrastructure/auth/better-auth.provider';

describe('BetterAuthProvider', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  it('should throw fatal error outside development/test when required env vars are missing', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.BETTER_AUTH_SECRET;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.DATABASE_URL;

    expect(() => createBetterAuthInstance({} as any)).toThrow(/FATAL:/);
  });

  it('should return dev/test fallback proxy when env vars are missing in test', async () => {
    process.env.NODE_ENV = 'test';
    delete process.env.BETTER_AUTH_SECRET;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.DATABASE_URL;

    const instance = createBetterAuthInstance({} as any);

    await expect(instance.getSessionFromHeaders({ cookie: 'session=abc' })).resolves.toBeNull();

    const res = {
      statusCode: 200,
      setHeader: jest.fn(),
      end: jest.fn(),
    } as unknown as ServerResponse;

    await instance.handler({} as IncomingMessage, res);
    expect(res.statusCode).toBe(503);
    expect(res.end).toHaveBeenCalledWith(expect.stringContaining('Better Auth is not configured'));
  });

  it('should configure betterAuth with Google OAuth only, disabled email/password, and resolve sessions', async () => {
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = 'postgresql://localhost:5432/journ';
    process.env.BETTER_AUTH_SECRET = 'super-secret-value';
    process.env.BETTER_AUTH_URL = 'http://localhost:3000';
    process.env.GOOGLE_CLIENT_ID = 'google-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'google-client-secret';

    const getSessionMock = jest.fn().mockResolvedValue({
      user: { id: 'user-123', email: 'user@example.com' },
    });
    const nodeHandlerMock = jest.fn();
    const bearerPluginMock = { id: 'bearer' };

    const loader: BetterAuthLoader = {
      betterAuth: jest.fn().mockReturnValue({
        api: { getSession: getSessionMock },
      }),
      drizzleAdapter: jest.fn().mockReturnValue({ id: 'drizzle-adapter' }),
      fromNodeHeaders: jest.fn().mockReturnValue(new Headers({ cookie: 'better-auth.session_token=tok' })),
      toNodeHandler: jest.fn().mockReturnValue(nodeHandlerMock),
      bearer: jest.fn().mockReturnValue(bearerPluginMock),
    };

    const fakeDb = {} as any;
    const instance = createBetterAuthInstance(fakeDb, loader);

    expect(loader.drizzleAdapter).toHaveBeenCalledWith(
      fakeDb,
      expect.objectContaining({ provider: 'pg' }),
    );
    expect(loader.betterAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        basePath: '/api/auth',
        baseURL: 'http://localhost:3000',
        secret: 'super-secret-value',
        emailAndPassword: { enabled: false },
        socialProviders: {
          google: {
            clientId: 'google-client-id',
            clientSecret: 'google-client-secret',
          },
        },
        plugins: [bearerPluginMock],
      }),
    );

    const session = await instance.getSessionFromHeaders({
      cookie: 'better-auth.session_token=tok',
    });
    expect(session).toEqual({
      user: { id: 'user-123', email: 'user@example.com' },
    });
    expect(instance.handler).toBe(nodeHandlerMock);
  });
});
