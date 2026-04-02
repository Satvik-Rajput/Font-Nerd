# Font Saver — Chrome Extension

Save font discoveries from the web to your Notion database in one click.  
Captures **font names**, **preview images**, and **source links** — all neatly organised in a Notion page.

---

## What it does

When you're browsing a font showcase (like [fontsinuse.com](https://fontsinuse.com)), clicking the extension:

1. Detects font names used on the page (e.g. *Ergon*, *Optima*)
2. Grabs the font-in-use preview images
3. Creates a Notion page with:
   - The font images displayed **prominently** (as page cover + full-width image blocks)
   - Font names as the page title (e.g. `Ergon + Optima`)
   - A link back to the original source
   - A list of fonts used

---

## Supported sites

| Site | Font names | Images |
|---|---|---|
| [fontsinuse.com](https://fontsinuse.com) | ✅ | ✅ |
| [fonts.google.com](https://fonts.google.com) | ✅ | ✅ |
| [myfonts.com](https://myfonts.com) | ✅ | ✅ |
| [fonts.adobe.com](https://fonts.adobe.com) | ✅ | ✅ |
| Any other page | ✅ (best-effort) | ✅ (best-effort) |

---

## Setup

### 1. Load the extension in Chrome

1. Open Chrome and go to `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked** and select this folder (`Font saver/`)

### 2. Create a Notion Integration

1. Go to [notion.so/my-integrations](https://www.notion.so/my-integrations)
2. Click **+ New integration**
3. Give it a name (e.g. *Font Saver*), set type to **Internal**
4. Copy the **Internal Integration Token** (starts with `secret_`)

### 3. Prepare your Notion Database

1. Create a new **full-page database** in Notion (table view works best)
2. Share it with your integration: open the database → **⋯ → Connections → Add connection → [Font Saver]**
3. Copy the **Database ID** from the URL:
   ```
   https://www.notion.so/your-workspace/[DATABASE_ID]?v=…
   ```
   It's the 32-character alphanumeric string before `?v=`.

### 4. Configure the extension

1. Click the Font Saver icon in your toolbar → ⚙️ settings  
   **or** right-click the icon → *Options*
2. Paste your **Integration Token** and **Database ID**
3. Click **Test connection** to verify, then **Save settings**

---

## Optional: Extra database columns

Font Saver auto-fills these properties if they exist in your database:

| Property name | Type | Description |
|---|---|---|
| `URL` | URL | Link to the source page |
| `Fonts` | Multi-select | Individual font names as tags |
| `Source` | Text | Domain name (e.g. `fontsinuse.com`) |
| `Date Added` | Date | When the entry was saved |

The `Name` (title) property is always set — it doesn't need to be created manually.

---

## File structure

```
Font saver/
├── manifest.json       Chrome extension manifest (MV3)
├── background.js       Service worker — Notion API calls + icon
├── content.js          Page scraper — extracts fonts & images
├── popup.html          Extension popup UI
├── popup.css           Popup styles
├── popup.js            Popup logic
├── options.html        Settings page
├── options.css         Settings styles
└── options.js          Settings logic
```

---

## Privacy

- Your Notion API key is stored locally in `chrome.storage.sync` (synced to your Chrome account, never sent anywhere except Notion's API).
- No analytics or tracking of any kind.
