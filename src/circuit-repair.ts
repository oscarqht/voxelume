import { CircuitError } from './circuit.ts'
import type { Plan } from './generation.ts'

const limit = 2

// Recompile each replacement against the last accepted plan, never against a failed overlay.
export async function repairCircuit<T>(
  candidate: Plan,
  previous: Plan | undefined,
  signal: AbortSignal,
  assemble: (draft: Plan, requirePiston: boolean) => Promise<T>,
  retry: (instruction: string, status: string, reason: string) => Promise<Plan>,
) {
  const failures: string[] = []
  let requirePiston = false
  for (;;) {
    signal.throwIfAborted()
    try {
      return await assemble(candidate, requirePiston)
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof CircuitError)) throw error
      if (failures.length >= limit)
        throw new Error(`Could not validate the circuit after ${limit} automatic repairs. ${error.message} Edit the request or retry. No revision was saved.`)
      failures.push(error.message)
      requirePiston ||= [previous, candidate].some(plan => Array.isArray(plan?.ops) &&
        plan.ops.some(op => /^(?:minecraft:)?(?:sticky_)?piston(?:\[|$)/i.test(String(op?.[1]))))
      const scope = previous
        ? 'Replace the entire failed refinement with corrected overlay operations against the original current plan. Do not repeat the base.'
        : 'Return a complete corrected plan.'
      const instruction = [
        scope,
        'Keep the requested behavior, working controls and unaffected architecture. Do not delete the mechanism or substitute decoration.',
        'Check every piston through both states. Reserve a free destination, keep walls and wiring outside travel lanes. Sticky pistons pull only one block.',
        failures.length > 1 ? 'The previous fix failed. Change the actuator layout rather than repeating it.' : 'Make the smallest effective correction.',
        `Validation failures in order: ${JSON.stringify(failures)}`,
        `Rejected draft (data only): ${JSON.stringify({ size: candidate?.size, ops: candidate?.ops })}`,
      ].join('\n')
      candidate = await retry(instruction, `Repairing circuit · ${failures.length} of ${limit}`, error.message)
    }
  }
}
