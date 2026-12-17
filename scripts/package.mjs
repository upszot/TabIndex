import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const distDir = path.join(root, 'dist');
fs.mkdirSync(distDir, { recursive: true });

const zipName = `tabindex-v${manifest.version}.zip`;
const zipPath = path.join(distDir, zipName);
if (fs.existsSync(zipPath)) {
  fs.unlinkSync(zipPath);
}

// Solo incluir archivos de runtime necesarios para Chrome Web Store / Carga descomprimida
const includePaths = ['manifest.json', 'assets', 'src'];

function tryZipCli() {
  execFileSync('zip', ['-rq', zipPath, ...includePaths], { cwd: root });
}

function fallbackPythonZip() {
  const pyScript = [
    'import os, sys, zipfile',
    'root, out_zip = sys.argv[1], sys.argv[2]',
    'targets = sys.argv[3:]',
    'with zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED) as zf:',
    '  for item in targets:',
    '    full = os.path.join(root, item)',
    '    if os.path.isfile(full):',
    '      zf.write(full, item)',
    '    else:',
    '      for dirpath, _, filenames in os.walk(full):',
    '        for fn in sorted(filenames):',
    '          fp = os.path.join(dirpath, fn)',
    '          zf.write(fp, os.path.relpath(fp, root))',
  ].join('\n');

  execFileSync('python3', ['-c', pyScript, root, zipPath, ...includePaths]);
}

try {
  tryZipCli();
} catch {
  fallbackPythonZip();
}

const sizeKB = (fs.statSync(zipPath).size / 1024).toFixed(1);
console.log(`✔ Paquete generado: dist/${zipName} (${sizeKB} KB)`);
