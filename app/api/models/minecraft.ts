import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { CircuitError } from '../../../src/circuit.ts'
import type { contract } from '../../../src/circuit-check.ts'
import { minecraftScenario } from './minecraft-scenario.ts'

const digest = '98ab064389a8b34d48ac3d4c5ed858dd9433d0dfd1a12e1cbbda916448d92994'
const setup = 'Minecraft circuit test unavailable. Check JDK 25 and the official 26.1 server jar (docs/redstone.md), then continue repair.'

async function java(cwd: string, args: string[], signal: AbortSignal) {
  signal.throwIfAborted()
  const brew = '/opt/homebrew/opt/openjdk@25/bin/java'
  const bin = process.env.VOXELUME_JAVA || (existsSync(brew) ? brew : 'java')
  // No shell, credentials, inherited JVM options, network listener or shared world.
  const child = spawn(bin, ['-Xmx960m', '-XX:ActiveProcessorCount=3', '-Djava.awt.headless=true', ...args], {
    cwd, env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH, HOME: cwd, TMPDIR: cwd, SystemRoot: process.env.SystemRoot }, stdio: 'ignore',
  })
  const stop = () => { child.kill('SIGKILL') }
  signal.addEventListener('abort', stop, { once: true })
  try {
    await new Promise<void>((ok, fail) => {
      child.once('error', () => fail(Error(setup)))
      child.once('close', code => code === 0 ? ok() : fail(Error(setup)))
    })
  } finally {
    signal.removeEventListener('abort', stop)
    signal.throwIfAborted()
  }
}

// A partial or inconsistent result is infrastructure failure, not a repair prompt.
export function minecraftVerdict(raw: string, steps: { duration: number }[]) {
  let result
  try { result = JSON.parse(raw) } catch { throw Error(setup) }
  const { completed, ticks, fault } = result ?? {}
  if (!steps.length || !Number.isSafeInteger(completed) || completed < 0 || completed > steps.length ||
      !Number.isSafeInteger(ticks) || ticks < 0) throw Error(setup)
  const elapsed = steps.slice(0, completed).reduce((sum, step) => sum + step.duration, 0)
  if (completed < steps.length) {
    const within = ticks - elapsed
    if (within < 0 || within > steps[completed].duration || typeof fault !== 'string' ||
        !fault.startsWith(`step ${completed} tick ${within} `) || !fault.includes('; observed ')) throw Error(setup)
    throw new CircuitError(`Minecraft Java 26.1 circuit: ${fault.slice(0, 400)}`)
  }
  if (fault !== undefined || ticks !== elapsed) throw Error(setup)
  return `Minecraft Java 26.1 · ${completed} checks · ${ticks} game ticks`
}

// One JVM per worker. Queue time counts against the same hard deadline.
let busy = false
async function runMinecraft(scenario: Awaited<ReturnType<typeof minecraftScenario>>, signal: AbortSignal) {
  signal.throwIfAborted()
  const timeout = AbortSignal.timeout(90_000)
  const bounded = AbortSignal.any([signal, timeout])
  const jar = resolve(process.env.VOXELUME_MINECRAFT_JAR || '.voxelume/gametest-26.1/server.jar')
  let dir: string | undefined
  let acquired = false
  try {
    while (busy) await pause(100, undefined, { signal: bounded })
    bounded.throwIfAborted()
    busy = acquired = true
    dir = await mkdtemp(join(tmpdir(), 'voxelume-circuit-'))
    const bundled = join(dir, 'server.jar')
    await copyFile(jar, bundled)
    const hash = createHash('sha256')
    for await (const data of createReadStream(bundled, { signal: bounded })) hash.update(data)
    if (hash.digest('hex') !== digest) throw Error(setup)
    // Unpack only the official, pinned dependencies into this attempt's private directory.
    await java(dir, ['-DbundlerMainClass=net.minecraft.gametest.Main', '-jar', bundled, '--help'], bounded)
    const jars = (await readdir(dir, { recursive: true })).filter(f => f !== 'server.jar' && f.endsWith('.jar')).sort()
    await writeFile(join(dir, 'scenario.json'), JSON.stringify(scenario), { signal: bounded })
    await java(dir, ['-cp', jars.join(delimiter), resolve('scripts/CircuitServer.java')], bounded)
    const result = await readFile(join(dir, 'result.json'), 'utf8')
    bounded.throwIfAborted()
    return minecraftVerdict(result, scenario.steps)
  } catch (error) {
    signal.throwIfAborted()
    if (timeout.aborted) throw Error('Minecraft circuit test timed out after 90 seconds. No revision saved. Retry or split the build.')
    if (error instanceof CircuitError) throw error
    throw Error(setup)
  } finally {
    if (acquired) busy = false
    if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 2 })
  }
}

export const minecraft = {
  async verify(file: Blob, rules: ReturnType<typeof contract>, signal: AbortSignal) {
    signal.throwIfAborted()
    return runMinecraft(await minecraftScenario(file, rules), signal)
  },
}
