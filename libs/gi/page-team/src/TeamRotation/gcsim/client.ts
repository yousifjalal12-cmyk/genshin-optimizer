/**
 * Talks to the gcsim engine running in a Web Worker
 * (assets/gcsim/gcsim.worker.js + main.wasm, built by scripts-build-gcsim.sh).
 */
type Pending = {
  resolve: (data: string) => void
  reject: (err: Error) => void
  onProgress?: (p: number) => void
}

let worker: Worker | undefined
let seq = 0
const pending = new Map<number, Pending>()

function getWorker(): Worker {
  if (worker) return worker
  // GO is served with base '' and a HashRouter: assets live next to index.html
  worker = new Worker(new URL('assets/gcsim/gcsim.worker.js', document.baseURI))
  worker.onmessage = (e: MessageEvent) => {
    const { id, ok, data, error, progress } = e.data as {
      id: number
      ok?: boolean
      data?: string
      error?: string
      progress?: number
    }
    const p = pending.get(id)
    if (!p) return
    if (progress !== undefined) {
      p.onProgress?.(progress)
      return
    }
    pending.delete(id)
    if (ok) p.resolve(data ?? '')
    else p.reject(new Error(error ?? 'gcsim error'))
  }
  worker.onerror = (e) => {
    for (const p of pending.values())
      p.reject(new Error(e.message || 'gcsim worker failed to load'))
    pending.clear()
    worker?.terminate()
    worker = undefined
  }
  return worker
}

function call(
  type: 'validate' | 'sample' | 'run',
  payload: Record<string, unknown>,
  onProgress?: (p: number) => void
): Promise<string> {
  const id = ++seq
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress })
    getWorker().postMessage({ id, type, ...payload })
  })
}

export const gcsimValidate = (cfg: string) => call('validate', { cfg })
export const gcsimSample = (cfg: string, seed: string) =>
  call('sample', { cfg, seed })
export const gcsimRun = (
  cfg: string,
  iterations: number,
  onProgress?: (p: number) => void
) => call('run', { cfg, iterations }, onProgress)
