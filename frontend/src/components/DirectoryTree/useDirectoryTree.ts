import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import {
  type DirectoryTreeConfig,
  DirectoryTreeLoader,
  sourceKey,
} from "./loader";
import type { DirectoryTreeHandlers, DirectoryTreeModel } from "./model";

/**
 * Loaders are cached by configuration so that navigating away and back (or
 * re-rendering) reuses already fetched CAS objects. The cache is bounded and
 * evicts the least recently used loader when it overflows.
 */
const MAX_CACHED_LOADERS = 16;
const loaderRegistry = new Map<string, DirectoryTreeLoader>();

const acquireLoader = (
  key: string,
  config: DirectoryTreeConfig,
): DirectoryTreeLoader => {
  const existing = loaderRegistry.get(key);
  if (existing) {
    // Refresh insertion order so eviction is least-recently-used.
    loaderRegistry.delete(key);
    loaderRegistry.set(key, existing);
    return existing;
  }

  const loader = new DirectoryTreeLoader(config);
  loaderRegistry.set(key, loader);
  while (loaderRegistry.size > MAX_CACHED_LOADERS) {
    const oldestKey = loaderRegistry.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    // Do not dispose: a mounted component may still hold this loader. Dropping
    // the registry entry is enough to let it be collected once unused.
    loaderRegistry.delete(oldestKey);
  }
  return loader;
};

export const useDirectoryTree = (
  config: DirectoryTreeConfig,
  openDirsString: string | undefined,
): { model: DirectoryTreeModel; handlers: DirectoryTreeHandlers } => {
  const baseKey = sourceKey(config.base);
  const compareKey = sourceKey(config.compare);
  // Base/compare order and merged mode are presentation concerns: the same
  // loader (and therefore the same fetched data and open directories) can
  // serve every orientation of the same pair of actions.
  const key = [
    [baseKey, compareKey].sort().join("\u0002"),
    config.useBloomFilter ? "1" : "0",
  ].join("\u0001");
  const loaderRef = useRef<{ key: string; loader: DirectoryTreeLoader } | null>(
    null,
  );
  if (!loaderRef.current || loaderRef.current.key !== key) {
    loaderRef.current = { key, loader: acquireLoader(key, config) };
  }
  const loader = loaderRef.current.loader;
  loader.setConfig(config);

  const snapshot = useSyncExternalStore(
    loader.subscribe,
    loader.getSnapshot,
    loader.getSnapshot,
  );

  useEffect(() => {
    loader.initialize(openDirsString);
  }, [loader, openDirsString]);

  useEffect(() => {
    // The loader ignores the value it produced itself, so this only applies
    // externally supplied states (e.g. a directory link with its own openDirs).
    if (snapshot.initialized) {
      loader.applyOpenDirs(openDirsString);
    }
  }, [loader, openDirsString, snapshot.initialized]);

  const navigate = useNavigate();
  const lastWrittenOpenDirs = useRef<string | null>(null);

  useEffect(() => {
    if (!snapshot.initialized) {
      return;
    }
    if (lastWrittenOpenDirs.current === snapshot.openDirsString) {
      return;
    }
    lastWrittenOpenDirs.current = snapshot.openDirsString;
    navigate({
      from: "/browser/$",
      to: "/browser/$",
      search: (prev): typeof prev => ({
        ...prev,
        openDirs: snapshot.openDirsString || undefined,
      }),
      replace: true,
      resetScroll: false,
    });
  }, [navigate, snapshot.initialized, snapshot.openDirsString]);

  const handlers = useMemo<DirectoryTreeHandlers>(
    () => ({
      onToggleDirectory: (nodeId, expanded) =>
        loader.toggleDirectory(nodeId, expanded),
      onRetryDirectory: (nodeId) => loader.retryDirectory(nodeId),
      onExpand: (levels, relevantOnly) => loader.expand(levels, relevantOnly),
      onCollapse: (levels) => loader.collapse(levels),
      onCollapseAll: () => loader.collapseAll(),
    }),
    [loader],
  );

  return { model: snapshot.model, handlers };
};
