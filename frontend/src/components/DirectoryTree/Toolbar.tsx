import {
  DiffFilled,
  DiffOutlined,
  DoubleRightOutlined,
  DownOutlined,
  RightOutlined,
} from "@ant-design/icons";
import { Button, Space, Tooltip } from "antd";
import type { DirectoryTreeHandlers, DirectoryTreeModel } from "./model";

interface Params {
  model: DirectoryTreeModel;
  handlers: DirectoryTreeHandlers;
  top: boolean;
}

/**
 * The toolbar sits directly above or below the panes, so the corners facing
 * the panes are squared off to make the two read as a single control.
 */
const joinStyle = (top: boolean): React.CSSProperties =>
  top
    ? { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }
    : { borderTopLeftRadius: 0, borderTopRightRadius: 0 };

export const DirectoryTreeToolbar: React.FC<Params> = ({
  model,
  handlers,
  top,
}) => {
  const busy = !!model.busy;
  const compare = !!model.compare;

  return (
    <Space.Compact>
      <Tooltip title="Expand 1 level">
        <Button
          onClick={() => handlers.onExpand(1, false)}
          style={joinStyle(top)}
          disabled={busy}
        >
          <DownOutlined />
        </Button>
      </Tooltip>
      <Tooltip title="Collapse 1 level">
        <Button onClick={() => handlers.onCollapse(1)}>
          <RightOutlined />
        </Button>
      </Tooltip>
      <Tooltip title="Expand 5 levels">
        <Button onClick={() => handlers.onExpand(5, false)} disabled={busy}>
          <DoubleRightOutlined rotate={90} />
        </Button>
      </Tooltip>
      <Tooltip title="Collapse all">
        <Button onClick={handlers.onCollapseAll} style={joinStyle(top)}>
          <DoubleRightOutlined />
        </Button>
      </Tooltip>
      {compare && (
        <>
          <Tooltip title="Expand 1 yellow directory level">
            <Button onClick={() => handlers.onExpand(1, true)} disabled={busy}>
              <DiffOutlined />
            </Button>
          </Tooltip>
          <Tooltip title="Expand 5 yellow directory levels">
            <Button
              onClick={() => handlers.onExpand(5, true)}
              style={joinStyle(top)}
              disabled={busy}
            >
              <DiffFilled />
            </Button>
          </Tooltip>
        </>
      )}
    </Space.Compact>
  );
};
