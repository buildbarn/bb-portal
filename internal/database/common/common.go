package common

import (
	"context"
	"database/sql"
	"fmt"
	"net"
	"strconv"

	dbdialect "entgo.io/ent/dialect"

	"github.com/aws/aws-sdk-go-v2/feature/rds/auth"
	"github.com/buildbarn/bb-portal/internal/database"
	"github.com/buildbarn/bb-portal/pkg/proto/configuration/bb_portal"
	bb_aws "github.com/buildbarn/bb-storage/pkg/cloud/aws"
	aws_pb "github.com/buildbarn/bb-storage/pkg/proto/configuration/cloud/aws"
	"github.com/buildbarn/bb-storage/pkg/util"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"

	"github.com/google/uuid"

	"github.com/uptrace/opentelemetry-go-extra/otelsql"
	semconv "go.opentelemetry.io/otel/semconv/v1.37.0"
	"go.opentelemetry.io/otel/trace"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// RollbackAndWrapError attempts to roll back the provided transaction.
// If that fails, the rollback error is combined with the original error
// into a single error value.
func RollbackAndWrapError(tx database.Tx, err error) error {
	if rerr := tx.Rollback(); rerr != nil {
		if err == nil {
			return util.StatusWrap(rerr, "Failed to rollback transaction")
		}
		return util.StatusFromMultiple([]error{
			util.StatusWrap(rerr, "Failed to rollback transaction"),
			err,
		})
	}
	return err
}

// CalculateBuildUUID calculates a UUID for a build, based on the build URL
// and instance name.
func CalculateBuildUUID(buildKey, instanceName string) uuid.UUID {
	return uuid.NewSHA1(uuid.NameSpaceURL, []byte(fmt.Sprintf("instanceName: %s, buildKey: %s", instanceName, buildKey)))
}

// NewSQLConnectionFromConfiguration creates an otel decorated sql
// connection.
func NewSQLConnectionFromConfiguration(dbConfig *bb_portal.Database, tracerProvider trace.TracerProvider) (dialect string, db *sql.DB, err error) {
	switch dbConfig := dbConfig.Source.(type) {
	case *bb_portal.Database_Postgres:
		if dbConfig.Postgres.ConnectionString == "" {
			return "", nil, status.Error(codes.InvalidArgument, "Empty connection string for postgres database")
		}
		dialect = dbdialect.Postgres
		connConfig, err := pgx.ParseConfig(dbConfig.Postgres.ConnectionString)
		if err != nil {
			return "", nil, util.StatusWrap(err, "Failed to parse postgres connection string")
		}
		var openOptions []stdlib.OptionOpenDB
		if iamConfiguration := dbConfig.Postgres.AwsIamAuthentication; iamConfiguration != nil {
			beforeConnect, err := newAWSIAMAuthenticationHook(iamConfiguration)
			if err != nil {
				return "", nil, err
			}
			openOptions = append(openOptions, stdlib.OptionBeforeConnect(beforeConnect))
		}
		db = otelsql.OpenDB(
			stdlib.GetConnector(*connConfig, openOptions...),
			otelsql.WithTracerProvider(tracerProvider),
			otelsql.WithAttributes(semconv.DBSystemNamePostgreSQL),
		)
	default:
		return "", nil, status.Error(codes.InvalidArgument, "Missing database configuration")
	}

	if poolConfig := dbConfig.ConnectionPoolConfiguration; poolConfig != nil {
		db.SetMaxOpenConns(int(poolConfig.MaxOpenConnections))
		db.SetMaxIdleConns(int(poolConfig.MaxIdleConnections))
		if poolConfig.ConnectionMaxLifetime != nil {
			db.SetConnMaxLifetime(poolConfig.ConnectionMaxLifetime.AsDuration())
		}
		if poolConfig.ConnectionMaxIdleTime != nil {
			db.SetConnMaxIdleTime(poolConfig.ConnectionMaxIdleTime.AsDuration())
		}
	}

	return dialect, db, nil
}

// newAWSIAMAuthenticationHook returns a pgx BeforeConnect hook that sets
// the password of every new connection to a freshly generated AWS IAM
// database authentication token.
func newAWSIAMAuthenticationHook(configuration *aws_pb.SessionConfiguration) (func(context.Context, *pgx.ConnConfig) error, error) {
	awsConfig, err := bb_aws.NewConfigFromConfiguration(configuration, "PostgresIAMAuthentication")
	if err != nil {
		return nil, util.StatusWrap(err, "Failed to create AWS configuration for postgres IAM authentication")
	}
	if awsConfig.Region == "" {
		return nil, status.Error(codes.InvalidArgument, "AWS region must be set for postgres IAM authentication")
	}
	return func(ctx context.Context, connConfig *pgx.ConnConfig) error {
		endpoint := net.JoinHostPort(connConfig.Host, strconv.Itoa(int(connConfig.Port)))
		token, err := auth.BuildAuthToken(ctx, endpoint, awsConfig.Region, connConfig.User, awsConfig.Credentials)
		if err != nil {
			return util.StatusWrap(err, "Failed to create postgres IAM authentication token")
		}
		connConfig.Password = token
		return nil
	}, nil
}
