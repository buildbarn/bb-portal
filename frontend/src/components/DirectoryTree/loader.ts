import { type LinkOptions, linkOptions } from "@tanstack/react-router";
import type {
  Action,
  Digest,
  DigestFunction_Value,
} from "@/lib/grpc-client/build/bazel/remote/execution/v2/remote_execution";
import { Directory } from "@/lib/grpc-client/build/bazel/remote/execution/v2/remote_execution";
import type { FileSystemAccessProfile } from "@/lib/grpc-client/buildbarn/fsac/fsac";
import { BrowserPageType } from "@/types/BrowserPageType";
import type { CompareState } from "@/types/CompareState";
import type { FileSystemAccessProfileReference } from "@/types/FileSystemAccessProfileReference";
import {
  type BloomFilterReader,
  containsPathHashes,
  PathHashes,
  readBloomFilter,
} from "@/utils/bloomFilter";
import { fetchCasObjectAndParse } from "@/utils/fetchCasObject";
import {
  decodeOpenDirs,
  encodeOpenDirs,
  TOP_LEVEL_DIR_NAME,
} from "@/utils/openDirs";
import { generateBrowserSplat, generateFileUrl } from "@/utils/urlGenerator";
import type {
  DirectoryContents,
  DirectoryPane,
  DirectoryTreeModel,
  FileNode,
  Loadable,
  SizeValue,
  SymlinkNode,
  DirectoryNode as ViewDirectoryNode,
} from "./model";

/**
 * Keep the openDirs search parameter below common 8 KiB request-line limits,
 * leaving room for the other search parameters.
 */
const MAX_OPEN_DIRS_URL_LENGTH = 7_000;

export interface CParams {
  instanceName: string;
  digestFunction: DigestFunction_Value;
  digest: Digest;
  fileSystemAccessProfile: FileSystemAccessProfile | undefined;
  fileSystemAccessProfileReference:
    | FileSystemAccessProfileReference
    | undefined;
  action?: Action;
  reducedActionDigest?: Digest | undefined;
}

export interface DirectoryTreeConfig {
  base: CParams;
  compare?: CParams;
  mergedMode?: boolean;
  useBloomFilter: boolean;
}

export interface DirectoryTreeSnapshot {
  model: DirectoryTreeModel;
  initialized: boolean;
  /** URL-safe opaque encoding of the open directory paths. */
  openDirsString: string;
}

type DirectoryData = Directory;

interface DirectorySizeData {
  size: number;
  totalSize: number;
  fullyResolved: boolean;
  children: {
    hash: string;
    sizeBytes: number;
  }[];
}

type Listener = () => void;

const dataKey = (source: CParams, digest: Digest): string =>
  `${source.instanceName}\u0000${source.digestFunction}\u0000${digest.hash}\u0000${digest.sizeBytes}`;

/**
 * Bloom filters can be large, so fingerprint each profile object once and
 * reuse the result. Profiles come from react-query and are stable across
 * renders.
 */
const profileKeys = new WeakMap<object, string>();
const profileKey = (profile: object | undefined): string => {
  if (!profile) {
    return "";
  }
  const cached = profileKeys.get(profile);
  if (cached) {
    return cached;
  }
  const { bloomFilter, bloomFilterHashFunctions } = profile as {
    bloomFilter?: Uint8Array;
    bloomFilterHashFunctions?: number;
  };
  let hash = 2166136261;
  if (bloomFilter) {
    for (const byte of bloomFilter) {
      hash ^= byte;
      hash = Math.imul(hash, 16777619);
    }
  }
  const key = `${bloomFilter?.length ?? 0}:${bloomFilterHashFunctions ?? 0}:${hash >>> 0}`;
  profileKeys.set(profile, key);
  return key;
};

/** Stable fingerprint of everything that affects how a side is loaded. */
export const sourceKey = (source: CParams | undefined): string => {
  if (!source) {
    return "";
  }
  return [
    source.instanceName,
    source.digestFunction,
    source.digest.hash,
    source.digest.sizeBytes,
    source.fileSystemAccessProfileReference?.digest?.hash ?? "",
    source.fileSystemAccessProfileReference?.pathHashesBaseHash ?? "",
    profileKey(source.fileSystemAccessProfile),
  ].join("\u0000");
};

const sortedNames = <T extends { name: string }>(
  first?: T[],
  second?: T[],
): string[] => {
  const names = new Set<string>();
  for (const item of first ?? []) {
    names.add(item.name);
  }
  for (const item of second ?? []) {
    names.add(item.name);
  }
  return Array.from(names).sort((a, b) => a.localeCompare(b));
};

const calculateCompareState = <T>(base?: T, compare?: T): CompareState => {
  if (base === undefined && compare === undefined) {
    return "equal";
  }
  if (compare === undefined) {
    return "unique";
  }
  if (base === undefined) {
    return "missing";
  }
  if (typeof base === "object" && typeof compare === "object") {
    return JSON.stringify(base) === JSON.stringify(compare)
      ? "equal"
      : "different";
  }
  return base === compare ? "equal" : "different";
};

const filePermissions = (isExecutable?: boolean): string =>
  `-r-${isExecutable ? "x" : "-"}r-${isExecutable ? "x" : "-"}r-${
    isExecutable ? "x" : "-"
  }`;

/**
 * Owns all directory-tree data and open/closed state. It is deliberately not
 * a React component or hook: the React adapter only subscribes to snapshots
 * and forwards events.
 *
 * Termination: every asynchronous loop either awaits a finite directory fetch
 * or is bounded by the set of directories it has already visited, and bulk
 * operations are cancelled via `bulkGeneration`. Individual directory loads
 * are never cancelled, so an open directory always eventually leaves the
 * loading state (either loaded or errored).
 */
export class DirectoryTreeLoader {
  private config: DirectoryTreeConfig;
  private readonly listeners = new Set<Listener>();
  private readonly dataCache = new Map<string, DirectoryData>();
  private readonly pending = new Map<string, Promise<DirectoryData>>();
  private readonly errors = new Map<string, string>();
  /** Explicit load status per directory, so the UI never has to infer it. */
  private readonly status = new Map<string, "loading" | "loaded" | "error">();
  private readonly sizeData = new Map<string, DirectorySizeData>();
  private readonly parentHashes = new Map<string, string[]>();
  private baseBloomReader: BloomFilterReader | undefined;
  private compareBloomReader: BloomFilterReader | undefined;

  private openDirs = new Set<string>();
  private openDirsVersion = 0;
  private encodedOpenDirsVersion = -1;
  private encodedOpenDirs = "";
  /**
   * Only bulk operations (expand/retry) and collapse participate in
   * cancellation. Per-directory loads triggered by toggling are never
   * cancelled by unrelated actions, because a cancelled load would leave an
   * open directory stuck in the loading state with nothing left to reload it.
   */
  private bulkGeneration = 0;
  private busy = false;
  private initialized = false;
  private initializing = false;
  private lastAppliedInput: string | undefined;
  private viewKey: string | undefined;
  private snapshot: DirectoryTreeSnapshot;

  constructor(config: DirectoryTreeConfig) {
    this.config = config;
    this.baseBloomReader = this.readBloomFilter(
      config.base.fileSystemAccessProfile,
    );
    this.compareBloomReader = this.readBloomFilter(
      config.compare?.fileSystemAccessProfile,
    );
    this.snapshot = this.buildSnapshot();
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): DirectoryTreeSnapshot => this.snapshot;

  /**
   * Updates the pane orientation/mode without discarding cached data or the
   * open-directory state. This is what makes swapping base/compare or toggling
   * merged mode a pure re-render instead of a reload.
   */
  setConfig(config: DirectoryTreeConfig): void {
    const viewKey = [
      sourceKey(config.base),
      sourceKey(config.compare),
      config.mergedMode ? "1" : "0",
    ].join("\u0001");
    if (this.viewKey === viewKey) {
      return;
    }
    this.config = config;
    this.viewKey = viewKey;
    this.baseBloomReader = this.readBloomFilter(
      config.base.fileSystemAccessProfile,
    );
    this.compareBloomReader = this.readBloomFilter(
      config.compare?.fileSystemAccessProfile,
    );
    // Changing orientation may cancel an in-flight expand.
    this.busy = false;
    // Called during render, so rebuild synchronously without notifying.
    this.snapshot = this.buildSnapshot();
    if (this.initialized) {
      const generation = ++this.bulkGeneration;
      void this.loadOpenDirs(generation);
    }
  }

  initialize(openDirsString?: string): void {
    if (this.initialized || this.initializing) {
      return;
    }
    this.initializing = true;
    this.lastAppliedInput = openDirsString;
    this.openDirs = new Set(decodeOpenDirs(openDirsString));
    this.openDirsVersion++;
    void (async () => {
      try {
        await this.loadRoot();
        this.initialized = true;
        this.notify();
        void this.loadOpenDirs(this.bulkGeneration);
      } finally {
        this.initializing = false;
      }
    })();
  }

  /**
   * Applies an externally supplied open-directory state, e.g. after navigating
   * to a directory link that carries its own openDirs parameter. Ignored while
   * initializing; initialize() applies the initial state itself.
   */
  applyOpenDirs(openDirsString: string | undefined): void {
    if (!this.initialized) {
      this.initialize(openDirsString);
      return;
    }
    // No search parameter means "keep the loader's state". Also ignore the
    // value we just wrote ourselves, as the URL update lags the snapshot.
    if (
      !openDirsString ||
      openDirsString === this.lastAppliedInput ||
      openDirsString === this.snapshot.openDirsString
    ) {
      return;
    }
    this.lastAppliedInput = openDirsString;
    this.openDirs = new Set(decodeOpenDirs(openDirsString));
    this.openDirsVersion++;
    const generation = ++this.bulkGeneration;
    this.notify();
    void this.loadOpenDirs(generation);
  }

  toggleDirectory(nodeId: string, expanded: boolean): void {
    if (expanded) {
      if (this.openDirs.has(nodeId)) {
        return;
      }
      this.openDirs.add(nodeId);
      this.openDirsVersion++;
      // loadPath marks the directory as loading synchronously, so notify
      // afterwards to avoid a flash of the "not loaded" state.
      this.loadPath(nodeId);
      this.notify();
      return;
    }

    if (!this.openDirs.has(nodeId)) {
      return;
    }
    for (const dir of Array.from(this.openDirs)) {
      if (dir === nodeId || dir.startsWith(`${nodeId}/`)) {
        this.openDirs.delete(dir);
      }
    }
    this.openDirsVersion++;
    this.notify();
  }

  retryDirectory(_nodeId: string): void {
    for (const [key, value] of this.status) {
      if (value === "error") {
        this.status.delete(key);
      }
    }
    this.errors.clear();
    this.notify();
    const generation = ++this.bulkGeneration;
    void this.loadOpenDirs(generation);
  }

  expand(levels = 1, relevantOnly = false): void {
    if (this.busy) {
      return;
    }
    this.busy = true;
    const generation = ++this.bulkGeneration;
    const base = this.config.base;
    const compare = this.config.compare;
    this.notify();

    void (async () => {
      try {
        const newOpenDirs = new Set<string>();
        const stack: {
          path: string;
          baseDigest?: Digest;
          compareDigest?: Digest;
          depth: number;
        }[] = [
          {
            path: TOP_LEVEL_DIR_NAME,
            baseDigest: base.digest,
            compareDigest: compare?.digest,
            depth: 0,
          },
        ];

        while (stack.length > 0 && generation === this.bulkGeneration) {
          const item = stack.pop();
          if (!item) {
            break;
          }
          newOpenDirs.add(item.path);
          if (item.depth >= levels) {
            continue;
          }

          const baseData = item.baseDigest
            ? await this.tryLoad(base, item.baseDigest)
            : undefined;
          const compareData =
            item.compareDigest && compare
              ? await this.tryLoad(compare, item.compareDigest)
              : undefined;
          if (generation !== this.bulkGeneration) {
            return;
          }

          for (const childName of sortedNames(
            baseData?.directories,
            compareData?.directories,
          )) {
            const baseDigest = baseData?.directories.find(
              (dir) => dir.name === childName,
            )?.digest;
            const compareDigest = compareData?.directories.find(
              (dir) => dir.name === childName,
            )?.digest;

            if (
              relevantOnly &&
              (baseDigest?.hash === compareDigest?.hash ||
                !baseDigest ||
                !compareDigest)
            ) {
              continue;
            }

            const path = `${item.path}/${childName}`;
            const depth =
              this.openDirs.has(path) && item.depth === 0 ? 0 : item.depth + 1;
            stack.push({ path, baseDigest, compareDigest, depth });
          }
        }

        if (generation !== this.bulkGeneration) {
          return;
        }

        for (const path of newOpenDirs) {
          if (path !== TOP_LEVEL_DIR_NAME) {
            this.openDirs.add(path);
          }
        }
        this.openDirsVersion++;
        await this.loadOpenDirs(generation);
      } finally {
        if (generation === this.bulkGeneration) {
          this.busy = false;
          this.notify();
        }
      }
    })();
  }

  collapse(levels: number): void {
    this.bulkGeneration++;
    this.busy = false;
    for (let i = 0; i < levels; i++) {
      for (const dir of Array.from(this.openDirs)) {
        const hasOpenChild = Array.from(this.openDirs).some((child) =>
          child.startsWith(`${dir}/`),
        );
        if (!hasOpenChild) {
          this.openDirs.delete(dir);
        }
      }
    }
    this.openDirsVersion++;
    this.notify();
  }

  collapseAll(): void {
    this.bulkGeneration++;
    this.busy = false;
    this.openDirs.clear();
    this.openDirsVersion++;
    this.notify();
  }

  private readBloomFilter(
    profile: FileSystemAccessProfile | undefined,
  ): BloomFilterReader | undefined {
    if (!profile) {
      return undefined;
    }
    try {
      return readBloomFilter(profile);
    } catch (error) {
      console.error("Failed to read bloom filter", error);
      return undefined;
    }
  }

  private notify(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }

  private buildSnapshot(): DirectoryTreeSnapshot {
    if (this.encodedOpenDirsVersion !== this.openDirsVersion) {
      this.encodedOpenDirs = encodeOpenDirs(
        Array.from(this.openDirs),
        MAX_OPEN_DIRS_URL_LENGTH,
      );
      this.encodedOpenDirsVersion = this.openDirsVersion;
    }
    return {
      model: this.buildModel(),
      initialized: this.initialized,
      openDirsString: this.encodedOpenDirs,
    };
  }

  private buildModel(): DirectoryTreeModel {
    const mergedMode = !!this.config.mergedMode;
    const panes: DirectoryPane[] = [
      this.buildPane(
        this.config.base,
        this.config.compare,
        "base",
        "Base",
        this.baseBloomReader,
      ),
    ];
    if (this.config.compare && !mergedMode) {
      panes.push(
        this.buildPane(
          this.config.compare,
          this.config.base,
          "compare",
          "Compare",
          this.compareBloomReader,
        ),
      );
    }
    return {
      panes,
      compare: !!this.config.compare,
      mergedMode,
      busy: this.busy,
    };
  }

  private buildPane(
    source: CParams,
    other: CParams | undefined,
    role: "base" | "compare",
    label: string,
    bloomReader: BloomFilterReader | undefined,
  ): DirectoryPane {
    const root: ViewDirectoryNode = {
      kind: "directory",
      id: TOP_LEVEL_DIR_NAME,
      name: label,
      compareState: "equal",
      permissions: {
        base: "drwxr-xr-x",
        compare: other ? "drwxr-xr-x" : undefined,
        state: "equal",
      },
      expanded: true,
      contents: this.buildContents(
        source,
        other,
        TOP_LEVEL_DIR_NAME,
        source.digest,
        other?.digest,
        bloomReader,
        true,
      ),
    };
    return { id: `${role}-pane`, role, label, root };
  }

  private side(
    source: CParams,
    digest: Digest | undefined,
    isRoot: boolean,
  ): {
    data?: DirectoryData;
    status: "unloaded" | "loading" | "loaded" | "error";
    error?: string;
  } {
    if (!digest) {
      return { status: "unloaded" };
    }
    const key = dataKey(source, digest);
    const data = this.dataCache.get(key);
    if (data) {
      return { data, status: "loaded" };
    }
    const status = this.status.get(key) ?? (isRoot ? "loading" : "unloaded");
    if (status === "error") {
      return {
        status,
        error: this.errors.get(key) ?? "Failed to load directory",
      };
    }
    return { status };
  }

  private buildContents(
    source: CParams,
    other: CParams | undefined,
    path: string,
    primaryDigest: Digest | undefined,
    secondaryDigest: Digest | undefined,
    bloomReader: BloomFilterReader | undefined,
    isRoot = false,
  ): Loadable<DirectoryContents> {
    const primary = this.side(source, primaryDigest, isRoot);
    const secondary = other
      ? this.side(other, secondaryDigest, isRoot)
      : { status: "unloaded" as const };

    if (primary.status === "error") {
      return {
        status: "error",
        error: primary.error ?? "Failed to load directory",
      };
    }
    if (secondary.status === "error") {
      return {
        status: "error",
        error: secondary.error ?? "Failed to load directory",
      };
    }
    if (primary.status === "loading" || secondary.status === "loading") {
      return { status: "loading" };
    }
    if (
      (primaryDigest && primary.status === "unloaded") ||
      (secondaryDigest && other && secondary.status === "unloaded")
    ) {
      return { status: "unloaded" };
    }

    const primaryData = primary.data;
    const secondaryData = secondary.data;

    const directories = sortedNames(
      primaryData?.directories,
      secondaryData?.directories,
    ).map((name) => {
      const primaryChild = primaryData?.directories.find(
        (dir) => dir.name === name,
      );
      const secondaryChild = secondaryData?.directories.find(
        (dir) => dir.name === name,
      );
      return this.buildDirectoryNode(
        source,
        other,
        `${path}/${name}`,
        name,
        primaryChild,
        secondaryChild,
        bloomReader,
      );
    });

    const files = sortedNames(primaryData?.files, secondaryData?.files).map(
      (name) =>
        this.buildFileNode(
          source,
          `${path}/${name}`,
          name,
          primaryData?.files.find((file) => file.name === name),
          secondaryData?.files.find((file) => file.name === name),
          bloomReader,
        ),
    );

    const symlinks = sortedNames(
      primaryData?.symlinks,
      secondaryData?.symlinks,
    ).map((name) =>
      this.buildSymlinkNode(
        source,
        `${path}/${name}`,
        name,
        primaryData?.symlinks.find((symlink) => symlink.name === name),
        secondaryData?.symlinks.find((symlink) => symlink.name === name),
        bloomReader,
      ),
    );

    return { status: "loaded", data: { directories, files, symlinks } };
  }

  private buildDirectoryNode(
    source: CParams,
    other: CParams | undefined,
    path: string,
    name: string,
    primary: Directory["directories"][number] | undefined,
    secondary: Directory["directories"][number] | undefined,
    bloomReader: BloomFilterReader | undefined,
  ): ViewDirectoryNode {
    const primaryHash = primary?.digest?.hash;
    const secondaryHash = secondary?.digest?.hash;
    // Directories that have not been loaded yet still have a useful lower
    // bound: the size of the serialized directory object itself. Render it
    // with the usual ">" prefix so it is clear that it is incomplete.
    const baseSize =
      this.sizeValue(primaryHash) ??
      (primary?.digest
        ? { bytes: Number(primary.digest.sizeBytes), approximate: true }
        : undefined);
    const compareSize =
      this.sizeValue(secondaryHash) ??
      (secondary?.digest
        ? { bytes: Number(secondary.digest.sizeBytes), approximate: true }
        : undefined);
    const expanded = this.openDirs.has(path);

    return {
      kind: "directory",
      id: path,
      name,
      compareState: this.compareState(primaryHash, secondaryHash),
      permissions: {
        base: primary ? "drwxr-xr-x" : undefined,
        compare: secondary ? "drwxr-xr-x" : undefined,
        state: this.compareState(!!primary, !!secondary),
      },
      size:
        baseSize || compareSize
          ? {
              base: baseSize,
              compare: compareSize,
              state: this.compareState(baseSize?.bytes, compareSize?.bytes),
            }
          : undefined,
      expanded,
      contents: expanded
        ? this.buildContents(
            source,
            other,
            path,
            primary?.digest,
            secondary?.digest,
            bloomReader,
          )
        : { status: "unloaded" },
      // A directory that exists only on the other side is still navigable;
      // link to the action that actually contains it.
      link: primary?.digest
        ? this.directoryLink(source, path, primary.digest)
        : secondary?.digest && other
          ? this.directoryLink(other, path, secondary.digest)
          : undefined,
      prefetch: primary
        ? this.isPrefetched(source, bloomReader, path)
        : undefined,
    };
  }

  private buildFileNode(
    source: CParams,
    path: string,
    name: string,
    primary: Directory["files"][number] | undefined,
    secondary: Directory["files"][number] | undefined,
    bloomReader: BloomFilterReader | undefined,
  ): FileNode {
    const primaryDigest = primary?.digest;
    const secondaryDigest = secondary?.digest;
    const baseSize = this.digestSizeValue(primaryDigest);
    const compareSize = this.digestSizeValue(secondaryDigest);

    return {
      kind: "file",
      id: path,
      name,
      compareState: this.compareState(
        primaryDigest?.hash,
        secondaryDigest?.hash,
      ),
      permissions: {
        base: primary ? filePermissions(primary.isExecutable) : undefined,
        compare: secondary
          ? filePermissions(secondary.isExecutable)
          : undefined,
        state: this.compareState(
          primary?.isExecutable,
          secondary?.isExecutable,
        ),
      },
      size: {
        base: baseSize,
        compare: compareSize,
        state: this.compareState(primaryDigest?.hash, secondaryDigest?.hash),
      },
      link: primaryDigest
        ? generateFileUrl(
            source.instanceName,
            source.digestFunction,
            primaryDigest,
            name,
          )
        : undefined,
      prefetch: primary
        ? this.isPrefetched(source, bloomReader, path)
        : undefined,
    };
  }

  private buildSymlinkNode(
    source: CParams,
    path: string,
    name: string,
    primary: Directory["symlinks"][number] | undefined,
    secondary: Directory["symlinks"][number] | undefined,
    bloomReader: BloomFilterReader | undefined,
  ): SymlinkNode {
    const state = this.compareState(primary?.target, secondary?.target);

    return {
      kind: "symlink",
      id: path,
      name,
      compareState: state,
      permissions: {
        base: primary ? "lrwxrwxrwx" : undefined,
        compare: secondary ? "lrwxrwxrwx" : undefined,
        state: this.compareState(!!primary, !!secondary),
      },
      target: {
        base: primary?.target,
        compare: secondary?.target,
        state,
      },
      prefetch: primary
        ? this.isPrefetched(source, bloomReader, path)
        : undefined,
    };
  }

  /**
   * Comparison highlighting is only meaningful when a comparison is active.
   * In single-action mode everything is neutral, leaving the bloom-filter
   * prefetch colouring as the only name-level visual.
   */
  private compareState<T>(base?: T, compare?: T): CompareState {
    if (!this.config.compare) {
      return "equal";
    }
    return calculateCompareState(base, compare);
  }

  private sizeValue(hash: string | undefined): SizeValue | undefined {
    if (!hash) {
      return undefined;
    }
    const data = this.sizeData.get(hash);
    if (!data) {
      return undefined;
    }
    return {
      bytes: data.totalSize,
      approximate: !data.fullyResolved,
    };
  }

  private digestSizeValue(digest: Digest | undefined): SizeValue | undefined {
    if (!digest) {
      return undefined;
    }
    return { bytes: Number(digest.sizeBytes) };
  }

  private pathHashes(source: CParams, path: string): PathHashes | undefined {
    if (!this.config.useBloomFilter) {
      return undefined;
    }
    const reader =
      source === this.config.base
        ? this.baseBloomReader
        : this.compareBloomReader;
    if (!reader) {
      return undefined;
    }
    return new PathHashes(
      source.fileSystemAccessProfileReference?.pathHashesBaseHash
        ? BigInt(source.fileSystemAccessProfileReference.pathHashesBaseHash)
        : undefined,
    ).appendComponents(path.split("/").slice(1));
  }

  private isPrefetched(
    source: CParams,
    bloomReader: BloomFilterReader | undefined,
    path: string,
  ): boolean | undefined {
    if (!this.config.useBloomFilter || !bloomReader) {
      return undefined;
    }
    const pathHashes = this.pathHashes(source, path);
    if (!pathHashes) {
      return undefined;
    }
    return containsPathHashes(bloomReader, pathHashes);
  }

  private directoryLink(
    source: CParams,
    path: string,
    digest: Digest,
  ): LinkOptions | undefined {
    const pathHashes = this.pathHashes(source, path);
    return linkOptions({
      to: "/browser/$",
      params: {
        _splat: generateBrowserSplat(
          source.instanceName,
          source.digestFunction,
          digest,
          BrowserPageType.Directory,
        ),
      },
      search: pathHashes
        ? {
            fileSystemAccessProfile: {
              digest: source.fileSystemAccessProfileReference?.digest,
              pathHashesBaseHash: pathHashes.toString(),
            },
          }
        : undefined,
    });
  }

  private async loadRoot(): Promise<void> {
    await Promise.all([
      this.tryLoad(this.config.base, this.config.base.digest),
      this.config.compare
        ? this.tryLoad(this.config.compare, this.config.compare.digest)
        : Promise.resolve(undefined),
    ]);
  }

  private async loadOpenDirs(generation: number): Promise<void> {
    this.loadPath(TOP_LEVEL_DIR_NAME);
    const paths = Array.from(this.openDirs).sort(
      (a, b) => a.split("/").length - b.split("/").length,
    );
    for (const path of paths) {
      if (generation !== this.bulkGeneration) {
        return;
      }
      // Load parents before children: loadPath resolves the path through
      // cached directories, so a child cannot be found until its parent has
      // finished loading.
      this.loadPath(path);
      const inFlight = Array.from(this.pending.values());
      if (inFlight.length > 0) {
        await Promise.allSettled(inFlight);
      }
    }
  }

  /**
   * Resolves a path through already-cached directories and starts loading the
   * directory at the end of it. The walk is synchronous so that the target
   * directory is marked as loading before the caller notifies subscribers.
   */
  private loadPath(path: string): void {
    const components = path.split("/");
    if (components[0] !== TOP_LEVEL_DIR_NAME) {
      return;
    }

    let baseDigest: Digest | undefined = this.config.base.digest;
    let compareDigest: Digest | undefined = this.config.compare?.digest;

    for (let i = 1; i < components.length; i++) {
      const name = components[i];
      const baseData: DirectoryData | undefined = baseDigest
        ? this.dataCache.get(dataKey(this.config.base, baseDigest))
        : undefined;
      const compareData: DirectoryData | undefined =
        compareDigest && this.config.compare
          ? this.dataCache.get(dataKey(this.config.compare, compareDigest))
          : undefined;

      baseDigest = baseData?.directories.find(
        (dir) => dir.name === name,
      )?.digest;
      compareDigest = compareData?.directories.find(
        (dir) => dir.name === name,
      )?.digest;

      if (!baseDigest && !compareDigest) {
        return;
      }
    }

    if (baseDigest) {
      void this.tryLoad(this.config.base, baseDigest);
    }
    if (compareDigest && this.config.compare) {
      void this.tryLoad(this.config.compare, compareDigest);
    }
  }

  private async tryLoad(
    source: CParams,
    digest: Digest,
  ): Promise<DirectoryData | undefined> {
    try {
      return await this.loadDirectory(source, digest);
    } catch (_error) {
      return undefined;
    }
  }

  private async loadDirectory(
    source: CParams,
    digest: Digest,
  ): Promise<DirectoryData> {
    const key = dataKey(source, digest);
    const cached = this.dataCache.get(key);
    if (cached) {
      return cached;
    }
    const existing = this.pending.get(key);
    if (existing) {
      return existing;
    }
    const previousError = this.errors.get(key);
    if (previousError) {
      throw new Error(previousError);
    }

    this.status.set(key, "loading");
    const promise = (async () => {
      try {
        const directory = await fetchCasObjectAndParse(
          source.instanceName,
          source.digestFunction,
          digest,
          Directory,
        );
        const data: DirectoryData = directory;
        this.dataCache.set(key, data);
        this.status.set(key, "loaded");
        this.registerParentHashes(data, digest);
        this.recalcSize(
          Number(digest.sizeBytes) +
            data.files.reduce(
              (acc, file) => acc + Number(file.digest?.sizeBytes),
              0,
            ),
          digest.hash,
          data.directories
            .map((dir) => dir.digest)
            .filter((child): child is Digest => child !== undefined),
        );
        this.notify();
        return data;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.errors.set(key, message);
        this.status.set(key, "error");
        this.notify();
        throw error;
      } finally {
        this.pending.delete(key);
      }
    })();

    this.pending.set(key, promise);
    return promise;
  }

  private registerParentHashes(data: DirectoryData, digest: Digest): void {
    for (const child of data.directories) {
      if (!child.digest) {
        continue;
      }
      const parents = this.parentHashes.get(child.digest.hash);
      if (!parents) {
        this.parentHashes.set(child.digest.hash, [digest.hash]);
      } else if (!parents.includes(digest.hash)) {
        parents.push(digest.hash);
      }
    }
  }

  private recalcSize(size: number, hash: string, childDigests: Digest[]): void {
    const entry = this.sizeData.get(hash);
    if (!entry) {
      this.sizeData.set(hash, {
        size,
        totalSize:
          size +
          childDigests.reduce(
            (acc, digest) =>
              acc +
              (this.sizeData.get(digest.hash)?.size ??
                Number(digest.sizeBytes)),
            0,
          ),
        fullyResolved: childDigests.length === 0,
        children: childDigests.map((childDigest) => ({
          hash: childDigest.hash,
          sizeBytes: Number(childDigest.sizeBytes),
        })),
      });
    } else {
      entry.totalSize =
        size +
        entry.children.reduce(
          (acc, child) =>
            acc + (this.sizeData.get(child.hash)?.size ?? child.sizeBytes),
          0,
        );
    }

    const queue = [...(this.parentHashes.get(hash) ?? [])];
    let remainingLoops = 1000;
    while (queue.length > 0 && remainingLoops > 0) {
      remainingLoops--;
      const currentHash = queue.pop();
      if (!currentHash) {
        break;
      }
      const current = this.sizeData.get(currentHash);
      if (!current) {
        continue;
      }
      let totalSize = current.size;
      let fullyResolved = true;
      for (const child of current.children) {
        const childEntry = this.sizeData.get(child.hash);
        totalSize += childEntry?.totalSize ?? child.sizeBytes;
        if (!childEntry || !childEntry.fullyResolved) {
          fullyResolved = false;
        }
      }
      current.totalSize = totalSize;
      current.fullyResolved = fullyResolved;
      queue.push(...(this.parentHashes.get(currentHash) ?? []));
    }
    if (remainingLoops <= 0) {
      console.error("Unexpected infinite loop in directory size calculation");
    }
  }
}
