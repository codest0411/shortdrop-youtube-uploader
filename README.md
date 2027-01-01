# ShortDrop — AI YouTube Shorts Uploader

A simple, sleek creator studio website where you can:
1. **Upload a vertical Short** (`MP4`, `MOV`, `WebM`, up to 256 MB) with a live **9:16 YouTube Shorts phone preview**.
2. **Auto-generate viral Titles (3 options), Description, and Hashtags** — works instantly out of the box with the built-in smart engine, or connect a free **Gemini API key** to analyze actual video keyframes with Gemini 3.5 Flash-Lite Vision AI.
3. **Publish directly to your YouTube channel in one click** via official Google OAuth 2.0 and YouTube Data API v3 (`videos.insert`).

---

## Quick Start

```bash
npm install
npm start
```

Open **http://localhost:3000** in your browser.

---

## Connect Your YouTube Channel (One-Time Setup)

You can paste credentials directly in the app's **Settings** modal (saved locally to `data/config.json`) OR put them in a `.env` file (see `.env.example`).

1. Open [Google Cloud Console](https://console.cloud.google.com/apis/library/youtube.googleapis.com), create a project, and enable **YouTube Data API v3**.
2. Configure the **OAuth consent screen** (choose *External* and add your Gmail address under *Test users*).
3. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID → Web application**.
4. Under **Authorized redirect URIs**, add:
   ```
   http://localhost:3000/api/auth/google/callback
   ```
5. Copy the **Client ID** and **Client Secret**, open **Settings** in ShortDrop, paste them, click **Connect YouTube Channel**, and approve access.

---

## Optional: Enable Gemini Vision AI

1. Get a free API key from [Google AI Studio](https://aistudio.google.com/apikey).
2. Paste it into **Settings → Gemini Vision AI** (or set `GEMINI_API_KEY` in `.env`).
3. ShortDrop will extract 3 keyframes from your uploaded Short in the browser and send them to `gemini-3.5-flash-lite` to generate tailored viral titles, descriptions, and hashtags.

> **Note:** Without a Gemini API key, ShortDrop uses its built-in smart viral template engine across 12 niches. Without a YouTube OAuth connection, you can still use **Run Test Publish (Local Simulation)** to preview the full workflow before connecting your channel.
