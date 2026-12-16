// Compares the rules with the answer keys, pair by pair. Run: node scripts/score.js
const fs = require('node:fs');
const path = require('node:path');
const R = require('../public/rules.js');
const read = (p) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', p), 'utf8'));

function score(id) {
  const rows = read(`public/data/${id}.json`), key = read(`answers/${id}.json`);
  const truth = new Set(key.same_person.flatMap((g) => g.flatMap((a, i) => g.slice(i + 1).map((b) => [a, b].sort().join(' ')))));
  const found = new Map(R.findPairs(rows).map((p) => [[p.a, p.b].sort().join(' '), p.result]));
  const count = (f) => [...found].filter(f).length;
  return {
    rows: rows.length, same_person_pairs: truth.size,
    likely_right: count(([k, r]) => r === 'Likely same' && truth.has(k)),
    likely_wrong: count(([k, r]) => r === 'Likely same' && !truth.has(k)),
    check_same: count(([k, r]) => r === 'Check' && truth.has(k)),
    check_different: count(([k, r]) => r === 'Check' && !truth.has(k)),
    missed: [...truth].filter((k) => !found.has(k)),
    missed_why: key.planted.filter((p) => [...truth].some((k) => !found.has(k) && k.split(' ').every((x) => p.rows.includes(x)))).map((p) => p.note),
    unplanned: [...found.keys()].filter((k) => !key.planted.some((p) => k.split(' ').every((x) => p.rows.includes(x)))),
  };
}
module.exports = { score };
if (require.main === module) for (const id of ['a', 'b', 'c']) console.log(id, score(id));
