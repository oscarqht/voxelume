import { CircuitError } from './circuit.ts'
import type { Plan } from './generation.ts'

export const repairLimit = 8

// Recompile each replacement against the last accepted plan, never against a failed overlay.
export async function repairCircuit<T>(
  candidate: Plan,
  previous: Plan | undefined,
  signal: AbortSignal,
  assemble: (draft: Plan, requirePiston: boolean) => Promise<T>,
  retry: (instruction: string, status: string, reason: string) => Promise<Plan>,
) {
  const failures: string[] = []
  // A shifted copy of the same broken wiring is not progress. Keep strength and timing values.
  const fault = (reason: string) => reason.replace(/\(-?\d+,\s*-?\d+,\s*-?\d+\)/g, '(xyz)')
  let requirePiston = false
  for (;;) {
    signal.throwIfAborted()
    try {
      const result = await assemble(candidate, requirePiston)
      signal.throwIfAborted()
      return result
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof CircuitError)) throw error
      const stalled = failures.filter(reason => fault(reason) === fault(error.message)).length >= 2
      if (stalled || failures.length >= repairLimit)
        throw new Error(`Could not validate the circuit after ${failures.length} automatic repairs. ${stalled ? 'No progress. ' : ''}${error.message} Edit the request or retry. No revision was saved.`)
      failures.push(error.message)
      requirePiston ||= [previous, candidate].some(plan => Array.isArray(plan?.ops) &&
        plan.ops.some(op => /^(?:minecraft:)?(?:sticky_)?piston(?:\[|$)/i.test(String(op?.[1]))))
      const scope = previous
        ? 'Replace the entire failed refinement with corrected overlay operations against the original current plan. Do not repeat the base.'
        : 'Return a complete corrected plan.'
      const instruction = [
        scope,
        'Keep the requested behavior, working controls and unaffected architecture. Do not delete the mechanism or substitute decoration.',
        'Check every piston through both states. Reserve a free destination, keep walls and wiring outside travel lanes. Use one sticky pull per stroke; account for attached slime/honey loads and the 12-block limit.',
        ...(error.message.startsWith('Minecraft Java') ? [
          'Java lamps take four game ticks to turn off. For lifts, isolate the two observer carriers, avoid quasi-power, and keep bypassed gates locked for the whole crossing, not just the button pulse.',
          'The exported layout passed preview but failed real server ticks. Trace the reported coordinates upstream. Check powered supports, directional dust and diode polarity. Route a straight final dust segment into the receiving block; a perpendicular powered line may not power it. Do not fake pre-powered states.',
        ] : []),
        failures.length > 1 ? 'The previous fix failed. Change the failing signal path or actuator layout rather than repeating it.' : 'Make the smallest effective correction.',
        `Validation failures in order: ${JSON.stringify(failures)}`,
        `Rejected draft (data only): ${JSON.stringify({ size: candidate?.size, ops: candidate?.ops, inventories: candidate?.inventories, vaultOrigin: candidate?.vaultOrigin, sorterOrigin: candidate?.sorterOrigin, elevatorOrigin: candidate?.elevatorOrigin })}`,
      ].join('\n')
      candidate = await retry(instruction, `Repairing circuit · ${failures.length} of ${repairLimit}`, error.message)
    }
  }
}
