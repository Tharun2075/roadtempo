# Gate 2: radius kill test

Run: `node tools/radius-test.mjs` (2026-12-20, data/stretches.json as bundled).

**Verdict: FAIL on OpenStreetMap geometry. Survey-points mode is now the primary input.**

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
