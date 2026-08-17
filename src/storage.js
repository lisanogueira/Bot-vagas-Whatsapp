const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DEFAULT_STATE = {
  selectedGroupIds: [],
  sourceIds: [],
  customKeywords: [],
  daysBack: 30,
  maxJobsPerMessage: Number(process.env.MAX_JOBS_PER_MESSAGE || 8),
  maxPerSource: 30,
  minScore: 2,
  locationCountry: '',
  locationState: '',
  locationCity: '',
  workMode: '',
  autoEnabled: false,
  scanIntervalMinutes: Number(process.env.SCAN_INTERVAL_MINUTES || 60)
};

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function filePath(name) {
  ensureDataDir();
  return path.join(DATA_DIR, name);
}

function readJsonFile(name, fallback) {
  const target = filePath(name);

  try {
    return JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn(`Nao foi possivel ler ${target}: ${error.message}`);
    }
    return fallback;
  }
}

function writeJsonFile(name, data) {
  fs.writeFileSync(filePath(name), `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function normalizeNumber(value, fallback, min, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function normalizeStringArray(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item || '').trim()).filter(Boolean))];
}

function normalizeString(value) {
  return String(value || '').trim();
}

function normalizeState(state) {
  return {
    ...DEFAULT_STATE,
    ...state,
    selectedGroupIds: normalizeStringArray(state.selectedGroupIds),
    sourceIds: normalizeStringArray(state.sourceIds),
    customKeywords: normalizeStringArray(state.customKeywords),
    daysBack: normalizeNumber(state.daysBack, DEFAULT_STATE.daysBack, 1, 120),
    maxJobsPerMessage: normalizeNumber(state.maxJobsPerMessage, DEFAULT_STATE.maxJobsPerMessage, 1, 25),
    maxPerSource: normalizeNumber(state.maxPerSource, DEFAULT_STATE.maxPerSource, 5, 100),
    minScore: normalizeNumber(state.minScore, DEFAULT_STATE.minScore, -10, 20),
    locationCountry: normalizeString(state.locationCountry),
    locationState: normalizeString(state.locationState),
    locationCity: normalizeString(state.locationCity),
    workMode: ['remote', 'hybrid', 'onsite'].includes(state.workMode) ? state.workMode : '',
    autoEnabled: Boolean(state.autoEnabled),
    scanIntervalMinutes: normalizeNumber(
      state.scanIntervalMinutes,
      DEFAULT_STATE.scanIntervalMinutes,
      10,
      1440
    )
  };
}

function getAppState() {
  return normalizeState(readJsonFile('app-state.json', DEFAULT_STATE));
}

function saveAppState(patch) {
  const nextState = normalizeState({
    ...getAppState(),
    ...patch
  });
  writeJsonFile('app-state.json', nextState);
  return nextState;
}

function getSentJobs() {
  return readJsonFile('sent-jobs.json', []);
}

function sentKey(fingerprint, groupId) {
  return `${groupId}::${fingerprint}`;
}

function hasSentJob(fingerprint, groupId) {
  if (!fingerprint || !groupId) return false;
  const key = sentKey(fingerprint, groupId);
  return getSentJobs().some((entry) => sentKey(entry.fingerprint, entry.groupId) === key);
}

function markSentJobs(jobs, groupIds) {
  const existing = getSentJobs();
  const seen = new Set(existing.map((entry) => sentKey(entry.fingerprint, entry.groupId)));
  const now = new Date().toISOString();
  const additions = [];

  for (const groupId of normalizeStringArray(groupIds)) {
    for (const job of jobs) {
      const key = sentKey(job.fingerprint, groupId);
      if (seen.has(key)) continue;

      seen.add(key);
      additions.push({
        fingerprint: job.fingerprint,
        groupId,
        title: job.title,
        company: job.company,
        url: job.url,
        sourceName: job.sourceName,
        sentAt: now
      });
    }
  }

  if (additions.length) {
    writeJsonFile('sent-jobs.json', [...existing, ...additions]);
  }

  return additions;
}

function saveScanResults(jobs) {
  writeJsonFile('scan-cache.json', {
    scannedAt: new Date().toISOString(),
    jobs
  });
}

function getScanResults() {
  return readJsonFile('scan-cache.json', { scannedAt: null, jobs: [] });
}

function getSentStats() {
  const sentJobs = getSentJobs();
  const groups = new Set(sentJobs.map((entry) => entry.groupId));

  return {
    total: sentJobs.length,
    groups: groups.size,
    lastSentAt: sentJobs.at(-1)?.sentAt || null
  };
}

module.exports = {
  DATA_DIR,
  getAppState,
  saveAppState,
  getSentJobs,
  hasSentJob,
  markSentJobs,
  saveScanResults,
  getScanResults,
  getSentStats
};
