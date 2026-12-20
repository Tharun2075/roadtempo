# Gate 2: radius kill test

Run: `node tools/radius-test.mjs` (2026-12-20, data/stretches.json as bundled).

**Verdict, round 1: FAIL on OpenStreetMap geometry. Survey-points mode became the primary input.**
**Verdict, round 2 (new turn-span estimator, below): better on known curves, still not a clear pass on OSM. Survey points stay primary.**

## What was compared

- **App radius**: three-point circumradius on the 50 m resample, the number RoadTempo shows.
- **Reference radius**: the surveying identity R = arc length / total deflection (radians), measured on the raw OpenStreetMap nodes of the same curve, with no resampling. This is an independent method on the same source. No satellite-measured or published radius was found for these curves in the time available, so the reference shares the OSM tracing error.
- **Rule, fixed before looking**: on each of the three ghat national highways, test the tightest non-hairpin curve with an app radius of at least 50 m. Pass is within 20%.

## The three curves

| Curve | Location (lat, lon) | App R (m) | Raw-node R (m) | Raw nodes | Error | Result |
|---|---|---|---|---|---|---|
| NH 766 Thamarassery ghat, km 5.77 | 11.48326, 76.01672 | 50.1 | 36.5 | 4 | 37.4% | fail |
| NH 181 Coonoor ghat, km 11.36 | 11.34335, 76.84821 | 50.3 | 33.5 | 8 | 50.3% | fail |
| NH 66 Kashedi ghat, km 9.85 | 17.97399, 73.46266 | 50.6 | 51.1 | 4 | 1.0% | pass |

## All curves with app radius 50-300 m on the same stretches

| Stretch | Curves | Within 20% | Median error | App radius larger than reference |
|---|---|---|---|---|
| NH 766 Thamarassery | 37 | 8 | 41.5% | 20 |
| NH 181 Coonoor | 44 | 12 | 42.6% | 28 |
| NH 66 Kashedi | 19 | 8 | 28.3% | 4 |
| **Total** | **100** | **28** | | **52** |

Resampling at 25, 20 or 10 m instead of 50 m did not help: the median error stayed between 45% and 83%. The limit is the OSM tracing, not the step. Ghat curves are often drawn with 3 to 8 nodes, so a curve becomes a few straight chords.

## What this means

- Curve radii from OSM are screening grade. They show where the tight curves are, and the hairpin flag (120 degrees of turn over about 250 m) does not depend on the radius. They are not good enough to set a speed limit on one named curve.
- In about half of the cases the app radius is larger than the reference, which gives a safe speed that is too high. That is the unsafe direction.
- **Change made:** the input panel now puts "paste survey points" first. The panel and the segment card say that OSM-drawn stretches are screening grade. Bundled stretches and the draw tool remain for finding problem spots; decisions on one curve should use survey or total-station points pasted in (one "lat, lon" per line, or GeoJSON).
- **Next step to pass:** measure the same three curves on satellite imagery or by GPS drive-through, and repeat this test against those values.

## Round 2: turn-span estimator (2026-12-20)

**What changed** (`lib/geometry.js`, `turnSpans`):

- A turn span is a run of consecutive raw OSM nodes that turn the same way by at least 1 degree.
- Its radius comes from a least-squares (Kasa) circle fit through the span nodes when there are 3 or more.
- Otherwise the radius is arc length / deflection. Each turning node is given half of each neighbouring edge, capped at 30 m, so a long straight next to a corner node does not inflate the radius.
- The method is picked from the median node gap:
  - 12 m or more: typical OSM tracing, so turn spans are used.
  - Under 12 m: dense GPS or survey points, so the smoothed three-point radius on the 50 m resample is kept. A unit test checks that a noisy straight GPS trace does not invent curves.
- Bundled stretches were recomputed with this method.

**Known-truth test** (`JITTER_M=<m> node tools/radius-synthetic.mjs`):

- The test traces 60 circular curves (R 30-300 m, 45-150 degrees of turn) with only 3-8 nodes between 400 m straights.
- Each node is moved at random by up to the stated amount, to mimic tracing error.
- Results, curves within 20% of the true radius:

| Node error | Old: 3-point on 50 m resample | New: turn span |
|---|---|---|
| 0 m | 27 of 60 | 60 of 60 |
| up to 2 m | 23 of 60 | 42 of 60 |
| up to 5 m | 22 of 60 | 21 of 60 |

**Same OSM curves and pick rule as round 1** (`node tools/radius-test.mjs`):

| Curve | Raw-node R (m) | Old R (m), error | New R (m), error |
|---|---|---|---|
| NH 766 Thamarassery km 5.77 | 36.5 | 50.1, 37.4% fail | 29.6, 18.8% pass |
| NH 181 Coonoor km 11.36 | 33.5 | 50.3, 50.3% fail | 48.1, 43.7% fail |
| NH 66 Kashedi km 9.85 | 51.1 | 50.6, 1.0% pass | 52.5, 2.7% pass |

| Stretch | Curves | Old within 20% | New within 20% | Old median error | New median error | Old radius too large | New radius too large |
|---|---|---|---|---|---|---|---|
| NH 766 Thamarassery | 37 | 8 | 10 | 41.5% | 48.8% | 20 | 12 |
| NH 181 Coonoor | 44 | 12 | 9 | 42.6% | 48.8% | 28 | 8 |
| NH 66 Kashedi | 19 | 8 | 10 | 28.3% | 18.8% | 4 | 4 |
| **Total** | **100** | **28** | **29** | | | **52** | **24** |

**Reading it honestly:**

- On curves with a known radius and tracing error up to 2 m, the new estimator is clearly better: 42 of 60 against 23 of 60. With 5 m error, both are poor.
- Against the OSM raw-node reference:
  - 2 of the 3 picked curves now pass, against 1 of 3 before.
  - Over 100 curves, agreement stays at 29 of 100.
  - The cases where the radius is too large (too high a safe speed, the unsafe direction) fell from 52 to 24.
- The reference itself is weak. It uses uncapped arc length / deflection on the same nodes, so it is not an independent truth.
- **Verdict:** not a clear pass. OSM radii stay screening grade and survey points stay the primary input. Passing needs satellite-measured or surveyed radii for the three curves.
