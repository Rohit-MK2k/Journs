import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import {
  DATABASE_CONNECTION,
  type DrizzleDatabase,
  sessions,
  accounts,
} from '@journ/common';
import { AuthProvider } from '../../interfaces';

/**
 * Better Auth-backed AuthProvider implementation that revokes active sessions
 * and deletes linked authentication account records for a user in PostgreSQL.
 */
@Injectable()
export class BetterAuthAccountProvider implements AuthProvider {
  constructor(
    @Inject(DATABASE_CONNECTION)
    private readonly db: DrizzleDatabase,
  ) {}

  async deleteAccount(uid: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.userId, uid));
    await this.db.delete(accounts).where(eq(accounts.userId, uid));
  }
}
