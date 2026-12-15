package metricsservice

import (
	"context"
	"log/slog"

	"github.com/buildbarn/bb-portal/internal/database"
	"github.com/buildbarn/bb-storage/pkg/util"
	"github.com/prometheus/client_golang/prometheus"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const (
	namespace = "buildbarn"
	subsystem = "portal"

	// AuthenticatedUsersLabel The label for authenticated users in Invocations
	AuthenticatedUsersLabel = "Authenticated"

	// UnauthenticatedUsersLabel The label for unauthenticated users in Invocations
	UnauthenticatedUsersLabel = "Unauthenticated"
)

var (
	// InvocationsCount A gauge for invocations
	InvocationsCount = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Namespace: namespace,
		Subsystem: subsystem,
		Name:      "invocations",
		Help:      "Number of Invocations by authentication status",
	}, []string{"AuthStatus"})

	// AuthenticatedUsersCount A gauge for the number of authenticated users
	AuthenticatedUsersCount = prometheus.NewGauge(prometheus.GaugeOpts{
		Namespace: namespace,
		Subsystem: subsystem,
		Name:      "authenticated_user_count",
		Help:      "Number of Unique Authenticated Users",
	})
)

// MetricsService is a service for metrics. It implements
// prometheus.Collector, querying the database for various counts every
// time its metrics are scraped.
type MetricsService struct {
	dbClient database.Client
}

// NewMetricsService creates a new MetricsService. The caller is
// responsible for registering the returned collector with Prometheus.
func NewMetricsService(dbClient database.Client) (*MetricsService, error) {
	if dbClient == nil {
		return nil, status.Error(codes.NotFound, "No Database configured")
	}
	return &MetricsService{dbClient: dbClient}, nil
}

// Describe implements prometheus.Collector.
func (*MetricsService) Describe(ch chan<- *prometheus.Desc) {
	InvocationsCount.Describe(ch)
	AuthenticatedUsersCount.Describe(ch)
}

// Collect implements prometheus.Collector. It synchronizes the metrics
// with the database before collecting them, so that every scrape
// observes the current state of the database.
func (ms *MetricsService) Collect(ch chan<- prometheus.Metric) {
	if err := ms.SyncMetrics(context.Background()); err != nil {
		slog.Warn("Failed to synchronize metrics with the database", "err", err)
	}

	InvocationsCount.Collect(ch)
	AuthenticatedUsersCount.Collect(ch)
}

// SyncMetrics updates the metrics emitted by the service with the
// current counts from the database.
func (ms *MetricsService) SyncMetrics(ctx context.Context) error {
	metrics, err := ms.dbClient.Sqlc().GetMetrics(ctx)
	if err != nil {
		return util.StatusWrap(err, "Failed to get user metrics")
	}

	InvocationsCount.WithLabelValues(AuthenticatedUsersLabel).Set(float64(metrics.AuthenticatedInvocationsCount))
	InvocationsCount.WithLabelValues(UnauthenticatedUsersLabel).Set(float64(metrics.UnauthenticatedInvocationsCount))
	AuthenticatedUsersCount.Set(float64(metrics.AuthenticatedUsersCount))
	return nil
}
