/**
 * Runs many short simulations at the same time: Web Workers that share one
 * compiled copy of the engine (`optEval` in assets/gcsim/gcsim.worker.js).
 */
import type { SimMember, Simulate } from './search'

interface EvalResult {
  /** per seed, enemy and member */
  damage: number[][][]
  /** per seed */
  frames: number[]
  /** per member: base HP, ATK, DEF, and Energy Recharge at the start */
  base: number[][]
}
export interface Pool {
  size: number
  evaluate: (
    header: string,
    firstSeed: number,
    seeds: number
  ) => Promise<EvalResult>
  /** ends the engines; simulations that did not finish are rejected */
  close: () => void
}

/** how many engines this device can run at once */
export function poolSize(threads: number): number {
  const { hardwareConcurrency, deviceMemory } = navigator as Navigator & {
    /** GB, Chrome only */
    deviceMemory?: number
  }
  // one thread stays free for the page
  const cpu = Math.max(1, Math.min(threads, (hardwareConcurrency || 4) - 1))
  return deviceMemory && deviceMemory < 4 ? Math.min(cpu, 2) : cpu
}

async function compileEngine(): Promise<WebAssembly.Module> {
  const load = () =>
    fetch(new URL('assets/gcsim/main.wasm', document.baseURI), {
      cache: 'no-cache',
    })
  try {
    return await WebAssembly.compileStreaming(load())
  } catch {
    return WebAssembly.compile(await (await load()).arrayBuffer())
  }
}

interface Job {
  message: Record<string, unknown>
  resolve: (data: string) => void
  reject: (e: Error) => void
}

/** `cfg`: the config whose actions every simulation plays */
export async function openPool(size: number, cfg: string): Promise<Pool> {
  const module = await compileEngine()
  const url = new URL('assets/gcsim/gcsim.worker.js', document.baseURI)
  const queue: Job[] = []
  const idle: Worker[] = []
  const running = new Map<Worker, Job>()
  const workers = new Set<Worker>()

  const give = (w: Worker, job: Job) => {
    running.set(w, job)
    w.postMessage(job.message)
  }
  const next = () => {
    while (idle.length && queue.length) give(idle.pop()!, queue.shift()!)
  }
  const drop = (w: Worker, e: Error) => {
    w.terminate()
    workers.delete(w)
    if (idle.includes(w)) idle.splice(idle.indexOf(w), 1)
    const job = running.get(w)
    running.delete(w)
    job?.reject(e)
    if (!workers.size) for (const q of queue.splice(0)) q.reject(e)
  }
  const open = () => {
    const w = new Worker(url, { name: 'optimizer' })
    workers.add(w)
    w.onmessage = ({ data }) => {
      const job = running.get(w)
      running.delete(w)
      idle.push(w)
      if (data.ok) job?.resolve(data.data)
      else job?.reject(new Error(data.error))
      next()
    }
    w.onerror = (e) =>
      drop(w, new Error(e.message || 'gcsim worker failed to load'))
    return new Promise<string>((resolve, reject) =>
      give(w, {
        message: { type: 'open', module, cfg },
        resolve,
        reject: (e) => {
          drop(w, e)
          reject(e)
        },
      })
    )
  }
  const close = () => {
    for (const w of [...workers]) drop(w, new Error('stopped'))
  }

  const started = await Promise.allSettled(Array.from({ length: size }, open))
  if (!workers.size) {
    const failed = started.find((r) => r.status === 'rejected')
    throw failed?.reason ?? new Error('gcsim worker failed to load')
  }
  return {
    size: workers.size,
    close,
    evaluate: (header, first, seeds) =>
      new Promise<string>((resolve, reject) => {
        if (!workers.size) return reject(new Error('stopped'))
        queue.push({
          message: { type: 'eval', header, first, seeds },
          resolve,
          reject,
        })
        next()
      }).then((data) => JSON.parse(data) as EvalResult),
  }
}

/** seeds per message: small enough to spread one team over several workers */
const CHUNK = 4
export const poolSimulator =
  (
    evaluate: Pool['evaluate'],
    header: (team: SimMember[]) => string
  ): Simulate =>
  async (team, firstSeed, seeds) => {
    const h = header(team)
    const parts: Promise<EvalResult>[] = []
    for (let k = 0; k < seeds; k += CHUNK)
      parts.push(evaluate(h, firstSeed + k, Math.min(CHUNK, seeds - k)))
    const rs = await Promise.all(parts)
    return {
      // the first enemy only, like the DPS of the Run button
      dps: rs.flatMap((r) =>
        r.damage.map((enemies, i) =>
          enemies[0].map((x) => (x * 60) / r.frames[i])
        )
      ),
      base: rs[0].base,
    }
  }
