/**
 * GeminiClient - LLM client backed by Azure OpenAI.
 * Keeps the same generateContent / response.text() interface the agents expect.
 */
import axios from 'axios';
import { settings } from '../config/settings';

export class LLMClient {
  private readonly endpoint: string;
  private readonly deployment: string;
  private readonly apiKey: string;
  private readonly apiVersion: string;

  constructor() {
    if (!settings.azureOpenAIApiKey) {
      throw new Error('AZURE_OPENAI_API_KEY is not set');
    }
    if (!settings.azureOpenAIEndpoint) {
      throw new Error('AZURE_OPENAI_ENDPOINT is not set');
    }
    if (!settings.azureOpenAIDeployment) {
      throw new Error('AZURE_OPENAI_DEPLOYMENT is not set');
    }
    this.apiKey = settings.azureOpenAIApiKey;
    this.endpoint = settings.azureOpenAIEndpoint.replace(/\/$/, '');
    this.deployment = settings.azureOpenAIDeployment;
    this.apiVersion = settings.azureOpenAIApiVersion;
  }

  private buildUrl(): string {
    return `${this.endpoint}/openai/deployments/${encodeURIComponent(this.deployment)}/chat/completions?api-version=${encodeURIComponent(this.apiVersion)}`;
  }

  async generateContent(
    systemPrompt: string,
    userMessage?: string,
    forceJson = false
  ): Promise<{ response: { text: () => string } }> {
    const messages: Array<{ role: string; content: string }> = [];

    if (systemPrompt) {
      messages.push({ role: 'system', content: systemPrompt.trim() });
    }

    const userContent = [
      userMessage?.trim() ?? '',
      forceJson
        ? 'Return ONLY valid JSON. Do not include markdown fences, commentary, or extra keys.'
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    messages.push({ role: 'user', content: userContent || ' ' });

    const body: Record<string, unknown> = {
      messages,
      temperature: settings.agentTemperature,
      max_tokens: settings.agentMaxTokens,
    };

    if (forceJson) {
      body.response_format = { type: 'json_object' };
    }

    const url = this.buildUrl();
    const maxAttempts = 4;
    let lastError: unknown;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const res = await axios.post(url, body, {
          timeout: settings.agentTimeout,
          headers: {
            'api-key': this.apiKey,
            'Content-Type': 'application/json',
          },
        });

        const responseText: string = res.data?.choices?.[0]?.message?.content ?? '';
        return { response: { text: () => responseText } };
      } catch (error: any) {
        lastError = error;
        const status = error?.response?.status;

        if (status === 429 || status === 503) {
          if (attempt + 1 >= maxAttempts) break;
          const retryAfterHeader = error?.response?.headers?.['retry-after'];
          const retryAfterSec = retryAfterHeader ? parseInt(retryAfterHeader, 10) : NaN;
          const delaySec = !Number.isNaN(retryAfterSec)
            ? retryAfterSec
            : Math.min(2 ** (attempt + 1), 32);
          console.warn(
            `[LLMClient] ${status} rate-limit, retrying in ${delaySec}s (attempt ${attempt + 1}/${maxAttempts - 1})...`
          );
          await new Promise((resolve) => setTimeout(resolve, delaySec * 1000));
          continue;
        }

        throw error; // non-retryable
      }
    }

    const status = (lastError as any)?.response?.status;
    const message = String(
      (lastError as any)?.response?.data?.error?.message ??
        (lastError as any)?.message ??
        lastError
    );
    throw new Error(
      `Azure OpenAI generateContent failed (HTTP ${status ?? 'unknown'}): ${message}. ` +
        `Check AZURE_OPENAI_API_KEY, AZURE_OPENAI_ENDPOINT, and AZURE_OPENAI_DEPLOYMENT.`
    );
  }
}
