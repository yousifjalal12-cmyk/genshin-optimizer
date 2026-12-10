/* global Go, importScripts, validateConfig, sample, initializeWorker, simulate, initializeAggregator, aggregate, flush */
// Runs the gcsim engine (https://github.com/genshinsim/gcsim, MIT) inside a Web Worker.
// Protocol: postMessage({ id, type: 'validate' | 'sample' | 'run', cfg, seed?, iterations? })
//   -> { id, ok: true, data } | { id, ok: false, error } | { id, progress } (during 'run')
importScripts('./wasm_exec.js')

let go
const start = async () => {
  go = new Go()
  const url = new URL('./main.wasm', self.location.href)
  let result
  try {
    result = await WebAssembly.instantiateStreaming(fetch(url), go.importObject)
  } catch {
    const buf = await (await fetch(url)).arrayBuffer()
    result = await WebAssembly.instantiate(buf, go.importObject)
  }
  go.run(result.instance)
}
let ready = start()
// a Go panic (or out of memory) ends the program: start a fresh one for the next request
const alive = async () => {
  await ready
  if (go.exited) {
    ready = start()
    await ready
  }
}

const errorOf = (out) => {
  if (typeof out !== 'string' || !out.startsWith('{"error"')) return undefined
  try {
    return JSON.parse(out).error
  } catch {
    return out
  }
}

self.onmessage = async (e) => {
  const { id, type, cfg, seed, iterations } = e.data
  try {
    await alive()
    if (type === 'validate') {
      const out = validateConfig(cfg)
      const err = errorOf(out)
      return self.postMessage(
        err ? { id, ok: false, error: err } : { id, ok: true, data: out }
      )
    }
    if (type === 'sample') {
      const out = sample(cfg, String(seed ?? '0'))
      const err =
        typeof out !== 'string'
          ? 'gcsim stopped unexpectedly (engine restarted)'
          : errorOf(out)
      return self.postMessage(
        err ? { id, ok: false, error: err } : { id, ok: true, data: out }
      )
    }
    if (type === 'run') {
      let out = initializeAggregator(cfg)
      let err = errorOf(out)
      if (err) return self.postMessage({ id, ok: false, error: err })
      out = initializeWorker(cfg)
      err = out ? errorOf(out) : undefined
      if (err) return self.postMessage({ id, ok: false, error: err })
      const n = Math.max(1, iterations | 0)
      for (let i = 0; i < n; i++) {
        const r = simulate()
        err = errorOf(r)
        if (err) return self.postMessage({ id, ok: false, error: err })
        aggregate(r)
        if (i % 10 === 9) self.postMessage({ id, progress: (i + 1) / n })
      }
      const f = flush()
      err = errorOf(f)
      if (err) return self.postMessage({ id, ok: false, error: err })
      return self.postMessage({ id, ok: true, data: f.result })
    }
    self.postMessage({ id, ok: false, error: `unknown request ${type}` })
  } catch (ex) {
    self.postMessage({
      id,
      ok: false,
      error: String(ex?.message ? ex.message : ex),
    })
  }
}
