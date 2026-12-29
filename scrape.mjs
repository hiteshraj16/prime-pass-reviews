// Scrapes newest Google Maps reviews for one place and writes docs/reviews.json
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const PLACE_URL = process.env.PLACE_URL;
const MAX_REVIEWS = Number(process.env.MAX_REVIEWS || 20);
const MIN_RATING = Number(process.env.MIN_RATING || 4);
if (!PLACE_URL) throw new Error('PLACE_URL env var is missing');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const page = await browser.newPage({ locale: 'en-GB', viewport: { width: 1280, height: 900 } });
const url = PLACE_URL + (PLACE_URL.includes('?') ? '&' : '?') + 'hl=en';
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

// Cookie consent page (EU runners)
if (page.url().includes('consent.')) {
  const reject = page.locator('button:has-text("Reject all")').first();
  if (await reject.count()) await reject.click();
  await page.waitForLoadState('domcontentloaded');
}

// Summary rating + count
await page.waitForSelector('div.F7nice', { timeout: 30000 });
const summary = await page.$eval('div.F7nice', (el) => {
  const [r, c] = el.innerText.split('\n');
  return { rating: parseFloat(r), count: parseInt((c || '').replace(/\D/g, ''), 10) || 0 };
});

// Open Reviews tab
await page.locator('button[role="tab"][aria-label^="Reviews"]').click();
await sleep(2500);

// Sort by newest
try {
  await page.locator('button[aria-label="Sort reviews"]').click();
  await page.locator('div[role="menuitemradio"]:has-text("Newest")').click();
  await sleep(2500);
} catch (e) { console.warn('Sort by newest failed, using default order'); }

// Scroll the reviews panel until enough reviews are loaded
for (let i = 0; i < 15; i++) {
  const n = await page.$$eval('div.jftiEf[data-review-id]', (els) => els.length);
  if (n >= MAX_REVIEWS * 2) break;
  await page.evaluate(() => {
    const sc = [...document.querySelectorAll('div.m6QErb')].filter((e) => e.scrollHeight > e.clientHeight).pop();
    if (sc) sc.scrollTop = sc.scrollHeight;
  });
  await sleep(1500);
}

// Expand truncated texts
await page.$$eval('button.w8nwRe', (btns) => btns.forEach((b) => b.click()));
await sleep(800);

const reviews = await page.$$eval('div.jftiEf[data-review-id]', (els) =>
  els.map((r) => ({
    id: r.dataset.reviewId,
    name: r.querySelector('.d4r55')?.innerText.trim() || '',
    avatar: r.querySelector('img.NBa7we')?.src || '',
    rating: parseInt(r.querySelector('.kvMYJc')?.getAttribute('aria-label') || '0', 10),
    date: r.querySelector('.rsqaWe')?.innerText.trim() || '',
    text: r.querySelector('.wiI7pd')?.innerText.trim() || ''
  }))
);
await browser.close();

const unique = [...new Map(reviews.map((r) => [r.id, r])).values()];
const filtered = unique.filter((r) => r.rating >= MIN_RATING && r.text).slice(0, MAX_REVIEWS);

// Safety: never overwrite good data with an empty result (Google layout change / block)
if (!filtered.length) {
  console.error('No reviews scraped - keeping previous reviews.json');
  process.exit(1);
}

mkdirSync('docs', { recursive: true });
writeFileSync(
  'docs/reviews.json',
  JSON.stringify({ updated: new Date().toISOString(), ...summary, reviews: filtered }, null, 2)
);
console.log(`Saved ${filtered.length} reviews (rating ${summary.rating}, total ${summary.count})`);
