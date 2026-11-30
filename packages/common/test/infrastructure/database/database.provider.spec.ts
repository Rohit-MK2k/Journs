import { Logger } from '@nestjs/common';
import { databaseProvider, DATABASE_CONNECTION, createDevDatabaseProxy } from '../../../src/infrastructure/database';

jest.mock('postgres', () => {
  return jest.fn(() => ({
    options: { parsers: {}, serializers: {} },
    end: jest.fn(),
  }));
});

jest.mock('drizzle-orm/postgres-js', () => {
  return {
    drizzle: jest.fn((client, options) => ({
      select: jest.fn(),
      insert: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      transaction: jest.fn(),
    })),
  };
});

describe('DatabaseProvider', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('provides DATABASE_CONNECTION token', () => {
    expect(DATABASE_CONNECTION).toBe('DATABASE_CONNECTION');
    expect((databaseProvider as any).provide).toBe(DATABASE_CONNECTION);
  });

  it('throws fatal error in production when DATABASE_URL is missing', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.DATABASE_URL;

    const factory = (databaseProvider as any).useFactory;
    expect(() => factory()).toThrow(/FATAL: DATABASE_URL environment variable is required outside development\/test environments/);
  });

  it('throws fatal error when NODE_ENV is unset and DATABASE_URL is missing (fail-closed default)', () => {
    delete process.env.NODE_ENV;
    delete process.env.DATABASE_URL;

    const factory = (databaseProvider as any).useFactory;
    expect(() => factory()).toThrow(/FATAL: DATABASE_URL environment variable is required outside development\/test environments/);
  });

  it('throws fatal error in non-dev/non-test environments like staging when DATABASE_URL is missing', () => {
    process.env.NODE_ENV = 'staging';
    delete process.env.DATABASE_URL;

    const factory = (databaseProvider as any).useFactory;
    expect(() => factory()).toThrow(/FATAL: DATABASE_URL environment variable is required outside development\/test environments/);
  });

  it('returns proxy client in development when DATABASE_URL is missing and logs warning', () => {
    process.env.NODE_ENV = 'development';
    delete process.env.DATABASE_URL;
    const warnSpy = jest.spyOn(Logger, 'warn').mockImplementation(() => {});

    const factory = (databaseProvider as any).useFactory;
    const client = factory();

    expect(client).toBeDefined();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('DATABASE_URL is not configured'),
      'DatabaseProvider'
    );

    // Verify proxy throws on query invocation
    expect(() => client.select()).toThrow(/Cannot execute database operation "select": DATABASE_URL is not configured/);
    expect(() => client.query.users.findMany()).toThrow(/DATABASE_URL is not configured/);

    warnSpy.mockRestore();
  });

  it('returns proxy client in test environment when DATABASE_URL is missing and logs warning', () => {
    process.env.NODE_ENV = 'test';
    delete process.env.DATABASE_URL;
    const warnSpy = jest.spyOn(Logger, 'warn').mockImplementation(() => {});

    const factory = (databaseProvider as any).useFactory;
    const client = factory();

    expect(client).toBeDefined();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('DATABASE_URL is not configured'),
      'DatabaseProvider'
    );

    warnSpy.mockRestore();
  });

  it('createDevDatabaseProxy returns descriptive error on operation calls', () => {
    const proxy = createDevDatabaseProxy();
    expect(() => (proxy as any).transaction(async () => {})).toThrow(
      /Cannot execute database operation "transaction": DATABASE_URL is not configured/
    );
  });

  it('initializes drizzle client when DATABASE_URL is provided', () => {
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/journ_test';
    const factory = (databaseProvider as any).useFactory;
    const client = factory();

    expect(client).toBeDefined();
    expect(typeof client.select).toBe('function');
  });
});
