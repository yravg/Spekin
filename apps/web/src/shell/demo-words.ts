// Item 92 follow-up (13 Dec 2026): every sub-view of a stage (pitch, tickets, spec depth, records, export, delivery
// views, canvas step, design system, usage, inbox) draws Meranti Yard's datasets. A demo project maps each Meranti
// string through its own `vocab` (docs/design/spekin-canvas/sample/parts/demos.mjs), so the shapes stay the same and
// no Meranti artifact shows in a demo. Meranti Yard itself never passes through here (its pixels stay as they are).
import type { SampleDemoProject, SampleDemoVocab } from '../data/source';

type Pair = [string, string];
type Localize = <T>(value: T) => T;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Meranti word → demo word, longest first; capitalised forms are added for each lower-case word. */
function pairsOf(v: SampleDemoVocab): Pair[] {
  const [u1, u2, u3, u4] = v.units;
  const unit = (u: [string, string]) => u[0] + ' ' + u[1];
  const [f01, f03, f04] = v.frames;
  const refId = v.ref.split(' ')[0]!;
  const refName = v.ref.slice(refId.length + 1);
  const ref2 = 'REF-' + String(Number(refId.slice(4)) + 10).padStart(2, '0');
  const fixed: Pair[] = [
    ['Variance flows', v.board],
    ['Portfolio overview', f01],
    ['Variance table', f03],
    ['Alert drawer', f04],
    ['REF-02 Site cost report', v.ref],
    // Meranti's two references: REF-02 is the demo's own reference; REF-03 gets an id of its own (lists key on it).
    ['REF-02, REF-03', refId + ', ' + ref2],
    ['REF-02 and REF-03', refId + ' and ' + ref2],
    ['site-costs', refName.toLowerCase().replace(/[^a-z0-9]+/g, '-')],
    ['REF-02', refId],
    ['REF-03', ref2],
    ['Site cost report', refName],
    ['Meranti Yard only', v.name + ' only'],
    ['Meranti Yard', v.name],
    ['meranti-yard', v.id],
    ['meranti-site', v.id + '-site'],
    ['meranti-sample', v.id + '-sample'],
    ['meranti-live', v.id],
    ['Meranti', v.name.split(' ')[0]!],
    ['meranti', v.id.split('-')[0]!],
    ['VarianceAlert', v.entity],
    ['VariancePage', v.page],
    ['build 0412', v.build],
    ['inc-2-alerts', v.branch],
    ['R-DASH', v.prefix],
    ['P-01 Jacket fabrication', unit(u1)],
    ['P-02 Topside piping', unit(u2)],
    ['P-03 Hook-up and commissioning', unit(u3)],
    ['P-04 Marine spread', unit(u4)],
    ['P-01 Jacket', unit(u1)],
    ['P-01 Mooring', unit(u1)],
    ['P-02 Topsides', unit(u2)],
    ['P-03 Hook-up', unit(u3)],
    ['Jacket fabrication', u1[1]],
    ['Topside piping', u2[1]],
    ['Hook-up and commissioning', u3[1]],
    ['Marine spread', u4[1]],
    ['Jacket', u1[1]],
    ['Topsides', u2[1]],
    ['Hook-up', u3[1]],
    ['Mooring', u1[1]],
    ['P-01', u1[0]],
    ['P-02', u2[0]],
    ['P-03', u3[0]],
    ['P-04', u4[0]],
  ];
  const words: Pair[] = [];
  for (const [from, to] of v.words) {
    words.push([from, to]);
    if (/^[a-z]/.test(from)) words.push([cap(from), cap(to)]);
  }
  return [...fixed, ...words].sort((a, b) => b[0].length - a[0].length);
}

/** A pure string mapper for one demo: Meranti words become the demo's, and "a"/"an" before them follows the new word. */
export function wordMapper(v: SampleDemoVocab): (s: string) => string {
  const pairs = pairsOf(v);
  const to = new Map(pairs);
  // A word only matches whole: no letter or digit right before or after it (P-01 never matches inside AP-01).
  const rx = new RegExp('(?:\\b(a|an|A|An) )?(?<![A-Za-z0-9])(' + pairs.map(([f]) => esc(f)).join('|') + ')(?![A-Za-z0-9])', 'g');
  // A single lower-case token is an icon, tone or kind name ('alert', 'package'), never shown text: it stays.
  return (s) =>
    /^[a-z][a-z0-9-]*$/.test(s) && !s.includes('meranti') ? s : s.replace(rx, (_m, art: string | undefined, word: string) => {
      const out = to.get(word)!;
      if (!art) return out;
      const an = /^[aeiouAEIOU]/.test(out) && !/^(EU|U[A-Z])/.test(out);
      const lower = art === 'a' || art === 'an';
      return (an ? (lower ? 'an' : 'An') : lower ? 'a' : 'A') + ' ' + out;
    });
}

/** Deep-maps every string in a value (arrays and plain objects; keys stay). Other values pass through. */
export function localizeWith(map: (s: string) => string): Localize {
  const seen = new WeakMap<object, unknown>();
  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') return map(value);
    if (Array.isArray(value)) {
      const hit = seen.get(value);
      if (hit) return hit;
      const out: unknown[] = [];
      seen.set(value, out);
      for (const item of value) out.push(walk(item));
      return out;
    }
    // Plain objects and module namespaces (null prototype, like the sample module itself).
    const proto = value && typeof value === 'object' ? Object.getPrototypeOf(value) : undefined;
    if (value && typeof value === 'object' && (proto === Object.prototype || proto === null)) {
      const hit = seen.get(value);
      if (hit) return hit;
      const out: Record<string, unknown> = {};
      seen.set(value, out);
      for (const [k, item] of Object.entries(value)) out[k] = walk(item);
      return out;
    }
    return value;
  };
  return walk as Localize;
}

const byDemo = new WeakMap<SampleDemoProject, Localize>();
const identity: Localize = (v) => v;

/** The localizer for a demo (cached), or the identity for Meranti Yard and real projects. */
export function localizerFor(demo: SampleDemoProject | null): Localize {
  if (!demo?.vocab) return identity;
  let fn = byDemo.get(demo);
  if (!fn) {
    fn = localizeWith(wordMapper(demo.vocab));
    byDemo.set(demo, fn);
  }
  return fn;
}
