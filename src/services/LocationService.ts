/**
 * LocationService
 *
 * TypeScript port of the PHP loadLocations() function.
 * Queries MongoDB collections directly (no ODM).
 *
 * Assumed document schemas (mirrors the PHP Doctrine ODM models):
 *
 * Airline   { _id: ObjectId, multiTenantLocation?: boolean, airlineIdentificator?: string }
 * Route     { airline_id: string, origin_airport_code: string, destination_airport_code: string, airline_code: string, approved: boolean, ... }
 * Location  { slug: string, airportCode: string, defaultAirportCode?: Record<string,string>,
 *             name: string, geoId: string, type: string, language: string }
 *           — "type" values: "Airport" | "City" | "State" | "Country" | "Region"
 *           — "language" is "English_en" for base records, or the language tag for translations
 *
 * Hierarchy is stored as separate Location documents of type "State" / "Country" that share the
 * same airportCode as the City they belong to.
 */

import { Db, ObjectId } from 'mongodb';
import { getDatabase } from '../database/mongodb';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface LocationEntry {
  geo_id: string;
  name: string;
  language_name: string;
  airport_code: string;
}

export interface LoadLocationsResult {
  data: {
    origin_locations: Record<string, LocationEntry>;
    destination_locations: Record<string, LocationEntry>;
    main_variables: string[];
    origin_location_type: string;
    destination_location_type: string;
  };
  response_code: number;
  message: string;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Resolve the Location collection name for an airline.
 * Mirrors: $airline->getMultiTenantLocation() ? "Location" + strtoupper($airline->getAirlineIdentificator()) : "Location"
 */
function resolveLocationCollection(airline: Record<string, any>): string {
  if (airline.multiTenantLocation && airline.airlineIdentificator) {
    return `Location${airline.airlineIdentificator.toUpperCase()}`;
  }
  return 'Location';
}

/**
 * Fetch unique airport codes from the Route collection for a given airline and category.
 * Mirrors: $dm->getRepository(Route::class)->getCodesByCategory($airline_id, "origin"|"destination")
 */
async function getRouteCodesByCategory(
  db: Db,
  airlineId: string,
  category: 'origin' | 'destination'
): Promise<string[]> {
  const field = category === 'origin' ? 'origin_airport_code' : 'destination_airport_code';
  const docs = await db
    .collection('Route')
    .find({ airline_id: airlineId }, { projection: { [field]: 1, _id: 0 } })
    .toArray();

  const codes = docs
    .map((d) => d[field])
    .filter((c): c is string => typeof c === 'string' && c.trim() !== '');

  return [...new Set(codes)];
}

/**
 * Fetch Location documents of a given type whose airportCode is in the provided list.
 * Mirrors: $locationRepository->getLocation("English_en", $location_type, "", "", false, $airport_codes)
 */
async function getLocationsByTypeAndCodes(
  db: Db,
  locationCollection: string,
  locationType: string,
  airportCodes: string[]
): Promise<any[]> {
  return db
    .collection(locationCollection)
    .find(
      {
        language: 'English_en',
        location_type: locationType,
        airport_code: { $in: airportCodes },
      },
      {
        projection: {
          slug: 1,
          aliases: 1,
          airport_code: 1,
          default_airport_code: 1,
          name: 1,
          geo_id: 1,
          _id: 0,
        },
      }
    )
    .toArray();
}

/**
 * Build a map of geoId → { name } for the requested language.
 * Mirrors: $this->location_service->getLanguageLocationNameInfo($airline, $language)
 */
async function getLanguageLocationNameInfo(
  db: Db,
  locationCollection: string,
  language: string
): Promise<Record<string, { name: string }>> {
  const docs = await db
    .collection(locationCollection)
    .find({ language }, { projection: { geo_id: 1, name: 1, _id: 0 } })
    .toArray();

  const map: Record<string, { name: string }> = {};
  for (const doc of docs) {
    if (doc.geo_id) {
      map[String(doc.geo_id)] = { name: doc.name ?? '' };
    }
  }
  return map;
}

/**
 * Build a two-level hierarchy map: { State: { airportCode: { name } }, Country: { airportCode: { name } } }
 * Mirrors: $this->location_service->getHierarchyNames($location_collection)
 *
 * State and Country documents in the Location collection share the same airportCode as the
 * City they belong to, allowing a direct lookup by city airport code.
 */
async function getHierarchyNames(
  db: Db,
  locationCollection: string
): Promise<Record<string, Record<string, { name: string }>>> {
  const hierarchy: Record<string, Record<string, { name: string }>> = {
    State: {},
    Country: {},
  };

  const docs = await db
    .collection(locationCollection)
    .find(
      { language: 'English_en', location_type: { $in: ['State', 'Country'] } },
      { projection: { location_type: 1, airport_code: 1, name: 1, _id: 0 } }
    )
    .toArray();

  for (const doc of docs) {
    if (doc.location_type && doc.airport_code) {
      hierarchy[doc.location_type][doc.airport_code] = { name: doc.name ?? '' };
    }
  }

  return hierarchy;
}

/**
 * Build a single LocationEntry from a Location document.
 */
function buildLocationEntry(
  doc: any,
  locationType: string,
  airlineId: string,
  hierarchyData: Record<string, Record<string, { name: string }>>,
  locationsLanguage: Record<string, { name: string }>
): LocationEntry {
  const airportCode: string = doc.airport_code ?? '';
  const defaultAirportCodes: Record<string, string> | null = doc.default_airport_code ?? null;
  const defaultAc =
    defaultAirportCodes && airlineId in defaultAirportCodes
      ? defaultAirportCodes[airlineId]
      : airportCode;

  // Build display name: "JFK - Name" for Airports, "Name, State, Country" for Cities
  let hierarchyStr =
    locationType === 'Airport' ? `${airportCode} - ${doc.name}` : doc.name ?? '';

  if (
    locationType === 'City' &&
    hierarchyData['State']?.[airportCode]?.name &&
    hierarchyData['Country']?.[airportCode]?.name
  ) {
    hierarchyStr = `${hierarchyStr}, ${hierarchyData['State'][airportCode].name}, ${hierarchyData['Country'][airportCode].name}`;
  }

  const geoId = String(doc.geo_id ?? '');

  return {
    geo_id: geoId,
    name: hierarchyStr,
    language_name: locationsLanguage[geoId]?.name ?? '',
    airport_code: defaultAc,
  };
}

// ---------------------------------------------------------------------------
// Main exported function
// ---------------------------------------------------------------------------

/**
 * Load origin and destination locations for a given airline, language, and variable spec.
 *
 * @param airlineId             - Airline MongoDB ObjectId string
 * @param language              - Language tag, e.g. "English_en" or "Spanish_es"
 * @param originVariables       - Variable spec like "Origin.City" or "all"
 * @param destinationVariables  - Variable spec like "Destination.Airport" or "all"
 */
export async function loadLocations(
  airlineId: string,
  language: string,
  originVariables: string,
  destinationVariables: string
): Promise<LoadLocationsResult> {
  const originLocations: Record<string, LocationEntry> = {};
  const destinationLocations: Record<string, LocationEntry> = {};
  let mainVariables: string[] = [];
  let originLocationType = 'all';
  let destinationLocationType = 'all';
  let message = '';
  let responseCode = 400;

  try {
    const db = await getDatabase();

    // --- Find the airline ---
    let airlineQuery: any;
    try {
      airlineQuery = { _id: new ObjectId(airlineId) };
    } catch {
      airlineQuery = { _id: airlineId };
    }

    const airline = await db.collection('Airline').findOne(airlineQuery);

    if (!airline) {
      return {
        data: { origin_locations: originLocations, destination_locations: destinationLocations, main_variables: mainVariables, origin_location_type: originLocationType, destination_location_type: destinationLocationType },
        response_code: 400,
        message: 'Invalid airline id',
      };
    }

    // --- Build main_variables list (mirrors PHP arsort: descending → "Origin" before "Destination") ---
    if (originVariables !== 'all') mainVariables.push(originVariables);
    if (destinationVariables !== 'all') mainVariables.push(destinationVariables);

    // arsort: descending string sort — "Origin.X" > "Destination.X" so Origin stays first
    mainVariables.sort((a, b) => b.localeCompare(a));

    // --- Validate: each entry must be "Prefix.LocationType" ---
    const variablesOk = mainVariables.every((v) => v.split('.').length === 2);

    if (!variablesOk) {
      return {
        data: { origin_locations: originLocations, destination_locations: destinationLocations, main_variables: mainVariables, origin_location_type: originLocationType, destination_location_type: destinationLocationType },
        response_code: 400,
        message: `Wrong variables sent: ${mainVariables.join(', ')}`,
      };
    }

    responseCode = 200;

    const locationCollection = resolveLocationCollection(airline);

    // Fetch translated names once (only needed for non-English languages)
    const locationsLanguage =
      language !== 'English_en'
        ? await getLanguageLocationNameInfo(db, locationCollection, language)
        : {};

    // --- Process each variable ---
    for (const mainVariable of mainVariables) {
      const [prefix, locationType] = mainVariable.split('.');

      if (prefix === 'Origin') {
        originLocationType = locationType;

        const originAirportCodes = await getRouteCodesByCategory(db, airlineId, 'origin');
        const locations = await getLocationsByTypeAndCodes(
          db,
          locationCollection,
          locationType,
          originAirportCodes
        );

        const hierarchyData =
          locationType === 'City'
            ? await getHierarchyNames(db, locationCollection)
            : { State: {}, Country: {} };

        for (const loc of locations) {
          const slug: string = loc.aliases?.[airlineId] || loc.slug || '';
          if (slug && !(slug in originLocations)) {
            originLocations[slug] = buildLocationEntry(
              loc,
              locationType,
              airlineId,
              hierarchyData,
              locationsLanguage
            );
          }
        }
      } else {
        // Destination — only fetched when no origin locations were resolved
        destinationLocationType = locationType;

        if (Object.keys(originLocations).length === 0 && prefix === 'Destination') {
          const destinationAirportCodes = await getRouteCodesByCategory(db, airlineId, 'destination');
          const locations = await getLocationsByTypeAndCodes(
            db,
            locationCollection,
            locationType,
            destinationAirportCodes
          );

          const hierarchyData =
            locationType === 'City'
              ? await getHierarchyNames(db, locationCollection)
              : { State: {}, Country: {} };

          for (const loc of locations) {
            const slug: string = loc.aliases?.[airlineId] || loc.slug || '';
            if (slug && !(slug in destinationLocations)) {
              destinationLocations[slug] = buildLocationEntry(
                loc,
                locationType,
                airlineId,
                hierarchyData,
                locationsLanguage
              );
            }
          }
        }
      }
    }
  } catch (err: any) {
    return {
      data: {
        origin_locations: originLocations,
        destination_locations: destinationLocations,
        main_variables: mainVariables,
        origin_location_type: originLocationType,
        destination_location_type: destinationLocationType,
      },
      response_code: 500,
      message: err?.message ?? String(err),
    };
  }

  return {
    data: {
      origin_locations: originLocations,
      destination_locations: destinationLocations,
      main_variables: mainVariables,
      origin_location_type: originLocationType,
      destination_location_type: destinationLocationType,
    },
    response_code: responseCode,
    message,
  };
}

// ---------------------------------------------------------------------------
// Fallback: name-only geo_id lookup (no route airport code filtering)
// ---------------------------------------------------------------------------

/**
 * Look up a Location document by (name contains, type) without filtering by route airport codes.
 *
 * Used as a fallback for Region / Country type locations whose airportCodes don't align
 * with individual route-level codes — the same scenario where loadLocations returns empty.
 *
 * Returns the first matching LocationEntry, or null if not found.
 */
export async function findLocationGeoIdByName(
  airlineId: string,
  language: string,
  locationType: string,
  locationName: string
): Promise<LocationEntry | null> {
  try {
    const db = await getDatabase();

    let airlineQuery: any;
    try {
      airlineQuery = { _id: new ObjectId(airlineId) };
    } catch {
      airlineQuery = { _id: airlineId };
    }

    const airline = await db.collection('Airline').findOne(airlineQuery);
    if (!airline) return null;

    const locationCollection = resolveLocationCollection(airline);
    const needle = locationName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    const doc = await db.collection(locationCollection).findOne(
      {
        language: 'English_en',
        location_type: locationType,
        name: { $regex: new RegExp(needle, 'i') },
      },
      { projection: { slug: 1, airport_code: 1, default_airport_code: 1, name: 1, geo_id: 1, _id: 0 } }
    );

    if (!doc?.geo_id) return null;

    // Translated name for non-English
    let languageName = doc.name ?? '';
    if (language !== 'English_en') {
      const translated = await db.collection(locationCollection).findOne(
        { language, geo_id: doc.geo_id },
        { projection: { name: 1, _id: 0 } }
      );
      languageName = translated?.name ?? languageName;
    }

    return {
      geo_id: String(doc.geo_id),
      name: doc.name ?? '',
      language_name: languageName,
      airport_code: doc.default_airport_code?.[airlineId] ?? doc.airport_code ?? '',
    };
  } catch {
    return null;
  }
}
