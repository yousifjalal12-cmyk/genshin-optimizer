import type { RotationDoc } from '../types'
import { gcsimSample } from './client'
import { buildConfig, type GcTeam, simulatedSteps } from './config'
import { type ParsedSample, parseSample } from './sample'

/** the step gcsim refused: the run ends there */
export interface RefusedStep {
  /** index in doc.steps */
  index: number
  loop: number
  message: string
}
/** what gcsim's message means for the player (texts: refusal.*) */
export type Refusal =
  | 'airborne'
  | 'needsAttack'
  | 'points'
  | 'missing'
  | 'state'
export function refusalOf(message: string): Refusal {
  if (/not implemented|isn't implemented/i.test(message)) return 'missing'
  if (/plunge/i.test(message)) return 'airborne'
  if (/attack right before charge/i.test(message)) return 'needsAttack'
  if (/points|dew|decode/i.test(message)) return 'points'
  return 'state'
}

export interface SampleRun {
  sample: ParsedSample
  refused?: RefusedStep
}

/**
 * One logged run of the rotation. gcsim ends the whole simulation at an action it refuses and does
 * not say where, so the steps before it are found by simulating shorter and shorter lists.
 */
export async function runSample(
  doc: RotationDoc,
  team: GcTeam,
  cancelled: () => boolean = () => false,
  simulate: (cfg: string, seed: string) => Promise<string> = gcsimSample
): Promise<SampleRun> {
  const seed = doc.seed || '1'
  const run = (first?: number) =>
    simulate(buildConfig(doc, team, { marks: true, first }), seed)
  try {
    return { sample: parseSample(await run()) }
  } catch (e) {
    const steps = simulatedSteps(doc, team)
    let works = 0
    let fails = steps.length * Math.max(1, Math.round(doc.rotations || 1))
    // without any step it is the gear or a setting that gcsim refuses
    let raw = await run(0).catch(() => {
      throw e
    })
    while (fails - works > 1 && !cancelled()) {
      const n = (works + fails) >> 1
      try {
        raw = await run(n)
        works = n
      } catch {
        fails = n
      }
    }
    return {
      sample: parseSample(raw),
      refused: {
        index: steps[works % steps.length],
        loop: Math.floor(works / steps.length),
        message: (e as Error).message,
      },
    }
  }
}
