import { expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useStabilityRead } from "./useStabilityRead";

it("keeps the answer only while the same read is repeated", async () => {
  const first = () => Promise.resolve("study 42");
  const second = () => new Promise<string>(() => undefined);
  const { result, rerender } = renderHook(({ load }) => useStabilityRead(load), { initialProps: { load: first } });
  await waitFor(() => expect(result.current.data).toBe("study 42"));
  expect(result.current.stale).toBe(false);
  rerender({ load: second });
  expect(result.current.data).toBeUndefined();
  expect(result.current.loading).toBe(true);
});

it("keeps the last answer, marked as not current, during a reload and after it fails", async () => {
  const answers = [() => Promise.resolve("study 42"), () => Promise.reject(new Error("offline")), () => Promise.resolve("study 42, new")];
  const load = () => (answers.shift() ?? (() => Promise.resolve("")))();
  const { result } = renderHook(() => useStabilityRead(load));
  await waitFor(() => expect(result.current.data).toBe("study 42"));
  act(() => result.current.retry());
  expect(result.current).toMatchObject({ data: "study 42", stale: true, loading: true, error: undefined });
  await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
  expect(result.current).toMatchObject({ data: "study 42", stale: true });
  act(() => result.current.retry());
  await waitFor(() => expect(result.current).toMatchObject({ data: "study 42, new", stale: false }));
});
