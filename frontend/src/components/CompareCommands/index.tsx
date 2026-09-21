import { Col, Row } from "antd";
import type { ChangeObject } from "diff";
import {
  type CompareData,
  compareCommandGutter,
  diffObjectStyle,
  type SideBySideData,
} from "../CommandLine/utils";

export const CompareCommands: React.FC<{
  input: CompareData;
  hideEqual: boolean;
  splitView: boolean;
}> = ({ input, hideEqual, splitView }) => {
  if (splitView) {
    if (hideEqual) {
      return <SplitHideEqual inlineDiff={input.inlineDiff} />;
    } else {
      return <SplitShowEqual sideBySideDiff={input.sideBySideDiff} />;
    }
  }
  return <NonSplitView inlineDiff={input.inlineDiff} hideEqual={hideEqual} />;
};

const NonSplitView: React.FC<{
  inlineDiff: ChangeObject<string[]>[];
  hideEqual: boolean;
}> = ({ inlineDiff, hideEqual }) =>
  inlineDiff.map((block, index) => {
    if (!block.added && !block.removed && hideEqual) {
      return null;
    }
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: Since there may be duplicate parts, we need to use index
      <div key={`${block.value[0]}-${index}`} style={diffObjectStyle(block)}>
        {block.value.map((line) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Since there may be duplicate parts, we need to use index
          <div key={`${line}-${index}`}>{line}</div>
        ))}
      </div>
    );
  });

const SplitHideEqual: React.FC<{ inlineDiff: ChangeObject<string[]>[] }> = ({
  inlineDiff,
}) => (
  // Only 1 row
  <Row gutter={compareCommandGutter}>
    <Col span={12}>
      {inlineDiff
        .filter((block) => block.removed)
        .map((block, index) => (
          <div
            style={diffObjectStyle(block)}
            // biome-ignore lint/suspicious/noArrayIndexKey: Since there may be duplicate parts, we need to use index
            key={`${block.value[0]}-${index}`}
          >
            {block.value.map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Since there may be duplicate parts, we need to use index
              <div key={`${line}-${index}`}>{line}</div>
            ))}
          </div>
        ))}
    </Col>
    <Col span={12}>
      {inlineDiff
        .filter((block) => block.added)
        .map((block, index) => (
          <div
            style={diffObjectStyle(block)}
            // biome-ignore lint/suspicious/noArrayIndexKey: Since there may be duplicate parts, we need to use index
            key={`${block.value[0]}-${index}`}
          >
            {block.value.map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Since there may be duplicate parts, we need to use index
              <div key={`${line}-${index}`}>{line}</div>
            ))}
          </div>
        ))}
    </Col>
  </Row>
);
const SplitShowEqual: React.FC<{ sideBySideDiff: SideBySideData[] }> = ({
  sideBySideDiff,
}) =>
  sideBySideDiff.map((block, index) => (
    <Row
      gutter={compareCommandGutter}
      // biome-ignore lint/suspicious/noArrayIndexKey: Since there may be duplicate parts, we need to use index
      key={`${block.right?.value[0] || block.left?.value[0]}-${index}`}
    >
      <Col span={12}>
        {block.left && (
          <div style={diffObjectStyle(block.left)}>
            {block.left.value.map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Since there may be duplicate parts, we need to use index
              <div key={`${line}-${index}`}>{line}</div>
            ))}
          </div>
        )}
      </Col>
      {block.right && (
        <Col span={12}>
          <div style={diffObjectStyle(block.right)}>
            {block.right.value.map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Since there may be duplicate parts, we need to use index
              <div key={`${line}-${index}`}>{line}</div>
            ))}
          </div>
        </Col>
      )}
    </Row>
  ));
