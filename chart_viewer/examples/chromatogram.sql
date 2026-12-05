-- Synthetic detector traces. Each run has two peaks and its own retention shift.
CREATE TABLE miniplot_points AS
WITH samples AS (
    SELECT run, tick, tick / 25.0 AS t, 0.03 * run AS shift
    FROM range(1, 4) r(run), range(0, 251) s(tick)
)
SELECT run * 1000 + tick AS id, format('Run {}, {} min', run, t) AS label,
    format('Run {}', run) AS series, t AS "Time (min)",
    round(2 + 85 * exp(-0.5 * ((t - 3.4 - shift) / 0.18)^2)
            + 51 * exp(-0.5 * ((t - 6.2 - shift) / 0.25)^2), 4) AS "Signal 254 nm (mAU)",
    round(1 + 38 * exp(-0.5 * ((t - 3.4 - shift) / 0.18)^2)
            + 64 * exp(-0.5 * ((t - 6.2 - shift) / 0.25)^2), 4) AS "Signal 280 nm (mAU)"
FROM samples;
