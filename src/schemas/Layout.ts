/**
 * Layout Schema - Zod validation for layout planning
 */
import { z } from 'zod';

export const LayoutSlotSchema = z.object({
  slot: z.number().int().positive().describe('Slot number (1-based index)'),
  type: z.string().describe('Component type'),
  required: z.boolean().default(false).describe('Whether this slot is required'),
  filters: z.array(z.string()).optional().describe('Filters for this slot'),
  theme: z.string().optional().describe('Theme for this slot'),
  style: z.string().optional().describe('Style descriptor'),
  season: z.string().optional().describe('Season if applicable'),
  headline: z.string().optional().describe('Headline text for this slot'),
});

export type LayoutSlot = z.infer<typeof LayoutSlotSchema>;

export const LayoutPlanSchema = z.object({
  slots: z.array(LayoutSlotSchema).describe('Ordered list of layout slots'),
  total_slots: z.number().int().positive().describe('Total number of slots'),
  has_required_components: z.boolean().default(true).describe('Whether all required components are present'),
  validation_errors: z.array(z.string()).default([]).describe('Any validation errors found'),
});

export type LayoutPlan = z.infer<typeof LayoutPlanSchema>;

// Example layout slot
export const exampleLayoutSlot: LayoutSlot = {
  slot: 5,
  type: 'dpa',
  required: true,
  filters: ['romantic', 'valentines'],
  theme: 'Romantic Travel',
  headline: 'Valentine\'s Day Romantic Deals',
};

// Example layout plan
export const exampleLayoutPlan: LayoutPlan = {
  slots: [
    { slot: 1, type: 'page_header', required: true },
    { slot: 2, type: 'dpa_headline', required: true },
    { slot: 3, type: 'booking_mask', required: true },
    { slot: 4, type: 'asset', style: 'inspirational', required: false },
    { slot: 5, type: 'dpa', filters: ['romantic', 'valentines'], required: true },
    { slot: 6, type: 'interlinking', theme: 'Romantic Destinations', required: true },
    { slot: 7, type: 'page_footer', required: true },
  ],
  total_slots: 7,
  has_required_components: true,
  validation_errors: [],
};
