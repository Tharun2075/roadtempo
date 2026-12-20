"""Browser checks T1, T2, T4 against a running RoadTempo URL.
Usage: python3 tests/browser_check.py <site_url> <cdp_url> <shots_dir>"""
import sys, time, json
from playwright.sync_api import sync_playwright
site, cdp, shots = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3]
results = {}
with sync_playwright() as p:
    b = p.chromium.connect_over_cdp(cdp)
    def fresh():
        ctx = b.new_context(viewport={"width": 1400, "height": 860})
        pg = ctx.new_page(); errs = []
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errs.append(str(e)))
        return ctx, pg, errs
    # T1: bundled stretch renders < 5 s, no console error
    ctx, pg, errs = fresh()
    t0 = time.time()
    pg.goto(site + "/?nonce=%d" % int(t0))
    pg.wait_for_selector("#impact-panel h2", timeout=15000)
    pg.wait_for_function("document.querySelectorAll('path.leaflet-interactive').length > 50", timeout=10000)
    t1 = time.time() - t0
    time.sleep(1.5)
    pg.screenshot(path=f"{shots}/t1-bundled.png")
    results["T1"] = {"seconds": round(t1, 2), "errors": errs[:], "pass": t1 < 5 and not errs,
                     "impact": pg.inner_text("#impact-panel")[:300], "card": pg.inner_text("#segment-card")[:300]}
    before = pg.inner_text("#impact-panel .big")
    pg.fill("#local-deaths", "9"); pg.click("#local-apply"); time.sleep(0.5)
    pg.locator("#impact-panel").screenshot(path=f"{shots}/t5-local-deaths.png")
    after = pg.inner_text("#impact-panel")
    results["T5_local"] = {"before": before, "after": after[:120], "arith0": pg.evaluate("window.__roadtempo.state.impact.arithmetic[0]"),
                           "pass": "local record, 9 deaths" in after and pg.evaluate("window.__roadtempo.state.impact.baseline_used") == "local" and not errs}
    pg.select_option("#stretch-select", "3"); time.sleep(1.2); pg.screenshot(path=f"{shots}/t1-village-stretch.png")
    ctx.close()
    # T2: compute a new ~2 km stretch (follow OSM road) via the same path as drawing
    ctx, pg, errs = fresh()
    pg.goto(site + "/")
    pg.wait_for_selector("#impact-panel h2", timeout=15000)
    t0 = time.time()
    line = [[11.6080, 76.0830], [11.6160, 76.0880], [11.6230, 76.0920]]  # NH766 near Kalpetta (Wayanad)
    res = pg.evaluate("async (l) => { const r = await window.__roadtempo.computeLine(l, {follow:true, label:'test stretch'}); return r ? {n:r.segments.length, km:r.length_m/1000, red:r.segments.filter(s=>s.band!=='ok').length, osm:r.segments.filter(s=>s.posted_source.startsWith('OSM')).length} : null }", line)
    t2 = time.time() - t0
    time.sleep(1.2)
    pg.screenshot(path=f"{shots}/t2-new-stretch.png")
    results["T2"] = {"seconds": round(t2, 2), "result": res, "status": pg.inner_text("#status"), "notice_visible": pg.is_visible("#fallback-notice"),
                     "cm_card": pg.inner_text("#countermeasure-card")[:200], "errors": errs[:],
                     "pass": bool(res) and res["n"] >= 20 and t2 < 10 and not errs}
    ctx.close()
    # T4: Overpass blocked -> fallback notice, bundled still works
    ctx, pg, errs = fresh()
    for host in ["overpass-api.de", "overpass.kumi.systems", "overpass.private.coffee", "maps.mail.ru", "api.openstreetmap.org"]:
        ctx.route(f"**://{host}/**", lambda r: r.abort())
    pg.goto(site + "/")
    pg.wait_for_selector("#impact-panel h2", timeout=15000)
    res = pg.evaluate("async (l) => { const r = await window.__roadtempo.computeLine(l, {follow:true, label:'blocked'}); return r ? r.segments.length : null }", line)
    time.sleep(1)
    pg.screenshot(path=f"{shots}/t4-overpass-blocked.png")
    vis = pg.is_visible("#fallback-notice")
    errs2 = [e for e in errs if "overpass" not in e.lower() and "ERR_FAILED" not in e]
    results["T4"] = {"notice_visible": vis, "notice": pg.inner_text("#fallback-notice")[:200], "segments": res, "errors_other": errs2, "pass": vis and res is not None}
    pg.select_option("#stretch-select", "1"); time.sleep(1)
    results["T4"]["bundled_after_block"] = pg.inner_text("#impact-panel")[:120]
    ctx.close()
    # mobile screenshot
    ctx = b.new_context(viewport={"width": 390, "height": 844}); pg = ctx.new_page(); pg.goto(site + "/"); pg.wait_for_selector("#impact-panel h2", timeout=15000); time.sleep(1.2)
    results["mobile_overflow"] = pg.evaluate("document.documentElement.scrollWidth > window.innerWidth")
    pg.screenshot(path=f"{shots}/mobile.png"); ctx.close()
print(json.dumps(results, indent=1))
