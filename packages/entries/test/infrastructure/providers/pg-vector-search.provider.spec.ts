import { PgVectorSearchProvider } from '../../../src/infrastructure/providers/pg-vector-search.provider';
import { Entry } from '../../../src/domain';
import { EmbeddingProvider } from '@journ/common';

describe('PgVectorSearchProvider', () => {
  let provider: PgVectorSearchProvider;
  let mockEmbeddingProvider: jest.Mocked<EmbeddingProvider>;
  let mockDb: any;
  let mockOnConflictDoUpdate: jest.Mock;
  let mockInsertValues: jest.Mock;
  let mockDeleteWhere: jest.Mock;
  let mockUpdateWhere: jest.Mock;
  let mockLimit: jest.Mock;
  let mockOrderBy: jest.Mock;
  let mockSelectWhere: jest.Mock;

  const makeEntry = (overrides: Partial<Entry> = {}): Entry => ({
    id: 'entry-1',
    uid: 'user-1',
    date: new Date('2026-12-01'),
    text: 'Reflected on work deadlines and felt much calmer after a walk.',
    attachments: [],
    vectorIndexed: false,
    createdAt: new Date('2026-12-01'),
    updatedAt: new Date('2026-12-01'),
    ...overrides,
  });

  const sampleVector = Array.from({ length: 768 }, (_, i) => i * 0.001);

  beforeEach(() => {
    mockEmbeddingProvider = {
      canonicalModel: 'gemini-embedding-2:768',
      embed: jest.fn().mockResolvedValue(sampleVector),
    };

    mockOnConflictDoUpdate = jest.fn().mockResolvedValue(undefined);
    mockInsertValues = jest.fn().mockReturnValue({
      onConflictDoUpdate: mockOnConflictDoUpdate,
    });

    mockDeleteWhere = jest.fn().mockResolvedValue(undefined);
    mockUpdateWhere = jest.fn().mockResolvedValue(undefined);

    mockLimit = jest.fn().mockResolvedValue([]);
    mockOrderBy = jest.fn().mockReturnValue({ limit: mockLimit });
    mockSelectWhere = jest.fn().mockReturnValue({ orderBy: mockOrderBy });

    mockDb = {
      insert: jest.fn().mockReturnValue({ values: mockInsertValues }),
      delete: jest.fn().mockReturnValue({ where: mockDeleteWhere }),
      update: jest.fn().mockReturnValue({
        set: jest.fn().mockReturnValue({ where: mockUpdateWhere }),
      }),
      select: jest.fn().mockReturnValue({
        from: jest.fn().mockReturnValue({ where: mockSelectWhere }),
      }),
    };

    provider = new PgVectorSearchProvider(mockEmbeddingProvider, mockDb);
  });

  describe('indexEntry', () => {
    it('embeds entry text and upserts into entry_embeddings under provider canonicalModel', async () => {
      const entry = makeEntry();

      await provider.indexEntry('user-1', entry);

      expect(mockEmbeddingProvider.embed).toHaveBeenCalledWith(entry.text);
      expect(mockDb.insert).toHaveBeenCalledTimes(1);
      expect(mockInsertValues).toHaveBeenCalledWith(
        expect.objectContaining({
          entryId: 'entry-1',
          userId: 'user-1',
          model: 'gemini-embedding-2:768',
          embedding: sampleVector,
          updatedAt: expect.any(Date),
        }),
      );
      expect(mockOnConflictDoUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          set: expect.objectContaining({
            userId: 'user-1',
            model: 'gemini-embedding-2:768',
            embedding: sampleVector,
          }),
        }),
      );
    });

    it('skips embedding call and DB write when entry text is blank', async () => {
      await provider.indexEntry('user-1', makeEntry({ text: '   ' }));

      expect(mockEmbeddingProvider.embed).not.toHaveBeenCalled();
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it('skips DB insert when embedding generation returns empty array', async () => {
      mockEmbeddingProvider.embed.mockResolvedValueOnce([]);

      await provider.indexEntry('user-1', makeEntry());

      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it('propagates DB error if upsert fails', async () => {
      mockOnConflictDoUpdate.mockRejectedValueOnce(new Error('pgvector write failed'));

      await expect(provider.indexEntry('user-1', makeEntry())).rejects.toThrow(
        'pgvector write failed',
      );
    });
  });

  describe('semanticSearch', () => {
    it('returns ranked VectorSearchResult matches capped at limit 10', async () => {
      mockLimit.mockResolvedValueOnce([
        { entryId: 'entry-a', userId: 'user-1', distance: 0.12 },
        { entryId: 'entry-b', userId: 'user-1', distance: 0.35 },
      ]);

      const results = await provider.semanticSearch('user-1', 'work stress');

      expect(mockEmbeddingProvider.embed).toHaveBeenCalledWith('work stress');
      expect(mockDb.select).toHaveBeenCalledTimes(1);
      expect(mockSelectWhere).toHaveBeenCalledTimes(1);
      expect(mockOrderBy).toHaveBeenCalledTimes(1);
      expect(mockLimit).toHaveBeenCalledWith(10);

      expect(results).toHaveLength(2);
      expect(results[0]).toEqual(
        expect.objectContaining({
          distance: 0.12,
          entry: expect.objectContaining({ id: 'entry-a', uid: 'user-1', vectorIndexed: true }),
        }),
      );
      expect(results[1]).toEqual(
        expect.objectContaining({
          distance: 0.35,
          entry: expect.objectContaining({ id: 'entry-b', uid: 'user-1' }),
        }),
      );
    });

    it('returns empty array for blank query without calling embedding provider or DB', async () => {
      const results = await provider.semanticSearch('user-1', '   ');

      expect(results).toEqual([]);
      expect(mockEmbeddingProvider.embed).not.toHaveBeenCalled();
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('returns empty array when query embedding returns empty', async () => {
      mockEmbeddingProvider.embed.mockResolvedValueOnce([]);

      const results = await provider.semanticSearch('user-1', 'anxiety');

      expect(results).toEqual([]);
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('returns empty array gracefully if DB query fails', async () => {
      mockLimit.mockRejectedValueOnce(new Error('DB connection error'));

      const results = await provider.semanticSearch('user-1', 'anxiety');

      expect(results).toEqual([]);
    });
  });

  describe('removeEntry', () => {
    it('deletes entry embedding and resets vectorIndexed flag', async () => {
      await provider.removeEntry('user-1', 'entry-1');

      expect(mockDb.delete).toHaveBeenCalledTimes(1);
      expect(mockDeleteWhere).toHaveBeenCalledTimes(1);
      expect(mockDb.update).toHaveBeenCalledTimes(1);
      expect(mockUpdateWhere).toHaveBeenCalledTimes(1);
    });

    it('propagates error if deletion fails', async () => {
      mockDeleteWhere.mockRejectedValueOnce(new Error('delete failed'));

      await expect(provider.removeEntry('user-1', 'entry-1')).rejects.toThrow('delete failed');
    });
  });

  describe('removeAll', () => {
    it('purges all entry embeddings and resets vectorIndexed for user', async () => {
      await provider.removeAll('user-1');

      expect(mockDb.delete).toHaveBeenCalledTimes(1);
      expect(mockDeleteWhere).toHaveBeenCalledTimes(1);
      expect(mockDb.update).toHaveBeenCalledTimes(1);
      expect(mockUpdateWhere).toHaveBeenCalledTimes(1);
    });
  });
});
