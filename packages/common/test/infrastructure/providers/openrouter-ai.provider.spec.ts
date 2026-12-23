import { OpenRouterAIProvider } from '../../../src/infrastructure/providers/openrouter-ai.provider';
import { AIConfig } from '../../../src/infrastructure/config/ai-config';
import { IChatSession, IEntry } from '../../../src/interfaces';

const createTestConfig = (): AIConfig => ({
  activeProvider: 'openrouter',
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

const mockOpenRouterResponse = (content: string) =>
  Promise.resolve({
    ok: true,
    status: 200,
    statusText: 'OK',
    json: async () => ({ choices: [{ message: { content } }] }),
    text: async () => content,
  } as Response);

describe('OpenRouterAIProvider', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;
  let testConfig: AIConfig;
  let provider: OpenRouterAIProvider;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    testConfig = createTestConfig();
    provider = new OpenRouterAIProvider(testConfig, {
      apiKey: 'sk-or-test-key',
      baseUrl: 'https://openrouter.ai/api/v1/',
      defaultModel: 'google/gemini-2.5-flash',
      chatTurnModel: 'openai/gpt-4o-mini',
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('summarizes text with >20 words and skips short or code text', async () => {
    fetchMock.mockImplementationOnce(() => mockOpenRouterResponse('concise summary'));
    const longJournal =
      'Today was a wonderful morning where I walked through the park, watched the sunrise, and reflected deeply on my personal growth and ongoing creative aspirations.';

    const result = await provider.summarize(longJournal);
    expect(result).toBe('concise summary');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer sk-or-test-key');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('google/gemini-2.5-flash');
    expect(body.messages).toEqual([
      { role: 'system', content: 'Summarize the journal entry.' },
      { role: 'user', content: longJournal },
    ]);

    fetchMock.mockClear();
    expect(await provider.generateSummary('Too short to summarize.')).toBe('');
    expect(await provider.generateSummary('```ts\nconst x = 1;\n```')).toBe('');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('generates chat response using rendered habit memory system prompt', async () => {
    fetchMock.mockImplementationOnce(() => mockOpenRouterResponse('hello there'));
    const session: IChatSession = {
      id: 's1',
      uid: 'u1',
      startedAt: new Date(),
      habitMemory: {
        uid: 'u1',
        updatedAt: new Date(),
        topics: ['work', 'health'],
        frequency: 'daily',
        tone: 'calm',
      },
    };

    const result = await provider.chat(session, 'hi');
    expect(result.message).toBe('hello there');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.messages[0]).toEqual({
      role: 'system',
      content: 'Topics: work, health\nFrequency: daily\nTone: calm',
    });
    expect(body.messages[1]).toEqual({ role: 'user', content: 'hi' });
  });

  it('extracts context using prompt template', async () => {
    fetchMock.mockImplementationOnce(() => mockOpenRouterResponse('extracted entry'));
    const result = await provider.extractContext('snippet');
    expect(result).toEqual({ text: 'extracted entry' });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.messages).toEqual([{ role: 'user', content: 'Extract entry:\n\nsnippet' }]);
  });

  it('derives habit memory and falls back safely on malformed JSON', async () => {
    const sampleEntries: IEntry[] = [{ text: 'entry 1' } as any];
    fetchMock.mockImplementationOnce(() =>
      mockOpenRouterResponse(
        JSON.stringify({
          topics: ['focus'],
          frequency: 'daily',
          tone: 'reflective',
          writingHabits: {
            structure: 'paragraphs',
            depth: 'medium',
            timing: 'evening',
            vocabulary: 'direct',
          },
        }),
      ),
    );

    const parsed = await provider.deriveHabitMemory(sampleEntries);
    expect(parsed.topics).toEqual(['focus']);
    expect(parsed.writingHabits?.timing).toBe('evening');

    fetchMock.mockImplementationOnce(() => mockOpenRouterResponse('not-json'));
    const fallback = await provider.deriveHabitMemory(sampleEntries);
    expect(fallback).toEqual({ topics: [], frequency: 'unknown', tone: 'neutral' });
  });

  it('extracts semantic chips and falls back on request error', async () => {
    fetchMock.mockImplementationOnce(() => mockOpenRouterResponse('work, stress, focus, extra'));
    const chips = await provider.extractSemanticChips('work stress', 'long journal entry');
    expect(chips).toEqual(['work', 'stress', 'focus']);

    fetchMock.mockRejectedValueOnce(new Error('network failure'));
    const fallback = await provider.extractSemanticChips('work stress', 'long journal entry');
    expect(fallback).toEqual(['semantic', 'match', 'work']);
  });

  it('processes chat turn using chatTurnModel and handles invalid JSON safely', async () => {
    fetchMock.mockImplementationOnce(() =>
      mockOpenRouterResponse(JSON.stringify({ replyText: 'Hi', extractedDraft: 'draft' })),
    );
    const res = await provider.processChatTurn([], 'hello', []);
    expect(res).toEqual({ replyText: 'Hi', extractedDraft: 'draft' });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.model).toBe('openai/gpt-4o-mini');
    expect(body.response_format).toEqual({ type: 'json_object' });

    fetchMock.mockImplementationOnce(() => mockOpenRouterResponse('{bad json'));
    const fallback = await provider.processChatTurn([], 'hello', []);
    expect(fallback).toEqual({ replyText: 'Sorry, I am having trouble processing that.' });
  });

  it('maps optional config parameters, omits undefined ones, and enforces maxRetries', async () => {
    testConfig.tasks.extractContext.temperature = 0.2;
    testConfig.tasks.extractContext.topP = 0.8;
    testConfig.tasks.extractContext.maxOutputTokens = 256;
    testConfig.tasks.extractContext.stopSequences = ['END'];
    testConfig.tasks.extractContext.timeoutMs = 5000;
    testConfig.tasks.extractContext.maxRetries = 2;

    const timeoutSpy = jest.spyOn(AbortSignal, 'timeout');
    fetchMock
      .mockRejectedValueOnce(new Error('transient 1'))
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        text: async () => 'boom',
      } as Response)
      .mockImplementationOnce(() => mockOpenRouterResponse('ok after retries'));

    const res = await provider.extractContext('retry test');
    expect(res.text).toBe('ok after retries');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(timeoutSpy).toHaveBeenCalledWith(5000);

    const configuredBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(configuredBody.temperature).toBe(0.2);
    expect(configuredBody.top_p).toBe(0.8);
    expect(configuredBody.max_tokens).toBe(256);
    expect(configuredBody.stop).toEqual(['END']);
    expect(configuredBody.response_format).toBeUndefined();

    // Omitted optionals are not sent
    fetchMock.mockClear();
    fetchMock.mockImplementationOnce(() => mockOpenRouterResponse('clean'));
    await provider.chat(
      { id: 's1', uid: 'u1', startedAt: new Date() },
      'hello',
    );
    const defaultBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(defaultBody.temperature).toBeUndefined();
    expect(defaultBody.top_p).toBeUndefined();
    expect(defaultBody.max_tokens).toBeUndefined();
    expect(defaultBody.stop).toBeUndefined();
    expect(defaultBody.response_format).toBeUndefined();
  });

  it('respects maxRetries: 0 as a single attempt', async () => {
    fetchMock.mockRejectedValueOnce(new Error('fail once'));
    const res = await provider.processChatTurn([], 'hello', []);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ replyText: 'Sorry, I am having trouble processing that.' });
  });
});
