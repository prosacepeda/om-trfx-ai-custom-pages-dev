/**
 * Module API Service
 *
 * Transforms AI agent responses into valid ATC API payloads and creates
 * DPA, Interlinking, and Asset modules via the OpenAir API.
 *
 * Endpoint paths (same base URL and Bearer auth as the Custom Page API):
 *   DPA:         POST /api/standard_fare_module/{airline_id}/{language}
 *   Interlinking: POST /api/interlinking_module/{airline_code}/{language}
 *   Asset:        POST /api/common/assets/{airline_id}/{language}
 *   Templates:    GET  /api/common/{airline_id}/templates?campaign=true
 */
import axios from 'axios';
import { settings } from '../config/settings';
import { loadLocations, findLocationGeoIdByName, LocationEntry } from './LocationService';

// ---------------------------------------------------------------------------
// ATC API payload types
// ---------------------------------------------------------------------------

export interface PlacementTemplate {
  id: string;
  name: string;
  template_code: string;
}

export interface DpaSelectionItem {
  origin: { geo_id: string; name: string; type: string };
  destination: { geo_id: string; name: string; type: string };
}

export interface DpaCreatePayload {
  name: string;
  title: string;
  description?: string;
  footer: string;
  active: boolean;
  available_for_home: boolean;
  max_routes: number;
  fares_per_route?: number;
  site_editions: string[];
  selections: DpaSelectionItem[];
  from_departure_date?: string;
  to_return_date?: string;
  range_type: string;
  default_time_frame?: number;
  travel_class?: string;
  redemption_unit?: string;
  flight_type?: string;
  min_trip_duration: number;
  max_trip_duration: number;
  min_price: number;
  max_price: number;
  filters: Record<string, unknown>;
  ai_generated: boolean;
}

export interface InterlinkingLinkSelection {
  text: string;
  Origin?: string | null;
  Destination?: string | null;
  SiteEdition: string;
  template_id: string;
  custom_page_id: string;
}

export interface InterlinkingCreatePayload {
  internal_name: string;
  module_title: string;
  site_edition: string;
  active: boolean;
  link_type: 'EXACT_MATCH';
  placement_template_id: 'cp';
  placement_template_name: 'Custom Page';
  link_template_id: string;
  link_template_name: string;
  link_text: string;
  number_of_links: number;
  visualization_settings: {
    include_images: boolean;
    visualization_type: string;
    number_columns?: number;
    text_alignment?: string;
    items_per_page?: number;
    text_overlay?: boolean;
  };
  links_selection?: InterlinkingLinkSelection[];
  link_text_by_template?: Record<string, string>;
  ai_generated: boolean;
}

export interface AssetCreatePayload {
  name: string;
  type: string;
  content: string;
  tags: string[];
  ai_generated: boolean;
  disable_lazy_load?: boolean;
}

export interface ModuleCreateResult {
  id: string;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// DPA — filters sanitizer
// ---------------------------------------------------------------------------

/**
 * Normalize a raw filters object from the AI agent into the exact shape
 * the ATC API (StandardFareService) expects:
 *  - Convert camelCase keys → snake_case
 *  - Enforce `visualization` ∈ {"PRIMARY", "SECONDARY"} (agent often returns "grid")
 *  - Clear `sorting_filter_values` when `sorting_filter` is false
 */
function sanitizeDpaFilters(raw: Record<string, any>): Record<string, unknown> {
  // Guard: if raw is not a plain object (e.g. null leaked through), use empty object
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    raw = {};
  }

  // visualization must be "PRIMARY" or "SECONDARY".
  // Agent often returns "grid", "list", or camelCase "visualization" — all map to "PRIMARY".
  const visualizationRaw = (raw['visualization'] ?? 'PRIMARY') as string;
  const visualization = String(visualizationRaw).toUpperCase() === 'SECONDARY' ? 'SECONDARY' : 'PRIMARY';

  const sortingFilter: boolean = !!(raw['sortingFilter'] ?? raw['sorting_filter']);
  const sortingValuesRaw: string[] =
    raw['sortingValues'] ?? raw['sorting_filter_values'] ?? [];
  const sortingFilterValues = sortingFilter ? sortingValuesRaw : [];

  return {
    origin_filter:            !!(raw['originFilter']          ?? raw['origin_filter']),
    destination_filter:       !!(raw['destinationFilter']     ?? raw['destination_filter']),
    budget_filter:            !!(raw['budgetFilter']          ?? raw['budget_filter']),
    travel_class_filter:      !!(raw['cabinClassFilter']      ?? raw['travel_class_filter']),
    travel_class_branded:     !!(raw['brandedFareFilter']     ?? raw['travel_class_branded']),
    restrict_filter_origin:   !!(raw['restrictFilter']        ?? raw['restrict_filter_origin']),
    restrict_filter_destination: !!(raw['restrict_filter_destination'] ?? false),
    redemption_unit_filter:   !!(raw['cashVsAwardFilter']     ?? raw['redemption_unit_filter']),
    number_of_stops_filter:   !!(raw['numberOfStopsFilter']   ?? raw['number_of_stops_filter']),
    journey_type_filter:      !!(raw['journeyTypeFilter']     ?? raw['journey_type_filter']),
    sorting_filter:           sortingFilter,
    sorting_filter_values:    sortingFilterValues,
    visualization,
    travel_dates_filter:      !!(raw['travelDatesFilter']     ?? raw['travel_dates_filter']),
    nights_stay_filter:       !!(raw['nightsStayFilter']      ?? raw['nights_stay_filter']),
    star_rating_filter:       !!(raw['starRatingFilter']      ?? raw['star_rating_filter']),
    location_attributes_filters:
      raw['locationAttributesFilters'] ?? raw['location_attributes_filters'] ?? [],
    ...(raw['locationAttributesOperator'] || raw['location_attributes_operator'] || raw['locationAttributeOperator']
      ? { location_attributes_operator: raw['locationAttributesOperator'] ?? raw['locationAttributeOperator'] ?? raw['location_attributes_operator'] }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// DPA — location resolution helpers
// ---------------------------------------------------------------------------

/**
 * Load origin and destination location maps for a given location type.
 *
 * Origins  → loadLocations with `Origin.{type}` (returns origin_locations)
 * Destinations → loadLocations with `all` origin + `Destination.{type}` (returns destination_locations)
 *
 * Mirrors the UI's getOriginsList / getDestinationsList pattern.
 */
async function loadLocationMapsForType(
  airlineId: string,
  language: string,
  locationType: string
): Promise<{ origins: Record<string, LocationEntry>; destinations: Record<string, LocationEntry> }> {
  const [originResult, destResult] = await Promise.all([
    loadLocations(airlineId, language, `Origin.${locationType}`, `Destination.${locationType}`),
    loadLocations(airlineId, language, 'all', `Destination.${locationType}`),
  ]);
  return {
    origins: originResult.data.origin_locations,
    destinations: destResult.data.destination_locations,
  };
}

/**
 * Find the first LocationEntry whose name (case-insensitive) contains the search string.
 */
function findLocationByName(
  map: Record<string, LocationEntry>,
  name: string
): LocationEntry | undefined {
  const needle = name.toLowerCase();
  return Object.values(map).find((entry) => entry.name.toLowerCase().includes(needle));
}

/**
 * Resolve agent selections — each a [origin, destination] tuple with `name` and `type` —
 * to ATC-compatible DpaSelectionItems by looking up geo_ids in the Location collection.
 *
 * Silently drops any tuple where a geo_id cannot be resolved.
 */
async function resolveSelectionsWithGeoIds(
  airlineId: string,
  language: string,
  agentSelections: Array<[{ name: string; type: string }, { name: string; type: string }]>
): Promise<DpaSelectionItem[]> {
  if (!agentSelections?.length) return [];

  // Collect unique location types to minimise DB round-trips
  const types = new Set<string>();
  for (const [origin, destination] of agentSelections) {
    if (origin?.type) types.add(origin.type);
    if (destination?.type) types.add(destination.type);
  }

  // Load location maps for every needed type in parallel
  const locationMaps = new Map<string, Awaited<ReturnType<typeof loadLocationMapsForType>>>();
  await Promise.all(
    [...types].map(async (type) => {
      locationMaps.set(type, await loadLocationMapsForType(airlineId, language, type));
    })
  );
  console.log(`[ModuleApiService] Loaded location maps for types: ${[...locationMaps.keys()].join(', ')}`);
  const resolved: DpaSelectionItem[] = [];

  for (const [agentOrigin, agentDest] of agentSelections) {
    if (!agentOrigin?.name || !agentOrigin?.type || !agentDest?.name || !agentDest?.type) continue;

    const originMaps = locationMaps.get(agentOrigin.type);
    const destMaps = locationMaps.get(agentDest.type);

    const originEntry = originMaps ? findLocationByName(originMaps.origins, agentOrigin.name) : undefined;
    const destEntry = destMaps ? findLocationByName(destMaps.destinations, agentDest.name) : undefined;

    // Fallback: for types like Region/Country that aren't indexed by route airport codes,
    // try a direct name lookup without airport code filtering (mirrors UI behaviour for missing maps)
    let finalOriginEntry = originEntry;
    if (!finalOriginEntry?.geo_id) {
      finalOriginEntry = (await findLocationGeoIdByName(airlineId, language, agentOrigin.type, agentOrigin.name)) ?? undefined;
      if (finalOriginEntry?.geo_id) {
        console.log(`[ModuleApiService] Resolved origin "${agentOrigin.name}" (${agentOrigin.type}) via name fallback: geo_id=${finalOriginEntry.geo_id}`);
      }
    }
    let finalDestEntry = destEntry;
    if (!finalDestEntry?.geo_id) {
      finalDestEntry = (await findLocationGeoIdByName(airlineId, language, agentDest.type, agentDest.name)) ?? undefined;
      if (finalDestEntry?.geo_id) {
        console.log(`[ModuleApiService] Resolved destination "${agentDest.name}" (${agentDest.type}) via name fallback: geo_id=${finalDestEntry.geo_id}`);
      }
    }

    if (!finalOriginEntry?.geo_id || !finalDestEntry?.geo_id) {
      console.warn(
        `[ModuleApiService] Could not resolve geo_ids for selection "${agentOrigin.name}" → "${agentDest.name}" (skipped)`
      );
      continue;
    }

    resolved.push({
      origin: { geo_id: finalOriginEntry.geo_id, name: finalOriginEntry.name, type: agentOrigin.type },
      destination: { geo_id: finalDestEntry.geo_id, name: finalDestEntry.name, type: agentDest.type },
    });
  }

  console.log(`[ModuleApiService] Resolved ${resolved.length}/${agentSelections.length} DPA selections`);
  return resolved;
}

// ---------------------------------------------------------------------------
// DPA
// ---------------------------------------------------------------------------

/**
 * Transform a DPA agent response into an ATC API payload.
 * Location geo_ids are resolved from the Location collection via LocationService.
 */
export async function buildDpaPayload(
  agentResponse: Record<string, any>,
  airlineId: string,
  language: string,
  fallbackSiteEditions: string[]
): Promise<DpaCreatePayload> {
  const selections = await resolveSelectionsWithGeoIds(
    airlineId,
    language,
    agentResponse.selections ?? []
  );

  return {
    name: (() => { const n = (agentResponse.name ?? 'AI Generated DPA').replace(/_/g, ' '); return `${n.charAt(0).toUpperCase() + n.slice(1)} ${Date.now()}`; })(),
    title: agentResponse.title ?? '',
    description: agentResponse.description ?? '',
    footer: '',
    active: true,
    available_for_home: true,
    max_routes: agentResponse.max_routes ?? 20,
    ...(agentResponse.fares_per_route != null && { fares_per_route: agentResponse.fares_per_route }),
    site_editions: agentResponse.site_editions?.length ? agentResponse.site_editions : fallbackSiteEditions,
    selections,
    from_departure_date: agentResponse.departure_date ?? '',
    to_return_date: agentResponse.return_date ?? '',
    range_type: agentResponse.range_type ?? 'dynamic_time_frame',
    ...(agentResponse.default_time_frame != null && { default_time_frame: agentResponse.default_time_frame }),
    ...(agentResponse.travel_class && { travel_class: agentResponse.travel_class }),
    ...(agentResponse.redemption_unit && { redemption_unit: agentResponse.redemption_unit }),
    // journey_type in agent response maps to flight_type in the ATC API
    ...(agentResponse.journey_type && { flight_type: agentResponse.journey_type }),
    // Always include trip duration and price bounds; -1 means no limit in the ATC API
    min_trip_duration: agentResponse.min_trip_duration ?? -1,
    max_trip_duration: agentResponse.max_trip_duration ?? -1,
    min_price: agentResponse.min_price ?? -1,
    max_price: agentResponse.max_price ?? -1,
    // Always include filters — sanitize to ensure field names and values are API-compatible
    // Log the raw filters object to help diagnose any future validation errors
    filters: (() => {
      const raw = agentResponse.filters;
      console.log(`[ModuleApiService] Raw DPA filters from agent: ${JSON.stringify(raw)}`);
      const sanitized = sanitizeDpaFilters(raw ?? {});
      console.log(`[ModuleApiService] Sanitized DPA filters: ${JSON.stringify(sanitized)}`);
      return sanitized;
    })(),
    ai_generated: true,
  };
}

/**
 * POST a DPA module to the ATC API.
 * Returns the created document including its `id`.
 */
// ---------------------------------------------------------------------------
// Shared response helper
// ---------------------------------------------------------------------------

/**
 * Extract the module `id` from an ATC API create response.
 *
 * The API returns one of:
 *   - New record:  { "id": "<objectId>", "message": "..." }
 *   - Update:      "<plain success string>"
 *
 * If neither yields an id, returns null so callers can fall back gracefully.
 */
function extractModuleId(responseData: unknown, label: string): string | null {
  if (responseData && typeof responseData === 'object' && !Array.isArray(responseData)) {
    const id = (responseData as Record<string, unknown>)['id'];
    if (id && typeof id === 'string') return id;
  }
  // Unexpected format — log the raw body for debugging
  console.warn(
    `[ModuleApiService] ${label}: could not extract id from response. Full body: ${JSON.stringify(responseData)}`
  );
  return null;
}

export async function createDpaModule(
  airlineId: string,
  language: string,
  payload: DpaCreatePayload,
  authToken: string
): Promise<ModuleCreateResult> {
  const url = `${settings.openairApiBaseUrl}/api/standard_fare_module/${encodeURIComponent(airlineId)}/${encodeURIComponent(language)}`;
  console.log(`[ModuleApiService] POST DPA ${url}`);

  const response = await axios.post<unknown>(url, payload, {
    headers: { 'Content-Type': 'application/json', Authorization: authToken },
  });

  const id = extractModuleId(response.data, 'DPA');
  console.log(`[ModuleApiService] DPA created with id: ${id}`);
  return { id: id ?? '', ...((response.data as Record<string, unknown>) ?? {}) };
}

// ---------------------------------------------------------------------------
// Interlinking
// ---------------------------------------------------------------------------

/**
 * Transform an interlinking agent response into an ATC API payload.
 *
 * The following values are always fixed for Custom Page interlinking:
 *   placement_template_id  = "cp"
 *   placement_template_name = "Custom Page"
 *   link_type              = "EXACT_MATCH"
 */

// ---------------------------------------------------------------------------
// Interlinking — location selection helpers
// ---------------------------------------------------------------------------

interface LocationSelectionEntry {
  geo_id: string;
  name: string;
  language_name?: string;
  slug?: string;
  airport_code?: string;
}

/**
 * Fetch the first (origin) selection list for a given template and site edition.
 * Endpoint: GET /api/common/locations/first_selection/{airline_id}/{site_edition}/{template_id}
 */
async function fetchInterlinkingFirstSelection(
  airlineId: string,
  siteEdition: string,
  templateId: string,
  authToken: string
): Promise<LocationSelectionEntry[]> {
  const url = `${settings.openairApiBaseUrl}/api/common/locations/first_selection/${encodeURIComponent(airlineId)}/${encodeURIComponent(siteEdition)}/${encodeURIComponent(templateId)}`;
  try {
    const response = await axios.get<LocationSelectionEntry[]>(url, {
      headers: { Authorization: authToken },
    });
    const entries = Array.isArray(response.data) ? response.data : [];
    return entries.filter((e) => e.geo_id !== 'All');
  } catch (err: any) {
    console.warn(`[ModuleApiService] fetchInterlinkingFirstSelection failed (${templateId}/${siteEdition}):`, err?.message ?? err);
    return [];
  }
}

/**
 * Fetch the second (destination) selection list for a given template, origin geo_id and site edition.
 * Endpoint: GET /api/common/locations/second_selection/{airline_id}/{template_id}/{geo_id}/{site_edition}
 */
async function fetchInterlinkingSecondSelection(
  airlineId: string,
  templateId: string,
  geoId: string,
  siteEdition: string,
  authToken: string
): Promise<LocationSelectionEntry[]> {
  const url = `${settings.openairApiBaseUrl}/api/common/locations/second_selection/${encodeURIComponent(airlineId)}/${encodeURIComponent(templateId)}/${encodeURIComponent(geoId)}/${encodeURIComponent(siteEdition)}`;
  try {
    const response = await axios.get<LocationSelectionEntry[]>(url, {
      headers: { Authorization: authToken },
    });
    const entries = Array.isArray(response.data) ? response.data : [];
    return entries.filter((e) => e.geo_id !== 'All');
  } catch (err: any) {
    console.warn(`[ModuleApiService] fetchInterlinkingSecondSelection failed (${templateId}/${geoId}):`, err?.message ?? err);
    return [];
  }
}

function matchLocation(list: LocationSelectionEntry[], search: string): LocationSelectionEntry | undefined {
  const needle = search.toLowerCase();
  return (
    list.find((e) => (e.language_name ?? '').toLowerCase().startsWith(needle)) ??
    list.find((e) => (e.name ?? '').toLowerCase().startsWith(needle)) ??
    list.find((e) => (e.language_name ?? '').toLowerCase().includes(needle)) ??
    list.find((e) => (e.name ?? '').toLowerCase().includes(needle))
  );
}

function formatRouteName(siteEdition: string, originName: string, destinationName: string): string {
  if (originName && destinationName) return `${siteEdition} : ${originName} - ${destinationName}`;
  if (originName) return `${siteEdition} : From - ${originName}`;
  if (destinationName) return `${siteEdition} : To - ${destinationName}`;
  return `${siteEdition} : Home`;
}

/**
 * Resolve an AI agent's links_selection (which uses plain city names) into
 * proper ATC InterlinkingLinkSelection objects with geo_ids.
 *
 * Mirrors the _validateAndMapAILinksSelection logic from the OpenAir UI.
 */
export async function resolveInterlinkingLinksSelection(
  agentLinks: Array<Record<string, any>>,
  airlineId: string,
  siteEdition: string,
  customPages: Array<{ id: string; name: string }>,
  authToken: string
): Promise<InterlinkingLinkSelection[]> {
  if (!agentLinks?.length) return [];

  const resolved: InterlinkingLinkSelection[] = [];
  // Cache first/second selections within this resolution call to avoid redundant HTTP requests
  const firstSelectionCache = new Map<string, LocationSelectionEntry[]>();
  const secondSelectionCache = new Map<string, LocationSelectionEntry[]>();

  for (const aiLink of agentLinks) {
    const templateId: string = aiLink.template_id ?? '';

    // Custom page links — resolve by custom_page_id, no geo_id needed
    if (aiLink.custom_page_id) {
      const cp = customPages.find((p) => p.id === aiLink.custom_page_id);
      if (cp) {
        resolved.push({
          text: aiLink.text ?? formatRouteName(siteEdition, '', cp.name),
          Origin: null,
          Destination: null,
          SiteEdition: siteEdition,
          template_id: 'cp',
          custom_page_id: aiLink.custom_page_id,
        });
      }
      continue;
    }

    // Skip links with no usable template (cp-only links without a custom_page_id)
    if (!templateId || templateId === 'cp') continue;

    const firstKey = `${templateId}_${siteEdition}`;
    if (!firstSelectionCache.has(firstKey)) {
      const entries = await fetchInterlinkingFirstSelection(airlineId, siteEdition, templateId, authToken);
      console.log(`[ModuleApiService] Interlinking first selection for template ${templateId}/${siteEdition}: ${entries.length} entries. Sample names: ${entries.slice(0, 5).map((e) => e.name).join(', ')}`);
      firstSelectionCache.set(firstKey, entries);
    }
    const firstSelection = firstSelectionCache.get(firstKey)!;

    let originGeoId = '';
    let originName = '';
    let destinationGeoId = '';
    let destinationName = '';

    // Resolve Origin
    if (aiLink.Origin) {
      const match = matchLocation(firstSelection, aiLink.Origin);
      if (!match) {
        console.warn(`[ModuleApiService] Interlinking: could not resolve origin "${aiLink.Origin}" for template ${templateId} — skipping link`);
        continue;
      }
      originGeoId = match.geo_id;
      originName = match.language_name && match.language_name !== match.name ? match.language_name : match.name;
    }

    // Resolve Destination
    if (aiLink.Destination) {
      const destList = originGeoId
        ? await (async () => {
            const secondKey = `${templateId}_${originGeoId}`;
            if (!secondSelectionCache.has(secondKey)) {
              secondSelectionCache.set(secondKey, await fetchInterlinkingSecondSelection(airlineId, templateId, originGeoId, siteEdition, authToken));
            }
            return secondSelectionCache.get(secondKey)!;
          })()
        : firstSelection;

      const match = matchLocation(destList, aiLink.Destination);
      if (!match) {
        console.warn(`[ModuleApiService] Interlinking: could not resolve destination "${aiLink.Destination}" for template ${templateId} — skipping link`);
        continue;
      }
      destinationGeoId = match.geo_id;
      destinationName = match.language_name && match.language_name !== match.name ? match.language_name : match.name;
    }

    resolved.push({
      text: aiLink.text ?? formatRouteName(siteEdition, originName, destinationName),
      Origin: originGeoId,
      Destination: destinationGeoId,
      SiteEdition: siteEdition,
      template_id: templateId,
      custom_page_id: aiLink.custom_page_id ?? null,
    });
  }

  console.log(`[ModuleApiService] Interlinking: resolved ${resolved.length}/${agentLinks.length} link(s)`);
  return resolved;
}

export function buildInterlinkingPayload(
  agentResponse: Record<string, any>,
  fallbackSiteEdition: string
): InterlinkingCreatePayload {
  const vis = agentResponse.visualization_settings ?? {};

  return {
    internal_name: `${agentResponse.internal_name ?? 'AI Generated Interlinking'} ${Date.now()}`,
    module_title: agentResponse.module_title ?? '',
    site_edition: agentResponse.site_edition ?? fallbackSiteEdition,
    active: true,
    link_type: 'EXACT_MATCH',
    placement_template_id: 'cp',
    placement_template_name: 'Custom Page',
    link_template_id: '',
    link_template_name: '',
    link_text: '',
    number_of_links: agentResponse.number_of_links ?? 10,
    visualization_settings: {
      include_images: vis.include_images ?? false,
      visualization_type: vis.visualization_type ?? 'List',
      number_columns: vis.number_columns ?? 3,
      text_alignment: vis.text_alignment ?? 'Standard',
      items_per_page: vis.items_per_page ?? 15,
      text_overlay: vis.text_overlay ?? false,
    },
    ...(agentResponse.links_selection?.length && { links_selection: agentResponse.links_selection }),
    ...(agentResponse.link_text_by_template && { link_text_by_template: agentResponse.link_text_by_template }),
    ai_generated: true,
  };
}

/**
 * POST an interlinking module to the ATC API.
 * Returns the created document including its `id`.
 */
export async function createInterlinkingModule(
  airlineCode: string,
  language: string,
  payload: InterlinkingCreatePayload,
  authToken: string
): Promise<ModuleCreateResult> {
  const url = `${settings.openairApiBaseUrl}/api/interlinking_module/${encodeURIComponent(airlineCode)}/${encodeURIComponent(language)}`;
  console.log(`[ModuleApiService] POST Interlinking ${url}`);

  const response = await axios.post<unknown>(url, payload, {
    headers: { 'Content-Type': 'application/json', Authorization: authToken },
  });

  const id = extractModuleId(response.data, 'Interlinking');
  console.log(`[ModuleApiService] Interlinking created with id: ${id}`);
  return { id: id ?? '', ...((response.data as Record<string, unknown>) ?? {}) };
}

// ---------------------------------------------------------------------------
// Asset (Axon)
// ---------------------------------------------------------------------------

/**
 * Transform an asset (axon) agent response into an ATC API payload.
 */
export function buildAssetPayload(agentResponse: Record<string, any>): AssetCreatePayload {
  const rawContent = agentResponse.widgetCode ?? agentResponse.content ?? '';
  const content = Array.isArray(rawContent) ? rawContent.join('') : String(rawContent);

  return {
    name: `${agentResponse.name ?? 'AI Generated Asset'} ${Date.now()}`,
    type: 'CustomPage',
    content,
    tags: Array.isArray(agentResponse.tags) ? agentResponse.tags.map(String) : [],
    ai_generated: true,
    disable_lazy_load: agentResponse.disable_lazy_load ?? false,
  };
}

/**
 * POST an asset to the ATC API.
 * Returns the created document including its `id`.
 */
export async function createAssetModule(
  airlineId: string,
  language: string,
  payload: AssetCreatePayload,
  authToken: string
): Promise<ModuleCreateResult> {
  const url = `${settings.openairApiBaseUrl}/api/common/assets/${encodeURIComponent(airlineId)}/${encodeURIComponent(language)}`;
  console.log(`[ModuleApiService] POST Asset ${url}`);

  const response = await axios.post<unknown>(url, payload, {
    headers: { 'Content-Type': 'application/json', Authorization: authToken },
  });

  const id = extractModuleId(response.data, 'Asset');
  console.log(`[ModuleApiService] Asset created with id: ${id}`);
  return { id: id ?? '', ...((response.data as Record<string, unknown>) ?? {}) };
}

// ---------------------------------------------------------------------------
// Placement templates
// ---------------------------------------------------------------------------

/**
 * Fetch the placement templates available for an airline from the ATC API.
 * Used to populate the `validPlacementTemplates` metadata field for interlinking agents.
 *
 * Falls back to a minimal Custom Page-only list if the request fails.
 */
export async function fetchPlacementTemplates(
  airlineId: string,
  authToken: string
): Promise<PlacementTemplate[]> {
  const url = `${settings.openairApiBaseUrl}/api/common/${encodeURIComponent(airlineId)}/templates?campaign=true`;
  console.log(`[ModuleApiService] GET placement templates ${url}`);
  try {
    const response = await axios.get<Array<{ id: string; name: string; template_code: string }>>(url, {
      headers: { Authorization: authToken },
    });
    return response.data.map(({ id, name, template_code }) => ({ id, name, template_code }));
  } catch (err: any) {
    console.warn('[ModuleApiService] Could not fetch placement templates, using fallback:', err?.message ?? err);
    return [{ id: 'custom_page', name: 'Custom Page', template_code: 'custom_page' }];
  }
}

/**
 * Fetch all existing custom pages for an airline from the ATC API.
 * Returns a minimal {id, name} list for use as interlinking agent context.
 */
export async function fetchCustomPages(
  airlineId: string,
  authToken: string
): Promise<Array<{ id: string; name: string }>> {
  const url = `${settings.openairApiBaseUrl}/api/common/custom_pages_v2/${encodeURIComponent(airlineId)}`;
  console.log(`[ModuleApiService] GET custom pages ${url}`);
  try {
    const response = await axios.get<Array<{ id: string; name: string }>>(url, {
      headers: { Authorization: authToken },
    });
    const pages = Array.isArray(response.data) ? response.data : [];
    console.log(`[ModuleApiService] Fetched ${pages.length} custom page(s)`);
    return pages.map(({ id, name }) => ({ id, name }));
  } catch (err: any) {
    console.warn('[ModuleApiService] Could not fetch custom pages:', err?.message ?? err);
    return [];
  }
}
