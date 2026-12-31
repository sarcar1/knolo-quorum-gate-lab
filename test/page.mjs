// Opens lab.html in Chrome. Needs puppeteer-core, which the pack itself does not:
// npm install --no-save puppeteer-core@26.3.0 && node --test test/page.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TYPES = { ".html": "text/html", ".mjs": "text/javascript", ".md": "text/markdown" };

const server = createServer(async (request, response) => {
  const file = path.join(ROOT, new URL(request.url, "http://localhost").pathname);
  try {
    if (!file.startsWith(ROOT + path.sep)) throw new Error("Outside the pack.");
    const bytes = await readFile(file);
    response.setHeader("content-type", TYPES[path.extname(file)] ?? "application/octet-stream");
    response.end(bytes);
  } catch {
    response.writeHead(404).end();
  }
});

let browser;
test.before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { CHROME } = process.env;
  browser = await puppeteer.launch(CHROME ? { executablePath: CHROME } : { channel: "chrome" });
});
test.after(async () => {
  await browser?.close();
  server.close();
});

async function open(width) {
  const page = await browser.newPage();
  const problems = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  await page.setViewport({ width, height: 900 });
  await page.goto(`http://127.0.0.1:${server.address().port}/lab.html`);
  await page.waitForSelector(".zone");
  const text = (selector) => page.$eval(selector, (element) => element.textContent);
  const bars = (kind) => page.$$eval(`.states button.${kind}`, (found) => found.length);
  return { page, problems, text, bars };
}

test("starts with the snapshot in the pack and counts the traps", async () => {
  const { page, problems, text, bars } = await open(1280);
  assert.equal(await text("#naive"), "Fail over");
  assert.equal(await text("#gate"), "Don’t fail over");
  assert.match(await text("#gate-why"), /^Only 2 votes from 1 rack group\. It needs 3 votes/);
  assert.deepEqual([await bars("agree"), await bars("trap")], [10, 6]);
  await page.click("[value=edition-b]");
  assert.equal(await text("#gate"), "Fail over");
  assert.match(await text("#gate-why"), /^4 votes from 3 rack groups\./);
  assert.deepEqual([await bars("agree"), await bars("trap")], [16, 0]);
  assert.deepEqual(problems, []);
  await page.close();
});

test("a missing or conflicting record stops the decision", async () => {
  const { page, problems, text } = await open(390);
  for (const [value, reason] of [
    ["voting-weights", /which zones have a vote/],
    ["fault-domain-policy", /could fail together/],
    ["status-report", /which zones are healthy/],
    ["older", /Two status reports disagree/],
    ["cut-off", /a record came back that it can’t read/],
    ["table", /names these zones, but it holds no record/],
  ]) {
    await page.click(`#records [value=${value}]`);
    assert.equal(await text("#gate"), "Can’t decide");
    assert.match(await text("#gate-why"), reason);
    assert.match(await text("#echo"), reason);
    await page.click(`#records [value=${value}]`);
    assert.equal(await text("#gate"), "Don’t fail over");
  }
  assert.deepEqual(problems, []);
  await page.close();
});

test("fits a phone, also with a wide font", async () => {
  const { page } = await open(390);
  for (const font of ["", "Verdana, 'DejaVu Sans'"]) {
    await page.evaluate((value) => { document.body.style.fontFamily = value; }, font);
    for (const width of [1280, 700, 390, 320]) {
      await page.setViewport({ width, height: 900 });
      const spill = await page.evaluate(() => {
        const cut = Array.from(document.querySelectorAll(".zone, .rack, .states p"));
        return Math.max(
          document.documentElement.scrollWidth - innerWidth,
          ...cut.map((element) => element.scrollWidth - element.clientWidth),
        );
      });
      assert.ok(spill <= 0, `${spill}px too wide at ${width}px, font "${font}"`);
    }
  }
  await page.close();
});

test("zones and bars work from the keyboard and keep the focus", async () => {
  const { page, text } = await open(1280);
  await page.focus("[data-zone='AZ-4']");
  await page.keyboard.press("Enter");
  assert.equal(await text("#gate"), "Fail over");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.zone), "AZ-4");
  await page.keyboard.press("Space");
  assert.equal(await text("#gate"), "Don’t fail over");
  await page.focus("[data-mask='31']");
  await page.keyboard.press("Enter");
  assert.equal(await text("#naive-why"), "5 of 5 are healthy.");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.mask), "31");
  await page.close();
});
