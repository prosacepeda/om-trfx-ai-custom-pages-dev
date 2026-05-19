/**
 * Application Settings - Configuration management
 */
import dotenv from 'dotenv';

dotenv.config();

export const settings = {
  // Auth0
  auth0Domain: process.env.AUTH0_DOMAIN || '',
  // Supports a single value or comma-separated list matching the token's aud claim
  auth0Audience: (process.env.AUTH0_AUDIENCE || '').split(',').map((s) => s.trim()).filter(Boolean),

  // Azure OpenAI
  azureOpenAIApiKey: process.env.AZURE_OPENAI_API_KEY || '',
  azureOpenAIEndpoint: process.env.AZURE_OPENAI_ENDPOINT || '',
  azureOpenAIDeployment: process.env.AZURE_OPENAI_DEPLOYMENT || '',
  azureOpenAIApiVersion: process.env.AZURE_OPENAI_API_VERSION || '2024-12-01-preview',

  // MongoDB
  mongodbUri: process.env.MONGODB_URI || '',
  mongodbDb: process.env.MONGODB_DB || '',

  // External AI Agent API — EveryMundo /ai/chat endpoint used for DPA and interlinking modules
  externalAgentApiUrl:
    process.env.EXTERNAL_AGENT_API_URL || 'https://api-dev.everymundo.io/ai/chat',

  // Axon widget generation endpoint — used exclusively for axon/asset modules
  axonApiUrl:
    process.env.AXON_API_URL || 'https://api-dev.everymundo.io/axon-service/generate-widget',

  // Theme API — GraphQL endpoint to resolve the active tenant theme before axon calls
  themeApiUrl:
    process.env.THEME_API_URL || 'https://theme-api-dev.everymundo.net/graphql',

  // Feature flag: when true, modules are created via the external AI agent API
  // and attached to the layout; when false, module creation is skipped.
  moduleCreationEnabled: process.env.MODULE_CREATION_ENABLED === 'true',

  // System identity forwarded to the external agent API as request metadata
  agentUserName: process.env.AGENT_USER_NAME || 'AI Page Builder',
  agentUserEmail: process.env.AGENT_USER_EMAIL || 'ai-page-builder@system.local',

  // API Configuration
  port: parseInt(process.env.PORT || '8000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',

  // Custom Page preview URL base (environment-specific)
  previewBaseUrl:
    process.env.PREVIEW_BASE_URL || '//openair-api-dev.everymundo.com:80',

  // airTRFX OpenAir API base URL (for custom page persistence)
  openairApiBaseUrl:
    process.env.OPENAIR_API_BASE_URL || 'https://openair-api-dev.everymundo.com',

  // Logging
  logLevel: process.env.LOG_LEVEL || 'info',

  // Job Configuration
  maxRetries: parseInt(process.env.MAX_RETRIES || '3', 10),
  retryDelay: parseInt(process.env.RETRY_DELAY || '2000', 10),
  jobTimeout: parseInt(process.env.JOB_TIMEOUT || '300000', 10),

  // Agent Configuration
  agentTimeout: parseInt(process.env.AGENT_TIMEOUT || '60000', 10),
  agentMaxTokens: parseInt(process.env.AGENT_MAX_TOKENS || '4096', 10),
  agentTemperature: parseFloat(process.env.AGENT_TEMPERATURE || '0.7'),
};

// Validate required settings
if (!settings.azureOpenAIApiKey) {
  console.warn('WARNING: AZURE_OPENAI_API_KEY is not set');
}
if (!settings.azureOpenAIEndpoint) {
  console.warn('WARNING: AZURE_OPENAI_ENDPOINT is not set');
}
if (!settings.azureOpenAIDeployment) {
  console.warn('WARNING: AZURE_OPENAI_DEPLOYMENT is not set');
}
if (!settings.mongodbUri) {
  throw new Error('FATAL: MONGODB_URI is not set. Set it in your .env file.');
}
if (!settings.mongodbDb) {
  throw new Error('FATAL: MONGODB_DB is not set. Set it in your .env file.');
}
if (!settings.auth0Domain || !settings.auth0Audience.length) {
  throw new Error('FATAL: AUTH0_DOMAIN and AUTH0_AUDIENCE must be set in your .env file.');
}
