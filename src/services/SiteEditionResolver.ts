import { Db, ObjectId } from 'mongodb';
import { getDatabase } from '../database/mongodb';

export type IntentLocationType = 'Region' | 'Country' | 'State' | 'City' | 'Airport';

export type SiteEditionDoc = {
  name: string;
  language: string;
  country: string;
  country_geo_id: string | number;
  global?: boolean;
  airline_id?: string | ObjectId;
};

export type SiteEditionResolution = {
  origin: string;
  origin_type: IntentLocationType;
  country_geo_ids: Array<string | number>;
  site_editions: SiteEditionDoc[];
  // Convenience for CP payloads (what `draft.site_editions` expects)
  site_edition_names: string[];
};

type AirlineDoc = {
  airline_identificator?: string;
  airline_identifier?: string;
  code?: string;
  multi_tenant_location?: boolean;
  airline_id?: string | ObjectId;
  _id?: ObjectId;
};

type LocationDoc = {
  name: string;
  location_type: IntentLocationType | string;
  geo_id: string | number;
  location_parents?: string;
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function findOneAny(db: Db, collectionNames: string[], query: any): Promise<any | null> {
  for (const name of collectionNames) {
    try {
      const doc = await db.collection(name).findOne(query);
      if (doc) return doc;
    } catch {
      // Ignore missing collection / query errors and try next
    }
  }
  return null;
}

async function findManyAny(db: Db, collectionNames: string[], query: any): Promise<any[]> {
  for (const name of collectionNames) {
    try {
      const docs = await db.collection(name).find(query).toArray();
      if (docs && docs.length) return docs;
    } catch {
      // try next
    }
  }
  return [];
}

function normalizeGeoIdValues(ids: Array<string | number>): Array<string | number> {
  const out: Array<string | number> = [];
  for (const id of ids) {
    if (id === null || id === undefined) continue;
    out.push(id);
    if (typeof id === 'string') {
      const asNum = Number(id);
      if (!Number.isNaN(asNum)) out.push(asNum);
    }
    if (typeof id === 'number') {
      out.push(String(id));
    }
  }
  return Array.from(new Set(out.map((x) => `${typeof x}:${x}`))).map((key) => {
    const [t, v] = key.split(':');
    return t === 'number' ? Number(v) : v;
  });
}

export async function resolveSiteEditionsFromIntent(input: {
  airlineCode: string;
  language: string;
  intent_location_name?: string;
  intent_location_type?: IntentLocationType;
}): Promise<SiteEditionResolution | { site_edition_names: ['all'] } > {
  const db = await getDatabase();

  const airlineCode = input.airlineCode.toUpperCase();
  const language = input.language;

  const name = (input.intent_location_name ?? '').trim();
  const type = input.intent_location_type;

  // Step 6.A — no origin identified
  if (!name || !type) {
    return { site_edition_names: ['all'] };
  }

  // Step 2 — resolve airline and choose location collection
  const airline = await db.collection('Airline').findOne(
    {
      airline_identificator: airlineCode.toLowerCase(),
    }
  ) as AirlineDoc | null;
  
  const airlineId = airline?.airline_id ?? airline?._id?.toString() ?? null;
  
  if (!airlineId) {
    return { site_edition_names: ['all'] };
  }
  
  const multiTenant = Boolean(airline?.multi_tenant_location);
  const airlineIdent = (airline?.airline_identificator ?? airlineCode).toUpperCase();

  const locationCollection = multiTenant ? `Location${airlineIdent}` : 'Location';

  // Step 2 — resolve location doc
  let location = (await findOneAny(db, [locationCollection], {
    name,
    location_type: type,
    language,
  })) as LocationDoc | null;

  // Generic fallback: handle common abbreviations/codes without hardcoding any country.
  // - Country codes like "US", "BR" (location_code)
  // - Airport codes like "JFK" (airport_code)
  if (!location) {
    const code = name.toUpperCase();
    if (/^[A-Z]{2}$/.test(code)) {
      location = (await findOneAny(db, [locationCollection], {
        location_code: code,
        language,
      })) as LocationDoc | null;
    } else if (/^[A-Z]{3}$/.test(code)) {
      location = (await findOneAny(db, [locationCollection], {
        airport_code: code,
        language,
      })) as LocationDoc | null;
    }
  }

  const siteEditionCollections = ['SiteEdition'];

  const globalFallback = async (): Promise<{ site_edition_names: ['all'] } | SiteEditionResolution> => {
    // Step 6.B — global same language
    const globals = (await findManyAny(db, siteEditionCollections, {
      airline_id: airlineId,
      language,
      global: true,
    })) as SiteEditionDoc[];

    if (globals.length) {
      return {
        origin: name,
        origin_type: type,
        country_geo_ids: [],
        site_editions: globals,
        site_edition_names: globals.map((s) => s.name).filter(Boolean),
      };
    }

    return { site_edition_names: ['all'] };
  };

  if (!location) {
    return await globalFallback();
  }

  // Step 3 — extract country geo ids
  let countryGeoIds: Array<string | number> = [];

  if (location.location_type === 'Country') {
    countryGeoIds = [location.geo_id];
  } else if (location.location_type === 'City' || location.location_type === 'State' || location.location_type === 'Airport') {
    const parents = (location.location_parents ?? '').split('_');
    const countryGeoId = parents[1];
    if (countryGeoId) countryGeoIds = [countryGeoId];
  } else if (location.location_type === 'Region') {
    const regionGeoId = String(location.geo_id);
    const countries = (await findManyAny(db, [locationCollection], {
      location_type: 'Country',
      language,
      location_parents: { $regex: new RegExp(`^${escapeRegExp(regionGeoId)}`) },
    })) as LocationDoc[];

    countryGeoIds = countries.map((c) => c.geo_id).filter((x) => x !== undefined && x !== null);
  }

  if (!countryGeoIds.length) {
    return await globalFallback();
  }

  // Step 4 — query site editions for these countries
  const inValues = normalizeGeoIdValues(countryGeoIds);
  const siteEditions = (await findManyAny(db, siteEditionCollections, {
    airline_id: airlineId,
    language,
    country_geo_id: { $in: inValues },
  })) as SiteEditionDoc[];

  if (!siteEditions.length) {
    return await globalFallback();
  }

  return {
    origin: name,
    origin_type: type,
    country_geo_ids: countryGeoIds,
    site_editions: siteEditions,
    site_edition_names: siteEditions.map((s) => s.name).filter(Boolean),
  };
}
