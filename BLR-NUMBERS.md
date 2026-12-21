# Bengaluru numbers (RoadTempo, branch bengaluru)

All deaths and cost figures are MODEL ESTIMATES, not measured outcomes. OSM data: Geofabrik southern-zone extract, timestamp 2026-12-20T21:21:20Z. City boundary: OSM relation 7902476.

## How the input was made
    osmium extract -b 77.40,12.78,77.85,13.20 -s smart southern-zone-latest.osm.pbf -o blr.pbf
    osmium tags-filter blr.pbf w/highway n/place nw/amenity=school,hospital w/landuse=residential -o blr-f.pbf
    osmium add-locations-to-ways -f opl blr-f.pbf -o blr.opl
    node scripts/opl2json.mjs blr.opl blr-osm.json        # 292,263 elements (script kept in the job folder)
    curl https://api.openstreetmap.org/api/0.6/relation/7902476/full.json > blr-boundary-full.json

## Screen
    OSM_JSON=blr-osm.json BOUNDARY=blr-boundary-full.json SCOPE=core MIDS=mids-core.json node tools/build-city.mjs   # -> data/city-bengaluru-core.json
    OSM_JSON=blr-osm.json BOUNDARY=blr-boundary-full.json SCOPE=all  MIDS=mids-all.json  node tools/build-city.mjs   # -> data/city-bengaluru.json

| | Core: ORR + NH/SH radials | All trunk/primary/secondary |
|---|---|---|
| km screened | 149.1 (NH 88.1, SH 45.1, other 15.9) | 849.3 (NH 88.1, SH 45.1, other 716.1) |
| 50 m segments (red / amber / green) | 2,981 (1,727 / 588 / 666) | 16,967 (10,941 / 3,448 / 2,578) |
| sites flagged with a costed fix | 523 | 3,211 |
| deaths avoided per year, estimate (range) | 16.1 (0.02 to 16.4) | 26.8 (0.05 to 27.4) |
| cost, estimate | INR 7.45 crore (74,484,052) | INR 45.5 crore (455,229,461) |
| posted speed from OSM tag / assumed 70 km/h | 1,969 / 1,012 | 4,102 / 12,865 |

Range: low = CMF at the upper end of its 95% interval and weak-evidence fixes (speed tables, no published SE) counted as no effect, which is why the low end is near zero; high = lower end of the interval.

## Assumptions (stated, not measured)
- Speed limit by road class: any trunk/primary/secondary road without a maxspeed tag = 70 km/h, the legal car limit in a municipal area (MoRTH S.O. 1522(E), 2018; `analyse(..., { municipal: true })`). Tagged roads use the tag.
- Death rates: NH 0.4583, SH 0.2027, other roads 0.0272 deaths/km/yr (network averages from data/baseline.json). Other city roads get the rural prior, so the city total is likely too low.
- The village/residential rule (25 km/h near places and residential land) marks 5,905 segments red; in a city that rule is broad.

## Backtest
    python3 -I scripts/backtest.py data/city-bengaluru.json mids-all.json geocoded.csv backtest-all.json   # -> data/backtest-bengaluru.json
Source: Bengaluru Traffic Police 64 black spots (2023-2025), Deccan Herald 2026-02-09. Table on bengaluru.html.
