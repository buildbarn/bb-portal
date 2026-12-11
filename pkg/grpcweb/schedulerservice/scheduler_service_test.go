package schedulerservice_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/buildbarn/bb-portal/pkg/grpcweb/schedulerservice"
	"github.com/buildbarn/bb-portal/pkg/proto/configuration/bb_portal"
	"github.com/buildbarn/bb-storage/pkg/auth"
	"github.com/buildbarn/bb-storage/pkg/program"
	auth_pb "github.com/buildbarn/bb-storage/pkg/proto/configuration/auth"
	"github.com/buildbarn/bb-storage/pkg/proto/configuration/builder"
	grpc_pb "github.com/buildbarn/bb-storage/pkg/proto/configuration/grpc"
	jmespath_pb "github.com/buildbarn/bb-storage/pkg/proto/configuration/jmespath"
	"github.com/stretchr/testify/require"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/protobuf/types/known/emptypb"
)

// lazyClientFactory creates connections without dialing, like production.
type lazyClientFactory struct{}

func (lazyClientFactory) NewClientFromConfiguration(c *grpc_pb.ClientConfiguration, _ program.Group) (grpc.ClientConnInterface, error) {
	return grpc.NewClient(c.Address, grpc.WithTransportCredentials(insecure.NewCredentials()))
}

func allow() *auth_pb.AuthorizerConfiguration {
	return &auth_pb.AuthorizerConfiguration{Policy: &auth_pb.AuthorizerConfiguration_Allow{Allow: &emptypb.Empty{}}}
}

func jmespathPolicy(expression string) *auth_pb.AuthorizerConfiguration {
	return &auth_pb.AuthorizerConfiguration{
		Policy: &auth_pb.AuthorizerConfiguration_JmespathExpression{
			JmespathExpression: &jmespath_pb.Expression{Expression: expression},
		},
	}
}

func service(mutate func(*bb_portal.SchedulerService)) *bb_portal.SchedulerService {
	s := &bb_portal.SchedulerService{
		ListOperationsPageSize:   500,
		ReadAuthorizer:           allow(),
		KillOperationsAuthorizer: allow(),
	}
	mutate(s)
	return s
}

func scheduler(address, addInstanceNamePrefix string) *builder.SchedulerConfiguration {
	return &builder.SchedulerConfiguration{
		Endpoint:              &grpc_pb.ClientConfiguration{Address: address},
		AddInstanceNamePrefix: addInstanceNamePrefix,
	}
}

func catalog(t *testing.T, router *http.ServeMux) string {
	t.Helper()
	return catalogWithRequest(t, router, httptest.NewRequest(http.MethodGet, "/api/v1/schedulers", nil))
}

func catalogWithRequest(t *testing.T, router *http.ServeMux, req *http.Request) string {
	t.Helper()
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, req)
	require.Equal(t, http.StatusOK, recorder.Code)
	require.Equal(t, "no-store", recorder.Header().Get("Cache-Control"))
	body, err := io.ReadAll(recorder.Body)
	require.NoError(t, err)
	return string(body)
}

func TestCatalogListsInstanceNamePrefixes(t *testing.T) {
	t.Run("SingleClientServesEveryInstanceName", func(t *testing.T) {
		router := http.NewServeMux()
		require.NoError(t, schedulerservice.NewSchedulerService(service(func(s *bb_portal.SchedulerService) {
			s.BuildQueueStateClient = &grpc_pb.ClientConfiguration{Address: "scheduler:8984"}
		}), nil, nil, lazyClientFactory{}, router))
		require.JSONEq(t, `{"schedulers":[{"instanceNamePrefix":""}]}`, catalog(t, router))
	})

	t.Run("SchedulersSortedByPrefix", func(t *testing.T) {
		router := http.NewServeMux()
		require.NoError(t, schedulerservice.NewSchedulerService(service(func(s *bb_portal.SchedulerService) {
			s.Schedulers = map[string]*builder.SchedulerConfiguration{
				"ci/gcp": scheduler("gcp:8984", "ci/gcp"),
				"ci/aws": scheduler("aws:8984", ""),
				"":       scheduler("default:8984", ""),
			}
		}), nil, nil, lazyClientFactory{}, router))
		require.JSONEq(t, `{"schedulers":[{"instanceNamePrefix":""},{"instanceNamePrefix":"ci/aws"},{"instanceNamePrefix":"ci/gcp"}]}`, catalog(t, router))
	})

	t.Run("LegacySingleClientAlwaysListed", func(t *testing.T) {
		router := http.NewServeMux()
		require.NoError(t, schedulerservice.NewSchedulerService(service(func(s *bb_portal.SchedulerService) {
			s.BuildQueueStateClient = &grpc_pb.ClientConfiguration{Address: "scheduler:8984"}
			s.ReadAuthorizer = jmespathPolicy("instanceName == 'team-a'")
		}), nil, nil, lazyClientFactory{}, router))
		require.JSONEq(t, `{"schedulers":[{"instanceNamePrefix":""}]}`, catalog(t, router))
	})

	t.Run("SingleExplicitSchedulerFilteredByReadAuthorizer", func(t *testing.T) {
		router := http.NewServeMux()
		require.NoError(t, schedulerservice.NewSchedulerService(service(func(s *bb_portal.SchedulerService) {
			s.Schedulers = map[string]*builder.SchedulerConfiguration{
				"secret": scheduler("secret:8984", ""),
			}
			s.ReadAuthorizer = jmespathPolicy("contains(authenticationMetadata.private.permittedPrefixes, instanceName)")
		}), nil, nil, lazyClientFactory{}, router))

		deniedMetadata, err := auth.NewAuthenticationMetadataFromRaw(map[string]any{
			"private": map[string]any{"permittedPrefixes": []any{}},
		})
		require.NoError(t, err)
		deniedReq := httptest.NewRequest(http.MethodGet, "/api/v1/schedulers", nil)
		deniedReq = deniedReq.WithContext(auth.NewContextWithAuthenticationMetadata(deniedReq.Context(), deniedMetadata))
		require.JSONEq(t, `{"schedulers":[]}`, catalogWithRequest(t, router, deniedReq))

		allowedMetadata, err := auth.NewAuthenticationMetadataFromRaw(map[string]any{
			"private": map[string]any{"permittedPrefixes": []any{"secret"}},
		})
		require.NoError(t, err)
		allowedReq := httptest.NewRequest(http.MethodGet, "/api/v1/schedulers", nil)
		allowedReq = allowedReq.WithContext(auth.NewContextWithAuthenticationMetadata(allowedReq.Context(), allowedMetadata))
		require.JSONEq(t, `{"schedulers":[{"instanceNamePrefix":"secret"}]}`, catalogWithRequest(t, router, allowedReq))
	})

	t.Run("FilteredByReadAuthorizer", func(t *testing.T) {
		router := http.NewServeMux()
		require.NoError(t, schedulerservice.NewSchedulerService(service(func(s *bb_portal.SchedulerService) {
			s.Schedulers = map[string]*builder.SchedulerConfiguration{
				"ci/gcp": scheduler("gcp:8984", "ci/gcp"),
				"ci/aws": scheduler("aws:8984", ""),
				"secret": scheduler("secret:8984", ""),
			}
			s.ReadAuthorizer = jmespathPolicy("contains(authenticationMetadata.private.permittedPrefixes, instanceName)")
		}), nil, nil, lazyClientFactory{}, router))

		for _, tc := range []struct {
			name      string
			permitted []any
			expected  string
		}{
			{
				name:      "MultipleAllowed",
				permitted: []any{"ci/gcp", "ci/aws"},
				expected:  `{"schedulers":[{"instanceNamePrefix":"ci/aws"},{"instanceNamePrefix":"ci/gcp"}]}`,
			},
			{
				name:      "SingleAllowed",
				permitted: []any{"ci/aws"},
				expected:  `{"schedulers":[{"instanceNamePrefix":"ci/aws"}]}`,
			},
			{
				name:      "NoneAllowed",
				permitted: []any{},
				expected:  `{"schedulers":[]}`,
			},
		} {
			t.Run(tc.name, func(t *testing.T) {
				metadata, err := auth.NewAuthenticationMetadataFromRaw(map[string]any{
					"private": map[string]any{"permittedPrefixes": tc.permitted},
				})
				require.NoError(t, err)
				req := httptest.NewRequest(http.MethodGet, "/api/v1/schedulers", nil)
				req = req.WithContext(auth.NewContextWithAuthenticationMetadata(req.Context(), metadata))
				require.JSONEq(t, tc.expected, catalogWithRequest(t, router, req))
			})
		}
	})
}

func TestRejectsInvalidConfiguration(t *testing.T) {
	for _, tc := range []struct {
		name    string
		mutate  func(*bb_portal.SchedulerService)
		message string
	}{
		{
			name:    "NoSchedulers",
			mutate:  func(*bb_portal.SchedulerService) {},
			message: "No build_queue_state_client or schedulers configured",
		},
		{
			name: "ClientCombinedWithSchedulers",
			mutate: func(s *bb_portal.SchedulerService) {
				s.BuildQueueStateClient = &grpc_pb.ClientConfiguration{Address: "scheduler:8984"}
				s.Schedulers = map[string]*builder.SchedulerConfiguration{"ci": scheduler("ci:8984", "ci")}
			},
			message: "build_queue_state_client and schedulers cannot be combined",
		},
		{
			name: "InvalidPrefix",
			mutate: func(s *bb_portal.SchedulerService) {
				s.Schedulers = map[string]*builder.SchedulerConfiguration{"ci//aws": scheduler("aws:8984", "")}
			},
			message: `Invalid instance name "ci//aws"`,
		},
		{
			name: "InvalidAddedPrefix",
			mutate: func(s *bb_portal.SchedulerService) {
				s.Schedulers = map[string]*builder.SchedulerConfiguration{"ci": scheduler("ci:8984", "/ci")}
			},
			message: `Invalid instance name "/ci"`,
		},
		{
			name: "MissingEndpoint",
			mutate: func(s *bb_portal.SchedulerService) {
				s.Schedulers = map[string]*builder.SchedulerConfiguration{"ci": {AddInstanceNamePrefix: "ci"}}
			},
			message: `No endpoint configured for instance name "ci"`,
		},
		{
			name: "MissingReadAuthorizer",
			mutate: func(s *bb_portal.SchedulerService) {
				s.BuildQueueStateClient = &grpc_pb.ClientConfiguration{Address: "scheduler:8984"}
				s.ReadAuthorizer = nil
			},
			message: "No ReadAuthorizer configured",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := schedulerservice.NewSchedulerService(service(tc.mutate), nil, nil, lazyClientFactory{}, http.NewServeMux())
			require.ErrorContains(t, err, tc.message)
		})
	}
}
