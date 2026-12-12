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
    gridEl.innerHTML = `<div class="empty-state">No ${escapeHtml(activeKind)} projects yet — open a PR with <code>projects/&lt;slug&gt;/hakki.json</code>!</div>`;
    return;
  }

  for (const p of list) {
    const card = document.createElement('article');
    card.className = 'card';

    const tagsHtml = (p.tags || [])
      .map((t) => `<span class="tag">#${escapeHtml(t)}</span>`)
      .join('');

    const launchBtn = p.liveUrl
      ? `<a class="btn btn-teal" href="${escapeHtml(p.liveUrl)}">LAUNCH →</a>`
      : '';

    const sourceBtn = `<a class="btn" href="${escapeHtml(p.repoUrl)}" target="_blank" rel="noreferrer">SOURCE ↗</a>`;

    card.innerHTML = `
      <div class="card-top">
        <span class="card-slug">projects/${escapeHtml(p.slug)}</span>
        <span class="kind-badge kind-${escapeHtml(p.kind)}">${escapeHtml(p.kind)}</span>
      </div>
      <h2 class="card-title">${escapeHtml(p.title)}</h2>
      <p class="card-desc">${escapeHtml(p.tagline)}</p>
      <div class="tags">${tagsHtml}</div>
      <div class="card-actions">
        ${launchBtn}
        ${sourceBtn}
      </div>
    `;
    gridEl.appendChild(card);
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
    const webCount = allProjects.filter((p) => p.liveUrl).length;
    countEl.textContent = `${allProjects.length} project${allProjects.length === 1 ? '' : 's'} · ${webCount} live`;
    render();
  } catch (err) {
    countEl.textContent = 'Manifest unavailable';
    gridEl.innerHTML = `<div class="empty-state">Run <code>node scripts/build-pages.mjs</code> to generate <code>dist/projects.json</code> (${escapeHtml(err.message)}).</div>`;
  }
}

boot();
