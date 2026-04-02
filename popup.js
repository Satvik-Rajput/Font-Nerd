/**
 * Font Saver - Popup
 * Auto-saves immediately on open. No button press needed.
 */

const states = {
  setup:   document.getElementById('stateSetup'),
  saving:  document.getElementById('stateSaving'),
  success: document.getElementById('stateSuccess'),
  error:   document.getElementById('stateError')
};

function showState(name) {
  Object.values(states).forEach(el => el.classList.add('hidden'));
  states[name]?.classList.remove('hidden');
}

document.getElementById('settingsBtn').addEventListener('click', () => chrome.runtime.openOptionsPage());
document.getElementById('openSettingsBtn').addEventListener('click', () => chrome.runtime.openOptionsPage());
document.getElementById('retryBtn').addEventListener('click', () => save());

// ─── Auto-save on open ────────────────────────────────────────────────────────

async function save() {
  // Check config
  const { apiKey, databaseId } = await chrome.storage.sync.get(['apiKey', 'databaseId']);
  if (!apiKey || !databaseId) { showState('setup'); return; }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) { showError('Could not access the current tab.'); return; }

  showState('saving');

  // Always inject the latest content.js — this updates window.__fsExtract even
  // in tabs that were open before the extension was reloaded.
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
  } catch (_) {}

  // Call the extraction function directly via executeScript.
  // This avoids the stale-listener problem: no message passing, just a direct
  // call to window.__fsExtract which was just set by the freshly injected script.
  let fontData;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => typeof window.__fsExtract === 'function' ? window.__fsExtract() : null
    });
    const data = results?.[0]?.result;
    if (data) fontData = data;
  } catch (_) {}

  // Fallback if content script unavailable
  if (!fontData) {
    fontData = { url: tab.url, title: tab.title, pageTitle: tab.title, fonts: [], images: [], ogImage: null };
  }

  // Save to Notion
  const response = await chrome.runtime.sendMessage({
    action: 'saveToNotion',
    data: fontData,
    windowId: tab.windowId
  });

  if (response?.success) {
    const fonts = fontData.fonts;
    document.getElementById('successDetails').textContent =
      fonts.length > 0 ? fonts.slice(0, 4).join(' · ') : fontData.pageTitle || tab.url;

    const notionBtn = document.getElementById('viewNotionBtn');
    if (response.result?.pageUrl) {
      notionBtn.href = response.result.pageUrl;
      notionBtn.style.display = '';
    } else {
      notionBtn.style.display = 'none';
    }
    showState('success');
  } else {
    if (response?.error === 'NOT_CONFIGURED') {
      showState('setup');
    } else {
      showError(response?.error || 'Something went wrong.');
    }
  }
}

function showError(msg) {
  document.getElementById('errorMsg').textContent = msg;
  showState('error');
}

// Kick off immediately
save();
