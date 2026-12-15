import {
  FileOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  LinkOutlined,
  StopOutlined,
} from "@ant-design/icons";
import { Button, Spin, theme } from "antd";
import type React from "react";
import { LinkButton } from "@/components/LinkButton";
import { styleMap } from "@/utils/compareStyles";
import { readableFileSize } from "@/utils/filesize";
import styles from "./index.module.css";
import type { SizeValue, TreeNode, ValuePair } from "./model";

const { useToken } = theme;
const INDENT = 10;

interface RowProps {
  node: TreeNode;
  depth: number;
  mergedMode: boolean;
  focused: boolean;
  onFocus: () => void;
  onToggleDirectory: (nodeId: string, expanded: boolean) => void;
}

/**
 * Renders a value that may exist on the base side, the compare side, or both.
 * In merged mode, differing values are shown side by side, highlighted as
 * unique (base) and missing (compare), matching the tree's colour semantics.
 */
const PairDisplay = <T,>({
  value,
  mergedMode,
  render,
}: {
  value: ValuePair<T>;
  mergedMode: boolean;
  render: (value: T) => React.ReactNode;
}) => {
  const { token } = useToken();
  const base = value.base;
  const compare = value.compare;
  const hasBase = base !== undefined;
  const showCompare =
    mergedMode &&
    compare !== undefined &&
    (value.state === "different" || value.state === "missing" || !hasBase);

  if (!hasBase && !showCompare) {
    return null;
  }

  return (
    <>
      {base !== undefined && (
        <span
          className={showCompare ? styles.valueBadge : undefined}
          style={showCompare ? styleMap("unique", token) : undefined}
        >
          {render(base)}
        </span>
      )}
      {base !== undefined && showCompare && " | "}
      {compare !== undefined && showCompare && (
        <span
          className={hasBase ? styles.valueBadge : undefined}
          style={styleMap("missing", token)}
        >
          {render(compare)}
        </span>
      )}
    </>
  );
};

const SizeDisplay: React.FC<{
  size: ValuePair<SizeValue>;
  mergedMode: boolean;
}> = ({ size, mergedMode }) => (
  <code>
    <PairDisplay
      value={size}
      mergedMode={mergedMode}
      render={(value) => (
        <>
          {value.approximate ? ">" : ""}
          {readableFileSize(value.bytes, 3)}
        </>
      )}
    />
  </code>
);

const NameDisplay: React.FC<{ node: TreeNode; mergedMode: boolean }> = ({
  node,
  mergedMode,
}) => {
  const name =
    node.prefetch === true ? (
      <span className={styles.prefetch}>{node.name}</span>
    ) : node.prefetch === false ? (
      <span className={styles.notPrefetched}>
        <s>{node.name}</s>
      </span>
    ) : (
      <span>{node.name}</span>
    );

  if (node.kind !== "symlink") {
    return name;
  }

  return (
    <>
      {name}
      {" -> "}
      <PairDisplay
        value={node.target}
        mergedMode={mergedMode}
        render={(target) => target}
      />
    </>
  );
};

const RowContent: React.FC<{ node: TreeNode; mergedMode: boolean }> = ({
  node,
  mergedMode,
}) => {
  const icon =
    node.kind === "directory" ? (
      node.expanded ? (
        <FolderOpenOutlined />
      ) : (
        <FolderOutlined />
      )
    ) : node.kind === "symlink" ? (
      <LinkOutlined />
    ) : (
      <FileOutlined />
    );

  return (
    <>
      <div className={styles.fileName} title={node.name}>
        {icon}
        &nbsp;&nbsp;&nbsp;
        <NameDisplay node={node} mergedMode={mergedMode} />
      </div>
      <div>
        {node.kind !== "symlink" && node.size && (
          <SizeDisplay size={node.size} mergedMode={mergedMode} />
        )}
        &nbsp;&nbsp;&nbsp;&nbsp;
        <code>
          <PairDisplay
            value={node.permissions}
            mergedMode={mergedMode}
            render={(permissions) => permissions}
          />
        </code>
      </div>
    </>
  );
};

const NodeRow: React.FC<RowProps> = ({
  node,
  depth,
  mergedMode,
  focused,
  onFocus,
  onToggleDirectory,
}) => {
  const { token } = useToken();
  const isDirectory = node.kind === "directory";

  const onClick = (event: React.MouseEvent) => {
    if (!isDirectory) {
      return;
    }
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    event.preventDefault();
    onToggleDirectory(node.id, !node.expanded);
  };

  const commonProps = {
    role: "treeitem" as const,
    tabIndex: focused ? 0 : -1,
    "aria-expanded": isDirectory ? node.expanded : undefined,
    "aria-level": depth + 1,
    "data-node-id": node.id,
    onClick,
    onFocus,
    className: styles.row,
    style: {
      ...styleMap(node.compareState, token),
      width: "100%",
      borderRadius: 0,
    },
  };

  const content = <RowContent node={node} mergedMode={mergedMode} />;
  const link = node.kind === "symlink" ? undefined : node.link;

  return (
    <div style={{ marginLeft: depth * INDENT }}>
      {typeof link === "string" ? (
        <Button
          type="text"
          href={link}
          target="_blank"
          download={false}
          {...commonProps}
        >
          {content}
        </Button>
      ) : link ? (
        <LinkButton buttonType="text" {...link} {...commonProps}>
          {content}
        </LinkButton>
      ) : (
        <Button type="text" {...commonProps}>
          {content}
        </Button>
      )}
    </div>
  );
};

const StatusRow: React.FC<{
  depth: number;
  status: "unloaded" | "loading" | "error";
  error?: string;
  onRetry?: () => void;
}> = ({ depth, status, error, onRetry }) => {
  const marginLeft = depth * INDENT;
  if (status === "error") {
    return (
      <div className={styles.statusRow} style={{ marginLeft }}>
        <StopOutlined />
        <span>{error ?? "Failed to load directory"}</span>
        {onRetry && (
          <Button size="small" onClick={onRetry}>
            Retry
          </Button>
        )}
      </div>
    );
  }
  if (status === "unloaded") {
    return (
      <div className={styles.statusRow} style={{ marginLeft }}>
        <span className={styles.muted}>Not loaded</span>
      </div>
    );
  }
  return (
    <div className={styles.statusRow} style={{ marginLeft }}>
      <Spin size="small" />
      <span>Loading…</span>
    </div>
  );
};

export { NodeRow, StatusRow };
