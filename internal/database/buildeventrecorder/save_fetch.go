package buildeventrecorder

import (
	"context"
	"database/sql"

	"github.com/buildbarn/bb-portal/internal/database/sqlc"
	"github.com/buildbarn/bb-storage/pkg/util"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// saveFetchBatch is an efficient implementation of save fetch for a
// batch of fetch events. Each fetch event only increments the fetch
// counter of the invocation, so a whole batch of them can be applied
// with a single update.
func (r *buildEventRecorder) saveFetchBatch(ctx context.Context, batch []BuildEventWithInfo) error {
	if len(batch) == 0 {
		return nil
	}

	ctx, span := r.tracer.Start(
		ctx,
		"BuildEventRecorder.saveFetchBatch",
		trace.WithAttributes(
			attribute.Int("batch_size", len(batch)),
			attribute.String("invocation.id", r.InvocationID),
			attribute.String("invocation.instance_name", r.InstanceName),
		),
	)
	defer span.End()

	// Fetch events without a payload carry no fetch to record.
	var numFetches int64
	for _, x := range batch {
		if x.Event.GetFetch() != nil {
			numFetches++
		}
	}

	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return util.StatusWrap(err, "Failed to start transaction")
	}
	defer func() { tx.Rollback() }()

	row, err := tx.Sqlc().LockBazelInvocationCompletion(ctx, int64(r.InvocationDbID))
	if err != nil {
		return util.StatusWrap(err, "Failed to lock bep completed for invocation")
	}
	if row.BepCompleted {
		return status.Error(codes.InvalidArgument, "Attempted to insert fetches for an invocation but the invocation was already completed.")
	}

	if numFetches > 0 {
		if err = tx.Sqlc().AddBazelInvocationNumFetches(ctx, sqlc.AddBazelInvocationNumFetchesParams{
			NumFetches:   numFetches,
			InvocationID: int64(r.InvocationDbID),
		}); err != nil {
			return util.StatusWrap(err, "Failed to save fetch BES messages to database")
		}
	}

	if err := r.saveHandledEventsForBatch(ctx, batch, tx); err != nil {
		return util.StatusWrap(err, "Failed to bulk insert event metadata")
	}

	if err = tx.Commit(); err != nil {
		return util.StatusWrap(err, "Failed to commit batch of fetch events")
	}

	return nil
}
