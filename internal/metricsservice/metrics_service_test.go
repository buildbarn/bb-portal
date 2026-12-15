package metricsservice_test

import (
	"context"
	"fmt"
	"os"
	"testing"

	// Needed to avoid cyclic dependencies in ent (https://entgo.io/docs/privacy#privacy-policy-registration)
	_ "github.com/buildbarn/bb-portal/ent/gen/ent/runtime"

	"github.com/buildbarn/bb-portal/internal/database/dbauthservice"
	"github.com/buildbarn/bb-portal/internal/database/embedded"
	"github.com/buildbarn/bb-portal/internal/metricsservice"
	"github.com/buildbarn/bb-portal/test/testutils"
	bbtestutils "github.com/buildbarn/bb-storage/pkg/testutil"
	"github.com/google/uuid"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/testutil"
	"github.com/stretchr/testify/require"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func getInvocationCount(label string) int {
	return int(testutil.ToFloat64(metricsservice.InvocationsCount.WithLabelValues(label)))
}

func getAuthenticatedUsersCount() int {
	return int(testutil.ToFloat64(metricsservice.AuthenticatedUsersCount))
}

var dbProvider *embedded.DatabaseProvider

func TestMain(m *testing.M) {
	var err error
	dbProvider, err = embedded.NewDatabaseProvider(os.Stderr)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Could not start embedded DB: %v\n", err)
		os.Exit(1)
	}
	defer dbProvider.Cleanup()
	m.Run()
}

func TestMetricsService(t *testing.T) {
	ctx := dbauthservice.NewContextWithDbAuthServiceBypass(context.Background())

	t.Run("NoDatabase", func(t *testing.T) {
		_, err := metricsservice.NewMetricsService(nil)
		bbtestutils.RequireEqualStatus(t, status.Error(codes.NotFound, "No Database configured"), err)
	})

	t.Run("TestInvocationCountMetric", func(t *testing.T) {
		db := testutils.SetupTestDB(t, dbProvider)
		ms, err := metricsservice.NewMetricsService(db)
		require.NoError(t, err)
		// Needed to reset metrics from previous tests
		require.NoError(t, ms.SyncMetrics(ctx))

		require.Equal(t, 0, getInvocationCount(metricsservice.AuthenticatedUsersLabel))
		require.Equal(t, 0, getInvocationCount(metricsservice.UnauthenticatedUsersLabel))
		require.NoError(t, ms.SyncMetrics(ctx))
		require.Equal(t, 0, getInvocationCount(metricsservice.AuthenticatedUsersLabel))
		require.Equal(t, 0, getInvocationCount(metricsservice.UnauthenticatedUsersLabel))

		au, err := db.Ent().AuthenticatedUser.Create().
			SetUserUUID(uuid.New()).
			SetExternalID("1").
			Save(ctx)
		require.NoError(t, err)

		iname := testutils.CreateInstanceName(ctx, t, db.Ent(), "iname")
		err = testutils.StartCreateInvocation(db.Ent(), iname).SetAuthenticatedUser(au).Exec(ctx)

		require.Equal(t, 0, getInvocationCount(metricsservice.AuthenticatedUsersLabel))
		require.Equal(t, 0, getInvocationCount(metricsservice.UnauthenticatedUsersLabel))
		require.NoError(t, ms.SyncMetrics(ctx))
		require.Equal(t, 1, getInvocationCount(metricsservice.AuthenticatedUsersLabel))
		require.Equal(t, 0, getInvocationCount(metricsservice.UnauthenticatedUsersLabel))

		err = testutils.StartCreateInvocation(db.Ent(), iname).Exec(ctx)

		require.Equal(t, 1, getInvocationCount(metricsservice.AuthenticatedUsersLabel))
		require.Equal(t, 0, getInvocationCount(metricsservice.UnauthenticatedUsersLabel))
		require.NoError(t, ms.SyncMetrics(ctx))
		require.Equal(t, 1, getInvocationCount(metricsservice.AuthenticatedUsersLabel))
		require.Equal(t, 1, getInvocationCount(metricsservice.UnauthenticatedUsersLabel))

		err = testutils.StartCreateInvocation(db.Ent(), iname).SetAuthenticatedUser(au).Exec(ctx)

		require.Equal(t, 1, getInvocationCount(metricsservice.AuthenticatedUsersLabel))
		require.Equal(t, 1, getInvocationCount(metricsservice.UnauthenticatedUsersLabel))
		require.NoError(t, ms.SyncMetrics(ctx))
		require.Equal(t, 2, getInvocationCount(metricsservice.AuthenticatedUsersLabel))
		require.Equal(t, 1, getInvocationCount(metricsservice.UnauthenticatedUsersLabel))

		err = testutils.StartCreateInvocation(db.Ent(), iname).Exec(ctx)

		require.Equal(t, 2, getInvocationCount(metricsservice.AuthenticatedUsersLabel))
		require.Equal(t, 1, getInvocationCount(metricsservice.UnauthenticatedUsersLabel))
		require.NoError(t, ms.SyncMetrics(ctx))
		require.Equal(t, 2, getInvocationCount(metricsservice.AuthenticatedUsersLabel))
		require.Equal(t, 2, getInvocationCount(metricsservice.UnauthenticatedUsersLabel))

		_, err = db.Ent().BazelInvocation.Delete().Exec(ctx)
		require.NoError(t, err)

		require.Equal(t, 2, getInvocationCount(metricsservice.AuthenticatedUsersLabel))
		require.Equal(t, 2, getInvocationCount(metricsservice.UnauthenticatedUsersLabel))
		require.NoError(t, ms.SyncMetrics(ctx))
		require.Equal(t, 0, getInvocationCount(metricsservice.AuthenticatedUsersLabel))
		require.Equal(t, 0, getInvocationCount(metricsservice.UnauthenticatedUsersLabel))
	})

	t.Run("TestAuthenticatedUsersMetric", func(t *testing.T) {
		db := testutils.SetupTestDB(t, dbProvider)
		ms, err := metricsservice.NewMetricsService(db)
		require.NoError(t, err)
		// Needed to reset metrics from previous tests
		require.NoError(t, ms.SyncMetrics(ctx))

		require.Equal(t, 0, getAuthenticatedUsersCount())
		require.NoError(t, ms.SyncMetrics(ctx))
		require.Equal(t, 0, getAuthenticatedUsersCount())

		err = db.Ent().AuthenticatedUser.Create().
			SetUserUUID(uuid.New()).
			SetExternalID("1").
			Exec(ctx)
		require.NoError(t, err)

		require.Equal(t, 0, getAuthenticatedUsersCount())
		require.NoError(t, ms.SyncMetrics(ctx))
		require.Equal(t, 1, getAuthenticatedUsersCount())

		err = db.Ent().AuthenticatedUser.Create().
			SetUserUUID(uuid.New()).
			SetExternalID("2").
			Exec(ctx)
		require.NoError(t, err)

		require.Equal(t, 1, getAuthenticatedUsersCount())
		require.NoError(t, ms.SyncMetrics(ctx))
		require.Equal(t, 2, getAuthenticatedUsersCount())

		_, err = db.Ent().AuthenticatedUser.Delete().Exec(ctx)
		require.NoError(t, err)

		require.Equal(t, 2, getAuthenticatedUsersCount())
		require.NoError(t, ms.SyncMetrics(ctx))
		require.Equal(t, 0, getAuthenticatedUsersCount())
	})

	t.Run("TestCollectSynchronizesWithDatabase", func(t *testing.T) {
		db := testutils.SetupTestDB(t, dbProvider)
		ms, err := metricsservice.NewMetricsService(db)
		require.NoError(t, err)
		// Needed to reset metrics from previous tests
		require.NoError(t, ms.SyncMetrics(ctx))

		au, err := db.Ent().AuthenticatedUser.Create().
			SetUserUUID(uuid.New()).
			SetExternalID("1").
			Save(ctx)
		require.NoError(t, err)

		iname := testutils.CreateInstanceName(ctx, t, db.Ent(), "iname")
		require.NoError(t, testutils.StartCreateInvocation(db.Ent(), iname).SetAuthenticatedUser(au).Exec(ctx))

		// The database changed, but the metrics have not been
		// synchronized yet, so the scrape below is what picks the
		// change up.
		require.Equal(t, 0, getInvocationCount(metricsservice.AuthenticatedUsersLabel))
		require.Equal(t, 0, getAuthenticatedUsersCount())

		ch := make(chan prometheus.Metric, 16)
		ms.Collect(ch)
		close(ch)
		for range ch {
		}

		require.Equal(t, 1, getInvocationCount(metricsservice.AuthenticatedUsersLabel))
		require.Equal(t, 1, getAuthenticatedUsersCount())
	})
}
