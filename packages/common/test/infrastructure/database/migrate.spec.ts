import * as path from 'path';
import { runMigrations, MigrationDependencies } from '../../../src/infrastructure/database/migrate';

describe('runMigrations', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv };
    delete process.env.DATABASE_URL;
    delete process.env.DRIZZLE_MIGRATIONS_DIR;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('throws an explicit error when DATABASE_URL is missing', async () => {
    await expect(runMigrations()).rejects.toThrow(
      /DATABASE_URL environment variable is required to run migrations/,
    );
  });

  it('runs Drizzle migrations with max: 1 client and closes connection on success', async () => {
    const endMock = jest.fn().mockResolvedValue(undefined);
    const clientMock = { end: endMock };
    const dbMock = { mocked: true };
    const deps: MigrationDependencies = {
      createClient: jest.fn().mockReturnValue(clientMock),
      createDrizzle: jest.fn().mockReturnValue(dbMock),
      executeMigrate: jest.fn().mockResolvedValue(undefined),
    };

    await runMigrations({
      databaseUrl: 'postgresql://postgres:postgres@localhost:5432/journ',
      migrationsFolder: '/app/drizzle',
      deps,
    });

    expect(deps.createClient).toHaveBeenCalledWith(
      'postgresql://postgres:postgres@localhost:5432/journ',
      { max: 1 },
    );
    expect(deps.createDrizzle).toHaveBeenCalledWith(clientMock);
    expect(deps.executeMigrate).toHaveBeenCalledWith(dbMock, { migrationsFolder: '/app/drizzle' });
    expect(endMock).toHaveBeenCalledWith({ timeout: 5 });
  });

  it('closes database client even when migration fails', async () => {
    const endMock = jest.fn().mockResolvedValue(undefined);
    const deps: MigrationDependencies = {
      createClient: jest.fn().mockReturnValue({ end: endMock }),
      createDrizzle: jest.fn().mockReturnValue({}),
      executeMigrate: jest.fn().mockRejectedValue(new Error('SQL syntax error')),
    };

    process.env.DATABASE_URL = 'postgresql://postgres:postgres@postgres:5432/journ';

    await expect(runMigrations({ deps })).rejects.toThrow('SQL syntax error');
    expect(deps.executeMigrate).toHaveBeenCalledWith(
      {},
      { migrationsFolder: path.resolve(process.cwd(), 'drizzle') },
    );
    expect(endMock).toHaveBeenCalledWith({ timeout: 5 });
  });
});
