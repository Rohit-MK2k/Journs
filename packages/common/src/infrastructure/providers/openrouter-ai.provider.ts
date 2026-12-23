import { Logger, Inject, Injectable } from '@nestjs/common';
import { AIProvider } from '../../interfaces/ai-provider.interface';
import {
  IChatSession,
  IChatResponse,
  IEntryDraft,
  IHabitMemory,
  IEntry,
  IChatMessage,
  IChatTurnResponse,
} from '../../interfaces/contracts';
import {
  AI_CONFIG_TOKEN,
  AIConfig,
  ResolvedAITaskConfig,
  renderPromptTemplate,
  resolveTaskConfig,
} from '../config';
import { shouldSummarize } from '../../utils/summarization.util';

const OPENROUTER_DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';
const OPENROUTER_DEFAULT_MODEL = 'google/gemini-2.5-flash';

export interface OpenRouterProviderOptions {
  apiKey: string;
  baseUrl?: string;
  defaultModel?: string;
  chatTurnModel?: string;
}

interface OpenRouterMessage {
  role: 'system' | 'user';
  content: string;
}

interface OpenRouterChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
}

@Injectable()
export class OpenRouterAIProvider implements AIProvider {
  private readonly logger = new Logger(OpenRouterAIProvider.name);
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly chatTurnModel: string;

  constructor(
    @Inject(AI_CONFIG_TOKEN) private readonly aiConfig: AIConfig,
    options: OpenRouterProviderOptions,
  ) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl || OPENROUTER_DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.defaultModel = options.defaultModel || OPENROUTER_DEFAULT_MODEL;
    this.chatTurnModel = options.chatTurnModel || this.defaultModel;
  }

  private buildRequestBody(
    model: string,
    task: ResolvedAITaskConfig,
    userContent: string,
    systemInstruction?: string,
  ): Record<string, unknown> {
    const messages: OpenRouterMessage[] = [];
    if (systemInstruction !== undefined) {
      messages.push({ role: 'system', content: systemInstruction });
    }
    messages.push({ role: 'user', content: userContent });

    const body: Record<string, unknown> = {
      model,
      messages,
    };

    if (task.temperature !== undefined) {
      body.temperature = task.temperature;
    }
    if (task.topP !== undefined) {
      body.top_p = task.topP;
    }
    if (task.maxOutputTokens !== undefined) {
      body.max_tokens = task.maxOutputTokens;
    }
    if (task.stopSequences !== undefined) {
      body.stop = task.stopSequences;
    }
    if (task.responseFormat === 'json') {
      body.response_format = { type: 'json_object' };
    }

    return body;
  }

  private async requestCompletion(
    model: string,
    task: ResolvedAITaskConfig,
    userContent: string,
    systemInstruction?: string,
  ): Promise<string> {
    const url = `${this.baseUrl}/chat/completions`;
    const body = JSON.stringify(this.buildRequestBody(model, task, userContent, systemInstruction));
    const maxAttempts = (task.maxRetries ?? 0) + 1;

    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const init: RequestInit = {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
          },
          body,
        };

        if (task.timeoutMs !== undefined) {
          init.signal = AbortSignal.timeout(task.timeoutMs);
        }

        const response = await fetch(url, init);
        if (!response.ok) {
          const errorText = await response.text().catch(() => '');
          throw new Error(
            `OpenRouter API error (${response.status}): ${errorText || response.statusText}`,
          );
        }

        const data = (await response.json()) as OpenRouterChatCompletionResponse;
        return data.choices?.[0]?.message?.content ?? '';
      } catch (err) {
        lastError = err;
        if (attempt < maxAttempts) {
          this.logger.warn(
            `OpenRouter request attempt ${attempt}/${maxAttempts} failed; retrying`,
          );
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async summarize(text: string): Promise<string> {
    return this.generateSummary(text);
  }

  async chat(session: IChatSession, message: string): Promise<IChatResponse> {
    const task = resolveTaskConfig(this.aiConfig, 'chat');
    const habitMemory = session.habitMemory;
    const habitsInfo = habitMemory?.writingHabits
      ? `\nUser's Writing Habits:
- Structure: ${habitMemory.writingHabits.structure}
- Depth: ${habitMemory.writingHabits.depth}
- Timing: ${habitMemory.writingHabits.timing}
- Vocabulary: ${habitMemory.writingHabits.vocabulary}
Adapt your response length, cadence, and formatting style to mirror the user's natural habits.`
      : '';

    const systemInstruction = task.systemPrompt
      ? renderPromptTemplate(task.systemPrompt, {
          topics: habitMemory?.topics ? habitMemory.topics.join(', ') : 'general',
          frequency: habitMemory?.frequency || 'regular',
          tone: habitMemory?.tone || 'calm',
          habitsInfo,
        })
      : undefined;

    const text = await this.requestCompletion(
      this.defaultModel,
      task,
      message,
      systemInstruction,
    );

    return {
      message: text || '...',
      extractedDraft: undefined,
    };
  }

  async extractContext(conversationSnippet: string): Promise<IEntryDraft> {
    const task = resolveTaskConfig(this.aiConfig, 'extractContext');
    const contents = task.promptTemplate
      ? renderPromptTemplate(task.promptTemplate, { conversationSnippet })
      : conversationSnippet;

    const text = await this.requestCompletion(
      this.defaultModel,
      task,
      contents,
      task.systemPrompt,
    );

    return {
      text: text || '',
    };
  }

  async deriveHabitMemory(entries: IEntry[]): Promise<Omit<IHabitMemory, 'uid' | 'updatedAt'>> {
    const task = resolveTaskConfig(this.aiConfig, 'deriveHabitMemory');
    const textCorpus = entries
      .map((e, idx) => {
        const timeStr = e.createdAt
          ? new Date(e.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : 'Unknown time';
        const wordCount = (e.text || '').trim().split(/\s+/).filter(Boolean).length;
        return `[Entry ${idx + 1} | Time: ${timeStr} | Words: ${wordCount}]\n${e.text}`;
      })
      .join('\n\n---\n\n');

    const prompt = task.promptTemplate
      ? renderPromptTemplate(task.promptTemplate, { textCorpus })
      : textCorpus;

    const text = await this.requestCompletion(
      this.defaultModel,
      task,
      prompt,
      task.systemPrompt,
    );

    try {
      const parsed = JSON.parse(text || '{}');
      return {
        topics: Array.isArray(parsed.topics) ? parsed.topics : [],
        frequency: parsed.frequency || 'unknown',
        tone: parsed.tone || 'neutral',
        writingHabits: parsed.writingHabits
          ? {
              structure: parsed.writingHabits.structure || 'Free-flowing paragraphs',
              depth: parsed.writingHabits.depth || 'Standard entries',
              timing: parsed.writingHabits.timing || 'Flexible',
              vocabulary: parsed.writingHabits.vocabulary || 'Natural',
            }
          : undefined,
      };
    } catch (e) {
      this.logger.error('Failed to parse habit memory JSON', e);
      return { topics: [], frequency: 'unknown', tone: 'neutral' };
    }
  }

  async extractSemanticChips(query: string, documentText: string): Promise<string[]> {
    const task = resolveTaskConfig(this.aiConfig, 'extractSemanticChips');
    const prompt = task.promptTemplate
      ? renderPromptTemplate(task.promptTemplate, { query, documentText })
      : documentText;

    try {
      const text = await this.requestCompletion(
        this.defaultModel,
        task,
        prompt,
        task.systemPrompt,
      );
      return text.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3);
    } catch (e) {
      this.logger.error('Failed to extract semantic chips', e);
      return ['semantic', 'match', query.split(' ')[0] || 'result'];
    }
  }

  async generateSummary(text: string): Promise<string> {
    if (!shouldSummarize(text)) {
      return '';
    }

    const task = resolveTaskConfig(this.aiConfig, 'summarize');
    try {
      const result = (
        await this.requestCompletion(this.defaultModel, task, text, task.systemPrompt)
      ).trim();
      return result === 'No summary generated.' ? '' : result;
    } catch (e) {
      this.logger.error('Failed to generate summary', e);
      return '';
    }
  }

  async processChatTurn(
    history: IChatMessage[],
    newText: string,
    contextEntries: IEntry[],
  ): Promise<IChatTurnResponse> {
    const task = resolveTaskConfig(this.aiConfig, 'processChatTurn');
    const contextString = contextEntries.length
      ? `Relevant past journal entries context:\n${contextEntries.map((e, i) => `[Entry ${i + 1}]: ${e.text}`).join('\n\n')}\n\n`
      : 'No specific relevant past entries.\n\n';

    const historyString = history.length
      ? `Conversation History:\n${history.map((m) => `${m.role.toUpperCase()}: ${(m as any).content || (m as any).text}`).join('\n')}\n\n`
      : '';

    const prompt = task.promptTemplate
      ? renderPromptTemplate(task.promptTemplate, { contextString, historyString, newText })
      : `${contextString}${historyString}USER: ${newText}`;

    try {
      const text = await this.requestCompletion(
        this.chatTurnModel,
        task,
        prompt,
        task.systemPrompt,
      );
      const parsed = JSON.parse(text || '{}');
      return {
        replyText: parsed.replyText || 'I understand.',
        extractedDraft: parsed.extractedDraft || undefined,
      };
    } catch (e) {
      this.logger.error('Failed to process chat turn', e);
      return { replyText: 'Sorry, I am having trouble processing that.' };
    }
  }
}
