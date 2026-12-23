/** The value of one `<dl>` label/value pair. Fails when the label is missing, doubled or not followed by a `<dd>`. */
export function getMetaPairText(container: HTMLElement, label: string): string {
  const terms = [...container.querySelectorAll("dl dt")].filter((dt) => dt.textContent?.trim() === label);
  if (terms.length !== 1) throw new Error(`Expected one <dt> "${label}", found ${terms.length}`);
  const value = terms[0].nextElementSibling;
  if (value?.tagName !== "DD") throw new Error(`<dt> "${label}" is not followed by a <dd>`);
  return value.textContent?.trim() ?? "";
}

/**
 * Returns the ordered visible texts of badge elements inside a container,
 * matching StatusBadge/MetaBadge/ToneBadge/Chip pills.
 */
export function getBadgeTexts(container: HTMLElement): string[] {
  const nodes = container.querySelectorAll("[data-status-tone], .MuiChip-root");
  const texts: string[] = [];
  for (const node of nodes) {
    const text = node.textContent?.trim();
    if (text) texts.push(text);
  }
  return texts;
}
