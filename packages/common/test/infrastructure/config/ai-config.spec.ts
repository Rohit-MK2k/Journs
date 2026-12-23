import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  AIConfig,
  loadAIConfig,
  renderPromptTemplate,
  resolveTaskConfig,
  validateAIConfig,
} from '../../../src/infrastructure/config/ai-config';

const makeValidConfig = (overrides: Record<string, unknown> = {}): AIConfig => ({
  activeProvider: 'gemini',
  defaults: {
    temperature: 0.7,
    responseFormat: 'text',
  },
  tasks: {
    summarize: { systemPrompt: 'Summarize this.' },
    chat: { systemPrompt: 'Chat: {{topics}} {{tone}}' },
    processChatTurn: {
      responseFormat: 'json',
      maxRetries: 0,
      systemPrompt: 'Companion',
      promptTemplate: '{{contextString}}{{historyString}}USER: {{newText}}',
    },
    extractContext: { promptTemplate: 'Extract: {{conversationSnippet}}' },
    deriveHabitMemory: { responseFormat: 'json', promptTemplate: '{{textCorpus}}' },
    extractSemanticChips: { promptTemplate: '{{query}} | {{documentText}}' },
  },
  ...overrides,
});

describe('ai-config', () => {
  const originalEnv = process.env.AI_CONFIG_PATH;
  const tempFiles: string[] = [];

  const writeTempConfig = (content: string): string => {
    const filePath = path.join(os.tmpdir(), `journ-ai-config-${Date.now()}-${Math.random()}.json`);
    fs.writeFileSync(filePath, content, 'utf-8');
    tempFiles.push(filePath);
    return filePath;
  };

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.AI_CONFIG_PATH;
    } else {
      process.env.AI_CONFIG_PATH = originalEnv;
    }
    while (tempFiles.length > 0) {
      const file = tempFiles.pop()!;
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
      }
    }
  });

  it('loads the repository config/ai.config.json cleanly', () => {
    const repoConfigPath = path.resolve(__dirname, '../../../../../config/ai.config.json');
    const config = loadAIConfig(repoConfigPath);
    expect(config.activeProvider).toBe('gemini');
    expect(config.defaults.temperature).toBe(0.7);
    expect(config.defaults.topP).toBe(1);
    expect(config.defaults.maxOutputTokens).toBe(1024);
    expect(config.defaults.timeoutMs).toBe(30000);
    expect(config.defaults.maxRetries).toBe(2);
    expect(config.defaults.responseFormat).toBe('text');
    expect(config.tasks.processChatTurn.maxRetries).toBe(0);
    expect(config.tasks.processChatTurn.responseFormat).toBe('json');
    expect(config.tasks.summarize.systemPrompt).toContain('journal summarization assistant');
    expect((config.defaults as any).model).toBeUndefined();
    expect((config.defaults as any).providerOptions).toBeUndefined();
    expect((config.defaults as any).topK).toBeUndefined();
  });

  it('respects AI_CONFIG_PATH environment variable', () => {
    const custom = makeValidConfig();
    custom.defaults.temperature = 0.3;
    process.env.AI_CONFIG_PATH = writeTempConfig(JSON.stringify(custom));

    const loaded = loadAIConfig();
    expect(loaded.defaults.temperature).toBe(0.3);
  });

  it('accepts openrouter as activeProvider', () => {
    const cfg = makeValidConfig({ activeProvider: 'openrouter' });
    expect(validateAIConfig(cfg).activeProvider).toBe('openrouter');
  });

  it('throws descriptive error when config file is missing', () => {
    const missingPath = path.join(os.tmpdir(), 'does-not-exist-ai-config.json');
    expect(() => loadAIConfig(missingPath)).toThrow(/Failed to read AI config file/);
  });

  it('throws descriptive error when JSON is malformed', () => {
    const badPath = writeTempConfig('{ invalid json');
    expect(() => loadAIConfig(badPath)).toThrow(/Failed to parse AI config JSON/);
  });

  it('merges defaults with per-task overrides and leaves omitted optionals undefined', () => {
    const config = makeValidConfig();
    config.defaults.stopSequences = ['END'];
    const resolvedSummarize = resolveTaskConfig(config, 'summarize');
    expect(resolvedSummarize.temperature).toBe(0.7);
    expect(resolvedSummarize.topP).toBeUndefined();
    expect(resolvedSummarize.maxOutputTokens).toBeUndefined();
    expect(resolvedSummarize.stopSequences).toEqual(['END']);
    expect(resolvedSummarize.timeoutMs).toBeUndefined();
    expect(resolvedSummarize.responseFormat).toBe('text');

    const resolvedChatTurn = resolveTaskConfig(config, 'processChatTurn');
    expect(resolvedChatTurn.temperature).toBe(0.7);
    expect(resolvedChatTurn.maxRetries).toBe(0);
    expect(resolvedChatTurn.responseFormat).toBe('json');
  });

  it('renders prompt templates with missing vars as empty string and literal $ sequences', () => {
    const rendered = renderPromptTemplate('Q: {{query}} | Body: {{body}} | Opt: {{missing}}', {
      query: '$& price $$10',
      body: 'Hello $1',
    });
    expect(rendered).toBe('Q: $& price $$10 | Body: Hello $1 | Opt: ');
  });

  it.each([
    ['missing activeProvider', () => {
      const cfg = makeValidConfig() as any;
      delete cfg.activeProvider;
      return cfg;
    }, /activeProvider must be one of gemini, openrouter/],
    ['unsupported activeProvider', () => {
      const cfg = makeValidConfig() as any;
      cfg.activeProvider = 'openai';
      return cfg;
    }, /activeProvider must be one of gemini, openrouter/],
    ['missing task', () => {
      const cfg = makeValidConfig() as any;
      delete cfg.tasks.chat;
      return cfg;
    }, /missing required task 'chat'/],
    ['temperature > 2', () => {
      const cfg = makeValidConfig();
      cfg.defaults.temperature = 2.5;
      return cfg;
    }, /defaults\.temperature/],
    ['topP < 0', () => {
      const cfg = makeValidConfig();
      cfg.defaults.topP = -0.1;
      return cfg;
    }, /defaults\.topP/],
    ['maxOutputTokens non-integer', () => {
      const cfg = makeValidConfig();
      cfg.defaults.maxOutputTokens = 12.5;
      return cfg;
    }, /defaults\.maxOutputTokens/],
    ['stopSequences with empty string', () => {
      const cfg = makeValidConfig();
      cfg.tasks.chat.stopSequences = [''];
      return cfg;
    }, /tasks\.chat\.stopSequences/],
    ['timeoutMs <= 0', () => {
      const cfg = makeValidConfig();
      cfg.defaults.timeoutMs = 0;
      return cfg;
    }, /defaults\.timeoutMs/],
    ['maxRetries < 0', () => {
      const cfg = makeValidConfig();
      cfg.tasks.processChatTurn.maxRetries = -1;
      return cfg;
    }, /tasks\.processChatTurn\.maxRetries/],
    ['unknown responseFormat', () => {
      const cfg = makeValidConfig() as any;
      cfg.defaults.responseFormat = 'xml';
      return cfg;
    }, /defaults\.responseFormat/],
  ])('rejects invalid config: %s', (_, build, expectedError) => {
    expect(() => validateAIConfig(build())).toThrow(expectedError);
  });
});
