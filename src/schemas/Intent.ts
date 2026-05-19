/**
 * Intent Schema - Zod validation for intent extraction
 */
import { z } from 'zod';

export const IntentSchema = z.object({
  theme: z.string().describe('Main theme or topic (e.g., "Romantic Travel", "Beach Vacation")'),
  event: z.string().nullable().optional().describe('Specific event or occasion (e.g., "Valentine\'s Day")'),
  // Origin as provided/normalized by the IntentExtractor (human-readable preferred)
  origin: z.string().describe('Departure location(s)'),
  // Origin classification used for downstream site edition resolution
  intent_location_name: z.string().optional().describe('Normalized origin location name (e.g., "United States", "Miami", "Europe")'),
  intent_location_type: z
    .enum(['Region', 'Country', 'State', 'City', 'Airport'])
    .optional()
    .describe('Location type for origin resolution'),
  destination: z.array(z.string()).describe('Destination type(s) or specific locations'),
  goal: z.string().default('Inspiration + Conversion').describe('Marketing goal'),
  time_bound: z.boolean().default(false).describe('Whether there\'s a time constraint'),
  start_date: z.string().default('').describe('Start date if mentioned (ISO format or empty string)'),
  end_date: z.string().default('').describe('End date if mentioned (ISO format or empty string)'),
  required_modules: z.array(z.string()).default([]).describe('Required module types'),
});

export type Intent = z.infer<typeof IntentSchema>;

// Example intent for validation
export const exampleIntent: Intent = {
  theme: 'Romantic Travel',
  event: 'Valentine\'s Day',
  origin: 'Brazil',
  destination: ['Domestic', 'International'],
  goal: 'Inspiration + Conversion',
  time_bound: true,
  start_date: '',
  end_date: '',
  required_modules: [],
};
