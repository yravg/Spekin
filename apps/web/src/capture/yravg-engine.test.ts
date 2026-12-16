// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  classifyCapturePaste,
  elementLabel,
  formatDesignFeedback,
  formatGrabText,
  referencedItems,
  type FeedbackItem,
  type OrcaPayload,
} from './yravg-engine';

const SAMPLE_PAYLOAD: OrcaPayload = {
  page: {
    sanitizedUrl: 'http://127.0.0.1:5173/p/demo/design',
    viewportWidth: 1440,
    viewportHeight: 900,
  },
  target: {
    tagName: 'button',
    selector: 'button.sp-btn.ink',
    fullPath: 'body > main > button.sp-btn.ink',
    elementPath: 'main > button',
    textSnippet: 'Add frame from screen',
    htmlSnippet: '<button data-testid="cap">Add frame from screen</button>',
    cssClasses: 'sp-btn ink',
    reactComponents: 'CaptureBar',
    rectViewport: { x: 24, y: 80, width: 168, height: 32 },
    accessibility: { accessibleName: 'Add frame from screen', role: 'button' },
    computedStyles: { display: 'inline-flex', fontSize: '13px', color: 'rgb(20, 20, 19)' },
  },
  nearbyText: ['Design frames'],
  ancestorPath: ['main', 'section'],
  screenshot: null,
};

describe('yravgCapture generated engine wrapper', () => {
  it('formats a grabbed element using generated Orca formatGrabPayloadAsText', () => {
    const text = formatGrabText(SAMPLE_PAYLOAD);
    expect(text).toContain('Attached browser context from http://127.0.0.1:5173/p/demo/design');
    expect(text).toContain('Selector: button.sp-btn.ink');
    expect(text).toContain('React: CaptureBar');
    expect(text).toContain('Dimensions: 168x32');
  });

  it('formats annotated items with #N references using generated Orca + yravgFeedback helpers', () => {
    const items: FeedbackItem[] = [
      {
        id: 'i1',
        n: 1,
        intent: 'context',
        comment: '',
        targets: [SAMPLE_PAYLOAD],
        createdAt: '2026-12-16T00:00:00.000Z',
      },
      {
        id: 'i2',
        n: 2,
        intent: 'fix',
        comment: 'Make spacing match #1',
        targets: [SAMPLE_PAYLOAD],
        createdAt: '2026-12-16T00:00:01.000Z',
      },
    ];
    expect(referencedItems('Make spacing match #1')).toEqual([1]);
    expect(elementLabel(SAMPLE_PAYLOAD)).toContain('CaptureBar');
    const md = formatDesignFeedback(items);
    expect(md).toContain('## Design Feedback: /p/demo/design');
    expect(md).toContain('**Intent:** fix');
    expect(md).toContain('**Feedback:** Make spacing match #1');
    expect(md).toContain('**Refers to:**');
    expect(md).toContain('- #1:');
  });

  it('classifies pasted yravgCapture payloads accurately', () => {
    expect(classifyCapturePaste('<web-capture>[{"selector":".a","outerHTML":"<a></a>"}]</web-capture>')).toBe('web-capture');
    expect(classifyCapturePaste('[{"selector":".a","outerHTML":"<a></a>"}]')).toBe('web-capture');
    expect(classifyCapturePaste('## Design Feedback: /home\n\n### 1. Header')).toBe('design-feedback');
    expect(classifyCapturePaste('Attached browser context from https://example.com\n\nSelected element:')).toBe('browser-context');
    expect(classifyCapturePaste('plain notes')).toBe('unknown');
  });
});
