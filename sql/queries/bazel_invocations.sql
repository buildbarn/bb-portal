-- name: LockBazelInvocationCompletion :one
SELECT id, bep_completed
FROM bazel_invocations
WHERE id = sqlc.arg(id)
FOR SHARE;

-- name: AddBazelInvocationNumFetches :exec
UPDATE bazel_invocations
SET num_fetches = COALESCE(num_fetches, 0) + sqlc.arg(num_fetches)::bigint
WHERE id = sqlc.arg(invocation_id);

-- name: CreateBazelInvocation :one
--
-- A function for creating bazel invocations. It
-- returns the ID and a bool `created`: `true`
-- if the invocation was created, `false` if
-- the invocation already existed.
WITH new_row AS (
    INSERT INTO bazel_invocations (
        invocation_id,
        instance_name_bazel_invocations,
        authenticated_user_bazel_invocations,
        created_timestamp
    )
    VALUES (
      sqlc.arg(invocation_id),
      sqlc.arg(instance_name_id),
      sqlc.arg(authenticated_user_id),
      sqlc.arg(created_timestamp)::timestamptz
    )
    ON CONFLICT (invocation_id) DO NOTHING
    RETURNING id
)
SELECT id, true AS created FROM new_row
UNION ALL
SELECT id, false AS created FROM bazel_invocations
WHERE invocation_id = sqlc.arg(invocation_id)
  AND instance_name_bazel_invocations = sqlc.arg(instance_name_id)
  AND authenticated_user_bazel_invocations IS NOT DISTINCT FROM sqlc.arg(authenticated_user_id)
  AND bep_completed = false
LIMIT 1;

-- name: LockStaleInvocationsFromPages :execrows
UPDATE bazel_invocations
SET bep_completed = true
WHERE ctid IN (
    SELECT ctid 
    FROM bazel_invocations
    WHERE
        ctid >= format('(%s,0)', sqlc.arg(from_page)::bigint)::tid
        AND ctid < format('(%s,0)', sqlc.arg(from_page)::bigint + sqlc.arg(pages)::bigint)::tid
        AND bep_completed = false
        AND EXISTS (
            SELECT 1 FROM event_metadata em
            WHERE em.bazel_invocation_id = bazel_invocations.id
            AND em.event_received_at <= sqlc.arg(cutoff_time)::timestamptz
        )
    FOR UPDATE SKIP LOCKED
    LIMIT sqlc.arg(batch_limit)::bigint
);

-- name: UpdateCompletedInvocationWithEndTimeFromEventMetadata :execrows
UPDATE bazel_invocations bi
SET
  ended_at = em.event_received_at
FROM event_metadata em
WHERE bi.id = em.bazel_invocation_id
  AND bi.bep_completed = true
  AND bi.ended_at IS NULL;

-- name: DeleteOldInvocationsFromPages :execrows
DELETE FROM bazel_invocations
WHERE ctid IN(
    SELECT ctid
    FROM bazel_invocations
    WHERE
      ctid >= format('(%s,0)', sqlc.arg(from_page)::bigint)::tid
      AND ctid < format('(%s,0)', sqlc.arg(from_page)::bigint + sqlc.arg(pages)::bigint)::tid
      AND created_timestamp < sqlc.arg(cutoff_time)::timestamptz
      AND bep_completed = true
    FOR UPDATE SKIP LOCKED
    LIMIT sqlc.arg(batch_limit)::bigint
);

-- name: GetInvocationsForLogCompactionFromPages :many
SELECT id, invocation_id
FROM bazel_invocations
WHERE
    ctid >= format('(%s,0)', sqlc.arg(from_page)::bigint)::tid
    AND ctid < format('(%s,0)', sqlc.arg(from_page)::bigint + sqlc.arg(pages)::bigint)::tid
    AND bep_completed = true
    AND EXISTS (
        SELECT 1 FROM incomplete_build_logs
        WHERE bazel_invocation_id = bazel_invocations.id
    )
    AND NOT EXISTS (
        SELECT 1 FROM build_log_chunks
        WHERE bazel_invocation_build_log_chunks = bazel_invocations.id
    )
LIMIT sqlc.arg(batch_limit)::bigint;

