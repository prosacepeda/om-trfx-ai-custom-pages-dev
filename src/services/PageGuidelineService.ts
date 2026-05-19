/**
 * PageGuideline Service
 *
 * Fetches a PageGuideline document from MongoDB by its _id (ObjectId).
 * The caller supplies the raw 24-char hex string received as page_guideline_id
 * in the API request payload; this service converts it to an ObjectId before
 * querying the PageGuidelines collection.
 *
 * Returns null when the identifier is not found, letting callers fall back
 * to the system-level defaults in config/guidelines.ts.
 */
import { ObjectId } from 'mongodb';
import { getDatabase } from '../database/mongodb';
import { PageGuideline, PageGuidelineSchema } from '../schemas/PageGuideline';

/**
 * Look up a tenant-level PageGuideline by its MongoDB document ID.
 *
 * @param pageGuidelineId - 24-char hex ObjectId string (the page_guideline_id field in API payloads)
 * @returns Parsed PageGuideline document or null if not found / invalid id
 */
export async function fetchPageGuideline(pageGuidelineId: string): Promise<PageGuideline | null> {
  if (!ObjectId.isValid(pageGuidelineId)) {
    return null;
  }

  const db = await getDatabase();
  const doc = await db.collection('PageGuideline').findOne({ _id: new ObjectId(pageGuidelineId) });

  if (!doc) {
    return null;
  }

  // Strip MongoDB's _id before parsing so Zod does not reject an unknown field
  const { _id, ...rest } = doc;
  void _id;

  const parsed = PageGuidelineSchema.safeParse(rest);
  if (!parsed.success) {
    console.error(
      `[PageGuidelineService] Schema validation failed for id "${pageGuidelineId}":`,
      JSON.stringify(parsed.error.flatten(), null, 2)
    );
    return null;
  }

  return parsed.data;
}
