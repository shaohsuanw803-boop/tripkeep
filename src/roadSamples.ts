import { tr } from './language.ts'
import polyline from '@mapbox/polyline'
import type { RoadMode, RoadRoute } from './road.ts'
import type { Point } from './types.ts'
import { landmarks } from './places.ts'
import { samePoint } from './shortcuts.ts'

// Transitous / OpenStreetMap, public Melbourne landmarks, 22 December 2026.
// https://transitous.org/sources/ · https://www.openstreetmap.org/copyright
// Precision 6 with consecutive duplicate vertices removed. No time-of-day or user data.
const samples = {
  car: {
    distance: 2984,
    duration: 262,
    streets: ['Spencer Street', 'Peel Street', 'Grattan Street'],
    points:
      'lefcgAylgnsGsh@|Qk@R}Af@iAb@qC`AgBn@kBp@gq@xU{@ZmAb@iBl@{o@bWgAb@wBx@mDpAkDjAuKzDif@fQq]dMsOrFcBj@qAh@gBn@}Al@u@Tu@Za@LUHeA`@_Cv@QFs@TcEvA_IdCuDhAwIhC}ExA{FrBwDpAkA`@yBz@_Bl@si@hSwJpDuBx@cFdBiC|@mTtH}CpAgBz@_IxDm@ZeCrA{DrBwAuF{@yD_CsKk@}Ce@_DaAkG}HuXaFkRkL{a@_FyRSy@u@eD{AcIaAuEUeAG[oGs\\}Jcg@}AqDm@}Bm@kCuA_H]mBuImb@]cBUmAOy@mByJqCsOi@cFKm@_Ci@gBYqFg@aW_CcJ}@sLiAwMqAsD]}NwAcQwA{Iy@uFe@mGk@}@KkBMeBO}@GkAM}BS_@GiDu@kD_@a^mDkGo@{VcCyf@qDaDY}C_@iDc@sAYaCe@cDg@wYwC}g@sF_U_CyEc@kFk@gE_@yHw@{BUkIw@mAKmAQe@ImAYi@Qe@QaBq@i@Wo@[CCs@_@WO_@Wi@c@q@k@q@q@e@g@c@e@_@i@U_@c@w@g@eAqBaFEKCGCOCQm@o@u@s@q@g@o@c@e@W_@OYIYG_@Ga@E_k@{Ce@EaAIqAKkCSZ}EHmAHgAh@wHd@uGPuClBw^lAkUBWLuANkB`@qENeB|Bsc@Bk@PsGb@aMRuDdAqSL}Bx@wORoD@WLyBFoAd@}Ed@yEFeA@ULwBLsCVuEXoFPmDFeAPcD|@{PAkACaGFkAX_FTeEJsBL{BJuBB_@VkFLmCD}@pAuWSoF@]',
  },
  walk: {
    distance: 3001,
    duration: 2485,
    streets: ['Galleria Arcade', 'Strand Arcade'],
    points:
      '|wfcgAclensGl`@uYg@qAn@a@uDwJm@}AzAcADE`@WyB{MyNhDeAj@gAgGs@}DkGrB[_BUkAUmASkAQ{@[}Aa@yBeFuVa_@}nBa@{BiCeGeAoDi@mAqIid@q@uDgDcQk@_DKc@kG{\\wCqO{DuS_@uBMy@SeAO_AMs@O{@g@wCu@eAuFoYOw@uEiVyHea@iFuYoD{TuAh@}@Vs@eDyAeH_@cBkCwNaFoXkJue@aDcPu@_AeDwPWFsE|AOw@iF`BoJkD_AuEUiAwG~BoRhHMo@_@eBa@mBUaA_@eBYqAMs@g@RcCv@[JWJcDjAeDlAwUtI{EfBaKvDyCfAwBv@_Bd@oUnIQ}@wF}KwLuUoBeK_A^oEsUwO`GiNzFuq@tUuDrAgRbGcErA_DbAwEcG{AmBoHaNsGwLg@aAaAqBmCeFu@V}@tAWJ}Af@mAb@IBq@TYJiA^{@Xa@N]g@sCbAaA\\qR~Ge@Nk@R{WnJ}@Z_Cx@kDrBqInCm`@~MyDlAkAb@g@bAaGxBgBl@s@V_@N{ANqDJgAImDSkAIsAKo@C[CcAMcLeAo@Ga@Gy@KOCqCYiBQqAQ_@GEOma@eEeKeAqO}A}\\iDsHs@{JaAe@A_CW}C[yBUk@EcJcAk@E{SoBs@Ioa@iEi@EeAMkAKeAKqQeBaNoAwI{@{Y{CkGg@oGk@oAHyAOoAMg@e@sUuBwKiA{`@}Di@Ji@EiAMmD[aAIIAgAKw@bOYjFw@KU?',
  },
  central: {
    distance: 1227,
    duration: 1018,
    streets: ['Entrance/Exit 1 - Swanston Street'],
    points:
      'lmvbgAe`ynsGuAaHhA_@pC_AyBaLODu@VK|DqD}HmEaAwAh@}BLScAw@_BkDeRAeB]aBUiAWsAqR~Ge@Nk@R{WnJ}@Z_Cx@kDrBqInCm`@~MyDlAkAb@g@bAaGxBgBl@s@V_@N{ANqDJgAImDSkAIsAKo@C[CcAMcLeAo@Ga@Gy@KOCqCYiBQqAQ_@GEOma@eEeKeAqO}A}\\iDsHs@{JaAe@A_CW}C[yBUk@EcJcAk@E{SoBs@Ioa@iEi@EeAMkAKeAKqQeBaNoAwI{@{Y{CkGg@oGk@oAHyAOoAMg@e@sUuBwKiA{`@}Di@Ji@EiAMmD[aAIIAgAKw@bOYjFw@KU?',
  },
}

const [cross, campus] = landmarks
const central = { name: 'Melbourne Central Station', lat: -37.80994, lon: 144.9626 }
// The original transit demo marks a different entrance and platform at Southern Cross.
const stationPins = [
  { ...cross, lat: -37.81929, lon: 144.95451 },
  { ...cross, lat: -37.81875, lon: 144.95232 },
]

export function isDemoCross(from: Point) {
  return (
    samePoint(from, cross) ||
    (from.name === cross.name && stationPins.some((pin) => samePoint(from, pin)))
  )
}
export function roadSample(from: Point, to: Point, mode: RoadMode): RoadRoute {
  const isCross = isDemoCross(from)
  const isCentral = samePoint(from, central)
  if (!samePoint(to, campus) || (!isCross && !isCentral))
    throw new Error(
      tr(
        'No demo for this route. Try Southern Cross to the University of Melbourne.',
        '没有这段路的演示样本。可试试从 Southern Cross 到墨尔本大学。',
      ),
    )
  if (isCentral && mode !== 'walk')
    throw new Error(
      tr(
        'The Melbourne Central to University of Melbourne demo is walking only.',
        '从 Melbourne Central 到墨尔本大学只有步行样本。',
      ),
    )
  const sample = isCentral ? samples.central : samples[mode]
  const path: RoadRoute['path'] = polyline.decode(sample.points, 6).map(([lat, lon]) => [lon, lat])
  return {
    from: { ...from },
    to: { ...to },
    mode,
    path,
    duration: sample.duration,
    distance: sample.distance,
    streets: [...sample.streets],
  }
}
