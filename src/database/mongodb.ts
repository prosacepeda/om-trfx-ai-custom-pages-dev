/**
 * MongoDB Database Connection
 */
import { MongoClient, Db } from 'mongodb';
import { settings } from '../config/settings';

let client: MongoClient | null = null;
let database: Db | null = null;

/**
 * Connect to MongoDB
 */
export async function connectToMongoDB(): Promise<Db> {
  if (database) {
    return database;
  }

  try {
    client = new MongoClient(settings.mongodbUri);
    await client.connect();

    database = client.db(settings.mongodbDb);

    // Create indexes
    await database.collection('AICustomPageJob').createIndex({ job_id: 1 }, { unique: true });
    await database.collection('AICustomPageJob').createIndex({ airline_code: 1, created_at: -1 });
    await database.collection('AICustomPageJob').createIndex({ status: 1 });

    await database.collection('modules').createIndex({ module_id: 1 }, { unique: true });
    await database.collection('modules').createIndex({ module_type: 1 });
    await database.collection('modules').createIndex({ created_at: -1 });

    await database.collection('PageGuideline').createIndex({ airline_code: 1 });
    await database.collection('PageGuideline').createIndex({ category: 1 });
    await database.collection('PageGuideline').createIndex({ airline_code: 1, category: 1 });

    console.log(`✅ Connected to MongoDB: ${settings.mongodbDb}`);

    return database;
  } catch (error) {
    console.error('❌ MongoDB connection error:', error);
    throw error;
  }
}

/**
 * Backwards-compatible alias
 */
export async function connectToDatabase(): Promise<Db> {
  return connectToMongoDB();
}

/**
 * Close MongoDB connection
 */
export async function closeMongoDB(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
    database = null;
    console.log('✅ Closed MongoDB connection');
  }
}

/**
 * Get database instance
 */
export async function getDatabase(): Promise<Db> {
  if (!database) {
    return await connectToMongoDB();
  }
  return database;
}
