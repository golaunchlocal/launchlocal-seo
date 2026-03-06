require('dotenv').config();
const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const axios = require('axios');
const cron = require('node-cron');
const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
const xml2js = require('xml2js');
const multer = require('multer');

const app = express();
app.use(express.json());
app.use(express.static('public'));

const DATA_FILE = path.join(__dirname, 'data.json');
const runningAutopilot = new Set(); // prevent concurrent runs per client

function loadData() {
  if (!fs.existsSync(DATA_FILE)) return { clients: [], posts: [], calendar: [] };
  try {
    const d = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (!d.calendar) d.calendar = [];
    return d;
  } catch { return { clients: [], posts: [], calendar: [] }; }
}
function saveData(data) { fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2)); }

const GSC_KEY_FILE = path.join(__dirname, 'gsc-key.json');

// ── GSC helpers ───────────────────────────────────────────────────────────────

function getGscKeyData() {
  if (!fs.existsSync(GSC_KEY_FILE)) return null;
  try { return JSON.parse(fs.readFileSync(GSC_KEY_FILE, 'utf8')); } catch { return null; }
}

async function fetchGscData(property) {
  const keyData = getGscKeyData();
  if (!keyData) throw new Error('Google Service Account key not configured');
  const auth = new google.auth.GoogleAuth({
    credentials: keyData,
    scopes: ['https://www.googleapis.com/auth/webmasters.readonly']
  });
  const sc = google.searchconsole({ version: 'v1', auth });
  const endDate   = new Date();
  const startDate = new Date(); startDate.setDate(startDate.getDate() - 90);
  const fmt = d => d.toISOString().split('T')[0];

  const r = await sc.searchanalytics.query({
    siteUrl: property,
    requestBody: {
      startDate: fmt(startDate), endDate: fmt(endDate),
      dimensions: ['query'], rowLimit: 500
    }
  });
  const rows = r.data.rows || [];

  const topQueries         = rows.sort((a, b) => b.impressions - a.impressions).slice(0, 25)
    .map(({ keys, impressions, clicks, position, ctr }) => ({ query: keys[0], impressions, clicks, position: Math.round(position * 10) / 10, ctr: Math.round(ctr * 1000) / 10 }));
  const quickWins          = rows.filter(r => r.position >= 4 && r.position <= 20 && r.impressions >= 50)
    .sort((a, b) => b.impressions - a.impressions).slice(0, 20)
    .map(({ keys, impressions, clicks, position, ctr }) => ({ query: keys[0], impressions, clicks, position: Math.round(position * 10) / 10, ctr: Math.round(ctr * 1000) / 10 }));
  const lowCtrOpportunities = rows.filter(r => r.impressions >= 100 && r.ctr < 0.03)
    .sort((a, b) => b.impressions - a.impressions).slice(0, 20)
    .map(({ keys, impressions, clicks, position, ctr }) => ({ query: keys[0], impressions, clicks, position: Math.round(position * 10) / 10, ctr: Math.round(ctr * 1000) / 10 }));

  return { topQueries, quickWins, lowCtrOpportunities, cachedAt: new Date().toISOString() };
}

// ── Sitemap helpers ───────────────────────────────────────────────────────────

function slugToTitle(url) {
  const slug = (url || '').replace(/\/$/, '').split('/').pop() || '';
  return slug.replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

async function fetchAndParseSitemap(siteUrl) {
  const base = siteUrl.replace(/\/$/, '');
  const candidates = [`${base}/wp-sitemap.xml`, `${base}/sitemap_index.xml`, `${base}/sitemap.xml`];

  let xml = null;
  for (const url of candidates) {
    try {
      const r = await axios.get(url, { timeout: 10000, headers: { 'User-Agent': 'LaunchLocalSEO/1.0' } });
      if (r.status === 200 && (r.data.includes('<urlset') || r.data.includes('<sitemapindex'))) { xml = r.data; break; }
    } catch { continue; }
  }
  if (!xml) throw new Error('No sitemap found at standard WordPress locations');

  const parsed = await xml2js.parseStringPromise(xml, { explicitArray: false });

  let allUrls = [];

  if (parsed.sitemapindex) {
    // Follow ALL sub-sitemaps to capture posts, pages, custom post types
    const sitemaps = [].concat(parsed.sitemapindex.sitemap || []);
    for (const sm of sitemaps.slice(0, 10)) { // cap at 10 sub-sitemaps
      if (!sm.loc) continue;
      try {
        const r2 = await axios.get(sm.loc, { timeout: 10000, headers: { 'User-Agent': 'LaunchLocalSEO/1.0' } });
        const parsed2 = await xml2js.parseStringPromise(r2.data, { explicitArray: false });
        const subUrls = [].concat(parsed2.urlset?.url || []);
        allUrls.push(...subUrls);
      } catch { continue; }
    }
  } else {
    allUrls = [].concat(parsed.urlset?.url || []);
  }

  return allUrls.slice(0, 300).map(u => ({
    url: u.loc || '',
    title: u['news:news']?.['news:title'] || u['image:image']?.['image:title'] || slugToTitle(u.loc || '')
  })).filter(u => u.url && u.title);
}

// ── Brand DNA helpers ─────────────────────────────────────────────────────────

function buildBrandDnaContext(client) {
  const dna = client.brandDna || {};
  return [
    dna.companyDescription && `Company: ${dna.companyDescription}`,
    dna.productsServices   && `Products/Services: ${dna.productsServices}`,
    dna.targetPersonas     && `Target Audience: ${dna.targetPersonas}`,
    dna.brandVoice         && `Brand Voice: ${dna.brandVoice}`,
    dna.usps               && `Key USPs: ${dna.usps}`,
    dna.contentPillars     && `Content Pillars: ${dna.contentPillars}`,
    dna.competitors        && `Competitors (differentiate from): ${dna.competitors}`,
    dna.mustMention        && `Always reference: ${dna.mustMention}`,
    dna.avoidTopics        && `Never cover: ${dna.avoidTopics}`,
    dna.geographicFocus    && `Geographic Focus: ${dna.geographicFocus}`
  ].filter(Boolean).join('\n');
}

// ── Enhanced prompt factory (bakes in E-E-A-T + GEO from claude-seo skills) ──

function buildGeneratePrompt(topic, keywords, tone, wordCount, dnaContext, calItem, priorityLinks = []) {
  const supportingLink = calItem?.supportingPage
    ? `\n━━ PRIMARY SUPPORTING PAGE LINK (REQUIRED) ━━\nThis post must include at least one contextually natural link to:\n  URL: ${calItem.supportingPage}\n  Anchor text keyword: "${calItem.keywordToBoost || calItem.supportingPageTitle || 'this page'}"\nPlace this link where it reads naturally — do NOT force it. Use the exact URL: <a href="${calItem.supportingPage}">[anchor text using the keyword above]</a>\n`
    : '';
  const prioritySection = priorityLinks.length ? `\n━━ INTERNAL LINKING (PRIORITY PAGES) ━━\nProactively link to these high-value pages where contextually relevant. Use natural anchor text — do NOT force links.\n${priorityLinks.map(p => `• ${p.title} — ${p.url}`).join('\n')}\nWhen linking, use the exact URL directly: <a href="${'[url]'}">[natural anchor text]</a>\n` : '';
  return `You are a senior SEO content strategist and copywriter. Write a comprehensive, SEO-optimized WordPress blog post that ranks in both traditional search AND AI-powered search (Google AI Overviews, ChatGPT, Perplexity).

REQUIREMENTS:
- Topic: ${topic}
- Focus Keywords: ${keywords}
- Writing Tone: ${tone}
- Content Type: ${calItem?.contentType || 'Blog Post'}
- Search Intent: ${calItem?.searchIntent || 'Informational'}
- Target Length: ~${wordCount} words${dnaContext ? `\n\nCLIENT BRAND CONTEXT:\n${dnaContext}` : ''}${calItem?.contentAngle ? `\n- Content Angle: ${calItem.contentAngle}` : ''}${calItem?.eeatFocus ? `\n- E-E-A-T Focus: ${calItem.eeatFocus}` : ''}

OUTPUT FORMAT (HTML only, no markdown code blocks):
Line 1: <!-- META: [150-160 char meta description with primary keyword] -->
Line 2: <!-- SLUG: [seo-friendly-slug] -->
Line 3: <!-- EXCERPT: [2-3 sentence excerpt] -->
Then: Full blog post HTML

━━ E-E-A-T REQUIREMENTS (from Google's quality guidelines) ━━
• EXPERIENCE: Include at least 2-3 specific statistics or data points with numbers
• EXPERTISE: Demonstrate subject knowledge through specific, actionable recommendations (not vague advice)
• AUTHORITATIVENESS: Use "According to [source type]..." or "Research shows..." phrasing at least once
• TRUSTWORTHINESS: Include a direct definition block using "X is..." or "X refers to..." pattern

━━ GEO REQUIREMENTS (for AI Overview & AI search visibility) ━━
• ANSWER-FIRST: Open with a direct, quotable answer/value statement in the first 40-60 words
• PASSAGES: Write self-contained answer blocks of 134-167 words (optimal for AI citation)
• QUESTION HEADINGS: Use at least 2 H2s phrased as questions (e.g. "What Is...", "How Does...", "Why Should...")
• COMPARISON: Include at least one <table> or structured comparison list
• BOLD: Use <strong> on key terms and statistics throughout

━━ SEO STRUCTURE ━━
• <h1>: Compelling title with primary keyword near the start
• Opening: Hook reader AND provide direct answer (answer-first pattern)
• H1→H2→H3 hierarchy, 4-6 H2 sections
• Primary keyword in: title, first 100 words, 2+ H2s, conclusion
• Keyword density 0.5-2.5%, use semantic variations
• Include <ul> or <ol> list where it adds value
• Conclude with specific, relevant CTA (not generic "contact us")
• Where an internal link helps, use: <a href="#internal-link-[topic]">[anchor text]</a>
${supportingLink}${prioritySection}
Write ONLY the HTML content now:`;
}

// ── Schema.org BlogPosting JSON-LD generator (from seo-schema skill) ─────────

function generateBlogSchema(post, client) {
  const today = new Date().toISOString().split('T')[0];
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.metaDescription,
    keywords: post.keywords,
    datePublished: today,
    dateModified: today,
    author: { '@type': 'Organization', name: client?.name || '' },
    publisher: { '@type': 'Organization', name: client?.name || '' },
    ...(client?.siteUrl && post.slug && { url: `${client.siteUrl}/${post.slug}/` })
  };
  return `\n<script type="application/ld+json">\n${JSON.stringify(schema, null, 2)}\n</script>`;
}

// ── Parse generated content metadata ─────────────────────────────────────────

function parseGeneratedContent(fullContent, topic, keywords, client) {
  const metaMatch    = fullContent.match(/<!--\s*META:\s*(.*?)\s*-->/);
  const slugMatch    = fullContent.match(/<!--\s*SLUG:\s*(.*?)\s*-->/);
  const excerptMatch = fullContent.match(/<!--\s*EXCERPT:\s*([\s\S]*?)\s*-->/);
  const titleMatch   = fullContent.match(/<h1[^>]*>(.*?)<\/h1>/i);

  const metaDescription = metaMatch?.[1] || '';
  const slug    = slugMatch?.[1] || topic.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
  const excerpt = excerptMatch?.[1]?.trim() || metaDescription;
  const title   = titleMatch?.[1]?.replace(/<[^>]+>/g, '') || topic;

  const bodyText  = fullContent.replace(/<[^>]+>/g, '').toLowerCase();
  const wordTotal = bodyText.split(/\s+/).filter(Boolean).length;
  const primaryKw = keywords.split(',')[0].trim().toLowerCase();
  const kwCount   = (bodyText.match(new RegExp(primaryKw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
  const kwDensity = wordTotal > 0 ? ((kwCount / wordTotal) * 100).toFixed(1) : '0.0';

  return { title, metaDescription, slug, excerpt, wordCount: wordTotal, kwDensity };
}

// ── Non-streaming generate (used by autopilot cron) ──────────────────────────

async function generatePostSync(client, topic, keywords, tone, length, calItem) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('No Anthropic API key configured');
  const anthropic  = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const wordCount  = { short: 600, medium: 1200, long: 2000 }[length] || 1200;
  const dnaContext = buildBrandDnaContext(client);
  const prompt     = buildGeneratePrompt(topic, keywords, tone, wordCount, dnaContext, calItem, client.priorityPages || []);

  const message = await anthropic.messages.create({
    model: 'claude-sonnet-4-6', max_tokens: 4096,
    messages: [{ role: 'user', content: prompt }]
  });

  const fullContent = message.content[0].text;
  const meta        = parseGeneratedContent(fullContent, topic, keywords, client);
  const schema      = generateBlogSchema({ ...meta, keywords }, client);
  const contentWithSchema = fullContent + schema;

  const data = loadData();
  const post = {
    id: Date.now().toString(),
    ...meta,
    content: contentWithSchema,
    topic, keywords, tone, length,
    clientId: client.id, clientName: client.name,
    categories: [], tags: [],
    status: 'generated', autopilot: true,
    createdAt: new Date().toISOString()
  };
  data.posts.unshift(post);
  saveData(data);

  // Auto-select Pexels featured image
  try {
    const primaryKw = keywords.split(',')[0].trim();
    const photo = await searchPexels(primaryKw || topic);
    if (photo) {
      const idx2 = data.posts.findIndex(p => p.id === post.id);
      if (idx2 !== -1) {
        Object.assign(data.posts[idx2], {
          featuredImageUrl: photo.url, featuredImageThumb: photo.thumb,
          featuredImageSource: 'pexels', featuredImageCredit: photo.credit,
          featuredImageCreditUrl: photo.creditUrl
        });
        Object.assign(post, data.posts[idx2]);
        saveData(data);
      }
    }
  } catch { /* non-fatal */ }

  return post;
}

async function generateTopicIdea(client) {
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const data = loadData();
  const recent = data.posts.filter(p => p.clientId === client.id).slice(0, 10).map(p => `- ${p.title}`).join('\n');
  const dna    = buildBrandDnaContext(client);

  const message = await anthropic.messages.create({
    model: 'claude-sonnet-4-6', max_tokens: 256,
    messages: [{ role: 'user', content: `Based on this client's brand DNA, suggest ONE high-value SEO blog post topic not recently covered.\n\nBRAND DNA:\n${dna || 'General business blog'}\n\nRECENT POSTS:\n${recent || 'None yet'}\n\nReturn ONLY valid JSON: {"topic":"...","keywords":"primary, secondary1, secondary2","rationale":"..."}` }]
  });
  const json = message.content[0].text.match(/\{[\s\S]*\}/);
  return JSON.parse(json[0]);
}

// ── Autopilot helpers ─────────────────────────────────────────────────────────

function calculateNextRun(autopilot) {
  const { frequency, dayOfWeek = '1', timeOfDay = '09:00' } = autopilot;
  const [h, m] = timeOfDay.split(':').map(Number);
  const now  = new Date();
  const next = new Date(now);
  next.setSeconds(0); next.setMilliseconds(0);

  if (frequency === 'daily') {
    next.setDate(next.getDate() + 1);
    next.setHours(h, m);
  } else if (frequency === 'weekly' || frequency === 'biweekly') {
    const target = parseInt(dayOfWeek);
    let days = (target - now.getDay() + 7) % 7 || (frequency === 'biweekly' ? 14 : 7);
    if (frequency === 'biweekly' && days < 14) days += 7;
    next.setDate(next.getDate() + days);
    next.setHours(h, m);
  } else { // monthly
    next.setMonth(next.getMonth() + 1);
    next.setHours(h, m);
  }
  return next.toISOString();
}

async function runAutopilot(client) {
  console.log(`[AUTOPILOT] Running for: ${client.name}`);
  const data    = loadData();
  const autopilot = client.autopilot;

  // Find next approved calendar item
  const nextItem = data.calendar
    .filter(i => i.clientId === client.id && i.status === 'approved')
    .sort((a, b) => new Date(a.suggestedDate) - new Date(b.suggestedDate))[0];

  let topic, keywords, calItem = null;
  if (nextItem) {
    topic = nextItem.title; keywords = nextItem.keywords; calItem = nextItem;
    const ci = data.calendar.findIndex(i => i.id === nextItem.id);
    data.calendar[ci].status = 'generating';
    saveData(data);
  } else {
    const idea = await generateTopicIdea(client);
    topic = idea.topic; keywords = idea.keywords;
  }

  const post = await generatePostSync(client, topic, keywords, autopilot.defaultTone || 'Professional', autopilot.defaultLength || 'medium', calItem);

  const freshData = loadData();
  if (calItem) {
    const ci = freshData.calendar.findIndex(i => i.id === calItem.id);
    if (ci !== -1) { freshData.calendar[ci].status = 'generated'; freshData.calendar[ci].postId = post.id; }
  }

  if (autopilot.autoPublish) {
    const wpClient = freshData.clients.find(c => c.id === client.id);
    try {
      // Upload featured image to WP if available
      let featuredMediaId = post.featuredMediaId || null;
      if (post.featuredImageUrl && !featuredMediaId) {
        try {
          const slug = post.slug || 'blog-post';
          featuredMediaId = await uploadImageToWp(post.featuredImageUrl, `${slug}-featured.jpg`, wpClient);
          const pi2 = freshData.posts.findIndex(p => p.id === post.id);
          freshData.posts[pi2].featuredMediaId = featuredMediaId;
        } catch (imgErr) { console.warn('[AUTOPILOT] Image upload failed:', imgErr.message); }
      }
      const wpPost = await publishToWordPress(post, wpClient, 'publish', featuredMediaId);
      const pi = freshData.posts.findIndex(p => p.id === post.id);
      Object.assign(freshData.posts[pi], { status: 'publish', wpPostId: wpPost.id, wpPostUrl: wpPost.link, publishedAt: new Date().toISOString(), publishedTo: wpClient.name });
      console.log(`[AUTOPILOT] Published: "${post.title}"`);
    } catch (err) {
      console.error(`[AUTOPILOT] Publish failed: ${err.message}`);
    }
  }

  const ci = freshData.clients.findIndex(c => c.id === client.id);
  Object.assign(freshData.clients[ci].autopilot, {
    lastRun: new Date().toISOString(),
    nextRun: calculateNextRun(autopilot),
    postsGenerated: (autopilot.postsGenerated || 0) + 1
  });
  saveData(freshData);
}

// ── Clients ───────────────────────────────────────────────────────────────────

app.get('/api/clients', (req, res) => res.json(loadData().clients));

app.post('/api/clients', (req, res) => {
  const data = loadData();
  const client = {
    id: Date.now().toString(), createdAt: new Date().toISOString(),
    name: req.body.name, siteUrl: req.body.siteUrl.replace(/\/$/, ''),
    username: req.body.username, appPassword: req.body.appPassword,
    niche: req.body.niche || '', targetAudience: req.body.targetAudience || '',
    brandDna: {}, autopilot: { enabled: false, frequency: 'weekly', dayOfWeek: '1', timeOfDay: '09:00', autoPublish: false, defaultTone: 'Professional', defaultLength: 'medium', postsGenerated: 0, lastRun: null, nextRun: null }
  };
  data.clients.push(client);
  saveData(data);
  res.json(client);
});

app.put('/api/clients/:id', (req, res) => {
  const data = loadData();
  const idx = data.clients.findIndex(c => c.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Client not found' });
  data.clients[idx] = { ...data.clients[idx], ...req.body };
  saveData(data);
  res.json(data.clients[idx]);
});

app.delete('/api/clients/:id', (req, res) => {
  const data = loadData();
  data.clients = data.clients.filter(c => c.id !== req.params.id);
  saveData(data);
  res.json({ success: true });
});

app.post('/api/clients/:id/test', async (req, res) => {
  const client = loadData().clients.find(c => c.id === req.params.id);
  if (!client) return res.status(404).json({ error: 'Client not found' });
  try {
    const creds = Buffer.from(`${client.username}:${client.appPassword}`).toString('base64');
    const r = await axios.get(`${client.siteUrl}/wp-json/wp/v2/users/me`, { headers: { Authorization: `Basic ${creds}` }, timeout: 8000 });
    res.json({ success: true, user: r.data.name });
  } catch (err) { res.status(400).json({ error: err.response?.data?.message || err.message }); }
});

// Brand DNA
app.put('/api/clients/:id/brand-dna', (req, res) => {
  const data = loadData();
  const idx  = data.clients.findIndex(c => c.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Client not found' });
  data.clients[idx].brandDna = req.body;
  saveData(data);
  res.json(data.clients[idx]);
});

// Autopilot settings
app.put('/api/clients/:id/autopilot', (req, res) => {
  const data = loadData();
  const idx  = data.clients.findIndex(c => c.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Client not found' });
  const existing = data.clients[idx].autopilot || {};
  const updated  = { ...existing, ...req.body };
  // Set initial nextRun when enabling
  if (req.body.enabled && !existing.enabled) updated.nextRun = calculateNextRun(updated);
  data.clients[idx].autopilot = updated;
  saveData(data);
  res.json(data.clients[idx]);
});

// WordPress Data
app.get('/api/clients/:id/wp-data', async (req, res) => {
  const client = loadData().clients.find(c => c.id === req.params.id);
  if (!client) return res.status(404).json({ error: 'Client not found' });
  const creds   = Buffer.from(`${client.username}:${client.appPassword}`).toString('base64');
  const headers = { Authorization: `Basic ${creds}` };
  const base    = `${client.siteUrl}/wp-json/wp/v2`;
  try {
    const [cat, tag, posts] = await Promise.all([
      axios.get(`${base}/categories?per_page=100`, { headers, timeout: 10000 }),
      axios.get(`${base}/tags?per_page=100`,       { headers, timeout: 10000 }),
      axios.get(`${base}/posts?per_page=50&status=publish&_fields=id,title,link,slug`, { headers, timeout: 10000 })
    ]);
    res.json({
      categories: cat.data.map(c => ({ id: c.id, name: c.name, count: c.count })),
      tags:       tag.data.map(t => ({ id: t.id, name: t.name, count: t.count })),
      posts:      posts.data.map(p => ({ id: p.id, title: p.title.rendered, link: p.link, slug: p.slug }))
    });
  } catch (err) { res.status(500).json({ error: err.response?.data?.message || err.message }); }
});

// ── Settings ──────────────────────────────────────────────────────────────────

app.get('/api/settings', (req, res) => res.json({ hasApiKey: !!process.env.ANTHROPIC_API_KEY }));

app.post('/api/settings/apikey', (req, res) => {
  const { apiKey } = req.body;
  if (!apiKey || !apiKey.startsWith('sk-')) return res.status(400).json({ error: 'Invalid API key format' });
  let env = fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8') : '';
  env = `ANTHROPIC_API_KEY=${apiKey}\n` + env.replace(/^ANTHROPIC_API_KEY=.*/m, '').trim();
  fs.writeFileSync('.env', env.trim() + '\n');
  process.env.ANTHROPIC_API_KEY = apiKey;
  res.json({ success: true });
});

// ── GSC Key Settings ──────────────────────────────────────────────────────────

app.post('/api/settings/gsc-key', (req, res) => {
  const { keyJson } = req.body;
  if (!keyJson) return res.status(400).json({ error: 'No key provided' });
  let parsed;
  try { parsed = JSON.parse(keyJson); } catch { return res.status(400).json({ error: 'Invalid JSON' }); }
  if (!parsed.client_email || !parsed.private_key) return res.status(400).json({ error: 'Not a valid service account JSON (missing client_email or private_key)' });
  fs.writeFileSync(GSC_KEY_FILE, JSON.stringify(parsed, null, 2));
  res.json({ success: true, email: parsed.client_email });
});

app.get('/api/settings/gsc-status', (req, res) => {
  const key = getGscKeyData();
  if (!key) return res.json({ configured: false });
  res.json({ configured: true, email: key.client_email });
});

// ── Image Settings ────────────────────────────────────────────────────────────

const imageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

function getImageSettings() {
  const data = loadData();
  return data.settings || {};
}

app.get('/api/settings/image-status', (req, res) => {
  const s = getImageSettings();
  res.json({ hasPexelsKey: !!s.pexelsApiKey, hasFalKey: !!s.falApiKey });
});

app.post('/api/settings/image-keys', (req, res) => {
  const { pexelsApiKey, falApiKey } = req.body;
  const data = loadData();
  if (!data.settings) data.settings = {};
  if (pexelsApiKey !== undefined) data.settings.pexelsApiKey = pexelsApiKey.trim();
  if (falApiKey !== undefined)    data.settings.falApiKey    = falApiKey.trim();
  saveData(data);
  res.json({ success: true });
});

// ── Image Helpers ─────────────────────────────────────────────────────────────

async function searchPexels(query) {
  const s = getImageSettings();
  if (!s.pexelsApiKey) return null;
  try {
    const res = await axios.get('https://api.pexels.com/v1/search', {
      params: { query, per_page: 1, orientation: 'landscape' },
      headers: { Authorization: s.pexelsApiKey }, timeout: 8000
    });
    const photo = res.data.photos?.[0];
    if (!photo) return null;
    return {
      url:       photo.src.large2x || photo.src.large,
      thumb:     photo.src.medium,
      credit:    photo.photographer,
      creditUrl: photo.url
    };
  } catch { return null; }
}

async function uploadImageToWp(imageUrl, filename, wpClient) {
  const creds  = Buffer.from(`${wpClient.username}:${wpClient.appPassword}`).toString('base64');
  const imgRes = await axios.get(imageUrl, { responseType: 'arraybuffer', timeout: 30000 });
  const buf    = Buffer.from(imgRes.data);
  const mime   = imgRes.headers['content-type']?.split(';')[0] || 'image/jpeg';
  const r = await axios.post(`${wpClient.siteUrl}/wp-json/wp/v2/media`, buf, {
    headers: {
      Authorization: `Basic ${creds}`,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Type': mime,
      'Content-Length': buf.length
    }, timeout: 30000, maxContentLength: Infinity, maxBodyLength: Infinity
  });
  return r.data.id;
}

async function uploadImageToWpFromBuffer(buf, mime, filename, wpClient) {
  const creds = Buffer.from(`${wpClient.username}:${wpClient.appPassword}`).toString('base64');
  const r = await axios.post(`${wpClient.siteUrl}/wp-json/wp/v2/media`, buf, {
    headers: {
      Authorization: `Basic ${creds}`,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Type': mime,
      'Content-Length': buf.length
    }, timeout: 30000, maxContentLength: Infinity, maxBodyLength: Infinity
  });
  return r.data.id;
}

// ── Image API Endpoints ───────────────────────────────────────────────────────

app.get('/api/images/pexels', async (req, res) => {
  const { query, page = 1 } = req.query;
  if (!query) return res.status(400).json({ error: 'query required' });
  const s = getImageSettings();
  if (!s.pexelsApiKey) return res.status(400).json({ error: 'Pexels API key not configured in Settings' });
  try {
    const r = await axios.get('https://api.pexels.com/v1/search', {
      params: { query, per_page: 12, page, orientation: 'landscape' },
      headers: { Authorization: s.pexelsApiKey }, timeout: 10000
    });
    res.json({
      photos: r.data.photos.map(p => ({
        id: p.id, url: p.src.large2x || p.src.large, thumb: p.src.medium,
        credit: p.photographer, creditUrl: p.url
      })),
      totalResults: r.data.total_results, page: Number(page)
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/images/generate', async (req, res) => {
  const { prompt } = req.body;
  if (!prompt) return res.status(400).json({ error: 'prompt required' });
  const s = getImageSettings();
  if (!s.falApiKey) return res.status(400).json({ error: 'FAL.ai API key not configured in Settings' });
  try {
    const r = await axios.post('https://fal.run/fal-ai/flux-pro/v1.1', {
      prompt, image_size: 'landscape_16_9', num_inference_steps: 28
    }, {
      headers: { Authorization: `Key ${s.falApiKey}`, 'Content-Type': 'application/json' },
      timeout: 90000
    });
    const imgUrl = r.data.images?.[0]?.url;
    if (!imgUrl) throw new Error('No image returned from FAL.ai');
    res.json({ url: imgUrl });
  } catch (err) { res.status(500).json({ error: err.response?.data?.detail || err.message }); }
});

app.get('/api/clients/:id/wp-media', async (req, res) => {
  const data   = loadData();
  const client = data.clients.find(c => c.id === req.params.id);
  if (!client) return res.status(404).json({ error: 'Client not found' });
  const page = req.query.page || 1;
  const creds = Buffer.from(`${client.username}:${client.appPassword}`).toString('base64');
  try {
    const r = await axios.get(`${client.siteUrl}/wp-json/wp/v2/media`, {
      params: { per_page: 20, page, media_type: 'image', orderby: 'date' },
      headers: { Authorization: `Basic ${creds}` }, timeout: 10000
    });
    res.json(r.data.map(m => ({
      id:    m.id,
      url:   m.source_url,
      thumb: m.media_details?.sizes?.medium?.source_url || m.source_url,
      title: m.title?.rendered || ''
    })));
  } catch (err) { res.status(500).json({ error: err.response?.data?.message || err.message }); }
});

app.post('/api/clients/:id/wp-media/upload', imageUpload.single('image'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file provided' });
  const data   = loadData();
  const client = data.clients.find(c => c.id === req.params.id);
  if (!client) return res.status(404).json({ error: 'Client not found' });
  try {
    const mediaId = await uploadImageToWpFromBuffer(
      req.file.buffer, req.file.mimetype,
      req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '-'),
      client
    );
    res.json({ success: true, id: mediaId });
  } catch (err) { res.status(500).json({ error: err.response?.data?.message || err.message }); }
});

app.put('/api/posts/:id/featured-image', (req, res) => {
  const data = loadData();
  const idx  = data.posts.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Post not found' });
  const { featuredImageUrl, featuredImageThumb, featuredImageSource, featuredImageCredit, featuredImageCreditUrl, featuredMediaId } = req.body;
  Object.assign(data.posts[idx], {
    featuredImageUrl, featuredImageThumb,
    featuredImageSource: featuredImageSource || 'manual',
    featuredImageCredit: featuredImageCredit || '',
    featuredImageCreditUrl: featuredImageCreditUrl || '',
    ...(featuredMediaId && { featuredMediaId })
  });
  saveData(data);
  res.json({ success: true, post: data.posts[idx] });
});

// ── GSC Data ──────────────────────────────────────────────────────────────────

app.get('/api/clients/:id/gsc', async (req, res) => {
  const data   = loadData();
  const client = data.clients.find(c => c.id === req.params.id);
  if (!client) return res.status(404).json({ error: 'Client not found' });
  if (!client.gscProperty) return res.status(400).json({ error: 'No GSC property configured for this client' });

  // Return cached data if <24h old
  const cacheAge = client.gscData?.cachedAt ? Date.now() - new Date(client.gscData.cachedAt).getTime() : Infinity;
  if (client.gscData && cacheAge < 24 * 60 * 60 * 1000 && !req.query.refresh) {
    return res.json(client.gscData);
  }

  try {
    const gscData = await fetchGscData(client.gscProperty);
    const idx = data.clients.findIndex(c => c.id === req.params.id);
    data.clients[idx].gscData = gscData;
    saveData(data);
    res.json(gscData);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Sitemap ───────────────────────────────────────────────────────────────────

app.get('/api/clients/:id/sitemap', (req, res) => {
  const data   = loadData();
  const client = data.clients.find(c => c.id === req.params.id);
  if (!client) return res.status(404).json({ error: 'Client not found' });
  res.json({
    pages: client.sitemapPages || [],
    fetchedAt: client.sitemapFetchedAt || null,
    priorityPages: client.priorityPages || []
  });
});

app.post('/api/clients/:id/sitemap', async (req, res) => {
  const data   = loadData();
  const idx    = data.clients.findIndex(c => c.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Client not found' });
  const client = data.clients[idx];
  if (!client.siteUrl) return res.status(400).json({ error: 'Client has no site URL' });

  try {
    const pages = await fetchAndParseSitemap(client.siteUrl);
    data.clients[idx].sitemapPages   = pages;
    data.clients[idx].sitemapFetchedAt = new Date().toISOString();
    saveData(data);
    res.json({ success: true, count: pages.length, pages });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/clients/:id/priority-pages', (req, res) => {
  const { priorityUrls = [] } = req.body;
  const data = loadData();
  const idx  = data.clients.findIndex(c => c.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Client not found' });
  const client = data.clients[idx];
  const urlSet = new Set(priorityUrls);
  // Build priority pages from sitemap entries that match the selected URLs
  data.clients[idx].priorityPages = (client.sitemapPages || []).filter(p => urlSet.has(p.url));
  saveData(data);
  res.json({ success: true, count: data.clients[idx].priorityPages.length, priorityPages: data.clients[idx].priorityPages });
});

// ── Generate (SSE streaming) ──────────────────────────────────────────────────

app.post('/api/generate', async (req, res) => {
  const { clientId, topic, keywords, tone, length, context: extra, calendarItemId } = req.body;
  if (!process.env.ANTHROPIC_API_KEY) return res.status(400).json({ error: 'Anthropic API key not configured. Go to Settings.' });

  const data      = loadData();
  const client    = data.clients.find(c => c.id === clientId);
  const calItem   = calendarItemId ? data.calendar.find(i => i.id === calendarItemId) : null;
  const wordCount = { short: 600, medium: 1200, long: 2000 }[length] || 1000;
  const dnaCtx    = buildBrandDnaContext(client);
  const extraCtx  = extra ? `Additional Instructions: ${extra}` : '';
  const fullDna   = [dnaCtx, extraCtx].filter(Boolean).join('\n');
  const priorityLinks = client?.priorityPages || [];

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  let fullContent = '';
  try {
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const stream    = anthropic.messages.stream({
      model: 'claude-sonnet-4-6', max_tokens: 4096,
      messages: [{ role: 'user', content: buildGeneratePrompt(topic, keywords, tone, wordCount, fullDna, calItem, priorityLinks) }]
    });

    stream.on('text', text => {
      fullContent += text;
      res.write(`data: ${JSON.stringify({ type: 'delta', text })}\n\n`);
    });
    await stream.finalMessage();

    const meta   = parseGeneratedContent(fullContent, topic, keywords, client);
    const schema = generateBlogSchema({ ...meta, keywords }, client);
    const contentWithSchema = fullContent + schema;

    const post = {
      id: Date.now().toString(),
      ...meta, content: contentWithSchema,
      topic, keywords, tone, length, clientId,
      clientName: client?.name || 'Unknown',
      categories: [], tags: [],
      status: 'generated',
      createdAt: new Date().toISOString(),
      ...(calItem && { calendarItemId: calItem.id })
    };

    data.posts.unshift(post);
    if (calItem) {
      const ci = data.calendar.findIndex(i => i.id === calItem.id);
      if (ci !== -1) { data.calendar[ci].status = 'generated'; data.calendar[ci].postId = post.id; }
    }
    saveData(data);

    // Auto-select Pexels featured image (non-blocking)
    try {
      const primaryKw = keywords.split(',')[0].trim();
      const photo = await searchPexels(primaryKw || topic);
      if (photo) {
        const idx2 = data.posts.findIndex(p => p.id === post.id);
        if (idx2 !== -1) {
          Object.assign(data.posts[idx2], {
            featuredImageUrl: photo.url, featuredImageThumb: photo.thumb,
            featuredImageSource: 'pexels', featuredImageCredit: photo.credit,
            featuredImageCreditUrl: photo.creditUrl
          });
          Object.assign(post, data.posts[idx2]);
          saveData(data);
        }
      }
    } catch { /* non-fatal */ }

    res.write(`data: ${JSON.stringify({ type: 'done', post })}\n\n`);
    res.end();
  } catch (err) {
    res.write(`data: ${JSON.stringify({ type: 'error', error: err.message })}\n\n`);
    res.end();
  }
});

// ── Calendar ──────────────────────────────────────────────────────────────────

app.get('/api/calendar', (req, res) => {
  const data = loadData();
  const { clientId } = req.query;
  let items = data.calendar;
  if (clientId) items = items.filter(i => i.clientId === clientId);
  res.json(items.sort((a, b) => new Date(a.suggestedDate) - new Date(b.suggestedDate)));
});

app.put('/api/calendar/:id', (req, res) => {
  const data = loadData();
  const idx  = data.calendar.findIndex(i => i.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Calendar item not found' });
  data.calendar[idx] = { ...data.calendar[idx], ...req.body };
  saveData(data);
  res.json(data.calendar[idx]);
});

app.delete('/api/calendar/:id', (req, res) => {
  const data = loadData();
  data.calendar = data.calendar.filter(i => i.id !== req.params.id);
  saveData(data);
  res.json({ success: true });
});

app.post('/api/calendar/generate', async (req, res) => {
  const { clientId, weeksAhead = 4, postsPerWeek = 2 } = req.body;
  if (!process.env.ANTHROPIC_API_KEY) return res.status(400).json({ error: 'API key not configured' });

  const data   = loadData();
  const client = data.clients.find(c => c.id === clientId);
  if (!client)  return res.status(404).json({ error: 'Client not found' });

  const dnaCtx = buildBrandDnaContext(client);
  const count  = Math.min(weeksAhead * postsPerWeek, 20);
  const startDate = new Date(); startDate.setDate(startDate.getDate() + 1);
  const recent = data.posts.filter(p => p.clientId === clientId).slice(0, 15).map(p => `- ${p.title}`).join('\n');
  const existingCalendar = data.calendar.filter(i => i.clientId === clientId && i.status !== 'rejected').map(i => `- ${i.title}`).join('\n');

  const freq = weeksAhead > 0 && postsPerWeek > 0 ? `${postsPerWeek} post(s) per week` : 'weekly';

  // Build GSC context if available
  const gsc = client.gscData;
  let gscContext = '';
  if (gsc && (gsc.quickWins?.length || gsc.lowCtrOpportunities?.length)) {
    const wins = (gsc.quickWins || []).slice(0, 10).map(q => `  "${q.query}" (pos ${q.position}, ${q.impressions} impressions)`).join('\n');
    const lowCtr = (gsc.lowCtrOpportunities || []).slice(0, 10).map(q => `  "${q.query}" (${q.impressions} impressions, ${q.ctr}% CTR)`).join('\n');
    gscContext = `\nGOOGLE SEARCH CONSOLE DATA (prioritize these real opportunities):\nQuick Wins — ranking positions 4-20, just need better content:\n${wins || 'None'}\n\nLow CTR Opportunities — high impressions but not getting clicked:\n${lowCtr || 'None'}\n`;
  }

  // Build sitemap context if available
  let sitemapContext = '';
  if (client.sitemapPages?.length) {
    const existing = client.sitemapPages.slice(0, 50).map(p => `  ${p.url}${p.title ? ` — ${p.title}` : ''}`).join('\n');
    sitemapContext = `\nEXISTING SITE CONTENT (${client.sitemapPages.length} pages indexed — avoid duplicating these topics):\n${existing}\n`;
  }

  const prompt = `You are a senior SEO content strategist. Generate a ${count}-item SEO content calendar using E-E-A-T principles and GEO (Generative Engine Optimization) for AI Overviews visibility.

CLIENT PROFILE:
${dnaCtx || 'General business blog — infer niche from available context'}
${gscContext}${sitemapContext}
PUBLISHED POSTS (avoid repeating these):
${recent || 'None yet'}

ALREADY PLANNED (avoid duplicates):
${existingCalendar || 'None'}

CALENDAR REQUIREMENTS:
1. Frequency: ${freq}, starting ${startDate.toISOString().split('T')[0]}
2. Mix content types: How-To Guides (35%), Listicles (25%), Thought Leadership (20%), Comparisons/vs pages (20%)
3. Mix search intents: Informational (50%), Commercial (30%), Transactional (20%)
4. Organize around content pillars/topic clusters for topical authority
5. Include GEO opportunity assessment for AI Overviews
6. Prioritize topics by: business value, search volume potential, and E-E-A-T defensibility
7. Apply keyword gap thinking: include foundational pillar pages AND supporting cluster content

Return ONLY a valid JSON array with ${count} items. No extra text before or after:
[{
  "title": "SEO-optimized blog post title",
  "keywords": "primary keyword, secondary1, secondary2",
  "searchIntent": "Informational|Commercial|Transactional",
  "contentType": "How-To Guide|Listicle|Thought Leadership|Comparison|Case Study|Pillar Page",
  "contentPillar": "main topic cluster this belongs to",
  "contentAngle": "what makes this post unique and defensible",
  "eeatFocus": "Experience|Expertise|Authoritativeness|Trustworthiness - specific angle",
  "geoOpportunity": "High|Medium|Low",
  "rationale": "why this topic, what pain point it addresses, who searches for it",
  "suggestedDate": "YYYY-MM-DD",
  "estimatedDifficulty": "Easy|Medium|Hard"
}]`;

  try {
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const message   = await anthropic.messages.create({
      model: 'claude-sonnet-4-6', max_tokens: 4096,
      messages: [{ role: 'user', content: prompt }]
    });

    const text     = message.content[0].text.trim();
    const jsonStr  = text.match(/\[[\s\S]*\]/)?.[0];
    if (!jsonStr)  throw new Error('AI did not return valid JSON');
    const items = JSON.parse(jsonStr);

    const newItems = items.map((item, i) => ({
      id: `${Date.now()}-${i}`,
      clientId, clientName: client.name,
      ...item,
      status: 'pending',
      postId: null,
      createdAt: new Date().toISOString()
    }));

    data.calendar.push(...newItems);
    saveData(data);
    res.json({ success: true, items: newItems });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Posts ─────────────────────────────────────────────────────────────────────

app.get('/api/posts', (req, res) => {
  const data = loadData();
  let posts = data.posts;
  if (req.query.clientId) posts = posts.filter(p => p.clientId === req.query.clientId);
  res.json(posts);
});

app.get('/api/posts/:id', (req, res) => {
  const post = loadData().posts.find(p => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found' });
  res.json(post);
});

app.put('/api/posts/:id', (req, res) => {
  const data = loadData();
  const idx  = data.posts.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Post not found' });
  data.posts[idx] = { ...data.posts[idx], ...req.body };
  saveData(data);
  res.json(data.posts[idx]);
});

app.delete('/api/posts/:id', (req, res) => {
  const data = loadData();
  data.posts = data.posts.filter(p => p.id !== req.params.id);
  saveData(data);
  res.json({ success: true });
});

// ── Publish to WordPress ──────────────────────────────────────────────────────

async function publishToWordPress(post, wpClient, publishStatus, featuredMediaId = null) {
  const creds = Buffer.from(`${wpClient.username}:${wpClient.appPassword}`).toString('base64');
  const primaryKeyword = (post.keywords || '').split(',')[0].trim();
  const payload = {
    title: post.title, content: post.content, status: publishStatus,
    excerpt: post.excerpt || post.metaDescription, slug: post.slug,
    categories: post.categories || [], tags: post.tags || [],
    // Rank Math SEO fields (ignored gracefully if Rank Math not active)
    meta: {
      rank_math_title:         post.title         || undefined,
      rank_math_description:   post.metaDescription || undefined,
      rank_math_focus_keyword: primaryKeyword      || undefined
    }
  };
  if (featuredMediaId) payload.featured_media = featuredMediaId;
  const r = await axios.post(`${wpClient.siteUrl}/wp-json/wp/v2/posts`, payload,
    { headers: { Authorization: `Basic ${creds}`, 'Content-Type': 'application/json' }, timeout: 15000 });
  return r.data;
}

app.post('/api/posts/:id/publish', async (req, res) => {
  const { publishStatus = 'publish', clientId: overrideClientId } = req.body;
  const data     = loadData();
  const post     = data.posts.find(p => p.id === req.params.id);
  if (!post)     return res.status(404).json({ error: 'Post not found' });
  const wpClient = data.clients.find(c => c.id === (overrideClientId || post.clientId));
  if (!wpClient) return res.status(404).json({ error: 'WordPress client not found' });

  try {
    // Upload featured image to WP media library if not already done
    let featuredMediaId = post.featuredMediaId || null;
    if (post.featuredImageUrl && !featuredMediaId) {
      try {
        const slug = post.slug || 'blog-image';
        featuredMediaId = await uploadImageToWp(post.featuredImageUrl, `${slug}-featured.jpg`, wpClient);
        const idx2 = data.posts.findIndex(p => p.id === post.id);
        data.posts[idx2].featuredMediaId = featuredMediaId;
        saveData(data);
      } catch (imgErr) { console.warn('[PUBLISH] Featured image upload failed:', imgErr.message); }
    }
    const wpPost = await publishToWordPress(post, wpClient, publishStatus, featuredMediaId);
    const idx    = data.posts.findIndex(p => p.id === post.id);
    Object.assign(data.posts[idx], { status: publishStatus, wpPostId: wpPost.id, wpPostUrl: wpPost.link, publishedAt: new Date().toISOString(), publishedTo: wpClient.name });
    saveData(data);
    res.json({ success: true, post: data.posts[idx], wpUrl: wpPost.link });
  } catch (err) { res.status(500).json({ error: err.response?.data?.message || err.message }); }
});

// ── Scheduling ────────────────────────────────────────────────────────────────

app.post('/api/posts/:id/schedule', (req, res) => {
  const data = loadData();
  const idx  = data.posts.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Post not found' });
  const { scheduledAt, clientId, categories, tags } = req.body;
  if (!scheduledAt) return res.status(400).json({ error: 'scheduledAt required' });
  Object.assign(data.posts[idx], {
    status: 'scheduled', scheduledAt,
    ...(clientId   && { clientId }),
    ...(categories && { categories }),
    ...(tags       && { tags })
  });
  saveData(data);
  res.json(data.posts[idx]);
});

app.delete('/api/posts/:id/schedule', (req, res) => {
  const data = loadData();
  const idx  = data.posts.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Post not found' });
  data.posts[idx].status = 'generated';
  delete data.posts[idx].scheduledAt;
  saveData(data);
  res.json(data.posts[idx]);
});

// ── Stats ─────────────────────────────────────────────────────────────────────

app.get('/api/stats', (req, res) => {
  const data       = loadData();
  const now        = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  res.json({
    totalClients:   data.clients.length,
    totalPosts:     data.posts.length,
    postsThisMonth: data.posts.filter(p => new Date(p.createdAt) >= monthStart).length,
    published:      data.posts.filter(p => p.status === 'publish').length,
    drafts:         data.posts.filter(p => p.status === 'draft').length,
    scheduled:      data.posts.filter(p => p.status === 'scheduled').length,
    calendarPending: data.calendar.filter(i => i.status === 'pending').length,
    recentPosts:    data.posts.slice(0, 5)
  });
});

// ── Cron: scheduled posts + autopilot ────────────────────────────────────────

cron.schedule('* * * * *', async () => {
  const data = loadData();
  const now  = new Date();

  // 1. Publish scheduled posts that are due
  const due = data.posts.filter(p => p.status === 'scheduled' && p.scheduledAt && new Date(p.scheduledAt) <= now);
  for (const post of due) {
    const wpClient = data.clients.find(c => c.id === post.clientId);
    if (!wpClient) continue;
    try {
      let featuredMediaId = post.featuredMediaId || null;
      if (post.featuredImageUrl && !featuredMediaId) {
        try {
          featuredMediaId = await uploadImageToWp(post.featuredImageUrl, `${post.slug || 'post'}-featured.jpg`, wpClient);
          const idx2 = data.posts.findIndex(p => p.id === post.id);
          data.posts[idx2].featuredMediaId = featuredMediaId;
        } catch { /* non-fatal */ }
      }
      const wpPost = await publishToWordPress(post, wpClient, 'publish', featuredMediaId);
      const idx    = data.posts.findIndex(p => p.id === post.id);
      Object.assign(data.posts[idx], { status: 'publish', wpPostId: wpPost.id, wpPostUrl: wpPost.link, publishedAt: now.toISOString(), publishedTo: wpClient.name });
      saveData(data);
      console.log(`[CRON] Published scheduled post: "${post.title}"`);
    } catch (err) { console.error(`[CRON] Publish failed "${post.title}":`, err.message); }
  }

  // 2. Run autopilot for due clients
  for (const client of data.clients) {
    if (!client.autopilot?.enabled) continue;
    if (!client.autopilot.nextRun || new Date(client.autopilot.nextRun) > now) continue;
    if (runningAutopilot.has(client.id)) continue;
    if (!process.env.ANTHROPIC_API_KEY) continue;

    runningAutopilot.add(client.id);
    runAutopilot(client)
      .catch(err => console.error(`[AUTOPILOT] Error for ${client.name}:`, err.message))
      .finally(() => runningAutopilot.delete(client.id));
  }
});

// ─────────────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`\nSEO Blog Automator running at http://localhost:${PORT}\n`));
