package authmetadataextraction_test

import (
	"context"
	"testing"

	"github.com/buildbarn/bb-portal/pkg/authmetadataextraction"
	"github.com/buildbarn/bb-portal/pkg/proto/configuration/bb_portal"
	"github.com/buildbarn/bb-storage/pkg/auth"
	"github.com/stretchr/testify/require"
)

// TestAuthMetadataExtractorsFromConfiguration Tests creating extractors from a configuration.
func TestAuthMetadataExtractorsFromConfiguration(t *testing.T) {
	externalIDExtractor := authmetadataextraction.ExampleExternalIDExtractor()
	displayNameExtractor := authmetadataextraction.ExampleDisplayNameExtractor()
	userInfoExtractor := authmetadataextraction.ExampleUserInfoExtractor()

	t.Run("NilExtractorConfig", func(t *testing.T) {
		var config *bb_portal.BuildEventStreamService_AuthMetadataExtractorConfiguration = nil
		extractors, err := authmetadataextraction.AuthMetadataExtractorsFromConfiguration(config, nil)
		require.NoError(t, err)
		require.Nil(t, extractors)
	})

	t.Run("EmptyExtractorConfig", func(t *testing.T) {
		config := &bb_portal.BuildEventStreamService_AuthMetadataExtractorConfiguration{}
		extractors, err := authmetadataextraction.AuthMetadataExtractorsFromConfiguration(config, nil)
		require.Error(t, err)
		require.Nil(t, extractors)
	})

	t.Run("FullExtractorConfig", func(t *testing.T) {
		config := &bb_portal.BuildEventStreamService_AuthMetadataExtractorConfiguration{
			ExternalIdExtractionJmespathExpression:  &externalIDExtractor,
			DisplayNameExtractionJmespathExpression: &displayNameExtractor,
			UserInfoExtractionJmespathExpression:    &userInfoExtractor,
		}

		extractors, err := authmetadataextraction.AuthMetadataExtractorsFromConfiguration(config, nil)
		require.NoError(t, err)
		require.NotNil(t, extractors.ExternalIDJmespathExpression)
		require.NotNil(t, extractors.DisplayNameJmespathExpression)
		require.NotNil(t, extractors.UserInfoJmespathExpression)
	})

	t.Run("ExternalId", func(t *testing.T) {
		config := &bb_portal.BuildEventStreamService_AuthMetadataExtractorConfiguration{
			ExternalIdExtractionJmespathExpression:  &externalIDExtractor,
			DisplayNameExtractionJmespathExpression: nil,
			UserInfoExtractionJmespathExpression:    nil,
		}

		extractors, err := authmetadataextraction.AuthMetadataExtractorsFromConfiguration(config, nil)
		require.NoError(t, err)
		require.NotNil(t, extractors.ExternalIDJmespathExpression)
		require.Nil(t, extractors.DisplayNameJmespathExpression)
		require.Nil(t, extractors.UserInfoJmespathExpression)
	})

	t.Run("ExternalIdDisplayName", func(t *testing.T) {
		config := &bb_portal.BuildEventStreamService_AuthMetadataExtractorConfiguration{
			ExternalIdExtractionJmespathExpression:  &externalIDExtractor,
			DisplayNameExtractionJmespathExpression: &displayNameExtractor,
			UserInfoExtractionJmespathExpression:    nil,
		}

		extractors, err := authmetadataextraction.AuthMetadataExtractorsFromConfiguration(config, nil)
		require.NoError(t, err)
		require.NotNil(t, extractors.ExternalIDJmespathExpression)
		require.NotNil(t, extractors.DisplayNameJmespathExpression)
		require.Nil(t, extractors.UserInfoJmespathExpression)
	})

	t.Run("ExternalIdUserInfo", func(t *testing.T) {
		config := &bb_portal.BuildEventStreamService_AuthMetadataExtractorConfiguration{
			ExternalIdExtractionJmespathExpression:  &externalIDExtractor,
			DisplayNameExtractionJmespathExpression: nil,
			UserInfoExtractionJmespathExpression:    &userInfoExtractor,
		}

		extractors, err := authmetadataextraction.AuthMetadataExtractorsFromConfiguration(config, nil)
		require.NoError(t, err)
		require.NotNil(t, extractors.ExternalIDJmespathExpression)
		require.Nil(t, extractors.DisplayNameJmespathExpression)
		require.NotNil(t, extractors.UserInfoJmespathExpression)
	})
}

// AuthenticatedUserSummaryFromContext Tests user summary creation from authentication metadata in the context.
func TestAuthenticatedUserSummaryFromContext_ValidUserSummaryAttributes(t *testing.T) {
	extractors := authmetadataextraction.ExampleAuthMetadataExtractors()
	validExternalID := authmetadataextraction.ExampleExternalID()
	validDisplayName := authmetadataextraction.ExampleDisplayName()
	validUserInfo := authmetadataextraction.ExampleUserInfo()

	t.Run("NilExtractors", func(t *testing.T) {
		authMetadata := authmetadataextraction.AuthMetadataFromFields(&validExternalID, &validDisplayName, validUserInfo)
		ctx := auth.NewContextWithAuthenticationMetadata(context.Background(), authMetadata)
		userSummary := authmetadataextraction.AuthenticatedUserSummaryFromContext(ctx, nil)

		require.Nil(t, userSummary)
	})

	t.Run("NilExternalId", func(t *testing.T) {
		authMetadata := authmetadataextraction.AuthMetadataFromFields(nil, &validDisplayName, validUserInfo)
		ctx := auth.NewContextWithAuthenticationMetadata(context.Background(), authMetadata)
		userSummary := authmetadataextraction.AuthenticatedUserSummaryFromContext(ctx, extractors)

		require.Nil(t, userSummary)
	})

	t.Run("NilDisplayName", func(t *testing.T) {
		authMetadata := authmetadataextraction.AuthMetadataFromFields(&validExternalID, nil, validUserInfo)
		ctx := auth.NewContextWithAuthenticationMetadata(context.Background(), authMetadata)
		userSummary := authmetadataextraction.AuthenticatedUserSummaryFromContext(ctx, extractors)

		require.Equal(t, userSummary.ExternalID, validExternalID)
		require.Nil(t, userSummary.DisplayName)
		require.Equal(t, userSummary.UserInfo, validUserInfo)
	})

	t.Run("NilUserSummary", func(t *testing.T) {
		authMetadata := authmetadataextraction.AuthMetadataFromFields(&validExternalID, &validDisplayName, nil)
		ctx := auth.NewContextWithAuthenticationMetadata(context.Background(), authMetadata)
		userSummary := authmetadataextraction.AuthenticatedUserSummaryFromContext(ctx, extractors)

		require.Equal(t, userSummary.ExternalID, validExternalID)
		require.Equal(t, *userSummary.DisplayName, validDisplayName)
		require.Equal(t, userSummary.UserInfo, map[string]interface{}{})
	})

	t.Run("ValidEverything", func(t *testing.T) {
		authMetadata := authmetadataextraction.AuthMetadataFromFields(&validExternalID, &validDisplayName, validUserInfo)
		ctx := auth.NewContextWithAuthenticationMetadata(context.Background(), authMetadata)
		userSummary := authmetadataextraction.AuthenticatedUserSummaryFromContext(ctx, extractors)

		require.Equal(t, userSummary.ExternalID, validExternalID)
		require.Equal(t, *userSummary.DisplayName, validDisplayName)
		require.Equal(t, userSummary.UserInfo, validUserInfo)
	})
}
