-- Synthetic standards, three runs with twelve concentration levels each.
CREATE TABLE miniplot_points AS
WITH standards AS (
    SELECT batch, level, (level * 2.0)::DOUBLE AS concentration
    FROM range(1, 4) b(batch), range(0, 12) s(level)
)
SELECT batch * 100 + level AS id,
    format('Standard {} · run {}', level, batch) AS label,
    format('Run {}', batch) AS series,
    concentration AS "Concentration (µmol/L)",
    round(0.014 + 0.036 * concentration + 0.009 * sin(level + batch), 4) AS "Absorbance 254 nm (AU)",
    round(0.008 + 0.021 * concentration + 0.006 * cos(level + batch), 4) AS "Absorbance 280 nm (AU)",
    round(0.005 + 0.013 * concentration + 0.004 * sin(2 * level + batch), 4) AS "Absorbance 310 nm (AU)",
    round(450 + 3200 * concentration + 200 * sin(level * batch), 1) AS "Peak area (counts·s)",
    round(70 + 480 * concentration + 45 * cos(level * batch), 1) AS "Peak height (counts)",
    round(4.2 + 0.02 * batch + 0.03 * cos(level), 3) AS "Retention time (min)"
FROM standards;
