// OD-C9 (owner, 29 Nov 2026): "don't reinvent the wheel, just use directly what is there".
// OpenDesign's own screens, mounted unchanged in Spekin's live mode (vendor/open-design, PR #97), are the boards.
// Every window below is a PNG captured from the running app by tools/canvas/capture-od.mjs (project/od/, committed);
// nothing is drawn by hand. These screens exist only in live mode (`npm run app`), so the sample-mode state gate skips
// them (tools/harness/live-only.json).
export const tier = 'OpenDesign screens (live mode)';
export const order = 8;

export function boards(K) {
  const { note } = K;
  const alt = (b, v) => `${b} ${v}: captured screenshot of OpenDesign's screen in Spekin's live mode`;
  const shot = (code, id, label) => `<img class="od-shot" src="od/${code}-${id.replace(/_/g, '-')}.png" width="1440" height="900" alt="${alt(code, label)}">`;
  const REFS = { note: 'Text only. The owner\'s OpenDesign screenshots topic (29 Nov 2026) is the reference; these windows are captures of the real mounted app instead of drawings. Third-party screenshots stay out of git.', shots: [] };
  const EXT = (what) => `Live mode, mounted from OpenDesign (vendor/open-design), captured, not hand drawn: ${what}. Spekin's own Projects home (S27) and project screens are unchanged.`;
  const make = (code, file, name, what, lives, states, side) => ({
    file, code, tier: 'OPENDESIGN LIVE', name, ext: EXT(what), lives, refs: REFS,
    views: states.map((s) => ({ id: s.id, label: s.label, entry: s.entry, data: 'Live mode: OpenDesign daemon (:8790) and its own web app, captured by tools/canvas/capture-od.mjs. Sample workspace: none signed in, so no person or workspace name shows.', html: shot(code, s.id, s.label) + s.notes.map(([h, st]) => note(h, st)).join('') })),
    side,
  });
  const live = (route) => `<span><b>Route:</b> <code>${route}</code>, live mode only (<code>npm run app</code>). OpenDesign's page, CSS and text, mounted unchanged (apps/web/vite-od.ts), Apache-2.0, NOTICE entry in place.</span><span><b>Core:</b> OpenDesign's daemon is the engine now (ADR 0009); the Rust port follows behind a parity gate (cards OD-B).</span><span><b>Not in sample mode:</b> the sample harness and CI never load these screens, so the state gate marks these states live-only. Live proof: <code>tools/e2e/live/od-c.mjs</code>.</span>`;
  const MO = (extra) => [...extra, ['Colour and hover', 'OpenDesign: 120 ms ease-out'], ['Panels and sheets', 'OpenDesign: transform 320 ms cubic-bezier(0.23, 1, 0.32, 1)'], ['Reduce Motion', 'OpenDesign honours prefers-reduced-motion; the captures were taken with it on']];

  return [
    make('S42', 'S42-create', 'Create: Home composer, Working directory, kinds', 'the Create page (OD-C1, OD-C2)', 'Spekin live mode · /create (rail: Home). The workspace rail and top bar are shared by S42 to S47.', [
      { id: 'home', label: 'Home', entry: 'Rail › Home.', notes: [['<b>Type and press the arrow</b> to start a project from the composer; the placeholder rotates through example prompts.', 'left:16px;top:330px;width:204px'], ['<b>Rail: Search, Home, Community, All projects, Design systems, Plugins, Settings.</b> The invite card sits at the bottom of the rail.', 'left:16px;top:520px;width:204px']] },
      { id: 'working_directory', label: 'Working directory', entry: 'Home › Working directory.', notes: [['<b>Working directory</b> opens a menu: Choose folder, then Recent folders once one was used.', 'left:16px;top:330px;width:204px'], ['<b>Escape</b> closes the menu and keeps what you typed.', 'left:16px;top:520px;width:204px']] },
      { id: 'more_kinds', label: 'More kinds', entry: 'Home › More.', notes: [['<b>More</b> lists the other kinds: Document, Image, Website clone, HyperFrames, WebGL, Live artifact, Video, Audio.', 'left:16px;top:330px;width:204px'], ['<b>Pick a kind</b> and the heading changes to Let’s create followed by that kind.', 'left:16px;top:520px;width:204px']] },
      { id: 'prototype', label: 'Prototype chosen', entry: 'Home › Prototype.', notes: [['<b>Choose Prototype</b>: the composer gets a Prototype chip and the heading reads Let’s create Prototype.', 'left:16px;top:330px;width:204px'], ['<b>Pick an example</b> below the composer to fill the prompt from a template.', 'left:16px;top:520px;width:204px']] },
    ], {
      must: ['The rail lists Search, Home, Community, All projects, Design systems, Plugins and Settings.', 'The heading reads What would you like to create? and the composer has +, a design system button and the agent chip.', 'Working directory offers Choose folder (Recent folders appears after the first use).', 'The kind chips are Prototype, Motion design, Slide deck and More.', 'More lists Document, Image, Website clone, HyperFrames, WebGL, Live artifact, Video and Audio.', 'Choosing a kind changes the heading to Let’s create <kind> and shows examples.'],
      motion: MO([['Heading kind', 'OpenDesign highlights the chosen kind word in the heading']]),
      stories: [['F545', 'built', 'Workspace rail with Search, Home, Community, All projects, Design systems, Plugins, Settings, collapsible, with the invite card.', 'OpenDesign'], ['F546', 'built', 'Home composer: What would you like to create?, rotating placeholder, + menu, design system button, agent chip.', 'OpenDesign'], ['F547', 'built', 'Working directory menu: Choose folder, Recent folders.', 'OpenDesign'], ['F548', 'built', 'Kind chips Prototype, Motion design, Slide deck and a More menu with eight more kinds.', 'OpenDesign'], ['F549', 'built', 'A chosen kind gives Let’s create <kind>, a kind chip and a template example list.', 'OpenDesign'], ['F550', 'built', 'Top bar: GitHub star button for the Spekin repository.', 'OpenDesign']],
      where: live('/create'),
    }),
    make('S43', 'S43-design-systems', 'Design systems: your systems, official presets, detail', 'the Design systems page (OD-C3)', 'Spekin live mode · /design-systems (rail: Design systems).', [
      { id: 'empty', label: 'Your systems, empty', entry: 'Rail › Design systems.', notes: [['<b>Create</b> starts a design system from real product context; the empty state says so.', 'left:16px;top:330px;width:204px'], ['<b>Your systems and Official presets</b> are the two tabs; the count sits beside each.', 'left:16px;top:520px;width:204px']] },
      { id: 'presets', label: 'Official presets', entry: 'Design systems › Official presets.', notes: [['<b>Click a preset</b> in the list to read it on the right: identity, logo, typography.', 'left:16px;top:330px;width:204px'], ['<b>Search and category chips</b> narrow the 152 presets.', 'left:16px;top:520px;width:204px']] },
      { id: 'detail', label: 'Preset detail', entry: 'Official presets › Airbnb.', notes: [['<b>Detail</b> shows identity, logo and typography specimens of the chosen preset.', 'left:16px;top:330px;width:204px'], ['<b>The ... menu</b> sets the preset as the default for new chats.', 'left:16px;top:520px;width:204px']] },
      { id: 'menu', label: 'The ... menu', entry: 'Preset detail › ... (top right).', notes: [['<b>Default for new chats</b> makes this system the one new projects start with.', 'left:16px;top:330px;width:204px'], ['<b>Escape</b> closes the menu without changing the default.', 'left:16px;top:520px;width:204px']] },
    ], {
      must: ['Design systems has Your systems (count) and Official presets (count) tabs and a Create button.', 'Your systems explains the empty state and offers Create new design system.', 'Official presets lists the presets with name and style, a search and category chips.', 'A preset opens in a detail view with identity, logo and typography.', 'The ... menu offers Default for new chats.'],
      motion: MO([]),
      stories: [['F551', 'built', 'Design systems page: Your systems and Official presets tabs, search, Create.', 'OpenDesign'], ['F552', 'built', 'Empty state for Your systems with Create new design system.', 'OpenDesign'], ['F553', 'built', 'Preset browser with category chips and a detail view: identity, logo, typography.', 'OpenDesign'], ['F554', 'built', 'The ... menu on a preset: Default for new chats.', 'OpenDesign']],
      where: live('/design-systems'),
    }),
    make('S44', 'S44-plugins', 'Plugins: expert suites, skills, kind filter, Add', 'the Plugins page (OD-C4)', 'Spekin live mode · /plugins (rail: Plugins).', [
      { id: 'expert_suites', label: 'Expert suites', entry: 'Rail › Plugins.', notes: [['<b>Expert suites and Skills</b> switch the list; Spekin official and Personal narrow the source.', 'left:16px;top:330px;width:204px'], ['<b>Install</b> adds a plugin; Add (top right) brings your own.', 'left:16px;top:520px;width:204px']] },
      { id: 'kind_filter', label: 'Kind chip: Slides', entry: 'Plugins › Slides chip.', notes: [['<b>Click a kind chip</b> (Prototype, Slides, Video, Image and more) to list only that kind.', 'left:16px;top:330px;width:204px'], ['<b>All</b> clears the filter.', 'left:16px;top:520px;width:204px']] },
      { id: 'skills', label: 'Skills tab', entry: 'Plugins › Skills.', notes: [['<b>Skills</b> lists skills by topic chips (Animation, Marketing, Audio and more).', 'left:16px;top:330px;width:204px'], ['<b>Use</b> a skill from a project; Spekin keeps their notices (ADR 0007).', 'left:16px;top:520px;width:204px']] },
      { id: 'add', label: 'Add dialog', entry: 'Plugins › Add.', notes: [['<b>Add Skills</b> opens a dialog: import from a link, or upload a local folder with SKILL.md.', 'left:1010px;top:300px;width:330px'], ['<b>Plugin and Skill tabs</b> in the dialog switch what you add.', 'left:1010px;top:440px;width:330px']] },
    ], {
      must: ['Plugins has Expert suites and Skills tabs, Spekin official and Personal sources, kind chips and Add.', 'Each plugin card shows an icon, name, short description and Install.', 'A kind chip filters the list; All clears it.', 'The Skills tab lists skills with topic chips.', 'Add opens a dialog with Plugin and Skill tabs, Import from link and Upload local folder.'],
      motion: MO([]),
      stories: [['F555', 'built', 'Plugins page: Expert suites and Skills tabs, Spekin official and Personal, search.', 'OpenDesign'], ['F556', 'built', 'Kind chips filter the plugin list (Prototype, Audio, Document, Slides, Video, Image and more).', 'OpenDesign'], ['F557', 'built', 'Skills tab with topic chips and one card per skill.', 'OpenDesign'], ['F558', 'built', 'Add dialog: Plugin or Skill, import from a link, upload a local folder.', 'OpenDesign']],
      where: live('/plugins'),
    }),
    make('S45', 'S45-settings-a', 'Settings (1 of 2): Models & providers, General, Instructions', 'the Settings page (OD-C5), part 1', 'Spekin live mode · /settings (rail: Settings, or Back to home).', [
      { id: 'models_cli', label: 'Local CLI', entry: 'Rail › Settings › Models & providers › Local CLI.', notes: [['<b>Rescan</b> looks for installed CLIs again; each row shows version, model and a Test button.', 'left:16px;top:650px;width:250px'], ['<b>Authentication required</b> comes with a hint you can copy before you Test.', 'left:16px;top:772px;width:250px']] },
      { id: 'available_clis', label: 'Available CLIs', entry: 'Models & providers › Available CLIs (expand).', notes: [['<b>Open Available CLIs</b> to see the CLIs that are not installed yet, with Install and Docs.', 'left:16px;top:650px;width:250px'], ['<b>Rescan</b> after installing one.', 'left:16px;top:772px;width:250px']] },
      { id: 'api_providers', label: 'API providers', entry: 'Models & providers › API providers.', notes: [['<b>API providers</b> take your own key for a hosted model.', 'left:16px;top:650px;width:250px'], ['<b>Local CLI and API providers</b> are two tabs; the agent chip on Home follows the choice.', 'left:16px;top:772px;width:250px']] },
      { id: 'general', label: 'General', entry: 'Settings › General.', notes: [['<b>General</b> holds language, theme and project folder choices.', 'left:16px;top:650px;width:250px'], ['<b>Back to home</b> (top left) returns to Create.', 'left:16px;top:772px;width:250px']] },
      { id: 'instructions', label: 'Instructions & rules', entry: 'Settings › Instructions & rules.', notes: [['<b>Instructions and rules</b> are written once and sent with every run.', 'left:16px;top:650px;width:250px'], ['<b>Changes save</b> when you leave the field.', 'left:16px;top:772px;width:250px']] },
    ], {
      must: ['Settings opens with Back to home and eight sections in a list.', 'Models & providers has Local CLI and API providers tabs.', 'Installed CLIs show version, model, Test, an authentication hint and Rescan.', 'Available CLIs expands to the CLIs that are not installed.', 'General and Instructions & rules are separate sections.'],
      motion: MO([]),
      stories: [['F559', 'built', 'Settings page with Back to home and eight sections.', 'OpenDesign'], ['F560', 'built', 'Local CLI: installed CLIs with version, model, Test, authentication hint, Rescan.', 'OpenDesign'], ['F561', 'built', 'Available CLIs list, expandable.', 'OpenDesign'], ['F562', 'built', 'API providers tab.', 'OpenDesign'], ['F563', 'built', 'General and Instructions & rules sections.', 'OpenDesign']],
      where: live('/settings'),
    }),
    make('S46', 'S46-settings-b', 'Settings (2 of 2): Memory, Media providers, Spekin MCP, Privacy, About', 'the Settings page (OD-C5), part 2', 'Spekin live mode · /settings (rail: Settings).', [
      { id: 'memory', label: 'Memory', entry: 'Settings › Memory.', notes: [['<b>Memory</b> shows what the agent remembers and lets you turn it off.', 'left:16px;top:650px;width:250px'], ['<b>Memory model</b> is chosen under Models & providers.', 'left:16px;top:772px;width:250px']] },
      { id: 'media', label: 'Media providers', entry: 'Settings › Media providers.', notes: [['<b>Media providers</b> take keys for image, video and audio generation.', 'left:16px;top:650px;width:250px'], ['<b>A key stays on this machine</b>; it is never sent with a share.', 'left:16px;top:772px;width:250px']] },
      { id: 'mcp', label: 'Spekin MCP', entry: 'Settings › Spekin MCP.', notes: [['<b>Copy command</b> gives the line that connects your coding agent to Spekin. This machine’s home folder is shown as ~.', 'left:16px;top:650px;width:250px'], ['<b>Keep Spekin running</b>, then restart your coding agent after setup.', 'left:16px;top:772px;width:250px']] },
      { id: 'privacy', label: 'Privacy', entry: 'Settings › Privacy.', notes: [['<b>Privacy</b> lists what is shared. Telemetry is off in Spekin.', 'left:16px;top:650px;width:250px'], ['<b>Each switch</b> changes at once.', 'left:16px;top:772px;width:250px']] },
      { id: 'about', label: 'About', entry: 'Settings › About.', notes: [['<b>About</b> shows the version and links.', 'left:16px;top:650px;width:250px'], ['<b>Back to home</b> returns to Create.', 'left:16px;top:772px;width:250px']] },
    ], {
      must: ['Memory, Media providers, Spekin MCP, Privacy and About are separate sections of Settings.', 'Spekin MCP shows a Setup command per coding agent with Copy command.', 'Privacy shows what is shared and what is not.', 'About shows the version.', 'No section shows a person name, e-mail or the owner’s home folder.'],
      motion: MO([]),
      stories: [['F564', 'built', 'Memory section.', 'OpenDesign'], ['F565', 'built', 'Media providers section.', 'OpenDesign'], ['F566', 'built', 'Spekin MCP: setup command per coding agent with Copy command.', 'OpenDesign'], ['F567', 'built', 'Privacy section.', 'OpenDesign'], ['F568', 'built', 'About section.', 'OpenDesign']],
      where: live('/settings'),
    }),
    make('S47', 'S47-community-search', 'Community, search and the folded rail', 'the Community page and the rail search (OD-C6, OD-C7)', 'Spekin live mode · /community (rail: Community); search: the rail Search button or the keyboard shortcut.', [
      { id: 'gallery', label: 'Community gallery', entry: 'Rail › Community.', notes: [['<b>Kind chips</b> (Prototype, Motion design, Slides, Document, Image, More) filter the gallery.', 'left:16px;top:330px;width:204px'], ['<b>Remix</b> copies an item into your projects; <b>Try it now</b> opens a preview.', 'left:16px;top:520px;width:204px']] },
      { id: 'item', label: 'A community item', entry: 'Community › Try it now.', notes: [['<b>Use</b> starts a project from the item; the arrow beside it has more ways.', 'left:700px;top:790px;width:330px'], ['<b>Share</b> and the close button sit at the top right.', 'left:60px;top:790px;width:330px']] },
      { id: 'search', label: 'Search and quick switcher', entry: 'Rail › Search (or the shortcut), type a word.', notes: [['<b>Type</b> to search projects, design systems, plugins and settings at once.', 'left:60px;top:300px;width:330px'], ['<b>Escape</b> closes the switcher.', 'left:1010px;top:300px;width:330px']] },
      { id: 'rail_folded', label: 'Rail folded', entry: 'First open, or the sidebar button.', notes: [['<b>First run starts folded</b>; the sidebar button at the top left opens the rail.', 'left:700px;top:700px;width:330px'], ['<b>Search</b> stays in the top bar when the rail is folded.', 'left:700px;top:800px;width:330px']] },
    ], {
      must: ['Community lists items with author, kind, Remix and Try it now.', 'Kind chips filter the gallery.', 'An item opens a preview with Use and Share.', 'Search is one box across projects, design systems, plugins and settings.', 'The folded rail keeps the sidebar button and Search in the top bar.'],
      motion: MO([]),
      stories: [['F569', 'built', 'Community gallery with kind filters, Remix and Try it now.', 'OpenDesign'], ['F570', 'built', 'Community item preview with Use and Share.', 'OpenDesign'], ['F571', 'built', 'Search and quick switcher across projects, design systems, plugins and settings.', 'OpenDesign'], ['F572', 'built', 'Folded rail with sidebar button and Search.', 'OpenDesign']],
      where: live('/community') + '<span><b>Not captured:</b> the Invite dialog (needs a signed-in workspace, card OD-C8) and Share to community (OD-C8).</span>',
    }),
    s48(),
  ];

  // S48 (5 Dec 2026): the same screens at 1024 px after OD-C16 (apps/web/od-app/rail-1024.css, RAIL_COLLAPSE_MAX 1023).
  // Captured at 1024x768 (one state at 1023x768) by `node tools/canvas/capture-od.mjs --1024`, which also measured
  // every state (project/od/S48-measure.json). The PNG keeps its real size; the notes sit in the space to its right.
  function s48() {
    const W = (id) => (id === 'folded_1023' ? 1023 : 1024);
    const img = (id, label) => `<img class="od-shot" src="od/S48-${id.replace(/_/g, '-')}.png" width="${W(id)}" height="768" style="width:${W(id)}px;height:768px" alt="${alt('S48', label)}">`;
    const N = (top) => `left:1056px;top:${top}px;width:360px`;
    const M = (txt) => `<b>Measured:</b> ${txt}`;
    const states = [
      { id: 'home', label: 'Home, rail open', entry: 'Window 1024 px wide › / (Home) › Expand sidebar.', notes: [['<b>Expand sidebar</b> at 1024 px: the rail docks beside Home as at 1440, every rail button can be clicked.', N(40)], [M('rail 236 px (x 0 to 236), main panel from x 236, overlap 0 px, 0 of 9 main panel controls under the rail, scrollWidth 1024 of 1024, 0 page errors.'), N(220)]] },
      { id: 'design_systems', label: 'Design systems', entry: 'Rail open › Design systems.', notes: [['<b>Design systems</b> keeps the rail open: Your systems, Official presets and Create fit beside it.', N(40)], [M('rail 236 px, main panel from x 236, overlap 0 px, 0 of 5 controls under the rail, scrollWidth 1024 of 1024, 0 page errors.'), N(220)]] },
      { id: 'plugins', label: 'Plugins', entry: 'Rail open › Plugins.', notes: [['<b>Plugins</b> at 1024: the suite grid drops to two columns and the kind chips wrap to a second line.', N(40)], [M('rail 236 px, main panel from x 236, overlap 0 px, 0 of 35 controls under the rail, scrollWidth 1024 of 1024, 0 page errors.'), N(220)]] },
      { id: 'settings', label: 'Settings', entry: 'Rail open › Settings.', notes: [['<b>Settings</b> is a full page: its own navigation (Back to home and the sections) takes the rail\'s place.', N(40)], [M('settings navigation 272 px (x 0 to 272), content from x 284, overlap 0 px, 0 of 16 controls under it, scrollWidth 1024 of 1024, 0 page errors.'), N(220)]] },
      { id: 'community', label: 'Community', entry: 'Rail open › Community.', notes: [['<b>Community</b> beside the open rail: two cards a row, the kind chips on one line.', N(40)], [M('rail 236 px, main panel from x 236, overlap 0 px, 0 of 14 controls under the rail, scrollWidth 1024 of 1024, 0 page errors.'), N(220)]] },
      { id: 'folded_1023', label: 'Folded at 1023', entry: 'Rail left open › window 1023 px wide › / (Home).', notes: [['<b>One pixel narrower</b> (1023 px): OpenDesign\'s own collapse takes over and the rail folds, although it was left open.', N(40)], [M('rail folded (not drawn), main panel from x 12, overlap 0 px, scrollWidth 1023 of 1023, 0 page errors.'), N(220)]] },
    ];
    return {
      file: 'S48-od-1024', code: 'S48', tier: 'OPENDESIGN LIVE', name: 'OpenDesign at 1024: the rail open',
      ext: EXT('the workspace rail at 1024 px (OD-C16): Home, Design systems, Plugins, Settings and Community with the rail open, and the rail folded at 1023 px'),
      lives: 'Spekin live mode · /, /design-systems, /plugins, /settings, /community at 1024 px. S42 to S47 show the same screens at 1440.',
      refs: REFS,
      views: states.map((v) => ({ id: v.id, label: v.label, entry: v.entry, data: `Live mode, isolated HOME and data, no workspace signed in; capture-od.mjs --1024 at ${W(v.id)}x768; numbers in project/od/S48-measure.json.`, html: img(v.id, v.label) + v.notes.map(([h, st]) => note(h, st)).join('') })),
      side: {
        must: ['From 1024 px the open rail docks beside the main panel: the main panel starts at or after the rail\'s right edge (0 px overlap).', 'No control of the main panel sits under the rail; every rail button can be clicked.', 'No sideways scroll: document.scrollingElement.scrollWidth is at most the window width plus 2.', 'Settings keeps its own navigation in the rail\'s place, also at 1024.', 'At 1023 px and below OpenDesign\'s own collapse is unchanged: the rail folds.', '0 page errors on every state.'],
        motion: MO([['Rail open', 'OpenDesign animates the rail\'s grid track open (200 ms); measured once its width stopped changing']]),
        stories: [['F573', 'built', 'At 1024 px the workspace rail opens and docks beside Home, with 0 overlap and no sideways scroll (OD-C16).', 'OpenDesign'], ['F574', 'built', 'Design systems, Plugins and Community fit beside the open rail at 1024 px.', 'OpenDesign'], ['F575', 'built', 'Settings at 1024 px keeps its own navigation beside the content, with no overlap.', 'OpenDesign'], ['F576', 'built', 'Below 1024 px (1023) the rail folds by OpenDesign\'s own rule.', 'OpenDesign']],
        where: live('/, /design-systems, /plugins, /settings, /community') + '<span><b>Code:</b> <code>apps/web/od-app/rail-1024.css</code> (min-width 1024 to max-width 1080), <code>RAIL_COLLAPSE_MAX = 1023</code> in <code>apps/web/od-app/rules.ts</code>; tests <code>src/od-rail-1024.test.ts</code>, live proof <code>tools/e2e/live/od-c15.mjs</code>.</span><span><b>Measured (5 Dec 2026):</b> rail 236 px on Home, Design systems, Plugins and Community (main panel from x 236); Settings navigation 272 px (content from x 284); folded at 1023 (main from x 12). Overlap 0 px, 0 controls under the rail, no sideways scroll, 0 page errors on all six.</span>',
      },
    };
  }
}
