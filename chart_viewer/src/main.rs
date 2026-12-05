use std::env;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

const MAX_HEADERS: u64 = 16 * 1024;
const MAX_SELECTION: usize = 256 * 1024;
const STYLESHEET: &str = include_str!("viewer.css");
const SCRIPT: &str = include_str!("viewer.js");
const PANEL: &str = include_str!("selection.html");
const SELECT_ROWS: &str = "SELECT coalesce(to_json(list({id: id::BIGINT::VARCHAR,
    label: label::VARCHAR, x: x::DOUBLE, y: y::DOUBLE} ORDER BY id::BIGINT)), '[]'::JSON)
    FROM miniplot_points";

struct Viewer {
    executable: PathBuf,
    database: PathBuf,
    index: String,
    host: String,
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args_os().skip(1);
    let database: PathBuf = args
        .next()
        .filter(|_| args.next().is_none())
        .ok_or("Usage: miniplot-viewer <database.duckdb>")?
        .into();
    let executable = env::var_os("DUCKDB")
        .unwrap_or_else(|| "duckdb".into())
        .into();
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let host = listener.local_addr()?.to_string();
    let mut viewer = Viewer {
        executable,
        database: database.canonicalize()?,
        index: String::new(),
        host,
    };
    viewer.index = viewer.make_index()?;
    println!("Open http://{}/", viewer.host);
    io::stdout().flush()?;
    for stream in listener.incoming() {
        let mut stream = stream?;
        stream.set_read_timeout(Some(Duration::from_secs(3)))?;
        stream.set_write_timeout(Some(Duration::from_secs(3)))?;
        if let Err(error) = viewer.respond(&mut stream) {
            eprintln!("Request failed: {error}");
        }
    }
    Ok(())
}

impl Viewer {
    fn query(&self, sql: &str) -> io::Result<String> {
        let mut child = Command::new(&self.executable)
            .env_remove("CODEX_CI")
            .args(["-batch", "-bail", "-readonly", "-noheader", "-list"])
            .arg(&self.database)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let written = child
            .stdin
            .take()
            .expect("piped stdin")
            .write_all(sql.as_bytes());
        let output = child.wait_with_output()?;
        if !output.status.success() {
            let message = String::from_utf8_lossy(&output.stderr);
            return Err(io::Error::other(message.trim().to_owned()));
        }
        written?;
        String::from_utf8(output.stdout).map_err(io::Error::other)
    }

    fn make_index(&self) -> io::Result<String> {
        let load = match env::var_os("MINIPLOT_EXTENSION") {
            Some(path) => {
                let path = Path::new(&path).canonicalize()?;
                let path = path
                    .to_str()
                    .ok_or_else(|| io::Error::other("Extension path must be UTF-8"))?;
                format!("LOAD '{}';", path.replace('\'', "''"))
            }
            None => "LOAD miniplot;".into(),
        };
        let plot = self.query(&format!(
            "{load}
             WITH points AS (
                 SELECT id::BIGINT AS id, label::VARCHAR AS label,
                        x::DOUBLE AS x, y::DOUBLE AS y
                 FROM miniplot_points
             )
             SELECT CASE
                 WHEN count(*) = 0 THEN error('miniplot_points is empty')
                 WHEN count(DISTINCT id) <> count(*) OR min(id) < 0
                     THEN error('Point IDs must be unique, non-null, non-negative BIGINT values')
                 WHEN count(*) FILTER (WHERE x IS NULL OR y IS NULL OR NOT isfinite(x) OR NOT isfinite(y)) > 0
                     THEN error('Every point needs finite X and Y coordinates')
                 ELSE plotly_new_html(
                     to_json([{{type: 'scatter', mode: 'markers',
                         x: list(x ORDER BY id), y: list(y ORDER BY id),
                         customdata: list(id::VARCHAR ORDER BY id),
                         text: list(label ORDER BY id),
                         hovertemplate: '%{{text}}<br>X: %{{x}}<br>Y: %{{y}}<extra></extra>',
                         marker: {{color: '#176b6a', size: 8}}}}]),
                     '{{\"title\":\"Miniplot explorer\",\"dragmode\":\"zoom\",\"height\":440,\"margin\":{{\"l\":52,\"r\":20,\"t\":50,\"b\":45}}}}',
                     '{{\"responsive\":true,\"displaylogo\":false}}'
                 )
             END FROM points;"
        ))?;
        if !plot.contains("</head>") || !plot.contains("</body>") {
            return Err(io::Error::other(
                "Unexpected HTML returned by plotly_new_html",
            ));
        }
        Ok(plot
            .replacen(
                "</head>",
                "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><link rel=\"stylesheet\" href=\"/viewer.css\"></head>",
                1,
            )
            .replacen("</body>", &format!("{PANEL}</body>"), 1))
    }

    fn selection(&self, body: &str) -> io::Result<String> {
        if let Some(ranges) = body.strip_prefix("range,") {
            let [x_min, x_max, y_min, y_max] = parse_ranges(ranges)?;
            return self.query(&format!(
                "PREPARE selected AS {SELECT_ROWS}
                 WHERE x::DOUBLE BETWEEN $1::DOUBLE AND $2::DOUBLE
                   AND y::DOUBLE BETWEEN $3::DOUBLE AND $4::DOUBLE;
                 EXECUTE selected({x_min:e}, {x_max:e}, {y_min:e}, {y_max:e});"
            ));
        }
        let ids = if body.is_empty() {
            Vec::new()
        } else {
            body.split(',')
                .map(|id| id.parse::<u64>().ok().filter(|id| *id <= i64::MAX as u64))
                .collect::<Option<Vec<_>>>()
                .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "Invalid point IDs"))?
        };
        let ids = ids.iter().map(u64::to_string).collect::<Vec<_>>().join(",");
        // Only parsed integers are serialized into this typed DuckDB list.
        self.query(&format!(
            "PREPARE selected AS {SELECT_ROWS}
             WHERE id::BIGINT IN (SELECT unnest($1::BIGINT[]));
             EXECUTE selected([{ids}]::BIGINT[]);"
        ))
    }

    fn respond(&self, stream: &mut TcpStream) -> io::Result<()> {
        let mut reader = BufReader::new(&mut *stream);
        let mut head = reader.by_ref().take(MAX_HEADERS);
        let mut line = String::new();
        if head.read_line(&mut line)? == 0 {
            return Ok(());
        }
        let request = line
            .split_whitespace()
            .map(str::to_owned)
            .collect::<Vec<_>>();
        let mut length = None;
        let mut has_host = false;
        let mut accepted_origin = true;
        loop {
            line.clear();
            if head.read_line(&mut line)? == 0 {
                return response(
                    stream,
                    "400 Bad Request",
                    "text/plain",
                    "Incomplete request",
                );
            }
            if line == "\r\n" {
                break;
            }
            let Some((name, value)) = line.trim_end().split_once(':') else {
                return response(stream, "400 Bad Request", "text/plain", "Invalid header");
            };
            match name.to_ascii_lowercase().as_str() {
                "content-length" if length.is_none() => length = value.trim().parse::<usize>().ok(),
                "content-length" | "transfer-encoding" => {
                    return response(stream, "400 Bad Request", "text/plain", "Invalid framing");
                }
                "host" => has_host = value.trim() == self.host,
                "origin" => accepted_origin &= value.trim() == format!("http://{}", self.host),
                _ => {}
            }
        }
        if !has_host || !accepted_origin {
            return response(stream, "403 Forbidden", "text/plain", "Origin not allowed");
        }
        match request.as_slice() {
            [method, path, _] if method == "POST" && path == "/selection" => {
                let Some(length) = length else {
                    return response(
                        stream,
                        "411 Length Required",
                        "text/plain",
                        "Missing length",
                    );
                };
                if length > MAX_SELECTION {
                    return response(
                        stream,
                        "413 Content Too Large",
                        "text/plain",
                        "Selection is too large",
                    );
                }
                let mut bytes = vec![0; length];
                reader.read_exact(&mut bytes)?;
                let Ok(body) = std::str::from_utf8(&bytes) else {
                    return response(stream, "400 Bad Request", "text/plain", "Invalid selection");
                };
                match self.selection(body) {
                    Ok(json) => response(stream, "200 OK", "application/json", &json),
                    Err(error) if error.kind() == io::ErrorKind::InvalidInput => {
                        response(stream, "400 Bad Request", "text/plain", "Invalid selection")
                    }
                    Err(error) => {
                        eprintln!("Selection query failed: {error}");
                        response(
                            stream,
                            "500 Internal Server Error",
                            "text/plain",
                            "Selection query failed",
                        )
                    }
                }
            }
            [method, path, _] if method == "GET" => match path.as_str() {
                "/" => response(stream, "200 OK", "text/html", &self.index),
                "/viewer.css" => response(stream, "200 OK", "text/css", STYLESHEET),
                "/viewer.js" => response(stream, "200 OK", "text/javascript", SCRIPT),
                _ => response(stream, "404 Not Found", "text/plain", "Not found"),
            },
            _ => response(
                stream,
                "405 Method Not Allowed",
                "text/plain",
                "Method not allowed",
            ),
        }
    }
}

fn parse_ranges(input: &str) -> io::Result<[f64; 4]> {
    let invalid = || io::Error::new(io::ErrorKind::InvalidInput, "Invalid X/Y ranges");
    let bounds: [f64; 4] = input
        .split(',')
        .map(|part| part.parse::<f64>().ok().filter(|bound| bound.is_finite()))
        .collect::<Option<Vec<_>>>()
        .and_then(|bounds| bounds.try_into().ok())
        .ok_or_else(invalid)?;
    if bounds[0] > bounds[1] || bounds[2] > bounds[3] {
        return Err(invalid());
    }
    Ok(bounds)
}

fn response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &str,
) -> io::Result<()> {
    write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n\r\n{body}",
        body.len()
    )
}
