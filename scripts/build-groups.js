// Works out each list's duplicate groups once, so the Worker can check a visitor's choices
// without comparing thousands of pairs per request. Run: node scripts/build-groups.js
const fs = require('node:fs');
const path = require('node:path');
const { findGroups } = require('../public/rules.js');
const { score } = require('./score.js');
const root = path.join(__dirname, '..');
const out = {};
for (const id of ['a', 'b', 'c']) {
  const rows = JSON.parse(fs.readFileSync(path.join(root, 'public/data', `${id}.json`), 'utf8'));
  out[id] = { rows: Object.fromEntries(rows.map((r) => [r.record_key, r])), groups: Object.fromEntries(findGroups(rows).map((g) => [g.id, g.members])) };
}
fs.writeFileSync(path.join(root, 'worker/lists.json'), JSON.stringify(out) + '\n');
// What the rules get wrong, shown on the page.
fs.writeFileSync(path.join(root, 'public/data/misses.json'), JSON.stringify(Object.fromEntries(Object.keys(out).map((id) => [id, score(id).missed.map((k, i) => ({ rows: k.split(' '), why: score(id).missed_why[i] }))])), null, 2) + '\n');
console.log(Object.entries(out).map(([k, v]) => `${k}: ${Object.keys(v.groups).length} groups`).join(', '));
