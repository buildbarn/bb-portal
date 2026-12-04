-- name: UpdateConnectionMetadataLastOpenAt :exec
INSERT INTO connection_metadata (
    bazel_invocation_connection_metadata,
    connection_last_open_at
)
SELECT
    unnest(sqlc.arg(bazel_invocation_ids)::bigint[]),
    now()
ON CONFLICT (bazel_invocation_connection_metadata)
DO UPDATE SET connection_last_open_at = EXCLUDED.connection_last_open_at;
