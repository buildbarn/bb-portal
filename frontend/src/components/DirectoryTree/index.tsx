import { Flex, Space, Spin } from "antd";
import type React from "react";
import { useCallback, useMemo, useState } from "react";
import styles from "./index.module.css";
import type {
  DirectoryPane,
  DirectoryTreeHandlers,
  DirectoryTreeModel,
  TreeRow,
} from "./model";
import { flattenPane } from "./model";
import { NodeRow, StatusRow } from "./rows";
import { DirectoryTreeToolbar } from "./Toolbar";

interface Params {
  model: DirectoryTreeModel;
  handlers: DirectoryTreeHandlers;
}

interface PaneProps {
  pane: DirectoryPane;
  rows: TreeRow[];
  mergedMode: boolean;
  focusedKey: string | null;
  onFocus: (key: string) => void;
  onToggleDirectory: (nodeId: string, expanded: boolean) => void;
  onRetryDirectory: (nodeId: string) => void;
}

const focusKey = (paneId: string, nodeId: string): string =>
  `${paneId}\u0000${nodeId}`;

const PaneRootStatus: React.FC<{
  pane: DirectoryPane;
  onRetry: () => void;
}> = ({ pane, onRetry }) => {
  const contents = pane.root.contents;
  return (
    <div role="tree" aria-label={pane.label} className={styles.pane}>
      <div className={styles.rootStatus}>
        {contents.status === "error" ? (
          <StatusRow
            depth={0}
            status="error"
            error={contents.error}
            onRetry={onRetry}
          />
        ) : (
          <>
            <Spin />
            <span>Loading directory…</span>
          </>
        )}
      </div>
    </div>
  );
};

const Pane: React.FC<PaneProps> = ({
  pane,
  rows,
  mergedMode,
  focusedKey,
  onFocus,
  onToggleDirectory,
  onRetryDirectory,
}) => {
  const nodeRows = useMemo(
    () =>
      rows.flatMap((row, index) =>
        row.kind === "node" ? [{ row, index }] : [],
      ),
    [rows],
  );

  const focusRow = useCallback(
    (root: HTMLElement, index: number) => {
      const row = rows[index];
      if (row?.kind !== "node") {
        return;
      }
      const element = Array.from(
        root.querySelectorAll<HTMLElement>("[data-node-id]"),
      ).find((candidate) => candidate.dataset.nodeId === row.node.id);
      element?.focus();
    },
    [rows],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const root = event.currentTarget;
      const target = event.target as HTMLElement;
      const treeitem = target.closest(
        '[role="treeitem"]',
      ) as HTMLElement | null;
      if (!treeitem) {
        return;
      }
      const nodeId = treeitem.dataset.nodeId;
      const currentIndex = nodeRows.findIndex(
        ({ row }) => row.kind === "node" && row.node.id === nodeId,
      );
      if (currentIndex === -1) {
        return;
      }
      const { row } = nodeRows[currentIndex];
      if (row.kind !== "node") {
        return;
      }
      const node = row.node;

      switch (event.key) {
        case "ArrowDown":
          event.preventDefault();
          focusRow(root, nodeRows[currentIndex + 1]?.index ?? -1);
          break;
        case "ArrowUp":
          event.preventDefault();
          focusRow(root, nodeRows[currentIndex - 1]?.index ?? -1);
          break;
        case "ArrowRight":
          event.preventDefault();
          if (node.kind === "directory") {
            if (!node.expanded) {
              onToggleDirectory(node.id, true);
            } else {
              focusRow(root, nodeRows[currentIndex + 1]?.index ?? -1);
            }
          }
          break;
        case "ArrowLeft":
          event.preventDefault();
          if (node.kind === "directory" && node.expanded) {
            onToggleDirectory(node.id, false);
          } else {
            const parentIndex = nodeRows.findLastIndex(
              ({ row: candidate }, index) =>
                index < currentIndex &&
                candidate.kind === "node" &&
                candidate.depth < row.depth,
            );
            focusRow(root, nodeRows[parentIndex]?.index ?? -1);
          }
          break;
        case " ":
          event.preventDefault();
          if (node.kind === "directory") {
            onToggleDirectory(node.id, !node.expanded);
          }
          break;
      }
    },
    [focusRow, nodeRows, onToggleDirectory],
  );

  return (
    <div
      role="tree"
      aria-label={pane.label}
      onKeyDown={handleKeyDown}
      className={styles.pane}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: role="group" is required for ARIA tree structure. */}
      <div role="group">
        {rows.map((row) => {
          switch (row.kind) {
            case "node":
              return (
                <NodeRow
                  key={row.node.id}
                  node={row.node}
                  depth={row.depth}
                  mergedMode={mergedMode}
                  focused={focusedKey === focusKey(pane.id, row.node.id)}
                  onFocus={() => onFocus(focusKey(pane.id, row.node.id))}
                  onToggleDirectory={onToggleDirectory}
                />
              );
            case "empty":
              return (
                <div
                  key={`empty-${row.paneId}-${row.depth}`}
                  className={styles.emptyRow}
                  style={{ marginLeft: row.depth * 10 }}
                >
                  Empty directory
                </div>
              );
            case "status":
              return (
                <StatusRow
                  key={`status-${row.parentId}`}
                  depth={row.depth}
                  status={row.status}
                  error={row.error}
                  onRetry={
                    row.status === "error"
                      ? () => onRetryDirectory(row.parentId)
                      : undefined
                  }
                />
              );
          }
          return null;
        })}
      </div>
    </div>
  );
};

export const DirectoryTree: React.FC<Params> = ({ model, handlers }) => {
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  const rowsByPane = useMemo(
    () => model.panes.map((pane) => ({ pane, rows: flattenPane(pane) })),
    [model.panes],
  );

  const firstNodeKey = useMemo(() => {
    for (const { pane, rows } of rowsByPane) {
      const firstNode = rows.find((row) => row.kind === "node");
      if (firstNode?.kind === "node") {
        return focusKey(pane.id, firstNode.node.id);
      }
    }
    return undefined;
  }, [rowsByPane]);

  const effectiveFocusedKey = focusedKey ?? firstNodeKey ?? null;

  return (
    <>
      <DirectoryTreeToolbar model={model} handlers={handlers} top={true} />
      <Flex className={styles.panes}>
        {rowsByPane.map(({ pane, rows }) => (
          <Space
            key={pane.id}
            orientation="vertical"
            size="large"
            className={styles.paneContainer}
          >
            {pane.root.contents.status === "loaded" ? (
              <Pane
                pane={pane}
                rows={rows}
                mergedMode={!!model.mergedMode}
                focusedKey={effectiveFocusedKey}
                onFocus={setFocusedKey}
                onToggleDirectory={handlers.onToggleDirectory}
                onRetryDirectory={handlers.onRetryDirectory}
              />
            ) : (
              <PaneRootStatus
                pane={pane}
                onRetry={() => handlers.onRetryDirectory(pane.root.id)}
              />
            )}
          </Space>
        ))}
      </Flex>
      <DirectoryTreeToolbar model={model} handlers={handlers} top={false} />
    </>
  );
};
