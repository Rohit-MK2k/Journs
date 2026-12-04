import { BetterAuthAccountProvider } from '@journ/account/infrastructure/providers/better-auth-account.provider';
import { sessions, accounts } from '@journ/common';

describe('BetterAuthAccountProvider', () => {
  let provider: BetterAuthAccountProvider;
  let whereMock: jest.Mock;
  let deleteMock: jest.Mock;

  beforeEach(() => {
    whereMock = jest.fn().mockResolvedValue(undefined);
    deleteMock = jest.fn().mockReturnValue({ where: whereMock });
    const fakeDb = { delete: deleteMock } as any;
    provider = new BetterAuthAccountProvider(fakeDb);
  });

  it('should delete active sessions and linked accounts for the user', async () => {
    await provider.deleteAccount('u1');

    expect(deleteMock).toHaveBeenCalledTimes(2);
    expect(deleteMock).toHaveBeenNthCalledWith(1, sessions);
    expect(deleteMock).toHaveBeenNthCalledWith(2, accounts);
    expect(whereMock).toHaveBeenCalledTimes(2);
  });
});
