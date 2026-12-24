import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../services/apiClient";
import { getTheme } from "../theme";
import { BENCH_MIN_TARGET } from "../theme/benchTheme";
import { BENCH_MODE_STORAGE_KEY } from "../theme/BenchModeContext";
import { GalleryApp } from "./GalleryApp";
import { GALLERY_COPY } from "./galleryCopy";
import { GALLERY_MATRIX } from "./galleryMatrix";
import { GALLERY_STATES } from "./types";

const SOURCE_FILES = import.meta.glob<string>(
  ["../**/*.{ts,tsx,js,jsx,mjs,cjs}", "!../devGallery/**"],
  { query: "?raw", import: "default", eager: true }
);

const VITE_CONFIG_FILES = import.meta.glob<string>(["../../vite.config.ts", "../../index.html"], {
  query: "?raw",
  import: "default",
  eager: true,
});

// Pre-existing Emotion warning emitted by DetailTable.tsx (`"& > :first-child"`).
// Reported in .w5-artifacts/REPORT-2-6.md; production components are not edited here.
const KNOWN_DETAIL_TABLE_FIRST_CHILD_WARNING =
  'The pseudo class ":first-child" is potentially unsafe when doing server-side rendering. Try changing it to ":first-of-type".';

function hexToRgb(hex: string): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgb(${r}, ${g}, ${b})`;
}

describe("Developer state gallery", () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, "", "/gallery.html?theme=light&density=office&dir=ltr");
    document.documentElement.dir = "ltr";
    document.documentElement.lang = "en";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders every component/state cell with example or reason and no console errors in light+office+ltr and dark+bench+rtl", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    for (const search of [
      "?theme=light&density=office&dir=ltr",
      "?theme=dark&density=bench&dir=rtl",
    ]) {
      window.history.replaceState(null, "", `/gallery.html${search}`);
      const { unmount, container } = render(<GalleryApp />);

      // Exactly one h1 on the page
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);

      for (const entry of GALLERY_MATRIX) {
        const section = container.querySelector(`section[id="gallery-component-${entry.id}"]`);
        expect(section, `missing section for ${entry.id}`).not.toBeNull();
        expect(
          within(section as HTMLElement).getByRole("heading", { level: 2, name: entry.name })
        ).toBeTruthy();

        for (const state of GALLERY_STATES) {
          const article = container.querySelector(
            `article[data-gallery-component="${entry.id}"][data-gallery-state="${state}"]`
          );
          expect(article, `missing cell ${entry.id}/${state}`).not.toBeNull();
          const hasExample = article?.querySelector('[data-gallery-example="true"]') !== null;
          const hasNa = article?.querySelector('[data-gallery-na="true"]') !== null;
          expect(hasExample || hasNa, `empty cell ${entry.id}/${state}`).toBe(true);
          expect(hasExample && hasNa, `both example and NA for ${entry.id}/${state}`).toBe(false);
          if (hasExample) {
            expect(
              article?.querySelector('[data-gallery-render="true"]')?.childElementCount,
              `example shows nothing ${entry.id}/${state}`
            ).toBeGreaterThan(0);
          }
          if (hasNa) {
            expect(
              article?.querySelector('[data-gallery-na="true"]')?.textContent?.trim().length
            ).toBeGreaterThan(GALLERY_COPY.notApplicablePrefix.length + 3);
          }
        }
      }

      unmount();
    }

    const unexpectedErrors = errorSpy.mock.calls.filter(
      (args) => !(args.length === 1 && args[0] === KNOWN_DETAIL_TABLE_FIRST_CHILD_WARNING)
    );
    expect(unexpectedErrors).toEqual([]);
  });

  it("changes real theme, bench density, dir, and URL via gallery controls", async () => {
    // One component is enough here (the first test draws them all): redrawing the whole gallery on every
    // click took this test over its time limit on a slow machine.
    window.history.replaceState(null, "", "/gallery.html?theme=light&density=office&dir=ltr&component=empty-state");
    const user = userEvent.setup();
    render(<GalleryApp />);

    const main = screen.getByRole("main");
    expect(document.documentElement.dir).toBe("ltr");
    expect(main.getAttribute("dir")).toBe("ltr");
    expect(getComputedStyle(main).backgroundColor).toBe(
      hexToRgb(getTheme("light", false).palette.background.default)
    );

    const darkBtn = screen.getByRole("button", { name: GALLERY_COPY.themeDark });
    const benchBtn = screen.getByRole("button", { name: GALLERY_COPY.densityBench });
    const rtlBtn = screen.getByRole("button", { name: GALLERY_COPY.directionRtl });

    await user.click(darkBtn);
    await user.click(benchBtn);
    await user.click(rtlBtn);

    expect(window.location.search).toContain("theme=dark");
    expect(window.location.search).toContain("density=bench");
    expect(window.location.search).toContain("dir=rtl");
    expect(window.location.search).toContain("component=empty-state");

    expect(document.documentElement.dir).toBe("rtl");
    expect(main.getAttribute("dir")).toBe("rtl");
    expect(getComputedStyle(main).backgroundColor).toBe(
      hexToRgb(getTheme("dark", true).palette.background.default)
    );

    expect(localStorage.getItem(BENCH_MODE_STORAGE_KEY)).toBe("on");
    expect(getComputedStyle(benchBtn).minHeight).toBe(`${BENCH_MIN_TARGET}px`);
  });

  it("makes zero network requests while rendering the full gallery and submitting the signature preview", async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error("Unexpected fetch in gallery")));
    vi.stubGlobal("fetch", fetchSpy);
    const xhrOpenSpy = vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(() => {
      throw new Error("Unexpected XHR in gallery");
    });
    const originalAdapter = apiClient.defaults.adapter;
    const adapterSpy = vi.fn(() =>
      Promise.reject(new Error("Unexpected apiClient request in gallery"))
    );
    apiClient.defaults.adapter = adapterSpy;

    // Same address as the app: a developer may be signed in there.
    localStorage.setItem("microlims_token", "example-token");
    localStorage.setItem("microlims_refresh_token", "example-refresh-token");

    try {
      const user = userEvent.setup();
      const { container } = render(<GalleryApp />);

      const sigCell = container.querySelector(
        'article[data-gallery-component="signature-dialog"][data-gallery-state="signature"]'
      );
      expect(sigCell).not.toBeNull();
      const launchButton = within(sigCell as HTMLElement).getByRole("button", {
        name: GALLERY_COPY.openSignatureDialog,
      });
      await user.click(launchButton);

      const dialog = await screen.findByRole("dialog");
      const passwordInput = within(dialog).getByLabelText(/password/i);
      await user.type(passwordInput, "example-only-not-real");

      const signButton = within(dialog).getByRole("button", { name: /^sign$/i });
      await user.click(signButton);

      expect(
        await screen.findByText(
          new RegExp(GALLERY_COPY.signatureSubmittedPrefix.replace(/[()]/g, "\\$&"))
        )
      ).toBeTruthy();

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(xhrOpenSpy).not.toHaveBeenCalled();
      expect(adapterSpy).not.toHaveBeenCalled();
    } finally {
      apiClient.defaults.adapter = originalAdapter;
    }
  });

  it("is not imported outside src/devGallery and vite.config.ts has no gallery build input", () => {
    const offenders: string[] = [];
    const importRe =
      /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["'`][^"'`\n]*devGallery/;

    for (const [path, text] of Object.entries(SOURCE_FILES)) {
      if (importRe.test(text)) offenders.push(path);
    }

    expect(offenders).toEqual([]);

    const viteConfig = VITE_CONFIG_FILES["../../vite.config.ts"];
    const indexHtml = VITE_CONFIG_FILES["../../index.html"];
    expect(viteConfig, "missing vite.config.ts").toBeTruthy();
    expect(indexHtml, "missing index.html").toBeTruthy();
    expect(viteConfig).not.toMatch(/devGallery|gallery\.html/i);
    expect(indexHtml).not.toMatch(/devGallery|gallery\.html/i);
  });
});
