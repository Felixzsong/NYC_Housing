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

  // good: which direction is better. value(b, y): y is 0 for 2025, 1 for 2026.
  const LAYERS = {
    overall: { tab: "Best overall", note: "Weighted score out of 100 for 2026. Set your priorities beside the map.",
      ends: ["Lower score", "Higher score"], fmt: (v) => String(Math.round(v)) },
    housing: { tab: "Housing violations", good: -1, short: "Housing violations", note: "Housing code violations per 1,000 residents, January 1 to November 15. Choose a ZIP area for its details.",
      changeNote: "Change in the number of housing code violations, 2025 to 2026.",
      value: (b, y) => 1000 * B[b].housing.total[y] / B[b].population, change: (b) => ratio(B[b].housing.total), fmt: (v) => v.toFixed(0), cfmt: signed,
      fact: "per 1,000 residents", ends: ["Fewer violations", "More violations"], cends: ["Fewer violations", "More violations"] },
    calls: { tab: "311 calls", good: -1, short: "311 calls", note: "Quality-of-life complaints per 1,000 residents, January 1 to November 15.",
      changeNote: "Change in quality-of-life complaints, 2025 to 2026.",
      value: (b, y) => 1000 * B[b].calls.total[y] / B[b].population, change: (b) => ratio(B[b].calls.total), fmt: (v) => v.toFixed(0), cfmt: signed,
      fact: "per 1,000 residents", ends: ["Fewer calls", "More calls"], cends: ["Fewer calls", "More calls"],
      chart: { title: "Complaints per month", get: (b) => B[b].calls.monthly.map((m) => m.slice(0, 10)), fmt: d3.format("~s"), zero: true } },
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
  const MEASURES = ["housing", "calls", "subway", "parks"];
  const VIEWS = { 1: "2026", 0: "2025", change: "Change" };
  const LEVELS = ["Off", "Some", "A lot"];
  const GREEN = d3.interpolateRgbBasis(["#d3e8d2", "#7dbd9a", "#1c8a68", "#0b4a37"]);
  const CLAY = d3.interpolateRgbBasis(["#f8e6cd", "#ecb083", "#cc6238", "#8a2611"]);
  const DIV = d3.interpolateRgbBasis(["#00795c", "#7dbfa6", "#f1eee4", "#e6a288", "#b8391f"]);
  // Checked for colorblind separation: green, ochre and clay stay distinct.
  const RATING = [["All acceptable", "#00795c"], ["Mixed", "#e3a21a"], ["None acceptable", "#b8391f"]];

  const zipRate = (z, y) => 1000 * Z[z].total[y] / Z[z].population;
  // A percentage change means little on a handful of violations, so small ZIP areas get none.
  const zipChange = (z) => (Z[z].total[0] >= 100 ? ratio(Z[z].total) : null);
  const zipColor = { rate: d3.scaleSqrt([0, d3.max(Object.keys(Z), (z) => Math.max(zipRate(z, 0), zipRate(z, 1)))], [0, 1]), change: d3.scaleLinear([-0.4, 0.4], [0, 1]).clamp(true) };

  const state = { layer: "overall", view: "1", selected: null, zip: null, weights: { housing: 1, calls: 1, subway: 1, parks: 1 } };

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
  const motion = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 250;
  const step = (f) => svg.transition().duration(motion).call(zoom.scaleBy, f);
  $("zin").onclick = () => step(1.8);
  $("zout").onclick = () => step(1 / 1.8);
  $("zfit").onclick = () => svg.transition().duration(motion).call(zoom.transform, d3.zoomIdentity);

  const boro = gB.selectAll("path").data(geo.features).join("path").attr("class", "boro")
    .attr("tabindex", 0).attr("role", "button")
    .on("click", (e, f) => select(f.properties.name))
    .on("keydown", (e, f) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(f.properties.name); } });
  const site = gS.selectAll("circle").data(data.sites).join("circle").attr("class", "site")
    .on("mousemove", (e, d) => tip(e, d[0], siteText(d))).on("mouseleave", hideTip)
    .on("click", (e, d) => { tip(e, d[0], siteText(d)); });
  const zip = gZ.selectAll("path").data(zipGeo.features).join("path").attr("class", "zip")
    .attr("tabindex", 0).attr("role", "button")
    .on("click", (e, f) => selectZip(f.properties.zip))
    .on("keydown", (e, f) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectZip(f.properties.zip); } })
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
    zoom.translateExtent([[0, 0], [w, h]]).extent([[0, 0], [w, h]]);
    place();
  }
  function place() {
    const size = $("map-wrap").clientWidth < 600 ? 12 : 15;
    label.attr("font-size", size).each(function (b) {
      const [x, y] = k.apply(projection(LABEL_AT[b]));
      d3.select(this).attr("y", y).selectAll("tspan").attr("x", x);
      d3.select(this).select(".l2").attr("dy", "1.2em");
    });
    const r = Math.min(7, 2.4 * Math.sqrt(k.k));
    site.attr("r", r / k.k).attr("stroke-width", 0.6 / k.k);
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
    const L = LAYERS[state.layer], change = state.view === "change" && state.layer !== "overall";
    const dots = state.layer === "parks" && !change;
    const val = (b) => (state.layer === "overall" ? score?.[b] : change ? L.change(b) : L.value(b, +state.view));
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
    const byZip = state.layer === "housing";
    gZ.attr("display", byZip ? null : "none"); gE.attr("display", byZip ? null : "none");
    gL.attr("display", byZip && state.zip ? "none" : null);   // labels would cover the chosen ZIP
    if (byZip) {
      const zv = (z) => (change ? zipChange(z) : zipRate(z, +state.view));
      const text = (z) => { const v = zv(z); return v == null ? "Too few violations to compare" : change ? `${signed(v)} from 2025` : `${v.toFixed(0)} violations per 1,000 residents`; };
      zip.attr("fill", (f) => { const v = zv(f.properties.zip); return v == null ? "#c9c8bb" : change ? DIV(zipColor.change(v)) : CLAY(zipColor.rate(v)); })
        .classed("on", (f) => f.properties.zip === state.zip)
        .attr("aria-label", (f) => `${f.properties.zip}, ${Z[f.properties.zip].name}: ${text(f.properties.zip)}`)
        .on("mousemove", (e, f) => tip(e, `${f.properties.zip} ${zipName(f.properties.zip)}`, text(f.properties.zip)));
      zip.filter(".on").raise();
      edge.classed("on", (f) => f.properties.name === state.selected && !state.zip);
    }
    gS.attr("display", dots ? null : "none");
    if (dots) {
      const y = +state.view;
      site.attr("display", (d) => (d[5 + 2 * y] ? null : "none")).attr("fill", (d) => RATING[rating(d, y)][1]);
    }
    $("layer-note").textContent = change ? L.changeNote : L.note;
    const ends = change ? L.cends : L.ends;
    const none = el("i"); none.style.background = "#c9c8bb";
    $("legend").replaceChildren(...(dots
      ? RATING.map(([t, c]) => { const i = el("i"); i.style.background = c; return el("span", {}, i, t); })
      : [(() => { const i = el("i", { className: "ramp" }); i.style.background = `linear-gradient(90deg, ${d3.range(0, 1.01, 0.1).map((t) => ramp(t))})`; return el("span", {}, ends[0], i, ends[1]); })(),
        ...(byZip && change ? [el("span", {}, none, "Too few to compare")] : [])]));
  }

  function drawSide(score) {
    const side = $("side");
    if (state.layer === "housing" && state.zip) return drawZip(side, state.zip);
    if (state.selected) return drawBorough(side, state.selected, score);
    const overall = state.layer === "overall", L = LAYERS[state.layer], change = state.view === "change" && !overall;
    const v = (b) => (overall ? score?.[b] : change ? L.change(b) : L.value(b, +state.view));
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
    if (state.layer === "housing") side.append(zipList(Object.keys(Z), "city"));
  }

  const zipName = (z) => Z[z].name.replaceAll("/", ", ");
  function zipList(zips, where) {
    const change = state.view === "change", y = change ? 1 : +state.view;
    const v = (z) => (change ? zipChange(z) : zipRate(z, y));
    const top = d3.sort(zips.filter((z) => v(z) != null), (z) => -v(z)).slice(0, 8);
    return el("div", { className: "chart" }, el("h3", { textContent: `${change ? "Biggest increases" : "Most violations"} in the ${where}` }),
      el("p", { className: "sub", textContent: change ? "Change from 2025, by ZIP area" : `Per 1,000 residents in ${data.years[y]}, by ZIP area` }),
      el("ol", { className: "rank zips" }, ...top.map((z) => el("li", {}, el("button", { type: "button", onclick: () => selectZip(z) },
        el("span", { className: "n", textContent: z }), el("span", { className: "nm", textContent: zipName(z) }),
        el("span", { className: "sc", textContent: change ? signed(v(z)) : v(z).toFixed(0) }))))));
  }

  function drawZip(side, z) {
    const a = Z[z], order = d3.sort(Object.keys(Z), (q) => -zipRate(q, 1)), place = order.indexOf(z) + 1, c = zipChange(z);
    const row = (k, get, note) => el("div", { className: "fact still" }, el("span", { className: "k", textContent: k }), el("span", { className: "v", textContent: get(1) }), el("small", { textContent: note }), el("small", { textContent: `${get(0)} in 2025` }));
    side.replaceChildren(
      el("button", { type: "button", className: "link", textContent: `Back to ${state.selected ?? "all boroughs"}`, onclick: () => selectZip(null) }),
      el("h2", { textContent: `${z} ${zipName(z)}` }),
      el("p", { className: "sub", textContent: `${a.borough}, about ${int(a.population)} residents. Ranks ${place} of ${order.length} ZIP areas for violations per resident, where 1 has the most.` }),
      row("Per 1,000 residents", (y) => zipRate(z, y).toFixed(0), "housing code violations"),
      row("All violations", (y) => int(a.total[y]), c == null ? "too few for a percentage" : `${signed(c)} from 2025`),
      row("Immediately hazardous", (y) => int(a.C[y]), "Class C"),
      row("Hazardous", (y) => int(a.B[y]), "Class B"),
      row("Non-hazardous", (y) => int(a.A[y]), "Class A"),
      row("Rent-impairing", (y) => int(a.impairing[y]), "can allow a tenant to withhold rent"));
  }

  function drawBorough(side, b, score) {
    const place = score && 1 + names.filter((x) => score[x] > score[b]).length;
    const kids = [
      el("button", { type: "button", className: "link", textContent: "Back to all boroughs", onclick: () => select(null) }),
      el("h2", { textContent: b }),
      el("p", { className: "sub", textContent: score ? `Scores ${Math.round(score[b])} out of 100, number ${place} of 5 for your priorities.` : "Set a priority below for a score." }),
      ...MEASURES.map((m) => {
        const L = LAYERS[m];
        return el("button", { type: "button", className: "fact", onclick: () => { state.layer = m; draw(); } },
          el("span", { className: "k", textContent: L.short }), el("span", { className: "v", textContent: L.fmt(L.value(b, 1)) }),
          el("small", { textContent: L.fact }),
          el("small", { textContent: `${L.cfmt(L.change(b))} from 2025` }));
      })];
    const L = LAYERS[state.layer];
    if (L.chart) kids.push(lineChart(b, L.chart));
    if (state.layer === "housing") {
      const h = B[b].housing;
      kids.push(el("p", { className: "sub after", textContent: `${int(h.total[1])} violations in 2026. ${pct(h.C[1] / h.total[1])} were immediately hazardous and ${pct(h.impairing[1] / h.total[1])} were rent-impairing, against ${pct(h.C[0] / h.total[0])} and ${pct(h.impairing[0] / h.total[0])} in 2025.` }),
        zipList(Object.keys(Z).filter((z) => Z[z].borough === b), "borough"));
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
    $("views").hidden = state.layer === "overall";
    $("views").style.display = state.layer === "overall" ? "none" : "";
    $("views").replaceChildren(...["0", "1", "change"].map((v) =>
      el("button", { type: "button", textContent: VIEWS[v], ariaPressed: String(v === state.view), onclick: () => { state.view = v; draw(); } })));
    $("weights").replaceChildren(el("h3", { textContent: "How much does each matter to you?" }), ...MEASURES.map((m) =>
      el("div", { className: "weight" }, el("span", { textContent: LAYERS[m].short }), (() => {
        const seg = el("div", { className: "seg" }, ...LEVELS.map((t, i) => el("button", { type: "button", textContent: t, ariaPressed: String(state.weights[m] === i), onclick: () => { state.weights[m] = i; draw(); } })));
        seg.setAttribute("role", "group"); seg.setAttribute("aria-label", LAYERS[m].short); return seg;
      })())));
  }

  function draw() {
    // Rebuilding the buttons would drop keyboard focus, so put it back on the same control.
    const spots = ["layers", "views", "weights", "side"].map($);
    const home = spots.find((s) => s.contains(document.activeElement));
    const at = home ? [...home.querySelectorAll("button")].indexOf(document.activeElement) : -1;
    const score = scores();
    drawControls(); drawMap(score); drawSide(score); hideTip();
    if (at >= 0) home.querySelectorAll("button")[at]?.focus({ preventScroll: true });
  }
  function select(b) { state.selected = b; state.zip = null; draw(); }
  function selectZip(z) { state.zip = z; if (z) state.selected = Z[z].borough; draw(); }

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

  resize(); draw(); drawHeat();
  new ResizeObserver(resize).observe($("map-wrap"));
})();
