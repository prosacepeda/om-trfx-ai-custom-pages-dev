/**
 * Page Guidelines - System-level constraints and rules for custom pages
 */
import { PageGuideline, GuidelineConstraints } from '../schemas/PageGuideline';

export const PAGE_GUIDELINES = {
  required_components: {
    page_header: { required: true },
    dpa_headline: { required: true },
    booking_mask: { required: true },
    price_widget: { required: true, min_count: 1 },
    interlinking_module: { required: true, min_count: 1 },
    page_footer: { required: true },
    booking_popup: { required: true },
  },

  layout_order: [
    'page_header',
    'dpa_headline',
    'booking_mask',
    'asset',
    'pricing_widget',
    'interlinking_module',
    'page_footer',
  ],

  layout_rules: {
    enforce_order: true,
    allow_multiple_dpas: true,
    allow_multiple_interlinking_modules: true,
    assets_optional: false,
  },

  content_tone: {
    allowed_descriptors: ['inspirational', 'trustworthy', 'brand-safe'],
    prohibited_descriptors: [
      'exaggerated',
      'misleading',
      'guaranteed outcomes',
      'unrealistic promises',
    ],
    match_campaign_intent: true,
  },

  seo: {
    title_tag: {
      max_length: 60,
      must_include: ['core_theme_or_destination'],
      optional: ['seasonal_or_campaign_context'],
    },
    meta_description: {
      max_length: 160,
      requirements: [
        'summarize_page_value',
        'encourage_exploration',
        'avoid_guarantees',
      ],
    },
  },
};

// Default when site editions cannot be resolved from origin/location
export const DEFAULT_SITE_EDITIONS = ['all'];

export const DEFAULT_IMAGE_URL =
  'https://assets.airtrfx.com/media-em/ema/62acb2ec8a268_travel59.jpg';

/**
 * Validate layout plan against guidelines
 */
export function validateLayout(layoutPlan: any[]): {
  isValid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  // Check required components
  const slotTypes = layoutPlan.map((slot) => slot.type);

  for (const [component, rules] of Object.entries(
    PAGE_GUIDELINES.required_components
  )) {
    if (rules.required) {
      if (!slotTypes.includes(component)) {
        errors.push(`Missing required component: ${component}`);
      }

      if ('min_count' in rules && rules.min_count) {
        const count = slotTypes.filter((type) => type === component).length;
        if (count < rules.min_count) {
          errors.push(
            `${component} requires at least ${rules.min_count} instances, found ${count}`
          );
        }
      }
    }
  }

  // Check layout order if enforced
  if (PAGE_GUIDELINES.layout_rules.enforce_order) {
    const expectedOrder = PAGE_GUIDELINES.layout_order;
    const actualOrder = layoutPlan
      .map((slot) => slot.type)
      .filter((type) => expectedOrder.includes(type));

    let lastIndex = -1;
    for (const slotType of actualOrder) {
      const currentIndex = expectedOrder.indexOf(slotType);
      if (currentIndex < lastIndex) {
        errors.push(`Layout order violation: ${slotType} appears out of order`);
      }
      lastIndex = currentIndex;
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
}

/**
 * Convert merged system + tenant guidelines into structured constraints for agents.
 *
 * Two-layer merge strategy:
 *   System Layer  – PAGE_GUIDELINES (always applied as baseline)
 *   Tenant Layer  – PageGuideline document (overrides specific fields when provided)
 *
 * @param tenantGuideline - Tenant-level document fetched from MongoDB, or null to use system defaults only
 */
export function convertGuidelinesToConstraints(
  tenantGuideline: PageGuideline | null
): GuidelineConstraints {
  const sys = PAGE_GUIDELINES;

  // --- Required components ---
  // Tenant required_components completely replaces the system list when present.
  const requiredComponents: string[] = tenantGuideline?.required_components
    ? Object.entries(tenantGuideline.required_components)
        .filter(([, rule]) => rule.required)
        .map(([component]) => component)
    : Object.entries(sys.required_components)
        .filter(([, rule]) => rule.required)
        .map(([component]) => component);

  // --- Layout order ---
  const layoutOrder: string[] = tenantGuideline?.layout_order ?? [...sys.layout_order];

  // --- Layout rules (field-by-field merge)
  // layout_rules is not stored in the PageGuidelines collection; always use system defaults.
  const enforceOrder: boolean = sys.layout_rules.enforce_order;
  const allowMultipleDpas: boolean = sys.layout_rules.allow_multiple_dpas;
  const allowMultipleInterlinking: boolean = sys.layout_rules.allow_multiple_interlinking_modules;
  const assetsOptional: boolean = sys.layout_rules.assets_optional;

  // --- Content tone ---
  const allowedDescriptors: string[] =
    tenantGuideline?.content_tone?.allowed_descriptors ?? sys.content_tone.allowed_descriptors;
  const prohibitedDescriptors: string[] =
    tenantGuideline?.content_tone?.prohibited_descriptors ?? sys.content_tone.prohibited_descriptors;
  const additionalInstructions: string =
    tenantGuideline?.content_tone?.additional_instructions ?? '';

  const contentToneInstructions =
    `Tone must be: ${allowedDescriptors.join(', ')}. ` +
    `Avoid: ${prohibitedDescriptors.join(', ')}.` +
    (additionalInstructions ? ` ${additionalInstructions}` : '');

  // --- SEO ---
  const titleMaxLength: number =
    tenantGuideline?.seo_guidelines?.title_tag?.max_length ?? sys.seo.title_tag.max_length;
  const descMaxLength: number =
    tenantGuideline?.seo_guidelines?.meta_description?.max_length ?? sys.seo.meta_description.max_length;
  const titleMustInclude: string[] =
    tenantGuideline?.seo_guidelines?.title_tag?.must_include ?? sys.seo.title_tag.must_include;
  const descRequirements: string[] =
    tenantGuideline?.seo_guidelines?.meta_description?.requirements ?? sys.seo.meta_description.requirements;

  const seoInstructions =
    `Title tag: max ${titleMaxLength} chars, must include: ${titleMustInclude.join(', ')}. ` +
    `Meta description: max ${descMaxLength} chars, requirements: ${descRequirements.join(', ')}.`;

  // --- Component counts (min/max slot counts per module type) ---
  // Derived from min_count / max_count in the guideline's required_components rules.
  const componentCounts: Record<string, { min: number; max: number }> = {};
  if (tenantGuideline?.required_components) {
    for (const [comp, rule] of Object.entries(tenantGuideline.required_components)) {
      if (rule.min_count !== undefined || rule.max_count !== undefined) {
        const min = rule.min_count ?? 1;
        const max = rule.max_count ?? min;
        componentCounts[comp] = { min, max };
      }
    }
  } else {
    for (const [comp, rule] of Object.entries(sys.required_components)) {
      if ('min_count' in rule && (rule as any).min_count !== undefined) {
        const min = (rule as any).min_count as number;
        const max = (rule as any).max_count ?? min;
        componentCounts[comp] = { min, max };
      }
    }
  }

  return {
    category: tenantGuideline?.category_name ?? 'promote_destination',
    required_components: requiredComponents,
    forbidden_components: [],
    layout_order: layoutOrder,
    enforce_order: enforceOrder,
    allow_multiple_dpas: allowMultipleDpas,
    allow_multiple_interlinking_modules: allowMultipleInterlinking,
    assets_optional: assetsOptional,
    content_tone_instructions: contentToneInstructions,
    seo_title_max_length: titleMaxLength,
    seo_description_max_length: descMaxLength,
    seo_instructions: seoInstructions,
    event_windows: tenantGuideline?.event_windows ?? {},
    component_counts: componentCounts,
  };
}
