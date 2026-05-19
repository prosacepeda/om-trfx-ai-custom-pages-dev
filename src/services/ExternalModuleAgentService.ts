/**
 * External Module Agent Service
 *
 * Calls the EveryMundo AI Chat API to create modules (DPA, interlinking, axon)
 * via external AI agents. Each call receives a unique, intent-driven prompt that
 * varies by agent type and slot index to prevent duplicate module generation.
 *
 * API: POST https://api-dev.everymundo.io/ai/chat
 */
import axios from 'axios';
import { settings } from '../config/settings';
import { Intent } from '../schemas/Intent';
import { LayoutSlot } from '../schemas/Layout';

export type AgentName = 'dpa' | 'interlinking' | 'axon';

export interface ExternalAgentMetadata {
  userName: string;
  userEmail: string;
  tenantCode: string;
  tenantName: string;
  agentName: AgentName;
  // Interlinking-specific context forwarded to the AI agent
  validPlacementTemplates?: Array<{ id: string; name: string; template_code: string }>;
  validCustomPages?: Array<{ id: string; name: string }>;
  language?: string;
}

export interface ExternalAgentRequest {
  prompt: string;
  metadata: ExternalAgentMetadata;
}

export interface ExternalAgentResponse {
  module_id?: string;
  id?: string;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Theme API types
// ---------------------------------------------------------------------------

interface ThemeSetting {
  id: string;
  value: Record<string, any>;
}

interface ThemeApiResponse {
  data: {
    getActiveThemeByTenant: {
      id: string;
      settings: ThemeSetting[];
    };
  };
  errors?: Array<{ message: string; [key: string]: unknown }>;
}

/**
 * Prompt angle banks — one pool per agent type.
 *
 * Each entry expresses a different *marketing perspective* so that when
 * multiple slots of the same type appear in a layout they receive distinct
 * prompts.  Slot index is used as a modular index into the pool; the first
 * slot always gets pool[0] (the primary/broadest angle) and subsequent slots
 * cycle through secondary angles.
 */
/**
 * Axon prompt angle pool — cycles for multiple axon slots in the same layout.
 */
const AXON_ANGLES: readonly string[] = [
  'hero banner showcasing the main campaign mood',
  'aspirational destination photo gallery',
  'seasonal atmosphere and event-themed visuals',
  'lifestyle storytelling through travel imagery',
  'call-to-action creative with destination focus',
] as const;

function pickAngle(_agentName: AgentName, slotIndex: number): string {
  return AXON_ANGLES[slotIndex % AXON_ANGLES.length];
}

// ---------------------------------------------------------------------------
// Intent context helpers
// ---------------------------------------------------------------------------

function eventClause(intent: Intent): string {
  return intent.event ? ` for ${intent.event}` : '';
}

function destinationClause(intent: Intent): string {
  return intent.destination?.length ? ` to ${intent.destination.join(' and ')}` : '';
}

// ---------------------------------------------------------------------------
// Theme transformation
// ---------------------------------------------------------------------------

/**
 * Transform a Theme API response into the `theme` payload expected by the
 * Axon generate-widget endpoint.
 *
 * - Colors:     primary / secondary / background from EDS.global.colors
 * - Typography: fontFamily + fontSize taken from the `fS5` body-text style
 *               (falls back to the first available style when fS5 is absent)
 * - Spacing:    fixed defaults (10px) — Axon has no theme source for spacing
 */
function transformThemeForAxon(themeResponse: ThemeApiResponse): Record<string, any> {
  const themeSettings = themeResponse?.data?.getActiveThemeByTenant?.settings ?? [];

  const colorSetting = themeSettings.find((s) => s.id.startsWith('EDS.global.colors'));
  const typographySetting = themeSettings.find((s) => s.id.startsWith('EDS.global.typographyStyles'));

  const colors = colorSetting?.value ?? {};
  const typographyStyles = typographySetting?.value ?? {};

  // Prefer fS5 (body text) as the representative typography style
  const bodyStyle: Record<string, any> = typographyStyles['fS5'] ?? Object.values(typographyStyles)[0] ?? {};

  return {
    colors: {
      primary: colors.primary ?? '#000000',
      secondary: colors.secondary ?? '#000000',
      background: colors.mainBackground ?? '#FFFFFF',
    },
    typography: {
      fontFamily: bodyStyle.fontFamily ?? 'sans-serif',
      fontSize: bodyStyle.fontSize ?? '14px',
    },
    spacing: {
      padding: '10px',
      margin: '10px',
    },
  };
}

// ---------------------------------------------------------------------------
// Prompt builders — one per agent type
// ---------------------------------------------------------------------------

/**
 * DPA prompt — intent-driven, mirrors the real-API format.
 *
 * Each slot angle focuses on a different marketing perspective so that
 * multiple DPA slots in the same layout produce distinct modules.
 */
function buildDPAPrompt(intent: Intent, slot: LayoutSlot, slotIndex: number, langTag: string): string {
  const angles: readonly string[] = [
    'seasonal events and campaign highlights',
    'top destination deals and popular routes',
    'value-driven and budget-friendly offers',
    'trending routes and high-demand booking periods',
    'last-minute promotions and limited-time deals',
  ];
  const angle = angles[slotIndex % angles.length];

  const eventPart  = intent.event ? ` for ${intent.event}` : '';
  const destPart   = intent.destination?.length ? ` to ${intent.destination.join(' and ')}` : '';
  const datesPart  =
    intent.start_date && intent.end_date
      ? ` between ${intent.start_date} and ${intent.end_date}`
      : intent.start_date
      ? ` from ${intent.start_date}`
      : '';
  const headline   = slot.headline ? ` Headline: "${slot.headline}".` : '';

  return (
    `${langTag}\n` +
    `Please configure a Dynamic Price airModule (DPA) for the custom page that dynamically displays fares ` +
    `focused on ${angle}${eventPart}. ` +
    `Theme: "${intent.theme}". ` +
    `Origin: ${intent.origin}${destPart}${datesPart}. ` +
    `Ensure the module adapts to the site edition, incorporates localized date ranges, and highlights ` +
    `routes and destinations most relevant to users in each respective region.` +
    `${headline}`
  );
}

/**
 * Interlinking prompt — matches the real API format used by the OpenAir UI:
 *   "Create an interlinking module focused on {angle} for {event} for custom pages.
 *    Theme: "{theme}"{destinations}. Origin: {origin}{dates}
 *    <fallback_site_edition>{siteEdition}</fallback_site_edition>"
 *
 * Angles cycle so multiple interlinking slots in the same layout stay distinct.
 */
function buildInterlinkingPrompt(
  intent: Intent,
  slot: LayoutSlot,
  slotIndex: number,
  langTag: string,
  siteEditions: string[]
): string {
  const theme = slot.theme ?? intent.theme;
  const eventPart = intent.event ?? theme;
  const siteEdition = siteEditions[0] ?? 'en-us';

  // Select the link template based on the origin location type.
  // City origin  → "City to City"  (specific departure city to destination cities)
  // Country/State/Region → "To City"  (any departure within that area to destination cities)
  // Fall back to "To City" when type is unknown.
  const locationType = intent.intent_location_type;
  //let linkTemplate: string;
  let originClause: string;

  if (locationType === 'City' || locationType === 'Airport') {
    //linkTemplate = 'City to City';
    originClause = `departing from ${intent.origin}`;
  } else if (locationType === 'Country') {
    //linkTemplate = 'To City';
    originClause = `departing from ${intent.origin}`;
  } else if (locationType === 'State' || locationType === 'Region') {
    //linkTemplate = 'To City';
    originClause = `within ${intent.origin}`;
  } else {
    //linkTemplate = 'To City';
    originClause = intent.origin ? `departing from ${intent.origin}` : '';
  }

  const destinationsPart = intent.destination?.length
    ? ` to ${intent.destination.join(' and ')} destinations`
    : ' to popular city destinations';

  const datesPart =
    intent.start_date && intent.end_date
      ? ` between ${intent.start_date} and ${intent.end_date}`
      : intent.start_date
      ? ` from ${intent.start_date}`
      : '';

  const angles: readonly string[] = [
    'popular',
    'top trending',
    'must-visit',
    'most searched',
    'best value',
  ];
  const angle = angles[slotIndex % angles.length];

  return (
    `${langTag}\n` +
    `Create an interlinking module placed on a ${eventPart} custom page` +
    ` with links to ${angle} city destinations${destinationsPart}` +
    (originClause ? ` ${originClause}` : '') +
    `${datesPart}.` +
    ` Theme: "${theme}".` +
    //` Use the "${linkTemplate}" link template.` +
    ` Populate links_selection with specific city-level routes matching the theme.` +
    ` <fallback_site_edition>${siteEdition}</fallback_site_edition>`
  );
}

function buildAxonPrompt(intent: Intent, slot: LayoutSlot, slotIndex: number, langTag: string): string {
  const angle = pickAngle('axon', slotIndex);
  // Always use intent.theme — slot.theme can be polluted by the LLM guideline category name.
  const theme = intent.theme;
  const style = slot.style ? ` Style: ${slot.style}.` : '';

  return (
    `${langTag}\n` +
    `Create a visual asset as a ${angle}${eventClause(intent)}. ` +
    `Theme: "${theme}". ` +
    `Origin: ${intent.origin}${destinationClause(intent)}.` +
    `${style}`
  );
}

/**
 * Build a unique, intent-driven prompt for the external agent.
 *
 * Each combination of (agentName × slotIndex) produces a semantically distinct
 * prompt — rotating through different marketing angles to prevent duplicate
 * module generation when several slots of the same type exist in the layout.
 *
 * Format: `<language>{language}</language>\n{natural-language instruction with intent context}`
 */
export function buildExternalAgentPrompt(
  agentName: AgentName,
  intent: Intent,
  language: string,
  slot: LayoutSlot,
  slotIndex: number,
  siteEditions: string[] = []
): string {
  const langTag = `<language>${language}</language>`;

  switch (agentName) {
    case 'dpa':          return buildDPAPrompt(intent, slot, slotIndex, langTag);
    case 'interlinking': return buildInterlinkingPrompt(intent, slot, slotIndex, langTag, siteEditions);
    case 'axon':         return buildAxonPrompt(intent, slot, slotIndex, langTag);
  }
}

/**
 * Map a layout slot type to the corresponding external agent name.
 * Returns null for structural components that are not managed by external agents.
 */
export function slotTypeToAgentName(slotType: string): AgentName | null {
  if (slotType === 'dpa' || slotType === 'price_widget') return 'dpa';
  if (slotType === 'interlinking_module' || slotType === 'interlinking') return 'interlinking';
  if (slotType === 'asset' || slotType === 'widget' || slotType === 'custom_asset') return 'axon';
  return null;
}

export class ExternalModuleAgentService {
  /**
   * Call the external AI agent API to create a single module.
   *
   * For `axon` modules the flow is:
   *   1. Fetch the active tenant theme from the Theme API
   *   2. Transform the theme into the Axon widget payload format
   *   3. POST to the Axon generate-widget endpoint
   *
   * DPA and interlinking modules continue to use the EveryMundo AI Chat API.
   *
   * @param agentName  - Which agent to invoke ('dpa' | 'interlinking' | 'axon')
   * @param prompt     - The pre-built dynamic prompt
   * @param metadata   - Tenant/user metadata for the agent
   * @param authToken  - Authorization header value forwarded from the original caller
   */
  async createModule(
    agentName: AgentName,
    prompt: string,
    metadata: Omit<ExternalAgentMetadata, 'agentName'>,
    authToken: string
  ): Promise<ExternalAgentResponse> {
    if (agentName === 'axon') {
      return this.createAxonModule(prompt, metadata, authToken);
    }

    const url = settings.externalAgentApiUrl;

    const body: ExternalAgentRequest = {
      prompt,
      metadata: { ...metadata, agentName },
    };

    console.log(`[ExternalModuleAgentService] POST ${url} agentName=${agentName}`);
    console.log(`[ExternalModuleAgentService] Full payload: ${JSON.stringify(body, null, 2)}`);

    const response = await axios.post<ExternalAgentResponse>(url, body, {
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        Authorization: authToken,
      },
      timeout: settings.agentTimeout,
    });

    return response.data;
  }

  /**
   * Fetch the active theme for a tenant from the Theme GraphQL API.
   * Retrieves the `EDS.global.colors` and `EDS.global.typographyStyles` settings.
   */
  private async fetchTenantTheme(tenantCode: string, authToken: string): Promise<ThemeApiResponse> {
    const url = settings.themeApiUrl;

    const body = {
      query: [
        'query ($tenant: String!, $settings: [String]) {',
        '  getActiveThemeByTenant(tenant: $tenant) {',
        '    id',
        '    settings(settings: $settings) {',
        '      id',
        '      value',
        '      __typename',
        '    }',
        '    __typename',
        '  }',
        '}',
      ].join('\n'),
      variables: {
        tenant: tenantCode,
        settings: ['EDS.global.colors', 'EDS.global.typographyStyles'],
      },
    };

    console.log(`[ExternalModuleAgentService] Fetching theme for tenant: ${tenantCode} from ${url}`);

    try {
      const response = await axios.post<ThemeApiResponse>(url, body, {
        headers: {
          'Content-Type': 'application/json',
          Accept: '*/*',
          Authorization: authToken,
        },
        timeout: settings.agentTimeout,
      });

      if (response.data?.errors) {
        console.error('[ExternalModuleAgentService] Theme API returned GraphQL errors:', JSON.stringify(response.data.errors));
      }

      return response.data;
    } catch (err: any) {
      const errData = err?.response?.data;
      console.error('[ExternalModuleAgentService] Theme API request failed:', JSON.stringify(errData ?? err?.message ?? err));
      throw err;
    }
  }

  /**
   * Axon-specific module creation:
   *   1. Fetch tenant theme
   *   2. Transform theme to Axon payload format
   *   3. POST to Axon generate-widget endpoint
   */
  private async createAxonModule(
    prompt: string,
    metadata: Omit<ExternalAgentMetadata, 'agentName'>,
    authToken: string
  ): Promise<ExternalAgentResponse> {
    const themeResponse = await this.fetchTenantTheme(metadata.tenantCode, authToken);
    const theme = transformThemeForAxon(themeResponse);

    const url = settings.axonApiUrl;
    const body = {
      widgetDescription: prompt,
      templateType: 'other',
      theme,
    };

    console.log(`[ExternalModuleAgentService] POST ${url} agentName=axon`);
    console.log(`[ExternalModuleAgentService] Widget description: ${prompt}`);
    console.log(`[ExternalModuleAgentService] Resolved theme:`, JSON.stringify(theme));

    const response = await axios.post<ExternalAgentResponse>(url, body, {
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
        Authorization: authToken,
      },
      timeout: settings.agentTimeout,
    });

    return response.data;
  }
}
