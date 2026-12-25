import * as path from 'path';
import * as dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { GeminiEmbeddingProvider } from '../../../src/infrastructure/providers/gemini-embedding.provider';
import { EmbeddingProvider } from '../../../src/interfaces';

function loadRootEnv(): void {
  dotenv.config({ path: path.resolve(__dirname, '../../../../../.env') });
}

function createGenAiClient(): GoogleGenAI {
  if (process.env.GCP_PROJECT_ID) {
    return new GoogleGenAI({
      vertexai: true,
      project: process.env.GCP_PROJECT_ID,
      location: process.env.GENAI_LOCATION || 'global',
    });
  }
  return new GoogleGenAI({
    vertexai: false,
    apiKey: process.env.GEMINI_API_KEY || '',
  });
}

describe('EmbeddingProvider live smoke test', () => {
  let embeddingProvider: EmbeddingProvider;

  beforeAll(() => {
    loadRootEnv();
    embeddingProvider = new GeminiEmbeddingProvider(createGenAiClient());
  });

  it('ETC-1: canonicalModel equals gemini-embedding-2:768', () => {
    expect(embeddingProvider.canonicalModel).toBe('gemini-embedding-2:768');
  });

  it('ETC-2: embed returns a 768-dimensional vector of finite numbers', async () => {
    const vector = await embeddingProvider.embed(
      'Today was a busy but rewarding day at work. I wrapped up a difficult architecture review and took a calming evening walk.',
    );
    expect(Array.isArray(vector)).toBe(true);
    expect(vector).toHaveLength(768);
    expect(vector.every((value) => typeof value === 'number' && Number.isFinite(value))).toBe(true);
  });
});
