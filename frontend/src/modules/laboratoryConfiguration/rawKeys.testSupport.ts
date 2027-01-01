// Fails on a translation key that reached the screen: in text, in a label,
// in a placeholder or in a tooltip.
export function rawKeys(namespaces: string[]): string[] {
  const attributes = [...document.querySelectorAll("*")].flatMap((element) =>
    ["aria-label", "placeholder", "title", "alt"].map((name) => element.getAttribute(name) ?? "")
  );
  const text = [document.body.textContent ?? "", ...attributes].join(" ");
  return text.match(new RegExp(`(?:\\b(?:${namespaces.join("|")})\\.|\\b(?:labConfig|common|masterData):)[A-Za-z][\\w.]*`, "g")) ?? [];
}

// jsdom has no layout: this answers the "is this a phone" media query.
export function usePhoneWidth() {
  const original = window.matchMedia;
  window.matchMedia = (query: string) => ({
    matches: /max-width/.test(query),
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false
  });
  return () => {
    window.matchMedia = original;
  };
}
