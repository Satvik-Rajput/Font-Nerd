/**
 * Font Saver - Content Script
 * Extracts font names and metadata from font showcase pages, design sites,
 * and any generic website using computed CSS font detection.
 */

// Guard — reinitialises whenever the version changes (bumped on every deploy)
if (window.__fontSaverLoaded === 'v10') {
  // Same version already running — nothing to do
} else {
  window.__fontSaverLoaded = 'v10';

// ─── System / web-safe fonts to exclude from CSS detection ───────────────────

const SYSTEM_FONTS = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy',
  'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded',
  '-apple-system', 'blinkmacsystemfont',
  'segoe ui', 'segoe ui emoji', 'segoe ui symbol',
  'roboto', 'droid sans', 'droid serif',
  'helvetica neue', 'helvetica', 'arial', 'arial black', 'arial narrow',
  'times new roman', 'times', 'courier new', 'courier',
  'verdana', 'georgia', 'palatino', 'palatino linotype',
  'garamond', 'bookman', 'tahoma', 'trebuchet ms', 'impact',
  'comic sans ms', 'lucida', 'lucida sans', 'lucida console', 'lucida grande',
  'geneva', 'optima', 'candara', 'calibri', 'cambria', 'constantia',
  'symbol', 'webdings', 'wingdings',
  'apple color emoji', 'noto color emoji', 'noto sans', 'noto serif'
]);

// ─── Main extraction entry point ──────────────────────────────────────────────

function extractFontInfo() {
  const info = {
    url: window.location.href,
    title: document.title,
    pageTitle: '',
    fonts: [],
    images: [],
    description: '',
    siteType: 'generic'   // 'fontsinuse' | 'behance' | 'generic'
  };

  const hostname = window.location.hostname;
  const h1 = document.querySelector('h1');
  info.pageTitle = h1 ? h1.textContent.trim() : document.title;

  if (hostname.includes('fontsinuse.com')) {
    info.siteType = 'fontsinuse';
    extractFontsInUse(info);
    // No CSS enrichment — font names come from the sidebar only

  } else if (hostname.includes('behance.net')) {
    info.siteType = 'behance';
    extractBehance(info);
    info.fonts = [];  // Discard any fonts — Behance fonts are its own UI fonts, not design fonts

  } else if (hostname.includes('fonts.google.com')) {
    info.siteType = 'generic';
    extractGoogleFonts(info);

  } else if (hostname.includes('myfonts.com')) {
    info.siteType = 'generic';
    extractMyFonts(info);

  } else if (hostname.includes('adobe.com') && window.location.pathname.includes('font')) {
    info.siteType = 'generic';
    extractAdobeFonts(info);

  } else {
    info.siteType = 'generic';
    extractGeneric(info);
    // CSS font detection — the main method for any generic website
    const cssFonts = detectFontsFromCSS();
    cssFonts.forEach(f => { if (!info.fonts.includes(f)) info.fonts.push(f); });
  }

  // OG image — only for generic sites (not fontsinuse/behance which have better images)
  if (info.siteType === 'generic') {
    const ogImage =
      document.querySelector('meta[property="og:image"]')?.getAttribute('content') ||
      document.querySelector('meta[name="twitter:image"]')?.getAttribute('content') ||
      document.querySelector('meta[name="twitter:image:src"]')?.getAttribute('content');

    if (ogImage) {
      const absOg = makeAbsoluteUrl(ogImage);
      if (absOg.startsWith('http')) {
        info.ogImage = absOg;
        info.images.unshift({ url: absOg, alt: 'Page preview' });
      }
    }
  }

  // Clean up — case-insensitive deduplication (keeps original casing of first occurrence)
  const seen = new Map();
  for (const f of info.fonts) {
    const key = f.trim().toLowerCase();
    if (key.length > 1 && key.length < 80 && !seen.has(key)) {
      seen.set(key, f.trim());
    }
  }
  info.fonts = [...seen.values()];
  info.images = deduplicateImages(info.images)
    .filter(img => img.url && isValidImageUrl(img.url))
    .slice(0, 8);

  return info;
}

// ─── CSS Font Detection (works on any website) ────────────────────────────────
// Uses document.fonts (FontFaceSet API) as the primary method — the same
// technique Font Ninja uses. This reads ALL webfonts loaded by the page
// regardless of which elements use them or when they loaded.

function detectFontsFromCSS() {
  const byFamily = new Map(); // base family name → display name

  // ── Method 1: document.fonts API (most reliable) ──────────────────────────
  if (document.fonts && document.fonts.size > 0) {
    document.fonts.forEach(face => {
      const raw = face.family.replace(/^["']|["']$/g, '').trim();
      const base = stripWeightStyle(raw);
      const lower = base.toLowerCase();

      // Normalise key: remove spaces & hyphens so "Editorial New" and "editorialnew"
      // deduplicate against each other; keep whichever has spaces (looks nicer).
      const normKey = lower.replace(/[\s\-]+/g, '');

      if (
        base.length > 1 &&
        base.length < 80 &&
        !SYSTEM_FONTS.has(lower) &&
        !/^\d/.test(base) &&
        !lower.startsWith('fontsninja') &&   // Font Ninja extension
        !lower.startsWith('fonts ninja') &&
        !/(?:^|\s|-)icons?$/.test(lower) &&  // icon fonts (webflow-icons, etc.)
        !/^(?:icomoon|fontawesome|font.awesome|material.icon|feather|bootstrap.icon|remixicon|lineicon|phosphor)/i.test(base)
      ) {
        if (!byFamily.has(normKey)) {
          byFamily.set(normKey, base);
        } else {
          // Prefer the version that has spaces (e.g. "Editorial New" over "editorialnew")
          const existing = byFamily.get(normKey);
          if (base.includes(' ') && !existing.includes(' ')) {
            byFamily.set(normKey, base);
          }
        }
      }
    });
  }

  // ── Method 2: getComputedStyle fallback (if no webfonts found above) ──────
  if (byFamily.size === 0) {
    const elements = document.querySelectorAll(
      'h1,h2,h3,h4,h5,h6,p,span,a,li,button,nav,header,footer,blockquote,label,figcaption,[class],[id]'
    );

    for (const el of elements) {
      try {
        const fontFamily = window.getComputedStyle(el).fontFamily;
        if (!fontFamily) continue;

        for (const part of fontFamily.split(',')) {
          const clean = part.trim().replace(/^["']|["']$/g, '').trim();
          const base  = stripWeightStyle(clean);
          const lower = base.toLowerCase();

          const normKey = lower.replace(/[\s\-]+/g, '');
          const isIcon = /(?:^|\s|-)icons?$/.test(lower);
          if (base.length > 1 && base.length < 80 && !SYSTEM_FONTS.has(lower) && !/^\d/.test(base) && !isIcon) {
            if (!byFamily.has(normKey)) {
              byFamily.set(normKey, base);
            } else if (base.includes(' ') && !byFamily.get(normKey).includes(' ')) {
              byFamily.set(normKey, base);
            }
            break;
          }
        }
      } catch (_) {}

      if (byFamily.size >= 15) break;
    }
  }

  return [...byFamily.values()];
}

// Strip weight/style/hash suffixes from font names.
// Handles both space-separated ("GT Walsheim Bold" → "GT Walsheim")
// and underscore-encoded variants ("simeiz_light_normal_u2ltz" → "simeiz")
function stripWeightStyle(name) {
  const stripped = name
    // Underscore-encoded internal names: fontname_weight_style_hash
    .replace(/_(?:thin|extralight|ultralight|light|regular|medium|semibold|demi|bold|extrabold|black|heavy)_(?:normal|italic|oblique)_[a-z0-9]+$/i, '')
    // Trailing underscore-only weight/style (e.g. "simeiz_light")
    .replace(/_(?:thin|extralight|ultralight|light|regular|medium|semibold|demi|bold|extrabold|black|heavy|normal|italic|oblique)$/i, '')
    // Space-separated weight/style at end
    .replace(/\s+(?:regular|bold|italic|oblique|light|medium|thin|black|heavy|roman|book|demi|semibold|extrabold|ultralight|extralight)\s*$/i, '')
    .trim();
  return stripped.length > 1 ? stripped : name;
}

// ─── fontsinuse.com ───────────────────────────────────────────────────────────

function extractFontsInUse(info) {
  // fontsinuse.com renders each typeface as a font-sample IMAGE inside an anchor:
  //   <a href="/typefaces/168722/lowdrag"><img alt="Lowdrag" title="Lowdrag"></a>
  // The font name lives in the img alt/title attribute, NOT in any text node.
  // Strategy: find those anchors, read img alt → that is the font name.
  // Fallback: parse the slug from the href itself.

  const seen = new Set();

  // Scope to the article's typeface sidebar section only.
  // fontsinuse.com uses class "fiu-sampleList--families" for the article-specific
  // typeface list, inside a section with class "type-entities".
  // The bottom-of-page "More X in use" blocks use DIFFERENT containers — scoping
  // to these classes keeps only the article's own fonts.
  const container =
    document.querySelector('[class*="sampleList--families"]') ||
    document.querySelector('[class*="type-entities"]') ||
    document.querySelector('[class*="metaList__section"]');

  if (!container) {
    console.log('[FontSaver] typeface container not found');
  }

  const searchIn = container || document.body;

  // ── Pass 1: img alt/title inside typeface anchors (most accurate) ─────────
  searchIn.querySelectorAll('a[href*="/typefaces/"] img').forEach(img => {
    const name = (img.alt || img.title || '').trim();
    if (!name || name.length < 2 || name.length > 80) return;
    const lower = name.toLowerCase();
    if (lower.startsWith('more') || lower.startsWith('get ') || lower.includes(' in use')) return;
    if (!seen.has(lower)) { seen.add(lower); info.fonts.push(name); }
  });

  // ── Pass 2: "More about X" text links (hidden sub-list items) ─────────────
  if (info.fonts.length === 0) {
    searchIn.querySelectorAll('a[href*="/typefaces/"]').forEach(link => {
      if (link.querySelector('img')) return;
      const text = link.textContent.trim();
      if (!text.toLowerCase().startsWith('more about ')) return;
      const name = text.slice('More about '.length).trim();
      const lower = name.toLowerCase();
      if (name && name.length > 1 && name.length < 80 && !seen.has(lower)) {
        seen.add(lower); info.fonts.push(name);
      }
    });
  }

  // ── Pass 3: slug from href (last resort) ──────────────────────────────────
  if (info.fonts.length === 0) {
    searchIn.querySelectorAll('a[href*="/typefaces/"]').forEach(link => {
      const href = link.getAttribute('href') || '';
      const parts = href.replace(/\/$/, '').split('/');
      const slug = parts[parts.length - 1];
      if (!slug || /^\d+$/.test(slug)) return;
      const name = slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
      const lower = name.toLowerCase();
      if (!seen.has(lower)) { seen.add(lower); info.fonts.push(name); }
    });
  }

  console.log('[FontSaver] fontsinuse fonts found:', info.fonts);

  // ── Article images ─────────────────────────────────────────────────────────
  ['figure img', 'article img', '[class*="use"] img', 'main img', 'img'].forEach(sel => {
    if (info.images.length >= 10) return;
    document.querySelectorAll(sel).forEach(img => {
      const src = getBestImageSrc(img);
      if (src) info.images.push({ url: src, alt: img.alt || '' });
    });
  });
}

// ─── Behance ──────────────────────────────────────────────────────────────────

function extractBehance(info) {
  // Behance opens projects as an overlay on top of the feed.
  // We must target the overlay/modal container, not the background page.

  // Find the active overlay — Behance uses several class patterns over time
  const overlay =
    document.querySelector('[class*="Overlay"]:not([class*="hide"]):not([aria-hidden="true"])') ||
    document.querySelector('[class*="ProjectOverlay"]') ||
    document.querySelector('[class*="project-detail"]') ||
    document.querySelector('[role="dialog"]') ||
    // If we're on a direct project URL (no overlay), fall back to main content
    document.querySelector('main, #main-content');

  const root = overlay || document.body;

  // Title — look inside overlay first
  const titleEl = root.querySelector(
    'h1, [class*="Project-title"], [class*="project-title"], [class*="ProjectTitle"], [class*="title"]'
  );
  info.pageTitle = titleEl ? titleEl.textContent.trim() : document.title;

  // Images — target the overlay's image modules
  const imgSelectors = [
    '[class*="ImageElement"] img',
    '[class*="image-element"] img',
    '[class*="project-module"] img',
    '[class*="ProjectModule"] img',
    '[class*="media-column"] img',
    '[class*="js-project-cover"] img',
    'figure img',
    'img[srcset]',   // Behance almost always uses srcset for project images
    'img'
  ];

  for (const sel of imgSelectors) {
    root.querySelectorAll(sel).forEach(img => {
      const src = getBestImageSrc(img);
      if (src && isValidImageUrl(src)) {
        info.images.push({ url: src, alt: img.alt || '' });
      }
    });
    if (info.images.length >= 5) break;
  }

  // No fonts — Behance fonts are the site's own UI, not design fonts
  info.fonts = [];
}

// ─── Google Fonts ─────────────────────────────────────────────────────────────

function extractGoogleFonts(info) {
  const nameEl = document.querySelector(
    'h1, [class*="family-name"], [class*="header__title"], [data-font-family]'
  );
  if (nameEl) info.fonts.push(nameEl.textContent.trim());
}

// ─── MyFonts ──────────────────────────────────────────────────────────────────

function extractMyFonts(info) {
  const titleEl = document.querySelector('h1, [class*="product-title"], [class*="font-name"]');
  if (titleEl) info.fonts.push(titleEl.textContent.trim());
}

// ─── Adobe Fonts ─────────────────────────────────────────────────────────────

function extractAdobeFonts(info) {
  const titleEl = document.querySelector('h1, [class*="font-name"], [class*="family-name"]');
  if (titleEl) info.fonts.push(titleEl.textContent.trim());
}

// ─── Generic — any other website ─────────────────────────────────────────────

function extractGeneric(info) {
  // CSS font detection is the only method for generic sites — see detectFontsFromCSS()
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getBestImageSrc(img) {
  if (img.srcset) {
    const entries = img.srcset.split(',')
      .map(s => s.trim().split(/\s+/))
      .filter(p => p.length >= 1)
      .map(p => ({ url: p[0], w: parseFloat(p[1]) || 1 }))
      .sort((a, b) => b.w - a.w);
    if (entries.length > 0) {
      const url = makeAbsoluteUrl(entries[0].url);
      if (isValidImageUrl(url)) return url;
    }
  }
  const src =
    img.src ||
    img.getAttribute('data-src') ||
    img.getAttribute('data-lazy-src') ||
    img.getAttribute('data-original') ||
    img.getAttribute('data-lazy');
  if (!src) return null;
  const abs = makeAbsoluteUrl(src);
  return isValidImageUrl(abs) ? abs : null;
}

function isValidImageUrl(url) {
  if (!url || !url.startsWith('http')) return false;
  const lower = url.toLowerCase();
  const excluded = ['favicon', 'icon', 'logo', 'avatar', 'badge',
    '1x1', 'pixel', 'spacer', 'blank', 'placeholder', '.svg', 'sprite'];
  return !excluded.some(p => lower.includes(p));
}

function makeAbsoluteUrl(url) {
  if (!url) return '';
  if (url.startsWith('//')) return 'https:' + url;
  if (url.startsWith('/')) return window.location.origin + url;
  return url;
}

function deduplicateImages(images) {
  const seen = new Set();
  return images.filter(img => {
    if (seen.has(img.url)) return false;
    seen.add(img.url);
    return true;
  });
}

// Expose on window so popup can call it directly via executeScript
// (bypasses the stale-listener ordering problem entirely)
window.__fsExtract = extractFontInfo;

} // end window.__fontSaverLoaded guard
