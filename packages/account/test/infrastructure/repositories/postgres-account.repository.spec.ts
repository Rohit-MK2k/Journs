import { PostgresAccountRepository } from '../../../src/infrastructure/repositories/postgres-account.repository';

describe('PostgresAccountRepository', () => {
  let repository: PostgresAccountRepository;
  let mockDb: any;

  beforeEach(() => {
    mockDb = {
      delete: jest.fn().mockReturnValue({
        where: jest.fn().mockResolvedValue(undefined),
      }),
    };

    repository = new PostgresAccountRepository(mockDb);
  });

  it('deletes user record triggering database-level cascade', async () => {
    await repository.deleteUserDocument('user-1');

    expect(mockDb.delete).toHaveBeenCalledTimes(1);
  });
});
