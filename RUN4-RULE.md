# Run 4 rule (frozen before any outcome run; exploratory)

Written 2026-12-21 without opening the black-spot locations. Nothing below changes after the outcome run.
A bug found later is fixed, named, and both results are reported.

## Windows
- Road network = the run-2 build, unchanged: tools/build-city.mjs, SCOPE=all, SPEED=irc86, Geofabrik southern-zone-261220, relation 7902476
  (must reproduce 849.3 km / 16,967 segments of 50 m; otherwise stop).
- Each run-2 piece (one named road, ordered path, <= 18 km) is cut into consecutive windows of 10 segments (500 m) from its start.
  A tail of < 5 segments joins the previous window; a piece shorter than 250 m is one window. No length weighting anywhere.
- Window line = the polyline through its segment midpoints. Window class = the most common highway tag of its segments (ties: higher class).

## Components (per window)
- Exposure E: edge betweenness (Brandes, length-weighted, undirected) on the drivable trunk/primary/secondary/tertiary graph
  (+ their _link ramps) from the same OSM extract, inside the boundary bbox. Sampled: 400 source nodes, seed 20261221.
  Each segment midpoint takes the betweenness of the nearest graph edge within 50 m (else 0); E = mean over the window.
- Junctions J: OSM graph nodes of degree >= 3 (lib/osm.js parseOsm junctions, all road types) within 30 m of the window line.
- Speed gap G: mean over segments of max(0, posted_kmh - safe_kmh) from the run-2 speed rule.

## Scores (rank descending, ties by window order)
- Run 4: pct(E) + 0.25*pct(J) + 0.25*pct(G); pct = percentile rank among all windows. Exposure leads.
- C1 exposure only: E.  C2 junction + class: J + class bonus (trunk 2, primary 1, secondary 0, other 0) as pct(J)+0.25*bonus/2.
- C3 speed gap only: G (run-2 speed gap re-cut to 500 m windows).
- Run 2 (reference): its published top-200 sites, each as the line through its own segment midpoints.

## Metrics
- Black spots: the 56 placed-or-approx geocodes (primary) and the 46 exact geocodes (secondary).
- Hit = black spot within R of ANY ranked window line (point-to-polyline). Hit rate = hit spots / all spots.
- PRIMARY cell: N200, R = 250 m, 56 set. Secondary: N50/N100 at 250 m, N200 at 100 m, 46 set at N200 250 m.
- Wilson 95% interval for the primary hit rate.

## Baselines (1,000 draws each, seed 20261221)
- A2: N windows drawn uniformly from all windows.
- B2: N windows drawn matched to the ranked set's class counts (same number per class).
- p = (1 + #draws >= ours) / (1 + draws). Reported for every list vs A2 and B2.

## Stop rule
If building or tuning needs any look at the black spots, stop and report BLOCKED. One outcome run only.
