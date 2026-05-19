/**
 * Layout Planner Agent - Step 2
 * Plans page layout following guidelines and validates structure
 */
import { LLMClient } from '../services/LLMClient';
import { Intent } from '../schemas/Intent';
import { LayoutPlan, LayoutSlot, LayoutPlanSchema, LayoutSlotSchema } from '../schemas/Layout';
import { GuidelineConstraints } from '../schemas/PageGuideline';

/** Structural components managed directly by this agent (not by ModuleCoordinator) */
const STRUCTURAL_COMPONENTS = ['page_header', 'dpa_headline', 'booking_mask', 'booking_popup', 'page_footer'];

/** Non-structural component types that map to external agent modules */
const MODULE_COMPONENTS = ['price_widget', 'dpa', 'interlinking_module', 'interlinking', 'asset', 'widget', 'custom_asset'];

export class LayoutPlannerAgent {
  private model: LLMClient;

  constructor() {
    this.model = new LLMClient();
  }

  async plan(intent: Intent, constraints?: GuidelineConstraints): Promise<LayoutPlan> {
    // Determine structural draft components from constraints (tenant/system guidelines).
    // Only include structural components that are required per the active guideline.
    let baseComponents: string[];
    if (constraints) {
      // Intersect structural components with those declared required by the guideline
      baseComponents = STRUCTURAL_COMPONENTS.filter((comp) =>
        constraints.required_components.includes(comp)
      );

      // page_header and page_footer are system invariants – always present
      for (const essential of ['page_header', 'page_footer'] as const) {
        if (!baseComponents.includes(essential)) {
          baseComponents.push(essential);
        }
      }
    } else {
      baseComponents = [...STRUCTURAL_COMPONENTS];
    }

    const slotsData = baseComponents.map((type, index) => ({
      slot: index + 1,
      type,
      required: true,
    }));

    // Append required module slots (price_widget, interlinking_module, asset, etc.)
    // from the active guidelines. These are the slots ModuleCoordinator will fill
    // via the external AI agent API.
    const moduleComponents: string[] = constraints
      ? constraints.required_components.filter((comp) => MODULE_COMPONENTS.includes(comp))
      : ['price_widget', 'interlinking_module'];

    for (const moduleType of moduleComponents) {
      // Determine how many slots to create based on guideline min/max counts.
      // Pick a random count in [min, max] so the page is varied each time.
      const countRule = constraints?.component_counts?.[moduleType];
      const min = countRule?.min ?? 1;
      const max = countRule?.max ?? min;
      const count = min >= max ? min : Math.floor(Math.random() * (max - min + 1)) + min;

      console.log(`[LayoutPlanner] ${moduleType}: guideline min=${min} max=${max} → creating ${count} slot(s)`);

      for (let i = 0; i < count; i++) {
        slotsData.push({
          slot: slotsData.length + 1,
          type: moduleType,
          required: true,
        });
      }
    }

    // Re-sort the full slot list according to layout_order when enforced.
    // Multiply indices by 10 to leave room for components not listed in layout_order:
    // they are placed immediately before page_footer (footerIndex*10 - 1).
    if (constraints?.enforce_order && constraints.layout_order.length > 0) {
      const footerIdx = constraints.layout_order.indexOf('page_footer');
      // Fallback for unknown components: just before page_footer if it exists, else near end
      const unknownScore = footerIdx >= 0 ? footerIdx * 10 - 1 : 9990;

      slotsData.sort((a, b) => {
        const rawIa = constraints.layout_order.indexOf(a.type);
        const rawIb = constraints.layout_order.indexOf(b.type);
        const ia = rawIa === -1 ? unknownScore : rawIa * 10;
        const ib = rawIb === -1 ? unknownScore : rawIb * 10;
        return ia - ib;
      });
      // Re-number slots after sort
      slotsData.forEach((s, i) => { s.slot = i + 1; });
    }

    // Use the LLM only to enrich optional fields (headline, theme, filters)
    // with a minimal, focused prompt.
    try {
      const categoryContext = constraints?.category ? ` Page category: ${constraints.category}.` : '';
      const toneContext = constraints?.content_tone_instructions
        ? ` Content tone: ${constraints.content_tone_instructions}`
        : '';
      const enrichPrompt = `Given this travel page intent, return a JSON object with enrichment for each layout slot.
Intent: theme="${intent.theme}", event="${intent.event ?? ''}", origin="${intent.origin}", destination="${intent.destination.join(', ')}"${categoryContext}${toneContext}

Slots to enrich (provide headline, theme, filters for relevant types only):
${JSON.stringify(slotsData.map((s) => ({ slot: s.slot, type: s.type })))}

Return ONLY a JSON object: {"enrichments": [{"slot": 1, "headline": "...", "theme": "...", "filters": []}]}`;

      const result = await this.model.generateContent(enrichPrompt, undefined, true);
      const raw = result.response.text().trim();

      // Extract JSON
      let text = raw;
      if (text.includes('```json')) text = text.split('```json')[1].split('```')[0].trim();
      else if (text.includes('```')) text = text.split('```')[1].split('```')[0].trim();
      else {
        const start = text.search(/[\[{]/);
        if (start !== -1) {
          text = text.slice(start);
          const end = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'));
          if (end !== -1) text = text.slice(0, end + 1);
        }
      }

      const toStringArray = (value: unknown): string[] | undefined => {
        if (!Array.isArray(value)) return undefined;
        const out: string[] = [];
        for (const item of value) {
          if (typeof item === 'string') out.push(item);
          else if (typeof item === 'number' || typeof item === 'boolean') out.push(String(item));
          else if (item && typeof item === 'object') {
            const asAny = item as Record<string, unknown>;
            const candidate = asAny.value ?? asAny.name ?? asAny.id;
            if (typeof candidate === 'string' && candidate.trim()) out.push(candidate.trim());
          }
        }
        return out.length ? out : undefined;
      };

      const enriched = JSON.parse(text);
      const enrichments: Array<{ slot: number; headline?: unknown; theme?: unknown; filters?: unknown }> =
        Array.isArray(enriched) ? enriched : (enriched.enrichments ?? []);

      for (const e of enrichments) {
        const slot = slotsData.find((s) => s.slot === e.slot);
        if (!slot) continue;

        const headline = typeof e.headline === 'string' ? e.headline : undefined;
        const theme = typeof e.theme === 'string' ? e.theme : undefined;
        const filters = toStringArray(e.filters);

        Object.assign(slot, {
          ...(headline ? { headline } : {}),
          ...(theme ? { theme } : {}),
          ...(filters ? { filters } : {}),
        });
      }
    } catch {
      // Enrichment is optional — continue with base slots if the LLM fails
    }

    // Defensive cleanup: if anything set invalid filters, drop them.
    for (const slot of slotsData) {
      const filters: unknown = (slot as any).filters;
      if (filters !== undefined && (!Array.isArray(filters) || filters.some((f) => typeof f !== 'string'))) {
        delete (slot as any).filters;
      }
    }

    // Basic draft — no validation against dynamic-module rules; those are added later.
    const slots: LayoutSlot[] = slotsData.map((slot) => LayoutSlotSchema.parse(slot));

    const layoutPlan: LayoutPlan = {
      slots,
      total_slots: slots.length,
      has_required_components: true,
      validation_errors: [],
    };

    return LayoutPlanSchema.parse(layoutPlan);
  }
}
