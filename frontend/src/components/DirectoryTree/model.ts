import type { LinkOptions } from "@tanstack/react-router";
import type { CompareState } from "@/types/CompareState";

/**
 * The load state of a single directory's contents. Every directory in the
 * tree carries its own state, so a subtree can be loading or failed while the
 * rest of the tree is already interactive.
 */
export type Loadable<T> =
  | { status: "unloaded" }
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "loaded"; data: T };

/** A value that exists on one or both sides of a comparison. */
export interface ValuePair<T> {
  base?: T;
  compare?: T;
  state: CompareState;
}

export interface SizeValue {
  /** Size in bytes. */
  bytes: number;
  /** When true the value is a lower bound and is rendered with a ">" prefix. */
  approximate?: boolean;
}

export interface DirectoryContents {
  directories: DirectoryNode[];
  files: FileNode[];
  symlinks: SymlinkNode[];
}

interface NodeBase {
  /** Stable identifier, unique within a pane. */
  id: string;
  name: string;
  compareState: CompareState;
  permissions: ValuePair<string>;
  /** Whether this path is included in the prefetch bloom filter. */
  prefetch?: boolean;
}

export interface DirectoryNode extends NodeBase {
  kind: "directory";
  expanded: boolean;
  contents: Loadable<DirectoryContents>;
  size?: ValuePair<SizeValue>;
  /** Navigation target used when the directory is opened with a modifier key. */
  link?: LinkOptions | string;
}

export interface FileNode extends NodeBase {
  kind: "file";
  size?: ValuePair<SizeValue>;
  link?: LinkOptions | string;
}

export interface SymlinkNode extends NodeBase {
  kind: "symlink";
  target: ValuePair<string>;
}

export type TreeNode = DirectoryNode | FileNode | SymlinkNode;

export interface DirectoryPane {
  id: string;
  /** Which side of a comparison this pane represents. */
  role: "base" | "compare";
  /** Accessible name for the pane, e.g. the root digest. */
  label: string;
  root: DirectoryNode;
}

/**
 * The complete model rendered by DirectoryTree. The loader owns this object;
 * the view never fetches or mutates it.
 */
export interface DirectoryTreeModel {
  panes: DirectoryPane[];
  /** A bulk operation (expand/collapse) is in progress. */
  busy?: boolean;
  compare?: boolean;
  mergedMode?: boolean;
}

export interface DirectoryTreeHandlers {
  onToggleDirectory: (nodeId: string, expanded: boolean) => void;
  onRetryDirectory: (nodeId: string) => void;
  onExpand: (levels: number, relevantOnly: boolean) => void;
  onCollapse: (levels: number) => void;
  onCollapseAll: () => void;
}

/**
 * A single rendered line of a pane. The tree is flattened into rows so the
 * view can render it with a plain map and keyboard handling can operate on a
 * flat, ordered list.
 */
export type TreeRow =
  | {
      kind: "node";
      paneId: string;
      node: TreeNode;
      depth: number;
    }
  | {
      kind: "status";
      paneId: string;
      parentId: string;
      depth: number;
      status: "unloaded" | "loading" | "error";
      error?: string;
    }
  | {
      kind: "empty";
      paneId: string;
      depth: number;
    };

const flattenContents = (
  paneId: string,
  contents: Loadable<DirectoryContents>,
  depth: number,
  parentId: string,
  rows: TreeRow[],
): void => {
  if (contents.status !== "loaded") {
    rows.push({
      kind: "status",
      paneId,
      parentId,
      depth,
      status: contents.status,
      error: contents.status === "error" ? contents.error : undefined,
    });
    return;
  }

  const { directories, files, symlinks } = contents.data;
  if (directories.length === 0 && files.length === 0 && symlinks.length === 0) {
    rows.push({ kind: "empty", paneId, depth });
    return;
  }

  for (const child of directories) {
    rows.push({ kind: "node", paneId, node: child, depth });
    if (child.expanded) {
      flattenContents(paneId, child.contents, depth + 1, child.id, rows);
    }
  }
  for (const file of files) {
    rows.push({ kind: "node", paneId, node: file, depth });
  }
  for (const symlink of symlinks) {
    rows.push({ kind: "node", paneId, node: symlink, depth });
  }
};

/**
 * Flattens a pane's visible tree into ordered rows. The pane's root directory
 * is not itself rendered; its contents form the top level of the tree.
 */
export const flattenPane = (pane: DirectoryPane): TreeRow[] => {
  const rows: TreeRow[] = [];
  flattenContents(pane.id, pane.root.contents, 0, pane.root.id, rows);
  return rows;
};
