import * as path from 'path';
import * as dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { loadAIConfig } from '../../../src/infrastructure/config/ai-config';
import { createAIProvider } from '../../../src/infrastructure/providers/ai-provider.factory';
import { AIProvider, IChatSession, IEntry } from '../../../src/interfaces';

function loadRootEnv(): void {
  dotenv.config({ path: path.resolve(__dirname, '../../../../../.env') });
}

const SAMPLE_LONG_ENTRY =
  'Today was a busy but rewarding day at work. I wrapped up a difficult architecture review with the team, took a long walk in the evening to clear my head, and felt much calmer afterward. I realized I need to protect more quiet focus time tomorrow morning.';

const SAMPLE_SHORT_ENTRY = 'Just a quick note today.';

const SAMPLE_ENTRIES: IEntry[] = [
  {
    id: 'smoke-1',
    uid: 'smoke-user',
    text: SAMPLE_LONG_ENTRY,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
];

const SAMPLE_SESSION: IChatSession = {
  id: 'smoke-session',
  uid: 'smoke-user',
  startedAt: new Date(),
  habitMemory: {
    uid: 'smoke-user',
    updatedAt: new Date(),
    topics: ['work', 'focus'],
    frequency: 'daily',
    tone: 'calm',
  },
};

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

describe('AIProvider live smoke test', () => {
  let activeProviderName: string;
  let ai: AIProvider;

  beforeAll(() => {
    loadRootEnv();
    const aiConfig = loadAIConfig();
    activeProviderName = aiConfig.activeProvider;
    const genAiClient =
      aiConfig.activeProvider === 'gemini'
        ? createGenAiClient()
        : ({ models: {} } as unknown as GoogleGenAI);
    ai = createAIProvider({ aiConfig, genAiClient });
  });

  it('TC-1: summarize returns a non-empty summary for an entry > 20 words', async () => {
    const res = await ai.summarize(SAMPLE_LONG_ENTRY);
    expect(typeof res).toBe('string');
    expect(res.trim().length).toBeGreaterThan(0);
    expect(res.trim()).not.toBe('No summary generated.');
  });

  it('TC-2: summarize skips short text (<= 20 words) and returns empty string', async () => {
    const res = await ai.summarize(SAMPLE_SHORT_ENTRY);
    expect(res).toBe('');
  });

  it('TC-3: chat returns a non-empty non-placeholder reply', async () => {
    const res = await ai.chat(SAMPLE_SESSION, 'I felt stressed during my meeting today.');
    expect(typeof res.message).toBe('string');
    expect(res.message.trim().length).toBeGreaterThan(0);
    expect(res.message.trim()).not.toBe('...');
  });

  it('TC-4: processChatTurn returns a non-fallback replyText', async () => {
    const res = await ai.processChatTurn(
      [],
      'Today I decided to start taking short morning walks before checking emails.',
      SAMPLE_ENTRIES,
    );
    expect(typeof res.replyText).toBe('string');
    expect(res.replyText.trim().length).toBeGreaterThan(0);
    expect(res.replyText).not.toBe('Sorry, I am having trouble processing that.');
  });

  it('TC-5: extractContext returns non-empty entry text', async () => {
    const res = await ai.extractContext(
      'User: I finally finished my side project prototype tonight and felt proud.',
    );
    expect(typeof res.text).toBe('string');
    expect(res.text.trim().length).toBeGreaterThan(0);
  });

  it('TC-6: deriveHabitMemory returns non-empty topics and non-default frequency/tone', async () => {
    const res = await ai.deriveHabitMemory(SAMPLE_ENTRIES);
    expect(Array.isArray(res.topics)).toBe(true);
    expect(res.topics.length).toBeGreaterThan(0);
    expect(res.frequency).not.toBe('unknown');
    expect(res.tone).not.toBe('neutral');
  });

  it('TC-7: extractSemanticChips returns 1-3 non-fallback chips', async () => {
    const res = await ai.extractSemanticChips('work stress focus', SAMPLE_LONG_ENTRY);
    expect(Array.isArray(res)).toBe(true);
    expect(res.length).toBeGreaterThan(0);
    expect(res.length).toBeLessThanOrEqual(3);
    const isFallback = res.length === 3 && res[0] === 'semantic' && res[1] === 'match';
    expect(isFallback).toBe(false);
    expect(activeProviderName).toBeTruthy();
  });
});
