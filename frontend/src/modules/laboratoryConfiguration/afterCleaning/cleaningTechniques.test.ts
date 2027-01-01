import { describe, expect, it } from "vitest";
import { CLEANING_TECHNIQUES } from "./cleaningTechniques";

describe("cleaningTechniques", () => {
  // Which technique a test belongs to is worked out by the server only.
  it("offers the four receipt ticks in the stored order", () => {
    expect(CLEANING_TECHNIQUES).toEqual(["UV", "HPLC", "ICP", "Other"]);
  });
});
