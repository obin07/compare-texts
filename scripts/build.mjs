// Builds DiffLens for each target:
//   dist/chrome   unpacked Chrome/Edge extension   + dist/difflens-chrome-<version>.zip
//   dist/firefox  unpacked Firefox extension       + dist/difflens-firefox-<version>.zip
//   dist/web      the same app as a plain static web page (no server needed)
// Usage: node scripts/build.mjs [chrome|firefox|web ...]   (no argument = all three)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { build } from 'vite';

const root = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const ALL = ['chrome', 'firefox', 'web'];
const targets = process.argv.slice(2).length ? process.argv.slice(2) : ALL;
for (const t of targets) if (!ALL.includes(t)) { console.error(`Unknown target "${t}". Use: ${ALL.join(', ')}`); process.exit(1); }

for (const target of targets) {
  const outDir = path.join(root, 'dist', target);
  await build({ root, logLevel: 'warn', build: { outDir, emptyOutDir: true } });

  if (target !== 'web') {
    fs.copyFileSync(path.join(root, 'src/background/background.js'), path.join(outDir, 'background.js'));
    const manifest = fs.readFileSync(path.join(root, `manifests/${target}.json`), 'utf8').replace('__VERSION__', pkg.version);
    JSON.parse(manifest); // fail the build on a broken manifest
    fs.writeFileSync(path.join(outDir, 'manifest.json'), manifest);
    const zipPath = path.join(root, 'dist', `difflens-${target}-${pkg.version}.zip`);
    writeZip(outDir, zipPath);
    console.log(`✓ ${target}: dist/${target}  →  ${path.relative(root, zipPath)} (${(fs.statSync(zipPath).size / 1024).toFixed(0)} KB)`);
  } else {
    console.log(`✓ web: dist/web (open app.html from any static web server)`);
  }
}

// ---- Minimal zip writer (deflate), so the build needs no extra packages. ----
function writeZip(dir, zipPath) {
  const files = [];
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name);
      if (fs.statSync(p).isDirectory()) walk(p); else files.push(p);
    }
  };
  walk(dir);
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(path.relative(dir, file).split(path.sep).join('/'));
    const data = fs.readFileSync(file);
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8); local.writeUInt32LE(0, 10); local.writeUInt32LE(crc >>> 0, 14);
    local.writeUInt32LE(deflated.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    chunks.push(local, name, deflated);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(8, 10); c.writeUInt32LE(0, 12); c.writeUInt32LE(crc >>> 0, 16);
    c.writeUInt32LE(deflated.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += local.length + name.length + deflated.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  fs.writeFileSync(zipPath, Buffer.concat([...chunks, cd, end]));
}
