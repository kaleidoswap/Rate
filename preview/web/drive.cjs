#!/usr/bin/env node
// Drives the web preview in headless Chromium at phone size and saves
// screenshots. The dev server must be running (pnpm web:preview).
//
//   node preview/web/drive.cjs '[{"click":"text=Receive"},{"wait":4000},{"shot":"receive"}]'
//
// Steps: {goto:url} {click:selector} {fill:[selector,value]} {type:text}
//        {press:key} {wait:ms} {shot:name} {text:true} {eval:js} {reset:true}
// Env:   OUT (screenshot dir, default output/web-preview), PROFILE (browser
//        profile dir: the wallet created in the preview lives there),
//        VW / VH (viewport, default 390x844), DSF (pixel ratio, default 2),
//        URL (default http://localhost:8081/), DIALOG=dismiss to cancel the
//        app's confirmations (they are accepted by default), DIALOG_VALUE for
//        the option number of a multi-choice one.
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const out = path.resolve(process.env.OUT || path.join(root, 'output/web-preview'));
const profile = path.resolve(process.env.PROFILE || path.join(out, '.profile'));
const url = process.env.URL || 'http://localhost:8081/';

(async () => {
  const steps = JSON.parse(process.argv[2] || '[{"shot":"screen"}]');
  fs.mkdirSync(out, { recursive: true });
  const context = await chromium.launchPersistentContext(profile, {
    // A native app has no CORS: let the wallet reach its APIs like it does on a phone.
    args: ['--disable-web-security'],
    viewport: { width: Number(process.env.VW || 390), height: Number(process.env.VH || 844) },
    deviceScaleFactor: Number(process.env.DSF || 2),
    isMobile: true,
    hasTouch: true,
  });
  const page = context.pages()[0] || await context.newPage();
  const errors = new Set();
  page.on('console', (m) => { if (m.type() === 'error') errors.add(`[console] ${m.text().slice(0, 300)}`); });
  // The preview turns the app's confirmations into browser dialogs: accept them unless told otherwise.
  page.on('dialog', async (d) => {
    console.log(`[dialog:${d.type()}] ${d.message().replace(/\n+/g, ' / ').slice(0, 400)}`);
    if (process.env.DIALOG === 'dismiss') await d.dismiss(); else await d.accept(process.env.DIALOG_VALUE);
  });
  page.on('pageerror', (e) => errors.add(`[page] ${String(e.stack || e).slice(0, 500)}`));
  const load = async (target) => { await page.goto(target, { waitUntil: 'load', timeout: 240000 }); await page.waitForTimeout(6000); };
  if (!steps.some((s) => s.goto)) await load(url);
  for (const s of steps) {
    try {
      if (s.goto) await load(s.goto);
      if (s.reset) {
        await page.evaluate(async () => {
          localStorage.clear();
          for (const db of await indexedDB.databases()) indexedDB.deleteDatabase(db.name);
          const dir = await navigator.storage.getDirectory();
          for await (const [name] of dir.entries()) await dir.removeEntry(name, { recursive: true });
        });
        await load(url);
      }
      if (s.click) await page.locator(s.click).first().click({ timeout: 8000 });
      if (s.fill) await page.locator(s.fill[0]).first().fill(s.fill[1], { timeout: 8000 });
      if (s.type) await page.keyboard.type(s.type);
      if (s.press) await page.keyboard.press(s.press);
      if (s.wait) await page.waitForTimeout(s.wait);
      if (s.shot) await page.screenshot({ path: path.join(out, `${s.shot}.png`) });
      if (s.text) console.log((await page.evaluate(() => document.body.innerText)).replace(/\n+/g, ' | '));
      if (s.eval) console.log(JSON.stringify(await page.evaluate(s.eval)));
    } catch (e) {
      console.log(`step failed ${JSON.stringify(s)}: ${String(e).slice(0, 200)}`);
      process.exitCode = 1;
    }
  }
  for (const line of errors) console.log(line);
  await context.close();
})();
