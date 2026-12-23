import { GoogleGenAI } from '@google/genai';
import { AIProvider } from '../../interfaces/ai-provider.interface';
import { AIConfig, AIProviderName } from '../config';
import { GeminiAIProvider } from './gemini-ai.provider';
import { OpenRouterAIProvider } from './openrouter-ai.provider';

export interface AIProviderDeps {
  aiConfig: AIConfig;
  genAiClient: GoogleGenAI;
}

const AI_PROVIDER_REGISTRY: Record<AIProviderName, (deps: AIProviderDeps) => AIProvider> = {
  gemini: ({ genAiClient, aiConfig }) => new GeminiAIProvider(genAiClient, aiConfig),
  openrouter: ({ aiConfig }) => {
    const apiKey = process.env.OPENROUTER_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('OPENROUTER_API_KEY is required when activeProvider is "openrouter"');
    }
    return new OpenRouterAIProvider(aiConfig, {
      apiKey,
      baseUrl: process.env.OPENROUTER_BASE_URL?.trim() || undefined,
      defaultModel: process.env.OPENROUTER_MODEL?.trim() || undefined,
      chatTurnModel: process.env.OPENROUTER_CHAT_TURN_MODEL?.trim() || undefined,
    });
  },
};

export function createAIProvider(deps: AIProviderDeps): AIProvider {
  const factory = AI_PROVIDER_REGISTRY[deps.aiConfig.activeProvider];
  if (!factory) {
    throw new Error(`Unsupported AI provider: "${deps.aiConfig.activeProvider}"`);
  }
  return factory(deps);
}
