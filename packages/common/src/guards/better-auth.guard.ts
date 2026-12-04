import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { BETTER_AUTH, type BetterAuthInstance } from '../infrastructure/auth/better-auth.provider';

/**
 * Global NestJS authentication guard validating Better Auth sessions
 * via cookies or bearer session tokens and attaching `request.user = { uid }`.
 */
@Injectable()
export class BetterAuthGuard implements CanActivate {
  constructor(
    @Inject(BETTER_AUTH) private readonly auth: BetterAuthInstance,
    @Optional() private readonly reflector?: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector) {
      const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
      if (isPublic) {
        return true;
      }
    }

    const request = context.switchToHttp().getRequest();
    const headers = request?.headers ?? {};

    if (!headers.cookie && !headers.authorization) {
      throw new UnauthorizedException('Missing session credentials');
    }

    try {
      const session = await this.auth.getSessionFromHeaders(headers);
      if (!session?.user?.id) {
        throw new UnauthorizedException('Invalid or expired session');
      }
      request.user = { uid: session.user.id };
      return true;
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      throw new UnauthorizedException('Invalid or expired session');
    }
  }
}
