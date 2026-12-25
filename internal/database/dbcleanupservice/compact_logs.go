package dbcleanupservice

import (
	"bytes"
	"context"

	"github.com/buildbarn/bb-portal/ent/gen/ent/bazelinvocation"
	"github.com/buildbarn/bb-portal/ent/gen/ent/incompletebuildlog"
	"github.com/buildbarn/bb-portal/internal/api/grpc/bes"
	"github.com/buildbarn/bb-portal/internal/database/sqlc"
	"github.com/buildbarn/bb-storage/pkg/util"
	"github.com/google/uuid"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
)

func (dc *DbCleanupService) normalizeInvocation(ctx context.Context, invocationDbID int64, invocationID uuid.UUID) (err error) {
	ctx, span := dc.tracer.Start(ctx, "DbCleanupService.normalizeInvocation")
	defer func() {
		if err != nil {
			span.RecordError(err)
			span.SetStatus(codes.Error, "Could not normalize invocation")
		}
		span.End()
	}()

	span.SetAttributes(attribute.String("invocation.id", invocationID.String()))

	if err := dc.compactInvocationLog(ctx, invocationDbID, invocationID); err != nil {
		alreadyNormalized, checkErr := dc.db.Ent().BazelInvocation.Query().
			Where(
				bazelinvocation.IDEQ(invocationDbID),
				bazelinvocation.BepCompleted(true),
				bazelinvocation.HasIncompleteBuildLogs(),
				bazelinvocation.Not(bazelinvocation.HasBuildLogChunks()),
			).Exist(ctx)

		// The invocation was already normalized so we ignore the
		// error.
		if checkErr == nil && alreadyNormalized {
			return nil
		}

		return err
	}
	return nil
}

const (
	// logChunkSize is the size of the normalized log stored in a
	// build log chunk, before compression.
	logChunkSize = 8 * 1024 * 1024
	// logEraseWindow is how much normalized log is held back from
	// the chunks written so far, so that later lines can still erase
	// it. Bazel only erases its progress area of a few lines.
	logEraseWindow = 1024 * 1024
)

// compactInvocationLog normalizes the incomplete build log of an
// invocation and writes it as build log chunks, in a single transaction.
// Chunks are written as soon as they are complete, so that memory use
// does not depend on the size of the log.
func (dc *DbCleanupService) compactInvocationLog(ctx context.Context, invocationDbID int64, invocationID uuid.UUID) error {
	tx, err := dc.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	// Reuse a single buffer for every encoded chunk.
	var compressedChunk bytes.Buffer
	compressedChunk.Grow(logChunkSize)
	index, line := 0, int64(0)
	writeChunk := func(data []byte) error {
		lineCount := bytes.Count(data, []byte{'\n'})
		isLastLineComplete := data[len(data)-1] == '\n'
		firstLineIndex := line
		lastLineIndex := firstLineIndex + int64(lineCount)
		if isLastLineComplete {
			lastLineIndex--
		}

		compressedChunk.Reset()
		encoder, err := dc.zstdPool.NewEncoder(ctx, &compressedChunk)
		if err != nil {
			return util.StatusWrap(err, "Could not create zstd encoder")
		}
		if _, err := encoder.Write(data); err != nil {
			encoder.Close()
			return util.StatusWrap(err, "Could not write to zstd encoder")
		}
		if err := encoder.Close(); err != nil {
			return util.StatusWrap(err, "Could not flush zstd encoder")
		}
		if err := tx.Ent().BuildLogChunk.Create().
			SetBazelInvocationID(invocationDbID).
			SetData(compressedChunk.Bytes()).
			SetChunkIndex(index).
			SetFirstLineIndex(firstLineIndex).
			SetLastLineIndex(lastLineIndex).
			Exec(ctx); err != nil {
			return util.StatusWrap(err, "Could not save log chunk")
		}
		index++
		line = lastLineIndex
		if isLastLineComplete {
			line++
		}
		return nil
	}

	var normalizer bes.LogNormalizer
	if err := bes.ForEachIncompleteBuildLog(ctx, tx.Ent(), invocationID, func(snippet []byte) error {
		normalizer.Write(snippet)
		for len(normalizer.Normalized()) >= logChunkSize+logEraseWindow {
			if err := writeChunk(normalizer.Normalized()[:logChunkSize]); err != nil {
				return err
			}
			normalizer.Discard(logChunkSize)
		}
		return nil
	}); err != nil {
		return util.StatusWrap(err, "Could not normalize log")
	}
	normalizer.Close()
	for rest := normalizer.Normalized(); len(rest) > 0; rest = rest[min(logChunkSize, len(rest)):] {
		if err := writeChunk(rest[:min(logChunkSize, len(rest))]); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// CompactLogs compacts incomplete build logs by merging log entries for
// the same invocation.
func (dc *DbCleanupService) CompactLogs(ctx context.Context) (int64, error) {
	start, count, err := dc.nextSlice(ctx, bazelinvocation.Table)
	if err != nil {
		return 0, err
	}

	compacted, err := dc.batcher.Batch(ctx, func(ctx context.Context, limit int64) (int64, error) {
		invocations, err := dc.db.Sqlc().GetInvocationsForLogCompactionFromPages(ctx, sqlc.GetInvocationsForLogCompactionFromPagesParams{
			FromPage:   start,
			Pages:      count,
			BatchLimit: limit,
		})
		if err != nil {
			return 0, util.StatusWrap(err, "Failed to query invocations for log compaction")
		}

		if len(invocations) == 0 {
			return 0, nil
		}

		errs := make([]error, 0, len(invocations))
		for _, inv := range invocations {
			invocationID, err := uuid.FromBytes(inv.InvocationID.Bytes[:])
			if err != nil {
				errs = append(errs, util.StatusWrap(err, "Failed to parse invocation UUID"))
				continue
			}
			err = dc.normalizeInvocation(ctx, inv.ID, invocationID)
			if err != nil {
				errs = append(errs, err)
			}
		}

		succeeded := int64(len(invocations) - len(errs))
		if len(errs) != 0 {
			return succeeded, util.StatusFromMultiple(errs)
		}

		return int64(len(invocations)), nil
	})

	return compacted, err
}

// RemoveIncompleteLogs deletes logs which have had their incomplete
// build logs normalized.
func (dc *DbCleanupService) RemoveIncompleteLogs(ctx context.Context) (int64, error) {
	start, count, err := dc.nextSlice(ctx, incompletebuildlog.Table)
	if err != nil {
		return 0, err
	}

	deleted, err := dc.batcher.Batch(ctx, func(ctx context.Context, limit int64) (int64, error) {
		return dc.db.Sqlc().DeleteIncompleteLogsFromPages(ctx, sqlc.DeleteIncompleteLogsFromPagesParams{
			FromPage:   start,
			Pages:      count,
			BatchLimit: limit,
		})
	})
	if err != nil {
		return 0, util.StatusWrap(err, "Could not delete incompleted build logs")
	}

	return deleted, nil
}
