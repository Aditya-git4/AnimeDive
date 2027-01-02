import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AnalyticsStore, verifyAnalyticsAdminKey } from './analytics.js';

const tmpFile = path.join(os.tmpdir(), `animetype-analytics-test-${Date.now()}.json`);

try {
  const store = new AnalyticsStore(tmpFile);
  const now = Date.UTC(2027, 0, 2, 12, 0, 0);

  // Page views: unique visitor dedup + bot filtering + static asset ignore
  store.recordPageView('1.2.3.4', 'Mozilla/5.0 Chrome/120', '/', now);
  store.recordPageView('1.2.3.4', 'Mozilla/5.0 Chrome/120', '/discover', now);
  store.recordPageView('5.6.7.8', 'Mozilla/5.0 Safari/605', '/anime/151807-solo-leveling', now);
  store.recordPageView('9.9.9.9', 'Googlebot/2.1 (+http://www.google.com/bot.html)', '/', now);
  store.recordPageView('1.2.3.4', 'Mozilla/5.0 Chrome/120', '/assets/index.js', now);
  store.recordPageView('1.2.3.4', 'Mozilla/5.0 Chrome/120', '/api/health', now);

  // Watches (EN + HI)
  store.recordWatch(151807, 'Solo Leveling', 1, 'en', now);
  store.recordWatch(151807, 'Solo Leveling', 2, 'en', now + 1000);
  store.recordWatch(310, 'That Time I Got Reincarnated as a Slime', 96, 'hi', now + 2000);

  // Searches
  store.recordSearch('Naruto', 'en', now);
  store.recordSearch('  naruto  ', 'en', now + 1000);
  store.recordSearch('a', 'en', now); // too short, ignored
  store.recordSearch('Black Clover', 'hi', now);

  const summary = store.getSummary(now);
  assert.equal(summary.today.pageviews, 3, 'Should count only real HTML pageviews');
  assert.equal(summary.today.uniqueVisitors, 2, 'Should deduplicate repeat visitor on same day');
  assert.equal(summary.today.watches, 3);
  assert.equal(summary.today.enWatches, 2);
  assert.equal(summary.today.hiWatches, 1);
  assert.equal(summary.today.searches, 3);
  assert.equal(summary.topAnime[0].title, 'Solo Leveling');
  assert.equal(summary.topAnime[0].count, 2);
  assert.equal(summary.topSearches[0].query, 'naruto');
  assert.equal(summary.topSearches[0].count, 2);

  // Persistence round-trip
  store.flush();
  assert.equal(fs.existsSync(tmpFile), true, 'Flush should persist JSON store');
  const raw = fs.readFileSync(tmpFile, 'utf8');
  assert.equal(raw.includes('1.2.3.4'), false, 'Raw IP must NEVER be persisted');

  const reloaded = new AnalyticsStore(tmpFile);
  const reloadedSummary = reloaded.getSummary(now);
  assert.equal(reloadedSummary.today.pageviews, 3);
  assert.equal(reloadedSummary.totalWatches, 3);

  // Timing-safe admin key verification
  const secret = 'test-secret-key-with-plenty-of-length';
  assert.equal(verifyAnalyticsAdminKey(secret, secret), true);
  assert.equal(verifyAnalyticsAdminKey('wrong-key', secret), false);
  assert.equal(verifyAnalyticsAdminKey(undefined, secret), false);
  assert.equal(verifyAnalyticsAdminKey(secret, undefined), false);
  assert.equal(verifyAnalyticsAdminKey('short', 'short'), false);

  console.log('All analytics tests passed (dedup, bot filter, EN/HI, searches, persistence, no raw IP, timing-safe auth)');
} finally {
  if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
}
