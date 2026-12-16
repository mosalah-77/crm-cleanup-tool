// One answer for all of this person's HubSpot writes.
const all = $input.all().map((i) => i.json);
const limited = all.find((r) => r.statusCode === 429);
if (limited) return [{ json: { result: 'wait', system: 'HubSpot', seconds: Number(limited.headers['retry-after']) || 10 } }];
const bad = all.find((r) => r.statusCode >= 400 || r.statusCode === 207);
return [{ json: { result: bad ? 'failed' : 'ok', system: 'HubSpot', code: bad?.statusCode } }];
