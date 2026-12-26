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
  const pct = d3.format(".1%"), int = d3.format(",");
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
  // The data files hold pairs, [2025, 2026]. The site shows the latest, so it reads the second.
  // good: which direction is better.
  const LAYERS = {
    overall: { tab: "Best overall", note: "Weighted score out of 100. Choose a borough to zoom in.",
      ends: ["Lower score", "Higher score"], fmt: (v) => String(Math.round(v)) },
    rent: { tab: "Rent", good: -1, short: "Rent", right: "average", note: "Typical asking rent per month, November 2026, all home sizes together. Choose a borough, then a neighborhood.",
      value: (b) => rentIn(b), fmt: (v) => money(v), fact: "typical asking rent per month", ends: ["Lower rent", "Higher rent"] },
    crime: { tab: "Crime", good: -1, short: "Crime", right: "2025", note: "Felonies reported to police per 1,000 residents, 2025. Busy areas look higher because visitors are not counted as residents.",
      value: (b) => 1000 * B[b].crime[0] / B[b].population, fmt: (v) => v.toFixed(0), fact: "felonies per 1,000 residents", ends: ["Fewer felonies", "More felonies"] },
    housing: { tab: "Housing violations", good: -1, short: "Housing violations", note: "Housing code violations per 1,000 residents, January 1 to November 15, 2026. Choose a borough, then a neighborhood.",
      value: (b) => 1000 * B[b].housing.total[1] / B[b].population, fmt: (v) => v.toFixed(0),
      fact: "per 1,000 residents", ends: ["Fewer violations", "More violations"] },
    calls: { tab: "311 calls", good: -1, short: "311 calls", note: "Quality-of-life complaints per 1,000 residents, January 1 to November 15, 2026. Choose a borough, then a neighborhood.",
      value: (b) => 1000 * B[b].calls.total[1] / B[b].population, fmt: (v) => v.toFixed(0),
      fact: "per 1,000 residents", ends: ["Fewer calls", "More calls"],
      chart: { title: "Complaints per month, 2026", get: (b) => B[b].calls.monthly[1].slice(0, 10), fmt: d3.format("~s"), zero: true } },
    commute: { tab: "Commute", good: -1, short: "Commute", right: "average", get note() { return `Estimated weekday morning minutes to ${job()}, door to door by subway. Choose a borough, then a neighborhood.`; },
      value: (b) => commuteTo(b), fmt: (v) => `${v.toFixed(0)} min`, get fact() { return `to ${job()}`; }, ends: ["Shorter", "Longer"] },
    subway: { tab: "Subway", good: 1, short: "Subway", note: "Average daily station entries per 100 residents, 2026. Shows use, not reliability.",
      value: (b) => 100 * B[b].subway.daily[1] / B[b].population, fmt: (v) => v.toFixed(v < 10 ? 1 : 0),
      fact: "daily entries per 100 residents", ends: ["Fewer entries", "More entries"],
      chart: { title: "Average daily riders by month, 2026", get: (b) => B[b].subway.monthly[1], fmt: d3.format("~s"), zero: true } },
    parks: { tab: "Parks", good: 1, short: "Parks", note: "Share of park inspections rated acceptable, January to September 2026. Each dot is one site.",
      value: (b) => B[b].parks.share[1], fmt: pct,
      fact: "of inspections acceptable", ends: ["", ""],
      chart: { title: "Acceptable share by month, 2026", get: (b) => B[b].parks.monthly[1], fmt: d3.format(".0%"), zero: false } },
  };
  const MEASURES = ["crime", "housing", "calls", "commute", "subway", "parks"];
  const GREEN = d3.interpolateRgbBasis(["#d3e8d2", "#7dbd9a", "#1c8a68", "#0b4a37"]);
  const CLAY = d3.interpolateRgbBasis(["#f8e6cd", "#ecb083", "#cc6238", "#8a2611"]);
  // Checked for colorblind separation: green, ochre and clay stay distinct.
  const RATING = [["All acceptable", "#00795c"], ["Mixed", "#e3a21a"], ["None acceptable", "#b8391f"]];

  const state = { layer: "overall", selected: null, zip: null, work: 0, budget: 6000, weights: { crime: 5, housing: 5, calls: 5, commute: 5, subway: 5, parks: 5 } };

  // Layers with figures by ZIP area.
  const allZips = Object.keys(Z);
  const ZIPS = {
    housing: { get: (z) => Z[z].total[1], many: "Most violations", unit: "violations per 1,000 residents" },
    calls: { get: (z) => Z[z].calls?.total[1], many: "Most calls", unit: "calls per 1,000 residents" },
    rent: { get: rentOf, many: "Lowest rents", low: true, text: (v) => `${money(v)} a month`, none: "No rent figure" },
    crime: { get: (z) => Z[z].crime[0], many: "Most felonies", unit: "felonies per 1,000 residents" },
    commute: { get: (z) => Z[z].commute[state.work], many: "Longest commutes", get unit() { return `minutes to ${job()}`; } },
  };
  const zipRate = (m, z) => { const n = ZIPS[m].get(z); return n == null ? null : m === "commute" || m === "rent" ? n : 1000 * n / Z[z].population; };
  function measureZips(m) {
    const M = ZIPS[m];
    // Top out at the 98th percentile so one extreme area does not wash out the rest.
    const all = d3.sort(allZips.map((z) => zipRate(m, z)).filter((v) => v != null));
    M.color = (m === "housing" ? d3.scaleSqrt([0, d3.quantile(all, 0.98)], [0, 1]) : d3.scaleLinear([d3.quantile(all, 0.02), d3.quantile(all, 0.98)], [0, 1])).clamp(true);
  }
  Object.keys(ZIPS).forEach(measureZips);


  // Neighborhood points: where a ZIP area ranks among all of them, 100 being the best. Ranks, unlike
  // the raw figures, are not stretched by one extreme area. Subway has no ZIP figures, so it is left out.
  // A site row is [name, borough, longitude, latitude, then acceptable and total inspections for each year, ZIP area].
  const sites = data.sites.filter((d) => d[7]);
  const parksIn = d3.rollup(sites.filter((d) => d[8]), (s) => ({ sites: s.length,
    ok: d3.sum(s, (d) => d[6]), n: d3.sum(s, (d) => d[7]) }), (d) => d[8]);
  const noParks = { sites: 0, ok: 0, n: 0 };
  // Many ZIP areas have few inspections, or none. Adding five at the borough's average keeps those from landing at 0 or 100 by luck.
  const parksEstimate = (z) => { const p = parksIn.get(z) ?? noParks; return (p.ok + 5 * B[Z[z].borough].parks.share[1]) / (p.n + 5); };
  const ZIP_MEASURES = ["crime", "housing", "calls", "commute", "parks"];
  const rankZips = (m) => {
    const v = (z) => (m === "parks" ? parksEstimate(z) : -zipRate(m, z));   // higher is better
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
      const L = LAYERS[k], [lo, hi] = d3.extent(names, (b) => L.value(b));
      for (const b of names) {
        const t = 100 * (L.value(b) - lo) / (hi - lo);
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
  const site = gS.selectAll("circle").data(sites).join("circle").attr("class", "site").attr("fill", (d) => RATING[d[6] === d[7] ? 0 : d[6] ? 1 : 2][1])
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

  const siteText = (d) => `${d[6]} of ${d[7]} inspection${d[7] > 1 ? "s" : ""} acceptable`;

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
    const L = LAYERS[state.layer], dots = state.layer === "parks";
    const val = (b) => (state.layer === "overall" ? score?.[b] : L.value(b)), fmt = L.fmt;
    let color, ramp;
    if (state.layer === "overall") { ramp = GREEN; const s = d3.scaleLinear([0, 100], [0, 1]); color = (v) => ramp(s(v)); }
    else {
      ramp = L.good > 0 ? GREEN : CLAY;
      const [lo, hi] = d3.extent(names, L.value);
      const s = (state.layer === "subway" ? d3.scaleSqrt : d3.scaleLinear)([lo, hi], [0.05, 1]);
      color = (v) => ramp(s(v));
    }
    boro.attr("fill", (f) => { const v = val(f.properties.name); return v == null ? "#c9c8bb" : dots ? "#fffdf6" : color(v); })
      .classed("on", (f) => f.properties.name === state.selected)
      .attr("aria-label", (f) => { const v = val(f.properties.name); return `${f.properties.name}: ${v == null ? "no score" : fmt(v)}`; })
      .on("mousemove", (e, f) => { const v = val(f.properties.name); if (v != null) tip(e, f.properties.name, `${fmt(v)} ${L.fact ?? "out of 100"}`); })
      .on("mouseleave", hideTip);
    boro.filter(".on").raise();
    label.select(".l1").text((b) => b);
    label.select(".l2").text((b) => { const v = val(b); return v == null ? "" : fmt(v); });
    // Shade ZIP areas where this layer has them. Otherwise show the outlines once a borough is chosen.
    const m = state.layer, byZip = !!ZIPS[m];
    const zs = m === "overall" && (state.selected || budgetSet()) ? zipScores() : null;
    const zipText = (z) => {
      const r = rentOf(z);
      if (zs) return `Scores ${Math.round(zs[z])} out of 100. ${r == null ? "No rent figure" : `${money(r)} a month${fits(z) ? "" : ", over your limit"}`}`;
      if (!byZip) return "Choose for neighborhood details";
      const v = zipRate(m, z);
      return v == null ? ZIPS[m].none ?? "No figure" : ZIPS[m].text ? ZIPS[m].text(v) : `${v.toFixed(0)} ${ZIPS[m].unit}`;
    };
    const away = (b) => state.selected && b !== state.selected;
    boro.classed("away", (f) => away(f.properties.name));
    site.classed("away", (d) => away(names[d[1]]));
    zip.attr("display", (f) => (byZip || (zs && !state.selected) || Z[f.properties.zip].borough === state.selected ? null : "none"))
      .classed("away", (f) => away(Z[f.properties.zip].borough))
      .classed("on", (f) => f.properties.zip === state.zip)
      .classed("outline", !byZip && !zs)
      .attr("fill", (f) => { if (zs) { const z = f.properties.zip; return fits(z) ? GREEN(zs[z] / 100) : rentOf(z) == null ? "#c9c8bb" : "#f4f0e2"; } if (!byZip) return "transparent"; const v = zipRate(m, f.properties.zip); return v == null ? "#c9c8bb" : CLAY(ZIPS[m].color(v)); })
      .attr("aria-label", (f) => `${f.properties.zip}, ${zipName(f.properties.zip)}: ${zipText(f.properties.zip)}`)
      .on("mousemove", (e, f) => tip(e, `${f.properties.zip} ${zipName(f.properties.zip)}`, zipText(f.properties.zip)));
    zip.filter(".on").raise();
    gE.attr("display", byZip || zs || state.selected ? null : "none");
    edge.classed("on", (f) => f.properties.name === state.selected);
    label.attr("display", (b) => (state.selected ? "none" : null));   // the panel names the place once zoomed in
    gS.attr("display", dots ? null : "none");
    $("layer-note").textContent = L.note;
    if (zs) $("layer-note").textContent = `Neighborhood scores, compared with all ${allZips.length} ZIP areas. Subway use is left out.${budgetSet() ? ` Shaded areas rent for ${money(state.budget)} or less.` : ""}`;
    if (zs && !state.selected) label.select(".l2").text((b) => { const all = allZips.filter((z) => Z[z].borough === b); return `${all.filter(fits).length} of ${all.length} areas`; });
    const over = el("i"); over.style.cssText = "background:#f4f0e2;border:1px solid #949b86";
    const none = el("i"); none.style.background = "#c9c8bb";
    $("legend").replaceChildren(...(dots
      ? RATING.map(([t, c]) => { const i = el("i"); i.style.background = c; return el("span", {}, i, t); })
      : [(() => { const i = el("i", { className: "ramp" }); i.style.background = `linear-gradient(90deg, ${d3.range(0, 1.01, 0.1).map((t) => ramp(t))})`; return el("span", {}, L.ends[0], i, L.ends[1]); })(),
        ...(zs && budgetSet() ? [el("span", {}, over, "Over your limit")] : []),
        ...(m === "rent" || (zs && budgetSet()) ? [el("span", {}, none, "No rent figure")] : [])]));
  }

  function drawSide(score) {
    const side = $("side");
    if (state.zip) return drawZip(side, state.zip);
    if (state.selected) return drawBorough(side, state.selected, score);
    const overall = state.layer === "overall", L = LAYERS[state.layer];
    const v = (b) => (overall ? score?.[b] : L.value(b));
    const good = overall ? 1 : L.good;
    if (overall && !score) return side.replaceChildren(el("h2", { textContent: "Set a priority" }), el("p", { className: "sub", textContent: "Turn on at least one below to rank the boroughs." }));
    const order = d3.sort(names, (b) => -good * v(b)), max = overall ? 100 : d3.max(names, (b) => Math.abs(v(b)));
    side.replaceChildren(
      el("h2", { textContent: overall ? "Boroughs, best first" : `${L.short}: ${state.layer === "subway" ? "busiest" : "best"} first` }),
      el("p", { className: "sub", textContent: "Choose a borough for its details." }),
      el("ol", { className: "rank" }, ...order.map((b, i) => {
        const bar = el("i"); bar.style.width = `${100 * Math.abs(v(b)) / max}%`;
        return el("li", {}, el("button", { type: "button", onclick: () => select(b) },
          el("span", { className: "n", textContent: i + 1 }), el("span", { className: "nm", textContent: b }),
          el("span", { className: "sc", textContent: L.fmt(v(b)) }), el("span", { className: "bar" }, bar)));
      })));
    if (ZIPS[state.layer]) side.append(zipList(allZips, "city"));
    if (overall && budgetSet()) side.append(bestList(null));
  }

  const zipName = (z) => Z[z].name.replaceAll("/", ", ");
  function zipList(zips, where) {
    const m = state.layer, v = (z) => zipRate(m, z);
    const top = d3.sort(zips.filter((z) => v(z) != null), (z) => (ZIPS[m].low ? 1 : -1) * v(z)).slice(0, 8);
    return el("div", { className: "chart" }, el("h3", { textContent: `${ZIPS[m].many} in the ${where}` }),
      el("p", { className: "sub", textContent: m === "crime" ? "Felonies per 1,000 residents in 2025, by ZIP area" : m === "rent" ? "Asking rent per month, by ZIP area" : m === "commute" ? `Minutes to ${job()}, by ZIP area` : "Per 1,000 residents, by ZIP area" }),
      el("ol", { className: "rank zips" }, ...top.map((z) => el("li", {}, el("button", { type: "button", onclick: () => selectZip(z) },
        el("span", { className: "n", textContent: z }), el("span", { className: "nm", textContent: zipName(z) }),
        el("span", { className: "sc", textContent: m === "rent" ? money(v(z)) : v(z).toFixed(0) }))))));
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
    const a = Z[z], b = a.borough, p = parksIn.get(z) ?? noParks;
    const rank = (m) => `Ranks ${1 + allZips.filter((q) => zipRate(m, q) > zipRate(m, z)).length} of ${allZips.length} ZIP areas, where 1 has the most.`;
    const calls = a.calls, called = zipRate("calls", z);
    const topTypes = calls ? d3.sort(Object.entries(calls.types), (d) => -d[1][1]).slice(0, 3) : [];
    const row = (k, v, note, right) => el("div", { className: "fact still" }, el("span", { className: "k", textContent: k }), el("span", { className: "v", textContent: v }), el("small", { textContent: note }), el("small", { textContent: right }));
    const count = (k, key, note) => row(k, int(a[key][1]), note, "");
    side.replaceChildren(
      el("button", { type: "button", className: "link", textContent: `Back to ${b}`, onclick: () => selectZip(null) }),
      el("h2", { textContent: zipName(z) }),
      el("p", { className: "sub", textContent: `ZIP ${z}, ${b}. About ${int(a.population)} residents.` }),
      ...scoreRows(z),
      el("h3", { className: "group", textContent: "In this neighborhood" }),
      rentOf(z) == null ? row("Rent", "No data", "Zillow has no figure here", `${b}: ${money(rentIn(b))}`)
        : row("Rent", money(rentOf(z)), `per month${fits(z) ? "" : ", over your limit"}`, `${b}: ${money(rentIn(b))}`),
      row("Felonies", zipRate("crime", z).toFixed(0), "per 1,000 residents, 2025", `${b}: ${LAYERS.crime.fmt(LAYERS.crime.value(b))}`),
      el("p", { className: "sub", textContent: `${rank("crime")} Police recorded ${int(a.crime[0])} felonies, ${int(a.crime[1])} misdemeanors and ${int(a.crime[2])} minor offenses.` }),
      row("Housing violations", zipRate("housing", z).toFixed(0), "per 1,000 residents", `${b}: ${LAYERS.housing.value(b).toFixed(0)}`),
      el("p", { className: "sub", textContent: rank("housing") }),
      count("All violations", "total", "January 1 to November 15, 2026"),
      count("Immediately hazardous", "C", "Class C"),
      count("Rent-impairing", "impairing", "can allow a tenant to withhold rent"),
      ...(called == null ? [] : [
        row("311 calls", called.toFixed(0), "per 1,000 residents", `${b}: ${LAYERS.calls.value(b).toFixed(0)}`),
        el("p", { className: "sub", textContent: `${rank("calls")} Top complaints: ${topTypes.map(([k, n]) => `${plainType(k)} (${d3.format(".0%")(n[1] / calls.total[1])})`).join(", ")}.` })]),
      row("Commute", LAYERS.commute.fmt(zipRate("commute", z)), `to ${job()}, estimated`, `${b}: ${LAYERS.commute.fmt(LAYERS.commute.value(b))}`),
      p.n ? row("Parks", d3.format(".0%")(p.ok / p.n), `${p.ok} of ${p.n} inspections acceptable`, `${b}: ${pct(B[b].parks.share[1])}`)
        : row("Parks", "No data", "no rated inspections here", `${b}: ${pct(B[b].parks.share[1])}`),
      el("h3", { className: "group", textContent: `Known only for all of ${b}` }),
      ...(called == null ? ["calls", "subway"] : ["subway"]).map((m) => row(LAYERS[m].short, LAYERS[m].fmt(LAYERS[m].value(b)), LAYERS[m].fact, "")));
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
          el("span", { className: "k", textContent: L.short }), el("span", { className: "v", textContent: L.fmt(L.value(b)) }),
          el("small", { textContent: L.fact }),
          el("small", { textContent: L.right ?? "" }));
      })];
    const L = LAYERS[state.layer];
    if (L.chart) kids.push(lineChart(b, L.chart));
    if (state.layer === "housing") {
      const h = B[b].housing;
      kids.push(el("p", { className: "sub after", textContent: `${int(h.total[1])} violations from January 1 to November 15, 2026. ${pct(h.C[1] / h.total[1])} were immediately hazardous and ${pct(h.impairing[1] / h.total[1])} were rent-impairing.` }),
        zipList(Object.keys(Z).filter((z) => Z[z].borough === b), "borough"));
    } else {
      if (ZIPS[state.layer]) kids.push(zipList(allZips.filter((z) => Z[z].borough === b), "borough"));
      if (state.layer === "overall") kids.push(bestList(b));
      kids.push(hoodPicker(b));
    }
    side.replaceChildren(...kids);
  }

  function lineChart(b, c) {
    const vals = c.get(b), W = 330, H = 170, m = { t: 14, r: 14, b: 22, l: 38 };
    const all = vals.filter((v) => v != null);
    const x = d3.scaleLinear([0, vals.length - 1], [m.l, W - m.r]);
    const y = d3.scaleLinear([c.zero ? 0 : Math.min(0.6, d3.min(all)), c.zero ? d3.max(all) : 1], [H - m.b, m.t]).nice(4);
    const month = (i) => d3.timeFormat("%b")(new Date(2026, i, 1));
    const s = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img")
      .attr("aria-label", `${c.title}, ${b}. ` + vals.map((v, i) => `${month(i)} ${v == null ? "none" : c.fmt(v)}`).join(", "));
    for (const t of y.ticks(4)) {
      s.append("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(t)).attr("y2", y(t)).attr("stroke", "#e3dfce");
      s.append("text").attr("x", m.l - 6).attr("y", y(t) + 4).attr("text-anchor", "end").text(c.fmt(t));
    }
    vals.forEach((_, i) => { if (i % 2 === 0) s.append("text").attr("x", x(i)).attr("y", H - 5).attr("text-anchor", "middle").text(month(i)); });
    const line = d3.line((_, i) => x(i), (v) => y(v)).defined((v) => v != null);
    s.append("path").attr("d", line(vals)).attr("fill", "none").attr("stroke", "#00795c").attr("stroke-width", 2).attr("stroke-linejoin", "round");
    const cross = s.append("line").attr("y1", m.t).attr("y2", H - m.b).attr("stroke", "#949b86").attr("display", "none");
    const read = el("p", { className: "sub", textContent: "Point at the chart for monthly figures." });
    s.on("pointermove", (e) => {
      const i = Math.max(0, Math.min(vals.length - 1, Math.round(x.invert(d3.pointer(e)[0]))));
      cross.attr("display", null).attr("x1", x(i)).attr("x2", x(i));
      read.textContent = `${month(i)}: ${vals[i] == null ? "none" : c.zero ? int(vals[i]) : pct(vals[i])}`;
    }).on("pointerleave", () => cross.attr("display", "none"));
    return el("div", { className: "chart" }, el("h3", { textContent: c.title }), s.node(), read);
  }

  function drawControls() {
    $("layers").replaceChildren(...Object.entries(LAYERS).map(([key, L]) =>
      el("button", { type: "button", textContent: L.tab, ariaPressed: String(key === state.layer), onclick: () => { state.layer = key; draw(); } })));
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
    const spots = ["layers", "side"].map($);
    const home = spots.find((s) => s.contains(document.activeElement));
    const at = home ? [...home.querySelectorAll("button")].indexOf(document.activeElement) : -1;
    const score = scores();
    drawControls(); drawMap(score); place(); drawSide(score); hideTip();
    if (at >= 0) home.querySelectorAll("button")[at]?.focus({ preventScroll: true });
  }
  function select(b) { state.selected = b; state.zip = null; draw(); focusMap(); $("side").parentElement.scrollTop = 0; }
  function selectZip(z) { state.zip = z; if (z) state.selected = Z[z].borough; draw(); focusMap(); $("side").parentElement.scrollTop = 0; }

  // Complaints per 1,000 residents, most common first. One color scale covers the whole table.
  function drawHeat() {
    const rate = (t, b) => 1000 * B[b].calls.types[t][1] / B[b].population, show = (v) => v.toFixed(v < 9.95 ? 1 : 0);
    const city = (t) => d3.sum(names, (b) => B[b].calls.types[t][1]);
    const order = d3.sort(Object.keys(B.Bronx.calls.types).filter((t) => t !== "Water Maintenance"), (t) => -city(t));
    const shade = d3.scaleSqrt([0, d3.max(order, (t) => d3.max(names, (b) => rate(t, b)))], [0, 1]);
    const title = (t) => { const s = plainType(t); return s[0].toUpperCase() + s.slice(1); };
    const body = el("tbody", {}, ...order.map((t) => el("tr", {}, el("th", { scope: "row", textContent: title(t) }), ...names.map((b) => {
      const v = rate(t, b), td = el("td", { textContent: show(v), title: `${title(t)}, ${b}: ${int(B[b].calls.types[t][1])} complaints` });
      td.style.background = CLAY(shade(v));
      if (shade(v) > 0.6) td.style.color = "#fff";
      return td;
    }))));
    const foot = el("tfoot", {}, el("tr", {}, el("th", { scope: "row", textContent: "All of these" }), ...names.map((b) => el("td", { textContent: show(d3.sum(order, (t) => rate(t, b))) }))));
    $("heat").replaceChildren(el("thead", {}, el("tr", {}, el("td"), ...names.map((b) => el("th", { scope: "col", textContent: b })))), body, foot);
  }

  function fadeSections() {
    const seen = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle("faded", !e.isIntersecting)), { rootMargin: "-14% 0px" });
    document.querySelectorAll(".panel").forEach((p) => seen.observe(p));
  }

  buildSliders(); resize(); draw(); drawHeat(); fadeSections();
  new ResizeObserver(resize).observe($("map-wrap"));
})();
