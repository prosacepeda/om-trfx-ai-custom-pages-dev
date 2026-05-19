# Custom Page Builder — Architecture & Design Documentation

> **Audience:** Product Managers and Developers  
> **Last updated:** May 2026

---

## Table of Contents

1. [System Overview](#1-system-overview)
2. [High-Level Architecture](#2-high-level-architecture)
3. [Request Lifecycle](#3-request-lifecycle)
4. [Agent Pipeline (Step-by-Step)](#4-agent-pipeline-step-by-step)
5. [Agents — Responsibilities & Interactions](#5-agents--responsibilities--interactions)
6. [External Integrations](#6-external-integrations)
7. [Data Model & Storage](#7-data-model--storage)
8. [Security Model](#8-security-model)
9. [Configuration & Feature Flags](#9-configuration--feature-flags)
10. [Tech Stack Summary](#10-tech-stack-summary)

---

## 1. System Overview

The **Custom Page Builder** is an AI-powered service that converts a plain-English marketing prompt into a fully structured custom landing page for an airline, without requiring manual design or content work.

A marketer writes something like:

> *"Create a Black Friday flight deals page for passengers flying from the United States"*

The system automatically:

- Understands the intent (event, origin, theme, dates)
- Decides which page components to include and in what order
- Generates SEO-optimized titles, descriptions, and copy
- Creates AI-generated content modules (deal widgets, interlinking sections, asset banners)
- Persists the completed page to the OpenAir platform

Everything runs asynchronously — the API responds instantly with a job ID, and the page is built in the background.

---

## 2. High-Level Architecture

```mermaid
graph TB
    Client(["Client / Caller<br/>(Dashboard, API Consumer)"])
    Auth0(["Auth0<br/>(JWT Validation)"])

    subgraph API ["Express HTTP API (Node.js)"]
        EP1["POST /generate-custom-page"]
        EP2["GET /job/:jobId"]
        EP3["GET /health"]
    end

    subgraph Orchestrator ["Main Agent (Orchestrator)"]
        MA["MainAgent"]
    end

    subgraph Pipeline ["AI Agent Pipeline"]
        A1["1. Intent Extractor"]
        A2["2. Layout Planner"]
        A3["3. Content Generator"]
        A4["4. Page Assembler"]
        A5["5. Module Coordinator"]
    end

    subgraph AI ["AI / LLM"]
        AzureOAI["Google Gemini API<br/>(Gemini / configurable model)"]
    end

    subgraph External ["External Services"]
        OpenAir["OpenAir API<br/>(airTRFX Platform)"]
        ExtAgents["EveryMundo AI Chat API<br/>(DPA · Interlinking · Asset)"]
    end

    subgraph Storage ["MongoDB (Atlas)"]
        Jobs[("AICustomPageJob<br/>collection")]
        Modules[("modules<br/>collection")]
        Guidelines[("PageGuideline<br/>collection")]
        SiteEditions[("SiteEditions<br/>collection")]
    end

    Client -->|"Bearer Token + Prompt"| EP1
    Client -->|"Bearer Token"| EP2
    EP1 -->|"Validate JWT"| Auth0
    EP1 -->|"Create job, trigger async"| MA
    MA --> A1
    MA --> A2
    MA --> A3
    MA --> A4
    MA --> A5
    A1 -->|"generateContent"| AzureOAI
    A2 -->|"generateContent"| AzureOAI
    A3 -->|"generateContent"| AzureOAI
    MA -->|"resolveEventWindow via LLM"| AzureOAI
    MA -->|"Read guidelines"| Guidelines
    MA -->|"Read site editions"| SiteEditions
    MA -->|"Read existing URLs"| OpenAir
    MA -->|"Create custom page"| OpenAir
    MA -->|"Save layout"| OpenAir
    A5 -->|"Create modules"| ExtAgents
    A5 -->|"Save modules"| Modules
    EP1 -->|"Write job status"| Jobs
    MA -->|"Update job status"| Jobs
    EP2 -->|"Read job status"| Jobs
```

---

## 3. Request Lifecycle

The system uses an **async job pattern**: the HTTP request returns immediately, while the page generation runs in the background.

```mermaid
sequenceDiagram
    participant Client
    participant API as Express API
    participant DB as MongoDB
    participant MA as MainAgent
    participant Gemini as Google Gemini
    participant OpenAir as OpenAir API
    participant ExtAPI as EveryMundo AI Chat API

    Client->>API: POST /generate-custom-page<br/>{prompt, airline_code, airline_id, ...}
    API->>API: Validate Auth0 JWT
    API->>DB: Insert job (status: INITIATED)
    API-->>Client: 202 Accepted {job_id, status: "INITIATED"}

    Note over MA,ExtAPI: Async background processing begins

    MA->>DB: Read PageGuideline (if provided)
    MA->>Gemini: Extract intent from prompt
    Gemini-->>MA: Structured Intent JSON
    MA->>DB: Resolve site editions from origin location
    MA->>Gemini: Plan layout (enrichment pass)
    Gemini-->>MA: Layout with slot enrichments
    MA->>OpenAir: Fetch existing page URLs (deduplication)
    MA->>Gemini: Generate SEO metadata
    MA->>Gemini: Generate page content + URL slug
    Gemini-->>MA: SEO + content JSON
    MA->>OpenAir: POST create custom page
    OpenAir-->>MA: {id: "new-page-id"}

    par Module creation (parallel)
        MA->>ExtAPI: Create DPA module
        MA->>ExtAPI: Create Interlinking module
        MA->>ExtAPI: Create Asset module
    end
    ExtAPI-->>MA: Module IDs + payloads

    MA->>OpenAir: PATCH save layout (with module IDs)
    MA->>DB: Update modules collection
    MA->>DB: Update job (status: COMPLETED, result: {...})

    Client->>API: GET /job/{job_id}
    API->>DB: Read job
    API-->>Client: {status: "COMPLETED", result: {...}}
```

---

## 4. Agent Pipeline (Step-by-Step)

The `MainAgent` orchestrates five specialized sub-agents in sequence. Each step feeds its output into the next.

```mermaid
flowchart TD
    Start([" Request received"]) --> G0

    G0["Step 0 — Load Guidelines\nFetch PageGuideline from MongoDB\n(tenant-level or system defaults)"]
    G0 --> S1

    S1["Step 1 — Intent Extraction\nIntentExtractorAgent\nParses prompt → structured Intent object\nFields: theme, event, origin, destination,\nstart_date, end_date, time_bound"]
    S1 --> S2

    S2["Step 2 — Site Edition Resolution\nSiteEditionResolver\nMaps origin location → site edition names\ne.g. 'United States' → ['us_en', 'us_es']"]
    S2 --> S3

    S3["Step 3 — Layout Planning\nLayoutPlannerAgent\nBuilds ordered slot list from guideline rules\nEnriches slots with headline, theme, filters via LLM"]
    S3 --> S4

    S4["Step 4 — Content Generation\nContentGeneratorAgent\nGenerates SEO title, meta description, keywords\nGenerates page title, H1, link text, URL slug\nFetches existing URLs to avoid duplicates"]
    S4 --> S5

    S5["Step 5 — Page Assembly\nPageAssemblerAgent\nBuilds the complete page payload\nMaps layout slots → component IDs"]
    S5 --> S6

    S6["Step 6 — OpenAir Persistence\nPOST to OpenAir API → get custom page ID\n(layout applied in a separate call after ID is known)"]
    S6 --> S7

    S7["Step 7 — Module Coordination ⚡parallel\nModuleCoordinatorAgent\nCalls EveryMundo AI Chat API\nfor DPA, Interlinking, Asset modules\nAll slots created in parallel"]
    S7 --> S8

    S8["Step 8 — Layout Save\nPATCH layout with resolved module IDs\nto OpenAir API"]
    S8 --> End([" Job COMPLETED"])
```

---

## 5. Agents — Responsibilities & Interactions

### MainAgent (Orchestrator)

The central coordinator. It does not generate content directly — it wires together all sub-agents, manages state, handles errors, and writes results back to MongoDB.

| Responsibility | Details |
|---|---|
| Job lifecycle management | Reads/writes `AICustomPageJob` collection |
| Guidelines resolution | Merges tenant-level + system-level constraints |
| Event window calculation | Uses LLM to map event names to date windows |
| URL deduplication | Ensures generated URL slugs don't collide with existing pages |
| Auth token forwarding | Passes the caller's Bearer token downstream to OpenAir and the module API |

---

### Agent 1 — IntentExtractorAgent

**What it does:** Converts a free-text marketing prompt into a structured, machine-readable `Intent` object.

**How it works:** Sends the prompt to Google Gemini with a strict JSON output instruction. Includes date normalization logic to ensure all dates are future-facing.

**Output — Intent object:**

| Field | Type | Example |
|---|---|---|
| `theme` | string | `"Black Friday Flight Deals"` |
| `event` | string \| null | `"Black Friday"` |
| `origin` | string | `"United States"` |
| `intent_location_name` | string | `"United States"` |
| `intent_location_type` | enum | `"Country"` |
| `destination` | string[] | `["Domestic", "International"]` |
| `goal` | string | `"Inspiration + Conversion"` |
| `time_bound` | boolean | `true` |
| `start_date` | ISO date string | `"2026-11-27"` |
| `end_date` | ISO date string | `"2026-11-27"` |

---

### Agent 2 — LayoutPlannerAgent

**What it does:** Decides which page components to include and in what order, respecting the active guideline rules.

**Two-phase approach:**
1. **Rules phase:** Determines the mandatory structural components (header, booking mask, footer) and module slots (DPA, interlinking, asset) from the guideline.
2. **Enrichment phase:** Calls Gemini once to add marketing details to each slot (headline text, theme label, filters for the module).

**Component types:**

| Type | Category | Description |
|---|---|---|
| `page_header` | Structural | Top site header |
| `dpa_headline` | Structural | H1 headline for the page |
| `booking_mask` | Structural | Flight search form |
| `booking_popup` | Structural | Booking popup overlay |
| `page_footer` | Structural | Bottom site footer |
| `dpa` | Module | Dynamic Pricing Advertisement widget |
| `interlinking` | Module | Destination guide / interlinking content |
| `asset` / `axon` | Module | Visual banner / asset block |

---

### Agent 3 — ContentGeneratorAgent

**What it does:** Generates all textual content for the page — SEO metadata and copy.

**Outputs two separate calls to Gemini:**

1. **SEO metadata:** `seo_title_tag`, `meta_description`, `meta_keywords` — with character limits from guidelines.
2. **Page content:** `title`, `page_title_h1`, `link_text`, `dpa_headline`, and a unique `url` slug — the URL generation receives a list of existing slugs so duplicates are explicitly avoided.

---

### Agent 4 — PageAssemblerAgent

**What it does:** Takes all the generated pieces and assembles the final page payload structure expected by the OpenAir API.

No LLM calls — this is pure data mapping. It translates the slot list + module IDs into the layout dictionary format required by the platform, and builds the modular layout array for the layout endpoint.

---

### Agent 5 — ModuleCoordinatorAgent

**What it does:** Creates content modules (DPA, interlinking, Axon asset) for each non-structural slot in the layout, with separate flows for DPA/interlinking and Axon assets.

**DPA and interlinking flow:**
1. **AI content generation** — `ExternalModuleAgentService` sends an intent-driven prompt to the EveryMundo AI Chat API (`POST /ai/chat`) to generate module configuration (filters, selections, content).
2. **Module persistence** — `ModuleApiService` transforms the AI response into the exact ATC API payload format and creates the real module:
   - DPA → `POST /api/standard_fare_module/{airline_id}/{language}`
   - Interlinking → `POST /api/interlinking_module/{airline_code}/{language}`

**Axon asset flow:**
1. **Theme fetch and transformation** — the coordinator fetches the active tenant theme from the **Theme GraphQL API** (`THEME_API_URL`) and transforms it into the color/typography/spacing format required by Axon.
2. **Widget generation and asset persistence** — the coordinator calls the **Axon widget endpoint** (`AXON_API_URL`) directly (bypassing `POST /ai/chat`), then persists the resulting asset via `POST /api/common/assets/{airline_id}/{language}`.

**Key behaviors:**
- All module creation requests are fired **in parallel** (no sequential dependency)
- Each slot receives a **unique, varied prompt** from a bank of marketing angles to avoid identical modules when multiple slots of the same type exist
- Prompt angles rotate by slot index: e.g., slot #1 DPA gets "seasonal events and campaign highlights", slot #2 DPA gets "top destination deals and popular routes"
- `LocationService` queries MongoDB `Route` + `Location` collections to resolve geo IDs for DPA origin/destination selections
- Results are returned to `MainAgent` and stored as part of the `AICustomPageJob` update rather than being persisted to a separate `modules` MongoDB collection

**Module types created:**

| Agent Name | Slot Types | ATC Endpoint | Purpose |
|---|---|---|---|
| `dpa` | `dpa`, `price_widget` | `/api/standard_fare_module/{airline_id}/{language}` | Flight deal cards with live pricing |
| `interlinking` | `interlinking_module`, `interlinking` | `/api/interlinking_module/{airline_code}/{language}` | Destination guide links and travel content |
| `axon` | `asset`, `widget`, `custom_asset` | `/api/common/assets/{airline_id}/{language}` | Visual banner / hero image creative |

---

## 6. External Integrations

```mermaid
graph LR
    subgraph This["Custom Page Builder"]
        MA["MainAgent"]
        A1["IntentExtractor"]
        A2["LayoutPlanner"]
        A3["ContentGenerator"]
        A5["ModuleCoordinator"]
    end

    subgraph Azure["Azure Cloud"]
        AzureOAI["Azure OpenAI API\ncognitiveservices.azure.com\nModel: configurable deployment (GPT-4.1)"]
    end

    subgraph EM["EveryMundo Platform"]
        OpenAir["OpenAir API\nopenair-api-dev.everymundo.com\nCustom Pages + Layouts + Modules"]
        EMChat["AI Chat API\napi-dev.everymundo.io/ai/chat\nDPA · Interlinking content generation"]
        AxonAPI["Axon Widget API\napi-dev.everymundo.io/axon-service\nAsset / banner generation"]
        ThemeAPI["Theme GraphQL API\ntheme-api-dev.everymundo.net/graphql\nTenant theme (colors, typography)"]
    end

    subgraph AuthLayer["Auth Layer"]
        Auth0["Auth0\neverymundo.auth0.com\nJWT RS256 validation"]
    end

    A1 -- "generateContent (intent)" --> AzureOAI
    A2 -- "generateContent (layout enrichment)" --> AzureOAI
    A3 -- "generateContent (SEO + copy)" --> AzureOAI
    MA -- "resolveEventWindow via LLM" --> AzureOAI

    MA -- "POST /api/common/custom_pages_v2/{airlineId}" --> OpenAir
    MA -- "GET existing page URLs" --> OpenAir
    MA -- "PATCH layout" --> OpenAir
    A5 -- "POST DPA module" --> OpenAir
    A5 -- "POST Interlinking module" --> OpenAir
    A5 -- "POST Asset" --> OpenAir

    A5 -- "POST /ai/chat (DPA prompt)" --> EMChat
    A5 -- "POST /ai/chat (Interlinking prompt)" --> EMChat
    A5 -- "GET tenant theme" --> ThemeAPI
    A5 -- "POST generate-widget (Axon)" --> AxonAPI

    MA -- "JWT validation on every request" --> Auth0
```

### Azure OpenAI

- **Purpose:** Natural language understanding and content generation for all LLM calls
- **Used by:** IntentExtractor, LayoutPlanner, ContentGenerator, MainAgent (event window resolution)
- **Model:** Configurable via `AZURE_OPENAI_DEPLOYMENT` (e.g., `gpt-4.1-mini`)
- **Auth:** API key via `AZURE_OPENAI_API_KEY`; endpoint via `AZURE_OPENAI_ENDPOINT`
- **Client:** `LLMClient` (`src/services/LLMClient.ts`) — wraps Azure OpenAI REST API, supports `json_object` response format, 4-attempt retry

### OpenAir API (airTRFX)

- **Purpose:** Persisting the custom page, its layout, and all content modules to the airline's OpenAir tenant
- **Calls made:**
  - `GET` existing custom page URLs → deduplication
  - `POST /api/common/custom_pages_v2/{airlineId}` → create page (no layout)
  - `POST /api/standard_fare_module/{airlineId}/{language}` → create DPA module
  - `POST /api/interlinking_module/{airlineCode}/{language}` → create interlinking module
  - `POST /api/common/assets/{airlineId}/{language}` → create asset
  - `POST /api/common/custom_pages_v2/layout/{airlineCode}/{language}/{customPageId}` → attach module layout after modules are created
- **Auth:** The caller's original Auth0 Bearer token is forwarded as-is

### EveryMundo AI Chat API

- **Purpose:** Generate AI-driven configuration for DPA and interlinking modules (step 1 of two-step module creation)
- **Endpoint:** `POST /ai/chat`
- **Auth:** Same caller Bearer token forwarded; metadata includes `userName`, `userEmail`, `tenantCode`, `tenantName`, `agentName`
- **Controlled by:** `MODULE_CREATION_ENABLED` feature flag

### Axon Widget API

- **Purpose:** Generate visual asset / banner widgets for `axon`-type slots (replaces AI Chat API for asset modules)
- **Endpoint:** `POST /axon-service/generate-widget` (`AXON_API_URL`)
- **Flow:** Before calling this endpoint, the coordinator fetches the active tenant theme from the **Theme GraphQL API** and transforms it into the Axon color/typography/spacing format
- **Auth:** Same caller Bearer token forwarded

### Theme GraphQL API

- **Purpose:** Retrieve the active tenant theme (colors, typography) for Axon asset generation
- **Endpoint:** `POST /graphql` (`THEME_API_URL`)
- **Query:** `getActiveThemeByTenant` — fetches `EDS.global.colors` and `EDS.global.typographyStyles` settings
- **Auth:** Same caller Bearer token forwarded

### Auth0

- **Purpose:** Authenticating all inbound API requests
- **Token type:** JWT (RS256)
- **Validation:** `express-oauth2-jwt-bearer` middleware validates token signature and audience on every protected endpoint
- **Caller identity:** `JwtUtils.extractUserClaimsFromToken` decodes `https://everymundo.com/jwt/claims` namespace claims (`user-name`, `user-email`) from the token for forwarding to module agents

---

## 7. Data Model & Storage

### MongoDB Collections

```mermaid
erDiagram
    AICustomPageJob {
        string job_id PK
        string status
        string prompt
        string airline_code
        string airline_id
        string language
        string page_guideline_id
        object result
        date created_at
        date updated_at
    }

    modules {
        string module_id PK
        string module_type
        string display_name
        object payload
        object agent_response
        bool reused
        string created_via
        string prompt_used
        date created_at
    }

    PageGuideline {
        objectId _id PK
        string category_name
        string description
        object required_components
        array layout_order
        object content_tone
        object seo_guidelines
        object event_windows
        date created_at
        date updated_at
    }

    AICustomPageJob ||--o{ modules : "references via layout"
    AICustomPageJob }o--o| PageGuideline : "optionally configured with"
```

### Job Status Flow

```mermaid
stateDiagram-v2
    [*] --> INITIATED : POST /generate-custom-page
    INITIATED --> PROCESSING : MainAgent starts
    PROCESSING --> COMPLETED : All steps succeed
    PROCESSING --> FAILED : Unrecoverable error
    COMPLETED --> [*]
    FAILED --> [*]
```

### PageGuideline Document

Guidelines configure how the AI builds each page. They are managed in MongoDB and can be tenant-specific (per airline) or shared.

| Field | Description |
|---|---|
| `category_name` | Human-readable label (e.g., `"Seasonal Campaign - Black Friday"`) |
| `required_components` | Which slots must appear + min/max counts |
| `layout_order` | Exact top-to-bottom component sequence |
| `content_tone` | Allowed/prohibited copy descriptors |
| `seo_guidelines` | Title/description length limits and rules |
| `event_windows` | Days before/after each named event the page is active |

When no `page_guideline_id` is supplied, the system falls back to the hard-coded system-level defaults in `config/guidelines.ts`.

---

## 8. Security Model

| Concern | Mechanism |
|---|---|
| **API Authentication** | Every endpoint (except `/health`) requires a valid Auth0 JWT Bearer token. Validated via RS256 signature check against `everymundo.auth0.com`. |
| **Token forwarding** | The caller's token is forwarded as-is to OpenAir and the EveryMundo AI Chat API — no service-level token or secret is shared in those calls. |
| **Credentials in config** | All secrets (API keys, DB URIs, Auth0 config) are read from environment variables. Never hardcoded. |
| **Input validation** | Required fields (`prompt`, `airline_code`, `airline_id`) are validated at the API layer. Structured outputs from Gemini are parsed with Zod schemas to prevent malformed data from propagating. |
| **URL sanitization** | Page `name` fields are sanitized to alphanumeric + spaces before being sent to external APIs. URL slugs are restricted to lowercase letters, digits, and hyphens. |
| **No direct DB exposure** | MongoDB is only accessible internally. No raw query parameters from the user reach the database without validation. |
| **Pages saved as DRAFT** | The system never publishes pages. All created pages remain in draft state, requiring human review before going live. |

---

## 9. Configuration & Feature Flags

All configuration is driven by environment variables. The table below describes each key variable:

| Variable | Purpose | Default |
|---|---|---|
| `AZURE_OPENAI_API_KEY` | Azure OpenAI API key | — (required) |
| `AZURE_OPENAI_ENDPOINT` | Azure Cognitive Services endpoint URL | — (required) |
| `AZURE_OPENAI_DEPLOYMENT` | Azure OpenAI deployment name (model) | — (required) |
| `AZURE_OPENAI_API_VERSION` | Azure OpenAI API version | `2024-12-01-preview` |
| `MONGODB_URI` | MongoDB connection string | — (required) |
| `MONGODB_DB` | MongoDB database name | — (required) |
| `AUTH0_DOMAIN` | Auth0 tenant domain | — (required) |
| `AUTH0_AUDIENCE` | Expected JWT audience(s), comma-separated | — (required) |
| `EXTERNAL_AGENT_API_URL` | EveryMundo AI Chat API URL (DPA + interlinking) | `https://api-dev.everymundo.io/ai/chat` |
| `AXON_API_URL` | Axon widget generation endpoint (asset modules) | `https://api-dev.everymundo.io/axon-service/generate-widget` |
| `THEME_API_URL` | Theme GraphQL API (fetched before Axon calls) | `https://theme-api-dev.everymundo.net/graphql` |
| `OPENAIR_API_BASE_URL` | OpenAir REST API base URL | `https://openair-api-dev.everymundo.com` |
| `PREVIEW_BASE_URL` | Custom page preview URL base | `//openair-api-dev.everymundo.com:80` |
| `AGENT_USER_NAME` | System identity name forwarded to module agents | `AI Page Builder` |
| `AGENT_USER_EMAIL` | System identity email forwarded to module agents | `ai-page-builder@system.local` |
| `MODULE_CREATION_ENABLED` | **Feature flag** — enables module creation via external agents | `true` |
| `PORT` | HTTP server port | `8000` |
| `AGENT_TIMEOUT` | Max ms per LLM / external API call | `60000` |
| `AGENT_MAX_TOKENS` | Max tokens per LLM response | `4096` |
| `AGENT_TEMPERATURE` | LLM creativity (0 = deterministic, 1 = creative) | `0.7` |

### Feature Flag: `MODULE_CREATION_ENABLED`

When set to `false`, the pipeline skips Step 7 (module creation). The custom page is still created in OpenAir with the structural layout, but no DPA/interlinking/asset modules are attached. This is useful for testing or when the external module API is unavailable.

---

## 10. Tech Stack Summary

| Layer | Technology | Role |
|---|---|---|
| **Runtime** | Node.js 20+ | Server environment |
| **Language** | TypeScript 5.3+ | Type-safe development |
| **HTTP Framework** | Express | REST API server |
| **AI / LLM** | Azure OpenAI (via REST) | Intent extraction, layout enrichment, content generation |
| **Schema Validation** | Zod | Runtime validation of all structured data |
| **Database** | MongoDB Atlas | Job tracking, module storage, guidelines |
| **Authentication** | Auth0 + `express-oauth2-jwt-bearer` | JWT RS256 token validation |
| **HTTP Client** | Axios | Calls to Gemini, OpenAir API, EveryMundo AI Chat |
| **Containerization** | Docker + Docker Compose | Deployment |

### Project Structure

```
src/
├── index.ts                    # Express app, route definitions
├── agents/
│   ├── MainAgent.ts            # Orchestrator — coordinates all sub-agents
│   ├── IntentExtractor.ts      # Step 1: NL → structured Intent
│   ├── LayoutPlanner.ts        # Step 2: Intent + Guidelines → Layout slots
│   ├── ContentGenerator.ts     # Step 3: Intent + Layout → SEO + copy
│   ├── PageAssembler.ts        # Step 4: All data → OpenAir page payload
│   └── ModuleCoordinator.ts    # Step 5: Layout → external module creation
├── services/
│   ├── LLMClient.ts            # Azure OpenAI REST client (retry, json_object mode)
│   ├── CustomPageApiService.ts # OpenAir custom page API calls
│   ├── ExternalModuleAgentService.ts  # EveryMundo AI Chat API + Axon widget API
│   ├── ModuleApiService.ts     # ATC API — creates DPA, interlinking, asset modules
│   ├── PageGuidelineService.ts # MongoDB guideline lookup
│   ├── SiteEditionResolver.ts  # Origin location → site edition mapping (MongoDB)
│   ├── LocationService.ts      # MongoDB Route/Location queries for DPA geo selections
│   └── JwtUtils.ts             # Decode caller identity from Bearer token
├── schemas/
│   ├── Intent.ts               # Zod schema for extracted intent
│   ├── Layout.ts               # Zod schema for layout plan + slots
│   └── PageGuideline.ts        # Zod schema for guideline documents
├── config/
│   ├── settings.ts             # All env-var configuration
│   └── guidelines.ts           # System-level default guidelines + validators
├── database/
│   └── mongodb.ts              # MongoDB connection + index setup
└── middleware/
    └── auth.ts                 # Auth0 JWT validation middleware
```

---

## Appendix — API Reference

### `POST /generate-custom-page`

Creates a new custom page generation job. Returns immediately with a job ID.

**Request body:**

```json
{
  "prompt": "Create a Black Friday deals page for flights from the United States",
  "airline_code": "AA",
  "airline_id": "60a1b2c3d4e5f6a7b8c9d0e1",
  "language": "English_en",
  "airline_name": "American Airlines",
  "page_guideline_id": "664f1a2b3c4d5e6f7a8b9c0d"
}
```

| Field | Required | Description |
|---|---|---|
| `prompt` | ✅ | Free-text marketing brief |
| `airline_code` | ✅ | IATA airline code (e.g., `"AA"`) |
| `airline_id` | ✅ | MongoDB ID of the airline record |
| `language` | ❌ | Language tag (default: `"English_en"`) |
| `airline_name` | ❌ | Display name forwarded to the module agents |
| `page_guideline_id` | ❌ | 24-char MongoDB ObjectId of a `PageGuideline` document |

**Response `202 Accepted`:**

```json
{
  "job_id": "cp_job_AA_1714500000000_abc12",
  "status": "INITIATED",
  "message": "Custom page generation started"
}
```

---

### `GET /job/:jobId`

Polls for job status and result.

**Response when complete:**

```json
{
  "job_id": "cp_job_AA_1714500000000_abc12",
  "status": "COMPLETED",
  "result": {
    "custom_page_id": "...",
    "url": "black-friday-flight-deals",
    "layout": { ... }
  }
}
```

**Possible status values:** `INITIATED` · `PROCESSING` · `COMPLETED` · `FAILED`

---

### `GET /health`

Returns service health information. No authentication required.

```json
{
  "status": "healthy",
  "service": "custom-page-builder-agent",
  "implementation": "nodejs-google-adk",
  "timestamp": "2026-04-30T12:00:00.000Z"
}
```
