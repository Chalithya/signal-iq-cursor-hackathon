// config.js — paste your Gemini API key below.
// Storage is local (chrome.storage.local) — no Supabase needed for MVP.
export const CONFIG = {
  GEMINI_API_KEY: 'API_KEY',
  GEMINI_MODEL: 'gemini-2.5-flash-lite',
  MIN_SIGNAL_THRESHOLD: 3,
  IDLE_MS: 5000,
  HOVER_MIN_MS: 800,
  OVERLAY_COOLDOWN_MS: 60000
};