/**
 * Module Coordinator Agent
 * Coordinates module creation for all non-structural layout slots.
 *
 * Flow per slot:
 *   1. Call the EveryMundo AI Chat API (ExternalModuleAgentService) to generate
 *      module content using an intent-driven, angle-varied prompt.
 *   2. Transform the agent response into a valid ATC API payload (ModuleApiService).
 *   3. POST the payload to the ATC API to create the real module:
 *        DPA         → POST /api/standard_fare_module/{airline_id}/{language}
 *        Interlinking → POST /api/interlinking_module/{airline_code}/{language}
 *        Asset        → POST /api/common/assets/{airline_id}/{language}
 *   4. Return the created module's id for use in the custom page layout.
 */
import { Intent } from '../schemas/Intent';
import { LayoutSlot, LayoutPlan } from '../schemas/Layout';
import {
  AgentName,
  ExternalModuleAgentService,
  buildExternalAgentPrompt,
  slotTypeToAgentName,
} from '../services/ExternalModuleAgentService';
import {
  buildDpaPayload,
  createDpaModule,
  buildInterlinkingPayload,
  createInterlinkingModule,
  resolveInterlinkingLinksSelection,
  buildAssetPayload,
  createAssetModule,
  fetchPlacementTemplates,
  fetchCustomPages,
  ModuleCreateResult,
  PlacementTemplate,
} from '../services/ModuleApiService';

/** Context passed from the orchestrator to the coordinator for external agent calls. */
export interface ModuleCoordinationContext {
  tenantCode: string;
  tenantName: string;
  /** Airline MongoDB ObjectId string — used as path param for DPA and Asset API calls. */
  airlineId: string;
  language: string;
  authToken: string;
  /** Resolved site editions for the page — used as fallback when the agent omits them. */
  siteEditions: string[];
  /** Caller's display name decoded from the Bearer token. */
  userName: string;
  /** Caller's email decoded from the Bearer token. */
  userEmail: string;
  /** MongoDB id of the custom page just created by the CP builder — the only valid custom page for interlinking. */
  createdCustomPageId: string | null;
  /** Display name of the custom page just created by the CP builder. */
  createdCustomPageName: string;
  /**
   * Placement templates pre-fetched from the Airline document.
   * When provided, the coordinator skips the HTTP call to fetchPlacementTemplates.
   */
  placementTemplates?: PlacementTemplate[];
}

const STRUCTURAL_TYPES = new Set([
  'page_header',
  'page_footer',
  'dpa_headline',
  'booking_mask',
  'booking_popup',
]);

export class ModuleCoordinatorAgent {
  private externalAgentService: ExternalModuleAgentService;

  constructor() {
    this.externalAgentService = new ExternalModuleAgentService();
  }

  /**
   * Coordinate module creation for all non-structural layout slots.
   * All slots are created in parallel — there are no inter-module dependencies.
   *
   * @param layoutPlan  - The planned layout produced by LayoutPlannerAgent
   * @param intent      - Extracted page intent
   * @param context     - Tenant/auth context required for external agent calls
   */
  async coordinate(
    layoutPlan: LayoutPlan,
    intent: Intent,
    context: ModuleCoordinationContext
  ): Promise<any[]> {
    // Fetch placement templates once if any interlinking slot is present.
    // Use pre-loaded templates from context when available to avoid a redundant HTTP call
    // (the Airline document is already queried by MainAgent for the airline name).
    const hasInterlinking = layoutPlan.slots.some(
      (s) => slotTypeToAgentName(s.type) === 'interlinking'
    );
    let placementTemplates: PlacementTemplate[] = [];
    let allCustomPages: Array<{ id: string; name: string }> = [];
    if (hasInterlinking) {
      // Fetch templates and all existing custom pages in parallel — single round-trip
      const [fetchedTemplates, fetchedCustomPages] = await Promise.all([
        context.placementTemplates
          ? Promise.resolve(context.placementTemplates)
          : fetchPlacementTemplates(context.airlineId, context.authToken),
        fetchCustomPages(context.airlineId, context.authToken),
      ]);
      placementTemplates = fetchedTemplates;
      allCustomPages = fetchedCustomPages;
      // Ensure the just-created page is present even if not yet returned by the list endpoint
      if (context.createdCustomPageId && !allCustomPages.some((p) => p.id === context.createdCustomPageId)) {
        allCustomPages.unshift({ id: context.createdCustomPageId, name: context.createdCustomPageName });
      }
      console.log(`[ModuleCoordinator] ${placementTemplates.length} template(s), ${allCustomPages.length} custom page(s) loaded for interlinking`);
    }

    // Per-agent-type counters are assigned sequentially here (before parallel
    // execution) so the angle index is deterministic regardless of completion order.
    const slotCounters = new Map<AgentName, number>();
    const tasks: Promise<any>[] = [];

    for (const slot of layoutPlan.slots) {
      if (STRUCTURAL_TYPES.has(slot.type)) continue;

      const agentName = slotTypeToAgentName(slot.type);
      if (!agentName) continue;

      const slotIndex = slotCounters.get(agentName) ?? 0;
      slotCounters.set(agentName, slotIndex + 1);

      tasks.push(this.processSlot(agentName, slot, intent, slotIndex, context, placementTemplates, allCustomPages));
    }

    console.log(`[ModuleCoordinator] Launching ${tasks.length} module creation task(s) in parallel...`);
    const modules = await Promise.all(tasks);
    console.log(`[ModuleCoordinator] All ${modules.length} module(s) completed.`);
    return modules;
  }

  // ---------------------------------------------------------------------------
  // Slot processing
  // ---------------------------------------------------------------------------

  private async processSlot(
    agentName: AgentName,
    slot: LayoutSlot,
    intent: Intent,
    slotIndex: number,
    context: ModuleCoordinationContext,
    placementTemplates: PlacementTemplate[],
    allCustomPages: Array<{ id: string; name: string }> = []
  ): Promise<any> {
    const prompt = buildExternalAgentPrompt(agentName, intent, context.language, slot, slotIndex, context.siteEditions);

    const baseMetadata = {
      userName: context.userName,
      userEmail: context.userEmail,
      tenantCode: context.tenantCode,
      tenantName: context.tenantName,
    };

    // Interlinking agents receive additional context: the placement templates
    // available for this airline, and the single custom page just created by the
    // CP builder (the only valid link target for this module).
    const metadata =
      agentName === 'interlinking'
        ? {
            ...baseMetadata,
            language: context.language,
            validPlacementTemplates: placementTemplates,
            validCustomPages: allCustomPages,
          }
        : baseMetadata;

    const suffix = slotIndex > 0 ? `-${slotIndex + 1}` : '';
    const fallbackId = `${agentName}-${this.slugify(intent.theme)}${suffix}`;

    console.log(`[ModuleCoordinator] Creating ${agentName} module (slot ${slot.slot}, angle ${slotIndex})`);
    console.log(`[ModuleCoordinator] Prompt: ${prompt}`);

    try {
      const agentResponse = await this.externalAgentService.createModule(
        agentName,
        prompt,
        metadata,
        context.authToken
      );

      console.log(`[ModuleCoordinator] Agent response for ${agentName} (slot ${slot.slot}):`);
      console.log(JSON.stringify(agentResponse, null, 2));

      // Transform agent response → ATC API payload and create the real module
      let apiResult: ModuleCreateResult | null = null;
      let apiError: string | undefined;
      try {
        apiResult = await this.createModuleViaApi(agentName, agentResponse as Record<string, any>, context, allCustomPages);
      } catch (apiErr: any) {
        apiError = apiErr?.response?.data ?? apiErr?.message ?? String(apiErr);
        console.error(`[ModuleCoordinator] ATC API creation failed for ${agentName}:`, apiError);
      }

      const moduleId = apiResult?.id ?? fallbackId;

      // Layout key format: price_widget-{id} | interlinking_module-{id} | asset-{id}
      const layoutKeyPrefix: Record<AgentName, string> = {
        dpa: 'price_widget',
        interlinking: 'interlinking_module',
        axon: 'asset',
      };
      const layoutKey = `${layoutKeyPrefix[agentName]}-${moduleId}`;
      const displayNames: Record<AgentName, string> = {
        dpa: `DPA: ${slot.headline ?? `${intent.theme} Deals`}`,
        interlinking: `Interlinking: ${slot.theme ?? intent.theme} Guides`,
        axon: `Asset: ${slot.theme ?? intent.theme} Gallery`,
      };

      const module = {
        module_type: agentName === 'axon' ? 'asset' : agentName,
        module_id: layoutKey,
        display_name: displayNames[agentName],
        payload: agentResponse,
        agent_response: agentResponse,
        api_result: apiResult,
        ...(apiError && { api_error: apiError }),
        reused: false,
        created_via: apiResult ? 'atc_api' : 'external_agent_fallback',
        prompt_used: prompt,
      };

      console.log(`[ModuleCoordinator] ${agentName} module id: ${moduleId} (created_via: ${module.created_via})`);
      return module;
    } catch (error) {
      console.error(`[ModuleCoordinator] External agent failed for ${agentName} (slot ${slot.slot}, angle ${slotIndex}):`, error);
      const fallbackPrefixes: Record<AgentName, string> = { dpa: 'price_widget', interlinking: 'interlinking_module', axon: 'asset' };
      return {
        module_type: agentName === 'axon' ? 'asset' : agentName,
        module_id: `${fallbackPrefixes[agentName]}-${fallbackId}`,
        display_name: `${agentName.toUpperCase()}: ${slot.headline ?? intent.theme}`,
        payload: { type: agentName, filters: slot.filters ?? [], theme: slot.theme ?? intent.theme },
        agent_response: { error: String(error) },
        reused: false,
        created_via: 'external_agent_fallback',
        prompt_used: prompt,
      };
    }
  }

  // ---------------------------------------------------------------------------
  // ATC API creation
  // ---------------------------------------------------------------------------

  /**
   * Validate that the external agent response contains the minimum required
   * fields for the given agent type before attempting to call the ATC API.
   *
   * Throws a descriptive error if the response is empty or unusable, so the
   * caller can fall back to the `external_agent_fallback` path cleanly instead
   * of sending an invalid payload to the ATC API and receiving a generic error.
   */
  private validateAgentResponse(agentName: AgentName, agentResponse: Record<string, any>): void {
    // Detect effectively-empty responses (e.g. { "Message": null } returned by the agent)
    const isEffectivelyEmpty =
      !agentResponse ||
      typeof agentResponse !== 'object' ||
      Object.keys(agentResponse).length === 0 ||
      Object.values(agentResponse).every((v) => v === null || v === undefined);

    if (isEffectivelyEmpty) {
      throw new Error(
        `[${agentName}] Agent returned an empty/null response — skipping ATC API call. ` +
        `Raw response: ${JSON.stringify(agentResponse)}`
      );
    }

    switch (agentName) {
      case 'axon': {
        const axonContent = agentResponse.widgetCode ?? agentResponse.content;
        if (!axonContent || typeof axonContent !== 'string' || !axonContent.trim()) {
          throw new Error(
            `[axon] Agent response is missing required "widgetCode" or "content" field — skipping ATC API call. ` +
            `Raw response: ${JSON.stringify(agentResponse)}`
          );
        }
        break;
      }
      case 'dpa': {
        if (!Array.isArray(agentResponse.selections) || agentResponse.selections.length === 0) {
          throw new Error(
            `[dpa] Agent response is missing required "selections" array — skipping ATC API call. ` +
            `Raw response: ${JSON.stringify(agentResponse)}`
          );
        }
        break;
      }
      case 'interlinking': {
        if (!agentResponse.internal_name && !agentResponse.module_title) {
          throw new Error(
            `[interlinking] Agent response is missing "internal_name" and "module_title" — skipping ATC API call. ` +
            `Raw response: ${JSON.stringify(agentResponse)}`
          );
        }
        break;
      }
    }
  }

  /**
   * Transform an agent response into an ATC API payload and POST it to create
   * the real module. Dispatches to the correct endpoint based on agent type.
   */
  private async createModuleViaApi(
    agentName: AgentName,
    agentResponse: Record<string, any>,
    context: ModuleCoordinationContext,
    allCustomPages: Array<{ id: string; name: string }> = []
  ): Promise<ModuleCreateResult> {
    this.validateAgentResponse(agentName, agentResponse);

    switch (agentName) {
      case 'dpa': {
        const payload = await buildDpaPayload(
          agentResponse,
          context.airlineId,
          context.language,
          context.siteEditions
        );
        return createDpaModule(context.airlineId, context.language, payload, context.authToken);
      }
      case 'interlinking': {
        const fallbackSiteEdition = context.siteEditions[0] ?? '';
        const resolvedLinks = await resolveInterlinkingLinksSelection(
          agentResponse.links_selection ?? [],
          context.airlineId,
          fallbackSiteEdition,
          allCustomPages,
          context.authToken
        );
        const enrichedResponse = { ...agentResponse, links_selection: resolvedLinks };
        const payload = buildInterlinkingPayload(enrichedResponse, fallbackSiteEdition);
        return createInterlinkingModule(context.tenantCode, context.language, payload, context.authToken);
      }
      case 'axon': {
        const payload = buildAssetPayload(agentResponse);
        return createAssetModule(context.airlineId, context.language, payload, context.authToken);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  private slugify(text: string): string {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }
}

// Re-export for convenience so callers that only need the slot→agent mapping
// don't need to import from two places.
export { slotTypeToAgentName };
