// dist/nvf-erp-tienda-de-ejemplo-<versión>.zip: examples/tienda lista para descargar, con
// la librería adentro (vendor/) para no depender de npm. Después de `npm run dist`:
//   node scripts/pack-example.mjs
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const sdk = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const example = JSON.parse(readFileSync(path.join(root, 'examples/tienda/package.json'), 'utf8'));
const tgz = `nvf-erp-store-sdk-${sdk.version}.tgz`;
const name = `nvf-erp-tienda-de-ejemplo-${example.version}`;

const work = mkdtempSync(path.join(tmpdir(), 'tienda-'));
const dir = path.join(work, name);
const skip = new Set(['node_modules', 'data', '.env', 'package-lock.json']);
cpSync(path.join(root, 'examples/tienda'), dir, { recursive: true, filter: (src) => !skip.has(path.basename(src)) });
mkdirSync(path.join(dir, 'vendor'));
cpSync(path.join(root, 'dist', tgz), path.join(dir, 'vendor', tgz));
example.dependencies['nvf-erp-store-sdk'] = `file:./vendor/${tgz}`;
writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify(example, null, 2)}\n`);

const zip = path.join(root, 'dist', `${name}.zip`);
rmSync(zip, { force: true });
execFileSync('zip', ['-q', '-X', '-r', zip, name], { cwd: work });
rmSync(work, { recursive: true });

const files = readdirSync(path.join(root, 'dist')).filter((f) => /\.(tgz|zip)$/.test(f)).sort();
const sums = execFileSync('shasum', ['-a', '256', ...files], { cwd: path.join(root, 'dist') }).toString();
writeFileSync(path.join(root, 'dist', 'SHA256SUMS'), sums);
process.stdout.write(sums);
