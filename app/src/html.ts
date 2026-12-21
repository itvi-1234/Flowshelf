// Puts one rendered page into the HTML template (dist/index.html after the client build).

export const HEAD_MARK = '<!--app-head-->';
export const ROOT_MARK = '<div id="root"><!--app-html--></div>';

export type Rendered = { html: string; head: string; routeId: string };

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function fillTemplate(template: string, page: Rendered): string {
  if (!template.includes(HEAD_MARK)) throw new Error('template has no ' + HEAD_MARK);
  if (!template.includes(ROOT_MARK)) throw new Error('template has no ' + ROOT_MARK);
  // Use functions as replacements so "$" in the page is never read as a pattern.
  return template
    .replace(HEAD_MARK, () => page.head)
    .replace(ROOT_MARK, () => `<div id="root" data-route="${escapeHtml(page.routeId)}">${page.html}</div>`);
}
