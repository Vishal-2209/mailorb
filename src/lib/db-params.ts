import { schemaDialect } from "@/db/dialect";

/** D1 rejects a statement with more than 100 bound parameters. */
export const D1_MAX_BOUND_PARAMETERS = 100;
const EXTERNAL_MAX_BOUND_PARAMETERS = 1000;

type BatchQuery<Row> = PromiseLike<Row[]> & { toSQL(): { params: unknown[] } };

/**
 * Runs a query that filters on `inArray(column, batch)` once per batch of `ids`, so no statement
 * binds more than D1's limit, and returns every batch's rows together in batch order. The room
 * left for ids is derived from the query itself (its other conditions' parameters), so the caller
 * does not count them. Ids are deduplicated; callers that need a global order must sort the result.
 *
 * Assumes the id list appears once in the query. Mailbox-id lists are part of the fixed parameters
 * and are not batched, so accounts with about 90 or more accessible mailboxes are out of scope.
 */
export async function selectInBatches<Row>(ids: readonly string[], build: (batch: string[]) => BatchQuery<Row>): Promise<Row[]> {
	const unique = [...new Set(ids)];
	if (unique.length === 0) return [];
	const maxParams = schemaDialect() === "sqlite" ? D1_MAX_BOUND_PARAMETERS : EXTERNAL_MAX_BOUND_PARAMETERS;
	const fixedParameters = build(unique.slice(0, 1)).toSQL().params.length - 1;
	const size = Math.max(1, maxParams - fixedParameters);
	if (unique.length <= size) return await build(unique);
	const batches: string[][] = [];
	for (let index = 0; index < unique.length; index += size) batches.push(unique.slice(index, index + size));
	const results = await Promise.all(batches.map((batch) => build(batch)));
	return results.flat();
}
