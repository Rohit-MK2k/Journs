import {
  PgVectorSearchProvider,
  CANONICAL_EMBEDDING_MODEL,
  resolveEmbeddingModelConfig,
} from '../../../src/infrastructure/providers/pg-vector-search.provider';
import { Entry } from '../../../src/domain';

describe('PgVectorSearchProvider', () => {
  let provider: PgVectorSearchProvider;
  let mockAi: any;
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
    mockAi = {
      models: {
        embedContent: jest.fn().mockResolvedValue({
          embeddings: [{ values: sampleVector }],
        }),
      },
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

    provider = new PgVectorSearchProvider(mockAi, mockDb);
  });

  describe('canonical model mapping', () => {
    it('translates canonical model key to SDK model string and 768 dimensions', () => {
      const config = resolveEmbeddingModelConfig(CANONICAL_EMBEDDING_MODEL);
      expect(CANONICAL_EMBEDDING_MODEL).toBe('gemini-embedding-2:768');
      expect(config).toEqual({
        apiModel: 'gemini-embedding-2',
        dimensions: 768,
      });
    });

    it('throws explicit error for unsupported canonical embedding model', () => {
      expect(() => resolveEmbeddingModelConfig('unknown-model:128')).toThrow(
        /Unsupported canonical embedding model/,
      );
    });
  });

  describe('indexEntry', () => {
    it('embeds entry text and upserts into entry_embeddings under canonical model key', async () => {
      const entry = makeEntry();

      await provider.indexEntry('user-1', entry);

      expect(mockAi.models.embedContent).toHaveBeenCalledWith({
        model: 'gemini-embedding-2',
        contents: entry.text,
        config: { outputDimensionality: 768 },
      });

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

      expect(mockAi.models.embedContent).not.toHaveBeenCalled();
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it('skips DB insert when embedding generation returns empty array', async () => {
      mockAi.models.embedContent.mockResolvedValueOnce({ embeddings: [{ values: [] }] });

      await provider.indexEntry('user-1', makeEntry());

      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it('skips DB insert when Gemini API throws during embedContent', async () => {
      mockAi.models.embedContent.mockRejectedValueOnce(new Error('Gemini rate limit'));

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

      expect(mockAi.models.embedContent).toHaveBeenCalledWith({
        model: 'gemini-embedding-2',
        contents: 'work stress',
        config: { outputDimensionality: 768 },
      });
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

    it('returns empty array for blank query without calling Gemini or DB', async () => {
      const results = await provider.semanticSearch('user-1', '   ');

      expect(results).toEqual([]);
      expect(mockAi.models.embedContent).not.toHaveBeenCalled();
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('returns empty array when query embedding fails', async () => {
      mockAi.models.embedContent.mockRejectedValueOnce(new Error('API error'));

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
