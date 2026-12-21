# Bengaluru numbers (RoadTempo, branch bengaluru)

All deaths and cost figures are MODEL ESTIMATES, not measured outcomes. OSM data: Geofabrik southern-zone extract, timestamp 2026-12-20T21:21:20Z. City boundary: OSM relation 7902476.

## How the input was made
    osmium extract -b 77.40,12.78,77.85,13.20 -s smart southern-zone-latest.osm.pbf -o blr.pbf
    osmium tags-filter blr.pbf w/highway n/place nw/amenity=school,hospital w/landuse=residential -o blr-f.pbf
    osmium add-locations-to-ways -f opl blr-f.pbf -o blr.opl
    node scripts/opl2json.mjs blr.opl blr-osm.json        # 292,263 elements (script kept in the job folder)
    curl https://api.openstreetmap.org/api/0.6/relation/7902476/full.json > blr-boundary-full.json

## Screen (run 2, 2026-12-21)
    SPEED=irc86|municipal70|tagged (default irc86); OSM_JSON=blr-osm.json BOUNDARY=blr-boundary-full.json
    OSM_JSON=... BOUNDARY=... SCOPE=core MIDS=mids-core.json SPEED=irc86 node tools/build-city.mjs        # -> data/city-bengaluru-core.json
    OSM_JSON=... BOUNDARY=... SCOPE=all MIDS=mids-irc86.json SPEED=irc86 node tools/build-city.mjs        # -> data/city-bengaluru.json
    OSM_JSON=... BOUNDARY=... SCOPE=all MIDS=mids-municipal70.json SPEED=municipal70 node tools/build-city.mjs  # -> data/city-bengaluru-municipal70.json
    OSM_JSON=... BOUNDARY=... SCOPE=all MIDS=mids-tagged.json SPEED=tagged node tools/build-city.mjs      # -> data/city-bengaluru-tagged.json
Numbers read with: node -e 'const t=require("./data/<file>.json").totals; console.log(t)'

All trunk/primary/secondary roads, 849.3 km (NH 88.1, SH 45.1, other 716.1), 16,967 segments of 50 m; 4,102 have an OSM maxspeed tag, 12,865 do not.

| Untagged road gets | red (share) / amber / green | sites | deaths avoided/yr, estimate (range) | cost, estimate |
|---|---|---|---|---|
| IRC:86 class design speed (main) | 10,709 (63.1%) / 3,599 / 2,659 | 3,191 | 26.7 (0.05 to 27.3) | INR 45.4 crore (454,236,184) |
| 70 km/h (run-1 rule) | 10,941 (64.5%) / 3,448 / 2,578 | 3,211 | 26.8 (0.05 to 27.4) | INR 45.5 crore (455,229,461) |
| not screened (tagged roads only) | 1,609 (9.5% of all; 39% of tagged) / 1,265 / 14,093 | 642 | 14.2 (0.02 to 14.4) | INR 10.1 crore (100,597,394) |

Core (ORR + NH/SH radials, IRC:86): 149.1 km, 2,981 segments, red 1,715 (57.5%) / 589 / 677, 521 sites, 16.1 deaths/yr (0.02 to 16.3), INR 7.44 crore (74,383,388); tagged/untagged 1,969/1,012.
The 70 km/h variant reproduces run 1 exactly (10,941 red, 3,211 sites, 455,229,461), so the only change is the speed rule.

Range: low = CMF at the upper end of its 95% interval and weak-evidence fixes (speed tables, no published SE) counted as no effect, which is why the low end is near zero; high = lower end of the interval.

## Assumptions (stated, not measured)
- Speed for a road with no maxspeed tag: design speed of its class, IRC:86-2018 Table 3.1, plain terrain (https://law.resource.org/pub/in/bis/irc/irc.gov.in.086.2018.pdf); trunk/primary/secondary = arterial/sub-arterial 60 km/h, tertiary = collector 40, residential = local 30, motorway = urban expressway 80 (data/speed-blr.json). A design speed, not a notified limit.
- Why red barely moves with the speed rule: most red comes from the safe-speed side, the village/residential rule (25 km/h near places and residential land) marks 5,866 segments red, school 2,730, hospital 1,624. Moving untagged roads from 70 to 60 km/h does not clear a 25-30 km/h safe speed. Not tuned (no parameter was changed after seeing the backtest).
- Death rates: NH 0.4583, SH 0.2027, other roads 0.0272 deaths/km/yr (network averages from data/baseline.json). Other city roads get the rural prior, so the city total is likely too low.

## Geocoding the 64 official spots
    python3 -I tools/geocode_blr.py named.json queries.tsv roads.json dw.csv geocoded.csv --nominatim   # -> data/blackspots-bengaluru-geocoded.csv
46 placed (on the named road), 10 approximate, 8 not found (ids 2, 9, 14, 17, 44, 45, 56, 57). Queries were written from the list text only, never from our sites.

## Backtest (1,000 seeded draws, seed 20261221+N)
    node tools/backtest.mjs data/city-bengaluru.json mids-irc86.json data/blackspots-bengaluru-geocoded.csv out.json   # -> data/backtest-bengaluru.json (also -municipal70, -tagged)
Hit rate = share of spots within R of one of our top N sites. p = share of random draws at or above ours (one-sided). A = N random screened segments, B = same count per road class as our top N.

| Variant, 56 spots | N50 100m | N50 250m | N100 100m | N100 250m | N200 100m | N200 250m |
|---|---|---|---|---|---|---|
| IRC:86 ours | 1.8% | 1.8% | 3.6% | 8.9% | 12.5% | 23.2% |
| p vs A / p vs B | .395 / .829 | .788 / .994 | .274 / .854 | .183 / .935 | .001 / .408 | .003 / .606 |
| 70 km/h ours | 1.8% | 1.8% | 3.6% | 8.9% | 12.5% | 23.2% |
| p vs A / p vs B | .395 / .829 | .788 / .994 | .274 / .854 | .183 / .935 | .001 / .409 | .003 / .605 |
| tagged only ours | 0.0% | 1.8% | 3.6% | 7.1% | 10.7% | 21.4% |
| p vs A / p vs B | 1 / 1 | .788 / .997 | .274 / .872 | .368 / .982 | .010 / .622 | .007 / .781 |
Placed-only (46 spots), IRC:86: N200 250 m 28.3% (p .001 / .520), N200 100 m 15.2% (.001 / .401); all rows in the JSON.
Source: Bengaluru Traffic Police 64 black spots (2023-2025), Deccan Herald 2026-02-09. Table on bengaluru.html.
