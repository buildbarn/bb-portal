import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { DirectoryTree } from ".";
import type {
  DirectoryContents,
  DirectoryNode,
  DirectoryPane,
  DirectoryTreeHandlers,
} from "./model";

const noopHandlers: DirectoryTreeHandlers = {
  onToggleDirectory: vi.fn(),
  onRetryDirectory: vi.fn(),
  onExpand: vi.fn(),
  onCollapse: vi.fn(),
  onCollapseAll: vi.fn(),
};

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

const render = (root: DirectoryNode, mergedMode = false) =>
  renderToStaticMarkup(
    <DirectoryTree
      model={{ panes: [pane(root)], mergedMode }}
      handlers={noopHandlers}
    />,
  );

describe("DirectoryTree", () => {
  test("renders a spinner while the root is loading", () => {
    const html = render(directory("root", { contents: { status: "loading" } }));
    expect(html).toContain("Loading");
    expect(html).not.toContain("Empty directory");
  });

  test("renders the error message and a retry action", () => {
    const html = render(
      directory("root", {
        contents: { status: "error", error: "failed to fetch" },
      }),
    );
    expect(html).toContain("failed to fetch");
    expect(html).toContain("Retry");
  });

  test("renders an empty marker for an empty directory", () => {
    const html = render(
      directory("root", {
        contents: { status: "loaded", data: contents() },
      }),
    );
    expect(html).toContain("Empty directory");
  });

  test("renders directory entries", () => {
    const html = render(
      directory("root", {
        contents: {
          status: "loaded",
          data: contents({
            directories: [directory("child", { name: "child" })],
          }),
        },
      }),
    );
    expect(html).toContain("child");
    expect(html).toContain('role="treeitem"');
  });

  test("shows both sizes in merged mode when they differ", () => {
    const html = render(
      directory("root", {
        contents: {
          status: "loaded",
          data: contents({
            directories: [
              directory("child", {
                name: "child",
                size: {
                  base: { bytes: 1024 },
                  compare: { bytes: 2048 },
                  state: "different",
                },
              }),
            ],
          }),
        },
      }),
      true,
    );
    expect(html).toContain("1 kiB");
    expect(html).toContain("2 kiB");
  });
});
