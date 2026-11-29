#!/usr/bin/env node
// The request script of the `projects` group (card OD-B2). It drives the engine through the parity
// recorder, in order, so the cases are a replayable story: made on an empty data folder, changed,
// read back, deleted. The bodies are the ones Spekin's client and OpenDesign's mounted screens send
// (captured from them in a browser), with fictional Meranti Yard data. Record in the fixture
// (docs/handoff/real-app.md, "How the parity gate works"):
//   SPEKIN_RECORD_PORT=9187 node tools/parity/scenarios/projects.mjs
import { request } from 'node:http';
import { LOOPBACK, port } from '../lib.mjs';

const target = port(process.env, 'SPEKIN_RECORD_PORT', 8791);

function send(method, path, { body, headers = {} } = {}) {
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
  const sent = payload ? { 'content-type': 'application/json', 'content-length': payload.length, ...headers } : headers;
  return new Promise((resolve, reject) => {
    const req = request({ host: LOOPBACK, port: target, method, path, headers: sent, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString();
        console.log(res.statusCode + ' ' + method + ' ' + path);
        let value = text;
        try {
          value = JSON.parse(text);
        } catch {
          // not JSON
        }
        resolve({ status: res.statusCode, body: value });
      });
    });
    req.on('error', reject);
    req.end(payload ?? undefined);
  });
}

// The engine orders its list by the time of the last change: keep two changes out of one millisecond.
const pause = () => new Promise((resolve) => setTimeout(resolve, 25));
async function call(method, path, options, status = 200) {
  await pause();
  const answer = await send(method, path, options);
  if (answer.status !== status) throw new Error(method + ' ' + path + ' answered ' + answer.status + ', the script expects ' + status + ': ' + JSON.stringify(answer.body));
  return answer.body;
}
const create = (body, status) => call('POST', '/api/projects', { body }, status);
const patch = (id, body, status) => call('PATCH', '/api/projects/' + id, { body }, status);
const get = (path, status) => call('GET', '/api/projects' + path, {}, status);

const main = async () => {
  const empty = await get('');
  if (empty.projects?.length) throw new Error('record on an empty data folder: the engine already holds ' + empty.projects.length + ' project(s)');

  // Spekin's own client (apps/web/src/data/od.ts).
  const gate = await create({ id: 'meranti-gate-log', name: 'Meranti gate log', pendingPrompt: 'A gate log for the Meranti Yard', metadata: { kind: 'prototype' } });
  // The New project dialog of OpenDesign's screens.
  await create({ id: 'meranti-berth-board', name: 'Berth board', skillId: null, designSystemId: 'default', metadata: { kind: 'prototype', platform: 'responsive', platformTargets: ['responsive'], fidelity: 'high-fidelity', nameSource: 'user' }, automaticStrategyTaskProfile: 'prototype' });
  // The Home composer: a client conversation id, no design system, required plugin inputs missing.
  await create({ id: 'meranti-yard-note', conversationId: 'meranti-yard-note-chat', name: 'Yard Note', skillId: null, designSystemId: null, pendingPrompt: 'A note for the yard office', metadata: { kind: 'other', nameSource: 'prompt' }, conversationMode: 'design', pluginInputs: { prompt: 'A note for the yard office' } });
  // The other automatic routes.
  await create({ id: 'meranti-yard-deck', name: 'Yard deck', metadata: { kind: 'deck' } });
  await create({ id: 'meranti-crane-poster', name: 'Crane poster', metadata: { kind: 'image' } });
  await create({ id: 'meranti-crane-photo', name: 'Crane photo', metadata: { kind: 'image' }, pluginInputs: { subject: 'A yard crane at dawn' } });
  await create({ id: 'meranti-new-generation', name: 'Template run', metadata: { kind: 'template' }, pluginInputs: { artifactKind: 'dashboard', audience: 'yard planners', topic: 'berth plan' } });
  await create({ id: 'meranti-chat', name: 'Chat only', metadata: { kind: 'prototype' }, conversationMode: 'chat' });
  await create({ id: 'meranti-clone', name: 'Clone', pendingPrompt: 'Copy https://example.invalid/yard', metadata: { kind: 'prototype', intent: 'web-clone' } });
  await create({ id: 'meranti-marketing', name: 'Launch page', metadata: { kind: 'prototype', intent: 'marketing' }, automaticStrategyTaskProfile: 'marketing' });
  await create({ id: 'meranti-motion', name: 'Motion', metadata: { kind: 'video', intent: 'motion-design' } });
  await create({ id: 'meranti-alias', name: 'Alias skill', skillId: 'editorial-collage', designSystemId: '', skipDiscoveryBrief: true });
  await create({ id: 'meranti.plain_1', name: '  Plain  ', customInstructions: 'Use plain words.' });

  // Refusals of create.
  await create({ id: 'meranti-gate-log', name: 'Second gate log' }, 400);
  await create({ id: 'meranti/escape', name: 'x' }, 400);
  await create({ id: '..', name: 'x' }, 400);
  await create({ name: 'no id' }, 400);
  await create({ id: 'meranti-bad', name: '   ' }, 400);
  await create({ id: 'meranti-bad', name: 'x', conversationId: 'a/b' }, 400);
  await create({ id: 'meranti-bad', name: 'x', metadata: { kind: 'prototype', baseDir: '/tmp' } }, 400);
  await create({ id: 'meranti-bad', name: 'x', metadata: { kind: 'prototype', fromTrustedPicker: true } }, 400);
  await create({ id: 'meranti-bad', name: 'x', metadata: { kind: 'prototype', orchestratorWorkspace: {} } }, 400);
  await create({ id: 'meranti-bad', name: 'x', metadata: { kind: 'prototype', _commentFiles: {} } }, 400);
  await create({ id: 'meranti-bad', name: 'x', metadata: { kind: 'prototype', linkedDirs: ['relative/folder'] } }, 400);
  await create({ id: 'meranti-bad', name: 'x', customInstructions: 5 }, 400);
  await create({ id: 'meranti-bad', name: 'x', customInstructions: 'a'.repeat(5001) }, 400);
  await create({ id: 'meranti-bad', name: 'x', skipDiscoveryBrief: 'yes' }, 400);
  await create({ id: 'meranti-bad', name: 'x', skillCatalogScope: {} }, 400);
  await create({ id: 'meranti-bad', name: 'x', designSystemId: 'no-such-system' }, 400);
  await create({ id: 'meranti-bad', name: 'x', designSystemId: 7 }, 400);
  await create({ id: 'meranti-bad', name: 'x', skillId: 'no-such-skill' }, 400);
  await create({ id: 'meranti-bad', name: 'x', projectLocationId: 'no-such-place' }, 400);
  await create({ id: 'meranti-bad', name: 'x', automaticStrategyTaskProfile: 'poster' }, 400);
  await create({ id: 'meranti-bad', name: 'x', metadata: { kind: 'deck' }, automaticStrategyTaskProfile: 'prototype' }, 400);
  await create({ id: 'meranti-bad', name: 'x', exampleReference: {} }, 400);

  await get('');
  await get('/meranti-gate-log');
  await get('/meranti-yard-note?ensureDir=1');
  await get('/meranti.plain_1');
  await get('/meranti-bad', 404);

  // Rename (the card menu), and what the studio sends on open.
  await patch('meranti-gate-log', { name: 'Meranti gate log, west' });
  await patch('meranti-yard-note', { pendingPrompt: null });
  // A metadata change that sends the daemon-owned binding back, and one that leaves it out.
  await patch('meranti-gate-log', { metadata: { kind: 'prototype', scenarioBinding: gate.project.metadata.scenarioBinding, nameSource: 'user' } });
  await patch('meranti-gate-log', { metadata: { kind: 'prototype', platform: 'desktop' } });
  await patch('meranti-berth-board', { metadata: { kind: 'prototype' }, customInstructions: 'Berths first.' });
  await patch('meranti-berth-board', { designSystemId: null, skillId: 'editorial-collage', appliedPluginSnapshotId: 'ignored' });
  await patch('meranti.plain_1', { customInstructions: null, pendingPrompt: '', metadata: { kind: 'other' } });
  await patch('meranti.plain_1', { metadata: null });

  // Refusals of update.
  await patch('meranti-bad', { name: 'x' }, 404);
  await patch('meranti-gate-log', { lastUserQueryAt: 1 }, 400);
  await patch('meranti-gate-log', { metadata: { kind: 'prototype', scenarioBinding: { snapshotId: 'mine' } } }, 400);
  await patch('meranti-gate-log', { metadata: { kind: 'prototype', strategyBinding: {} } }, 400);
  await patch('meranti-berth-board', { metadata: null }, 400);
  await patch('meranti-gate-log', { metadata: { kind: 'prototype', baseDir: '/tmp' } }, 400);
  await patch('meranti-gate-log', { metadata: { kind: 'prototype', localCatalogScopes: {} } }, 400);
  await patch('meranti-gate-log', { metadata: { kind: 'prototype', exampleBinding: {} } }, 400);
  await patch('meranti-gate-log', { metadata: { kind: 'prototype', linkedDirs: ['relative'] } }, 400);
  await patch('meranti-gate-log', { customInstructions: 'a'.repeat(5001) }, 400);
  await patch('meranti-gate-log', { designSystemId: 'no-such-system' }, 400);
  await patch('meranti-gate-log', { skillId: 'no-such-skill' }, 400);
  await patch('meranti-gate-log', { name: null }, 400);

  // What the screens read about one project.
  await get('/meranti-gate-log/workspace-scope');
  await get('/meranti-bad/workspace-scope', 404);
  await get('/meranti-gate-log/share-state', 409);
  await get('/meranti-gate-log/tabs');
  await call('PUT', '/api/projects/meranti-gate-log/tabs', { body: { tabs: ['index.html', 'notes.md'], active: 'notes.md' } });
  await get('/meranti-gate-log/tabs');
  await call('PUT', '/api/projects/meranti-gate-log/tabs', { body: { tabs: [], active: 3, browserTabs: [{ id: 'b1', label: 'Yard', url: 'https://example.invalid', insertAfter: null, title: ' ', extra: 1 }, { id: '', label: 'dropped' }, 'dropped'] } });
  await get('/meranti-gate-log/tabs');
  await call('PUT', '/api/projects/meranti-gate-log/tabs', { body: {} });
  await call('PUT', '/api/projects/meranti-gate-log/tabs', { body: { tabs: [1] } }, 400);
  await call('PUT', '/api/projects/meranti-gate-log/tabs', { body: { tabs: [], browserTabs: 'x' } }, 400);
  await get('/meranti-bad/tabs', 404);
  await call('PUT', '/api/projects/meranti-bad/tabs', { body: { tabs: [] } }, 404);

  // Delete is permanent in the engine. Spekin's screens never reach it (the OD-C12 guard).
  await get('');
  await call('DELETE', '/api/projects/meranti-crane-poster');
  await call('DELETE', '/api/projects/meranti-crane-poster', {}, 404);
  await get('/meranti-crane-poster', 404);
  await get('/meranti-crane-poster/tabs', 404);
  await create({ id: 'meranti-crane-poster', name: 'Crane poster again' });
  await get('');

  // The engine runs programs on this computer: a foreign page must not reach it.
  await call('GET', '/api/projects', { headers: { origin: 'https://example.invalid' } }, 403);
  await call('DELETE', '/api/projects/meranti-gate-log', { headers: { origin: 'https://example.invalid' } }, 403);
  await get('/meranti-gate-log');
};

main().catch((error) => {
  console.error('projects scenario: ' + error.message);
  process.exit(1);
});
