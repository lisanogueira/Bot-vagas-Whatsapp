require('dotenv').config();

const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const {
  loadSources,
  scanJobs,
  dedupeJobs,
  formatJobsForMessage
} = require('./jobScanner');
const storage = require('./storage');
const whatsapp = require('./whatsappClient');

const START_PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const app = express();
const server = http.createServer(app);
const io = new Server(server);

let autoTimer = null;
let autoRunning = false;

whatsapp.setRealtime(io);

app.use(express.json({ limit: '1mb' }));
app.use(express.static(PUBLIC_DIR));

function uniqueIds(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item || '').trim()).filter(Boolean))];
}

function getScanOptionsFromState(state, overrides = {}) {
  return {
    sourceIds: uniqueIds(overrides.sourceIds ?? state.sourceIds),
    customKeywords: uniqueIds(overrides.customKeywords ?? state.customKeywords),
    daysBack: Number(overrides.daysBack ?? state.daysBack),
    maxPerSource: Number(overrides.maxPerSource ?? state.maxPerSource),
    minScore: Number(overrides.minScore ?? state.minScore),
    locationCountry: String(overrides.locationCountry ?? state.locationCountry ?? '').trim(),
    locationState: String(overrides.locationState ?? state.locationState ?? '').trim(),
    locationCity: String(overrides.locationCity ?? state.locationCity ?? '').trim(),
    workMode: String(overrides.workMode ?? state.workMode ?? '').trim()
  };
}

function getSelectedGroups(body) {
  const state = storage.getAppState();
  return uniqueIds(body?.groupIds?.length ? body.groupIds : state.selectedGroupIds);
}

function annotateSentState(jobs, groupIds) {
  return jobs.map((job) => {
    const sentGroups = groupIds.filter((groupId) => storage.hasSentJob(job.fingerprint, groupId));
    return {
      ...job,
      sentToSelectedGroups: groupIds.length > 0 && sentGroups.length === groupIds.length,
      sentGroupCount: sentGroups.length
    };
  });
}

function resolveJobPool(jobIds) {
  const cached = storage.getScanResults().jobs || [];
  const ids = uniqueIds(jobIds);
  const jobs = ids.length ? cached.filter((job) => ids.includes(job.id)) : cached;
  return dedupeJobs(jobs);
}

function freshJobsForGroup(jobs, groupId, maxJobs) {
  return dedupeJobs(jobs)
    .filter((job) => !storage.hasSentJob(job.fingerprint, groupId))
    .slice(0, maxJobs);
}

async function sendFreshJobsToGroups(groupIds, jobs, maxJobs) {
  const results = [];

  for (const groupId of groupIds) {
    const freshJobs = freshJobsForGroup(jobs, groupId, maxJobs);

    if (!freshJobs.length) {
      results.push({ groupId, sent: false, count: 0, reason: 'sem vagas novas' });
      continue;
    }

    try {
      const message = formatJobsForMessage(freshJobs, { maxJobs });
      const group = await whatsapp.sendMessageToGroup(groupId, message);
      storage.markSentJobs(freshJobs, [groupId]);
      results.push({ groupId, groupName: group.name, sent: true, count: freshJobs.length });
    } catch (error) {
      results.push({ groupId, sent: false, count: 0, reason: error.message });
    }
  }

  return {
    groups: results,
    totalGroupsSent: results.filter((result) => result.sent).length,
    totalJobsSent: results.reduce((sum, result) => sum + result.count, 0)
  };
}

function scheduleAutoSend() {
  if (autoTimer) {
    clearInterval(autoTimer);
    autoTimer = null;
  }

  const state = storage.getAppState();
  if (!state.autoEnabled) return;

  autoTimer = setInterval(() => {
    runAutoSend().catch((error) => {
      io.emit('app:log', { level: 'error', message: error.message, at: new Date().toISOString() });
    });
  }, state.scanIntervalMinutes * 60 * 1000);
}

async function runAutoSend() {
  if (autoRunning) return;
  autoRunning = true;

  try {
    const state = storage.getAppState();
    const groupIds = state.selectedGroupIds;

    if (!state.autoEnabled || !groupIds.length || !whatsapp.isReady()) {
      return;
    }

    const scan = await scanJobs(getScanOptionsFromState(state));
    storage.saveScanResults(scan.jobs);
    const result = await sendFreshJobsToGroups(groupIds, scan.jobs, state.maxJobsPerMessage);

    io.emit('jobs:auto-result', {
      scannedAt: scan.scannedAt,
      jobsFound: scan.jobs.length,
      errors: scan.errors,
      send: result
    });
  } finally {
    autoRunning = false;
  }
}

app.get('/api/health', (request, response) => {
  response.json({
    ok: true,
    whatsapp: whatsapp.getStatus().state,
    dataDir: storage.DATA_DIR
  });
});

app.get('/api/state', (request, response) => {
  response.json(storage.getAppState());
});

app.patch('/api/state', (request, response) => {
  const state = storage.saveAppState(request.body || {});
  scheduleAutoSend();
  response.json(state);
});

app.get('/api/sources', (request, response) => {
  response.json(loadSources());
});

app.get('/api/sent', (request, response) => {
  response.json(storage.getSentStats());
});

app.get('/api/whatsapp/status', (request, response) => {
  response.json(whatsapp.getStatus());
});

app.post('/api/whatsapp/connect', async (request, response, next) => {
  try {
    response.json(await whatsapp.connect());
  } catch (error) {
    next(error);
  }
});

app.post('/api/whatsapp/logout', async (request, response, next) => {
  try {
    response.json(await whatsapp.logout());
  } catch (error) {
    next(error);
  }
});

app.get('/api/whatsapp/groups', async (request, response, next) => {
  try {
    response.json(await whatsapp.getGroups());
  } catch (error) {
    next(error);
  }
});

app.post('/api/jobs/scan', async (request, response, next) => {
  try {
    const state = storage.getAppState();
    const groupIds = getSelectedGroups(request.body);
    const scan = await scanJobs(getScanOptionsFromState(state, request.body || {}));
    storage.saveScanResults(scan.jobs);

    response.json({
      ...scan,
      jobs: annotateSentState(scan.jobs, groupIds),
      sentStats: storage.getSentStats()
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/messages/preview', (request, response) => {
  const state = storage.getAppState();
  const maxJobs = Number(request.body?.maxJobs || state.maxJobsPerMessage);
  const groupIds = getSelectedGroups(request.body);
  const jobPool = resolveJobPool(request.body?.jobIds);
  const jobsByGroup = groupIds.length
    ? groupIds.flatMap((groupId) => freshJobsForGroup(jobPool, groupId, maxJobs))
    : jobPool.slice(0, maxJobs);
  const jobs = dedupeJobs(jobsByGroup).slice(0, maxJobs);

  response.json({
    jobs,
    message: formatJobsForMessage(jobs, { maxJobs }),
    groupCount: groupIds.length
  });
});

app.post('/api/messages/send', async (request, response, next) => {
  try {
    const state = storage.getAppState();
    const groupIds = getSelectedGroups(request.body);

    if (!groupIds.length) {
      response.status(400).json({ error: 'Selecione pelo menos um grupo.' });
      return;
    }

    const jobPool = resolveJobPool(request.body?.jobIds);
    const result = await sendFreshJobsToGroups(groupIds, jobPool, Number(request.body?.maxJobs || state.maxJobsPerMessage));

    response.json({
      ...result,
      sentStats: storage.getSentStats()
    });
  } catch (error) {
    next(error);
  }
});

app.use((request, response) => {
  response.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.use((error, request, response, next) => {
  console.error(error);
  response.status(500).json({ error: error.message || 'Erro interno' });
});

function listen(port, attemptsLeft = 10) {
  const onError = (error) => {
    server.off('listening', onListening);

    if (error.code === 'EADDRINUSE' && attemptsLeft > 0) {
      listen(port + 1, attemptsLeft - 1);
      return;
    }

    throw error;
  };

  const onListening = () => {
    server.off('error', onError);
    const address = server.address();
    const activePort = typeof address === 'object' && address ? address.port : port;
    const hostLabel = HOST === '127.0.0.1' ? 'localhost' : HOST;
    console.log(`JobZap em http://${hostLabel}:${activePort}`);
  };

  server.once('error', onError);
  server.once('listening', onListening);
  server.listen(port, HOST);
}

scheduleAutoSend();
listen(START_PORT);
