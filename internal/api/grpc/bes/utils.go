package bes

import (
	"bytes"
	"context"
	"fmt"
	"slices"

	"entgo.io/ent/dialect/sql"

	"github.com/buildbarn/bb-portal/ent/gen/ent"
	"github.com/buildbarn/bb-portal/ent/gen/ent/bazelinvocation"
	"github.com/buildbarn/bb-portal/ent/gen/ent/incompletebuildlog"
	"github.com/buildbarn/bb-storage/pkg/util"
	"github.com/google/uuid"
)

// incompleteBuildLogBatchSize is the number of log snippets loaded from
// the database at a time while reading the log of an invocation.
const incompleteBuildLogBatchSize = 1000

// readIncompleteBuildLogs concatenates all incomplete build log snippets
// of the given Bazel invocation, in snippet order.
//
// The buffer is sized up front and snippets are loaded in batches, so that
// peak memory use is about the size of the log itself. Loading all
// snippets with one query would hold every snippet next to a buffer that
// grows by doubling, about three to four times the size of the log.
func readIncompleteBuildLogs(ctx context.Context, client *ent.Client, invocationID uuid.UUID) ([]byte, error) {
	forInvocation := incompletebuildlog.HasBazelInvocationWith(
		bazelinvocation.InvocationIDEQ(invocationID),
	)
	ids, err := client.IncompleteBuildLog.Query().
		Where(forInvocation).
		Order(ent.Asc(incompletebuildlog.FieldSnippetID)).
		IDs(ctx)
	if err != nil {
		return nil, util.StatusWrap(err, "Failed to query incomplete build logs from database")
	}
	if len(ids) == 0 {
		return nil, nil
	}
	// OCTET_LENGTH reads the size of a TOASTed value without
	// decompressing it.
	size, err := client.IncompleteBuildLog.Query().
		Where(forInvocation).
		Aggregate(func(s *sql.Selector) string {
			return fmt.Sprintf("COALESCE(SUM(OCTET_LENGTH(%s)), 0)::BIGINT", s.C(incompletebuildlog.FieldLogSnippet))
		}).
		Int(ctx)
	if err != nil {
		return nil, util.StatusWrap(err, "Failed to query the size of incomplete build logs")
	}

	buf := make([]byte, 0, size)
	for batch := range slices.Chunk(ids, incompleteBuildLogBatchSize) {
		snippets, err := client.IncompleteBuildLog.Query().
			Where(incompletebuildlog.IDIn(batch...)).
			Order(ent.Asc(incompletebuildlog.FieldSnippetID)).
			All(ctx)
		if err != nil {
			return nil, util.StatusWrap(err, "Failed to query incomplete build logs from database")
		}
		for _, snippet := range snippets {
			buf = append(buf, snippet.LogSnippet...)
		}
	}
	return buf, nil
}

// GetNormalizedIncompleteBuildLogs retrieves all incomplete build logs
// associated with the given Bazel invocation, concatenates them, normalizes
// them by removing ANSI escape sequences that remove previous lines, and
// returns the result.
func GetNormalizedIncompleteBuildLogs(ctx context.Context, client *ent.Client, invocationID uuid.UUID) ([]byte, error) {
	data, err := readIncompleteBuildLogs(ctx, client, invocationID)
	if err != nil {
		return nil, err
	}
	return normalizeBuildLog(data), nil
}

// eraseLine is the sequence with which Bazel removes the previous line of
// its progress output: carriage return, cursor up, erase line.
var eraseLine = []byte("\r\x1b[1A\x1b[K")

// normalizeBuildLog removes the lines that later lines erase with
// eraseLine. It works in place and returns a prefix of data: data[:kept]
// holds the lines kept so far, each ending in a newline, and never extends
// past the line being read.
func normalizeBuildLog(data []byte) []byte {
	kept := 0
	for current := 0; current < len(data); {
		start, end := current, len(data)
		if offset := bytes.IndexByte(data[current:], '\n'); offset >= 0 {
			// Include the \n in the line.
			end = current + offset + 1
		}
		current = end
		line := data[start:end]
		if count := bytes.Count(line, eraseLine); count > 0 {
			for ; count > 0 && kept > 0; count-- {
				kept = bytes.LastIndexByte(data[:kept-1], '\n') + 1
			}
			start += bytes.LastIndex(line, eraseLine) + len(eraseLine)
		}
		kept += copy(data[kept:], data[start:end])
	}
	return data[:kept]
}
