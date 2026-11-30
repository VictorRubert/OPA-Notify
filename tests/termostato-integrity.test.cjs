const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.join(__dirname, '..');
const inventory = require('../integrations/termostato-originals.json');

test('Bundled Termostato files match the imported 2.23.0 source', () => {
  function files(dir) {
    return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry =>
      entry.isDirectory() ? files(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]);
  }
  assert.deepEqual(files('termostato').sort(), Object.keys(inventory.sha256).sort());
  for (const [file, hash] of Object.entries(inventory.sha256)) {
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex'), hash, file);
  }
});

test('Termostato modules keep original order with Notify adapter before bootstrap', () => {
  const manifest = require('../manifest.json');
  const entry = manifest.content_scripts.find(e => e.js.includes('termostato/src/main.js'));
  assert.deepEqual(entry.js.filter(p => p.startsWith('termostato/')), inventory.scripts.map(p => `termostato/${p}`));
  assert.equal(entry.js.at(-2), 'integrations/termostato.js');
  assert.deepEqual(entry.css, ['termostato/styles.css']);
  assert.equal(inventory.version, '2.23.0');
  assert.equal(entry.world || 'ISOLATED', 'ISOLATED');
  for (const permission of inventory.permissions) assert(manifest.permissions.includes(permission));
  assert.equal(fs.existsSync(path.join(root, 'termostato/manifest.json')), false);
});
