import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import {
  DATABASE_CONNECTION,
  type DrizzleDatabase,
  users,
} from '@journ/common';
import { AccountRepository } from '../../interfaces/account-repository.interface';

@Injectable()
export class PostgresAccountRepository implements AccountRepository {
  constructor(
    @Inject(DATABASE_CONNECTION)
    private readonly db: DrizzleDatabase,
  ) {}

  async deleteUserDocument(uid: string): Promise<void> {
    await this.db.delete(users).where(eq(users.id, uid));
  }
}
