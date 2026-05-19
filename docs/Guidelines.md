Page Guidelines is a set of API endpoints that let you create, read, update, and delete guideline documents.

Each guideline defines:

Required components	Which page blocks must appear (header, DPA, booking mask, etc.)
Layout order	The exact top-to-bottom order of components
Layout rules	Whether order is enforced, whether multiple DPAs are allowed, etc.
Content tone	Words and descriptors that are allowed or forbidden
SEO guidelines	Title tag length limits, meta description rules
Event windows	How many days before/after an event the guideline is active






All endpoints live under:

/api/guidelines
Authentication is required on every request (Auth0 JWT token in the Authorization header).

List all guidelines	GET	/api/guidelines	
Get one guideline	GET	/api/guidelines/{id}	
Create a guideline	POST	/api/guidelines	
Update a guideline	PUT	/api/guidelines/{id}	
Delete a guideline	DELETE	/api/guidelines/{id}	
{id} is the MongoDB document ID (a 24-character hex string like 664f1a2b3c4d5e6f7a8b9c0d).





Returns a summary list of every guideline in the system.

Example response:

[{
  "id": "664f1a2b3c4d5e6f7a8b9c0d",

  "category_name": "Seasonal Campaign - Black Friday",
  "description": "Guidelines for Black Friday promotional landing pages.",
  "required_components": {
    "page_header":   { "required": true },
    "dpa_headline":  { "required": true },
    "booking_mask":  { "required": true },
    "dpa":           { "required": true,  "min_count": 1, "max_count": 3 },
    "interlinking":  { "required": true,  "min_count": 1 },
    "custom_asset":  { "required": false, "min_count": 0, "max_count": 5 },
    "page_footer":   { "required": true },
    "booking_popup": { "required": true }
  },

  "layout_order": [
    "page_header",
    "dpa_headline",
    "booking_mask",
    "custom_asset",
    "dpa",
    "interlinking",
    "page_footer"
  ],

  "content_tone": {
    "allowed_descriptors": [
      "inspirational",
      "trustworthy",
      "brand-safe"
    ],
    "prohibited_descriptors": [
      "exaggerated",
      "misleading",
      "guaranteed outcomes",
      "unrealistic promises"
    ],
    "match_campaign_intent": true
  },

  "seo_guidelines": {
    "title_tag": {
      "max_length": 60,
      "must_include": ["core_theme_or_destination"],
      "optional": ["seasonal_or_campaign_context"]
    },
    "meta_description": {
      "max_length": 160,
      "requirements": [
        "summarize_page_value",
        "encourage_exploration",
        "avoid_guarantees"
      ]
    }
  },

  "event_windows": {
    "black_friday":   { "days_before": 10, "days_after": 7 },
    "fourth_of_july": { "days_before": 5,  "days_after": 3 },
    "christmas":      { "days_before": 20, "days_after": 10 }
  }
]



Returns the full guideline document for a given ID.

Example request:

GET /api/guidelines/664f1a2b3c4d5e6f7a8b9c0d
Success (200): Full document (see Data Structure section below)
Not found (404): "Page guideline not found"





Creates a new guideline. Send a JSON body with the guideline data.

Only category_name is required. All other fields are optional and can be added later via an update.

Example request body:

{
  "category_name": "Seasonal Campaign - Black Friday",
  "description": "Guidelines for Black Friday promotional landing pages.",
}
Success (201): Returns the newly created document with its generated id.
Validation error (400): Returns a list of fields that failed validation.





Updates an existing guideline. You only need to send the fields you want to change — everything else stays as-is.

Example: Only update the SEO guidelines without touching anything else:

{
  "seo_guidelines": {
    "title_tag": {
      "max_length": 55,
      "must_include": ["core_theme_or_destination"],
      "optional": ["seasonal_or_campaign_context"]
    },
    "meta_description": {
      "max_length": 160,
      "requirements": ["summarize_page_value", "encourage_exploration"]
    }
  }
}
Success (200): Returns the updated document.
Not found (404): "Page guideline not found"
Validation error (400): Returns a list of fields that failed validation.





Permanently removes a guideline.

Success (200): "Page guideline deleted"
Not found (404): "Page guideline not found"





This is a complete guideline document with all fields populated and explained.

{
  "id": "664f1a2b3c4d5e6f7a8b9c0d",

  "category_name": "Seasonal Campaign - Black Friday",
  "description": "Guidelines for Black Friday promotional landing pages.",

  "required_components": {
    "page_header":   { "required": true },
    "dpa_headline":  { "required": true },
    "booking_mask":  { "required": true },
    "dpa":           { "required": true,  "min_count": 1, "max_count": 3 },
    "interlinking":  { "required": true,  "min_count": 1 },
    "custom_asset":  { "required": false, "min_count": 0, "max_count": 5 },
    "page_footer":   { "required": true },
    "booking_popup": { "required": true }
  },

  "layout_order": [
    "page_header",
    "dpa_headline",
    "booking_mask",
    "custom_asset",
    "dpa",
    "interlinking",
    "page_footer"
  ],

  "content_tone": {
    "allowed_descriptors": [
      "inspirational",
      "trustworthy",
      "brand-safe"
    ],
    "prohibited_descriptors": [
      "exaggerated",
      "misleading",
      "guaranteed outcomes",
      "unrealistic promises"
    ],
    "match_campaign_intent": true
  },

  "seo_guidelines": {
    "title_tag": {
      "max_length": 60,
      "must_include": ["core_theme_or_destination"],
      "optional": ["seasonal_or_campaign_context"]
    },
    "meta_description": {
      "max_length": 160,
      "requirements": [
        "summarize_page_value",
        "encourage_exploration",
        "avoid_guarantees"
      ]
    }
  },

  "event_windows": {
    "black_friday":   { "days_before": 10, "days_after": 7 },
    "fourth_of_july": { "days_before": 5,  "days_after": 3 },
    "christmas":      { "days_before": 20, "days_after": 10 }
  },

  "created_at": "2026-04-27T00:00:00.000Z",
  "updated_at": "2026-04-27T00:00:00.000Z"
}




400 Bad Request	Validation failed	Missing required field, wrong type
401 Unauthorized	No valid token	Missing or expired Auth0 JWT
403 Forbidden	Access denied	Token is valid but lacks permissions
404 Not Found	Document not found	The id does not match any guideline
201 Created	Success on create	POST succeeded
200 OK	Success	GET, PUT, DELETE succeeded




Every operation that changes data (create, update, delete) automatically writes an audit record. Read operations (GET) do not generate traces.



POST /api/guidelines	page_guideline_create	"Page guideline created: {category_name}"
PUT /api/guidelines/{id}	page_guideline_update	"Page guideline updated: {id}"
DELETE /api/guidelines/{id}	page_guideline_delete	"Page guideline deleted: {id}"


Collection: PageGuidelines

Class: PROS\PersistenceTrfxBundle\Document\PageGuideline
Collection: PageGuidelines

#[ODM\Document(collection: "PageGuidelines", repositoryClass: PageGuidelineRepository::class)]
#[ODM\ChangeTrackingPolicy("DEFERRED_IMPLICIT")]
class PageGuideline
{
    #[ODM\Id(strategy: "AUTO")]
    protected ?string $id = null;

    #[ODM\Field(name: "category_name", type: "string")]
    protected ?string $categoryName = null;

    #[ODM\Field(name: "description", type: "string")]
    protected ?string $description = null;

    #[ODM\Field(name: "required_components", type: "hash")]
    protected ?array $requiredComponents = null;

    #[ODM\Field(name: "layout_order", type: "collection")]
    protected ?array $layoutOrder = null;

    #[ODM\EmbedOne(targetDocument: ContentTone::class, name: "content_tone")]
    protected ?ContentTone $contentTone = null;

    #[ODM\EmbedOne(targetDocument: SeoGuidelines::class, name: "seo_guidelines")]
    protected ?SeoGuidelines $seoGuidelines = null;

    #[ODM\Field(name: "event_windows", type: "hash")]
    protected ?array $eventWindows = null;

    #[ODM\Field(name: "created_at", type: "date")]
    protected ?\DateTimeInterface $createdAt = null;

    #[ODM\Field(name: "updated_at", type: "date")]
    protected ?\DateTimeInterface $updatedAt = null;
}
Class: PROS\PersistenceTrfxBundle\Document\ContentTone

#[ODM\EmbeddedDocument]
#[ODM\ChangeTrackingPolicy("DEFERRED_IMPLICIT")]
class ContentTone
{
    #[ODM\Field(name: "allowed_descriptors", type: "collection")]
    protected ?array $allowedDescriptors = null;

    #[ODM\Field(name: "prohibited_descriptors", type: "collection")]
    protected ?array $prohibitedDescriptors = null;

    #[ODM\Field(name: "match_campaign_intent", type: "boolean")]
    protected ?bool $matchCampaignIntent = null;
}
Class: PROS\PersistenceTrfxBundle\Document\SeoGuidelines

#[ODM\EmbeddedDocument]
#[ODM\ChangeTrackingPolicy("DEFERRED_IMPLICIT")]
class SeoGuidelines
{
    #[ODM\Field(name: "title_tag", type: "hash")]
    protected ?array $titleTag = null;
    // Shape: { max_length: int, must_include: string[], optional: string[] }

    #[ODM\Field(name: "meta_description", type: "hash")]
    protected ?array $metaDescription = null;
    // Shape: { max_length: int, requirements: string[] }
}
Each key is a component name. Each value is an object:

{
  "page_header":   { "required": true },
  "dpa":           { "required": true, "min_count": 1, "max_count": 3 },
  "custom_asset":  { "required": false, "min_count": 0, "max_count": 5 }
}
Stored as type: "hash" because the set of component names is open-ended and not enumerable at schema time.

Each key is an event identifier. Each value is a window definition:

{
  "black_friday": { "days_before": 10, "days_after": 7 },
  "christmas":    { "days_before": 20, "days_after": 10 }
}
Stored as type: "hash" to support an unbounded set of event names without schema changes.


DTO Validation:
Class: PROS\CmsApiBundle\DTO\PageGuidelineRequest

Used on POST (create) and PUT (update) requests to validate the incoming payload before touching the database.

class PageGuidelineRequest
{
    #[Assert\NotBlank(message: "category_name is required.")]
    #[Assert\Type("string")]
    public ?string $category_name = null;

    #[Assert\Type("string")]
    public ?string $description = null;

    #[Assert\Type("array")]
    public ?array $required_components = null;

    #[Assert\Type("array")]
    public ?array $layout_order = null;

    #[Assert\Type("array")]
    public ?array $layout_rules = null;

    #[Assert\Type("array")]
    public ?array $content_tone = null;

    #[Assert\Type("array")]
    public ?array $seo_guidelines = null;

    #[Assert\Type("array")]
    public ?array $event_windows = null;
}


The following files must be created to deliver this feature:


src/PROS/PersistenceTrfxBundle/Document/
    PageGuideline.php
    LayoutRules.php
    ContentTone.php
    SeoGuidelines.php

src/PROS/PersistenceTrfxBundle/Repository/
    PageGuidelineRepository.php

src/PROS/CmsApiBundle/DTO/
    PageGuidelineRequest.php

src/PROS/CmsApiBundle/Service/
    PageGuidelineService.php

src/PROS/CmsApiBundle/Controller/
    PageGuidelineController.php