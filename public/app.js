/* ── State ──────────────────────────────────────────────────────────────── */
let clients           = [];
let currentPost       = null;
let wpDataCache       = {};
let selectedCats      = [];
let selectedTags      = [];
let calendarFilter    = '';
let currentClientViewId = null;

/* ── Init ───────────────────────────────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', async () => {
  setupNav();
  await Promise.all([checkApiStatus(), loadDashboard(), loadClients()]);
  populateClientSelects();
  setupClientChangeListener();
});

/* ── Navigation ─────────────────────────────────────────────────────────── */
function setupNav() {
  document.querySelectorAll('.nav-item').forEach(el =>
    el.addEventListener('click', e => { e.preventDefault(); navigate(el.dataset.section); }));
}

function navigate(section) {
  document.querySelectorAll('.section').forEach(s => s.classList.add('hidden'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.getElementById(`section-${section}`)?.classList.remove('hidden');
  // client-view keeps the Clients nav item highlighted
  const navSection = section === 'client-view' ? 'clients' : section;
  document.querySelector(`[data-section="${navSection}"]`)?.classList.add('active');
  if (section === 'dashboard')    loadDashboard();
  if (section === 'clients')      renderClients();
  if (section === 'generate')     populateClientSelects();
  if (section === 'calendar')     { populateCalendarClientSelect(); loadCalendar(); loadAutopilotCards(); }
  if (section === 'history')      loadHistory();
  if (section === 'settings')     loadSettings();
  if (section === 'client-view')  loadClientView();
}

function openClientView(clientId) {
  currentClientViewId = clientId;
  navigate('client-view');
}

/* ── Client View ─────────────────────────────────────────────────────────── */
function loadClientView() {
  const client = clients.find(c => c.id === currentClientViewId);
  if (!client) { navigate('clients'); return; }

  document.getElementById('cv-client-name').textContent = client.name;
  document.getElementById('cv-client-url').textContent  = client.siteUrl;
  document.getElementById('cv-header-actions').innerHTML = `
    <button class="btn btn-sm btn-outline" onclick="openClientModal('${client.id}')">Edit</button>
    <button class="btn btn-sm btn-outline dna-btn" onclick="openBrandDnaModal('${client.id}')">🧬 Brand DNA</button>
    <button class="btn btn-sm btn-primary" onclick="navigate('generate')">+ Generate Post</button>`;

  document.querySelectorAll('.cv-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === 'overview'));
  renderCvOverview(client);
}

function switchClientTab(tab) {
  document.querySelectorAll('.cv-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  const client = clients.find(c => c.id === currentClientViewId);
  const el = document.getElementById('cv-tab-content');
  switch (tab) {
    case 'overview':  renderCvOverview(client); break;
    case 'brand-dna': renderCvBrandDna(client); break;
    case 'sitemap':   renderCvSitemap(client, el); break;
    case 'priority':  renderCvPriorityPages(client); break;
    case 'gsc':       renderCvGsc(client, el); break;
    case 'queue':     renderCvQueue(client, el); break;
  }
}

function renderCvOverview(client) {
  const ap = client.autopilot || {};
  const hasDna = client.brandDna && Object.values(client.brandDna).some(v => v);
  const sitemapCount  = client.sitemapPages?.length || 0;
  const priorityCount = client.priorityPages?.length || 0;

  const badges = [
    hasDna         && `<span class="badge badge-green">🧬 Brand DNA</span>`,
    ap.enabled     && `<span class="badge badge-purple">🤖 Autopilot</span>`,
    client.gscProperty && `<span class="badge gsc-badge">📊 GSC</span>`,
    sitemapCount   && `<span class="badge sitemap-badge">🗺 ${sitemapCount} pages${priorityCount ? ` · ⭐ ${priorityCount}` : ''}</span>`,
  ].filter(Boolean).join('');

  const info = [
    { label: 'Site URL',        value: `<a href="${escHtml(client.siteUrl)}" target="_blank" rel="noopener">${escHtml(client.siteUrl)} ↗</a>` },
    { label: 'WordPress User',  value: escHtml(client.username || '—') },
    { label: 'Niche / Industry',value: escHtml(client.niche || '—') },
    { label: 'Target Audience', value: escHtml(client.targetAudience || '—') },
    { label: 'GSC Property',    value: client.gscProperty ? escHtml(client.gscProperty) : '<span style="color:var(--text-muted)">Not connected</span>' },
    { label: 'Sitemap',         value: sitemapCount ? `${sitemapCount} pages indexed${client.sitemapFetchedAt ? ` · synced ${formatDate(client.sitemapFetchedAt)}` : ''}` : '<span style="color:var(--text-muted)">Not synced</span>' },
    { label: 'Priority Pages',  value: priorityCount ? `${priorityCount} pages selected` : '<span style="color:var(--text-muted)">None selected</span>' },
    { label: 'Autopilot',       value: ap.enabled ? `<span style="color:var(--purple)">${ap.frequency || 'Enabled'} · Next: ${ap.nextRun ? formatDateTime(ap.nextRun) : '—'}</span>` : '<span style="color:var(--text-muted)">Off</span>' },
  ];

  document.getElementById('cv-tab-content').innerHTML = `
    ${badges ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:20px">${badges}</div>` : ''}
    <div class="cv-info-grid">
      ${info.map(i => `<div class="cv-info-card"><div class="cv-info-label">${i.label}</div><div class="cv-info-value">${i.value}</div></div>`).join('')}
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:20px">
      <button class="btn btn-outline" onclick="testClient('${client.id}')">🔌 Test Connection</button>
      <button class="btn btn-outline sitemap-btn" onclick="refreshSitemap('${client.id}', this)">🗺 Refresh Sitemap</button>
      ${client.gscProperty ? `<button class="btn btn-outline" onclick="switchClientTab('gsc')">📊 GSC Insights</button>` : ''}
      <button class="btn btn-outline" onclick="openAutopilotModal('${client.id}')">🤖 Autopilot</button>
      <button class="btn btn-primary" onclick="openCalendarGenerateModal()">📅 Plan Calendar</button>
    </div>`;
}

function renderCvBrandDna(client) {
  const dna = client.brandDna || {};
  const fields = [
    { label: 'Company Description',    value: dna.companyDescription },
    { label: 'Brand Voice & Tone',     value: dna.brandVoice },
    { label: 'Products & Services',    value: dna.productsServices },
    { label: 'Unique Selling Props',   value: dna.usps },
    { label: 'Target Personas',        value: dna.targetPersonas },
    { label: 'Content Pillars',        value: dna.contentPillars },
    { label: 'Competitors',            value: dna.competitors },
    { label: 'Must Mention',           value: dna.mustMention },
    { label: 'Geographic Focus',       value: dna.geographicFocus },
    { label: 'Topics to Avoid',        value: dna.avoidTopics },
  ].filter(f => f.value);

  document.getElementById('cv-tab-content').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
      <p style="color:var(--text-muted);font-size:13px">Context injected into every AI post for this client.</p>
      <button class="btn btn-primary" onclick="openBrandDnaModal('${client.id}')">Edit Brand DNA</button>
    </div>
    ${!fields.length
      ? `<div class="empty-state"><p>No Brand DNA set yet.</p><p class="hint">Click <strong>Edit Brand DNA</strong> to add context that shapes all AI content.</p></div>`
      : `<div class="dna-grid">
          ${fields.map(f => `
            <div class="form-group" style="background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius);padding:14px 16px">
              <label>${f.label}</label>
              <div style="color:var(--text-secondary);font-size:13px;margin-top:4px;white-space:pre-wrap">${escHtml(f.value)}</div>
            </div>`).join('')}
        </div>`}`;
}

async function renderCvSitemap(client, el) {
  el.innerHTML = `<div class="empty-state"><div class="spinner" style="border-color:rgba(10,145,255,.2);border-top-color:#0A91FF"></div><p>Loading sitemap...</p></div>`;
  try {
    const res  = await fetch(`/api/clients/${client.id}/sitemap`);
    const data = await res.json();
    const pages = data.pages || [];
    const priorityUrls = new Set((data.priorityPages || []).map(p => p.url));

    if (!pages.length) {
      el.innerHTML = `<div class="empty-state"><p>No sitemap pages synced yet.</p><p class="hint">Click the button below to index this site's pages.</p>
        <button class="btn btn-primary" style="margin-top:12px" onclick="refreshSitemap('${client.id}', this)">🗺 Sync Sitemap Now</button></div>`;
      return;
    }

    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px">
        <div style="font-size:13px;color:var(--text-muted)">${pages.length} pages indexed${data.fetchedAt ? ` · synced ${formatDate(data.fetchedAt)}` : ''}</div>
        <div style="display:flex;gap:8px">
          <input type="text" id="cv-sitemap-search" placeholder="Filter pages..." style="width:220px" oninput="cvFilterSitemap(this.value)" />
          <button class="btn btn-sm btn-outline priority-btn" onclick="openPriorityPagesModal('${client.id}')">⭐ Manage Priority</button>
          <button class="btn btn-sm btn-outline sitemap-btn" onclick="refreshSitemap('${client.id}', this)">↻ Refresh</button>
        </div>
      </div>
      <div class="card" style="overflow:hidden">
        <div class="cv-sitemap-list" id="cv-sitemap-list">
          ${pages.map(p => `
            <div class="cv-sitemap-item" data-search="${escHtml(((p.title || '') + ' ' + (p.url || '')).toLowerCase())}">
              ${priorityUrls.has(p.url) ? `<span title="Priority page" style="color:#d97706;font-size:13px;flex-shrink:0">⭐</span>` : `<span style="width:13px;flex-shrink:0"></span>`}
              <div style="flex:1;min-width:0">
                <span class="cv-sitemap-title">${escHtml(p.title || p.url)}</span>
                <span class="cv-sitemap-url">${escHtml(p.url)}</span>
              </div>
              <a href="${escHtml(p.url)}" target="_blank" rel="noopener" class="btn btn-sm btn-ghost" style="font-size:11px;padding:3px 8px;flex-shrink:0">↗</a>
            </div>`).join('')}
        </div>
      </div>`;
  } catch (err) {
    el.innerHTML = `<div class="empty-state"><p style="color:var(--red)">Error loading sitemap: ${escHtml(err.message)}</p></div>`;
  }
}

function cvFilterSitemap(query) {
  const q = query.toLowerCase();
  document.querySelectorAll('#cv-sitemap-list .cv-sitemap-item').forEach(item => {
    item.style.display = !q || item.dataset.search.includes(q) ? '' : 'none';
  });
}

function renderCvPriorityPages(client) {
  const pages = client.priorityPages || [];
  const hasSitemap = (client.sitemapPages?.length || 0) > 0;

  document.getElementById('cv-tab-content').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
      <p style="color:var(--text-muted);font-size:13px">${pages.length} priority pages — the AI links to these in every generated post.</p>
      ${hasSitemap
        ? `<button class="btn btn-primary priority-btn" onclick="openPriorityPagesModal('${client.id}')">⭐ Manage Priority Pages</button>`
        : `<button class="btn btn-outline sitemap-btn" onclick="refreshSitemap('${client.id}', this)">🗺 Sync Sitemap First</button>`}
    </div>
    ${!pages.length
      ? `<div class="empty-state"><p>No priority pages selected.</p><p class="hint">${hasSitemap ? 'Click <strong>Manage Priority Pages</strong> to select pages.' : 'Sync the sitemap first, then select priority pages.'}</p></div>`
      : `<div class="card" style="overflow:hidden">
          <div class="cv-sitemap-list">
            ${pages.map(p => `
              <div class="cv-sitemap-item">
                <span style="color:#d97706;font-size:13px;flex-shrink:0">⭐</span>
                <div style="flex:1;min-width:0">
                  <span class="cv-sitemap-title">${escHtml(p.title || p.url)}</span>
                  <span class="cv-sitemap-url">${escHtml(p.url)}</span>
                </div>
                <a href="${escHtml(p.url)}" target="_blank" rel="noopener" class="btn btn-sm btn-ghost" style="font-size:11px;padding:3px 8px;flex-shrink:0">↗</a>
              </div>`).join('')}
          </div>
        </div>`}`;
}

async function renderCvGsc(client, el) {
  if (!client.gscProperty) {
    el.innerHTML = `<div class="empty-state"><p>No GSC property configured.</p><p class="hint">Add the Search Console property URL via <button class="btn-link-small" onclick="openClientModal('${client.id}')">Edit Client</button>, then paste your service account key in Settings.</p></div>`;
    return;
  }
  el.innerHTML = `<div class="empty-state"><div class="spinner" style="border-color:rgba(10,145,255,.2);border-top-color:#0A91FF"></div><p>Loading Search Console data...</p></div>`;
  try {
    const res  = await fetch(`/api/clients/${client.id}/gsc`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    el.innerHTML = renderGscInsights(data, client);
  } catch (err) {
    el.innerHTML = `<div class="empty-state"><p style="color:var(--red)">Error: ${escHtml(err.message)}</p><p class="hint">Make sure the service account JSON is saved in Settings and the service account email has been granted read access to this property in Google Search Console.</p></div>`;
  }
}

async function renderCvQueue(client, el) {
  el.innerHTML = `<div class="empty-state"><div class="spinner" style="border-color:rgba(10,145,255,.2);border-top-color:#0A91FF"></div><p>Loading...</p></div>`;
  try {
    const [calItems, posts] = await Promise.all([
      fetch(`/api/calendar?clientId=${client.id}`).then(r => r.json()),
      fetch(`/api/posts?clientId=${client.id}`).then(r => r.json()),
    ]);

    const activeItems = calItems.filter(i => ['pending','approved','generating','generated'].includes(i.status));

    el.innerHTML = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
            <h3 style="font-size:14px;font-weight:600">Content Queue (${activeItems.length})</h3>
            <button class="btn btn-sm btn-primary" onclick="openCalendarGenerateModal()">+ Plan More</button>
          </div>
          ${!activeItems.length
            ? `<div class="empty-state" style="padding:24px"><p>No items in queue.</p></div>`
            : `<div class="card" style="overflow:hidden">
                ${activeItems.map(item => `
                  <div class="cv-queue-item">
                    <div style="flex:1;min-width:0">
                      <div class="cv-queue-title">${escHtml(item.title)}</div>
                      <div class="cv-queue-meta">
                        ${calStatusBadge(item.status)}
                        ${item.keywords ? `<span>${escHtml(item.keywords.split(',')[0].trim())}</span>` : ''}
                        ${item.suggestedDate ? `<span>${formatDate(item.suggestedDate)}</span>` : ''}
                      </div>
                      ${item.supportingPage ? `<div style="font-size:11px;color:var(--accent);margin-top:3px">🔗 ${escHtml(item.supportingPageTitle || item.supportingPage)}</div>` : ''}
                    </div>
                    <div style="display:flex;flex-direction:column;gap:4px;flex-shrink:0">
                      ${item.status === 'pending'   ? `<button class="btn btn-sm btn-primary" onclick="approveCalendarItem('${item.id}');renderCvQueue(clients.find(c=>c.id==='${client.id}'),document.getElementById('cv-tab-content'))">Approve</button>` : ''}
                      ${item.status === 'approved'  ? `<button class="btn btn-sm btn-primary" onclick="generateFromCalendar('${item.id}')">Generate</button>` : ''}
                      ${item.status === 'generated' ? `<button class="btn btn-sm btn-outline" onclick="viewCalendarItem('${item.id}')">View</button>` : ''}
                    </div>
                  </div>`).join('')}
              </div>`}
        </div>
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
            <h3 style="font-size:14px;font-weight:600">Recent Posts (${posts.length})</h3>
            <button class="btn btn-sm btn-outline" onclick="navigate('history')">View All</button>
          </div>
          ${!posts.length
            ? `<div class="empty-state" style="padding:24px"><p>No posts yet.</p></div>`
            : `<div class="card" style="overflow:hidden">
                ${posts.slice(0, 10).map(p => `
                  <div class="cv-queue-item">
                    <div style="flex:1;min-width:0">
                      <div class="cv-queue-title">${escHtml(p.title)}</div>
                      <div class="cv-queue-meta">${statusBadge(p.status)} <span>${p.wordCount || '?'} words</span> <span>${formatDate(p.createdAt)}</span></div>
                    </div>
                    <div style="display:flex;gap:4px;flex-shrink:0">
                      <button class="btn btn-sm btn-ghost" onclick="viewPost('${p.id}')">View</button>
                      ${p.status !== 'publish' && p.status !== 'scheduled' ? `<button class="btn btn-sm btn-outline" onclick="quickPublish('${p.id}','${p.clientId}')">Publish</button>` : ''}
                    </div>
                  </div>`).join('')}
              </div>`}
        </div>
      </div>`;
  } catch (err) {
    el.innerHTML = `<div class="empty-state"><p style="color:var(--red)">Error loading queue: ${escHtml(err.message)}</p></div>`;
  }
}

/* ── API Status ─────────────────────────────────────────────────────────── */
async function checkApiStatus() {
  const el = document.getElementById('api-status');
  try {
    const d = await fetch('/api/settings').then(r => r.json());
    el.className = d.hasApiKey ? 'api-status ok' : 'api-status error';
    el.querySelector('.status-text').textContent = d.hasApiKey ? 'API Connected' : 'No API Key';
  } catch { el.className = 'api-status error'; el.querySelector('.status-text').textContent = 'Server Error'; }
}

/* ── Dashboard ──────────────────────────────────────────────────────────── */
async function loadDashboard() {
  try {
    const s = await fetch('/api/stats').then(r => r.json());
    document.getElementById('stat-clients').textContent   = s.totalClients;
    document.getElementById('stat-month').textContent     = s.postsThisMonth;
    document.getElementById('stat-published').textContent = s.published;
    document.getElementById('stat-scheduled').textContent = s.scheduled;
    document.getElementById('stat-calendar').textContent  = s.calendarPending;

    const listEl = document.getElementById('recent-posts-list');
    if (!s.recentPosts?.length) {
      listEl.innerHTML = '<div class="empty-state"><p>No posts yet. <a href="#" onclick="navigate(\'generate\')">Generate your first post</a></p></div>';
      return;
    }
    listEl.innerHTML = s.recentPosts.map(p => `
      <div class="recent-post-item">
        <div class="recent-post-info">
          <div class="recent-post-title">${escHtml(p.title)}</div>
          <div class="recent-post-meta">${escHtml(p.clientName || '')} · ${formatDate(p.createdAt)} ${p.autopilot ? '<span class="badge badge-purple" style="font-size:10px">Auto</span>' : ''}</div>
        </div>
        <div class="recent-post-actions">${statusBadge(p.status)} <button class="btn btn-sm btn-ghost" onclick="viewPost('${p.id}')">View</button></div>
      </div>`).join('');
  } catch (err) { console.error('Dashboard error:', err); }
}

/* ── Clients ────────────────────────────────────────────────────────────── */
async function loadClients() {
  try {
    clients = await fetch('/api/clients').then(r => r.json());
    renderClients();
    populateClientSelects();
  } catch (err) { console.error('Load clients error:', err); }
}

function renderClients() {
  const grid = document.getElementById('clients-grid');
  if (!grid) return;
  if (!clients.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">
      <svg viewBox="0 0 48 48" fill="none" width="48" height="48"><circle cx="24" cy="24" r="20" stroke="#334155" stroke-width="2"/><path d="M16 24a8 8 0 1116 0" stroke="#334155" stroke-width="2" stroke-linecap="round"/></svg>
      <p>No clients yet. Click <strong>Add Client</strong> to get started.</p></div>`;
    return;
  }
  grid.innerHTML = clients.map(c => {
    const ap = c.autopilot || {};
    const hasDna = c.brandDna && Object.values(c.brandDna).some(v => v);
    const hasGsc = !!c.gscProperty;
    const sitemapCount = c.sitemapPages?.length || 0;
    const priorityCount = c.priorityPages?.length || 0;
    return `
    <div class="client-card">
      <div class="client-card-header">
        <div>
          <div class="client-name">${escHtml(c.name)}</div>
          <div class="client-url">${escHtml(c.siteUrl)}</div>
        </div>
        <div style="display:flex;gap:4px;flex-direction:column;align-items:flex-end">
          ${hasDna ? `<span class="badge badge-green" style="font-size:10px">DNA ✓</span>` : ''}
          ${ap.enabled ? `<span class="badge badge-purple" style="font-size:10px">🤖 Auto</span>` : ''}
          ${hasGsc ? `<span class="badge gsc-badge" style="font-size:10px">📊 GSC</span>` : ''}
          ${sitemapCount ? `<span class="badge sitemap-badge" style="font-size:10px">🗺 ${sitemapCount} pages${priorityCount ? ` · ⭐ ${priorityCount}` : ''}</span>` : ''}
        </div>
      </div>
      ${c.niche ? `<div class="client-meta"><span class="client-meta-item">${escHtml(c.niche)}</span></div>` : ''}
      ${ap.enabled ? `<div class="autopilot-mini">⏰ Next: ${ap.nextRun ? formatDateTime(ap.nextRun) : 'Not set'} · ${ap.postsGenerated || 0} posts generated</div>` : ''}
      <div class="client-actions" style="flex-wrap:wrap">
        <button class="btn btn-sm btn-primary" onclick="openClientView('${c.id}')">View →</button>
        <button class="btn btn-sm btn-outline" onclick="testClient('${c.id}')">Test</button>
        <button class="btn btn-sm btn-outline dna-btn" onclick="openBrandDnaModal('${c.id}')">🧬 DNA</button>
        ${hasGsc ? `<button class="btn btn-sm btn-outline gsc-insights-btn" onclick="openGscInsights('${c.id}')">📊 GSC</button>` : ''}
        <button class="btn btn-sm btn-outline sitemap-btn" onclick="refreshSitemap('${c.id}', this)">🗺</button>
        ${sitemapCount ? `<button class="btn btn-sm btn-outline priority-btn" onclick="openPriorityPagesModal('${c.id}')">⭐</button>` : ''}
        <button class="btn btn-sm btn-outline" onclick="openClientModal('${c.id}')">Edit</button>
        <button class="btn btn-sm btn-danger" onclick="deleteClient('${c.id}')">✕</button>
      </div>
    </div>`;
  }).join('');
}

function populateClientSelects() {
  ['gen-client','history-filter-client','calendar-filter-client'].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const cur = sel.value;
    const isFilter = id !== 'gen-client';
    sel.innerHTML = isFilter ? '<option value="">All Clients</option>' : '<option value="">Select a client...</option>';
    clients.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.id; opt.textContent = c.name;
      if (opt.value === cur) opt.selected = true;
      sel.appendChild(opt);
    });
  });
}

function populateCalendarClientSelect() {
  populateClientSelects();
}

function setupClientChangeListener() {
  document.getElementById('gen-client')?.addEventListener('change', function() {
    if (this.value) loadWpData(this.value);
    else document.getElementById('wp-settings-section').style.display = 'none';
  });
}

function openClientModal(clientId) {
  const ex = clientId ? clients.find(c => c.id === clientId) : null;
  showModal(ex ? 'Edit Client' : 'Add WordPress Client', `
    <div class="form-group"><label>Client / Site Name <span class="required">*</span></label>
      <input type="text" id="modal-name" value="${escHtml(ex?.name||'')}" placeholder="Acme Corp Blog" /></div>
    <div class="form-group"><label>WordPress Site URL <span class="required">*</span></label>
      <input type="url" id="modal-url" value="${escHtml(ex?.siteUrl||'')}" placeholder="https://yourdomain.com" /></div>
    <div class="form-group"><label>WordPress Username <span class="required">*</span></label>
      <input type="text" id="modal-username" value="${escHtml(ex?.username||'')}" placeholder="admin" /></div>
    <div class="form-group"><label>Application Password <span class="required">*</span></label>
      <input type="password" id="modal-password" value="${escHtml(ex?.appPassword||'')}" placeholder="xxxx xxxx xxxx xxxx xxxx xxxx" autocomplete="off" />
      <small>WordPress Admin → Users → Profile → Application Passwords</small></div>
    <div class="form-group"><label>Site Niche / Industry</label>
      <input type="text" id="modal-niche" value="${escHtml(ex?.niche||'')}" placeholder="e.g. B2B SaaS, E-commerce" /></div>
    <div class="form-group"><label>Target Audience</label>
      <input type="text" id="modal-audience" value="${escHtml(ex?.targetAudience||'')}" placeholder="e.g. Small business owners" /></div>
    <div class="form-group"><label>GSC Property URL <small style="font-weight:400;color:var(--text-muted)">(optional — for Search Console insights)</small></label>
      <input type="text" id="modal-gsc" value="${escHtml(ex?.gscProperty||'')}" placeholder="https://www.yourdomain.com/ or sc-domain:yourdomain.com" /></div>
    <div class="modal-footer">
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="saveClient(${clientId ? `'${clientId}'` : 'null'})">${ex ? 'Save Changes' : 'Add Client'}</button>
    </div>`);
}

async function saveClient(clientId) {
  const payload = {
    name: document.getElementById('modal-name').value.trim(),
    siteUrl: document.getElementById('modal-url').value.trim(),
    username: document.getElementById('modal-username').value.trim(),
    appPassword: document.getElementById('modal-password').value.trim(),
    niche: document.getElementById('modal-niche').value.trim(),
    targetAudience: document.getElementById('modal-audience').value.trim(),
    gscProperty: (document.getElementById('modal-gsc')?.value || '').trim()
  };
  if (!payload.name || !payload.siteUrl || !payload.username || !payload.appPassword)
    return showToast('Please fill in all required fields.', 'error');
  try {
    const res = await fetch(clientId ? `/api/clients/${clientId}` : '/api/clients', {
      method: clientId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error((await res.json()).error);
    closeModal(); await loadClients();
    showToast(clientId ? 'Client updated.' : 'Client added.', 'success');
  } catch (err) { showToast(`Error: ${err.message}`, 'error'); }
}

async function deleteClient(id) {
  if (!confirm('Delete this client?')) return;
  await fetch(`/api/clients/${id}`, { method: 'DELETE' });
  await loadClients(); showToast('Client deleted.', 'success');
}

async function testClient(id) {
  showToast('Testing connection...', 'info');
  const res  = await fetch(`/api/clients/${id}/test`, { method: 'POST' });
  const data = await res.json();
  data.success ? showToast(`Connected as: ${data.user}`, 'success') : showToast(`Failed: ${data.error}`, 'error');
}

/* ── Brand DNA Modal ────────────────────────────────────────────────────── */
function openBrandDnaModal(clientId) {
  const client = clients.find(c => c.id === clientId);
  const dna    = client?.brandDna || {};

  showModal(`🧬 Brand DNA — ${client?.name || ''}`, `
    <p style="color:var(--text-muted);font-size:13px;margin-bottom:16px">
      This information is baked into every AI-generated post for this client. The more detail you provide, the more on-brand and targeted the content will be.
    </p>
    <div class="dna-grid">
      <div class="form-group">
        <label>Company Description</label>
        <textarea id="dna-company" rows="3" placeholder="What does the company do? Mission, vision, history, what makes them different...">${escHtml(dna.companyDescription||'')}</textarea>
      </div>
      <div class="form-group">
        <label>Brand Voice &amp; Tone</label>
        <textarea id="dna-voice" rows="2" placeholder="How should the brand sound? e.g. Expert but approachable, no jargon, uses 'we', storytelling style...">${escHtml(dna.brandVoice||'')}</textarea>
      </div>
      <div class="form-group">
        <label>Products &amp; Services</label>
        <textarea id="dna-products" rows="2" placeholder="Key products or services to reference in blog content...">${escHtml(dna.productsServices||'')}</textarea>
      </div>
      <div class="form-group">
        <label>Unique Selling Propositions (USPs)</label>
        <textarea id="dna-usps" rows="2" placeholder="What sets them apart from competitors? Key value props...">${escHtml(dna.usps||'')}</textarea>
      </div>
      <div class="form-group">
        <label>Target Personas</label>
        <textarea id="dna-personas" rows="2" placeholder="Who reads this blog? e.g. Marketing managers at mid-size B2B companies, aged 30-45, pain points: lead gen, budget...">${escHtml(dna.targetPersonas||'')}</textarea>
      </div>
      <div class="form-group">
        <label>Content Pillars / Topic Areas</label>
        <textarea id="dna-pillars" rows="2" placeholder="Main topic clusters to build topical authority. e.g. Email marketing, Marketing automation, Lead generation, ROI measurement...">${escHtml(dna.contentPillars||'')}</textarea>
      </div>
      <div class="form-group">
        <label>Competitors (to differentiate from)</label>
        <input type="text" id="dna-competitors" value="${escHtml(dna.competitors||'')}" placeholder="e.g. Mailchimp, HubSpot, Klaviyo" />
      </div>
      <div class="form-group">
        <label>Always Mention / Must-Include</label>
        <input type="text" id="dna-mustmention" value="${escHtml(dna.mustMention||'')}" placeholder="e.g. GDPR compliance, UK-based team, 5-star rated" />
      </div>
      <div class="form-group">
        <label>Geographic Focus (for local SEO)</label>
        <input type="text" id="dna-geo" value="${escHtml(dna.geographicFocus||'')}" placeholder="e.g. London, UK, US and Canada, Nationwide" />
      </div>
      <div class="form-group">
        <label>Topics / Terms to Avoid</label>
        <input type="text" id="dna-avoid" value="${escHtml(dna.avoidTopics||'')}" placeholder="e.g. Competitor names, controversial topics, outdated product names" />
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="saveBrandDna('${clientId}')">Save Brand DNA</button>
    </div>`, 'large');
}

async function saveBrandDna(clientId) {
  const dna = {
    companyDescription: document.getElementById('dna-company').value.trim(),
    brandVoice:         document.getElementById('dna-voice').value.trim(),
    productsServices:   document.getElementById('dna-products').value.trim(),
    usps:               document.getElementById('dna-usps').value.trim(),
    targetPersonas:     document.getElementById('dna-personas').value.trim(),
    contentPillars:     document.getElementById('dna-pillars').value.trim(),
    competitors:        document.getElementById('dna-competitors').value.trim(),
    mustMention:        document.getElementById('dna-mustmention').value.trim(),
    geographicFocus:    document.getElementById('dna-geo').value.trim(),
    avoidTopics:        document.getElementById('dna-avoid').value.trim()
  };
  try {
    const res = await fetch(`/api/clients/${clientId}/brand-dna`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dna)
    });
    if (!res.ok) throw new Error((await res.json()).error);
    closeModal(); await loadClients();
    showToast('Brand DNA saved! All future posts will use this context.', 'success');
  } catch (err) { showToast(`Error: ${err.message}`, 'error'); }
}

/* ── Autopilot Modal ────────────────────────────────────────────────────── */
function openAutopilotModal(clientId) {
  const clientIdToUse = clientId || document.getElementById('calendar-filter-client')?.value || '';
  if (!clients.length) return showToast('Add a client first.', 'error');
  const client = clientIdToUse ? clients.find(c => c.id === clientIdToUse) : clients[0];
  const ap = client?.autopilot || {};

  showModal('🤖 Autopilot Settings', `
    <p style="color:var(--text-muted);font-size:13px;margin-bottom:16px">
      Autopilot automatically generates (and optionally publishes) blog posts on a set schedule using approved calendar items or AI-suggested topics.
    </p>
    <div class="form-group">
      <label>Client</label>
      <select id="ap-client">
        ${clients.map(c => `<option value="${c.id}" ${c.id === client?.id ? 'selected' : ''}>${escHtml(c.name)}</option>`).join('')}
      </select>
    </div>
    <div class="form-group">
      <label>Autopilot Status</label>
      <div class="toggle-row">
        <label class="toggle-switch">
          <input type="checkbox" id="ap-enabled" ${ap.enabled ? 'checked' : ''} onchange="toggleApFrequency()" />
          <span class="toggle-slider"></span>
        </label>
        <span id="ap-status-label" style="color:var(--text-secondary);font-size:13px">${ap.enabled ? 'Enabled' : 'Disabled'}</span>
      </div>
    </div>
    <div id="ap-settings" style="${ap.enabled ? '' : 'opacity:.5;pointer-events:none'}">
      <div class="form-row">
        <div class="form-group">
          <label>Publishing Frequency</label>
          <select id="ap-frequency" onchange="toggleApDayPicker()">
            <option value="daily"    ${ap.frequency==='daily'    ? 'selected':''}>Daily</option>
            <option value="weekly"   ${ap.frequency==='weekly'||!ap.frequency ? 'selected':''}>Weekly</option>
            <option value="biweekly" ${ap.frequency==='biweekly' ? 'selected':''}>Bi-weekly</option>
            <option value="monthly"  ${ap.frequency==='monthly'  ? 'selected':''}>Monthly</option>
          </select>
        </div>
        <div class="form-group" id="ap-day-group" style="${ap.frequency==='daily'||ap.frequency==='monthly' ? 'display:none' : ''}">
          <label>Day of Week</label>
          <select id="ap-day">
            <option value="1" ${ap.dayOfWeek==='1'||!ap.dayOfWeek?'selected':''}>Monday</option>
            <option value="2" ${ap.dayOfWeek==='2'?'selected':''}>Tuesday</option>
            <option value="3" ${ap.dayOfWeek==='3'?'selected':''}>Wednesday</option>
            <option value="4" ${ap.dayOfWeek==='4'?'selected':''}>Thursday</option>
            <option value="5" ${ap.dayOfWeek==='5'?'selected':''}>Friday</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>Publish Time</label>
          <input type="time" id="ap-time" value="${ap.timeOfDay||'09:00'}" />
        </div>
        <div class="form-group">
          <label>Default Tone</label>
          <select id="ap-tone">
            ${['Professional','Conversational','Authoritative','Casual and Friendly','Technical','Inspirational'].map(t => `<option ${ap.defaultTone===t?'selected':''}>${t}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>Default Length</label>
          <select id="ap-length">
            <option value="short"  ${ap.defaultLength==='short' ?'selected':''}>Short (~600 words)</option>
            <option value="medium" ${ap.defaultLength==='medium'||!ap.defaultLength?'selected':''}>Medium (~1200 words)</option>
            <option value="long"   ${ap.defaultLength==='long'  ?'selected':''}>Long (~2000 words)</option>
          </select>
        </div>
        <div class="form-group">
          <label>Auto-Publish to WordPress</label>
          <div class="toggle-row">
            <label class="toggle-switch">
              <input type="checkbox" id="ap-autopublish" ${ap.autoPublish ? 'checked' : ''} />
              <span class="toggle-slider"></span>
            </label>
            <span style="font-size:12px;color:var(--text-muted)">Off = generate draft only</span>
          </div>
        </div>
      </div>
      <div class="info-box">
        <strong>How it works:</strong> Autopilot checks your approved Calendar items first. If one is due, it generates that post. If none are approved, it uses Brand DNA to intelligently pick a topic. Make sure Brand DNA is set up for best results.
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="saveAutopilot()">Save Autopilot Settings</button>
    </div>`);
}

function toggleApFrequency() {
  const enabled = document.getElementById('ap-enabled').checked;
  document.getElementById('ap-settings').style.opacity = enabled ? '1' : '0.5';
  document.getElementById('ap-settings').style.pointerEvents = enabled ? '' : 'none';
  document.getElementById('ap-status-label').textContent = enabled ? 'Enabled' : 'Disabled';
}

function toggleApDayPicker() {
  const freq = document.getElementById('ap-frequency').value;
  const show = freq === 'weekly' || freq === 'biweekly';
  document.getElementById('ap-day-group').style.display = show ? '' : 'none';
}

async function saveAutopilot() {
  const clientId = document.getElementById('ap-client').value;
  const settings = {
    enabled:       document.getElementById('ap-enabled').checked,
    frequency:     document.getElementById('ap-frequency').value,
    dayOfWeek:     document.getElementById('ap-day').value,
    timeOfDay:     document.getElementById('ap-time').value,
    defaultTone:   document.getElementById('ap-tone').value,
    defaultLength: document.getElementById('ap-length').value,
    autoPublish:   document.getElementById('ap-autopublish').checked
  };
  try {
    const res = await fetch(`/api/clients/${clientId}/autopilot`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings)
    });
    if (!res.ok) throw new Error((await res.json()).error);
    closeModal(); await loadClients(); loadAutopilotCards();
    showToast(settings.enabled ? 'Autopilot enabled!' : 'Autopilot disabled.', 'success');
  } catch (err) { showToast(`Error: ${err.message}`, 'error'); }
}

function loadAutopilotCards() {
  const container = document.getElementById('autopilot-status-cards');
  if (!container) return;
  const active = clients.filter(c => c.autopilot?.enabled);
  if (!active.length) { container.innerHTML = ''; return; }
  container.innerHTML = `
    <div class="autopilot-cards-row">
      ${active.map(c => {
        const ap = c.autopilot;
        return `<div class="autopilot-card">
          <div class="autopilot-card-header">
            <span class="autopilot-badge">🤖 Autopilot Active</span>
            <button class="btn btn-sm btn-ghost" onclick="openAutopilotModal('${c.id}')">Edit</button>
          </div>
          <div class="autopilot-card-name">${escHtml(c.name)}</div>
          <div class="autopilot-card-meta">
            <span>${ap.frequency} · ${ap.autoPublish ? 'Auto-publish' : 'Generate only'}</span>
            <span>Next: ${ap.nextRun ? formatDateTime(ap.nextRun) : 'Not set'}</span>
            <span>${ap.postsGenerated || 0} posts generated</span>
          </div>
        </div>`;
      }).join('')}
    </div>`;
}

/* ── WordPress Data (categories, tags, posts) ───────────────────────────── */
async function loadWpData(clientId) {
  if (wpDataCache[clientId]) { renderWpSelectors(clientId); return; }
  const section = document.getElementById('wp-settings-section');
  if (section) { section.innerHTML = '<p style="color:var(--text-muted);font-size:12px;margin-top:12px">Loading WordPress data...</p>'; section.style.display = 'block'; }
  try {
    const data = await fetch(`/api/clients/${clientId}/wp-data`).then(r => r.json());
    if (data.error) throw new Error(data.error);
    wpDataCache[clientId] = data;
    renderWpSelectors(clientId);
  } catch (err) {
    if (section) section.innerHTML = `<p style="color:var(--red);font-size:12px;margin-top:12px">Could not load WP data: ${escHtml(err.message)}</p>`;
  }
}

function renderWpSelectors(clientId) {
  const data = wpDataCache[clientId];
  const section = document.getElementById('wp-settings-section');
  if (!section || !data) return;
  selectedCats = []; selectedTags = [];
  section.innerHTML = `
    <div class="wp-selector-header" style="margin-top:0">WordPress Settings <span class="badge badge-indigo" style="font-size:10px">Optional</span></div>
    <div class="form-row">
      <div class="form-group">
        <label>Categories</label>
        <div class="tag-select" id="cat-select">
          ${data.categories.map(c => `<label class="tag-option"><input type="checkbox" value="${c.id}" onchange="updateSelection('cat')"> ${escHtml(c.name)} <span class="tag-count">${c.count}</span></label>`).join('') || '<span style="color:var(--text-muted);font-size:12px">None found</span>'}
        </div>
      </div>
      <div class="form-group">
        <label>Tags</label>
        <div class="tag-select" id="tag-select">
          ${data.tags.map(t => `<label class="tag-option"><input type="checkbox" value="${t.id}" onchange="updateSelection('tag')"> ${escHtml(t.name)} <span class="tag-count">${t.count}</span></label>`).join('') || '<span style="color:var(--text-muted);font-size:12px">None found</span>'}
        </div>
      </div>
    </div>`;
  section.style.display = 'block';
}

function updateSelection(type) {
  const container = document.getElementById(type === 'cat' ? 'cat-select' : 'tag-select');
  const checked   = [...container.querySelectorAll('input:checked')].map(i => parseInt(i.value));
  if (type === 'cat') selectedCats = checked; else selectedTags = checked;
}

/* ── SEO Score (Enhanced with E-E-A-T + GEO from claude-seo skills) ────── */
function calculateSeoScore(post) {
  const { title='', metaDescription='', content='', keywords='' } = post;
  const kw      = keywords.split(',')[0].trim().toLowerCase();
  const body    = content.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').toLowerCase();
  const words   = body.split(/\s+/).filter(Boolean);
  const first100 = words.slice(0,100).join(' ');
  const h1s     = content.match(/<h1[^>]*>([\s\S]*?)<\/h1>/gi) || [];
  const h2s     = content.match(/<h2[^>]*>([\s\S]*?)<\/h2>/gi) || [];
  const h2Text  = h2s.map(h => h.replace(/<[^>]+>/g,'').toLowerCase()).join(' ');
  const esc     = s => s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const kwCnt   = kw ? (body.match(new RegExp(esc(kw),'g'))||[]).length : 0;
  const density = words.length > 0 ? (kwCnt/words.length*100) : 0;

  // Structural checks
  const hasLists    = /<ul|<ol/i.test(content);
  const hasLinks    = /href="https?:\/\//i.test(content);
  const hasIntPH    = /href="#internal-link-/i.test(content);
  const hasUnmatched= /\[INTERNAL_LINK:/i.test(content);
  const hasSchema   = /application\/ld\+json/i.test(content);

  // E-E-A-T checks (from claude-seo content skill)
  const hasStats      = /\b\d+[%$k]?\b.*\b(percent|million|billion|statistic|study|research|survey|report|according|found that)\b|\b(according to|research shows|studies show|data shows|\d+% of|\d+ in \d+)\b/i.test(body);
  const hasDefinition = /\b\w+\s+is\s+(a|an|the)\b|\brefers to\b|\bdefined as\b/i.test(body);
  const hasSteps      = /<ol|step \d|first,|second,|third,|finally,|\d\.\s/i.test(content);
  const answerFirst   = words.slice(0,60).join(' ').length > 50 && !body.startsWith('in this');

  // GEO checks (from claude-seo geo skill — AI Overview readiness)
  const questionHeadings = h2s.filter(h => /what|how|why|when|which|can|should|does|is\s/i.test(h)).length >= 2;
  const hasTable         = /<table/i.test(content);
  const hasBold          = /<strong/i.test(content);

  const checks = []; let score = 0;
  const add = (name, pts, max, status, detail, section) => { checks.push({name,pts,max,status,detail:detail||'',section}); score += pts; };

  // On-Page SEO (50 pts)
  const tkw = title.toLowerCase().includes(kw) && kw;
  add('Title contains primary keyword', tkw?6:0, 6, tkw?'good':'fail', '', 'seo');
  const tl=title.length, tlGood=tl>=50&&tl<=60;
  add('Title length', tlGood?6:tl>=40&&tl<=70?4:0, 6, tlGood?'good':tl>=40?'warn':'fail', `${tl} chars (ideal 50-60)`, 'seo');
  add('Meta description present', metaDescription.length?4:0, 4, metaDescription.length?'good':'fail', '', 'seo');
  const ml=metaDescription.length, mlGood=ml>=150&&ml<=160;
  add('Meta description length', mlGood?4:ml>=120&&ml<=170?2:metaDescription?1:0, 4, mlGood?'good':ml>0?'warn':'fail', `${ml} chars (ideal 150-160)`, 'seo');
  const mkw=kw&&metaDescription.toLowerCase().includes(kw);
  add('Keyword in meta description', mkw?4:0, 4, mkw?'good':'fail', '', 'seo');
  const k100=kw&&first100.includes(kw);
  add('Keyword in first 100 words', k100?8:0, 8, k100?'good':'fail', '', 'seo');
  const dg=density>=0.5&&density<=2.5, dok=density>=0.3&&density<=3.5;
  add('Keyword density', dg?8:dok?5:0, 8, dg?'good':dok?'warn':'fail', `${density.toFixed(1)}% (ideal 0.5–2.5%)`, 'seo');
  const wc=words.length, wcPts=wc>=1500?8:wc>=1000?6:wc>=600?4:2;
  add('Word count', wcPts, 8, wc>=1000?'good':wc>=600?'warn':'fail', `${wc} words`, 'seo');
  add('Lists (ul/ol)', hasLists?4:0, 4, hasLists?'good':'warn', '', 'seo');

  // Content Structure (20 pts)
  add('Single H1 heading', h1s.length===1?8:0, 8, h1s.length===1?'good':'fail', `${h1s.length} H1(s)`, 'structure');
  const h2pts=h2s.length>=3?6:h2s.length>=2?4:0;
  add('3+ H2 subheadings', h2pts, 6, h2s.length>=3?'good':h2s.length>0?'warn':'fail', `${h2s.length} H2(s)`, 'structure');
  const kwh2=kw&&h2Text.includes(kw);
  add('Keyword in a subheading', kwh2?6:0, 6, kwh2?'good':'warn', '', 'structure');

  // E-E-A-T (20 pts) — from claude-seo content skill
  add('Statistics / data points present', hasStats?5:0, 5, hasStats?'good':'fail', 'Include numbers, percentages, research findings', 'eeat');
  add('Definition blocks ("X is...")', hasDefinition?5:0, 5, hasDefinition?'good':'warn', 'Quotable definitions boost AI citation', 'eeat');
  add('Actionable steps or examples', hasSteps?5:0, 5, hasSteps?'good':'warn', 'Demonstrates expertise (E-E-A-T)', 'eeat');
  add('Answer-first opening', answerFirst?5:0, 5, answerFirst?'good':'warn', 'Direct value in first 60 words (GEO best practice)', 'eeat');

  // GEO / AI Citation Readiness (10 pts) — from claude-seo geo skill
  add('Question-based H2 headings (2+)', questionHeadings?3:0, 3, questionHeadings?'good':'warn', '92% of AI Overview citations come from structured Q&A content', 'geo');
  add('Table or comparison present', hasTable?3:0, 3, hasTable?'good':'warn', 'Structured data improves AI extractability', 'geo');
  add('Schema markup present', hasSchema?2:0, 2, hasSchema?'good':'warn', 'BlogPosting JSON-LD auto-generated', 'geo');
  const lp=hasLinks?2:hasIntPH?1:0;
  add('Internal links', lp, 2, hasLinks?'good':hasIntPH?'warn':'fail', hasUnmatched?'Use Link Matcher':'', 'geo');

  return { score: Math.min(100,Math.round(score)), checks };
}

function renderSeoPanel(post) {
  const { score, checks } = calculateSeoScore(post);
  const sc = score>=80?'good':score>=60?'ok':'poor';
  const col = score>=80?'var(--green)':score>=60?'var(--amber)':'var(--red)';

  const sections = [
    { key:'seo',       label:'On-Page SEO',             max:50 },
    { key:'structure', label:'Content Structure',        max:20 },
    { key:'eeat',      label:'E-E-A-T Signals',          max:20 },
    { key:'geo',       label:'GEO / AI Citation',        max:10 }
  ];

  const renderSection = (key, label) => {
    const sChecks = checks.filter(c => c.section === key);
    const sPts    = sChecks.reduce((s,c) => s+c.pts, 0);
    const sMax    = sChecks.reduce((s,c) => s+c.max, 0);
    return `
      <div class="seo-section">
        <div class="seo-section-header">
          <span class="seo-section-label">${label}</span>
          <span class="seo-section-score">${sPts}/${sMax}</span>
        </div>
        ${sChecks.map(c => `
          <div class="seo-check">
            <span class="seo-check-icon ${c.status}">${c.status==='good'?'✓':c.status==='warn'?'⚠':'✗'}</span>
            <div class="seo-check-info">
              <span class="seo-check-name">${escHtml(c.name)}</span>
              ${c.detail ? `<span class="seo-check-detail">${escHtml(c.detail)}</span>` : ''}
            </div>
            <span class="seo-check-score">${c.pts}/${c.max}</span>
          </div>`).join('')}
      </div>`;
  };

  return `
    <div class="seo-score-panel">
      <div class="seo-score-header">
        <div class="seo-score-circle ${sc}">
          <svg viewBox="0 0 36 36"><path class="seo-circle-bg" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"/><path class="seo-circle-fg" stroke="${col}" stroke-dasharray="${score}, 100" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"/></svg>
          <span class="seo-score-num">${score}</span>
        </div>
        <div class="seo-score-meta">
          <div class="seo-score-label">SEO + E-E-A-T Score</div>
          <div class="seo-score-sub ${sc}">${score>=80?'Excellent — GEO-ready':score>=60?'Good — review warnings':'Needs improvement'}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
            ${sections.map(s => {
              const sp = checks.filter(c=>c.section===s.key).reduce((t,c)=>t+c.pts,0);
              return `<span class="badge ${sp/s.max>=0.8?'badge-green':sp/s.max>=0.6?'badge-amber':'badge-gray'}" style="font-size:10px">${s.label}: ${sp}/${s.max}</span>`;
            }).join('')}
          </div>
        </div>
      </div>
      <div class="seo-checks">
        ${sections.map(s => renderSection(s.key, s.label)).join('')}
      </div>
    </div>`;
}

/* ── Content Calendar ───────────────────────────────────────────────────── */
function openCalendarGenerateModal() {
  if (!clients.length) return showToast('Add a client first.', 'error');

  // Build GSC/sitemap data chips for the first/selected client
  const buildDataChips = (clientId) => {
    const c = clients.find(cl => cl.id === clientId);
    if (!c) return '';
    const chips = [];
    if (c.gscData?.quickWins?.length) chips.push(`<span class="badge badge-indigo">📊 ${c.gscData.quickWins.length} GSC quick wins</span>`);
    if (c.gscData?.lowCtrOpportunities?.length) chips.push(`<span class="badge badge-amber">👁 ${c.gscData.lowCtrOpportunities.length} low-CTR opportunities</span>`);
    if (c.sitemapPages?.length) chips.push(`<span class="badge sitemap-badge">🗺 ${c.sitemapPages.length} existing pages</span>`);
    return chips.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px">${chips.join('')}</div>` : '';
  };

  showModal('Generate SEO Content Calendar', `
    <p style="color:var(--text-muted);font-size:13px;margin-bottom:16px">
      AI will analyse your Brand DNA, GSC keyword opportunities, and existing site content to generate a strategically planned calendar using E-E-A-T principles and GEO optimization.
    </p>
    <div class="form-group">
      <label>Client <span class="required">*</span></label>
      <select id="cal-gen-client" onchange="document.getElementById('cal-data-chips').innerHTML=buildCalDataChips(this.value)">
        ${clients.map(c => `<option value="${c.id}">${escHtml(c.name)}</option>`).join('')}
      </select>
    </div>
    <div id="cal-data-chips">${buildDataChips(clients[0]?.id)}</div>
    <div class="form-row">
      <div class="form-group">
        <label>Weeks Ahead</label>
        <select id="cal-weeks">
          <option value="2">2 weeks (4 posts)</option>
          <option value="4" selected>4 weeks (8 posts)</option>
          <option value="6">6 weeks (12 posts)</option>
          <option value="8">8 weeks (16 posts)</option>
          <option value="12">12 weeks (24 posts)</option>
        </select>
      </div>
      <div class="form-group">
        <label>Posts per Week</label>
        <select id="cal-ppm">
          <option value="1">1 post/week</option>
          <option value="2" selected>2 posts/week</option>
          <option value="3">3 posts/week</option>
        </select>
      </div>
    </div>
    <div class="info-box">
      💡 <strong>Tip:</strong> Sync <strong>GSC</strong> and <strong>Sitemap</strong> on each client card first — the AI will use real search query data and existing content to plan smarter topics.
    </div>
    <div class="modal-footer">
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" id="cal-gen-btn" onclick="generateCalendar()">Generate Calendar</button>
    </div>`);
}

// Helper called from inline onchange in the modal
function buildCalDataChips(clientId) {
  const c = clients.find(cl => cl.id === clientId);
  if (!c) return '';
  const chips = [];
  if (c.gscData?.quickWins?.length) chips.push(`<span class="badge badge-indigo">📊 ${c.gscData.quickWins.length} GSC quick wins</span>`);
  if (c.gscData?.lowCtrOpportunities?.length) chips.push(`<span class="badge badge-amber">👁 ${c.gscData.lowCtrOpportunities.length} low-CTR opportunities</span>`);
  if (c.sitemapPages?.length) chips.push(`<span class="badge sitemap-badge">🗺 ${c.sitemapPages.length} existing pages</span>`);
  return chips.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px">${chips.join('')}</div>` : '';
}

async function generateCalendar() {
  const clientId   = document.getElementById('cal-gen-client').value;
  const weeksAhead = parseInt(document.getElementById('cal-weeks').value);
  const postsPerWeek = parseInt(document.getElementById('cal-ppm').value);
  const btn = document.getElementById('cal-gen-btn');
  btn.disabled = true; btn.innerHTML = '<div class="spinner" style="border-color:rgba(255,255,255,.3);border-top-color:#fff"></div> Generating...';

  try {
    const res  = await fetch('/api/calendar/generate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId, weeksAhead, postsPerWeek })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    closeModal();
    showToast(`Generated ${data.items.length} calendar items! Review and approve below.`, 'success');
    navigate('calendar');
  } catch (err) { showToast(`Error: ${err.message}`, 'error'); }
  finally { btn.disabled = false; btn.innerHTML = 'Generate Calendar'; }
}

let allCalendarItems = [];
function filterCalendar(status) {
  calendarFilter = status;
  document.querySelectorAll('.cal-tab').forEach(t => t.classList.toggle('active', t.dataset.status === status));
  renderCalendarList(allCalendarItems);
}

async function loadCalendar() {
  const clientId = document.getElementById('calendar-filter-client')?.value || '';
  const url = '/api/calendar' + (clientId ? `?clientId=${clientId}` : '');
  try {
    allCalendarItems = await fetch(url).then(r => r.json());
    renderCalendarList(allCalendarItems);
  } catch (err) { console.error('Calendar error:', err); }
}

function renderCalendarList(items) {
  const listEl = document.getElementById('calendar-list');
  if (!listEl) return;
  let filtered = calendarFilter ? items.filter(i => i.status === calendarFilter) : items;

  if (!filtered.length) {
    listEl.innerHTML = `<div class="empty-state">
      <svg viewBox="0 0 48 48" fill="none" width="48" height="48"><rect x="6" y="8" width="36" height="32" rx="4" stroke="#334155" stroke-width="2"/><path d="M14 16h20M14 24h12M14 32h8" stroke="#334155" stroke-width="2" stroke-linecap="round"/></svg>
      <p>${calendarFilter ? `No ${calendarFilter} items.` : 'No calendar items yet.'}</p>
      ${!calendarFilter ? `<p class="hint">Click <strong>Generate Calendar</strong> to plan your content strategy.</p>` : ''}
    </div>`;
    return;
  }

  // Group by week
  const grouped = {};
  filtered.forEach(item => {
    const d = new Date(item.suggestedDate);
    const weekStart = new Date(d); weekStart.setDate(d.getDate() - d.getDay() + 1);
    const key = weekStart.toISOString().split('T')[0];
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(item);
  });

  listEl.innerHTML = Object.entries(grouped).sort(([a],[b]) => a.localeCompare(b)).map(([week, weekItems]) => {
    const weekLabel = new Date(week).toLocaleDateString(undefined, { month:'short', day:'numeric', year:'numeric' });
    return `
      <div class="calendar-week">
        <div class="calendar-week-label">Week of ${weekLabel}</div>
        ${weekItems.map(item => calendarItemRow(item)).join('')}
      </div>`;
  }).join('');
}

function calendarItemRow(item) {
  const geoColor = item.geoOpportunity === 'High' ? 'badge-green' : item.geoOpportunity === 'Medium' ? 'badge-amber' : 'badge-gray';
  const intentColor = item.searchIntent === 'Transactional' ? 'badge-green' : item.searchIntent === 'Commercial' ? 'badge-amber' : 'badge-blue';
  const isPending = item.status === 'pending';

  return `
    <div class="calendar-item ${item.status}">
      <div class="calendar-item-date">${formatDate(item.suggestedDate)}</div>
      <div class="calendar-item-body">
        <div class="calendar-item-title">${escHtml(item.title)}</div>
        <div class="calendar-item-meta">
          <span class="badge ${intentColor}" style="font-size:10px">${item.searchIntent||'Info'}</span>
          <span class="badge badge-gray" style="font-size:10px">${item.contentType||'Post'}</span>
          ${item.geoOpportunity ? `<span class="badge ${geoColor}" style="font-size:10px">GEO: ${item.geoOpportunity}</span>` : ''}
          ${item.contentPillar ? `<span class="badge badge-gray" style="font-size:10px">📌 ${escHtml(item.contentPillar)}</span>` : ''}
          <span style="font-size:11px;color:var(--text-muted)">${escHtml(item.clientName||'')}</span>
        </div>
        ${item.rationale ? `<div class="calendar-item-rationale">${escHtml(item.rationale)}</div>` : ''}
        ${item.supportingPage
          ? `<div class="cal-supporting-page">
               <span class="cal-sp-label">🔗 Supporting:</span>
               <span class="cal-sp-url" title="${escHtml(item.supportingPage)}">${escHtml(item.supportingPageTitle || item.supportingPage)}</span>
               ${item.keywordToBoost ? `<span class="cal-sp-kw">"${escHtml(item.keywordToBoost)}"</span>` : ''}
               <button class="btn-link-small" onclick="openSupportingPageModal('${item.id}')">edit</button>
             </div>`
          : `<div class="cal-supporting-page cal-sp-empty">
               <button class="btn-link-small" onclick="openSupportingPageModal('${item.id}')">+ Set supporting page</button>
             </div>`}
      </div>
      <div class="calendar-item-status">${calStatusBadge(item.status)}</div>
      <div class="calendar-item-actions">
        ${isPending ? `
          <button class="btn btn-sm btn-primary" onclick="approveCalendarItem('${item.id}')">Approve</button>
          <button class="btn btn-sm btn-outline" onclick="viewCalendarItem('${item.id}')">Details</button>
          <button class="btn btn-sm btn-danger" onclick="rejectCalendarItem('${item.id}')">Reject</button>` : ''}
        ${item.status === 'approved' ? `
          <button class="btn btn-sm btn-primary" onclick="generateFromCalendar('${item.id}')">Generate Post</button>
          <button class="btn btn-sm btn-ghost" onclick="rejectCalendarItem('${item.id}')">Remove</button>` : ''}
        ${item.status === 'generated' && item.postId ? `
          <button class="btn btn-sm btn-outline" onclick="viewPost('${item.postId}')">View Post</button>` : ''}
        ${item.status !== 'pending' && item.status !== 'published' ? `
          <button class="btn btn-sm btn-ghost" onclick="deleteCalendarItem('${item.id}')">✕</button>` : ''}
      </div>
    </div>`;
}

function viewCalendarItem(id) {
  const item = allCalendarItems.find(i => i.id === id);
  if (!item) return;
  showModal(item.title, `
    <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px">
      ${calStatusBadge(item.status)}
      <span class="badge badge-blue" style="font-size:11px">${item.searchIntent}</span>
      <span class="badge badge-gray" style="font-size:11px">${item.contentType}</span>
      ${item.geoOpportunity ? `<span class="badge ${item.geoOpportunity==='High'?'badge-green':'badge-amber'}" style="font-size:11px">GEO: ${item.geoOpportunity}</span>` : ''}
    </div>
    <div class="dna-grid">
      ${item.keywords ? `<div class="form-group"><label>Keywords</label><div style="color:var(--text-secondary);font-size:13px">${escHtml(item.keywords)}</div></div>` : ''}
      ${item.contentPillar ? `<div class="form-group"><label>Content Pillar</label><div style="color:var(--text-secondary);font-size:13px">${escHtml(item.contentPillar)}</div></div>` : ''}
      ${item.contentAngle ? `<div class="form-group"><label>Content Angle</label><div style="color:var(--text-secondary);font-size:13px">${escHtml(item.contentAngle)}</div></div>` : ''}
      ${item.eeatFocus ? `<div class="form-group"><label>E-E-A-T Focus</label><div style="color:var(--text-secondary);font-size:13px">${escHtml(item.eeatFocus)}</div></div>` : ''}
      ${item.rationale ? `<div class="form-group"><label>Strategic Rationale</label><div style="color:var(--text-secondary);font-size:13px">${escHtml(item.rationale)}</div></div>` : ''}
      ${item.suggestedDate ? `<div class="form-group"><label>Suggested Date</label><div style="color:var(--text-secondary);font-size:13px">${formatDate(item.suggestedDate)}</div></div>` : ''}
      <div class="form-group">
        <label>Supporting Page (Internal Link)</label>
        ${item.supportingPage
          ? `<div style="font-size:13px;color:var(--text-secondary)">${escHtml(item.supportingPageTitle || item.supportingPage)}
               ${item.keywordToBoost ? `<span class="cal-sp-kw" style="margin-left:6px">"${escHtml(item.keywordToBoost)}"</span>` : ''}
               <button class="btn-link-small" style="margin-left:6px" onclick="closeModal();openSupportingPageModal('${item.id}')">edit</button>
             </div>`
          : `<button class="btn-link-small" onclick="closeModal();openSupportingPageModal('${item.id}')">+ Set supporting page</button>`}
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-outline" onclick="closeModal()">Close</button>
      ${item.status === 'pending' ? `<button class="btn btn-primary" onclick="approveCalendarItem('${item.id}');closeModal()">Approve</button>` : ''}
      ${item.status === 'approved' ? `<button class="btn btn-primary" onclick="generateFromCalendar('${item.id}');closeModal()">Generate Post</button>` : ''}
    </div>`);
}

async function openSupportingPageModal(itemId) {
  const item = allCalendarItems.find(i => i.id === itemId);
  if (!item) return;
  const client = clients.find(c => c.id === item.clientId);

  // Build page options from priority pages + sitemap pages
  const priorityPages = client?.priorityPages || [];
  const sitemapPages = client?.sitemapPages || [];
  const priorityUrls = new Set(priorityPages.map(p => p.url));
  const allPages = [
    ...priorityPages.map(p => ({ ...p, isPriority: true })),
    ...sitemapPages.filter(p => !priorityUrls.has(p.url))
  ];

  const optionsHtml = allPages.length
    ? allPages.map(p => `<option value="${escHtml(p.url)}" data-title="${escHtml(p.title || '')}"${item.supportingPage === p.url ? ' selected' : ''}>${p.isPriority ? '⭐ ' : ''}${escHtml(p.title || p.url)}</option>`).join('')
    : '';

  showModal(`🔗 Supporting Page — ${escHtml(item.title)}`, `
    <div class="form-group">
      <label>Page to Support</label>
      <div class="sp-select-row">
        ${allPages.length
          ? `<select id="sp-url-select" onchange="document.getElementById('sp-url-input').value=this.value">
               <option value="">— select from sitemap —</option>
               ${optionsHtml}
             </select>`
          : ''}
        <input id="sp-url-input" class="form-control" type="url" placeholder="https://example.com/page" value="${escHtml(item.supportingPage || '')}" style="flex:1"/>
      </div>
      <p style="font-size:11px;color:var(--text-muted);margin-top:4px">Sync the sitemap first to get a dropdown of existing pages.</p>
    </div>
    <div class="form-group">
      <label>Keyword to Boost (anchor text)</label>
      <input id="sp-keyword-input" class="form-control" type="text" placeholder="e.g. email marketing tools" value="${escHtml(item.keywordToBoost || '')}"/>
      <p style="font-size:11px;color:var(--text-muted);margin-top:4px">The AI will use this as the anchor text when linking to the page above.</p>
    </div>
    <div class="modal-footer">
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
      ${item.supportingPage ? `<button class="btn btn-outline" style="color:var(--red)" onclick="saveSupportingPage('${itemId}', true)">Remove</button>` : ''}
      <button class="btn btn-primary" onclick="saveSupportingPage('${itemId}')">Save</button>
    </div>`);
}

async function saveSupportingPage(itemId, remove = false) {
  if (remove) {
    await updateCalendarItem(itemId, { supportingPage: '', supportingPageTitle: '', keywordToBoost: '' });
    closeModal();
    showToast('Supporting page removed.', 'success');
    return;
  }
  const url = document.getElementById('sp-url-input')?.value?.trim();
  const keyword = document.getElementById('sp-keyword-input')?.value?.trim();
  if (!url) { showToast('Please enter a URL.', 'error'); return; }

  // Derive a title from the select if available, else from slug
  const sel = document.getElementById('sp-url-select');
  const selOpt = sel ? [...sel.options].find(o => o.value === url) : null;
  const title = selOpt ? selOpt.textContent.replace(/^⭐\s*/, '') : url.replace(/\/$/, '').split('/').pop().replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

  await updateCalendarItem(itemId, { supportingPage: url, supportingPageTitle: title, keywordToBoost: keyword });
  closeModal();
  showToast('Supporting page saved.', 'success');
}

async function approveCalendarItem(id) {
  await updateCalendarItem(id, { status: 'approved' });
  showToast('Item approved! Generate the post when ready.', 'success');
}

async function rejectCalendarItem(id) {
  await updateCalendarItem(id, { status: 'rejected' });
  showToast('Item rejected.', 'success');
}

async function updateCalendarItem(id, updates) {
  try {
    const res = await fetch(`/api/calendar/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(updates)
    });
    if (!res.ok) throw new Error((await res.json()).error);
    await loadCalendar();
  } catch (err) { showToast(`Error: ${err.message}`, 'error'); }
}

async function deleteCalendarItem(id) {
  if (!confirm('Delete this calendar item?')) return;
  await fetch(`/api/calendar/${id}`, { method: 'DELETE' });
  await loadCalendar(); showToast('Deleted.', 'success');
}

function generateFromCalendar(calendarItemId) {
  const item   = allCalendarItems.find(i => i.id === calendarItemId);
  if (!item) return;
  navigate('generate');
  setTimeout(() => {
    const clientSel = document.getElementById('gen-client');
    if (clientSel) { clientSel.value = item.clientId; clientSel.dispatchEvent(new Event('change')); }
    const topicEl   = document.getElementById('gen-topic');
    const kwEl      = document.getElementById('gen-keywords');
    if (topicEl) topicEl.value = item.title;
    if (kwEl)    kwEl.value    = item.keywords;
    showToast('Form pre-filled from calendar item. Hit Generate!', 'info');
  }, 100);
}

/* ── Internal Link Matcher ──────────────────────────────────────────────── */
function openLinkMatcher() {
  if (!currentPost) return;
  const clientId = document.getElementById('gen-client').value;
  const wpData   = wpDataCache[clientId];
  const client   = clients.find(c => c.id === clientId);
  const placeholders = [...currentPost.content.matchAll(/\[INTERNAL_LINK:\s*([^\]]+)\]/gi)].map(m => m[1].trim());
  if (!placeholders.length) return showToast('No unmatched link placeholders found.', 'info');

  // Build merged candidate list: priority pages first, then WP API posts, then sitemap pages
  const priorityUrls = new Set((client?.priorityPages || []).map(p => p.url));
  const wpPosts = (wpData?.posts || []).map(p => ({ title: p.title, link: p.link, isPriority: priorityUrls.has(p.link) }));
  const sitemapPages = (client?.sitemapPages || [])
    .filter(p => !wpPosts.find(w => w.link === p.url))
    .map(p => ({ title: p.title, link: p.url, isPriority: priorityUrls.has(p.url) }));
  const allCandidates = [
    ...(client?.priorityPages || []).map(p => ({ title: p.title, link: p.url, isPriority: true })),
    ...wpPosts.filter(p => !priorityUrls.has(p.link)),
    ...sitemapPages.filter(p => !priorityUrls.has(p.link))
  ];

  showModal('🔗 Match Internal Links', `
    <p style="color:var(--text-muted);font-size:13px;margin-bottom:16px">Found <strong>${placeholders.length}</strong> placeholder(s). Priority pages (⭐) are shown first.</p>
    <div class="link-match-list">
      ${placeholders.map((topic, i) => {
        const suggestions = fuzzyMatchPosts(topic, allCandidates);
        return `<div class="link-match-row">
          <div class="link-match-topic"><span class="badge badge-amber">[INTERNAL_LINK: ${escHtml(topic)}]</span></div>
          <div class="link-match-inputs">
            <select class="link-select" id="link-select-${i}" onchange="updateLinkUrl(${i})">
              <option value="">— Skip —</option>
              ${suggestions.map(p => `<option value="${escHtml(p.link)}">${p.isPriority ? '⭐ ' : ''}${escHtml(p.title)}</option>`).join('')}
              <option value="custom">Enter URL manually...</option>
            </select>
            <input type="url" class="link-url-input hidden" id="link-url-${i}" placeholder="https://example.com/page/" />
          </div>
        </div>`;
      }).join('')}
    </div>
    <div class="modal-footer">
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="applyLinks(${JSON.stringify(placeholders)})">Apply Links</button>
    </div>`, 'large');
}

function updateLinkUrl(i) {
  const sel = document.getElementById(`link-select-${i}`);
  document.getElementById(`link-url-${i}`).classList.toggle('hidden', sel.value !== 'custom');
}

function fuzzyMatchPosts(topic, posts) {
  const words = topic.toLowerCase().split(/\s+/);
  return posts
    .map(p => ({ ...p, score: words.filter(w => p.title.toLowerCase().includes(w)).length / Math.max(words.length,1) }))
    .filter(p => p.score > 0).sort((a,b) => b.score-a.score).slice(0,5);
}

function applyLinks(placeholders) {
  let content = currentPost.content; let replaced = 0;
  placeholders.forEach((topic, i) => {
    const sel = document.getElementById(`link-select-${i}`);
    const url = sel.value === 'custom' ? document.getElementById(`link-url-${i}`).value.trim() : sel.value;
    if (!url) return;
    const esc = topic.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    content = content.replace(new RegExp(`\\[INTERNAL_LINK:\\s*${esc}\\]`,'gi'), `<a href="${url}">${topic}</a>`);
    content = content.replace(new RegExp(`href="#internal-link-[^"]*"([^>]*)>([^<]+)<\\/a>`,'gi'), (m, attrs, anchor) => {
      if (topic.toLowerCase().split(/\s+/).some(w => anchor.toLowerCase().includes(w))) return `href="${url}"${attrs}>${anchor}</a>`;
      return m;
    });
    replaced++;
  });
  currentPost.content = content;
  document.getElementById('preview-render').innerHTML = sanitizeHtml(content.replace(/<!--[\s\S]*?-->/g, ''));
  document.getElementById('preview-seo').innerHTML    = renderSeoPanel(currentPost);
  document.getElementById('preview-html').innerHTML   = `<pre class="raw-html">${escHtml(content)}</pre>`;
  fetch(`/api/posts/${currentPost.id}`, { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({content}) });
  closeModal(); showToast(`Applied ${replaced} link(s). SEO score updated.`, 'success');
}

/* ── Schedule Picker ────────────────────────────────────────────────────── */
function openSchedulePicker() {
  if (!currentPost) return showToast('No post to schedule.', 'error');
  const clientId = document.getElementById('gen-client').value;
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate()+1); tomorrow.setHours(9,0,0,0);
  showModal('⏰ Schedule Post', `
    <p style="color:var(--text-muted);font-size:13px;margin-bottom:16px">Auto-publish <strong>${escHtml(currentPost.title)}</strong> to WordPress at a future date/time.</p>
    <div class="form-group">
      <label>Publish Date &amp; Time</label>
      <input type="datetime-local" id="schedule-dt" value="${tomorrow.toISOString().slice(0,16)}" min="${new Date().toISOString().slice(0,16)}" />
    </div>
    <div class="form-group">
      <small style="color:var(--text-muted)">Timezone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}. Server checks every minute.</small>
    </div>
    <div class="modal-footer">
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="confirmSchedule('${currentPost.id}','${clientId}')">Schedule Post</button>
    </div>`);
}

async function confirmSchedule(postId, clientId) {
  const dt = document.getElementById('schedule-dt').value;
  if (!dt) return showToast('Please select a date/time.', 'error');
  try {
    const res = await fetch(`/api/posts/${postId}/schedule`, {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ scheduledAt: new Date(dt).toISOString(), clientId, categories: selectedCats, tags: selectedTags })
    });
    if (!res.ok) throw new Error((await res.json()).error);
    closeModal(); showToast(`Scheduled for ${new Date(dt).toLocaleString()}`, 'success');
    loadDashboard();
  } catch (err) { showToast(`Error: ${err.message}`, 'error'); }
}

async function cancelSchedule(postId) {
  await fetch(`/api/posts/${postId}/schedule`, { method: 'DELETE' });
  showToast('Schedule cancelled.', 'success'); loadHistory(); loadDashboard();
}

/* ── Generate ───────────────────────────────────────────────────────────── */
async function handleGenerate(e) {
  e.preventDefault();
  const clientId = document.getElementById('gen-client').value;
  const topic    = document.getElementById('gen-topic').value.trim();
  const keywords = document.getElementById('gen-keywords').value.trim();
  const tone     = document.getElementById('gen-tone').value;
  const length   = document.getElementById('gen-length').value;
  const context  = document.getElementById('gen-context').value.trim();
  if (!clientId) return showToast('Please select a client.', 'error');
  if (!topic)    return showToast('Please enter a topic.', 'error');
  if (!keywords) return showToast('Please enter keywords.', 'error');

  const btn = document.getElementById('gen-submit');
  btn.disabled = true; btn.innerHTML = '<div class="spinner"></div> Generating...';

  const placeholder   = document.getElementById('preview-placeholder');
  const streamEl      = document.getElementById('preview-stream');
  const toolbarEl     = document.getElementById('preview-toolbar');
  const tabsEl        = document.getElementById('preview-tabs');
  placeholder.style.display = 'none'; toolbarEl.style.display = 'none'; tabsEl.style.display = 'none';
  streamEl.classList.remove('hidden'); streamEl.textContent = ''; streamEl.classList.add('cursor-blink');
  ['preview-render','preview-seo','preview-html'].forEach(id => { const el=document.getElementById(id); el.classList.add('hidden'); el.innerHTML=''; });
  currentPost = null;

  try {
    const res = await fetch('/api/generate', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ clientId, topic, keywords, tone, length, context })
    });
    if (!res.ok) { const err = await res.json(); throw new Error(err.error||'Generation failed'); }

    const reader = res.body.getReader(); const decoder = new TextDecoder(); let buf = '';
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      buf += decoder.decode(value, { stream:true }); const lines = buf.split('\n'); buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        try {
          const msg = JSON.parse(line.slice(6));
          if (msg.type==='delta') { streamEl.textContent += msg.text; streamEl.scrollTop = streamEl.scrollHeight; }
          else if (msg.type==='done') {
            currentPost = msg.post; currentPost.categories = selectedCats; currentPost.tags = selectedTags;
            streamEl.classList.add('hidden'); streamEl.classList.remove('cursor-blink');
            document.getElementById('preview-render').innerHTML = sanitizeHtml(currentPost.content.replace(/<!--[\s\S]*?-->/g, ''));
            document.getElementById('preview-seo').innerHTML    = renderSeoPanel(currentPost);
            document.getElementById('preview-html').innerHTML   = `<pre class="raw-html">${escHtml(currentPost.content)}</pre>`;
            switchTab('render'); toolbarEl.style.display = 'flex'; tabsEl.style.display = 'flex';
            updatePreviewMeta(currentPost);
            const linkBtn = document.getElementById('link-matcher-btn');
            if (linkBtn) linkBtn.style.display = /\[INTERNAL_LINK:/i.test(currentPost.content) ? '' : 'none';
            updateImgPreviewBanner();
            showToast('Content generated with E-E-A-T + GEO optimization + Schema!', 'success');
          } else if (msg.type==='error') throw new Error(msg.error);
        } catch (pe) { if (pe.message !== 'Unexpected end of JSON input') throw pe; }
      }
    }
  } catch (err) {
    streamEl.classList.remove('cursor-blink'); placeholder.style.display = ''; streamEl.classList.add('hidden');
    showToast(`Error: ${err.message}`, 'error');
  } finally {
    btn.disabled = false; btn.innerHTML = `<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z" clip-rule="evenodd"/></svg> Generate with AI`;
  }
}

function switchTab(tab) {
  ['render','seo','html'].forEach(t => {
    document.getElementById(`preview-${t}`)?.classList.toggle('hidden', t!==tab);
    document.querySelector(`[data-tab="${t}"]`)?.classList.toggle('active', t===tab);
  });
}

function updatePreviewMeta(post) {
  const { score } = calculateSeoScore(post);
  const sc = score>=80?'good':score>=60?'ok':'poor';
  document.getElementById('preview-meta').innerHTML = `
    <span class="badge badge-indigo">${post.wordCount} words</span>
    <span class="seo-score ${sc}">${score}/100</span>
    ${post.metaDescription?`<span class="badge badge-gray">Meta ✓</span>`:''}
    <span class="badge badge-gray">Schema ✓</span>
    ${post.slug?`<span class="badge badge-gray">/${escHtml(post.slug)}</span>`:''}`;
}

async function publishCurrentPost(status) {
  if (!currentPost) return showToast('No post to publish.', 'error');
  await fetch(`/api/posts/${currentPost.id}`, {
    method:'PUT', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ categories: selectedCats, tags: selectedTags })
  });
  await publishPost(currentPost.id, document.getElementById('gen-client').value, status);
}

async function publishPost(postId, clientId, status) {
  showToast(`${status==='publish'?'Publishing':'Saving draft'}...`, 'info');
  try {
    const res  = await fetch(`/api/posts/${postId}/publish`, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ publishStatus: status, clientId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    showToast(status==='publish'?'Published!':'Saved as draft.', 'success');
    if (data.wpUrl) showToast(`Live at: ${data.wpUrl}`, 'info');
    loadDashboard();
  } catch (err) { showToast(`Error: ${err.message}`, 'error'); }
}

function copyContent() {
  if (!currentPost) return;
  navigator.clipboard.writeText(currentPost.content)
    .then(() => showToast('HTML copied!', 'success'))
    .catch(() => showToast('Copy failed.', 'error'));
}

/* ── History ────────────────────────────────────────────────────────────── */
async function loadHistory() {
  const clientFilter = document.getElementById('history-filter-client')?.value || '';
  const statusFilter = document.getElementById('history-filter-status')?.value || '';
  let url = '/api/posts' + (clientFilter ? `?clientId=${clientFilter}` : '');
  try {
    let posts = await fetch(url).then(r => r.json());
    if (statusFilter) posts = posts.filter(p => p.status === statusFilter);
    const listEl = document.getElementById('history-list');
    if (!posts.length) { listEl.innerHTML = '<div class="empty-state"><p>No posts found.</p></div>'; return; }
    listEl.innerHTML = `<table class="history-table">
      <thead><tr><th>Title</th><th>Client</th><th>Keywords</th><th>Date / Scheduled</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${posts.map(p => `
        <tr>
          <td>
            <div class="post-title">${escHtml(p.title)}</div>
            <div class="post-client">${p.wordCount||'?'} words ${p.autopilot?'· <span style="color:var(--purple)">Auto</span>':''}</div>
          </td>
          <td>${escHtml(p.clientName||'')}</td>
          <td><small style="color:var(--text-muted)">${escHtml((p.keywords||'').split(',').slice(0,2).join(', '))}</small></td>
          <td>
            <small style="color:var(--text-muted)">${formatDate(p.createdAt)}</small>
            ${p.scheduledAt?`<br><small style="color:var(--accent)">⏰ ${formatDateTime(p.scheduledAt)}</small>`:''}
            ${p.wpPostUrl?`<br><a href="${escHtml(p.wpPostUrl)}" target="_blank" rel="noopener" style="font-size:11px">View ↗</a>`:''}
          </td>
          <td>${statusBadge(p.status)}</td>
          <td><div class="actions">
            <button class="btn btn-sm btn-ghost" onclick="viewPost('${p.id}')">View</button>
            ${p.status!=='publish'&&p.status!=='scheduled'?`<button class="btn btn-sm btn-outline" onclick="quickPublish('${p.id}','${p.clientId}')">Publish</button>`:''}
            ${p.status==='scheduled'?`<button class="btn btn-sm btn-outline" onclick="cancelSchedule('${p.id}')">Unschedule</button>`:''}
            <button class="btn btn-sm btn-danger" onclick="deletePost('${p.id}')">✕</button>
          </div></td>
        </tr>`).join('')}
      </tbody></table>`;
  } catch (err) { console.error('History error:', err); }
}

async function viewPost(postId) {
  try {
    const post = await fetch(`/api/posts/${postId}`).then(r => r.json());
    const { score } = calculateSeoScore(post);
    const sc = score>=80?'good':score>=60?'ok':'poor';
    showModal(post.title, `
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        ${statusBadge(post.status)} <span class="badge badge-indigo">${post.wordCount||'?'} words</span>
        <span class="seo-score ${sc}">${score}/100</span>
        ${post.scheduledAt?`<span class="badge badge-purple">⏰ ${formatDateTime(post.scheduledAt)}</span>`:''}
      </div>
      ${post.metaDescription?`<div style="margin-bottom:12px;padding:10px;background:var(--bg-input);border-radius:6px;font-size:12px;color:var(--text-secondary)"><strong>Meta:</strong> ${escHtml(post.metaDescription)}</div>`:''}
      <div style="max-height:380px;overflow-y:auto;border:1px solid var(--border);border-radius:6px;padding:16px 20px;background:var(--bg-base);font-size:13.5px;line-height:1.75">${sanitizeHtml(post.content)}</div>
      <div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-outline btn-sm" onclick="copyPostContent('${postId}')">Copy HTML</button>
        ${post.status!=='publish'&&post.status!=='scheduled'?`<button class="btn btn-primary btn-sm" onclick="quickPublish('${postId}','${post.clientId}');closeModal()">Publish Now</button>`:''}
        ${post.status==='scheduled'?`<button class="btn btn-outline btn-sm" onclick="cancelSchedule('${postId}');closeModal()">Cancel Schedule</button>`:''}
        ${post.wpPostUrl?`<a class="btn btn-ghost btn-sm" href="${escHtml(post.wpPostUrl)}" target="_blank" rel="noopener">View Live ↗</a>`:''}
      </div>`, 'large');
  } catch { showToast('Failed to load post.', 'error'); }
}

async function copyPostContent(postId) {
  const post = await fetch(`/api/posts/${postId}`).then(r => r.json());
  navigator.clipboard.writeText(post.content).then(() => showToast('HTML copied!', 'success')).catch(() => showToast('Copy failed.', 'error'));
}

async function quickPublish(postId, clientId, status = 'publish') {
  await publishPost(postId, clientId, status); loadHistory();
}

async function deletePost(postId) {
  if (!confirm('Delete this post permanently?')) return;
  await fetch(`/api/posts/${postId}`, { method:'DELETE' });
  showToast('Post deleted.', 'success'); loadHistory(); loadDashboard();
}

/* ── Settings ───────────────────────────────────────────────────────────── */
async function loadSettings() {
  const data = await fetch('/api/settings').then(r => r.json());
  const el   = document.getElementById('api-key-status');
  el.className    = data.hasApiKey ? 'status-banner success' : 'status-banner error';
  el.textContent  = data.hasApiKey ? 'API key configured and active.' : 'No API key set.';

  // GSC status
  try {
    const gsc = await fetch('/api/settings/gsc-status').then(r => r.json());
    const badge = document.getElementById('gsc-status-badge');
    const statusEl = document.getElementById('gsc-key-status');
    if (badge) badge.innerHTML = gsc.configured
      ? `<span class="badge badge-green" style="font-size:11px">✓ Connected — ${escHtml(gsc.email)}</span>`
      : `<span class="badge badge-gray" style="font-size:11px">Not configured</span>`;
    if (statusEl) statusEl.textContent = gsc.configured ? `Connected as ${gsc.email}` : '';
  } catch { /* ignore */ }

  // Image settings status
  try {
    const img = await fetch('/api/settings/image-status').then(r => r.json());
    const badge = document.getElementById('image-status-badge');
    const parts = [];
    if (img.hasPexelsKey) parts.push('<span class="badge badge-green" style="font-size:11px">📷 Pexels</span>');
    if (img.hasFalKey)    parts.push('<span class="badge badge-indigo" style="font-size:11px">✨ FAL.ai</span>');
    if (badge) badge.innerHTML = parts.length ? parts.join(' ') : '<span class="badge badge-gray" style="font-size:11px">No keys set</span>';
    const statusEl = document.getElementById('image-key-status');
    if (statusEl) statusEl.textContent = parts.length ? '' : 'Add a Pexels API key to enable automatic featured image selection.';
  } catch { /* ignore */ }
}

async function saveApiKey() {
  const key = document.getElementById('settings-api-key').value.trim();
  if (!key) return showToast('Enter an API key.', 'error');
  try {
    const res = await fetch('/api/settings/apikey', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({apiKey:key}) });
    if (!res.ok) throw new Error((await res.json()).error);
    document.getElementById('settings-api-key').value = '';
    showToast('API key saved!', 'success'); checkApiStatus(); loadSettings();
  } catch (err) { showToast(`Error: ${err.message}`, 'error'); }
}

/* ── GSC & Sitemap ──────────────────────────────────────────────────────── */
async function saveGscKey() {
  const keyJson = document.getElementById('settings-gsc-key').value.trim();
  if (!keyJson) return showToast('Paste your service account JSON first.', 'error');
  try {
    const res = await fetch('/api/settings/gsc-key', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keyJson })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    document.getElementById('settings-gsc-key').value = '';
    showToast(`GSC key saved! Connected as ${data.email}`, 'success');
    loadSettings();
  } catch (err) { showToast(`Error: ${err.message}`, 'error'); }
}

async function openGscInsights(clientId) {
  const client = clients.find(c => c.id === clientId);
  showModal(`📊 GSC Insights — ${client?.name || ''}`, `<div class="empty-state"><div class="spinner" style="border-color:rgba(10,145,255,.2);border-top-color:#0A91FF"></div><p>Loading Search Console data...</p></div>`, 'large');
  try {
    const res = await fetch(`/api/clients/${clientId}/gsc`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    document.getElementById('modal-body').innerHTML = renderGscInsights(data, client);
  } catch (err) {
    document.getElementById('modal-body').innerHTML = `<div class="empty-state"><p style="color:var(--red)">Error: ${escHtml(err.message)}</p><p class="hint">Make sure the service account JSON is saved in Settings and the service account email has been granted access to this client's GSC property.</p></div>`;
  }
}

function renderGscInsights(data, client) {
  const cached = data.cachedAt ? `<small class="text-muted" style="margin-left:auto">Data from ${formatDate(data.cachedAt)} · last 90 days</small>` : '';
  const queryRow = q => `
    <div class="gsc-query-row">
      <div class="gsc-query-text">${escHtml(q.query)}</div>
      <div class="gsc-query-stats">
        <span title="Impressions">${q.impressions.toLocaleString()} imp</span>
        <span title="Clicks">${q.clicks.toLocaleString()} clk</span>
        <span title="Position" style="color:${q.position<=3?'var(--green)':q.position<=10?'var(--amber)':'var(--text-muted)'}">pos ${q.position}</span>
        <span title="CTR">${q.ctr}%</span>
      </div>
    </div>`;

  const col = (title, desc, items, emptyMsg, colorClass) => `
    <div class="insights-col">
      <div class="insights-col-header ${colorClass}"><strong>${title}</strong><br><small>${desc}</small></div>
      ${items.length ? items.map(queryRow).join('') : `<div class="empty-state" style="padding:16px"><p style="font-size:12px">${emptyMsg}</p></div>`}
    </div>`;

  return `
    <div style="display:flex;align-items:center;margin-bottom:12px;gap:8px;flex-wrap:wrap">
      <span class="badge badge-indigo">${escHtml(client?.gscProperty || '')}</span>
      ${cached}
      <button class="btn btn-sm btn-outline" onclick="openGscInsights('${client?.id}?refresh=1'.replace('?','').replace('=1',''))">↻ Refresh</button>
    </div>
    <div class="gsc-insights-panel">
      ${col('🏆 Top Queries', 'Highest impression volume', data.topQueries || [], 'No data', 'col-blue')}
      ${col('⚡ Quick Wins', 'Ranking pos 4–20, ≥50 impressions — write better content to hit page 1', data.quickWins || [], 'No queries in positions 4–20 with ≥50 impressions', 'col-amber')}
      ${col('👁 Low CTR', '≥100 impressions but CTR <3% — improve title/meta to get more clicks', data.lowCtrOpportunities || [], 'No low-CTR opportunities found', 'col-red')}
    </div>`;
}

async function openPriorityPagesModal(clientId) {
  const client = clients.find(c => c.id === clientId);
  showModal(`⭐ Priority Link Pages — ${client?.name || ''}`,
    `<div class="empty-state"><div class="spinner" style="border-color:rgba(10,145,255,.2);border-top-color:#0A91FF"></div><p>Loading sitemap...</p></div>`,
    'large');

  try {
    const res = await fetch(`/api/clients/${clientId}/sitemap`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    const priorityUrls = new Set((data.priorityPages || []).map(p => p.url));
    const pages = data.pages || [];

    if (!pages.length) {
      document.getElementById('modal-body').innerHTML = `<div class="empty-state"><p>No sitemap pages found.</p><p class="hint">Click <strong>🗺 Sitemap</strong> on the client card first to sync the sitemap.</p></div>`;
      return;
    }

    // Sort: priority pages first, then alphabetical by title
    const sorted = [...pages].sort((a, b) => {
      const ap = priorityUrls.has(a.url) ? 0 : 1;
      const bp = priorityUrls.has(b.url) ? 0 : 1;
      return ap - bp || a.title.localeCompare(b.title);
    });

    document.getElementById('modal-body').innerHTML = `
      <p style="color:var(--text-muted);font-size:13px;margin-bottom:12px">
        Select pages the AI should proactively link to when generating content for this client. Checked pages are injected into every post generation prompt.
      </p>
      <div style="display:flex;gap:8px;margin-bottom:12px;align-items:center">
        <input type="text" id="priority-search" placeholder="Filter pages..." style="flex:1" oninput="filterPriorityList(this.value)" />
        <button class="btn btn-sm btn-outline" onclick="selectAllPriority(true)">Select All</button>
        <button class="btn btn-sm btn-outline" onclick="selectAllPriority(false)">Clear All</button>
      </div>
      <div id="priority-page-list" class="priority-page-list">
        ${sorted.map(p => `
          <label class="priority-item${priorityUrls.has(p.url) ? ' is-priority' : ''}" data-title="${escHtml(p.title.toLowerCase())}">
            <input type="checkbox" class="priority-page-check" value="${escHtml(p.url)}" ${priorityUrls.has(p.url) ? 'checked' : ''} onchange="this.closest('.priority-item').classList.toggle('is-priority', this.checked)" />
            <div class="priority-item-info">
              <span class="priority-item-title">${escHtml(p.title)}</span>
              <span class="priority-item-url">${escHtml(p.url)}</span>
            </div>
          </label>`).join('')}
      </div>
      <div class="modal-footer">
        <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="savePriorityPages('${clientId}')">Save Priority Pages</button>
      </div>`;
  } catch (err) {
    document.getElementById('modal-body').innerHTML = `<div class="empty-state"><p style="color:var(--red)">${escHtml(err.message)}</p></div>`;
  }
}

function filterPriorityList(query) {
  const q = query.toLowerCase();
  document.querySelectorAll('.priority-item').forEach(el => {
    el.style.display = !q || el.dataset.title.includes(q) ? '' : 'none';
  });
}

function selectAllPriority(checked) {
  document.querySelectorAll('.priority-page-check').forEach(cb => {
    if (cb.closest('.priority-item').style.display !== 'none') {
      cb.checked = checked;
      cb.closest('.priority-item').classList.toggle('is-priority', checked);
    }
  });
}

async function savePriorityPages(clientId) {
  const checked = [...document.querySelectorAll('.priority-page-check:checked')].map(cb => cb.value);
  try {
    const res = await fetch(`/api/clients/${clientId}/priority-pages`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priorityUrls: checked })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    await loadClients();
    closeModal();
    showToast(`${data.count} priority pages saved — AI will proactively link to these.`, 'success');
  } catch (err) { showToast(`Error: ${err.message}`, 'error'); }
}

async function refreshSitemap(clientId, btn) {
  if (btn) { btn.textContent = '⏳ Fetching...'; btn.disabled = true; }
  try {
    const res = await fetch(`/api/clients/${clientId}/sitemap`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    showToast(`Sitemap synced — ${data.count} pages indexed.`, 'success');
    await loadClients();
  } catch (err) {
    showToast(`Sitemap error: ${err.message}`, 'error');
    if (btn) { btn.textContent = '🗺 Sitemap'; btn.disabled = false; }
  }
}

/* ── Modal ──────────────────────────────────────────────────────────────── */
function showModal(title, bodyHtml, size='normal') {
  document.getElementById('modal-title').textContent  = title;
  document.getElementById('modal-body').innerHTML     = bodyHtml;
  document.getElementById('modal-box').style.maxWidth = size==='large' ? '780px' : '520px';
  document.getElementById('modal-overlay').classList.remove('hidden');
}
function closeModal(event) {
  if (event && event.target !== document.getElementById('modal-overlay')) return;
  document.getElementById('modal-overlay').classList.add('hidden');
}

/* ── Toasts ─────────────────────────────────────────────────────────────── */
function showToast(msg, type='info') {
  const t = document.createElement('div');
  t.className = `toast toast-${type}`; t.textContent = msg;
  document.getElementById('toast-container').appendChild(t);
  setTimeout(() => t.remove(), 3800);
}

/* ── Helpers ────────────────────────────────────────────────────────────── */
function escHtml(s) {
  return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;');
}

function sanitizeHtml(html) {
  const ok = ['h1','h2','h3','h4','h5','h6','p','br','strong','em','b','i','u','s','ul','ol','li','blockquote','pre','code','a','span','div','article','section','hr','figure','figcaption','aside','header','footer','table','thead','tbody','tfoot','tr','th','td','img','script'];
  const d  = document.createElement('div'); d.innerHTML = html;
  d.querySelectorAll('style').forEach(el => el.remove());
  d.querySelectorAll('*').forEach(el => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'script') return; // keep schema scripts
    if (!ok.includes(tag)) { el.replaceWith(document.createTextNode(el.textContent)); return; }
    [...el.attributes].forEach(a => {
      const n = a.name.toLowerCase();
      if (n.startsWith('on')||n==='style'||((n==='href'||n==='src')&&/^javascript:/i.test(a.value))) el.removeAttribute(a.name);
    });
  });
  return d.innerHTML;
}

function statusBadge(status) {
  const map = { generated:['badge-blue','Generated'], draft:['badge-amber','Draft'], publish:['badge-green','Published'], scheduled:['badge-purple','Scheduled'] };
  const [cls,label] = map[status]||['badge-gray',status||'Unknown'];
  return `<span class="badge ${cls}">${label}</span>`;
}

function calStatusBadge(status) {
  const map = { pending:['badge-amber','Pending'], approved:['badge-blue','Approved'], rejected:['badge-gray','Rejected'], generating:['badge-indigo','Generating'], generated:['badge-green','Generated'], published:['badge-green','Published'] };
  const [cls,label] = map[status]||['badge-gray',status];
  return `<span class="badge ${cls}">${label}</span>`;
}

function formatDate(iso)     { return iso ? new Date(iso).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}) : ''; }
function formatDateTime(iso) { return iso ? new Date(iso).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}) : ''; }

/* ── Image Settings ──────────────────────────────────────────────────────── */
async function saveImageSettings() {
  const pexelsKey = document.getElementById('settings-pexels-key')?.value.trim();
  const falKey    = document.getElementById('settings-fal-key')?.value.trim();
  try {
    const res = await fetch('/api/settings/image-keys', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pexelsApiKey: pexelsKey, falApiKey: falKey })
    });
    if (!res.ok) throw new Error((await res.json()).error);
    if (document.getElementById('settings-pexels-key')) document.getElementById('settings-pexels-key').value = '';
    if (document.getElementById('settings-fal-key'))    document.getElementById('settings-fal-key').value    = '';
    showToast('Image settings saved!', 'success');
    loadSettings();
  } catch (err) { showToast(`Error: ${err.message}`, 'error'); }
}

/* ── Image Picker ────────────────────────────────────────────────────────── */
let _imgPickerTab = 'auto';
let _imgSelected  = null; // { url, thumb, source, credit, creditUrl, wpMediaId }

function openImagePicker(postIdOverride) {
  const post = postIdOverride ? null : currentPost;
  const postId = postIdOverride || currentPost?.id;
  if (!postId) return showToast('No post loaded.', 'error');

  const clientId = post?.clientId || currentPost?.clientId || document.getElementById('gen-client')?.value;
  const topic    = post?.topic    || currentPost?.topic    || document.getElementById('gen-topic')?.value || '';
  const keywords = post?.keywords || currentPost?.keywords || document.getElementById('gen-keywords')?.value || '';
  const primaryKw = keywords.split(',')[0].trim() || topic;

  // Pre-populate from existing post image
  const existing = post || currentPost;
  _imgSelected = existing?.featuredImageUrl ? {
    url: existing.featuredImageUrl, thumb: existing.featuredImageThumb || existing.featuredImageUrl,
    source: existing.featuredImageSource || 'pexels',
    credit: existing.featuredImageCredit || '', creditUrl: existing.featuredImageCreditUrl || ''
  } : null;

  showModal('🖼 Featured Image', imgPickerHtml(postId, clientId, primaryKw), 'large');
  switchImgTab('auto', postId, clientId, primaryKw);
}

function imgPickerHtml(postId, clientId, primaryKw) {
  return `
    <div class="img-picker-tabs">
      <button class="img-tab active" data-tab="auto"    onclick="switchImgTab('auto','${postId}','${clientId}','${escHtml(primaryKw)}')">Auto-Selected</button>
      <button class="img-tab" data-tab="pexels"  onclick="switchImgTab('pexels','${postId}','${clientId}','${escHtml(primaryKw)}')">Stock Photos</button>
      <button class="img-tab" data-tab="ai"      onclick="switchImgTab('ai','${postId}','${clientId}','${escHtml(primaryKw)}')">AI Generate</button>
      <button class="img-tab" data-tab="library" onclick="switchImgTab('library','${postId}','${clientId}','${escHtml(primaryKw)}')">WP Media</button>
      <button class="img-tab" data-tab="upload"  onclick="switchImgTab('upload','${postId}','${clientId}','${escHtml(primaryKw)}')">Upload</button>
    </div>
    <div id="img-picker-content" style="margin-top:14px;min-height:280px"></div>
    <div class="img-picker-footer">
      ${_imgSelected ? `<div class="img-selected-preview"><img src="${escHtml(_imgSelected.thumb||_imgSelected.url)}" alt="selected"/><span>Selected${_imgSelected.credit ? ` · Photo by ${escHtml(_imgSelected.credit)}` : ''}</span></div>` : '<div style="color:var(--text-muted);font-size:12px">No image selected</div>'}
      <div style="display:flex;gap:8px">
        ${_imgSelected ? `<button class="btn btn-sm btn-outline" style="color:var(--red)" onclick="clearFeaturedImage('${postId}')">Remove</button>` : ''}
        <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="confirmFeaturedImage('${postId}')" ${_imgSelected ? '' : 'disabled'}>Use This Image</button>
      </div>
    </div>`;
}

function switchImgTab(tab, postId, clientId, primaryKw) {
  _imgPickerTab = tab;
  document.querySelectorAll('.img-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  const el = document.getElementById('img-picker-content');
  if (!el) return;
  switch (tab) {
    case 'auto':    renderImgAutoTab(el, postId, clientId, primaryKw); break;
    case 'pexels':  renderImgPexelsTab(el, postId, primaryKw); break;
    case 'ai':      renderImgAiTab(el, postId, primaryKw); break;
    case 'library': renderImgLibraryTab(el, postId, clientId); break;
    case 'upload':  renderImgUploadTab(el, postId, clientId); break;
  }
}

function renderImgAutoTab(el, postId, clientId, primaryKw) {
  if (_imgSelected && _imgSelected.source !== 'ai') {
    el.innerHTML = `
      <div style="text-align:center">
        <img src="${escHtml(_imgSelected.thumb || _imgSelected.url)}" alt="auto-selected" class="img-preview-large"/>
        <p style="font-size:12px;color:var(--text-muted);margin-top:8px">Auto-selected from Pexels${_imgSelected.credit ? ` · Photo by <a href="${escHtml(_imgSelected.creditUrl||'#')}" target="_blank">${escHtml(_imgSelected.credit)}</a>` : ''}</p>
        <button class="btn btn-primary" style="margin-top:12px" onclick="confirmFeaturedImage('${postId}')">Use This Image</button>
        <button class="btn btn-outline" style="margin-top:12px;margin-left:8px" onclick="switchImgTab('pexels','${postId}','${clientId}','${escHtml(primaryKw)}')">Search for Different Photo</button>
      </div>`;
  } else {
    el.innerHTML = `
      <div class="empty-state">
        <p>No image auto-selected yet.</p>
        <p class="hint">Add a Pexels API key in Settings to enable automatic stock photo selection, or browse the Stock Photos tab.</p>
        <button class="btn btn-outline" style="margin-top:12px" onclick="switchImgTab('pexels','${postId}','${clientId}','${escHtml(primaryKw)}')">Browse Stock Photos</button>
      </div>`;
  }
}

async function renderImgPexelsTab(el, postId, query, page = 1) {
  el.innerHTML = `
    <div style="display:flex;gap:8px;margin-bottom:12px">
      <input id="pexels-query" class="form-control" type="text" value="${escHtml(query)}" placeholder="Search photos..." style="flex:1" onkeydown="if(event.key==='Enter')renderImgPexelsTab(document.getElementById('img-picker-content'),'${postId}',this.value)"/>
      <button class="btn btn-primary" onclick="renderImgPexelsTab(document.getElementById('img-picker-content'),'${postId}',document.getElementById('pexels-query').value)">Search</button>
    </div>
    <div id="pexels-grid" class="img-picker-grid"><div class="empty-state"><div class="spinner"></div><p>Searching...</p></div></div>`;
  const q = query?.trim() || '';
  if (!q) return;
  try {
    const res  = await fetch(`/api/images/pexels?query=${encodeURIComponent(q)}&page=${page}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    const grid = document.getElementById('pexels-grid');
    if (!grid) return;
    if (!data.photos?.length) { grid.innerHTML = '<div class="empty-state"><p>No photos found. Try a different keyword.</p></div>'; return; }
    grid.innerHTML = data.photos.map(p => `
      <div class="img-picker-card ${_imgSelected?.url === p.url ? 'selected' : ''}" onclick="selectImgCard(this,'${postId}',${JSON.stringify({url:p.url,thumb:p.thumb,source:'pexels',credit:p.credit,creditUrl:p.creditUrl}).replace(/'/g,"\\'")})" style="cursor:pointer">
        <img src="${escHtml(p.thumb)}" alt="${escHtml(p.credit)}" class="img-picker-thumb" loading="lazy"/>
        <div class="img-picker-credit">${escHtml(p.credit)}</div>
      </div>`).join('');
    if (data.totalResults > 12) {
      grid.insertAdjacentHTML('afterend', `<div style="display:flex;justify-content:center;gap:8px;margin-top:10px">
        ${page > 1 ? `<button class="btn btn-sm btn-outline" onclick="renderImgPexelsTab(document.getElementById('img-picker-content'),'${postId}',document.getElementById('pexels-query')?.value||'${escHtml(q)}',${page-1})">← Prev</button>` : ''}
        <span style="font-size:12px;color:var(--text-muted);align-self:center">Page ${page}</span>
        ${data.totalResults > page*12 ? `<button class="btn btn-sm btn-outline" onclick="renderImgPexelsTab(document.getElementById('img-picker-content'),'${postId}',document.getElementById('pexels-query')?.value||'${escHtml(q)}',${page+1})">Next →</button>` : ''}
      </div>`);
    }
  } catch (err) {
    const grid = document.getElementById('pexels-grid');
    if (grid) grid.innerHTML = `<div class="empty-state"><p style="color:var(--red)">${escHtml(err.message)}</p><p class="hint">Add your Pexels API key in Settings.</p></div>`;
  }
}

function renderImgAiTab(el, postId, primaryKw) {
  el.innerHTML = `
    <div class="form-group">
      <label>Image Description</label>
      <textarea id="ai-img-prompt" rows="3" class="form-control" placeholder="A professional photo of...">${escHtml('A professional photorealistic photograph for a blog post about ' + primaryKw + '. Bright, modern, business setting, no text.')}</textarea>
      <p style="font-size:12px;color:var(--text-muted);margin-top:4px">Be specific and descriptive. "photorealistic", "professional lighting", "studio quality" help produce better results.</p>
    </div>
    <button class="btn btn-primary" id="ai-gen-btn" onclick="runAiImageGenerate('${postId}')">✨ Generate with FAL.ai FLUX</button>
    <div id="ai-img-result" style="margin-top:16px"></div>`;
}

async function runAiImageGenerate(postId) {
  const prompt = document.getElementById('ai-img-prompt')?.value.trim();
  if (!prompt) return showToast('Enter an image description.', 'error');
  const btn = document.getElementById('ai-gen-btn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<div class="spinner" style="width:14px;height:14px;border-width:2px;display:inline-block;margin-right:6px"></div> Generating...'; }
  const resEl = document.getElementById('ai-img-result');
  if (resEl) resEl.innerHTML = '';
  try {
    const res  = await fetch('/api/images/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    if (resEl) resEl.innerHTML = `
      <img src="${escHtml(data.url)}" alt="AI generated" class="img-preview-large" style="cursor:pointer" onclick="selectImgCard(this,'${postId}',${JSON.stringify({url:data.url,thumb:data.url,source:'ai',credit:'FAL.ai FLUX',creditUrl:''}).replace(/'/g,"\\'")})"/>
      <p style="font-size:12px;color:var(--text-muted);margin-top:6px">Click image to select it, then click <strong>Use This Image</strong>.</p>`;
  } catch (err) {
    if (resEl) resEl.innerHTML = `<p style="color:var(--red);font-size:13px">${escHtml(err.message)}</p><p class="hint">Add your FAL.ai API key in Settings.</p>`;
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '✨ Generate with FAL.ai FLUX'; }
  }
}

async function renderImgLibraryTab(el, postId, clientId, page = 1) {
  el.innerHTML = `<div class="empty-state"><div class="spinner"></div><p>Loading WP Media Library...</p></div>`;
  try {
    const res  = await fetch(`/api/clients/${clientId}/wp-media?page=${page}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    if (!data.length) { el.innerHTML = '<div class="empty-state"><p>No images found in the WP media library.</p></div>'; return; }
    el.innerHTML = `
      <div class="img-picker-grid" id="library-grid">
        ${data.map(m => `
          <div class="img-picker-card ${_imgSelected?.url === m.url ? 'selected' : ''}" onclick="selectImgCard(this,'${postId}',${JSON.stringify({url:m.url,thumb:m.thumb,source:'wp-media',credit:'',creditUrl:'',wpMediaId:m.id}).replace(/'/g,"\\'")})" style="cursor:pointer">
            <img src="${escHtml(m.thumb)}" alt="${escHtml(m.title)}" class="img-picker-thumb" loading="lazy"/>
            ${m.title ? `<div class="img-picker-credit">${escHtml(m.title.substring(0,40))}</div>` : ''}
          </div>`).join('')}
      </div>
      <div style="display:flex;justify-content:center;gap:8px;margin-top:10px">
        ${page > 1 ? `<button class="btn btn-sm btn-outline" onclick="renderImgLibraryTab(document.getElementById('img-picker-content'),'${postId}','${clientId}',${page-1})">← Prev</button>` : ''}
        <span style="font-size:12px;color:var(--text-muted);align-self:center">Page ${page}</span>
        ${data.length === 20 ? `<button class="btn btn-sm btn-outline" onclick="renderImgLibraryTab(document.getElementById('img-picker-content'),'${postId}','${clientId}',${page+1})">Next →</button>` : ''}
      </div>`;
  } catch (err) { el.innerHTML = `<div class="empty-state"><p style="color:var(--red)">${escHtml(err.message)}</p></div>`; }
}

function renderImgUploadTab(el, postId, clientId) {
  el.innerHTML = `
    <div style="text-align:center;padding:20px">
      <input type="file" id="img-upload-input" accept="image/*" style="display:none" onchange="previewUploadedImage(this,'${postId}','${clientId}')"/>
      <div id="img-upload-preview" class="img-upload-dropzone" onclick="document.getElementById('img-upload-input').click()">
        <svg viewBox="0 0 48 48" fill="none" width="40" height="40"><rect x="6" y="10" width="36" height="28" rx="4" stroke="currentColor" stroke-width="2"/><path d="M16 28l7-8 5 6 3-3 5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="18" cy="20" r="2" fill="currentColor"/></svg>
        <p style="margin-top:8px;font-size:13px;color:var(--text-muted)">Click to choose a JPG, PNG, or WebP image</p>
        <p style="font-size:11px;color:var(--text-muted)">Max 10 MB</p>
      </div>
      <div id="upload-status" style="margin-top:12px"></div>
    </div>`;
}

function previewUploadedImage(input, postId, clientId) {
  const file = input.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    const preview = document.getElementById('img-upload-preview');
    if (preview) preview.innerHTML = `<img src="${e.target.result}" style="max-width:100%;max-height:220px;border-radius:6px;cursor:pointer" onclick="document.getElementById('img-upload-input').click()"/><p style="font-size:12px;color:var(--text-muted);margin-top:6px">${escHtml(file.name)} (${(file.size/1024/1024).toFixed(1)} MB)</p>`;
    // Upload button
    const statusEl = document.getElementById('upload-status');
    if (statusEl) statusEl.innerHTML = `<button class="btn btn-primary" onclick="uploadImageFile('${postId}','${clientId}')">Upload to WordPress</button>`;
  };
  reader.readAsDataURL(file);
}

async function uploadImageFile(postId, clientId) {
  const input = document.getElementById('img-upload-input');
  const file  = input?.files?.[0];
  if (!file) return showToast('No file selected.', 'error');
  const statusEl = document.getElementById('upload-status');
  if (statusEl) statusEl.innerHTML = '<div class="spinner" style="display:inline-block;width:16px;height:16px;border-width:2px"></div> Uploading to WordPress...';
  const formData = new FormData();
  formData.append('image', file);
  try {
    const res  = await fetch(`/api/clients/${clientId}/wp-media/upload`, { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    // Use local preview URL as thumb; the WP media ID ensures correct linking on publish
    const thumbUrl = URL.createObjectURL(file);
    _imgSelected = { url: thumbUrl, thumb: thumbUrl, source: 'wp-media', credit: '', creditUrl: '', wpMediaId: data.id };
    // Save to post immediately since we have the WP media ID
    await fetch(`/api/posts/${postId}/featured-image`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ..._imgSelected, featuredMediaId: data.id })
    });
    if (currentPost && currentPost.id === postId) Object.assign(currentPost, { featuredImageUrl: _imgSelected.url, featuredImageThumb: _imgSelected.thumb, featuredImageSource: 'wp-media', featuredMediaId: data.id });
    closeModal();
    updateImgPreviewBanner();
    showToast('Image uploaded to WordPress and set as featured image!', 'success');
  } catch (err) {
    if (statusEl) statusEl.innerHTML = `<p style="color:var(--red)">${escHtml(err.message)}</p>`;
  }
}

function selectImgCard(cardEl, postId, imgData) {
  document.querySelectorAll('.img-picker-card').forEach(c => c.classList.remove('selected'));
  cardEl.classList.add('selected');
  _imgSelected = typeof imgData === 'string' ? JSON.parse(imgData) : imgData;
  // Update footer preview
  const footer = document.querySelector('.img-picker-footer div:first-child');
  if (footer && _imgSelected) {
    footer.innerHTML = `<div class="img-selected-preview"><img src="${escHtml(_imgSelected.thumb||_imgSelected.url)}" alt="selected"/><span>Selected${_imgSelected.credit ? ` · Photo by ${escHtml(_imgSelected.credit)}` : ''}</span></div>`;
  }
  // Enable confirm button
  const confirmBtn = document.querySelector('.img-picker-footer .btn-primary');
  if (confirmBtn) confirmBtn.removeAttribute('disabled');
}

async function confirmFeaturedImage(postId) {
  if (!_imgSelected) return;
  try {
    const res = await fetch(`/api/posts/${postId}/featured-image`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        featuredImageUrl:       _imgSelected.url,
        featuredImageThumb:     _imgSelected.thumb || _imgSelected.url,
        featuredImageSource:    _imgSelected.source || 'manual',
        featuredImageCredit:    _imgSelected.credit || '',
        featuredImageCreditUrl: _imgSelected.creditUrl || '',
        ..._imgSelected.wpMediaId && { featuredMediaId: _imgSelected.wpMediaId }
      })
    });
    if (!res.ok) throw new Error((await res.json()).error);
    if (currentPost && currentPost.id === postId) {
      Object.assign(currentPost, {
        featuredImageUrl:   _imgSelected.url,
        featuredImageThumb: _imgSelected.thumb || _imgSelected.url,
        featuredImageSource: _imgSelected.source,
        featuredImageCredit: _imgSelected.credit || ''
      });
    }
    closeModal();
    updateImgPreviewBanner();
    showToast('Featured image set! It will be uploaded to WordPress when you publish.', 'success');
  } catch (err) { showToast(`Error: ${err.message}`, 'error'); }
}

async function clearFeaturedImage(postId) {
  await fetch(`/api/posts/${postId}/featured-image`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ featuredImageUrl: '', featuredImageThumb: '', featuredImageSource: '', featuredImageCredit: '' })
  });
  if (currentPost && currentPost.id === postId) {
    currentPost.featuredImageUrl = ''; currentPost.featuredImageThumb = ''; currentPost.featuredMediaId = null;
  }
  _imgSelected = null;
  closeModal();
  updateImgPreviewBanner();
  showToast('Featured image removed.', 'success');
}

function updateImgPreviewBanner() {
  const btn = document.getElementById('image-picker-btn');
  if (!btn) return;
  if (currentPost?.featuredImageUrl) {
    btn.style.backgroundImage = `url(${currentPost.featuredImageThumb || currentPost.featuredImageUrl})`;
    btn.style.backgroundSize  = 'cover';
    btn.style.backgroundPosition = 'center';
    btn.innerHTML = '🖼 Change Image';
    btn.style.color = '#fff';
    btn.style.textShadow = '0 1px 3px rgba(0,0,0,.6)';
    btn.style.border = '2px solid var(--accent)';
  } else {
    btn.style.backgroundImage = '';
    btn.style.border = '';
    btn.style.color  = '';
    btn.style.textShadow = '';
    btn.innerHTML = '🖼 Image';
  }
}
