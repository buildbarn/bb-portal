package authmetadataextraction

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/buildbarn/bb-portal/pkg/proto/configuration/bb_portal"
	"github.com/buildbarn/bb-storage/pkg/auth"
	"github.com/buildbarn/bb-storage/pkg/clock"
	"github.com/buildbarn/bb-storage/pkg/jmespath"
	"github.com/buildbarn/bb-storage/pkg/program"
	"github.com/buildbarn/bb-storage/pkg/util"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// AuthMetadataExtractors stores the JMESPath extractors for the authentication metadata.
type AuthMetadataExtractors struct {
	DisplayNameJmespathExpression *jmespath.Expression
	ExternalIDJmespathExpression  *jmespath.Expression
	UserInfoJmespathExpression    *jmespath.Expression
}

// AuthenticatedUserSummary holds details about an authenticated user
type AuthenticatedUserSummary struct {
	ExternalID  string
	DisplayName *string
	UserInfo    map[string]any
}

// AuthMetadataExtractorsFromConfiguration sets the extractors from the configuration.
func AuthMetadataExtractorsFromConfiguration(authMetadataExtractorConfig *bb_portal.BuildEventStreamService_AuthMetadataExtractorConfiguration, group program.Group) (*AuthMetadataExtractors, error) {
	if authMetadataExtractorConfig == nil {
		return nil, nil
	}

	var externalIDJmespathExpression *jmespath.Expression
	var displayNameJmespathExpression *jmespath.Expression
	var userInfoJmespathExpression *jmespath.Expression
	var err error

	if authMetadataExtractorConfig.ExternalIdExtractionJmespathExpression == nil {
		return nil, status.Error(codes.InvalidArgument, "ExternalIdExtractionJmespathExpression is not configured")
	}

	externalIDJmespathExpression, err = jmespath.NewExpressionFromConfiguration(authMetadataExtractorConfig.ExternalIdExtractionJmespathExpression, group, clock.SystemClock)
	if err != nil {
		return nil, util.StatusWrap(err, "Failed to create external ID extractor")
	}

	if authMetadataExtractorConfig.DisplayNameExtractionJmespathExpression == nil {
		slog.Warn("DisplayNameExtractionJmespathExpression is not configured, display names will be not be extracted")
		displayNameJmespathExpression = nil
	} else {
		displayNameJmespathExpression, err = jmespath.NewExpressionFromConfiguration(authMetadataExtractorConfig.DisplayNameExtractionJmespathExpression, group, clock.SystemClock)
		if err != nil {
			return nil, util.StatusWrap(err, "Failed to create display name extractor")
		}
	}

	if authMetadataExtractorConfig.UserInfoExtractionJmespathExpression == nil {
		slog.Warn("UserInfoExtractionJmespathExpression is not configured, user info will be not be extracted")
		userInfoJmespathExpression = nil
	} else {
		userInfoJmespathExpression, err = jmespath.NewExpressionFromConfiguration(authMetadataExtractorConfig.UserInfoExtractionJmespathExpression, group, clock.SystemClock)
		if err != nil {
			return nil, util.StatusWrap(err, "Failed to create user info extractor")
		}
	}

	return &AuthMetadataExtractors{
		DisplayNameJmespathExpression: displayNameJmespathExpression,
		ExternalIDJmespathExpression:  externalIDJmespathExpression,
		UserInfoJmespathExpression:    userInfoJmespathExpression,
	}, nil
}

// AuthenticatedUserSummaryFromContext creates an AuthenticatedUserSummary from a context.
func AuthenticatedUserSummaryFromContext(ctx context.Context, extractors *AuthMetadataExtractors) *AuthenticatedUserSummary {
	if extractors == nil {
		return nil
	}

	authenticationMetadataRaw := map[string]any{"authenticationMetadata": auth.AuthenticationMetadataFromContext(ctx).GetRaw()}

	externalID, err := extractExternalID(extractors.ExternalIDJmespathExpression, authenticationMetadataRaw)
	if err != nil {
		slog.Warn("Failed to extract external ID from authenticationMetadata", "err", err)
	}
	if externalID == nil {
		// If we don't have a externalID, it makes no sense to continue
		return nil
	}

	displayName, err := extractDisplayName(extractors.DisplayNameJmespathExpression, authenticationMetadataRaw)
	if err != nil {
		slog.Warn("Failed to extract user display name from authenticationMetadata", "err", err)
	}

	userInfo, err := extractUserInfo(extractors.UserInfoJmespathExpression, authenticationMetadataRaw)
	if err != nil {
		slog.Warn("Failed to extract user information from authenticationMetadata", "err", err)
	}

	return &AuthenticatedUserSummary{
		ExternalID:  *externalID,
		DisplayName: displayName,
		UserInfo:    userInfo,
	}
}

func extractExternalID(externalIDExtractor *jmespath.Expression, authenticationMetadataRaw map[string]any) (*string, error) {
	externalIDRaw, err := externalIDExtractor.Search(authenticationMetadataRaw)
	if err != nil {
		return nil, util.StatusWrap(err, "Failed to extract user externalID")
	}

	switch t := externalIDRaw.(type) {
	case string:
		return &t, nil
	case *string:
		return t, nil
	case nil:
		return nil, nil
	default:
		return nil, fmt.Errorf("external ID got an unexpected type: expected string, got %T", externalIDRaw)
	}
}

func extractDisplayName(displayNameExtractor *jmespath.Expression, authenticationMetadataRaw map[string]any) (*string, error) {
	if displayNameExtractor == nil {
		return nil, nil
	}

	displayNameRaw, err := displayNameExtractor.Search(authenticationMetadataRaw)
	if err != nil {
		return nil, util.StatusWrap(err, "Failed to extract user displayName")
	}

	switch t := displayNameRaw.(type) {
	case string:
		return &t, nil
	case *string:
		return t, nil
	case nil:
		return nil, nil
	default:
		return nil, fmt.Errorf("display name got an unexpected type: expected string, got %T", displayNameRaw)
	}
}

func extractUserInfo(userInfoExtractor *jmespath.Expression, authenticationMetadataRaw map[string]any) (map[string]any, error) {
	if userInfoExtractor == nil {
		return nil, nil
	}

	userInfoRaw, err := userInfoExtractor.Search(authenticationMetadataRaw)
	if err != nil {
		return nil, util.StatusWrap(err, "Failed to extract userInfo")
	}

	switch t := userInfoRaw.(type) {
	case map[string]any:
		return t, nil
	case *map[string]any:
		return *t, nil
	case nil:
		return nil, nil
	default:
		return nil, fmt.Errorf("user info got an unexpected type: expected map[string]any, got %T", userInfoRaw)
	}
}
