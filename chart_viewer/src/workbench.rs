use super::Viewer;
use std::{collections::BTreeSet, io};

const MAX_PANELS_PER_PAGE: usize = 24;

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

#[derive(Default)]
pub struct Schema {
    names: Vec<String>,
    has_series: bool,
    pub metadata: String,
}

fn identifier(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

fn sql_text(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

impl Schema {
    pub fn discover(viewer: &Viewer) -> io::Result<Self> {
        // Encode names so quotes, line breaks and CLI separators survive transport.
        let columns = viewer.query(
            "SELECT hex(column_name) || ':' || column_type
            FROM (DESCRIBE SELECT * FROM miniplot_points);",
        )?;
        let mut schema = Self::default();
        let mut has_label = false;
        for line in columns.lines() {
            let (hex, kind) = line
                .split_once(':')
                .ok_or_else(|| invalid("Invalid schema"))?;
            let bytes = (0..hex.len())
                .step_by(2)
                .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).map_err(io::Error::other))
                .collect::<io::Result<Vec<_>>>()?;
            let name = String::from_utf8(bytes).map_err(io::Error::other)?;
            match name.to_ascii_lowercase().as_str() {
                "id" => continue,
                "label" => has_label = true,
                "series" => schema.has_series = true,
                _ if matches!(
                    kind.split('(').next(),
                    Some(
                        "TINYINT"
                            | "SMALLINT"
                            | "INTEGER"
                            | "BIGINT"
                            | "HUGEINT"
                            | "UTINYINT"
                            | "USMALLINT"
                            | "UINTEGER"
                            | "UBIGINT"
                            | "UHUGEINT"
                            | "FLOAT"
                            | "DOUBLE"
                            | "DECIMAL"
                            | "BIGNUM"
                    )
                ) && !kind.ends_with(']') =>
                {
                    schema.names.push(name)
                }
                _ => (),
            }
        }
        if !has_label {
            return Err(invalid("miniplot_points needs a label column"));
        }
        if schema.names.is_empty() {
            return Err(invalid(
                "miniplot_points needs a numeric measurement column",
            ));
        }
        let descriptors = schema
            .names
            .iter()
            .map(|name| {
                let q = identifier(name);
                format!(
                    "{{name: {}, lo: min({q}::DOUBLE) FILTER (WHERE isfinite({q}::DOUBLE)),
                     hi: max({q}::DOUBLE) FILTER (WHERE isfinite({q}::DOUBLE))}}",
                    sql_text(name)
                )
            })
            .collect::<Vec<_>>()
            .join(",");
        schema.metadata = viewer.query(&format!(
            "SELECT CASE WHEN count(DISTINCT id::BIGINT) <> count(*) OR min(id::BIGINT) < 0
                THEN error('Point IDs must be unique, non-null, non-negative BIGINT values')
             ELSE to_json({{fields: [{descriptors}], total: count(*), hasSeries: {}}}) END
             FROM miniplot_points;",
            schema.has_series
        ))?;
        Ok(schema)
    }

    fn index(&self, token: &str) -> io::Result<usize> {
        token
            .parse::<usize>()
            .ok()
            .filter(|&i| i < self.names.len())
            .ok_or_else(|| invalid("Unknown measurement"))
    }

    // Three lines: visible column indexes, filters (index,low,high), fits (x,y).
    pub fn query_sql(&self, body: &str) -> io::Result<String> {
        let lines: Vec<_> = body.split('\n').collect();
        let [columns, ranges, pairs] = lines.as_slice() else {
            return Err(invalid("Expected three lines"));
        };
        let visible = columns
            .split(',')
            .map(|s| self.index(s))
            .collect::<io::Result<Vec<_>>>()?;
        let mut required: BTreeSet<_> = visible.iter().copied().collect();
        if required.len() != visible.len() || visible.len() > 2 * MAX_PANELS_PER_PAGE {
            return Err(invalid("Invalid visible fields"));
        }
        let mut filters = Vec::new();
        for range in ranges.split_whitespace() {
            let mut parts = range.split(',');
            let i = self.index(parts.next().unwrap_or(""))?;
            let mut bound = || {
                parts
                    .next()
                    .and_then(|s| s.parse::<f64>().ok())
                    .filter(|v| v.is_finite())
                    .ok_or_else(|| invalid("Invalid bound"))
            };
            let (lo, hi) = (bound()?, bound()?);
            if lo > hi || parts.next().is_some() {
                return Err(invalid("Invalid interval"));
            }
            required.insert(i);
            filters.push(format!("v{i} BETWEEN {lo:e} AND {hi:e}"));
        }
        let mut fits = Vec::new();
        for pair in pairs.split_whitespace() {
            let (x, y) = pair
                .split_once(',')
                .ok_or_else(|| invalid("Invalid pair"))?;
            let (x, y) = (self.index(x)?, self.index(y)?);
            if !visible.contains(&x) || !visible.contains(&y) || fits.len() == MAX_PANELS_PER_PAGE {
                return Err(invalid("Invalid visible fit"));
            }
            fits.push(format!(
                "(SELECT {{x: {x}, y: {y}, n: n, lo: lo, hi: hi,
                    slope: CASE WHEN lo < hi AND isfinite(slope) THEN slope END,
                    intercept: CASE WHEN lo < hi AND isfinite(intercept) THEN intercept END,
                    r2: CASE WHEN lo < hi AND ymin < ymax AND isfinite(r2) THEN r2 END}}
                 FROM (SELECT count(*) AS n, min(v{x}) AS lo, max(v{x}) AS hi,
                    min(v{y}) AS ymin, max(v{y}) AS ymax, regr_slope(v{y}, v{x}) AS slope,
                    regr_intercept(v{y}, v{x}) AS intercept, regr_r2(v{y}, v{x}) AS r2
                    FROM points WHERE matched AND v{x} IS NOT NULL AND v{y} IS NOT NULL))"
            ));
        }
        let series = if self.has_series {
            "series::VARCHAR"
        } else {
            "NULL::VARCHAR"
        };
        let properties = required
            .iter()
            .map(|i| {
                let q = identifier(&self.names[*i]);
                format!("CASE WHEN isfinite({q}::DOUBLE) THEN {q}::DOUBLE END AS v{i}")
            })
            .collect::<Vec<_>>()
            .join(",");
        let predicate = if filters.is_empty() {
            "true".into()
        } else {
            filters.join(" AND ")
        };
        let values = visible
            .iter()
            .map(|i| format!("v{i}"))
            .collect::<Vec<_>>()
            .join(",");
        let fits = fits.join(",");
        Ok(format!("WITH measurements AS (
                SELECT id::BIGINT AS row_id, label::VARCHAR AS row_label, {series} AS row_series,
                    {properties} FROM miniplot_points
            ), points AS MATERIALIZED (
                SELECT *, coalesce(({predicate}), false) AS matched FROM measurements
            ) SELECT to_json({{rows: coalesce((SELECT list({{id: row_id::VARCHAR, label: row_label,
                series: row_series, vals: [{values}], matched: matched}} ORDER BY row_id) FROM points), []),
                fits: [{fits}]}});"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn requests_only_accept_known_fields_and_finite_ordered_bounds() {
        let schema = Schema {
            names: vec!["X".into(), "Y".into()],
            ..Schema::default()
        };
        assert!(schema.query_sql("1,0\n0,-0.2,1e2\n0,1").is_ok());
        for bad in [
            "0,1\n0,NaN,5\n",
            "0\n\n0,1",
            "2\n\n",
            "0\n0,5,1\n",
            "0);\n\n",
            "0,0\n\n",
            "0\n\n0,1\n",
        ] {
            assert!(schema.query_sql(bad).is_err(), "{bad}");
        }
        assert_eq!(identifier("analyte \"A\""), "\"analyte \"\"A\"\"\"");
    }
}
