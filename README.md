# Signal IQ (MVP — local storage only)

Chrome extension that infers user intent from behavioral signals and surfaces contextual recommendations with a visible reasoning trace. All data saved locally via `chrome.storage.local` — no Supabase needed.

## Setup (2 minutes)

1. Get a Gemini API key: https://aistudio.google.com/apikey
2. Open `config.js` and paste your key into `GEMINI_API_KEY`.
3. In Chrome: go to `chrome://extensions`, toggle **Developer mode**, click **Load unpacked**, select the `signal-iq/` folder.
4. Browse any site (e.g. amazon.com, a Shopify store). Overlay fires on meaningful triggers: cart events, exit intent, or idle-after-engagement.
5. Click the extension icon to see anon ID, session count, and long-term interest profile.

## Triggers
- `cart_event` — add/buy/checkout click
- `exit_intent` — mouse leaves top of viewport
- `idle_after_engagement` — 5s idle after scrolling >30%

60-second cooldown per tab.
