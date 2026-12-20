import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';

import {
  decodeUserConfig,
  optimizeAndRankStreams,
  isSafeUpstream,
  doesStreamMatchSeriesEpisode,
  doesStreamMatchMovieYear,
  sortSubtitlesByPrefLang,
  extractSrtFromZipBuffer,
  isJunkOrBonusFile,
  isUnreleasedDate,
  isUnreleasedMovieDate,
  preFilterStreamsForRanking,
  analyzeStreamLanguageAndDub,
  verifyTopRdStreams,
  readResponseTextWithByteLimit,
  fetchScraperStreams,
  shouldFetchInlineSubtitles,
  exportStatsSnapshot,
  importStatsSnapshot,
  handleFetch
} from '../server.js';
import { getCanonicalCacheUrl } from '../worker.js';

function encodeCfg(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf-8').toString('base64url');
}

function buildTestZip(filename, contentStr, declaredUncompSize = null) {
  const nameBuf = Buffer.from(filename, 'utf8');
  const rawBuf = Buffer.from(contentStr, 'utf8');
  const compBuf = zlib.deflateRawSync(rawBuf);
  const uncompSize = declaredUncompSize !== null ? declaredUncompSize : rawBuf.length;

  const lfh = Buffer.alloc(30 + nameBuf.length);
  lfh.writeUInt32LE(0x04034b50, 0);
  lfh.writeUInt16LE(20, 4);
  lfh.writeUInt16LE(0, 6);
  lfh.writeUInt16LE(8, 8);
  lfh.writeUInt32LE(compBuf.length, 18);
  lfh.writeUInt32LE(uncompSize, 22);
  lfh.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(lfh, 30);

  const cdOffset = lfh.length + compBuf.length;
  const cdh = Buffer.alloc(46 + nameBuf.length);
  cdh.writeUInt32LE(0x02014b50, 0);
  cdh.writeUInt16LE(20, 4);
  cdh.writeUInt16LE(20, 6);
  cdh.writeUInt16LE(8, 10);
  cdh.writeUInt32LE(compBuf.length, 20);
  cdh.writeUInt32LE(uncompSize, 24);
  cdh.writeUInt16LE(nameBuf.length, 28);
  cdh.writeUInt32LE(0, 42);
  nameBuf.copy(cdh, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdh.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([lfh, compBuf, cdh, eocd]);
}

describe('decodeUserConfig & Open ISO 639-1 Languages', () => {
  it('accepts Tamil, Malayalam, Telugu, Hindi, English, and any', () => {
    for (const lang of ['ta', 'ml', 'te', 'hi', 'en', 'fr', 'ja', 'ko', 'any']) {
      const cfg = decodeUserConfig(encodeCfg({ prefLang: lang }));
      assert.equal(cfg.prefLang, lang);
      assert.equal(cfg.invalidPrefLang, '');
    }
  });

  it('rejects invalid prefLang codes and records invalidPrefLang', () => {
    const cfg = decodeUserConfig(encodeCfg({ prefLang: 'zzz' }));
    assert.equal(cfg.prefLang, 'en');
    assert.equal(cfg.invalidPrefLang, 'zzz');
  });

  it('decodes subdlApiKey, subsourceApiKey, and tmdbApiKey cleanly', () => {
    const cfg = decodeUserConfig(encodeCfg({
      prefLang: 'ta',
      subdlApiKey: 'subdl_test_key_123456',
      subsourceApiKey: 'subsrc_test_key_123456',
      tmdbApiKey: 'tmdb_test_key_123456'
    }));
    assert.equal(cfg.prefLang, 'ta');
    assert.equal(cfg.subdlApiKey, 'subdl_test_key_123456');
    assert.equal(cfg.subsourceApiKey, 'subsrc_test_key_123456');
    assert.equal(cfg.tmdbApiKey, 'tmdb_test_key_123456');
  });
});

describe('Issue #3 Stream Ranking, Language Disambiguation & HONEST Fallbacks', () => {
  it('ranks a Tamil P2P stream above an English-only cached RD 4K stream when prefLang=ta', () => {
    const rawStreams = [
      {
        name: 'Torrentio [RD+]\n4K UHD',
        title: 'Movie.2024.2160p.WEB-DL.DDP5.1.English.H265\n👤 320 💾 18.4 GB',
        url: 'https://rd.example.com/en-4k.mp4',
        behaviorHints: { bingeGroup: 'rd-en-4k' }
      },
      {
        name: 'Torrentio P2P\n1080p',
        title: 'Movie.2024.1080p.WEB-DL.Tamil.தமிழ்.H264\n👤 24 💾 2.1 GB',
        infoHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        fileIdx: 0
      }
    ];

    const ranked = optimizeAndRankStreams(rawStreams, { prefLang: 'ta', dubPref: 'dub_or_orig', maxQuality: 'any', hideRisk: false }, 'movie', 'tt1234567');
    assert.ok(ranked.length >= 2);
    assert.match(ranked[0].title, /Tamil|தமிழ்/i, 'Tamil P2P stream should outrank English cached RD stream');
  });

  it('prefers cached RD over P2P when both streams match preferred language', () => {
    const rawStreams = [
      {
        name: 'Torrentio P2P\n1080p',
        title: 'Movie.2024.1080p.WEB-DL.Tamil.H264\n👤 40 💾 2.1 GB',
        infoHash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        fileIdx: 0
      },
      {
        name: 'Torrentio [RD+]\n1080p',
        title: 'Movie.2024.1080p.BluRay.Tamil.H265\n👤 18 💾 3.4 GB',
        url: 'https://rd.example.com/ta-rd.mp4'
      }
    ];

    const ranked = optimizeAndRankStreams(rawStreams, { prefLang: 'ta', dubPref: 'dub_or_orig', maxQuality: 'any', hideRisk: false }, 'movie', 'tt1234567');
    assert.equal(ranked[0].url, 'https://rd.example.com/ta-rd.mp4');
  });

  it('heavily demotes CAM/HDCAM releases below clean WEB-DL/BluRay in same language', () => {
    const rawStreams = [
      {
        name: 'Scraper [RD+]\n1080p',
        title: 'Movie.2024.1080p.HDCAM.CAMRip.Tamil.H264\n👤 500 💾 1.5 GB',
        url: 'https://rd.example.com/cam.mp4'
      },
      {
        name: 'Scraper P2P\n1080p',
        title: 'Movie.2024.1080p.WEB-DL.Tamil.H264\n👤 15 💾 2.2 GB',
        infoHash: 'cccccccccccccccccccccccccccccccccccccccc',
        fileIdx: 0
      }
    ];

    const ranked = optimizeAndRankStreams(rawStreams, { prefLang: 'ta', dubPref: 'dub_or_orig', maxQuality: 'any', hideRisk: false }, 'movie', 'tt1234567');
    assert.match(ranked[0].title, /WEB-DL/i);
    assert.match(ranked[1].title, /HDCAM|CAMRip/i);
  });

  it('flags and demotes glued HDCAMRip releases below clean WEB-DL streams', () => {
    const rawStreams = [
      {
        name: 'TorrentClaw\n1080p',
        title: '🔵 64/100 · 👤 2424\n✅ TrueSpec Verified',
        infoHash: '4444444444444444444444444444444444444444',
        behaviorHints: { filename: 'Avengers Doomsday (2026) 1080p HDCAMRip - x264 - 2.6GB.mkv' }
      },
      {
        name: 'Torrentio\n1080p',
        title: 'Avengers.Doomsday.2026.1080p.WEB-DL.DDP5.1.H264\n👤 80 💾 4.2 GB',
        infoHash: '5555555555555555555555555555555555555555'
      }
    ];

    const ranked = optimizeAndRankStreams(rawStreams, { prefLang: 'en', dubPref: 'dub_or_orig', maxQuality: 'any', hideRisk: false }, 'movie', 'tt21357150');
    assert.equal(ranked[0].infoHash, '5555555555555555555555555555555555555555');
    assert.equal(ranked[1].infoHash, '4444444444444444444444444444444444444444');
    assert.match(ranked[1].name, /CAM/i);
  });

  it('filters scam decoy video files while keeping legitimate titles containing instructions', () => {
    assert.equal(isJunkOrBonusFile({ behaviorHints: { filename: 'readme.mkv' } }, 'Avengers: Doomsday'), true);
    assert.equal(isJunkOrBonusFile({ behaviorHints: { filename: 'How_To_Play.mp4' } }, 'Avengers: Doomsday'), true);
    assert.equal(isJunkOrBonusFile({ behaviorHints: { filename: 'password.mkv' } }, 'Avengers: Doomsday'), true);
    assert.equal(isJunkOrBonusFile({ behaviorHints: { filename: 'Instructions.Not.Included.2013.1080p.BluRay.mkv' } }, 'Instructions Not Included'), false);
  });

  it('prevents Indian flag (🇮🇳) collision between Hindi and Tamil', () => {
    const hindiOnlyFlag = [
      {
        name: 'Comet\n1080p',
        title: 'Movie.2024.1080p.WEB-DL 🇮🇳 Hindi\n👤 50 💾 2.0 GB',
        infoHash: 'dddddddddddddddddddddddddddddddddddddddd',
        fileIdx: 0
      }
    ];
    const forTamil = optimizeAndRankStreams(hindiOnlyFlag, { prefLang: 'ta', dubPref: 'dub_or_orig', maxQuality: 'any', hideRisk: false }, 'movie', 'tt1234567');
    assert.match(forTamil[0].title + forTamil[0].name, /No Tamil/i, 'Hindi stream with Indian flag must not satisfy Tamil preference');

    const tamilOnlyFlag = [
      {
        name: 'Comet\n1080p',
        title: 'Movie.2024.1080p.WEB-DL 🇮🇳 தமிழ்\n👤 50 💾 2.0 GB',
        infoHash: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
        fileIdx: 0
      }
    ];
    const forHindi = optimizeAndRankStreams(tamilOnlyFlag, { prefLang: 'hi', dubPref: 'dub_or_orig', maxQuality: 'any', hideRisk: false }, 'movie', 'tt1234567');
    assert.match(forHindi[0].title + forHindi[0].name, /No Hindi/i, 'Tamil stream with Indian flag must not satisfy Hindi preference');
  });

  it('detects Malayalam script cleanly and surfaces honest fallback notice when no Tamil streams exist', () => {
    const malayalamStream = [
      {
        name: 'MediaFusion\n1080p',
        title: 'Premalu.2024.1080p.WEB-DL.മലയാളം\n👤 30 💾 2.3 GB',
        infoHash: 'ffffffffffffffffffffffffffffffffffffffff',
        fileIdx: 0
      }
    ];

    const mlRanked = optimizeAndRankStreams(malayalamStream, { prefLang: 'ml', dubPref: 'dub_or_orig', maxQuality: 'any', hideRisk: false }, 'movie', 'tt1234567');
    assert.doesNotMatch(mlRanked[0].name, /No Malayalam/i);

    const taFallback = optimizeAndRankStreams(malayalamStream, { prefLang: 'ta', dubPref: 'dub_or_orig', maxQuality: 'any', hideRisk: false }, 'movie', 'tt1234567');
    assert.match(taFallback[0].name + taFallback[0].title, /No Tamil/i);
  });

  it('keeps unmarked Hollywood RD 4K above explicitly tagged English P2P and Russian RD 4K when prefLang=en', () => {
    const rawStreams = [
      {
        name: 'Torrentio P2P\n1080p',
        title: 'Inception.2010.1080p.BluRay.English.x264\n👤 90 💾 2.4 GB',
        infoHash: '1111111111111111111111111111111111111111',
        fileIdx: 0
      },
      {
        name: 'Torrentio [RD+]\n4K UHD',
        title: 'Inception.2010.2160p.WEB-DL.DDP5.1.Atmos.H265-GROUP\n👤 240 💾 22.1 GB',
        url: 'https://rd.example.com/hollywood-unmarked-4k.mkv'
      },
      {
        name: 'Torrentio [RD+]\n4K UHD',
        title: 'Inception.2010.2160p.WEB-DL.RUS.RuTracker.H265\n👤 180 💾 18.0 GB',
        url: 'https://rd.example.com/ru-4k.mkv'
      }
    ];

    const ranked = optimizeAndRankStreams(rawStreams, { prefLang: 'en', dubPref: 'dub_or_orig', maxQuality: 'any', hideRisk: false }, 'movie', 'tt1375666');
    assert.equal(ranked[0].url, 'https://rd.example.com/hollywood-unmarked-4k.mkv');
    assert.equal(ranked[ranked.length - 1].url, 'https://rd.example.com/ru-4k.mkv');
  });

  it('does not classify P2P infoHash streams mentioning TorBox or [RD] in metadata as RD CLOUD DOWNLOAD', () => {
    const rawStreams = [
      {
        name: '[TORRENT🧲] Comet 1080p',
        title: 'Show.S01E01.1080p.WEB-DL.H264.mkv\n💾 1.5 GB 🔎 StremThru|TorBox [RD]',
        infoHash: '2222222222222222222222222222222222222222',
        fileIdx: 0,
        behaviorHints: { videoSize: 1610612736 }
      },
      {
        name: 'TorrentClaw\n1080p',
        title: 'Show.S01E01.1080p.BluRay.x264.mkv\n👤 450 💾 1.8 GB',
        infoHash: '3333333333333333333333333333333333333333',
        fileIdx: 0
      }
    ];

    const ranked = optimizeAndRankStreams(rawStreams, { prefLang: 'en', dubPref: 'dub_or_orig', maxQuality: 'any', hideRisk: false }, 'series', 'tt0903747:1:1');
    for (const s of ranked) {
      assert.doesNotMatch(s.name, /RD CLOUD DOWNLOAD/i);
    }
    assert.equal(ranked[0].infoHash, '3333333333333333333333333333333333333333');
  });
});

describe('Episode & Movie Year Filters', () => {
  it('matches exact SxxExx episodes and drops mismatched episodes', () => {
    assert.equal(doesStreamMatchSeriesEpisode({ title: 'Show.S01E02.1080p.mkv' }, 1, 2), true);
    assert.equal(doesStreamMatchSeriesEpisode({ title: 'Show.S01E03.1080p.mkv' }, 1, 2), false);
    assert.equal(doesStreamMatchSeriesEpisode({ title: 'Show [7x23] 720p.mkv' }, 1, 1), false);
    assert.equal(doesStreamMatchSeriesEpisode({ title: 'Show.S01E01-E04.1080p.mkv' }, 1, 3), true);
  });

  it('filters mismatched movie release years while keeping matching and year-less titles', () => {
    assert.equal(doesStreamMatchMovieYear({ title: 'Dune.2024.1080p.WEB-DL.mkv' }, 2024), true);
    assert.equal(doesStreamMatchMovieYear({ title: 'Dune.1998.1080p.BluRay.mkv' }, 2024), false);
    assert.equal(doesStreamMatchMovieYear({ title: 'Dune.1080p.WEB-DL.mkv' }, 2024), true);
  });

  it('filters trailer and promo rips while sparing legitimate titles containing trailer', () => {
    assert.equal(isJunkOrBonusFile({
      behaviorHints: { filename: 'AvengersDoomsday_TLR-5_4K-Scope_HEVC_10bit_EN-XX_TrueHD_Atmos_71_TCQ_20260914.mkv' }
    }, 'Avengers: Doomsday'), true);
    assert.equal(isJunkOrBonusFile({
      behaviorHints: { filename: 'AvengersDoomsday_Trailer-5_4K_7.1-Atmos_prores.mkv' }
    }, 'Avengers: Doomsday'), true);
    assert.equal(isJunkOrBonusFile({
      behaviorHints: { filename: 'Interstellar.2014.1080p.BluRay.mkv' }
    }, 'Interstellar'), false);
    assert.equal(isJunkOrBonusFile({
      behaviorHints: { filename: 'Trailer.Park.Boys.2006.1080p.mkv' }
    }, 'Trailer Park Boys'), false);
  });

  it('detects unreleased movies beyond the 48-hour premiere window', () => {
    const now = Date.parse('2026-12-06T12:00:00Z');
    assert.equal(isUnreleasedMovieDate('2026-12-16', now), true);
    assert.equal(isUnreleasedMovieDate('2026-12-07', now), false);
    assert.equal(isUnreleasedMovieDate('2024-03-01', now), false);
  });

  it('detects unaired series and future episodes beyond a 24-hour window', () => {
    const now = Date.parse('2026-12-06T12:00:00Z');
    assert.equal(isUnreleasedDate('2026-12-08', now, 24), true);
    assert.equal(isUnreleasedDate('2026-12-07', now, 24), false);
    assert.equal(isUnreleasedDate('2024-05-01', now, 24), false);
  });
});

describe('SSRF Protection (isSafeUpstream)', () => {
  it('allows public HTTPS upstream URLs and blocks private/loopback/non-HTTPS/credentialed URLs', () => {
    assert.equal(isSafeUpstream('https://torrentio.strem.fun/manifest.json'), true);
    assert.equal(isSafeUpstream('http://torrentio.strem.fun/manifest.json'), false);
    assert.equal(isSafeUpstream('https://localhost/manifest.json'), false);
    assert.equal(isSafeUpstream('https://127.0.0.1/manifest.json'), false);
    assert.equal(isSafeUpstream('https://169.254.169.254/latest/meta-data/'), false);
    assert.equal(isSafeUpstream('https://10.0.0.1/manifest.json'), false);
    assert.equal(isSafeUpstream('https://192.168.1.1/manifest.json'), false);
    assert.equal(isSafeUpstream('https://service.internal/manifest.json'), false);
    assert.equal(isSafeUpstream('https://user:pass@example.com/manifest.json'), false);
  });
});

describe('Subtitle Sorting (sortSubtitlesByPrefLang)', () => {
  it('prioritizes Tamil, Malayalam, or English subtitles matching prefLang', () => {
    const subs = [
      { id: '1', url: 'https://subs.example/en.vtt', lang: 'eng', _downloads: 500 },
      { id: '2', url: 'https://subs.example/ta.vtt', lang: 'tam', _downloads: 10 },
      { id: '3', url: 'https://subs.example/ml.vtt', lang: 'mal', _downloads: 5 }
    ];

    assert.equal(sortSubtitlesByPrefLang(subs, 'ta')[0].lang, 'tam');
    assert.equal(sortSubtitlesByPrefLang(subs, 'ml')[0].lang, 'mal');
    assert.equal(sortSubtitlesByPrefLang(subs, 'en')[0].lang, 'eng');
  });
});

describe('Cloudflare Worker Edge Cache Privacy & Partitioning', () => {
  it('isolates RD stream cache keys per hashed token and partitions free streams by prefLang', () => {
    const rdB64A = encodeCfg({ realDebrid: 'FAKE_RD_TOKEN_ALPHA_123', prefLang: 'ta' });
    const rdB64B = encodeCfg({ realDebrid: 'FAKE_RD_TOKEN_BETA_456', prefLang: 'ta' });
    const rdUrlA = getCanonicalCacheUrl(`https://nk.example.com/${rdB64A}/stream/movie/tt0816692.json`);
    const rdUrlB = getCanonicalCacheUrl(`https://nk.example.com/${rdB64B}/stream/movie/tt0816692.json`);
    const rdLegacyA = getCanonicalCacheUrl('https://nk.example.com/realdebrid=FAKE_RD_TOKEN_ALPHA_123/stream/movie/tt0816692.json');

    assert.match(rdUrlA, /^https:\/\/nightknight-cache\.internal\/v14\/stream\/movie\/tt0816692\.json\/rd-[a-f0-9]{16}\//);
    assert.equal(rdUrlA.includes('FAKE_RD_TOKEN'), false);
    assert.notEqual(rdUrlA, rdUrlB);
    assert.match(rdLegacyA, /\/rd-[a-f0-9]{16}\//);

    const taFree = getCanonicalCacheUrl(`https://nk.example.com/${encodeCfg({ prefLang: 'ta' })}/stream/movie/tt0816692.json`);
    const enFree = getCanonicalCacheUrl(`https://nk.example.com/${encodeCfg({ prefLang: 'en' })}/stream/movie/tt0816692.json`);
    assert.match(taFree, /\/v14\/stream\/movie\/tt0816692\.json\/free\/GB\/ta\//);
    assert.notEqual(taFree, enFree);
    assert.notEqual(taFree, rdUrlA);
  });

  it('pre-filters oversized stream pools while preserving non-English language matches', () => {
    const streams = [];
    for (let i = 0; i < 290; i++) {
      streams.push({
        name: 'Torrentio P2P\n1080p',
        title: `Blockbuster.2024.1080p.WEB-DL.x264-${i}\n👤 ${500 - i} 💾 2.0 GB`,
        infoHash: String(i).padStart(40, 'a'),
        fileIdx: 0
      });
    }
    streams.push({
      name: 'Torrentio P2P\n1080p',
      title: 'Blockbuster.2024.1080p.Tamil.தமிழ்.WEB-DL\n👤 2 💾 1.8 GB',
      infoHash: '9'.repeat(40),
      fileIdx: 0
    });

    const slicedTa = preFilterStreamsForRanking(streams, 'ta', 150);
    assert.equal(slicedTa.length, 150);
    assert.ok(slicedTa.some(s => s.infoHash === '9'.repeat(40)), 'Must preserve low-seeder Tamil stream inside 150-stream cap');

    const slicedEn = preFilterStreamsForRanking(streams, 'en', 150);
    assert.equal(slicedEn.length, 150);
    assert.equal(slicedEn[0].infoHash, '0'.padStart(40, 'a'), 'Must keep highest-seeder English stream first');
  });

  it('caps serialized hash arrays and leaderboards in exportStatsSnapshot while keeping totals', () => {
    const hashes = Array.from({ length: 1200 }, (_, i) => `h_${i}`);
    const rdHashes = Array.from({ length: 400 }, (_, i) => `rd_${i}`);
    const cc = Object.fromEntries(hashes.map(h => [h, 'GB']));
    const popMovies = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`tt${i}`, { id: `tt${i}`, title: `Movie ${i}`, count: i + 1 }]));

    importStatsSnapshot({
      estimatedInstalls: 1200,
      uniqueClientHashes: hashes,
      rdClientHashes: rdHashes,
      freeClientHashes: hashes,
      clientCountries: cc,
      popularMovies: popMovies
    });

    const snap = exportStatsSnapshot();
    assert.ok(snap.uniqueClientHashes.length <= 500);
    assert.ok(snap.rdClientHashes.length <= 250);
    assert.ok(snap.freeClientHashes.length <= 500);
    assert.ok(Object.keys(snap.clientCountries).length <= 500);
    assert.ok(Object.keys(snap.popularMovies).length <= 50);
    assert.ok(snap.estimatedInstalls >= 1200);
  });

  it('bypasses edge cache for subtitles when subdlApiKey or subsourceApiKey is present and for /api/subsource-srt/', () => {
    const privSubdl = getCanonicalCacheUrl(`https://nk.example.com/${encodeCfg({ prefLang: 'ta', subdlApiKey: 'SUBDL_FAKE_KEY_123' })}/subtitles/movie/tt0816692.json`);
    assert.equal(privSubdl, null);

    const privSubsource = getCanonicalCacheUrl(`https://nk.example.com/${encodeCfg({ prefLang: 'ta', subsourceApiKey: 'SUBSRC_FAKE_KEY_123' })}/subtitles/movie/tt0816692.json`);
    assert.equal(privSubsource, null);

    const privSubsourceSrt = getCanonicalCacheUrl(`https://nk.example.com/${encodeCfg({ subsourceApiKey: 'SUBSRC_FAKE_KEY_123' })}/api/subsource-srt/12345.srt`);
    assert.equal(privSubsourceSrt, null);

    const pubSub = getCanonicalCacheUrl(`https://nk.example.com/${encodeCfg({ prefLang: 'ta' })}/subtitles/movie/tt0816692.json`);
    assert.match(pubSub, /\/subtitles\/movie\/tt0816692\.json\/ta\//);
  });

  it('partitions manifest.json by host and bypasses personalized catalogs', () => {
    const mA = getCanonicalCacheUrl('https://a.example.com/manifest.json');
    const mB = getCanonicalCacheUrl('https://b.example.com/manifest.json');
    assert.notEqual(mA, mB);

    assert.equal(getCanonicalCacheUrl('https://nk.example.com/catalog/movie/calendar-videos.json'), null);
    assert.equal(getCanonicalCacheUrl('https://nk.example.com/catalog/yt/yt_hub/genre=My%20Subscriptions%20(BYOA).json'), null);
  });

  it('separates signs_only RD stream cache keys by subtitle API keys while keeping subMode=all shared for same token', () => {
    const rdSignsKey1 = getCanonicalCacheUrl(`https://nk.example.com/${encodeCfg({
      realDebrid: 'FAKE_RD_TOKEN_ALPHA_123',
      subMode: 'signs_only',
      subdlApiKey: 'SUBDL_KEY_ONE_123'
    })}/stream/movie/tt0816692.json`);
    const rdSignsKey2 = getCanonicalCacheUrl(`https://nk.example.com/${encodeCfg({
      realDebrid: 'FAKE_RD_TOKEN_ALPHA_123',
      subMode: 'signs_only',
      subdlApiKey: 'SUBDL_KEY_TWO_456'
    })}/stream/movie/tt0816692.json`);
    assert.notEqual(rdSignsKey1, rdSignsKey2);

    const rdAllKey1 = getCanonicalCacheUrl(`https://nk.example.com/${encodeCfg({
      realDebrid: 'FAKE_RD_TOKEN_ALPHA_123',
      subMode: 'all',
      subdlApiKey: 'SUBDL_KEY_ONE_123'
    })}/stream/movie/tt0816692.json`);
    const rdAllKey2 = getCanonicalCacheUrl(`https://nk.example.com/${encodeCfg({
      realDebrid: 'FAKE_RD_TOKEN_ALPHA_123',
      subMode: 'all',
      subdlApiKey: 'SUBDL_KEY_TWO_456'
    })}/stream/movie/tt0816692.json`);
    assert.equal(rdAllKey1, rdAllKey2);
  });
});

describe('CPU Follow-up Guards & Fast Paths', () => {
  it('filters unsafe URLs in the unprobed tail beyond maxProbe (12) in verifyTopRdStreams', async () => {
    const input = [];
    for (let i = 0; i < 12; i++) {
      input.push({ name: `RD Proxy ${i}`, url: `https://meteorfortheweebs.midnightignite.me/playback/${i}` });
    }
    const safeTail = { name: 'Safe Tail', url: 'https://cdn.example.com/movie.mkv' };
    const unsafeMeta = { name: 'Unsafe Tail Metadata', url: 'https://169.254.169.254/latest/meta-data/' };
    const unsafeHttp = { name: 'Unsafe Tail Loopback', url: 'http://127.0.0.1/bad.mkv' };
    input.push(safeTail, unsafeMeta, unsafeHttp);

    const out = await verifyTopRdStreams(input, 12);
    assert.equal(out.length, 13);
    assert.ok(out.some(s => s.url === safeTail.url));
    assert.equal(out.some(s => s.url === unsafeMeta.url || s.url === unsafeHttp.url), false);
  });

  it('aborts chunked >2MB bodies without content-length before reading all chunks and skips JSON.parse', async () => {
    let chunksPulled = 0;
    const oneMiB = new Uint8Array(1024 * 1024).fill(97);
    const makeOversizedResponse = () => new Response(new ReadableStream({
      pull(controller) {
        chunksPulled++;
        if (chunksPulled <= 4) {
          controller.enqueue(oneMiB);
        } else {
          controller.close();
        }
      }
    }));

    const textOut = await readResponseTextWithByteLimit(makeOversizedResponse(), 2 * 1024 * 1024);
    assert.equal(textOut, null);
    assert.ok(chunksPulled <= 3, `Expected reader to cancel by 3rd chunk, got ${chunksPulled}`);

    // Verify fetchScraperStreams rejects >2MB chunked stream without calling JSON.parse
    chunksPulled = 0;
    const origFetch = globalThis.fetch;
    const origParse = JSON.parse;
    let parseCalls = 0;
    try {
      globalThis.fetch = async () => makeOversizedResponse();
      JSON.parse = (...args) => {
        parseCalls++;
        return origParse(...args);
      };
      const res = await fetchScraperStreams('TestOversized', 'https://example.com/stream/movie/tt0816692.json', 2000);
      assert.equal(res.status, 413);
      assert.equal(res.ok, false);
      assert.equal(res.error, 'Payload too large');
      assert.equal(parseCalls, 0);
    } finally {
      globalThis.fetch = origFetch;
      JSON.parse = origParse;
    }

    // Small valid chunked body still passes through
    const smallRes = new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"streams":[]}'));
        controller.close();
      }
    }));
    assert.equal(await readResponseTextWithByteLimit(smallRes, 2 * 1024 * 1024), '{"streams":[]}');
  });

  it('uses fast path in analyzeStreamLanguageAndDub for neutral unmarked streams across all dub modes', () => {
    const plainTitle = 'Inception.2010.1080p.BluRay.x264-GROUP\n💾 2.4 GB';
    const dDefault = analyzeStreamLanguageAndDub(plainTitle, 'en', 'dub_or_orig');
    assert.equal(dDefault.langScoreDelta, 1200);
    assert.equal(dDefault.langKey, 'en_std');
    assert.equal(dDefault.langBadge, '🗣️ EN / Standard');
    assert.equal(dDefault.isNeutralUnmarked, true);

    const dDubFirst = analyzeStreamLanguageAndDub(plainTitle, 'en', 'dub_first');
    assert.equal(dDubFirst.langScoreDelta, 900);

    const dSubOrig = analyzeStreamLanguageAndDub(plainTitle, 'en', 'sub_orig');
    assert.equal(dSubOrig.langScoreDelta, 1350);

    const dAny = analyzeStreamLanguageAndDub(plainTitle, 'any', 'dub_or_orig');
    assert.equal(dAny.langScoreDelta, 0);
    assert.equal(dAny.langKey, 'any_std');
    assert.equal(dAny.langBadge, '🌐 Global Release');
    assert.equal(dAny.isNeutralUnmarked, true);
  });

  it('gates inline subtitle fetch strictly to subMode === signs_only', () => {
    assert.equal(shouldFetchInlineSubtitles('signs_only'), true);
    assert.equal(shouldFetchInlineSubtitles('all'), false);
    assert.equal(shouldFetchInlineSubtitles(''), false);
    assert.equal(shouldFetchInlineSubtitles(undefined), false);
  });
});

describe('HTTP Handlers & Security Headers (handleFetch)', () => {
  it('serves /configure with security headers, escaped feedback, TMDB key field, and 180+ language selector', async () => {
    const res = await handleFetch(new Request('https://example.com/configure'));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.match(res.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);

    const html = await res.text();
    assert.match(html, /escHtml\(fb\.message\)/);
    assert.match(html, /id="subsource-apikey-input"/);
    assert.match(html, /id="tmdb-apikey-input"/);
    assert.match(html, /id="reinstall-notice"/);
    assert.match(html, /value="ta"/);
    assert.match(html, /loadFeedbackFromApi/);
  });

  it('extracts deflated SRT from ZIP buffers, accepts raw SRT, and rejects oversized ZIP entries', () => {
    const sampleSrt = '1\r\n00:00:01,000 --> 00:00:03,000\r\nவணக்கம் நண்பா\r\n';
    const zipBuf = buildTestZip('Tamil.Subs.srt', sampleSrt);
    assert.equal(extractSrtFromZipBuffer(zipBuf), sampleSrt);
    assert.equal(extractSrtFromZipBuffer(Buffer.from(sampleSrt, 'utf8')), sampleSrt);

    const oversizedZip = buildTestZip('bomb.srt', sampleSrt, 5 * 1024 * 1024);
    assert.equal(extractSrtFromZipBuffer(oversizedZip), null);
  });

  it('requires subsourceApiKey on /api/subsource-srt/ and marks response private, no-store', async () => {
    const res = await handleFetch(new Request('https://example.com/api/subsource-srt/12345.srt'));
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('cache-control'), 'private, no-store, max-age=0');
    const body = await res.json();
    assert.equal(body.error, 'SubSource API key required');
  });

  it('marks Real-Debrid /stream/ responses as private, no-store, max-age=0', async () => {
    const rdSeg = encodeCfg({ realDebrid: 'FAKE_RD_TOKEN_123456', region: 'IN' });
    const res = await handleFetch(new Request(`https://example.com/${rdSeg}/stream/channel/tv:in_ndtv_24x7.json`));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'private, no-store, max-age=0');
  });

  it('omits raw client hashes from /api/stats recentActivity and protects /api/health errors', async () => {
    const statsRes = await handleFetch(new Request('https://example.com/api/stats'));
    assert.equal(statsRes.status, 200);
    const stats = await statsRes.json();
    assert.ok(Array.isArray(stats.recentActivity));
    for (const item of stats.recentActivity) {
      assert.equal('client' in item, false);
    }

    const healthRes = await handleFetch(new Request('https://example.com/api/health'));
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    const health = await healthRes.json();
    assert.equal('lastError' in health, false);
  });

  it('returns generic 400 error on malformed POST /api/feedback JSON', async () => {
    const res = await handleFetch(new Request('https://example.com/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json'
    }));
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, 'Invalid feedback submission.');
  });
});
