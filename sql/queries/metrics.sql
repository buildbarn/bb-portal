-- name: GetMetrics :one
--
-- Collects the counts reported by the metrics service in a single
-- query.
SELECT
    invocations.authenticated_invocations_count,
    invocations.unauthenticated_invocations_count,
    users.authenticated_users_count
FROM
    (
        SELECT
            COUNT(*) FILTER (WHERE authenticated_user_bazel_invocations IS NOT NULL) AS authenticated_invocations_count,
            COUNT(*) FILTER (WHERE authenticated_user_bazel_invocations IS NULL) AS unauthenticated_invocations_count
        FROM bazel_invocations
    ) AS invocations,
    (
        SELECT COUNT(*) AS authenticated_users_count
        FROM authenticated_users
    ) AS users;