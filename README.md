# RoadTempo

## Judges: open these in 2 minutes

| What | Link |
|---|---|
| Live tool (no login, no install) | https://tharun2075.github.io/roadtempo/ |
| Demo video (1:52) | https://drive.google.com/file/d/1TpyINW2WF02RFXGF8G2SuMwZOqK3siW1/view |
| Pitch deck (PDF) | https://drive.google.com/file/d/1FWr4jD4zD9-bEVRDjkCxJ1wKgu67Ubi_/view |
| Code (repository ZIP) | https://drive.google.com/file/d/1_uHp7ojrWdJ5-4ZcrFBQi7QPWzSSrQn8/view |
| Code (GitHub) | https://github.com/Tharun2075/roadtempo |

**Whole Kozhikode district: 405 km of national and state highway screened, 1,305 sites, 29.0 deaths avoided per year (range 0.6 to 35.7), INR 11.7 crore.** [tharun2075.github.io/roadtempo/district.html](https://tharun2075.github.io/roadtempo/district.html)

**Headline (NH 766 Thamarassery ghat, 17.4 km, from the live impact panel):** 1.67 (about 1.7) deaths avoided per year (range 0.08 to 2.56) for INR 30.07 lakh of signs, markings and calming at 42 sites. This uses the national-highway average death rate (MoRTH 2024, 0.4583 deaths per km per year), not a local count; it is a planning estimate. Example of the local override: the demo video types 9 deaths in 3 years into "Local deaths" as a sample local record (not a real one), and the figure drops to 0.63.

A planning aid for highway engineers. RoadTempo shows where speed kills on a rural road, which low-cost fix belongs there, what it costs, and how many deaths per year it avoids. Every number links to its source.

Today a curve-by-curve IRC check is done by hand, and usually only after crashes cluster into a black-spot list. RoadTempo screens a whole stretch before the crashes, from its geometry, in seconds, and prices the fix.

![RoadTempo on NH 766 Thamarassery ghat](docs/screenshot.png)

## Judges: try it in 2 minutes

Live: **https://tharun2075.github.io/roadtempo/** (static page; no login, no install, no API key)

1. Open the link. NH 766 Thamarassery ghat loads by itself as a ribbon: green, amber or red every 50 m. A red segment is already selected.
2. Read the segment card on the left. It gives the design safe speed, the formula with the numbers filled in, the Indian Roads Congress rule behind it with a source link, and the posted speed.
3. Scroll down. The countermeasure card names the fix for that site (for example curve markings or chevrons), its crash-modification factor (CMF) from the FHWA CMF Clearinghouse, the share of deaths it targets, its cost in rupees and the deaths it avoids. The impact panel adds this up for the whole stretch. "Show the arithmetic" prints every line.
4. Use the drop-down to switch to another bundled stretch, for example NH 716G Pulivendula, a plain road through villages.
5. Press "Draw a stretch on the map", click a few points along any road in India, then double-click. RoadTempo follows the road, reads OpenStreetMap and colours it within a few seconds.

**What you will see:** the first stretch, its cards and the impact panel. **Measured time to first result:** 0.53 s on the live site (headless Chrome, 2026-12-20). A new drawn stretch of 2.6 km took 0.7 s to compute.

## Submission item -> where it lives

| Submission item | Where it lives |
|---|---|
| Idea document (8 points) | Uploaded as the PDF file on the entry form (RoadTempo-idea.pdf); the same eight points are sections 1 to 8 of this README |
| Pitch deck | PDF on Drive: https://drive.google.com/file/d/1FWr4jD4zD9-bEVRDjkCxJ1wKgu67Ubi_/view (also in the entry form) |
| Demo video (1:52) | https://drive.google.com/file/d/1TpyINW2WF02RFXGF8G2SuMwZOqK3siW1/view |
| Code | https://github.com/Tharun2075/roadtempo (this repository); ZIP: https://drive.google.com/file/d/1_uHp7ojrWdJ5-4ZcrFBQi7QPWzSSrQn8/view |
| Run steps | Section 4 of this README (static page, no build; `node --test tests/*.test.mjs`) |
| Live demo | https://tharun2075.github.io/roadtempo/ (method and limits: https://tharun2075.github.io/roadtempo/limits.html) |
| Theme | Safer Speeds on Rural Roads and Highways (section 1) |

## 1. Theme and problem

Theme: Safer Speeds on Rural Roads and Highways. India recorded 1,77,175 road deaths in 2024 (MoRTH, Road Accidents in India 2024); 64,772 of them were on national highways, which form about 2% of the road length. Over-speeding is the cause given for about 70% of deaths. Posted limits on rural highways are often the legal default (70 km/h on most roads) and do not follow the road: a 40 m ghat curve, a village street and a school gate get the same limit as the straight. Road engineers who want to find these spots must walk or drive the road and look up the standards by hand.

## 2. Solution overview

RoadTempo takes any stretch of road (survey points, a drawn line or one of five bundled stretches) and:

- computes the design safe speed every 50 m from the Indian Roads Congress (IRC) standards: curve radius (IRC:73), hairpins (IRC:52), villages, schools, hospitals and junctions (IRC:99);
- compares it with the posted speed (OpenStreetMap `maxspeed`, or the legal limit from MoRTH S.O. 1522(E) when OSM has none) and colours a ribbon green, amber or red;
- groups flagged segments into sites and picks one low-cost countermeasure per site, with a CMF, a cost from an Indian schedule of rates or a cited estimate, and the deaths avoided per year;
- shows its arithmetic and its sources on screen, and says where the method fails ([limits.html](limits.html)).

It enforces nothing, films nothing and stores no personal data. It is for engineers deciding where to spend a road-safety budget.

**Who runs it, who approves:**

- The road-safety cell of the NHAI Project Implementation Unit or Regional Office, or the road-safety cell of the State PWD (NH wing), runs RoadTempo on its stretches and drafts the list of sites and fixes.
- The PIU's Independent Engineer or Authority Engineer supplies the survey points for the sites that go forward.
- The District Road Safety Committee, chaired by the District Collector under Section 215 of the Motor Vehicles Act, reviews the list.
- An IRC-qualified road safety auditor approves each fix before works start.

## 3. How it works

```
stretch (paste / draw / bundled)
  -> OpenStreetMap: OSM API (small areas) or Overpass API (races 4 public servers); roads, places, schools, hospitals, residential areas
  -> lib/geometry.js   resample to 50 m; three-point curve radius; hairpin = 120 degrees of turn over about 250 m
  -> lib/osm.js        follow the road between clicks (Dijkstra on OSM nodes); tag village / school / hospital / junction / posted speed
  -> lib/safespeed.js  safe speed = lowest applicable rule from data/irc-rules.json; V = sqrt(127 R (e + f)), f = 0.15, e = 0.07 plain / 0.10 hilly; capped at the 100 km/h IRC design speed
  -> lib/impact.js     sites; deaths avoided = baseline deaths per km-year x km x target share x (1 - CMF); cost = unit cost x quantity
  -> app.js            Leaflet map, ribbon, cards, impact panel
```

If both OpenStreetMap services fail, RoadTempo shows a notice and still computes curves and hairpins on the line as drawn. The five bundled stretches are stored in `data/stretches.json` and always work.

## 4. Setup and run

There is no build step and nothing to install.

```
git clone https://github.com/Tharun2075/roadtempo && cd roadtempo
python3 -m http.server 8000        # then open http://localhost:8000
node --test tests/*.test.mjs       # unit tests (Node 18 or newer, no packages)
node tools/radius-test.mjs         # curve-radius validation
OSM_CACHE=/tmp/osm node tools/build-stretches.mjs   # rebuild the bundled stretches from OpenStreetMap
```

Optional URL switches: `?stretch=<id>` opens a bundled stretch, `?overpass=off` simulates OpenStreetMap being down.

## 5. Data and components

| File | What | Source |
|---|---|---|
| data/irc-rules.json | Safe-speed rules and legal speed limits, each with a clause and a quote | IRC:73-1980, IRC:52-2019, IRC:99-2018, MoRTH S.O. 1522(E) 2018 |
| data/cmf.json | 12 countermeasures: CMF, crash type, target share, unit cost, weak-evidence notes | FHWA CMF Clearinghouse IDs; NHIDCL rate analysis 2018; Bushell et al. 2013; MoRTH 2024 for target shares |
| data/baseline.json | Deaths per km per year (national priors, not local measurements; replaceable by local records in the app): national highways 0.4583, state highways 0.2027, rural roads 0.0272 | MoRTH Road Accidents in India 2024, Table 1.3 and para 7.1 |
| data/stretches.json | Five real stretches (12.7 to 18 km; NH 48 follows only NH 48 trunk ways): NH 766 Thamarassery ghat, NH 48 near Khambatki (Satara; no hairpin found, so treated as plain, not a ghat), NH 181 Coonoor ghat, NH 716G Pulivendula villages, NH 66 Kashedi ghat; coordinates, OSM way ids, fetch date | OpenStreetMap, fetched 2026-12-20 |
| [data/SOURCES.md](data/SOURCES.md) | Every source with URL, what was taken, and status | |

All 12 countermeasure rows and all rules carry a source link. Labelled assumptions: target share 1.0 (the CMF already covers all crashes) for 9 rows, 0.7 for transverse bars, 0.5 for delineators and 0.206 for refuge islands; counts per site (for example 6 chevrons per curve); costs marked "unconfirmed" for rumble strips and refuge islands (Indian proxy items), and a converted US cost for speed tables. None of the rows is a placeholder.

## 6. Results

**Tests (2026-12-20):**

| Test | Condition | Result |
|---|---|---|
| Unit tests, `node --test` | 307 tests: haversine, resample, three-point radius, curve formula, straight road gives no cut (T3a), 60 m hairpin gives under 40 km/h (T3b), duplicate nodes (T3c), 2-node line gives a "Cannot compute" message (T3d), lowest-rule choice, impact recomputed by hand to 2 decimals (T5), bundled data, OpenStreetMap down (T4), OSM API conversion, turn-span radius on sparse curves and no invented curves on noisy GPS, route snapping prefers the highway and drops out-and-back spurs, local-deaths override of the prior, 100 km/h design-speed cap, hilly superelevation, one along-road length, split-site merge, stronger-evidence fix first and no transverse bars on curves, NH 766 headline range 0.08 to 2.56 | 307 of 307 pass |
| T1, live site in headless Chrome | First load to ribbon and cards | 0.53 s, 0 console errors |
| T2, new stretch | 2.6 km of NH 766 near Kalpetta, 3 clicks | 52 segments, 42 red, 0.7 s |
| T4, all OpenStreetMap hosts blocked | Draw a stretch | Notice shown, 39 segments computed on the drawn line, bundled stretches still work |
| Phone width (390 px) | Layout | No horizontal scroll |

**Curve-radius validation ([RADIUS-TEST.md](RADIUS-TEST.md)): not passed.**

- Round 1: the three-point radius on the 50 m resample agreed within 20% with a radius measured on the raw OSM nodes for only 28 of 100 ghat curves, and 52 were too large, which gives a safe speed that is too high.
- Round 2: a turn-span estimator fits a circle to each run of raw nodes that turn the same way.
  - On 60 test curves of known radius traced with up to 2 m error, it gets 42 within 20%; the old method got 23.
  - On OSM, it passes 2 of the 3 picked curves.
  - It halves the too-large cases (24 of 100), but overall agreement is still 29 of 100.
- So pasting survey points is the first input, and OSM-drawn stretches are labelled "screening grade". They are good for finding the tight curves and hairpins, not for setting the limit on one named curve.

**Bundled stretches**, with the legal default of 70 km/h where OSM has no limit: every stretch has red segments. On the NH 766 Thamarassery ghat, 110 of 349 segments are red and 111 amber. Most red is on the plain approach near Engapuzha, where OpenStreetMap carries an 85 km/h limit through villages and junctions; the ghat itself is signed 45 km/h, so only its hairpins and tightest curves are red. For the whole stretch the impact panel estimates 1.67 (about 1.7) deaths avoided per year (range 0.08 to 2.56) for INR 30.07 lakh of signs, markings and calming at 42 sites (17.4 km, hilly terrain), on the national-highway average death rate (MoRTH 2024). Example: typing 9 deaths in 3 years into "Local deaths" (a sample local record, as in the demo video, not a real count) drops it to 0.63.

**Death baseline:** 0.4583 deaths per km per year is a national-highway prior (MoRTH 2024), not a local measurement. We found no published ghat-level death count for the bundled stretches ([docs/LOCAL-CHECK.md](docs/LOCAL-CHECK.md)). The impact panel takes "Local deaths on this stretch, last 3 years (from police FIR / iRAD records)"; when filled, that count replaces the prior (deaths per year = count / 3), and the arithmetic says which baseline was used.

**Where it fails** (details in [limits.html](limits.html)):

- coarse OpenStreetMap geometry (see the radius test);
- villages, schools and limits that are not mapped in OSM are missed;
- no elevation, gradient or sight distance;
- CMFs come mostly from US studies, applied to Indian traffic;
- deaths per km are national averages, not site counts;
- night, rain and heavy vehicles are not modelled;
- free public OpenStreetMap services can be busy.

## 7. Demo and pitch

- Live app: https://tharun2075.github.io/roadtempo/
- Method, limits and law: https://tharun2075.github.io/roadtempo/limits.html
- Demo video (1:52): https://drive.google.com/file/d/1TpyINW2WF02RFXGF8G2SuMwZOqK3siW1/view
- Pitch deck (PDF): https://drive.google.com/file/d/1FWr4jD4zD9-bEVRDjkCxJ1wKgu67Ubi_/view
- Code as one ZIP: https://drive.google.com/file/d/1_uHp7ojrWdJ5-4ZcrFBQi7QPWzSSrQn8/view
- Repository: https://github.com/Tharun2075/roadtempo

## 8. Team

Dr. Tharun Reddy Kandukuri ([Tharun2075](https://github.com/Tharun2075)): design, code and data.

## Credits

- [Leaflet](https://leafletjs.com) 1.9.4, BSD-2-Clause, and [Leaflet.draw](https://github.com/Leaflet/Leaflet.draw) 1.0.4, MIT, both loaded from cdnjs with integrity hashes.
- Map tiles and data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0. Queries go to the [Overpass API](https://overpass-api.de) public servers and the OpenStreetMap API.
- Fonts: Space Grotesk, IBM Plex Sans and JetBrains Mono from Google Fonts, SIL Open Font License 1.1.
- Standards and data: Indian Roads Congress IRC:73-1980, IRC:52-2019 and IRC:99-2018 (copies at law.resource.org); MoRTH S.O. 1522(E) 2018; MoRTH Road Accidents in India 2024; FHWA CMF Clearinghouse; NHIDCL rate analysis (Kohima bypass DPR, 2018); Bushell et al. 2013 (UNC HSRC / pedbikeinfo); RBI reference rate.
- RoadTempo is not endorsed by IIT Madras, CoERS, PanIIT, MoRTH, NHAI or the Indian Roads Congress.

## Licence

Code: MIT ([LICENSE](LICENSE)). Map data in `data/stretches.json`: ODbL 1.0, © OpenStreetMap contributors.
