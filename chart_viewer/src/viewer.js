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
            void Plotly.relayout(chart, { shapes: rangeOverlay(chart, bounds) });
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
