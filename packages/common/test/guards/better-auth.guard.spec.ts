import 'reflect-metadata';
import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BetterAuthGuard } from '../../src/guards/better-auth.guard';
import type { BetterAuthInstance } from '../../src/infrastructure/auth/better-auth.provider';

describe('BetterAuthGuard', () => {
  let guard: BetterAuthGuard;
  let getSessionFromHeadersMock: jest.Mock;
  let reflectorMock: { getAllAndOverride: jest.Mock };

  beforeEach(() => {
    getSessionFromHeadersMock = jest.fn();
    reflectorMock = { getAllAndOverride: jest.fn().mockReturnValue(false) };
    const authStub: BetterAuthInstance = {
      getSessionFromHeaders: getSessionFromHeadersMock,
      handler: jest.fn(),
    };
    guard = new BetterAuthGuard(authStub, reflectorMock as unknown as Reflector);
  });

  function createContext(headers: Record<string, string | undefined>): {
    context: ExecutionContext;
    request: Record<string, any>;
  } {
    const request: Record<string, any> = { headers };
    const context = {
      getHandler: () => jest.fn(),
      getClass: () => jest.fn(),
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;
    return { context, request };
  }

  it('should bypass session validation for @Public() routes', async () => {
    reflectorMock.getAllAndOverride.mockReturnValue(true);
    const { context } = createContext({});

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(getSessionFromHeadersMock).not.toHaveBeenCalled();
  });

  it('should allow access and attach req.user.uid when session cookie is valid', async () => {
    getSessionFromHeadersMock.mockResolvedValue({ user: { id: 'user-abc' } });
    const { context, request } = createContext({
      cookie: 'better-auth.session_token=valid',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({ uid: 'user-abc' });
  });

  it('should allow access when Authorization Bearer token resolves to a valid session', async () => {
    getSessionFromHeadersMock.mockResolvedValue({ user: { id: 'user-bearer' } });
    const { context, request } = createContext({
      authorization: 'Bearer token-123',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({ uid: 'user-bearer' });
  });

  it('should throw UnauthorizedException when neither cookie nor authorization header is present', async () => {
    const { context } = createContext({});

    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    expect(getSessionFromHeadersMock).not.toHaveBeenCalled();
  });

  it('should throw UnauthorizedException when session lookup returns null', async () => {
    getSessionFromHeadersMock.mockResolvedValue(null);
    const { context } = createContext({ cookie: 'better-auth.session_token=expired' });

    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException when session lookup throws', async () => {
    getSessionFromHeadersMock.mockRejectedValue(new Error('DB failure'));
    const { context } = createContext({ cookie: 'better-auth.session_token=broken' });

    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });
});
