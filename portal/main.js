const gridEl = document.getElementById('project-grid');
const countEl = document.getElementById('project-count');
const filterBtns = document.querySelectorAll('.filter');

let allProjects = [];
let activeKind = 'all';

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function render() {
  const list =
    activeKind === 'all' ? allProjects : allProjects.filter((p) => p.kind === activeKind);

  gridEl.innerHTML = '';

  if (list.length === 0) {
    gridEl.innerHTML = `<div class="empty-state">nothing under ${escapeHtml(activeKind)} yet — add <code>projects/&lt;slug&gt;/hakki.json</code></div>`;
    return;
  }

  for (const p of list) {
    const row = document.createElement('article');
    row.className = 'row';

    const tagsHtml = (p.tags || [])
      .map((t) => `<span>#${escapeHtml(t)}</span>`)
      .join('');

    const titleHref = p.liveUrl || p.repoUrl;
    const titleAttrs = p.liveUrl ? '' : ' target="_blank" rel="noreferrer"';
    const openLink = p.liveUrl
      ? `<a class="open-link" href="${escapeHtml(p.liveUrl)}">open →</a>`
      : '';

    row.innerHTML = `
      <div class="row-main">
        <div class="row-head">
          ${p.liveUrl ? '<span class="live-dot" title="live"></span>' : ''}
          <a class="row-title" href="${escapeHtml(titleHref)}"${titleAttrs}>${escapeHtml(p.title.toLowerCase())}</a>
          <span class="row-kind">projects/${escapeHtml(p.slug)} · ${escapeHtml(p.kind)}</span>
        </div>
        <p class="row-desc">${escapeHtml(p.tagline)}</p>
        <div class="row-tags">${tagsHtml}</div>
      </div>
      <div class="row-actions">
        ${openLink}
        <a class="txt-link" href="${escapeHtml(p.repoUrl)}" target="_blank" rel="noreferrer">src ↗</a>
      </div>
    `;
    gridEl.appendChild(row);
  }
}

filterBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    activeKind = btn.dataset.kind || 'all';
    filterBtns.forEach((b) => b.classList.toggle('active', b === btn));
    render();
  });
});

async function boot() {
  try {
    const res = await fetch('./projects.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    allProjects = Array.isArray(data.projects) ? data.projects : [];
    countEl.textContent = `${allProjects.length} project${allProjects.length === 1 ? '' : 's'}`;
    render();
  } catch (err) {
    countEl.textContent = 'offline';
    gridEl.innerHTML = `<div class="empty-state">run <code>node scripts/build-pages.mjs</code> (${escapeHtml(err.message)})</div>`;
  }
}

boot();
