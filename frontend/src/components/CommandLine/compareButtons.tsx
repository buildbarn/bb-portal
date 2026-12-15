import { Button, Flex, Space } from "antd";
import { useEffect, useState } from "react";
import { LinkButton } from "@/components/LinkButton";

const COMPARE_KEY = "buildbarn_compare_command_line";

type Props = {
  invocationID: string;
  style?: React.CSSProperties;
};

export const CompareCommandButtons: React.FC<Props> = ({
  invocationID,
  style,
}) => {
  const [storedData, setStoredData] = useState<string | undefined>();

  // TODO: Check if the invocation exists, and clear saved data if it doesnt

  useEffect(() => {
    const checkSavedData = () => {
      try {
        const rawData = localStorage.getItem(COMPARE_KEY);
        setStoredData(rawData ? rawData : undefined);
      } catch (error) {
        console.error("Error loading from localStorage", error);
        setStoredData(undefined);
      }
    };

    window.addEventListener("storage", checkSavedData);
    checkSavedData();

    return () => {
      window.removeEventListener("storage", checkSavedData);
    };
  }, []);
  const clearData = () => {
    localStorage.removeItem(COMPARE_KEY);
    setStoredData(undefined);
  };
  const setCompare = () => {
    localStorage.setItem(COMPARE_KEY, invocationID);
    setStoredData(invocationID);
  };

  if (!storedData) {
    return (
      <Flex justify="flex-end">
        <Button
          type="default"
          onClick={setCompare}
          style={style}
          color="primary"
          variant="outlined"
        >
          Compare...
        </Button>
      </Flex>
    );
  }
  return (
    <Flex justify="flex-end">
      <Space.Compact style={style}>
        {!(invocationID === storedData) && (
          <LinkButton
            to="/bazel-invocations/$invocationID/command-line/compare/$compareID"
            params={{
              invocationID,
              compareID: storedData,
            }}
            color="primary"
            variant="outlined"
          >
            Start comparing
          </LinkButton>
        )}
        <Button danger onClick={clearData}>
          Clear compare target
        </Button>
      </Space.Compact>
    </Flex>
  );
};
