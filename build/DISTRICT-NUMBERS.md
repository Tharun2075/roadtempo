# Kozhikode district screen: headline numbers

Built by `OSM_CACHE=<dir> node tools/build-district.mjs` from OpenStreetMap (Overpass, data as of 2026-12-20T12:59:06Z, relation 2018249, area 3602018249). Every number below is in data/district-kozhikode.json. Method unchanged: lib/analyse.js (50 m segments, safe speed, bands), lib/impact.js, lib/range.js.

| Number | Value | How it was computed | Source |
|---|---|---|---|
| Km screened | 443.4 (NH 144.3, SH 299.1) | sum of piece lengths after twin-carriageway drop; 66 pieces of at most 18 km | OSM; lib/district.js (assumed rules in SOURCES.md) |
| Roads (refs) | NH66, NH766, NH966, SH34, SH38, SH38B, SH54, SH59, SH68 | trunk/primary/secondary (+_link) ways with an NH/SH ref, first NH token wins | OSM ref tags |
| Segments | 8,864 | 50 m segments from analyse() | lib/analyse.js |
| Curves | 556 | runs of consecutive segments with a fitted radius | countCurves, lib/district.js (assumed definition) |
| Red / amber / green | 5,013 / 1,556 / 2,295 | segment band crit / warn / ok | lib/safespeed.js, data/irc-rules.json |
| Sites | 1,346 | impact() perSegment rows summed over pieces | lib/impact.js |
| Deaths avoided per year | 31.7 (range 0.7 to 39.5) | sum over pieces of rate x km x share x (1 - CMF); range = sum of piece low/high | data/baseline.json (NH 0.4583, SH 0.2027, assumed), data/cmf.json |
| Cost | INR 12,19,27,900 | sum of site costs | unit costs in data/cmf.json, unit x quantity in lib/impact.js |
| Deaths per INR 1 lakh | 0.0260 | 31.73 / (121,927,900 / 100,000) | derived (SOURCES.md) |
| Dropped | twin carriageways 31.3 km; pieces too short to analyse 0.36 km | | lib/district.js |
| Other roads not screened | 10,892 km | all district road ways (motorway..residential, living_street, track, service) 11,348.2 km minus screened-class ways 455.9 km; whole-way length even across the boundary | Overpass length() (assumed, SOURCES.md) |
| of which | unclassified 5,073; residential 3,689; secondary w/o NH/SH ref and others; track 295; service 239 | by_class_km in the JSON | OSM |

## Believe-check: NH 766 against the bundled stretch

| | District, NH 766 inside the ghat box | Bundled stretch nh766-thamarassery-ghat |
|---|---|---|
| Road km | 19.16 | 17.45 |
| Sites | 53 | 42 |
| Deaths avoided per year | 1.984 | 1.665 |
| Cost INR | 38,73,466 | 30,07,200 |
| Deaths per km | 0.104 | 0.095 |

About 9% apart per km. Why: the stretch is trimmed to one routed line, the box holds 1.7 km more road (both ends and link ways), and piece ends cut some sites in two. Same order of magnitude and same top site types, so the district run is believable.

## Notes
- 556 curves vs CurveSafe's 2,176: different definition (ours counts runs of curved 50 m segments on NH/SH only; theirs is not published in the same form) and a different road set. Not comparable one to one.
- The top site (SH59, 6,238 m "curve") is a long run of consecutive curve segments that impact() groups into one site; this is the unchanged method, shown as is.
- "Segments" in the top-50 table count within each piece.
- Nothing in this file is unsourced beyond the rows marked assumed in data/SOURCES.md.
