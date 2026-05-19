/**
 * Intent Extractor Agent - Step 1
 * Extracts structured intent from natural language prompts using Google Gemini
 */
import { LLMClient } from '../services/LLMClient';
import { Intent, IntentSchema } from '../schemas/Intent';

export class IntentExtractorAgent {
  private model: LLMClient;

  constructor() {
    this.model = new LLMClient();
  }

  async extract(prompt: string): Promise<Intent> {
    const hasExplicitDate = (text: string): boolean => {
      const t = text.toLowerCase();
      // ISO date
      if (/\b20\d{2}-\d{2}-\d{2}\b/.test(t)) return true;
      // Numeric date forms: 2/14, 02-14-2026, 2/14/26
      if (/\b\d{1,2}[\/\-]\d{1,2}([\/\-]\d{2,4})?\b/.test(t)) return true;

      const month =
        '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
      // Month name then day: "February 14", "Feb 14, 2026"
      if (new RegExp(`\\b${month}\\s+\\d{1,2}(?:\\s*,?\\s*20\\d{2})?\\b`, 'i').test(text)) return true;
      // Day then month name: "14 February"
      if (new RegExp(`\\b\\d{1,2}\\s+${month}(?:\\s*,?\\s*20\\d{2})?\\b`, 'i').test(text)) return true;

      return false;
    };

    const toDateOnly = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate());

    const parseIsoDate = (value: unknown): Date | null => {
      if (typeof value !== 'string') return null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
      const [y, m, day] = value.split('-').map((n) => parseInt(n, 10));
      const dt = new Date(y, m - 1, day);
      if (Number.isNaN(dt.getTime())) return null;
      // Validate round-trip (catches invalid dates like 2026-02-31)
      if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== day) return null;
      return dt;
    };

    const formatIso = (d: Date): string => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };

    const normalizeToFuture = (iso: unknown, today: Date): string => {
      const dt = parseIsoDate(iso);
      if (!dt) return '';
      const t0 = toDateOnly(today);
      let next = toDateOnly(dt);
      // Move forward until >= today (handles past years like 2024)
      let guard = 0;
      while (next.getTime() < t0.getTime() && guard < 10) {
        next = new Date(next.getFullYear() + 1, next.getMonth(), next.getDate());
        guard++;
      }
      return formatIso(next);
    };

    const nextEventDate = (event: unknown, today: Date): { start_date: string; end_date: string } | null => {
      if (typeof event !== 'string' || !event.trim()) return null;
      const e = event.toLowerCase().trim();
      const year = today.getFullYear();

      const fixed = (monthIndex0: number, day: number): { start_date: string; end_date: string } => {
        let candidate = new Date(year, monthIndex0, day);
        if (toDateOnly(candidate).getTime() < toDateOnly(today).getTime()) {
          candidate = new Date(year + 1, monthIndex0, day);
        }
        const iso = formatIso(candidate);
        return { start_date: iso, end_date: iso };
      };

      if (e.includes('valentine')) return fixed(1, 14);
      if (e.includes('christmas')) return fixed(11, 25);
      if (e.includes("new year's") || e.includes('new years')) return fixed(0, 1);
      if (e.includes('halloween')) return fixed(9, 31);
      if (e.includes('independence') || e.includes('july 4')) return fixed(6, 4);

      // Black Friday: day after Thanksgiving (4th Thursday in November)
      if (e.includes('black friday')) {
        const nov1 = new Date(year, 10, 1);
        const dayOfWeek = nov1.getDay(); // 0=Sun
        const firstThursday = 1 + ((4 - dayOfWeek + 7) % 7);
        const fourthThursday = firstThursday + 21;
        let blackFriday = new Date(year, 10, fourthThursday + 1);
        if (toDateOnly(blackFriday).getTime() < toDateOnly(today).getTime()) {
          // Recompute for next year
          const y2 = year + 1;
          const nov1b = new Date(y2, 10, 1);
          const dow2 = nov1b.getDay();
          const firstThu2 = 1 + ((4 - dow2 + 7) % 7);
          const fourthThu2 = firstThu2 + 21;
          blackFriday = new Date(y2, 10, fourthThu2 + 1);
        }
        const iso = formatIso(blackFriday);
        return { start_date: iso, end_date: iso };
      }

      return null;
    };

    const today = new Date().toISOString().split('T')[0];
    const systemPrompt = `You are a data extraction assistant. Extract structured intent from travel marketing requests and return ONLY valid JSON.

Today's date is ${today}.

Date rules:
- If the user mentions a date without a year, use the current year unless that date already passed; if it already passed, use next year.
- If the user mentions a year in the past, interpret it as the next upcoming occurrence (future-facing) rather than a historical date.

Rules:
- theme: Specific theme derived from the request (e.g., "July 4th Holiday Deals", "Black Friday Flight Deals", "Beach Vacation")
- event: Named holiday or event explicitly mentioned (e.g., "July 4th", "Black Friday", "Valentine's Day"). Set to null only if no event is mentioned.
- origin: The EXACT city/region/country mentioned as departure point. Prefer human-readable names when available, but if the user uses a code/abbreviation (e.g., country or airport code), keep it.
- intent_location_name: Same as origin (normalized for lookup). Examples: "Europe", "Miami", "United States", "Edinburgh", "Brazil".
- intent_location_type: One of: "Region", "Country", "State", "City", "Airport".
- destination: Array of destination types or locations. If not specified, use ["Domestic", "International"].
- goal: The marketing goal (default: "Inspiration + Conversion")
- time_bound: true if the request mentions a holiday, event, date, or seasonal deal; false otherwise
- start_date: If the prompt contains an explicit date, use it and apply the date rules above to keep it future-facing. If the prompt mentions only an event/holiday without a date, set start_date/end_date to the next occurrence of that event.
- end_date: Same rules as start_date.
- required_modules: Empty array

Return ONLY the JSON object, no explanation, no markdown:
{
  "theme": "string",
  "event": "string or null",
  "origin": "string",
  "intent_location_name": "string",
  "intent_location_type": "Region|Country|State|City|Airport",
  "destination": ["array of strings"],
  "goal": "string",
  "time_bound": boolean,
  "start_date": "string",
  "end_date": "string",
  "required_modules": []
}`;

    try {
      const result = await this.model.generateContent(systemPrompt, prompt);
      const response = await result.response;
      let text = response.text().trim();

      // Extract JSON from response – handle fenced blocks and leading prose
      if (text.includes('```json')) {
        text = text.split('```json')[1].split('```')[0].trim();
      } else if (text.includes('```')) {
        text = text.split('```')[1].split('```')[0].trim();
      } else {
        // Find the first JSON array or object in the text
        const jsonStart = text.search(/[\[{]/);
        if (jsonStart !== -1) {
          text = text.slice(jsonStart);
          const lastBracket = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'));
          if (lastBracket !== -1) text = text.slice(0, lastBracket + 1);
        }
      }

      // Parse JSON
      const intentData = JSON.parse(text);

      // Ensure location fields exist for downstream site edition resolution.
      if (typeof intentData.intent_location_name !== 'string' || !intentData.intent_location_name.trim()) {
        if (typeof intentData.origin === 'string') intentData.intent_location_name = intentData.origin;
      }
      // Note: Do not hardcode any market/country normalization here.
      // If the model returns abbreviations (e.g., "US", "BR", "JFK"), the resolver will
      // handle those generically via location_code/airport_code lookups.

      const now = new Date();
      const explicitDateInPrompt = hasExplicitDate(prompt);

      // If no explicit date but an event is present, infer the next occurrence.
      if (!explicitDateInPrompt) {
        const inferred = nextEventDate(intentData.event, now);
        if (inferred) {
          intentData.start_date = inferred.start_date;
          intentData.end_date = inferred.end_date;
        }
      }

      // Normalize extracted ISO dates to be future-facing.
      intentData.start_date = normalizeToFuture(intentData.start_date, now) || '';
      intentData.end_date = normalizeToFuture(intentData.end_date, now) || intentData.start_date || '';

      // Validate and return as Intent
      return IntentSchema.parse(intentData);
    } catch (error) {
      console.error('Intent extraction error:', error);
      throw new Error(`Failed to extract intent: ${error}`);
    }
  }
}
