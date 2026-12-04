#!/usr/bin/env node
// Golden answers of the engine's question-form check on made-up replies, for the Rust port (card OD-B8):
//   node tools/parity/question-form-golden.mjs     writes crates/spekin-server/src/runs/golden/question_form.json
//   cargo test -p spekin-server --lib runs::question_form
// Needs the engine built (vendor/open-design/packages/contracts/dist). The random cases come from a
// fixed seed, so a second run writes the same file.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const engine = resolve(root, 'vendor/open-design/packages/contracts/dist/index.mjs');
const goldenFile = resolve(root, 'crates/spekin-server/src/runs/golden/question_form.json');
const { emittedRenderableQuestionForm } = await import(pathToFileURL(engine).href);

const cases = [];
const seen = new Set();

function add(input) {
  if (seen.has(input)) return false;
  if (!input.isWellFormed()) throw new Error('a lone surrogate cannot reach the Rust side');
  seen.add(input);
  cases.push({ input, expected: emittedRenderableQuestionForm(input) });
  return true;
}

const BODY = '{"questions":[{"id":"colour","label":"Which colour?"}]}';
const form = (body = BODY, tag = 'question-form') => '<' + tag + '>' + body + '</' + tag + '>';
const card = (body, attrs = '') => '<od-card' + attrs + '>' + body + '</od-card>';
const FORM = form();
const TICKS = '\u0060\u0060\u0060';
const T = '\u0060';

// Text with no marker.
for (const one of ['', ' ', 'hello', '<question-form', '<question-form>', '</question-form>', BODY]) add(one);

// Tag names, attributes, case and word boundaries.
add(FORM);
add(form(BODY, 'ask-question'));
add(form(BODY, 'QUESTION-FORM'));
add('<Question-Form>' + BODY + '</qUESTION-fORM>');
add('<question-form id="a" title="Pick">' + BODY + '</question-form>');
add('<question-form\n id="a"\n>' + BODY + '</question-form>');
add('<question-form/>' + BODY + '</question-form>');
add('<question-form-x>' + BODY + '</question-form>');
add('<question-form_x>' + BODY + '</question-form>');
add('<question-formx>' + BODY + '</question-form>');
add('<question-form9>' + BODY + '</question-form>');
add('<question-formé>' + BODY + '</question-form>');
add('<question-form a>' + BODY + '</question-form>');
add('<question-form>' + BODY + '</ask-question>');
add('<ask-question>' + BODY + '</question-form>');
add('<ask-question>' + BODY + '</ask-question >');
add('<ask-question>' + BODY + '</asK-question>');
add('<asK-question>' + BODY + '</ask-question>');
add('<queſtion-form>' + BODY + '</question-form>');
add('<question-form>' + BODY + '</queſtion-form>');
add('<questıon-form>' + BODY + '</question-form>');
add('<question-form>' + BODY + '</questİon-form>');
add('İİİ ' + FORM + ' İ');
add('😀 ' + form('{"questions":[{"label":"😀?"}]}') + ' 😀');
add('<<question-form>' + BODY + '</question-form>');
add('< question-form>' + BODY + '</question-form>');
add('<question-form a=">">' + BODY + '</question-form>');

// Bodies: JSON grammar, shapes and fences.
const bodies = [
  '', '   ', 'null', 'true', 'false', '0', '1', '-0', '"x"', '"questions"', '{}', '[]', '[{}]', '[[]]',
  '[null]', '[1,"a",true,null]', '[null,{}]', '[0,[]]', '{"questions":[]}', '{"questions":[{}]}',
  '{"questions":[[]]}', '{"questions":[null]}', '{"questions":[1,2]}', '{"questions":{}}',
  '{"questions":{"a":{}}}', '{"questions":"[{}]"}', '{"questions":null}', '{"Questions":[{}]}',
  '{"other":[{}]}', '{"a":{"questions":[{}]}}', '[{"questions":[]}]', '{"questions":[{}],"questions":[]}',
  '{"questions":[],"questions":[{}]}', '{"quest\\u0069ons":[{}]}', '{"__proto__":{"questions":[{}]}}',
  ' \n\t[{}]\r\n ', ' [{}] ', '﻿[{}]﻿', '\u2028[{}]\u2029', '\u0085[{}]', '[{}]\u0085',
  '[ {}]', '[\f{}]', '[\u000b{}]', '[{},]', '[,{}]', '{"questions":[{}],}', "{'questions':[{}]}",
  '{questions:[{}]}', '[{}] x', '[{}][{}]', '[{}', '{"questions":[{}]', '[{}]]', '// c\n[{}]', '[NaN,{}]',
  '[Infinity,{}]', '[1e400,{}]', '[-1e400,{}]', '[1e-400,{}]', '[123456789012345678901234567890,{}]',
  '[01,{}]', '[1.,{}]', '[.1,{}]', '[+1,{}]', '[-,{}]', '[1e,{}]', '[1e+,{}]', '[1E+2,{}]', '[-0.5e-3,{}]',
  '[- 1,{}]', '[0x1,{}]', '[00,{}]', '["\\ud800",{}]', '["\\udc00\\ud800",{}]', '["\\ud83d\\ude00",{}]',
  '["\\u12",{}]', '["\\u123g",{}]', '["\\x41",{}]', '["\\a",{}]', '["\\/\\b\\f\\n\\r\\t\\"\\\\",{}]',
  '["a\nb",{}]', '["a\tb",{}]', '["a\u0000b",{}]', '["a\u001fb",{}]', '["a\u007fb",{}]', '["a\u2028b",{}]',
  '["unterminated,{}]', '[tru,{}]', '[nulls,{}]', '[True,{}]', '{"a" 1}', '{"a":}', '{"a":1 "b":2}',
  '{1:2}', '[{"a":[{"b":[{"c":[{}]}]}]}]', '{"questions":[{"options":[["a"],["b"]]}]}',
  '[' + '['.repeat(600) + ']'.repeat(600) + ']',
  '{"questions":[{"deep":' + '{"a":'.repeat(500) + '1' + '}'.repeat(500) + '}]}',
  '[' + '['.repeat(300) + ']'.repeat(299) + ']',
];
for (const body of bodies) add(form(body));
const fenced = [
  TICKS + 'json\n[{}]\n' + TICKS, TICKS + 'JSON\n[{}]\n' + TICKS, TICKS + '\n[{}]\n' + TICKS,
  TICKS + '[{}]' + TICKS, TICKS + 'json[{}]', '[{}]' + TICKS, '[{}] ' + TICKS + '  ',
  TICKS + 'js\n[{}]\n' + TICKS, TICKS + 'json5\n[{}]\n' + TICKS, TICKS + 'jſon\n[{}]\n' + TICKS,
  TICKS + TICKS + 'json\n[{}]\n' + TICKS, TICKS + 'json\n[{}]\n' + TICKS + TICKS,
  TICKS + 'json\n[{}]\n' + TICKS + T, TICKS + 'json\n[{}]\n' + TICKS + ' x', 'x ' + TICKS + 'json\n[{}]\n' + TICKS,
  T + T + 'json\n[{}]\n' + T + T, TICKS + 'json [{}] ' + TICKS + ' ', TICKS, TICKS + TICKS,
  TICKS + 'json', TICKS + 'json\n' + TICKS, TICKS + 'json\n\u0085[{}]\n' + TICKS,
];
for (const body of fenced) add(form(body));

// The older child-tag bodies.
const OPT = '<option>Red</option>';
const select = (inner, attrs = '') => '<question-select' + attrs + '>' + inner + '</question-select>';
const legacy = [
  select(OPT), select(OPT + OPT), select(''), select('Pick one'), select('Pick one ' + OPT),
  select('Pick ' + OPT + OPT), select('Pick ' + OPT + 'more ' + OPT), select(OPT + 'more ' + OPT),
  select(OPT + 'more'), select(OPT + ' <br>'), select('<br> ' + OPT), select(OPT + '<b>' + OPT),
  select('a < b ' + OPT), select(OPT + ' a > b'), select('<> ' + OPT), select('<option></option>'),
  select('<option>  </option>'), select('<option><b>x</b></option>'), select('<option>a < b</option>'),
  select('<option>a <> b</option>'), select('<option value="r">Red</option >'),
  select('<OPTION>Red</Option\n>'), select('<option>Red</option >'), select('<option>Red</option\u0085>'),
  select('<option>Red</option x>'), select('<options>Red</options>'), select('<option-x>Red</option>'),
  select('<optionx>Red</option>'), select('<option>Red'), select('<option/>'), select('<option />Red</option>'),
  select('<option>Red</option><option>Blue'), select('<option> </option>'), select('<option>\u0085</option>'),
  select(' ' + OPT + '﻿'), select(OPT + '\u0085'), select('<option>Red</optIon>'),
  select(OPT, ' id="a"'), '<question-select/>', '<question-select />', '<question-select id="a"/>',
  '<question-select / >', '<question-select>', '<question-select></question-text>',
  '<QUESTION-SELECT>' + OPT + '</Question-Select>', '<question-selectx>' + OPT + '</question-select>',
  '<question-text></question-text>', '<question-text>Name?</question-text>', '<question-text/>',
  '<question-text />', '<question-text>a <b> c</question-text>', '<question-text>a < c</question-text>',
  '<question-text>a <> c</question-text>', '<question-text>Name?', '<question-text></question-text >',
  '<question-text/><question-text/>', '<question-text/> \n <question-text>b</question-text>',
  '<question-text/> and <question-text/>', 'Intro <question-text/>', '<question-text/> outro',
  ' <question-text/>﻿', '\u0085<question-text/>', '<question-text/></question-text>',
  select(OPT) + '<question-text>Why?</question-text>', select(OPT) + select(''), select('') + select(OPT),
  '<question-radio/>', '<question-text></question-select></question-text>',
  '<question-text><question-text></question-text>', '<question-select><question-text/></question-select>',
  select('<option><question-text/></option>'), '{"a" <question-text/>', TICKS + '\n<question-text/>\n' + TICKS,
];
for (const body of legacy) {
  add(form(body));
}
add(form(select(OPT), 'ask-question'));

// Several markers: closed, unterminated and nested.
const BAD = form('no');
add(BAD);
add(BAD + FORM);
add(FORM + BAD);
add(BAD + BAD);
add('<question-form> prose with no close');
add('<question-form> prose ' + FORM);
add('<question-form> prose <ask-question>[{}]</ask-question>');
add('<ask-question> prose ' + FORM);
add('<question-form><question-form>[{}]</question-form></question-form>');
add('<question-form>x<question-form>[{}]</question-form>');
add('<question-form>x<ask-question>[{}]</ask-question></question-form>');
add('<ask-question>x<question-form></ask-question>[{}]</question-form>');
add('<question-form>["<question-form>"]</question-form>');
add('<question-form>[{"a":"<question-form>"}]</question-form>');
add('<question-form><question-form </question-form>' + FORM);
add('<question-form><question-form </question-form>[{}]</question-form>');
add('<ask-question><question-form></ask-question>[{}]');
add('<question-form> a <question-form> b <question-form> c');
add('<question-form></question-form>');

// Markdown around a form: fences, inline code, headings and lists.
const around = [
  [TICKS + '\n', '\n' + TICKS], [TICKS + 'html\n', '\n' + TICKS], [TICKS + 'c++\n', '\n'],
  [TICKS + 'a-b \n', '\n' + TICKS + ' \n'], [TICKS + '-a\n', '\n' + TICKS], [TICKS + ' html\n', '\n' + TICKS],
  [' ' + TICKS + '\n', '\n ' + TICKS], [TICKS, ''], [TICKS + '\n', ''], [TICKS + '\r\n', '\r\n' + TICKS + '\r\n'],
  [TICKS + ' \n', '\n' + TICKS], [TICKS + '\u0085\n', '\n' + TICKS], [TICKS + 'é\n', '\n' + TICKS],
  [TICKS + '\ncode\n' + TICKS + '\n', ''], [TICKS + '\ncode\n' + TICKS, ''], [TICKS + '\ncode\n ' + TICKS + '\n', ''],
  [TICKS + '\ncode\n' + TICKS + 'x\n', ''], [TICKS + '\ncode\n\n', '\n' + TICKS],
  ['~~~\n', '\n~~~'], ['    ', ''], ['> ', ''], [T, T], [T + ' ', ' ' + T], [T, ''], ['', T], [T + T, ''],
  [T + T, T + T], [T + T + ' ', ''], ['a ' + T + 'b\n', '\nc' + T], ['a ' + T + 'b\n\n', '\n\nc' + T],
  ['a ' + T + 'b\n', '\n\nc' + T], ['a ' + T + 'b\n   \n', '\nc' + T], ['a ' + T + 'b\n\u0085\n', '\nc' + T],
  ['a ' + T + 'b\n# ', '\nc' + T], ['# ' + T, '\n' + T], ['# ' + T, T], ['#### ' + T, '\n' + T],
  ['##### ' + T, '\n' + T], ['#' + T, '\n' + T], ['- ' + T, '\n' + T], ['  * ' + T, '\n' + T],
  ['+ ' + T, '\n' + T], ['-' + T, '\n' + T], ['12. ' + T, '\n' + T], [' 1.' + T, '\n' + T],
  ['١. ' + T, '\n' + T], ['1) ' + T, '\n' + T], ['---\n' + T, '\n***\n' + T], [T + '\n***\n', '\n' + T],
  [T + '\n- x\n', '\n' + T], [T + '\n1. x\n', '\n' + T], [T + '\n## x\n', '\n' + T],
  [T + '\n' + TICKS + '\n', '\n' + T], [T + 'a' + T + ' ', ' ' + T], [T + 'a' + T + T, T],
  [TICKS + ' ', ''], ['x ' + TICKS + '\n', '\n' + TICKS], [T + 'x\n', '\n- ' + T],
];
for (const [before, after] of around) {
  add(before + FORM + after);
  add(before + FORM + after + '\n\n' + FORM);
}

// A complete form owns its payload: what its strings hold opens nothing after it.
const ticking = form('[{"label":"a ' + T + ' b"}]');
add(ticking + ' then ' + FORM + ' end ' + T);
add(T + ' ' + ticking + ' then ' + FORM);
add(ticking + '\n' + TICKS + '\n' + FORM);
add(form('[{"label":"<od-card>"}]') + ' ' + T + FORM + T);
add(form('[{"label":"x\\n"}]') + TICKS + '\n' + FORM);
add(BAD + TICKS + '\n' + FORM);
add(FORM + TICKS + '\n' + BAD);
add(FORM + '# ' + T + '\n' + FORM + T);
add(form('no ' + T) + ' ' + FORM + ' ' + T);
add(form('[{}]\n\n' + TICKS + '\n') + FORM);
add('<question-form ' + T + '> ' + FORM + ' ' + T);
add('<question-form <ask-question>[{}]</ask-question>');
add(T + '<question-form <ask-question>' + T + '[{}]</ask-question>');

// Cards: a recognised or unfinished card owns its text; any other markup stays Markdown.
const goodCards = [
  ['{"summary":"s ' + T + '"}', ' type="task-brief"'],
  ['{"title":"s ' + T + '"}', ' type="task-brief"'],
  ['{"kind":"task-brief","summary":"' + T + '"}', ''],
  ['{"kind":" Task-Brief ","summary":"' + T + '"}', ''],
  ['{"kind":"task-brief","summary":"' + T + '"}', ' type="nope"'],
  ['{"summary":"' + T + '"}', " type='TASK-BRIEF'"],
  ['{"summary":"' + T + '"}', ' type = " task-brief "'],
  ['{"summary":"' + T + '"}', ' type="nope" type="task-brief"'],
  ['{"summary":"' + T + '"}', ' data-type="task-brief"'],
  ['{"summary":"' + T + '"}', ' type="tasK-brief"'],
  ['{"summary":"' + T + '"}', ' type = "task-brief"'],
  [TICKS + 'json\n{"summary":"x"}\n' + TICKS, ' type="task-brief"'],
  ['{"summary":"' + T + '","used":[1]}', ' type="memory-applied"'],
  ['{"rows":[null,{"rule":" r ' + T + '"}]}', ' type="verify-scorecard"'],
  ['{"name":"n","assertion":"' + T + '"}', ' type="rule-proposal"'],
  ['{"brandId":"b' + T + '"}', ' type="brand-browser-assist"'],
  ['{"summary":"\\ud800' + T + '"}', ' type="task-brief"'],
];
const badCards = [
  ['{"summary":"  ","title":" ","x":"' + T + '"}', ' type="task-brief"'],
  ['{"summary":1,"x":"' + T + '"}', ' type="task-brief"'],
  ['{"title":"t ' + T + '"}', ' type="memory-applied"'],
  ['{"rows":[],"x":"' + T + '"}', ' type="verify-scorecard"'],
  ['{"rows":[[],1,{"rule":" "},{"rules":"r"}],"x":"' + T + '"}', ' type="verify-scorecard"'],
  ['{"rows":{"rule":"r"},"x":"' + T + '"}', ' type="verify-scorecard"'],
  ['{"name":"n","check":"' + T + '"}', ' type="rule-proposal"'],
  ['{"assertion":"a ' + T + '"}', ' type="rule-proposal"'],
  ['{"brandid":"b' + T + '"}', ' type="brand-browser-assist"'],
  ['{"summary":"' + T + '"}', ''],
  ['{"summary":"' + T + '"}', ' type=task-brief'],
  ['{"summary":"' + T + '"}', ' TYPE="task-brief"'],
  ['{"summary":"' + T + '"}', ' type="task-brİef"'],
  ['[{"summary":"' + T + '"}]', ' type="task-brief"'],
  ['{"summary":"' + T + '",}', ' type="task-brief"'],
  ['"' + T + '"', ' type="task-brief"'],
  [T, ' type="task-brief"'],
  ['{"kind":["task-brief"],"summary":"' + T + '"}', ''],
  [T + ' ' + TICKS + 'json\n{"summary":"x"}\n' + TICKS, ' type="task-brief"'],
];
for (const [body, attrs] of [...goodCards, ...badCards]) {
  add(card(body, attrs) + ' ' + FORM + ' ' + T);
}
const GOOD = card('{"summary":"a ' + T + ' b"}', ' type="task-brief"');
add(GOOD);
add(T + ' ' + GOOD + ' ' + FORM);
add(GOOD + TICKS + '\n' + FORM);
add(card('{"summary":"s","note":"\\n' + TICKS + '\\n"}', ' type="task-brief"') + '\n' + FORM);
add(card(FORM, ' type="task-brief"'));
add(card('{"summary":"' + FORM.replaceAll('"', '\\"') + '"}', ' type="task-brief"'));
add(card(FORM));
add('<od-card>' + FORM);
add('<od-card>\n\n' + FORM);
add('<od-card ' + FORM);
add('<od-card' + FORM);
add('<od-cards>' + FORM);
add('<od-card-x>' + FORM + '</od-card>');
add('<od-card/>' + FORM);
add('<od-card\n>' + FORM);
add('<od-card a>' + FORM);
add('<od-card\u0085a>' + FORM);
add('<OD-CARD type="task-brief">{"summary":"' + T + '"}</Od-Card> ' + FORM + ' ' + T);
add('</od-card><od-card>' + FORM);
add('<od-card>x</od-card >' + FORM);
add(T + '<od-card>' + T + FORM);
add(T + 'a\n<od-card>\n' + T + FORM);
add('# h <od-card>\n' + FORM);
add('# <od-card type="task-brief">{"summary":"s"}</od-card> ' + T + FORM + T);
add(card('x') + card('{"summary":"' + T + '"}', ' type="task-brief"') + FORM + T);
add('<od-card <od-card type="task-brief">{"summary":"' + T + '"}</od-card> ' + FORM + T);
add('<od-card a="<od-card>">{"summary":"' + T + '"}</od-card> ' + FORM + T);
add(card('x <od-card type="task-brief">{"summary":"' + T + '"}') + ' ' + FORM + T);

// Random replies made of fragments, from a fixed seed.
let state = 0x5eed0b8;
function random(limit) {
  state = (state + 0x6d2b79f5) >>> 0;
  let x = state;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) % limit;
}
const pick = (list) => list[random(list.length)];
const OPENS = ['<question-form>', '<ask-question>', '<Question-Form id="q">'];
const CLOSES = ['</question-form>', '</ask-question>', '</QUESTION-FORM>', '</asK-question>'];
const JSONS = [BODY, '[{}]', '[]', '[1]', '{"questions":[{}]}', 'null', '[{"a":"' + T + '"}]', 'prose', ''];
const MARKS = [
  T, T, T + T, TICKS, TICKS + 'json', '\n', '\n', '\n', '\n\n', ' ', ' ', 'text', '# ', '- ', '1. ', '\r', ' ',
];
const CARD_PARTS = [
  '<od-card>', '<od-card type="task-brief">', '</od-card>', '{"summary":"s"}', '{"summary":"' + T + '"}',
  '{"kind":"rule-proposal","name":"n","assertion":"a"}',
];
const CHILDREN = [
  '<question-text/>', '<question-text>', '</question-text>', '<question-select>', '</question-select>',
  '<option>', '</option>', 'Red', ' ', '<br>', '<', '>',
];
function piece() {
  switch (random(8)) {
    case 0: return pick(OPENS) + pick(JSONS) + pick(CLOSES);
    case 1: return form(pick(JSONS), pick(['question-form', 'ask-question']));
    case 2: return pick(OPENS);
    case 3: return pick(CLOSES);
    case 4: return random(2) ? pick(CARD_PARTS) : card(pick(CARD_PARTS), pick(['', ' type="task-brief"']));
    default: return pick(MARKS);
  }
}
const join = (count, make) => Array.from({ length: count }, make).join('');
for (let made = 0; made < 420; ) if (add(join(1 + random(12), piece))) made += 1;
for (let made = 0; made < 160; ) {
  const inner = random(2)
    ? join(1 + random(8), () => pick(CHILDREN))
    : join(1 + random(3), () =>
        pick([
          '<question-text/>', '<question-text>a</question-text>', select(OPT), select('Pick ' + OPT),
          select(join(1 + random(4), () => pick([OPT, ' ', 'x', '<i>', '<option></option>']))), ' ', '\n',
        ]));
  if (add(form(inner))) made += 1;
}

mkdirSync(dirname(goldenFile), { recursive: true });
writeFileSync(goldenFile, '{"cases":[\n' + cases.map((one) => JSON.stringify(one)).join(',\n') + '\n]}\n');
const yes = cases.filter((one) => one.expected).length;
console.log(cases.length + ' cases (' + yes + ' with a form) -> ' + goldenFile);
