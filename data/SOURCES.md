# RoadTempo data sources (read 2026-12-20)

Every number in data/*.json comes from one of these. "status" = verified (the source link was read and the number found in it) or assumed (no outside source; see below). "Confirmed" in the old column = the number was read in the fetched document itself.

| # | Source | URL | What was taken | Status | status |
|---|---|---|---|---|---|
| 1 | IRC:73-1980 Geometric Design Standards for Rural (Non-Urban) Highways | https://law.resource.org/pub/in/bis/irc/irc.gov.in.073.1990.pdf | cl. 9.4.1 R = V^2/127(e+f), f = 0.15; cl. 9.3.1 e max 7% plain/rolling, 10% hilly; Table 2 design speeds (NH/SH plain 100/80, rolling 80/65, mountainous 50/40, steep 40/30) | confirmed | verified |
| 2 | IRC:52-2019 Geometric Design of Hill Roads | https://law.resource.org/pub/in/bis/irc/irc.gov.in.052.2019.pdf | cl. 6.10.1 hairpin minimum design speed 20 km/h, inner radius 14 m; cl. 6.8 same curve equation, f = 0.15 | confirmed | verified |
| 3 | IRC:99-2018 Traffic Calming Measures in Urban and Rural Areas | https://law.resource.org/pub/in/bis/irc/irc.gov.in.099.2018.pdf | cl. 4.1.2 school 25 km/h, hospital 30 km/h; Table 4.1 village speed zone (within boundary 25, heavy 20; transitions 60/50/40/30); cl. 4.3.3 junction zonal 45-50 km/h; transverse bar spec (300 mm x 5 mm, 600 mm apart, set of 6); cl. 1.7 1 km/h = 3% fatal crashes | confirmed | verified |
| 4 | MoRTH S.O. 1522(E), 6 April 2018 (Gazette copy hosted by ACMA) | https://www.acma.in/uploads/ciculer-attachement/FN-April2018-Speedlimits.pdf | Legal maxima: M1 120 expressway / 100 4-lane divided / 70 municipal / 70 other; motorcycles 80/80/60/60; goods 80/80/60/60 | confirmed | verified |
| 5 | MoRTH, Road Accidents in India 2024 | https://morth.gov.in/backend/documents/uploaded/1781177676_V1gUW8tJWT.pdf | Table 1.3: NH 64,772 deaths, 1,41,344 km; SH 39,277, 1,93,741 km; all 1,77,175, 65,92,802 km (length as on 31.03.2022); para 7.1 rural deaths 1,25,422 (70.8%); para 1.22 Rural Roads 69.92% of length | confirmed | verified |
| 6 | FHWA CMF Clearinghouse detail pages (https://cmfclearinghouse.fhwa.dot.gov/detail.php?facid=ID) and full CSV download | https://cmfclearinghouse.fhwa.dot.gov/cmf_data.php | CMF IDs 2438 (0.84), 71 (0.70), 10313 (0.693), 406 (0.43), 3362 (0.88), 10449 (0.68), 5498 (0.87), 132 (0.60), 1645 (0.44), 2430 (0.68), 9728 (0.90), 9046 (0.71); each re-opened on its detail page | confirmed | verified |
| 7 | NHIDCL Final DPR Vol-VI Rate Analysis, Kohima Bypass (NH-39/NH-2), Nagaland, 2018 | https://www.nhidcl.com/sites/default/files/tenders/tendors/uploads/3446c/Volume-VI%20Rate%20Analysis.pdf | DMR column: 8.4(i) 90 cm triangle sign Rs 5,070; 8.4(v) 60x45 cm sign Rs 4,529; 8.13 thermoplastic Rs 2,706/sqm; 8.15 delineator Rs 1,005; 8.35 road stud Rs 1,838; 8.1A kerb Rs 540/m. Item 8.38 rumble strips has no rate in this document. | confirmed (2018 prices, hill-state rates) | verified |
| 8 | Bushell et al. 2013, Costs for Pedestrian and Bicyclist Infrastructure Improvements (summary) | https://www.pedbikeinfo.org/downloads/Countermeasure_Costs_Summary_Oct2013.pdf | Speed table median US$ 2,090 each (5 obs); speed hump US$ 2,130 | confirmed (US, 2012 USD) | verified |
| 9 | RBI Table 223, Daily Exchange Rate of the Indian Rupee | https://www.rbi.org.in/Scripts/PublicationsView.aspx?id=24048 | Rs 94.5975 per USD on 30-Jun-26 | confirmed | verified |
| 10 | IRC:38-1988 Horizontal Curves (fetched) | https://law.resource.org/pub/in/bis/irc/irc.gov.in.038.1988.pdf | nothing: text layer unreadable; IRC:73 and IRC:52 used instead | not used | not used |
| 11 | IRC:86-2018 Geometric Design Standards for Urban Roads and Streets, Table 3.1 (fetched 2026-12-21) | https://law.resource.org/pub/in/bis/irc/irc.gov.in.086.2018.pdf | "Table 3.1 Proposed Design Speeds (km/h)", Plain: Urban Expressway 80, Arterial Road 60, Sub Arterial Road 60, Collector Street 40, Local Street 30 | confirmed (design speed, not a notified limit) | verified; used for untagged Bengaluru roads (data/speed-blr.json, rule fixed 2026-12-21T12:40Z before the backtest) |

## Derived or assumed (labelled in the JSON)
- Counts per site are assumptions: 6 chevrons, 2 warning signs, 20 delineators per curve; road studs at 9 m on 3 lines (333/km); curve legend 12 sqm.
- Rumble strips (centreline, shoulder, junction) and refuge island costs are derived from Indian SOR items as proxies: cost_status "unconfirmed".
- Speed table cost is a converted US estimate without inflation adjustment (cost_basis "converted estimate").
- Not found: an Indian SOR rate for milled rumble strips, refuge islands or gateways; IRC:67 / IRC:SP:55 speed values (not needed: IRC:99 covers village, school, junction).

## Assumed numbers (status = assumed; no outside source, never stated as fact)

| Number | Value | status | Why it is assumed |
|---|---|---|---|
| Target share (curve markings, speed table, junction rumble) | 1.0 | assumed | assumes the CMF covers every death at the site; CMF studies mostly count all crashes, not deaths |
| Curve-markings quantity per curve | 12 sqm legend area | assumed | only the unit rate (Rs 2,706/sqm) is from the NHIDCL DPR |
| Speed-table cost | US$ 2,090 converted to rupees | assumed | no Indian rate found |
| Junction-rumble cost | proxy from the NHIDCL thermoplastic rate | assumed | marked "unconfirmed" in data/cmf.json |
| Cost year | 2018 NHIDCL rates, not indexed to 2026 | assumed | real costs are higher |
| Death rate 0.4583 per km per year | 2024 deaths / 2022 NH length | assumed (inputs verified) | the lengths are from different years, so it runs a little high; no ghat-level count was found |
| Weak CMFs (speed table 132, junction rumble 9046; also 406, 1645, 2430, 9728) | as in data/cmf.json | assumed (transfer to India) | US/UK study sites; 0.69 of the 1.67 NH 766 deaths (about 41%) rest on the two weak ones in use |
| Local "9 deaths in 3 years" | 9 | assumed | sample input, not a real record |
| Item counts per site | 6 chevrons, 2 warning signs, 20 delineators, studs at 9 m | assumed | see "Derived or assumed" below |
| District: twin carriageway drop | a oneway way with >= 60% of its points within 40 m of a kept way of the same ref is dropped (24.7 km in Kozhikode) | assumed | our own rule so a divided road is not counted twice; lib/district.js |
| District: ordered paths without routing | ways of one ref clipped to the district boundary (OSM relation 2018249), ramps and roundabouts left out; strands between branch nodes are joined only when the road goes straight on within 45 deg; no node used twice; a path is cut where the heading reverses by more than 150 deg within 30 m unless OSM tags a hairpin | assumed | no routing engine; a branch or a cut starts a new piece |
| District: piece length | at most 18 km per piece, same cap as tools/build-stretches.mjs | assumed | keeps each piece one terrain class |
| District: curve count | a run of consecutive 50 m segments with a fitted radius = 1 curve (539) | assumed | our count; not the same definition as other tools' curve counts |
| District: deaths per INR 1 lakh | deaths avoided per year / (total cost INR / 1,00,000) | assumed (derived) | a ratio of our two totals, no outside source |
| District: not-screened km | Overpass length() of whole ways in the district area, so ways crossing the boundary count at full length | assumed (OSM) | OSM coverage of village roads is incomplete; the true figure is likely higher |
| District: context box | places, schools, hospitals and side roads taken within the piece's box padded by 0.01 degree (about 1.1 km) | assumed | wider than every tagging radius (max 350 m), so it does not change the tags |
| Bengaluru: OSM class -> IRC:86 class | motorway = expressway 80; trunk, primary = arterial 60; secondary = sub-arterial 60; tertiary = collector 40; residential/unclassified = local 30 | assumed (mapping) | IRC:86 gives classes by function, OSM tags by its own scheme; mapping fixed before the backtest. IRC:86 values are design speeds: a notified Bengaluru limit by class was not found |
