import assert from 'node:assert/strict'
import test from 'node:test'
import { validVicRide } from '../src/serviceIdentity.ts'
import { parseRide } from '../server/victoria.ts'

const tram = 'au-vic-Transport-Victoria-metro-trams'
const train = 'au-vic-Transport-Victoria-metro-trains'
const bus = 'au-vic-Transport-Victoria-myki-buses'
const regional = 'au-vic-Transport-Victoria-regional-trains'
const start = Date.parse('2026-12-23T08:25:00+11:00')
const ride = {
  mode: 'tram',
  tripId: '20261223_08:00_' + tram + '__58_123',
  fromId: tram + '_stop_A',
  toId: tram + '_stop_B',
  start,
  end: start + 600_000,
}

test('reject unusable raw identifiers even under a valid Victoria source tag', () => {
  for (const parts of [
    { fromId: tram + '_unknown' },
    { toId: tram + '_null' },
    { tripId: '20261223_08:00_' + tram + '_-' },
    { toId: tram + '_stop\u200bB' },
  ]) {
    assert.equal(validVicRide({ ...ride, ...parts }), false)
    assert.equal(parseRide({ index: 1, ...ride, ...parts }), undefined)
  }
})

test('the four supported feeds agree with the server and keep underscores in raw IDs', () => {
  for (const [tag, mode, feed] of [
    [tram, 'tram', 'tram'],
    [train, 'train', 'metro'],
    [bus, 'bus', 'bus'],
    [regional, 'train', 'vline'],
  ]) {
    const current = {
      ...ride,
      mode,
      tripId: ride.tripId.replace(tram, tag),
      fromId: ride.fromId.replace(tram, tag),
      toId: ride.toId.replace(tram, tag),
    }
    assert.equal(validVicRide(current), true)
    assert.deepEqual(parseRide({ ...current, index: 5 }), {
      index: 5,
      mode,
      feed,
      tripId: '_58_123',
      fromId: 'stop_A',
      toId: 'stop_B',
      start,
      end: ride.end,
      startDate: '20261223',
      startTime: '08:00',
    })
  }
})

test('Melbourne service day supports 25:xx and ordinary overnight trips in either season', () => {
  for (const [date, hour, planned] of [
    ['20261222', '25:05', '2026-12-23T01:15:00+11:00'],
    ['20260630', '25:05', '2026-07-01T01:15:00+10:00'],
    ['20261222', '23:59', '2026-12-23T00:08:00+11:00'],
    ['20261004', '04:00', '2026-10-04T04:00:00+11:00'],
    ['20260405', '04:00', '2026-04-05T04:00:00+10:00'],
    ['20280229', '08:00', '2028-02-29T08:25:00+11:00'],
  ]) {
    const boarding = Date.parse(planned)
    const current = {
      ...ride,
      tripId: date + '_' + hour + '_' + tram + '_58',
      start: boarding,
      end: boarding + 600_000,
    }
    assert.equal(validVicRide(current), true, current.tripId)
    assert.equal(parseRide({ index: 0, ...current })?.startTime, hour)
  }
})

test('reject mixed tags, wrong modes, malformed or identical stops and non-official IDs', () => {
  for (const parts of [
    { mode: 'train' },
    { mode: 'walk' },
    { mode: 'TRAM' },
    { tripId: ride.tripId.replace(tram, bus) },
    { fromId: bus + '_stop_A' },
    { toId: train + '_stop_B' },
    { fromId: ride.toId },
    { fromId: tram + '_' },
    { toId: 'stop_B' },
    { fromId: tram + '-changed_stop_A' },
    { toId: ' ' + ride.toId },
    { fromId: 'demo-from' },
    { tripId: 'demo-58' },
    { tripId: '' },
    { tripId: '   ' },
    { tripId: '20261223_08:00_' + tram + '_' },
    { tripId: ride.tripId + '\n' },
    { tripId: ride.tripId + 'x'.repeat(512) },
    { tripId: ride.tripId.replace(tram, 'au-vic-Transport-Victoria-regional-buses') },
  ]) {
    assert.equal(validVicRide({ ...ride, ...parts }), false, JSON.stringify(parts))
    assert.equal(parseRide({ index: 0, ...ride, ...parts }), undefined)
  }
})

test('reject an otherwise identical trip from another service day or an impossible time', () => {
  for (const prefix of [
    '20261222_08:00',
    '20261224_08:00',
    '20260229_08:00',
    '20261223_08:60',
    '20261223_09:00',
    '20261223_8:00',
    '20261223_08:00:00',
    '20261223_25:00',
  ]) {
    const current = { ...ride, tripId: prefix + '_' + tram + '__58_123' }
    assert.equal(validVicRide(current), false, prefix)
    assert.equal(parseRide({ index: 0, ...current }), undefined)
  }
  for (const parts of [
    { start: NaN },
    { start: start + 0.5 },
    { end: Infinity },
    { end: start },
    { end: start - 1 },
    { start: 0 },
    { end: start + 86_400_000 },
  ]) {
    assert.equal(validVicRide({ ...ride, ...parts }), false)
  }
})
