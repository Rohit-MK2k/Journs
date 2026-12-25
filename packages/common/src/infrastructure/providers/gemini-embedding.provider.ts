import { Inject, Injectable, Logger } from '@nestjs/common';
import { GoogleGenAI } from '@google/genai';
import { EmbeddingProvider } from '../../interfaces/embedding-provider.interface';

export const CANONICAL_EMBEDDING_MODEL = 'gemini-embedding-2:768';

interface EmbeddingModelConfig {
  apiModel: string;
  dimensions: number;
}

const EMBEDDING_MODEL_REGISTRY: Record<string, EmbeddingModelConfig> = {
  'gemini-embedding-2:768': {
    apiModel: 'gemini-embedding-2',
    dimensions: 768,
  },
};

export function resolveEmbeddingModelConfig(canonicalModel: string): EmbeddingModelConfig {
  const config = EMBEDDING_MODEL_REGISTRY[canonicalModel];
  if (!config) {
    throw new Error(`Unsupported canonical embedding model: "${canonicalModel}"`);
  }
  return config;
}

@Injectable()
export class GeminiEmbeddingProvider implements EmbeddingProvider {
  private readonly logger = new Logger(GeminiEmbeddingProvider.name);
  readonly canonicalModel = CANONICAL_EMBEDDING_MODEL;

  constructor(@Inject('GENAI_CLIENT') private readonly ai: GoogleGenAI) {}

  async embed(text: string): Promise<number[]> {
    const { apiModel, dimensions } = resolveEmbeddingModelConfig(this.canonicalModel);
    try {
      const response = await this.ai.models.embedContent({
        model: apiModel,
        contents: text,
        config: {
          outputDimensionality: dimensions,
        },
      });
      return response.embeddings?.[0]?.values || [];
    } catch (e) {
      this.logger.error(`Failed to generate embedding with ${apiModel}`, e);
      return [];
    }
  }
}
