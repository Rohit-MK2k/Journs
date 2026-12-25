import { Module, Global } from '@nestjs/common';
import { createAIProvider } from './infrastructure/providers/ai-provider.factory';
import { GeminiEmbeddingProvider } from './infrastructure/providers/gemini-embedding.provider';
import { GoogleGenAI } from '@google/genai';

import { S3StorageProvider } from './infrastructure/providers/s3-storage.provider';
import { HealthController } from './presentation/controllers/health.controller';
import { databaseProvider, DATABASE_CONNECTION } from './infrastructure/database';
import { betterAuthProvider, BETTER_AUTH } from './infrastructure/auth';
import { AI_CONFIG_TOKEN, AIConfig, loadAIConfig } from './infrastructure/config';

@Global()
@Module({
  controllers: [HealthController],
  providers: [
    databaseProvider,
    betterAuthProvider,
    {
      provide: 'GENAI_CLIENT',
      useFactory: () => {
        if (process.env.GCP_PROJECT_ID) {
          return new GoogleGenAI({
            vertexai: true,
            project: process.env.GCP_PROJECT_ID,
            location: process.env.GENAI_LOCATION || 'global',
          });
        }
        return new GoogleGenAI({ 
          vertexai: false,
          apiKey: process.env.GEMINI_API_KEY || 'dummy-dev-key-for-booting',
        });
      },
    },
    {
      provide: AI_CONFIG_TOKEN,
      useFactory: () => loadAIConfig(),
    },
    {
      provide: 'AIProvider',
      useFactory: (aiConfig: AIConfig, genAiClient: GoogleGenAI) =>
        createAIProvider({ aiConfig, genAiClient }),
      inject: [AI_CONFIG_TOKEN, 'GENAI_CLIENT'],
    },
    {
      provide: 'EmbeddingProvider',
      useClass: GeminiEmbeddingProvider,
    },
    {
      provide: 'StorageProvider',
      useClass: S3StorageProvider,
    },
  ],
  exports: [
    DATABASE_CONNECTION,
    BETTER_AUTH,
    AI_CONFIG_TOKEN,
    'AIProvider',
    'EmbeddingProvider',
    'GENAI_CLIENT',
    'StorageProvider',
  ],
})
export class CommonModule {}
