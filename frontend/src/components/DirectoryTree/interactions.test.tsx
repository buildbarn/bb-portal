import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { DirectoryTree } from ".";
import type {
  DirectoryContents,
  DirectoryNode,
  DirectoryPane,
  DirectoryTreeHandlers,
} from "./model";

const handlers = (): DirectoryTreeHandlers => ({
  onToggleDirectory: vi.fn(),
  onRetryDirectory: vi.fn(),
  onExpand: vi.fn(),
  onCollapse: vi.fn(),
  onCollapseAll: vi.fn(),
});

const directory = (
  id: string,
  overrides: Partial<DirectoryNode> = {},
): DirectoryNode => ({
  kind: "directory",
  id,
  name: id,
  compareState: "equal",
  permissions: { base: "drwxr-xr-x", state: "equal" },
  expanded: false,
  contents: { status: "unloaded" },
  ...overrides,
});

const contents = (
  overrides: Partial<DirectoryContents> = {},
): DirectoryContents => ({
  directories: [],
  files: [],
  symlinks: [],
  ...overrides,
});

const pane = (root: DirectoryNode): DirectoryPane => ({
  id: "pane",
  role: "base",
  label: "base",
  root,
});

const roots: Array<ReturnType<typeof createRoot>> = [];

const render = (root: DirectoryNode, h: DirectoryTreeHandlers) => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const reactRoot = createRoot(container);
  roots.push(reactRoot);
  act(() => {
    reactRoot.render(
      <DirectoryTree model={{ panes: [pane(root)] }} handlers={h} />,
    );
  });
  return container;
};

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => root.unmount());
  }
  document.body.innerHTML = "";
});

const row = (container: HTMLElement, id: string) =>
  container.querySelector<HTMLElement>(`[data-node-id="${id}"]`);

describe("DirectoryTree interactions", () => {
  test("clicking a directory toggles it", () => {
    const h = handlers();
    const container = render(
      directory("root", {
        contents: {
          status: "loaded",
          data: contents({
            directories: [directory("child", { name: "child" })],
          }),
        },
      }),
      h,
    );

    act(() => {
      row(container, "child")?.click();
    });

    expect(h.onToggleDirectory).toHaveBeenCalledWith("child", true);
  });

  test("clicking a file does not toggle", () => {
    const h = handlers();
    const container = render(
      directory("root", {
        contents: {
          status: "loaded",
          data: contents({
            files: [
              {
                kind: "file",
                id: "f",
                name: "f",
                compareState: "equal",
                permissions: { base: "-r--r--r--", state: "equal" },
              },
            ],
          }),
        },
      }),
      h,
    );

    act(() => {
      row(container, "f")?.click();
    });

    expect(h.onToggleDirectory).not.toHaveBeenCalled();
  });

  test("clicking retry asks for the failed directory to be reloaded", () => {
    const h = handlers();
    const container = render(
      directory("root", {
        contents: {
          status: "loaded",
          data: contents({
            directories: [
              directory("child", {
                name: "child",
                expanded: true,
                contents: { status: "error", error: "nope" },
              }),
            ],
          }),
        },
      }),
      h,
    );

    const retry = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Retry",
    );
    expect(retry).toBeDefined();
    act(() => {
      retry?.click();
    });

    expect(h.onRetryDirectory).toHaveBeenCalledWith("child");
  });

  test("ArrowRight expands a collapsed directory", () => {
    const h = handlers();
    const container = render(
      directory("root", {
        contents: {
          status: "loaded",
          data: contents({
            directories: [directory("child", { name: "child" })],
          }),
        },
      }),
      h,
    );

    const child = row(container, "child");
    expect(child).not.toBeNull();
    act(() => {
      child?.focus();
      child?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
    });

    expect(h.onToggleDirectory).toHaveBeenCalledWith("child", true);
  });

  test("ArrowDown moves focus to the next visible row", () => {
    const container = render(
      directory("root", {
        contents: {
          status: "loaded",
          data: contents({
            directories: [directory("a", { name: "a" })],
            files: [
              {
                kind: "file",
                id: "b",
                name: "b",
                compareState: "equal",
                permissions: { base: "-r--r--r--", state: "equal" },
              },
            ],
          }),
        },
      }),
      handlers(),
    );

    const first = row(container, "a");
    act(() => {
      first?.focus();
      first?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
    });

    expect(document.activeElement).toBe(row(container, "b"));
  });
});
