// background.js — service worker (local storage only, no Supabase)
import { CONFIG } from './config.js';

async function getAnonId() {
  const { anonId } = await chrome.storage.local.get('anonId');
  if (anonId) return anonId;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ anonId: id });
  return id;
}

async function loadMemory() {
  const { interests } = await chrome.storage.local.get('interests');
  return interests || {};
}

async function saveMemory(current, recommendation) {
  if (!recommendation?.intent_cluster) return;
  const interests = { ...current };
  const cluster = recommendation.intent_cluster;
  interests[cluster] = (interests[cluster] || 0) + 1;
  interests.__lastUpdated = new Date().toISOString();
  interests.__lastCluster = cluster;
  await chrome.storage.local.set({ interests });
}

async function saveSession(entry) {
  const { sessions = [] } = await chrome.storage.local.get('sessions');
  sessions.push(entry);
  // Keep last 100
  const trimmed = sessions.slice(-100);
  await chrome.storage.local.set({ sessions: trimmed });
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type !== 'signals') return;
  handleSignals(msg, sender).catch(err => console.error('[SignalIQ]', err));
  return false;
});

async function handleSignals(msg, sender) {
  const aid = await getAnonId();
  const memory = await loadMemory();
  const recommendation = await callGemini(msg.payload, memory, msg.trigger);

  if (sender.tab?.id) {
    chrome.tabs.sendMessage(sender.tab.id, { type: 'recommendation', data: recommendation });
  }

  saveSession({
    anon_id: aid,
    site: msg.payload.site,
    trigger: msg.trigger,
    signals: msg.payload,
    recommendation,
    created_at: new Date().toISOString()
  }).catch(() => {});

  saveMemory(memory, recommendation).catch(() => {});
}

async function callGemini(signals, memory, trigger) {
  const prompt = buildPrompt(signals, memory, trigger);
  const body = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.4 }
  });

  // Try the configured model first, then fall back if it's overloaded.
  const models = [
    CONFIG.GEMINI_MODEL,
    'gemini-2.0-flash',
    'gemini-flash-latest'
  ].filter((m, i, a) => m && a.indexOf(m) === i);

  let lastErr;
  for (const model of models) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${CONFIG.GEMINI_API_KEY}`,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }
        );
        const data = await res.json();

        // Retry on overload / rate-limit
        if (res.status === 503 || res.status === 429) {
          lastErr = new Error(`Gemini ${res.status}: ${data?.error?.message || 'overloaded'}`);
          await sleep(500 * Math.pow(2, attempt)); // 500ms, 1s, 2s
          continue;
        }
        // Missing/retired model → skip retries, try next fallback
        if (res.status === 404) {
          lastErr = new Error(`Gemini 404: ${data?.error?.message || 'model not found'}`);
          break;
        }
        if (!res.ok) throw new Error(`Gemini ${res.status}: ${data?.error?.message || 'error'}`);

        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) throw new Error('Gemini returned no content: ' + JSON.stringify(data));
        try { return JSON.parse(text); }
        catch { return JSON.parse(text.replace(/```json|```/g, '').trim()); }
      } catch (e) {
        lastErr = e;
        // Non-retryable error? break out to next model
        if (!/503|429|overload|UNAVAILABLE/i.test(String(e))) break;
        await sleep(500 * Math.pow(2, attempt));
      }
    }
    console.warn(`[SignalIQ] ${model} failed, trying fallback`, lastErr?.message);
  }
  throw lastErr || new Error('Gemini call failed');
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function buildPrompt(s, memory, trigger) {
  return `You are an intent-inference engine for an e-commerce browser extension.
A user is browsing ${s.site} (page: "${s.pageTitle}").

TRIGGER: ${trigger}
SESSION DURATION: ${Math.round((s.sessionDurationMs || 0) / 1000)}s
MAX SCROLL DEPTH: ${((s.maxScrollDepth || 0) * 100).toFixed(0)}%

PRODUCT CONTEXT ON PAGE: ${JSON.stringify(s.productContext || {})}

RECENT HOVERS (longest first):
${(s.hovers || []).slice(-10).map(h => `- [${h.ms}ms] ${h.text}`).join('\n') || '(none)'}

RECENT CLICKS:
${(s.clicks || []).slice(-10).map(c => `- ${c.text}`).join('\n') || '(none)'}

SEARCHES:
${(s.searches || []).map(q => `- "${q.q}"`).join('\n') || '(none)'}

CART EVENTS:
${(s.cartEvents || []).map(c => `- ${c.removed ? 'REMOVED' : 'ADDED'}: ${c.text}`).join('\n') || '(none)'}

LONG-TERM INTERESTS (from previous sessions across sites):
${JSON.stringify(memory)}

Decide whether NOW is the right moment to surface a recommendation. It is the right moment when:
- The user shows clear intent (repeated hovers, searches, cart activity)
- The trigger is meaningful (cart_event, exit_intent, idle_after_engagement with enough signals)
- Confidence in the inferred intent is >= 0.55

Return STRICT JSON only, no markdown, matching this shape:
{
  "intent_cluster": "<short specific label, e.g. 'comparison shopping mid-range waterproof hiking boots'>",
  "confidence": 0.0,
  "should_surface": true,
  "headline": "<max 10 words, hooky, not salesy>",
  "reasoning": "<one sentence, specific to THIS user's signals, starts with 'You' or references concrete behaviors>",
  "items": ["<rec 1>", "<rec 2>", "<rec 3>"]
}

If signals are too weak, return should_surface: false with confidence < 0.55 and empty items.`;
}

getAnonId();
