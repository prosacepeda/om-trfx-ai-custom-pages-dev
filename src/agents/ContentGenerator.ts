/**
 * Content Generator Agent - Step 4
 * Generates SEO metadata and page content
 */
import { LLMClient } from '../services/LLMClient';
import { Intent } from '../schemas/Intent';
import { LayoutPlan } from '../schemas/Layout';
import { GuidelineConstraints } from '../schemas/PageGuideline';

export class ContentGeneratorAgent {
  private model: LLMClient;

  constructor() {
    this.model = new LLMClient();
  }

  async generateSEO(intent: Intent, layoutPlan: LayoutPlan, constraints?: GuidelineConstraints): Promise<any> {
    const today = new Date();
    const campaignYear = (() => {
      if (intent.start_date && /^\d{4}-\d{2}-\d{2}$/.test(intent.start_date)) {
        return parseInt(intent.start_date.slice(0, 4), 10);
      }
      return today.getFullYear();
    })();

    const layoutSummary = {
      total_slots: layoutPlan.total_slots,
      slots: layoutPlan.slots.map((s) => ({ slot: s.slot, type: s.type, required: s.required })),
    };

    const titleMaxChars = constraints?.seo_title_max_length ?? 60;
    const descMaxChars = constraints?.seo_description_max_length ?? 160;
    const seoRules = constraints?.seo_instructions ?? 'Follow standard travel SEO best practices.';
    const categoryContext = constraints?.category ? `\nPage category: ${constraints.category}.` : '';

    const systemPrompt = `You are an SEO expert for travel marketing pages.${categoryContext}

Generate SEO metadata following these rules:
- ${seoRules}
- Dates/years must be future-facing relative to today (${today.toISOString().split('T')[0]}).
- If you include a year in the title/description, it must be ${campaignYear} or later. Never use past years.

User Intent: ${JSON.stringify(intent, null, 2)}

Layout Plan: ${JSON.stringify(layoutSummary, null, 2)}

Return ONLY valid JSON:
{
  "seo_title_tag": "string (max ${titleMaxChars} chars)",
  "meta_description": "string (max ${descMaxChars} chars)",
  "meta_keywords": "string (comma-separated)"
}

No additional text, just the JSON.`;

    try {
      const result = await this.model.generateContent(systemPrompt);
      const response = await result.response;
      let text = response.text().trim();

      if (text.includes('```json')) {
        text = text.split('```json')[1].split('```')[0].trim();
      } else if (text.includes('```')) {
        text = text.split('```')[1].split('```')[0].trim();
      } else {
        const jsonStart = text.search(/[\[{]/);
        if (jsonStart !== -1) {
          text = text.slice(jsonStart);
          const lastBracket = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'));
          if (lastBracket !== -1) text = text.slice(0, lastBracket + 1);
        }
      }

      const seoData = JSON.parse(text);
      return seoData;
    } catch (error) {
      const eventText = intent.event ? ` | ${intent.event}` : '';
      return {
        seo_title_tag: `${intent.theme}${eventText}`,
        meta_description: `Discover ${intent.theme} destinations departing from ${intent.origin}.`,
        meta_keywords: [intent.theme, intent.event || 'travel', intent.origin].join(', '),
      };
    }
  }

  async generateContent(intent: Intent, layoutPlan: LayoutPlan, constraints?: GuidelineConstraints, existingUrls: string[] = []): Promise<any> {
    const today = new Date();
    const campaignYear = (() => {
      if (intent.start_date && /^\d{4}-\d{2}-\d{2}$/.test(intent.start_date)) {
        return parseInt(intent.start_date.slice(0, 4), 10);
      }
      return today.getFullYear();
    })();

    const layoutSummary = {
      total_slots: layoutPlan.total_slots,
      slots: layoutPlan.slots.map((s) => ({ slot: s.slot, type: s.type, required: s.required })),
    };

    const toneInstructions = constraints?.content_tone_instructions
      ? constraints.content_tone_instructions
      : 'Tone: Inspirational, trustworthy, brand-safe.';
    const categoryContext = constraints?.category ? `\nPage category: ${constraints.category}.` : '';

    const urlAvoidanceClause =
      existingUrls.length > 0
        ? `\n- url: A unique URL slug for this page (lowercase letters, digits, and hyphens only; no trailing slash). It MUST NOT match any of the following existing slugs: ${existingUrls.map((u) => `"${u}"`).join(', ')}. If the natural slug is taken, append a distinguishing suffix (e.g. a season, year, or origin keyword).`
        : '\n- url: A unique URL slug for this page (lowercase letters, digits, and hyphens only; no trailing slash).';

    const systemPrompt = `You are a content creator for travel marketing pages.${categoryContext}

Generate page content:
- title: Use the theme value exactly as provided — do NOT append the origin or any other suffix to it
- page_title_h1: Public-facing H1 title (same as title)
- link_text: Call-to-action link text
- dpa_headline: Headline for dynamic pricing section${urlAvoidanceClause}

${toneInstructions}
Dates/years must be future-facing relative to today (${today.toISOString().split('T')[0]}).
If you mention a year anywhere, it must be ${campaignYear} or later. Never use past years.
Intent: ${JSON.stringify(intent, null, 2)}

Layout Plan: ${JSON.stringify(layoutSummary, null, 2)}

Return ONLY valid JSON with these fields.`;

    try {
      const result = await this.model.generateContent(systemPrompt);
      const response = await result.response;
      let text = response.text().trim();

      if (text.includes('```json')) {
        text = text.split('```json')[1].split('```')[0].trim();
      } else if (text.includes('```')) {
        text = text.split('```')[1].split('```')[0].trim();
      } else {
        const jsonStart = text.search(/[\[{]/);
        if (jsonStart !== -1) {
          text = text.slice(jsonStart);
          const lastBracket = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'));
          if (lastBracket !== -1) text = text.slice(0, lastBracket + 1);
        }
      }

      return JSON.parse(text);
    } catch (error) {
      const eventText = intent.event ? ` for ${intent.event}` : '';
      return {
        title: `${intent.theme}${eventText}`,
        page_title_h1: `${intent.theme}${eventText}`,
        link_text: `Explore ${intent.theme}`,
        dpa_headline: `Find Your Perfect ${intent.theme} Escape`,
      };
    }
  }
}
