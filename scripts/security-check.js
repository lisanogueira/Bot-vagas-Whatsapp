const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const SKIPPED_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', '.playwright-cli', 'output']);
const ignoredRiskDirs = new Set();
const CONTENT_SKIP_FILES = new Set([
  '.gitignore',
  '.env.example',
  'README.md',
  'scripts/security-check.js'
]);
const RISKY_NAME_PATTERNS = [
  /^\.env(\..+)?$/,
  /^creds\.json$/,
  /^store\.json$/,
  /^qr.*\.(png|jpe?g)$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /\.sqlite3?$/i,
  /\.db$/i,
  /\.log$/i
];
const RISKY_DIR_PARTS = [
  '.wwebjs_auth',
  '.wwebjs_cache',
  'auth_info_baileys',
  'baileys_auth_info',
  'session',
  'sessions',
  'data',
  'logs',
  'exports',
  'downloads'
];
const CONTENT_PATTERNS = [
  /-----BEGIN (RSA |EC |OPENSSH |PRIVATE )?PRIVATE KEY-----/,
  /\b(token|api[_-]?key|secret|password)\s*=\s*["']?[A-Za-z0-9_\-./:]{12,}/i,
  /\bwhatsapp\b.*\b(session|token|secret|auth)\b/i
];

function relativePath(fullPath) {
  return path.relative(ROOT_DIR, fullPath).replace(/\\/g, '/');
}

function listFiles(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    if (entry.isDirectory() && SKIPPED_DIRS.has(entry.name)) continue;

    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const relDir = `${relativePath(fullPath)}/`;
      if (RISKY_DIR_PARTS.includes(entry.name) && isIgnored(relDir)) {
        ignoredRiskDirs.add(relDir);
        continue;
      }

      files.push(...listFiles(fullPath));
    } else {
      files.push(fullPath);
    }
  }

  return files;
}

function git(args) {
  return execFileSync('git', args, {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8'
  });
}

function isIgnored(relPath) {
  try {
    git(['check-ignore', '-q', relPath]);
    return true;
  } catch {
    return false;
  }
}

function isTracked(relPath) {
  try {
    git(['ls-files', '--error-unmatch', relPath]);
    return true;
  } catch {
    return false;
  }
}

function looksBinary(buffer) {
  return buffer.includes(0);
}

function hasRiskyName(relPath) {
  const parts = relPath.split('/');
  const filename = parts.at(-1);

  if (parts.some((part) => RISKY_DIR_PARTS.includes(part))) return true;
  return RISKY_NAME_PATTERNS.some((pattern) => pattern.test(filename));
}

function hasRiskyContent(fullPath) {
  if (CONTENT_SKIP_FILES.has(relativePath(fullPath))) return false;

  let buffer;
  try {
    buffer = fs.readFileSync(fullPath);
  } catch (error) {
    if (['EBUSY', 'EACCES', 'EPERM'].includes(error.code)) return false;
    throw error;
  }

  if (buffer.length > 1024 * 1024 || looksBinary(buffer)) return false;

  const text = buffer.toString('utf8');
  return CONTENT_PATTERNS.some((pattern) => {
    const match = text.match(pattern);
    if (!match) return false;
    return !/process\.env\./.test(match[0]);
  });
}

const files = listFiles(ROOT_DIR);
const findings = [...ignoredRiskDirs].map((relPath) => ({
  relPath,
  nameRisk: true,
  contentRisk: false,
  ignored: true,
  tracked: false,
  directory: true
}));

for (const fullPath of files) {
  const relPath = relativePath(fullPath);
  if (relPath === '.env.example') continue;

  const nameRisk = hasRiskyName(relPath);
  const contentRisk = nameRisk ? false : hasRiskyContent(fullPath);

  if (!nameRisk && !contentRisk) continue;

  findings.push({
    relPath,
    nameRisk,
    contentRisk,
    ignored: isIgnored(relPath),
    tracked: isTracked(relPath)
  });
}

const unsafe = findings.filter((finding) => finding.tracked || !finding.ignored);

if (!findings.length) {
  console.log('OK: nenhum arquivo sensivel encontrado.');
  process.exit(0);
}

for (const finding of findings) {
  const status = finding.tracked ? 'RASTREADO' : finding.ignored ? 'ignorado' : 'nao ignorado';
  console.log(`${status}: ${finding.relPath}`);
}

if (unsafe.length) {
  console.error('Falha: existem arquivos sensiveis rastreados ou nao cobertos pelo .gitignore.');
  process.exit(1);
}

console.log('OK: arquivos sensiveis encontrados estao cobertos pelo .gitignore.');
