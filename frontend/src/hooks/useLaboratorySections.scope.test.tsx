import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useLaboratorySections } from "./useLaboratorySections";

const getSections = vi.fn();
vi.mock("../services/laboratorySectionService", () => ({
  laboratorySectionService: {
    getSections: (...a: unknown[]) => getSections(...a)
  }
}));

const MICRO = {
  sectionId: 1,
  sectionCode: "MICRO",
  sectionName: "Microbiology Lab",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "QC"
};
const FP = {
  sectionId: 2,
  sectionCode: "FP",
  sectionName: "Physicochemical Lab",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "QC"
};

describe("useLaboratorySections silent reload and ordering (r2 item 2)", () => {
  beforeEach(() => {
    getSections.mockReset();
  });

  it("keeps the last good sections on a failed silent reload and reports refreshError", async () => {
    getSections.mockResolvedValueOnce([MICRO]);
    const { result } = renderHook(() => useLaboratorySections());
    await waitFor(() => expect(result.current.sections).toEqual([MICRO]));

    getSections.mockRejectedValueOnce(new Error("503"));
    act(() => result.current.reload({ silent: true }));

    await waitFor(() => expect(result.current.refreshError).toBe(true));
    expect(result.current.error).toBe(false);
    expect(result.current.sections).toEqual([MICRO]);

    getSections.mockResolvedValueOnce([FP]);
    act(() => result.current.reload({ silent: true }));

    await waitFor(() => expect(result.current.sections).toEqual([FP]));
    expect(result.current.refreshError).toBe(false);
    expect(result.current.error).toBe(false);
  });

  it("never lets an older slower answer overwrite a newer one", async () => {
    let resolveFirst!: (value: typeof MICRO[]) => void;
    getSections.mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }));
    const { result } = renderHook(() => useLaboratorySections());

    getSections.mockResolvedValueOnce([FP]);
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.sections).toEqual([FP]));

    act(() => resolveFirst([MICRO]));
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current.sections).toEqual([FP]);
  });
});
