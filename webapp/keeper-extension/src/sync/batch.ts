import { LIMITS } from "../api/keeper.generated";
import type { LocalOperation } from "../state";
import { stableJson } from "./backup";

export interface SyncBatch { changes: LocalOperation[]; operationIds: string[] }
/** Stable byte-boundary packing: a selected op stays selected on retry. */
export function packOperations(operations: LocalOperation[], max = LIMITS.syncChanges, bytes = LIMITS.syncBytes): SyncBatch {
  const atomicRoot = operations.find((operation) => operation.removal_manifest);
  if (atomicRoot) {
    const rootId = atomicRoot.chrome_id;
    const members = operations.filter((operation) => operation.operation_id.startsWith(`remove_${rootId}_`));
    const packed = packPlain(members, max, bytes);
    // Never put an unrelated change in this request: the entire removal commits or none does.
    return packed.changes.length === members.length ? packed : { changes: [], operationIds: [] };
  }
  return packPlain(operations, max, bytes);
}

function packPlain(operations: LocalOperation[], max: number, bytes: number): SyncBatch {
  const changes: LocalOperation[] = [];
  let size = 100;
  for (const operation of operations) {
    const encoded = new TextEncoder().encode(stableJson(operation)).byteLength;
    if (encoded + 200 > bytes || changes.length >= max || size + encoded > bytes) break;
    changes.push(operation);
    size += encoded + 1;
  }
  return { changes, operationIds: changes.map((operation) => operation.operation_id) };
}
