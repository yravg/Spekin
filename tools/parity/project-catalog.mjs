#!/usr/bin/env node
// Copies what the engine checks a new project against into the Rust server as data (card OD-B2):
// the bundled design system ids, the bundled skill ids and their old names, and the required inputs
// of the scenario plugins a project is bound to by default. Read from the built OpenDesign daemon
// (npm run app builds it) and its bundled files. OpenDesign is Apache-2.0, copyright the OpenDesign
// authors (see NOTICE).
//
//   node tools/parity/project-catalog.mjs           write crates/spekin-server/src/projects/catalog.json
//   node tools/parity/project-catalog.mjs --check   fail when that file differs from the built engine
//
// Run it again after the submodule moves, then record the parity cases again.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ENGINE = ROOT + 'vendor/open-design';
const DIST = ENGINE + '/apps/daemon/dist';
const OUT = ROOT + 'crates/spekin-server/src/projects/catalog.json';

if (!existsSync(DIST + '/skills.js')) {
  console.error('the engine is not built: run npm run app once');
  process.exit(2);
}
const load = (path) => import(pathToFileURL(DIST + '/' + path).href);
const [skills, designSystems, contracts] = await Promise.all([
  load('skills.js'),
  load('design-systems/index.js'),
  import(pathToFileURL(ENGINE + '/packages/contracts/dist/index.mjs').href),
]);

const skillIds = (await skills.listSkills([join(ENGINE, 'skills'), join(ENGINE, 'design-templates')])).map((s) => s.id);
// A draft cannot be used by a project; every bundled system is published.
const systemIds = (await designSystems.listDesignSystems(join(ENGINE, 'design-systems'))).map((s) => s.id);

/** Every bundled plugin manifest, by name. */
function manifests(dir, out = new Map()) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== 'node_modules') manifests(path, out);
    else if (entry.name === 'open-design.json') {
      const manifest = JSON.parse(readFileSync(path, 'utf8'));
      if (typeof manifest.name === 'string') out.set(manifest.name, manifest);
    }
  }
  return out;
}
const bundled = manifests(join(ENGINE, 'plugins', '_official'));

// The plugins a project can be bound to without the user picking one.
const kinds = Object.values(contracts.DEFAULT_SCENARIO_PLUGIN_BY_KIND);
const byIntent = ['live-artifact', 'web-clone', 'webgl-experience', 'motion-design', 'hyperframes', 'marketing'].map((intent) => contracts.defaultScenarioPluginIdForProjectMetadata({ intent }));
const scenarios = Object.fromEntries(
  [...new Set([...kinds, ...byIntent])].sort().map((id) => {
    const manifest = bundled.get(id);
    if (!manifest) throw new Error('the bundled plugin ' + id + ' was not found');
    // An input the plugin cannot do without: required, with no default.
    const required = (manifest.od?.inputs ?? []).filter((i) => i.name && i.required === true && (i.default === undefined || i.default === null || i.default === '')).map((i) => i.name);
    return [id, { requiredInputs: required }];
  }),
);

const table = {
  licence: 'Copied from OpenDesign (Apache-2.0, https://github.com/nexu-io/open-design, copyright the OpenDesign authors) by tools/parity/project-catalog.mjs. Do not edit by hand. See NOTICE.',
  engineCommit: execFileSync('git', ['-C', ENGINE, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  scenarios,
  skillAliases: skills.SKILL_ID_ALIASES,
  skills: [...new Set(skillIds)].sort(),
  designSystems: [...new Set(systemIds)].sort(),
};
const text = JSON.stringify(table, null, 2) + '\n';

if (process.argv.includes('--check')) {
  const same = existsSync(OUT) && readFileSync(OUT, 'utf8') === text;
  console.log(same ? 'OK  the project catalog matches the built engine' : 'FAIL  the project catalog differs from the built engine: run node tools/parity/project-catalog.mjs');
  process.exit(same ? 0 : 1);
}
writeFileSync(OUT, text);
console.log('wrote ' + table.skills.length + ' skills and ' + table.designSystems.length + ' design systems to ' + OUT.slice(ROOT.length));
