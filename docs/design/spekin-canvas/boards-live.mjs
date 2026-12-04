// Live states on the canvas (5 Dec 2026). Spekin's OWN screens in live mode (`npm run app`, cards OD-A1 to OD-A12)
// had states that were built but drawn on no board (docs/handoff/real-app.md). These boards show them as captured
// from the running app by tools/canvas/capture-live.mjs (project/live/, committed), not drawn: one board per screen,
// at most six states. The fictional Meranti Yard ideas and the repo's mock claude CLI are the only inputs (no real
// agent run). Each state's Data line is the `how` the capture recorded in project/live/live-capture.json. These
// screens exist only in live mode, so the sample-mode state gate skips them (tools/harness/live-only.json).
import { existsSync, readFileSync } from 'node:fs';

export const tier = 'Spekin live mode (captured)';
export const order = 9;

const MANIFEST = new URL('./project/live/live-capture.json', import.meta.url);
const CAPTURED = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : [];

export function boards(K) {
  const { note } = K;
  const REFS = { note: 'Text only. The board each live screen extends is the reference (named under Extends); these windows are captures of the real app in live mode instead of drawings.', shots: [] };
  const got = (code, id) => CAPTURED.find((s) => s.board === code && s.state === id);
  const img = (code, id, label) => {
    const s = got(code, id);
    const [w, h] = (s ? s.viewport : '1440x900').split('x').map(Number);
    // A smaller capture keeps its real size at the left, the notes go to its right; one taller than the 900 px
    // window (the 820x1180 tablet) is shown at 900 px high, in proportion.
    const k = h > 900 ? 900 / h : 1;
    const [dw, dh] = [Math.round(w * k), Math.round(h * k)];
    return `<img class="od-shot" src="live/${s ? s.file : code + '-' + id.replace(/_/g, '-') + '.png'}" width="${w}" height="${h}" style="width:${dw}px;height:${dh}px" alt="${code} ${label}: captured screenshot of Spekin in live mode">`;
  };
  const make = (code, file, name, extends_, lives, states, side) => ({
    file, code, tier: 'SPEKIN LIVE', name,
    ext: `Live mode, captured from the running app, not hand drawn: ${extends_}. Built in Phase A (docs/handoff/real-app.md); these states were drawn on no board before.`,
    lives, refs: REFS,
    views: states.map((v) => ({
      id: v.id, label: v.label, entry: v.entry,
      data: (got(code, v.id) || {}).how || 'Not captured yet: run tools/canvas/capture-live.mjs.',
      html: img(code, v.id, v.label) + v.notes.map(([h, st]) => note(h, st)).join(''),
    })),
    side,
  });
  const live = (route, proof) => `<span><b>Route:</b> <code>${route}</code>, live mode only (<code>npm run app</code>): the engine is OpenDesign's daemon (ADR 0009), Spekin's stages, state and ledger are in the Rust server.</span><span><b>Not in sample mode:</b> the sample harness and CI never load these states, so the state gate marks them live-only. Live proof: <code>${proof}</code>.</span><span><b>Capture:</b> <code>tools/canvas/capture-live.mjs</code> on an isolated HOME and data folder, mock claude CLI only, privacy scan on every PNG.</span>`;
  const MO = (extra) => [...extra, ['Colour and hover', 'Spekin tokens: 120 ms ease-out'], ['Reduce Motion', 'Captured with prefers-reduced-motion on; nothing moves but the run line']];

  const at = (l, t, w = 300) => `left:${l}px;top:${t}px;width:${w}px`;
  const st = (id, label, entry, n1, p1, n2, p2) => ({ id, label, entry, notes: [[n1, p1], [n2, p2]] });
  const built = (id, text, src = 'PRD') => [id, 'built', text, src];

  return [
    make('S49', 'S49-live-projects', 'Live: Projects home states', 'S27 Projects home in live mode (OD-A2, OD-C14: at /spekin)', 'Spekin live mode · /spekin (OpenDesign Home owns /). Extends S27.', [
      st('loading', 'Loading', 'Open /spekin while the project list is still on its way.', '<b>Open Projects</b>: until the list arrives the main panel says Reading your projects and nothing else.', at(400, 160, 330), '<b>No placeholder cards</b>: the rail keeps New project, Home, Projects and Recently deleted usable.', at(760, 160, 330)),
      st('first', 'First project', 'Empty data folder › /spekin.', '<b>No project yet</b>: four domain cards; each opens Create project with that domain chosen.', at(360, 560, 330), '<b>Everything stays on this computer</b>: the line under the cards says so.', at(720, 560, 330)),
      st('create', 'Create project', 'First project › Project control.', '<b>Type the idea</b> (20 to 4,000 characters); Create project stays off until it fits.', at(420, 560, 330), '<b>The name comes from the idea</b>; creating a project costs no credits.', at(1040, 560, 330)),
      st('home', 'Projects listed', 'Home after six projects were made.', '<b>Recent projects</b>, newest first, each with its domain, eight stage dots and 0 of 8 ready.', at(360, 740, 330), '<b>The composer</b> starts a new project with a design run straight away.', at(760, 740, 330)),
      st('deleted', 'Recently deleted', 'Projects › card menu › Delete › Recently deleted.', '<b>Delete is Spekin\'s</b>: the project is kept 30 days with Restore; the engine\'s copy is never deleted.', at(600, 420, 330), '<b>The rail counts it</b>: Recently deleted shows 1, Projects drops to five.', at(960, 420, 330)),
      st('failed', 'Not answering', 'Open /spekin with npm run app stopped.', '<b>The list could not be read</b>: the banner says why and offers Try again.', at(400, 300, 330), '<b>Nothing is guessed</b>: no cards, no counts until the server answers.', at(760, 300, 330)),
    ], {
      must: ['Live S27 lists only real projects from this computer, never the sample.', 'Loading shows Reading your projects, not placeholder cards.', 'An empty data folder shows Start your first project with four domains.', 'Create project needs an idea of 20 to 4,000 characters; the name comes from it.', 'Delete keeps the project 30 days with Restore.', 'When the server does not answer, a banner with Try again replaces the list.'],
      motion: MO([['Dialog', 'Create project fades in over the dimmed page']]),
      stories: [built('F577', 'Live Projects home reads real projects only; it shows Reading your projects while it waits.'), built('F578', 'First run: four domain cards open Create project with that domain chosen.'), built('F579', 'Create project dialog: idea 20 to 4,000 characters, name from the idea, no credits.'), built('F580', 'Recently deleted keeps a project 30 days with Restore; the engine copy stays.'), built('F581', 'A failed list read shows a banner with Try again and no guessed data.')],
      where: live('/spekin', 'tools/e2e/live/od-a2.mjs'),
    }),

    make('S50', 'S50-live-project', 'Live: a project\'s empty, missing and failed states', 'S35 project shell in live mode (OD-A2, OD-A8)', 'Spekin live mode · /p/:project/:stage. Extends S35.', [
      st('empty_planning', 'Planning empty', 'Create project › the new project opens on Planning.', '<b>A new project</b>: eight stages Not started, Planning current, the idea quoted.', at(760, 560, 300), '<b>Start planning</b>, Go to Design or See the agents: the next actions, nothing from the sample.', at(1090, 560, 300)),
      st('design_empty', 'Design empty', 'The new project › stage Design.', '<b>No frames yet</b>: send a message and the pages the agent writes appear here as drafts.', at(760, 640, 300), '<b>Credits 0 of 5,000</b> in the top bar; runs on your own agent never take credits.', at(1090, 640, 300)),
      st('deleted', 'Deleted project', 'The link of a deleted project.', '<b>Opened from an old link</b>: the project says it is in Recently deleted, with the days left.', at(200, 80, 420), '<b>Restore project</b> brings it back with its stages and history.', at(820, 80, 420)),
      st('sample_id', 'Sample id', 'Type /p/meranti-yard/planning in live mode.', '<b>A sample project id</b> in live mode: not a project on this computer; the sample never shows.', at(200, 80, 420), '<b>Go to the start page</b> is the only action.', at(820, 80, 420)),
      st('not_found', 'Unknown id', 'Type an unknown project id.', '<b>Any other unknown id</b> keeps the plain This page does not exist.', at(200, 80, 420), '<b>No project data</b> is read or written for an unknown id.', at(820, 80, 420)),
      st('failed', 'Could not be read', 'Open a project with npm run app stopped.', '<b>The project could not be read</b>: the reason, Try again and Go to Projects home.', at(200, 80, 420), '<b>Loading draws nothing</b> (as the sample shell), so the wait itself has no picture here.', at(820, 80, 420)),
    ], {
      must: ['A new live project shows eight stages Not started with Planning current and the idea quoted.', 'Design with no run says No frames yet.', 'A deleted project\'s link says it is in Recently deleted and offers Restore while days are left.', 'A sample id in live mode says it is not a project on this computer.', 'An unknown id shows This page does not exist.', 'A failed read says so with Try again.'],
      motion: MO([]),
      stories: [built('F582', 'A new live project opens on an honest empty Planning stage with its idea and next actions.'), built('F583', 'Design with no frames says what to do to get the first draft.'), built('F584', 'A deleted project\'s link explains it is in Recently deleted and offers Restore.'), built('F585', 'A sample id in live mode is refused without showing sample data (OD-A8).'), built('F586', 'A project that cannot be read shows the reason and Try again.')],
      where: live('/p/:project/planning, /p/:project/design', 'tools/e2e/live/od-a2.mjs') + '<span><b>Not drawn:</b> the loading state of S35 (it draws nothing, by design).</span>',
    }),

    make('S51', 'S51-live-design-chat', 'Live: design chat, frame and run states', 'S29 frames canvas and the S35 chat in live mode (OD-A3, OD-A3b)', 'Spekin live mode · /p/:project/design. Extends S29 and S35.', [
      st('frame', 'First frame', 'Home composer › Start.', '<b>The first run</b> writes index.html; it shows on the board as Draft r1.', at(760, 600, 300), '<b>The meter</b> counts the agent\'s tokens, billed by your agent\'s plan, at 0 credits.', at(1090, 600, 300)),
      st('preview', 'Preview', 'Frame › View: Preview.', '<b>Preview</b> runs the page in a sandboxed frame, at full width.', at(760, 600, 300), '<b>Edit element</b> and <b>Takes</b> sit beside Hand off.', at(1090, 600, 300)),
      st('markdown', 'Markdown reply', 'Send a question the agent answers in Markdown.', '<b>A Markdown reply</b>: headings, lists, tables and links are drawn; raw HTML in it stays text.', at(760, 600, 300), '<b>Nothing in a reply runs</b>: script and image tricks show as plain lines.', at(1090, 600, 300)),
      st('running', 'Run in progress', 'Send a change; the agent is still working.', '<b>The run line</b> above the composer: who is working, the time, the log and Stop run.', at(760, 600, 300), '<b>The frame stays</b> at its last revision until the run writes.', at(1090, 600, 300)),
      st('stopped', 'Run stopped', 'Running › Stop run.', '<b>Stop run</b>: the reply ends with Stopped; files already written stay as drafts.', at(760, 600, 300), '<b>No credits</b> and no new revision for a stopped run.', at(1090, 600, 300)),
      st('failed', 'Run failed', 'Send a change the agent fails on.', '<b>The run failed</b>: the agent\'s own reason, Send again and Models and usage.', at(760, 600, 300), '<b>The frame keeps</b> its revision; nothing is charged.', at(1090, 600, 300)),
    ], {
      must: ['A design run from the Home composer writes index.html and shows it as Draft r1.', 'Preview runs the page sandboxed.', 'Markdown replies are drawn; HTML inside them never runs.', 'A running run shows the run line with Stop run.', 'Stop run ends with Stopped and keeps written files as drafts.', 'A failed run shows the reason with Send again and Models and usage.'],
      motion: MO([['Run line', 'The dot pulses while the agent works; with Reduce Motion it stays still']]),
      stories: [built('F587', 'A design run from the composer writes a page that shows as a draft frame.'), built('F588', 'Preview shows the page sandboxed at full width.'), built('F589', 'Markdown replies are drawn safely; HTML in them stays text.'), built('F590', 'The run line shows progress and Stop run; a stop keeps written files as drafts.'), built('F591', 'A failed run explains why and offers Send again and Models and usage.')],
      where: live('/p/:project/design', 'tools/e2e/live/od-a3.mjs'),
    }),

    make('S52', 'S52-live-models', 'Live: Models and usage states', 'S36 Models and usage in live mode (OD-A1, OD-A3b)', 'Spekin live mode · /p/:project/usage (the Credits meter). Extends S36.', [
      st('loading', 'Looking for agents', 'Credits meter while the agent list is on its way.', '<b>Looking for agents on this computer</b> until the engine answers.', at(840, 200, 330), '<b>Local CLI</b> already shows the runs and tokens from the ledger.', at(840, 360, 330)),
      st('agents', 'Agents', 'Credits meter.', '<b>Agents on this computer</b>: the engine\'s detection, 1 of 25 found, the one in use marked.', at(840, 200, 330), '<b>Each row</b> says signed in or not found, and where the agent lives.', at(840, 360, 330)),
      st('usage', 'Runs and tokens', 'Credits meter › scroll to Local CLI.', '<b>Local CLI</b>: runs, tokens in and out, Spekin credits used: none.', at(840, 200, 330), '<b>Billed by your agent\'s plan</b>, not by Spekin; the ledger records every run.', at(840, 360, 330)),
      st('meter_1024', 'Meter at 1024', 'A project at 1024 px wide.', '<b>At 1024 px</b> the meter keeps credits and the token count in short form.', at(1056, 120, 360), '<b>Hand off</b> moves under the view switch to make room.', at(1056, 320, 360)),
      st('no_agent', 'No agent', 'Credits meter on a computer with no agent CLI.', '<b>No agent found</b>: install one, for example Claude Code, then Scan again.', at(840, 200, 330), '<b>Every row</b> says Not found on this computer.', at(840, 360, 330)),
      st('engine_down', 'Engine down', 'Credits meter › the engine stops › Scan again.', '<b>The engine is not answering</b>: no agent can be listed; check npm run app, then scan again.', at(840, 200, 330), '<b>The ledger card</b> still shows what was recorded.', at(840, 360, 330)),
    ], {
      must: ['The agent list is the engine\'s own detection, with the agent in use marked.', 'Loading says Looking for agents on this computer.', 'No agent found says what to install and offers Scan again.', 'Engine down says so and lists no agent.', 'Local CLI shows runs and tokens at no Spekin credits.', 'At 1024 px the meter stays readable.'],
      motion: MO([]),
      stories: [built('F592', 'Agents on this computer lists the engine\'s detection with the one in use marked.', 'OpenDesign'), built('F593', 'While the engine answers, the card says Looking for agents.'), built('F594', 'No agent found tells what to install and offers Scan again.'), built('F595', 'Engine down: the card says the engine is not answering and lists nothing.'), built('F596', 'The Local CLI card shows runs and tokens billed by the agent\'s plan, no credits.')],
      where: live('/p/:project/usage', 'tools/e2e/live/od-a1.mjs, od-a3.mjs'),
    }),

    make('S53', 'S53-live-planning', 'Live: planning run and drafts', 'S04 to S07 planning in live mode (OD-A7)', 'Spekin live mode · /p/:project/planning (?artifact=decisions, pitch), /p/:project/spec. Extends S04, S05, S06, S07.', [
      st('running', 'Planning run', 'Planning › Start planning.', '<b>Start planning</b>: your agent writes the interview, decision log, pitch and spec; Planning is In progress.', at(760, 560, 300), '<b>Each tab</b> says Not written until its file arrives.', at(1090, 560, 300)),
      st('interview', 'Interview', 'The run ended.', '<b>The interview</b> (S04): three questions with drafted answers and assumptions; Accept draft.', at(1120, 300, 290), '<b>Changing an answer</b> enables Update planning.', at(1120, 480, 290)),
      st('decisions', 'Decision log', 'Tab Decision log.', '<b>The decision log</b> (S05): each decision with why, what was rejected and its source.', at(1120, 300, 290), '<b>Drafts</b> until accepted; the stage bar says Ready for review.', at(1120, 480, 290)),
      st('accepted', 'Pitch accepted', 'Tab Pitch › Accept draft.', '<b>Accept draft</b> on the pitch: it becomes Accepted r1.', at(1120, 300, 290), '<b>A script in a draft</b> stays text, never runs.', at(1120, 480, 290)),
      st('spec', 'Specification', 'Tab Spec.', '<b>The spec</b> (S07): requirements with their sources; the Specification stage is current.', at(1120, 300, 290), '<b>Export</b> at the top right opens S25.', at(1120, 480, 290)),
      st('spec_1024', 'Spec at 1024', 'The spec at 1024 px wide.', '<b>At 1024 px</b> the stage bar keeps all eight stages; Specification is cut short (open since OD-A7).', at(1056, 120, 360), '<b>The chat</b> keeps its width; the draft fits beside it.', at(1056, 320, 360)),
    ], {
      must: ['Start planning runs the user\'s agent and marks Planning In progress.', 'The run writes four drafts: interview, decision log, pitch, spec.', 'Each draft has Accept draft; accepted shows Accepted r1.', 'Draft text never runs as HTML.', 'The spec lists requirements with sources.', 'The stage bar follows the drafts (Ready for review, Draft to review).'],
      motion: MO([]),
      stories: [built('F597', 'Start planning runs the agent to write the four planning drafts.'), built('F598', 'The interview draft shows questions, drafted answers and assumptions.'), built('F599', 'The decision log draft lists decisions with why, rejected and source.'), built('F600', 'Accept draft makes an accepted revision (Accepted r1).'), built('F601', 'The spec draft lists requirements with their sources; the stage bar follows.')],
      where: live('/p/:project/planning, /p/:project/spec', 'tools/e2e/live/od-a7.mjs') + '<span><b>Open:</b> at 1024 px the stage bar cuts the word Specification (seen here, as noted in OD-A7).</span>',
    }),

    make('S54', 'S54-live-element-edit', 'Live: element edit, takes and review', 'S32 targeted change, S31 takes and S33 review in live mode (OD-A4)', 'Spekin live mode · /p/:project/design (Preview, Takes, Compare). Extends S31, S32, S33.', [
      st('ask', 'Edit one element', 'Preview › Edit element › click the title.', '<b>Pick one element</b>: the ask box names it (h1) and takes the change.', at(760, 600, 300), '<b>Local CLI</b>: no Spekin credits for the change.', at(1090, 600, 300)),
      st('pending', 'Edit drafted', 'Ask › Send change.', '<b>Draft r2 from your edit</b>: only that element changed; Apply or Dismiss.', at(760, 600, 300), '<b>Nothing is accepted</b> until Review.', at(1090, 600, 300)),
      st('takes', 'Takes', 'Takes › describe › Make takes.', '<b>Make takes</b>: the agent writes three takes beside the current draft.', at(760, 640, 300), '<b>Keep take</b> turns one into the next draft; the page stays as it is.', at(1090, 640, 300)),
      st('accepted', 'Accepted r1', 'Keep take 2 › Compare › Accept.', '<b>Compare</b> the accepted revision against a draft; accept or reject it.', at(1130, 360, 270), '<b>Accepted revisions</b> and decisions are listed below.', at(1130, 560, 270)),
      st('history', 'Reject and log', 'A second draft › Compare › Reject.', '<b>Reject draft</b>: no revision is made; the changed lines stay visible.', at(1130, 360, 270), '<b>The log</b> keeps accept and reject in order.', at(1130, 560, 270)),
    ], {
      must: ['Edit element picks one element and sends only it to the agent.', 'An edit becomes a pending draft with Apply and Dismiss.', 'Takes writes alternative files beside the current draft.', 'Compare shows accepted against draft with Accept and Reject.', 'The history lists accepted revisions and the decision log.'],
      motion: MO([]),
      stories: [built('F602', 'Edit element sends one picked element and the asked change to the agent.', 'Onlook'), built('F603', 'An element edit lands as a pending draft with Apply and Dismiss.'), built('F604', 'Takes writes several alternatives; Keep take makes one the next draft.', 'OpenDesign'), built('F605', 'Compare, accept and reject drafts with a revision history and decision log.')],
      where: live('/p/:project/design', 'tools/e2e/live/od-a4.mjs'),
    }),

    make('S55', 'S55-live-style', 'Live: references and style', 'S28 references and S30 style review in live mode (OD-A5, OD-A8, OD-A10)', 'Spekin live mode · /p/:project/design?artifact=references, style. Extends S28 and S30.', [
      st('added', 'References added', 'References › Choose files.', '<b>Two images added</b>: each card says it is kept 30 days and has Remove.', at(380, 560, 330), '<b>Consent</b>: the box above This visit says the agent reads them.', at(740, 560, 330)),
      st('inferred', 'Style learned', 'Learn style from 2 references.', '<b>Learn style</b>: the agent reads both images and writes DESIGN.md; every token is Inferred.', at(1215, 400, 200), '<b>Accepting one token</b> adds it to the draft only.', at(1215, 620, 200)),
      st('choices', 'One at a time', 'Accept one token, dismiss one, change one in chat.', '<b>One token at a time</b>: accepted to the draft, dismissed, or changed; no revision yet.', at(1215, 400, 200), '<b>Accept whole draft</b> makes the revision (D-S30-1).', at(1215, 620, 200)),
      st('conflict', 'Conflict', 'Accept whole draft › change a confirmed token in chat.', '<b>Conflict</b>: a new draft differs from a confirmed value; keep it or propose the inferred one.', at(1215, 400, 200), '<b>Draft changed since r1</b> shows next to Style.', at(1215, 620, 200)),
      st('days', 'Kept 30 days', 'Design › References later.', '<b>30 days left</b> on each card; the rule in the side panel says the same.', at(380, 560, 330), '<b>This visit</b> is empty again after leaving.', at(740, 560, 330)),
      st('remove', 'Remove, confirm', 'Remove on a reference card.', '<b>Remove</b> asks first: the file is deleted from this project and cannot be undone.', at(380, 620, 330), '<b>Cancel</b> has the focus.', at(760, 620, 330)),
    ], {
      must: ['References upload with consent and are kept 30 days.', 'Learn style writes DESIGN.md from the references; tokens start Inferred.', 'Accepting one token changes the draft only; Accept whole draft makes the revision.', 'A later draft that differs from a confirmed token shows a conflict with two choices.', 'Remove asks for confirmation with Cancel focused.'],
      motion: MO([['Dialog', 'The remove confirm fades in over the dimmed page']]),
      stories: [built('F606', 'Upload references with consent; each is kept 30 days with a days-left count.'), built('F607', 'Learn style writes DESIGN.md from the references with inferred tokens.', 'OpenDesign'), built('F608', 'Accept, dismiss or change one token in the draft; Accept whole draft makes a revision.'), built('F609', 'A conflict with a confirmed token offers keep or propose the inferred one.'), built('F610', 'Removing a reference asks first, with Cancel focused.')],
      where: live('/p/:project/design?artifact=references, style', 'tools/e2e/live/od-a5.mjs'),
    }),

    make('S56', 'S56-live-handoff', 'Live: hand-off and export', 'S34 coding hand-off and S25 export in live mode (OD-A6, OD-A8)', 'Spekin live mode · /p/:project/design?artifact=handoff, /p/:project/spec/export. Extends S34 and S25.', [
      st('handoff', 'Hand off', 'Design › Hand off.', '<b>Only accepted revisions go</b>; drafts and never-accepted files are listed as left out.', at(460, 520, 330), '<b>The manifest id</b> names exactly what was handed off.', at(820, 520, 330)),
      st('copied', 'Copied', 'Hand off › Copy for a coding agent.', '<b>Copy for a coding agent</b>: the prompt with the manifest and files is on the clipboard.', at(16, 430, 380), '<b>The toast</b> names the manifest; paste it into any agent.', at(16, 600, 380)),
      st('linked', 'Linked files', 'A page that links CSS, images and a script.', '<b>Linked files</b> go in the zip; remote and missing ones are listed, not fetched.', at(16, 540, 380), '<b>Changed after export</b>: the banner says the copied manifest is out of date; Re-finalize.', at(16, 700, 380)),
      st('export', 'Export spec', 'Planning project › Export.', '<b>Export</b> (S25): only accepted revisions; drafts are left out and listed.', at(400, 440, 330), '<b>Export Markdown (zip)</b> with a manifest.', at(800, 440, 330)),
    ], {
      must: ['Hand off contains accepted revisions only and lists what was left out and why.', 'Copy for a coding agent puts the prompt on the clipboard and names the manifest.', 'Linked files are bundled; remote and missing files are listed.', 'A change after export says the manifest is out of date.', 'Export lists the accepted planning files and what is left out.'],
      motion: MO([['Toast', 'The copied toast rises in and leaves after a few seconds']]),
      stories: [built('F611', 'Hand off bundles accepted revisions only, with a manifest and a left-out list.'), built('F612', 'Copy for a coding agent puts the prompt and manifest on the clipboard.'), built('F613', 'Linked files are bundled; remote and missing ones are listed; a later change marks the manifest stale.'), built('F614', 'Export (S25) zips the accepted planning files and lists what is left out.')],
      where: live('/p/:project/design?artifact=handoff, /p/:project/spec/export', 'tools/e2e/live/od-a6.mjs'),
    }),

    make('S57', 'S57-live-devices', 'Live: tablet and phone', 'T01 tablet and phone in live mode (OD-A9)', 'Spekin live mode at 820 px (tablet) and 390 px (phone), touch. Extends T01.', [
      st('tablet_frames', 'Tablet: frames', 'Tablet › Home composer › Start.', '<b>Tablet</b>: frames list and the chosen frame side by side; Propose change at the bottom.', at(660, 120, 360), '<b>Canvas editing</b>, element edits and takes are on desktop; the screen says so.', at(660, 320, 360)),
      st('tablet_handoff', 'Tablet: hand off', 'Tablet › tab Hand off.', '<b>Hand off</b> on the tablet: nothing accepted yet, so it says to accept a page in Review first.', at(660, 120, 360), '<b>Prepare download</b> stays off at 0 files.', at(660, 320, 360)),
      st('phone_home', 'Phone: Home', 'Phone › /spekin.', '<b>Phone Home</b>: the composer, domain chips and Start, then the project list.', at(420, 120, 360), '<b>Recently deleted</b> is a tab beside Projects.', at(420, 320, 360)),
      st('phone_frames', 'Phone: frames', 'Phone › Start.', '<b>Frames</b> as a list; the tab bar has Frames, Style, Review and Hand off.', at(420, 120, 360), '<b>Send a change</b> opens the chat as a sheet.', at(420, 320, 360)),
      st('phone_viewer', 'Phone: viewer', 'Frames › open index.html.', '<b>The frame viewer</b>: the page, its status, file and size.', at(420, 120, 360), '<b>Review</b> and <b>Send a change</b> at the bottom.', at(420, 320, 360)),
      st('phone_sheet', 'Phone: actions', 'Viewer › more (top right).', '<b>Actions sheet</b>: Open frame, Review changes, Send a change, Cancel.', at(420, 120, 360), '<b>Touch targets</b> are full-width rows.', at(420, 320, 360)),
    ], {
      must: ['Tablet and phone use the same live data as desktop.', 'Tablet shows the frame list and the frame side by side.', 'Phone shows frames as a list with a bottom tab bar.', 'Desktop-only actions say they are on desktop.', 'Phone actions open as a bottom sheet with Cancel.'],
      motion: MO([['Sheet', 'The bottom sheet slides up; with Reduce Motion it appears']]),
      stories: [built('F615', 'Tablet: frames list beside the frame, with Propose change.'), built('F616', 'Tablet hand-off says what must be accepted first.'), built('F617', 'Phone Home with composer, domains and the project list.'), built('F618', 'Phone frames list, viewer and actions sheet with a bottom tab bar.')],
      where: live('/spekin, /p/:project/design at tablet and phone widths', 'tools/e2e/live/od-a9.mjs'),
    }),
  ];
}
