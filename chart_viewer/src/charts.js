// Miniplot uses Plotly traces. Each interactive trace also has a row-ID lookup.
const chartTypes = {
    scatter: "Scatter plot",
    line: "Line plot",
    histogram: "Histogram",
    box: "Box plot",
    bar: "Group means",
    heatmap: "Density heatmap",
};
const paired = kind => ["scatter", "line", "heatmap"].includes(kind);
const numberText = value => Number.isFinite(value) ? String(Number(value.toPrecision(5))) : "—";
const plain = value =>
    String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const teal = "#176b6a", amber = "#aa5016", pale = "#bacaca";
const seriesColors = ["#176b6a", "#93548b", "#486eb1", "#a76520", "#517a36", "#995655"];

function plotDomain(field) {
    if (field.lo === null)
        return [0, 1];
    const pad = (field.hi - field.lo) * .055 || Math.max(Math.abs(field.lo) * .055, .5);
    const lo = field.lo - pad, hi = field.hi + pad;
    return [Number.isFinite(lo) ? lo : field.lo, Number.isFinite(hi) ? hi : field.hi];
}

function gridAxis(field) {
    const [lo, hi] = plotDomain(field);
    const count = 24;
    const step = (hi - lo) / count;
    const centers = Array.from({length: count}, (_, i) => lo + (i + .5) * step);
    const bin = value => Math.min(count - 1, Math.max(0, Math.floor((value - lo) / step)));
    return {centers, bin};
}

function makeChart(panel, fields, rows, fit, selected, showFits) {
    const {kind, x, y} = panel;
    const field = fields[y];
    const showX = paired(kind);
    const xField = showX ? fields[x] : kind === "histogram" ? field : null;
    const yField = kind === "histogram" ? null : field;
    const validPair = r => Number.isFinite(r.v[y]) && (!showX || Number.isFinite(r.v[x]));
    const eligible = rows.filter(r => r.matched && validPair(r));
    const picked = r => selected?.has(r.id);
    const data = [], members = [];
    const add = (trace, lookup = () => []) => {
        data.push(trace);
        members.push(lookup);
    };
    const byPoint = group => p => group[p.pointNumber]?.matched ? [group[p.pointNumber].id] : [];
    const allIds = group => group.map(r => r.id);
    const groupMap = new Map();
    for (const row of rows) {
        if (!groupMap.has(row.series))
            groupMap.set(row.series, []);
        groupMap.get(row.series).push(row);
    }
    const layout = {
        margin: {l: 53, r: 14, t: 10, b: 55},
        font: {family: "system-ui, sans-serif", size: 11, color: "#284047"},
        showlegend: false,
        hovermode: "closest",
        dragmode: "select",
        uirevision: kind + "-" + x + "-" + y,
        xaxis: {title: plain(xField?.name ?? "Series"), automargin: true, gridcolor: "#e6eded"},
        yaxis: {title: plain(yField?.name ?? "Count"), automargin: true, gridcolor: "#e6eded"},
    };
    if (xField)
        layout.xaxis.range = plotDomain(xField);
    if (yField && kind !== "bar")
        layout.yaxis.range = plotDomain(yField);
    let stat = eligible.length.toLocaleString() + " observations";
    if (kind === "scatter") {
        const group = rows.filter(validPair);
        add({
            type: "scatter",
            mode: "markers",
            x: group.map(r => r.v[x]),
            y: group.map(r => r.v[y]),
            text: group.map(r => plain(r.label)),
            marker: {
                size: 7,
                color: group.map(
                    r => !r.matched ? pale :
                        picked(r)   ? amber :
                                      teal),
                opacity: group.map(
                    r => !r.matched            ? .30 :
                        selected && !picked(r) ? .32 :
                                                 .9)
            },
            hovertemplate: "%{text}<br>%{x}, %{y}<extra></extra>"
        },
            byPoint(group));
        if (showFits && fit) {
            stat = "n = " + fit.n;
            const ends = [fit.lo, fit.hi].map(v => fit.slope * v + fit.intercept);
            if (Number.isFinite(fit.slope) && Number.isFinite(fit.intercept) &&
                ends.every(Number.isFinite)) {
                add({
                    type: "scatter",
                    mode: "lines",
                    x: [fit.lo, fit.hi],
                    y: ends,
                    line: {color: "#394c72", width: 2},
                    hoverinfo: "skip"
                });
                stat += " · y = " + numberText(fit.slope) + "x " + (fit.intercept < 0 ? "− " : "+ ") +
                    numberText(Math.abs(fit.intercept)) + " · R² " +
                    (Number.isFinite(fit.r2) ? numberText(Math.min(1, Math.max(0, fit.r2))) :
                                               "undefined");
            } else
                stat += " · Fit unavailable";
        }
    } else if (kind === "line") {
        let index = 0;
        for (const [name, group] of groupMap) {
            const ordered = group.filter(r => Number.isFinite(r.v[x])).sort((a, b) => a.v[x] - b.v[x]);
            const color = seriesColors[index++ % seriesColors.length];
            add({
                type: "scatter",
                mode: "lines+markers",
                name: plain(name ?? "Measurements"),
                connectgaps: false,
                x: ordered.map(r => r.v[x]),
                y: ordered.map(r => r.matched ? r.v[y] : null),
                line: {color, width: 1.6},
                marker: {
                    color: ordered.map(r => picked(r) ? amber : color),
                    size: ordered.map(r => picked(r) ? 9 : 4)
                },
                text: ordered.map(r => plain(r.label)),
                hovertemplate: "%{text}<br>%{x}, %{y}<extra>%{fullData.name}</extra>"
            },
                byPoint(ordered));
        }
        layout.showlegend = groupMap.size > 1 && groupMap.size <= 8;
        layout.legend = {orientation: "h", y: 1, yanchor: "bottom"};
    } else if (kind === "histogram") {
        const [start, end] = plotDomain(field);
        const size = (end - start) / 24;
        const bin = value => Math.floor((value - start) / size);
        const hist = (group, color) =>
            add({
                type: "histogram",
                x: group.map(r => r.v[y]),
                xbins: {start, end, size},
                autobinx: false,
                marker: {color},
                hovertemplate: "%{x}<br>%{y} observations<extra></extra>"
            },
                p => {
                    const member = group[p.pointNumbers?.[0]];
                    return member ? allIds(eligible.filter(r => bin(r.v[y]) === bin(member.v[y]))) : [];
                });
        hist(eligible, selected ? pale : teal);
        if (selected)
            hist(eligible.filter(picked), amber);
        layout.barmode = "overlay";
        layout.bargap = .04;
    } else if (kind === "heatmap") {
        const gx = gridAxis(fields[x]), gy = gridAxis(field);
        const cells = gy.centers.map(() => gx.centers.map(() => []));
        for (const r of eligible)
            cells[gy.bin(r.v[y])][gx.bin(r.v[x])].push(r.id);
        add({
            type: "heatmap",
            x: gx.centers,
            y: gy.centers,
            z: cells.map(row => row.map(cell => cell.length)),
            zmin: 0,
            colorscale: [[0, "#f2f6f6"], [.35, "#95ccbf"], [1, teal]],
            showscale: true,
            colorbar: {thickness: 9, len: .75},
            hovertemplate: "%{x:.4g}, %{y:.4g}<br>%{z} observations<extra></extra>"
        },
            p => cells[gy.bin(p.y)]?.[gx.bin(p.x)] ?? []);
        if (selected) {
            const group = eligible.filter(picked);
            add({
                type: "scatter",
                mode: "markers",
                x: group.map(r => r.v[x]),
                y: group.map(r => r.v[y]),
                marker: {color: amber, size: 6},
                hoverinfo: "skip"
            },
                byPoint(group));
        }
    } else {
        const groups = [...groupMap]
                           .map(
                               ([name, group]) =>
                                   [name === null ? "(No series)" : name,
                                    group.filter(r => r.matched && validPair(r))])
                           .filter(([, group]) => group.length);
        layout.xaxis.type = "category";
        if (kind === "box") {
            for (const [name, group] of groups) {
                add({
                    type: "box",
                    name: plain(name),
                    x: group.map(() => plain(name)),
                    y: group.map(r => r.v[y]),
                    boxpoints: "all",
                    jitter: .25,
                    pointpos: 0,
                    fillcolor: "#c9e5df",
                    line: {color: teal},
                    selectedpoints: selected ? group.flatMap((r, i) => picked(r) ? [i] : []) : null,
                    selected: {marker: {color: amber, opacity: 1}},
                    unselected: {marker: {opacity: .3}},
                    text: group.map(r => plain(r.label)),
                    marker: {size: 5, color: teal}
                },
                    p => Number.isInteger(p.pointNumber) ? byPoint(group)(p) : allIds(group));
            }
        } else {
            add({
                type: "bar",
                x: groups.map(([name]) => plain(name)),
                y: groups.map(([, g]) => g.reduce((mean, r) => mean + r.v[y] / g.length, 0)),
                text: groups.map(([, g]) => "n = " + g.length),
                marker:
                    {color: groups.map(
                         ([, g]) => g.some(picked) ? amber :
                             selected              ? pale :
                                                     teal)},
                hovertemplate: "%{x}<br>Mean %{y:.5g}<br>%{text}<extra></extra>"
            },
                p => allIds(groups[p.pointNumber]?.[1] ?? []));
            layout.yaxis.title = "Mean " + plain(field.name);
        }
    }
    return {
        data,
        layout,
        stat,
        members,
        xField: xField ? (showX ? x : y) : null,
        yField: yField && kind !== "bar" ? y : null
    };
}
