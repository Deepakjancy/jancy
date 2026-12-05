import { GoogleGenAI } from '@google/genai';

export interface LLMJsonRequest {
  systemPrompt: string;
  userPrompt: string;
}

export interface LLMProvider {
  readonly name: string;
  readonly model: string;
  generateJson<T>(req: LLMJsonRequest, validate: (raw: unknown) => T): Promise<{ data: T; providerUsed: string }>;
}

function extractJsonBlock(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(candidate);
}

export class AnthropicProvider implements LLMProvider {
  public readonly name = 'anthropic';
  public readonly model: string;
  private apiKey: string;

  constructor(apiKey: string, model?: string) {
    this.apiKey = apiKey;
    this.model = model || 'claude-sonnet-4-20250514';
  }

  public async generateJson<T>(
    req: LLMJsonRequest,
    validate: (raw: unknown) => T
  ): Promise<{ data: T; providerUsed: string }> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': this.apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: this.model,
            max_tokens: 1200,
            system: `${req.systemPrompt}\nReturn ONLY valid JSON matching the requested schema.`,
            messages: [
              {
                role: 'user',
                content:
                  attempt === 0
                    ? req.userPrompt
                    : `${req.userPrompt}\n\nPrevious response failed JSON schema validation: ${String(lastError)}. Return strictly valid JSON only.`,
              },
            ],
          }),
        });
        if (!res.ok) {
          throw new Error(`Anthropic HTTP ${res.status}`);
        }
        const payload = (await res.json()) as { content?: Array<{ text?: string }> };
        const text = payload.content?.[0]?.text || '{}';
        const parsed = extractJsonBlock(text);
        return { data: validate(parsed), providerUsed: `anthropic/${this.model}` };
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }
}

export class GeminiProvider implements LLMProvider {
  public readonly name = 'gemini';
  public readonly model: string;
  private ai: GoogleGenAI;

  constructor(apiKey: string, model?: string) {
    this.model = model || 'gemini-4-hydrogen';
    this.ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }

  public async generateJson<T>(
    req: LLMJsonRequest,
    validate: (raw: unknown) => T
  ): Promise<{ data: T; providerUsed: string }> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await this.ai.models.generateContent({
          model: this.model,
          contents:
            attempt === 0
              ? req.userPrompt
              : `${req.userPrompt}\n\nRetry: previous output failed schema validation (${String(lastError)}). Return valid JSON only.`,
          config: {
            systemInstruction: `${req.systemPrompt}\nRespond strictly with valid JSON.`,
            responseMimeType: 'application/json',
          },
        });
        const text = response.text || '{}';
        const parsed = extractJsonBlock(text);
        return { data: validate(parsed), providerUsed: `gemini/${this.model}` };
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }
}

export function createLLMProvider(): { provider: LLMProvider | null; status: { activeProvider: string; model: string } } {
  const preferred = (process.env.LLM_PROVIDER || 'auto').toLowerCase();
  const anthropicKey = process.env.ANTHROPIC_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const overrideModel = process.env.LLM_MODEL?.trim();

  if ((preferred === 'anthropic' || preferred === 'auto') && anthropicKey) {
    const p = new AnthropicProvider(anthropicKey, overrideModel);
    return { provider: p, status: { activeProvider: 'Anthropic Claude', model: p.model } };
  }

  if (
    (preferred === 'gemini' || preferred === 'auto') &&
    geminiKey &&
    geminiKey !== 'MY_GEMINI_API_KEY'
  ) {
    const p = new GeminiProvider(geminiKey, overrideModel);
    return { provider: p, status: { activeProvider: 'Google Gemini', model: p.model } };
  }

  return {
    provider: null,
    status: { activeProvider: 'Deterministic Playbook Fallback', model: 'rule-based-v1' },
  };
}
