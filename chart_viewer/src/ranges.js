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

function rangeOverlay(chart, [xMin, xMax, yMin, yMax]) {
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
