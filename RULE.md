# City mode rule (Bengaluru), fixed before the backtest

Written 2026-12-21 before any city-mode run and without opening the black-spot list. No weight in this file changes after the backtest.
Switch: `analyse(..., { city: true })` and `SPEED=city` in tools/build-city.mjs (posted speeds as irc86: OSM maxspeed, else the IRC:86-2018 class design speed in data/speed-blr.json).

## 1. Village 25 km/h rule: OFF in city mode
- Reason: the village row (data/irc-rules.json) comes from IRC:99-2018 Table 4.1, "Speed Zones on NH/SH passing through" built-up village sections of a **rural highway**. Inside the municipal limit every road is built-up, so the rule fires on almost every segment (run 2: 5,866 of 10,709 red segments) and carries no site-specific signal.
- In city mode the segment is screened by the other rules only (curve, hairpin, school, hospital, junction, design cap).

## 2. School / hospital: one zone per institution
- IRC:99-2018 cl. 4.1.2 zones are signed per institution. All flagged school/hospital sites that sit inside the 200 m zone of the same amenity (keyed by that amenity's OSM geometry) become ONE site: lengths, deaths and cost add up, and it is ranked once.

## 3. Risk score used to rank sites (replaces "deaths avoided" as the rank key in city mode)
risk(site) = C_curve(site) x SUM over conflict points p of [1 - 0.97^gap_p]
- Speed term, 1 - 0.97^gap: IRC:99-2018 cl. 1.7 (already in data/irc-rules.json, row speed-fatality): each 1 km/h lower speed gives about 3% fewer fatal crashes, so 1 - 0.97^gap is the share of fatal crash risk tied to a gap of `gap` km/h. gap = posted - safe at that point (km/h, >0 only).
- Conflict points (the HSM Part C structure: predicted crashes = segment crashes + a separate term for EACH intersection, added up; AASHTO Highway Safety Manual 1st ed. 2010, ch. 10/12):
  - curve / hairpin site: 1 point, gap = posted - worst (lowest) safe speed in the site.
  - junction site: 1 point per distinct junction node (OSM node with 3+ road neighbours within 20 m) the site touches; gap = posted - 50 (IRC:99-2018 cl. 4.3.3).
  - school/hospital zone: 1 point per zone, gap = posted - worst safe speed in the zone.
  - sudden class change: +1 point for each place in the site (including the step into its first segment) where the posted speed drops by 20 km/h or more between two neighbouring segments; gap = the size of the drop. NO dedicated source: uses the same plain IRC:99 cl. 1.7 value. Said so on the slide.
- Curve multiplier: HSM eq. 10-13 (rural two-lane horizontal curve CMF; reproduced in FHWA-HRT-13-077/078):
  C_curve = (1.55 L + 80.2 / R - 0.012 S) / (1.55 L), L = site length in miles (floor 0.031 mi = one 50 m segment), R = smallest curve radius in the site in feet (floor 100 ft), S = 0 (no spiral data). C_curve = 1 when no segment of the site has a radius (straight). Applied to every site type, because a junction or school zone on a curve is riskier too.
- Ties: deaths avoided (desc), then cost (asc), as before.

## 4. What stays the same
Segment safe-speed rules other than village, bands (warn 1-20, crit >20 km/h over), countermeasures, CMFs, deaths and cost arithmetic, and the backtest script (tools/backtest.mjs, seeds, baselines A and B) are unchanged.

## 5. Known limits (written before the test)
- The HSM curve CMF is calibrated on rural two-lane roads; it is used here as the only cited curve-risk shape we have.
- The 3%/km/h value and the class-change point are applied to posted speed, not measured speeds.
- Radii come from OSM polylines; a drawing kink can look like a sharp curve.
