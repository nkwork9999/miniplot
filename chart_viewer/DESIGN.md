# Linked chemistry charts

## Data and launch

The Rust viewer reads a committed DuckDB table or view named `miniplot_points`.
Each observation has a unique nonnegative BIGINT `id` and a `label`. An optional
`series` column identifies a sample run, batch, or method. Other scalar numeric
columns are measurements. Put units in column names. Read IDs as strings in
the browser so two adjacent BIGINTs above JavaScript's safe range stay distinct.
A chemical compound can have many observations. Assign one ID per measurement.

The workbench is available at `/workbench`. A database with the classic
`x` and `y` columns still opens the original scatter viewer by default.
Use `--workbench` to open the new view directly. A database with named
measurements opens the workbench automatically.

## Chart choices

| View | Example | Rows used |
| --- | --- | --- |
| Scatter and ordinary least squares | Concentration against absorbance at each wavelength | Finite X/Y pairs. Each axis pair has its own fit. |
| Line | Detector response against retention time, or absorbance against wavelength | One trace per series, ordered by X and then ID. Missing or excluded Y values break the line. |
| Histogram | Distribution of molecular weights | Finite values of one measurement. |
| Box plot | Assay response by batch | Finite responses in each series, with individual observations. |
| Bar | Compare mean response by method | Arithmetic mean of finite observations per series. |
| Density heatmap | Dense regions in two descriptor dimensions | Finite pairs counted in a fixed grid over the two displayed domains. |

A single action adds one X against several Y columns. A second action adds all
distinct pairs from checked measurements. Duplicate panels are skipped. Each page shows 6, 12 or 24 panels. The larger page sizes use a compact grid. Changing pages removes the old Plotly instances. This
bounds the number of charts in the DOM while allowing many pairs in the list.

## Filters and selection

Range controls have independent lower and upper handles. Active ranges combine
with AND. An untouched range allows missing values. An active range requires a
finite value inside both inclusive bounds. Scatter panels retain the full
point cloud, with faint excluded points, dotted boundaries and gray margins.
Distribution and summary panels use the matching rows. The table lists matching
observations or, during selection, the selected observations within that set.

Clicking or brushing finite scatter points links them by ID. Clicking a
histogram bin, group mean or heatmap cell selects its member observations.
Selecting a line marker, box point or table row uses the same IDs. Clearing
selection restores all matching rows. Selection changes the highlight only.
The range controls define the data used for summaries and fits.

## DuckDB and browser responsibilities

The Rust server discovers numeric columns on startup. The browser sends column
indexes, finite numeric filter bounds and the visible regression pairs. The
server validates indexes against that schema and quotes database identifiers.
One read-only DuckDB statement returns observations for the visible columns,
match flags, and all requested fits from the same statement snapshot. Database
rows stay local. Plotly loads through the same library tag as Miniplot HTML.

For each pair DuckDB uses finite, matching X/Y observations and calculates
count, X extent, slope, intercept and R². Two distinct X values are required.
A constant Y gives a horizontal line and an undefined R². Missing fits show
their usable count. Render the line only across the observed X range.
Sliders debounce requests and a newer request supersedes older responses.

The browser builds Miniplot's Plotly chart types from the returned columns.
Table pages and chart pages bound DOM size. The complete observation set for
the visible measurements is transferred on each query so individual rows stay
selectable. Memory and transfer therefore grow with row count. This design
targets interactive lab datasets and does not sample points or fit sampled data.

## Verification

Use known slopes, missing values, a constant column, a large integer ID and
multiple series. Check independent fits, filter reset, summary membership,
linked selection across chart pages, and the original two-column viewer.
