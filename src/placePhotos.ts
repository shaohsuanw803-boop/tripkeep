// Only exact OSM features have a photo. These are locally served, unmodified
// Wikimedia Commons thumbnails. Each file keeps its own terms and credit even
// when displayed with a cropped viewport. The original title is in its source URL.
import market from './data/place-photos/market.jpg?url'
import zoo from './data/place-photos/zoo.jpg?url'
import aquarium from './data/place-photos/aquarium.jpg?url'
import stKilda from './data/place-photos/stKilda.jpg?url'
import museum from './data/place-photos/museum.jpg?url'
import gardens from './data/place-photos/gardens.jpg?url'
import library from './data/place-photos/library.jpg?url'
import luna from './data/place-photos/luna.jpg?url'
import gallery from './data/place-photos/gallery.jpg?url'
import mcg from './data/place-photos/mcg.jpg?url'

export type PlacePhoto = {
  src: string
  author: string
  license: string
  licenseURL: string
  source: string
  alt: [string, string]
}

export const photos: Record<string, PlacePhoto> = {
  'way/113434071': {
    src: market,
    author: 'S3074865',
    license: 'Public domain',
    licenseURL:
      'https://commons.wikimedia.org/wiki/File:Queen_Victoria_Market,_Melbourne_shed_B.jpg#Licensing',
    source: 'https://commons.wikimedia.org/wiki/File:Queen_Victoria_Market,_Melbourne_shed_B.jpg',
    alt: ['Shed B at Queen Victoria Market', '维多利亚女王市场的 B 区'],
  },
  'way/1364444691': {
    src: zoo,
    author: 'David Hearle',
    license: 'CC BY 2.0',
    licenseURL: 'https://creativecommons.org/licenses/by/2.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Melbourne_Zoo,_Victoria,_Australia_-22Jan2011.jpg',
    alt: ['The rail entrance at Melbourne Zoo', '墨尔本动物园靠近火车站的入口'],
  },
  'way/27086581': {
    src: aquarium,
    author: 'Onmaditque',
    license: 'CC BY 4.0',
    licenseURL: 'https://creativecommons.org/licenses/by/4.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Sea_Life_Melbourne_Aquarium.jpg',
    alt: ['SEA LIFE Melbourne Aquarium seen from the Yarra River', '从雅拉河望向墨尔本水族馆'],
  },
  'way/45028406': {
    src: stKilda,
    author: 'Riyadawn',
    license: 'CC BY-SA 4.0',
    licenseURL: 'https://creativecommons.org/licenses/by-sa/4.0/',
    source: 'https://commons.wikimedia.org/wiki/File:St_Kilda_Beach,_Victoria.jpg',
    alt: ['St Kilda Beach', '圣基尔达海滩'],
  },
  'way/4817074': {
    src: museum,
    author: 'Owlburrows',
    license: 'CC BY-SA 3.0',
    licenseURL: 'https://creativecommons.org/licenses/by-sa/3.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Melbourne_Museum_2012.JPG',
    alt: ['Melbourne Museum from Nicholson Street', '从尼科尔森街望向墨尔本博物馆'],
  },
  'way/45422277': {
    src: gardens,
    author: 'Devo Vagabond',
    license: 'CC BY-SA 4.0',
    licenseURL: 'https://creativecommons.org/licenses/by-sa/4.0/',
    source:
      'https://commons.wikimedia.org/wiki/File:Royal_Botanic_Gardens_of_Victoria_Ornamental_Lake_Before_Thunderstorm_2020.jpg',
    alt: ['The Ornamental Lake at Melbourne’s Royal Botanic Gardens', '墨尔本皇家植物园的观赏湖'],
  },
  'way/22820458': {
    src: library,
    author: 'a.canvas.of.light',
    license: 'CC BY 2.0',
    licenseURL: 'https://creativecommons.org/licenses/by/2.0/',
    source: 'https://commons.wikimedia.org/wiki/File:State_Library_of_Victoria_Dome.jpg',
    alt: ['The domed reading room at State Library Victoria', '维多利亚州立图书馆的穹顶阅览室'],
  },
  'way/15477129': {
    src: luna,
    author: 'Nicholas Cole',
    license: 'CC BY 2.0',
    licenseURL: 'https://creativecommons.org/licenses/by/2.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Melbourne%27s_Luna_Park_entrance_at_night.jpg',
    alt: ['The entrance to Luna Park after dark in St Kilda', '夜幕下圣基尔达的月亮公园入口'],
  },
  'way/23764181': {
    src: gallery,
    author: 'Scott Sandars',
    license: 'CC BY-SA 2.0',
    licenseURL: 'https://creativecommons.org/licenses/by-sa/2.0/',
    source: 'https://commons.wikimedia.org/wiki/File:NGV_in_Melbourne.jpg',
    alt: ['The main entrance to NGV International', '维多利亚州国立美术馆国际馆正门'],
  },
  'way/210337258': {
    src: mcg,
    author: 'Anj Simmons',
    license: 'CC BY 2.0',
    licenseURL: 'https://creativecommons.org/licenses/by/2.0/',
    source: 'https://commons.wikimedia.org/wiki/File:AFL_MCG.jpg',
    alt: ['An Australian football match at Melbourne Cricket Ground', '墨尔本板球场的澳式足球比赛'],
  },
}
