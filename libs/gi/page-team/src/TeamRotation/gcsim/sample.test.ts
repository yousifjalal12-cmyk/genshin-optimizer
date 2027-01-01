import { parseSample } from './sample'

it('counts particles as energy, next to energy that is added directly', () => {
  const line = (frame: number, msg: string, logs: object) => ({
    frame,
    msg,
    event: 'energy',
    char_index: 0,
    logs: { max_energy: 60, ...logs },
  })
  const s = parseSample(
    JSON.stringify({
      character_details: [{ name: 'nahida' }],
      logs: [
        line(10, 'draining energy', { pre_drain: 60, post_drain: 0 }),
        line(20, 'particle', {
          source: 'favonius-nahida',
          amt: 9.5,
          post_recovery: 9.5,
        }),
        line(30, 'adding energy', {
          source: 'weapon',
          "rec'd": 4,
          post_recovery: 13.5,
        }),
        line(40, 'particle', {
          source: 'favonius-nahida',
          amt: 5.5,
          post_recovery: 19,
        }),
      ],
    })
  )
  expect(s.energy[0].map((e) => e.energy)).toEqual([0, 9.5, 13.5, 19])
  expect(s.energySources[0]).toEqual({ 'favonius-nahida': 15, weapon: 4 })
})
