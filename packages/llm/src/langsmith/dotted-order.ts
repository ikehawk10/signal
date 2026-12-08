/**
 * Dotted-order helpers — always use the official LangSmith SDK formatter.
 * Do not hand-roll timestamp+id concatenation; RunTree / createRun semantics
 * require convertToDottedOrderFormat segments.
 */

import { convertToDottedOrderFormat } from "langsmith/lib/run_trees.js";

export type DottedOrderInput = {
  /** Epoch ms or ISO string (parsed to ms). */
  startTime: number | string;
  runId: string;
  /** Child execution order (RunTree increments per sibling). Default 1. */
  executionOrder?: number;
  /** Parent's dotted_order; children append `.<segment>`. */
  parentDottedOrder?: string;
};

/**
 * Build a LangSmith `dotted_order` using the SDK's `convertToDottedOrderFormat`.
 * Child orders are `parentDottedOrder + "." + segment`, matching RunTree.
 */
export function buildSdkDottedOrder(input: DottedOrderInput): string {
  const epoch =
    typeof input.startTime === "number"
      ? input.startTime
      : Date.parse(input.startTime);
  const safeEpoch = Number.isFinite(epoch) ? epoch : Date.now();
  const { dottedOrder } = convertToDottedOrderFormat(
    safeEpoch,
    input.runId,
    input.executionOrder ?? 1,
  );
  if (input.parentDottedOrder) {
    return `${input.parentDottedOrder}.${dottedOrder}`;
  }
  return dottedOrder;
}
