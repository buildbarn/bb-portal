export const TOP_LEVEL_DIR_NAME = "Top level";

type EncodedNode = [name: string, children: EncodedNode[]];

const toBase64Url = (value: string): string => {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
};

const fromBase64Url = (value: string): string => {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};

const childNode = (nodes: EncodedNode[], name: string): EncodedNode => {
  let node = nodes.find(([childName]) => childName === name);
  if (!node) {
    node = [name, []];
    nodes.push(node);
  }
  return node;
};

const sortTree = (nodes: EncodedNode[]): void => {
  nodes.sort(([left], [right]) => left.localeCompare(right));
  for (const [, children] of nodes) {
    sortTree(children);
  }
};

const parseTree = (value: unknown, parent: string, paths: string[]): void => {
  if (!Array.isArray(value)) {
    throw new Error("Malformed open directory tree");
  }
  for (const node of value) {
    if (
      !Array.isArray(node) ||
      typeof node[0] !== "string" ||
      !Array.isArray(node[1])
    ) {
      throw new Error("Malformed open directory node");
    }
    const path = `${parent}/${node[0]}`;
    paths.push(path);
    parseTree(node[1], path, paths);
  }
};

/**
 * Encodes the open-directory set as a prefix tree, then base64url. Sharing
 * path prefixes keeps the payload close to the number of open directories
 * rather than `open directories x path depth`, and the result is opaque and
 * URL-safe. Decoding does not require any directory data.
 */
export const encodeOpenDirs = (
  paths: string[],
  maxLength = Number.POSITIVE_INFINITY,
): string => {
  const ordered = Array.from(new Set(paths))
    .map((path) => ({ path, depth: path.split("/").length }))
    .sort(
      (left, right) =>
        left.depth - right.depth || left.path.localeCompare(right.path),
    )
    .map(({ path }) => path);

  const build = (count: number): string => {
    const roots: EncodedNode[] = [];
    for (const path of ordered.slice(0, count)) {
      const components = path.split("/");
      if (components[0] !== TOP_LEVEL_DIR_NAME) {
        continue;
      }
      const relative = components.slice(1).filter((part) => part.length > 0);
      if (relative.length === 0) {
        continue;
      }
      let level = roots;
      for (const component of relative) {
        const node = childNode(level, component);
        level = node[1];
      }
    }
    sortTree(roots);
    return toBase64Url(JSON.stringify(roots));
  };

  if (ordered.length === 0 || maxLength <= 0) {
    return "";
  }

  const encoded = build(ordered.length);
  if (encoded.length <= maxLength) {
    return encoded;
  }

  // Adding paths can only grow the trie, so binary search for the largest
  // prefix of the (shallow-first) ordered paths that fits.
  let low = 0;
  let high = ordered.length - 1;
  let best = "";
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = build(mid + 1);
    if (candidate.length <= maxLength) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
};

export const decodeOpenDirs = (encoded: string | undefined): string[] => {
  if (!encoded) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(fromBase64Url(encoded));
    const paths: string[] = [];
    parseTree(parsed, TOP_LEVEL_DIR_NAME, paths);
    return paths;
  } catch (_error) {
    console.warn("Failed to decode open directory state from URL");
    return [];
  }
};
