// What Spekin asks the agent about a project's style (card OD-A5), and what every design run is told
// about the accepted one. A style prompt's first line marks the run and says what was asked, so a
// chat shows those words instead of the whole prompt, and a reload knows the run is a style run.
import type { DesignView } from '@spekin/contracts';
import { promptLabel } from '../planning/live-prompts';

const MARK = '[spekin:style:';

export const DESIGN_FILE = 'DESIGN.md';

export const isStylePrompt = (text: string): boolean => text.startsWith(MARK);

const FORMAT = [
  'DESIGN.md, in the root of the project folder, has:',
  '- a title "# Design system" and one short paragraph saying what the style is;',
  '- "## Tokens" with exactly this table:',
  '',
  '| Token | Value | Use | Source |',
  '|---|---|---|---|',
  '| color.primary | #rrggbb | Main actions | name-of-the-image.png |',
  '',
  '  Token names are lower case with dots, such as color.primary, color.surface, color.ink, font.body, font.size.title, space.md and radius.md. A value is one hex colour, one CSS font family list or one size such as 12px. Source names the images it was read from.',
  '- then "## Typography", "## Layout" and "## Components" in short plain sentences.',
];

const RULES = [
  'Rules:',
  '- Write only DESIGN.md. Do not draw screens, write HTML or write code.',
  '- Do not ask questions back: read what the images show and say when you are unsure.',
  '- Use plain Markdown, without HTML.',
  '- Everything you write is a draft. Never call anything accepted or approved: only a person accepts.',
  '- End with two sentences saying what you wrote and what to check first.',
];

const count = (n: number) => n + (n === 1 ? ' reference' : ' references');
const listed = (paths: string[]) => paths.map((p) => '- ' + p);

export function learnPrompt(references: string[]): string {
  return [
    MARK + 'learn] Learn style from ' + count(references.length),
    '',
    'Spekin style. Read the attached reference images in the project folder, work out the visual style they share, and write it as ' + DESIGN_FILE + '.',
    '',
    'Reference images:',
    ...listed(references),
    '',
    ...FORMAT,
    '',
    ...RULES,
  ].join('\n');
}

const REQUEST = 'The request, in the words of the person:';
const REQUEST_END = 'End of the request.';

export function changeStylePrompt(request: string, references: string[]): string {
  return [
    MARK + 'change] Change style',
    '',
    'Spekin style. Change ' + DESIGN_FILE + ' as asked. Write it if it is missing.',
    '',
    REQUEST,
    request.trim(),
    REQUEST_END,
    '',
    ...(references.length ? ['Reference images of this project:', ...listed(references), ''] : []),
    ...FORMAT,
    '',
    ...RULES,
  ].join('\n');
}

// Instructions Spekin adds after the person's words for the agent (data/frame-edit.ts). The engine
// stores them with the message.
const ADDED_RE = /\n\n\[spekin:(?:edit|takes)\][\s\S]*$/;

/** A message without the instructions added for that one run. */
export const withoutInstructions = (text: string): string => text.replace(ADDED_RE, '');

/**
 * What a chat shows for a message of the person: what was asked, not a prompt Spekin wrote and not
 * the instructions it added. The one rule every chat draws by; the state keeps the message as sent.
 */
export function spekinLabel(text: string): string {
  if (!isStylePrompt(text)) return promptLabel(withoutInstructions(text));
  const first = text.split('\n', 1)[0]!;
  if (first.startsWith(MARK + 'change]')) {
    const from = text.indexOf(REQUEST + '\n');
    const to = text.indexOf('\n' + REQUEST_END, from);
    if (from >= 0 && to > from) return text.slice(from + REQUEST.length + 1, to);
  }
  return first.slice(first.indexOf(']') + 1).trim();
}

/**
 * The system prompt of a design run: the accepted DESIGN.md, introduced as OpenDesign introduces an
 * active design system (apps/daemon/src/prompts/system.ts, Apache-2.0; see NOTICE). Null when
 * nothing is accepted.
 */
export function designInstructions({ accepted }: DesignView): string | null {
  if (!accepted) return null;
  return [
    '## Active design system — accepted DESIGN.md r' + accepted.n,
    '',
    'Treat the following DESIGN.md as authoritative for color, typography, spacing, and component rules. Do not invent tokens outside this palette. When you write a page, bind these tokens into its `:root` block before generating any layout.',
    'This is the design system a person accepted for this project. A DESIGN.md file in the project folder may hold unaccepted drafts: where it differs, follow the text below.',
    '',
    accepted.content.trim(),
  ].join('\n');
}
