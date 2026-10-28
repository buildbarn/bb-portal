import { describe, expect, test } from "vitest";
import type {
  DirectoryContents,
  DirectoryNode,
  DirectoryPane,
  FileNode,
  SymlinkNode,
} from "./model";
import { flattenPane } from "./model";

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

const file = (id: string): FileNode => ({
  kind: "file",
  id,
  name: id,
  compareState: "equal",
  permissions: { base: "-r--r--r--", state: "equal" },
});

const symlink = (id: string): SymlinkNode => ({
  kind: "symlink",
  id,
  name: id,
  compareState: "equal",
  permissions: { base: "lrwxrwxrwx", state: "equal" },
  target: { base: "/target", state: "equal" },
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

describe("flattenPane", () => {
  test("renders a loading root as a single status row", () => {
    const rows = flattenPane(
      pane(directory("root", { contents: { status: "loading" } })),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "status",
      status: "loading",
      depth: 0,
      parentId: "root",
    });
  });

  test("carries the error message through to the status row", () => {
    const rows = flattenPane(
      pane(
        directory("root", {
          contents: { status: "error", error: "boom" },
        }),
      ),
    );
    expect(rows[0]).toMatchObject({
      kind: "status",
      status: "error",
      error: "boom",
      parentId: "root",
    });
  });

  test("does not descend into collapsed directories", () => {
    const rows = flattenPane(
      pane(
        directory("root", {
          contents: {
            status: "loaded",
            data: contents({ directories: [directory("child")] }),
          },
        }),
      ),
    );
    expect(rows.map((row) => row.kind)).toEqual(["node"]);
    expect(rows[0]).toMatchObject({ depth: 0, node: { id: "child" } });
  });

  test("descends into expanded directories before files and symlinks", () => {
    const child = directory("child", {
      expanded: true,
      contents: {
        status: "loaded",
        data: contents({ files: [file("child-file")] }),
      },
    });
    const rows = flattenPane(
      pane(
        directory("root", {
          contents: {
            status: "loaded",
            data: contents({
              directories: [child],
              files: [file("root-file")],
              symlinks: [symlink("root-link")],
            }),
          },
        }),
      ),
    );
    expect(
      rows.map((row) => (row.kind === "node" ? row.node.id : row.kind)),
    ).toEqual(["child", "child-file", "root-file", "root-link"]);
    expect(rows.map((row) => (row.kind === "node" ? row.depth : -1))).toEqual([
      0, 1, 0, 0,
    ]);
  });

  test("renders a status row for an expanded but unloaded directory", () => {
    const rows = flattenPane(
      pane(
        directory("root", {
          contents: {
            status: "loaded",
            data: contents({
              directories: [directory("child", { expanded: true })],
            }),
          },
        }),
      ),
    );
    expect(rows[1]).toMatchObject({
      kind: "status",
      parentId: "child",
      depth: 1,
      status: "unloaded",
    });
  });

  test("renders an empty marker for loaded directories without children", () => {
    const rows = flattenPane(
      pane(
        directory("root", {
          contents: { status: "loaded", data: contents() },
        }),
      ),
    );
    expect(rows[0]).toMatchObject({ kind: "empty", depth: 0 });
  });
});
