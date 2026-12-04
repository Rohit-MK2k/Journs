import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DATABASE_CONNECTION, type DrizzleDatabase, users } from '@journ/common';
import { HabitMemoryService } from '../../services/habit-memory.service';

@Injectable()
export class HabitMemoryCronService {
  private readonly logger = new Logger(HabitMemoryCronService.name);

  constructor(
    private readonly habitMemoryService: HabitMemoryService,
    @Inject(DATABASE_CONNECTION) private readonly db: DrizzleDatabase,
  ) {}

  // Run at 2 AM every day
  @Cron('0 2 * * *')
  async refreshAllUsersHabitMemory(): Promise<void> {
    this.logger.log('Starting daily habit memory refresh job...');
    try {
      const pgUsers = await this.db.select({ id: users.id }).from(users);

      for (const userRecord of pgUsers) {
        try {
          await this.habitMemoryService.refreshMemory(userRecord.id);
          this.logger.debug(`Refreshed habit memory for user ${userRecord.id}`);
        } catch (err) {
          this.logger.error(`Failed to refresh memory for user ${userRecord.id}`, err);
        }
      }
      this.logger.log('Finished daily habit memory refresh job.');
    } catch (error) {
      this.logger.error('Error during global habit memory refresh', error);
    }
  }
}
