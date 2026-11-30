import { PostgresEntryRepository } from '../../../src/infrastructure/repositories/postgres-entry.repository';
import { CreateEntryInput, Entry } from '../../../src/domain/entry';

describe('PostgresEntryRepository', () => {
  let repository: PostgresEntryRepository;
  let mockDb: any;
  let mockTx: any;

  beforeEach(() => {
    mockTx = {
      insert: jest.fn().mockReturnValue({
        values: jest.fn().mockResolvedValue(undefined),
      }),
      update: jest.fn().mockReturnValue({
        set: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue(undefined),
        }),
      }),
      delete: jest.fn().mockReturnValue({
        where: jest.fn().mockResolvedValue(undefined),
      }),
    };

    mockDb = {
      transaction: jest.fn().mockImplementation(async (callback) => {
        return callback(mockTx);
      }),
      select: jest.fn(),
      delete: jest.fn().mockReturnValue({
        where: jest.fn().mockResolvedValue(undefined),
      }),
    };

    repository = new PostgresEntryRepository(mockDb);
  });

  describe('save', () => {
    it('persists a new entry with attachments atomically in a transaction', async () => {
      const input: CreateEntryInput = {
        uid: 'user-1',
        date: new Date('2026-11-20'),
        text: 'Had an insightful conversation today.',
        vectorIndexed: false,
        attachments: [
          {
            type: 'photo',
            url: 'https://storage/photo.jpg',
            filePath: 'users/u1/photo.jpg',
            width: 800,
            height: 600,
          },
          {
            type: 'voice',
            url: 'https://storage/voice.mp3',
            filePath: 'users/u1/voice.mp3',
            duration: 45,
            transcript: 'voice note transcript',
          },
          {
            type: 'location',
            url: '',
            lat: 37.7749,
            lng: -122.4194,
            locationLabel: 'San Francisco, CA',
          },
        ],
      };

      const result = await repository.save('user-1', input);

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expect(mockTx.insert).toHaveBeenCalledTimes(4); // 1 entries + 3 attachments
      expect(result.id).toBeDefined();
      expect(result.uid).toBe('user-1');
      expect(result.text).toBe(input.text);
      expect(result.attachments).toHaveLength(3);
      expect(result.attachments[0].type).toBe('photo');
      expect(result.attachments[1].type).toBe('voice');
      expect(result.attachments[2].type).toBe('location');
    });

    it('rolls back and propagates error when partial insert fails during transaction', async () => {
      mockTx.insert.mockImplementationOnce(() => ({
        values: jest.fn().mockResolvedValue(undefined),
      })).mockImplementationOnce(() => {
        throw new Error('Database connection dropped during attachment insert');
      });

      const input: CreateEntryInput = {
        uid: 'user-1',
        date: new Date('2026-11-20'),
        text: 'Failing entry',
        vectorIndexed: false,
        attachments: [
          {
            type: 'photo',
            url: 'https://storage/fail.jpg',
          },
        ],
      };

      await expect(repository.save('user-1', input)).rejects.toThrow(
        'Database connection dropped during attachment insert',
      );
    });

    it('persists an entry with zero attachments', async () => {
      const input: CreateEntryInput = {
        uid: 'user-1',
        date: new Date('2026-11-20'),
        text: 'Entry with no attachments',
        vectorIndexed: false,
        attachments: [],
      };

      const result = await repository.save('user-1', input);

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expect(mockTx.insert).toHaveBeenCalledTimes(1); // entries only
      expect(result.attachments).toHaveLength(0);
    });
  });

  describe('findById', () => {
    it('returns null when entry does not exist', async () => {
      mockDb.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockResolvedValueOnce([]),
        }),
      });

      const result = await repository.findById('user-1', 'non-existent');
      expect(result).toBeNull();
    });

    it('reconstitutes entry with sorted attachments when found', async () => {
      const entryRow = {
        id: 'entry-1',
        userId: 'user-1',
        entryDate: new Date('2026-11-20'),
        text: 'Journal content',
        summary: 'Summary gist',
        vectorIndexed: true,
        lastAutosaveAt: new Date('2026-11-20T10:00:00Z'),
        createdAt: new Date('2026-11-20T09:00:00Z'),
        updatedAt: new Date('2026-11-20T10:00:00Z'),
      };

      const photoRow = {
        id: 'photo-1',
        entryId: 'entry-1',
        userId: 'user-1',
        url: 'https://img.jpg',
        filePath: 'path/img.jpg',
        width: 1024,
        height: 768,
        createdAt: new Date('2026-11-20T09:05:00Z'),
      };

      const voiceRow = {
        id: 'voice-1',
        entryId: 'entry-1',
        userId: 'user-1',
        url: 'https://voice.mp3',
        filePath: 'path/voice.mp3',
        duration: 30,
        transcript: 'Voice transcript',
        createdAt: new Date('2026-11-20T09:02:00Z'),
      };

      // 1. entries query
      mockDb.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockResolvedValueOnce([entryRow]),
        }),
      });

      // 2. entryPhotos query
      mockDb.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockResolvedValueOnce([photoRow]),
        }),
      });

      // 3. entryVoices query
      mockDb.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockResolvedValueOnce([voiceRow]),
        }),
      });

      // 4. entryLocations query
      mockDb.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockResolvedValueOnce([]),
        }),
      });

      const result = await repository.findById('user-1', 'entry-1');

      expect(result).not.toBeNull();
      expect(result!.id).toBe('entry-1');
      expect(result!.uid).toBe('user-1');
      expect(result!.attachments).toHaveLength(2);
      // Sorted by createdAt ascending: voice at 09:02, photo at 09:05
      expect(result!.attachments[0].type).toBe('voice');
      expect(result!.attachments[1].type).toBe('photo');
    });
  });

  describe('findByDate', () => {
    it('returns reconstituted entry matching calendar date', async () => {
      const date = new Date('2026-11-20');
      const entryRow = {
        id: 'entry-1',
        userId: 'user-1',
        entryDate: date,
        text: 'Entry text',
        summary: null,
        vectorIndexed: false,
        lastAutosaveAt: null,
        createdAt: date,
        updatedAt: date,
      };

      mockDb.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockResolvedValueOnce([entryRow]),
        }),
      });

      // Child tables
      mockDb.select
        .mockReturnValueOnce({ from: jest.fn().mockReturnValueOnce({ where: jest.fn().mockResolvedValueOnce([]) }) })
        .mockReturnValueOnce({ from: jest.fn().mockReturnValueOnce({ where: jest.fn().mockResolvedValueOnce([]) }) })
        .mockReturnValueOnce({ from: jest.fn().mockReturnValueOnce({ where: jest.fn().mockResolvedValueOnce([]) }) });

      const result = await repository.findByDate('user-1', date);
      expect(result).not.toBeNull();
      expect(result!.id).toBe('entry-1');
    });
  });

  describe('listByUser', () => {
    it('returns empty array when user has no entries', async () => {
      mockDb.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockReturnValueOnce({
            orderBy: jest.fn().mockResolvedValueOnce([]),
          }),
        }),
      });

      const result = await repository.listByUser('user-1');
      expect(result).toEqual([]);
    });

    it('returns multiple entries with populated attachments', async () => {
      const row1 = {
        id: 'entry-1',
        userId: 'user-1',
        entryDate: new Date('2026-11-20'),
        text: 'First',
        summary: null,
        vectorIndexed: false,
        lastAutosaveAt: null,
        createdAt: new Date('2026-11-20'),
        updatedAt: new Date('2026-11-20'),
      };
      const row2 = {
        id: 'entry-2',
        userId: 'user-1',
        entryDate: new Date('2026-11-19'),
        text: 'Second',
        summary: null,
        vectorIndexed: false,
        lastAutosaveAt: null,
        createdAt: new Date('2026-11-19'),
        updatedAt: new Date('2026-11-19'),
      };

      mockDb.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockReturnValueOnce({
            orderBy: jest.fn().mockResolvedValueOnce([row1, row2]),
          }),
        }),
      });

      // Child queries
      mockDb.select
        .mockReturnValueOnce({ from: jest.fn().mockReturnValueOnce({ where: jest.fn().mockResolvedValueOnce([]) }) })
        .mockReturnValueOnce({ from: jest.fn().mockReturnValueOnce({ where: jest.fn().mockResolvedValueOnce([]) }) })
        .mockReturnValueOnce({ from: jest.fn().mockReturnValueOnce({ where: jest.fn().mockResolvedValueOnce([]) }) });

      const result = await repository.listByUser('user-1');
      expect(result).toHaveLength(2);
      expect(result[0].id).toBe('entry-1');
      expect(result[1].id).toBe('entry-2');
    });
  });

  describe('update', () => {
    it('updates entry text and replaces attachments atomically', async () => {
      const entryId = 'entry-1';
      const uid = 'user-1';

      // findById reconstitution mock
      const updatedRow = {
        id: entryId,
        userId: uid,
        entryDate: new Date('2026-11-20'),
        text: 'Updated text content',
        summary: 'Updated summary',
        vectorIndexed: true,
        lastAutosaveAt: new Date(),
        createdAt: new Date('2026-11-20'),
        updatedAt: new Date(),
      };

      mockDb.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockResolvedValueOnce([updatedRow]),
        }),
      });

      mockDb.select
        .mockReturnValueOnce({ from: jest.fn().mockReturnValueOnce({ where: jest.fn().mockResolvedValueOnce([]) }) })
        .mockReturnValueOnce({ from: jest.fn().mockReturnValueOnce({ where: jest.fn().mockResolvedValueOnce([]) }) })
        .mockReturnValueOnce({ from: jest.fn().mockReturnValueOnce({ where: jest.fn().mockResolvedValueOnce([]) }) });

      const result = await repository.update(uid, entryId, {
        text: 'Updated text content',
        summary: 'Updated summary',
        vectorIndexed: true,
        attachments: [
          {
            id: 'photo-new',
            type: 'photo',
            url: 'https://new.jpg',
            createdAt: new Date(),
            entryId,
          },
        ],
      });

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expect(mockTx.update).toHaveBeenCalledTimes(1);
      expect(mockTx.delete).toHaveBeenCalledTimes(3); // deletes photos, voices, locations
      expect(mockTx.insert).toHaveBeenCalledTimes(1); // inserts new photo
      expect(result.text).toBe('Updated text content');
    });
  });

  describe('delete & deleteAll', () => {
    it('deletes specific entry by id and uid', async () => {
      await repository.delete('user-1', 'entry-1');
      expect(mockDb.delete).toHaveBeenCalledTimes(1);
    });

    it('deletes all entries for given user', async () => {
      await repository.deleteAll('user-1');
      expect(mockDb.delete).toHaveBeenCalledTimes(1);
    });
  });
});
