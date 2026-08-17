const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Parser = require('rss-parser');

const ROOT_DIR = path.resolve(__dirname, '..');
const SOURCES_FILE = path.join(ROOT_DIR, 'config', 'sources.json');
const parser = new Parser({
  timeout: 15000,
  headers: {
    'User-Agent': 'JobZap/0.1 local job notifier'
  }
});

const POSITIVE_KEYWORDS = [
  'estagio',
  'estágio',
  'trainee',
  'junior',
  'júnior',
  'jr',
  'entry level',
  'entry-level',
  'intern',
  'internship',
  'apprentice',
  'aprendiz',
  'assistente',
  'auxiliar',
  'iniciante',
  'sem experiencia',
  'sem experiência',
  'no experience',
  'graduate',
  'new grad',
  'first job',
  'primeiro emprego'
];

const NEGATIVE_KEYWORDS = [
  'senior',
  'sênior',
  'sr',
  'lead',
  'principal',
  'staff',
  'specialist',
  'especialista',
  'manager',
  'gerente',
  'coordenador',
  'coordinator',
  'head',
  'director',
  'diretor',
  'pleno',
  'mid level',
  'mid-level'
];

const BRAZILIAN_STATE_ALIASES = {
  AC: ['Acre'],
  AL: ['Alagoas'],
  AP: ['Amapa', 'Amapá'],
  AM: ['Amazonas'],
  BA: ['Bahia'],
  CE: ['Ceara', 'Ceará'],
  DF: ['Distrito Federal', 'Brasilia', 'Brasília'],
  ES: ['Espirito Santo', 'Espírito Santo'],
  GO: ['Goias', 'Goiás'],
  MA: ['Maranhao', 'Maranhão'],
  MT: ['Mato Grosso'],
  MS: ['Mato Grosso do Sul'],
  MG: ['Minas Gerais'],
  PA: ['Para', 'Pará'],
  PB: ['Paraiba', 'Paraíba'],
  PR: ['Parana', 'Paraná'],
  PE: ['Pernambuco'],
  PI: ['Piaui', 'Piauí'],
  RJ: ['Rio de Janeiro'],
  RN: ['Rio Grande do Norte'],
  RS: ['Rio Grande do Sul'],
  RO: ['Rondonia', 'Rondônia'],
  RR: ['Roraima'],
  SC: ['Santa Catarina'],
  SP: ['Sao Paulo', 'São Paulo'],
  SE: ['Sergipe'],
  TO: ['Tocantins']
};

function loadSources() {
  return JSON.parse(fs.readFileSync(SOURCES_FILE, 'utf8'));
}

function cleanWhitespace(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function stripHtml(value) {
  return cleanWhitespace(
    String(value || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&#39;/gi, "'")
      .replace(/&quot;/gi, '"')
  );
}

function normalizeText(value) {
  return cleanWhitespace(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function joinTextParts(parts) {
  return parts.map((part) => {
    if (Array.isArray(part)) return part.join(' ');
    return cleanWhitespace(part);
  }).filter(Boolean).join(' ');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsKeyword(text, keyword) {
  const normalizedText = normalizeText(text);
  const normalizedKeyword = normalizeText(keyword);
  if (!normalizedText || !normalizedKeyword) return false;

  const pattern = escapeRegExp(normalizedKeyword).replace(/\s+/g, '\\s+');
  const regex = new RegExp(`(^|[^a-z0-9])${pattern}(?=$|[^a-z0-9])`, 'i');
  return regex.test(normalizedText);
}

function keywordHits(text, keywords) {
  return keywords.filter((keyword) => containsKeyword(text, keyword));
}

function parseDate(value) {
  if (!value) return null;

  if (typeof value === 'number') {
    const timestamp = value < 10000000000 ? value * 1000 : value;
    const parsed = new Date(timestamp);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function canonicalUrl(value) {
  try {
    const url = new URL(value);
    url.hash = '';

    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|ref|source|fbclid|gclid)/i.test(key)) {
        url.searchParams.delete(key);
      }
    }

    return url.toString();
  } catch {
    return cleanWhitespace(value);
  }
}

function fingerprintJob(job) {
  const url = canonicalUrl(job.url);
  const identity = url || `${normalizeText(job.title)}|${normalizeText(job.company)}|${normalizeText(job.location)}`;
  return crypto.createHash('sha256').update(identity).digest('hex').slice(0, 24);
}

function scoreJob(job, customKeywords = []) {
  const positiveKeywords = [...POSITIVE_KEYWORDS, ...customKeywords];
  const titleHits = keywordHits(job.title, positiveKeywords);
  const bodyText = [
    job.company,
    job.location,
    job.category,
    Array.isArray(job.tags) ? job.tags.join(' ') : '',
    job.description
  ].join(' ');
  const bodyHits = keywordHits(bodyText, positiveKeywords);
  const negativeTitleHits = keywordHits(job.title, NEGATIVE_KEYWORDS);
  const negativeBodyHits = keywordHits(bodyText, NEGATIVE_KEYWORDS);

  let score = titleHits.length * 5 + bodyHits.length * 2;
  score -= negativeTitleHits.length * (titleHits.length ? 2 : 6);
  score -= negativeBodyHits.length;

  if (job.postedAt) {
    const ageInDays = (Date.now() - new Date(job.postedAt).getTime()) / 86400000;
    if (ageInDays <= 7) score += 1;
  }

  const reasons = [...new Set([...titleHits, ...bodyHits])].slice(0, 6);
  return {
    score,
    reasons,
    negativeSignals: [...new Set([...negativeTitleHits, ...negativeBodyHits])].slice(0, 4)
  };
}

function withinDays(postedAt, daysBack) {
  if (!postedAt) return true;
  const ageInDays = (Date.now() - new Date(postedAt).getTime()) / 86400000;
  return ageInDays <= daysBack;
}

function hasAnyLocationSignal(text, signals) {
  return signals.some((signal) => containsKeyword(text, signal));
}

function expandStateTerms(value) {
  const term = cleanWhitespace(value);
  if (!term) return [];

  const normalized = normalizeText(term).toUpperCase();
  const aliasEntry = Object.entries(BRAZILIAN_STATE_ALIASES).find(([uf, names]) => {
    return uf === normalized || names.some((name) => normalizeText(name).toUpperCase() === normalized);
  });

  if (!aliasEntry) return [term];

  const [uf, names] = aliasEntry;
  return [uf, ...names];
}

function locationTermGroups(filters = {}) {
  return [
    cleanWhitespace(filters.locationCountry) ? [filters.locationCountry] : [],
    expandStateTerms(filters.locationState),
    cleanWhitespace(filters.locationCity) ? [filters.locationCity] : []
  ].filter((group) => group.length);
}

function matchesLocationFilters(job, filters = {}) {
  const locationText = joinTextParts([
    job.location,
    job.category,
    job.tags,
    job.description
  ]);
  const normalizedLocation = normalizeText(locationText);
  const isRemote = hasAnyLocationSignal(normalizedLocation, [
    'remoto',
    'remote',
    'home office',
    'work from home',
    'anywhere',
    'trabalho remoto'
  ]);
  const isHybrid = hasAnyLocationSignal(normalizedLocation, ['hibrido', 'hybrid']);
  const isOnsite = hasAnyLocationSignal(normalizedLocation, ['presencial', 'onsite', 'on site']);
  const termGroups = locationTermGroups(filters);

  if (filters.workMode === 'remote' && !isRemote) return false;
  if (filters.workMode === 'hybrid' && !isHybrid) return false;
  if (filters.workMode === 'onsite' && isRemote && !isOnsite) return false;

  if (!termGroups.length) return true;

  return termGroups.every((terms) => terms.some((term) => containsKeyword(normalizedLocation, term)));
}

function normalizeJob(rawJob, source, options) {
  const job = {
    title: cleanWhitespace(rawJob.title),
    company: cleanWhitespace(rawJob.company),
    location: cleanWhitespace(rawJob.location || 'Remoto'),
    url: canonicalUrl(rawJob.url),
    sourceId: source.id,
    sourceName: source.name,
    sourceHomepage: source.homepage,
    postedAt: parseDate(rawJob.postedAt),
    category: cleanWhitespace(rawJob.category),
    tags: Array.isArray(rawJob.tags) ? rawJob.tags.map(cleanWhitespace).filter(Boolean) : [],
    description: stripHtml(rawJob.description)
  };

  job.fingerprint = fingerprintJob(job);
  job.id = job.fingerprint;

  const scoring = scoreJob(job, options.customKeywords);
  return {
    ...job,
    ...scoring
  };
}

function dedupeJobs(jobs) {
  const byKey = new Map();

  for (const job of jobs) {
    const titleCompanyKey = `${normalizeText(job.title)}|${normalizeText(job.company)}`;
    const key = job.company ? titleCompanyKey : job.fingerprint;
    const existing = byKey.get(key);

    if (!existing) {
      byKey.set(key, job);
      continue;
    }

    if ((job.score || 0) > (existing.score || 0)) {
      byKey.set(key, job);
    }
  }

  return [...byKey.values()];
}

async function fetchJson(url, sourceName) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'JobZap/0.1 local job notifier'
      }
    });

    if (!response.ok) {
      throw new Error(`${response.status} ${response.statusText}`);
    }

    return await response.json();
  } catch (error) {
    throw new Error(`${sourceName}: ${error.message}`);
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchJsonWithHeaders(url, sourceName, headers = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'JobZap/0.1 local job notifier',
        ...headers
      }
    });

    if (!response.ok) {
      throw new Error(`${response.status} ${response.statusText}`);
    }

    return await response.json();
  } catch (error) {
    throw new Error(`${sourceName}: ${error.message}`);
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchText(url, sourceName) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/rss+xml, application/xml, text/xml, text/plain',
        'User-Agent': 'JobZap/0.1 local job notifier'
      }
    });

    if (!response.ok) {
      throw new Error(`${response.status} ${response.statusText}`);
    }

    return await response.text();
  } catch (error) {
    throw new Error(`${sourceName}: ${error.message}`);
  } finally {
    clearTimeout(timeout);
  }
}

async function scanRemotive(source) {
  const data = await fetchJson(source.endpoint, source.name);
  return (data.jobs || []).map((job) => ({
    title: job.title,
    company: job.company_name,
    location: job.candidate_required_location,
    url: job.url,
    postedAt: job.publication_date,
    category: job.category,
    tags: [job.category, job.job_type].filter(Boolean),
    description: job.description
  }));
}

async function scanRemoteOk(source) {
  const data = await fetchJson(source.endpoint, source.name);
  return (Array.isArray(data) ? data : [])
    .filter((job) => job && job.position)
    .map((job) => ({
      title: job.position,
      company: job.company,
      location: job.location || 'Remoto',
      url: job.url || job.apply_url,
      postedAt: job.date || job.epoch,
      category: 'Remote',
      tags: Array.isArray(job.tags) ? job.tags : [],
      description: job.description
    }));
}

async function scanArbeitnow(source) {
  const data = await fetchJson(source.endpoint, source.name);
  return (data.data || []).map((job) => ({
    title: job.title,
    company: job.company_name,
    location: job.location || (job.remote ? 'Remoto' : ''),
    url: job.url,
    postedAt: job.created_at,
    category: Array.isArray(job.job_types) ? job.job_types.join(', ') : '',
    tags: Array.isArray(job.tags) ? job.tags : [],
    description: job.description
  }));
}

async function scanTheMuse(source) {
  const data = await fetchJson(source.endpoint, source.name);
  return (data.results || []).map((job) => ({
    title: job.name,
    company: job.company?.name,
    location: Array.isArray(job.locations) ? job.locations.map((location) => location.name).join(', ') : '',
    url: job.refs?.landing_page,
    postedAt: job.publication_date,
    category: Array.isArray(job.categories) ? job.categories.map((category) => category.name).join(', ') : '',
    tags: Array.isArray(job.levels) ? job.levels.map((level) => level.name) : [],
    description: job.contents
  }));
}

function appendQuery(url, params) {
  const nextUrl = new URL(url);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      nextUrl.searchParams.set(key, value);
    }
  }
  return nextUrl.toString();
}

async function scanGupy(source, options = {}) {
  const token = process.env.GUPY_API_TOKEN;
  if (!token) {
    throw new Error(`${source.name}: configure GUPY_API_TOKEN no .env para usar a API oficial da Gupy`);
  }

  const data = await fetchJsonWithHeaders(
    appendQuery(source.endpoint, {
      status: 'published',
      publicationType: 'external',
      addressState: options.locationState,
      fields: 'all',
      perPage: options.maxPerSource || 30,
      page: 1
    }),
    source.name,
    { Authorization: `Bearer ${token}` }
  );
  const jobs = Array.isArray(data) ? data : data.results || data.data || [];

  return jobs.map((job) => ({
    title: job.name || job.title || job.roleName,
    company: job.companyName || job.careerPageName || job.departmentName || 'Gupy',
    location: [job.addressCity, job.addressState, job.addressCountry].filter(Boolean).join(', ') || job.workplace || job.type,
    url: job.jobUrl || job.url || `https://portal.gupy.io/job-search/term=${encodeURIComponent(job.name || '')}`,
    postedAt: job.publishedAt || job.createdAt || job.updatedAt,
    category: [job.roleName, job.departmentName, job.type].filter(Boolean).join(', '),
    tags: [job.type, job.publicationType, job.addressState, job.addressCity].filter(Boolean),
    description: job.description || job.responsibilities || job.prerequisites || ''
  }));
}

function splitRssTitle(title) {
  const normalizedTitle = cleanWhitespace(title);
  const match = normalizedTitle.match(/^([^:]{2,80}):\s*(.+)$/);

  if (!match) {
    return { company: '', title: normalizedTitle };
  }

  return {
    company: cleanWhitespace(match[1]),
    title: cleanWhitespace(match[2])
  };
}

async function scanRss(source) {
  const xml = await fetchText(source.endpoint, source.name);
  const sanitizedXml = xml.replace(/&(?!#?[a-z0-9]+;)/gi, '&amp;');
  const feed = await parser.parseString(sanitizedXml);
  return (feed.items || []).map((item) => {
    const split = splitRssTitle(item.title);

    return {
      title: split.title,
      company: split.company || item.creator || item.author || feed.title,
      location: item.location || 'Remoto',
      url: item.link || item.guid,
      postedAt: item.isoDate || item.pubDate,
      category: feed.title || source.name,
      tags: Array.isArray(item.categories) ? item.categories : [],
      description: item.contentSnippet || item.content || item.summary
    };
  });
}

const scanners = {
  remotive: scanRemotive,
  remoteok: scanRemoteOk,
  arbeitnow: scanArbeitnow,
  themuse: scanTheMuse,
  gupy: scanGupy,
  rss: scanRss
};

async function scanJobs(options = {}) {
  const {
    sourceIds = [],
    customKeywords = [],
    daysBack = 30,
    maxPerSource = 30,
    minScore = 2,
    locationCountry = '',
    locationState = '',
    locationCity = '',
    workMode = ''
  } = options;

  const enabledSources = loadSources().filter((source) => source.enabled !== false);
  const selectedSources = sourceIds.length
    ? enabledSources.filter((source) => sourceIds.includes(source.id))
    : enabledSources.filter((source) => source.defaultSelected !== false);
  const jobs = [];
  const errors = [];

  for (const source of selectedSources) {
    const scanner = scanners[source.type];

    if (!scanner) {
      errors.push({ sourceId: source.id, sourceName: source.name, message: `Tipo nao suportado: ${source.type}` });
      continue;
    }

    try {
      const rawJobs = await scanner(source, {
        customKeywords,
        daysBack,
        maxPerSource,
        minScore,
        locationCountry,
        locationState,
        locationCity,
        workMode
      });
      const normalizedJobs = rawJobs
        .slice(0, maxPerSource)
        .map((job) => normalizeJob(job, source, { customKeywords }))
        .filter((job) => job.title && job.url)
        .filter((job) => withinDays(job.postedAt, daysBack))
        .filter((job) => matchesLocationFilters(job, { locationCountry, locationState, locationCity, workMode }))
        .filter((job) => job.score >= minScore);

      jobs.push(...normalizedJobs);
    } catch (error) {
      errors.push({
        sourceId: source.id,
        sourceName: source.name,
        message: error.message
      });
    }
  }

  const dedupedJobs = dedupeJobs(jobs).sort((a, b) => {
    const dateA = a.postedAt ? new Date(a.postedAt).getTime() : 0;
    const dateB = b.postedAt ? new Date(b.postedAt).getTime() : 0;

    if (dateA !== dateB) return dateB - dateA;
    return b.score - a.score;
  });

  return {
    scannedAt: new Date().toISOString(),
    sources: selectedSources.map((source) => ({ id: source.id, name: source.name })),
    jobs: dedupedJobs,
    errors
  };
}

function formatDate(value) {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short'
    }).format(value);
  } catch {
    return value.toISOString();
  }
}

function formatJobsForMessage(jobs, options = {}) {
  const maxJobs = Number(options.maxJobs || 8);
  const uniqueJobs = dedupeJobs(jobs).slice(0, maxJobs);

  if (!uniqueJobs.length) {
    return 'Nenhuma vaga nova para iniciantes foi encontrada agora.';
  }

  const lines = [
    '*Vagas para iniciantes*',
    `Atualizado em ${formatDate(new Date())}`,
    ''
  ];

  uniqueJobs.forEach((job, index) => {
    lines.push(`*${index + 1}. ${job.title}*`);
    if (job.company) lines.push(`Empresa: ${job.company}`);
    if (job.location) lines.push(`Local: ${job.location}`);
    lines.push(`Fonte: ${job.sourceName}`);
    if (job.reasons?.length) lines.push(`Perfil: ${job.reasons.slice(0, 3).join(', ')}`);
    lines.push(`Link: ${job.url}`);
    lines.push('');
  });

  lines.push('Confira os requisitos e a pagina oficial antes de se candidatar.');
  return lines.join('\n').trim();
}

module.exports = {
  loadSources,
  scanJobs,
  dedupeJobs,
  formatJobsForMessage
};
