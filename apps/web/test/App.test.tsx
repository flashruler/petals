import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/ui/App";

beforeEach(() => {
  window.history.replaceState({}, "", "/");
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ runs: [] }),
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  window.history.replaceState({}, "", "/");
});

describe("App", () => {
  it("lets the user select and clear a theme preference", () => {
    render(<App />);

    const theme = screen.getByRole("combobox", { name: "Theme" });
    expect(
      Array.from((theme as HTMLSelectElement).options, (option) => [
        option.textContent,
        option.value,
      ]),
    ).toEqual([
      ["System", "system"],
      ["Light", "light"],
      ["Dark", "dark"],
    ]);

    fireEvent.change(theme, { target: { value: "dark" } });
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(window.localStorage.getItem("petals-theme")).toBe("dark");

    fireEvent.change(theme, { target: { value: "system" } });
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(window.localStorage.getItem("petals-theme")).toBeNull();
  });
});
