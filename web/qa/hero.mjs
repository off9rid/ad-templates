import { chromium } from "/Users/amirali/WebDuo/qa/node_modules/playwright/index.mjs";
const b = await chromium.launch();
for (const [w, h, t] of [[1440, 900, "d"], [1280, 720, "s"]]) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  await p.goto(process.argv[2] || "http://127.0.0.1:8766/", { waitUntil: "networkidle" });
  const H = await p.evaluate(() => document.getElementById("hero").offsetHeight - innerHeight);
  for (const f of [0.3, 0.6]) { await p.evaluate((y) => scrollTo(0, y), Math.round(H * f)); await p.waitForTimeout(500); await p.screenshot({ path: `qa/out/hero-${t}-${f}.png` }); }
}
await b.close();
