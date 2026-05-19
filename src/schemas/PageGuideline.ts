/**
 * PageGuideline Schema - Zod validation for dynamic page guidelines stored in MongoDB.
 *
 * Guidelines are configured at a tenant level in airTRFX Settings and differentiated
 * by page intent category (info_content, promote_destination, terms_and_conditions, sale).
 *
 * Two layers apply at runtime:
 *   1. System Layer  – Generic PAGE_GUIDELINES in guidelines.ts (always applied)
 *   2. Tenant Layer  – PageGuideline document fetched from MongoDB by page_guideline_id
 *
 * Tenant settings override system defaults field-by-field.
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Page intent categories
// ---------------------------------------------------------------------------

export const PageIntentTypeSchema = z.enum([
  'info_content',
  'promote_destination',
  'terms_and_conditions',
  'sale',
]);

export type PageIntentType = z.infer<typeof PageIntentTypeSchema>;

// ---------------------------------------------------------------------------
// Component rule sub-schema
// ---------------------------------------------------------------------------

export const ComponentRuleSchema = z.object({
  required: z.boolean(),
  min_count: z.number().int().nonnegative().optional(),
  max_count: z.number().int().nonnegative().optional(),
});

// ---------------------------------------------------------------------------
// PageGuideline document schema  (mirrors the MongoDB PageGuidelines collection)
// ---------------------------------------------------------------------------

export const PageGuidelineSchema = z.object({
  /** Human-readable guideline name / category label */
  category_name: z.string(),

  description: z.string().optional(),

  required_components: z.record(ComponentRuleSchema).optional(),

  layout_order: z.array(z.string()).optional(),

  content_tone: z
    .object({
      allowed_descriptors: z.array(z.string()).optional(),
      prohibited_descriptors: z.array(z.string()).optional(),
      match_campaign_intent: z.boolean().optional(),
      additional_instructions: z.string().optional(),
    })
    .optional(),

  seo_guidelines: z
    .object({
      title_tag: z
        .object({
          max_length: z.number().int().positive().optional(),
          must_include: z.array(z.string()).optional(),
          optional: z.array(z.string()).optional(),
        })
        .optional(),
      meta_description: z
        .object({
          max_length: z.number().int().positive().optional(),
          requirements: z.array(z.string()).optional(),
        })
        .optional(),
    })
    .optional(),

  event_windows: z
    .record(
      z.object({
        days_before: z.number().int().nonnegative(),
        days_after: z.number().int().nonnegative(),
      })
    )
    .optional(),

  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
});

export type PageGuideline = z.infer<typeof PageGuidelineSchema>;

// ---------------------------------------------------------------------------
// Structured constraints – the normalised output consumed by agents.
// Produced by convertGuidelinesToConstraints() in config/guidelines.ts
// ---------------------------------------------------------------------------

export interface GuidelineConstraints {
  /** Page intent category */
  category: PageIntentType | string;

  /** Structural component types that must be present in the draft layout */
  required_components: string[];

  /** Component types that must NOT appear (currently reserved for future use) */
  forbidden_components: string[];

  /** Canonical ordering of component types */
  layout_order: string[];

  enforce_order: boolean;
  allow_multiple_dpas: boolean;
  allow_multiple_interlinking_modules: boolean;
  assets_optional: boolean;

  /** Natural-language tone instructions injected into LLM content prompts */
  content_tone_instructions: string;

  seo_title_max_length: number;
  seo_description_max_length: number;

  /** Natural-language SEO instructions injected into LLM prompts */
  seo_instructions: string;

  /**
   * Per-component min/max slot counts (module components only).
   * Derived from required_components[x].min_count / max_count in the guideline.
   */
  component_counts: Record<string, { min: number; max: number }>;

  /**
   * Event windows from the guideline, keyed by event name.
   * Used to expand intent start/end dates around the event date.
   */
  event_windows: Record<string, { days_before: number; days_after: number }>;
}
