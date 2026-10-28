import type React from "react";
import { DirectoryTree } from "../DirectoryTree";
import type { CParams } from "../DirectoryTree/loader";
import { useDirectoryTree } from "../DirectoryTree/useDirectoryTree";

export type { CParams } from "../DirectoryTree/loader";

interface Params {
  baseData: CParams;
  compareData?: CParams;
  mergedMode?: boolean;
  openDirsString: string | undefined;
  useBloomFilter: boolean;
}

export const BrowserDirectory: React.FC<Params> = ({
  baseData,
  compareData,
  mergedMode,
  openDirsString,
  useBloomFilter,
}) => {
  const { model, handlers } = useDirectoryTree(
    {
      base: baseData,
      compare: compareData,
      mergedMode,
      useBloomFilter,
    },
    openDirsString,
  );

  return <DirectoryTree model={model} handlers={handlers} />;
};
