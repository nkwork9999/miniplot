#pragma once

namespace duckdb {

static constexpr const char MINIPLOT_FEATURE_SQL[] = R"ducksql(
-- Show how signed changes add to a running total, in input order.
CREATE MACRO main.mp_waterfall_html(p_labels, p_changes, p_title) AS
CASE WHEN len(p_labels) > 0 AND len(p_changes) = len(p_labels) AND list_count(p_labels) = len(p_labels) AND list_count(list_filter(p_changes, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_changes) THEN
mp_plot_html([
    struct_pack("type" := 'waterfall', "x" := p_labels, "y" := p_changes, "measure" := list_transform(p_changes, lambda v: 'relative'), "connector" := struct_pack("line" := struct_pack("dash" := 'dot')))
], '{}', p_title)
END;

-- Show counts at each stage and their share of the first stage. Pass stages in process order.
CREATE MACRO main.mp_funnel_html(p_stages, p_counts, p_title) AS
CASE WHEN len(p_stages) > 0 AND len(p_counts) = len(p_stages) AND list_count(p_stages) = len(p_stages) AND list_count(list_filter(p_counts, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_counts) AND list_min(p_counts) >= 0 THEN
mp_plot_html([
    struct_pack("type" := 'funnel', "y" := p_stages, "x" := p_counts, "textinfo" := 'value+percent initial')
], '{}', p_title)
END;

-- Compare a measured value with a target on a common scale from zero to the given maximum.
CREATE MACRO main.mp_bullet_html(p_value, p_target, p_maximum, p_title) AS
CASE WHEN isfinite(p_value::DOUBLE) AND isfinite(p_target::DOUBLE) AND isfinite(p_maximum::DOUBLE)
          AND p_maximum > 0 AND p_value BETWEEN 0 AND p_maximum AND p_target BETWEEN 0 AND p_maximum THEN
mp_plot_html([
    struct_pack("type" := 'indicator', "mode" := 'number+gauge', "value" := p_value, "gauge" := struct_pack("shape" := 'bullet', "axis" := struct_pack("range" := [0,p_maximum]), "threshold" := struct_pack("value" := p_target, "line" := struct_pack("width" := 3))))
], '{}', p_title)
END;

-- Combine repeated labels, sort categories by weight, and plot their cumulative percentage on a second axis.
CREATE MACRO main.mp_pareto_html(p_labels, p_weights, p_title) AS
CASE WHEN len(p_labels) > 0 AND len(p_weights) = len(p_labels) AND list_count(p_labels) = len(p_labels) AND list_count(list_filter(p_weights, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_weights) AND list_min(p_weights) >= 0 AND list_max(p_weights) > 0 THEN
(WITH totals AS (
    SELECT label, sum(weight::DOUBLE) AS amount, min(ord) AS first_seen
    FROM (SELECT unnest(p_labels) AS label, unnest(p_weights) AS weight, generate_subscripts(p_labels, 1) AS ord) points GROUP BY label
), running AS (
    SELECT *, sum(amount) OVER (ORDER BY amount DESC, first_seen) * 100 / sum(amount) OVER () AS pct FROM totals
)
SELECT mp_plot_html([
    struct_pack("type" := 'bar', "name" := 'Weight', "x" := list(label ORDER BY amount DESC, first_seen), "y" := list(amount ORDER BY amount DESC, first_seen)),
    struct_pack("type" := 'scatter', "mode" := 'lines+markers', "name" := 'Cumulative %', "x" := list(label ORDER BY amount DESC, first_seen), "y" := list(pct ORDER BY amount DESC, first_seen), "yaxis" := 'y2')
], struct_pack("yaxis2" := struct_pack("overlaying" := 'y', "side" := 'right', "range" := [0,100], "ticksuffix" := '%')), p_title) FROM running)
END;

-- Plot the empirical cumulative distribution. Equal observations form one step and the curve starts at zero.
CREATE MACRO main.mp_ecdf_html(p_values, p_title) AS
CASE WHEN len(p_values) > 0 AND list_count(list_filter(p_values, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_values) THEN
(WITH counts AS (
    SELECT v, count(*) AS n FROM unnest(p_values) q(v) GROUP BY v
), cdf AS (
    SELECT v, sum(n) OVER (ORDER BY v)::DOUBLE / sum(n) OVER () AS frac FROM counts
)
SELECT mp_plot_html([
    struct_pack("type" := 'scatter', "mode" := 'lines', "x" := list_prepend(min(v), list(v ORDER BY v)), "y" := list_prepend(0::DOUBLE, list(frac ORDER BY v)), "line" := struct_pack("shape" := 'hv'))
], struct_pack("yaxis" := struct_pack("range" := [0,1], "tickformat" := '.0%')), p_title) FROM cdf)
END;

-- Compare two paired measurement methods. The chart shows their differences, mean bias and 95% limits of agreement.
CREATE MACRO main.mp_bland_altman_html(p_first, p_second, p_title) AS
CASE WHEN len(p_first) > 0 AND len(p_second) = len(p_first) AND len(p_first) >= 2 AND list_count(list_filter(p_first, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_first) AND list_count(list_filter(p_second, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_second) THEN
(WITH paired AS (
    SELECT a::DOUBLE / 2 + b::DOUBLE / 2 AS midpoint, a::DOUBLE - b::DOUBLE AS diff, ord
    FROM (SELECT unnest(p_first) AS a, unnest(p_second) AS b, generate_subscripts(p_first, 1) AS ord) points
), stats AS (
    SELECT list(midpoint ORDER BY ord) AS xs, list(diff ORDER BY ord) AS ys,
           [min(midpoint), max(midpoint)] AS span, avg(diff) AS bias, 1.96 * stddev_samp(diff) AS delta FROM paired
)
SELECT mp_plot_html([
    struct_pack("type" := 'scatter', "mode" := 'markers', "name" := 'Pairs', "x" := xs, "y" := ys),
    struct_pack("type" := 'scatter', "mode" := 'lines', "name" := 'Bias', "x" := span, "y" := [bias,bias]),
    struct_pack("type" := 'scatter', "mode" := 'lines', "name" := 'Lower limit', "x" := span, "y" := [bias-delta,bias-delta]),
    struct_pack("type" := 'scatter', "mode" := 'lines', "name" := 'Upper limit', "x" := span, "y" := [bias+delta,bias+delta])
], '{}', p_title) FROM stats)
END;

-- Compare nearest-rank quantiles of two samples. Unequal sizes are supported. The diagonal shows equal quantiles.
CREATE MACRO main.mp_qq_html(p_first, p_second, p_title) AS
CASE WHEN len(p_first) > 0 AND len(p_second) > 0 AND list_count(list_filter(p_first, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_first) AND list_count(list_filter(p_second, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_second) THEN
(WITH samples AS (
    SELECT list_sort(p_first) AS a, list_sort(p_second) AS b, least(len(p_first),len(p_second)) AS n
), quantiles AS (
    SELECT a[ceil((idx + 0.5) * len(a) / n)::BIGINT] AS xq,
           b[ceil((idx + 0.5) * len(b) / n)::BIGINT] AS yq, idx
    FROM samples, unnest(range(n)) i(idx)
)
SELECT mp_plot_html([
    struct_pack("type" := 'scatter', "mode" := 'markers', "name" := 'Quantiles', "x" := list(xq ORDER BY idx), "y" := list(yq ORDER BY idx)),
    struct_pack("type" := 'scatter', "mode" := 'lines', "name" := 'Equal quantiles', "x" := [least(min(xq),min(yq)),greatest(max(xq),max(yq))], "y" := [least(min(xq),min(yq)),greatest(max(xq),max(yq))])
], '{}', p_title) FROM quantiles)
END;

-- Plot the share of total weight held by each cumulative share of observations, with an equality line.
CREATE MACRO main.mp_lorenz_html(p_weights, p_title) AS
CASE WHEN len(p_weights) > 0 AND list_count(list_filter(p_weights, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_weights) AND list_min(p_weights) >= 0 AND list_max(p_weights) > 0 THEN
(WITH ranked AS (
    SELECT v, ord, row_number() OVER w AS i, sum(v::DOUBLE) OVER w AS subtotal,
           sum(v::DOUBLE) OVER () AS total, count(*) OVER () AS n
    FROM (SELECT unnest(p_weights) AS v, generate_subscripts(p_weights,1) AS ord) q
    WINDOW w AS (ORDER BY v, ord)
)
SELECT mp_plot_html([
    struct_pack("type" := 'scatter', "mode" := 'lines', "name" := 'Lorenz', "x" := list_prepend(0::DOUBLE, list(i::DOUBLE/n ORDER BY i)), "y" := list_prepend(0::DOUBLE, list(subtotal/total ORDER BY i))),
    struct_pack("type" := 'scatter', "mode" := 'lines', "name" := 'Equality', "x" := [0,1], "y" := [0,1])
], '{}', p_title) FROM ranked)
END;

-- Draw a stem from zero to each category's value. Signed values and the original order are preserved.
CREATE MACRO main.mp_lollipop_html(p_labels, p_values, p_title) AS
CASE WHEN len(p_labels) > 0 AND len(p_values) = len(p_labels) AND list_count(p_labels) = len(p_labels) AND list_count(list_filter(p_values, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_values) THEN
(SELECT mp_plot_html([
    struct_pack("type" := 'scatter', "mode" := 'lines', "name" := 'Stems', "showlegend" := false, "x" := flatten(list([lbl,lbl,NULL] ORDER BY ord)), "y" := flatten(list([0,val,NULL] ORDER BY ord))),
    struct_pack("type" := 'scatter', "mode" := 'markers', "name" := 'Value', "x" := p_labels, "y" := p_values)
], '{}', p_title) FROM (SELECT unnest(p_labels) AS lbl, unnest(p_values) AS val, generate_subscripts(p_labels, 1) AS ord) points)
END;

-- Rank series by score for each period. Repeated scores for the same series and period are summed, ties share a rank, and periods follow first appearance.
CREATE MACRO main.mp_bump_html(p_periods, p_names, p_scores, p_title) AS
CASE WHEN len(p_periods) > 0 AND len(p_names) = len(p_periods) AND len(p_scores) = len(p_periods) AND list_count(p_periods) = len(p_periods) AND list_count(p_names) = len(p_names) AND list_count(list_filter(p_scores, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_scores) THEN
(WITH points AS (
    SELECT unnest(p_periods) AS period, unnest(p_names) AS series, unnest(p_scores) AS value,
           generate_subscripts(p_scores, 1) AS ord
), grouped AS (
    SELECT period, series, sum(value::DOUBLE) AS score, min(ord) AS first_seen FROM points GROUP BY period, series
), ranks AS (
    SELECT *, dense_rank() OVER (PARTITION BY period ORDER BY score DESC) AS place,
           min(first_seen) OVER (PARTITION BY period) AS period_order FROM grouped
), traces AS (
    SELECT min(first_seen) AS trace_order, struct_pack("type" := 'scatter', "mode" := 'lines+markers', "name" := series::VARCHAR, "x" := list(period ORDER BY period_order), "y" := list(place ORDER BY period_order)) AS trace
    FROM ranks GROUP BY series
)
SELECT mp_plot_html(list(trace ORDER BY trace_order), struct_pack("yaxis" := struct_pack("autorange" := 'reversed', "dtick" := 1)), p_title) FROM traces)
END;

-- Compare two nonnegative populations by group with bars on opposite sides of zero. Hover labels show the original counts.
CREATE MACRO main.mp_pyramid_html(p_groups, p_left, p_right, p_title) AS
CASE WHEN len(p_groups) > 0 AND len(p_left) = len(p_groups) AND len(p_right) = len(p_groups) AND list_count(p_groups) = len(p_groups) AND list_count(list_filter(p_left, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_left) AND list_min(p_left) >= 0 AND list_count(list_filter(p_right, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_right) AND list_min(p_right) >= 0 THEN
mp_plot_html([
    struct_pack("type" := 'bar', "name" := 'Left', "orientation" := 'h', "x" := list_transform(p_left, lambda v: -v::DOUBLE), "y" := p_groups, "customdata" := p_left, "hovertemplate" := '%{y}: %{customdata}<extra></extra>'),
    struct_pack("type" := 'bar', "name" := 'Right', "orientation" := 'h', "x" := p_right, "y" := p_groups)
], struct_pack("barmode" := 'relative'), p_title)
END;

-- Draw task intervals from start and end timestamps. Bar lengths are in milliseconds on a date axis.
CREATE MACRO main.mp_gantt_html(p_tasks, p_starts, p_ends, p_title) AS
CASE WHEN len(p_tasks) > 0 AND len(p_starts) = len(p_tasks) AND len(p_ends) = len(p_tasks) AND list_count(p_tasks) = len(p_tasks) THEN
(WITH periods AS (
    SELECT unnest(p_tasks) AS label, try_cast(unnest(p_starts) AS TIMESTAMP) AS begin_at,
           try_cast(unnest(p_ends) AS TIMESTAMP) AS end_at, generate_subscripts(p_tasks,1) AS ord
)
SELECT CASE WHEN count(*) FILTER (WHERE begin_at IS NULL OR end_at IS NULL OR NOT isfinite(begin_at)
                                    OR NOT isfinite(end_at) OR end_at < begin_at) = 0 THEN
    mp_plot_html([
    struct_pack("type" := 'bar', "orientation" := 'h', "y" := list(label ORDER BY ord), "base" := list(begin_at::VARCHAR ORDER BY ord), "x" := list(epoch_ms(end_at)-epoch_ms(begin_at) ORDER BY ord))
], struct_pack("xaxis" := struct_pack("type" := 'date'), "yaxis" := struct_pack("autorange" := 'reversed')), p_title) END FROM periods)
END;

-- Show missing observations in order. Zero marks a present value and one marks SQL NULL. The values may have any SQL type.
CREATE MACRO main.mp_missingness_html(p_labels, p_values, p_title) AS
CASE WHEN len(p_labels) > 0 AND len(p_values) = len(p_labels) AND list_count(p_labels) = len(p_labels) THEN
mp_plot_html([
    struct_pack("type" := 'heatmap', "x" := p_labels, "y" := ['Status'], "z" := [list_transform(p_values, lambda v: (v IS NULL)::INTEGER)], "zmin" := 0, "zmax" := 1, "colorscale" := 'Blues', "colorbar" := struct_pack("tickvals" := [0,1], "ticktext" := ['Present','Missing']))
], '{}', p_title)
END;

-- Plot observed minus fitted values against the fitted values, with a zero reference line.
CREATE MACRO main.mp_residuals_html(p_fitted, p_observed, p_title) AS
CASE WHEN len(p_fitted) > 0 AND len(p_observed) = len(p_fitted) AND list_count(list_filter(p_fitted, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_fitted) AND list_count(list_filter(p_observed, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_observed) THEN
(SELECT mp_plot_html([
    struct_pack("type" := 'scatter', "mode" := 'markers', "name" := 'Residuals', "x" := p_fitted, "y" := list(actual::DOUBLE - fitted::DOUBLE ORDER BY ord)),
    struct_pack("type" := 'scatter', "mode" := 'lines', "name" := 'Zero', "x" := [min(fitted),max(fitted)], "y" := [0,0])
], '{}', p_title) FROM (SELECT unnest(p_fitted) AS fitted, unnest(p_observed) AS actual, generate_subscripts(p_fitted, 1) AS ord) points)
END;

-- Plot a trailing minimum–maximum band and mean. The first windows contain all available earlier rows.
CREATE MACRO main.mp_rolling_band_html(p_x, p_values, p_window, p_title) AS
CASE WHEN len(p_x) > 0 AND len(p_values) = len(p_x) AND list_count(p_x) = len(p_x) AND list_count(list_filter(p_values, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_values) AND p_window BETWEEN 1 AND len(p_values) AND floor(p_window) = p_window THEN
(WITH points AS (
    SELECT unnest(p_x) AS xv, unnest(p_values) AS v, generate_subscripts(p_x, 1) AS ord
), bounds AS (
    SELECT *, min(v) OVER w AS lo, max(v) OVER w AS hi, avg(v) OVER w AS mid
    FROM points WINDOW w AS (ORDER BY ord ROWS BETWEEN (p_window::BIGINT-1) PRECEDING AND CURRENT ROW)
)
SELECT mp_plot_html([
    struct_pack("type" := 'scatter', "mode" := 'lines', "name" := 'Minimum', "x" := list(xv ORDER BY ord), "y" := list(lo ORDER BY ord)),
    struct_pack("type" := 'scatter', "mode" := 'lines', "name" := 'Maximum', "x" := list(xv ORDER BY ord), "y" := list(hi ORDER BY ord), "fill" := 'tonexty'),
    struct_pack("type" := 'scatter', "mode" := 'lines', "name" := 'Mean', "x" := list(xv ORDER BY ord), "y" := list(mid ORDER BY ord))
], '{}', p_title) FROM bounds)
END;

-- Count actual and predicted class pairs in a square heatmap. Labels from either input appear on both axes, including zero-count cells.
CREATE MACRO main.mp_confusion_html(p_actual, p_predicted, p_title) AS
CASE WHEN len(p_actual) > 0 AND len(p_predicted) = len(p_actual) AND list_count(p_actual) = len(p_actual) AND list_count(p_predicted) = len(p_predicted) THEN
(WITH observations AS (
    SELECT unnest(p_actual) AS actual, unnest(p_predicted) AS predicted, generate_subscripts(p_actual, 1) AS ord
), labels AS (SELECT actual AS lbl FROM observations UNION SELECT predicted FROM observations),
counts AS (SELECT actual, predicted, count(*) AS n FROM observations GROUP BY actual, predicted),
grid AS (
    SELECT a.lbl AS row_label, b.lbl AS col_label, coalesce(n,0) AS n FROM labels a CROSS JOIN labels b
    LEFT JOIN counts ON actual = a.lbl AND predicted = b.lbl
), rows AS (
    SELECT row_label, list(n ORDER BY col_label) AS cells FROM grid GROUP BY row_label
)
SELECT mp_plot_html([
    struct_pack("type" := 'heatmap', "x" := list(row_label ORDER BY row_label), "y" := list(row_label ORDER BY row_label), "z" := list(cells ORDER BY row_label), "colorscale" := 'Blues')
], struct_pack("xaxis" := struct_pack("title" := 'Predicted'), "yaxis" := struct_pack("title" := 'Actual', "autorange" := 'reversed')), p_title) FROM rows)
END;

-- Compare three-part compositions on a ternary diagram. Each row is normalized to sum to one; inputs must be nonnegative with a positive total.
CREATE MACRO main.mp_ternary_html(p_a, p_b, p_c, p_title) AS
CASE WHEN len(p_a) > 0 AND len(p_b) = len(p_a) AND len(p_c) = len(p_a) AND list_count(list_filter(p_a, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_a) AND list_min(p_a) >= 0 AND list_count(list_filter(p_b, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_b) AND list_min(p_b) >= 0 AND list_count(list_filter(p_c, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_c) AND list_min(p_c) >= 0 THEN
(WITH parts AS (
    SELECT unnest(p_a)::DOUBLE AS a, unnest(p_b)::DOUBLE AS b, unnest(p_c)::DOUBLE AS c, generate_subscripts(p_a,1) AS ord
), totals AS (SELECT *, a+b+c AS total FROM parts)
SELECT CASE WHEN min(total) > 0 AND isfinite(max(total)) THEN mp_plot_html([
    struct_pack("type" := 'scatterternary', "mode" := 'markers', "a" := list(a/total ORDER BY ord), "b" := list(b/total ORDER BY ord), "c" := list(c/total ORDER BY ord))
], struct_pack("ternary" := struct_pack("sum" := 1)), p_title) END FROM totals)
END;

-- Sum directional weights in 1–72 equal sectors. North is zero and clockwise angles wrap at 360 degrees. Empty sectors stay visible.
CREATE MACRO main.mp_wind_rose_html(p_degrees, p_weights, p_sectors, p_title) AS
CASE WHEN len(p_degrees) > 0 AND len(p_weights) = len(p_degrees) AND list_count(list_filter(p_degrees, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_degrees) AND list_count(list_filter(p_weights, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_weights) AND list_min(p_weights) >= 0 AND p_sectors BETWEEN 1 AND 72 AND floor(p_sectors) = p_sectors THEN
(WITH settings AS (
    SELECT CASE WHEN p_sectors BETWEEN 1 AND 72 AND floor(p_sectors) = p_sectors THEN p_sectors::BIGINT END AS sectors
), observations AS (
    SELECT unnest(p_degrees) AS direction, unnest(p_weights) AS weight, generate_subscripts(p_degrees, 1) AS ord
), grouped AS (
    SELECT floor((((direction::DOUBLE%360)+360)%360 + 180.0/sectors) / (360.0/sectors))::BIGINT % sectors AS sector,
           sum(weight::DOUBLE) AS amount FROM observations, settings GROUP BY sector
), bins AS (
    SELECT i, sectors, coalesce(amount,0) AS weight FROM settings, unnest(range(sectors)) q(i) LEFT JOIN grouped ON sector = i
)
SELECT mp_plot_html([
    struct_pack("type" := 'barpolar', "theta" := list(i*360.0/sectors ORDER BY i), "r" := list(weight ORDER BY i), "width" := 360.0/max(sectors))
], struct_pack("polar" := struct_pack("angularaxis" := struct_pack("rotation" := 90, "direction" := 'clockwise'))), p_title) FROM bins)
END;

-- Plot each positive value's loss from its previous running peak. New highs return to zero.
CREATE MACRO main.mp_drawdown_html(p_x, p_values, p_title) AS
CASE WHEN len(p_x) > 0 AND len(p_values) = len(p_x) AND list_count(p_x) = len(p_x) AND list_count(list_filter(p_values, lambda v: v IS NOT NULL AND isfinite(v::DOUBLE))) = len(p_values) AND list_min(p_values) > 0 THEN
(WITH observations AS (
    SELECT unnest(p_x) AS xv, unnest(p_values) AS v, generate_subscripts(p_x, 1) AS ord
), peaks AS (
    SELECT *, max(v) OVER (ORDER BY ord ROWS UNBOUNDED PRECEDING) AS high FROM observations
)
SELECT mp_plot_html([
    struct_pack("type" := 'scatter', "mode" := 'lines', "name" := 'Drawdown', "x" := list(xv ORDER BY ord), "y" := list(v::DOUBLE/high - 1 ORDER BY ord), "fill" := 'tozeroy')
], struct_pack("yaxis" := struct_pack("tickformat" := '.0%')), p_title) FROM peaks)
END;
)ducksql";

} // namespace duckdb
