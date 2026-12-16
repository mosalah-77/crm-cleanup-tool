// Builds the four n8n workflows with rules.js pasted into their Code nodes, so n8n and the page share one rules file.
//   node scripts/build-workflows.js           writes n8n/workflows/*.json with placeholders, safe to publish
//   node scripts/build-workflows.js --local   writes n8n/.build/all.json from n8n/config.local.json, for importing
// Credentials are referenced by id only. The keys themselves stay inside n8n.
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const rules = read('public/rules.js').split("if (typeof module === 'object'")[0].trimEnd();

function build(cfg) {
  const AIRTABLE = `https://api.airtable.com/v0/${cfg.airtable_base}/Enrolments`;
  const CONTACTS = 'https://api.hubapi.com/crm/v3/objects/contacts';
  const ID = { poll: 'crmCleanup1Poll', run: 'crmCleanup2Run0', reset: 'crmCleanup3Rset', crash: 'crmCleanup4Crsh' };
  const code = (file, withRules = true) => (withRules ? rules + '\n\n' : '') + read(`n8n/code/${file}`).replaceAll('__AIRTABLE_URL__', AIRTABLE);

  const node = (name, type, typeVersion, position, parameters, extra = {}) => ({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, type: `n8n-nodes-base.${type}`, typeVersion, position, parameters, ...extra });
  const retry = { retryOnFail: true, maxTries: 3, waitBetweenTries: 3000 };
  const AUTH = {
    page: { p: { authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth' }, c: { httpHeaderAuth: cfg.credentials.page } },
    airtable: { p: { authentication: 'predefinedCredentialType', nodeCredentialType: 'airtableTokenApi' }, c: { airtableTokenApi: cfg.credentials.airtable } },
    hubspot: { p: { authentication: 'predefinedCredentialType', nodeCredentialType: 'hubspotAppToken' }, c: { hubspotAppToken: cfg.credentials.hubspot } },
  };
  const FULL = { response: { response: { fullResponse: true, neverError: true } } };
  const http = (name, pos, system, method, url, body, options = {}, extra = retry) => node(name, 'httpRequest', 4.2, pos, {
    method, url, ...AUTH[system].p, ...(body && { sendBody: true, specifyBody: 'json', jsonBody: body }), options,
  }, { credentials: AUTH[system].c, ...extra });
  const page = (name, pos, what, body, options, extra) => http(name, pos, 'page', 'POST', `${cfg.worker_url}/api/n8n/${what}`, body, options, extra);
  const iff = (name, pos, expr) => node(name, 'if', 2.2, pos, {
    conditions: { options: { caseSensitive: true, typeValidation: 'loose', version: 2 }, combinator: 'and', conditions: [{ id: '1', leftValue: `={{ ${expr} }}`, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }] }, looseTypeValidation: true, options: {},
  });
  const pick = (name, pos, value, outputs) => node(name, 'switch', 3.2, pos, {
    rules: { values: outputs.map((o, i) => ({ conditions: { options: { caseSensitive: true, typeValidation: 'loose', version: 2 }, combinator: 'and', conditions: [{ id: String(i), leftValue: `={{ ${value} }}`, rightValue: o, operator: { type: 'string', operation: 'equals' } }] }, renameOutput: true, outputKey: o })) }, looseTypeValidation: true, options: {},
  });
  const js = (name, pos, jsCode) => node(name, 'code', 2, pos, { jsCode });
  const sub = (name, pos, id, wait) => node(name, 'executeWorkflow', 1.2, pos, { workflowId: { __rl: true, mode: 'id', value: id }, options: { waitForSubWorkflow: wait } });
  const start = (name, pos) => node(name, 'executeWorkflowTrigger', 1.1, pos, { inputSource: 'passthrough' });
  const note = (name, pos, width, height, content, color = 7) => ({ id: name, name, type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: pos, parameters: { content, width, height, color } });
  // links: [from, to] or [from, to, output number]
  const wire = (links) => {
    const c = {};
    for (const [from, to, out = 0] of links) { const m = ((c[from] ??= { main: [] }).main); while (m.length <= out) m.push([]); m[out].push({ node: to, type: 'main', index: 0 }); }
    return c;
  };
  const workflow = (id, name, nodes, links, settings = {}) => ({ id, name, active: false, nodes, connections: wire(links), settings: { executionOrder: 'v1', ...settings } });
  const NEXT = `$('Next person').first().json`, CHECK = `$('Recheck against live records').first().json`;

  const poll = workflow(ID.poll, 'CRM cleanup 1: look for approved jobs', [
    note('About', [-60, -220], 900, 170, '## Look for approved jobs\nEvery 15 seconds n8n asks the demo page whether someone approved a job. n8n always calls out, so nothing on the internet can reach this machine. The page hands out one job at a time.'),
    node('Every 15 seconds', 'scheduleTrigger', 1.2, [0, 0], { rule: { interval: [{ field: 'seconds', secondsInterval: 15 }] } }),
    http('Any work?', [220, 0], 'page', 'POST', `${cfg.worker_url}/api/n8n/claim`, null, {}, { onError: 'continueRegularOutput' }),
    iff('Got a job?', [440, 0], '!!$json.job'),
    sub('Run the job', [660, -20], ID.run, false),
  ], [['Every 15 seconds', 'Any work?'], ['Any work?', 'Got a job?'], ['Got a job?', 'Run the job']], { saveDataSuccessExecution: 'none' });

  const run = workflow(ID.run, 'CRM cleanup 2: write one approved job', [
    note('Note reset', [-60, -260], 1060, 460, '## 1. Set the stage\nThe demo list goes back to its starting state, unless this is an undo or a restart.', 4),
    note('Note check', [1020, -260], 1060, 460, '## 2. Read before writing\nReads both systems, then works the change out again with the same rules the page uses. Edited records are skipped.', 5),
    note('Note write', [2100, -420], 1780, 820, '## 3. Write, then report\nAirtable first, HubSpot second. A “too many requests” answer waits and goes back to step 2, so nothing is written twice.', 6),
    start('Start', [0, 0]),
    iff('Needs a reset?', [200, 0], '$json.job.needs_reset'),
    sub('Reset the demo list', [400, -100], ID.reset, true),
    iff('Pretend a colleague edits?', [600, 0], `!!$('Start').first().json.job.edit`),
    http('Edit one record', [800, -100], 'airtable', 'PATCH', AIRTABLE, `={{ JSON.stringify({ performUpsert: { fieldsToMergeOn: ['record_key'] }, records: [{ fields: { record_key: $('Start').first().json.job.edit.record_key, phone: $('Start').first().json.job.edit.phone } }] }) }}`),
    page('Log the edit', [820, 60], 'event', `={{ JSON.stringify({ job: $('Start').first().json.job.id, type: 'edited', text: $('Start').first().json.job.edit.text }) }}`),

    page('Next person', [1080, 0], 'next', `={{ JSON.stringify({ job: $('Start').first().json.job.id }) }}`),
    iff('Anyone left?', [1260, 0], '!!$json.item'),
    page('Finish', [1440, 100], 'event', `={{ JSON.stringify({ job: $('Start').first().json.job.id, type: 'finish' }) }}`),
    http('Read Airtable', [1440, -100], 'airtable', 'GET', `=${AIRTABLE}?filterByFormula={{ encodeURIComponent('OR(' + $json.item.members.map((k) => "{record_key}='" + k + "'").join(',') + ')') }}`, null, FULL),
    http('Read HubSpot', [1640, -100], 'hubspot', 'POST', `${CONTACTS}/batch/read`, `={{ JSON.stringify({ idProperty: 'demo_key', properties: ['demo_key', 'firstname', 'lastname', 'email', 'phone', 'duplicate_of'], inputs: ${NEXT}.item.hubspot.map((c) => ({ id: c.key })) }) }}`, FULL),
    js('Recheck against live records', [1860, -100], code('recheck.js')),

    pick('What now?', [2140, -100], '$json.action', ['write', 'report', 'wait']),
    iff('Pretend a rate limit?', [2340, -200], `${NEXT}.pretend_limit`),
    page('Get a pretend 429', [2540, -320], 'pretend-limit', null, FULL),
    iff('Airtable to write?', [2540, -160], `${CHECK}.at_writes.length > 0`),
    http('Write to Airtable', [2740, -240], 'airtable', 'PATCH', AIRTABLE, `={{ JSON.stringify({ performUpsert: { fieldsToMergeOn: ['record_key'] }, records: ${CHECK}.at_writes }) }}`, FULL),
    pick('Airtable’s answer', [2940, -240], `$json.statusCode === 429 ? 'wait' : $json.statusCode >= 400 ? 'failed' : 'ok'`, ['ok', 'failed', 'wait']),
    iff('HubSpot to write?', [3140, -160], `${CHECK}.hs_writes.length > 0`),
    js('One call per contact', [3140, 20], `return ${CHECK}.hs_writes.map((json) => ({ json }));`),
    http('Write to HubSpot', [3320, 20], 'hubspot', 'POST', '={{ $json.url }}', '={{ JSON.stringify($json.body) }}', { ...FULL, batching: { batch: { batchSize: 1, batchInterval: 120 } } }),
    js('Read the answers', [3500, 20], code('hubspot-answer.js', false)),
    pick('HubSpot’s answer', [3680, 20], '$json.result', ['ok', 'failed', 'wait']),
    iff('Pretend to stop here?', [3500, -200], `${NEXT}.stop_after`),
    page('Stop without reporting', [3700, -300], 'event', `={{ JSON.stringify({ job: ${NEXT}.job, type: 'stop', text: 'Pretend crash: n8n wrote ' + ${NEXT}.item.label + ' and stopped before it could report back. Press Restart.' }) }}`),
    page('Report: written', [3700, -140], 'event', `={{ JSON.stringify({ job: ${NEXT}.job, type: 'item', ...${CHECK}.report }) }}`),
    page('Report: not written', [2340, 60], 'event', `={{ JSON.stringify({ job: ${NEXT}.job, type: 'item', ...${CHECK}.report }) }}`),
    page('Report: refused', [3140, 220], 'event', `={{ JSON.stringify({ job: ${NEXT}.job, type: 'item', seq: ${NEXT}.item.seq, status: 'failed', note: 'Refused by the system', text: ${NEXT}.item.label + ': ' + ($json.system || 'Airtable') + ' refused the change (' + ($json.code || $json.statusCode) + '), so it was not finished.' }) }}`),
    page('Log the wait', [2540, 240], 'event', `={{ JSON.stringify({ job: ${NEXT}.job, type: 'wait', pretend: !!${NEXT}.pretend_limit, system: $json.system || 'Airtable', seconds: $json.seconds || Number($json.headers?.['retry-after']) || 30 }) }}`),
    node('Wait it out', 'wait', 1.1, [2340, 240], { amount: `={{ $('Log the wait').first().json.seconds }}`, unit: 'seconds' }),
  ], [
    ['Start', 'Needs a reset?'], ['Needs a reset?', 'Reset the demo list'], ['Needs a reset?', 'Pretend a colleague edits?', 1], ['Reset the demo list', 'Pretend a colleague edits?'],
    ['Pretend a colleague edits?', 'Edit one record'], ['Pretend a colleague edits?', 'Next person', 1], ['Edit one record', 'Log the edit'], ['Log the edit', 'Next person'],
    ['Next person', 'Anyone left?'], ['Anyone left?', 'Read Airtable'], ['Anyone left?', 'Finish', 1], ['Read Airtable', 'Read HubSpot'], ['Read HubSpot', 'Recheck against live records'],
    ['Recheck against live records', 'What now?'], ['What now?', 'Pretend a rate limit?'], ['What now?', 'Report: not written', 1], ['What now?', 'Log the wait', 2],
    ['Pretend a rate limit?', 'Get a pretend 429'], ['Pretend a rate limit?', 'Airtable to write?', 1], ['Get a pretend 429', 'Airtable’s answer'],
    ['Airtable to write?', 'Write to Airtable'], ['Airtable to write?', 'HubSpot to write?', 1], ['Write to Airtable', 'Airtable’s answer'],
    ['Airtable’s answer', 'HubSpot to write?'], ['Airtable’s answer', 'Report: refused', 1], ['Airtable’s answer', 'Log the wait', 2],
    ['HubSpot to write?', 'One call per contact'], ['HubSpot to write?', 'Pretend to stop here?', 1], ['One call per contact', 'Write to HubSpot'], ['Write to HubSpot', 'Read the answers'], ['Read the answers', 'HubSpot’s answer'],
    ['HubSpot’s answer', 'Pretend to stop here?'], ['HubSpot’s answer', 'Report: refused', 1], ['HubSpot’s answer', 'Log the wait', 2],
    ['Pretend to stop here?', 'Stop without reporting'], ['Pretend to stop here?', 'Report: written', 1],
    ['Report: written', 'Next person'], ['Report: not written', 'Next person'], ['Report: refused', 'Next person'], ['Log the wait', 'Wait it out'], ['Wait it out', 'Next person'],
  ], { errorWorkflow: ID.crash });

  const reset = workflow(ID.reset, 'CRM cleanup 3: reset the demo list', [
    note('About', [-60, -260], 1120, 200, '## Reset the demo list\nRuns before each job, never during one. The seed list in the repo is the only source. It touches only records whose key starts with `demo-`, writes only what differs, and stops if more than 300 records would change.'),
    start('Start', [0, 0]),
    http('Get the seed list', [200, 0], 'page', 'GET', `=${cfg.worker_url}/data/{{ $json.job.list }}.json`, null),
    node('Once', 'limit', 1, [380, 0], {}),
    http('Read Airtable rows', [560, 0], 'airtable', 'GET', `=${AIRTABLE}?pageSize=100&filterByFormula={{ encodeURIComponent("AND({list}='" + $('Start').first().json.job.list + "',LEFT({record_key},5)='demo-')") }}`, null, {
      pagination: { pagination: { paginationMode: 'updateAParameterInEachRequest', parameters: { parameters: [{ type: 'qs', name: 'offset', value: '={{ $response.body.offset }}' }] }, paginationCompleteWhen: 'other', completeExpression: '={{ !$response.body.offset }}', limitPagesFetched: true, maxRequests: 10 } },
    }),
    http('Read HubSpot contacts', [760, 0], 'hubspot', 'POST', `${CONTACTS}/batch/read`, `={{ JSON.stringify({ idProperty: 'demo_key', properties: ['demo_key', 'firstname', 'lastname', 'email', 'phone', 'duplicate_of'], inputs: $('Get the seed list').all().map((i) => ({ id: i.json.record_key })) }) }}`, {}, { ...retry, executeOnce: true }),
    js('Plan the reset', [960, 0], code('plan-reset.js')),
    node('One write at a time', 'splitInBatches', 3, [1160, 0], { options: {} }),
    page('Reset done', [1380, -140], 'event', `={{ JSON.stringify({ job: $('Start').first().json.job.id, type: 'reset', text: $('Plan the reset').first().json.text }) }}`, {}, { ...retry, executeOnce: true }),
    pick('Which system?', [1380, 60], '$json.system', ['airtable', 'hubspot', 'none']),
    http('Airtable', [1600, 0], 'airtable', '={{ $json.method }}', '={{ $json.url }}', '={{ JSON.stringify($json.body) }}', {}, { ...retry, waitBetweenTries: 5000 }),
    http('HubSpot', [1600, 160], 'hubspot', 'POST', '={{ $json.url }}', '={{ JSON.stringify($json.body) }}'),
  ], [
    ['Start', 'Get the seed list'], ['Get the seed list', 'Once'], ['Once', 'Read Airtable rows'], ['Read Airtable rows', 'Read HubSpot contacts'], ['Read HubSpot contacts', 'Plan the reset'], ['Plan the reset', 'One write at a time'],
    ['One write at a time', 'Reset done'], ['One write at a time', 'Which system?', 1], ['Which system?', 'Airtable'], ['Which system?', 'HubSpot', 1], ['Which system?', 'One write at a time', 2], ['Airtable', 'One write at a time'], ['HubSpot', 'One write at a time'],
  ], { errorWorkflow: ID.crash });

  const crash = workflow(ID.crash, 'CRM cleanup 4: report a crash', [
    note('About', [-60, -200], 760, 150, '## Report a crash\nIf a run fails, the page is told where it stopped and shows a Restart button. The error text stays in n8n.'),
    node('When a run fails', 'errorTrigger', 1, [0, 0], {}),
    page('Tell the page', [240, 0], 'event', `={{ JSON.stringify({ type: 'crash', text: 'n8n stopped with an error at the step “' + ($json.execution?.lastNodeExecuted || 'unknown') + '”. Press Restart to carry on.' }) }}`),
  ], [['When a run fails', 'Tell the page']]);

  return { '1-look-for-jobs': poll, '2-write-one-job': run, '3-reset-demo-list': reset, '4-report-a-crash': crash };
}

const write = (p, data) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), JSON.stringify(data, null, 2) + '\n'); };
if (process.argv.includes('--local')) {
  write('n8n/.build/all.json', Object.values(build(JSON.parse(read('n8n/config.local.json')))));
  console.log('wrote n8n/.build/all.json');
} else {
  for (const [name, w] of Object.entries(build(JSON.parse(read('n8n/config.example.json'))))) write(`n8n/workflows/${name}.json`, w);
  console.log('wrote n8n/workflows');
}
