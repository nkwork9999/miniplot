const $ = id => document.getElementById(id);
const make = (tag, text) => Object.assign(document.createElement(tag), {textContent: text ?? ""});
const ROW_PAGE = 25;
let pageSize = 6;
let fields, hasSeries, panels = [], page = 0, rowPage = 0, selected = null;
let snapshot = null, revision = 0, timer, request;
const ranges = new Map(), cards = new Map(), panelKeys = new Set();
const key = p => [p.kind, p.x, p.y].join("/");
const slice = () => panels.slice(page * pageSize, (page + 1) * pageSize);
const defaultBounds = [{value: 0, limited: false}, {value: 0, limited: false}];
const bounds = i => ranges.get(i)?.control.values() ?? defaultBounds;

// Exported DuckSMILES reports supply the same two operations using embedded rows.
async function fetchJson(path, options) {
    const response = await fetch(path, options);
    if (!response.ok) throw new Error(await response.text());
    return response.json();
}
const source = globalThis.miniplotSource ?? {
    schema: () => fetchJson("/schema"),
    query: (indexes, filters, fits, signal) => fetchJson("/query", {
        method: "POST", signal,
        body: [indexes.join(","), filters.join(" "), fits.join(" ")].join("\n")
    })
};

function pager(index, count, prev, next, label) {
    $(prev).disabled = index === 0;
    $(next).disabled = index + 1 >= count;
    $(label).textContent = count ? (index + 1) + " / " + count : "0 / 0";
}

function addPanel(kind, x, y) {
    const panel = {kind, x: paired(kind) ? x : null, y};
    if (paired(kind) && x === y || panelKeys.has(key(panel)))
        return;
    panelKeys.add(key(panel));
    panels.push(panel);
}

function addRange(i) {
    if (ranges.has(i) || fields[i].lo === null)
        return;
    const box = make("fieldset");
    box.append(make("legend", fields[i].name));
    for (const [name, value] of [["Minimum", 0], ["Maximum", 1000]]) {
        const label = make("label", name), output = make("output"), input = make("input");
        Object.assign(input, {type: "range", min: 0, max: 1000, value});
        input.id = "range-" + i + "-" + name;
        output.htmlFor.value = input.id;
        label.append(output, input);
        box.append(label);
    }
    const remove = make("button", "Remove range");
    remove.className = "remove";
    box.append(remove);
    remove.onclick = () => {
        box.remove();
        ranges.delete(i);
        syncRangeChoice();
        refresh();
    };
    $("filters").append(box);
    const control = rangeControl(box, [fields[i].lo, fields[i].hi]);
    control.values();
    ranges.set(i, {control});
    control.onInput(() => {
        control.values();
        refresh(100);
    });
    syncRangeChoice();
}

function syncRangeChoice() {
    for (const option of $("filter-field").options)
        option.disabled = ranges.has(+option.value) || fields[+option.value].lo === null;
    const options = [...$("filter-field").options].filter(o => !o.disabled);
    if (options.length && !$("filter-field").selectedOptions[0]?.matches("option:enabled"))
        $("filter-field").value = options[0].value;
    $("add-filter").disabled = !options.length;
}

function visibleFields() {
    const indexes = new Set();
    for (const p of slice()) {
        if (paired(p.kind))
            indexes.add(p.x);
        indexes.add(p.y);
    }
    if (!indexes.size)
        indexes.add(0);
    return [...indexes];
}

function refresh(delay = 0) {
    const token = ++revision;
    clearTimeout(timer);
    request?.abort();
    snapshot = null;
    $("charts").setAttribute("aria-busy", "true");
    $("status").textContent = "Updating charts…";
    $("panel-count").textContent = panels.length;
    pager(page, Math.ceil(panels.length / pageSize), "prev", "next", "page");
    $("empty").hidden = panels.length > 0;
    const visible = slice();
    for (const [k, card] of cards) {
        if (!visible.some(p => key(p) === k)) {
            cards.delete(k);
            if (card.plot.data)
                Plotly.purge(card.plot);
            card.node.remove();
        }
    }
    timer = setTimeout(async () => {
        const indexes = visibleFields();
        const filters = [];
        for (const i of ranges.keys()) {
            const [lo, hi] = bounds(i);
            if (lo.limited || hi.limited)
                filters.push([i, lo.value, hi.value]);
        }
        const fits = $("fits").checked ?
            visible.filter(p => p.kind === "scatter").map(p => [p.x, p.y]) :
            [];
        request = new AbortController();
        try {
            const result = await source.query(indexes, filters, fits, request.signal);
            if (token !== revision)
                return;
            for (const r of result.rows) {
                // Restore original column indexes for the visible measurements.
                r.v = Object.fromEntries(indexes.map((field, j) => [field, r.vals[j]]));
                delete r.vals;
            }
            snapshot = {...result, indexes};
            rowPage = 0;
            update();
            $("charts").setAttribute("aria-busy", "false");
        } catch (e) {
            if (token === revision) {
                $("status").textContent = "Could not load measurements. " + e.message;
                $("rows").replaceChildren();
                $("columns").replaceChildren();
                $("row-count").textContent = "";
            }
        }
    }, delay);
}

function selectIds(ids) {
    if (!snapshot)
        return;
    selected = ids === null ? null : new Set(ids);
    rowPage = 0;
    update();
}

function drawOverlay(card) {
    if (!card.plot._fullLayout || !card.spec)
        return;
    const shapes = rangeOverlay(card.plot, [...bounds(card.spec.xField), ...bounds(card.spec.yField)]);
    return Plotly.relayout(card.plot, {shapes});
}

function createCard(p) {
    const node = make("article"), head = make("header"), caption = make("div");
    node.className = "card";
    const title = paired(p.kind) ? fields[p.y].name + " vs " + fields[p.x].name : fields[p.y].name;
    const tag = make("div", chartTypes[p.kind]);
    tag.className = "tag";
    caption.append(tag, make("h3", title));
    const remove = make("button", "Remove");
    remove.className = "remove";
    remove.setAttribute("aria-label", "Remove " + chartTypes[p.kind] + " " + title);
    remove.onclick = () => {
        panels = panels.filter(other => key(other) !== key(p));
        panelKeys.delete(key(p));
        page = Math.min(page, Math.max(0, Math.ceil(panels.length / pageSize) - 1));
        refresh();
    };
    head.append(caption, remove);
    const plot = make("div"), stat = make("p");
    plot.className = "chart-canvas";
    stat.className = "stat";
    node.append(head, plot, stat);
    $("charts").append(node);
    const card = {node, plot, stat, bound: false, draw: Promise.resolve(), version: 0};
    cards.set(key(p), card);
    return card;
}

function drawCard(p, fit) {
    const card = cards.get(key(p)) ?? createCard(p);
    const version = ++card.version;
    const spec = makeChart(p, fields, snapshot.rows, fit, selected, $("fits").checked);
    spec.layout.selectionrevision = version;
    card.draw =
        card.draw
            .then(async () => {
                if (!card.node.isConnected || card.version !== version)
                    return;
                card.spec = spec;
                await Plotly.react(
                    card.plot, spec.data, spec.layout,
                    {responsive: true, displaylogo: false, modeBarButtonsToRemove: ["sendDataToCloud"]});
                if (!card.node.isConnected || card.version !== version)
                    return;
                card.stat.textContent = spec.stat;
                await drawOverlay(card);
                if (card.bound)
                    return;
                card.bound = true;
                const apply = points => {
                    const ids =
                        points.flatMap(point => card.spec.members[point.curveNumber]?.(point) ?? []);
                    if (ids.length)
                        selectIds(ids);
                };
                card.plot.on("plotly_click", e => apply(e.points ?? []));
                card.plot.on("plotly_selected", e => {
                    if (e?.points?.length)
                        apply(e.points);
                    else if (e?.points)
                        selectIds([]);
                });
                card.plot.on("plotly_deselect", () => selectIds(null));
                card.plot.on("plotly_relayout", e => {
                    if (Object.keys(e).some(k => /^(xaxis|yaxis)\.(range|autorange)/.test(k)))
                        void drawOverlay(card);
                });
            })
            .catch(e => {
                if (card.node.isConnected)
                    card.stat.textContent = "Chart error. " + e.message;
            });
}

function table(matched) {
    const listed = selected ? matched.filter(r => selected.has(r.id)) : matched;
    const count = Math.ceil(listed.length / ROW_PAGE);
    rowPage = Math.min(rowPage, Math.max(0, count - 1));
    pager(rowPage, count, "row-prev", "row-next", "row-page");
    $("row-count").textContent = listed.length.toLocaleString() + (selected ? " selected" : " matching");
    $("clear").disabled = selected === null;
    const header = make("tr");
    for (const name
             of ["Observation", ...(hasSeries ? ["Series"] : []),
                 ...snapshot.indexes.map(i => fields[i].name)]) {
        const th = make("th", name);
        th.scope = "col";
        header.append(th);
    }
    $("columns").replaceChildren(header);
    const fragment = document.createDocumentFragment();
    for (const r of listed.slice(rowPage * ROW_PAGE, (rowPage + 1) * ROW_PAGE)) {
        const tr = make("tr"), cell = tr.insertCell(), button = make("button", r.label ?? r.id);
        button.onclick = () => selectIds([r.id]);
        cell.append(button);
        if (hasSeries)
            tr.insertCell().textContent = r.series ?? "—";
        for (const i of snapshot.indexes)
            tr.insertCell().textContent = r.v[i] ?? "—";
        fragment.append(tr);
    }
    $("rows").replaceChildren(fragment);
}

function update() {
    if (!snapshot)
        return;
    const matched = snapshot.rows.filter(r => r.matched);
    $("status").textContent = matched.length.toLocaleString() + " of " +
        snapshot.rows.length.toLocaleString() + " observations match the ranges.";
    const container = $("charts");
    for (const [index, p] of slice().entries()) {
        drawCard(p, snapshot.fits.find(f => f.x === p.x && f.y === p.y));
        const node = cards.get(key(p)).node;
        if (node !== container.children[index])
            container.insertBefore(node, container.children[index] ?? null);
    }
    table(matched);
}

async function start() {
    if (typeof Plotly === "undefined")
        throw new Error("Plotly could not load. Check the network and reload.");
    const schema = await source.schema();
    fields = schema.fields;
    hasSeries = schema.hasSeries;
    fields.forEach((f, i) => {
        for (const id of ["x-field", "filter-field"])
            $(id).add(new Option(f.name, i));
        const label = make("label"), box = make("input");
        box.type = "checkbox";
        box.value = i;
        box.checked = fields.length === 1 || i === 1 || i === 2;
        label.append(box, document.createTextNode(f.name));
        $("fields").append(label);
    });
    if (fields.length === 1)
        $("kind").value = "histogram";
    const checks = () => [...$("fields").querySelectorAll("input:checked")].map(el => +el.value);
    function builderState() {
        const kind = $("kind").value, cols = checks();
        $("x-label").hidden = !paired(kind);
        $("fields-label").textContent = paired(kind) ? "Y measurements" : "Measurements";
        $("add").disabled = !cols.some(i => !paired(kind) || i !== +$("x-field").value);
        $("pairs").hidden = kind !== "scatter";
        $("pairs").disabled = cols.length < 2;
    }
    for (const id of ["fields", "kind", "x-field"])
        $(id).onchange = builderState;
    $("select-all").onclick = () => {
        const all = [...$("fields").querySelectorAll("input")], value = all.some(el => !el.checked);
        all.forEach(el => {
            el.checked = value;
        });
        builderState();
    };
    function addMany(matrix) {
        const before = panels.length, cols = checks(), kind = $("kind").value;
        if (matrix) {
            cols.forEach((x, i) => cols.slice(i + 1).forEach(y => addPanel("scatter", x, y)));
        } else
            cols.forEach(y => addPanel(kind, +$("x-field").value, y));
        if (panels.length > before) {
            page = Math.floor(before / pageSize);
            refresh();
        } else
            $("status").textContent = "These charts are already in the workspace.";
    }
    $("add").onclick = () => addMany(false);
    $("pairs").onclick = () => addMany(true);
    $("page-size").onchange = () => {
        const first = page * pageSize;
        pageSize = +$("page-size").value;
        page = Math.floor(first / pageSize);
        $("charts").classList.toggle("compact", pageSize > 6);
        refresh();
    };
    $("prev").onclick = () => {
        page--;
        refresh();
    };
    $("next").onclick = () => {
        page++;
        refresh();
    };
    $("row-prev").onclick = () => {
        if (snapshot) {
            rowPage--;
            table(snapshot.rows.filter(r => r.matched));
        }
    };
    $("row-next").onclick = () => {
        if (snapshot) {
            rowPage++;
            table(snapshot.rows.filter(r => r.matched));
        }
    };
    $("fits").onchange = () => refresh();
    $("clear").onclick = () => selectIds(null);
    $("add-filter").onclick = () => addRange(+$("filter-field").value);
    $("reset").onclick = () => {
        for (const {control} of ranges.values()) {
            control.reset();
            control.values();
        }
        refresh();
    };
    const firstY = fields.length > 1 ? 1 : 0;
    if (location.hash === "#lines" && fields.length > 1) {
        $("kind").value = "line";
        for (const y of checks()) addPanel("line", 0, y);
    } else if (location.hash === "#pairs" && fields.length > 1) {
        for (const checkbox of $("fields").querySelectorAll("input")) checkbox.checked = true;
        const cols = checks();
        cols.forEach((x, i) => cols.slice(i + 1).forEach(y => addPanel("scatter", x, y)));
        pageSize = 24;
        $("page-size").value = String(pageSize);
        $("charts").classList.add("compact");
    } else {
        if (fields.length > 1) addPanel("scatter", 0, 1);
        if (fields.length > 2) addPanel("scatter", 0, 2);
        addPanel("histogram", null, firstY);
        if (hasSeries) addPanel("box", null, firstY);
    }
    addRange(0);
    if (firstY)
        addRange(firstY);
    syncRangeChoice();
    builderState();
    refresh();
}
start().catch(e => {
    $("status").textContent = e.message;
});
