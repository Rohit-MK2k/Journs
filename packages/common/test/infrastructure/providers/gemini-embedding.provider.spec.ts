import {
  GeminiEmbeddingProvider,
  CANONICAL_EMBEDDING_MODEL,
  resolveEmbeddingModelConfig,
} from '../../../src/infrastructure/providers/gemini-embedding.provider';

describe('GeminiEmbeddingProvider', () => {
  const sampleVector = Array.from({ length: 768 }, (_, i) => i * 0.001);
  let mockAi: any;
  let provider: GeminiEmbeddingProvider;

  beforeEach(() => {
    mockAi = {
      models: {
        embedContent: jest.fn().mockResolvedValue({
          embeddings: [{ values: sampleVector }],
        }),
      },
    };
    provider = new GeminiEmbeddingProvider(mockAi);
  });

  describe('canonical model mapping', () => {
    it('exposes gemini-embedding-2:768 and resolves SDK model config', () => {
      expect(provider.canonicalModel).toBe('gemini-embedding-2:768');
      expect(CANONICAL_EMBEDDING_MODEL).toBe('gemini-embedding-2:768');
      expect(resolveEmbeddingModelConfig(CANONICAL_EMBEDDING_MODEL)).toEqual({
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

  describe('embed', () => {
    it('calls embedContent with model and outputDimensionality and returns vector values', async () => {
      const result = await provider.embed('quiet morning walk');

      expect(mockAi.models.embedContent).toHaveBeenCalledWith({
        model: 'gemini-embedding-2',
        contents: 'quiet morning walk',
        config: { outputDimensionality: 768 },
      });
      expect(result).toEqual(sampleVector);
    });

    it('returns empty array when embeddings response is empty or missing values', async () => {
      mockAi.models.embedContent.mockResolvedValueOnce({ embeddings: [] });
      expect(await provider.embed('text')).toEqual([]);

      mockAi.models.embedContent.mockResolvedValueOnce({});
      expect(await provider.embed('text')).toEqual([]);
    });

    it('returns empty array when Gemini API throws', async () => {
      mockAi.models.embedContent.mockRejectedValueOnce(new Error('Gemini rate limit'));
      expect(await provider.embed('text')).toEqual([]);
    });
  });
});
