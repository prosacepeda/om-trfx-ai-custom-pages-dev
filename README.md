# Custom Page Builder Agent (Node.js/TypeScript)

## Overview

Production-ready AI agent system built with **Node.js and TypeScript**. This implementation features a multi-agent architecture orchestrated by the main agent, with Azure OpenAI serving as the LLM backend, plus structured output validation and async job processing.

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                    Express HTTP Server                          │
│                    POST /generate-custom-page                   │
│                    GET /health                                  │
└────────────────────────┬────────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────────┐
│              Custom Page Builder Agent (Main)                   │
│                    (Google ADK - Node.js)                       │
├─────────────────────────────────────────────────────────────────┤
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  Sub-Agent 1: Intent Extractor                          │   │
│  │  • Extracts structured intent from natural language     │   │
│  │  • Validates with Zod schemas                           │   │
│  └──────────────────────────────────────────────────────────┘   │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  Sub-Agent 2: Layout Planner                            │   │
│  │  • Plans page layout following guidelines               │   │
│  │  • Enforces required components                         │   │
│  └──────────────────────────────────────────────────────────┘   │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  Sub-Agent 3: Module Coordinator                        │   │
│  │  • Searches for existing modules                        │   │
│  │  • Coordinates module creation                          │   │
│  └──────────────────────────────────────────────────────────┘   │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  Sub-Agent 4: Content Generator                         │   │
│  │  • Generates SEO metadata                               │   │
│  │  • Creates page content                                 │   │
│  └──────────────────────────────────────────────────────────┘   │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  Sub-Agent 5: Page Assembler                            │   │
│  │  • Assembles draft page                                 │   │
│  │  • Generates final payload                              │   │
│  └──────────────────────────────────────────────────────────┘   │
└────────────────────────────┬────────────────────────────────────┘
                             │
        ┌────────────────────┼────────────────────┐
        │                    │                    │
        ▼                    ▼                    ▼
┌──────────────┐   ┌──────────────────┐   ┌─────────────────┐
│   MongoDB    │   │ External Module  │   │  Job Tracker    │
│              │   │     Agents       │   │                 │
│ • jobs       │   │ (DPA, Widget,    │   │ • Status        │
│ • modules    │   │  Interlinking)   │   │ • Results       │
└──────────────┘   └──────────────────┘   └─────────────────┘
```

## Features

✅ **Azure OpenAI** - LLM backbone for all content generation  
✅ **TypeScript** - Full type safety  
✅ **Multi-Agent Architecture** - Specialized sub-agents  
✅ **Structured Output** - Zod schema validation  
✅ **Async Job Processing** - Background task execution  
✅ **Two-Step Module Creation** - For DPA/interlinking modules, AI Chat API generates content and ATC API persists modules; Axon/asset modules are generated through the Axon widget API after fetching the Theme API  
✅ **Auth0 JWT Security** - RS256 token validation on protected endpoints (excluding `/health`)  
✅ **Security Constraints** - Cannot publish, must follow guidelines  
✅ **Express** - Fast HTTP API  
✅ **Docker Support** - Production containerization  

## Tech Stack

- **Node.js** 20+
- **TypeScript** 5.3+
- **Azure OpenAI** - LLM for intent extraction and content generation
- **Express** - Web framework
- **Zod** - Schema validation
- **MongoDB** - Job, module, guideline, and location storage
- **Auth0** - JWT RS256 authentication
- **Axios** - HTTP client
- **Docker** - Containerization

## Project Structure

```
google-adk-nodejs-implementation/
├── src/
│   ├── index.ts                          # Express application, route definitions
│   ├── agents/
│   │   ├── MainAgent.ts                  # Main orchestrator — coordinates all sub-agents
│   │   ├── IntentExtractor.ts            # Step 1: NL prompt → structured Intent
│   │   ├── LayoutPlanner.ts              # Step 2: Intent + Guidelines → Layout slots
│   │   ├── ContentGenerator.ts           # Step 3: Intent + Layout → SEO + copy
│   │   ├── PageAssembler.ts              # Step 4: All data → OpenAir page payload
│   │   └── ModuleCoordinator.ts          # Step 5: Layout slots → module creation
│   ├── schemas/
│   │   ├── Intent.ts                     # Zod schema for extracted intent
│   │   ├── Layout.ts                     # Zod schema for layout plan + slots
│   │   └── PageGuideline.ts              # Zod schema for guideline documents
│   ├── services/
│   │   ├── LLMClient.ts                  # Azure OpenAI REST client
│   │   ├── CustomPageApiService.ts       # OpenAir custom page API calls
│   │   ├── ExternalModuleAgentService.ts # EveryMundo AI Chat API + Axon widget API
│   │   ├── ModuleApiService.ts           # ATC API — creates DPA, interlinking, asset modules
│   │   ├── PageGuidelineService.ts       # MongoDB guideline lookup
│   │   ├── SiteEditionResolver.ts        # Origin location → site edition mapping
│   │   ├── LocationService.ts            # MongoDB Route/Location queries for DPA selections
│   │   └── JwtUtils.ts                   # Decode caller identity from Bearer token
│   ├── config/
│   │   ├── settings.ts                   # All env-var configuration
│   │   └── guidelines.ts                 # System-level default guidelines
│   ├── middleware/
│   │   └── auth.ts                       # Auth0 JWT validation middleware
│   └── database/
│       └── mongodb.ts                    # MongoDB connection + index setup
├── docs/
│   ├── ARCHITECTURE.md                   # Architecture and design documentation
│   └── Guidelines.md                     # Page guideline API reference
├── package.json
├── tsconfig.json
├── .env.example
└── README.md (this file)
```

## Installation

### Prerequisites

- Node.js 20+
- MongoDB 4.4+
- Docker (optional)
- Google Cloud API Key

### Step 1: Install Dependencies

```bash
cd google-adk-nodejs-implementation
npm install
```

### Step 2: Configure Environment

```bash
cp .env.example .env
```

Edit `.env`:
```env
# Auth0
AUTH0_DOMAIN=your-tenant.auth0.com
AUTH0_AUDIENCE=https://your-api-audience

# Azure OpenAI
AZURE_OPENAI_API_KEY=your_azure_openai_api_key
AZURE_OPENAI_ENDPOINT=https://your-resource.cognitiveservices.azure.com
AZURE_OPENAI_DEPLOYMENT=your-deployment-name
AZURE_OPENAI_API_VERSION=2024-12-01-preview

# MongoDB
MONGODB_URI=mongodb://localhost:27017
MONGODB_DB=custom_pages

# External Services
EXTERNAL_AGENT_API_URL=https://api-dev.everymundo.io/ai/chat
AXON_API_URL=https://api-dev.everymundo.io/axon-service/generate-widget
THEME_API_URL=https://theme-api-dev.everymundo.net/graphql
OPENAIR_API_BASE_URL=https://openair-api-dev.everymundo.com

# API Configuration
PORT=8000
NODE_ENV=development
MODULE_CREATION_ENABLED=true
```

### Step 3: Build TypeScript

```bash
npm run build
```

### Step 4: Run with Docker (Recommended)

```bash
docker-compose up --build
```

### Step 5: Run Locally

```bash
npm run dev
```

## API Endpoints

### 1. Generate Custom Page

**POST** `/generate-custom-page`

**Request:**
```json
{
  "prompt": "Create a custom page to promote romantic destinations for Valentine's Day departing from the US",
  "airline_code": "AA",
  "airline_id": "60a1b2c3d4e5f6a7b8c9d0e1",
  "language": "English_en",
  "airline_name": "American Airlines",
  "page_guideline_id": "664f1a2b3c4d5e6f7a8b9c0d"
}
```

**Response (202 Accepted):**
```json
{
  "job_id": "cp_job_AA_20260417_abc123",
  "status": "INITIATED",
  "message": "Custom page generation started"
}
```

### 2. Get Job Status

**GET** `/job/:jobId`

**Response (200 OK):**
```json
{
  "job_id": "cp_job_AA_20260417_abc123",
  "status": "PAGE_ASSEMBLED",
  "intent": {...},
  "layout_plan": [...],
  "modules": [...],
  "draft_page": {...},
  "summary": {...},
  "created_at": "2024-01-15T10:30:00Z",
  "updated_at": "2024-01-15T10:31:45Z"
}
```

### 3. Health Check

**GET** `/health`

**Response (200 OK):**
```json
{
  "status": "healthy",
  "service": "custom-page-builder-agent",
  "implementation": "nodejs-google-adk",
  "timestamp": "2026-05-14T10:30:00.000Z"
}
```

## Agent Workflow (8 Steps)

### Step 1: Resolve Guidelines
Load the `PageGuideline` from MongoDB (by `page_guideline_id`) or fall back to system-level defaults in `config/guidelines.ts`.

### Step 2: Extract Intent
```typescript
const intent = await intentExtractor.extract(prompt);
// Returns validated Intent object (Azure OpenAI)
```
Includes date normalization (future-facing), event-name-to-date mapping, and event window application from the guideline.

### Step 3: Resolve Site Editions
```typescript
const { site_edition_names } = await resolveSiteEditionsFromIntent({ airlineCode, language, ... });
// Queries MongoDB Location + SiteEdition collections
```

### Step 4: Plan Layout
```typescript
const layoutPlan = await layoutPlanner.plan(intent, constraints);
// Builds ordered slot list + LLM enrichment pass (headline, theme, filters)
```

### Step 5: Generate Content
```typescript
const seoMetadata = await contentGenerator.generateSEO(intent, layoutPlan, constraints);
const pageContent = await contentGenerator.generateContent(intent, layoutPlan, constraints, existingUrls);
// URL slug is deduplicated against existing pages
```

### Step 6: Assemble & Persist Custom Page
```typescript
const payload = pageAssembler.generateCustomPagePayload(...);
const { id } = await createCustomPageViaApi(airlineId, payload, authToken);
// POST /api/common/custom_pages_v2/{airlineId}
```

### Step 7: Create Modules (parallel)
```typescript
const modules = await moduleCoordinator.coordinate(layoutPlan, intent, context);
// For each non-structural slot:
//   1. POST /ai/chat → AI-generated module content
//   2. Transform response → POST to ATC API (DPA / Interlinking / Asset)
// Axon asset slots additionally fetch tenant theme via Theme GraphQL API
```

### Step 8: Save Layout
```typescript
await saveCustomPageLayout(airlineCode, language, remoteCustomPageId, layout, authToken);
// POST layout with resolved module IDs to OpenAir API
```

## Development

### Run Tests

```bash
npm test
```

### Run with Hot Reload

```bash
npm run dev
```

### Lint

```bash
npm run lint
```

### Type Check

```bash
npm run type-check
```

## Docker Deployment

### Build Image

```bash
docker build -t custom-page-builder-agent-nodejs .
```

### Run Container

```bash
docker run -p 8000:8000 \
  -e GOOGLE_API_KEY=your_key \
  -e MONGODB_URI=mongodb://host.docker.internal:27017 \
  custom-page-builder-agent-nodejs
```

### Docker Compose

```bash
docker-compose up -d
```

## Security Constraints

✅ **Agent cannot publish** - Only creates draft payloads  
✅ **Agent cannot bypass guidelines** - All rules enforced  
✅ **Agent must use external agents** - No direct module creation  
✅ **Agent must name modules clearly** - Descriptive naming enforced  
✅ **Module reuse prioritized** - Searches MongoDB before creating

## Example Usage

### TypeScript/Node.js Client

```typescript
import axios from 'axios';

const token = 'Bearer eyJ...';

// Generate custom page
const response = await axios.post('http://localhost:8000/generate-custom-page', {
  prompt: "Create a Valentine's Day romantic destinations page",
  airline_code: 'AA',
  airline_id: '60a1b2c3d4e5f6a7b8c9d0e1',
  language: 'English_en',
}, { headers: { Authorization: token } });

const jobId = response.data.job_id;

// Poll for status
const status = await axios.get(`http://localhost:8000/job/${jobId}`, {
  headers: { Authorization: token },
});
console.log(status.data);
```

### cURL

```bash
TOKEN="Bearer eyJ..."

# Generate page
curl -X POST http://localhost:8000/generate-custom-page \
  -H "Content-Type: application/json" \
  -H "Authorization: $TOKEN" \
  -d '{
    "prompt": "Create a Valentine'\''s Day romantic destinations page",
    "airline_code": "AA",
    "airline_id": "60a1b2c3d4e5f6a7b8c9d0e1",
    "language": "English_en"
  }'

# Poll status
curl -H "Authorization: $TOKEN" http://localhost:8000/job/{job_id}
```

## Monitoring

### Logs

```bash
# Docker logs
docker-compose logs -f app

# Local logs
npm run dev
```

### Health Check

```bash
curl http://localhost:8000/health
```

## Troubleshooting

### Azure OpenAI Error

```bash
# Verify env vars are set
echo $AZURE_OPENAI_API_KEY
echo $AZURE_OPENAI_ENDPOINT
echo $AZURE_OPENAI_DEPLOYMENT
```

### MongoDB Connection Failed

```bash
# Check MongoDB status
docker-compose ps mongodb

# Test connection
mongosh mongodb://localhost:27017
```

## Documentation

- [Architecture Guide](./docs/ARCHITECTURE.md)
- [Page Guidelines API](./docs/Guidelines.md)

## Support

For issues or questions:
1. Check logs: `docker-compose logs app`
2. Review documentation
3. Check MongoDB: `mongosh`
4. Contact development team

---

**Version:** 1.0.0  
**Node.js:** 20+  
**TypeScript:** 5.3+  
**LLM:** Azure OpenAI  
**Last Updated:** May 2026
