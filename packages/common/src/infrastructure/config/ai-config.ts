import * as fs from 'fs';
import * as path from 'path';

export const AI_CONFIG_TOKEN = 'AI_CONFIG';

export const SUPPORTED_AI_PROVIDERS = ['gemini', 'openrouter'] as const;
export type AIProviderName = (typeof SUPPORTED_AI_PROVIDERS)[number];

export const REQUIRED_AI_TASKS = [
  'summarize',
  'chat',
  'processChatTurn',
  'extractContext',
  'deriveHabitMemory',
  'extractSemanticChips',
] as const;

export type AITaskName = (typeof REQUIRED_AI_TASKS)[number];

export type AIResponseFormat = 'text' | 'json';

export interface AIGenerationSettings {
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  stopSequences?: string[];
  timeoutMs?: number;
  maxRetries?: number;
  responseFormat?: AIResponseFormat;
}

export interface AITaskConfig extends AIGenerationSettings {
  systemPrompt?: string;
  promptTemplate?: string;
}

export interface AIConfig {
  activeProvider: AIProviderName;
  defaults: AIGenerationSettings;
  tasks: Record<AITaskName, AITaskConfig>;
}

export interface ResolvedAITaskConfig {
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  stopSequences?: string[];
  timeoutMs?: number;
  maxRetries?: number;
  responseFormat: AIResponseFormat;
  systemPrompt?: string;
  promptTemplate?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateGenerationSettings(obj: Record<string, unknown>, context: string): void {
  if (obj.temperature !== undefined) {
    if (
      typeof obj.temperature !== 'number' ||
      !Number.isFinite(obj.temperature) ||
      obj.temperature < 0 ||
      obj.temperature > 2
    ) {
      throw new Error(`Invalid AI config: ${context}.temperature must be a number between 0 and 2`);
    }
  }

  if (obj.topP !== undefined) {
    if (
      typeof obj.topP !== 'number' ||
      !Number.isFinite(obj.topP) ||
      obj.topP < 0 ||
      obj.topP > 1
    ) {
      throw new Error(`Invalid AI config: ${context}.topP must be a number between 0 and 1`);
    }
  }

  if (obj.maxOutputTokens !== undefined) {
    if (
      typeof obj.maxOutputTokens !== 'number' ||
      !Number.isInteger(obj.maxOutputTokens) ||
      obj.maxOutputTokens < 1
    ) {
      throw new Error(`Invalid AI config: ${context}.maxOutputTokens must be an integer >= 1`);
    }
  }

  if (obj.stopSequences !== undefined) {
    if (
      !Array.isArray(obj.stopSequences) ||
      obj.stopSequences.some((item) => typeof item !== 'string' || item.length === 0)
    ) {
      throw new Error(
        `Invalid AI config: ${context}.stopSequences must be an array of non-empty strings`,
      );
    }
  }

  if (obj.timeoutMs !== undefined) {
    if (typeof obj.timeoutMs !== 'number' || !Number.isInteger(obj.timeoutMs) || obj.timeoutMs <= 0) {
      throw new Error(`Invalid AI config: ${context}.timeoutMs must be a positive integer`);
    }
  }

  if (obj.maxRetries !== undefined) {
    if (typeof obj.maxRetries !== 'number' || !Number.isInteger(obj.maxRetries) || obj.maxRetries < 0) {
      throw new Error(`Invalid AI config: ${context}.maxRetries must be an integer >= 0`);
    }
  }

  if (obj.responseFormat !== undefined) {
    if (obj.responseFormat !== 'text' && obj.responseFormat !== 'json') {
      throw new Error(`Invalid AI config: ${context}.responseFormat must be 'text' or 'json'`);
    }
  }
}

export function validateAIConfig(raw: unknown): AIConfig {
  if (!isPlainObject(raw)) {
    throw new Error('Invalid AI config: root must be a JSON object');
  }

  if (
    typeof raw.activeProvider !== 'string' ||
    !SUPPORTED_AI_PROVIDERS.includes(raw.activeProvider as AIProviderName)
  ) {
    throw new Error(
      `Invalid AI config: activeProvider must be one of ${SUPPORTED_AI_PROVIDERS.join(', ')}`,
    );
  }

  if (!isPlainObject(raw.defaults)) {
    throw new Error('Invalid AI config: defaults must be an object');
  }
  validateGenerationSettings(raw.defaults, 'defaults');

  if (!isPlainObject(raw.tasks)) {
    throw new Error('Invalid AI config: tasks must be an object');
  }

  for (const taskName of REQUIRED_AI_TASKS) {
    const task = raw.tasks[taskName];
    if (!isPlainObject(task)) {
      throw new Error(`Invalid AI config: missing required task '${taskName}'`);
    }
    validateGenerationSettings(task, `tasks.${taskName}`);

    if (task.systemPrompt !== undefined && typeof task.systemPrompt !== 'string') {
      throw new Error(`Invalid AI config: tasks.${taskName}.systemPrompt must be a string`);
    }
    if (task.promptTemplate !== undefined && typeof task.promptTemplate !== 'string') {
      throw new Error(`Invalid AI config: tasks.${taskName}.promptTemplate must be a string`);
    }
  }

  return raw as unknown as AIConfig;
}

export function resolveAIConfigPath(explicitPath?: string): string {
  const configured = explicitPath?.trim() || process.env.AI_CONFIG_PATH?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  const cwdCandidate = path.resolve(process.cwd(), 'config/ai.config.json');
  if (fs.existsSync(cwdCandidate)) {
    return cwdCandidate;
  }
  // Fallback to repo root when invoked from a workspace subdirectory (e.g. packages/common or apps/backend).
  return path.resolve(__dirname, '../../../../../config/ai.config.json');
}

export function loadAIConfig(explicitPath?: string): AIConfig {
  const filePath = resolveAIConfigPath(explicitPath);

  let rawContent: string;
  try {
    rawContent = fs.readFileSync(filePath, 'utf-8');
  } catch (err: any) {
    throw new Error(`Failed to read AI config file at '${filePath}': ${err?.message || err}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawContent);
  } catch (err: any) {
    throw new Error(`Failed to parse AI config JSON at '${filePath}': ${err?.message || err}`);
  }

  return validateAIConfig(parsed);
}

export function resolveTaskConfig(config: AIConfig, taskName: AITaskName): ResolvedAITaskConfig {
  const defaults = config.defaults;
  const task = config.tasks[taskName];

  return {
    temperature: task.temperature ?? defaults.temperature,
    topP: task.topP ?? defaults.topP,
    maxOutputTokens: task.maxOutputTokens ?? defaults.maxOutputTokens,
    stopSequences: task.stopSequences ?? defaults.stopSequences,
    timeoutMs: task.timeoutMs ?? defaults.timeoutMs,
    maxRetries: task.maxRetries ?? defaults.maxRetries,
    responseFormat: task.responseFormat ?? defaults.responseFormat ?? 'text',
    systemPrompt: task.systemPrompt,
    promptTemplate: task.promptTemplate,
  };
}

export function renderPromptTemplate(template: string, vars: Record<string, string | undefined>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? '');
}
