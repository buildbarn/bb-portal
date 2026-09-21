import type { Gutter } from "antd/es/grid/row";
import { type ChangeObject, diffArrays } from "diff";

export type SideBySideData = {
  right?: ChangeObject<string[]>;
  left?: ChangeObject<string[]>;
};

export type CompareData = {
  inlineDiff: ChangeObject<string[]>[];
  sideBySideDiff: SideBySideData[];
};

export const parseData = (
  baseArr: string[] = [],
  compareArr: string[] = [],
  sorted: boolean,
): CompareData => {
  const inlineDiff = sorted
    ? diffArrays(baseArr.toSorted(), compareArr.toSorted())
    : diffArrays(baseArr, compareArr);

  const sideBySideDiff: SideBySideData[] = [];
  for (let i = 0; i < inlineDiff.length; i++) {
    const current = inlineDiff[i];
    const next = inlineDiff[i + 1];

    // Removed always comes first, so we don't need to check the other way
    // around.
    if (current.removed && next?.added) {
      sideBySideDiff.push({ right: next, left: current });
      i++;
    } else if (current.removed) {
      sideBySideDiff.push({ right: undefined, left: current });
    } else if (current.added) {
      sideBySideDiff.push({ right: current, left: undefined });
    } else {
      sideBySideDiff.push({ right: current, left: current });
    }
  }

  return { inlineDiff, sideBySideDiff };
};

export const diffObjectStyle = <T,>(
  object: ChangeObject<T>,
): React.CSSProperties => {
  if (object.added) {
    return {
      color: "var(--ant-green-6)",
    };
  }
  if (object.removed) {
    return {
      color: "var(--ant-red-6)",
    };
  }
  return {};
};

export const compareCommandGutter: Gutter = "64px";
