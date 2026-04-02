/**
 * Font Saver - Options / Settings Page
 */

// ─── DOM refs ─────────────────────────────────────────────────────────────────

const apiKeyInput    = document.getElementById('apiKey');
const dbIdInput      = document.getElementById('databaseId');
const toggleApiKey   = document.getElementById('toggleApiKey');
const testBtn        = document.getElementById('testBtn');
const saveBtn        = document.getElementById('saveBtn');
const saveFeedback   = document.getElementById('saveFeedback');
const statusBadge    = document.getElementById('statusBadge');
const statusText     = document.getElementById('statusText');

// ─── Load saved values ────────────────────────────────────────────────────────

chrome.storage.sync.get(['apiKey', 'databaseId'], ({ apiKey, databaseId }) => {
  if (apiKey)      apiKeyInput.value = apiKey;
  if (databaseId)  dbIdInput.value   = databaseId;

  if (apiKey && databaseId) {
    setStatus('idle', 'Saved — not tested yet');
  }
});

// ─── Show / hide API key ──────────────────────────────────────────────────────

toggleApiKey.addEventListener('click', () => {
  const isPassword = apiKeyInput.type === 'password';
  apiKeyInput.type = isPassword ? 'text' : 'password';
  toggleApiKey.title = isPassword ? 'Hide' : 'Show';
});

// ─── Test connection ──────────────────────────────────────────────────────────

testBtn.addEventListener('click', async () => {
  const apiKey     = apiKeyInput.value.trim();
  const databaseId = cleanDatabaseId(dbIdInput.value.trim());

  if (!apiKey) {
    highlightError(apiKeyInput, 'Please enter your Integration Token.');
    return;
  }
  if (!databaseId) {
    highlightError(dbIdInput, 'Please enter your Database ID.');
    return;
  }

  setStatus('testing', 'Testing connection…');
  testBtn.disabled = true;

  const response = await chrome.runtime.sendMessage({
    action: 'testNotionConnection',
    apiKey,
    databaseId
  });

  testBtn.disabled = false;

  if (response?.success) {
    const dbName = response.result?.title || 'Connected';
    setStatus('ok', `Connected → "${dbName}"`);
    // Auto-save after a successful test
    await saveSettings(apiKey, databaseId, { silent: true });
  } else {
    const msg = humaniseNotionError(response?.error);
    setStatus('error', msg);
  }
});

// ─── Save settings ────────────────────────────────────────────────────────────

saveBtn.addEventListener('click', async () => {
  const apiKey     = apiKeyInput.value.trim();
  const databaseId = cleanDatabaseId(dbIdInput.value.trim());

  if (!apiKey) {
    highlightError(apiKeyInput, 'Integration Token is required.');
    return;
  }
  if (!databaseId) {
    highlightError(dbIdInput, 'Database ID is required.');
    return;
  }

  dbIdInput.value = databaseId; // normalise display
  await saveSettings(apiKey, databaseId);
});

async function saveSettings(apiKey, databaseId, { silent = false } = {}) {
  await chrome.storage.sync.set({ apiKey, databaseId });

  if (!silent) {
    saveFeedback.classList.remove('hidden');
    setTimeout(() => saveFeedback.classList.add('hidden'), 2500);
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Accepts a raw Database ID in any of these formats:
 *   - 32-char hex string (pure)
 *   - UUID with hyphens
 *   - Full Notion URL containing the ID
 * Returns the pure 32-char ID.
 */
function cleanDatabaseId(raw) {
  if (!raw) return '';

  // Try to extract from a Notion URL
  const urlMatch = raw.match(/([a-f0-9]{32})/i);
  if (urlMatch) return urlMatch[1];

  // Remove hyphens from UUID format
  const stripped = raw.replace(/-/g, '');
  if (/^[a-f0-9]{32}$/i.test(stripped)) return stripped;

  return raw;
}

function setStatus(state, message) {
  statusBadge.className = `status status--${state}`;
  statusText.textContent = message;
}

function highlightError(input, message) {
  input.style.borderColor = 'var(--red-600)';
  input.style.boxShadow   = '0 0 0 3px rgba(220,38,38,0.12)';
  input.focus();
  setTimeout(() => {
    input.style.borderColor = '';
    input.style.boxShadow   = '';
  }, 2000);
  setStatus('error', message);
}

function humaniseNotionError(error) {
  if (!error) return 'Unknown error';
  if (error.includes('unauthorized') || error.includes('Unauthorized')) {
    return 'Invalid API key — check your Integration Token.';
  }
  if (error.includes('object_not_found') || error.includes('Not Found')) {
    return 'Database not found — check the ID and share it with the integration.';
  }
  if (error.includes('restricted_resource')) {
    return 'Access denied — share the database with your integration.';
  }
  return error;
}

// ─── Sidebar nav smooth scroll ────────────────────────────────────────────────

document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', e => {
    e.preventDefault();
    const target = document.querySelector(item.getAttribute('href'));
    if (target) target.scrollIntoView({ behavior: 'smooth' });

    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('nav-item--active'));
    item.classList.add('nav-item--active');
  });
});
