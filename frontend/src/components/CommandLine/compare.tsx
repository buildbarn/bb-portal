import {
  InfoCircleOutlined,
  SwapOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import { Card, Col, Grid, Row, Space, Switch, Tooltip } from "antd";
import { diffChars } from "diff";
import type React from "react";
import { useMemo, useState } from "react";
import { commandLineDataToString } from "@/utils/commandLineDataToString";
import { CompareCommands } from "../CompareCommands";
import { LinkButton } from "../LinkButton";
import type { CommandLineData } from ".";
import styles from "./compare.module.css";
import { compareCommandGutter, diffObjectStyle, parseData } from "./utils";

interface ParsedOptions {
  explicitOptions: string[];
  options: string[];
}

interface InvocationData {
  canonicalCommandLine?: CommandLineData;
  optionsParsed?: ParsedOptions;
  environmentVariables?: Record<string, string>;
  originalCommandLine?: CommandLineData;
  id: string;
}
interface Props {
  invocation: InvocationData;
  compareInvocation: InvocationData;
}

export const CompareCommandLineDisplay: React.FC<Props> = ({
  invocation,
  compareInvocation,
}) => {
  const [hideEqual, setHideEqual] = useState(false);
  const [splitView, setSplitView] = useState(false);
  const [sorted, setSorted] = useState(false);
  const screens = Grid.useBreakpoint();

  const commandComparison = useMemo(() => {
    const command = invocation.originalCommandLine
      ? commandLineDataToString(invocation.originalCommandLine)
      : "";
    const compareCommand = compareInvocation.originalCommandLine
      ? commandLineDataToString(compareInvocation.originalCommandLine)
      : "";
    return diffChars(command, compareCommand);
  }, [invocation, compareInvocation]);

  const parsedOptionsComparison = useMemo(
    () =>
      parseData(
        invocation.optionsParsed?.options,
        compareInvocation.optionsParsed?.options,
        sorted,
      ),
    [invocation, compareInvocation, sorted],
  );
  const filteredOptionsComparison = useMemo(
    () =>
      parseData(
        invocation.canonicalCommandLine?.options
          .filter((value) => value.option !== "config")
          .map((value) => `--${value.option}=${value.value}`),
        compareInvocation.canonicalCommandLine?.options
          .filter((value) => value.option !== "config")
          .map((value) => `--${value.option}=${value.value}`),
        sorted,
      ),
    [invocation, compareInvocation, sorted],
  );
  const startupOptionsComparison = useMemo(
    () =>
      parseData(
        invocation.canonicalCommandLine?.startupOptions.map(
          (value) => `--${value.option}=${value.value}`,
        ),
        compareInvocation.canonicalCommandLine?.startupOptions.map(
          (value) => `--${value.option}=${value.value}`,
        ),
        sorted,
      ),
    [invocation, compareInvocation, sorted],
  );
  const environmentVariablesComparison = useMemo(
    () =>
      parseData(
        invocation.environmentVariables
          ? Object.entries(invocation.environmentVariables).map(
              ([key, value]) => `${key}=${value}`,
            )
          : [],
        compareInvocation.environmentVariables
          ? Object.entries(compareInvocation.environmentVariables).map(
              ([key, value]) => `${key}=${value}`,
            )
          : [],
        sorted,
      ),
    [invocation, compareInvocation, sorted],
  );

  return (
    <Space
      orientation="vertical"
      size="middle"
      style={{ width: "100%", overflowWrap: "anywhere" }}
    >
      <Space
        orientation="horizontal"
        style={{ width: "100%", justifyContent: "flex-end" }}
      >
        <Space>
          <Switch
            checkedChildren="On"
            unCheckedChildren="Off"
            checked={hideEqual}
            onChange={() => setHideEqual(!hideEqual)}
          />
          Hide equal options
        </Space>
        <Space>
          <Switch
            checkedChildren="On"
            unCheckedChildren="Off"
            checked={splitView}
            onChange={() => setSplitView(!splitView)}
          />
          Split view
        </Space>
        <Space>
          <Switch
            checkedChildren="On"
            unCheckedChildren="Off"
            checked={sorted}
            onChange={() => setSorted(!sorted)}
          />
          Sort
        </Space>

        <LinkButton
          to="/bazel-invocations/$invocationID/command-line"
          params={{ invocationID: invocation.id }}
          color="primary"
          variant="outlined"
        >
          Stop comparing
        </LinkButton>
      </Space>
      <Card size="small" title={<strong>Comparing Bazel Commands</strong>}>
        <div
          className={[styles.container, screens.lg ? styles.large : ""].join(
            " ",
          )}
        >
          <div className={[styles.left, styles.actionLabel].join(" ")}>
            <LinkButton
              to="/bazel-invocations/$invocationID/command-line"
              params={{ invocationID: invocation.id }}
              color="red"
              variant="link"
              size="large"
            >
              {invocation.id}
            </LinkButton>
          </div>
          <div className={[styles.right, styles.actionLabel].join(" ")}>
            <LinkButton
              to="/bazel-invocations/$invocationID/command-line"
              params={{ invocationID: compareInvocation.id }}
              color="green"
              variant="link"
              size="large"
            >
              {compareInvocation.id}
            </LinkButton>
          </div>
          <div className={styles.button}>
            <LinkButton
              to="/bazel-invocations/$invocationID/command-line/compare/$compareID"
              params={{
                invocationID: compareInvocation.id,
                compareID: invocation.id,
              }}
              shape={!screens.lg ? "default" : "circle"}
              icon={<SwapOutlined rotate={!screens.lg ? 90 : 0} />}
            />
          </div>
        </div>
      </Card>
      <Card size="small" title={<strong>Commands</strong>}>
        {!splitView &&
          // Non-split view command
          commandComparison.map((part, index) => {
            return (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: Since there may be duplicate parts, we need to use index
                key={`${index}-${part.value}`}
                style={diffObjectStyle(part)}
              >
                {part.value}
              </span>
            );
          })}
        {splitView && (
          // Split view command
          <Row gutter={compareCommandGutter}>
            <Col span={12}>
              {commandComparison.map((part, index) => {
                if (part.added) {
                  return null;
                }
                return (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: Since there may be duplicate parts, we need to use index
                    key={`${index}-${part.value}`}
                    style={diffObjectStyle(part)}
                  >
                    {part.value}
                  </span>
                );
              })}
            </Col>
            <Col span={12}>
              {splitView &&
                commandComparison.map((part, index) => {
                  if (part.removed) {
                    return null;
                  }
                  return (
                    <span
                      // biome-ignore lint/suspicious/noArrayIndexKey: Since there may be duplicate parts, we need to use index
                      key={`${index}-${part.value}`}
                      style={diffObjectStyle(part)}
                    >
                      {part.value}
                    </span>
                  );
                })}
            </Col>
          </Row>
        )}
      </Card>
      {parsedOptionsComparison.inlineDiff.length > 0 && (
        <Card
          size="small"
          title={
            <strong>
              <Tooltip title="The expanded command line options before normalization">
                Parsed Options <InfoCircleOutlined />
              </Tooltip>
              {sorted && (
                <Tooltip title="Options are listed alphabetically and not in their original order.">
                  {" "}
                  <WarningOutlined />
                </Tooltip>
              )}
            </strong>
          }
        >
          <CompareCommands
            input={parsedOptionsComparison}
            hideEqual={hideEqual}
            splitView={splitView}
          />
        </Card>
      )}

      {filteredOptionsComparison.inlineDiff.length > 0 && (
        <Card
          size="small"
          title={
            <strong>
              <Tooltip title="The expanded command line options used by bazel flags after normalization">
                Normalized Options <InfoCircleOutlined />
              </Tooltip>
              {sorted && (
                <Tooltip title="Options are listed alphabetically and not in their original order.">
                  {" "}
                  <WarningOutlined />
                </Tooltip>
              )}
            </strong>
          }
        >
          <CompareCommands
            input={filteredOptionsComparison}
            hideEqual={hideEqual}
            splitView={splitView}
          />
        </Card>
      )}
      {startupOptionsComparison.inlineDiff.length > 0 && (
        <Card
          size="small"
          title={
            <strong>
              <Tooltip title="The startup options for the bazel server process">
                Startup Options <InfoCircleOutlined />
              </Tooltip>
              {sorted && (
                <Tooltip title="Options are listed alphabetically and not in their original order.">
                  {" "}
                  <WarningOutlined />
                </Tooltip>
              )}
            </strong>
          }
        >
          <CompareCommands
            input={startupOptionsComparison}
            hideEqual={hideEqual}
            splitView={splitView}
          />
        </Card>
      )}
      {environmentVariablesComparison.inlineDiff.length > 0 && (
        <Card
          size="small"
          title={
            <strong>
              <Tooltip title="The environment variables that the Bazel process was started with. The environment variables are censored to avoid revealing sensitive values">
                Environment Variables <InfoCircleOutlined />
              </Tooltip>
            </strong>
          }
        >
          <CompareCommands
            input={environmentVariablesComparison}
            hideEqual={hideEqual}
            splitView={splitView}
          />
        </Card>
      )}
    </Space>
  );
};
