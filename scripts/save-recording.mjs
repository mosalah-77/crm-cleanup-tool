// Saves a finished run, its undo and its undo file as the recording the page shows while n8n sleeps.
// node scripts/save-recording.mjs <page address> <run id>
import fs from 'node:fs';
const [base, id] = process.argv.slice(2);
const get = async (p) => { const r = await fetch(`${base}/api/jobs/${p}`); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); };
const run = await get(id), undo = run.undone_by ? await get(run.undone_by) : null, file = await get(`${id}/undo.json`);
const write = (name, data) => fs.writeFileSync(new URL(`../public/data/${name}`, import.meta.url), JSON.stringify(data, null, 1) + '\n');
write('recorded.json', { run, undo });
write('recorded-undo.json', file);
console.log(`saved ${run.items.length} people, ${run.logs.length} log lines${undo ? ', with its undo' : ''}`);
