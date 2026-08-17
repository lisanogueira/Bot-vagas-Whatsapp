const os = require('os');
const path = require('path');
const { Client, LocalAuth } = require('whatsapp-web.js');
const QRCode = require('qrcode');

const DEFAULT_AUTH_DIR = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), '.jobzap'),
  'JobZap',
  'wwebjs_auth'
);

let io = null;
let client = null;
let status = {
  state: 'idle',
  qrDataUrl: null,
  account: null,
  lastError: null,
  updatedAt: new Date().toISOString()
};

function setRealtime(socketServer) {
  io = socketServer;
}

function updateStatus(patch) {
  status = {
    ...status,
    ...patch,
    updatedAt: new Date().toISOString()
  };

  if (io) {
    io.emit('whatsapp:status', getStatus());
  }
}

function getStatus() {
  return { ...status };
}

function isReady() {
  return status.state === 'ready' && Boolean(client);
}

function normalizeGroupId(id) {
  return String(id || '').trim();
}

async function getGroupsFromWhatsAppPage() {
  return client.pupPage.evaluate(() => {
    const collections = window.require('WAWebCollections');
    const contactGetters = window.require('WAWebContactGetters');
    const groupsById = new Map();

    const getId = (model) => {
      const id = model?.id;
      return id?._serialized || id?.toString?.() || '';
    };

    const getParticipantCount = (metadata) => {
      const participants = metadata?.participants;
      if (Array.isArray(participants)) return participants.length;
      if (Array.isArray(participants?.models)) return participants.models.length;
      if (typeof participants?.size === 'number') return participants.size;
      return null;
    };

    const addGroup = (group) => {
      if (!group?.id) return;
      const id = getId(group);
      const isGroup =
        /@g\.us$/.test(id) ||
        Boolean(group.groupMetadata) ||
        (typeof group.id?.isGroup === 'function' && group.id.isGroup());

      if (!id || !isGroup || groupsById.has(id)) return;

      const serialized = typeof group.serialize === 'function' ? group.serialize() : {};
      groupsById.set(id, {
        id,
        name:
          group.formattedTitle ||
          group.name ||
          group.subject ||
          serialized.formattedTitle ||
          serialized.name ||
          serialized.subject ||
          id,
        participantsCount: getParticipantCount(group.groupMetadata)
      });
    };

    for (const chat of collections.Chat.getModelsArray()) {
      addGroup(chat);
    }

    const contacts = collections.Contact?.getModelsArray?.() || [];
    for (const contact of contacts) {
      const id = getId(contact);
      const isGroup = /@g\.us$/.test(id) || contactGetters.getIsGroup(contact);
      if (!id || !isGroup || groupsById.has(id)) continue;

      const serialized = typeof contact.serialize === 'function' ? contact.serialize() : {};
      groupsById.set(id, {
        id,
        name:
          contactGetters.getName(contact) ||
          contactGetters.getShortName(contact) ||
          contact.name ||
          serialized.name ||
          serialized.shortName ||
          id,
        participantsCount: null
      });
    }

    return [...groupsById.values()];
  });
}

async function connect() {
  if (client) {
    return getStatus();
  }

  updateStatus({ state: 'starting', lastError: null, qrDataUrl: null });

  client = new Client({
    authStrategy: new LocalAuth({
      clientId: process.env.WHATSAPP_CLIENT_ID || 'jobzap',
      dataPath: process.env.WHATSAPP_AUTH_DIR || DEFAULT_AUTH_DIR,
      rmMaxRetries: 30
    }),
    puppeteer: {
      headless: process.env.HEADLESS !== 'false',
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    }
  });

  client.on('qr', async (qr) => {
    try {
      const qrDataUrl = await QRCode.toDataURL(qr, { margin: 2, width: 320 });
      updateStatus({ state: 'qr', qrDataUrl, lastError: null });
    } catch (error) {
      updateStatus({ state: 'error', lastError: error.message });
    }
  });

  client.on('authenticated', () => {
    updateStatus({ state: 'authenticated', qrDataUrl: null, lastError: null });
  });

  client.on('ready', () => {
    updateStatus({
      state: 'ready',
      qrDataUrl: null,
      account: client.info?.wid?.user || client.info?.pushname || 'conectado',
      lastError: null
    });
  });

  client.on('auth_failure', (message) => {
    updateStatus({ state: 'auth_failure', qrDataUrl: null, lastError: String(message || 'Falha de autenticacao') });
  });

  client.on('disconnected', (reason) => {
    updateStatus({ state: 'disconnected', qrDataUrl: null, lastError: String(reason || 'Desconectado') });
    client = null;
  });

  try {
    await client.initialize();
  } catch (error) {
    client = null;
    updateStatus({ state: 'error', qrDataUrl: null, lastError: error.message });
  }

  return getStatus();
}

async function logout() {
  if (!client) {
    updateStatus({ state: 'idle', qrDataUrl: null, account: null, lastError: null });
    return getStatus();
  }

  let logoutError = null;

  try {
    await client.logout();
  } catch (error) {
    logoutError = error;
  }

  try {
    await client.destroy();
  } catch (error) {
    logoutError = logoutError || error;
  } finally {
    client = null;
    updateStatus({
      state: 'idle',
      qrDataUrl: null,
      account: null,
      lastError: logoutError ? `Sessao local fechada. Aviso: ${logoutError.message}` : null
    });
  }

  return getStatus();
}

async function getGroups() {
  if (!isReady()) {
    throw new Error('WhatsApp ainda nao esta conectado.');
  }

  const groups = await getGroupsFromWhatsAppPage();
  return groups
    .map((group) => ({
      id: normalizeGroupId(group.id),
      name: String(group.name || group.id || '').trim(),
      participantsCount: Number.isFinite(group.participantsCount) ? group.participantsCount : null
    }))
    .filter((group) => group.id && group.name)
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

async function sendMessageToGroup(groupId, message) {
  if (!isReady()) {
    throw new Error('WhatsApp ainda nao esta conectado.');
  }

  const selectedGroupId = normalizeGroupId(groupId);
  const groups = await getGroups();
  const group = groups.find((item) => item.id === selectedGroupId);

  if (!group) {
    throw new Error('O destino selecionado nao parece ser um grupo.');
  }

  await client.sendMessage(selectedGroupId, message);
  return {
    groupId: selectedGroupId,
    name: group.name
  };
}

module.exports = {
  setRealtime,
  connect,
  logout,
  getStatus,
  getGroups,
  sendMessageToGroup,
  isReady
};
