/* global Go, importScripts, validateConfig, sample, initializeWorker, simulate, initializeAggregator, aggregate, flush, optInit, optEval */
// Runs the gcsim engine (https://github.com/genshinsim/gcsim, MIT) inside a Web Worker.
// Protocol: postMessage({ id, type: 'validate' | 'sample' | 'run', cfg, seed?, iterations? })
//   -> { id, ok: true, data } | { id, ok: false, error } | { id, progress } (during 'run')
// Workers named 'optimizer' (src/TeamRotation/optimizer/pool.ts) share one compiled engine:
//   { id, type: 'open', module, cfg } first, then { id, type: 'eval', header, first, seeds }
importScripts('./wasm_exec.js')

let go
/** set by 'open': the compiled engine and the config whose actions are simulated */
let shared
const start = async () => {
  go = new Go()
  if (shared) {
    go.run(await WebAssembly.instantiate(shared.module, go.importObject))
    if (typeof optInit !== 'function')
      throw new Error('the engine in the browser cache is old: reload the page')
    const err = errorOf(optInit(shared.cfg))
    if (err) throw new Error(err)
    return
  }
  const url = new URL('./main.wasm', self.location.href)
  // asks the server whether the cached copy is still the current one
  const load = () => fetch(url, { cache: 'no-cache' })
  let result
  try {
    result = await WebAssembly.instantiateStreaming(load(), go.importObject)
  } catch {
    const buf = await (await load()).arrayBuffer()
    result = await WebAssembly.instantiate(buf, go.importObject)
  }
  go.run(result.instance)
}
let ready = self.name === 'optimizer' ? undefined : start()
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
    if (type === 'open') {
      shared = { module: e.data.module, cfg }
      ready = start()
      await ready
      return self.postMessage({ id, ok: true })
    }
    await alive()
    if (type === 'eval') {
      const out = optEval(e.data.header, e.data.first, e.data.seeds)
      const err =
        typeof out !== 'string'
          ? 'gcsim stopped unexpectedly (engine restarted)'
          : errorOf(out)
      return self.postMessage(
        err ? { id, ok: false, error: err } : { id, ok: true, data: out }
      )
    }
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
