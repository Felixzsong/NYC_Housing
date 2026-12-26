(async function () {
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
  };
  let data, geo, zipGeo;
  try {
    [data, geo, zipGeo] = await Promise.all([d3.json("data/site.json"), d3.json("data/boroughs.geojson"), d3.json("data/zips.geojson")]);
  } catch (e) {
    $("map-wrap").textContent = "The map data did not load. If you opened this file directly, run a local web server instead (see the README).";
    return;
  }
  const names = Object.keys(data.boroughs);
  const B = data.boroughs, Z = data.zips;
  const pct = d3.format(".1%"), signed = (v) => (v < 0 ? "−" : "+") + d3.format(".1%")(Math.abs(v)), int = d3.format(",");
  const points = (v) => `${v < 0 ? "−" : "+"}${Math.abs(v * 100).toFixed(1)} pts`;
  const whole = (v) => { const n = Math.round(v * 100); return `${n < 0 ? "−" : n > 0 ? "+" : ""}${Math.abs(n)}%`; };
  const ratio = (p) => p[1] / p[0] - 1;

  // The average over a borough's ZIP areas, weighted by where people live.
  const job = () => data.jobs[state.work].replace(/ \(.*/, "");
  const commuteTo = (b) => { const zs = Object.values(Z).filter((z) => z.borough === b); return d3.sum(zs, (z) => z.population * z.commute[state.work]) / d3.sum(zs, (z) => z.population); };
  const money = (v) => `$${d3.format(",.0f")(v)}`;
  const rentOf = (z) => Z[z].rent[1];
  const rentIn = (b) => { const zs = Object.values(Z).filter((z) => z.borough === b && z.rent[1] != null); return d3.sum(zs, (z) => z.population * z.rent[1]) / d3.sum(zs, (z) => z.population); };
  // The rent slider runs from RENT.min to RENT.max; its last stop means any price.
  const RENT = { min: 2000, max: 6000, step: 100 };
  const budgetSet = () => state.budget < RENT.max;
  const fits = (z) => !budgetSet() || (rentOf(z) != null && rentOf(z) <= state.budget);
  // Rent, crime and commute have a single figure, so they ignore the year buttons.
  const view = () => (LAYERS[state.layer].noChange ? "1" : state.view);

  // good: which direction is better. value(b, y): y is 0 for 2025, 1 for 2026.
  const LAYERS = {
    overall: { tab: "Best overall", note: "Weighted score out of 100. Choose a borough to zoom in.",
      ends: ["Lower score", "Higher score"], fmt: (v) => String(Math.round(v)) },
    rent: { tab: "Rent", good: -1, short: "Rent", noChange: true, note: "Typical asking rent per month, November 2026, all home sizes together. Choose a borough, then a neighborhood.",
      value: (b) => rentIn(b), fmt: (v) => money(v), fact: "typical asking rent per month", ends: ["Lower rent", "Higher rent"] },
    crime: { tab: "Crime", good: -1, short: "Crime", noChange: true, right: "2025", note: "Felonies reported to police per 1,000 residents, 2025. Busy areas look higher because visitors are not counted as residents.",
      value: (b) => 1000 * B[b].crime[0] / B[b].population, fmt: (v) => v.toFixed(0), fact: "felonies per 1,000 residents", ends: ["Fewer felonies", "More felonies"] },
    housing: { tab: "Housing violations", good: -1, short: "Housing violations", note: "Housing code violations per 1,000 residents, January 1 to November 15. Choose a borough, then a neighborhood.",
      changeNote: "Change in the number of housing code violations, 2025 to 2026.",
      value: (b, y) => 1000 * B[b].housing.total[y] / B[b].population, change: (b) => ratio(B[b].housing.total), fmt: (v) => v.toFixed(0), cfmt: signed,
      fact: "per 1,000 residents", ends: ["Fewer violations", "More violations"], cends: ["Fewer violations", "More violations"] },
    calls: { tab: "311 calls", good: -1, short: "311 calls", note: "Quality-of-life complaints per 1,000 residents, January 1 to November 15. Choose a borough, then a neighborhood.",
      changeNote: "Change in quality-of-life complaints, 2025 to 2026.",
      value: (b, y) => 1000 * B[b].calls.total[y] / B[b].population, change: (b) => ratio(B[b].calls.total), fmt: (v) => v.toFixed(0), cfmt: signed,
      fact: "per 1,000 residents", ends: ["Fewer calls", "More calls"], cends: ["Fewer calls", "More calls"],
      chart: { title: "Complaints per month", get: (b) => B[b].calls.monthly.map((m) => m.slice(0, 10)), fmt: d3.format("~s"), zero: true } },
    commute: { tab: "Commute", good: -1, short: "Commute", noChange: true, get note() { return `Estimated weekday morning minutes to ${job()}, door to door by subway. Choose a borough, then a neighborhood.`; },
      value: (b) => commuteTo(b), fmt: (v) => `${v.toFixed(0)} min`, get fact() { return `to ${job()}`; }, ends: ["Shorter", "Longer"] },
    subway: { tab: "Subway", good: 1, short: "Subway", note: "Average daily station entries per 100 residents. Shows use, not reliability.",
      changeNote: "Change in average daily subway ridership, 2025 to 2026.",
      value: (b, y) => 100 * B[b].subway.daily[y] / B[b].population, change: (b) => ratio(B[b].subway.daily), fmt: (v) => v.toFixed(v < 10 ? 1 : 0), cfmt: signed,
      fact: "daily entries per 100 residents", ends: ["Fewer entries", "More entries"], cends: ["Ridership fell", "Ridership grew"],
      chart: { title: "Average daily riders by month", get: (b) => B[b].subway.monthly, fmt: d3.format("~s"), zero: true } },
    parks: { tab: "Parks", good: 1, short: "Parks", note: "Share of park inspections rated acceptable, January to September. Each dot is one site.",
      changeNote: "Change in the acceptable share, 2025 to 2026, in percentage points.",
      value: (b, y) => B[b].parks.share[y], change: (b) => B[b].parks.share[1] - B[b].parks.share[0], fmt: pct, cfmt: points,
      fact: "of inspections acceptable", ends: ["", ""], cends: ["Got worse", "Improved"],
      chart: { title: "Acceptable share by month", get: (b) => B[b].parks.monthly, fmt: d3.format(".0%"), zero: false } },
  };
  const MEASURES = ["crime", "housing", "calls", "commute", "subway", "parks"];
  const VIEWS = { 1: "2026", 0: "2025", change: "Change" };
  const GREEN = d3.interpolateRgbBasis(["#d3e8d2", "#7dbd9a", "#1c8a68", "#0b4a37"]);
  const CLAY = d3.interpolateRgbBasis(["#f8e6cd", "#ecb083", "#cc6238", "#8a2611"]);
  const DIV = d3.interpolateRgbBasis(["#00795c", "#7dbfa6", "#f1eee4", "#e6a288", "#b8391f"]);
  // Checked for colorblind separation: green, ochre and clay stay distinct.
  const RATING = [["All acceptable", "#00795c"], ["Mixed", "#e3a21a"], ["None acceptable", "#b8391f"]];

  const state = { layer: "overall", view: "1", selected: null, zip: null, work: 0, budget: 6000, weights: { crime: 5, housing: 5, calls: 5, commute: 5, subway: 5, parks: 5 } };

  // Layers with figures by ZIP area. Pairs are [2025, 2026]; a year we lack is null.
  const allZips = Object.keys(Z);
  const ZIPS = {
    housing: { pair: (z) => Z[z].total, many: "Most violations", unit: "violations per 1,000 residents" },
    calls: { pair: (z) => Z[z].calls?.total ?? [null, null], many: "Most calls", unit: "calls per 1,000 residents" },
    rent: { pair: (z) => [null, rentOf(z)], many: "Lowest rents", low: true, text: (v) => `${money(v)} a month`, none: "No rent figure" },
    crime: { pair: (z) => [null, Z[z].crime[0]], many: "Most felonies", unit: "felonies per 1,000 residents" },
    commute: { pair: (z) => [null, Z[z].commute[state.work]], many: "Longest commutes", get unit() { return `minutes to ${job()}`; } },
  };
  const zipRate = (m, z, y) => { const n = ZIPS[m].pair(z)[y]; return n == null ? null : m === "commute" || m === "rent" ? n : 1000 * n / Z[z].population; };
  // A percentage change means little on a handful of records, so small ZIP areas get none.
  const zipChange = (m, z) => { const p = ZIPS[m].pair(z); return p[0] >= 100 && p[1] != null ? ratio(p) : null; };
  const zipChangeColor = d3.scaleLinear([-0.4, 0.4], [0, 1]).clamp(true);
  function measureZips(m) {
    const M = ZIPS[m];
    const has = [0, 1].map((y) => allZips.some((z) => M.pair(z)[y] != null));
    M.has = (view) => (view === "change" ? has[0] && has[1] : has[+view]);
    // Top out at the 98th percentile so one extreme area does not wash out the rest.
    const all = d3.sort(allZips.flatMap((z) => [zipRate(m, z, 0), zipRate(m, z, 1)]).filter((v) => v != null));
    M.color = (m === "housing" ? d3.scaleSqrt([0, d3.quantile(all, 0.98)], [0, 1]) : d3.scaleLinear([d3.quantile(all, 0.02), d3.quantile(all, 0.98)], [0, 1])).clamp(true);
  }
  Object.keys(ZIPS).forEach(measureZips);


  // Neighborhood points: where a ZIP area ranks among all of them, 100 being the best. Ranks, unlike
  // the raw figures, are not stretched by one extreme area. Subway has no ZIP figures, so it is left out.
  const parksIn = d3.rollup(data.sites.filter((d) => d[8]), (s) => ({ sites: s.length,
    ok: [0, 1].map((y) => d3.sum(s, (d) => d[4 + 2 * y])), n: [0, 1].map((y) => d3.sum(s, (d) => d[5 + 2 * y])) }), (d) => d[8]);
  const noParks = { sites: 0, ok: [0, 0], n: [0, 0] };
  // Many ZIP areas have few inspections, or none. Adding five at the borough's average keeps those from landing at 0 or 100 by luck.
  const parksEstimate = (z) => { const p = parksIn.get(z) ?? noParks; return (p.ok[1] + 5 * B[Z[z].borough].parks.share[1]) / (p.n[1] + 5); };
  const ZIP_MEASURES = ["crime", "housing", "calls", "commute", "parks"];
  const rankZips = (m) => {
    const v = (z) => (m === "parks" ? parksEstimate(z) : -zipRate(m, z, 1));   // higher is better
    const all = allZips.map(v);
    return Object.fromEntries(allZips.map((z) => {
      const below = all.filter((x) => x < v(z)).length, same = all.filter((x) => x === v(z)).length - 1;
      return [z, 100 * (below + same / 2) / (all.length - 1)];
    }));
  };
  const zipPoints = Object.fromEntries(ZIP_MEASURES.map((m) => [m, rankZips(m)]));
  function zipScores() {
    const total = d3.sum(ZIP_MEASURES, (m) => state.weights[m]);
    return total ? Object.fromEntries(allZips.map((z) => [z, d3.sum(ZIP_MEASURES, (m) => state.weights[m] * zipPoints[m][z]) / total])) : null;
  }

  function scores() {
    const parts = {};
    for (const k of MEASURES) {
      const L = LAYERS[k], [lo, hi] = d3.extent(names, (b) => L.value(b, 1));
      for (const b of names) {
        const t = 100 * (L.value(b, 1) - lo) / (hi - lo);
        (parts[b] ??= {})[k] = L.good > 0 ? t : 100 - t;
      }
    }
    const total = d3.sum(MEASURES, (k) => state.weights[k]);
    return total ? Object.fromEntries(names.map((b) => [b, d3.sum(MEASURES, (k) => state.weights[k] * parts[b][k]) / total])) : null;
  }

  // ---------- map ----------
  const svg = d3.select("#map"), root = svg.append("g");
  const gB = root.append("g"), gZ = root.append("g"), gE = root.append("g"), gS = root.append("g"), gL = svg.append("g");
  const projection = d3.geoMercator(), path = d3.geoPath(projection);
  const LABEL_AT = { Bronx: [-73.865, 40.852], Brooklyn: [-73.947, 40.645], Manhattan: [-73.972, 40.778], Queens: [-73.81, 40.712], "Staten Island": [-74.15, 40.58] };
  let k = d3.zoomIdentity;
  const zoom = d3.zoom().scaleExtent([1, 24]).on("zoom", (e) => { k = e.transform; root.attr("transform", k); place(); });
  svg.call(zoom).on("dblclick.zoom", null);
  const motion = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1;
  const step = (f) => svg.transition().duration(250 * motion).call(zoom.scaleBy, f);
  /** Pan and zoom over half a second to the chosen neighborhood or borough, or back to the city. */
  function focusMap(ms = 500) {
    const f = state.zip ? zipGeo.features.find((x) => x.properties.zip === state.zip)
      : state.selected ? geo.features.find((x) => x.properties.name === state.selected) : null;
    let to = d3.zoomIdentity;
    if (f) {
      const { clientWidth: w, clientHeight: h } = $("map-wrap"), [[x0, y0], [x1, y1]] = path.bounds(f);
      const s = Math.min(state.zip ? 9 : 5, (state.zip ? 0.4 : 0.86) * Math.min(w / (x1 - x0), h / (y1 - y0)));
      to = d3.zoomIdentity.translate(w / 2 - s * (x0 + x1) / 2, h / 2 - s * (y0 + y1) / 2).scale(s);
    }
    if (ms * motion) svg.transition().duration(ms).ease(d3.easeCubicInOut).call(zoom.transform, to);
    else svg.interrupt().call(zoom.transform, to);
  }
  $("zin").onclick = () => step(1.8);
  $("zout").onclick = () => step(1 / 1.8);
  $("zfit").onclick = () => select(null);

  const boro = gB.selectAll("path").data(geo.features).join("path").attr("class", "boro")
    .attr("tabindex", 0).attr("role", "button")
    .on("click", (e, f) => select(f.properties.name))
    .on("keydown", (e, f) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(f.properties.name); } });
  const site = gS.selectAll("circle").data(data.sites).join("circle").attr("class", "site")
    .on("mousemove", (e, d) => tip(e, d[0], siteText(d))).on("mouseleave", hideTip)
    .on("click", (e, d) => { if (names[d[1]] !== state.selected) select(names[d[1]]); else tip(e, d[0], siteText(d)); });
  // The first click goes to the borough; once there, a click opens the neighborhood.
  const pick = (z) => (Z[z].borough === state.selected ? selectZip(z) : select(Z[z].borough));
  const zip = gZ.selectAll("path").data(zipGeo.features).join("path").attr("class", "zip")
    .attr("tabindex", 0).attr("role", "button")
    .on("click", (e, f) => pick(f.properties.zip))
    .on("keydown", (e, f) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(f.properties.zip); } })
    .on("mouseleave", hideTip);
  const edge = gE.selectAll("path").data(geo.features).join("path").attr("class", "edge");
  const label = gL.selectAll("text").data(names).join("text").attr("class", "lab");
  label.append("tspan").attr("class", "l1"); label.append("tspan").attr("class", "l2");

  const siteText = (d) => [0, 1].map((y) => {
    const [ok, n] = [d[4 + 2 * y], d[5 + 2 * y]];
    return `${data.years[y]}: ${n ? `${ok} of ${n} inspection${n > 1 ? "s" : ""} acceptable` : "not inspected"}`;
  }).join("\n");
  const rating = (d, y) => (d[4 + 2 * y] === d[5 + 2 * y] ? 0 : d[4 + 2 * y] ? 1 : 2);

  function resize() {
    const { clientWidth: w, clientHeight: h } = $("map-wrap");
    svg.attr("viewBox", `0 0 ${w} ${h}`);
    projection.fitExtent([[16, 16], [w - 16, h - 16]], geo);
    boro.attr("d", path); zip.attr("d", path); edge.attr("d", path);
    site.each(function (d) { const [x, y] = projection([d[2], d[3]]); this.setAttribute("cx", x); this.setAttribute("cy", y); });
    zoom.translateExtent([[-w / 2, -h / 2], [1.5 * w, 1.5 * h]]).extent([[0, 0], [w, h]]);
    place(); focusMap(0);
  }
  function place() {
    const size = $("map-wrap").clientWidth < 600 ? 12 : 15;
    label.attr("font-size", size).each(function (b) {
      const [x, y] = k.apply(projection(LABEL_AT[b]));
      d3.select(this).attr("y", y).selectAll("tspan").attr("x", x);
      d3.select(this).select(".l2").attr("dy", "1.2em");
    });
    const r = Math.min(7, 2.4 * Math.sqrt(k.k));
    if (state.layer === "parks") site.attr("r", r / k.k).attr("stroke-width", 0.6 / k.k);
  }
  function tip(e, title, text) {
    const t = $("tip"), box = $("map-wrap").getBoundingClientRect();
    t.replaceChildren(el("b", { textContent: title }), ...text.split("\n").map((s) => el("div", { textContent: s })));
    t.hidden = false;
    const x = e.clientX - box.left, y = e.clientY - box.top;
    t.style.left = Math.max(4, Math.min(x + 14, box.width - t.offsetWidth - 6)) + "px";
    t.style.top = (y + 16 + t.offsetHeight > box.height ? y - t.offsetHeight - 10 : y + 16) + "px";
  }
  function hideTip() { $("tip").hidden = true; }

  // ---------- drawing ----------
  function drawMap(score) {
    const L = LAYERS[state.layer], change = view() === "change" && state.layer !== "overall";
    const dots = state.layer === "parks" && !change;
    const val = (b) => (state.layer === "overall" ? score?.[b] : change ? L.change(b) : L.value(b, +view()));
    const fmt = change ? L.cfmt : L.fmt;
    let color, ramp;
    if (state.layer === "overall") { ramp = GREEN; const s = d3.scaleLinear([0, 100], [0, 1]); color = (v) => ramp(s(v)); }
    else if (change) {
      const m = d3.max(names, (b) => Math.abs(L.change(b)));
      ramp = L.good > 0 ? (t) => DIV(1 - t) : DIV;
      color = (v) => ramp(0.5 + v / m / 2);
    } else {
      ramp = L.good > 0 ? GREEN : CLAY;
      const [lo, hi] = d3.extent(names.flatMap((b) => [L.value(b, 0), L.value(b, 1)]));   // same scale both years
      const s = (state.layer === "subway" ? d3.scaleSqrt : d3.scaleLinear)([lo, hi], [0.05, 1]);
      color = (v) => ramp(s(v));
    }
    boro.attr("fill", (f) => { const v = val(f.properties.name); return v == null ? "#c9c8bb" : dots ? "#fffdf6" : color(v); })
      .classed("on", (f) => f.properties.name === state.selected)
      .attr("aria-label", (f) => { const v = val(f.properties.name); return `${f.properties.name}: ${v == null ? "no score" : fmt(v)}`; })
      .on("mousemove", (e, f) => { const v = val(f.properties.name); if (v != null) tip(e, f.properties.name, change ? `${fmt(v)} from 2025` : `${fmt(v)} ${L.fact ?? "out of 100"}`); })
      .on("mouseleave", hideTip);
    boro.filter(".on").raise();
    label.select(".l1").text((b) => b);
    label.select(".l2").text((b) => { const v = val(b); return v == null ? "" : fmt(v); });
    // Shade ZIP areas where this layer and year have them. Otherwise show the outlines once a borough is chosen.
    const m = state.layer, byZip = !!ZIPS[m]?.has(view());
    const zs = m === "overall" && (state.selected || budgetSet()) ? zipScores() : null;
    const zv = (z) => (change ? zipChange(m, z) : zipRate(m, z, +view()));
    const zipText = (z) => {
      const r = rentOf(z);
      if (zs) return `Scores ${Math.round(zs[z])} out of 100. ${r == null ? "No rent figure" : `${money(r)} a month${fits(z) ? "" : ", over your limit"}`}`;
      if (!byZip) return "Choose for neighborhood details";
      const v = zv(z);
      return v == null ? ZIPS[m].none ?? "Too few to compare" : ZIPS[m].text ? ZIPS[m].text(v) : change ? `${signed(v)} from 2025` : `${v.toFixed(0)} ${ZIPS[m].unit}`;
    };
    const away = (b) => state.selected && b !== state.selected;
    boro.classed("away", (f) => away(f.properties.name));
    site.classed("away", (d) => away(names[d[1]]));
    zip.attr("display", (f) => (byZip || (zs && !state.selected) || Z[f.properties.zip].borough === state.selected ? null : "none"))
      .classed("away", (f) => away(Z[f.properties.zip].borough))
      .classed("on", (f) => f.properties.zip === state.zip)
      .classed("outline", !byZip && !zs)
      .attr("fill", (f) => { if (zs) { const z = f.properties.zip; return fits(z) ? GREEN(zs[z] / 100) : rentOf(z) == null ? "#c9c8bb" : "#f4f0e2"; } if (!byZip) return "transparent"; const v = zv(f.properties.zip); return v == null ? "#c9c8bb" : change ? DIV(zipChangeColor(v)) : CLAY(ZIPS[m].color(v)); })
      .attr("aria-label", (f) => `${f.properties.zip}, ${zipName(f.properties.zip)}: ${zipText(f.properties.zip)}`)
      .on("mousemove", (e, f) => tip(e, `${f.properties.zip} ${zipName(f.properties.zip)}`, zipText(f.properties.zip)));
    zip.filter(".on").raise();
    gE.attr("display", byZip || zs || state.selected ? null : "none");
    edge.classed("on", (f) => f.properties.name === state.selected);
    label.attr("display", (b) => (state.selected ? "none" : null));   // the panel names the place once zoomed in
    gS.attr("display", dots ? null : "none");
    if (dots) {
      const y = +view();
      site.attr("display", (d) => (d[5 + 2 * y] ? null : "none")).attr("fill", (d) => RATING[rating(d, y)][1]);
    }
    $("layer-note").textContent = (change ? L.changeNote : L.note) + (ZIPS[m] && !byZip ? " Neighborhood figures cover 2026 only." : "");
    if (zs) $("layer-note").textContent = `Neighborhood scores, compared with all ${allZips.length} ZIP areas. Subway use is left out.${budgetSet() ? ` Shaded areas rent for ${money(state.budget)} or less.` : ""}`;
    if (zs && !state.selected) label.select(".l2").text((b) => { const all = allZips.filter((z) => Z[z].borough === b); return `${all.filter(fits).length} of ${all.length} areas`; });
    const ends = change ? L.cends : L.ends;
    const over = el("i"); over.style.cssText = "background:#f4f0e2;border:1px solid #949b86";
    const none = el("i"); none.style.background = "#c9c8bb";
    $("legend").replaceChildren(...(dots
      ? RATING.map(([t, c]) => { const i = el("i"); i.style.background = c; return el("span", {}, i, t); })
      : [(() => { const i = el("i", { className: "ramp" }); i.style.background = `linear-gradient(90deg, ${d3.range(0, 1.01, 0.1).map((t) => ramp(t))})`; return el("span", {}, ends[0], i, ends[1]); })(),
        ...(byZip && change ? [el("span", {}, none, "Too few to compare")] : []),
        ...(zs && budgetSet() ? [el("span", {}, over, "Over your limit")] : []),
        ...(m === "rent" || (zs && budgetSet()) ? [el("span", {}, none, "No rent figure")] : [])]));
  }

  function drawSide(score) {
    const side = $("side");
    if (state.zip) return drawZip(side, state.zip);
    if (state.selected) return drawBorough(side, state.selected, score);
    const overall = state.layer === "overall", L = LAYERS[state.layer], change = view() === "change" && !overall;
    const v = (b) => (overall ? score?.[b] : change ? L.change(b) : L.value(b, +view()));
    const good = overall ? 1 : L.good;
    if (overall && !score) return side.replaceChildren(el("h2", { textContent: "Set a priority" }), el("p", { className: "sub", textContent: "Turn on at least one below to rank the boroughs." }));
    const order = d3.sort(names, (b) => -good * v(b)), max = overall ? 100 : d3.max(names, (b) => Math.abs(v(b)));
    side.replaceChildren(
      el("h2", { textContent: overall ? "Boroughs, best first" : `${L.short}: ${change ? "biggest improvement" : state.layer === "subway" ? "busiest" : "best"} first` }),
      el("p", { className: "sub", textContent: "Choose a borough for its details." }),
      el("ol", { className: "rank" }, ...order.map((b, i) => {
        const bar = el("i"); bar.style.width = `${100 * Math.abs(v(b)) / max}%`;
        return el("li", {}, el("button", { type: "button", onclick: () => select(b) },
          el("span", { className: "n", textContent: i + 1 }), el("span", { className: "nm", textContent: b }),
          el("span", { className: "sc", textContent: (change ? L.cfmt : L.fmt)(v(b)) }), el("span", { className: "bar" }, bar)));
      })));
    if (ZIPS[state.layer]?.has(view())) side.append(zipList(allZips, "city"));
    if (overall && budgetSet()) side.append(bestList(null));
  }

  const zipName = (z) => Z[z].name.replaceAll("/", ", ");
  function zipList(zips, where) {
    const change = view() === "change", y = change ? 1 : +view();
    const m = state.layer, v = (z) => (change ? zipChange(m, z) : zipRate(m, z, y));
    const top = d3.sort(zips.filter((z) => v(z) != null), (z) => (ZIPS[m].low ? 1 : -1) * v(z)).slice(0, 8);
    return el("div", { className: "chart" }, el("h3", { textContent: `${change ? "Biggest increases" : ZIPS[m].many} in the ${where}` }),
      el("p", { className: "sub", textContent: m === "crime" ? "Felonies per 1,000 residents in 2025, by ZIP area" : m === "rent" ? "Asking rent per month, by ZIP area" : m === "commute" ? `Minutes to ${job()}, by ZIP area` : change ? "Change from 2025, by ZIP area" : `Per 1,000 residents in ${data.years[y]}, by ZIP area` }),
      el("ol", { className: "rank zips" }, ...top.map((z) => el("li", {}, el("button", { type: "button", onclick: () => selectZip(z) },
        el("span", { className: "n", textContent: z }), el("span", { className: "nm", textContent: zipName(z) }),
        el("span", { className: "sc", textContent: change ? signed(v(z)) : m === "rent" ? money(v(z)) : v(z).toFixed(0) }))))));
  }

  const plainType = (k) => (k === "Noise" ? "other noise" : k.replace(/^Noise - (.*)$/, "$1 noise").toLowerCase());

  function scoreRows(z) {
    const zs = zipScores();
    if (!zs) return [el("p", { className: "sub", textContent: "Turn up a slider other than subway for a neighborhood score." })];
    const place = (zips) => 1 + zips.filter((q) => zs[q] > zs[z]).length;
    const b = Z[z].borough, near = allZips.filter((q) => Z[q].borough === b);
    return [
      el("p", { className: "score" }, el("b", { textContent: Math.round(zs[z]) }), " out of 100"),
      el("p", { className: "sub", textContent: `Number ${place(near)} of ${near.length} in ${b} and ${place(allZips)} of ${allZips.length} citywide, for your priorities.` }),
      ...ZIP_MEASURES.map((m) => {
        const bar = el("i"); bar.style.width = `${zipPoints[m][z]}%`;
        return el("div", { className: `part${state.weights[m] ? "" : " off"}` }, el("span", { textContent: LAYERS[m].short }), el("span", { className: "bar" }, bar),
          el("span", { className: "v", textContent: state.weights[m] ? Math.round(zipPoints[m][z]) : "Off" }));
      })];
  }

  function drawZip(side, z) {
    const a = Z[z], b = a.borough, c = zipChange("housing", z), p = parksIn.get(z) ?? noParks;
    const rank = (m) => `Ranks ${1 + allZips.filter((q) => zipRate(m, q, 1) > zipRate(m, z, 1)).length} of ${allZips.length} ZIP areas, where 1 has the most.`;
    const calls = a.calls, callChange = zipChange("calls", z), called = zipRate("calls", z, 1);
    const topTypes = calls ? d3.sort(Object.entries(calls.types), (d) => -d[1][1]).slice(0, 3) : [];
    const row = (k, v, note, right) => el("div", { className: "fact still" }, el("span", { className: "k", textContent: k }), el("span", { className: "v", textContent: v }), el("small", { textContent: note }), el("small", { textContent: right }));
    const count = (k, key, note) => row(k, int(a[key][1]), note, `${int(a[key][0])} in 2025`);
    const share = (y) => (p.n[y] ? d3.format(".0%")(p.ok[y] / p.n[y]) : "none rated");
    side.replaceChildren(
      el("button", { type: "button", className: "link", textContent: `Back to ${b}`, onclick: () => selectZip(null) }),
      el("h2", { textContent: zipName(z) }),
      el("p", { className: "sub", textContent: `ZIP ${z}, ${b}. About ${int(a.population)} residents.` }),
      ...scoreRows(z),
      el("h3", { className: "group", textContent: "In this neighborhood" }),
      rentOf(z) == null ? row("Rent", "No data", "Zillow has no figure here", `${b}: ${money(rentIn(b))}`)
        : row("Rent", money(rentOf(z)), `per month${a.rent[0] ? `, ${signed(ratio(a.rent))} from 2025` : ""}${fits(z) ? "" : ", over your limit"}`, `${b}: ${money(rentIn(b))}`),
      row("Felonies", zipRate("crime", z, 1).toFixed(0), "per 1,000 residents, 2025", `${b}: ${LAYERS.crime.fmt(LAYERS.crime.value(b))}`),
      el("p", { className: "sub", textContent: `${rank("crime")} Police recorded ${int(a.crime[0])} felonies, ${int(a.crime[1])} misdemeanors and ${int(a.crime[2])} minor offenses.` }),
      row("Housing violations", zipRate("housing", z, 1).toFixed(0), "per 1,000 residents", `${b}: ${LAYERS.housing.value(b, 1).toFixed(0)}`),
      el("p", { className: "sub", textContent: rank("housing") }),
      row("All violations", int(a.total[1]), c == null ? "too few for a percentage" : `${signed(c)} from 2025`, `${int(a.total[0])} in 2025`),
      count("Immediately hazardous", "C", "Class C"),
      count("Rent-impairing", "impairing", "can allow a tenant to withhold rent"),
      ...(called == null ? [] : [
        row("311 calls", called.toFixed(0), callChange == null ? "per 1,000 residents" : `per 1,000 residents, ${signed(callChange)} from 2025`, `${b}: ${LAYERS.calls.value(b, 1).toFixed(0)}`),
        el("p", { className: "sub", textContent: `${rank("calls")} Top complaints: ${topTypes.map(([k, n]) => `${plainType(k)} (${d3.format(".0%")(n[1] / calls.total[1])})`).join(", ")}.` })]),
      row("Commute", LAYERS.commute.fmt(zipRate("commute", z, 1)), `to ${job()}, estimated`, `${b}: ${LAYERS.commute.fmt(LAYERS.commute.value(b))}`),
      p.sites ? row("Parks", share(1), `${p.ok[1]} of ${p.n[1]} inspections acceptable`, p.n[0] ? `${share(0)} in 2025` : "none rated in 2025")
        : row("Parks", "No data", "no rated inspections here", `${b}: ${pct(B[b].parks.share[1])}`),
      el("h3", { className: "group", textContent: `Known only for all of ${b}` }),
      ...(called == null ? ["calls", "subway"] : ["subway"]).map((m) => row(LAYERS[m].short, LAYERS[m].fmt(LAYERS[m].value(b, 1)), LAYERS[m].fact, `${LAYERS[m].cfmt(LAYERS[m].change(b))} from 2025`)));
  }

  function bestList(b) {
    const zs = zipScores();
    if (!zs) return el("p", { className: "sub after", textContent: "Turn up a slider other than subway to score neighborhoods." });
    const here = allZips.filter((z) => !b || Z[z].borough === b), top = d3.sort(here.filter(fits), (z) => -zs[z]).slice(0, 8);
    const unknown = here.filter((z) => rentOf(z) == null).length;
    const where = b === "Bronx" ? "the Bronx" : b ?? "the city", limit = budgetSet() ? ` for ${money(state.budget)} or less` : "";
    const note = budgetSet() && unknown ? ` ${unknown} ${unknown > 1 ? "areas have" : "area has"} no rent figure and ${unknown > 1 ? "are" : "is"} left out.` : "";
    if (!top.length) return el("p", { className: "sub after", textContent: `No neighborhoods found in ${where}${limit}.${note}` });
    return el("div", { className: "chart" }, el("h3", { textContent: `Best neighborhoods in ${where}${limit}` }),
      el("p", { className: "sub", textContent: `Score out of 100 for your priorities, by ZIP area.${note}` }),
      el("ol", { className: "rank zips" }, ...top.map((z) => el("li", {}, el("button", { type: "button", onclick: () => selectZip(z) },
        el("span", { className: "n", textContent: z }), el("span", { className: "nm", textContent: zipName(z) }), el("span", { className: "sc", textContent: Math.round(zs[z]) }))))));
  }

  function hoodPicker(b) {
    const pickOne = el("select", { id: "hood", onchange: (e) => e.target.value && selectZip(e.target.value) },
      el("option", { value: "", textContent: "Choose one" }),
      ...d3.sort(Object.keys(Z).filter((z) => Z[z].borough === b), zipName).map((z) => el("option", { value: z, textContent: `${zipName(z)} (${z})` })));
    return el("div", { className: "chart" }, el("label", { htmlFor: "hood", className: "pick", textContent: "Neighborhoods" }), pickOne,
      el("p", { className: "sub", textContent: "Or choose an outline on the map." }));
  }

  function drawBorough(side, b, score) {
    const place = score && 1 + names.filter((x) => score[x] > score[b]).length;
    const kids = [
      el("button", { type: "button", className: "link", textContent: "Back to all boroughs", onclick: () => select(null) }),
      el("h2", { textContent: b }),
      el("p", { className: "sub", textContent: score ? `Scores ${Math.round(score[b])} out of 100, number ${place} of 5 for your priorities.` : "Set a priority below for a score." }),
      ...["rent", ...MEASURES].map((m) => {
        const L = LAYERS[m];
        return el("button", { type: "button", className: "fact", onclick: () => { state.layer = m; draw(); } },
          el("span", { className: "k", textContent: L.short }), el("span", { className: "v", textContent: L.fmt(L.value(b, 1)) }),
          el("small", { textContent: L.fact }),
          el("small", { textContent: L.noChange ? L.right ?? "average" : `${L.cfmt(L.change(b))} from 2025` }));
      })];
    const L = LAYERS[state.layer];
    if (L.chart) kids.push(lineChart(b, L.chart));
    if (state.layer === "housing") {
      const h = B[b].housing;
      kids.push(el("p", { className: "sub after", textContent: `${int(h.total[1])} violations in 2026. ${pct(h.C[1] / h.total[1])} were immediately hazardous and ${pct(h.impairing[1] / h.total[1])} were rent-impairing, against ${pct(h.C[0] / h.total[0])} and ${pct(h.impairing[0] / h.total[0])} in 2025.` }),
        zipList(Object.keys(Z).filter((z) => Z[z].borough === b), "borough"));
    } else {
      if (ZIPS[state.layer]?.has(view())) kids.push(zipList(allZips.filter((z) => Z[z].borough === b), "borough"));
      if (state.layer === "overall") kids.push(bestList(b));
      kids.push(hoodPicker(b));
    }
    side.replaceChildren(...kids);
  }

  function lineChart(b, c) {
    const series = c.get(b), W = 330, H = 170, m = { t: 14, r: 38, b: 22, l: 38 };
    const all = series.flat().filter((v) => v != null);
    const x = d3.scaleLinear([0, series[0].length - 1], [m.l, W - m.r]);
    const y = d3.scaleLinear([c.zero ? 0 : Math.min(0.6, d3.min(all)), c.zero ? d3.max(all) : 1], [H - m.b, m.t]).nice(4);
    const month = (i) => d3.timeFormat("%b")(new Date(2026, i, 1));
    const s = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img")
      .attr("aria-label", `${c.title}, ${b}. ` + series.map((r, j) => `${data.years[j]}: ` + r.map((v, i) => `${month(i)} ${v == null ? "none" : c.fmt(v)}`).join(", ")).join(". "));
    for (const t of y.ticks(4)) {
      s.append("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(t)).attr("y2", y(t)).attr("stroke", "#e3dfce");
      s.append("text").attr("x", m.l - 6).attr("y", y(t) + 4).attr("text-anchor", "end").text(c.fmt(t));
    }
    series[0].forEach((_, i) => { if (i % 2 === 0) s.append("text").attr("x", x(i)).attr("y", H - 5).attr("text-anchor", "middle").text(month(i)); });
    const line = d3.line((_, i) => x(i), (v) => y(v)).defined((v) => v != null), colors = ["#949b86", "#00795c"];
    series.forEach((r, j) => s.append("path").attr("d", line(r)).attr("fill", "none").attr("stroke", colors[j]).attr("stroke-width", 2).attr("stroke-linejoin", "round"));
    const ends = series.map((r) => y(r.at(-1)));
    if (Math.abs(ends[0] - ends[1]) < 13) { const mid = (ends[0] + ends[1]) / 2, up = ends[1] <= ends[0] ? 1 : 0; ends[up] = mid - 7; ends[1 - up] = mid + 7; }
    ends.forEach((e, j) => s.append("text").attr("class", "key").attr("x", W - m.r + 6).attr("y", e + 4).style("fill", j ? colors[1] : "#586459").text(data.years[j]));
    const cross = s.append("line").attr("y1", m.t).attr("y2", H - m.b).attr("stroke", "#949b86").attr("display", "none");
    const read = el("p", { className: "sub", textContent: "Point at the chart for monthly figures." });
    s.on("pointermove", (e) => {
      const i = Math.max(0, Math.min(series[0].length - 1, Math.round(x.invert(d3.pointer(e)[0]))));
      cross.attr("display", null).attr("x1", x(i)).attr("x2", x(i));
      read.textContent = `${month(i)}: ` + series.map((r, j) => `${r[i] == null ? "none" : c.zero ? int(r[i]) : pct(r[i])} in ${data.years[j]}`).join(", ");
    }).on("pointerleave", () => cross.attr("display", "none"));
    return el("div", { className: "chart" }, el("h3", { textContent: c.title }), s.node(), read);
  }

  function drawControls() {
    $("layers").replaceChildren(...Object.entries(LAYERS).map(([key, L]) =>
      el("button", { type: "button", textContent: L.tab, ariaPressed: String(key === state.layer), onclick: () => { state.layer = key; draw(); } })));
    $("views").style.display = state.layer === "overall" || LAYERS[state.layer].noChange ? "none" : "";
    $("views").replaceChildren(...["0", "1", "change"].map((v) =>
      el("button", { type: "button", textContent: VIEWS[v], ariaPressed: String(v === state.view), onclick: () => { state.view = v; draw(); } })));
  }

  // Lists above the sliders change length, so scroll by the difference to keep the slider under the pointer.
  function drawHolding(slider) {
    const box = $("side").parentElement, top = () => slider.getBoundingClientRect().top, before = top();
    draw();
    box.scrollTop += top() - before;
    window.scrollBy({ top: top() - before, behavior: "instant" });
  }

  // Built once: redrawing a slider while it is being dragged would drop it.
  function buildSliders() {
    const work = el("select", { id: "work", onchange: (e) => { state.work = +e.target.value; measureZips("commute"); zipPoints.commute = rankZips("commute"); draw(); } },
      ...data.jobs.map((j, i) => el("option", { value: i, textContent: j })));
    const cap = el("output", { className: "price" }), shownCap = () => (budgetSet() ? `Up to ${money(state.budget)}` : "Any price");
    cap.htmlFor = "budget";
    const budget = el("input", { type: "range", id: "budget", ...RENT }); budget.value = state.budget;
    const paintCap = () => { cap.textContent = shownCap(); budget.setAttribute("aria-valuetext", shownCap()); budget.style.setProperty("--fill", `${100 * (state.budget - RENT.min) / (RENT.max - RENT.min)}%`); };
    // The limit shows on the score map, so moving it goes there.
    budget.oninput = () => { state.budget = +budget.value; state.layer = "overall"; paintCap(); drawHolding(budget); };
    paintCap();
    const marks = el("div", { className: "marks" }, ...["$2,000", "$3,000", "$4,000", "$5,000", "Any"].map((s) => el("span", { textContent: s })));
    marks.setAttribute("aria-hidden", "true");
    const rentBox = el("div", { className: "weight rent" }, el("label", { htmlFor: "budget", textContent: "Monthly rent, whole home" }), cap, marks, budget);
    $("weights").replaceChildren(rentBox, el("label", { htmlFor: "work", className: "pick", textContent: "I work near" }), work, el("h3", { textContent: "How much does each matter to you?" }), ...MEASURES.map((m) => {
      const id = `w-${m}`, shown = (v) => (v ? `${v} of 10` : "Off");
      const out = el("output", { textContent: shown(state.weights[m]) });
      out.htmlFor = id;
      const input = el("input", { type: "range", id, min: 0, max: 10, step: 1, value: state.weights[m] });
      const paint = () => { input.style.setProperty("--fill", `${input.value * 10}%`); input.setAttribute("aria-valuetext", shown(+input.value)); };
      input.oninput = () => { state.weights[m] = +input.value; out.textContent = shown(+input.value); paint(); drawHolding(input); };
      paint();
      return el("div", { className: "weight" }, el("label", { htmlFor: id, textContent: LAYERS[m].short }), out, input);
    }), el("div", { className: "ends" }, el("span", { textContent: "Not at all" }), el("span", { textContent: "A lot" })));
  }

  function draw() {
    // Rebuilding the buttons would drop keyboard focus, so put it back on the same control.
    const spots = ["layers", "views", "side"].map($);
    const home = spots.find((s) => s.contains(document.activeElement));
    const at = home ? [...home.querySelectorAll("button")].indexOf(document.activeElement) : -1;
    const score = scores();
    drawControls(); drawMap(score); place(); drawSide(score); hideTip();
    if (at >= 0) home.querySelectorAll("button")[at]?.focus({ preventScroll: true });
  }
  function select(b) { state.selected = b; state.zip = null; draw(); focusMap(); $("side").parentElement.scrollTop = 0; }
  function selectZip(z) { state.zip = z; if (z) state.selected = Z[z].borough; draw(); focusMap(); $("side").parentElement.scrollTop = 0; }

  function drawHeat() {
    const types = Object.keys(B.Bronx.calls.types);
    const mean = (t) => ratio([0, 1].map((y) => d3.sum(names, (b) => B[b].calls.types[t][y])));
    const order = d3.sort(types.filter((t) => t !== "Water Maintenance"), (t) => -mean(t));
    const body = el("tbody", {}, ...order.map((t) => el("tr", {}, el("th", { scope: "row", textContent: t }), ...names.map((b) => {
      const p = B[b].calls.types[t], c = p[0] ? ratio(p) : null;
      const td = el("td", { textContent: c == null ? "n/a" : whole(c), title: `${t}, ${b}: ${int(p[0])} in 2025, ${int(p[1])} in 2026` });
      if (c != null) td.style.background = DIV(0.5 + 0.36 * Math.max(-1, Math.min(1, c)));
      return td;
    }))));
    $("heat").replaceChildren(el("thead", {}, el("tr", {}, el("td"), ...names.map((b) => el("th", { scope: "col", textContent: b })))), body);
  }

  function fadeSections() {
    const seen = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle("faded", !e.isIntersecting)), { rootMargin: "-14% 0px" });
    document.querySelectorAll(".panel").forEach((p) => seen.observe(p));
  }

  buildSliders(); resize(); draw(); drawHeat(); fadeSections();
  new ResizeObserver(resize).observe($("map-wrap"));
})();
