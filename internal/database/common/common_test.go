package common

import (
	"context"
	"net/url"
	"testing"

	aws_pb "github.com/buildbarn/bb-storage/pkg/proto/configuration/cloud/aws"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/require"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestAWSIAMAuthenticationHook(t *testing.T) {
	t.Run("SetsPasswordToToken", func(t *testing.T) {
		beforeConnect, err := newAWSIAMAuthenticationHook(&aws_pb.SessionConfiguration{
			Region: "us-east-1",
			Credentials: &aws_pb.SessionConfiguration_StaticCredentials{
				StaticCredentials: &aws_pb.StaticCredentials{
					AccessKeyId:     "AKIDEXAMPLE",
					SecretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
				},
			},
		})
		require.NoError(t, err)

		connConfig, err := pgx.ParseConfig("host=db.example.com port=5432 user=portal dbname=portal password=ignored")
		require.NoError(t, err)
		require.NoError(t, beforeConnect(context.Background(), connConfig))

		// The token is a presigned URL without a scheme. It must
		// name the endpoint and database user it was generated for.
		token, err := url.Parse("https://" + connConfig.Password)
		require.NoError(t, err)
		require.Equal(t, "db.example.com:5432", token.Host)
		query := token.Query()
		require.Equal(t, "connect", query.Get("Action"))
		require.Equal(t, "portal", query.Get("DBUser"))
		require.NotEmpty(t, query.Get("X-Amz-Signature"))
	})

	t.Run("RequiresRegion", func(t *testing.T) {
		_, err := newAWSIAMAuthenticationHook(&aws_pb.SessionConfiguration{
			Credentials: &aws_pb.SessionConfiguration_StaticCredentials{
				StaticCredentials: &aws_pb.StaticCredentials{
					AccessKeyId:     "AKIDEXAMPLE",
					SecretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
				},
			},
		})
		require.Equal(t, codes.InvalidArgument, status.Code(err))
	})
}
