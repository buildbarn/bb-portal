import type { GlobalToken } from "antd";
import type { CompareState } from "@/types/CompareState";

export type CompareStyleState =
  | CompareState
  | "sub_different"
  | "diff_with_borders"
  | "link";

export const styleMap = (
  state: CompareStyleState,
  token: GlobalToken,
): React.CSSProperties => {
  switch (state) {
    case "equal":
      return {
        backgroundColor: token.colorBgLayout,
      };
    case "different":
      return {
        backgroundColor: token.yellow3,
      };
    case "unique":
      return {
        backgroundColor: token.green3,
      };
    case "missing":
      return {
        backgroundColor: token.red3,
      };
    case "sub_different":
      return {
        padding: "4px",
        borderRadius: "8px",
        backgroundColor: token.yellow5,
      };
    case "diff_with_borders":
      return {
        backgroundColor: token.yellow5,
        border: `1px solid ${token.colorWarningBorder}`,
        borderRadius: "5px",
      };
    case "link":
      return {
        color: token.colorLink,
        textDecoration: "underline",
        cursor: "pointer",
      };
    default:
      return {
        backgroundColor: token.colorBgContainer,
      };
  }
};
