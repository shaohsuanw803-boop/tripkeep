# Data and third-party notices

The [MIT license](LICENSE) applies to Tripkeep's own source and original cat illustration. Data services, map content, models, fonts and libraries keep their respective terms.

## Routing, maps and places

- [Transitous](https://transitous.org/api/) provides the public journey, geocoding and service endpoints. Review its [usage policy](https://transitous.org/api/) and [privacy notice](https://transitous.org/privacy/) before enabling real requests. Keep the visible data attribution and supply a public contact page in a browser build. Public service use is non-commercial. Coordinate high-volume use with the provider.
- [Transport Victoria via Transitous](https://transitous.org/sources/#victoria) provides Victorian timetable and some real-time feeds under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Tripkeep extracts relevant stops, separates scheduled and observed times, translates labels and formats walking estimates. Transit demo times and disruptions are illustrative. The project is independent of the data providers.
- [OpenFreeMap](https://openfreemap.org/) supplies the Positron basemap, styled here for readability. Map content includes [OpenMapTiles](https://openmaptiles.org/) and [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright). OpenStreetMap data is offered under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). Screenshots retain attribution. [Road examples](src/roadSamples.ts) use three Transitous routes based on public Melbourne landmarks collected on 22 December 2026. They retain provider travel times, distances, street names and re-encoded route geometry.
- [Public place aliases](src/placeNames.ts) include approximate points from Wikidata P625, including [Monash Caulfield](https://www.wikidata.org/wiki/Q6898239), [Box Hill station](https://www.wikidata.org/wiki/Q4951548) and [State Library Victoria](https://www.wikidata.org/wiki/Q1200052). Wikidata structured data is available under [CC0](https://www.wikidata.org/wiki/Wikidata:Licensing).

### On-device search data

The [Melbourne place catalogue](src/data/melbourne-places.json) combines two public datasets retrieved on 24 December 2026. Both are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

- [GeoNames Australian postal data](https://download.geonames.org/export/zip/AU.zip) by [GeoNames](https://www.geonames.org/) provides approximate locality centres and postcodes. See the [field descriptions and licence](https://download.geonames.org/export/zip/readme.txt). The catalogue keeps Victorian records in the search area with a reported accuracy of at least 4. A suburb point may be some distance from the entrance a rider needs.
- [Public Transport Lines and Stops](https://opendata.transport.vic.gov.au/dataset/public-transport-lines-and-stops) by the Department of Transport and Planning, State of Victoria. Tripkeep used the Public Transport Stops GeoJSON resource dated 20 December 2026. It keeps names and coordinates, groups modes, removes station infrastructure, and moves printed tram numbers after the name, and drops incomplete suburb suffixes from four labels. A point represents a place to search near. Check the planned service for the actual boarding platform.

The [build script](scripts/build_places.py) filters to the online search rectangle, rounds coordinates to five decimal places and removes duplicate records. This rectangle includes parts of surrounding Victoria. The release contains 1,010 locality entries, 267 station entries, 1,919 tram stops and 21,360 bus or coach stops. Nearby platforms can share a name. Keep the data credits with any redistributed catalogue.

For a refresh, download both files from the sources above and run `python -B scripts/build_places.py AU.zip public_transport_stops.geojson` in the project root. Review changes, run the catalogue tests, and rebuild. The app works from the included catalogue without these downloads.

### Shops, attractions and beaches

The [local place database](src/data/melbourne-pois.bin) is © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). It is distributed separately under the [Open Database Licence 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The [Victoria extract from Geofabrik](https://download.geofabrik.de/australia-oceania/australia/victoria.html) used for 3.0 is dated 24 December 2026 UTC. The code licence does not replace the database licence. Redistributors should keep this notice, attribution and the machine-readable database available.

The [importer](scripts/build_pois.py) filters public features to 144–146.2° E and 37.2–38.7° S, assigns categories, chooses representative points, resolves localities and merges duplicates. The resulting 58,088 rows include surrounding areas. The downloadable file is gzip-compressed UTF-8 JSON. Each row starts with name, latitude, longitude and category. Optional fields hold suburb, address, a public reference signal and aliases. The [schema](src/venueData.ts) and [ranking rules](src/venueOrder.ts) document their use. Some bayside beaches featured in [Visit Melbourne](https://www.visitmelbourne.com/regions/melbourne/see-and-do/nature-and-wildlife/beaches-and-coastlines) get a small boost in generic beach searches. No visitor numbers or star ratings are provided.

To refresh, install Python packages `osmium==4.4.0` and `shapely==2.2.0`, download the Victoria PBF from Geofabrik, then run `python -B scripts/build_pois.py victoria-latest.osm.pbf`. Rebuild the app after reviewing coverage and running the local search tests. Regenerate the bundled Lucide artwork with `npm run icons:places`. Normal use requires no Python installation.

## Optional transport updates and text interpretation

- The [Victoria Department of Transport and Planning, GTFS Realtime](https://opendata.transport.vic.gov.au/dataset/gtfs-realtime) supplies trip updates under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The local bridge extracts relevant events, normalizes dates and displays translated descriptions. The demonstration contains synthetic events. Public station pins and the online examples in the [connection guide](docs/V23.md) use data from Transport Victoria via Transitous. Station names are reformatted, and original and forecast times are labeled separately. No endorsement is implied.
- [GTFS Realtime bindings](https://github.com/MobilityData/gtfs-realtime-bindings) are licensed under [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0). The Node process uses the published `gtfs-realtime-bindings` package. No feed archive, provider credential or installed package tree is included.
- [MOTIS stop times](https://github.com/motis-project/motis/blob/v2.11.4/src/endpoints/stop_times.cc) and [Transitous feed configuration](https://github.com/public-transport/transitous/blob/main/feeds/au-vic.json) document the stop IDs and service-day identifiers used for matching.
- Optional [BigModel](https://docs.bigmodel.cn/cn/guide/start/quick-start), [Z.ai](https://docs.z.ai/api-reference/llm/chat-completion) and [Alibaba Cloud Model Studio](https://www.alibabacloud.com/help/en/model-studio/qwen-api-via-openai-chat-completions) requests use provider-operated services under their respective account terms. No model weights from these services are bundled.

## Speech, font and icons

- [Vosk Mandarin model catalogue](https://alphacephei.com/vosk/models), model `vosk-model-small-cn-0.22`. The bundle includes the [notice with original and shipped hashes](public/voice/NOTICE.txt), [Apache 2.0 license](public/voice/LICENSE.txt) and repackaged model. Its files were preserved inside a `model/` directory for [vosk-browser](https://github.com/ccoreilly/vosk-browser). No audio samples or personal recordings are distributed.
- The companion uses [Nunito Sans](https://fontsource.org/fonts/nunito-sans) through Fontsource, copyright 2016 The Nunito Sans Project Authors, [SIL Open Font License 1.1](public/fonts/NunitoSans-OFL.txt).
- Tripkeep Sans SC is a renamed WOFF2 subset of [Noto Sans SC](https://github.com/google/fonts/tree/main/ofl/notosanssc), copyright 2014–2021 Adobe, [SIL Open Font License 1.1](public/fonts/NotoSC-OFL.txt). The local subset covers companion labels. Other glyphs use device fonts.
- Manrope variable font, copyright 2019 The Manrope Project Authors, [SIL Open Font License 1.1](public/Manrope-OFL.txt). Loaded locally through [Fontsource](https://fontsource.org/fonts/manrope).
- Interface icons from [Lucide](https://lucide.dev/license). The [green apple cat](public/green-cat.svg) and Tripkeep mark are project artwork.

## Software dependencies

Exact direct and transitive dependency versions and declared licenses are in [package-lock.json](package-lock.json). Install them using `npm ci`. The repository ships source and omits `node_modules`. Retain software notices for redistributed builds. [Project design](docs/V2_DESIGN.md) outlines the roles of MapLibre GL JS, Turf, math.gl, Mapbox polyline, Vosk, pinyin-pro, idb, Workbox, React and the other libraries.

### Search, local planning and validation

- [MiniSearch 7.3.0](https://github.com/lucaong/minisearch) · MIT · Copyright 2022 Luca Ongaro
- [goap-solver 0.4.0](https://github.com/13luck/goap-solver) · MIT · Copyright (c) 2026 Alexey Ozerov
- [Valibot 1.6.0](https://github.com/open-circle/valibot) · MIT · Copyright (c) Fabian Hiller

These dependencies use the following MIT license.

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
