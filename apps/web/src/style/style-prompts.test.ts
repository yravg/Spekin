// OD-A5: what Spekin asks the agent when it learns a style, and what a design run is told.
import { describe, expect, it } from 'vitest';
import type { DesignView } from '@spekin/contracts';
import { designInstructions, isStylePrompt, learnPrompt, spekinLabel, changeStylePrompt } from './style-prompts';
import { startPrompt } from '../planning/live-prompts';

describe('style prompts (OD-A5)', () => {
  it('asks for DESIGN.md from the attached images, as a draft with the token table', () => {
    const prompt = learnPrompt(['references/a.png', 'references/b.png']);
    expect(prompt.split('\n')[0]).toBe('[spekin:style:learn] Learn style from 2 references');
    expect(prompt).toContain('- references/a.png\n- references/b.png');
    expect(prompt).toContain('| Token | Value | Use | Source |');
    expect(prompt).toContain('DESIGN.md');
    expect(prompt).toMatch(/only a person accepts/);
    expect(learnPrompt(['references/a.png'])).toContain('Learn style from 1 reference\n');
  });

  it('leaves out the instructions Spekin adds to a message for the agent (OD-A4)', () => {
    expect(spekinLabel('Change the title\n\n[spekin:edit]\nCSS path: body > h1')).toBe('Change the title');
    expect(spekinLabel('Make 3 takes of index.html\n\n[spekin:takes]\nPage: index.html')).toBe('Make 3 takes of index.html');
    expect(spekinLabel('Keep this:\n\n[spekin:other] as typed')).toBe('Keep this:\n\n[spekin:other] as typed');
  });

  it('shows the asked words in a chat, not the whole prompt', () => {
    expect(spekinLabel(learnPrompt(['references/a.png']))).toBe('Learn style from 1 reference');
    expect(spekinLabel(changeStylePrompt('Use a darker blue', []))).toBe('Use a darker blue');
    expect(spekinLabel(startPrompt({ idea: 'x', domain: null }))).toBe('Start planning');
    expect(spekinLabel('Draw a screen')).toBe('Draw a screen');
    expect(isStylePrompt(changeStylePrompt('x', []))).toBe(true);
    expect(isStylePrompt('Draw a screen')).toBe(false);
  });

  it('tells a design run the accepted DESIGN.md in OpenDesign\'s words, and nothing when none is accepted', () => {
    const content = '# Design system\n\n| color.primary | blue |\n';
    const view: DesignView = { accepted: { n: 2, content, tokens: [] }, tokens: [], proposed: null };
    const told = designInstructions(view)!;
    expect(told).toContain('## Active design system — accepted DESIGN.md r2');
    expect(told).toContain('Treat the following DESIGN.md as authoritative');
    expect(told.endsWith(content.trim())).toBe(true);
    expect(designInstructions({ accepted: null, tokens: [], proposed: null })).toBeNull();
  });

  it('never tells a design run the draft: not a token accepted into it, not the proposed text', () => {
    const draft = '| font.body | Inter |\n';
    const choice = { token: { name: 'font.body', value: 'Inter', usage: '', source: '' }, state: 'accepted' as const, accepted_value: null, choice: 'accept' as const };
    expect(designInstructions({ accepted: null, tokens: [choice], proposed: draft })).toBeNull();
    const told = designInstructions({ accepted: { n: 1, content: '# Design system\n', tokens: [] }, tokens: [choice], proposed: draft })!;
    expect(told).toContain('accepted DESIGN.md r1');
    expect(told).not.toContain('font.body');
  });
});
