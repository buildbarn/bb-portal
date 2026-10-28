import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Digest } from "@/lib/grpc-client/build/bazel/remote/execution/v2/remote_execution";
import { encodeOpenDirs } from "@/utils/openDirs";
import { type CParams, DirectoryTreeLoader } from "./loader";
import type { DirectoryNode, FileNode } from "./model";

const fetchCasObjectAndParse = vi.fn();

vi.mock("@/utils/fetchCasObject", () => ({
  fetchCasObjectAndParse: (...args: unknown[]) =>
    fetchCasObjectAndParse(...args),
}));

const digest = (hash: string, sizeBytes = 100): Digest => ({
  hash,
  sizeBytes: String(sizeBytes),
});

const source = (hash: string): CParams => ({
  instanceName: "instance",
  digestFunction: 1,
  digest: digest(hash),
  fileSystemAccessProfile: undefined,
  fileSystemAccessProfileReference: undefined,
});

const dir = (
  name: string,
  hash: string,
  overrides: Record<string, unknown> = {},
) => ({
  name,
  digest: digest(hash),
  ...overrides,
});

const directory = (
  children: {
    directories?: ReturnType<typeof dir>[];
    files?: unknown[];
    symlinks?: unknown[];
  } = {},
) => ({
  files: [],
  directories: [],
  symlinks: [],
  nodeProperties: undefined,
  ...children,
});

const findNode = (
  nodes: DirectoryNode[],
  name: string,
): DirectoryNode | undefined => nodes.find((node) => node.name === name);

const findFile = (nodes: FileNode[], name: string): FileNode | undefined =>
  nodes.find((node) => node.name === name);

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const rootPane = (loader: DirectoryTreeLoader) =>
  loader.getSnapshot().model.panes[0].root;

beforeEach(() => {
  fetchCasObjectAndParse.mockReset();
});

describe("DirectoryTreeLoader", () => {
  test("loads the root and builds the visible tree", async () => {
    fetchCasObjectAndParse.mockResolvedValueOnce(
      directory({
        directories: [dir("src", "src-hash")],
        files: [
          { name: "README", digest: digest("readme"), isExecutable: false },
        ],
        symlinks: [{ name: "link", target: "/target" }],
      }),
    );

    const loader = new DirectoryTreeLoader({
      base: source("root-hash"),
      useBloomFilter: false,
    });
    loader.initialize();

    await vi.waitFor(() => {
      expect(rootPane(loader).contents.status).toBe("loaded");
    });

    const contents = rootPane(loader).contents;
    if (contents.status !== "loaded") {
      throw new Error("expected loaded contents");
    }
    expect(contents.data.directories.map((node) => node.name)).toEqual(["src"]);
    // Single-action mode should not use comparison highlighting.
    expect(findNode(contents.data.directories, "src")?.compareState).toBe(
      "equal",
    );
    expect(contents.data.files.map((node) => node.name)).toEqual(["README"]);
    expect(contents.data.symlinks.map((node) => node.name)).toEqual(["link"]);
    expect(findFile(contents.data.files, "README")?.size?.base?.bytes).toBe(
      100,
    );
    expect(loader.getSnapshot().initialized).toBe(true);
  });

  test("shows a loading subtree until the directory resolves", async () => {
    const child = deferred<ReturnType<typeof directory>>();
    fetchCasObjectAndParse
      .mockResolvedValueOnce(
        directory({ directories: [dir("src", "src-hash")] }),
      )
      .mockReturnValueOnce(child.promise);

    const loader = new DirectoryTreeLoader({
      base: source("root-hash"),
      useBloomFilter: false,
    });
    loader.initialize();
    await vi.waitFor(() => {
      expect(rootPane(loader).contents.status).toBe("loaded");
    });

    loader.toggleDirectory("Top level/src", true);

    const loadingContents = rootPane(loader).contents;
    if (loadingContents.status !== "loaded") {
      throw new Error("expected loaded contents");
    }
    expect(findNode(loadingContents.data.directories, "src")?.contents).toEqual(
      {
        status: "loading",
      },
    );

    child.resolve(directory({ files: [] }));
    await vi.waitFor(() => {
      const contents = rootPane(loader).contents;
      if (contents.status !== "loaded") {
        throw new Error("expected loaded contents");
      }
      expect(findNode(contents.data.directories, "src")?.contents.status).toBe(
        "loaded",
      );
    });
  });

  test("surfaces an error on the failed subtree and retries it", async () => {
    fetchCasObjectAndParse
      .mockResolvedValueOnce(
        directory({ directories: [dir("src", "src-hash")] }),
      )
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(directory({ files: [] }));

    const loader = new DirectoryTreeLoader({
      base: source("root-hash"),
      useBloomFilter: false,
    });
    loader.initialize();
    await vi.waitFor(() => {
      expect(rootPane(loader).contents.status).toBe("loaded");
    });

    loader.toggleDirectory("Top level/src", true);
    await vi.waitFor(() => {
      const contents = rootPane(loader).contents;
      if (contents.status !== "loaded") {
        throw new Error("expected loaded contents");
      }
      expect(findNode(contents.data.directories, "src")?.contents).toEqual({
        status: "error",
        error: "boom",
      });
    });

    loader.retryDirectory("Top level/src");
    await vi.waitFor(() => {
      const contents = rootPane(loader).contents;
      if (contents.status !== "loaded") {
        throw new Error("expected loaded contents");
      }
      expect(findNode(contents.data.directories, "src")?.contents.status).toBe(
        "loaded",
      );
    });
  });

  test("restores open directories from the encoded search parameter", async () => {
    fetchCasObjectAndParse
      .mockResolvedValueOnce(
        directory({ directories: [dir("src", "src-hash")] }),
      )
      .mockResolvedValueOnce(directory({ files: [] }));

    const loader = new DirectoryTreeLoader({
      base: source("root-hash"),
      useBloomFilter: false,
    });
    loader.initialize(encodeOpenDirs(["Top level/src"]));

    await vi.waitFor(() => {
      const contents = rootPane(loader).contents;
      if (contents.status !== "loaded") {
        throw new Error("expected loaded contents");
      }
      expect(findNode(contents.data.directories, "src")?.expanded).toBe(true);
    });
    expect(loader.getSnapshot().openDirsString).toBe(
      encodeOpenDirs(["Top level/src"]),
    );
  });

  test("expand terminates and opens the requested depth", async () => {
    fetchCasObjectAndParse.mockImplementation(
      async (_instance, _fn, digest) => {
        if (digest.hash === "root-hash") {
          return directory({ directories: [dir("a", "a-hash")] });
        }
        if (digest.hash === "a-hash") {
          return directory({ directories: [dir("b", "b-hash")] });
        }
        return directory();
      },
    );

    const loader = new DirectoryTreeLoader({
      base: source("root-hash"),
      useBloomFilter: false,
    });
    loader.initialize();
    await vi.waitFor(() => {
      expect(rootPane(loader).contents.status).toBe("loaded");
    });

    loader.expand(2, false);
    await vi.waitFor(() => {
      expect(loader.getSnapshot().model.busy).toBe(false);
    });

    const contents = rootPane(loader).contents;
    if (contents.status !== "loaded") {
      throw new Error("expected loaded contents");
    }
    const a = findNode(contents.data.directories, "a");
    expect(a?.expanded).toBe(true);
    if (a?.contents.status !== "loaded") {
      throw new Error("expected loaded a");
    }
    expect(findNode(a.contents.data.directories, "b")?.expanded).toBe(true);
  });

  test("merged mode does not show base permissions for compare-only directories", async () => {
    fetchCasObjectAndParse
      .mockResolvedValueOnce(directory())
      .mockResolvedValueOnce(
        directory({ directories: [dir("only-compare", "only-compare-hash")] }),
      );

    const loader = new DirectoryTreeLoader({
      base: source("root-hash"),
      compare: source("compare-root-hash"),
      mergedMode: true,
      useBloomFilter: false,
    });
    loader.initialize();
    await vi.waitFor(() => {
      expect(rootPane(loader).contents.status).toBe("loaded");
    });

    const contents = rootPane(loader).contents;
    if (contents.status !== "loaded") {
      throw new Error("expected loaded contents");
    }
    const node = findNode(contents.data.directories, "only-compare");
    expect(node?.permissions.base).toBeUndefined();
    expect(node?.permissions.compare).toBe("drwxr-xr-x");
    // Compare-only directories should still link to the side that has them.
    expect(node?.link).toBeDefined();
  });

  test("swapping base/compare or toggling merged mode reuses cached data", async () => {
    fetchCasObjectAndParse.mockImplementation(
      async (_instance, _fn, digest) => {
        if (digest.hash === "a-root") {
          return directory({ directories: [dir("src", "src-hash")] });
        }
        if (digest.hash === "b-root") {
          return directory({ directories: [dir("other", "other-hash")] });
        }
        return directory();
      },
    );

    const config = {
      base: source("a-root"),
      compare: source("b-root"),
      mergedMode: false,
      useBloomFilter: false,
    };
    const loader = new DirectoryTreeLoader(config);
    // Open "src" (only present on the base side).
    loader.initialize(encodeOpenDirs(["Top level/src"]));
    await vi.waitFor(() => {
      expect(rootPane(loader).contents.status).toBe("loaded");
      expect(loader.getSnapshot().model.panes).toHaveLength(2);
    });
    await vi.waitFor(() => {
      const basePane = loader.getSnapshot().model.panes[0].root;
      if (basePane.contents.status !== "loaded") {
        throw new Error("expected loaded");
      }
      expect(
        findNode(basePane.contents.data.directories, "src")?.expanded,
      ).toBe(true);
    });

    const callsBeforeSwap = fetchCasObjectAndParse.mock.calls.length;

    loader.setConfig({
      base: source("b-root"),
      compare: source("a-root"),
      mergedMode: false,
      useBloomFilter: false,
    });
    await vi.waitFor(() => {
      const panes = loader.getSnapshot().model.panes;
      expect(panes[0].label).toBe("Base");
      const basePane = panes[0].root;
      if (basePane.contents.status !== "loaded") {
        throw new Error("expected loaded");
      }
      expect(
        basePane.contents.data.directories.map((node) => node.name),
      ).toEqual(["other", "src"]);
      expect(
        findNode(basePane.contents.data.directories, "src")?.compareState,
      ).toBe("missing");
    });
    expect(fetchCasObjectAndParse.mock.calls.length).toBe(callsBeforeSwap);

    loader.setConfig({
      base: source("b-root"),
      compare: source("a-root"),
      mergedMode: true,
      useBloomFilter: false,
    });
    expect(loader.getSnapshot().model.panes).toHaveLength(1);
    expect(loader.getSnapshot().model.mergedMode).toBe(true);
    expect(fetchCasObjectAndParse.mock.calls.length).toBe(callsBeforeSwap);
  });

  test("collapseAll closes every directory", async () => {
    fetchCasObjectAndParse
      .mockResolvedValueOnce(
        directory({ directories: [dir("src", "src-hash")] }),
      )
      .mockResolvedValueOnce(directory());

    const loader = new DirectoryTreeLoader({
      base: source("root-hash"),
      useBloomFilter: false,
    });
    loader.initialize();
    await vi.waitFor(() => {
      expect(rootPane(loader).contents.status).toBe("loaded");
    });

    loader.toggleDirectory("Top level/src", true);
    await vi.waitFor(() => {
      const contents = rootPane(loader).contents;
      if (contents.status !== "loaded") {
        throw new Error("expected loaded contents");
      }
      expect(findNode(contents.data.directories, "src")?.expanded).toBe(true);
    });

    loader.collapseAll();
    const contents = rootPane(loader).contents;
    if (contents.status !== "loaded") {
      throw new Error("expected loaded contents");
    }
    expect(findNode(contents.data.directories, "src")?.expanded).toBe(false);
    expect(loader.getSnapshot().openDirsString).toBe("");
  });
});
