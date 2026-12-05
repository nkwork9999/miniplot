const chart = document.querySelector("#chart");
const status = document.querySelector("#selection-status");
const rows = document.querySelector("#selection-rows");
const clear = document.querySelector("#clear-selection");
let activeRequest;
let updateTimer;
let overlayFrame;

async function showSelection(body) {
    activeRequest?.abort();
    activeRequest = new AbortController();
    const { signal } = activeRequest;
    status.textContent = "Querying DuckDB…";
    try {
        const response = await fetch("/selection", {
            method: "POST",
            body,
            signal,
        });
        if (!response.ok) {
            throw new Error(await response.text());
        }
        const points = await response.json();
        if (signal.aborted) return;
        const fragment = document.createDocumentFragment();
        for (const point of points) {
            const row = fragment.appendChild(document.createElement("tr"));
            for (const value of [point.label, point.x, point.y]) {
                row.insertCell().textContent = value ?? "";
            }
        }
        rows.replaceChildren(fragment);
        status.textContent = points.length.toLocaleString() + " matching points";
        const ids = new Set(points.map(({ id }) => id));
        const selected = chart.data[0].customdata.flatMap((id, index) =>
            ids.has(id) ? [index] : [],
        );
        await Plotly.restyle(chart, {
            selectedpoints: [selected.length === chart.data[0].x.length ? null : selected],
        });
    } catch (error) {
        if (!signal.aborted) {
            status.textContent = error.message;
        }
    }
}

function rangeControl(fieldset, values) {
    let minimum = Infinity;
    let maximum = -Infinity;
    for (const value of values) {
        minimum = Math.min(value, minimum);
        maximum = Math.max(value, maximum);
    }
    const [low, high] = fieldset.querySelectorAll("input");
    const [lowValue, highValue] = fieldset.querySelectorAll("output");
    const valueAt = (input) => {
        const position = Number(input.value) / Number(input.max);
        if (position === 0) return minimum;
        if (position === 1) return maximum;
        return (1 - position) * minimum + position * maximum;
    };
    low.disabled = high.disabled = minimum === maximum;
    return {
        values() {
            const bounds = [valueAt(low), valueAt(high)];
            [lowValue.value, highValue.value] = bounds.map((value) =>
                String(Number(value.toPrecision(7))),
            );
            low.setAttribute("aria-valuetext", lowValue.value);
            high.setAttribute("aria-valuetext", highValue.value);
            return bounds.map((value, index) => ({
                value,
                limited: value !== [minimum, maximum][index],
            }));
        },
        onInput(update) {
            low.addEventListener("input", () => {
                if (+low.value > +high.value) low.value = high.value;
                update();
            });
            high.addEventListener("input", () => {
                if (+high.value < +low.value) high.value = low.value;
                update();
            });
        },
        reset() {
            low.value = low.min;
            high.value = high.max;
        },
    };
}

function rangeOverlay([xMin, xMax, yMin, yMax]) {
    const shapes = [];
    const mask = (x0, x1, y0, y1) => ({
        type: "rect",
        xref: "paper",
        yref: "paper",
        x0, x1, y0, y1,
        fillcolor: "rgba(111, 124, 132, 0.14)",
        line: { width: 0 },
        layer: "below",
    });
    const line = (axis, value) => ({
        type: "line",
        xref: axis === "x" ? "x" : "paper",
        yref: axis === "y" ? "y" : "paper",
        x0: axis === "x" ? value : 0,
        x1: axis === "x" ? value : 1,
        y0: axis === "y" ? value : 0,
        y1: axis === "y" ? value : 1,
        line: { color: "#5b6870", width: 1.5, dash: "dot" },
        layer: "below",
    });
    // Convert active data bounds to plot fractions to clip the masks after zooming.
    const fraction = (bound, axis, edge) => {
        if (!bound.limited) return edge;
        const [start, end] = chart._fullLayout[axis + "axis"].range;
        return Math.max(0, Math.min(1, (bound.value - start) / (end - start)));
    };
    const l = fraction(xMin, "x", 0);
    const r = fraction(xMax, "x", 1);
    const b = fraction(yMin, "y", 0);
    const t = fraction(yMax, "y", 1);
    if (xMin.limited) shapes.push(mask(0, l, 0, 1), line("x", xMin.value));
    if (xMax.limited) shapes.push(mask(r, 1, 0, 1), line("x", xMax.value));
    if (yMin.limited) shapes.push(mask(l, r, 0, b), line("y", yMin.value));
    if (yMax.limited) shapes.push(mask(l, r, t, 1), line("y", yMax.value));
    return shapes;
}

if (typeof chart?.on !== "function") {
    status.textContent = "The chart could not load. Check that Plotly is reachable and reload.";
} else {
    const controls = ["x", "y"].map((axis) =>
        rangeControl(document.querySelector('[data-axis="' + axis + '"]'), chart.data[0][axis]),
    );
    let bounds = [];
    const drawOverlay = () => {
        cancelAnimationFrame(overlayFrame);
        overlayFrame = requestAnimationFrame(() => {
            void Plotly.relayout(chart, { shapes: rangeOverlay(bounds) });
        });
    };
    const applyRanges = () => {
        bounds = controls.flatMap((control) => control.values());
        drawOverlay();
        clearTimeout(updateTimer);
        activeRequest?.abort();
        updateTimer = setTimeout(() => {
            void showSelection(["range", ...bounds.map(({ value }) => value)].join(","));
        }, 120);
    };
    for (const control of controls) control.onInput(applyRanges);
    clear.disabled = false;
    chart.on("plotly_selected", (event) => {
        controls.forEach((control) => control.reset());
        bounds = controls.flatMap((control) => control.values());
        drawOverlay();
        clearTimeout(updateTimer);
        const ids = new Set(event?.points?.map(({ customdata }) => customdata) ?? []);
        void showSelection([...ids].join(","));
    });
    chart.on("plotly_deselect", applyRanges);
    chart.on("plotly_relayout", (event) => {
        if (Object.keys(event).some((name) => /^(xaxis|yaxis)\.(range|autorange)/.test(name))) {
            drawOverlay();
        }
    });
    clear.addEventListener("click", () => {
        controls.forEach((control) => control.reset());
        void Plotly.update(chart, { selectedpoints: [null] }, { selections: [] });
        applyRanges();
    });
    applyRanges();
}
