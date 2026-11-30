import { PostgresHabitMemoryStore } from '../../../src/infrastructure/repositories/postgres-habit-memory.store';
import { HabitMemory } from '../../../src/domain/habit-memory';

describe('PostgresHabitMemoryStore', () => {
  let store: PostgresHabitMemoryStore;
  let mockDb: any;

  beforeEach(() => {
    mockDb = {
      select: jest.fn(),
      insert: jest.fn().mockReturnValue({
        values: jest.fn().mockReturnValue({
          onConflictDoUpdate: jest.fn().mockResolvedValue(undefined),
        }),
      }),
    };

    store = new PostgresHabitMemoryStore(mockDb);
  });

  describe('get', () => {
    it('returns null when habit memory does not exist', async () => {
      mockDb.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockResolvedValueOnce([]),
        }),
      });

      const result = await store.get('user-1');
      expect(result).toBeNull();
    });

    it('returns habit memory when found', async () => {
      const row = {
        userId: 'user-1',
        topics: ['mindfulness', 'exercise'],
        frequency: 'daily',
        tone: 'reflective',
        writingHabits: {
          structure: 'structured paragraphs',
          depth: 'concise check-ins',
        },
        updatedAt: new Date('2026-11-20'),
      };

      mockDb.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockResolvedValueOnce([row]),
        }),
      });

      const result = await store.get('user-1');
      expect(result).not.toBeNull();
      expect(result!.uid).toBe('user-1');
      expect(result!.topics).toEqual(['mindfulness', 'exercise']);
      expect(result!.frequency).toBe('daily');
      expect(result!.writingHabits?.structure).toBe('structured paragraphs');
    });
  });

  describe('save', () => {
    it('upserts habit memory using onConflictDoUpdate', async () => {
      const memory: HabitMemory = {
        uid: 'user-1',
        topics: ['productivity', 'health'],
        frequency: 'weekly',
        tone: 'neutral',
        writingHabits: {
          timing: 'morning reflections',
        },
        updatedAt: new Date('2026-11-20'),
      };

      await store.save('user-1', memory);

      expect(mockDb.insert).toHaveBeenCalledTimes(1);
    });
  });
});
