package buildeventrecorder

import (
	"context"
	"sync"
	"time"

	"github.com/buildbarn/bb-portal/internal/database"
	"github.com/buildbarn/bb-storage/pkg/program"
)

const connectionMetadataWriteInterval = 1 * time.Second

// ConnectionMetadataLogger keeps track of the invocations that currently
// have an active connection and periodically writes their last open
// timestamps in a single batch query.
type ConnectionMetadataLogger interface {
	// Start starts a routine on group that periodically writes the
	// last open timestamp of all registered invocations.
	Start(group program.Group)

	// Register records that invocationID has an active connection
	// that ends when ctx is canceled.
	Register(ctx context.Context, invocationID int64)
}

type connectionMetadataLogger struct {
	db database.Handle

	mu          sync.Mutex
	connections map[int64]context.Context
}

// NewConnectionMetadataLogger creates a ConnectionMetadataLogger that
// writes to the provided database.
func NewConnectionMetadataLogger(db database.Handle) ConnectionMetadataLogger {
	return &connectionMetadataLogger{
		db:          db,
		connections: make(map[int64]context.Context),
	}
}

// Start starts a routine on group that periodically writes the last
// open timestamp of all registered invocations.
func (l *connectionMetadataLogger) Start(group program.Group) {
	group.Go(func(ctx context.Context, _, _ program.Group) error {
		ticker := time.NewTicker(connectionMetadataWriteInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return nil
			case <-ticker.C:
				l.write(ctx)
			}
		}
	})
}

// Register records that invocationID has an active connection that ends
// when ctx is canceled.
func (l *connectionMetadataLogger) Register(ctx context.Context, invocationID int64) {
	l.mu.Lock()
	l.connections[invocationID] = ctx
	l.mu.Unlock()
}

func (l *connectionMetadataLogger) write(ctx context.Context) {
	l.mu.Lock()
	invocationIDs := make([]int64, 0, len(l.connections))
	for invocationID, connectionCtx := range l.connections {
		if connectionCtx.Err() != nil {
			delete(l.connections, invocationID)
			continue
		}
		invocationIDs = append(invocationIDs, invocationID)
	}
	l.mu.Unlock()

	if len(invocationIDs) == 0 {
		return
	}
	// This is a best effort write. A failed write is not fatal: the
	// timestamp is written again on the next tick.
	_ = l.db.Sqlc().UpdateConnectionMetadataLastOpenAt(ctx, invocationIDs)
}
