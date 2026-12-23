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
import { GoogleGenAI } from '@google/genai';
import { Logger, Inject, Injectable } from '@nestjs/common';
import { shouldSummarize } from '../../utils/summarization.util';

const GEMINI_DEFAULT_MODEL = 'gemini-3.6-flash';
const GEMINI_CHAT_TURN_MODEL = 'gemini-3.5-flash-lite';

@Injectable()
export class GeminiAIProvider implements AIProvider {
  private readonly logger = new Logger(GeminiAIProvider.name);

  constructor(
    @Inject('GENAI_CLIENT') private readonly ai: GoogleGenAI,
    @Inject(AI_CONFIG_TOKEN) private readonly aiConfig: AIConfig,
  ) {}

  private buildRequestConfig(task: ResolvedAITaskConfig, systemInstruction?: string): Record<string, any> {
    const config: Record<string, any> = {
      thinkingConfig: { thinkingBudget: 0 },
    };

    if (systemInstruction !== undefined) {
      config.systemInstruction = systemInstruction;
    }
    if (task.temperature !== undefined) {
      config.temperature = task.temperature;
    }
    if (task.topP !== undefined) {
      config.topP = task.topP;
    }
    if (task.maxOutputTokens !== undefined) {
      config.maxOutputTokens = task.maxOutputTokens;
    }
    if (task.stopSequences !== undefined) {
      config.stopSequences = task.stopSequences;
    }
    if (task.responseFormat === 'json') {
      config.responseMimeType = 'application/json';
    }

    const httpOptions: Record<string, any> = {};
    if (task.timeoutMs !== undefined) {
      httpOptions.timeout = task.timeoutMs;
    }
    if (task.maxRetries !== undefined) {
      httpOptions.retryOptions = { attempts: task.maxRetries + 1 };
    }
    if (Object.keys(httpOptions).length > 0) {
      config.httpOptions = httpOptions;
    }

    return config;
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

    const response = await this.ai.models.generateContent({
      model: GEMINI_DEFAULT_MODEL,
      contents: message,
      config: this.buildRequestConfig(task, systemInstruction),
    });

    return {
      message: response.text || '...',
      extractedDraft: undefined,
    };
  }

  async extractContext(conversationSnippet: string): Promise<IEntryDraft> {
    const task = resolveTaskConfig(this.aiConfig, 'extractContext');
    const contents = task.promptTemplate
      ? renderPromptTemplate(task.promptTemplate, { conversationSnippet })
      : conversationSnippet;

    const response = await this.ai.models.generateContent({
      model: GEMINI_DEFAULT_MODEL,
      contents,
      config: this.buildRequestConfig(task, task.systemPrompt),
    });

    return {
      text: response.text || '',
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

    const response = await this.ai.models.generateContent({
      model: GEMINI_DEFAULT_MODEL,
      contents: prompt,
      config: this.buildRequestConfig(task, task.systemPrompt),
    });

    try {
      const parsed = JSON.parse(response.text || '{}');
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
      const response = await this.ai.models.generateContent({
        model: GEMINI_DEFAULT_MODEL,
        contents: prompt,
        config: this.buildRequestConfig(task, task.systemPrompt),
      });
      const text = response.text || '';
      return text.split(',').map(s => s.trim()).filter(Boolean).slice(0, 3);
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
      const response = await this.ai.models.generateContent({
        model: GEMINI_DEFAULT_MODEL,
        contents: text,
        config: this.buildRequestConfig(task, task.systemPrompt),
      });
      const result = response.text?.trim() || '';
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
      ? `Conversation History:\n${history.map(m => `${m.role.toUpperCase()}: ${(m as any).content || (m as any).text}`).join('\n')}\n\n`
      : '';

    const prompt = task.promptTemplate
      ? renderPromptTemplate(task.promptTemplate, { contextString, historyString, newText })
      : `${contextString}${historyString}USER: ${newText}`;

    try {
      const response = await this.ai.models.generateContent({
        model: GEMINI_CHAT_TURN_MODEL,
        contents: prompt,
        config: this.buildRequestConfig(task, task.systemPrompt),
      });

      const parsed = JSON.parse(response.text || '{}');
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
