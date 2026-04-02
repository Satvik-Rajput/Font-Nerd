/**
 * Font Saver - Background Service Worker
 * Handles screenshot capture, Notion file uploads, and page creation.
 */

// ─── Icon generation ──────────────────────────────────────────────────────────

function createIconImageData(size) {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const r = size * 0.18;

  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#7C3AED');
  grad.addColorStop(1, '#4338CA');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.lineTo(size - r, 0);
  ctx.quadraticCurveTo(size, 0, size, r);
  ctx.lineTo(size, size - r);
  ctx.quadraticCurveTo(size, size, size - r, size);
  ctx.lineTo(r, size);
  ctx.quadraticCurveTo(0, size, 0, size - r);
  ctx.lineTo(0, r);
  ctx.quadraticCurveTo(0, 0, r, 0);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'white';
  ctx.font = `bold ${Math.floor(size * 0.42)}px Arial`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Ff', size / 2, size / 2 + size * 0.03);

  return ctx.getImageData(0, 0, size, size);
}

chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.action.setIcon({
      imageData: {
        16: createIconImageData(16),
        32: createIconImageData(32),
        48: createIconImageData(48),
        128: createIconImageData(128)
      }
    });
  } catch (e) {
    console.warn('Font Saver: Could not set icon.', e);
  }
});

// ─── Message handler ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'saveToNotion') {
    handleSaveToNotion(request.data, request.windowId)
      .then(result => sendResponse({ success: true, result }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'testNotionConnection') {
    handleTestConnection(request.apiKey, request.databaseId)
      .then(result => sendResponse({ success: true, result }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }
});

// ─── Test connection ──────────────────────────────────────────────────────────

async function handleTestConnection(apiKey, databaseId) {
  const res = await notionFetch(
    `https://api.notion.com/v1/databases/${databaseId}`,
    'GET', null, apiKey
  );
  return { title: extractDatabaseTitle(res) };
}

// ─── Save to Notion ───────────────────────────────────────────────────────────

async function handleSaveToNotion(fontData, windowId) {
  const { apiKey, databaseId } = await chrome.storage.sync.get(['apiKey', 'databaseId']);
  if (!apiKey || !databaseId) throw new Error('NOT_CONFIGURED');

  const { fonts, pageTitle, url, images, siteType = 'generic' } = fontData;

  // Page title logic per site type
  // fontsinuse / generic → ALL font names joined; behance → page/project title
  const notionTitle = (siteType !== 'behance' && fonts.length > 0)
    ? fonts.join(' + ')          // no slice — include every font found
    : (pageTitle || 'Saved Page');

  // ── Screenshot — only for generic websites ────────────────────────────────
  let screenshotFileId = null;
  if (siteType === 'generic' && windowId) {
    const screenshotDataUrl = await captureScreenshot(windowId);
    if (screenshotDataUrl) {
      screenshotFileId = await uploadScreenshotToNotion(screenshotDataUrl, apiKey)
        .catch(() => null);
    }
  }

  // ── Optionally detect DB properties ───────────────────────────────────────
  const dbMeta = await notionFetch(
    `https://api.notion.com/v1/databases/${databaseId}`,
    'GET', null, apiKey
  ).catch(() => null);

  // ── Build properties ───────────────────────────────────────────────────────
  const properties = {
    Name: { title: [{ type: 'text', text: { content: notionTitle } }] }
  };

  if (dbMeta?.properties?.URL?.type === 'url') {
    properties.URL = { url };
  }
  if (dbMeta?.properties?.Fonts?.type === 'multi_select' && fonts.length > 0) {
    properties.Fonts = { multi_select: fonts.slice(0, 5).map(f => ({ name: f })) };
  }
  if (dbMeta?.properties?.Source?.type === 'rich_text') {
    properties.Source = {
      rich_text: [{ type: 'text', text: { content: new URL(url).hostname } }]
    };
  }
  if (dbMeta?.properties?.['Date Added']?.type === 'date') {
    properties['Date Added'] = {
      date: { start: new Date().toISOString().split('T')[0] }
    };
  }

  // ── Build page ─────────────────────────────────────────────────────────────
  const pageBody = {
    parent: { database_id: databaseId },
    icon: { type: 'emoji', emoji: '🔤' },
    properties,
    children: buildPageContent(fonts, pageTitle, url, images, screenshotFileId, siteType)
  };

  // ── Cover logic per site type ──────────────────────────────────────────────
  //   fontsinuse → first extracted image
  //   behance    → first extracted image
  //   generic    → screenshot (file_upload); fallback to OG image
  if (siteType === 'fontsinuse' || siteType === 'behance') {
    const firstImg = images.find(img => img.url?.startsWith('https'));
    if (firstImg) {
      pageBody.cover = { type: 'external', external: { url: firstImg.url } };
    }
  } else {
    // generic
    if (screenshotFileId) {
      pageBody.cover = { type: 'file_upload', file_upload: { id: screenshotFileId } };
    } else {
      const ogImage = fontData.ogImage;
      const firstImg = images.find(img => img.url?.startsWith('https'));
      const coverUrl = ogImage || firstImg?.url;
      if (coverUrl) {
        pageBody.cover = { type: 'external', external: { url: coverUrl } };
      }
    }
  }

  const created = await notionFetch('https://api.notion.com/v1/pages', 'POST', pageBody, apiKey);
  return { pageUrl: created.url, pageId: created.id };
}

// ─── Screenshot capture ───────────────────────────────────────────────────────

function captureScreenshot(windowId) {
  return new Promise(resolve => {
    chrome.tabs.captureVisibleTab(
      windowId,
      { format: 'jpeg', quality: 80 },
      dataUrl => {
        if (chrome.runtime.lastError) {
          console.warn('Screenshot capture failed:', chrome.runtime.lastError.message);
          resolve(null);
        } else {
          resolve(dataUrl);
        }
      }
    );
  });
}

// ─── Notion file upload ───────────────────────────────────────────────────────

async function uploadScreenshotToNotion(dataUrl, apiKey) {
  // Convert base64 data URL to binary
  const base64 = dataUrl.split(',')[1];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  // Step 1: Create upload session
  const session = await notionFetch(
    'https://api.notion.com/v1/file_uploads',
    'POST',
    { filename: 'screenshot.jpg', content_type: 'image/jpeg' },
    apiKey
  );

  if (!session?.id) throw new Error('No upload session ID returned');

  // Step 2: Upload using multipart form-data (Notion's required format)
  const blob = new Blob([bytes.buffer], { type: 'image/jpeg' });
  const formData = new FormData();
  formData.append('file', blob, 'screenshot.jpg');

  const uploadRes = await fetch(
    `https://api.notion.com/v1/file_uploads/${session.id}/send`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Notion-Version': '2022-06-28'
        // Do NOT set Content-Type — browser sets it with multipart boundary
      },
      body: formData
    }
  );

  if (!uploadRes.ok) {
    const err = await uploadRes.json().catch(() => ({}));
    throw new Error(err.message || `Upload failed: HTTP ${uploadRes.status}`);
  }

  return session.id;
}

// ─── Page content builder ─────────────────────────────────────────────────────

function buildPageContent(fonts, pageTitle, url, images, screenshotFileId, siteType = 'generic') {
  const blocks = [];

  // ── Page title ─────────────────────────────────────────────────────────────
  if (pageTitle) {
    blocks.push({
      object: 'block',
      type: 'heading_2',
      heading_2: { rich_text: [{ type: 'text', text: { content: pageTitle } }] }
    });
  }

  // ── Source link ────────────────────────────────────────────────────────────
  blocks.push({
    object: 'block',
    type: 'callout',
    callout: {
      rich_text: [
        { type: 'text', text: { content: 'Source: ' } },
        { type: 'text', text: { content: url, link: { url } }, annotations: { underline: true, color: 'blue' } }
      ],
      icon: { type: 'emoji', emoji: '🔗' },
      color: 'blue_background'
    }
  });

  // ── FONTSINUSE: images only (fonts are already in the page title) ───────────
  if (siteType === 'fontsinuse') {
    const imgs = images.filter(i => i.url?.startsWith('https')).slice(0, 10);
    for (const img of imgs) {
      blocks.push({
        object: 'block', type: 'image',
        image: { type: 'external', external: { url: img.url }, caption: img.alt ? [{ type: 'text', text: { content: img.alt } }] : [] }
      });
    }
  }

  // ── BEHANCE: images only, no fonts ────────────────────────────────────────
  else if (siteType === 'behance') {
    const imgs = images.filter(i => i.url?.startsWith('https')).slice(0, 10);
    if (imgs.length > 0) {
      blocks.push({
        object: 'block', type: 'heading_3',
        heading_3: { rich_text: [{ type: 'text', text: { content: '🖼️  Project Images' } }] }
      });
      for (const img of imgs) {
        blocks.push({
          object: 'block', type: 'image',
          image: { type: 'external', external: { url: img.url }, caption: img.alt ? [{ type: 'text', text: { content: img.alt } }] : [] }
        });
      }
    }
  }

  // ── GENERIC: screenshot + fonts only ──────────────────────────────────────
  else {
    // Screenshot block
    if (screenshotFileId) {
      blocks.push({
        object: 'block', type: 'image',
        image: { type: 'file_upload', file_upload: { id: screenshotFileId }, caption: [{ type: 'text', text: { content: '🖥️ Page snapshot' } }] }
      });
      blocks.push({ object: 'block', type: 'divider', divider: {} });
    }
    // Fonts
    if (fonts.length > 0) {
      blocks.push({
        object: 'block', type: 'heading_3',
        heading_3: { rich_text: [{ type: 'text', text: { content: '🔤  Fonts Detected' } }] }
      });
      for (const font of fonts) {
        blocks.push({
          object: 'block', type: 'bulleted_list_item',
          bulleted_list_item: { rich_text: [{ type: 'text', text: { content: font }, annotations: { bold: true } }] }
        });
      }
    }
  }

  return blocks;
}

// ─── Fetch helper ─────────────────────────────────────────────────────────────

async function notionFetch(url, method, body, apiKey) {
  const options = {
    method,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json'
    }
  };
  if (body) options.body = JSON.stringify(body);

  const res = await fetch(url, options);
  const json = await res.json();

  if (!res.ok) {
    throw new Error(json.message || json.code || `HTTP ${res.status}`);
  }
  return json;
}

function extractDatabaseTitle(db) {
  try {
    return db.title?.map(t => t.plain_text || '').join('') || 'Untitled database';
  } catch (_) {
    return 'Untitled database';
  }
}
