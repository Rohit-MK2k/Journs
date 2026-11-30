import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import {
  DATABASE_CONNECTION,
  type DrizzleDatabase,
  habitMemories,
} from '@journ/common';
import { HabitMemoryStore } from '../../interfaces/habit-memory-store.interface';
import { HabitMemory, WritingHabits } from '../../domain/habit-memory';

@Injectable()
export class PostgresHabitMemoryStore implements HabitMemoryStore {
  constructor(
    @Inject(DATABASE_CONNECTION)
    private readonly db: DrizzleDatabase,
  ) {}

  async get(uid: string): Promise<HabitMemory | null> {
    const rows = (await this.db
      .select()
      .from(habitMemories)
      .where(eq(habitMemories.userId, uid))) as (typeof habitMemories.$inferSelect)[];

    if (rows.length === 0) return null;

    const row = rows[0];
    return {
      uid: row.userId,
      topics: row.topics,
      frequency: row.frequency,
      tone: row.tone,
      writingHabits: (row.writingHabits as WritingHabits) ?? undefined,
      updatedAt: row.updatedAt,
    };
  }

  async save(uid: string, memory: HabitMemory): Promise<void> {
    const updatedAt = memory.updatedAt || new Date();

    await this.db
      .insert(habitMemories)
      .values({
        userId: uid,
        topics: memory.topics,
        frequency: memory.frequency,
        tone: memory.tone,
        writingHabits: memory.writingHabits ?? null,
        updatedAt,
      })
      .onConflictDoUpdate({
        target: habitMemories.userId,
        set: {
          topics: memory.topics,
          frequency: memory.frequency,
          tone: memory.tone,
          writingHabits: memory.writingHabits ?? null,
          updatedAt,
        },
      });
  }
}
