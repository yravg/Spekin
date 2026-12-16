// Local Markdown for linked feedback items. Built on Orca helpers exported by vendor/orca-format.js.
// Item: { id, n, comment, intent, targets: [payload...], createdAt }. `#N` in a comment refers to item N.
(function () {
  const refsIn = (text) => [...new Set([...String(text || '').matchAll(/#(\d+)\b/g)].map((m) => Number(m[1])))];

  function formatFeedback(items, F, { includeDiagnostics = true } = {}) {
    items = items.filter((it) => it.targets && it.targets.length);
    if (!items.length) return '';
    const byN = new Map(items.map((it) => [it.n, it]));
    const label = (p) => F.annotationElementLabel(p);
    const pages = new Set(items.flatMap((it) => it.targets.map((p) => p.page.sanitizedUrl)));
    const first = items[0].targets[0];
    const lines = pages.size > 1
      ? ['## Design Feedback across pages', '']
      : [`## Design Feedback: ${F.formatPageHeading(first)}`, '', `**URL:** ${first.page.sanitizedUrl}`,
         ...(includeDiagnostics ? [`**Viewport:** ${first.page.viewportWidth}x${first.page.viewportHeight}`] : []), ''];
    if (items.some((it) => refsIn(it.comment).some((n) => byN.has(n)))) {
      lines.push('Items are numbered. `#N` inside feedback means "item N below".', '');
    }

    for (const it of items) {
      const t = it.targets;
      lines.push(`### ${it.n}. ${label(t[0])}${t.length > 1 ? ` (+${t.length - 1} more)` : ''}`);
      lines.push(`**Intent:** ${it.intent}`);
      lines.push(`**Feedback:** ${it.comment ? F.inlineText(it.comment) : '_(reference only, no change asked)_'}`);
      const refs = refsIn(it.comment).filter((n) => n !== it.n && byN.has(n));
      if (refs.length) {
        lines.push('**Refers to:**');
        for (const n of refs) {
          const r = byN.get(n).targets[0];
          lines.push(`- #${n}: ${label(r)}, ${F.inlineCode(r.target.selector)}`);
        }
      }
      if (t.length > 1) lines.push(`**Applies to ${t.length} elements:** the same feedback holds for each one below.`);
      t.forEach((p, i) => {
        if (t.length > 1) lines.push('', `#### ${it.n}${String.fromCharCode(97 + (i % 26))}. ${label(p)}`);
        if (pages.size > 1 && (i === 0 || p.page.sanitizedUrl !== t[i - 1].page.sanitizedUrl)) {
          lines.push(`**URL:** ${F.inlineCode(F.inlineText(p.page.sanitizedUrl))}`);
        }
        lines.push(`**Selector:** ${F.inlineCode(p.target.selector)}`);
        if (p.target.sourceFile) lines.push(`**Source:** ${F.inlineText(p.target.sourceFile)}`);
        if (p.target.selectedText) lines.push(`**Selected text:** "${F.inlineText(p.target.selectedText)}"`);
        else if (p.target.textSnippet) lines.push(`**Text:** "${F.inlineText(p.target.textSnippet)}"`);
        if (includeDiagnostics) lines.push(...F.formatDiagnostics(p));
      });
      lines.push('');
    }
    return lines.join('\n').trimEnd();
  }

  // Sets the data inside the copy event: no textarea selection, so page focus traps and copy handlers cannot empty it.
  // Resolves false only when both ways fail.
  async function copyText(text) {
    let handled = false, ran = false;
    const on = (e) => { e.preventDefault(); e.stopImmediatePropagation(); e.clipboardData.setData('text/plain', text); handled = true; };
    window.addEventListener('copy', on, true);
    try { ran = document.execCommand('copy'); } catch (e) {} finally { window.removeEventListener('copy', on, true); }
    if (ran && handled) return true;
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { return false; }
  }

  window.__yravgFeedback = { formatFeedback, refsIn, copyText };
})();
