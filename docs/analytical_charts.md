# Analytical charts from SQL

Load miniplot, then call these functions to return an HTML report as text. Charts accept SQL lists and preserve input order unless a function states otherwise. Invalid dimensions, missing required values and nonfinite numeric inputs return NULL in the analytical functions. The general renderer accepts lists of SQL structs or JSON text and validates the Plotly data and layout.

### mp_plot_html

Build an HTML report from Plotly trace objects and a layout. The title and labels may contain Unicode or HTML punctuation.

```sql
SELECT mp_plot_html([{'type':'bar','x':['α'],'y':[3]}], {'showlegend':false}, 'A < B');
```

### mp_waterfall_html

Show how signed changes add to a running total, in input order.

```sql
SELECT mp_waterfall_html(['Opening','Refund'], [20,-4], 'Balance');
```

### mp_funnel_html

Show counts at each stage and their share of the first stage. Pass stages in process order.

```sql
SELECT mp_funnel_html(['Visit','Buy'], [100,30], 'Conversion');
```

### mp_bullet_html

Compare a measured value with a target on a common scale from zero to the given maximum.

```sql
SELECT mp_bullet_html(67, 80, 100, 'Target');
```

### mp_pareto_html

Combine repeated labels, sort categories by weight, and plot their cumulative percentage on a second axis.

```sql
SELECT mp_pareto_html(['A','B','A'], [1,1,2], 'Defects');
```

### mp_ecdf_html

Plot the empirical cumulative distribution. Equal observations form one step and the curve starts at zero.

```sql
SELECT mp_ecdf_html([1,1,3,5], 'Distribution');
```

### mp_bland_altman_html

Compare two paired measurement methods. The chart shows their differences, mean bias and 95% limits of agreement.

```sql
SELECT mp_bland_altman_html([10,14], [8,12], 'Agreement');
```

### mp_qq_html

Compare nearest-rank quantiles of two samples. Unequal sizes are supported. The diagonal shows equal quantiles.

```sql
SELECT mp_qq_html([4,1], [40,10,30,20], 'Q-Q');
```

### mp_lorenz_html

Plot the share of total weight held by each cumulative share of observations, with an equality line.

```sql
SELECT mp_lorenz_html([0,1,3], 'Concentration');
```

### mp_lollipop_html

Draw a stem from zero to each category's value. Signed values and the original order are preserved.

```sql
SELECT mp_lollipop_html(['A','B'], [-2,4], 'Values');
```

### mp_bump_html

Rank series by score for each period. Repeated scores for the same series and period are summed, ties share a rank, and periods follow first appearance.

```sql
SELECT mp_bump_html(['W1','W1','W2','W2'], ['A','B','A','B'], [2,1,1,3], 'Rank');
```

### mp_pyramid_html

Compare two nonnegative populations by group with bars on opposite sides of zero. Hover labels show the original counts.

```sql
SELECT mp_pyramid_html(['0–9','10–19'], [5,7], [6,4], 'Population');
```

### mp_gantt_html

Draw task intervals from start and end timestamps. Bar lengths are in milliseconds on a date axis.

```sql
SELECT mp_gantt_html(['Design','Build'], [DATE '2026-01-01',DATE '2026-01-02'], [DATE '2026-01-03',DATE '2026-01-04'], 'Plan');
```

### mp_missingness_html

Show missing observations in order. Zero marks a present value and one marks SQL NULL. The values may have any SQL type.

```sql
SELECT mp_missingness_html(['Mon','Tue','Wed'], ['ok',NULL,'ok'], 'Availability');
```

### mp_residuals_html

Plot observed minus fitted values against the fitted values, with a zero reference line.

```sql
SELECT mp_residuals_html([2,4,7], [3,3,7], 'Model errors');
```

### mp_rolling_band_html

Plot a trailing minimum–maximum band and mean. The first windows contain all available earlier rows.

```sql
SELECT mp_rolling_band_html([1,2,3], [5,1,3], 2, 'Trend');
```

### mp_confusion_html

Count actual and predicted class pairs in a square heatmap. Labels from either input appear on both axes, including zero-count cells.

```sql
SELECT mp_confusion_html(['cat','cat','dog'], ['cat','dog','dog'], 'Classifier');
```

### mp_ternary_html

Compare three-part compositions on a ternary diagram. Each row is normalized to sum to one; inputs must be nonnegative with a positive total.

```sql
SELECT mp_ternary_html([1,0], [1,1], [2,1], 'Mixtures');
```

### mp_wind_rose_html

Sum directional weights in 1–72 equal sectors. North is zero and clockwise angles wrap at 360 degrees. Empty sectors stay visible.

```sql
SELECT mp_wind_rose_html([-5,5,95], [2,3,4], 4, 'Wind');
```

### mp_drawdown_html

Plot each positive value's loss from its previous running peak. New highs return to zero.

```sql
SELECT mp_drawdown_html([1,2,3,4], [10,12,9,15], 'Drawdown');
```
