import { describe, expect, it } from "vitest";
import {
  axeFilenameForShot,
  buildShotFilename,
  pdfFilenameForShot,
  pdfPageFilenameForShot,
  routeSlugFromPath
} from "./naming.mjs";

describe("naming", () => {
  it("converts route paths and queries into stable single-hyphen slugs", () => {
    expect(routeSlugFromPath("/")).toBe("root");
    expect(routeSlugFromPath("/my-work")).toBe("my-work");
    expect(routeSlugFromPath("/laboratory-configuration/items")).toBe("laboratory-configuration-items");
    expect(routeSlugFromPath("/inventory/materials?lab=MICRO")).toBe("inventory-materials-lab-micro");
  });

  it("builds exact shot filenames with optional state, z200, ar, and bench suffixes", () => {
    expect(
      buildShotFilename({
        role: "analyst",
        routeSlug: "my-work",
        theme: "light",
        width: 1440
      })
    ).toBe("analyst--my-work--light--1440.png");

    expect(
      buildShotFilename({
        role: "sectionhead",
        routeSlug: "receiving",
        state: "default",
        theme: "dark",
        width: 768,
        zoom: 100,
        lang: "en",
        bench: false
      })
    ).toBe("sectionhead--receiving--dark--768.png");

    expect(
      buildShotFilename({
        role: "sectionhead",
        routeSlug: "receiving",
        state: "new-sample-wizard",
        theme: "dark",
        width: 1440,
        zoom: 200,
        lang: "ar",
        bench: "on"
      })
    ).toBe("sectionhead--receiving--new-sample-wizard--dark--1440--z200--ar--bench.png");
  });

  it("rejects invalid theme or width", () => {
    expect(() =>
      buildShotFilename({ role: "analyst", routeSlug: "my-work", theme: "sepia", width: 1440 })
    ).toThrow(/Invalid theme/);
    expect(() =>
      buildShotFilename({ role: "analyst", routeSlug: "my-work", theme: "light", width: 0 })
    ).toThrow(/Invalid width/);
  });

  it("maps shot filenames to axe JSON paths", () => {
    expect(axeFilenameForShot("analyst--my-work--light--1440.png")).toBe("axe/analyst--my-work--light--1440.json");
  });

  it("maps shot filenames to PDF and per-page PNG paths", () => {
    expect(pdfFilenameForShot("qa--samples-id-coa--light--1440.png")).toBe(
      "qa--samples-id-coa--light--1440.pdf"
    );
    expect(pdfPageFilenameForShot("qa--samples-id-coa--light--1440.png", 1)).toBe(
      "pdf-pages/qa--samples-id-coa--light--1440--page-1.png"
    );
    expect(pdfPageFilenameForShot("qa--samples-id-report--dark--1440.png", 2)).toBe(
      "pdf-pages/qa--samples-id-report--dark--1440--page-2.png"
    );

    expect(() => pdfFilenameForShot("qa--samples-id-coa--light--1440.pdf")).toThrow(/\.png/);
    expect(() => pdfPageFilenameForShot("qa--samples-id-coa--light--1440.png", 0)).toThrow(/positive integer/);
    expect(() => pdfPageFilenameForShot("qa--samples-id-coa--light--1440.png", 1.5)).toThrow(/positive integer/);
  });
});
