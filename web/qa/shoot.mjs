// Screenshots at 375 / 768 / 1440 at a few scroll points, plus console errors and sideways overflow.
import { chromium } from "/Users/amirali/WebDuo/qa/node_modules/playwright/index.mjs";
import { mkdirSync } from "node:fs";
const url = process.argv[2] || "http://127.0.0.1:8766/";
const tag0 = process.argv[3] || "home";
const fracs = (process.argv[4] || "0,0.1,0.2,0.3,0.45,0.6,0.75,0.9").split(",").map(Number);
const only = process.argv[5] || "mtd";
const out = new URL("./out/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
for (const [w, h, t] of [[375, 812, "m"], [768, 1024, "t"], [1440, 900, "d"]].filter((s) => only.includes(s[2]))) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const errs = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  page.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  const H = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  for (const f of fracs) {
    await page.evaluate((y) => scrollTo(0, y), Math.round(H * f));
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}${tag0}-${t}-${String(Math.round(f * 100)).padStart(3, "0")}.png` });
  }
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  console.log(t, "height", H, "overflow", over, "errors", JSON.stringify(errs));
  await page.close();
}
await browser.close();
