(async () => {
  const { anonId, interests = {}, sessions = [] } = await chrome.storage.local.get(['anonId', 'interests', 'sessions']);

  document.getElementById('anonId').textContent = anonId ? anonId.slice(0, 8) + '…' : '(not set)';
  document.getElementById('sessionCount').textContent = sessions.length;

  const entries = Object.entries(interests)
    .filter(([k]) => !k.startsWith('__'))
    .sort((a, b) => b[1] - a[1]);

  document.getElementById('interestCount').textContent = entries.length;

  const list = document.getElementById('interests');
  if (entries.length === 0) {
    list.innerHTML = '<div class="empty">No interests yet.<br>Browse a site to start building your profile.</div>';
  } else {
    list.innerHTML = entries.slice(0, 8).map(([name, count]) => `
      <div class="interest">
        <div class="name">${escapeHtml(name)}</div>
        <div class="count">${count}</div>
      </div>
    `).join('');
  }

  const lastWrap = document.getElementById('lastSession');
  const last = [...sessions].reverse().find(s => s.recommendation?.should_surface);
  if (last) {
    const when = new Date(last.created_at);
    const ago = timeAgo(when);
    const items = last.recommendation.items || [];
    const site = last.site || '';
    const itemsHtml = items.map(raw => {
      const { label, url } = resolveLink(raw, site);
      return `<a class="sug" href="${escapeHtml(url)}" target="_blank" rel="noopener">→ ${escapeHtml(label)}</a>`;
    }).join('');
    lastWrap.innerHTML = `
      <div class="last-session">
        <div class="site">${escapeHtml(site || 'unknown')}</div>
        <div class="meta">${escapeHtml(last.trigger || '')} · ${ago}</div>
        <div class="head">${escapeHtml(last.recommendation.headline || '')}</div>
        ${itemsHtml ? `<div class="suggestions">${itemsHtml}</div>` : ''}
      </div>
    `;
  } else {
    lastWrap.innerHTML = '<div class="empty">No recommendations surfaced yet.</div>';
  }

  document.getElementById('reset').addEventListener('click', async () => {
    if (!confirm('Clear all local data (identity, interests, sessions)?')) return;
    await chrome.storage.local.clear();
    location.reload();
  });

  function resolveLink(item, site) {
    // Item may be a string or {title,url}
    if (item && typeof item === 'object') {
      const label = item.title || item.name || item.label || JSON.stringify(item);
      const url = item.url || buildSearchUrl(label, site);
      return { label, url };
    }
    const str = String(item || '');
    const urlMatch = str.match(/https?:\/\/\S+/);
    if (urlMatch) return { label: str, url: urlMatch[0] };
    return { label: str, url: buildSearchUrl(str, site) };
  }

  function buildSearchUrl(query, site) {
    const q = encodeURIComponent(query);
    if (site && /amazon\./i.test(site)) return `https://www.amazon.com/s?k=${q}`;
    if (site) return `https://www.google.com/search?q=${encodeURIComponent(query + ' site:' + site)}`;
    return `https://www.google.com/search?q=${q}`;
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function timeAgo(d) {
    const s = Math.floor((Date.now() - d.getTime()) / 1000);
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.floor(s/60)}m ago`;
    if (s < 86400) return `${Math.floor(s/3600)}h ago`;
    return `${Math.floor(s/86400)}d ago`;
  }
})();
