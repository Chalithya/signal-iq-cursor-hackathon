// content.js — runs on every page
(() => {
  const COOLDOWN_KEY = '__siq_last_shown';
  const startTime = Date.now();
  let dead = false; // flips true the moment we detect the extension context is gone
  const isAlive = () => !dead && !!chrome.runtime?.id;

  const signals = {
    url: location.href,
    site: location.hostname,
    pageTitle: document.title,
    startTime,
    scrollDepth: 0,
    maxScrollDepth: 0,
    hovers: [],
    clicks: [],
    searches: [],
    cartEvents: [],
    priceObservations: [],
    productContext: detectProduct()
  };

  function detectProduct() {
    const ctx = {};
    const ogType = document.querySelector('meta[property="og:type"]')?.content;
    const ogTitle = document.querySelector('meta[property="og:title"]')?.content;
    const ogPrice = document.querySelector('meta[property="product:price:amount"]')?.content
      || document.querySelector('meta[property="og:price:amount"]')?.content;
    const schemaScript = document.querySelector('script[type="application/ld+json"]');
    if (ogType) ctx.ogType = ogType;
    if (ogTitle) ctx.title = ogTitle;
    if (ogPrice) ctx.price = ogPrice;
    if (schemaScript) {
      try {
        const data = JSON.parse(schemaScript.textContent);
        if (data['@type'] === 'Product') {
          ctx.name = data.name;
          ctx.category = data.category;
          ctx.brand = data.brand?.name || data.brand;
          ctx.price = data.offers?.price || ctx.price;
        }
      } catch {}
    }
    const priceMatch = document.body.innerText.match(/\$\s?(\d{1,4}(?:[.,]\d{2})?)/);
    if (priceMatch && !ctx.price) ctx.price = priceMatch[1];
    return ctx;
  }

  let scrollTicking = false;
  window.addEventListener('scroll', () => {
    if (scrollTicking) return;
    scrollTicking = true;
    requestAnimationFrame(() => {
      const pct = (window.scrollY + innerHeight) / Math.max(document.body.scrollHeight, 1);
      signals.scrollDepth = pct;
      signals.maxScrollDepth = Math.max(signals.maxScrollDepth, pct);
      scrollTicking = false;
    });
  }, { passive: true });

  const productSelector = '[class*="product" i], [class*="item" i], [class*="card" i], a[href*="product"], img';
  document.querySelectorAll(productSelector).forEach(el => {
    let enter = null;
    el.addEventListener('mouseenter', () => { enter = Date.now(); });
    el.addEventListener('mouseleave', () => {
      if (!enter) return;
      const dur = Date.now() - enter;
      if (dur > 800) {
        signals.hovers.push({
          text: (el.innerText || el.alt || '').slice(0, 100),
          ms: dur
        });
        if (signals.hovers.length > 20) signals.hovers.shift();
      }
      enter = null;
    });
  });

  document.addEventListener('click', (e) => {
    const t = e.target.closest('button, a, [role="button"]');
    if (!t) return;
    const txt = (t.innerText || t.getAttribute('aria-label') || '').toLowerCase().trim();
    if (!txt) return;
    signals.clicks.push({ text: txt.slice(0, 80), time: Date.now() });
    if (signals.clicks.length > 30) signals.clicks.shift();
    if (/add to (cart|bag)|buy now|checkout|add to basket/.test(txt)) {
      signals.cartEvents.push({ text: txt, time: Date.now() });
      flush('cart_event');
    }
    if (/remove|delete|empty cart/.test(txt)) {
      signals.cartEvents.push({ text: txt, time: Date.now(), removed: true });
    }
  }, true);

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.tagName !== 'INPUT') return;
    const isSearch =
      t.type === 'search' ||
      /search|query|q/.test(t.name || '') ||
      /search/i.test(t.placeholder || '');
    if (!isSearch) return;
    clearTimeout(t.__siqTimer);
    t.__siqTimer = setTimeout(() => {
      if (t.value.length >= 2) {
        signals.searches.push({ q: t.value.slice(0, 80), time: Date.now() });
        if (signals.searches.length > 10) signals.searches.shift();
      }
    }, 500);
  });

  const urlQ = new URLSearchParams(location.search).get('q')
    || new URLSearchParams(location.search).get('search')
    || new URLSearchParams(location.search).get('query');
  if (urlQ) signals.searches.push({ q: urlQ, time: Date.now(), source: 'url' });

  document.addEventListener('mouseleave', (e) => {
    if (dead) return;
    if (e.clientY < 10) flush('exit_intent');
  });

  let idleTimer;
  const resetIdle = () => {
    if (dead) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (signals.maxScrollDepth > 0.3) flush('idle_after_engagement');
    }, 5000);
  };
  ['scroll', 'mousemove', 'click', 'keydown'].forEach(ev =>
    document.addEventListener(ev, resetIdle, { passive: true })
  );

  let flushing = false;
  async function flush(trigger) {
    if (flushing) return;
    const last = parseInt(sessionStorage.getItem(COOLDOWN_KEY) || '0', 10);
    if (Date.now() - last < 60000) return;
    const signalCount =
      signals.hovers.length +
      signals.clicks.length +
      signals.searches.length +
      signals.cartEvents.length;
    if (signalCount < 2 && trigger !== 'cart_event' && trigger !== 'exit_intent') return;

    if (!isAlive()) { dead = true; return; }
    flushing = true;
    try {
      const payload = { ...signals, sessionDurationMs: Date.now() - startTime };
      const maybePromise = chrome.runtime.sendMessage({ type: 'signals', trigger, payload }, () => {
        if (chrome.runtime.lastError) dead = true; // callback-side error → mark dead
      });
      if (maybePromise?.catch) maybePromise.catch(() => { dead = true; });
    } catch {
      dead = true; // synchronous throw on context loss → stop firing further events
    } finally {
      setTimeout(() => { flushing = false; }, 2000);
    }
  }

  try {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.type === 'recommendation' && msg.data?.should_surface) {
        sessionStorage.setItem(COOLDOWN_KEY, Date.now().toString());
        showOverlay(msg.data);
      }
    });
  } catch {
    // Extension context invalidated; listener won't bind. Tab refresh required.
  }

  function showOverlay({ headline, reasoning, items, intent_cluster, confidence }) {
    const existing = document.getElementById('signaliq-overlay');
    if (existing) existing.remove();

    const wrap = document.createElement('div');
    wrap.id = 'signaliq-overlay';
    wrap.innerHTML = `
      <div class="siq-card">
        <button class="siq-close" aria-label="Close">×</button>
        <div class="siq-badge">Signal IQ · ${(confidence * 100).toFixed(0)}% confidence</div>
        <div class="siq-headline">${escapeHtml(headline)}</div>
        <div class="siq-cluster">Intent: ${escapeHtml(intent_cluster)}</div>
        <div class="siq-why"><strong>Why now:</strong> ${escapeHtml(reasoning)}</div>
        <div class="siq-items">
          ${(items || []).map(i => `<div class="siq-item">→ ${escapeHtml(i)}</div>`).join('')}
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    wrap.querySelector('.siq-close').addEventListener('click', () => wrap.remove());
    setTimeout(() => wrap.remove(), 30000);
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }
})();
