import { StrictMode } from "react";
import type { KeyboardEvent } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFilterSearch } from "./useFilterSearch";

afterEach(() => {
  vi.useRealTimers();
});

describe("useFilterSearch", () => {
  it("cancels pending timer and sends nothing when text returns to the prop value", () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    const { result } = renderHook(
      ({ search }) => useFilterSearch({ search, onSearch }),
      { initialProps: { search: "" }, wrapper: StrictMode }
    );

    act(() => result.current.onChange("a"));
    act(() => result.current.onChange(""));
    act(() => vi.advanceTimersByTime(300));
    expect(onSearch).not.toHaveBeenCalled();
  });

  it("sends empty string when user types 'a', presses Enter, then presses Backspace before parent answers", () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    const { result } = renderHook(
      ({ search }) => useFilterSearch({ search, onSearch }),
      { initialProps: { search: "" }, wrapper: StrictMode }
    );

    act(() => result.current.onChange("a"));
    act(() => {
      result.current.onKeyDown({
        key: "Enter",
        preventDefault: vi.fn(),
        nativeEvent: { isComposing: false }
      } as unknown as KeyboardEvent<HTMLInputElement>);
    });
    expect(onSearch).toHaveBeenCalledExactlyOnceWith("a");

    // Backspace before parent updates search prop away from ""
    act(() => result.current.onChange(""));
    act(() => vi.advanceTimersByTime(300));
    expect(onSearch).toHaveBeenNthCalledWith(2, "");
  });

  it("does not send when pressing Enter unchanged or pressing Enter twice", () => {
    const onSearch = vi.fn();
    const { result } = renderHook(
      ({ search }) => useFilterSearch({ search, onSearch }),
      { initialProps: { search: "foo" }, wrapper: StrictMode }
    );

    const enter = {
      key: "Enter",
      preventDefault: vi.fn(),
      nativeEvent: { isComposing: false }
    } as unknown as KeyboardEvent<HTMLInputElement>;

    act(() => result.current.onKeyDown(enter));
    expect(onSearch).not.toHaveBeenCalled();

    act(() => result.current.onChange("bar"));
    act(() => result.current.onKeyDown(enter));
    act(() => result.current.onKeyDown(enter));
    expect(onSearch).toHaveBeenCalledExactlyOnceWith("bar");
  });

  it("ignores Enter while IME composing", () => {
    const onSearch = vi.fn();
    const { result } = renderHook(
      ({ search }) => useFilterSearch({ search, onSearch }),
      { initialProps: { search: "" }, wrapper: StrictMode }
    );

    act(() => result.current.onChange("ab"));
    act(() => {
      result.current.onKeyDown({
        key: "Enter",
        preventDefault: vi.fn(),
        nativeEvent: { isComposing: true }
      } as unknown as KeyboardEvent<HTMLInputElement>);
    });
    expect(onSearch).not.toHaveBeenCalled();
  });

  it("lets an external change win even during the 250 ms debounce window", () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    const { result, rerender } = renderHook(
      ({ search }) => useFilterSearch({ search, onSearch }),
      { initialProps: { search: "initial" }, wrapper: StrictMode }
    );

    act(() => result.current.onChange("typing"));
    // External reset / saved view / Back changes search to a value we never sent
    rerender({ search: "saved-view" });
    expect(result.current.text).toBe("saved-view");

    act(() => vi.advanceTimersByTime(300));
    expect(onSearch).not.toHaveBeenCalled();
  });

  it("ignores a late echo of an earlier value we sent", () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    const { result, rerender } = renderHook(
      ({ search }) => useFilterSearch({ search, onSearch }),
      { initialProps: { search: "" }, wrapper: StrictMode }
    );

    act(() => result.current.onChange("a"));
    act(() => vi.advanceTimersByTime(250));
    expect(onSearch).toHaveBeenCalledExactlyOnceWith("a");

    act(() => result.current.onChange("abc"));
    rerender({ search: "a" });
    expect(result.current.text).toBe("abc");
  });

  it("preserves trailing space when parent trims while focused, with no loop or second request", () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    const { result, rerender } = renderHook(
      ({ search }) => useFilterSearch({ search, onSearch }),
      { initialProps: { search: "" }, wrapper: StrictMode }
    );

    act(() => result.current.onFocus());
    act(() => result.current.onChange("HPLC "));
    act(() => vi.advanceTimersByTime(250));
    expect(onSearch).toHaveBeenCalledExactlyOnceWith("HPLC ");

    rerender({ search: "HPLC" });
    expect(result.current.text).toBe("HPLC ");

    // Pressing Enter again or waiting causes no second request
    act(() => {
      result.current.onKeyDown({
        key: "Enter",
        preventDefault: vi.fn(),
        nativeEvent: { isComposing: false }
      } as unknown as KeyboardEvent<HTMLInputElement>);
    });
    act(() => vi.advanceTimersByTime(300));
    expect(onSearch).toHaveBeenCalledTimes(1);
  });
});
