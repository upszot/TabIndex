import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', 'dist'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

// 1. Validar manifest.json y consistencia de versión con package.json
const manifestPath = path.join(root, 'manifest.json');
const pkgPath = path.join(root, 'package.json');

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

if (manifest.manifest_version !== 3) {
  throw new Error(`manifest_version debe ser 3 (actual: ${manifest.manifest_version})`);
}

if (!/^\d+\.\d+\.\d+$/.test(manifest.version || '')) {
  throw new Error(`Formato de versión inválido en manifest.json: ${manifest.version}`);
}

if (manifest.version !== pkg.version) {
  throw new Error(
    `Versión desalineada: manifest.json (${manifest.version}) !== package.json (${pkg.version})`
  );
}

const referencedPaths = [
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
  manifest.action?.default_popup,
  manifest.background?.service_worker,
].filter(Boolean);

for (const rel of referencedPaths) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) {
    throw new Error(`Archivo referenciado en manifest.json no existe: ${rel}`);
  }
}

console.log(
  `✔ manifest.json v${manifest.version} OK (${referencedPaths.length} rutas verificadas, ${
    (manifest.permissions || []).length
  } permisos)`
);

// 2. Verificar sintaxis ESM de todos los archivos .js y .mjs
const allFiles = walk(root);
const jsFiles = allFiles.filter((f) => f.endsWith('.js') || f.endsWith('.mjs'));
for (const file of jsFiles) {
  execFileSync(process.execPath, ['--check', file]);
}
console.log(`✔ Sintaxis JS OK (${jsFiles.length} archivos verificados)`);

// 3. Verificar cumplimiento CSP de Manifest V3 en los HTML de la extensión
const htmlFiles = allFiles.filter((f) => f.endsWith('.html'));
for (const file of htmlFiles) {
  const html = fs.readFileSync(file, 'utf8');
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) {
    throw new Error(`Script inline detectado (violación CSP MV3) en ${path.relative(root, file)}`);
  }
  if (/\son[a-z]+\s*=/i.test(html)) {
    throw new Error(
      `Manejador de evento inline detectado (violación CSP MV3) en ${path.relative(root, file)}`
    );
  }
}
console.log(`✔ CSP Manifest V3 OK (${htmlFiles.length} archivos HTML verificados)`);
