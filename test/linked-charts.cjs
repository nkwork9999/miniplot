/* Run after building chart_viewer, with DUCKDB and VIEWER pointing to the executables. */
const assert = require("node:assert/strict");
const {spawn, execFileSync} = require("node:child_process");
const {once} = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {chromium} = require("playwright");

async function run() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miniplot-charts-"));
    const children = [];
    let browser;
    const errors = [];
    const cli = process.env.DUCKDB || "duckdb";
    function database(name, sql) {
        const file = path.join(dir, name + ".duckdb");
        execFileSync(cli, ["-batch", "-bail", file], {input: sql, stdio: ["pipe", "pipe", "pipe"]});
        return file;
    }
    async function serve(file) {
        const child = spawn(process.env.VIEWER, [file], {stdio: ["ignore", "pipe", "pipe"]});
        children.push(child);
        child.stderr.on("data", b => process.stderr.write(b));
        const opened = await Promise.race([
            once(child.stdout, "data").then(([b]) => b.toString().match(/http:\/\/[^/]+/)[0]),
            once(child, "exit").then(([code]) => {
                throw new Error("Viewer exited: " + code);
            }),
        ]);
        return opened;
    }
    try {
        const file = database("known", `CREATE TABLE miniplot_points AS SELECT
            9007199254740992::BIGINT+i AS id, format('Observation {}',i) AS label,
            'Run ' || (i % 2) AS series, i AS "Dose", 2*i AS "A", 13-3*i AS "B",
            7 AS "Constant", CASE WHEN i=1 THEN 'NaN'::DOUBLE
                WHEN i=2 THEN 'Infinity'::DOUBLE WHEN i=3 THEN null ELSE i::DOUBLE END AS "Partial",
            i*i AS "Square", i+1 AS "Other" FROM range(10) s(i);`);
        const origin = await serve(file);
        const query = async body => {
            const res = await fetch(origin + "/query", {method: "POST", body});
            assert.equal(res.status, 200);
            return res.json();
        };
        const base = await query("0,1,2,3,4\n\n0,1 0,2 3,1 0,3 0,4");
        assert.equal(base.rows.length, 10);
        assert.equal(new Set(base.rows.map(r => r.id)).size, 10);
        assert.deepEqual(base.fits.map(f => f.slope), [2, -3, null, 0, 1]);
        assert.equal(base.fits[1].intercept, 13);
        assert.equal(base.fits[3].r2, null);
        assert.equal(base.fits[4].n, 7);
        const nonlinear = await query("0,5\n0,0,3\n0,5");
        assert.equal(nonlinear.fits[0].slope, 3);
        assert.equal((await query("0,5\n\n0,5")).fits[0].slope, 9);
        const limited = await query("0,1,4\n4,0,5\n0,1");
        assert.equal(limited.rows.filter(r => r.matched).length, 3);
        assert.equal(limited.fits[0].n, 3);
        assert.equal((await query("0,1\n0,22,30\n0,1")).fits[0].n, 0);
        assert.equal((await fetch(origin + "/query", {method: "POST", body: "66\n\n"})).status, 400);

        browser =
            await chromium.launch({headless: true, executablePath: process.env.CHROME || undefined});
        const page = await browser.newPage({viewport: {width: 1450, height: 980}});
        page.on("pageerror", e => errors.push(e.message));
        // The same pinned Plotly package as the Miniplot CDN. Keep tests offline.
        await page.route(
            "https://cdn.plot.ly/**",
            route => route.fulfill(
                {path: require.resolve("plotly.js-dist-min"), contentType: "text/javascript"}));
        await page.goto(origin);
        const wait = async fn => page.waitForFunction(fn, undefined, {timeout: 12000});
        const cards = page.locator(".card");
        await wait(() => document.querySelector(".stat")?.textContent.includes("n = 10"));
        assert.equal(await cards.count(), 4);
        const scatter = cards.first().locator(".chart-canvas");
        async function clickDot(plot, index) {
            const point = plot.locator(".scatterlayer .trace").first().locator("path.point").nth(index);
            const box = await point.boundingBox();
            assert(box);
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        }
        await clickDot(scatter, 4);
        await wait(() => document.querySelector("#row-count").textContent === "1 selected");
        assert.equal(await page.locator("#rows button").first().textContent(), "Observation 4");
        assert.match(await cards.first().locator(".stat").textContent(), /n = 10/);
        assert.equal(
            await cards.nth(1).locator(".chart-canvas").evaluate(el => el.data[0].marker.color[4]),
            "#aa5016");
        await page.click("#clear");
        await page.locator("#range-0-Minimum").fill("500");
        await wait(() => document.querySelector(".stat")?.textContent.includes("n = 5"));
        assert.equal(await page.locator("#rows tr").count(), 5);
        assert(await scatter.evaluate(el => el.layout.shapes.some(s => s.line.dash === "dot")));
        await page.click("#reset");
        await wait(() => document.querySelector(".stat")?.textContent.includes("n = 10"));
        await page.click("#select-all");
        await page.click("#pairs");
        assert.equal(await page.locator("#panel-count").textContent(), "23");
        await page.click("#next");
        await page.click("#next");
        await wait(() => document.querySelectorAll(".card .chart-canvas .main-svg").length > 0);
        assert.equal(await cards.count(), 6);
        // Return to page one to check the histogram and all requested chart types.
        await page.click("#prev");
        await page.click("#prev");
        await wait(() => document.querySelectorAll(".card .stat")[2]?.textContent.length);
        const hist =
            cards.filter({has: page.locator(".tag", {hasText: "Histogram"})}).locator(".chart-canvas");
        const bin = hist.locator(".barlayer .point path").first();
        await bin.click({force: true});
        await wait(() => document.querySelector("#row-count").textContent.includes("selected"));
        await page.click("#clear");
        const boxPoint = cards.filter({has:page.locator(".tag",{hasText:"Box plot"})})
            .locator(".boxlayer path.point").first();
        await boxPoint.click({force:true});
        await wait(()=>document.querySelector("#row-count").textContent==="1 selected");
        await page.click("#clear");
        await page.locator("#fields input").evaluateAll(boxes => {
            for (const box of boxes) box.checked = box.value === "1";
            boxes[0].dispatchEvent(new Event("change", {bubbles: true}));
        });
        async function add(kind) {
            await page.selectOption("#kind", kind);
            await page.click("#add");
            await page.waitForFunction(
                k => Array.from(document.querySelectorAll(".chart-canvas"))
                         .some(p => p.data?.some(t => t.type === k)),
                kind === "line"    ? "scatter" :
                    kind === "bar" ? "bar" :
                                     "heatmap");
            await wait(
                () => Array.from(document.querySelectorAll(".card .stat"))
                          .every(p => p.textContent.length));
        }
        await add("line");
        const line =
            cards.filter({has: page.locator(".tag", {hasText: "Line plot"})}).locator(".chart-canvas");
        assert.equal(await line.evaluate(el => el.data.length), 2);
        await line.scrollIntoViewIfNeeded(); await clickDot(line, 2);
        await wait(()=>document.querySelector("#row-count").textContent==="1 selected");
        assert.equal(await page.locator("#rows button").first().textContent(),"Observation 4");
        await page.click("#clear");
        await add("bar");
        const bar =
            cards.filter({has: page.locator(".tag", {hasText: "Group means"})}).locator(".chart-canvas");
        await bar.locator(".barlayer .point path").first().click({force: true});
        await wait(() => document.querySelector("#row-count").textContent === "5 selected");
        await page.click("#clear");
        await add("heatmap");
        const heat = cards.filter({has: page.locator(".tag", {hasText: "Density heatmap"})})
                         .locator(".chart-canvas");
        assert.equal(await heat.evaluate(el => el.data[0].z.flat().reduce((a, b) => a + b, 0)), 10);
        // Actual mouse coordinates for a populated heatmap cell.
        const pos = await heat.evaluate(el => {
            const t = el.data[0], y = t.z.findIndex(row => row.some(Boolean)),
                  x = t.z[y].findIndex(Boolean);
            const l = el._fullLayout, r = el.getBoundingClientRect();
            return [
                r.x + l.xaxis._offset + l.xaxis.l2p(t.x[x]), r.y + l.yaxis._offset + l.yaxis.l2p(t.y[y])
            ];
        });
        await page.mouse.click(...pos);
        await wait(() => document.querySelector("#row-count").textContent === "1 selected");
        await page.click("#clear");
        await page.setViewportSize({width: 390, height: 844});
        await wait(() => document.documentElement.scrollWidth <= window.innerWidth);
        const legacy = await serve(database(
            "classic",
            "CREATE TABLE miniplot_points AS SELECT 1 AS id, 'Old' AS label, 1 AS x, 2 AS y;"));
        await page.goto(legacy);
        await wait(() => document.querySelector("#selection-status")?.textContent.includes("1 matching"));
        await page.getByRole("link", {name: "Open linked charts"}).click();
        await wait(() => document.querySelector(".stat")?.textContent.includes("Fit unavailable"));
        const wideCols = Array.from({length: 48}, (_, i) => `i * ${i + 1} AS m${i}`).join(",");
        const wide = await serve(database("wide", `CREATE VIEW miniplot_points AS SELECT i AS id,
            'Sample ' || i AS label, ${wideCols} FROM range(20) s(i);`));
        await page.setViewportSize({width: 1450, height: 980});
        await page.goto(wide);
        await wait(() => document.querySelector(".stat")?.textContent.includes("n = 20"));
        await page.click("#select-all");
        await page.click("#pairs");
        await page.selectOption("#page-size", "24");
        await wait(
            () => document.querySelectorAll(".card .stat").length === 24 &&
                [...document.querySelectorAll(".card .stat")].every(s => s.textContent.length));
        assert.equal(await page.locator("#panel-count").textContent(), "1129");
        const tableRow = page.locator("#rows button").first();
        await tableRow.click();
        await page.click("#next");
        await wait(
            () => document.querySelector("#page").textContent === "2 / 48" &&
                document.querySelector("#row-count").textContent === "1 selected" && [
                    ...document.querySelectorAll(".card .stat")
                ].filter(s => s.textContent.includes("n = 20")).length === 24);
        assert.equal(
            await page.locator(".card .chart-canvas").last().evaluate(el => el.data[0].marker.color[0]),
            "#aa5016");

        const fixture = name =>
            fs.readFileSync(path.join(__dirname, "../chart_viewer/examples", name + ".sql"), "utf8");
        const chrom = await serve(database("chromatogram", fixture("chromatogram")));
        await page.goto(chrom + "/#lines");
        await wait(() => document.querySelector(".stat")?.textContent.includes("753 observations"));
        const trace = page.locator(".card")
                          .filter({has: page.locator(".tag", {hasText: "Line plot"})})
                          .first()
                          .locator(".chart-canvas");
        await trace.locator(".scatterlayer .trace").first().waitFor();
        assert.equal(await trace.evaluate(el => el.data.length), 3);
        await page.locator("#range-0-Minimum").fill("500");
        await wait(() => document.querySelector("#status").textContent.startsWith("378 of"));
        await wait(
            () => Array.from(document.querySelectorAll(".chart-canvas"))
                      .some(el => el.data?.[0]?.mode === "lines+markers" && el.data[0].y[0] === null));
        if (process.env.WORKBENCH_SCREENSHOT) {
            const calibration = await serve(database("calibration", fixture("calibration")));
            await page.goto(calibration);
            await wait(() => document.querySelector(".stat")?.textContent.includes("n = 36"));
            await page.locator("#range-0-Minimum").fill("200");
            await wait(() => document.querySelector(".stat")?.textContent.includes("n = 27"));
            await page.locator("#builder").evaluate(el => el.open = false);
            await page.locator("#range-0-Minimum").blur();
            await page.locator(".workspace").screenshot({path: process.env.WORKBENCH_SCREENSHOT});
        }
        await page.goto(origin + "/#pairs");
        await wait(()=>document.querySelectorAll(".card .stat").length===21 &&
            [...document.querySelectorAll(".card .stat")].every(s=>s.textContent.length));
        assert.deepEqual(errors, []);
        console.log(
            "Verified SQL fits, missing values, BIGINT IDs, linked selections, six chart types, 1,128 scatter pairs, 24 charts per page, mobile layout, three chromatograms and the classic viewer.");
    } finally {
        if (browser) await browser.close();
        for (const child of children) child.kill();
        fs.rmSync(dir, {recursive: true, force: true});
    }
}
run().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
