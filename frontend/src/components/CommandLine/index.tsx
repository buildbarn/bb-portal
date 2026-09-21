import { InfoCircleOutlined } from "@ant-design/icons";
import { Card, Space, Tooltip } from "antd";
import type React from "react";
import { CompareCommandButtons } from "./compareButtons";

// TODO: find a way to apply these interfaces automatically to the
// output of graphql while remaining a scalar with regard to the graphql
// api.
export interface CommandLineData {
  executable: string;
  command: string;
  options: CommandLineOptions[];
  startupOptions: CommandLineOptions[];
  residual: string[];
}

export interface CommandLineOptions {
  option: string;
  value: string;
}

interface ParsedOptions {
  explicitOptions: string[];
  options: string[];
}

interface Props {
  rawCommand: string | undefined | null;
  canonicalCommandLine: CommandLineData | undefined | null;
  parsedOptions: ParsedOptions | undefined | null;
  environmentVariables: Record<string, string> | undefined | null;
  invocationID: string;
}

const CommandLineDisplay: React.FC<Props> = ({
  rawCommand,
  canonicalCommandLine,
  parsedOptions,
  environmentVariables,
  invocationID,
}) => {
  const filteredOptions = canonicalCommandLine?.options.filter(
    (x) => x.option !== "config",
  );

  return (
    <Space
      orientation="vertical"
      size="middle"
      style={{ width: "100%", overflowWrap: "anywhere" }}
    >
      <CompareCommandButtons
        key="CompareCommandButtons"
        invocationID={invocationID}
        style={{ marginLeft: "auto", marginRight: 0 }}
      />
      {rawCommand && (
        <Card size="small" title={<strong>Bazel Command</strong>}>
          {rawCommand}
        </Card>
      )}
      {parsedOptions && (
        <Card
          size="small"
          title={
            <strong>
              {"Parsed Options "}
              <Tooltip title="The expanded command line options before normalization">
                <InfoCircleOutlined />
              </Tooltip>
            </strong>
          }
        >
          {parsedOptions.options.map((option, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: There may be duplicate entries, and we have nothing better to use.
            <div key={`${index}-${option}`}>{option}</div>
          ))}
        </Card>
      )}
      {filteredOptions && (
        <Card
          size="small"
          title={
            <strong>
              {"Normalized Options "}
              <Tooltip title="The expanded command line options used by bazel flags after normalization">
                <InfoCircleOutlined />
              </Tooltip>
            </strong>
          }
        >
          {filteredOptions.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: There may be duplicate entries, and we have nothing better to use.
            <div key={`${index}-${item.option}-${item.value}`}>
              --{item.option}={item.value}
            </div>
          ))}
        </Card>
      )}
      {canonicalCommandLine?.startupOptions && (
        <Card
          size="small"
          title={
            <strong>
              {"Startup Options "}
              <Tooltip title="The startup options for the bazel server process">
                <InfoCircleOutlined />
              </Tooltip>
            </strong>
          }
        >
          {canonicalCommandLine.startupOptions.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: There may be duplicate entries, and we have nothing better to use.
            <div key={`${index}-${item.option}-${item.value}`}>
              --{item.option}={item.value}
            </div>
          ))}
        </Card>
      )}
      {environmentVariables && (
        <Card
          size="small"
          title={
            <strong>
              {"Environment Variables "}
              <Tooltip title="The environment variables that the Bazel process was started with. The environment variables are censored before being written to the database to avoid revealing sensitive values">
                <InfoCircleOutlined />
              </Tooltip>
            </strong>
          }
        >
          {Object.entries(environmentVariables).map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: There may be duplicate entries, and we have nothing better to use.
            <div key={`${index}-${item[0]}-${item[1]}`}>
              {item[0]}={item[1]}
            </div>
          ))}
        </Card>
      )}
    </Space>
  );
};

export default CommandLineDisplay;
