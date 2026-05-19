/**
 * CustomPage API Service
 *
 * Persists a generated custom page to the airTRFX OpenAir API.
 * Endpoint: POST /api/common/custom_pages_v2/{airlineId}
 *
 * The layout is intentionally excluded from this call — it is applied
 * in a subsequent request once the new custom page ID has been returned.
 *
 * Authentication: the caller's Auth0 Bearer token is forwarded as-is.
 */
import axios from 'axios';
import { settings } from '../config/settings';
import { Intent } from '../schemas/Intent';
import { getDatabase } from '../database/mongodb';

export interface CustomPageCreatePayload {
  name: string;
  title: string;
  url: string;
  expired_redirect_url: string;
  english_page_name: string;
  seo_title_tag: string;
  meta_description: string;
  geolocation: boolean;
  custom_header_code: string;
  custom_page_custom_context: Record<string, unknown>;
  default_image_url: string;
  start_date: string;
  end_date: string;
  start_time: string;
  end_time: string;
  index: boolean;
  has_background_image: boolean;
  site_editions: string[];
  include_dynamic_context: boolean;
  link_text: string;
  language: string;
  ai_generated: boolean;
}

export interface CustomPageCreateResult {
  id: string;
  [key: string]: unknown;
}

/**
 * Keep only characters accepted by the OpenAir name validation:
 * /[A-Za-z0-9_ &-]+$/
 * Everything else is replaced with a space.
 */
export function sanitiseName(value: string): string {
  return value
    .replace(/[^A-Za-z0-9_ &-]/g, ' ') // strip anything outside the allowed set
    .replace(/\s+/g, ' ')               // collapse multiple spaces
    .trim();
}

/**
 * Remove characters forbidden in the OpenAir URL field: & < >
 */
export function sanitiseUrl(value: string): string {
  return value
    .replace(/[&<>]/g, '')  // strip forbidden characters
    .replace(/-{2,}/g, '-') // collapse any double-hyphens introduced by removal
    .replace(/^-|-$/g, ''); // trim leading/trailing hyphens
}

/**
 * Build the create payload from agent-generated content.
 *
 * @param resolvedName - Pre-sanitised and deduplicated page name (from MainAgent).
 */
export function buildCustomPagePayload(
  intent: Intent,
  seoMetadata: { seo_title_tag?: string; meta_description?: string },
  pageContent: { title?: string; page_title_h1?: string; link_text?: string },
  urlSlug: string,
  resolvedName: string,
  language: string,
  siteEditions: string[],
  defaultImageUrl: string
): CustomPageCreatePayload {
  return {
    name: resolvedName,
    title: pageContent.page_title_h1 || pageContent.title || intent.theme,
    url: urlSlug,
    expired_redirect_url: '',
    english_page_name: '',
    seo_title_tag: seoMetadata.seo_title_tag || '',
    meta_description: seoMetadata.meta_description || '',
    geolocation: false,
    custom_header_code: '',
    custom_page_custom_context: {},
    default_image_url: defaultImageUrl,
    start_date: intent.start_date || '',
    end_date: intent.end_date || '',
    start_time: '',
    end_time: '',
    index: false,
    has_background_image: false,
    site_editions: siteEditions,
    include_dynamic_context: false,
    link_text: pageContent.link_text || '',
    language,
    ai_generated: true,
  };
}

/**
 * POST the custom page to the OpenAir API and return the created document.
 *
 * @param airlineId   - Airline MongoDB ID (used as path parameter)
 * @param payload     - Custom page fields (no layout)
 * @param authToken   - Raw Authorization header value, e.g. "Bearer eyJ..."
 */
export async function createCustomPageViaApi(
  airlineId: string,
  payload: CustomPageCreatePayload,
  authToken: string
): Promise<CustomPageCreateResult> {
  const url = `${settings.openairApiBaseUrl}/api/common/custom_pages_v2/${airlineId}`;

  console.log(`[CustomPageApiService] POST ${url}`);

  const response = await axios.post<CustomPageCreateResult>(url, payload, {
    headers: {
      'Content-Type': 'application/json',
      Authorization: authToken,
    },
  });

  console.log(`[CustomPageApiService] Created custom page id: ${response.data.id}`);
  return response.data;
}

/**
 * Fetch the URL slugs and names of all existing custom pages for a given airline
 * and language in a single query — used for deduplication before page creation.
 *
 * @param airlineId  - Airline MongoDB ID
 * @param language   - Language string (e.g. "English_en")
 * @returns Object with `urls` and `names` arrays (empty arrays on failure)
 */
export async function fetchExistingPages(
  airlineId: string,
  language: string
): Promise<{ urls: string[]; names: string[] }> {
  try {
    const db = await getDatabase();
    const docs = await db
      .collection('CustomPage')
      .find({ airline_id: airlineId, language }, { projection: { url: 1, name: 1, _id: 0 } })
      .toArray();
    const urls = docs
      .map((d) => d.url)
      .filter((u): u is string => typeof u === 'string' && u.trim() !== '');
    const names = docs
      .map((d) => d.name)
      .filter((n): n is string => typeof n === 'string' && n.trim() !== '');
    console.log(`[CustomPageApiService] Found ${urls.length} existing URLs and ${names.length} existing names for airline ${airlineId} / ${language}`);
    return { urls, names };
  } catch (err: any) {
    console.warn('[CustomPageApiService] Could not fetch existing pages (non-fatal):', err?.message ?? err);
    return { urls: [], names: [] };
  }
}

/**
 * POST the modular layout for an existing custom page.
 * Endpoint: POST /api/common/custom_pages_v2/layout/{airlineCode}/{language}/{customPageId}
 *
 * @param airlineCode    - Airline IATA code (e.g. "aa")
 * @param language       - Language string (e.g. "English_en")
 * @param customPageId   - The id returned by createCustomPageViaApi
 * @param modularLayout  - Array of column entries, each with a single item
 * @param authToken      - Raw Authorization header value
 */
export async function saveCustomPageLayout(
  airlineCode: string,
  language: string,
  customPageId: string,
  modularLayout: Array<{ type: 'column'; items: Record<string, string> }>,
  authToken: string
): Promise<unknown> {
  const url = `${settings.openairApiBaseUrl}/api/common/custom_pages_v2/layout/${encodeURIComponent(airlineCode)}/${encodeURIComponent(language)}/${encodeURIComponent(customPageId)}`;

  console.log(`[CustomPageApiService] POST layout ${url} (${modularLayout.length} columns)`);

  const response = await axios.post(
    url,
    { modular_layout: modularLayout },
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: authToken,
      },
    }
  );

  console.log(`[CustomPageApiService] Layout saved for custom page id: ${customPageId}`);
  return response.data;
}
