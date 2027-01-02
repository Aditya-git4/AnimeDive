import assert from 'node:assert/strict';
import { __internals } from './gogoanime.js';
import {
  extractAbyssHindiBackupUrl,
  fuzzyMatchHindiTitles,
  stripHindiSeasonSuffix,
} from './hindi.js';

const { forceHlsAudioLanguage } = __internals;

const multiAudioMaster = [
  '#EXTM3U',
  '#EXT-X-VERSION:3',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="eng",NAME="English",DEFAULT=YES,AUTOSELECT=YES,URI="eng.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="jpn",NAME="Japanese",DEFAULT=NO,AUTOSELECT=NO,URI="jpn.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="hin",NAME="Hindi",DEFAULT=NO,AUTOSELECT=NO,URI="hin.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480,AUDIO="audio"',
  '480p.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,AUDIO="audio"',
  '720p.m3u8',
].join('\n');

// 1. Keeps only the Hindi audio track and marks it DEFAULT=YES / AUTOSELECT=YES
const forcedHin = forceHlsAudioLanguage(multiAudioMaster, 'hin');
assert.ok(forcedHin.includes('LANGUAGE="hin"'), 'expected Hindi audio rendition to remain');
assert.ok(forcedHin.includes('DEFAULT=YES'), 'expected Hindi rendition DEFAULT=YES');
assert.ok(forcedHin.includes('AUTOSELECT=YES'), 'expected Hindi rendition AUTOSELECT=YES');
assert.ok(!forcedHin.includes('LANGUAGE="eng"'), 'expected English rendition to be stripped');
assert.ok(!forcedHin.includes('LANGUAGE="jpn"'), 'expected Japanese rendition to be stripped');
assert.ok(forcedHin.includes('480p.m3u8') && forcedHin.includes('720p.m3u8'), 'expected video variants to remain');

// 2. Case-insensitive matching
const forcedUpper = forceHlsAudioLanguage(multiAudioMaster, 'HIN');
assert.ok(forcedUpper.includes('LANGUAGE="hin"') && !forcedUpper.includes('LANGUAGE="eng"'));

// 3. Remaps mismatched GROUP-ID into the variant AUDIO group
const mismatchedGroup = [
  '#EXTM3U',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="hin-group",LANGUAGE="hin",NAME="Hindi",DEFAULT=NO,AUTOSELECT=NO,URI="hin.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="default-audio",LANGUAGE="eng",NAME="English",DEFAULT=YES,AUTOSELECT=YES,URI="eng.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=1200000,AUDIO="default-audio"',
  '720p.m3u8',
].join('\n');
const remapped = forceHlsAudioLanguage(mismatchedGroup, 'hin');
assert.ok(remapped.includes('GROUP-ID="default-audio"'), 'expected Hindi GROUP-ID remapped to default-audio');
assert.ok(remapped.includes('AUDIO="default-audio"'), 'expected variant AUDIO group preserved');
assert.ok(!remapped.includes('LANGUAGE="eng"'), 'expected non-target language removed');

// 4. Returns original playlist unchanged when target language is missing
const unchanged = forceHlsAudioLanguage(multiAudioMaster, 'tam');
assert.equal(unchanged, multiAudioMaster, 'expected playlist unchanged when target language absent');

// 5. Empty language returns original playlist unchanged
assert.equal(forceHlsAudioLanguage(multiAudioMaster, '   '), multiAudioMaster);

// 6. Season-suffix stripping for combined Hindi series search fallback
assert.equal(stripHindiSeasonSuffix('Black Clover Season 2'), 'Black Clover');
assert.equal(stripHindiSeasonSuffix('Solo Leveling S2'), 'Solo Leveling');
assert.equal(stripHindiSeasonSuffix('Jujutsu Kaisen 2nd Season'), 'Jujutsu Kaisen');
assert.equal(stripHindiSeasonSuffix('Attack on Titan: Final Season'), 'Attack on Titan');
assert.equal(stripHindiSeasonSuffix('Spy x Family Part 2'), 'Spy x Family');
assert.equal(stripHindiSeasonSuffix('Demon Slayer - Season 3 Part 2'), 'Demon Slayer');
assert.equal(stripHindiSeasonSuffix('Naruto'), 'Naruto');

// 7. AbyssPlayer Hindi backup URL extraction and host validation
const samplePayload = Buffer.from(
  JSON.stringify([
    { language: 'Hindi', link: 'https://player.abyssplayer.com/weOOmjP9M' },
    { language: 'English', link: 'https://player.abyssplayer.com/CRu0-z6cG' },
  ]),
  'utf8'
).toString('base64');
assert.equal(
  extractAbyssHindiBackupUrl(`<iframe data-src="https://animesalt.pw/wp-content/themes/torofilm/public/plyr/player.php?data=${samplePayload}"></iframe>`),
  'https://player.abyssplayer.com/weOOmjP9M'
);
const evilHostPayload = Buffer.from(
  JSON.stringify([{ language: 'Hindi', link: 'https://evil.example/video' }]),
  'utf8'
).toString('base64');
assert.equal(
  extractAbyssHindiBackupUrl(`plyr/player.php?data=${evilHostPayload}`),
  null,
  'expected non-abyssplayer host rejected'
);
const httpPayload = Buffer.from(
  JSON.stringify([{ language: 'Hindi', link: 'http://player.abyssplayer.com/abc' }]),
  'utf8'
).toString('base64');
assert.equal(
  extractAbyssHindiBackupUrl(`plyr/player.php?data=${httpPayload}`),
  null,
  'expected non-https URL rejected'
);
const noHindiPayload = Buffer.from(
  JSON.stringify([{ language: 'English', link: 'https://player.abyssplayer.com/abc' }]),
  'utf8'
).toString('base64');
assert.equal(
  extractAbyssHindiBackupUrl(`plyr/player.php?data=${noHindiPayload}`),
  null,
  'expected non-Hindi payload ignored'
);
assert.equal(extractAbyssHindiBackupUrl('<iframe src="https://megaplay.buzz/stream/1"></iframe>'), null);

// 8. AbyssPlayer subdomain & URL-safe base64 handling + path/port edge cases
const urlSafeB64 = Buffer.from(
  JSON.stringify([{ language: 'hin', link: 'https://cdn.abyssplayer.com/xyz123' }]),
  'utf8'
)
  .toString('base64')
  .replace(/\+/g, '-')
  .replace(/\//g, '_')
  .replace(/=+$/, '');
assert.equal(
  extractAbyssHindiBackupUrl(`plyr/player.php?data=${urlSafeB64}`),
  'https://cdn.abyssplayer.com/xyz123'
);
const spoofHostPayload = Buffer.from(
  JSON.stringify([{ language: 'Hindi', link: 'https://player.abyssplayer.com.evil.example/x' }]),
  'utf8'
).toString('base64');
assert.equal(
  extractAbyssHindiBackupUrl(`plyr/player.php?data=${spoofHostPayload}`),
  null,
  'expected spoofed suffix domain rejected'
);
const malformedJsonPayload = Buffer.from('{not-json', 'utf8').toString('base64');
assert.equal(extractAbyssHindiBackupUrl(`plyr/player.php?data=${malformedJsonPayload}`), null);

// 9. forceHlsAudioLanguage leaves non-audio playlists untouched and ignores malformed values
const videoOnly = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n480p.m3u8';
assert.equal(forceHlsAudioLanguage(videoOnly, 'hin'), videoOnly);

// 10. stripHindiSeasonSuffix handles cour / vol / extra punctuation
assert.equal(stripHindiSeasonSuffix('Dr. Stone Cour 2'), 'Dr. Stone');
assert.equal(stripHindiSeasonSuffix('Bleach Vol. 2'), 'Bleach');
assert.equal(stripHindiSeasonSuffix('Re:Zero - Season 2'), 'Re:Zero');

// 11. Fuzzy typo-tolerant title matching
const samplePool = [
  { id: 1, title: { english: 'Naruto', romaji: 'Naruto' } },
  { id: 2, title: { english: 'Black Clover', romaji: 'Black Clover' } },
  { id: 3, title: { english: 'Solo Leveling', romaji: 'Solo Leveling' } },
  { id: 4, title: { english: 'Demon Slayer: Kimetsu no Yaiba', romaji: 'Kimetsu no Yaiba' } },
  { id: 5, title: { english: 'That Time I Got Reincarnated as a Slime', romaji: 'Tensei Shitara Slime Datta Ken' } },
];
assert.equal(fuzzyMatchHindiTitles('narto', samplePool)[0]?.id, 1, 'expected narto -> Naruto');
assert.equal(fuzzyMatchHindiTitles('blak clover', samplePool)[0]?.id, 2, 'expected blak clover -> Black Clover');
assert.equal(fuzzyMatchHindiTitles('sololevelng', samplePool)[0]?.id, 3, 'expected sololevelng -> Solo Leveling');
assert.equal(fuzzyMatchHindiTitles('demon slyer', samplePool)[0]?.id, 4, 'expected demon slyer -> Demon Slayer');
assert.equal(fuzzyMatchHindiTitles('black clover season 2', samplePool)[0]?.id, 2, 'expected season suffix handled');
assert.equal(fuzzyMatchHindiTitles('zzzzqqqqxxxx', samplePool).length, 0, 'expected unrelated garbage -> 0 results');

console.log('Hindi HLS audio-forcing, search fallback, fuzzy search & backup tests passed (30 assertions)');
