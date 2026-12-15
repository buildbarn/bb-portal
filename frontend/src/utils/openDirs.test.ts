import { describe, expect, test, vi } from "vitest";
import { decodeOpenDirs, encodeOpenDirs } from "./openDirs";

describe("openDirs encoding", () => {
  test("round-trips and normalizes the path list", () => {
    const paths = ["Top level/b", "Top level/a", "Top level/a"];
    const encoded = encodeOpenDirs(paths);
    expect(encoded).toBeTypeOf("string");
    expect(encoded).not.toMatch(/[+/=]/);
    expect(decodeOpenDirs(encoded).sort()).toEqual([
      "Top level/a",
      "Top level/b",
    ]);
  });

  test("shares prefixes instead of repeating full paths", () => {
    const paths = Array.from(
      { length: 100 },
      (_, index) => `Top level/very/long/shared/prefix/dir-${index}`,
    );
    const encoded = encodeOpenDirs(paths);
    const fullPathJsonLength = JSON.stringify([...paths].sort()).length;
    expect(encoded.length).toBeLessThan(fullPathJsonLength);
    expect(
      decodeOpenDirs(encoded).filter((path) => path.includes("dir-")),
    ).toHaveLength(100);
  });

  test("handles unicode path components", () => {
    const paths = ["Top level/日本語", "Top level/emoji-😀"];
    expect(decodeOpenDirs(encodeOpenDirs(paths))).toEqual([...paths].sort());
  });

  test("truncates the encoded state to the requested length", () => {
    const paths = Array.from(
      { length: 2_000 },
      (_, index) =>
        `Top level/bucket-${index % 10}/a-rather-long-directory-name-${index}`,
    );
    const encoded = encodeOpenDirs(paths, 2_000);
    expect(encoded.length).toBeLessThanOrEqual(2_000);
    const decoded = decodeOpenDirs(encoded);
    expect(decoded.length).toBeGreaterThan(0);
    expect(decoded.length).toBeLessThan(paths.length);
  });

  test("encodes the empty set as an empty string", () => {
    expect(encodeOpenDirs([])).toBe("");
    expect(decodeOpenDirs("")).toEqual([]);
    expect(decodeOpenDirs(undefined)).toEqual([]);
  });

  test("ignores corrupt input", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(decodeOpenDirs("not-valid-base64!")).toEqual([]);
    expect(decodeOpenDirs(btoa("not json"))).toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
