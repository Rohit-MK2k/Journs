import { createAIProvider } from '../../../src/infrastructure/providers/ai-provider.factory';
import { GeminiAIProvider } from '../../../src/infrastructure/providers/gemini-ai.provider';
import { OpenRouterAIProvider } from '../../../src/infrastructure/providers/openrouter-ai.provider';
import { AIConfig } from '../../../src/infrastructure/config/ai-config';

const makeConfig = (activeProvider: 'gemini' | 'openrouter'): AIConfig => ({
  activeProvider,
  defaults: { responseFormat: 'text' },
  tasks: {
    summarize: { systemPrompt: 'sum' },
    chat: { systemPrompt: 'chat' },
    processChatTurn: { responseFormat: 'json', maxRetries: 0, systemPrompt: 'turn' },
    extractContext: { promptTemplate: '{{conversationSnippet}}' },
    deriveHabitMemory: { responseFormat: 'json', promptTemplate: '{{textCorpus}}' },
    extractSemanticChips: { promptTemplate: '{{query}} {{documentText}}' },
  },
});

const fakeGenAiClient = { models: {} } as any;

describe('createAIProvider', () => {
  const originalKey = process.env.OPENROUTER_API_KEY;
  const originalModel = process.env.OPENROUTER_MODEL;
  const originalChatTurnModel = process.env.OPENROUTER_CHAT_TURN_MODEL;
  const originalBaseUrl = process.env.OPENROUTER_BASE_URL;

  afterEach(() => {
    if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.OPENROUTER_MODEL;
    else process.env.OPENROUTER_MODEL = originalModel;
    if (originalChatTurnModel === undefined) delete process.env.OPENROUTER_CHAT_TURN_MODEL;
    else process.env.OPENROUTER_CHAT_TURN_MODEL = originalChatTurnModel;
    if (originalBaseUrl === undefined) delete process.env.OPENROUTER_BASE_URL;
    else process.env.OPENROUTER_BASE_URL = originalBaseUrl;
  });

  it('returns GeminiAIProvider when activeProvider is gemini without requiring OPENROUTER_API_KEY', () => {
    delete process.env.OPENROUTER_API_KEY;
    const provider = createAIProvider({
      aiConfig: makeConfig('gemini'),
      genAiClient: fakeGenAiClient,
    });
    expect(provider).toBeInstanceOf(GeminiAIProvider);
  });

  it('returns OpenRouterAIProvider when activeProvider is openrouter and OPENROUTER_API_KEY is set', () => {
    process.env.OPENROUTER_API_KEY = 'sk-or-valid-key';
    const provider = createAIProvider({
      aiConfig: makeConfig('openrouter'),
      genAiClient: fakeGenAiClient,
    });
    expect(provider).toBeInstanceOf(OpenRouterAIProvider);
  });

  it('throws when activeProvider is openrouter and OPENROUTER_API_KEY is missing or blank', () => {
    delete process.env.OPENROUTER_API_KEY;
    expect(() =>
      createAIProvider({
        aiConfig: makeConfig('openrouter'),
        genAiClient: fakeGenAiClient,
      }),
    ).toThrow(/OPENROUTER_API_KEY/);

    process.env.OPENROUTER_API_KEY = '   ';
    expect(() =>
      createAIProvider({
        aiConfig: makeConfig('openrouter'),
        genAiClient: fakeGenAiClient,
      }),
    ).toThrow(/OPENROUTER_API_KEY/);
  });

  it('throws on unsupported activeProvider', () => {
    expect(() =>
      createAIProvider({
        aiConfig: { ...makeConfig('gemini'), activeProvider: 'unknown' as any },
        genAiClient: fakeGenAiClient,
      }),
    ).toThrow(/Unsupported AI provider/);
  });
});
