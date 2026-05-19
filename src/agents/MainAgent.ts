/**
 * Main Agent - Orchestrator
 * Coordinates all sub-agents to generate custom pages
 */
import { IntentExtractorAgent } from './IntentExtractor';
import { LayoutPlannerAgent } from './LayoutPlanner';
import { ContentGeneratorAgent } from './ContentGenerator';
import { PageAssemblerAgent } from './PageAssembler';
import { ModuleCoordinatorAgent } from './ModuleCoordinator';
import { Intent } from '../schemas/Intent';
import { resolveSiteEditionsFromIntent } from '../services/SiteEditionResolver';
import { fetchPageGuideline } from '../services/PageGuidelineService';
import { convertGuidelinesToConstraints } from '../config/guidelines';
import { GuidelineConstraints } from '../schemas/PageGuideline';
import {
  buildCustomPagePayload,
  createCustomPageViaApi,
  fetchExistingPages,
  saveCustomPageLayout,
  sanitiseName,
  sanitiseUrl,
} from '../services/CustomPageApiService';
import { DEFAULT_IMAGE_URL } from '../config/guidelines';
import { LLMClient } from '../services/LLMClient';
import { settings } from '../config/settings';
import { extractUserClaimsFromToken } from '../services/JwtUtils';
import { getDatabase } from '../database/mongodb';
import { ObjectId } from 'mongodb';

export class MainAgent {
  private intentExtractor: IntentExtractorAgent;
  private layoutPlanner: LayoutPlannerAgent;
  private contentGenerator: ContentGeneratorAgent;
  private pageAssembler: PageAssemblerAgent;
  private moduleCoordinator: ModuleCoordinatorAgent;
  private model: LLMClient;

  constructor() {
    this.intentExtractor = new IntentExtractorAgent();
    this.layoutPlanner = new LayoutPlannerAgent();
    this.contentGenerator = new ContentGeneratorAgent();
    this.pageAssembler = new PageAssemblerAgent();
    this.moduleCoordinator = new ModuleCoordinatorAgent();
    this.model = new LLMClient();
  }

  /**
   * Use the LLM to select the best-matching event window key for the given intent.
   * Returns the matched window or null if none is relevant.
   */
  private async resolveEventWindow(
    intent: Intent,
    eventWindows: Record<string, { days_before: number; days_after: number }>
  ): Promise<{ days_before: number; days_after: number } | null> {
    if (!intent.event || !intent.start_date) return null;

    const keys = Object.keys(eventWindows);
    if (keys.length === 0) return null;

    // Strip surrounding quotes/spaces so the LLM sees clean labels.
    // e.g. "'Valentine Day'" → "Valentine Day"
    const cleanLabel = (s: string) =>
      s.replace(/^['"'\u2018\u2019\s]+|['"'\u2018\u2019\s]+$/g, '').trim();

    const labeledOptions = keys
      .map((k, i) => `${i + 1}. ${cleanLabel(k)}`)
      .join('\n');

    // Ask the LLM to return the list NUMBER, not the key text.
    // This avoids any string-reproduction issues with special characters or quotes.
    const prompt = `You are a travel marketing assistant helping match a campaign event to the closest available event window.

The campaign event is: "${intent.event}".

Available event windows (numbered list):
${labeledOptions}

Instructions:
- Choose the number of the event window that is MOST semantically similar to the campaign event, even if the wording is not identical (e.g. "Valentine's Day" matches "Valentine Day", "Black Friday Sale" matches "Black Friday").
- Only reply with "0" if the campaign event is completely unrelated to ALL of the listed options.
- Reply with ONLY the number and nothing else.`;

    try {
      console.log(`[MainAgent] Calling LLM to resolve event window for event: "${intent.event}"...`);
      const result = await this.model.generateContent(prompt);
      const raw = result.response.text().trim();
      console.log(`[MainAgent] LLM event window raw answer: "${raw}"`);

      // Parse the returned number and map back to the original key by index.
      const picked = parseInt(raw.replace(/\D/g, ''), 10);

      if (!picked || picked < 1 || picked > keys.length) {
        console.log(`[MainAgent] LLM event window selection: no match (answered "${raw}")`);
        return null;
      }

      const matchedKey = keys[picked - 1];
      console.log(`[MainAgent] LLM selected event window #${picked}: "${matchedKey}" → days_before=${eventWindows[matchedKey].days_before}, days_after=${eventWindows[matchedKey].days_after}`);
      return eventWindows[matchedKey];
    } catch (err) {
      console.error('[MainAgent] Event window LLM selection failed, skipping:', err);
      return null;
    }
  }

  /**
   * Ensure the candidate URL slug does not collide with any existing slug.
   * If it does, append -2, -3, … until a free slot is found.
   */
  private resolveUniqueUrl(candidate: string, existingUrls: string[]): string {
    const taken = new Set(existingUrls.map((u) => u.toLowerCase()));
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
    let counter = 2;
    while (taken.has(`${candidate}-${counter}`.toLowerCase())) {
      counter++;
    }
    const unique = `${candidate}-${counter}`;
    console.log(`[MainAgent] URL "${candidate}" is taken — using "${unique}" instead`);
    return unique;
  }

  /**
   * Ensure the candidate page name does not collide with any existing name.
   * If it does, append " 2", " 3", … until a free slot is found.
   */
  private resolveUniqueName(candidate: string, existingNames: string[]): string {
    const taken = new Set(existingNames.map((n) => n.toLowerCase()));
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
    let counter = 2;
    while (taken.has(`${candidate} ${counter}`.toLowerCase())) {
      counter++;
    }
    const unique = `${candidate} ${counter}`;
    console.log(`[MainAgent] Name "${candidate}" is taken — using "${unique}" instead`);
    return unique;
  }

  async generateCustomPage(
    prompt: string,
    airlineCode: string,
    airlineId: string,
    language: string = 'English_en',
    authToken: string = '',
    pageGuidelineId?: string,
    airlineName?: string
  ): Promise<any> {
    console.log('[MainAgent] Starting custom page draft generation...');

    // Step 1: Resolve guidelines (tenant layer merged with system layer)
    console.log('[MainAgent] Step 1: Resolving page guidelines...');
    let constraints: GuidelineConstraints;
    if (pageGuidelineId) {
      const tenantGuideline = await fetchPageGuideline(pageGuidelineId);
      if (!tenantGuideline) {
        console.warn(`[MainAgent] PageGuideline "${pageGuidelineId}" not found – falling back to system defaults`);
      } else {
        console.log(`[MainAgent] PageGuideline resolved: "${tenantGuideline.category_name}"`);
        console.log(`[MainAgent] event_windows keys: ${JSON.stringify(Object.keys(tenantGuideline.event_windows ?? {}))}`);
      }
      constraints = convertGuidelinesToConstraints(tenantGuideline);
    } else {
      constraints = convertGuidelinesToConstraints(null);
    }
    console.log('[MainAgent] Effective constraints category:', constraints.category);
    console.log('[MainAgent] event_windows in constraints:', JSON.stringify(constraints.event_windows));

    // Step 2: Extract Intent
    console.log('[MainAgent] Step 2: Extracting intent...');
    let intent: Intent = await this.intentExtractor.extract(prompt);
    console.log('[MainAgent] Intent extracted:', intent);

    // Apply event window: LLM selects the best-matching window from the guideline
    console.log(`[MainAgent] event_windows count: ${Object.keys(constraints.event_windows).length}`);
    if (Object.keys(constraints.event_windows).length > 0) {
      const window = await this.resolveEventWindow(intent, constraints.event_windows);
      if (window && intent.start_date) {
        const fmt = (d: Date) => d.toISOString().split('T')[0];
        const eventDate = new Date(intent.start_date + 'T00:00:00Z');
        const start = new Date(eventDate);
        start.setUTCDate(start.getUTCDate() - window.days_before);
        const end = new Date(eventDate);
        end.setUTCDate(end.getUTCDate() + window.days_after);
        intent = { ...intent, start_date: fmt(start), end_date: fmt(end) };
        console.log(`[MainAgent] Intent dates after event window: start=${intent.start_date}, end=${intent.end_date}`);
      } else if (intent.event) {
        // Intent has a named event but it doesn't match any configured window — clear dates.
        console.log(`[MainAgent] Event "${intent.event}" not matched in guidelines event_windows — clearing start_date and end_date`);
        intent = { ...intent, start_date: '', end_date: '' };
      } else {
        // No named event — keep LLM-extracted dates as-is (e.g. "August" date range).
        console.log(`[MainAgent] No event in intent — preserving LLM-extracted dates: start=${intent.start_date}, end=${intent.end_date}`);
      }
    }

    // Step 3: Resolve site editions from intent origin
    const resolution = await resolveSiteEditionsFromIntent({
      airlineCode,
      language,
      intent_location_name: intent.intent_location_name,
      intent_location_type: intent.intent_location_type,
    });
    const resolvedSiteEditions = resolution.site_edition_names;
    console.log('[MainAgent] Site editions resolved:', resolvedSiteEditions);

    // Step 4: Plan layout applying guideline constraints
    console.log('[MainAgent] Step 4: Planning layout with constraints...');
    const layoutPlan = await this.layoutPlanner.plan(intent, constraints);
    console.log('[MainAgent] Layout planned:', layoutPlan.slots.map((s) => s.type));

    // Fetch existing custom pages (urls + names) in one query for deduplication
    console.log('[MainAgent] Fetching existing custom pages for deduplication...');
    const { urls: existingUrls, names: existingNames } = await fetchExistingPages(airlineId, language);

    // Step 5: Generate Content (SEO + page copy) applying guideline constraints
    console.log('[MainAgent] Step 5: Generating content...');
    const seoMetadata = await this.contentGenerator.generateSEO(intent, layoutPlan, constraints);
    const pageContent = await this.contentGenerator.generateContent(intent, layoutPlan, constraints, existingUrls);
    console.log('[MainAgent] Content generated');

    // Step 6: Assemble basic CP draft
    console.log('[MainAgent] Step 6: Assembling draft...');
    const customPage = this.pageAssembler.generateCustomPagePayload(
      intent,
      layoutPlan,
      [],
      seoMetadata,
      pageContent,
      airlineCode,
      airlineId,
      language,
      resolvedSiteEditions
    );

    console.log('\n[MainAgent] ===== DRAFT CUSTOM PAGE STRUCTURE =====');
    console.log(JSON.stringify(customPage, null, 2));
    console.log('[MainAgent] ===========================================\n');

    // Step 7: Persist to OpenAir API (layout added separately after we have the ID)
    console.log('[MainAgent] Step 7: Persisting custom page via OpenAir API...');
    let remoteCustomPageId: string | null = null;
    let cpApiResponse: Record<string, unknown> | null = null;
    let cpApiError: Record<string, unknown> | null = null;
    let coordinatedModules: any[] = [];
    try {
      // Guarantee the URL and name are unique before calling the API
      const rawUrl = sanitiseUrl(customPage.url);
      const urlSlug: string = this.resolveUniqueUrl(rawUrl, existingUrls);
      customPage.url = urlSlug;

      const rawName = sanitiseName(pageContent.title || intent.theme);
      const resolvedName: string = this.resolveUniqueName(rawName, existingNames);

      const apiPayload = buildCustomPagePayload(
        intent,
        seoMetadata,
        pageContent,
        urlSlug,
        resolvedName,
        language,
        resolvedSiteEditions,
        DEFAULT_IMAGE_URL
      );
      const created = await createCustomPageViaApi(airlineId, apiPayload, authToken);
      remoteCustomPageId = created.id;
      cpApiResponse = created as unknown as Record<string, unknown>;
      console.log(`[MainAgent] Custom page persisted with id: ${remoteCustomPageId}`);

      // Step 8: Coordinate module creation via external AI agent (when enabled)
      if (settings.moduleCreationEnabled) {
        console.log('[MainAgent] Step 8: Coordinating module creation via external AI agent...');
        const { userName, userEmail } = extractUserClaimsFromToken(authToken, {
          userName: settings.agentUserName,
          userEmail: settings.agentUserEmail,
        });
        console.log(`[MainAgent] Agent caller identity: ${userName} <${userEmail}>`);

        // Resolve airline name AND placement templates in a single Airline MongoDB query
        // to avoid a separate HTTP round-trip to fetchPlacementTemplates (which also reads
        // the same Airline document on the PHP side).
        let resolvedAirlineName = airlineName ?? airlineCode;
        let preloadedPlacementTemplates: Array<{ id: string; name: string; template_code: string }> | undefined;
        try {
          if (ObjectId.isValid(airlineId)) {
            const db = await getDatabase();
            const airlineDoc = await db.collection('Airline').findOne(
              { _id: new ObjectId(airlineId) },
              { projection: { name: 1, templates: 1, has_custom_pages: 1 } }
            );
            if (airlineDoc?.name) {
              resolvedAirlineName = airlineDoc.name as string;
              console.log(`[MainAgent] Resolved airline name: "${resolvedAirlineName}"`);
            } else {
              console.warn(`[MainAgent] Airline document not found for id ${airlineId} — falling back to "${resolvedAirlineName}"`);
            }
            // Build placement templates list from embedded templates array
            const rawTemplates: Array<Record<string, any>> = Array.isArray(airlineDoc?.templates)
              ? airlineDoc!.templates
              : [];
            preloadedPlacementTemplates = rawTemplates
              .filter((t) => t.template_code)
              .map((t) => ({
                id: t._id?.toString() ?? t.id ?? t.template_code,
                name: t.name ?? t.template_code,
                template_code: t.template_code,
              }));
            // Mirror PHP: append custom_page entry when airline has_custom_pages
            if (airlineDoc?.has_custom_pages) {
              preloadedPlacementTemplates.push({ id: 'custom_page', name: 'Custom Page', template_code: 'custom_page' });
            }
            console.log(`[MainAgent] Pre-loaded ${preloadedPlacementTemplates.length} placement template(s) from Airline document`);
          }
        } catch (nameErr: any) {
          console.warn(`[MainAgent] Could not fetch airline data: ${nameErr?.message ?? nameErr}`);
        }

        coordinatedModules = await this.moduleCoordinator.coordinate(layoutPlan, intent, {
          tenantCode: airlineCode,
          tenantName: resolvedAirlineName,
          airlineId,
          language,
          authToken,
          siteEditions: resolvedSiteEditions,
          userName,
          userEmail,
          createdCustomPageId: remoteCustomPageId,
          createdCustomPageName: resolvedName,
          placementTemplates: preloadedPlacementTemplates,
        });
        console.log(`[MainAgent] ${coordinatedModules.length} module(s) created by external agent`);
      } else {
        console.log('[MainAgent] Step 8: Module creation disabled (MODULE_CREATION_ENABLED=false in env), skipping...');
      }

      // Step 9: Save modular layout (with or without coordinated modules)
      console.log('[MainAgent] Step 9: Saving modular layout...');
      const modularLayout = this.pageAssembler.buildModularLayout(
        layoutPlan,
        coordinatedModules,
        pageContent,
        airlineCode
      );
      await saveCustomPageLayout(airlineCode, language, remoteCustomPageId, modularLayout, authToken);
    } catch (err: any) {
      console.error('[MainAgent] Failed to persist custom page via API:', err);
      cpApiError = {
        message: err?.message ?? String(err),
        status: err?.response?.status ?? null,
        data: err?.response?.data ?? null,
      };
      // Non-fatal: continue and return the draft payload; caller can retry
    }

    const summary = this.pageAssembler.buildDraftSummary(intent, layoutPlan, seoMetadata, pageContent);

    const nextSteps = settings.moduleCreationEnabled
      ? `Draft created with ${coordinatedModules.length} AI-generated module(s) attached to the layout.`
      : 'Draft created successfully! Would you like to start adding existing modules to the custom page?\n' +
        '  1 → DPA (Dynamic Price Ads / price widgets)\n' +
        '  2 → Interlinking modules\n' +
        '  3 → Assets\n' +
        'Reply with one or more numbers (e.g. "1 2") to begin associating modules.';

    return {
      intent,
      site_editions: resolvedSiteEditions,
      layout_plan: layoutPlan,
      custom_page: customPage,
      custom_page_id: remoteCustomPageId,
      cp_api_response: cpApiResponse,
      cp_api_error: cpApiError,
      guideline_constraints: constraints,
      modules: coordinatedModules,
      module_creation_enabled: settings.moduleCreationEnabled,
      summary,
      next_steps: nextSteps,
    };
  }
}
