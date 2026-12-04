package buildeventrecorder_test

import (
	"context"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/buildbarn/bb-portal/ent/gen/ent"
	"github.com/buildbarn/bb-portal/internal/database"
	"github.com/buildbarn/bb-portal/internal/database/buildeventrecorder"
	"github.com/buildbarn/bb-portal/internal/database/sqlc"
	"github.com/buildbarn/bb-storage/pkg/program"
	"github.com/stretchr/testify/require"
)

// testGroup is a program.Group that runs all registered routines against
// a context owned by the test.
type testGroup struct {
	ctx context.Context
}

func (g testGroup) Go(routine program.Routine) {
	go routine(g.ctx, g, g)
}

// recordingHandle is a database.Handle that records the invocation ids
// that the logger writes. It lets the logger be tested without a
// database, which keeps the test on synctest's fake clock.
type recordingHandle struct {
	mu          sync.Mutex
	invocations [][]int64
}

func (*recordingHandle) Ent() *ent.Client { return nil }

func (h *recordingHandle) Sqlc() sqlc.Querier { return &recordingQuerier{handle: h} }

func (h *recordingHandle) writes() [][]int64 {
	h.mu.Lock()
	defer h.mu.Unlock()
	return append([][]int64(nil), h.invocations...)
}

type recordingQuerier struct {
	sqlc.Querier
	handle *recordingHandle
}

func (q *recordingQuerier) UpdateConnectionMetadataLastOpenAt(ctx context.Context, invocationIDs []int64) error {
	q.handle.mu.Lock()
	defer q.handle.mu.Unlock()
	q.handle.invocations = append(q.handle.invocations, append([]int64(nil), invocationIDs...))
	return nil
}

var _ database.Handle = (*recordingHandle)(nil)

func TestConnectionMetadataLoggerWritesAllInvocationsOnOneWrite(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		handle := &recordingHandle{}

		logger := buildeventrecorder.NewConnectionMetadataLogger(handle)
		logger.Start(testGroup{ctx: ctx})
		logger.Register(ctx, 1)
		logger.Register(ctx, 2)

		// Both invocations are registered before the first write, so
		// a single write has to cover both of them.
		synctest.Wait()
		require.Empty(t, handle.writes())

		synctest.Sleep(1 * time.Second)
		require.Len(t, handle.writes(), 1)
		require.ElementsMatch(t, []int64{1, 2}, handle.writes()[0])
	})
}

func TestConnectionMetadataLoggerStopsWritingEndedConnections(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		handle := &recordingHandle{}

		logger := buildeventrecorder.NewConnectionMetadataLogger(handle)
		logger.Start(testGroup{ctx: ctx})

		connectionCtx, cancelConnection := context.WithCancel(ctx)
		logger.Register(connectionCtx, 1)

		synctest.Sleep(1 * time.Second)
		require.Len(t, handle.writes(), 1)

		// Once the connection has ended, later writes must no longer
		// include the invocation.
		cancelConnection()
		synctest.Sleep(3 * time.Second)
		require.Len(t, handle.writes(), 1)
	})
}
