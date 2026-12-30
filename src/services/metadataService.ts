export interface ExtractedMetadata {
  url: string;
  title: string;
  description: string;
  imageUrl: string | null;
  faviconUrl: string | null;
  scraped: boolean;
  hasTitle: boolean;
  hasDescription: boolean;
  hasIcon: boolean;
}

export class MetadataService {
  /**
   * Fetch a URL and extract open graph / meta tags / title / favicons
   */
  static async fetchMetadata(targetUrl: string): Promise<ExtractedMetadata> {
    let cleanUrl = targetUrl.trim();
    if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) {
      cleanUrl = 'https://' + cleanUrl;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(cleanUrl);
    } catch {
      throw new Error('Invalid URL format');
    }

    const domain = parsedUrl.hostname;
    const defaultFavicon = `https://www.google.com/s2/favicons?domain=${domain}&sz=128`;

    let html = '';
    let scraped = false;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000); // 4 second timeout

      const response = await fetch(cleanUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 PayLinkBot/1.0',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
        },
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (response.ok) {
        // Read only first 250KB to keep it extremely fast
        const text = await response.text();
        html = text.substring(0, 250000);
        scraped = html.trim().length > 0;
      }
    } catch (err: any) {
      console.warn(`Could not scrape ${cleanUrl}: ${err.message}. Using domain fallbacks.`);
    }

    // Extract Title
    let title = '';
    let hasTitle = false;
    const ogTitleMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i) ||
                         html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:title["']/i);
    const twitterTitleMatch = html.match(/<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']*)["']/i) ||
                              html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']twitter:title["']/i);
    const titleTagMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);

    if (ogTitleMatch && ogTitleMatch[1]?.trim()) {
      title = ogTitleMatch[1].trim();
      hasTitle = true;
    } else if (twitterTitleMatch && twitterTitleMatch[1]?.trim()) {
      title = twitterTitleMatch[1].trim();
      hasTitle = true;
    } else if (titleTagMatch && titleTagMatch[1]?.trim()) {
      title = titleTagMatch[1].trim();
      hasTitle = true;
    } else {
      // Fallback domain as title (e.g. mysaas.com)
      title = domain.replace(/^www\./, '');
    }

    // Clean html entities in title
    title = decodeHtmlEntities(title).trim();

    // Extract Description / Tagline
    let description = '';
    let hasDescription = false;
    const ogDescMatch = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i) ||
                        html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:description["']/i);
    const metaDescMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
                          html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
    const twitterDescMatch = html.match(/<meta[^>]+name=["']twitter:description["'][^>]+content=["']([^"']*)["']/i) ||
                             html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']twitter:description["']/i);

    if (ogDescMatch && ogDescMatch[1]?.trim()) {
      description = ogDescMatch[1].trim();
      hasDescription = true;
    } else if (metaDescMatch && metaDescMatch[1]?.trim()) {
      description = metaDescMatch[1].trim();
      hasDescription = true;
    } else if (twitterDescMatch && twitterDescMatch[1]?.trim()) {
      description = twitterDescMatch[1].trim();
      hasDescription = true;
    } else {
      description = `Direct link to ${title}`;
    }

    description = decodeHtmlEntities(description).trim();

    // Extract high-resolution brand favicon or logo (never og:image banner)
    let faviconUrl: string | null = null;
    let hasIcon = false;

    // 1. Check apple-touch-icon (highest quality square brand icon)
    const appleIconMatch = html.match(/<link[^>]+rel=["']apple-touch-icon(?:-precomposed)?["'][^>]+href=["']([^"']+)["']/i) ||
                           html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']apple-touch-icon(?:-precomposed)?["']/i);
    
    // 2. Check SVG / PNG icon
    const svgIconMatch = html.match(/<link[^>]+rel=["'](?:shortcut )?icon["'][^>]+type=["']image\/svg\+xml["'][^>]+href=["']([^"']+)["']/i) ||
                         html.match(/<link[^>]+href=["']([^"']+)["'][^>]+type=["']image\/svg\+xml["'][^>]+rel=["'](?:shortcut )?icon["']/i);

    const standardIconMatch = html.match(/<link[^>]+rel=["'](?:shortcut )?icon["'][^>]+href=["']([^"']+)["']/i) ||
                              html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["'](?:shortcut )?icon["']/i);

    if (appleIconMatch && appleIconMatch[1]) {
      faviconUrl = resolveUrl(appleIconMatch[1].trim(), cleanUrl);
      hasIcon = Boolean(faviconUrl);
    } else if (svgIconMatch && svgIconMatch[1]) {
      faviconUrl = resolveUrl(svgIconMatch[1].trim(), cleanUrl);
      hasIcon = Boolean(faviconUrl);
    } else if (standardIconMatch && standardIconMatch[1]) {
      faviconUrl = resolveUrl(standardIconMatch[1].trim(), cleanUrl);
      hasIcon = Boolean(faviconUrl);
    }

    // High-res Google Social Favicon V2 fallback if none in HTML
    if (!faviconUrl) {
      faviconUrl = `https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(cleanUrl)}&size=128`;
    }

    return {
      url: cleanUrl,
      title: title.substring(0, 120),
      description: description.substring(0, 240),
      imageUrl: faviconUrl,
      faviconUrl: faviconUrl,
      scraped,
      hasTitle,
      hasDescription,
      hasIcon
    };
  }
}

function resolveUrl(relativeOrAbsolute: string, baseUrl: string): string | null {
  try {
    return new URL(relativeOrAbsolute, baseUrl).toString();
  } catch {
    return null;
  }
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');
}
