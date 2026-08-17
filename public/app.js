const socket = io();

const state = {
  app: null,
  sources: [],
  groups: [],
  jobs: [],
  selectedJobs: new Set(),
  selectedGroups: new Set(),
  selectedSources: new Set(),
  whatsappState: null,
  activeGroupId: null,
  groupsExpanded: false
};

const elements = {
  statusDot: document.querySelector('#statusDot'),
  statusText: document.querySelector('#statusText'),
  statusDetail: document.querySelector('#statusDetail'),
  sentStats: document.querySelector('#sentStats'),
  qrArea: document.querySelector('#qrArea'),
  groupsList: document.querySelector('#groupsList'),
  selectedGroupsList: document.querySelector('#selectedGroupsList'),
  activeGroupLabel: document.querySelector('#activeGroupLabel'),
  manualLinksList: document.querySelector('#manualLinksList'),
  sourcesList: document.querySelector('#sourcesList'),
  jobsList: document.querySelector('#jobsList'),
  jobsCount: document.querySelector('#jobsCount'),
  newCount: document.querySelector('#newCount'),
  sourcesCount: document.querySelector('#sourcesCount'),
  lastScan: document.querySelector('#lastScan'),
  messagePreview: document.querySelector('#messagePreview'),
  activityLog: document.querySelector('#activityLog'),
  daysBackInput: document.querySelector('#daysBackInput'),
  maxJobsInput: document.querySelector('#maxJobsInput'),
  minScoreInput: document.querySelector('#minScoreInput'),
  autoEnabledInput: document.querySelector('#autoEnabledInput'),
  scanIntervalInput: document.querySelector('#scanIntervalInput'),
  keywordsInput: document.querySelector('#keywordsInput'),
  countryInput: document.querySelector('#countryInput'),
  stateInput: document.querySelector('#stateInput'),
  cityInput: document.querySelector('#cityInput'),
  workModeInput: document.querySelector('#workModeInput')
};

function iconRefresh() {
  if (window.lucide) {
    window.lucide.createIcons();
  }
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: {
      'Content-Type': 'application/json'
    },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || 'Falha na requisicao');
  }

  return data;
}

function setBusy(button, busy) {
  button.disabled = busy;
  button.dataset.busy = busy ? 'true' : 'false';
}

function addLog(message, level = 'info') {
  const entry = document.createElement('div');
  entry.className = `log-entry ${level === 'error' ? 'error' : ''}`;
  entry.textContent = `${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} - ${message}`;
  elements.activityLog.prepend(entry);

  while (elements.activityLog.children.length > 8) {
    elements.activityLog.lastElementChild.remove();
  }
}

function selectedKeywords() {
  return elements.keywordsInput.value
    .split(',')
    .map((keyword) => keyword.trim())
    .filter(Boolean);
}

function currentConfigPatch() {
  return {
    selectedGroupIds: [...state.selectedGroups],
    sourceIds: [...state.selectedSources],
    customKeywords: selectedKeywords(),
    daysBack: Number(elements.daysBackInput.value),
    maxJobsPerMessage: Number(elements.maxJobsInput.value),
    minScore: Number(elements.minScoreInput.value),
    locationCountry: elements.countryInput.value.trim(),
    locationState: elements.stateInput.value.trim(),
    locationCity: elements.cityInput.value.trim(),
    workMode: elements.workModeInput.value,
    autoEnabled: elements.autoEnabledInput.value === 'true',
    scanIntervalMinutes: Number(elements.scanIntervalInput.value)
  };
}

async function saveState() {
  state.app = await api('/api/state', {
    method: 'PATCH',
    body: currentConfigPatch()
  });
}

function formatDate(value) {
  if (!value) return '--';
  return new Date(value).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function renderStatus(status) {
  const previousState = state.whatsappState;
  state.whatsappState = status.state;

  elements.statusDot.className = 'status-dot';
  if (status.state === 'ready') elements.statusDot.classList.add('ready');
  if (['error', 'auth_failure', 'disconnected'].includes(status.state)) elements.statusDot.classList.add('error');

  const labels = {
    idle: 'Desconectado',
    starting: 'Iniciando',
    qr: 'Escanear QR',
    authenticated: 'Autenticado',
    ready: 'Conectado',
    disconnected: 'Desconectado',
    auth_failure: 'Falha',
    error: 'Erro'
  };

  elements.statusText.textContent = labels[status.state] || status.state;
  elements.statusDetail.textContent = status.lastError || status.account || 'Aguardando conexao';

  if (status.qrDataUrl) {
    elements.qrArea.innerHTML = `<img src="${status.qrDataUrl}" alt="QR Code do WhatsApp" />`;
  } else {
    elements.qrArea.innerHTML = `
      <div class="qr-placeholder">
        <i data-lucide="${status.state === 'ready' ? 'check-circle-2' : 'smartphone'}"></i>
        <span>${status.state === 'ready' ? 'Conta conectada' : 'QR indisponivel'}</span>
      </div>
    `;
  }

  iconRefresh();

  if (status.state === 'ready' && previousState !== 'ready') {
    refreshGroups();
  }
}

function renderSources() {
  elements.sourcesList.innerHTML = '';

  state.sources.forEach((source) => {
    const checked = state.selectedSources.has(source.id);
    const row = document.createElement('label');
    row.className = 'source-row';
    row.innerHTML = `
      <input type="checkbox" value="${source.id}" ${checked ? 'checked' : ''} />
      <span>${source.name}${source.note ? ` - ${source.note}` : ''}</span>
    `;
    row.querySelector('input').addEventListener('change', async (event) => {
      if (event.target.checked) state.selectedSources.add(source.id);
      else state.selectedSources.delete(source.id);
      await saveState();
    });
    elements.sourcesList.append(row);
  });
}

function getGroupById(groupId) {
  return state.groups.find((group) => group.id === groupId);
}

function updateActiveGroupLabel() {
  const group = getGroupById(state.activeGroupId);
  elements.activeGroupLabel.textContent = group ? group.name : 'Escolher grupo';
}

function renderGroupsMessage(message) {
  const empty = document.createElement('div');
  empty.className = 'empty';
  empty.textContent = message;
  elements.groupsList.replaceChildren(empty);
  elements.groupsList.classList.add('open');
  updateActiveGroupLabel();
  renderSelectedGroups();
}

function renderSelectedGroups() {
  elements.selectedGroupsList.innerHTML = '';

  if (!state.selectedGroups.size) {
    const empty = document.createElement('div');
    empty.className = 'empty compact-empty';
    empty.textContent = 'Nenhum grupo adicionado para envio.';
    elements.selectedGroupsList.append(empty);
    return;
  }

  [...state.selectedGroups].forEach((groupId) => {
    const group = getGroupById(groupId);
    const chip = document.createElement('div');
    chip.className = 'selected-group-chip';

    const label = document.createElement('span');
    label.textContent = group?.name || groupId;

    const removeButton = document.createElement('button');
    removeButton.className = 'icon-button';
    removeButton.type = 'button';
    removeButton.title = 'Remover grupo';
    removeButton.innerHTML = '<i data-lucide="x"></i>';
    removeButton.addEventListener('click', async () => {
      state.selectedGroups.delete(groupId);
      await saveState();
      renderSelectedGroups();
    });

    chip.append(label, removeButton);
    elements.selectedGroupsList.append(chip);
  });

  iconRefresh();
}

function renderGroups() {
  elements.groupsList.innerHTML = '';
  elements.groupsList.classList.toggle('open', state.groupsExpanded);

  if (!state.groups.length) {
    renderGroupsMessage('Nenhum grupo encontrado. Depois de conectar, clique em Atualizar ou abra um grupo no WhatsApp e tente de novo.');
    return;
  }

  if (!state.activeGroupId || !getGroupById(state.activeGroupId)) {
    state.activeGroupId = state.groups[0]?.id || null;
  }

  state.groups.forEach((group) => {
    const row = document.createElement('button');
    const active = state.activeGroupId === group.id;
    const selected = state.selectedGroups.has(group.id);
    row.type = 'button';
    row.className = `group-option ${active ? 'active' : ''}`;
    row.innerHTML = `
      <span>
        <strong>${group.name}</strong>
        <span>${group.participantsCount ? `${group.participantsCount} participantes` : 'Grupo do WhatsApp'}</span>
      </span>
      <span class="badge ${selected ? '' : 'sent'}">${selected ? 'adicionado' : 'selecionar'}</span>
    `;
    row.addEventListener('click', () => {
      state.activeGroupId = group.id;
      state.groupsExpanded = false;
      renderGroups();
    });
    elements.groupsList.append(row);
  });

  updateActiveGroupLabel();
  renderSelectedGroups();
}

async function addActiveGroup() {
  if (!state.activeGroupId) {
    addLog('Escolha um grupo antes de adicionar.', 'error');
    return;
  }

  state.selectedGroups.add(state.activeGroupId);
  await saveState();
  renderGroups();
}

function buildSearchQuery() {
  return [
    selectedKeywords().join(' '),
    elements.cityInput.value,
    elements.stateInput.value,
    elements.countryInput.value,
    elements.workModeInput.value === 'remote' ? 'remoto' : '',
    elements.workModeInput.value === 'hybrid' ? 'hibrido' : '',
    elements.workModeInput.value === 'onsite' ? 'presencial' : '',
    'junior OR estagio OR trainee'
  ].filter(Boolean).join(' ');
}

function renderManualLinks() {
  const query = buildSearchQuery();
  const encodedQuery = encodeURIComponent(query || 'junior estagio trainee');
  const city = encodeURIComponent(elements.cityInput.value.trim());
  const stateUf = encodeURIComponent(elements.stateInput.value.trim());
  const country = encodeURIComponent(elements.countryInput.value.trim() || 'Brasil');
  const links = [
    {
      name: 'LinkedIn',
      icon: 'external-link',
      url: `https://www.linkedin.com/jobs/search/?keywords=${encodedQuery}&location=${encodeURIComponent([elements.cityInput.value, elements.stateInput.value, elements.countryInput.value || 'Brasil'].filter(Boolean).join(', '))}`
    },
    {
      name: 'Gupy',
      icon: 'external-link',
      url: `https://portal.gupy.io/job-search/term=${encodedQuery}${stateUf ? `&state=${stateUf}` : ''}${city ? `&city=${city}` : ''}`
    },
    {
      name: 'Remotar',
      icon: 'external-link',
      url: `https://remotar.com.br/?s=${encodedQuery}`
    },
    {
      name: 'ProgramaThor',
      icon: 'external-link',
      url: `https://programathor.com.br/jobs?search=${encodedQuery}`
    },
    {
      name: 'Vagas.com',
      icon: 'external-link',
      url: `https://www.vagas.com.br/vagas-de-${encodedQuery}${stateUf ? `?estado=${stateUf}` : ''}`
    }
  ];

  elements.manualLinksList.innerHTML = '';
  links.forEach((link) => {
    const anchor = document.createElement('a');
    anchor.className = 'manual-link';
    anchor.href = link.url;
    anchor.target = '_blank';
    anchor.rel = 'noreferrer';
    anchor.innerHTML = `<i data-lucide="${link.icon}"></i><span>${link.name}</span>`;
    elements.manualLinksList.append(anchor);
  });

  iconRefresh();
}

function renderJobs() {
  elements.jobsList.innerHTML = '';
  elements.jobsCount.textContent = String(state.jobs.length);
  elements.newCount.textContent = String(state.jobs.filter((job) => !job.sentToSelectedGroups).length);

  if (!state.jobs.length) {
    elements.jobsList.innerHTML = '<div class="empty">Nenhuma vaga na busca atual</div>';
    return;
  }

  state.jobs.forEach((job) => {
    const checked = state.selectedJobs.has(job.id);
    const card = document.createElement('article');
    card.className = `job-card ${job.sentToSelectedGroups ? 'sent' : ''}`;
    card.innerHTML = `
      <input type="checkbox" value="${job.id}" ${checked ? 'checked' : ''} ${job.sentToSelectedGroups ? 'disabled' : ''} />
      <div>
        <h3>${job.title}</h3>
        <div class="job-meta">
          <span>${job.company || 'Empresa nao informada'}</span>
          <span>${job.location || 'Local nao informado'}</span>
          <span>${job.sourceName}</span>
          <span>score ${job.score}</span>
        </div>
      </div>
      <a class="job-link" href="${job.url}" target="_blank" rel="noreferrer">Abrir</a>
      <span class="badge ${job.sentToSelectedGroups ? 'sent' : ''}">
        ${job.sentToSelectedGroups ? 'enviada' : (job.reasons || []).slice(0, 2).join(', ') || 'nova'}
      </span>
    `;

    card.querySelector('input').addEventListener('change', (event) => {
      if (event.target.checked) state.selectedJobs.add(job.id);
      else state.selectedJobs.delete(job.id);
    });

    elements.jobsList.append(card);
  });
}

function applyStateToControls() {
  elements.daysBackInput.value = state.app.daysBack;
  elements.maxJobsInput.value = state.app.maxJobsPerMessage;
  elements.minScoreInput.value = state.app.minScore;
  elements.autoEnabledInput.value = String(state.app.autoEnabled);
  elements.scanIntervalInput.value = state.app.scanIntervalMinutes;
  elements.keywordsInput.value = state.app.customKeywords.join(', ');
  elements.countryInput.value = state.app.locationCountry || '';
  elements.stateInput.value = state.app.locationState || '';
  elements.cityInput.value = state.app.locationCity || '';
  elements.workModeInput.value = state.app.workMode || '';
  state.selectedGroups = new Set(state.app.selectedGroupIds);

  const configuredSources = state.app.sourceIds.length
    ? state.app.sourceIds
    : state.sources.filter((source) => source.enabled !== false && source.defaultSelected !== false).map((source) => source.id);
  state.selectedSources = new Set(configuredSources);
  renderManualLinks();
}

async function refreshSentStats() {
  const stats = await api('/api/sent');
  elements.sentStats.textContent = `${stats.total} envios`;
}

async function connectWhatsApp() {
  const button = document.querySelector('#connectButton');
  setBusy(button, true);
  try {
    const status = await api('/api/whatsapp/connect', { method: 'POST' });
    renderStatus(status);
    addLog('Conexao do WhatsApp iniciada');
  } catch (error) {
    addLog(error.message, 'error');
  } finally {
    setBusy(button, false);
  }
}

async function logoutWhatsApp() {
  const button = document.querySelector('#logoutButton');
  setBusy(button, true);
  try {
    const status = await api('/api/whatsapp/logout', { method: 'POST' });
    renderStatus(status);
    addLog('Conta desconectada');
  } catch (error) {
    addLog(error.message, 'error');
  } finally {
    setBusy(button, false);
  }
}

async function refreshGroups() {
  const button = document.querySelector('#refreshGroupsButton');
  setBusy(button, true);
  try {
    state.groups = await api('/api/whatsapp/groups');
    state.groupsExpanded = true;
    renderGroups();
    addLog(`${state.groups.length} grupos carregados`);
  } catch (error) {
    renderGroupsMessage(error.message);
    addLog(error.message, 'error');
  } finally {
    setBusy(button, false);
  }
}

async function scanJobsNow() {
  const button = document.querySelector('#scanButton');
  setBusy(button, true);
  try {
    await saveState();
    const result = await api('/api/jobs/scan', {
      method: 'POST',
      body: currentConfigPatch()
    });

    state.jobs = result.jobs;
    state.selectedJobs = new Set(result.jobs.filter((job) => !job.sentToSelectedGroups).map((job) => job.id));
    elements.sourcesCount.textContent = String(result.sources.length);
    elements.lastScan.textContent = formatDate(result.scannedAt);
    renderJobs();
    await refreshSentStats();

    if (result.errors.length) {
      addLog(`${result.jobs.length} vagas, ${result.errors.length} fontes com erro`, 'error');
    } else {
      addLog(`${result.jobs.length} vagas encontradas`);
    }
  } catch (error) {
    addLog(error.message, 'error');
  } finally {
    setBusy(button, false);
  }
}

async function previewMessage() {
  const button = document.querySelector('#previewButton');
  setBusy(button, true);
  try {
    await saveState();
    const result = await api('/api/messages/preview', {
      method: 'POST',
      body: {
        jobIds: [...state.selectedJobs],
        groupIds: [...state.selectedGroups],
        maxJobs: Number(elements.maxJobsInput.value)
      }
    });
    elements.messagePreview.value = result.message;
    addLog(`${result.jobs.length} vagas na previa`);
  } catch (error) {
    addLog(error.message, 'error');
  } finally {
    setBusy(button, false);
  }
}

async function sendMessage() {
  const button = document.querySelector('#sendButton');
  setBusy(button, true);
  try {
    await saveState();
    const result = await api('/api/messages/send', {
      method: 'POST',
      body: {
        jobIds: [...state.selectedJobs],
        groupIds: [...state.selectedGroups],
        maxJobs: Number(elements.maxJobsInput.value)
      }
    });
    await refreshSentStats();
    await scanJobsNow();
    addLog(`${result.totalJobsSent} vagas enviadas para ${result.totalGroupsSent} grupos`);
  } catch (error) {
    addLog(error.message, 'error');
  } finally {
    setBusy(button, false);
  }
}

function bindControls() {
  document.querySelector('#connectButton').addEventListener('click', connectWhatsApp);
  document.querySelector('#logoutButton').addEventListener('click', logoutWhatsApp);
  document.querySelector('#refreshGroupsButton').addEventListener('click', refreshGroups);
  document.querySelector('#toggleGroupsButton').addEventListener('click', () => {
    state.groupsExpanded = !state.groupsExpanded;
    renderGroups();
  });
  document.querySelector('#addGroupButton').addEventListener('click', addActiveGroup);
  document.querySelector('#scanButton').addEventListener('click', scanJobsNow);
  document.querySelector('#previewButton').addEventListener('click', previewMessage);
  document.querySelector('#sendButton').addEventListener('click', sendMessage);
  document.querySelector('#copyButton').addEventListener('click', async () => {
    await navigator.clipboard.writeText(elements.messagePreview.value);
    addLog('Previa copiada');
  });
  document.querySelector('#securityButton').addEventListener('click', refreshSentStats);
  document.querySelector('#selectAllSourcesButton').addEventListener('click', async () => {
    state.selectedSources = new Set(state.sources.map((source) => source.id));
    renderSources();
    await saveState();
  });

  [
    elements.daysBackInput,
    elements.maxJobsInput,
    elements.minScoreInput,
    elements.autoEnabledInput,
    elements.scanIntervalInput,
    elements.keywordsInput,
    elements.countryInput,
    elements.stateInput,
    elements.cityInput,
    elements.workModeInput
  ].forEach((input) => {
    input.addEventListener('change', async () => {
      await saveState();
      renderManualLinks();
    });
  });
}

socket.on('whatsapp:status', renderStatus);
socket.on('jobs:auto-result', async (result) => {
  addLog(`${result.send.totalJobsSent} vagas enviadas no auto envio`);
  await refreshSentStats();
});
socket.on('app:log', (entry) => addLog(entry.message, entry.level));

async function init() {
  bindControls();
  const [appState, sources, whatsappStatus] = await Promise.all([
    api('/api/state'),
    api('/api/sources'),
    api('/api/whatsapp/status')
  ]);

  state.app = appState;
  state.sources = sources;
  applyStateToControls();
  renderSources();
  renderGroups();
  renderManualLinks();
  renderStatus(whatsappStatus);
  await refreshSentStats();
  iconRefresh();
}

init().catch((error) => {
  addLog(error.message, 'error');
});
