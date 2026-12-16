// Thin wrapper around the generated yravgCapture engine (vendor/yravg-capture/*).
// Never hand-edit vendor/yravg-capture/*; regenerate via `node tools/capture/sync-orca.mjs`.
import feedbackScript from '../../../../vendor/yravg-capture/feedback.js?raw';
import orcaFormatScript from '../../../../vendor/yravg-capture/orca-format.js?raw';
import orcaMainScript from '../../../../vendor/yravg-capture/orca-main.js?raw';

export type CaptureIntent = 'fix' | 'change' | 'question' | 'approve' | 'context';

export interface OrcaRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OrcaTarget {
  tagName: string;
  selector: string;
  fullPath?: string;
  elementPath?: string;
  textSnippet?: string;
  selectedText?: string;
  htmlSnippet?: string;
  cssClasses?: string;
  sourceFile?: string;
  reactComponents?: string;
  nearbyElements?: string[];
  rectViewport: OrcaRect;
  accessibility: {
    accessibleName?: string | null;
    role?: string | null;
  };
  computedStyles: Record<string, string>;
}

export interface OrcaPayload {
  page: {
    sanitizedUrl: string;
    viewportWidth: number;
    viewportHeight: number;
  };
  target: OrcaTarget;
  nearbyText: string[];
  ancestorPath: string[];
  screenshot?: string | null;
}

export interface FeedbackItem {
  id: string;
  n: number;
  comment: string;
  intent: CaptureIntent;
  targets: OrcaPayload[];
  createdAt: string;
}

interface OrcaFormatApi {
  formatGrabPayloadAsText: (payload: OrcaPayload) => string;
  formatBrowserAnnotationsAsMarkdown: (items: unknown[]) => string;
  annotationElementLabel: (payload: OrcaPayload) => string;
  formatDiagnostics: (payload: OrcaPayload) => string[];
  formatPageHeading: (payload: OrcaPayload) => string;
  inlineText: (s: string) => string;
  inlineCode: (s: string) => string;
}

interface YravgFeedbackApi {
  formatFeedback: (items: FeedbackItem[], format: OrcaFormatApi, opts?: { includeDiagnostics?: boolean }) => string;
  refsIn: (text: string) => number[];
  copyText: (text: string) => Promise<boolean>;
}

interface OrcaGrabRuntime {
  extractPayload: (el: Element) => OrcaPayload;
  cleanup: () => void;
}

declare global {
  interface Window {
    __yravgOrcaFormat?: OrcaFormatApi;
    __yravgFeedback?: YravgFeedbackApi;
    __orcaGrab?: OrcaGrabRuntime;
  }
}

function evalGlobal(script: string): void {
  // Indirect eval runs in global scope, matching yravgCapture's MAIN-world & orca-grab.js injection.
  (0, eval)(script);
}

/** Load the generated Orca formatter + yravgCapture feedback module once. */
export function ensureYravgFormat(): { format: OrcaFormatApi; feedback: YravgFeedbackApi } {
  if (!window.__yravgOrcaFormat) evalGlobal(orcaFormatScript);
  if (!window.__yravgFeedback) evalGlobal(feedbackScript);
  if (!window.__yravgOrcaFormat || !window.__yravgFeedback) {
    throw new Error('yravgCapture formatters failed to initialize');
  }
  return { format: window.__yravgOrcaFormat, feedback: window.__yravgFeedback };
}

/** Format one grabbed element in Orca's "Attached browser context from <url>" format. */
export function formatGrabText(payload: OrcaPayload): string {
  const { format } = ensureYravgFormat();
  return format.formatGrabPayloadAsText(payload);
}

/** Format numbered feedback items in Orca's "## Design Feedback" Markdown format. */
export function formatDesignFeedback(items: FeedbackItem[]): string {
  const { format, feedback } = ensureYravgFormat();
  return feedback.formatFeedback(items, format);
}

/** Label an Orca target payload using the generated upstream helper. */
export function elementLabel(payload: OrcaPayload): string {
  const { format } = ensureYravgFormat();
  return format.annotationElementLabel(payload);
}

/** Extract referenced `#N` item numbers from a feedback comment. */
export function referencedItems(text: string): number[] {
  const { feedback } = ensureYravgFormat();
  return feedback.refsIn(text);
}

/** Copy text using yravgCapture's copy-event + clipboard fallback. */
export async function copyCaptureText(text: string): Promise<boolean> {
  const { feedback } = ensureYravgFormat();
  return feedback.copyText(text);
}

/** Cancel any currently armed Orca element picker overlay. */
export function cancelOrcaPicker(): void {
  document.dispatchEvent(new CustomEvent('yravg-orca-cancel'));
  try {
    window.__orcaGrab?.cleanup();
  } catch {
    // Ignore cleanup errors if already torn down.
  }
}

export interface ArmPickerHandle {
  promise: Promise<{ payload: OrcaPayload; contextMenu: boolean } | null>;
  cancel: () => void;
}

/**
 * Arm the generated yravgCapture/Orca element picker on the live document.
 * Resolves to the picked OrcaPayload (or null if cancelled).
 */
export function armOrcaPicker(): ArmPickerHandle {
  cancelOrcaPicker();
  let settled = false;
  let listener: ((ev: Event) => void) | null = null;

  const cleanup = () => {
    if (listener) {
      document.removeEventListener('yravg-orca-result', listener);
      listener = null;
    }
  };

  const promise = new Promise<{ payload: OrcaPayload; contextMenu: boolean } | null>((resolve) => {
    listener = (ev: Event) => {
      if (settled) return;
      settled = true;
      cleanup();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(String((ev as CustomEvent<string>).detail ?? '{}')) as Record<string, unknown>;
      } catch {
        resolve(null);
        return;
      }
      if (parsed.__orcaCancelled || parsed.__error) {
        resolve(null);
        return;
      }
      const rawPayload = (parsed.payload ?? parsed) as Record<string, unknown>;
      const contextMenu = Boolean(parsed.__orcaContextMenu || rawPayload.__orcaContextMenu);
      const payload = { ...rawPayload, screenshot: null } as unknown as OrcaPayload;
      if (!payload?.target?.selector) {
        resolve(null);
        return;
      }
      resolve({ payload, contextMenu });
    };
    document.addEventListener('yravg-orca-result', listener);
    evalGlobal(orcaMainScript);
  });

  const cancel = () => {
    if (!settled) {
      settled = true;
      cleanup();
    }
    cancelOrcaPicker();
  };

  return { promise, cancel };
}

/**
 * Extract an Orca payload directly from a DOM element without interactive picking
 * (same mechanism as aside-capture's orca-grab.js).
 */
export function grabElementDirectly(el: Element): OrcaPayload | null {
  try {
    if (!window.__orcaGrab) evalGlobal(orcaMainScript);
    const payload = window.__orcaGrab?.extractPayload(el) ?? null;
    cancelOrcaPicker();
    return payload;
  } catch {
    cancelOrcaPicker();
    return null;
  }
}

export type IntakeKind = 'web-capture' | 'design-feedback' | 'browser-context' | 'unknown';

/** Detect what kind of yravgCapture payload a user pasted. */
export function classifyCapturePaste(raw: string): IntakeKind {
  const s = raw.trim();
  if (!s) return 'unknown';
  if (s.includes('<web-capture>') && s.includes('</web-capture>')) return 'web-capture';
  if (s.startsWith('[') && s.endsWith(']')) {
    try {
      const parsed = JSON.parse(s) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === 'object' && parsed[0] !== null) {
        return 'web-capture';
      }
    } catch {
      // Not valid JSON array.
    }
  }
  if (/^##\s+Design Feedback/m.test(s)) return 'design-feedback';
  if (/^Attached browser context from\s+/m.test(s)) return 'browser-context';
  return 'unknown';
}
