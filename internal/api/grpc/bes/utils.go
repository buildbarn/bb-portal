package bes

import (
	"bytes"
	"context"
	"slices"

	"github.com/buildbarn/bb-portal/ent/gen/ent"
	"github.com/buildbarn/bb-portal/ent/gen/ent/bazelinvocation"
	"github.com/buildbarn/bb-portal/ent/gen/ent/incompletebuildlog"
	"github.com/buildbarn/bb-storage/pkg/util"
	"github.com/google/uuid"
)

// incompleteBuildLogBatchSize is the number of log snippets loaded from
// the database at a time while reading the log of an invocation. Bazel
// sends up to about a megabyte of output in a snippet, and the database
// driver holds more than one copy of a batch.
const incompleteBuildLogBatchSize = 10

// ForEachIncompleteBuildLog calls fn with every incomplete build log
// snippet of the given Bazel invocation, in snippet order. Snippets are
// loaded in batches, so that memory use does not depend on the size of
// the log.
func ForEachIncompleteBuildLog(ctx context.Context, client *ent.Client, invocationID uuid.UUID, fn func([]byte) error) error {
	ids, err := client.IncompleteBuildLog.Query().
		Where(incompletebuildlog.HasBazelInvocationWith(bazelinvocation.InvocationIDEQ(invocationID))).
		Order(ent.Asc(incompletebuildlog.FieldSnippetID)).
		IDs(ctx)
	if err != nil {
		return util.StatusWrap(err, "Failed to query incomplete build logs from database")
	}
	for batch := range slices.Chunk(ids, incompleteBuildLogBatchSize) {
		snippets, err := client.IncompleteBuildLog.Query().
			Where(incompletebuildlog.IDIn(batch...)).
			Order(ent.Asc(incompletebuildlog.FieldSnippetID)).
			All(ctx)
		if err != nil {
			return util.StatusWrap(err, "Failed to query incomplete build logs from database")
		}
		for _, snippet := range snippets {
			if err := fn(snippet.LogSnippet); err != nil {
				return err
			}
		}
	}
	return nil
}

// GetNormalizedIncompleteBuildLogs retrieves all incomplete build logs
// associated with the given Bazel invocation, concatenates them, normalizes
// them by removing ANSI escape sequences that remove previous lines, and
// returns the result.
func GetNormalizedIncompleteBuildLogs(ctx context.Context, client *ent.Client, invocationID uuid.UUID) ([]byte, error) {
	var n LogNormalizer
	if err := ForEachIncompleteBuildLog(ctx, client, invocationID, func(snippet []byte) error {
		n.Write(snippet)
		return nil
	}); err != nil {
		return nil, err
	}
	n.Close()
	return n.Normalized(), nil
}

// eraseLine is the sequence with which Bazel removes the previous line of
// its progress output: carriage return, cursor up, erase line.
var eraseLine = []byte("\r\x1b[1A\x1b[K")

// LogNormalizer removes the lines of a build log that later lines erase
// with eraseLine, while the log is written to it piece by piece. buf[:kept]
// holds the normalized output so far and buf[kept:] the start of a line
// that is not complete yet. Callers may take output from the front with
// Discard, after which earlier lines can no longer be erased.
type LogNormalizer struct {
	buf  []byte
	kept int
}

// Write appends a piece of the log and normalizes its complete lines.
func (n *LogNormalizer) Write(p []byte) {
	n.buf = append(n.buf, p...)
	n.normalize(false)
}

// Close normalizes the last line, if the log does not end in a newline.
func (n *LogNormalizer) Close() {
	n.normalize(true)
}

// Normalized returns the normalized output that has not been discarded.
func (n *LogNormalizer) Normalized() []byte {
	return n.buf[:n.kept]
}

// Discard removes the first k bytes of the normalized output.
func (n *LogNormalizer) Discard(k int) {
	n.buf = n.buf[:copy(n.buf, n.buf[k:])]
	n.kept -= k
}

// normalize works in place: the kept output never extends past the line
// being read.
func (n *LogNormalizer) normalize(final bool) {
	data, current := n.buf, n.kept
	for current < len(data) {
		start, end := current, len(data)
		if offset := bytes.IndexByte(data[current:], '\n'); offset >= 0 {
			// Include the \n in the line.
			end = current + offset + 1
		} else if !final {
			break
		}
		current = end
		line := data[start:end]
		if count := bytes.Count(line, eraseLine); count > 0 {
			for ; count > 0 && n.kept > 0; count-- {
				n.kept = bytes.LastIndexByte(data[:n.kept-1], '\n') + 1
			}
			start += bytes.LastIndex(line, eraseLine) + len(eraseLine)
		}
		n.kept += copy(data[n.kept:], data[start:end])
	}
	n.buf = append(data[:n.kept], data[current:]...)
}

// normalizeBuildLog normalizes a whole log at once.
func normalizeBuildLog(data []byte) []byte {
	n := LogNormalizer{buf: data}
	n.Close()
	return n.Normalized()
}
