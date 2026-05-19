/**
 * Page Assembler Agent - Step 5
 * Assembles complete custom page with root fields and draft
 */
import { DEFAULT_IMAGE_URL } from '../config/guidelines';
import { settings } from '../config/settings';
import { Intent } from '../schemas/Intent';
import { LayoutPlan } from '../schemas/Layout';

export class PageAssemblerAgent {
  
  generateCustomPagePayload(
    intent: Intent,
    layoutPlan: LayoutPlan,
    modules: any[],
    seoMetadata: any,
    pageContent: any,
    airlineCode: string,
    airlineId: string,
    language: string = 'English_en',
    siteEditions: string[] = ['all']
  ): any {
    const draftPage = this.assemble(intent, layoutPlan, modules, seoMetadata, pageContent, airlineCode, siteEditions);
    
    // Prefer the LLM-suggested url slug; fall back to slugifying the title
    const urlSlug = (typeof pageContent.url === 'string' && pageContent.url.trim())
      ? pageContent.url.trim()
      : this.generateUrlSlug(pageContent.title || intent.theme);
    
    // Generate preview URL for draft
    const previewUrl = `${settings.previewBaseUrl}/#%#site_edition#%#/_draft_preview_${urlSlug}`;
    
    // Update draft URL
    draftPage.url = previewUrl;
    
    // Return complete CustomPage structure
    return {
      name: pageContent.title || `${intent.theme}`,
      title: pageContent.title || `${intent.theme}`,
      url: urlSlug,
      language,
      airline_id: airlineId,
      airline_code: airlineCode,
      draft: draftPage,
    };
  }

  assemble(
    intent: Intent,
    layoutPlan: LayoutPlan,
    modules: any[],
    seoMetadata: any,
    pageContent: any,
    airlineCode: string,
    siteEditions: string[] = ['all']
  ): any {
    const layoutDict = this.buildLayoutDict(layoutPlan, modules, pageContent, airlineCode);

    return {
      title: pageContent.title || `${intent.theme}`,
      expired_redirect_url: '',
      has_background_image: true,
      english_page_name: '',
      seo_title_tag: seoMetadata.seo_title_tag || '',
      meta_description: seoMetadata.meta_description || '',
      meta_keywords: seoMetadata.meta_keywords || '',
      custom_header_code: '',
      default_image_url: DEFAULT_IMAGE_URL,
      default_image_dot: '',
      include_dynamic_context: false,
      dynamic_context: [],
      site_editions: siteEditions,
      layout: layoutDict,
      url: '', // Will be set by generateCustomPagePayload
      link_text: pageContent.link_text || `Explore ${intent.theme}`,
      custom_options_json: [],
    };
  }

  private generateUrlSlug(title: string): string {
    return title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  private buildLayoutDict(layoutPlan: LayoutPlan, modules: any[], pageContent: any, airlineCode: string): any {
    const layoutDict: any = {};
    let moduleIndex = 0;

    for (const slot of layoutPlan.slots) {
      if (slot.type === 'page_header') {
        layoutDict['page_header'] = 'Page Header';
      } else if (slot.type === 'page_footer') {
        layoutDict['page_footer'] = 'Page Footer';
      } else if (slot.type === 'dpa_headline') {
        layoutDict['page_title_h1'] = pageContent.page_title_h1 || 'Page Title [H1]';
      } else if (slot.type === 'booking_mask') {
        layoutDict[`em-cmp-lib-airmodules-components__flights-booking--${airlineCode}`] = '[airModule] Booking';
      } else if (slot.type === 'booking_popup') {
        layoutDict[`em-cmp-lib-airmodules-components__flights-booking-popup--${airlineCode}`] =
          '[airModule] Booking Popup';
      } else if (['price_widget', 'dpa', 'asset', 'widget', 'custom_asset', 'interlinking_module', 'interlinking'].includes(slot.type)) {
        if (moduleIndex < modules.length) {
          const module = modules[moduleIndex];
          layoutDict[module.module_id] = module.display_name;
          moduleIndex++;
        }
      }
    }

    return layoutDict;
  }

  /**
   * Build the modular_layout payload for the layout endpoint.
   * Each component/module occupies its own column with a single item.
   * Format: [{ type: "column", items: { "componentId": "displayName" } }]
   */
  buildModularLayout(
    layoutPlan: LayoutPlan,
    modules: any[],
    pageContent: any,
    airlineCode: string
  ): Array<{ type: 'column'; items: Record<string, string> }> {
    const columns: Array<{ type: 'column'; items: Record<string, string> }> = [];
    let moduleIndex = 0;

    for (const slot of layoutPlan.slots) {
      let key: string | null = null;
      let label: string | null = null;

      if (slot.type === 'page_header') {
        key = 'page_header';
        label = 'Page Header';
      } else if (slot.type === 'page_footer') {
        key = 'page_footer';
        label = 'Page Footer';
      } else if (slot.type === 'dpa_headline') {
        key = 'page_title_h1';
        label = pageContent.page_title_h1 || 'Page Title [H1]';
      } else if (slot.type === 'booking_mask') {
        key = `em-cmp-lib-airmodules-components__flights-booking--${airlineCode}`;
        label = '[airModule] Booking';
      } else if (slot.type === 'booking_popup') {
        key = `em-cmp-lib-airmodules-components__flights-booking-popup--${airlineCode}`;
        label = '[airModule] Booking Popup';
      } else if (['price_widget', 'dpa', 'asset', 'widget', 'custom_asset', 'interlinking_module', 'interlinking'].includes(slot.type)) {
        if (moduleIndex < modules.length) {
          const module = modules[moduleIndex];
          key = module.module_id;
          label = module.display_name;
          moduleIndex++;
        }
      }

      if (key && label) {
        columns.push({ type: 'column', items: { [key]: label } });
      }
    }

    return columns;
  }

  buildDraftSummary(intent: Intent, layoutPlan: LayoutPlan, seoMetadata: any, pageContent: any): any {
    return {
      status: 'DRAFT',
      theme: intent.theme,
      event: intent.event,
      origin: intent.origin,
      destination: intent.destination,
      start_date: intent.start_date || null,
      end_date: intent.end_date || null,
      total_slots: layoutPlan.total_slots,
      base_components: layoutPlan.slots.map((s) => s.type),
      seo_title_tag: seoMetadata.seo_title_tag,
      meta_description: seoMetadata.meta_description,
      page_title: pageContent.title,
      pending_modules: ['DPA (price_widget)', 'Interlinking', 'Assets'],
    };
  }

  async generateSummary(modules: any[], intent: Intent): Promise<any> {
    const newModules = modules.filter((m) => !m.reused);
    const reusedModules = modules.filter((m) => m.reused);

    return {
      total_modules: modules.length,
      new_modules: newModules.length,
      reused_modules: reusedModules.length,
      modules: modules.map((m) => ({
        type: m.module_type,
        name: m.display_name,
        reused: m.reused,
      })),
      theme: intent.theme,
      event: intent.event,
      origin: intent.origin,
      destination: intent.destination,
    };
  }
}
