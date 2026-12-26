// Tram 58 at Flagstaff → Melbourne Zoo. Identifiers come from a public schedule.
// All predictions are synthetic and the caller controls the clock.
import bindings from 'gtfs-realtime-bindings'
const rt = bindings.transit_realtime
const gtfs = '03-58--11-UL-149434945'
const source = 'au-vic-Transport-Victoria-metro-trams_'
const tripId = '20261225_15:19_' + source + gtfs
export const now = Date.parse('2026-12-25T04:45:00Z')
export const depart = Date.parse('2026-12-25T04:57:00Z')
export const arrive = Date.parse('2026-12-25T05:10:00Z')
const a = {
  name: '7-Flagstaff Station/William St',
  lat: -37.81203,
  lon: 144.95651,
  stopId: source + '18201',
  scheduledDeparture: new Date(depart).toISOString(),
}
const b = {
  name: '26-Melbourne Zoo/Royal Park',
  lat: -37.78243,
  lon: 144.94925,
  stopId: source + '18546',
  scheduledArrival: new Date(arrive).toISOString(),
}
export const tram = {
  mode: 'TRAM',
  routeShortName: '58',
  headsign: 'West Coburg',
  tripId,
  from: a,
  to: b,
  startTime: a.scheduledDeparture,
  endTime: b.scheduledArrival,
  scheduledStartTime: a.scheduledDeparture,
  scheduledEndTime: b.scheduledArrival,
}

export function tripFeed(clock, { tripId, startTime, board, alight, departure, arrival, age = 15 }) {
  const msg = rt.FeedMessage.create({
    header: { gtfsRealtimeVersion: '2.0', timestamp: Math.floor(clock / 1000) - age },
    entity: [
      {
        id: tripId,
        tripUpdate: {
          trip: { tripId, startDate: '20261225', startTime },
          stopTimeUpdate: [
            { stopId: board, stopSequence: 10, departure: { time: departure / 1000 } },
            { stopId: alight, stopSequence: 20, arrival: { time: arrival / 1000 } },
          ],
        },
      },
    ],
  })
  return new Response(Uint8Array.from(rt.FeedMessage.encode(msg).finish()))
}
export function tramFeed(clock, departureMinutes, arrivalMinutes, age = 15) {
  return tripFeed(clock, {
    tripId: gtfs,
    startTime: '15:19:00',
    board: '18201',
    alight: '18546',
    departure: depart + departureMinutes * 60000,
    arrival: arrive + arrivalMinutes * 60000,
    age,
  })
}
