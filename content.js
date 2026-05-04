/**
 * Font Saver - Content Script
 * Extracts font names and metadata from font showcase pages, design sites,
 * and any generic website using computed CSS font detection.
 */

// Guard — reinitialises whenever the version changes (bumped on every deploy)
if (window.__fontSaverLoaded === 'v11') {
  // Same version already running — nothing to do
} else {
  window.__fontSaverLoaded = 'v11';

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

// ─── CSS Font Detection ───────────────────────────────────────────────────────
// Font Ninja-style: only report fonts ACTUALLY RENDERED on the page.
// 1. Sample key elements via getComputedStyle → build set of used font keys.
// 2. Cross-reference document.fonts → clean names, skip unrendered fonts.
// 3. getComputedStyle-only fallback if document.fonts is empty.

function detectFontsFromCSS() {
  const byFamily = new Map(); // normKey → display name

  const KEY_SELECTORS = 'h1,h2,h3,h4,h5,h6,p,a,li,button,span,nav,header,footer,blockquote,label,figcaption';
  const keyEls = Array.from(document.querySelectorAll(KEY_SELECTORS));

  // ── Step 1: which font families are actually rendered? ────────────────────
  const usedKeys = new Set();
  for (const el of keyEls) {
    try {
      const ff = window.getComputedStyle(el).fontFamily;
      if (!ff) continue;
      const first = ff.split(',')[0].trim().replace(/^["']|["']$/g, '');
      usedKeys.add(normKey(stripWeightStyle(first)));
    } catch (_) {}
  }

  // ── Step 2: document.fonts → keep only used & clean families ─────────────
  if (document.fonts && document.fonts.size > 0) {
    document.fonts.forEach(face => {
      const raw  = face.family.replace(/^["']|["']$/g, '').trim();
      const base = stripWeightStyle(raw);
      const nk   = normKey(base);

      if (!goodFont(base) || !usedKeys.has(nk)) return;
      addToMap(byFamily, nk, base);
    });
  }

  // ── Step 3: getComputedStyle fallback ─────────────────────────────────────
  if (byFamily.size === 0) {
    for (const el of keyEls) {
      try {
        const ff = window.getComputedStyle(el).fontFamily;
        if (!ff) continue;
        for (const part of ff.split(',')) {
          const base = stripWeightStyle(part.trim().replace(/^["']|["']$/g, ''));
          const nk   = normKey(base);
          if (goodFont(base)) { addToMap(byFamily, nk, base); break; }
        }
      } catch (_) {}
      if (byFamily.size >= 10) break;
    }
  }

  return [...byFamily.values()];
}

// Normalise for deduplication — strips spaces, hyphens, parens.
// "Editorial New" → "editorialnew"  |  "Geist (Beta)" → "geistbeta"
function normKey(name) {
  return name.toLowerCase().replace(/[\s\-\(\)]+/g, '');
}

// Add to map, preferring the spaced/longer display name.
function addToMap(map, nk, base) {
  if (!map.has(nk)) { map.set(nk, base); return; }
  if (base.includes(' ') && !map.get(nk).includes(' ')) map.set(nk, base);
}

// Returns true if this is a real design font worth reporting.
function goodFont(base) {
  const lower = base.toLowerCase();
  if (base.length < 2 || base.length > 80) return false;
  if (/^\d/.test(base)) return false;
  if (SYSTEM_FONTS.has(lower)) return false;
  if (lower.includes('placeholder')) return false;     // FOUT placeholders
  if (lower.startsWith('fontsninja')) return false;    // Font Ninja extension
  if (lower.startsWith('fonts ninja')) return false;
  if (/(?:^|\s|-)icons?$/.test(lower)) return false;  // icon fonts
  if (/^(?:icomoon|fontawesome|font.awesome|material.icon|feather|bootstrap.icon|remixicon|lineicon|phosphor)/i.test(base)) return false;
  return true;
}

// Strip weight / style / size suffixes from font names.
// "Newsreader 16pt 16pt Regular Italic" → "Newsreader"
// "simeiz_light_normal_u2ltz"           → "simeiz"
function stripWeightStyle(name) {
  const stripped = name
    // Underscore-encoded: fontname_weight_style_hash
    .replace(/_(?:thin|extralight|ultralight|light|regular|medium|semibold|demi|bold|extrabold|black|heavy)_(?:normal|italic|oblique)_[a-z0-9]+$/i, '')
    // Trailing underscore weight/style
    .replace(/_(?:thin|extralight|ultralight|light|regular|medium|semibold|demi|bold|extrabold|black|heavy|normal|italic|oblique)$/i, '')
    // Trailing "16pt 16pt" or "12pt" size tokens
    .replace(/(\s+\d+pt)+\s*$/i, '')
    // Trailing weight/style words (space-separated)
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
