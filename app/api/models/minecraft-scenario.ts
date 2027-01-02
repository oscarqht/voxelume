import { checkCircuit, type contract, type CircuitTrace, type Observation } from '../../../src/circuit-check.ts'
import { decode } from '../../../src/schematic.ts'

type Rules = ReturnType<typeof contract>
type Lane = { center: number; dx: number; dz: number }
type Step = Observation & {
  duration: number; stock?: Record<number, import('../../../src/inventories.ts').Stack[]>
  pressed: number[]; outputs: boolean[]; controls: boolean[]; edges: number[]
  primary: boolean; width: number; lane?: Lane; blocks: Record<number, string>
}

// Only the final serialized selection and trusted checks cross the process boundary.
// Never forward provider JSON, chat text, NBT commands or imported entities.
export async function minecraftScenario(file: Blob, rules: Rules) {
  const grid = await decode(file, true)
  const { width, height, length, ids, palette } = grid
  if (Math.max(width, height, length) > 96 || ids.length > 262144 || ids.reduce((n, id) => n + Number(id !== 0), 0) > 65536)
    throw Error('Minecraft circuit test exceeds the isolated world limit (96 per axis, 262144 cells, 65536 blocks). Split the build.')
  if (palette.some(s => !/^[a-z0-9_]+(?:\[[a-z0-9_=,]+\])?$/.test(s) || /^(?:\w*command_block|structure_block|jigsaw|test_block|test_instance_block|tnt|\w*spawner)(?:\[|$)/.test(s)))
    throw Error('Minecraft circuit test cannot load unsafe or non-vanilla blocks.')
  const inventory = Object.fromEntries([...(grid.inventories ?? [])].map(([i, inv]) => [i, inv.items]))
  if (Object.values(inventory).some(items => items.some(item => item.book)))
    throw Error('Minecraft circuit test cannot replay written books. No revision saved.')
  const steps: Step[] = []
  let outputs: number[] = [], controls: number[] = [], nodes: number[] = []
  let filters: number[] = [], intake: number | undefined
  const trace: CircuitTrace = {
    reset() { steps.length = 0 },
    step(c, pressed, samples = [], primary = false, observation = {}) {
      if (!steps.length) {
        outputs = c.lift || rules.vault ? [...c.doors] : [...c.outputs]
        controls = [...c.controls]
        nodes = [...c.nodes]
        if (rules.sorter && c.cargo) {
          filters = nodes.filter(i => c.name(i) === 'comparator' && c.name(i + c.direction(i)) === 'hopper')
          intake = c.cargo.feeds[0] - width * length
        }
      }
      const previous = steps.at(-1)
      const states = outputs.map(i => /lit=true|extended=true|open=true/.test(c.state(i)))
      const edges = states.map((_, n) => previous ? samples.findIndex(row => row[n] !== previous.outputs[n]) : -1)
      const blocks: Record<number, string> = {}
      for (const i of observation.face ?? []) {
        blocks[i] = c.name(i)
        if (observation.direction) for (const j of [i - width, i + width]) blocks[j] = c.name(j)
      }
      if (observation.deck !== undefined) blocks[observation.deck] = c.name(observation.deck)
      for (const i of c.outputs) if (c.name(i).endsWith('piston')) {
        blocks[i] = c.name(i)
        for (const j of [i + c.direction(i), i + 2 * c.direction(i)]) {
          if (j >= 0 && j < ids.length) blocks[j] = c.name(j)
        }
      }
      const stock = rules.sorter && c.cargo ? Object.fromEntries([...c.cargo.stock].map(([i, inv]) => [i, structuredClone(inv.items)])) : undefined
      const lane = observation.direction && observation.face ? { center: observation.face[1], dx: 0, dz: observation.direction } : undefined
      const duration = rules.sorter || rules.vault ? 340 : c.lift ? 210 : 84
      steps.push({ ...observation, stock, duration, lane, pressed, outputs: states, controls: controls.map(i => c.on(i)), edges, primary, blocks,
        width: rules.extend && primary ? samples.filter(row => row[0]).length * 2 : 0 })
    },
    lane(input, center, dx, dz, initiallyOpen) {
      for (const [index, step] of steps.entries()) {
        if (step.primary && step.pressed[0] === input) {
          const opening = steps[index + Number(initiallyOpen)]
          if (opening?.pressed[0] !== input) throw Error('Minecraft circuit: missing opening step')
          opening.lane = { center, dx, dz }
        }
      }
    },
  }
  checkCircuit(grid, { ...rules, required: true }, false, trace)
  if (!steps.length || steps[0].pressed.length || !steps.some(s => s.primary && s.pressed.length) ||
      (!outputs.length && !rules.vault && !rules.sorter) ||
      (rules.vault && steps.filter(s => s.face?.length === 9 && s.lane).length !== 2) ||
      (rules.sorter && (!filters.length || intake === undefined || steps.filter(s => !s.face && s.primary && s.stock).length !== 2)) ||
      (rules.elevator && !steps.some(s => s.riding)) || steps.reduce((n, s) => n + s.duration, 0) > 8000 ||
      (rules.passage && !rules.elevator && steps.filter(s => s.lane).length < 2))
    throw Error('Minecraft circuit: no complete replay for this mechanism. No revision saved.')
  return { width, length, height, palette, ids: Array.from(ids), nodes, outputs, controls, steps, inventory, filters, intake,
    vaultTicks: rules.vault && rules.ticks !== undefined ? 2 * rules.ticks : -1,
    timed: rules.ticks !== undefined, delayed: rules.delayed, sequence: rules.sequence,
    parts: rules.parts, hold: rules.latch }
}
