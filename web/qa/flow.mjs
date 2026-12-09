// Free flow: pick a built-in template, add a product photo, type lines, check the script + stills grid render.
import { chromium } from "/Users/amirali/WebDuo/qa/node_modules/playwright/index.mjs";
const url = process.argv[2] || "http://127.0.0.1:8766";
const b = await chromium.launch();
for (const [w, h, t] of [[1440, 900, "d"], [375, 812, "m"]]) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  await p.goto(url + "/studio?template=tweet-header-ugc", { waitUntil: "networkidle" });
  await p.waitForTimeout(600);
  await p.setInputFiles("#photo-file", "/Users/amirali/MagicHour/ad-templates/web/media/beat-4.jpg");
  await p.waitForTimeout(500);
  const brief = JSON.parse(await (await import("node:fs")).promises.readFile("/Users/amirali/MagicHour/ad-templates/examples/emj-deodorant/brief.json", "utf8"));
  await p.click("#slots-box summary");
  for (const [k, v] of Object.entries(brief.slots)) { const el = await p.$(`[data-k="${k}"]`); if (el) await el.fill(v); }
  await p.fill('[data-b="look"]', brief.look);
  await p.waitForTimeout(400);
  await p.screenshot({ path: `qa/out/flow-${t}-product.png`, fullPage: false });
  await p.evaluate(() => document.querySelector("#s-script").scrollIntoView());
  await p.waitForTimeout(300);
  await p.screenshot({ path: `qa/out/flow-${t}-script.png` });
  await p.click("#make-stills"); await p.waitForTimeout(200);
  console.log(t, "confirm label:", await p.textContent("#make-stills"), "| still-cost:", await p.textContent("#still-cost"));
  await p.evaluate(() => document.querySelector("#s-ad").scrollIntoView());
  await p.screenshot({ path: `qa/out/flow-${t}-ad.png` });
  // edit a beat
  await p.click('.beat[data-i="1"] [data-act="edit"]'); await p.waitForTimeout(200);
  await p.screenshot({ path: `qa/out/flow-${t}-edit.png` });
  console.log(t, "rail:", await p.$$eval("#rail a", (as) => as.map((a) => a.className).join(",")), "errors:", JSON.stringify(errs), "overflow:", await p.evaluate(() => document.documentElement.scrollWidth - innerWidth));
  await p.close();
}
await b.close();
