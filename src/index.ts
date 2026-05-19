/**
 * Custom Page Builder Agent - Express Application
 * Main entry point for the Node.js Google ADK implementation
 */
import express, { Request, Response, NextFunction } from 'express';
import { MainAgent } from './agents/MainAgent';
import { connectToDatabase, getDatabase } from './database/mongodb';
import { settings } from './config/settings';
import { requireAuth } from './middleware/auth';

const app = express();
app.use(express.json());

// Initialize main agent
const mainAgent = new MainAgent();

/**
 * POST /generate-custom-page
 * Create a new custom page generation job
 */
app.post('/generate-custom-page', requireAuth, async (req: Request, res: Response) => {
  try {
    const { prompt, airline_code, airline_id, language = 'English_en', page_guideline_id, airline_name } = req.body;

    if (!prompt || !airline_code || !airline_id) {
      return res.status(400).json({
        error: 'Missing required fields: prompt, airline_code, airline_id',
      });
    }

    // Generate job ID
    const jobId = `cp_job_${airline_code}_${Date.now()}_${Math.random().toString(36).substring(7)}`;

    // Create job in database
    const db = await getDatabase();
    await db.collection('AICustomPageJob').insertOne({
      job_id: jobId,
      status: 'INITIATED',
      prompt,
      airline_code,
      airline_id,
      language,
      page_guideline_id: page_guideline_id ?? null,
      created_at: new Date(),
      updated_at: new Date(),
    });

    // Forward the caller's Auth0 Bearer token for downstream OpenAir API calls
    const authToken = req.headers.authorization ?? '';

    // Process asynchronously
    processJob(jobId, prompt, airline_code, airline_id, language, authToken, page_guideline_id, airline_name).catch((error) => {
      console.error(`[Job ${jobId}] Error:`, error);
    });

    return res.status(202).json({
      job_id: jobId,
      status: 'INITIATED',
      message: 'Custom page generation started',
    });
  } catch (error) {
    console.error('[POST /generate-custom-page] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /job/:jobId
 * Get job status and results
 */
app.get('/job/:jobId', requireAuth, async (req: Request, res: Response) => {
  try {
    const { jobId } = req.params;

    const db = await getDatabase();
    const job = await db.collection('AICustomPageJob').findOne({ job_id: jobId });

    if (!job) {
      return res.status(404).json({ error: 'Job not found' });
    }

    return res.json(job);
  } catch (error) {
    console.error('[GET /job/:jobId] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /health
 * Health check endpoint
 */
app.get('/health', (req: Request, res: Response) => {
  void req;
  return res.json({
    status: 'healthy',
    service: 'custom-page-builder-agent',
    implementation: 'nodejs-google-adk',
    timestamp: new Date().toISOString(),
  });
});

/**
 * Process job asynchronously
 */
async function processJob(
  jobId: string,
  prompt: string,
  airlineCode: string,
  airlineId: string,
  language: string,
  authToken: string,
  pageGuidelineId?: string,
  airlineName?: string
): Promise<void> {
  const db = await getDatabase();

  try {
    console.log(`[Job ${jobId}] Starting processing...`);

    // Update status to PROCESSING
    await db.collection('AICustomPageJob').updateOne(
      { job_id: jobId },
      { $set: { status: 'PROCESSING', updated_at: new Date() } }
    );

    // Generate custom page
    const result = await mainAgent.generateCustomPage(prompt, airlineCode, airlineId, language, authToken, pageGuidelineId, airlineName);

    // Update job with results
    await db.collection('AICustomPageJob').updateOne(
      { job_id: jobId },
      {
        $set: {
          status: 'DRAFT',
          intent: result.intent,
          layout_plan: result.layout_plan,
          custom_page: result.custom_page,
          custom_page_id: result.custom_page_id ?? null,
          cp_api_response: result.cp_api_response ?? null,
          cp_api_error: result.cp_api_error ?? null,
          guideline_constraints: result.guideline_constraints,
          modules: result.modules ?? [],
          module_creation_enabled: result.module_creation_enabled,
          summary: result.summary,
          next_steps: result.next_steps,
          updated_at: new Date(),
        },
      }
    );

    console.log(`[Job ${jobId}] Completed successfully`);
  } catch (error) {
    console.error(`[Job ${jobId}] Failed:`, error);

    // Update job with error
    await db.collection('AICustomPageJob').updateOne(
      { job_id: jobId },
      {
        $set: {
          status: 'FAILED',
          error: String(error),
          updated_at: new Date(),
        },
        $inc: { retry_count: 1 },
      }
    );
  }
}

/**
 * Auth error handler — converts 401/403 errors from express-oauth2-jwt-bearer into JSON responses.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  const status: number = err.status ?? err.statusCode;
  if (status === 401) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (status === 403) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  return next(err);
});

/**
 * Start server
 */
async function startServer() {
  try {
    // Connect to MongoDB
    await connectToDatabase();
    console.log('Connected to MongoDB');

    // Start Express server
    const port = settings.port;
    app.listen(port, () => {
      console.log(`Custom Page Builder Agent listening on port ${port}`);
      console.log(`Implementation: Node.js Google ADK`);
      console.log(`Health check: http://localhost:${port}/health`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Start the server
startServer();
