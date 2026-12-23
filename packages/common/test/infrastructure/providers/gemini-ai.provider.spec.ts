import { GeminiAIProvider } from '../../../src/infrastructure/providers/gemini-ai.provider';
import { AIConfig } from '../../../src/infrastructure/config/ai-config';
import { IChatSession, IEntry } from '../../../src/interfaces';

const mockGenerateContent = jest.fn().mockResolvedValue({ text: 'mocked response' });
const mockGenAiClient = {
  models: { generateContent: mockGenerateContent },
} as any;

const createTestConfig = (): AIConfig => ({
  activeProvider: 'gemini',
  defaults: {
    responseFormat: 'text',
  },
  tasks: {
    summarize: {
      systemPrompt: 'Summarize the journal entry.',
    },
    chat: {
      systemPrompt: 'Topics: {{topics}}\nFrequency: {{frequency}}\nTone: {{tone}}{{habitsInfo}}',
    },
    processChatTurn: {
      responseFormat: 'json',
      maxRetries: 0,
      systemPrompt: 'Companion system prompt',
      promptTemplate: '{{contextString}}{{historyString}}USER: {{newText}}',
    },
    extractContext: {
      promptTemplate: 'Extract entry:\n\n{{conversationSnippet}}',
    },
    deriveHabitMemory: {
      responseFormat: 'json',
      promptTemplate: 'Analyze:\n{{textCorpus}}',
    },
    extractSemanticChips: {
      promptTemplate: 'Chips for "{{query}}":\n{{documentText}}',
    },
  },
});

describe('GeminiAIProvider', () => {
  let provider: GeminiAIProvider;
  let testConfig: AIConfig;

  beforeEach(() => {
    testConfig = createTestConfig();
    provider = new GeminiAIProvider(mockGenAiClient, testConfig);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  /**
   * @testType Unit Test
   * @target GeminiAIProvider.summarize
   * @description Verifies that summarization is triggered when the provided journal text contains more than 20 words.
   */
  it('should summarize text with >20 words', async () => {
    mockGenerateContent.mockResolvedValueOnce({ text: 'summary' });
    const longJournal = 'Today was a wonderful morning where I walked through the park, watched the sunrise, and reflected deeply on my personal growth and ongoing creative aspirations.';
    const result = await provider.summarize(longJournal);
    expect(result).toBe('summary');
    expect(mockGenerateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gemini-3.6-flash',
        config: expect.objectContaining({
          systemInstruction: 'Summarize the journal entry.',
          thinkingConfig: { thinkingBudget: 0 },
        }),
      }),
    );
  });

  /**
   * @testType Unit Test
   * @target GeminiAIProvider.summarize
   * @description Verifies that summarization is skipped and returns an empty string when the text has 20 or fewer words.
   */
  it('should skip summarization when text has 20 or fewer words', async () => {
    const shortText = 'Only a few words here today.';
    const result = await provider.summarize(shortText);
    expect(result).toBe('');
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  /**
   * @testType Unit Test
   * @target GeminiAIProvider.chat
   * @description Verifies that a conversational response is generated from the session context and user message.
   */
  it('should generate chat response', async () => {
    mockGenerateContent.mockResolvedValueOnce({ text: 'hello' });
    const session: IChatSession = {
      id: 's1',
      uid: 'u1',
      startedAt: new Date(),
      habitMemory: { uid: 'u1', updatedAt: new Date(), topics: ['work'], frequency: 'low', tone: 'calm' },
    };
    const result = await provider.chat(session, 'hi');
    expect(result.message).toBe('hello');
    expect(mockGenerateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gemini-3.6-flash',
        config: expect.objectContaining({
          systemInstruction: 'Topics: work\nFrequency: low\nTone: calm',
        }),
      }),
    );
  });

  /**
   * @testType Unit Test
   * @target GeminiAIProvider.extractContext
   * @description Verifies extraction of relevant user context from unstructured snippets.
   */
  it('should extract context', async () => {
    mockGenerateContent.mockResolvedValueOnce({ text: 'extracted' });
    const result = await provider.extractContext('snippet');
    expect(result.text).toBe('extracted');
    expect(mockGenerateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        contents: 'Extract entry:\n\nsnippet',
      }),
    );
  });

  /**
   * @testType Unit Test
   * @target GeminiAIProvider.deriveHabitMemory
   * @description Verifies parsing of structured habit insights including topics, frequency, tone, and writing habits from journal entries.
   */
  it('should derive habit memory with writing habits', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        topics: ['a'],
        frequency: 'daily',
        tone: 'sad',
        writingHabits: {
          structure: 'bullet points',
          depth: 'concise',
          timing: 'late night',
          vocabulary: 'casual',
        },
      }),
    });
    const sampleEntries: IEntry[] = [{ text: 'entry 1' } as any];
    const result = await provider.deriveHabitMemory(sampleEntries);
    expect(result.topics).toEqual(['a']);
    expect(result.frequency).toBe('daily');
    expect(result.tone).toBe('sad');
    expect(result.writingHabits).toEqual({
      structure: 'bullet points',
      depth: 'concise',
      timing: 'late night',
      vocabulary: 'casual',
    });
  });

  /**
   * @testType Unit Test
   * @target GeminiAIProvider.generateSummary
   * @description Verifies that valid natural text produces a summary while programming code blocks are rejected.
   */
  it('should generate summary for valid text and skip code', async () => {
    mockGenerateContent.mockResolvedValueOnce({ text: 'A short summary.' });
    const longJournal = 'Today was a wonderful morning where I walked through the park, watched the sunrise, and reflected deeply on my personal growth and ongoing creative aspirations.';
    const res = await provider.generateSummary(longJournal);
    expect(res).toBe('A short summary.');
    expect(mockGenerateContent).toHaveBeenCalled();

    mockGenerateContent.mockClear();
    const codeSnippet = '```typescript\nimport React from "react";\nconst x = 1;\n```';
    const codeRes = await provider.generateSummary(codeSnippet);
    expect(codeRes).toBe('');
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  /**
   * @testType Unit Test
   * @target GeminiAIProvider.processChatTurn
   * @description Verifies processing of a chat turn returning both assistant reply text and extracted entry draft.
   */
  it('should process chat turn', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({ replyText: 'Hi', extractedDraft: 'draft text' }),
    });
    const res = await provider.processChatTurn([], 'hello', []);
    expect(res.replyText).toBe('Hi');
    expect(res.extractedDraft).toBe('draft text');
    expect(mockGenerateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gemini-3.6-flash',
        config: expect.objectContaining({
          systemInstruction: 'Companion system prompt',
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingBudget: 0 },
          httpOptions: { retryOptions: { attempts: 1 } },
        }),
      }),
    );
  });

  it('forwards optional generation parameters and omits undefined ones', async () => {
    testConfig.tasks.processChatTurn.temperature = 0.4;
    testConfig.tasks.processChatTurn.topP = 0.9;
    testConfig.tasks.processChatTurn.maxOutputTokens = 512;
    testConfig.tasks.processChatTurn.stopSequences = ['STOP'];
    testConfig.tasks.processChatTurn.timeoutMs = 5000;
    testConfig.tasks.processChatTurn.maxRetries = 2;
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({ replyText: 'Ok' }),
    });

    await provider.processChatTurn([], 'test', []);

    expect(mockGenerateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        config: expect.objectContaining({
          temperature: 0.4,
          topP: 0.9,
          maxOutputTokens: 512,
          stopSequences: ['STOP'],
          httpOptions: { timeout: 5000, retryOptions: { attempts: 3 } },
        }),
      }),
    );

    mockGenerateContent.mockClear();
    mockGenerateContent.mockResolvedValueOnce({ text: 'extracted' });
    await provider.extractContext('snippet');
    const sentConfig = mockGenerateContent.mock.calls[0][0].config;
    expect(sentConfig.temperature).toBeUndefined();
    expect(sentConfig.topP).toBeUndefined();
    expect(sentConfig.maxOutputTokens).toBeUndefined();
    expect(sentConfig.stopSequences).toBeUndefined();
    expect(sentConfig.httpOptions).toBeUndefined();
  });
});
