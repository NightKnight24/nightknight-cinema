// NightKnight Cinema — Intelligent Stremio Addon
// Created by NightKnight
// Powered by The Movie Database (TMDb), Cinemeta & Intelligent Stream Speed Ranking
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { AsyncLocalStorage } from 'node:async_hooks';
import { fileURLToPath } from 'node:url';

const __filename = (typeof import.meta !== 'undefined' && import.meta.url && import.meta.url.startsWith('file:'))
  ? fileURLToPath(import.meta.url)
  : '/app/server.js';
const __dirname = path.dirname(__filename);
const CONFIG_PATH = path.join(__dirname, 'config.json');

const TMDB_API_KEY = process.env.TMDB_API_KEY || '3157bd6dacbc3a653ae2e5a3b19beb20';
const TMDB_KEY_STORE = new AsyncLocalStorage();
const IS_CLOUDFLARE_WORKER = typeof globalThis.navigator !== 'undefined' && globalThis.navigator.userAgent === 'Cloudflare-Workers';
const PORT = process.env.PORT || 7000;
const HOST = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');

const ADDON_VERSION = '2.1.0';

// Load server-wide DEFAULTS (read-only). Per-user settings live in the install URL, never on the server.
function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const content = fs.readFileSync(CONFIG_PATH, 'utf-8');
      return JSON.parse(content);
    }
  } catch (e) {
    console.error('Error reading config.json:', e.message);
  }
  return {
    upstreamScraper: 'https://torrentio.strem.fun',
    filterHighBufferRisk: false,
    defaultRegion: 'GB'
  };
}

const APP_CONFIG = loadConfig();

// Regions supported for "where to watch" (BYOA) and streaming hub catalogs
const REGIONS = {
  GB: 'United Kingdom',
  US: 'United States',
  IE: 'Ireland',
  CA: 'Canada',
  AU: 'Australia',
  IN: 'India',
  DE: 'Germany',
  FR: 'France',
  ES: 'Spain',
  IT: 'Italy',
  NL: 'Netherlands',
  BR: 'Brazil',
  MX: 'Mexico',
  ALL: 'Global (All Countries)'
};

const GENRE_SCHEDULE_TEMPLATES = {
  news: [
    { time: '00:00', title: 'Overnight World Briefing', desc: 'Breaking headlines, overnight international developments & weather.' },
    { time: '04:00', title: 'Early Edition Live', desc: 'Morning newspapers review, global markets & live desk reports.' },
    { time: '06:00', title: 'Breakfast Live', desc: 'Live morning news, political interviews & commuter headlines.' },
    { time: '09:00', title: 'Morning Newsroom', desc: 'Continuous live journalism, field correspondents & analysis.' },
    { time: '12:00', title: 'Midday Live & Business', desc: 'Midday national briefing, stock markets & global stories.' },
    { time: '15:00', title: 'Afternoon World Desk', desc: 'Live breaking coverage, international affairs & press briefings.' },
    { time: '18:00', title: 'Evening NewsHour', desc: 'Flagship evening broadcast with special investigative reports.' },
    { time: '20:00', title: 'Primetime Debate & Analysis', desc: 'In-depth panel discussions on top national and global stories.' },
    { time: '22:00', title: 'News at Ten & Tonight', desc: 'Late evening full summary and tomorrow’s front pages.' }
  ],
  sports: [
    { time: '00:00', title: 'Overnight Championship Replay', desc: 'Full match and event replay from top international competitions.' },
    { time: '06:00', title: 'Morning SportsCenter', desc: 'Overnight scores, transfer wire & game-day injury updates.' },
    { time: '09:00', title: 'Pre-Match Build-Up', desc: 'Live tactical previews, team news & pundit predictions.' },
    { time: '12:00', title: 'Midday Live Action', desc: 'Live sporting coverage, fixtures & real-time pitchside updates.' },
    { time: '15:00', title: 'Afternoon Tournament Coverage', desc: 'Live multi-event broadcast and championship qualifiers.' },
    { time: '18:00', title: 'Goals, Highlights & Analysis', desc: 'Every decisive play broken down with expert studio commentary.' },
    { time: '20:00', title: 'Primetime Main Event Live', desc: 'Headline evening fixture and live arena broadcast.' },
    { time: '22:30', title: 'Late Night Post-Game Show', desc: 'Manager reaction, dressing room interviews & league table breakdown.' }
  ],
  movies: [
    { time: '00:00', title: 'Midnight Cult Feature', desc: 'Uncut late-night thriller and cult cinema showcase.' },
    { time: '03:00', title: 'Late Night Noir', desc: 'Classic mystery and suspense double-bill.' },
    { time: '06:00', title: 'Early Morning Matinee', desc: 'Feel-good cinema and adventure classics to start the day.' },
    { time: '09:00', title: 'Morning Family Feature', desc: 'All-ages adventure and comedy movie presentation.' },
    { time: '12:00', title: 'Noon Action Showcase', desc: 'High-octane action, crime & western double feature.' },
    { time: '15:00', title: 'Afternoon Drama Feature', desc: 'Critically acclaimed drama and historical biopic.' },
    { time: '18:00', title: 'Early Evening Thriller', desc: 'Suspense and edge-of-your-seat primetime warm-up.' },
    { time: '20:00', title: 'Primetime Movie Event', desc: 'Headline evening blockbuster and fan-favorite cinema.' },
    { time: '22:15', title: 'Late Feature Presentation', desc: 'Horror, sci-fi or action late-night feature film.' }
  ],
  music: [
    { time: '00:00', title: 'Midnight Chill & Ambient Mix', desc: 'Uninterrupted late-night acoustic, lo-fi & downtempo hits.' },
    { time: '06:00', title: 'Breakfast Feel-Good Hits', desc: 'Upbeat chart toppers and morning anthems to energize your day.' },
    { time: '10:00', title: 'Daytime Non-Stop Chart', desc: 'Fresh hits, trending singles & throwback favorites.' },
    { time: '13:00', title: 'Afternoon Throwback Rewind', desc: 'Iconic 90s, 00s & 10s hits back-to-back.' },
    { time: '16:00', title: 'Drivetime Anthems Live', desc: 'High-energy pop, hip-hop & dance tracks for the commute.' },
    { time: '19:00', title: 'Evening Live Lounge', desc: 'Live sessions, artist spotlights & acoustic performances.' },
    { time: '21:00', title: 'Night Club & Dance Session', desc: 'Non-stop DJ mixes and party anthems into the night.' }
  ],
  kids: [
    { time: '00:00', title: 'Bedtime Classics & Lullabies', desc: 'Gentle animated shorts for peaceful late-night viewing.' },
    { time: '06:00', title: 'Early Risers Cartoons', desc: 'Classic animated comedies and colorful adventures.' },
    { time: '09:00', title: 'Preschool Playtime', desc: 'Educational stories, songs & friendly characters.' },
    { time: '12:00', title: 'Midday Animated Adventures', desc: 'Action-packed superhero and fantasy episodes.' },
    { time: '15:00', title: 'After School Favorites', desc: 'Popular animated series marathon and comedy specials.' },
    { time: '18:00', title: 'Family Animation Hour', desc: 'Wholesome animated specials for parents and kids together.' },
    { time: '20:00', title: 'Evening Cartoon Showcase', desc: 'Fan-favorite episodes before bedtime.' }
  ],
  documentary: [
    { time: '00:00', title: 'Deep Space Frontiers', desc: 'Exploring galaxies, exoplanets & cosmic mysteries.' },
    { time: '06:00', title: 'Dawn of History', desc: 'Ancient civilizations and archaeological discoveries.' },
    { time: '09:00', title: 'Wild Planet Earth', desc: 'Ultra-HD wildlife cinematography across oceans and jungles.' },
    { time: '12:00', title: 'Mega Engineering', desc: 'Inside the world’s most ambitious bridges, rockets & cities.' },
    { time: '15:00', title: 'Secret History Files', desc: 'Declassified archives and untold 20th-century stories.' },
    { time: '18:00', title: 'Nature & Ocean Mysteries', desc: 'Deep-sea expeditions and endangered ecosystems.' },
    { time: '20:00', title: 'Primetime Investigation', desc: 'Feature documentary exploring science, crime & culture.' },
    { time: '22:00', title: 'Frontiers of Technology', desc: 'AI, robotics & the future of human exploration.' }
  ],
  entertainment: [
    { time: '00:00', title: 'Overnight Encore', desc: 'Best highlights, comedy & viral moments replayed overnight.' },
    { time: '06:00', title: 'Morning Variety & Lifestyle', desc: 'Cooking, home design & morning entertainment magazine.' },
    { time: '09:00', title: 'Daytime Talk & Culture', desc: 'Celebrity interviews, trends & live studio conversations.' },
    { time: '12:00', title: 'Midday Reality Showcase', desc: 'Back-to-back competition, talent & travel episodes.' },
    { time: '15:00', title: 'Afternoon Game Show Hour', desc: 'Fast-paced trivia, studio games & big prizes.' },
    { time: '18:00', title: 'Early Evening Magazine', desc: 'Daily culture roundup, pop news & comedy sketches.' },
    { time: '20:00', title: 'Primetime Special Event', desc: 'Flagship evening drama, reality finale or variety special.' },
    { time: '22:00', title: 'Late Night Comedy & Talk', desc: 'Stand-up, monologue & celebrity guests live.' }
  ]
};

// -------------------------------------------------------------
// REGIONAL LIVE TV CHANNELS (100% Legal, Unencrypted & DRM-Free)
// Filtered dynamically by user's selected region.
// -------------------------------------------------------------
const REGIONAL_CHANNELS = {
  GB: [
    {
      id: 'tv:gb_gbnews',
      name: 'GB News HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/united-kingdom/gb-news-uk.png',
      background: 'https://images.unsplash.com/photo-1585829365295-ab7cd400c167?w=1280&q=80',
      genres: ['News & Info', 'United Kingdom', 'Live TV'],
      streamUrl: 'https://amg01076-lightningintern-gbnewsau-samsungau-et7fz.amagi.tv/playlist/amg01076-lightningintern-gbnewsau-samsungau/playlist.m3u8',
      summary: '24/7 UK national television news, opinion, and analysis channel featuring debate and current affairs.',
      network: 'GB News',
      guideSchedule: [
        { time: '06:00', title: 'Breakfast with Eamonn & Isabel', desc: 'Kickstart your morning with news, debate, weather and entertainment.' },
        { time: '09:30', title: "Britain's Newsroom", desc: 'Top national stories, politics, and consumer issues with live interviews.' },
        { time: '12:00', title: 'Live Desk UK', desc: 'Breaking news coverage from London and Westminster.' },
        { time: '15:00', title: 'The Afternoon Edition', desc: 'Panel analysis, economic updates, and cultural perspectives.' },
        { time: '18:00', title: 'Dewbs & Co.', desc: 'Bold opinion and lively debate on the day’s biggest controversies.' },
        { time: '19:00', title: 'State of the Nation', desc: 'In-depth political scrutiny and interviews with MPs.' },
        { time: '20:00', title: 'Farage at Eight', desc: 'Hard-hitting political commentary and viewer interaction.' },
        { time: '21:00', title: 'Patrick Christys Tonight', desc: 'Late night discussion, exclusive interviews, and public reaction.' },
        { time: '23:00', title: 'Headliners & Overnight News', desc: 'Comedians review the next morning papers and overnight bulletins.' }
      ]
    },
    {
      id: 'tv:gb_great_movies',
      name: 'GREAT! Movies HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/united-kingdom/great-movies-uk.png',
      background: 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=1280&q=80',
      genres: ['Entertainment', 'Movies & Drama', 'Live TV'],
      streamUrl: 'https://amg01753-narrativeuk-amg01753c3-lg-gb-1833.playouts.now.amagi.tv/playlist/amg01753-narrativeuk-greatmovies-lggb/playlist.m3u8',
      summary: 'The UK home of movie entertainment, showcasing Hollywood blockbusters, action hits, thrillers and award-winning dramas.',
      network: 'GREAT! movies',
      guideSchedule: [
        { time: '07:00', title: 'Morning Cinema Matinee', desc: 'Classic adventure and family drama to start the day.' },
        { time: '11:00', title: 'Action Showcase', desc: 'High-octane Hollywood thrills and detective mysteries.' },
        { time: '14:30', title: 'Afternoon Movie Spotlight', desc: 'Critically acclaimed dramas and heartwarming stories.' },
        { time: '18:00', title: 'Prime Time Feature Presentation', desc: 'Star-studded Hollywood blockbuster movie.' },
        { time: '21:00', title: 'GREAT! Nightcap Thriller', desc: 'Pulse-pounding crime, suspense, and thriller cinema.' },
        { time: '23:30', title: 'Late Night Cult Cinema', desc: 'Cult favorites, sci-fi, and midnight movies.' }
      ]
    },
    {
      id: 'tv:gb_great_romance',
      name: 'GREAT! Romance & Drama HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/united-kingdom/great-romance-uk.png',
      background: 'https://images.unsplash.com/photo-1518199266791-5375a83190b7?w=1280&q=80',
      genres: ['Entertainment', 'Movies & Drama', 'Live TV'],
      streamUrl: 'https://amg01753-narrativeuk-amg01753c2-lg-gb-1832.playouts.now.amagi.tv/playlist/amg01753-narrativeuk-greatchristmas-lggb/playlist.m3u8',
      summary: 'Heartwarming stories, romantic comedies, modern romances, and touching dramatic feature films.',
      network: 'GREAT! romance',
      guideSchedule: [
        { time: '08:00', title: 'Morning Romance', desc: 'Uplifting romantic comedies and feel-good stories.' },
        { time: '12:00', title: 'Midday Drama Showcase', desc: 'Emotionally gripping feature-length dramas.' },
        { time: '16:00', title: 'Love & Laughter Matinee', desc: 'Delightful romantic mix of humor and heart.' },
        { time: '19:00', title: 'Prime Romance Premiere', desc: 'Premiere romantic feature film with stellar cast.' },
        { time: '21:30', title: 'Heartfelt Evening Film', desc: 'Classic relationship dramas and inspirational journeys.' }
      ]
    },
    {
      id: 'tv:gb_cnbc_uk',
      name: 'CNBC UK & Europe HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/united-states/cnbc-us.png',
      background: 'https://images.unsplash.com/photo-1611974789855-9c2a0a7236a3?w=1280&q=80',
      genres: ['News & Info', 'United Kingdom', 'Live TV'],
      streamUrl: 'https://amg01079-nbcuuk-amg01079c2-samsung-gb-1258.playouts.now.amagi.tv/playlist.m3u8',
      summary: 'Real-time financial markets, global business headlines, stock market movements, and economic analysis direct from London.',
      network: 'CNBC',
      guideSchedule: [
        { time: '06:00', title: 'Capital Connection', desc: 'Connecting the trading day from Asia to Europe.' },
        { time: '07:00', title: 'Squawk Box Europe', desc: 'The flagship European pre-market business news show.' },
        { time: '10:00', title: 'Street Signs Europe', desc: 'Tracking European stocks, currencies, and bonds.' },
        { time: '12:00', title: 'Worldwide Exchange', desc: 'Global economic overview before the US market open.' },
        { time: '14:00', title: 'Squawk on the Street', desc: 'Live from the New York Stock Exchange floor.' },
        { time: '17:00', title: 'Closing Bell Europe', desc: 'Wrap-up of the day’s European market trading session.' },
        { time: '19:00', title: 'Fast Money & Mad Money', desc: 'Actionable stock ideas and Wall Street analysis.' },
        { time: '22:00', title: 'Overnight Global Markets', desc: 'Asian market previews and overnight futures.' }
      ]
    },
    {
      id: 'tv:gb_dw_english',
      name: 'DW English HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/international/dw-english-int.png',
      background: 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=1280&q=80',
      genres: ['News & Info', 'Culture & Docs', 'Live TV'],
      streamUrl: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8',
      summary: 'International news and in-depth documentaries covering European politics, culture, climate, and world events.',
      network: 'DW',
      guideSchedule: [
        { time: '07:00', title: 'DW News Asia-Europe', desc: 'International headlines and live correspondents.' },
        { time: '10:00', title: 'Global 3000: The Globalization Program', desc: 'Exploring the impact of globalization on society.' },
        { time: '13:00', title: 'DW News Live', desc: 'Comprehensive global news and investigative reporting.' },
        { time: '16:00', title: 'Eco Africa & Shift Tech', desc: 'Innovative sustainability and technological advances.' },
        { time: '19:00', title: 'DW News at Seven', desc: 'Prime European perspectives on global affairs.' },
        { time: '21:00', title: 'Documentary: European Horizons', desc: 'Award-winning investigative documentaries.' }
      ]
    },
    {
      id: 'tv:gb_redbull',
      name: 'Red Bull TV HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/international/red-bull-tv-int.png',
      background: 'https://images.unsplash.com/photo-1530549387789-4c1017266635?w=1280&q=80',
      genres: ['Sports & Action', 'Culture & Docs', 'Live TV'],
      streamUrl: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
      summary: 'Action sports, extreme events, music festivals, live downhill racing, Formula 1 documentaries, and global adventure.',
      network: 'Red Bull TV',
      guideSchedule: [
        { time: '08:00', title: 'Morning Shred: Surf & Snow', desc: 'Epic waves and mountain freeride action from around the globe.' },
        { time: '12:00', title: 'UCI Mountain Bike World Cup Rewind', desc: 'Downhill mountain bike finals and highlights.' },
        { time: '15:00', title: 'F1 & Rally Motorsports Access', desc: 'Behind the scenes with championship racing teams.' },
        { time: '18:00', title: 'Red Bull Rampage: Extreme Freeride', desc: 'Legendary cliffs and desert drops in Utah.' },
        { time: '21:00', title: 'The Way of the Wildcard (Documentary)', desc: 'Inspiring journey of unconventional athletes.' }
      ]
    },
    {
      id: 'tv:gb_nasa',
      name: 'NASA & Space Live HD (ISS 1080p)',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/united-states/nasa-tv-globe-logo-us.png',
      background: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=1280&q=80',
      genres: ['Culture & Docs', 'FAST & Classic TV', 'Live TV'],
      streamUrl: 'https://linear-1224.frequency.stream/dist/lg-uk/1224/hls/master/playlist.m3u8',
      summary: 'Live 1080p orbital broadcasts from space cameras aboard the International Space Station, real-time Earth views, rocket launches, and deep space exploration.',
      network: 'Space Live / ISS',
      guideSchedule: [
        { time: '08:00', title: 'ISS Live Orbit: High Definition Earth Views', desc: 'Streaming real-time HD views of Earth from the space station.' },
        { time: '11:00', title: 'Space Station Crew Operations', desc: 'Astronauts conduct microgravity experiments aboard the ISS.' },
        { time: '14:00', title: 'Orbital Sunrise & Telemetry Feed', desc: 'Live orbital tracking across continents and oceans.' },
        { time: '17:00', title: 'Lunar & Deep Space Mission Update', desc: 'Humanity returns to the Moon: hardware tests and launch highlights.' },
        { time: '20:00', title: 'Cosmic Journeys: Mars & Beyond', desc: 'Robotic exploration across the solar system.' }
      ]
    },
    {
      id: 'tv:gb_xite_hits',
      name: 'XITE Hits UK HD',
      logo: 'https://cdn-icons-png.flaticon.com/512/3844/3844724.png',
      background: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=1280&q=80',
      genres: ['Music & Entertainment', 'United Kingdom', 'Live TV'],
      streamUrl: 'https://amg01243-xitenetworksint-hitsuk-samsunguk-mvovq.amagi.tv/playlist/amg01243-xitenetworksint-hitsuk-samsunguk/playlist.m3u8',
      summary: '24/7 non-stop UK Top 40 chart hits, music videos, artist spotlights, and trending pop, urban and electronic tracks.',
      network: 'XITE Networks',
      guideSchedule: [
        { time: '06:00', title: 'Morning Hitlist UK', desc: 'Kickstart your morning with the biggest current UK chart toppers.' },
        { time: '10:00', title: 'Top 20 Countdown', desc: 'The definitive countdown of the UK’s most streamed songs this week.' },
        { time: '14:00', title: 'Fresh Finds & Pop Anthems', desc: 'Hot new releases and global superstar video premieres.' },
        { time: '18:00', title: 'Non-Stop Dance & Urban Hits', desc: 'High energy dancefloor tracks, UK rap, and electronic bangers.' },
        { time: '22:00', title: 'Late Night Chill & Unplugged', desc: 'Smooth R&B, acoustic live sessions, and midnight grooves.' }
      ]
    },
    {
      id: 'tv:gb_capital_fm',
      name: 'Capital FM UK (Live Radio)',
      logo: 'https://cdn-icons-png.flaticon.com/512/3075/3075908.png',
      background: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=1280&q=80',
      genres: ['Radio & Music', 'United Kingdom', 'Live TV'],
      streamUrl: 'https://media-ssl.musicradio.com/CapitalUK',
      summary: 'The UK’s No.1 Hit Music Station broadcasting live from Leicester Square, London with the hottest artists and chart countdowns.',
      network: 'Global Media',
      guideSchedule: [
        { time: '06:00', title: 'Capital Breakfast', desc: 'Wake up with the biggest guests, celebrity interviews, and huge hits.' },
        { time: '10:00', title: 'Capital Midmornings', desc: 'Back-to-back anthems and trending pop chart tracks.' },
        { time: '13:00', title: 'Capital Workday Hitlist', desc: 'Powering your afternoon with non-stop chart music.' },
        { time: '16:00', title: 'The Capital Drivetime Show', desc: 'London and UK drive with fresh releases and high-energy music.' },
        { time: '19:00', title: 'The Official Big Top 40', desc: 'The UK’s most played and streamed countdown.' },
        { time: '22:00', title: 'The Capital Late Show & Mixes', desc: 'Non-stop DJ mixes, party anthems, and club bangers.' }
      ]
    },
    {
      id: 'tv:gb_heart_uk',
      name: 'Heart UK (Live Radio)',
      logo: 'https://cdn-icons-png.flaticon.com/512/4430/4430494.png',
      background: 'https://images.unsplash.com/photo-1518199266791-5375a83190b7?w=1280&q=80',
      genres: ['Radio & Music', 'United Kingdom', 'Live TV'],
      streamUrl: 'https://media-ssl.musicradio.com/HeartUK',
      summary: 'Turn up the feel good! The UK’s biggest commercial radio network playing feel-good favorites from the 90s, 00s, and today.',
      network: 'Global Media',
      guideSchedule: [
        { time: '06:30', title: 'Heart Breakfast with Jamie & Amanda', desc: 'Hilarious games, big celebrity guests, and feel-good hits.' },
        { time: '10:00', title: 'More Music Workday', desc: 'Non-stop feel good favorites while you work.' },
        { time: '16:00', title: 'Heart Drivetime', desc: 'The easiest way home with uplifting 90s, 00s, and current hits.' },
        { time: '19:00', title: 'Heart Club Classics', desc: 'The biggest floorfillers, dance anthems, and party tracks of all time.' },
        { time: '22:00', title: 'Late Night Heart Chill', desc: 'Relaxing love songs and acoustic pop melodies.' }
      ]
    }
  ],
  US: [
    {
      id: 'tv:us_abc_live',
      name: 'ABC News Live HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/united-states/abc-news-hz-us.png',
      background: 'https://images.unsplash.com/photo-1585829365295-ab7cd400c167?w=1280&q=80',
      genres: ['News & Info', 'United States', 'Live TV'],
      streamUrl: 'https://amg01942-amg01942c6-stirr-us-10178.playouts.now.amagi.tv/playlist.m3u8',
      summary: '24/7 streaming news channel from ABC News featuring live breaking news, context, in-depth analysis, and award-winning journalism.',
      network: 'ABC News',
      guideSchedule: [
        { time: '07:00', title: 'ABC News Live Morning', desc: 'The morning’s top stories, national weather, and market preview.' },
        { time: '09:00', title: 'The Breakdown with Linsey Davis', desc: 'Contextual analysis of the biggest legal and political stories.' },
        { time: '12:00', title: 'Midday Briefing', desc: 'Live correspondents reporting on fast-breaking events.' },
        { time: '15:00', title: 'Your Voice Your Vote: Washington Watch', desc: 'Congressional updates, White House briefings, and policy debate.' },
        { time: '19:00', title: 'ABC News Live Prime', desc: 'The flagship evening newscast with anchor Linsey Davis.' },
        { time: '21:00', title: 'Nightline Focus', desc: 'Deep dive investigative reporting and human interest features.' }
      ]
    },
    {
      id: 'tv:us_nasa',
      name: 'NASA & Space Live HD (ISS 1080p)',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/united-states/nasa-tv-globe-logo-us.png',
      background: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=1280&q=80',
      genres: ['Culture & Docs', 'FAST & Classic TV', 'Live TV'],
      streamUrl: 'https://linear-1224.frequency.stream/dist/lg-uk/1224/hls/master/playlist.m3u8',
      summary: 'Live 1080p orbital broadcasts from space cameras aboard the International Space Station, real-time Earth views, rocket launches, and deep space exploration.',
      network: 'Space Live / ISS',
      guideSchedule: [
        { time: '08:00', title: 'ISS Live Orbit: High Definition Earth Views', desc: 'Streaming real-time HD views of Earth from the space station.' },
        { time: '11:00', title: 'Space Station Crew Operations', desc: 'Astronauts conduct microgravity experiments aboard the ISS.' },
        { time: '14:00', title: 'Orbital Sunrise & Telemetry Feed', desc: 'Live orbital tracking across continents and oceans.' },
        { time: '17:00', title: 'Lunar & Deep Space Mission Update', desc: 'Humanity returns to the Moon: hardware tests and launch highlights.' },
        { time: '20:00', title: 'Cosmic Journeys: Mars & Beyond', desc: 'Robotic exploration across the solar system.' }
      ]
    },
    {
      id: 'tv:us_redbull',
      name: 'Red Bull TV HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/international/red-bull-tv-int.png',
      background: 'https://images.unsplash.com/photo-1530549387789-4c1017266635?w=1280&q=80',
      genres: ['Sports & Action', 'Culture & Docs', 'Live TV'],
      streamUrl: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
      summary: 'Extreme action sports, live world cup events, motorsports, skateboarding, surfing, and original adventure documentaries.',
      network: 'Red Bull TV',
      guideSchedule: [
        { time: '08:00', title: 'Morning Shred: Surf & Snow', desc: 'Epic waves and mountain freeride action from around the globe.' },
        { time: '12:00', title: 'UCI Mountain Bike World Cup Rewind', desc: 'Downhill mountain bike finals and highlights.' },
        { time: '15:00', title: 'F1 & Rally Motorsports Access', desc: 'Behind the scenes with championship racing teams.' },
        { time: '18:00', title: 'Red Bull Rampage: Extreme Freeride', desc: 'Legendary cliffs and desert drops in Utah.' },
        { time: '21:00', title: 'The Way of the Wildcard (Documentary)', desc: 'Inspiring journey of unconventional athletes.' }
      ]
    },
    {
      id: 'tv:us_dw',
      name: 'DW News Live US HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/international/dw-english-int.png',
      background: 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=1280&q=80',
      genres: ['News & Info', 'Culture & Docs', 'Live TV'],
      streamUrl: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8',
      summary: 'Global 24/7 news broadcaster providing international perspective, geopolitical context, and investigative features.',
      network: 'DW',
      guideSchedule: [
        { time: '07:00', title: 'DW News Asia-Europe', desc: 'International headlines and live correspondents.' },
        { time: '10:00', title: 'Global 3000: The Globalization Program', desc: 'Exploring the impact of globalization on society.' },
        { time: '13:00', title: 'DW News Live', desc: 'Comprehensive global news and investigative reporting.' },
        { time: '16:00', title: 'Eco Africa & Shift Tech', desc: 'Innovative sustainability and technological advances.' },
        { time: '19:00', title: 'DW News at Seven', desc: 'Prime European perspectives on global affairs.' },
        { time: '21:00', title: 'Documentary: European Horizons', desc: 'Award-winning investigative documentaries.' }
      ]
    },
    {
      id: 'tv:us_classic_movies',
      name: '30A Classic Movie Channel',
      logo: 'https://cdn-icons-png.flaticon.com/512/2503/2503508.png',
      background: 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=1280&q=80',
      genres: ['Entertainment', 'FAST & Classic TV', 'Live TV'],
      streamUrl: 'https://30a-tv.com/feeds/pzaz/30atvmovies.m3u8',
      summary: '24/7 vintage Hollywood cinema: Golden Age screwball comedies, film noir, westerns, and vintage sci-fi.',
      network: '30A TV',
      guideSchedule: [
        { time: '08:00', title: 'Morning Matinee Comedy', desc: 'Classic screwball and slapstick comedies from the golden era.' },
        { time: '12:00', title: 'Classic Westerns on High Noon', desc: 'Cowboys, outlaws, and showdowns of the American frontier.' },
        { time: '16:00', title: 'Vintage Mystery Hour', desc: 'Detectives, noir whodunits, and crime capers.' },
        { time: '20:00', title: 'Prime Classic Hollywood Feature', desc: 'Unforgettable cinema legends in iconic roles.' },
        { time: '23:00', title: 'Creature Feature Midnight Movie', desc: 'Retro monster and sci-fi drive-in classics.' }
      ]
    },
    {
      id: 'tv:us_california_music',
      name: 'California Music Channel (CMC HD)',
      logo: 'https://cdn-icons-png.flaticon.com/512/3844/3844724.png',
      background: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=1280&q=80',
      genres: ['Music & Entertainment', 'United States', 'Live TV'],
      streamUrl: 'https://cmc-cmctv-cineverse.amagi.tv/playlist.m3u8',
      summary: 'America’s premier independent music video network broadcasting Billboard Hot 100 hits, pop, hip-hop, and superstar music videos.',
      network: 'CMC Broadcasting',
      guideSchedule: [
        { time: '07:00', title: 'Morning Music Wake Up', desc: 'Fresh video releases and upbeat American Hot 100 hits.' },
        { time: '11:00', title: 'Billboard Pop Countdown', desc: 'The hottest charting pop and urban music videos in the US.' },
        { time: '15:00', title: 'Afternoon Beats & Hip-Hop', desc: 'Premier hip-hop, R&B, and crossover chartbusters.' },
        { time: '19:00', title: 'Prime Time Video Vault', desc: 'Star-studded video premieres and exclusive artist interviews.' },
        { time: '22:00', title: 'Late Night Grooves', desc: 'Alternative, electronic, and late-night music cinema.' }
      ]
    },
    {
      id: 'tv:us_livexlive',
      name: 'LiveOne Concerts HD (LIVExLIVE)',
      logo: 'https://cdn-icons-png.flaticon.com/512/2995/2995101.png',
      background: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=1280&q=80',
      genres: ['Music & Entertainment', 'United States', 'Live TV'],
      streamUrl: 'https://livestream.liveone.com/lc1/p1.m3u8',
      summary: '24/7 global music and live entertainment network featuring live festival broadcasts, stadium concerts, and backstage artist interviews.',
      network: 'LiveOne',
      guideSchedule: [
        { time: '08:00', title: 'Festival Rewind: Summer Stage', desc: 'Epic live music festival performances and crowd highlights.' },
        { time: '12:00', title: 'LiveOne Artist Spotlight', desc: 'Acoustic sessions, intimate gigs, and career-spanning retrospectives.' },
        { time: '16:00', title: 'Global Concert Series', desc: 'Full length live arena concerts from world-touring musicians.' },
        { time: '20:00', title: 'LiveOne Prime Live Showcase', desc: 'Headline festival sets and major arena tour live broadcasts.' },
        { time: '23:00', title: 'After Hours Electronic & EDM', desc: 'DJ sets, electronic festival stages, and dance music marathons.' }
      ]
    }
  ],
  CA: [
    {
      id: 'tv:ca_cbc_news',
      name: 'CityNews Vancouver & West HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/canada/city-tv-ca.png',
      background: 'https://images.unsplash.com/photo-1585829365295-ab7cd400c167?w=1280&q=80',
      genres: ['News & Info', 'Canada', 'Live TV'],
      streamUrl: 'https://citynewsregional.akamaized.net/hls/live/1024054/Regional_Live_9/master.m3u8',
      backupUrl: 'https://citynewsregional.akamaized.net/hls/live/1024053/Regional_Live_8/master.m3u8',
      summary: 'Live Canadian breaking news, Pacific & Western Canada coverage, national headlines, weather, and community reporting.',
      network: 'CityNews Canada',
      guideSchedule: [
        { time: '06:00', title: 'Breakfast Television West', desc: 'Comprehensive Canadian morning news with coast-to-coast updates.' },
        { time: '09:00', title: 'CityNews Live Now', desc: 'Real-time breaking stories, market movements, and weather.' },
        { time: '13:00', title: 'Canadian News Today', desc: 'National discussions on healthcare, economy, and culture.' },
        { time: '17:00', title: 'CityNews at 5 & 6', desc: 'Flagship evening regional and national news broadcast.' },
        { time: '21:00', title: 'CityNews Tonight', desc: 'Evening Canadian news wrap, sports, and investigative reports.' }
      ]
    },
    {
      id: 'tv:ca_citynews_toronto',
      name: 'CityNews Toronto HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/canada/city-tv-ca.png',
      background: 'https://images.unsplash.com/photo-1509099836639-18ba1795216d?w=1280&q=80',
      genres: ['News & Info', 'Canada', 'Live TV'],
      streamUrl: 'https://citynewsregional.akamaized.net/hls/live/1024052/Regional_Live_7/master.m3u8',
      summary: 'Toronto and Greater Ontario’s live local news, traffic, weather, sports, and community coverage.',
      network: 'CityNews',
      guideSchedule: [
        { time: '06:00', title: 'Breakfast Television Live', desc: 'GTA’s top morning show with news, weather, and traffic.' },
        { time: '09:00', title: 'CityNews at 9', desc: 'Local breaking news across Toronto and southern Ontario.' },
        { time: '12:00', title: 'CityNews at Noon', desc: 'Midday municipal politics, crime, and weather updates.' },
        { time: '17:00', title: 'CityNews at 5 & 6', desc: 'The comprehensive evening regional broadcast.' },
        { time: '23:00', title: 'CityNews Tonight', desc: 'Late night wrap of local stories and sports.' }
      ]
    },
    {
      id: 'tv:ca_dw',
      name: 'DW English HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/international/dw-english-int.png',
      background: 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=1280&q=80',
      genres: ['News & Info', 'Culture & Docs', 'Live TV'],
      streamUrl: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8',
      summary: 'International news and documentaries covering global politics, technology, climate, and world affairs.',
      network: 'DW',
      guideSchedule: [
        { time: '07:00', title: 'DW News Global', desc: 'International headlines and live correspondents.' },
        { time: '10:00', title: 'Global 3000', desc: 'Exploring the impact of globalization on society.' },
        { time: '13:00', title: 'DW News Live', desc: 'Comprehensive global news and investigative reporting.' },
        { time: '19:00', title: 'DW News Prime', desc: 'International perspectives on global affairs.' },
        { time: '21:00', title: 'DW Documentary', desc: 'Award-winning investigative documentaries.' }
      ]
    },
    {
      id: 'tv:ca_nasa',
      name: 'NASA & Space Live HD (ISS 1080p)',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/united-states/nasa-tv-globe-logo-us.png',
      background: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=1280&q=80',
      genres: ['Culture & Docs', 'FAST & Classic TV', 'Live TV'],
      streamUrl: 'https://linear-1224.frequency.stream/dist/lg-uk/1224/hls/master/playlist.m3u8',
      summary: 'Live 1080p orbital broadcasts from space cameras aboard the International Space Station, real-time Earth views, and astronomical breakthroughs.',
      network: 'Space Live / ISS',
      guideSchedule: [
        { time: '08:00', title: 'ISS Live Orbit: High Definition Earth Views', desc: 'Streaming real-time HD views of Earth from the space station.' },
        { time: '11:00', title: 'Space Station Crew Operations', desc: 'Astronauts conduct microgravity experiments aboard the ISS.' },
        { time: '14:00', title: 'Orbital Sunrise & Telemetry Feed', desc: 'Live orbital tracking across continents and oceans.' },
        { time: '17:00', title: 'Lunar & Deep Space Mission Update', desc: 'Humanity returns to the Moon: hardware tests and launch highlights.' },
        { time: '20:00', title: 'Cosmic Journeys: Mars & Beyond', desc: 'Robotic exploration across the solar system.' }
      ]
    },
    {
      id: 'tv:ca_redbull',
      name: 'Red Bull TV HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/international/red-bull-tv-int.png',
      background: 'https://images.unsplash.com/photo-1530549387789-4c1017266635?w=1280&q=80',
      genres: ['Sports & Action', 'Culture & Docs', 'Live TV'],
      streamUrl: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
      summary: 'Extreme action sports, live world cup events, motorsports, skateboarding, surfing, and original adventure documentaries.',
      network: 'Red Bull TV',
      guideSchedule: [
        { time: '08:00', title: 'Morning Shred: Surf & Snow', desc: 'Epic waves and mountain freeride action from around the globe.' },
        { time: '12:00', title: 'UCI Mountain Bike World Cup Rewind', desc: 'Downhill mountain bike finals and highlights.' },
        { time: '15:00', title: 'F1 & Rally Motorsports Access', desc: 'Behind the scenes with championship racing teams.' },
        { time: '18:00', title: 'Red Bull Rampage: Extreme Freeride', desc: 'Legendary cliffs and desert drops in Utah.' },
        { time: '21:00', title: 'The Way of the Wildcard (Documentary)', desc: 'Inspiring journey of unconventional athletes.' }
      ]
    },
    {
      id: 'tv:ca_qello_concerts',
      name: 'Qello Concerts by Stingray HD',
      logo: 'https://cdn-icons-png.flaticon.com/512/2995/2995101.png',
      background: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=1280&q=80',
      genres: ['Music & Entertainment', 'Canada', 'Live TV'],
      streamUrl: 'https://lotus.stingray.com/manifest/qello-qello001-montreal/samsungtvplus/master.m3u8',
      summary: 'The world’s largest collection of full-length live concert films and music documentaries spanning rock, pop, jazz, and classical legends.',
      network: 'Stingray Group',
      guideSchedule: [
        { time: '08:00', title: 'Legendary Rock Concerts', desc: 'Iconic arena shows from Queen, The Rolling Stones, and Pink Floyd.' },
        { time: '12:00', title: 'Pop Icons Live', desc: 'Spectacular live stadium concerts from Beyoncé, Madonna, and Lady Gaga.' },
        { time: '16:00', title: 'Behind the Music Documentary', desc: 'In-depth music retrospectives and band history films.' },
        { time: '20:00', title: 'Saturday Night Arena Headliner', desc: 'Full length high-definition world tour concert presentations.' },
        { time: '23:00', title: 'Acoustic & Unplugged Sessions', desc: 'Intimate acoustic performances and jazz club live recordings.' }
      ]
    },
    {
      id: 'tv:ca_stingray_rock',
      name: 'Stingray Classic Rock HD',
      logo: 'https://cdn-icons-png.flaticon.com/512/2995/2995111.png',
      background: 'https://images.unsplash.com/photo-1498038432885-c6f3f1b912ee?w=1280&q=80',
      genres: ['Music & Entertainment', 'Canada', 'Live TV'],
      streamUrl: 'https://lotus.stingray.com/manifest/ose-101ads-montreal/samsungtvplus/master.m3u8',
      summary: 'Non-stop classic rock anthems from Canada and around the globe: Rush, The Guess Who, Led Zeppelin, AC/DC, and Fleetwood Mac.',
      network: 'Stingray Group',
      guideSchedule: [
        { time: '07:00', title: 'Morning Rock Anthems', desc: 'High-voltage guitar riffs and legendary rock tracks to start the day.' },
        { time: '11:00', title: 'Canadian Rock Showcase', desc: 'Classic anthems from Rush, Bryan Adams, The Tragically Hip, and Neil Young.' },
        { time: '15:00', title: 'Vinyl Legends Block', desc: 'Album-oriented rock, deep cuts, and 70s psychedelic classics.' },
        { time: '19:00', title: 'Prime Time Rock Stadium Hits', desc: 'The undisputed heavyweights of stadium rock and metal.' },
        { time: '22:30', title: 'Midnight Psychedelic Vault', desc: 'Progressive rock odysseys and late-night blues riffs.' }
      ]
    }
  ],
  AU: [
    {
      id: 'tv:au_abc_news',
      name: 'ABC News Australia HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/australia/abc-news-au.png',
      background: 'https://images.unsplash.com/photo-1506973035872-a4ec16b8e8d9?w=1280&q=80',
      genres: ['News & Info', 'Australia', 'Live TV'],
      streamUrl: 'https://abc-news-dmd-streams-1.akamaized.net/out/v1/701126012d044971b3fa89406a440133/index.m3u8',
      summary: 'Australia’s continuous television news service broadcasting live news bulletins, national politics, and Asia-Pacific regional analysis.',
      network: 'ABC News AU',
      guideSchedule: [
        { time: '06:00', title: 'ABC News Breakfast', desc: 'National news, finance, sport, and weather across Australia.' },
        { time: '09:00', title: 'Mornings with Joe O’Brien', desc: 'Live breaking news and parliamentary question time analysis.' },
        { time: '12:00', title: 'ABC News at Noon', desc: 'The day’s top national and global headlines.' },
        { time: '16:00', title: 'Afternoon Live with Patricia Karvelas', desc: 'Unpacking political developments from Canberra.' },
        { time: '19:00', title: 'ABC 7PM News', desc: 'Flagship national evening bulletin with state coverage.' },
        { time: '21:00', title: 'The World with Beverley O’Connor', desc: 'In-depth international news with a focus on the Indo-Pacific.' }
      ]
    },
    {
      id: 'tv:au_news24',
      name: 'Sky News / News24 Australia HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/australia/sky-news-au.png',
      background: 'https://images.unsplash.com/photo-1523482580672-f109ba8cb9be?w=1280&q=80',
      genres: ['News & Info', 'Australia', 'Live TV'],
      streamUrl: 'https://skynewsau-live-premium.akamaized.net/hls/live/2105299/skynews/live.m3u8',
      summary: '24/7 breaking news and opinion from across Australia, including political analysis, business, and national debate.',
      network: 'Sky News AU',
      guideSchedule: [
        { time: '06:00', title: 'First Edition Australia', desc: 'Early morning political briefing and national headlines.' },
        { time: '09:00', title: 'AM Agenda', desc: 'The morning political agenda live from Parliament House.' },
        { time: '14:00', title: 'Afternoon Agenda', desc: 'Key ministers and commentators debate federal policy.' },
        { time: '18:00', title: 'Credlin', desc: 'Peta Credlin provides sharp political analysis of national affairs.' },
        { time: '20:00', title: 'Paul Murray Live', desc: 'Australia’s popular evening opinion program with guest panels.' }
      ]
    },
    {
      id: 'tv:au_moviesphere',
      name: 'MovieSphere Australia HD',
      logo: 'https://cdn-icons-png.flaticon.com/512/2503/2503508.png',
      background: 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=1280&q=80',
      genres: ['Entertainment', 'Movies & Drama', 'Live TV'],
      streamUrl: 'https://amg00353-lionsgatefilmsi-moviesphereaus-samsungau-7qzhf.amagi.tv/playlist/amg00353-lionsgatefilmsi-moviesphereaus-samsungau/playlist.m3u8',
      summary: 'Hollywood studio movies, hit thrillers, star-studded comedies, and acclaimed dramas streaming 24/7.',
      network: 'MovieSphere',
      guideSchedule: [
        { time: '08:00', title: 'Morning Action Block', desc: 'High adrenaline movies and pulse-pounding adventures.' },
        { time: '12:00', title: 'Midday Drama Showcase', desc: 'Award-winning performances and cinematic stories.' },
        { time: '16:00', title: 'Comedy Matinee', desc: 'Laugh-out-loud Hollywood studio comedies.' },
        { time: '19:30', title: 'MovieSphere Prime Feature', desc: 'Top tier studio blockbuster presentation.' },
        { time: '22:30', title: 'Late Night Thriller Vault', desc: 'Suspenseful psychological and crime thrillers.' }
      ]
    },
    {
      id: 'tv:au_redbull',
      name: 'Red Bull TV HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/international/red-bull-tv-int.png',
      background: 'https://images.unsplash.com/photo-1530549387789-4c1017266635?w=1280&q=80',
      genres: ['Sports & Action', 'Culture & Docs', 'Live TV'],
      streamUrl: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
      summary: 'Extreme action sports, live world cup events, motorsports, surfing, and original adventure documentaries.',
      network: 'Red Bull TV',
      guideSchedule: [
        { time: '08:00', title: 'Morning Shred: Surf & Snow', desc: 'Epic waves and mountain freeride action from around the globe.' },
        { time: '12:00', title: 'UCI Mountain Bike World Cup Rewind', desc: 'Downhill mountain bike finals and highlights.' },
        { time: '15:00', title: 'F1 & Rally Motorsports Access', desc: 'Behind the scenes with championship racing teams.' },
        { time: '18:00', title: 'Red Bull Rampage: Extreme Freeride', desc: 'Legendary cliffs and desert drops in Utah.' },
        { time: '21:00', title: 'The Way of the Wildcard (Documentary)', desc: 'Inspiring journey of unconventional athletes.' }
      ]
    },
    {
      id: 'tv:au_qwest_tv',
      name: 'Qwest TV Australia HD',
      logo: 'https://cdn-icons-png.flaticon.com/512/3844/3844724.png',
      background: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=1280&q=80',
      genres: ['Music & Entertainment', 'Australia', 'Live TV'],
      streamUrl: 'https://samsungau-qwestjazz-samsungtv-zw2jc.amagi.tv/playlist/samsungau-qwestjazz-samsungtv/playlist.m3u8',
      summary: 'Co-founded by legendary producer Quincy Jones: the definitive curated music channel for jazz, soul, funk, blues, and world music.',
      network: 'Qwest TV',
      guideSchedule: [
        { time: '08:00', title: 'Morning Jazz Cafe', desc: 'Cool jazz, bebop, and acoustic piano trios.' },
        { time: '12:00', title: 'Funk & Soul Odyssey', desc: 'Groove-heavy funk, vintage Motown, and modern neo-soul.' },
        { time: '16:00', title: 'World Music Explorer', desc: 'Afrobeat, Latin rhythms, and global acoustic traditions.' },
        { time: '20:00', title: 'Quincy Jones Masters Showcase', desc: 'Iconic live jazz festival concerts from Montreux and Newport.' },
        { time: '23:00', title: 'Midnight Blues & Late Grooves', desc: 'Soul-stirring blues guitar and smoky late-night jazz sessions.' }
      ]
    },
    {
      id: 'tv:au_sbs_popasia',
      name: 'SBS PopAsia (Live Radio)',
      logo: 'https://cdn-icons-png.flaticon.com/512/812/812288.png',
      background: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=1280&q=80',
      genres: ['Radio & Music', 'Australia', 'Live TV'],
      streamUrl: 'https://sbs-ice.streamguys1.com/sbs-popasia',
      summary: 'Australia’s #1 non-stop hit music station for the hottest Asian pop, K-Pop chart toppers, J-Pop, C-Pop, and fresh music news from SBS.',
      network: 'SBS Australia',
      guideSchedule: [
        { time: '06:00', title: 'PopAsia Morning Kickstart', desc: 'Upbeat K-Pop dance hits and latest entertainment updates.' },
        { time: '10:00', title: 'Non-Stop Asia Hits', desc: 'Back-to-back trending chart tracks from Seoul, Tokyo, and Taipei.' },
        { time: '14:00', title: 'PopAsia Top 30 Countdown', desc: 'Australia’s official listener-voted Asian pop countdown.' },
        { time: '18:00', title: 'Club PopAsia Mashups', desc: 'High-energy dance remixes and EDM party tracks.' },
        { time: '22:00', title: 'Late Night Ballads & Chill', desc: 'Soothing K-Drama OSTs, acoustic melodies, and R&B.' }
      ]
    }
  ],
  IE: [
    {
      id: 'tv:ie_sky_news',
      name: 'France 24 & Europe News HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/international/france-24-english-int.png',
      background: 'https://images.unsplash.com/photo-1585829365295-ab7cd400c167?w=1280&q=80',
      genres: ['News & Info', 'Ireland', 'Live TV'],
      streamUrl: 'https://live.france24.com/hls/live/2037218-b/F24_EN_HI_HLS/master_5000.m3u8',
      backupUrl: 'https://dash4.antik.sk/live/test_euronews/playlist.m3u8',
      summary: '24/7 breaking news, comprehensive Irish, European Union, UK and international political coverage, business, and live world event analysis.',
      network: 'France 24 / Euronews',
      guideSchedule: [
        { time: '06:00', title: 'European Morning News', desc: 'Morning news bulletin, European headlines, and market updates.' },
        { time: '10:00', title: 'Europe Today Live', desc: 'In-depth analysis of EU, Irish, UK, and international reports.' },
        { time: '14:00', title: 'The World This Afternoon', desc: 'Breaking news updates and panel discussions.' },
        { time: '19:00', title: 'Talking Europe & Prime News', desc: 'Evening roundup of the day’s most important European developments.' },
        { time: '21:00', title: 'The Debate & Global Focus', desc: 'Eyewitness accounts and live interviews from global capitals.' }
      ]
    },
    {
      id: 'tv:ie_great_movies',
      name: 'GREAT! Movies HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/united-kingdom/great-movies-uk.png',
      background: 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=1280&q=80',
      genres: ['Entertainment', 'Movies & Drama', 'Live TV'],
      streamUrl: 'https://amg01753-narrativeuk-amg01753c3-lg-gb-1833.playouts.now.amagi.tv/playlist/amg01753-narrativeuk-greatmovies-lggb/playlist.m3u8',
      summary: 'The home of movie entertainment across Ireland and the UK: Hollywood blockbusters, action, and dramas.',
      network: 'GREAT! movies',
      guideSchedule: [
        { time: '07:00', title: 'Morning Cinema Matinee', desc: 'Classic adventure and family drama to start the day.' },
        { time: '11:00', title: 'Action Showcase', desc: 'High-octane Hollywood thrills and detective mysteries.' },
        { time: '14:30', title: 'Afternoon Movie Spotlight', desc: 'Critically acclaimed dramas and heartwarming stories.' },
        { time: '18:00', title: 'Prime Time Feature Presentation', desc: 'Star-studded Hollywood blockbuster movie.' },
        { time: '21:00', title: 'GREAT! Nightcap Thriller', desc: 'Pulse-pounding crime, suspense, and thriller cinema.' }
      ]
    },
    {
      id: 'tv:ie_dw',
      name: 'DW English HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/international/dw-english-int.png',
      background: 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=1280&q=80',
      genres: ['News & Info', 'Culture & Docs', 'Live TV'],
      streamUrl: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8',
      summary: 'International news and documentaries covering European politics, climate, culture, and world events.',
      network: 'DW',
      guideSchedule: [
        { time: '07:00', title: 'DW News Asia-Europe', desc: 'International headlines and live correspondents.' },
        { time: '10:00', title: 'Global 3000: The Globalization Program', desc: 'Exploring the impact of globalization on society.' },
        { time: '13:00', title: 'DW News Live', desc: 'Comprehensive global news and investigative reporting.' },
        { time: '19:00', title: 'DW News at Seven', desc: 'Prime European perspectives on global affairs.' },
        { time: '21:00', title: 'Documentary: European Horizons', desc: 'Award-winning investigative documentaries.' }
      ]
    },
    {
      id: 'tv:ie_nasa',
      name: 'NASA & Space Live HD (ISS 1080p)',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/united-states/nasa-tv-globe-logo-us.png',
      background: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=1280&q=80',
      genres: ['Culture & Docs', 'FAST & Classic TV', 'Live TV'],
      streamUrl: 'https://linear-1224.frequency.stream/dist/lg-uk/1224/hls/master/playlist.m3u8',
      summary: 'Live 1080p orbital broadcasts from space cameras aboard the International Space Station, real-time Earth views, and astronomical breakthroughs.',
      network: 'Space Live / ISS',
      guideSchedule: [
        { time: '08:00', title: 'ISS Live Orbit: High Definition Earth Views', desc: 'Streaming real-time HD views of Earth from the space station.' },
        { time: '11:00', title: 'Space Station Crew Operations', desc: 'Astronauts conduct microgravity experiments aboard the ISS.' },
        { time: '14:00', title: 'Orbital Sunrise & Telemetry Feed', desc: 'Live orbital tracking across continents and oceans.' },
        { time: '17:00', title: 'Lunar & Deep Space Mission Update', desc: 'Humanity returns to the Moon: hardware tests and launch highlights.' }
      ]
    },
    {
      id: 'tv:ie_rte_2fm',
      name: 'RTÉ 2FM (Live Radio)',
      logo: 'https://cdn-icons-png.flaticon.com/512/3075/3075908.png',
      background: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=1280&q=80',
      genres: ['Radio & Music', 'Ireland', 'Live TV'],
      streamUrl: 'https://icecast.rte.ie/2fm',
      summary: 'Ireland’s premier national youth, music, and entertainment radio station broadcasting live from Donnybrook, Dublin with the best modern hits.',
      network: 'RTÉ Ireland',
      guideSchedule: [
        { time: '06:00', title: '2FM Breakfast with Doireann & Friends', desc: 'Upbeat morning comedy, celebrity gossip, and huge music tracks.' },
        { time: '09:00', title: 'Jennifer Zamparelli Show', desc: 'Listener banter, life stories, and current Irish chart hits.' },
        { time: '12:00', title: 'Tracy Clifford Show', desc: 'Hot new music discoveries, live studio sessions, and top pop.' },
        { time: '15:00', title: 'Drive It with The 2 Johnnies', desc: 'Ireland’s favorite comedy duo with wild laughs and huge anthems.' },
        { time: '18:00', title: 'Game On & Evening Beats', desc: 'National sports updates, electronic dance tracks, and live DJs.' },
        { time: '22:00', title: 'The Alternative with Dan Hegarty', desc: 'Cutting-edge indie, alternative rock, and Irish music showcases.' }
      ]
    }
  ],
  IN: [
    {
      id: 'tv:in_b4u_music',
      name: 'B4U Music HD',
      logo: 'https://dtil.tmsimg.com/assets/s158141_ld_h15_aa.png?lock=720x540',
      background: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=1280&q=80',
      genres: ['Bollywood & Music', 'Live TV', 'India'],
      streamUrl: 'https://amg01408-amg01408c5-amgplt0747.playout.now3.amagi.tv/b4um001/playlist.m3u8',
      summary: 'India’s premier 24/7 Bollywood music and lifestyle channel showcasing Bollywood top charts, hit music videos, and celebrity interviews.',
      network: 'B4U Network',
      guideSchedule: [
        { time: '06:00', title: 'Morning Melodies', desc: 'Soothing Hindi hits and devotional start to the morning.' },
        { time: '09:00', title: 'Bollywood Top 20 Countdown', desc: 'The biggest Bollywood chartbusters ruling the Indian box office.' },
        { time: '12:00', title: 'Solid Hits', desc: 'Non-stop high-energy Bollywood dance tracks and pop hits.' },
        { time: '15:00', title: 'Star Stop & Celebrity Buzz', desc: 'Interviews with Bollywood megastars, film previews, and gossip.' },
        { time: '18:00', title: 'Party Mashup Live', desc: 'Electrifying Bollywood club remixes, Punjabi beats, and dance numbers.' },
        { time: '21:00', title: 'B4U Hitlist Prime', desc: 'Blockbuster film songs from the latest cinema releases.' },
        { time: '23:00', title: 'Night Melodies & Ghazals', desc: 'Soulful ballads, unplugged sessions, and romantic cinema classics.' }
      ]
    },
    {
      id: 'tv:in_9x_jalwa',
      name: '9X Jalwa HD',
      logo: 'https://xstreamcp-assets-msp.streamready.in/assets/LIVETV/LIVECHANNEL/LIVETV_LIVETVCHANNEL_9X_JALWA/images/LOGO_HD/image.png',
      background: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=1280&q=80',
      genres: ['Bollywood & Music', 'Live TV', 'India'],
      streamUrl: 'https://wiselp.wiseplayout.com/9X_Jalwa/master.m3u8',
      summary: 'Forever Bollywood Hits — 24/7 golden era music, 90s nostalgia, and contemporary all-time Hindi blockbusters.',
      network: '9X Media',
      guideSchedule: [
        { time: '07:00', title: 'Evergreen Jalwa', desc: 'Golden era Bollywood classics from Kishore Kumar, Lata Mangeshkar & RD Burman.' },
        { time: '11:00', title: '90s Nostalgia Express', desc: 'The iconic 1990s and 2000s romantic and dance anthems.' },
        { time: '15:00', title: 'Jalwa Superhits', desc: 'Unstoppable back-to-back Hindi movie soundtracks.' },
        { time: '19:00', title: 'Prime Time Chartbusters', desc: 'The most requested timeless Bollywood songs.' },
        { time: '22:00', title: 'Romantic Nights', desc: 'Soul-stirring romantic Bollywood melodies for late night relaxation.' }
      ]
    },
    {
      id: 'tv:in_b4u_movies',
      name: 'B4U Movies HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/india/b4u-movies-in.png',
      background: 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=1280&q=80',
      genres: ['Movies & Drama', 'Bollywood & Music', 'Live TV'],
      streamUrl: 'https://streams.tangotv.in/B4UMOVIES/ORIGIN/index.m3u8',
      backupUrl: 'https://cdn-uw2-prod.tsv2.amagi.tv/linear/amg00864-shemarooenterta-shemabollywood-ono/playlist.m3u8',
      summary: 'The ultimate destination for Bollywood cinema, showcasing action blockbusters, romantic dramas, comedies, and family entertainment.',
      network: 'B4U Network',
      guideSchedule: [
        { time: '08:00', title: 'Morning Cinema Matinee', desc: 'Family drama and classic comedy feature presentation.' },
        { time: '11:30', title: 'Action Superhit Showcase', desc: 'Adrenaline-packed Bollywood action blockbuster.' },
        { time: '15:00', title: 'Bollywood Romance Matinee', desc: 'Award-winning romance and family cinema.' },
        { time: '19:00', title: 'Prime Time Mega Movie', desc: 'Star-studded Bollywood blockbuster presentation.' },
        { time: '22:30', title: 'Late Night Thriller Vault', desc: 'High-suspense Hindi crime thriller and mystery cinema.' }
      ]
    },
    {
      id: 'tv:in_shemaroo_bollywood',
      name: 'Shemaroo Bollywood HD',
      logo: 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/countries/india/shemaroo-in.png',
      background: 'https://images.unsplash.com/photo-1517604931442-7e0c8ed2963c?w=1280&q=80',
      genres: ['Movies & Drama', 'Bollywood & Music', 'Live TV'],
      streamUrl: 'https://cdn-uw2-prod.tsv2.amagi.tv/linear/amg00864-shemarooenterta-shemabollywood-ono/playlist.m3u8',
      summary: '24/7 1080p Bollywood cinema showcase featuring iconic Hindi blockbusters, golden classics, comedies, and superstars.',
      network: 'Shemaroo Entertainment',
      guideSchedule: [
        { time: '07:30', title: 'Shemaroo Morning Classic', desc: 'Beloved golden-age Hindi cinema and family blockbusters.' },
        { time: '11:00', title: 'Comedy Tadka Blockbuster', desc: 'Laugh-out-loud Bollywood comedies with iconic stars.' },
        { time: '15:00', title: 'Superstar Matinee', desc: 'Hit Hindi dramas and musical romances.' },
        { time: '19:00', title: 'Shemaroo Prime Cinema', desc: 'Full-length 1080p evening Bollywood feature presentation.' },
        { time: '22:30', title: 'Action & Masala Late Show', desc: 'High-voltage action and suspense cinema.' }
      ]
    },
    {
      id: 'tv:in_ndtv_24x7',
      name: 'NDTV 24x7 HD',
      logo: 'https://jiotvimages.cdn.jio.com/dare_images/images/NDTV_24x7.png',
      background: 'https://images.unsplash.com/photo-1585829365295-ab7cd400c167?w=1280&q=80',
      genres: ['News & Info', 'India', 'Live TV'],
      streamUrl: 'https://ndtv24x7elemarchana.akamaized.net/hls/live/2003678/ndtv24x7/master.m3u8',
      summary: 'India’s most trusted 24-hour English news channel delivering breaking news, national politics, economy, and global updates.',
      network: 'NDTV',
      guideSchedule: [
        { time: '06:00', title: 'Morning News Bulletins', desc: 'Overnight developments and national morning updates.' },
        { time: '09:00', title: 'Breakfast Show & Markets Desk', desc: 'Market opening bell, economic analysis, and headlines.' },
        { time: '13:00', title: 'The World This Hour', desc: 'Global diplomacy, geopolitical analysis, and live interviews.' },
        { time: '17:00', title: 'The Big Fight', desc: 'Spirited debate on national controversies with key policymakers.' },
        { time: '20:00', title: 'Left, Right & Centre', desc: 'Deep dive political analysis and prime time discussion.' },
        { time: '21:00', title: 'The News Reality Check', desc: 'Fact-checking claims and breaking down complex national headlines.' },
        { time: '22:00', title: 'NDTV Tonight', desc: 'Wrap up of the day’s most influential news stories.' }
      ]
    },
    {
      id: 'tv:in_ndtv_india',
      name: 'NDTV India HD',
      logo: 'https://jiotvimages.cdn.jio.com/dare_images/images/NDTV_India.png',
      background: 'https://images.unsplash.com/photo-1585829365295-ab7cd400c167?w=1280&q=80',
      genres: ['News & Info', 'India', 'Live TV'],
      streamUrl: 'https://ndtvindiaelemarchana.akamaized.net/hls/live/2003679/ndtvindia/master.m3u8',
      summary: 'Premier 24-hour Hindi news channel offering incisive reporting, ground reports, and prime time debate from New Delhi.',
      network: 'NDTV',
      guideSchedule: [
        { time: '07:00', title: 'Namaste Bharat', desc: 'Morning news bulletin, weather, and national headlines.' },
        { time: '10:00', title: 'Desh Ka Mood', desc: 'Public interest reporting, social issues, and ground realities.' },
        { time: '14:00', title: 'Khabar Dopahar', desc: 'Afternoon breaking news coverage across Indian states.' },
        { time: '18:00', title: 'Delhi Se Seedha', desc: 'Political developments and parliamentary scrutiny.' },
        { time: '21:00', title: 'Prime Time with NDTV India', desc: 'In-depth investigative journalism on issues affecting citizens.' },
        { time: '22:30', title: 'Desh Ki Baat', desc: 'Late evening national review and expert panel.' }
      ]
    },
    {
      id: 'tv:in_aaj_tak',
      name: 'Aaj Tak HD',
      logo: 'https://jiotvimages.cdn.jio.com/dare_images/images/Aaj_Tak.png',
      background: 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=1280&q=80',
      genres: ['News & Info', 'India', 'Live TV'],
      streamUrl: 'https://feeds.intoday.in/aajtak/api/aajtakhd/master.m3u8',
      summary: 'India’s most watched Hindi news channel, famous for fast-paced breaking news, investigative sting operations, and live debates.',
      network: 'India Today Group',
      guideSchedule: [
        { time: '06:00', title: 'Dilli Aaj Tak Morning', desc: 'Fast morning news recap and daily astrological forecasts.' },
        { time: '09:00', title: 'Desh Tak', desc: 'State-by-state news updates and ground reports.' },
        { time: '13:00', title: 'Dangal', desc: 'Fierce debate on national politics and social challenges.' },
        { time: '17:00', title: 'Halla Bol', desc: 'Anchor-led panel debate confronting politicians on accountability.' },
        { time: '20:00', title: 'Khabardar', desc: 'Special investigative reports and strategic geopolitical analysis.' },
        { time: '21:00', title: 'Black & White', desc: 'Editorial deep dive into history, geopolitics, and current affairs.' }
      ]
    },
    {
      id: 'tv:in_radio_mirchi',
      name: 'Radio Mirchi Bollywood Hits (Live Radio)',
      logo: 'https://cdn-icons-png.flaticon.com/512/3075/3075908.png',
      background: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=1280&q=80',
      genres: ['Radio & Music', 'Bollywood & Music', 'Live TV'],
      streamUrl: 'https://drive.uber.radio/uber/bollywoodnow/icecast.audio',
      backupUrl: 'https://drive.uber.radio/uber/bollywood2010s/icecast.audio',
      summary: 'India’s #1 hit radio station streaming non-stop Bollywood chartbusters, RJ shows, and the latest Mumbai film tracks.',
      network: 'Radio Mirchi',
      guideSchedule: [
        { time: '06:00', title: 'Mirchi Morning Kickstart', desc: 'Upbeat morning Hindi songs, horoscope, and RJ banter.' },
        { time: '11:00', title: 'Total Bollywood Masala', desc: 'Non-stop trending party numbers and fresh film releases.' },
        { time: '16:00', title: 'Mirchi Top 20 Countdown', desc: 'The definitive weekly countdown of India’s most played songs.' },
        { time: '19:00', title: 'Club Mirchi Mashups', desc: 'High energy DJ sets, remix tracks, and dance party anthems.' },
        { time: '22:00', title: 'Purani Jeans (Retro Classics)', desc: 'Golden retro classics and nostalgic storytelling with the RJ.' }
      ]
    },
    {
      id: 'tv:in_bollywood_hits_radio',
      name: 'Bollywood Classics Radio (Live Radio)',
      logo: 'https://cdn-icons-png.flaticon.com/512/4430/4430494.png',
      background: 'https://images.unsplash.com/photo-1465847899084-d164df4dedc6?w=1280&q=80',
      genres: ['Radio & Music', 'Bollywood & Music', 'Live TV'],
      streamUrl: 'https://drive.uber.radio/uber/bollywood1990s/icecast.audio',
      backupUrl: 'https://drive.uber.radio/uber/bollywoodlove/icecast.audio',
      summary: 'Non-stop golden era Bollywood melodies, vintage film soundtracks, ghazals, and romantic classics from the 60s, 70s, and 80s.',
      network: 'Bollywood Classics',
      guideSchedule: [
        { time: '06:00', title: 'Subah Ke Sur (Melodious Dawn)', desc: 'Peaceful acoustic and orchestral golden oldies.' },
        { time: '10:00', title: 'Kishore & Rafi Special', desc: 'Legendary duets and solos from the golden voices of Indian cinema.' },
        { time: '14:00', title: 'RD Burman Magic Hour', desc: 'Innovative rhythms and memorable melodies composed by Pancham Da.' },
        { time: '18:00', title: 'Sunset Ghazals & Soft Melodies', desc: 'Poetic ghazals and soulful romantic film songs.' },
        { time: '22:00', title: 'Chhaya Geet (Late Night Nostalgia)', desc: 'Timeless romantic melodies to end the evening in tranquility.' }
      ]
    }
  ],
  DE: [
    {
      id: 'tv:de_daserste',
      name: 'Das Erste (ARD HD)',
      logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/c/ca/Das_Erste_2014.svg/500px-Das_Erste_2014.svg.png',
      background: 'https://images.unsplash.com/photo-1467269204594-9661b134dd2b?w=1280&q=80',
      genres: ['Entertainment', 'News & Info', 'Live TV'],
      streamUrl: 'https://daserste-live.ard-mcdn.de/daserste/live/hls/de/master.m3u8',
      backupUrl: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8',
      summary: 'Germany’s flagship public television broadcaster (ARD) featuring Tagesschau news, live sport, Tatort crime drama, and entertainment.',
      network: 'ARD',
      guideSchedule: [
        { time: '06:00', title: 'Morgenmagazin (MoMa)', desc: 'Live morning news, politics, and interviews from Berlin.' },
        { time: '12:00', title: 'Tagesschau & ARD-Buffet', desc: 'Midday national news bulletin and lifestyle magazine.' },
        { time: '17:00', title: 'Brisant & Quizduell', desc: 'Afternoon magazine and interactive German quiz show.' },
        { time: '20:00', title: 'Tagesschau Hauptausgabe', desc: 'Germany’s most-watched 15-minute evening news broadcast.' },
        { time: '20:15', title: 'Primetime Spielfilm / Tatort', desc: 'Flagship evening drama, thriller, or documentary feature.' }
      ]
    },
    {
      id: 'tv:de_dw_global',
      name: 'DW News & Culture HD',
      logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/7/75/Deutsche_Welle_symbol_2012.svg/512px-Deutsche_Welle_symbol_2012.svg.png',
      background: 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=1280&q=80',
      genres: ['News & Info', 'Documentary', 'Live TV'],
      streamUrl: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8',
      summary: 'Deutsche Welle’s 24-hour international news, European affairs, business analysis, and science/culture documentaries.',
      network: 'Deutsche Welle',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.news
    },
    {
      id: 'tv:de_radio_paradise',
      name: 'Radio Paradise Eclectic 320k (Live Radio)',
      logo: 'https://cdn-icons-png.flaticon.com/512/3075/3075908.png',
      background: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=1280&q=80',
      genres: ['Radio & Music', 'Live TV'],
      streamUrl: 'https://stream.radioparadise.com/aac-320',
      backupUrl: 'https://stream.radioparadise.com/rock-320',
      summary: 'Commercial-free 24/7 eclectic music radio curated in high bitrate AAC featuring indie, rock, electronic, and world grooves.',
      network: 'Radio Paradise',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.music
    }
  ],
  FR: [
    {
      id: 'tv:fr_tv5monde_info',
      name: 'TV5MONDE Info HD',
      logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/42/TV5_Monde_logo.svg/512px-TV5_Monde_logo.svg.png',
      background: 'https://images.unsplash.com/photo-1502602898657-3e91760cbb34?w=1280&q=80',
      genres: ['News & Info', 'Live TV'],
      streamUrl: 'https://ott.tv5monde.com/Content/HLS/Live/channel(info)/index.m3u8',
      backupUrl: 'https://ott.tv5monde.com/Content/HLS/Live/channel(europe)/index.m3u8',
      summary: '24/7 French-language international news, cultural reports, and live global journalism from Paris and the Francophone world.',
      network: 'TV5MONDE',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.news
    },
    {
      id: 'tv:fr_bfmtv',
      name: 'TV5MONDE Europe HD',
      logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/42/TV5_Monde_logo.svg/512px-TV5_Monde_logo.svg.png',
      background: 'https://images.unsplash.com/photo-1502602898657-3e91760cbb34?w=1280&q=80',
      genres: ['News & Info', 'Live TV'],
      streamUrl: 'https://ott.tv5monde.com/Content/HLS/Live/channel(europe)/index.m3u8',
      backupUrl: 'https://ott.tv5monde.com/Content/HLS/Live/channel(info)/index.m3u8',
      summary: '24/7 European French-language live news, cinema, series, and cultural programming broadcast internationally from Paris.',
      network: 'TV5MONDE',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.news
    },
    {
      id: 'tv:fr_airconnect_radio',
      name: 'Air Connect Radio Music TV (Live Radio)',
      logo: 'https://cdn-icons-png.flaticon.com/512/3075/3075908.png',
      background: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=1280&q=80',
      genres: ['Radio & Music', 'Live TV'],
      streamUrl: 'https://tv.airconnectradio.com/live.m3u8',
      backupUrl: 'https://stream.radioparadise.com/mellow-flac',
      summary: 'Non-stop French & international pop, dance, lounge hits, and live music radio visuals broadcasting 24/7.',
      network: 'Air Connect France',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.music
    }
  ],
  ES: [
    {
      id: 'tv:es_rtve_la1',
      name: 'RTVE La 1 HD',
      logo: 'https://i.imgur.com/NbesiPn.png',
      background: 'https://images.unsplash.com/photo-1543783207-ec64e4d95325?w=1280&q=80',
      genres: ['Entertainment', 'Movies & Drama', 'Live TV'],
      streamUrl: 'https://rtvelivestream.rtve.es/rtvesec/la1/la1_main_dvr.m3u8',
      backupUrl: 'https://rtvelivestream.rtve.es/rtvesec/24h/24h_main_dvr.m3u8',
      summary: 'Spain’s #1 flagship public broadcaster featuring Telediario news, MasterChef España, live Copa del Rey football, and cinema.',
      network: 'RTVE',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.entertainment
    },
    {
      id: 'tv:es_rtve_24h',
      name: 'RTVE Canal 24 Horas HD',
      logo: 'https://i.imgur.com/ZKR2jKr.png',
      background: 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=1280&q=80',
      genres: ['News & Info', 'Live TV'],
      streamUrl: 'https://rtvelivestream.rtve.es/rtvesec/24h/24h_main_dvr.m3u8',
      backupUrl: 'https://dwamdstream103.akamaized.net/hls/live/2015526/dwstream103/index.m3u8',
      summary: 'Live 24-hour Spanish breaking news, weather, Parliament broadcasts, and international Latin American/European analysis.',
      network: 'RTVE',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.news
    },
    {
      id: 'tv:es_dw_espanol',
      name: 'DW Español HD',
      logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/7/75/Deutsche_Welle_symbol_2012.svg/512px-Deutsche_Welle_symbol_2012.svg.png',
      background: 'https://images.unsplash.com/photo-1495020689067-958852a7765e?w=1280&q=80',
      genres: ['News & Info', 'Documentary', 'Live TV'],
      streamUrl: 'https://dwamdstream103.akamaized.net/hls/live/2015526/dwstream103/index.m3u8',
      summary: 'International news, documentaries, technology features, and cultural reports broadcasting 24/7 in Spanish.',
      network: 'Deutsche Welle',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.news
    }
  ],
  IT: [
    {
      id: 'tv:it_rai1',
      name: 'Rai 1 HD',
      logo: 'https://i.imgur.com/CAx7yRm.png',
      background: 'https://images.unsplash.com/photo-1515542622106-78bda8ba0e5b?w=1280&q=80',
      genres: ['Entertainment', 'News & Info', 'Live TV'],
      streamUrl: 'https://d3k8wzt41aflvx.cloudfront.net/RAI1/Live.m3u8',
      backupUrl: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
      summary: 'Italy’s iconic flagship television channel broadcasting TG1 news, Italian drama series, Sanremo specials, and national sport.',
      network: 'RAI',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.entertainment
    },
    {
      id: 'tv:it_redbull',
      name: 'Red Bull TV Italia / Global HD',
      logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/2/22/Red_Bull_TV_logo.svg/512px-Red_Bull_TV_logo.svg.png',
      background: 'https://images.unsplash.com/photo-1541625602330-2277a4c46182?w=1280&q=80',
      genres: ['Sports', 'Documentary', 'Live TV'],
      streamUrl: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
      summary: 'Non-stop extreme sports, Formula & WRC motorsport features, cycling, cliff diving, and live music festivals.',
      network: 'Red Bull Media House',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.sports
    },
    {
      id: 'tv:it_mellow_radio',
      name: 'Radio Paradise Mellow & Lounge (Live Radio)',
      logo: 'https://cdn-icons-png.flaticon.com/512/4430/4430494.png',
      background: 'https://images.unsplash.com/photo-1465847899084-d164df4dedc6?w=1280&q=80',
      genres: ['Radio & Music', 'Live TV'],
      streamUrl: 'https://stream.radioparadise.com/mellow-flac',
      backupUrl: 'https://stream.radioparadise.com/aac-320',
      summary: 'Smooth, ad-free acoustic, chillout, and melodic lounge radio in lossless/high-bitrate audio 24 hours a day.',
      network: 'Radio Paradise',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.music
    }
  ],
  NL: [
    {
      id: 'tv:nl_omrop_fryslan',
      name: 'Omrop Fryslân TV HD',
      logo: 'https://i.imgur.com/0VKJLAK.png',
      background: 'https://images.unsplash.com/photo-1512470876302-972faa2aa9a4?w=1280&q=80',
      genres: ['News & Info', 'Entertainment', 'Live TV'],
      streamUrl: 'https://d3pvma9xb2775h.cloudfront.net/live/omropfryslan/f8f68bd5/playlist.m3u8',
      backupUrl: 'https://media.rtvnoord.nl/live/rtvnoord/tv/playlist.m3u8',
      summary: 'Dutch regional public television featuring daily local news, documentaries, cultural programs, and live regional events.',
      network: 'NPO Regional NL',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.news
    },
    {
      id: 'tv:nl_rtv_noord',
      name: 'RTV Noord TV HD',
      logo: 'https://i.imgur.com/pO5Mexa.png',
      background: 'https://images.unsplash.com/photo-1534351590666-13e3e96b5017?w=1280&q=80',
      genres: ['News & Info', 'Live TV'],
      streamUrl: 'https://media.rtvnoord.nl/live/rtvnoord/tv/playlist.m3u8',
      backupUrl: 'https://d3pvma9xb2775h.cloudfront.net/live/omropfryslan/f8f68bd5/playlist.m3u8',
      summary: '24/7 Dutch regional live news, weather, current affairs, and community sports from Groningen and the northern Netherlands.',
      network: 'RTV Noord',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.news
    },
    {
      id: 'tv:nl_rock_radio',
      name: 'Radio Paradise Rock & Alternative (Live Radio)',
      logo: 'https://cdn-icons-png.flaticon.com/512/3075/3075908.png',
      background: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=1280&q=80',
      genres: ['Radio & Music', 'Live TV'],
      streamUrl: 'https://stream.radioparadise.com/rock-320',
      backupUrl: 'https://stream.radioparadise.com/aac-320',
      summary: 'High-bitrate 320kbps commercial-free rock, indie, alternative, and classic album tracks broadcasting live 24/7.',
      network: 'Radio Paradise',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.music
    }
  ],
  BR: [
    {
      id: 'tv:br_com_brasil',
      name: 'COM Brasil TV HD',
      logo: 'https://i.imgur.com/c8ztQnF.png',
      background: 'https://images.unsplash.com/photo-1483729558449-99ef09a8c325?w=1280&q=80',
      genres: ['Entertainment', 'News & Info', 'Live TV'],
      streamUrl: 'https://br5093.streamingdevideo.com.br/abc/abc/playlist.m3u8',
      backupUrl: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
      summary: 'Brazilian national public cultural, community, music, and news programming broadcasting live 24/7 in HD.',
      network: 'COM Brasil',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.entertainment
    },
    {
      id: 'tv:br_redbull',
      name: 'Red Bull TV Brasil / Sports HD',
      logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/2/22/Red_Bull_TV_logo.svg/512px-Red_Bull_TV_logo.svg.png',
      background: 'https://images.unsplash.com/photo-1541625602330-2277a4c46182?w=1280&q=80',
      genres: ['Sports', 'Documentary', 'Live TV'],
      streamUrl: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
      summary: 'Skateboarding, surfing, motorsports, music festivals, and global adventure specials live 24 hours a day.',
      network: 'Red Bull Media House',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.sports
    },
    {
      id: 'tv:br_radio_eclectic',
      name: 'Radio Paradise World & Eclectic (Live Radio)',
      logo: 'https://cdn-icons-png.flaticon.com/512/3075/3075908.png',
      background: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=1280&q=80',
      genres: ['Radio & Music', 'Live TV'],
      streamUrl: 'https://stream.radioparadise.com/aac-320',
      backupUrl: 'https://stream.radioparadise.com/mellow-flac',
      summary: 'Commercial-free 24/7 world music, bossa rhythms, indie, acoustic, and contemporary eclectic tracks.',
      network: 'Radio Paradise',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.music
    }
  ],
  MX: [
    {
      id: 'tv:mx_las_estrellas',
      name: 'Las Estrellas HD',
      logo: 'https://upload.wikimedia.org/wikipedia/commons/4/41/Las_Estrellas.svg',
      background: 'https://images.unsplash.com/photo-1518638150340-f706e86654de?w=1280&q=80',
      genres: ['Entertainment', 'Movies & Drama', 'Live TV'],
      streamUrl: 'https://channel01-onlymex.akamaized.net/hls/live/2022749/event01/index.m3u8',
      backupUrl: 'https://mdstrm.com/live-stream-playlist/62f2c855f7981b5a5a2d8763.m3u8',
      summary: 'Mexico’s premier national entertainment network featuring live morning shows, prime-time telenovelas, comedy, and sports.',
      network: 'TelevisaUnivision',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.entertainment
    },
    {
      id: 'tv:mx_teleformula',
      name: 'TeleFórmula Noticias HD',
      logo: 'https://i.imgur.com/jR6taXt.png',
      background: 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=1280&q=80',
      genres: ['News & Info', 'Live TV'],
      streamUrl: 'https://mdstrm.com/live-stream-playlist/62f2c855f7981b5a5a2d8763.m3u8',
      backupUrl: 'https://dwamdstream103.akamaized.net/hls/live/2015526/dwstream103/index.m3u8',
      summary: 'Mexico’s leading 24-hour news, politics, business commentary, and live radio-television talk simulcast.',
      network: 'Grupo Fórmula',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.news
    },
    {
      id: 'tv:mx_dw_espanol',
      name: 'DW Español Latinoamérica HD',
      logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/7/75/Deutsche_Welle_symbol_2012.svg/512px-Deutsche_Welle_symbol_2012.svg.png',
      background: 'https://images.unsplash.com/photo-1495020689067-958852a7765e?w=1280&q=80',
      genres: ['News & Info', 'Documentary', 'Live TV'],
      streamUrl: 'https://dwamdstream103.akamaized.net/hls/live/2015526/dwstream103/index.m3u8',
      summary: 'Global news, science, Latin American affairs, and feature documentaries broadcasting 24/7 in Spanish.',
      network: 'Deutsche Welle',
      guideSchedule: GENRE_SCHEDULE_TEMPLATES.news
    }
  ]
};

// -------------------------------------------------------------
// DRM-FREE CINEMA & CLASSICS (100% Legal Public Domain & Open Source)
// Direct in-app streaming with high-speed CDN and no external apps.
// -------------------------------------------------------------
const DRM_FREE_MOVIES = [
  {
    id: 'drmfree:night_of_the_living_dead',
    title: 'Night of the Living Dead',
    year: 1968,
    genres: ['Cult Horror & Mystery', 'All Titles'],
    director: 'George A. Romero',
    cast: ['Duane Jones', 'Judith O\'Dea', 'Karl Hardman', 'Marilyn Eastman'],
    runtime: '96 min',
    imdbRating: '7.8',
    poster: 'https://images.metahub.space/poster/medium/tt0063350/img',
    background: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1280&q=80',
    synopsis: 'A ragtag group of Pennsylvanians barricade themselves in an old farmhouse to remain safe from a bloodthirsty horde of flesh-eating zombie ghouls and living dead ravaging the East Coast. The legendary genre-defining zombie horror masterpiece.',
    streamUrl: 'https://dn801208.us.archive.org/0/items/Night.Of.The.Living.Dead_1080p/NightOfTheLivingDead.mp4',
    backupUrl: 'https://upload.wikimedia.org/wikipedia/commons/2/24/Night_of_the_Living_Dead_%281968%29.webm',
    sourceUrl: 'https://archive.org/details/Night.Of.The.Living.Dead_1080p'
  },
  {
    id: 'drmfree:nosferatu',
    title: 'Nosferatu: A Symphony of Horror',
    year: 1922,
    genres: ['Cult Horror & Mystery', 'Cinema Classics', 'All Titles'],
    director: 'F.W. Murnau',
    cast: ['Max Schreck', 'Gustav von Wangenheim', 'Greta Schröder'],
    runtime: '94 min',
    imdbRating: '7.9',
    poster: 'https://images.metahub.space/poster/medium/tt0013442/img',
    background: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=1280&q=80',
    synopsis: 'Vampire Count Orlok expresses interest in a new residence and real estate agent Hutter\'s wife in this German Expressionist masterpiece that set the standard for cinematic gothic terror.',
    streamUrl: 'https://dn800304.us.archive.org/0/items/Nosferatu_most_complete_version_93_mins./Nosferatu_1922_Symphony_of_Horror_512kb.mp4',
    backupUrl: 'https://upload.wikimedia.org/wikipedia/commons/7/78/Nosferatu_%281922%29.webm',
    sourceUrl: 'https://archive.org/details/Nosferatu_most_complete_version_93_mins.'
  },
  {
    id: 'drmfree:the_general',
    title: 'The General',
    year: 1926,
    genres: ['Cinema Classics', 'Comedy & Drama', 'All Titles'],
    director: 'Buster Keaton, Clyde Bruckman',
    cast: ['Buster Keaton', 'Marion Mack', 'Glen Cavender'],
    runtime: '79 min',
    imdbRating: '8.1',
    poster: 'https://images.metahub.space/poster/medium/tt0017925/img',
    background: 'https://images.unsplash.com/photo-1474487548417-781cb71495f3?w=1280&q=80',
    synopsis: 'When Union spies steal an engineer\'s beloved locomotive with his sweetheart aboard, he single-handedly pursues it through enemy lines. Widely considered one of the greatest films in cinema history.',
    streamUrl: 'https://dn600304.us.archive.org/0/items/TheGeneral1926/The_General_1926_720p.mp4',
    backupUrl: 'https://dn800209.us.archive.org/0/items/The_General_Buster_Keaton/The_General.mp4',
    sourceUrl: 'https://archive.org/details/TheGeneral1926'
  },
  {
    id: 'drmfree:his_girl_friday',
    title: 'His Girl Friday',
    year: 1940,
    genres: ['Comedy & Drama', 'Cinema Classics', 'All Titles'],
    director: 'Howard Hawks',
    cast: ['Cary Grant', 'Rosalind Russell', 'Ralph Bellamy'],
    runtime: '92 min',
    imdbRating: '7.8',
    poster: 'https://images.metahub.space/poster/medium/tt0032599/img',
    background: 'https://images.unsplash.com/photo-1485846234645-a62644f84728?w=1280&q=80',
    synopsis: 'A newspaper editor uses every trick in the book to keep his ace reporter ex-wife from remarrying and leaving the newsroom, embroiling them in a breathless murder scoop. Renowned for its lightning-fast dialogue.',
    streamUrl: 'https://dn800306.us.archive.org/0/items/his_girl_friday/his_girl_friday.mp4',
    sourceUrl: 'https://archive.org/details/his_girl_friday'
  },
  {
    id: 'drmfree:house_on_haunted_hill',
    title: 'House on Haunted Hill',
    year: 1959,
    genres: ['Cult Horror & Mystery', 'All Titles'],
    director: 'William Castle',
    cast: ['Vincent Price', 'Carol Ohmart', 'Richard Long'],
    runtime: '75 min',
    imdbRating: '6.8',
    poster: 'https://images.metahub.space/poster/medium/tt0051744/img',
    background: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1280&q=80',
    synopsis: 'An eccentric millionaire offers $10,000 to five guests who agree to be locked overnight in a sinister haunted mansion where horrifying paranormal murders begin to unfold. Starring the legendary Vincent Price.',
    streamUrl: 'https://dn800309.us.archive.org/0/items/house_on_haunted_hill_ipod/house_on_haunted_hill.mp4',
    sourceUrl: 'https://archive.org/details/house_on_haunted_hill_ipod'
  },
  {
    id: 'drmfree:the_stranger',
    title: 'The Stranger',
    year: 1946,
    genres: ['Film Noir & Crime', 'All Titles'],
    director: 'Orson Welles',
    cast: ['Orson Welles', 'Edward G. Robinson', 'Loretta Young'],
    runtime: '95 min',
    imdbRating: '7.4',
    poster: 'https://images.metahub.space/poster/medium/tt0038988/img',
    background: 'https://images.unsplash.com/photo-1478760329108-5c3ed9d495a0?w=1280&q=80',
    synopsis: 'A relentless war crimes investigator tracks a notorious fugitive who has assumed a quiet identity as a prep school professor in Connecticut. A pulse-pounding masterpiece directed by and starring Orson Welles.',
    streamUrl: 'https://dn800308.us.archive.org/0/items/TheStranger_0/The_Stranger.mp4',
    backupUrl: 'https://upload.wikimedia.org/wikipedia/commons/2/2b/The_stranger_%281946%29.webm',
    sourceUrl: 'https://archive.org/details/TheStranger_0'
  },
  {
    id: 'drmfree:gullivers_travels',
    title: "Gulliver's Travels",
    year: 1939,
    genres: ['Animation & Family', 'All Titles'],
    director: 'Dave Fleischer',
    cast: ['Lanny Ross', 'Pinto Colvig', 'Jack Mercer'],
    runtime: '76 min',
    imdbRating: '6.6',
    poster: 'https://images.metahub.space/poster/medium/tt0031397/img',
    background: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=1280&q=80',
    synopsis: 'Lemuel Gulliver washes ashore on the island of Lilliput after a shipwreck, where he finds himself a giant among tiny citizens embroiled in a ridiculous royal feud. A milestone in classic American animation.',
    streamUrl: 'https://dn801204.us.archive.org/0/items/gullivers_travels1939/gullivers_travels1939.mp4',
    sourceUrl: 'https://archive.org/details/gullivers_travels1939'
  },
  {
    id: 'drmfree:voyage_prehistoric_women',
    title: 'Voyage to the Planet of Prehistoric Women',
    year: 1967,
    genres: ['Sci-Fi & Cyber', 'All Titles'],
    director: 'Peter Bogdanovich',
    cast: ['Mamie Van Doren', 'Mary Marr', 'Paige Lee'],
    runtime: '78 min',
    imdbRating: '5.2',
    poster: 'https://images.metahub.space/poster/medium/tt0063790/img',
    background: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=1280&q=80',
    synopsis: 'Astronauts landing on Venus encounter monstrous prehistoric beasts, volcanic eruptions, and a telepathic matriarchal civilization that worships a pterodactyl god. A retro drive-in cult sci-fi wonder.',
    streamUrl: 'https://dn601206.us.archive.org/0/items/VoyagetothePlanetofPrehistoricWomen/VoyagetothePlanetofPrehistoricWomen.mp4',
    backupUrl: 'https://dn600205.us.archive.org/0/items/VoyageToThePlanetOfPrehistoricWomen_20130813/Voyage%20to%20the%20Planet%20of%20Prehistoric%20Women.mp4',
    sourceUrl: 'https://archive.org/details/VoyagetothePlanetofPrehistoricWomen'
  },
  {
    id: 'drmfree:dressed_to_kill',
    title: 'Sherlock Holmes: Dressed to Kill',
    year: 1946,
    genres: ['Film Noir & Crime', 'Cult Horror & Mystery', 'All Titles'],
    director: 'Roy William Neill',
    cast: ['Basil Rathbone', 'Nigel Bruce', 'Patricia Morison'],
    runtime: '71 min',
    imdbRating: '6.9',
    poster: 'https://images.metahub.space/poster/medium/tt0038494/img',
    background: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1280&q=80',
    synopsis: 'Sherlock Holmes and Dr. Watson investigate a string of murders linked to three seemingly ordinary music boxes crafted inside Dartmoor Prison that conceal a secret code to Bank of England engraving plates.',
    streamUrl: 'https://dn800304.us.archive.org/0/items/DressedToKill1946/DressedToKill.mp4',
    backupUrl: 'https://dn601209.us.archive.org/0/items/DressedToKill720p1946/DressedToKill720p.mp4',
    sourceUrl: 'https://archive.org/details/DressedToKill1946'
  },
  {
    id: 'drmfree:suddenly',
    title: 'Suddenly',
    year: 1954,
    genres: ['Film Noir & Crime', 'All Titles'],
    director: 'Lewis Allen',
    cast: ['Frank Sinatra', 'Sterling Hayden', 'James Gleason'],
    runtime: '77 min',
    imdbRating: '6.8',
    poster: 'https://images.metahub.space/poster/medium/tt0047542/img',
    background: 'https://images.unsplash.com/photo-1478760329108-5c3ed9d495a0?w=1280&q=80',
    synopsis: 'In a sleepy California town, a ruthless assassin and his gang hold a family hostage in their hillside home as they position their sniper rifle to assassinate the President of the United States. Starring Frank Sinatra.',
    streamUrl: 'https://dn800303.us.archive.org/0/items/suddenly/suddenly.mp4',
    sourceUrl: 'https://archive.org/details/suddenly'
  }
];

const EPG_URL_MAP = {
  GB: 'https://epgshare01.online/epgshare01/epg_ripper_UK1.xml.gz',
  US: 'https://epgshare01.online/epgshare01/epg_ripper_US1.xml.gz',
  IE: 'https://epgshare01.online/epgshare01/epg_ripper_IE1.xml.gz',
  CA: 'https://epgshare01.online/epgshare01/epg_ripper_CA1.xml.gz',
  AU: 'https://epgshare01.online/epgshare01/epg_ripper_AU1.xml.gz',
  IN: 'https://epgshare01.online/epgshare01/epg_ripper_IN1.xml.gz',
  DE: 'https://epgshare01.online/epgshare01/epg_ripper_DE1.xml.gz',
  FR: 'https://epgshare01.online/epgshare01/epg_ripper_FR1.xml.gz',
  ES: 'https://epgshare01.online/epgshare01/epg_ripper_ES1.xml.gz',
  IT: 'https://epgshare01.online/epgshare01/epg_ripper_IT1.xml.gz',
  NL: 'https://epgshare01.online/epgshare01/epg_ripper_NL1.xml.gz',
  BR: 'https://epgshare01.online/epgshare01/epg_ripper_BR1.xml.gz',
  MX: 'https://epgshare01.online/epgshare01/epg_ripper_MX1.xml.gz'
};

function normalizeChannelName(name = '') {
  const cleaned = String(name)
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(hd|fhd|uhd|sd|4k|1080p|720p|480p|360p|576p|geo-blocked)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
  return cleaned || String(name).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function getChannelCategoryTag(channel) {
  const text = `${(channel.genres || []).join(' ')} ${channel.name || ''}`.toLowerCase();
  if (/news|cnn|bbc news|sky news|gb news|al jazeera|france 24|euronews|nhk|ndtv|cnbc|bloomberg|talktv|aaj tak/.test(text)) return { key: 'news', tag: '📰 Live News' };
  if (/sport|fifa|uefa|espn|nfl|nba|nhl|mlb|red bull|racing|tennis|cricket|golf|ufc|f1|motorsport/.test(text)) return { key: 'sports', tag: '⚽ Live Sports' };
  if (/movie|film|cinema|western|noir|great!|horror|sci-fi|b4u movies|thriller|bollywood movies/.test(text)) return { key: 'movies', tag: '🎬 Movie' };
  if (/music|radio|hits|kiss|heart|capital|mirchi|9x|lofi|qwest|jazz|rock|pop/.test(text)) return { key: 'music', tag: '🎵 Music & Radio' };
  if (/kid|cartoon|nick|disney|cbbc|cbeebies|anim|pbs kids|citv/.test(text)) return { key: 'kids', tag: '🧸 Kids' };
  if (/doc|nasa|science|history|nature|planet|discovery|national geographic/.test(text)) return { key: 'documentary', tag: '🌍 Documentary' };
  return { key: 'entertainment', tag: '📺 TV Program' };
}

function getChannelSchedule(channel) {
  if (Array.isArray(channel.guideSchedule) && channel.guideSchedule.length > 0) {
    return channel.guideSchedule;
  }
  const { key } = getChannelCategoryTag(channel);
  const template = GENRE_SCHEDULE_TEMPLATES[key] || GENRE_SCHEDULE_TEMPLATES.entertainment;
  const cleanName = String(channel.name || 'Live Channel').replace(/\s*\(Live.*\)$/i, '').trim();
  return template.map(slot => ({
    time: slot.time,
    title: slot.title,
    desc: `${slot.desc} (${cleanName})`
  }));
}

function parseXmltvDate(raw = '') {
  const m = String(raw).match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4})?/);
  if (!m) return null;
  const isoBase = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  let offset = 'Z';
  if (m[7]) {
    offset = `${m[7].slice(0, 3)}:${m[7].slice(3, 5)}`;
  }
  const ms = Date.parse(`${isoBase}${offset}`);
  return Number.isNaN(ms) ? null : ms;
}

function decodeXmlEntities(str = '') {
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

const INFLIGHT_EPG = new Map();
async function getXmltvProgrammesForRegion(countryCode = 'GB') {
  const cc = (countryCode || 'GB').toUpperCase();
  if (!EPG_URL_MAP[cc]) return null;
  const cacheKey = `epg:xml:${cc}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;
  if (INFLIGHT_EPG.has(cc)) return INFLIGHT_EPG.get(cc);

  const task = (async () => {
    try {
      const res = await fetch(EPG_URL_MAP[cc], {
        headers: { 'User-Agent': 'NightKnightCinema/1.13' },
        signal: AbortSignal.timeout(4500)
      });
      if (!res.ok) return null;
      const gzBuf = Buffer.from(await res.arrayBuffer());
      if (gzBuf.length > 8_000_000) return null;
      const xml = zlib.gunzipSync(gzBuf).toString('utf-8');

      const channelNameMap = new Map();
      let pos = 0;
      while (pos < xml.length && channelNameMap.size < 4000) {
        const chStart = xml.indexOf('<channel ', pos);
        if (chStart === -1) break;
        const chEnd = xml.indexOf('</channel>', chStart);
        if (chEnd === -1) break;
        const block = xml.slice(chStart, chEnd);
        const idMatch = block.match(/id="([^"]+)"/);
        const dnMatch = block.match(/<display-name[^>]*>([^<]+)<\/display-name>/);
        if (idMatch && dnMatch) {
          const chId = decodeXmlEntities(idMatch[1]);
          const norm = normalizeChannelName(decodeXmlEntities(dnMatch[1]));
          channelNameMap.set(chId.toLowerCase(), norm);
        }
        pos = chEnd + 10;
      }

      const now = Date.now();
      const windowStart = now - 3 * 3600 * 1000;
      const windowEnd = now + 40 * 3600 * 1000;
      const byNorm = new Map();
      let pPos = xml.indexOf('<programme ');
      let parsedCount = 0;

      while (pPos !== -1 && parsedCount < 18000) {
        const pEnd = xml.indexOf('</programme>', pPos);
        if (pEnd === -1) break;
        const block = xml.slice(pPos, pEnd);
        pPos = xml.indexOf('<programme ', pEnd + 12);

        const attrMatch = block.match(/start="([^"]+)"[^>]*stop="([^"]+)"[^>]*channel="([^"]+)"/);
        if (!attrMatch) continue;
        const startMs = parseXmltvDate(attrMatch[1]);
        const stopMs = parseXmltvDate(attrMatch[2]);
        if (!startMs || !stopMs || stopMs < windowStart || startMs > windowEnd) continue;

        const rawCh = decodeXmlEntities(attrMatch[3]);
        const normCh = channelNameMap.get(rawCh.toLowerCase()) || normalizeChannelName(rawCh);
        if (!normCh) continue;

        const titleMatch = block.match(/<title[^>]*>([^<]+)<\/title>/);
        if (!titleMatch) continue;
        const descMatch = block.match(/<desc[^>]*>([^<]+)<\/desc>/);

        let arr = byNorm.get(normCh);
        if (!arr) {
          arr = [];
          byNorm.set(normCh, arr);
        }
        if (arr.length < 24) {
          arr.push({
            startMs,
            stopMs,
            title: decodeXmlEntities(titleMatch[1]),
            desc: descMatch ? decodeXmlEntities(descMatch[1]) : ''
          });
          parsedCount++;
        }
      }

      setCache(cacheKey, byNorm, 21600);
      return byNorm;
    } catch (e) {
      return null;
    } finally {
      INFLIGHT_EPG.delete(cc);
    }
  })();

  INFLIGHT_EPG.set(cc, task);
  return task;
}

function getCurrentAndUpcomingPrograms(channel, countryCode = 'GB', hoursAhead = 36, xmltvByNorm = null) {
  const { tag: defaultTag } = getChannelCategoryTag(channel);
  const nowMs = Date.now();
  const horizonMs = nowMs + hoursAhead * 3600 * 1000;

  if (xmltvByNorm instanceof Map) {
    const candidates = [
      channel.tvgId ? normalizeChannelName(channel.tvgId) : '',
      normalizeChannelName(channel.name || '')
    ].filter(Boolean);
    for (const key of candidates) {
      const list = xmltvByNorm.get(key);
      if (list && list.length > 0) {
        const sorted = [...list].sort((a, b) => a.startMs - b.startMs);
        const current = sorted.find(p => p.startMs <= nowMs && p.stopMs > nowMs) || sorted[0];
        const upcoming = sorted
          .filter(p => p.startMs > nowMs && p.startMs <= horizonMs)
          .slice(0, 16)
          .map(p => {
            const d = new Date(p.startMs);
            const hhmm = d.toISOString().slice(11, 16);
            return {
              time: hhmm,
              timeLabel: `${d.toDateString() === new Date(nowMs).toDateString() ? 'Today' : 'Tomorrow'} ${hhmm} UTC`,
              title: p.title,
              desc: p.desc || `Scheduled broadcast on ${channel.name}`,
              startIso: d.toISOString(),
              endIso: new Date(p.stopMs).toISOString(),
              categoryTag: defaultTag
            };
          });
        const cTime = new Date(current.startMs).toISOString().slice(11, 16);
        const nowPlaying = {
          time: cTime,
          title: current.title,
          desc: current.desc || `Live on ${channel.name}`,
          startIso: new Date(current.startMs).toISOString(),
          endIso: new Date(current.stopMs).toISOString(),
          categoryTag: defaultTag
        };
        let guideText = `\n\n🔴 LIVE NOW:\n👉 ${nowPlaying.time} — ${nowPlaying.title}\n${nowPlaying.desc}\n\n📅 UP NEXT ON ${String(channel.name || '').toUpperCase()}:\n`;
        for (const s of upcoming.slice(0, 5)) {
          guideText += `• ${s.timeLabel} — ${s.title}\n`;
        }
        guideText += '\n🔔 Select any upcoming program in the list to track airtimes & add to Calendar!\n⚡ 100% Legal DRM-Free Stream • In-App Stremio Playback';
        return { nowPlaying, upcoming, guideText };
      }
    }
  }

  const schedule = getChannelSchedule(channel);
  const timeline = [];
  for (let dayOffset = 0; dayOffset <= 2; dayOffset++) {
    for (const slot of schedule) {
      const [h, m] = String(slot.time || '00:00').split(':').map(Number);
      const dt = new Date(nowMs);
      dt.setUTCHours(0, 0, 0, 0);
      dt.setUTCDate(dt.getUTCDate() + dayOffset);
      dt.setUTCHours(h || 0, m || 0, 0, 0);
      timeline.push({
        time: slot.time,
        title: slot.title,
        desc: slot.desc,
        startMs: dt.getTime(),
        dayOffset,
        categoryTag: defaultTag
      });
    }
  }
  timeline.sort((a, b) => a.startMs - b.startMs);

  let currentItem = timeline[0];
  for (const item of timeline) {
    if (item.startMs <= nowMs) currentItem = item;
  }

  const todayStr = new Date(nowMs).toISOString().slice(0, 10);
  const upcoming = timeline
    .filter(item => item.startMs > nowMs && item.startMs <= horizonMs)
    .slice(0, 16)
    .map((item, idx, arr) => {
      const d = new Date(item.startMs);
      const isToday = d.toISOString().slice(0, 10) === todayStr;
      const endMs = arr[idx + 1] ? arr[idx + 1].startMs : item.startMs + 2 * 3600 * 1000;
      return {
        time: item.time,
        timeLabel: `${isToday ? 'Today' : 'Tomorrow'} ${item.time}`,
        title: item.title,
        desc: item.desc,
        startIso: d.toISOString(),
        endIso: new Date(endMs).toISOString(),
        categoryTag: item.categoryTag
      };
    });

  const nowPlaying = {
    time: currentItem.time,
    title: currentItem.title,
    desc: currentItem.desc,
    startIso: new Date(currentItem.startMs).toISOString(),
    endIso: upcoming[0] ? upcoming[0].startIso : new Date(nowMs + 3600 * 1000).toISOString(),
    categoryTag: defaultTag
  };

  let guideText = `\n\n🔴 LIVE NOW:\n👉 ${nowPlaying.time} — ${nowPlaying.title}\n${nowPlaying.desc}\n\n📅 UP NEXT:\n`;
  for (const s of upcoming.slice(0, 5)) {
    guideText += `• ${s.timeLabel} — ${s.title}\n`;
  }
  guideText += '\n🔔 Select any upcoming program in the list to track airtimes & add to Calendar!\n⚡ 100% Legal DRM-Free Stream • In-App Stremio Playback';

  return { nowPlaying, upcoming, guideText };
}

const EXT_CHANNEL_BY_ID = new Map();

function mapIptvGenres(rawGroup = '', streamType = 'hls', regionCode = 'GB') {
  const g = String(rawGroup || '').toLowerCase();
  const genres = new Set();
  if (/news|weather|business|politics/.test(g)) genres.add('News & Info');
  if (/sport|football|soccer|auto|racing|outdoor|fight|wrestling/.test(g)) genres.add('Sports');
  if (/movie|cinema|film|classic/.test(g)) genres.add('Movies & Drama');
  if (/music|radio|concert/.test(g)) genres.add('Radio & Music');
  if (/kid|child|family|anim|cartoon/.test(g)) genres.add('Kids & Family');
  if (/doc|science|history|nature|education|travel|culture/.test(g)) genres.add('Documentary');
  if (/entertain|comedy|lifestyle|cooking|general|series|drama/.test(g) || genres.size === 0) genres.add('Entertainment');
  genres.add('Live TV');
  if (REGIONS[regionCode] && regionCode !== 'ALL') genres.add(REGIONS[regionCode]);
  if (streamType === 'youtube') genres.add('YouTube Ⓨ');
  if (streamType === 'twitch') genres.add('Twitch Ⓣ');
  return Array.from(genres);
}

function detectStreamType(url = '') {
  const lower = String(url).toLowerCase();
  if (lower.includes('youtube.com/') || lower.includes('youtu.be/')) return 'youtube';
  if (lower.includes('twitch.tv/')) return 'twitch';
  return 'hls';
}

function parseM3uPlaylist(text = '', defaultRegion = 'ALL') {
  const lines = String(text).split(/\r?\n/);
  const items = [];
  let pendingMeta = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      const attrs = {};
      const attrRegex = /([a-zA-Z0-9-]+)="([^"]*)"/g;
      let am;
      while ((am = attrRegex.exec(line)) !== null) {
        attrs[am[1].toLowerCase()] = am[2];
      }
      const commaIdx = line.lastIndexOf(',');
      const rawName = (commaIdx !== -1 ? line.slice(commaIdx + 1) : (attrs['tvg-name'] || 'Live Channel')).trim();
      pendingMeta = {
        name: rawName,
        tvgId: attrs['tvg-id'] || '',
        logo: attrs['tvg-logo'] || '',
        country: (attrs['tvg-country'] || defaultRegion || 'ALL').split(';')[0].trim().toUpperCase(),
        group: attrs['group-title'] || 'Entertainment'
      };
    } else if (!line.startsWith('#') && pendingMeta) {
      const url = line;
      const meta = pendingMeta;
      pendingMeta = null;

      if (!isSafeUpstream(url)) continue;
      if (/\.mpd(\?|$)|widevine|playready|clearkey/i.test(url)) continue;
      if (/\[geo-blocked\]|\[not 24\/7\]/i.test(meta.name)) continue;

      const cleanName = meta.name.replace(/\s*\(\d+p\)|\s*\[[^\]]*\]/gi, '').trim();
      if (!cleanName) continue;

      const st = detectStreamType(url);
      const badgeSuffix = st === 'youtube' ? ' Ⓨ' : (st === 'twitch' ? ' Ⓣ' : '');
      const chCountry = meta.country === 'UK' ? 'GB' : (meta.country || defaultRegion);
      const normName = normalizeChannelName(cleanName);
      if (!normName) continue;

      const regionPrefix = (chCountry && /^[A-Z]{2}$/.test(chCountry)) ? chCountry.toLowerCase() : 'global';
      const id = `tv:ext_${regionPrefix}_${normName.slice(0, 44)}`;
      const safeLogo = (meta.logo && isSafeUpstream(meta.logo))
        ? meta.logo
        : 'https://cdn-icons-png.flaticon.com/512/2991/2991148.png';
      const safeBg = (meta.logo && isSafeUpstream(meta.logo))
        ? meta.logo
        : 'https://images.unsplash.com/photo-1522869635100-9f4c5e86aa37?w=1280&q=80';

      items.push({
        id,
        tvgId: meta.tvgId,
        normName,
        name: `${cleanName}${badgeSuffix}`,
        rawName: cleanName,
        logo: safeLogo,
        background: safeBg,
        country: chCountry,
        genres: mapIptvGenres(meta.group, st, chCountry),
        streamType: st,
        streamUrl: url,
        summary: `Watch ${cleanName} live free-to-air stream on NightKnight Cinema (DRM-Free).`
      });
    }
  }
  return items;
}

const INFLIGHT_M3U = new Map();
async function fetchM3uCached(cacheKey, url, regionHint = 'ALL') {
  const cached = getCache(cacheKey);
  if (cached) return cached;
  if (INFLIGHT_M3U.has(cacheKey)) return INFLIGHT_M3U.get(cacheKey);

  const task = (async () => {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'NightKnightCinema/1.13' },
        signal: AbortSignal.timeout(4500)
      });
      if (!res.ok) return [];
      const text = await res.text();
      const parsed = parseM3uPlaylist(text, regionHint);
      setCache(cacheKey, parsed, 14400);
      return parsed;
    } catch (e) {
      return [];
    } finally {
      INFLIGHT_M3U.delete(cacheKey);
    }
  })();

  INFLIGHT_M3U.set(cacheKey, task);
  return task;
}

async function fetchExternalLiveTvChannels(regionCode = 'GB') {
  const rc = String(regionCode || 'GB').toUpperCase();
  const mergedCacheKey = `tv:merged:${rc}`;
  const cachedMerged = getCache(mergedCacheKey);
  if (cachedMerged) {
    for (const ch of cachedMerged) EXT_CHANNEL_BY_ID.set(ch.id, ch);
    return cachedMerged;
  }

  const baseCurated = rc === 'ALL'
    ? Object.values(REGIONAL_CHANNELS).flat()
    : (REGIONAL_CHANNELS[rc] || []);

  const mergedList = [];
  const byNorm = new Map();

  for (const ch of baseCurated) {
    const clone = {
      ...ch,
      backupUrls: Array.isArray(ch.backupUrls) ? [...ch.backupUrls] : []
    };
    if (clone.backupUrl && !clone.backupUrls.includes(clone.backupUrl)) {
      clone.backupUrls.push(clone.backupUrl);
    }
    const norm = normalizeChannelName(clone.name);
    mergedList.push(clone);
    if (norm && !byNorm.has(norm)) byNorm.set(norm, clone);
    EXT_CHANNEL_BY_ID.set(clone.id, clone);
  }

  const iptvOrgCode = rc === 'GB' ? 'uk' : rc.toLowerCase();
  const fetchTasks = [
    fetchM3uCached('ext:freetv:all', 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8', 'ALL')
  ];
  if (rc !== 'ALL' && /^[a-z]{2}$/.test(iptvOrgCode)) {
    fetchTasks.push(
      fetchM3uCached(`ext:iptvorg:${iptvOrgCode}`, `https://iptv-org.github.io/iptv/countries/${iptvOrgCode}.m3u`, rc)
    );
  }

  const results = await Promise.allSettled(fetchTasks);
  const freeTvAll = results[0].status === 'fulfilled' ? results[0].value : [];
  const iptvOrgList = (results[1] && results[1].status === 'fulfilled') ? results[1].value : [];

  const filteredFreeTv = rc === 'ALL'
    ? freeTvAll
    : freeTvAll.filter(item => item.country === rc || (rc === 'GB' && item.country === 'UK'));

  const combinedExternal = [...filteredFreeTv, ...iptvOrgList];

  for (const ext of combinedExternal) {
    const existing = byNorm.get(ext.normName);
    if (existing) {
      if (!existing.backupUrls) existing.backupUrls = [];
      if (ext.streamUrl && ext.streamUrl !== existing.streamUrl && !existing.backupUrls.includes(ext.streamUrl) && existing.backupUrls.length < 4) {
        existing.backupUrls.push(ext.streamUrl);
      }
      if (!existing.tvgId && ext.tvgId) existing.tvgId = ext.tvgId;
      continue;
    }

    let finalId = ext.id;
    if (EXT_CHANNEL_BY_ID.has(finalId) && EXT_CHANNEL_BY_ID.get(finalId).rawName !== ext.rawName) {
      finalId = `${ext.id}_${crypto.createHash('md5').update(ext.rawName).digest('hex').slice(0, 4)}`;
    }
    const entry = {
      ...ext,
      id: finalId,
      backupUrls: []
    };
    byNorm.set(ext.normName, entry);
    mergedList.push(entry);
    EXT_CHANNEL_BY_ID.set(entry.id, entry);
  }

  setCache(mergedCacheKey, mergedList, 3600);
  return mergedList;
}

// -------------------------------------------------------------
// PER-USER CONFIGURATION (Stremio standard: config encoded in the install URL)
// e.g. https://host/<base64url-json>/manifest.json
// Nothing is stored server-side, so one user's settings (or Debrid key) can never affect or leak to another.
// -------------------------------------------------------------
function normalizeUpstream(raw) {
  if (typeof raw !== 'string') return null;
  let u = raw.trim();
  if (!u || u.length > 600) return null;
  if (u.startsWith('stremio://')) u = 'https://' + u.slice('stremio://'.length);
  u = u.replace(/\/manifest\.json$/i, '').replace(/\/+$/, '');
  if (u.length > 600) return null;
  return isSafeUpstream(u) ? u : null;
}

// Blocks SSRF: only public https hostnames (no IP literals, localhost or internal names)
function isSafeUpstream(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== 'https:') return false;
    if (x.username || x.password) return false;
    const h = x.hostname.toLowerCase();
    if (!h || !h.includes('.')) return false;
    if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return false;
    if (/^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('[')) return false;
    if (u.length > 4096) return false;
    return true;
  } catch (e) {
    return false;
  }
}

async function safeFetchNoPrivateRedirects(targetUrl, init = {}, maxRedirects = 3) {
  let currentUrl = String(targetUrl || '');
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isSafeUpstream(currentUrl)) {
      throw new Error('Blocked unsafe target URL');
    }
    const res = await fetch(currentUrl, { ...init, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return res;
      if (hop === maxRedirects) {
        throw new Error('Too many redirects');
      }
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error('Too many redirects');
}

const SUPPORTED_PREF_LANGS = ['en', 'es', 'fr', 'de', 'it', 'pt', 'hi', 'ta', 'ja', 'ko', 'ru', 'nl', 'pl', 'tr', 'ar', 'any'];
const SUPPORTED_DUB_PREFS = ['dub_or_orig', 'dub_first', 'sub_orig'];
const SUPPORTED_MAX_QUALITIES = ['any', '1080p', '4k_only'];
const SUPPORTED_SUB_MODES = ['all', 'signs_only'];

// Complete ISO 639-1 -> ISO 639-2B map for universal stream detection, YouTube captions & OpenSubtitles/SubDL sorting
const ISO_639_1_TO_2 = {
  aa:'aar', ab:'abk', ae:'ave', af:'afr', ak:'aka', am:'amh', an:'arg', ar:'ara', as:'asm', av:'ava', ay:'aym', az:'aze',
  ba:'bak', be:'bel', bg:'bul', bh:'bih', bi:'bis', bm:'bam', bn:'ben', bo:'tib', br:'bre', bs:'bos',
  ca:'cat', ce:'che', ch:'cha', co:'cos', cr:'cre', cs:'cze', cu:'chu', cv:'chv', cy:'wel',
  da:'dan', de:'ger', dv:'div', dz:'dzo',
  ee:'ewe', el:'gre', en:'eng', eo:'epo', es:'spa', et:'est', eu:'baq',
  fa:'per', ff:'ful', fi:'fin', fj:'fij', fo:'fao', fr:'fre', fy:'fry',
  ga:'gle', gd:'gla', gl:'glg', gn:'grn', gu:'guj', gv:'glv',
  ha:'hau', he:'heb', hi:'hin', ho:'hmo', hr:'hrv', ht:'hat', hu:'hun', hy:'arm', hz:'her',
  ia:'ina', id:'ind', ie:'ile', ig:'ibo', ii:'iii', ik:'ipk', io:'ido', is:'ice', it:'ita', iu:'iku',
  ja:'jpn', jv:'jav',
  ka:'geo', kg:'kon', ki:'kik', kj:'kua', kk:'kaz', kl:'kal', km:'khm', kn:'kan', ko:'kor', kr:'kau', ks:'kas', ku:'kur', kv:'kom', kw:'cor', ky:'kir',
  la:'lat', lb:'ltz', lg:'lug', li:'lim', ln:'lin', lo:'lao', lt:'lit', lu:'lub', lv:'lav',
  mg:'mlg', mh:'mah', mi:'mao', mk:'mac', ml:'mal', mn:'mon', mr:'mar', ms:'may', mt:'mlt', my:'bur',
  na:'nau', nb:'nob', nd:'nde', ne:'nep', ng:'ndo', nl:'dut', nn:'nno', no:'nor', nr:'nbl', nv:'nav', ny:'nya',
  oc:'oci', oj:'oji', om:'orm', or:'ori', os:'oss',
  pa:'pan', pi:'pli', pl:'pol', ps:'pus', pt:'por',
  qu:'que',
  rm:'roh', rn:'run', ro:'rum', ru:'rus', rw:'kin',
  sa:'san', sc:'srd', sd:'snd', se:'sme', sg:'sag', si:'sin', sk:'slo', sl:'slv', sm:'smo', sn:'sna', so:'som', sq:'alb', sr:'srp', ss:'ssw', st:'sot', su:'sun', sv:'swe', sw:'swa',
  ta:'tam', te:'tel', tg:'tgk', th:'tha', ti:'tir', tk:'tuk', tl:'tgl', tn:'tsn', to:'ton', tr:'tur', ts:'tso', tt:'tat', tw:'twi', ty:'tah',
  ug:'uig', uk:'ukr', ur:'urd', uz:'uzb',
  ve:'ven', vi:'vie', vo:'vol',
  wa:'wln', wo:'wol',
  xh:'xho',
  yi:'yid', yo:'yor',
  za:'zha', zh:'chi', zu:'zul'
};

const ISO_639_2T_ALIASES = {
  bo: 'bod', cs: 'ces', cy: 'cym', de: 'deu', el: 'ell', eu: 'eus', fa: 'fas',
  fr: 'fra', hy: 'hye', is: 'isl', ka: 'kat', mi: 'mri', mk: 'mkd', ms: 'msa',
  my: 'mya', nl: 'nld', ro: 'ron', sk: 'slk', sq: 'sqi', zh: 'zho'
};

const ISO_639_2_TO_1 = (() => {
  const m = {};
  for (const [k1, k2] of Object.entries(ISO_639_1_TO_2)) m[k2] = k1;
  for (const [k1, k2t] of Object.entries(ISO_639_2T_ALIASES)) m[k2t] = k1;
  m.pob = 'pt';
  m.spl = 'es';
  return m;
})();

const ISO_639_1_SCRIPTS = {
  am: /[\u1200-\u137F]/,
  ar: /[\u0600-\u06FF]/,
  bn: /[\u0980-\u09FF]/,
  el: /[\u0370-\u03FF]/,
  gu: /[\u0A80-\u0AFF]/,
  he: /[\u0590-\u05FF]/,
  hi: /[\u0900-\u097F]/,
  hy: /[\u0530-\u058F]/,
  ja: /[\u3040-\u30FF]/,
  ka: /[\u10A0-\u10FF]/,
  km: /[\u1780-\u17FF]/,
  kn: /[\u0C80-\u0CFF]/,
  ko: /[\uAC00-\uD7AF]/,
  ml: /[\u0D00-\u0D7F]/,
  my: /[\u1000-\u109F]/,
  pa: /[\u0A00-\u0A7F]/,
  ru: /[А-Яа-яЁё]/,
  si: /[\u0D80-\u0DFF]/,
  ta: /[\u0B80-\u0BFF]/,
  te: /[\u0C00-\u0C7F]/,
  th: /[\u0E00-\u0E7F]/,
  uk: /[\u0404\u0406\u0407\u0490\u0491\u0454\u0456\u0457]/,
  zh: /[\u4E00-\u9FFF]/
};

const ISO_639_1_NATIVE_HINTS = {
  en: 'English', es: 'Español', fr: 'Français', de: 'Deutsch', it: 'Italiano',
  pt: 'Português', hi: 'हिन्दी', ta: 'தமிழ்', ja: '日本語', ko: '한국어',
  ru: 'Русский', nl: 'Nederlands', pl: 'Polski', tr: 'Türkçe', ar: 'العربية',
  te: 'తెలుగు', ml: 'മലയാളം', kn: 'ಕನ್ನಡ', bn: 'বাংলা', pa: 'ਪੰਜਾਬੀ',
  mr: 'मराठी', gu: 'ગુજરાતી', ur: 'اردو', si: 'සිංහල', zh: '中文',
  vi: 'Tiếng Việt', th: 'ไทย', id: 'Bahasa Indonesia', ms: 'Bahasa Melayu',
  uk: 'Українська', sv: 'Svenska', no: 'Norsk', da: 'Dansk', fi: 'Suomi',
  el: 'Ελληνικά', he: 'עברית', cs: 'Čeština', sk: 'Slovenčina', ro: 'Română',
  hu: 'Magyar', bg: 'Български', hr: 'Hrvatski', sr: 'Српски', fa: 'فارسی',
  tl: 'Tagalog', sw: 'Kiswahili'
};

let LANG_DISPLAY_NAMES_EN = null;
try {
  if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
    LANG_DISPLAY_NAMES_EN = new Intl.DisplayNames(['en'], { type: 'language' });
  }
} catch (_) {}

function getIsoLangLabel(code) {
  const c = String(code || '').toLowerCase();
  if (!c) return '';
  if (LANG_DISPLAY_NAMES_EN) {
    try {
      const name = LANG_DISPLAY_NAMES_EN.of(c);
      if (name && name.toLowerCase() !== c) return name;
    } catch (_) {}
  }
  return c.toUpperCase();
}

function isValidPrefLang(code) {
  const clean = String(code || '').trim().toLowerCase();
  return clean === 'any' || Boolean(ISO_639_1_TO_2[clean]);
}

function normalizeSubLangToIso639_2(rawLang = '') {
  const cleaned = String(rawLang || '').trim().toLowerCase();
  if (!cleaned) return 'eng';
  const base = cleaned.split(/[-_]/)[0];
  if (ISO_639_1_TO_2[base]) return ISO_639_1_TO_2[base];
  if (ISO_639_2_TO_1[base]) return ISO_639_1_TO_2[ISO_639_2_TO_1[base]] || base;
  for (const code1 of Object.keys(ISO_639_1_TO_2)) {
    const label = getIsoLangLabel(code1).toLowerCase();
    if (label && label === cleaned) return ISO_639_1_TO_2[code1];
  }
  return base;
}

const DEFAULT_USER_CONFIG = {
  upstream: normalizeUpstream(APP_CONFIG.upstreamScraper) || 'https://torrentio.strem.fun',
  hideRisk: !!APP_CONFIG.filterHighBufferRisk,
  region: REGIONS[APP_CONFIG.defaultRegion] ? APP_CONFIG.defaultRegion : 'GB',
  realDebrid: '',
  tmdbApiKey: '',
  youtubeSubs: '',
  youtubeApiKey: '',
  twitchFollows: '',
  twitchClientId: '',
  subdlApiKey: '',
  subsourceApiKey: '',
  prefLang: 'en',
  invalidPrefLang: '',
  dubPref: 'dub_or_orig',
  maxQuality: 'any',
  subMode: 'all'
};

function decodeUserConfig(segment) {
  const cfg = { ...DEFAULT_USER_CONFIG };
  if (!segment) return cfg;
  const upper = segment.toUpperCase();
  if (REGIONS[upper]) {
    cfg.region = upper;
    return cfg;
  }
  // Direct Torrentio-style realdebrid=TOKEN segment support
  if (segment.startsWith('realdebrid=')) {
    const rawToken = segment.slice('realdebrid='.length).trim();
    if (/^[A-Za-z0-9_-]{10,128}$/.test(rawToken)) {
      cfg.realDebrid = rawToken;
    }
    return cfg;
  }
  try {
    const json = JSON.parse(Buffer.from(segment, 'base64url').toString('utf-8'));
    if (json && typeof json === 'object') {
      const up = normalizeUpstream(json.upstream);
      if (up) cfg.upstream = up;
      if (typeof json.hideRisk === 'boolean') cfg.hideRisk = json.hideRisk;
      if (typeof json.region === 'string' && REGIONS[json.region.toUpperCase()]) cfg.region = json.region.toUpperCase();
      if (typeof json.prefLang === 'string') {
        const cleanLang = json.prefLang.trim().toLowerCase();
        if (isValidPrefLang(cleanLang)) {
          cfg.prefLang = cleanLang;
        } else if (cleanLang) {
          cfg.invalidPrefLang = cleanLang.slice(0, 24);
        }
      }
      if (typeof json.dubPref === 'string') {
        const cleanDub = json.dubPref.trim().toLowerCase();
        if (SUPPORTED_DUB_PREFS.includes(cleanDub)) cfg.dubPref = cleanDub;
      }
      if (typeof json.maxQuality === 'string') {
        const cleanQual = json.maxQuality.trim().toLowerCase();
        if (SUPPORTED_MAX_QUALITIES.includes(cleanQual)) cfg.maxQuality = cleanQual;
      }
      if (typeof json.subMode === 'string') {
        const cleanSubMode = json.subMode.trim().toLowerCase();
        if (SUPPORTED_SUB_MODES.includes(cleanSubMode)) cfg.subMode = cleanSubMode;
      }
      const rawRd = json.realDebrid || json.rdToken || json.debridToken || '';
      if (typeof rawRd === 'string') {
        const cleanRd = rawRd.trim();
        if (/^[A-Za-z0-9_-]{10,128}$/.test(cleanRd)) {
          cfg.realDebrid = cleanRd;
        }
      }
      if (typeof json.youtubeSubs === 'string') {
        cfg.youtubeSubs = json.youtubeSubs.trim().slice(0, 500);
      }
      if (typeof json.youtubeApiKey === 'string') {
        const cleanYtKey = json.youtubeApiKey.trim();
        if (/^[A-Za-z0-9_-]{15,100}$/.test(cleanYtKey)) {
          cfg.youtubeApiKey = cleanYtKey;
        }
      }
      if (typeof json.twitchFollows === 'string') {
        cfg.twitchFollows = json.twitchFollows.trim().slice(0, 500);
      }
      if (typeof json.twitchClientId === 'string') {
        const cleanTwId = json.twitchClientId.trim();
        if (/^[A-Za-z0-9_-]{10,100}$/.test(cleanTwId)) {
          cfg.twitchClientId = cleanTwId;
        }
      }
      if (typeof json.subdlApiKey === 'string') {
        const cleanSubdlKey = json.subdlApiKey.trim();
        if (/^[A-Za-z0-9_-]{10,128}$/.test(cleanSubdlKey)) {
          cfg.subdlApiKey = cleanSubdlKey;
        }
      }
      if (typeof json.subsourceApiKey === 'string') {
        const cleanSubsourceKey = json.subsourceApiKey.trim();
        if (/^[A-Za-z0-9._-]{6,128}$/.test(cleanSubsourceKey)) {
          cfg.subsourceApiKey = cleanSubsourceKey;
        }
      }
      if (typeof json.tmdbApiKey === 'string') {
        const cleanTmdbKey = json.tmdbApiKey.trim();
        if (/^[A-Za-z0-9._-]{16,320}$/.test(cleanTmdbKey)) {
          cfg.tmdbApiKey = cleanTmdbKey;
        }
      }
    }
  } catch (e) {
    // Invalid config segment -> safe defaults
  }
  return cfg;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Last upstream scraper result (diagnostics only; never includes URLs/keys)
const UPSTREAM_HEALTH = { lastStatus: null, lastError: null, lastStreams: null, at: null };

// -------------------------------------------------------------
// ANONYMIZED ANALYTICS & INSTALL COUNTER (Zero-Knowledge / GDPR Compliant)
// Tracks installs & request volume using SHA-256 salted hashes.
// Zero raw IPs or personal info are ever logged or persisted.
// -------------------------------------------------------------
const IS_SERVERLESS = Boolean(
  process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.CF_PAGES
);
const STATS_PATH = IS_SERVERLESS ? '/tmp/stats.json' : path.join(__dirname, 'stats.json');
const STATS_SALT_PATH = path.join(__dirname, '.stats-salt');
let statsSalt = '';
function getStatsSalt() {
  if (statsSalt) return statsSalt;
  if (process.env.STATS_SALT && process.env.STATS_SALT.trim().length >= 8) {
    statsSalt = process.env.STATS_SALT.trim();
    return statsSalt;
  }
  if (!IS_SERVERLESS) {
    try {
      if (fs.existsSync(STATS_SALT_PATH)) {
        const saved = fs.readFileSync(STATS_SALT_PATH, 'utf-8').trim();
        if (saved.length >= 16) {
          statsSalt = saved;
          return statsSalt;
        }
      }
      statsSalt = crypto.randomBytes(16).toString('hex');
      fs.writeFileSync(STATS_SALT_PATH, statsSalt, { mode: 0o600 });
      return statsSalt;
    } catch (_) {}
  }
  statsSalt = crypto.randomBytes(16).toString('hex');
  return statsSalt;
}

const COUNTRY_METADATA = {
  GB: { name: 'United Kingdom', flag: '🇬🇧' },
  US: { name: 'United States', flag: '🇺🇸' },
  IE: { name: 'Ireland', flag: '🇮🇪' },
  CA: { name: 'Canada', flag: '🇨🇦' },
  AU: { name: 'Australia', flag: '🇦🇺' },
  IN: { name: 'India', flag: '🇮🇳' },
  DE: { name: 'Germany', flag: '🇩🇪' },
  FR: { name: 'France', flag: '🇫🇷' },
  ES: { name: 'Spain', flag: '🇪🇸' },
  IT: { name: 'Italy', flag: '🇮🇹' },
  NL: { name: 'Netherlands', flag: '🇳🇱' },
  BR: { name: 'Brazil', flag: '🇧🇷' },
  MX: { name: 'Mexico', flag: '🇲🇽' },
  PT: { name: 'Portugal', flag: '🇵🇹' },
  PL: { name: 'Poland', flag: '🇵🇱' },
  SE: { name: 'Sweden', flag: '🇸🇪' },
  NO: { name: 'Norway', flag: '🇳🇴' },
  DK: { name: 'Denmark', flag: '🇩🇰' },
  FI: { name: 'Finland', flag: '🇫🇮' },
  BE: { name: 'Belgium', flag: '🇧🇪' },
  CH: { name: 'Switzerland', flag: '🇨🇭' },
  AT: { name: 'Austria', flag: '🇦🇹' },
  NZ: { name: 'New Zealand', flag: '🇳🇿' },
  ZA: { name: 'South Africa', flag: '🇿🇦' },
  SG: { name: 'Singapore', flag: '🇸🇬' },
  JP: { name: 'Japan', flag: '🇯🇵' },
  KR: { name: 'South Korea', flag: '🇰🇷' },
  AE: { name: 'UAE', flag: '🇦🇪' },
  PH: { name: 'Philippines', flag: '🇵🇭' },
  ID: { name: 'Indonesia', flag: '🇮🇩' },
  MY: { name: 'Malaysia', flag: '🇲🇾' },
  TR: { name: 'Turkey', flag: '🇹🇷' },
  RO: { name: 'Romania', flag: '🇷🇴' },
  GR: { name: 'Greece', flag: '🇬🇷' },
  CZ: { name: 'Czechia', flag: '🇨🇿' },
  HU: { name: 'Hungary', flag: '🇭🇺' },
  AR: { name: 'Argentina', flag: '🇦🇷' },
  CO: { name: 'Colombia', flag: '🇨🇴' },
  CL: { name: 'Chile', flag: '🇨🇱' },
  UNK: { name: 'Unknown / Direct', flag: '🌐' }
};

const REGION_DISPLAY_NAMES = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' });
  } catch (_) {
    return null;
  }
})();

function getCountryInfo(code) {
  const c = String(code || 'UNK').toUpperCase();
  if (COUNTRY_METADATA[c]) return { code: c, ...COUNTRY_METADATA[c] };
  if (/^[A-Z]{2}$/.test(c)) {
    const flag = String.fromCodePoint(...[...c].map(ch => 127397 + ch.charCodeAt(0)));
    let resolvedName = c;
    try {
      const display = REGION_DISPLAY_NAMES ? REGION_DISPLAY_NAMES.of(c) : '';
      if (display && display !== c && !/unknown region/i.test(display)) {
        resolvedName = display;
      }
    } catch (_) {}
    return { code: c, name: resolvedName, flag };
  }
  return { code: 'UNK', name: 'Unknown / Direct', flag: '🌐' };
}

function getTmdbRegion(regionCode) {
  const code = String(regionCode || 'GB').toUpperCase();
  if (code === 'ALL' || !/^[A-Z]{2}$/.test(code)) return 'GB';
  return code;
}

const ID_TITLE_CACHE = new Map();

function loadStats() {
  const todayUtc = new Date().toISOString().slice(0, 10);
  try {
    if (fs.existsSync(STATS_PATH)) {
      const data = JSON.parse(fs.readFileSync(STATS_PATH, 'utf-8'));
      const savedDay = typeof data.dailyDate === 'string' ? data.dailyDate : todayUtc;
      return {
        startedAt: data.startedAt || new Date().toISOString(),
        dailyDate: todayUtc,
        dailyDynamicRequests: savedDay === todayUtc ? (Number(data.dailyDynamicRequests) || 0) : 0,
        totalRequests: data.totalRequests || 0,
        manifestRequests: data.manifestRequests || 0,
        catalogRequests: data.catalogRequests || 0,
        metaRequests: data.metaRequests || 0,
        streamRequests: data.streamRequests || 0,
        subtitleRequests: data.subtitleRequests || 0,
        youtubeSearches: data.youtubeSearches || 0,
        twitchRequests: data.twitchRequests || 0,
        tvGuideRequests: data.tvGuideRequests || 0,
        drmFreeRequests: data.drmFreeRequests || 0,
        estimatedInstalls: data.estimatedInstalls || 0,
        uniqueClients: new Set(data.uniqueClientHashes || []),
        rdClients: new Set(data.rdClientHashes || []),
        freeClients: new Set(data.freeClientHashes || []),
        rdStreamRequests: data.rdStreamRequests || 0,
        freeStreamRequests: data.freeStreamRequests || 0,
        countryCounts: data.countryCounts || {},
        clientCountries: data.clientCountries || {},
        popularMovies: data.popularMovies || {},
        popularSeries: data.popularSeries || {},
        popularChannels: data.popularChannels || {},
        lastRequestAt: data.lastRequestAt || null
      };
    }
  } catch (e) {
    console.error('[Stats] Corrupt stats.json detected; backing up:', e.message);
    try {
      fs.renameSync(STATS_PATH, `${STATS_PATH}.corrupt-${Date.now()}`);
    } catch (_) {}
  }
  return {
    startedAt: new Date().toISOString(),
    dailyDate: todayUtc,
    dailyDynamicRequests: 0,
    totalRequests: 0,
    manifestRequests: 0,
    catalogRequests: 0,
    metaRequests: 0,
    streamRequests: 0,
    rdStreamRequests: 0,
    freeStreamRequests: 0,
    subtitleRequests: 0,
    youtubeSearches: 0,
    twitchRequests: 0,
    tvGuideRequests: 0,
    drmFreeRequests: 0,
    estimatedInstalls: 0,
    uniqueClients: new Set(),
    rdClients: new Set(),
    freeClients: new Set(),
    countryCounts: {},
    clientCountries: {},
    popularMovies: {},
    popularSeries: {},
    popularChannels: {},
    lastRequestAt: null
  };
}

const STATS = loadStats();
let serverBootTime = 0;
function getServerBootTime() {
  if (!serverBootTime) {
    serverBootTime = Date.now();
    if (!STATS.startedAt || STATS.startedAt.startsWith('1970')) {
      STATS.startedAt = new Date(serverBootTime).toISOString();
    }
  }
  return serverBootTime;
}

let saveStatsTimer = null;
function persistStats() {
  if (IS_CLOUDFLARE_WORKER || saveStatsTimer) return;
  saveStatsTimer = setTimeout(() => {
    saveStatsTimer = null;
    try {
      const tmpPath = `${STATS_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(exportStatsSnapshot(), null, 2), 'utf-8');
      fs.renameSync(tmpPath, STATS_PATH);
    } catch (e) {}
  }, 3000);
}

function recordPopularItem(category, id, title, extraMeta = {}) {
  if (!id || !title) return;
  const bucketKey = category === 'movie'
    ? 'popularMovies'
    : (category === 'series' ? 'popularSeries' : 'popularChannels');
  if (!STATS[bucketKey] || typeof STATS[bucketKey] !== 'object') STATS[bucketKey] = {};
  const bucket = STATS[bucketKey];
  const key = String(id).trim();
  const prev = bucket[key] || { id: key, title: String(title).trim(), count: 0 };
  bucket[key] = {
    ...prev,
    ...extraMeta,
    id: key,
    title: String(title || prev.title).trim(),
    count: (prev.count || 0) + 1,
    lastSeen: new Date().toISOString()
  };
  const keys = Object.keys(bucket);
  if (keys.length > 300) {
    const sorted = Object.entries(bucket).sort((a, b) => (b[1].count || 0) - (a[1].count || 0)).slice(0, 200);
    STATS[bucketKey] = Object.fromEntries(sorted);
  }
  persistStats();
}

const RECENT_ACTIVITY = [];

function topBucketEntries(bucket, maxEntries = 50) {
  if (!bucket || typeof bucket !== 'object') return {};
  const entries = Object.entries(bucket);
  if (entries.length <= maxEntries) return bucket;
  entries.sort((a, b) => (b[1]?.count || 0) - (a[1]?.count || 0));
  return Object.fromEntries(entries.slice(0, maxEntries));
}

/** Serialize live telemetry & leaderboards for file/Edge persistence. */
function exportStatsSnapshot() {
  return {
    startedAt: STATS.startedAt,
    dailyDate: STATS.dailyDate || new Date().toISOString().slice(0, 10),
    dailyDynamicRequests: STATS.dailyDynamicRequests || 0,
    totalRequests: STATS.totalRequests || 0,
    manifestRequests: STATS.manifestRequests || 0,
    catalogRequests: STATS.catalogRequests || 0,
    metaRequests: STATS.metaRequests || 0,
    streamRequests: STATS.streamRequests || 0,
    rdStreamRequests: STATS.rdStreamRequests || 0,
    freeStreamRequests: STATS.freeStreamRequests || 0,
    subtitleRequests: STATS.subtitleRequests || 0,
    youtubeSearches: STATS.youtubeSearches || 0,
    twitchRequests: STATS.twitchRequests || 0,
    tvGuideRequests: STATS.tvGuideRequests || 0,
    drmFreeRequests: STATS.drmFreeRequests || 0,
    estimatedInstalls: Math.max(STATS.estimatedInstalls || 0, STATS.uniqueClients ? STATS.uniqueClients.size : 0),
    rdClientsCount: STATS.rdClients ? STATS.rdClients.size : 0,
    freeClientsCount: STATS.freeClients ? STATS.freeClients.size : 0,
    uniqueClientHashes: Array.from(STATS.uniqueClients || []).slice(-500),
    rdClientHashes: Array.from(STATS.rdClients || []).slice(-250),
    freeClientHashes: Array.from(STATS.freeClients || []).slice(-500),
    countryCounts: STATS.countryCounts || {},
    clientCountries: Object.fromEntries(Object.entries(STATS.clientCountries || {}).slice(-500)),
    popularMovies: topBucketEntries(STATS.popularMovies, 50),
    popularSeries: topBucketEntries(STATS.popularSeries, 50),
    popularChannels: topBucketEntries(STATS.popularChannels, 50),
    lastRequestAt: STATS.lastRequestAt || null,
    edgeCacheHits: STATS.edgeCacheHits || 0,
    edgeCacheMisses: STATS.edgeCacheMisses || 0,
    lastEdgeColo: STATS.lastEdgeColo || '',
    recentActivity: RECENT_ACTIVITY.slice(0, 15),
    savedAt: new Date().toISOString()
  };
}

/** Merge a persisted telemetry snapshot into the active STATS store without regressing counts. */
function importStatsSnapshot(data) {
  if (!data || typeof data !== 'object') return;
  const todayUtc = new Date().toISOString().slice(0, 10);
  if (typeof data.dailyDate === 'string' && data.dailyDate === todayUtc && typeof data.dailyDynamicRequests === 'number' && Number.isFinite(data.dailyDynamicRequests)) {
    STATS.dailyDate = todayUtc;
    STATS.dailyDynamicRequests = Math.max(STATS.dailyDynamicRequests || 0, data.dailyDynamicRequests);
  }
  const numericFields = [
    'totalRequests', 'manifestRequests', 'catalogRequests', 'metaRequests',
    'streamRequests', 'rdStreamRequests', 'freeStreamRequests', 'subtitleRequests',
    'youtubeSearches', 'twitchRequests', 'tvGuideRequests', 'drmFreeRequests',
    'estimatedInstalls', 'edgeCacheHits', 'edgeCacheMisses'
  ];
  for (const field of numericFields) {
    if (typeof data[field] === 'number' && Number.isFinite(data[field])) {
      STATS[field] = Math.max(STATS[field] || 0, data[field]);
    }
  }
  if (typeof data.startedAt === 'string' && !data.startedAt.startsWith('1970')) {
    if (!STATS.startedAt || STATS.startedAt.startsWith('1970') || data.startedAt < STATS.startedAt) {
      STATS.startedAt = data.startedAt;
    }
  }
  if (typeof data.lastRequestAt === 'string' && (!STATS.lastRequestAt || data.lastRequestAt > STATS.lastRequestAt)) {
    STATS.lastRequestAt = data.lastRequestAt;
  }
  if (typeof data.lastEdgeColo === 'string' && !STATS.lastEdgeColo) {
    STATS.lastEdgeColo = data.lastEdgeColo;
  }
  if (!STATS.uniqueClients) STATS.uniqueClients = new Set();
  if (!STATS.rdClients) STATS.rdClients = new Set();
  if (!STATS.freeClients) STATS.freeClients = new Set();
  for (const h of (data.uniqueClientHashes || [])) STATS.uniqueClients.add(h);
  for (const h of (data.rdClientHashes || [])) STATS.rdClients.add(h);
  for (const h of (data.freeClientHashes || [])) STATS.freeClients.add(h);

  if (data.countryCounts && typeof data.countryCounts === 'object') {
    if (!STATS.countryCounts) STATS.countryCounts = {};
    for (const [cc, count] of Object.entries(data.countryCounts)) {
      STATS.countryCounts[cc] = Math.max(STATS.countryCounts[cc] || 0, Number(count) || 0);
    }
  }
  if (data.clientCountries && typeof data.clientCountries === 'object') {
    STATS.clientCountries = { ...data.clientCountries, ...(STATS.clientCountries || {}) };
  }
  for (const bucketKey of ['popularMovies', 'popularSeries', 'popularChannels']) {
    if (data[bucketKey] && typeof data[bucketKey] === 'object') {
      if (!STATS[bucketKey]) STATS[bucketKey] = {};
      for (const [k, item] of Object.entries(data[bucketKey])) {
        const cur = STATS[bucketKey][k];
        if (!cur || (item && (item.count || 0) > (cur.count || 0))) {
          STATS[bucketKey][k] = item;
        }
      }
    }
  }
  if (RECENT_ACTIVITY.length === 0 && Array.isArray(data.recentActivity)) {
    RECENT_ACTIVITY.push(...data.recentActivity.slice(0, 15));
  }
}

function recordClient(req, userConfig = DEFAULT_USER_CONFIG, pathname = '/') {
  // Capture latest Cloudflare Edge metrics regardless of route
  if (req.headers['x-cf-colo']) {
    STATS.lastEdgeColo = String(req.headers['x-cf-colo']).toUpperCase();
  }
  if (req.headers['x-cf-edge-hits'] !== undefined) {
    STATS.edgeCacheHits = Math.max(STATS.edgeCacheHits || 0, parseInt(req.headers['x-cf-edge-hits'], 10) || 0);
  }
  if (req.headers['x-cf-edge-misses'] !== undefined) {
    STATS.edgeCacheMisses = Math.max(STATS.edgeCacheMisses || 0, parseInt(req.headers['x-cf-edge-misses'], 10) || 0);
  }

  // 1. Ignore configure/landing pages, internal APIs, health checks, static assets, and favicon from install/client counts
  if (pathname === '/' || pathname === '/configure' || pathname.startsWith('/_vercel') || pathname === '/api/stats' || pathname === '/api/health' || pathname === '/api/feedback' || pathname === '/config' || pathname === '/info' || pathname === '/gradio_api/info' || pathname === '/startup-events' || pathname === '/icon.png' || pathname === '/background.png' || pathname === '/favicon.ico') {
    return;
  }

  const ua = req.headers['user-agent'] || 'unknown';
  const uaLower = ua.toLowerCase();

  // 2. Filter out bots, automated crawlers, uptime checkers, and command-line scripts (curl/python)
  if (uaLower.includes('bot') || uaLower.includes('crawl') || uaLower.includes('spider') || uaLower.includes('curl') || uaLower.includes('wget') || uaLower.includes('python') || uaLower.includes('uptime') || uaLower.includes('headless')) {
    return;
  }

  // 3. Normalize client identity strictly by IP hash so Stremio UI + Player + Internal server on one device count as 1 user
  getServerBootTime();
  const todayUtc = new Date().toISOString().slice(0, 10);
  if (STATS.dailyDate !== todayUtc) {
    STATS.dailyDate = todayUtc;
    STATS.dailyDynamicRequests = 0;
  }
  STATS.dailyDynamicRequests = (STATS.dailyDynamicRequests || 0) + 1;

  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
  const hash = crypto.createHash('sha256').update(ip + getStatsSalt()).digest('hex').slice(0, 16);

  if (!STATS.uniqueClients) STATS.uniqueClients = new Set();
  if (!STATS.rdClients) STATS.rdClients = new Set();
  if (!STATS.freeClients) STATS.freeClients = new Set();

  STATS.uniqueClients.add(hash);
  STATS.totalRequests++;
  STATS.lastRequestAt = new Date().toISOString();
  STATS.estimatedInstalls = Math.max(STATS.estimatedInstalls, STATS.uniqueClients.size);

  const rawCountry = String(req.headers['x-vercel-ip-country'] || req.headers['cf-ipcountry'] || '').trim().toUpperCase();
  const countryCode = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : 'UNK';
  if (!STATS.countryCounts || typeof STATS.countryCounts !== 'object') STATS.countryCounts = {};
  if (!STATS.clientCountries || typeof STATS.clientCountries !== 'object') STATS.clientCountries = {};
  STATS.countryCounts[countryCode] = (STATS.countryCounts[countryCode] || 0) + 1;
  STATS.clientCountries[hash] = countryCode;
  const ccKeys = Object.keys(STATS.clientCountries);
  if (ccKeys.length > 5000) {
    for (const oldKey of ccKeys.slice(0, ccKeys.length - 5000)) {
      delete STATS.clientCountries[oldKey];
    }
  }

  const hasRd = Boolean(userConfig && userConfig.realDebrid);
  if (hasRd) {
    STATS.rdClients.add(hash);
    STATS.freeClients.delete(hash); // Upgrade to RD if previously visited free
  } else if (!STATS.rdClients.has(hash)) {
    STATS.freeClients.add(hash);
  }

  const countryInfo = getCountryInfo(countryCode);
  // Record into recent activity ring buffer (max 15 items)
  RECENT_ACTIVITY.unshift({
    time: new Date().toISOString(),
    endpoint: pathname.split('/')[1] || 'root',
    tier: hasRd ? '⚡ Real-Debrid' : '🆓 Free P2P',
    client: hash.slice(0, 6),
    country: countryCode,
    flag: countryInfo.flag
  });
  if (RECENT_ACTIVITY.length > 15) RECENT_ACTIVITY.pop();
}

function formatUptime(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(' ');
}

// Helper to safely parse incoming JSON request bodies (max 32KB)
function readJsonBody(req, maxBytes = 32768) {
  if (typeof req._rawBody === 'string') {
    if (Buffer.byteLength(req._rawBody, 'utf8') > maxBytes) {
      return Promise.reject(new Error('Payload too large'));
    }
    try {
      return Promise.resolve(req._rawBody ? JSON.parse(req._rawBody) : {});
    } catch (e) {
      return Promise.reject(new Error('Invalid JSON format'));
    }
  }
  return new Promise((resolve, reject) => {
    let body = '';
    let bytes = 0;
    req.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      body += chunk;
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(new Error('Invalid JSON format'));
      }
    });
    req.on('error', reject);
  });
}

// -------------------------------------------------------------
// COMMUNITY FEEDBACK & COMMENTS ENGINE
// Anonymized community discussion & suggestions system.
// -------------------------------------------------------------
const FEEDBACK_PATH = IS_SERVERLESS ? '/tmp/feedback.json' : path.join(__dirname, 'feedback.json');
function loadFeedback() {
  try {
    if (fs.existsSync(FEEDBACK_PATH)) {
      const data = JSON.parse(fs.readFileSync(FEEDBACK_PATH, 'utf-8'));
      if (Array.isArray(data) && data.length > 0) return data;
    }
  } catch (e) {}
  return [
    {
      id: 'pinned-1',
      name: 'NightKnight',
      badge: '👑 Creator',
      category: 'Announcement',
      message: 'Welcome to NightKnight Cinema! Feel free to leave comments, request movies/series, or suggest new streaming platforms right here or on GitHub.',
      createdAt: '2026-10-25T12:00:00.000Z'
    }
  ];
}

const FEEDBACK_LIST = loadFeedback();
const FEEDBACK_RATE_LIMIT = new Map();

function persistFeedback() {
  try {
    fs.writeFileSync(FEEDBACK_PATH, JSON.stringify(FEEDBACK_LIST, null, 2), 'utf-8');
  } catch (e) {}
}

// Simple in-memory cache with TTL
const cache = new Map();
function getCache(key) {
  const item = cache.get(key);
  if (!item) return null;
  if (Date.now() > item.expiresAt) {
    cache.delete(key);
    return null;
  }
  return item.value;
}
function setCache(key, value, ttlSeconds = 1800) {
  if (cache.size > 3000) {
    const oldestKey = cache.keys().next().value;
    cache.delete(oldestKey);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}

// Genre mappings for TMDb
const MOVIE_GENRES = {
  'Action': 28,
  'Adventure': 12,
  'Animation': 16,
  'Comedy': 35,
  'Crime': 80,
  'Documentary': 99,
  'Drama': 18,
  'Family': 10751,
  'Fantasy': 14,
  'History': 36,
  'Horror': 27,
  'Music': 10402,
  'Mystery': 9648,
  'Romance': 10749,
  'Science Fiction': 878,
  'Thriller': 53,
  'War': 10752,
  'Western': 37
};

const TV_GENRES = {
  'Action & Adventure': 10759,
  'Animation': 16,
  'Comedy': 35,
  'Crime': 80,
  'Documentary': 99,
  'Drama': 18,
  'Family': 10751,
  'Kids': 10762,
  'Mystery': 9648,
  'News': 10763,
  'Reality-TV': 10764,
  'Sci-Fi & Fantasy': 10765,
  'Soap': 10766,
  'War & Politics': 10768,
  'Western': 37
};

const SORTABLE_MOVIE_GENRES = [
  'All Genres',
  'Action',
  'Adventure',
  'Animation',
  'Anime',
  'Isekai Anime',
  'Shonen Anime',
  'Mecha Anime',
  'Slice of Life Anime',
  'Comedy',
  'Crime',
  'Cyberpunk',
  'Dark Fantasy',
  'Documentary',
  'Drama',
  'Dungeon & RPG',
  'Family',
  'Fantasy',
  'Film-Noir',
  'History',
  'Horror',
  'Korean Cinema',
  'Martial Arts',
  'Monsters',
  'Murder Mystery',
  'Music',
  'Mystery',
  'Romance',
  'Rom-Com',
  'Science Fiction',
  'Sports',
  'Stand-Up Comedy',
  'Superhero',
  'Thriller',
  'True Crime',
  'War',
  'Western'
];

const SORTABLE_SERIES_GENRES = [
  'All Genres',
  'Action & Adventure',
  'Animation',
  'Anime',
  'Isekai Anime',
  'Shonen Anime',
  'Mecha Anime',
  'Slice of Life Anime',
  'Comedy',
  'Crime',
  'Cyberpunk',
  'Dark Fantasy',
  'Documentary',
  'Drama',
  'Dungeon & RPG',
  'Family',
  'Fantasy',
  'Game Shows',
  'Horror',
  'K-Drama',
  'Kids',
  'Martial Arts',
  'Monsters',
  'Murder Mystery',
  'Music',
  'Mystery',
  'Reality-TV',
  'Romance',
  'Rom-Com',
  'Science Fiction',
  'Soap Operas',
  'Sports',
  'Stand-Up Comedy',
  'Superhero',
  'Thriller',
  'True Crime',
  'War & Politics',
  'Western'
];

const DECADE_MOVIE_GENRES = ['All Genres (Most Iconic)', 'All Genres (Top Rated)', ...SORTABLE_MOVIE_GENRES.slice(1)];
const DECADE_SERIES_GENRES = ['All Genres (Most Iconic)', 'All Genres (Top Rated)', ...SORTABLE_SERIES_GENRES.slice(1)];

const DECADE_MOVIE_OVERVIEW_OPTIONS = [
  '2020s — Most Popular',
  '2020s — Top Rated',
  '2020s — Newest Releases',
  '2010s — All-Time Hits',
  '2010s — Top Rated',
  '2000s — All-Time Hits',
  '2000s — Top Rated',
  '1990s — All-Time Hits',
  '1990s — Top Rated',
  '1980s — All-Time Hits',
  '1980s — Top Rated',
  '1970s — All-Time Hits',
  '1970s — Top Rated',
  '1960s — All-Time Hits',
  '1960s — Top Rated',
  '1950s & Earlier Classics'
];

const DECADE_SERIES_OVERVIEW_OPTIONS = [
  '2020s — Most Popular',
  '2020s — Top Rated',
  '2020s — Newest Releases',
  '2010s — All-Time Hits',
  '2010s — Top Rated',
  '2000s — All-Time Hits',
  '2000s — Top Rated',
  '1990s — All-Time Hits',
  '1990s — Top Rated',
  '1980s — All-Time Hits',
  '1980s — Top Rated',
  '1970s — All-Time Hits',
  '1960s & Earlier Classic TV'
];

const DECADE_CATALOG_RANGES = {
  decade_2020s_movies: { gte: '2020-01-01', lte: '2029-12-31' },
  decade_2010s_movies: { gte: '2010-01-01', lte: '2019-12-31' },
  decade_2000s_movies: { gte: '2000-01-01', lte: '2009-12-31' },
  decade_1990s_movies: { gte: '1990-01-01', lte: '1999-12-31' },
  decade_1980s_movies: { gte: '1980-01-01', lte: '1989-12-31' },
  decade_1970s_movies: { gte: '1970-01-01', lte: '1979-12-31' },
  decade_classics_movies: { gte: '1920-01-01', lte: '1969-12-31' },
  decade_2020s_series: { gte: '2020-01-01', lte: '2029-12-31' },
  decade_2010s_series: { gte: '2010-01-01', lte: '2019-12-31' },
  decade_2000s_series: { gte: '2000-01-01', lte: '2009-12-31' },
  decade_1990s_series: { gte: '1990-01-01', lte: '1999-12-31' },
  decade_1980s_series: { gte: '1980-01-01', lte: '1989-12-31' },
  decade_classics_series: { gte: '1950-01-01', lte: '1979-12-31' }
};

function getManifest(baseUrl, userConfig = DEFAULT_USER_CONFIG, rootUrl = baseUrl) {
  const regionCode = (userConfig && userConfig.region) || 'GB';
  const regionName = REGIONS[regionCode] || 'United Kingdom';
  const cachedMergedTv = getCache(`tv:merged:${regionCode}`);
  const regionalChannelsList = cachedMergedTv || (regionCode === 'ALL'
    ? Object.values(REGIONAL_CHANNELS).flat()
    : (REGIONAL_CHANNELS[regionCode] || REGIONAL_CHANNELS.GB));
  const standardTvGenres = ['All Channels', 'News & Info', 'Entertainment', 'Movies & Drama', 'Sports', 'Radio & Music', 'Kids & Family', 'Documentary', 'Live TV', 'YouTube Ⓨ', 'Twitch Ⓣ'];
  const regionalGenres = [...new Set([...standardTvGenres, ...regionalChannelsList.flatMap(c => c.genres)])];
  const drmFreeGenres = ['All Titles', ...new Set(DRM_FREE_MOVIES.flatMap(m => m.genres))];
  const hasRd = Boolean(userConfig && userConfig.realDebrid);

  const manifest = {
    id: 'org.stremio.nightknight.cinema',
    version: ADDON_VERSION,
    name: hasRd ? 'NightKnight Cinema ⚡ RD' : 'NightKnight Cinema',
    description: `NightKnight Cinema v2.0 (@NightKnight24) — Complete all-in-one cinema & media hub: Multi-Indexer Stream Failover, Resolution & Language/Dubbing Priority Sorter + CAM Shield, ⚡ Real-Debrid Cloud Streams ${hasRd ? 'Active' : '(Click ⚙️ Configure)'}, 2,200+ Global Live TV Channels & Multi-Server TV Guide (EPG), Next-Gen YouTube Channels & Creators, Twitch Live/VODs/Clips & Ad-Free HLS, Global Country & Trending Telemetry, 80+ Language Subtitles, DRM-Free Cinema & Streaming Hubs. Throne: https://throne.com/nightknight24 • GitHub: https://github.com/NightKnight24`,
    logo: `${rootUrl}/icon.png`,
    background: `${rootUrl}/background.png`,
    resources: ['catalog', 'meta', 'stream', 'subtitles'],
    types: ['movie', 'series', 'channel'],
    idPrefixes: ['tmdb:', 'tt', 'yt:', 'twitch:', 'tv:', 'drmfree:'],
    behaviorHints: {
      configurable: true,
      configurationRequired: false
    },
    catalogs: [
      {
        type: 'movie',
        id: 'actor_genre_movies',
        name: 'Movies (NightKnight)',
        pageSize: 20,
        extra: [
          {
            name: 'genre',
            options: [
              'Popular',
              'Trending on NightKnight',
              'Upcoming Releases',
              'Now In Theaters',
              'Top Rated',
              'Trending Today',
              'Trending This Week',
              // Streaming Hubs
              'Netflix',
              'Apple TV+',
              'Max (HBO)',
              'Disney+',
              'Amazon Prime',
              'Paramount+',
              // Franchises & Universes
              'Marvel (MCU)',
              'Star Wars Saga',
              'Harry Potter',
              'Lord of the Rings',
              'James Bond (007)',
              'Studio Ghibli',
              'Christopher Nolan Universe',
              'Quentin Tarantino Universe',
              // Decade Time-Machine
              '2020s Cinema',
              '2010s Hits',
              '2000s Nostalgia',
              '90s Golden Age',
              '80s Retro Classics',
              '70s Vintage Cinema',
              // Curated Deep Genres
              'Action',
              'Adventure',
              'Animation',
              'Anime',
              'Comedy',
              'Crime',
              'Cyberpunk',
              'Documentary',
              'Drama',
              'Family',
              'Fantasy',
              'Film-Noir',
              'History',
              'Horror',
              ...(regionCode === 'IN' ? ['Bollywood Cinema'] : []),
              'Korean Cinema',
              'Martial Arts',
              'Music',
              'Mystery',
              'Romance',
              'Science Fiction',
              'Superhero',
              'Stand-Up Comedy',
              'Thriller',
              'War',
              'Western'
            ],
            isRequired: false
          },
          { name: 'search', isRequired: false },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'series',
        id: 'actor_genre_series',
        name: 'Series (NightKnight)',
        pageSize: 20,
        extra: [
          {
            name: 'genre',
            options: [
              'Popular',
              'Trending on NightKnight',
              'Airing Next 7 Days',
              'Airing Today',
              'Top Rated',
              'Trending Today',
              'Trending This Week',
              // Streaming Hubs
              'Netflix',
              'Apple TV+',
              'Max (HBO)',
              'Disney+',
              'Amazon Prime',
              'Paramount+',
              // TV Universes
              'Marvel (MCU)',
              'Star Wars Saga',
              // Decade Time-Machine
              '2020s TV',
              '2010s TV Hits',
              '2000s TV Classics',
              '90s Nostalgia TV',
              // Curated Deep Genres
              'Action & Adventure',
              'Animation',
              'Anime',
              'Comedy',
              'Crime',
              'Documentary',
              'Drama',
              'Family',
              'Kids',
              ...(regionCode === 'IN' ? ['Indian & Hindi TV'] : []),
              'K-Drama',
              'Mystery',
              'News',
              'Reality-TV',
              'Sci-Fi & Fantasy',
              'War & Politics',
              'Western'
            ],
            isRequired: false
          },
          { name: 'search', isRequired: false },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'series',
        id: 'anime_series',
        name: 'Anime Series (NightKnight)',
        pageSize: 20,
        extra: [
          {
            name: 'genre',
            options: [
              'Popular Anime',
              'Airing Now',
              'Top Rated Anime',
              'Crunchyroll',
              // Demographics
              'Shonen',
              'Seinen',
              'Shojo',
              'Josei',
              // Anime Subgenres & Genres
              'Isekai & Reincarnation',
              'Action & Adventure',
              'Dark Fantasy',
              'Fantasy & Magic',
              'Romance & Rom-Com',
              'Comedy',
              'Slice of Life',
              'Mecha & Giant Robots',
              'Sci-Fi & Cyberpunk',
              'Supernatural & Demons',
              'Horror & Thriller',
              'Mystery & Psychological',
              'Sports',
              'Music & Idol',
              'School Life',
              'Martial Arts & Samurai',
              'Dungeon & RPG',
              'Magical Girl',
              'Boys Love (BL)',
              'Girls Love (GL / Yuri)',
              'Donghua (Chinese Anime)'
            ],
            isRequired: false
          },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'movie',
        id: 'anime_movies',
        name: 'Anime Movies (NightKnight)',
        pageSize: 20,
        extra: [
          {
            name: 'genre',
            options: [
              'Popular Anime',
              'New & Upcoming Anime',
              'Top Rated Anime',
              'Studio Ghibli',
              'Crunchyroll',
              // Demographics
              'Shonen',
              'Seinen',
              'Shojo',
              'Josei',
              // Anime Subgenres & Genres
              'Isekai & Reincarnation',
              'Action & Adventure',
              'Dark Fantasy',
              'Fantasy & Magic',
              'Romance & Rom-Com',
              'Comedy',
              'Slice of Life',
              'Mecha & Giant Robots',
              'Sci-Fi & Cyberpunk',
              'Supernatural & Demons',
              'Horror & Thriller',
              'Mystery & Psychological',
              'Sports',
              'Music & Idol',
              'School Life',
              'Martial Arts & Samurai',
              'Dungeon & RPG',
              'Magical Girl',
              'Boys Love (BL)',
              'Girls Love (GL / Yuri)',
              'Donghua (Chinese Anime)'
            ],
            isRequired: false
          },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'movie',
        id: 'streaming_hub_movies',
        name: 'Streaming Networks (Movies)',
        pageSize: 20,
        extra: [
          {
            name: 'genre',
            options: ['Netflix', 'Apple TV+', 'Max (HBO)', 'Disney+', 'Amazon Prime', 'Paramount+', 'Crunchyroll'],
            isRequired: false
          },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'series',
        id: 'streaming_hub_series',
        name: 'Streaming Networks (Series)',
        pageSize: 20,
        extra: [
          {
            name: 'genre',
            options: ['Netflix', 'Apple TV+', 'Max (HBO)', 'Disney+', 'Amazon Prime', 'Paramount+', 'Crunchyroll'],
            isRequired: false
          },
          { name: 'skip', isRequired: false }
        ]
      },
      // Sort-by-Genre Discover Catalogs (isRequired: true keeps Home Board clean while surfacing in Discover dropdown)
      {
        type: 'movie',
        id: 'top_rated_movies',
        name: 'Top Rated Movies (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: SORTABLE_MOVIE_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'movie',
        id: 'newest_movies',
        name: 'Newest Movies (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: SORTABLE_MOVIE_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'series',
        id: 'top_rated_series',
        name: 'Top Rated Series (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: SORTABLE_SERIES_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'series',
        id: 'newest_series',
        name: 'Newest Series (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: SORTABLE_SERIES_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      // Decade Overview & Decade-by-Genre Discover Catalogs
      {
        type: 'movie',
        id: 'decades_movies',
        name: 'Decades Overview (Movies)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_MOVIE_OVERVIEW_OPTIONS, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'movie',
        id: 'decade_2020s_movies',
        name: '2020s Movies (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_MOVIE_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'movie',
        id: 'decade_2010s_movies',
        name: '2010s Movies (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_MOVIE_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'movie',
        id: 'decade_2000s_movies',
        name: '2000s Movies (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_MOVIE_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'movie',
        id: 'decade_1990s_movies',
        name: '1990s Movies (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_MOVIE_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'movie',
        id: 'decade_1980s_movies',
        name: '1980s Movies (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_MOVIE_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'movie',
        id: 'decade_1970s_movies',
        name: '1970s Movies (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_MOVIE_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'movie',
        id: 'decade_classics_movies',
        name: '50s & 60s Classics (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_MOVIE_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'series',
        id: 'decades_series',
        name: 'Decades Overview (Series)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_SERIES_OVERVIEW_OPTIONS, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'series',
        id: 'decade_2020s_series',
        name: '2020s Series (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_SERIES_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'series',
        id: 'decade_2010s_series',
        name: '2010s Series (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_SERIES_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'series',
        id: 'decade_2000s_series',
        name: '2000s Series (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_SERIES_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'series',
        id: 'decade_1990s_series',
        name: '1990s Series (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_SERIES_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'series',
        id: 'decade_1980s_series',
        name: '1980s Series (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_SERIES_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'series',
        id: 'decade_classics_series',
        name: '60s & 70s Classic TV (By Genre)',
        pageSize: 20,
        extra: [
          { name: 'genre', options: DECADE_SERIES_GENRES, isRequired: true },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'movie',
        id: 'upcoming_movies',
        name: 'Upcoming Movie Releases (16:9)',
        pageSize: 20,
        posterShape: 'landscape',
        extra: [
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'series',
        id: 'on_the_air_series',
        name: 'Upcoming TV Shows (16:9)',
        pageSize: 20,
        posterShape: 'landscape',
        extra: [
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'series',
        id: 'calendar-videos',
        name: 'Calendar videos',
        extra: [
          {
            name: 'calendarVideosIds',
            isRequired: true,
            optionsLimit: 100
          }
        ]
      },
      {
        type: 'movie',
        id: 'calendar-movies',
        name: 'Calendar movies',
        extra: [
          {
            name: 'calendarVideosIds',
            isRequired: true,
            optionsLimit: 100
          }
        ]
      },
      {
        type: 'channel',
        id: 'regional_live_tv',
        name: `Live TV & Guide (${regionName})`,
        pageSize: 60,
        posterShape: 'square',
        extra: [
          {
            name: 'genre',
            options: regionalGenres,
            isRequired: false
          },
          { name: 'search', isRequired: false },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'movie',
        id: 'drmfree_cinema',
        name: 'DRM-Free Cinema & Classics',
        pageSize: 20,
        posterShape: 'poster',
        extra: [
          {
            name: 'genre',
            options: drmFreeGenres,
            isRequired: false
          },
          { name: 'search', isRequired: false },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'channel',
        id: 'youtube_videos',
        name: 'YouTube (NightKnight)',
        pageSize: 20,
        extra: [
          { name: 'search', isRequired: false },
          {
            name: 'genre',
            options: [
              'Trending',
              'Channels & Creators',
              'My Subscriptions (BYOA)',
              'Live Now',
              'Music',
              'Gaming',
              'Tech',
              'Podcasts',
              'News',
              'Movies & Trailers',
              'Sports'
            ],
            isRequired: false
          },
          { name: 'skip', isRequired: false }
        ]
      },
      {
        type: 'channel',
        id: 'twitch_live',
        name: 'Twitch Live & Creators (NightKnight)',
        pageSize: 25,
        posterShape: 'square',
        extra: [
          { name: 'search', isRequired: false },
          {
            name: 'genre',
            options: [
              'Top Live Now',
              'My Followed Streamers (BYOA)',
              'Just Chatting',
              'Sports',
              'Music',
              'League of Legends',
              'Counter-Strike',
              'Valorant',
              'Grand Theft Auto V',
              'Minecraft',
              'Fortnite',
              'Apex Legends',
              'EA Sports FC 25',
              'Software and Game Development'
            ],
            isRequired: false
          },
          { name: 'skip', isRequired: false }
        ]
      }
    ]
  };

  if (!hasRd && baseUrl === rootUrl) {
    manifest.stremioAddonsConfig = {
      issuer: 'https://stremio-addons.net',
      signature: 'eyJhbGciOiJkaXIiLCJlbmMiOiJBMTI4Q0JDLUhTMjU2In0..2WJ_2NQTQSHSfNK_4IS1sw.RiScIFZ2EmUgKhl-2CULyOClQ7eM8l1SuGwwz06YV7zTFeR8ZEVRjH72xF_iMMrfZoH9uulfwHqoph43zmhRjTNPMoI6efBylq_GUkpqhP1ktUkMU3WUh5H1fIsT-vya.nkY6rvIwMG-N3yT8_jeOtA'
    };
  }

  return manifest;
}

// Helper: fetch TMDb JSON (uses per-user override via TMDB_KEY_STORE when present, otherwise shared fallback key)
async function fetchTmdb(endpoint, params = {}) {
  const activeKey = (TMDB_KEY_STORE.getStore() || '').trim() || TMDB_API_KEY;
  const isBearer = activeKey.length > 64;
  const url = new URL(`https://api.themoviedb.org/3${endpoint}`);
  if (!isBearer) {
    url.searchParams.set('api_key', activeKey);
  }
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, v);
    }
  }

  const keyTag = activeKey !== TMDB_API_KEY
    ? crypto.createHash('sha256').update(activeKey).digest('hex').slice(0, 10)
    : 'def';
  const cacheKey = `${keyTag}:${url.toString()}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  const headers = { 'Accept': 'application/json' };
  if (isBearer) headers['Authorization'] = `Bearer ${activeKey}`;

  const res = await fetch(url.toString(), {
    headers,
    signal: AbortSignal.timeout(6500)
  });
  if (!res.ok) {
    throw new Error(`TMDb error: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  setCache(cacheKey, data, 1800);
  return data;
}

// Convert TMDb movie/tv result to Stremio meta preview
function formatMetaPreview(item, type, isLandscape = false) {
  const isMovie = type === 'movie';
  const title = isMovie ? item.title : item.name;
  const date = isMovie ? item.release_date : item.first_air_date;
  const year = date ? date.slice(0, 4) : '';

  // For landscape format, prioritize high-res 16:9 backdrop
  const posterUrl = (isLandscape && item.backdrop_path)
    ? `https://image.tmdb.org/t/p/w780${item.backdrop_path}`
    : (item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : null);

  return {
    id: `tmdb:${item.id}`,
    name: title,
    type: type,
    poster: posterUrl,
    background: item.backdrop_path ? `https://image.tmdb.org/t/p/original${item.backdrop_path}` : null,
    description: item.overview || '',
    releaseInfo: year,
    released: date ? new Date(date).toISOString() : undefined
    // Note: no `imdbRating` here — TMDb list results only carry the TMDb score,
    // and Stremio displays this field with an IMDb logo. Real IMDb ratings are added in handleMeta.
  };
}

// -------------------------------------------------------------
// TMDb-to-IMDb Resolver & Catalog Enrichment Engine
// Bridges TMDb IDs to IMDb (tt...) IDs so Stremio's native UI, Cinemeta,
// and third-party streaming scrapers (Torrentio, Debrid) recognize items seamlessly.
// -------------------------------------------------------------
const TMDB_TO_IMDB = new Map();

async function resolveImdbId(type, tmdbId) {
  if (!tmdbId) return null;
  const key = `${type}:${tmdbId}`;
  if (TMDB_TO_IMDB.has(key)) return TMDB_TO_IMDB.get(key);

  try {
    const endpoint = type === 'movie' ? `/movie/${tmdbId}` : `/tv/${tmdbId}`;
    const data = await fetchTmdb(endpoint, { append_to_response: 'external_ids' });
    const imdbId = data?.external_ids?.imdb_id || data?.imdb_id;
    if (imdbId && typeof imdbId === 'string' && imdbId.startsWith('tt')) {
      TMDB_TO_IMDB.set(key, imdbId);
      return imdbId;
    }
  } catch (e) {
    // Fallback gracefully on timeout/error
  }
  return null;
}

async function enrichMetasWithImdb(metas, defaultType) {
  if (!Array.isArray(metas) || metas.length === 0) return metas;
  return await Promise.all(metas.map(async (m) => {
    if (!m || !m.id) return m;
    if (typeof m.id === 'string' && m.id.startsWith('tmdb:')) {
      const tmdbId = m.id.replace('tmdb:', '');
      const itemType = m.type || defaultType || 'movie';
      const imdbId = await resolveImdbId(itemType, tmdbId);
      if (imdbId) {
        return { ...m, id: imdbId };
      }
    }
    return m;
  }));
}

const FEATURED_YT_CHANNELS = [
  { id: 'UCX6OQ3DkcsbYNE6H8uQQuVA', handle: '@MrBeast', name: 'MrBeast', desc: 'Viral challenges, giveaways & mega productions.' },
  { id: 'UCBJycsmduvYEL83R_U4JriQ', handle: '@mkbhd', name: 'Marques Brownlee (MKBHD)', desc: 'Quality tech reviews, smartphones, EVs & studio gear.' },
  { id: 'UCoMdktPbSTixAyNGwb-UYkQ', handle: '@SkyNews', name: 'Sky News (24/7 Live)', desc: 'Breaking UK and world news live broadcasts.' },
  { id: 'UCSJ4gkVC6NrvII8umztf0Ow', handle: '@LofiGirl', name: 'Lofi Girl (24/7 Radio)', desc: 'Non-stop lo-fi hip hop & synthwave focus radio.' },
  { id: 'UCLA_DiR1FfKNvjuUpBHmylQ', handle: '@NASA', name: 'NASA Live & Missions', desc: 'Rocket launches, ISS feeds & space exploration.' },
  { id: 'UCsXVk37bltHxD1rDPwtNM8Q', handle: '@kurzgesagt', name: 'Kurzgesagt – In a Nutshell', desc: 'Animated science, space & philosophy deep dives.' },
  { id: 'UCHnyfMqiRRG1u-2MsSQLbXA', handle: '@veritasium', name: 'Veritasium', desc: 'An element of truth — physics, engineering & science.' },
  { id: 'UCIEv3lZ_tNXHzL3ox-_uUGQ', handle: '@gordonramsay', name: 'Gordon Ramsay', desc: 'Kitchen Nightmares, Hell’s Kitchen & masterclasses.' },
  { id: 'UCqFMzb-4AUf6WAIbl132QKA', handle: '@NHL', name: 'NHL Hockey Highlights', desc: 'Official hockey highlights, recaps & top plays.' },
  { id: 'UCblfuW_4rakIf2h6aqANefA', handle: '@redbull', name: 'Red Bull Extreme Sports', desc: 'Motorsport, cliff diving, BMX & extreme sports.' }
];

function extractYtThumb(thumbnails = [], fallbackVideoId = '') {
  if (Array.isArray(thumbnails) && thumbnails.length > 0) {
    const raw = thumbnails[thumbnails.length - 1]?.url || thumbnails[0]?.url || '';
    if (raw) return raw.startsWith('//') ? `https:${raw}` : raw;
  }
  return fallbackVideoId ? `https://i.ytimg.com/vi/${fallbackVideoId}/hqdefault.jpg` : 'https://cdn-icons-png.flaticon.com/512/1384/1384060.png';
}

function buildYouTubeChannelCard(channelId, title, avatar, handle = '', subText = '') {
  const cardId = `yt:channel:${channelId}`;
  const card = {
    id: cardId,
    type: 'channel',
    name: `📺 ${title}`,
    poster: avatar || 'https://cdn-icons-png.flaticon.com/512/1384/1384060.png',
    posterShape: 'square',
    background: avatar || 'https://images.unsplash.com/photo-1611162616475-46b635cb6868?w=1280&q=80',
    description: `${handle ? handle + ' • ' : ''}${subText || 'Click to open creator hub: latest uploads, 🔴 live streams & ⏰ upcoming premieres.'}\n\n🔔 Add to Stremio Library for Calendar notifications on scheduled premieres!`,
    releaseInfo: handle || 'YouTube Creator'
  };
  setCache(`yt:chcard:${channelId}`, card, 21600);
  return card;
}

async function resolveYouTubeChannelId(channelOrHandle = '') {
  const clean = String(channelOrHandle || '').replace(/^yt:channel:/, '').trim();
  if (!clean) return null;
  if (/^UC[a-zA-Z0-9_-]{22}$/.test(clean)) return clean;

  const cacheKey = `yt:handle2id:${clean.toLowerCase()}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  try {
    const urlPath = clean.startsWith('@') ? clean : `@${clean}`;
    const res = await fetch(`https://www.youtube.com/${encodeURIComponent(urlPath).replace(/%40/, '@')}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'en-GB,en;q=0.9'
      },
      signal: AbortSignal.timeout(4500)
    });
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/"externalId"\s*:\s*"(UC[a-zA-Z0-9_-]{22})"/)
      || html.match(/itemprop="channelId"\s+content="(UC[a-zA-Z0-9_-]{22})"/)
      || html.match(/"browseId"\s*:\s*"(UC[a-zA-Z0-9_-]{22})"/);
    if (m) {
      setCache(cacheKey, m[1], 86400 * 7);
      return m[1];
    }
  } catch (e) {}
  return null;
}

async function resolveYouTubeDirectStreams(videoId = '') {
  const cleanVid = String(videoId || '').replace(/^yt:/, '').trim();
  if (!cleanVid || !/^[a-zA-Z0-9_-]{11}$/.test(cleanVid)) return [];

  const cacheKey = `yt:direct:${cleanVid}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  const streams = [];
  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'com.google.android.youtube/20.03.32 (Linux; U; Android 14) gzip'
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'ANDROID',
            clientVersion: '20.03.32',
            androidSdkVersion: 34,
            hl: 'en',
            gl: 'GB'
          }
        },
        videoId: cleanVid
      }),
      signal: AbortSignal.timeout(4500)
    });

    if (res.ok) {
      const data = await res.json();
      const rawTracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      let ytSubs = [];
      if (Array.isArray(rawTracks) && rawTracks.length > 0) {
        const ytLangMap = {
          en: 'eng', es: 'spa', fr: 'fre', de: 'ger', it: 'ita',
          pt: 'por', hi: 'hin', ta: 'tam', ja: 'jpn', ko: 'kor', ru: 'rus',
          nl: 'dut', pl: 'pol', tr: 'tur', ar: 'ara'
        };
        const seenUrls = new Set();
        rawTracks.forEach((t, idx) => {
          if (!t?.baseUrl || seenUrls.has(t.baseUrl)) return;
          seenUrls.add(t.baseUrl);
          const rawCode = String(t.languageCode || 'en').toLowerCase();
          const baseCode = rawCode.split('-')[0];
          const mappedLang = ytLangMap[baseCode] || ISO_639_1_TO_2[baseCode] || rawCode || 'eng';
          const vttUrl = t.baseUrl.includes('fmt=') ? t.baseUrl : `${t.baseUrl}&fmt=vtt`;
          ytSubs.push({
            id: `nk_yt_sub_${cleanVid}_${mappedLang}_${idx}`,
            url: vttUrl,
            lang: mappedLang
          });
        });
        if (ytSubs.length > 0) {
          setCache(`yt:subs:${cleanVid}`, ytSubs, 1800);
        }
      }

      const sd = data?.streamingData;
      if (sd?.hlsManifestUrl) {
        streams.push({
          name: '🔴 [DIRECT LIVE HLS]\nAd-Free Native Stream',
          title: `${data.videoDetails?.title || 'YouTube Live'}\nIn-App Stremio Player • Ad-Free Direct HLS`,
          url: sd.hlsManifestUrl,
          ...(ytSubs.length > 0 ? { subtitles: ytSubs.slice(0, 20) } : {}),
          behaviorHints: { notWebReady: false }
        });
      }
      if (Array.isArray(sd?.formats)) {
        const muxed = sd.formats
          .filter(f => f.url && String(f.mimeType || '').includes('video/mp4'))
          .sort((a, b) => (b.height || 0) - (a.height || 0));
        const seenQ = new Set();
        for (const f of muxed) {
          const q = f.qualityLabel || (f.height ? `${f.height}p` : 'MP4');
          if (seenQ.has(q)) continue;
          seenQ.add(q);
          streams.push({
            name: `⚡ [DIRECT ${q}]\nAd-Free Native MP4`,
            title: `${data.videoDetails?.title || 'YouTube Video'} • ${q}\nIn-App Stremio Player • Ad-Free`,
            url: f.url,
            ...(ytSubs.length > 0 ? { subtitles: ytSubs.slice(0, 20) } : {})
          });
          if (streams.length >= 3) break;
        }
      }
    }
  } catch (e) {}

  if (streams.length > 0) setCache(cacheKey, streams, 900);
  return streams;
}

async function fetchYouTubeChannelMeta(channelIdOrHandle, userConfig = DEFAULT_USER_CONFIG) {
  const raw = String(channelIdOrHandle || '').replace(/^yt:channel:/, '').trim();
  const ucId = await resolveYouTubeChannelId(raw);
  if (!ucId) return null;

  const cacheKey = `yt:chmeta:${ucId}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  const cachedCard = getCache(`yt:chcard:${ucId}`);
  const featuredInfo = FEATURED_YT_CHANNELS.find(c => c.id === ucId);
  let channelName = (cachedCard?.name || '').replace(/^📺\s*/, '') || featuredInfo?.name || raw;
  let channelPoster = cachedCard?.poster || `https://cdn-icons-png.flaticon.com/512/1384/1384060.png`;
  let channelDesc = featuredInfo?.desc || '';
  const videos = [];
  const seenVidIds = new Set();
  let hasUpcoming = false;

  const [rssResult, streamsTabResult] = await Promise.allSettled([
    fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(ucId)}`, {
      headers: { 'User-Agent': 'NightKnightCinema/1.13' },
      signal: AbortSignal.timeout(4500)
    }).then(r => r.ok ? r.text() : ''),
    fetch(`https://www.youtube.com/channel/${encodeURIComponent(ucId)}/streams`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'en-GB,en;q=0.9'
      },
      signal: AbortSignal.timeout(4500)
    }).then(r => r.ok ? r.text() : '')
  ]);

  if (streamsTabResult.status === 'fulfilled' && streamsTabResult.value) {
    try {
      const html = streamsTabResult.value;
      const avatarMatch = html.match(/"avatar":\{"thumbnails":\[\{"url":"([^"]+)"/);
      if (avatarMatch) channelPoster = avatarMatch[1].startsWith('//') ? `https:${avatarMatch[1]}` : avatarMatch[1];
      const initMatch = html.match(/ytInitialData\s*=\s*({.+?});<\/script>/);
      if (initMatch) {
        const data = JSON.parse(initMatch[1]);
        const metaTitle = data.metadata?.channelMetadataRenderer?.title;
        if (metaTitle) channelName = metaTitle;
        const metaDesc = data.metadata?.channelMetadataRenderer?.description;
        if (metaDesc && !channelDesc) channelDesc = metaDesc.slice(0, 260);
        const metaAvatar = data.metadata?.channelMetadataRenderer?.avatar?.thumbnails?.[0]?.url;
        if (metaAvatar) channelPoster = metaAvatar;

        const tabs = data.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
        for (const t of tabs) {
          const items = t.tabRenderer?.content?.richGridRenderer?.contents || [];
          for (const ri of items.slice(0, 12)) {
            const lm = ri.richItemRenderer?.content?.lockupViewModel;
            const vr = ri.richItemRenderer?.content?.videoRenderer;
            if (lm && lm.contentId) {
              const vid = lm.contentId;
              const title = lm.metadata?.lockupMetadataViewModel?.title?.content || 'Live Stream';
              const badges = lm.contentImage?.thumbnailViewModel?.overlays?.flatMap(o => o.thumbnailBadgeViewModel ? [o.thumbnailBadgeViewModel] : []) || [];
              const isLive = badges.some(b => b.badgeStyle === 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE' || String(b.text || '').toUpperCase() === 'LIVE');
              if (isLive && !seenVidIds.has(vid)) {
                seenVidIds.add(vid);
                videos.push({
                  id: `yt:${vid}`,
                  title: `🔴 LIVE NOW: ${title}`,
                  season: 1,
                  episode: videos.length + 1,
                  released: new Date().toISOString(),
                  thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
                  overview: `Streaming live right now on ${channelName} • Ad-free direct playback in Stremio.`
                });
              }
            } else if (vr && vr.videoId) {
              const vid = vr.videoId;
              const title = vr.title?.runs?.[0]?.text || 'Stream';
              const upTs = Number(vr.upcomingEventData?.startTime || 0);
              const isUpcoming = upTs > Math.floor(Date.now() / 1000);
              const isLive = (vr.badges || []).some(b => b.metadataBadgeRenderer?.style === 'BADGE_STYLE_TYPE_LIVE_NOW');
              if ((isLive || isUpcoming) && !seenVidIds.has(vid)) {
                seenVidIds.add(vid);
                if (isUpcoming) hasUpcoming = true;
                const relIso = isUpcoming ? new Date(upTs * 1000).toISOString() : new Date().toISOString();
                videos.push({
                  id: `yt:${vid}`,
                  title: isUpcoming ? `⏰ UPCOMING PREMIERE: ${title}` : `🔴 LIVE NOW: ${title}`,
                  season: 1,
                  episode: videos.length + 1,
                  released: relIso,
                  thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
                  overview: isUpcoming
                    ? `🔔 Scheduled premiere on ${relIso.slice(0, 16).replace('T', ' ')} UTC. Add to Library / Calendar for reminders!`
                    : `Streaming live right now on ${channelName}!`
                });
              }
            }
          }
        }
      }
    } catch (e) {}
  }

  if (rssResult.status === 'fulfilled' && rssResult.value) {
    const xml = rssResult.value;
    const authorMatch = xml.match(/<author>\s*<name>([^<]+)<\/name>/);
    if (authorMatch && (!channelName || channelName.startsWith('UC') || channelName.startsWith('@'))) {
      channelName = decodeXmlEntities(authorMatch[1]);
    }
    const entries = xml.split('<entry>').slice(1, 16);
    for (const entry of entries) {
      const vidMatch = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/);
      if (!vidMatch) continue;
      const vid = vidMatch[1].trim();
      if (seenVidIds.has(vid)) continue;
      seenVidIds.add(vid);
      const tMatch = entry.match(/<title>([^<]+)<\/title>/);
      const pMatch = entry.match(/<published>([^<]+)<\/published>/);
      const dMatch = entry.match(/<media:description>([^<]*)<\/media:description>/);
      const vTitle = tMatch ? decodeXmlEntities(tMatch[1]) : 'YouTube Video';
      const pubDate = pMatch ? new Date(pMatch[1].trim()).toISOString() : new Date().toISOString();
      const desc = dMatch ? decodeXmlEntities(dMatch[1]).slice(0, 260) : '';
      videos.push({
        id: `yt:${vid}`,
        title: vTitle,
        season: 1,
        episode: videos.length + 1,
        released: pubDate,
        thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        overview: desc || `Uploaded by ${channelName} • Plays directly in Stremio.`
      });
    }
  }

  if (videos.length === 0) return null;

  const meta = {
    id: `yt:channel:${ucId}`,
    type: 'channel',
    name: channelName,
    poster: channelPoster,
    posterShape: 'square',
    background: videos[0]?.thumbnail || channelPoster,
    logo: channelPoster,
    genres: ['YouTube Creator', 'Channels & Creators'],
    description: `${channelDesc ? channelDesc + '\n\n' : ''}📺 ${videos.length} latest uploads, live streams & premieres from ${channelName}.\n⚡ Click any video below to play ad-free directly inside Stremio.`,
    behaviorHints: {
      defaultVideoId: videos[0].id,
      hasScheduledVideos: hasUpcoming
    },
    videos
  };
  setCache(cacheKey, meta, 900);
  return meta;
}

// YouTube Search, Channels & Video Scraper (Zero-Auth, DRM-Free & BYOA)
async function searchYouTube(query = 'Trending', skip = 0, userConfig = DEFAULT_USER_CONFIG, genre = '', isExplicitSearch = false) {
  if (genre === 'Channels & Creators' && (!query || query === 'Trending' || query === 'Channels & Creators')) {
    const featuredCards = FEATURED_YT_CHANNELS.map(c =>
      buildYouTubeChannelCard(c.id, c.name, null, c.handle, c.desc)
    );
    return featuredCards.slice(skip, skip + 20);
  }

  if (genre === 'My Subscriptions (BYOA)') {
    const rawSubs = String(userConfig?.youtubeSubs || '').split(/[,\n]+/).map(s => s.trim()).filter(Boolean).slice(0, 15);
    if (rawSubs.length === 0) {
      return FEATURED_YT_CHANNELS.slice(0, 6).map(c =>
        buildYouTubeChannelCard(c.id, c.name, null, c.handle, 'Configure your own YouTube @Handles on the NightKnight /configure portal!')
      );
    }
    const cards = await Promise.all(rawSubs.map(async (sub) => {
      const chMeta = await fetchYouTubeChannelMeta(sub, userConfig);
      if (chMeta) {
        return {
          id: chMeta.id,
          type: 'channel',
          name: `🔔 ${chMeta.name}`,
          poster: chMeta.poster,
          posterShape: 'square',
          background: chMeta.background,
          description: chMeta.description,
          releaseInfo: `${chMeta.videos?.length || 0} videos`
        };
      }
      return null;
    }));
    return cards.filter(Boolean).slice(skip, skip + 20);
  }

  const effectiveQuery = genre === 'Live Now' && query === 'Trending'
    ? 'live news music gaming stream'
    : (query || genre || 'Trending');
  const apiKey = userConfig?.youtubeApiKey || '';
  const cacheKey = `yt:query:v2:${effectiveQuery}:${genre}:${isExplicitSearch ? 's' : 'b'}:${apiKey ? 'api' : 'web'}`;
  let videos = getCache(cacheKey);

  if (!videos) {
    if (apiKey) {
      try {
        const apiUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&maxResults=24&q=${encodeURIComponent(effectiveQuery)}&type=channel,video&key=${encodeURIComponent(apiKey)}`;
        const apiRes = await fetch(apiUrl, { signal: AbortSignal.timeout(4500) });
        if (apiRes.ok) {
          const apiData = await apiRes.json();
          if (Array.isArray(apiData.items) && apiData.items.length > 0) {
            videos = apiData.items.map(it => {
              if (it.id?.kind === 'youtube#channel' && it.id.channelId) {
                return buildYouTubeChannelCard(
                  it.id.channelId,
                  decodeXmlEntities(it.snippet?.title || 'Channel'),
                  it.snippet?.thumbnails?.high?.url,
                  '',
                  decodeXmlEntities(it.snippet?.description || '')
                );
              }
              if (it.id?.videoId) {
                const isLive = it.snippet?.liveBroadcastContent === 'live';
                const vMeta = {
                  id: `yt:${it.id.videoId}`,
                  type: 'channel',
                  name: `${isLive ? '🔴 LIVE: ' : ''}${decodeXmlEntities(it.snippet?.title || '')}`,
                  poster: it.snippet?.thumbnails?.high?.url || `https://i.ytimg.com/vi/${it.id.videoId}/hqdefault.jpg`,
                  background: `https://i.ytimg.com/vi/${it.id.videoId}/maxresdefault.jpg`,
                  description: `Channel: ${decodeXmlEntities(it.snippet?.channelTitle || '')}\n\n${decodeXmlEntities(it.snippet?.description || '')}`,
                  releaseInfo: isLive ? '🔴 LIVE' : (it.snippet?.channelTitle || 'YouTube'),
                  behaviorHints: { defaultVideoId: `yt:${it.id.videoId}` }
                };
                setCache(`yt:meta:${it.id.videoId}`, vMeta, 86400);
                return vMeta;
              }
              return null;
            }).filter(Boolean);
            setCache(cacheKey, videos, 1800);
            return videos.slice(skip, skip + 20);
          }
        }
      } catch (e) {}
    }

    try {
      const spFilter = genre === 'Live Now'
        ? '&sp=EgJAAQ%3D%3D'
        : ((genre !== 'Channels & Creators' && !isExplicitSearch) ? '&sp=EgIQAQ%3D%3D' : '');
      const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(effectiveQuery)}${spFilter}`;
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept-Language': 'en-GB,en;q=0.9'
        },
        signal: AbortSignal.timeout(5000)
      });
      const html = await res.text();
      const match = html.match(/ytInitialData\s*=\s*({.+?});<\/script>/);
      if (match) {
        const data = JSON.parse(match[1]);
        const sections = data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
        const contents = [];
        for (const sec of sections) {
          for (const entry of (sec.itemSectionRenderer?.contents || [])) {
            if (entry.shelfRenderer?.content?.verticalListRenderer?.items) {
              contents.push(...entry.shelfRenderer.content.verticalListRenderer.items);
            } else {
              contents.push(entry);
            }
          }
        }
        videos = [];
        const seenYtIds = new Set();

        for (const item of contents) {
          const cr = item.channelRenderer;
          if (cr && cr.channelId) {
            const cardId = `yt:channel:${cr.channelId}`;
            if (seenYtIds.has(cardId)) continue;
            seenYtIds.add(cardId);
            const cTitle = cr.title?.simpleText || cr.title?.runs?.[0]?.text || 'YouTube Channel';
            const cAvatar = extractYtThumb(cr.thumbnail?.thumbnails);
            const cHandle = cr.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl || '';
            const cSub = cr.subscriberCountText?.simpleText || cr.videoCountText?.simpleText || '';
            videos.push(buildYouTubeChannelCard(cr.channelId, cTitle, cAvatar, cHandle, cSub));
            continue;
          }

          const vr = item.videoRenderer;
          if (vr && vr.videoId) {
            const vidKey = `yt:${vr.videoId}`;
            if (seenYtIds.has(vidKey)) continue;
            seenYtIds.add(vidKey);
            const title = vr.title?.runs?.[0]?.text || '';
            const channel = vr.ownerText?.runs?.[0]?.text || '';
            const thumbnail = extractYtThumb(vr.thumbnail?.thumbnails, vr.videoId);
            const length = vr.lengthText?.simpleText || '';
            const isLive = (vr.badges || []).some(b => b.metadataBadgeRenderer?.style === 'BADGE_STYLE_TYPE_LIVE_NOW')
              || (vr.thumbnailOverlays || []).some(o => o.thumbnailOverlayTimeStatusRenderer?.style === 'LIVE');
            const upTs = Number(vr.upcomingEventData?.startTime || 0);
            const isUpcoming = upTs > Math.floor(Date.now() / 1000);
            const prefix = isLive ? '🔴 LIVE: ' : (isUpcoming ? '⏰ UPCOMING: ' : '');

            const videoMeta = {
              id: vidKey,
              type: 'channel',
              name: `${prefix}${title}`,
              poster: thumbnail,
              background: `https://i.ytimg.com/vi/${vr.videoId}/maxresdefault.jpg`,
              description: `Channel: ${channel} • ${isLive ? '🔴 Streaming Live Now' : `Duration: ${length || 'Video'}`}\n\n▶️ Plays ad-free inside Stremio player or opens in YouTube app (BYOA).`,
              releaseInfo: isLive ? '🔴 LIVE' : (length || channel),
              behaviorHints: {
                defaultVideoId: vidKey
              }
            };
            videos.push(videoMeta);
            setCache(`yt:meta:${vr.videoId}`, videoMeta, 86400);
          }
        }
        if (videos.length > 0) {
          setCache(cacheKey, videos, 1800);
        }
      }
    } catch (e) {
      console.error('YouTube search error:', e.message);
    }
  }

  if (!Array.isArray(videos)) return [];
  return videos.slice(skip, skip + 20);
}

// -------------------------------------------------------------
// TWITCH LIVE, VODS, CLIPS & CREATOR HUB (GQL + Usher HLS)
// -------------------------------------------------------------
const TWITCH_GQL_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';

async function twitchGql(query, variables = {}, customClientId = '') {
  const res = await fetch('https://gql.twitch.tv/gql', {
    method: 'POST',
    headers: {
      'Client-ID': customClientId || TWITCH_GQL_CLIENT_ID,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(4500)
  });
  if (!res.ok) throw new Error(`Twitch GQL HTTP ${res.status}`);
  return await res.json();
}

function formatTwitchUserCard(node = {}) {
  const b = node.broadcaster || node;
  if (!b || !b.login) return null;
  const s = node.previewImageURL ? node : (b.stream || null);
  const gameName = s?.game?.displayName || s?.game?.name || '';
  const viewers = s?.viewersCount || 0;
  const isLive = Boolean(s);
  const thumb = isLive
    ? String(s.previewImageURL || '').replace('{width}', '640').replace('{height}', '360')
    : '';
  const avatar = b.profileImageURL || 'https://cdn-icons-png.flaticon.com/512/5968/5968819.png';

  return {
    id: `twitch:${b.login}`,
    type: 'channel',
    name: `${isLive ? '🔴 ' : ''}${b.displayName || b.login}${gameName ? ` — ${gameName}` : ''}`,
    poster: avatar,
    posterShape: 'square',
    background: thumb || avatar,
    description: isLive
      ? `🔴 LIVE NOW on Twitch • ${viewers.toLocaleString()} viewers\n🎮 Category: ${gameName || 'Live'}\n📺 "${s.title || b.displayName}"\n\n⚡ Click to watch 1080p60 Ad-Free Live Stream, Scheduled Streams, VODs & Top Weekly Clips!`
      : `🟣 Twitch Channel: ${b.displayName || b.login}\n⚫ Currently Offline\n\n📼 Click to browse recent VODs, Top Weekly Clips & Upcoming Stream Schedule!`,
    releaseInfo: isLive ? `🔴 ${viewers.toLocaleString()} viewers` : 'Offline • VODs'
  };
}

async function handleTwitchCatalog(genre = 'Top Live Now', search = '', skip = 0, userConfig = DEFAULT_USER_CONFIG) {
  const clientId = userConfig?.twitchClientId || '';
  const cleanSearch = String(search || '').trim();
  const cacheKey = `twitch:cat:${genre}:${cleanSearch}`;
  let cards = getCache(cacheKey);

  if (!cards) {
    cards = [];
    try {
      if (cleanSearch) {
        const directLogin = cleanSearch.toLowerCase().replace(/[^a-z0-9_]/g, '');
        const sq = `
          query($q: String!, $logins: [String!]) {
            searchSuggestions(queryFragment: $q) {
              edges {
                node {
                  text
                  content {
                    __typename
                    ... on SearchSuggestionChannel {
                      id
                      login
                    }
                  }
                }
              }
            }
            users(logins: $logins) {
              id
              login
              displayName
              profileImageURL(width: 300)
              stream {
                id
                title
                viewersCount
                previewImageURL(width: 640, height: 360)
                game { name displayName }
              }
            }
          }
        `;
        const data = await twitchGql(sq, { q: cleanSearch, logins: directLogin ? [directLogin] : [] }, clientId);
        const logins = new Set();
        for (const u of (data?.data?.users || [])) {
          if (u && u.login) {
            logins.add(u.login);
            const card = formatTwitchUserCard({ ...u.stream, broadcaster: u });
            if (card) cards.push(card);
          }
        }
        const suggestedLogins = [];
        for (const e of (data?.data?.searchSuggestions?.edges || [])) {
          const ch = e?.node?.content;
          if (ch?.login && !logins.has(ch.login)) {
            logins.add(ch.login);
            suggestedLogins.push(ch.login);
          }
        }
        if (suggestedLogins.length > 0) {
          const uRes = await twitchGql(`
            query($logins: [String!]) {
              users(logins: $logins) {
                id login displayName profileImageURL(width: 300)
                stream { id title viewersCount previewImageURL(width: 640, height: 360) game { name displayName } }
              }
            }
          `, { logins: suggestedLogins.slice(0, 18) }, clientId);
          for (const u of (uRes?.data?.users || [])) {
            const card = formatTwitchUserCard({ ...(u.stream || {}), broadcaster: u });
            if (card) cards.push(card);
          }
        }
      } else if (genre === 'My Followed Streamers (BYOA)') {
        const rawFollows = String(userConfig?.twitchFollows || '').split(/[\s,;]+/).map(s => s.toLowerCase().replace(/^@/, '').trim()).filter(Boolean).slice(0, 25);
        const targetLogins = rawFollows.length > 0 ? rawFollows : ['blastpremier', 'nasa', 'monstercat', 'kaicenat', 'shroud'];
        const fq = `
          query($logins: [String!]) {
            users(logins: $logins) {
              id login displayName profileImageURL(width: 300)
              stream { id title viewersCount previewImageURL(width: 640, height: 360) game { name displayName } }
            }
          }
        `;
        const data = await twitchGql(fq, { logins: targetLogins }, clientId);
        for (const u of (data?.data?.users || [])) {
          if (!u) continue;
          const card = formatTwitchUserCard({ ...(u.stream || {}), broadcaster: u });
          if (card) cards.push(card);
        }
        cards.sort((a, b) => (b.name.startsWith('🔴') ? 1 : 0) - (a.name.startsWith('🔴') ? 1 : 0));
      } else if (genre && genre !== 'Top Live Now') {
        const gq = `
          query($name: String!) {
            game(name: $name) {
              streams(first: 25) {
                edges {
                  node {
                    id title viewersCount previewImageURL(width: 640, height: 360)
                    game { name displayName }
                    broadcaster { id login displayName profileImageURL(width: 300) }
                  }
                }
              }
            }
          }
        `;
        const data = await twitchGql(gq, { name: genre }, clientId);
        for (const e of (data?.data?.game?.streams?.edges || [])) {
          const card = formatTwitchUserCard(e.node);
          if (card) cards.push(card);
        }
      } else {
        const tq = `
          query {
            streams(first: 25) {
              edges {
                node {
                  id title viewersCount previewImageURL(width: 640, height: 360)
                  game { name displayName }
                  broadcaster { id login displayName profileImageURL(width: 300) }
                }
              }
            }
          }
        `;
        const data = await twitchGql(tq, {}, clientId);
        for (const e of (data?.data?.streams?.edges || [])) {
          const card = formatTwitchUserCard(e.node);
          if (card) cards.push(card);
        }
      }
      if (cards.length > 0) setCache(cacheKey, cards, 180);
    } catch (e) {
      console.error('Twitch catalog error:', e.message);
    }
  }

  return cards.slice(skip, skip + 25);
}

async function fetchTwitchChannelMeta(id, userConfig = DEFAULT_USER_CONFIG) {
  const clientId = userConfig?.twitchClientId || '';
  if (id.startsWith('twitch:vod:')) {
    const vodId = id.replace('twitch:vod:', '');
    return {
      id,
      type: 'channel',
      name: `Twitch VOD #${vodId}`,
      poster: 'https://cdn-icons-png.flaticon.com/512/5968/5968819.png',
      description: 'Watch past Twitch broadcast directly inside Stremio player.',
      behaviorHints: { defaultVideoId: id }
    };
  }
  if (id.startsWith('twitch:clip:')) {
    const slug = id.replace('twitch:clip:', '');
    return {
      id,
      type: 'channel',
      name: `Twitch Clip (${slug})`,
      poster: 'https://cdn-icons-png.flaticon.com/512/5968/5968819.png',
      description: 'Watch Twitch Clip directly inside Stremio player.',
      behaviorHints: { defaultVideoId: id }
    };
  }

  const login = id.replace(/^twitch:/, '').split(':')[0].toLowerCase().trim();
  if (!login) return null;

  const cacheKey = `twitch:meta:${login}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  try {
    const q = `
      query($login: String!) {
        user(login: $login) {
          id
          login
          displayName
          description
          profileImageURL(width: 300)
          offlineImageURL
          stream {
            id
            title
            viewersCount
            createdAt
            previewImageURL(width: 1280, height: 720)
            game { name displayName }
          }
          channel {
            schedule {
              segments {
                id
                startAt
                endAt
                title
                isCancelled
                categories { name }
              }
            }
          }
          videos(first: 12, type: ARCHIVE) {
            edges {
              node {
                id
                title
                lengthSeconds
                publishedAt
                previewThumbnailURL(width: 640, height: 360)
                game { name }
              }
            }
          }
          clips(first: 8, criteria: { period: LAST_WEEK }) {
            edges {
              node {
                slug
                title
                viewCount
                createdAt
                thumbnailURL
              }
            }
          }
        }
      }
    `;
    const data = await twitchGql(q, { login }, clientId);
    const u = data?.data?.user;
    if (!u) return null;

    const videos = [];
    const nowMs = Date.now();
    let hasUpcoming = false;

    if (u.stream) {
      videos.push({
        id: `twitch:${u.login}:live`,
        title: `🔴 LIVE NOW: ${u.stream.title || u.displayName} (${(u.stream.viewersCount || 0).toLocaleString()} watching)`,
        season: 1,
        episode: 1,
        released: u.stream.createdAt || new Date().toISOString(),
        thumbnail: String(u.stream.previewImageURL || u.profileImageURL || '').replace('{width}', '1280').replace('{height}', '720'),
        overview: `🎮 Category: ${u.stream.game?.displayName || 'Live'}\n⚡ Streaming 1080p60 Ad-Free directly inside Stremio.`
      });
    }

    const segments = u.channel?.schedule?.segments || [];
    for (const seg of segments) {
      if (seg.isCancelled || !seg.startAt) continue;
      const startMs = Date.parse(seg.startAt);
      if (Number.isNaN(startMs) || startMs <= nowMs) continue;
      hasUpcoming = true;
      const cat = seg.categories?.[0]?.name || 'Scheduled Stream';
      videos.push({
        id: `twitch:${u.login}:sched_${seg.id}`,
        title: `⏰ SCHEDULED [${seg.startAt.slice(0, 16).replace('T', ' ')} UTC]: ${seg.title || cat}`,
        season: 1,
        episode: videos.length + 1,
        released: new Date(startMs).toISOString(),
        thumbnail: u.profileImageURL,
        overview: `🔔 Category: ${cat}\nAdd ${u.displayName} to your Stremio Library or Phone Calendar to get notified before broadcast begins!`
      });
    }

    for (const edge of (u.videos?.edges || [])) {
      const v = edge?.node;
      if (!v) continue;
      const mins = Math.round((v.lengthSeconds || 0) / 60);
      const durStr = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
      videos.push({
        id: `twitch:vod:${v.id}`,
        title: `📼 [VOD • ${durStr}] ${v.title || 'Past Broadcast'}`,
        season: 1,
        episode: videos.length + 1,
        released: v.publishedAt || new Date().toISOString(),
        thumbnail: v.previewThumbnailURL || u.profileImageURL,
        overview: `Past broadcast • ${v.game?.name || 'Twitch'} • Duration: ${durStr}`
      });
    }

    for (const edge of (u.clips?.edges || [])) {
      const c = edge?.node;
      if (!c) continue;
      videos.push({
        id: `twitch:clip:${c.slug}`,
        title: `🎬 [CLIP • ${(c.viewCount || 0).toLocaleString()} views] ${c.title || 'Twitch Clip'}`,
        season: 1,
        episode: videos.length + 1,
        released: c.createdAt || new Date().toISOString(),
        thumbnail: c.thumbnailURL || u.profileImageURL,
        overview: `Top weekly highlight clip on ${u.displayName}`
      });
    }

    const bg = u.stream?.previewImageURL
      ? String(u.stream.previewImageURL).replace('{width}', '1280').replace('{height}', '720')
      : (u.offlineImageURL || u.profileImageURL);

    const meta = {
      id: `twitch:${u.login}`,
      type: 'channel',
      name: `${u.stream ? '🔴 ' : ''}${u.displayName || u.login} (Twitch)`,
      poster: u.profileImageURL,
      posterShape: 'square',
      background: bg,
      logo: u.profileImageURL,
      genres: ['Twitch Live', u.stream?.game?.displayName || 'Gaming & Creators'],
      description: `${u.stream ? `🔴 LIVE NOW: ${u.stream.title} (${(u.stream.viewersCount || 0).toLocaleString()} viewers)\n\n` : '⚫ Currently Offline — Browse scheduled streams, past VODs & clips below.\n\n'}${u.description || ''}\n\n⚡ 100% Native HLS • Zero Ads • Calendar Sync Supported`,
      behaviorHints: {
        defaultVideoId: videos[0]?.id,
        hasScheduledVideos: hasUpcoming
      },
      videos
    };
    setCache(cacheKey, meta, 180);
    return meta;
  } catch (e) {
    console.error('Twitch meta error:', e.message);
    return null;
  }
}

function parseUsherHlsQualities(m3u8Text = '', labelPrefix = 'TWITCH LIVE') {
  const lines = String(m3u8Text).split(/\r?\n/);
  const streams = [];
  let pendingInfo = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      pendingInfo = line;
    } else if (!line.startsWith('#') && pendingInfo && /^https?:\/\//i.test(line)) {
      const resM = pendingInfo.match(/RESOLUTION=(\d+x\d+)/);
      const fpsM = pendingInfo.match(/FRAME-RATE=([\d.]+)/);
      const videoM = pendingInfo.match(/VIDEO="([^"]+)"/);
      const isSource = videoM && videoM[1] === 'chunked';
      const height = resM ? `${resM[1].split('x')[1]}p` : (videoM?.[1] || 'HLS');
      const fps = fpsM && parseFloat(fpsM[1]) >= 50 ? '60' : '';
      const qLabel = isSource ? `${height}${fps} SOURCE` : `${height}${fps}`;
      streams.push({
        name: `${isSource ? '🟣' : '🟢'} [${labelPrefix}]\n${qLabel}`,
        title: `Ad-Free Direct HLS Stream (${resM ? resM[1] : qLabel}) • In-App Stremio Player`,
        url: line,
        behaviorHints: { notWebReady: false }
      });
      pendingInfo = null;
    }
  }
  return streams;
}

async function resolveTwitchStreams(id, userConfig = DEFAULT_USER_CONFIG) {
  const clientId = userConfig?.twitchClientId || '';

  if (id.startsWith('twitch:clip:')) {
    const slug = id.replace('twitch:clip:', '').trim();
    try {
      const cq = `
        query($slug: ID!) {
          clip(slug: $slug) {
            id
            title
            url
            playbackAccessToken(params: { platform: "web", playerType: "embed" }) {
              signature
              value
            }
            videoQualities {
              quality
              frameRate
              sourceURL
            }
          }
        }
      `;
      const data = await twitchGql(cq, { slug }, clientId);
      const clip = data?.data?.clip;
      if (clip && Array.isArray(clip.videoQualities) && clip.playbackAccessToken) {
        const sig = clip.playbackAccessToken.signature;
        const val = encodeURIComponent(clip.playbackAccessToken.value);
        const streams = clip.videoQualities.slice(0, 3).map(q => ({
          name: `🎬 [TWITCH CLIP • ${q.quality}p${q.frameRate >= 50 ? '60' : ''}]\nAd-Free MP4`,
          title: `${clip.title || 'Twitch Clip'}\nDirect MP4 inside Stremio`,
          url: `${q.sourceURL}?sig=${sig}&token=${val}`
        }));
        streams.push({
          name: '🟣 [TWITCH • BYOA]\nOpen Clip on Twitch',
          title: 'Open in Twitch website/app',
          externalUrl: clip.url || `https://clips.twitch.tv/${slug}`
        });
        return streams;
      }
    } catch (e) {}
    return [{
      name: '🟣 [TWITCH • BYOA]\nOpen Clip on Twitch',
      externalUrl: `https://clips.twitch.tv/${slug}`
    }];
  }

  if (id.startsWith('twitch:vod:')) {
    const vodId = id.replace('twitch:vod:', '').trim();
    try {
      const vq = `
        query($id: ID!) {
          videoPlaybackAccessToken(id: $id, params: { platform: "web", playerBackend: "mediaplayer", playerType: "site" }) {
            value
            signature
          }
        }
      `;
      const data = await twitchGql(vq, { id: vodId }, clientId);
      const token = data?.data?.videoPlaybackAccessToken;
      if (token?.value && token?.signature) {
        const usherUrl = `https://usher.ttvnw.net/vod/${vodId}.m3u8?nauth=${encodeURIComponent(token.value)}&nauthsig=${token.signature}&allow_source=true&allow_audio_only=true&player=twitchweb`;
        const streams = [];
        try {
          const mRes = await fetch(usherUrl, { signal: AbortSignal.timeout(4000) });
          if (mRes.ok) {
            streams.push(...parseUsherHlsQualities(await mRes.text(), 'TWITCH VOD').slice(0, 3));
          }
        } catch (e) {}
        if (streams.length === 0) {
          streams.push({
            name: '📼 [TWITCH VOD • AUTO HLS]\nAd-Free Stream',
            title: 'Watch Twitch VOD directly inside Stremio',
            url: usherUrl,
            behaviorHints: { notWebReady: false }
          });
        }
        streams.push({
          name: '🟣 [TWITCH • BYOA]\nOpen VOD on Twitch',
          externalUrl: `https://www.twitch.tv/videos/${vodId}`
        });
        return streams;
      }
    } catch (e) {}
    return [{
      name: '🟣 [TWITCH • BYOA]\nOpen VOD on Twitch',
      externalUrl: `https://www.twitch.tv/videos/${vodId}`
    }];
  }

  const login = id.replace(/^twitch:/, '').split(':')[0].toLowerCase().trim();
  const byoa = {
    name: '🟣 [TWITCH • BYOA]\nOfficial Twitch App',
    title: 'Watch in Twitch app with live chat & channel points\n🔗 Opens Twitch',
    externalUrl: `https://www.twitch.tv/${login}`
  };

  if (id.includes(':sched_')) {
    return [{
      name: '⏰ [UPCOMING STREAM SCHEDULED]\nCheck Live Status',
      title: `This broadcast hasn't started yet — if ${login} is live early, it loads below!`,
      externalUrl: `https://www.twitch.tv/${login}/schedule`
    }];
  }

  try {
    const sq = `
      query($login: String!) {
        streamPlaybackAccessToken(channelName: $login, params: { platform: "web", playerBackend: "mediaplayer", playerType: "site" }) {
          value
          signature
        }
      }
    `;
    const data = await twitchGql(sq, { login }, clientId);
    const token = data?.data?.streamPlaybackAccessToken;
    if (token?.value && token?.signature) {
      const rand = Math.floor(Math.random() * 9000000) + 1000000;
      const usherUrl = `https://usher.ttvnw.net/api/channel/hls/${login}.m3u8?sig=${token.signature}&token=${encodeURIComponent(token.value)}&allow_source=true&allow_audio_only=true&fast_bread=true&p=${rand}`;
      const streams = [];
      try {
        const mRes = await fetch(usherUrl, { signal: AbortSignal.timeout(4000) });
        if (mRes.ok) {
          streams.push(...parseUsherHlsQualities(await mRes.text(), 'TWITCH LIVE').slice(0, 3));
        }
      } catch (e) {}
      if (streams.length === 0) {
        return [byoa];
      }
      streams.push({
        name: '⚡ [TWITCH AUTO HLS]\nAdaptive Bitrate',
        title: `Adaptive HLS Live Stream for ${login} • In-App Stremio Player`,
        url: usherUrl,
        behaviorHints: { notWebReady: false }
      });
      streams.push(byoa);
      return streams;
    }
  } catch (e) {}

  return [byoa];
}

// Known TMDb Watch Provider definitions (matched by exact provider_id for 100% accuracy)
const PROVIDER_METADATA = {
  38: { name: 'BBC iPlayer', tag: '🇬🇧 [BBC iPLAYER • FREE]', url: q => `https://www.bbc.co.uk/iplayer/search?q=${encodeURIComponent(q)}` },
  41: { name: 'ITVX', tag: '🇬🇧 [ITVX • FREE]', url: q => `https://www.itv.com/watch/search?q=${encodeURIComponent(q)}` },
  2300: { name: 'ITVX Premium', tag: '🇬🇧 [ITVX PREMIUM • BYOA]', url: q => `https://www.itv.com/watch/search?q=${encodeURIComponent(q)}` },
  103: { name: 'Channel 4', tag: '🇬🇧 [CHANNEL 4 • FREE]', url: () => `https://www.channel4.com/` },
  2311: { name: 'Channel 4 Plus', tag: '🇬🇧 [CHANNEL 4+ • BYOA]', url: () => `https://www.channel4.com/` },
  333: { name: 'My5', tag: '🇬🇧 [MY5 • FREE]', url: q => `https://www.channel5.com/search?q=${encodeURIComponent(q)}` },
  137: { name: 'U (Dave / UKTV)', tag: '🇬🇧 [U / DAVE • FREE]', url: q => `https://u.co.uk/search?q=${encodeURIComponent(q)}` },
  29: { name: 'Sky Go', tag: '🛰️ [SKY GO • BYOA]', url: () => `https://www.sky.com/watch/sky-go` },
  39: { name: 'NOW', tag: '🟣 [NOW • BYOA]', url: q => `https://www.nowtv.com/watch/search?q=${encodeURIComponent(q)}` },
  591: { name: 'NOW Cinema', tag: '🟣 [NOW CINEMA • BYOA]', url: q => `https://www.nowtv.com/watch/search?q=${encodeURIComponent(q)}` },
  8: { name: 'Netflix', tag: '🔴 [NETFLIX • BYOA]', url: q => `https://www.netflix.com/search?q=${encodeURIComponent(q)}` },
  1796: { name: 'Netflix Standard with Ads', tag: '🔴 [NETFLIX • BYOA]', url: q => `https://www.netflix.com/search?q=${encodeURIComponent(q)}` },
  9: { name: 'Amazon Prime Video', tag: '📦 [PRIME VIDEO • BYOA]', url: q => `https://www.primevideo.com/search/ref=atv_nb_sug?phrase=${encodeURIComponent(q)}` },
  2100: { name: 'Prime Video with Ads', tag: '📦 [PRIME VIDEO • BYOA]', url: q => `https://www.primevideo.com/search/ref=atv_nb_sug?phrase=${encodeURIComponent(q)}` },
  337: { name: 'Disney+', tag: '🏰 [DISNEY+ • BYOA]', url: () => `https://www.disneyplus.com/` },
  350: { name: 'Apple TV+', tag: '🍎 [APPLE TV+ • BYOA]', url: q => `https://tv.apple.com/search?term=${encodeURIComponent(q)}` },
  531: { name: 'Paramount+', tag: '🏔️ [PARAMOUNT+ • BYOA]', url: q => `https://www.paramountplus.com/search/?q=${encodeURIComponent(q)}` },
  2303: { name: 'Paramount+ Premium', tag: '🏔️ [PARAMOUNT+ • BYOA]', url: q => `https://www.paramountplus.com/search/?q=${encodeURIComponent(q)}` },
  1899: { name: 'Max (HBO)', tag: '🟣 [MAX • BYOA]', url: q => `https://play.max.com/search?q=${encodeURIComponent(q)}` },
  524: { name: 'Discovery+', tag: '🌍 [DISCOVERY+ • BYOA]', url: () => `https://www.discoveryplus.com/` },
  151: { name: 'BritBox', tag: '🇬🇧 [BRITBOX • BYOA]', url: () => `https://www.britbox.com/` },
  283: { name: 'Crunchyroll', tag: '🍜 [CRUNCHYROLL • BYOA]', url: () => `https://www.crunchyroll.com/` },
  15: { name: 'Hulu', tag: '🟢 [HULU • BYOA]', url: () => `https://www.hulu.com/` },
  386: { name: 'Peacock', tag: '🦚 [PEACOCK • BYOA]', url: () => `https://www.peacocktv.com/` },
  387: { name: 'Peacock Premium Plus', tag: '🦚 [PEACOCK • BYOA]', url: () => `https://www.peacocktv.com/` },
  223: { name: 'Hayu', tag: '💅 [HAYU • BYOA]', url: () => `https://www.hayu.com/` },
  189: { name: 'Curzon Home Cinema', tag: '🎭 [CURZON • BYOA]', url: () => `https://www.curzon.com/` },
  224: { name: 'BFI Player', tag: '🎞️ [BFI PLAYER • BYOA]', url: () => `https://player.bfi.org.uk/` },
  593: { name: 'STV Player', tag: '🏴󠁧󠁢󠁳󠁣󠁴󠁿 [STV PLAYER • FREE]', url: () => `https://player.stv.tv/` },
  2663: { name: 'S4C Clic', tag: '🏴󠁧󠁢󠁷󠁬󠁳󠁿 [S4C CLIC • FREE]', url: () => `https://www.s4c.cymru/clic/` },
  11: { name: 'MUBI', tag: '🎬 [MUBI • BYOA]', url: q => `https://mubi.com/en/search/films?query=${encodeURIComponent(q)}` },
  99: { name: 'Shudder', tag: '🩸 [SHUDDER • BYOA]', url: () => `https://www.shudder.com/` },
  43: { name: 'Starz', tag: '⭐ [STARZ • BYOA]', url: () => `https://www.starz.com/` },
  34: { name: 'MGM+', tag: '🦁 [MGM+ • BYOA]', url: () => `https://www.mgmplus.com/` },
  538: { name: 'Plex', tag: '⚡ [PLEX • FREE]', url: q => `https://watch.plex.tv/search?q=${encodeURIComponent(q)}` },
  73: { name: 'Tubi', tag: '📺 [TUBI • FREE]', url: q => `https://tubitv.com/search/${encodeURIComponent(q)}` },
  300: { name: 'Pluto TV', tag: '🪐 [PLUTO TV • FREE]', url: () => `https://pluto.tv/` },
  // India & Regional Streaming Hubs
  122: { name: 'Disney+ Hotstar', tag: '🏏 [HOTSTAR • BYOA]', url: q => `https://www.hotstar.com/in/explore?search_query=${encodeURIComponent(q)}` },
  220: { name: 'JioCinema', tag: '🔴 [JIOCINEMA • FREE/BYOA]', url: q => `https://www.jiocinema.com/search/${encodeURIComponent(q)}` },
  232: { name: 'ZEE5', tag: '✨ [ZEE5 • BYOA]', url: q => `https://www.zee5.com/search?q=${encodeURIComponent(q)}` },
  237: { name: 'Sony LIV', tag: '📺 [SONY LIV • BYOA]', url: q => `https://www.sonyliv.com/search/${encodeURIComponent(q)}` },
  309: { name: 'Sun NXT', tag: '☀️ [SUN NXT • BYOA]', url: q => `https://www.sunnxt.com/search?q=${encodeURIComponent(q)}` },
  532: { name: 'aha', tag: '🧡 [AHA • BYOA]', url: () => `https://www.aha.video/` }
};

// Fetch BYOA Streaming Platform Deep-Links & Official Trailer
async function fetchByoaStreams(type, tmdbId, title, region = 'GB') {
  const targetRegion = REGIONS[region] ? region : 'GB';
  const cacheKey = `byoa:${type}:${tmdbId}:${targetRegion}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  const byoaStreams = [];

  try {
    const endpointType = type === 'series' ? 'tv' : 'movie';
    const [tmdbData, provRes] = await Promise.all([
      fetchTmdb(`/${endpointType}/${tmdbId}`, { append_to_response: 'videos' }).catch(() => null),
      fetchTmdb(`/${endpointType}/${tmdbId}/watch/providers`).catch(() => null)
    ]);

    // 1. DRM-Free Official Trailer (Plays natively in Stremio)
    const trailer = (tmdbData?.videos?.results || []).find(v => v.site === 'YouTube' && v.type === 'Trailer');
    if (trailer && trailer.key) {
      byoaStreams.push({
        name: '🎬 [OFFICIAL TRAILER]\nPlay Trailer in Stremio',
        title: `${title} — Official Trailer\n▶️ Plays directly inside Stremio (DRM-Free)`,
        ytId: trailer.key
      });
    }

    // 2. BYOA Watch Providers for target region (with US fallback if target region has no stream)
    if (provRes?.results) {
      const regionData = provRes.results[targetRegion] || provRes.results['GB'] || provRes.results['US'] || {};
      const allServices = [
        ...(regionData.flatrate || []),
        ...(regionData.free || [])
      ];

      const seen = new Set();
      for (const p of allServices) {
        const pid = p.provider_id;
        if (!pid || seen.has(pid)) continue;
        seen.add(pid);

        const meta = PROVIDER_METADATA[pid];
        if (meta) {
          byoaStreams.push({
            name: `${meta.tag}\nOfficial Stream`,
            title: `Watch "${title}" on ${meta.name} with your account\n🔗 Opens official player / website`,
            externalUrl: meta.url(title)
          });
        }
      }
    }

    setCache(cacheKey, byoaStreams, 3600);
    return byoaStreams;
  } catch (e) {
    console.error('BYOA lookup error:', e.message);
    return [];
  }
}

// Genre and thematic alias mapping for intelligent catalog search
const SEARCH_GENRE_MAP = {
  action: { movie: 28, tv: 10759 },
  adventure: { movie: 12, tv: 10759 },
  'action adventure': { movie: '28,12', tv: 10759 },
  animation: { movie: 16, tv: 16 },
  cartoons: { movie: 16, tv: 16 },
  cartoon: { movie: 16, tv: 16 },
  anime: { movie: 16, tv: 16, lang: 'ja' },
  comedy: { movie: 35, tv: 35 },
  comedies: { movie: 35, tv: 35 },
  crime: { movie: 80, tv: 80 },
  documentary: { movie: 99, tv: 99 },
  documentaries: { movie: 99, tv: 99 },
  doc: { movie: 99, tv: 99 },
  docs: { movie: 99, tv: 99 },
  drama: { movie: 18, tv: 18 },
  family: { movie: 10751, tv: 10751 },
  kids: { movie: 10751, tv: 10762 },
  fantasy: { movie: 14, tv: 10765 },
  history: { movie: 36, tv: 18 },
  historical: { movie: 36, tv: 18 },
  horror: { movie: 27, tvKw: '315058|12339|162846|6152|12377|3133', tvBlendTitle: 'American Horror Story' },
  scary: { movie: 27, tvKw: '315058|12339|162846|6152|12377|3133', tvBlendTitle: 'American Horror Story' },
  music: { movie: 10402, tvKw: '283297|4344' },
  musical: { movie: 10402, movieKw: '4344', tvKw: '4344' },
  mystery: { movie: 9648, tv: 9648, movieBlendTitle: 'Knives Out' },
  news: { movieKw: '917|195240', tv: 10763, tvLang: 'en' },
  romance: { movie: 10749, tv: 18, tvKw: '9840' },
  romantic: { movie: 10749, tv: 18, tvKw: '9840' },
  'rom-com': { movie: '35,10749', tv: 35, tvKw: '9799|9840' },
  'sci-fi': { movie: 878, tv: 10765 },
  scifi: { movie: 878, tv: 10765 },
  'science fiction': { movie: 878, tv: 10765 },
  thriller: { movie: 53, tv: 9648 },
  suspense: { movie: 53, tv: 9648 },
  war: { movie: 10752, tv: 10768 },
  politics: { movieKw: '6078', tv: 10768 },
  western: { movie: 37, tv: 37 },
  westerns: { movie: 37, tv: 37 },
  cyberpunk: { keyword: '12190' },
  'martial arts': { keyword: '779|780' },
  superhero: { keyword: '9715|180547' },
  superheroes: { keyword: '9715|180547' },
  'stand-up comedy': { keyword: '9716' },
  'stand up comedy': { keyword: '9716' },
  'stand-up': { keyword: '9716' },
  'stand up': { keyword: '9716' },
  noir: { movieKw: '9807|207268', tvKw: '207268|9807' },
  'k-drama': { lang: 'ko', tv: 18 },
  korean: { lang: 'ko' },
  bollywood: { lang: 'hi' },
  hindi: { lang: 'hi' },
  tamil: { lang: 'ta' },
  kollywood: { lang: 'ta' },
  dystopia: { keyword: '4565|12190' },
  'post-apocalyptic': { keyword: '4458|12332|359337' },
  biography: { keyword: '5565|360939' },
  'true crime': { movieKw: '33722|10714', tv: '99,80', tvKw: '33722|10714' },
  'dark comedy': { movie: 35, tv: 35, keyword: '10123' },
  'psychological thriller': { movie: 53, tv: 9648, keyword: '12565' },
  sitcom: { movie: 35, tv: 35, tvKw: '193171', movieBlendTitle: 'Friends' },
  sport: { keyword: '6075|333328' },

  // Curated deep thematic & TV genres (Dungeon, Game, Monsters, Soap Operas, Murder Mystery, Game Shows, etc.)
  dungeon: {
    movieKw: '278238|364081|385589|18360|379300|211227',
    tvKw: '34137|278238|364081|385589|18360|211227',
    movieBlendTitle: 'Dungeons & Dragons',
    tvBlendTitle: 'Dungeon'
  },
  rpg: {
    movieKw: '278238|364081|385589|18360|379300',
    tvKw: '34137|278238|364081|385589|18360'
  },
  'dungeon rpg': {
    movieKw: '278238|364081|385589|18360|379300|211227',
    tvKw: '34137|278238|364081|385589|18360|211227',
    movieBlendTitle: 'Dungeons & Dragons',
    tvBlendTitle: 'Dungeon'
  },
  'dungeon & rpg': {
    movieKw: '278238|364081|385589|18360|379300|211227',
    tvKw: '34137|278238|364081|385589|18360|211227',
    movieBlendTitle: 'Dungeons & Dragons',
    tvBlendTitle: 'Dungeon'
  },
  game: {
    movieKw: '282|41645|368262|344283|295702|377367|18360',
    tvKw: '282|41645|368262|295702|377367|18360',
    tvWithoutGenres: '10767,10763,10764',
    movieBlendTitle: 'Game',
    tvBlendTitle: 'Squid Game'
  },
  'video game': {
    movieKw: '282|41645|368262',
    tvKw: '282|41645|368262',
    tvWithoutGenres: '10767,10763,10764'
  },
  monster: {
    movieKw: '1299|11100|161791|13031|158126|380322',
    tvKw: '1299|11100|161791|13031|68646|380322',
    movieBlendTitle: 'Monsters',
    tvBlendTitle: 'Monsters'
  },
  'soap opera': {
    movie: '18,10749',
    movieWithoutGenres: '16,878,28,27',
    movieWithoutKw: '155477|190370',
    movieVoteCountGte: 300,
    tv: 10766,
    tvLang: 'en'
  },
  murder: {
    movieKw: '9826|207046|10714|12570',
    tvKw: '9826|207046|10714|12570',
    movieBlendTitle: 'Murder',
    tvBlendTitle: 'Murder'
  },
  'murder mystery': {
    movie: 9648,
    tv: 9648,
    movieKw: '207046|12570|703|9826',
    tvKw: '207046|12570|703|9826',
    movieBlendTitle: 'Knives Out',
    tvBlendTitle: 'Murders'
  },
  'game show': {
    movieKw: '4325|12100|279883|6784',
    tvKw: '4325|279883|6784|160311|310294',
    tvLang: 'en',
    tvBlendTitle: 'Wheel of Fortune'
  },
  'talk show': {
    movieKw: '3741',
    tv: 10767,
    tvLang: 'en'
  },
  'reality show': {
    movieKw: '250845|12100',
    tv: 10764,
    tvLang: 'en'
  },
  'cooking show': {
    movieKw: '1918|227635|182282',
    tv: 10764,
    tvKw: '1918|227635|182282|240810',
    tvLang: 'en'
  },
  'dating show': {
    movie: '35,10749',
    tv: 10764,
    tvKw: '215119|9840',
    tvLang: 'en',
    tvBlendTitle: 'Love Island'
  },
  'talent show': {
    movieKw: '250845|4344',
    tv: 10764,
    tvKw: '250845|283297',
    tvLang: 'en',
    tvBlendTitle: 'Got Talent'
  },

  // Anime Demographics, Subgenres & Tropes
  shonen: { movie: 16, tv: 16, lang: 'ja', keyword: '207826' },
  seinen: { movie: 16, tv: 16, lang: 'ja', keyword: '195668' },
  shojo: { movie: 16, tv: 16, lang: 'ja', keyword: '206437' },
  josei: { movie: 16, tv: 16, lang: 'ja', keyword: '229074' },
  isekai: { movie: 16, tv: 16, lang: 'ja', keyword: '237451|291482|5484' },
  'isekai & reincarnation': { movie: 16, tv: 16, lang: 'ja', keyword: '237451|291482|5484' },
  reincarnation: { movie: 16, tv: 16, lang: 'ja', keyword: '5484|237451|383852' },
  mecha: { movie: 16, tv: 16, lang: 'ja', keyword: '10046|10891|207473|291181' },
  'slice of life': { movie: 16, tv: 16, lang: 'ja', keyword: '9914|291483' },
  iyashikei: { movie: 16, tv: 16, lang: 'ja', keyword: '291483|9914' },
  'magical girl': { movie: 16, tv: 16, lang: 'ja', keyword: '292887|382274|358020' },
  'dark fantasy': { keyword: '177895|15001' },
  harem: { movie: 16, tv: 16, lang: 'ja', keyword: '9194|238374' },
  'reverse harem': { movie: 16, tv: 16, lang: 'ja', keyword: '238374' },
  ecchi: { movie: 16, tv: 16, lang: 'ja', keyword: '195669' },
  'boys love': { movie: 16, tv: 16, lang: 'ja', keyword: '289844|384569|365317|353318' },
  'girls love': { movie: 16, tv: 16, lang: 'ja', keyword: '280003|383699|214564|207469' },
  idol: { movie: 16, tv: 16, lang: 'ja', keyword: '290799|287664|251523' },
  yokai: { movie: 16, tv: 16, lang: 'ja', keyword: '196509' },
  demon: { keyword: '15001|308000|299325' },
  samurai: { keyword: '1462|334793' },
  ninja: { keyword: '10278|3075' },
  supernatural: { keyword: '6152|196509|15001|162846' },
  psychological: { keyword: '272553|12565|301541' },
  'school life': { keyword: '190116|6270|317537' },
  'high school': { keyword: '6270|190116' },
  villainess: { movie: 16, tv: 16, lang: 'ja', keyword: '9990|287938' },
  otome: { movie: 16, tv: 16, lang: 'ja', keyword: '287938|347667|9990' },
  donghua: { movie: 16, tv: 16, lang: 'zh' },
  cultivation: { movie: 16, tv: 16, lang: 'zh', keyword: '377550|291991' },
  aeni: { movie: 16, tv: 16, lang: 'ko' }
};

// Lightweight English plural-to-singular stemmer for theme/keyword fallback
function singularizeWord(w) {
  if (!w || w.length <= 3) return w;
  if (/(ss|us|is|os|as)$/.test(w)) return w;
  if (/ies$/.test(w) && w.length > 4) return w.replace(/ies$/, 'y');
  if (/wolves$/.test(w)) return w.replace(/wolves$/, 'wolf');
  if (/ives$/.test(w)) return w.replace(/ives$/, 'ife');
  if (/(ches|shes|xes|zes)$/.test(w)) return w.replace(/es$/, '');
  if (/s$/.test(w)) return w.replace(/s$/, '');
  return w;
}

// Normalize search queries: preserve compound show types, fix typos/plurals, and strip format fillers
function normalizeSearchQuery(rawQuery) {
  const raw = (rawQuery || '').trim();
  let q = raw.toLowerCase().replace(/&/g, ' and ');

  // 1. Protect & normalize compound show/genre phrases BEFORE stripping media suffixes like "shows"
  q = q.replace(/\b(?:game|quiz|trivia)\s+shows?\b/g, 'game show');
  q = q.replace(/\bgameshows?\b/g, 'game show');
  q = q.replace(/\btalk\s+shows?\b/g, 'talk show');
  q = q.replace(/\b(?:cooking|baking)\s+shows?\b/g, 'cooking show');
  q = q.replace(/\bdating\s+shows?\b/g, 'dating show');
  q = q.replace(/\btalent\s+shows?\b/g, 'talent show');
  q = q.replace(/\breality(?:\s+tv)?(?:\s+(?:shows?|series))?\b/g, 'reality show');
  q = q.replace(/\bsoap(?:\s+operas?)?\b|\bsoaps\b/g, 'soap opera');
  q = q.replace(/\bmurder\s+(?:and\s+)?myster(?:y|ies)\b/g, 'murder mystery');
  q = q.replace(/\bwhodunn?its?\b/g, 'murder mystery');
  q = q.replace(/\bdungeons?(?:\s+and\s+dragons?)?\b/g, 'dungeon');
  q = q.replace(/\bd\s+and\s+d\b/g, 'dungeon');
  q = q.replace(/\bvideo\s+games?\b/g, 'video game');
  q = q.replace(/\b(?:rom[\s\-]?coms?|romantic\s+comed(?:y|ies))\b/g, 'rom-com');
  q = q.replace(/\bk[\s\-]?dramas?\b/g, 'k-drama');
  q = q.replace(/\bchinese\s+animes?\b|\bdonghuas?\b/g, 'donghua');
  q = q.replace(/\bkorean\s+animes?\b|\baenis?\b/g, 'aeni');
  q = q.replace(/\bkorean(?:\s+(?:dramas?|cinema))?\b/g, 'korean');
  q = q.replace(/\bbollywood(?:\s+cinema)?\b/g, 'bollywood');
  q = q.replace(/\b(?:film|neo)[\s\-]?noir\b|\bnoir\b/g, 'noir');
  q = q.replace(/\b(?:dark|black)\s+comed(?:y|ies)\b/g, 'dark comedy');
  q = q.replace(/\bdark\s+fantas(?:y|ies)\b/g, 'dark fantasy');
  q = q.replace(/\bpsychological\s+thrillers?\b/g, 'psychological thriller');
  q = q.replace(/\btrue\s+crime\b/g, 'true crime');
  q = q.replace(/\bmahou\s+shou?jo\b|\bmagical\s+girls?\b/g, 'magical girl');
  q = q.replace(/\bslice[\s\-]+of[\s\-]+life\b/g, 'slice of life');
  q = q.replace(/\b(?:boys?'?\s+love|boy's\s+love|shou?nen[\s\-]+ai|yaoi)\b/g, 'boys love');
  q = q.replace(/\bbl(?=\s+(?:animes?|series|tv\s*series|shows?|movies?|films?)\b)/g, 'boys love');
  q = q.replace(/\b(?:girls?'?\s+love|girl's\s+love|shou?jo[\s\-]+ai|yuri)\b/g, 'girls love');
  q = q.replace(/\bgl(?=\s+(?:animes?|series|tv\s*series|shows?|movies?|films?)\b)/g, 'girls love');
  q = q.replace(/\breverse\s+isekais?\b|\bisekais?\b/g, 'isekai');
  q = q.replace(/\breverse\s+harems?\b/g, 'reverse harem');
  q = q.replace(/\bharems?\b/g, 'harem');
  q = q.replace(/\bshou?nen\b/g, 'shonen');
  q = q.replace(/\bshou?jo\b/g, 'shojo');
  q = q.replace(/\bgiant\s+robots?\b|\bmechas?\b/g, 'mecha');
  q = q.replace(/\byou?kais?\b/g, 'yokai');
  q = q.replace(/\bdemons?\b/g, 'demon');
  q = q.replace(/\bsamurais?\b/g, 'samurai');
  q = q.replace(/\bninjas?\b|\bshinobis?\b/g, 'ninja');
  q = q.replace(/\bidols?\b/g, 'idol');
  q = q.replace(/\bschool\s+life\b/g, 'school life');
  q = q.replace(/\bhigh\s+schools?\b/g, 'high school');

  // 2. Correct common typos, plurals, and phonetic variants
  q = q.replace(/\bzomm+bies?\b/g, 'zombie');
  q = q.replace(/\bzombies?\b/g, 'zombie');
  q = q.replace(/\baliens?\b/g, 'alien');
  q = q.replace(/\bvampires?\b/g, 'vampire');
  q = q.replace(/\bmonsters?\b/g, 'monster');
  q = q.replace(/\bcreatures?\b/g, 'monster');
  q = q.replace(/\bkaijus?\b/g, 'monster');
  q = q.replace(/\bgames\b/g, 'game');
  q = q.replace(/\bmurders\b/g, 'murder');
  q = q.replace(/\bmysteries\b/g, 'mystery');
  q = q.replace(/\bsci[\s\-]?fi\b/g, 'sci-fi');
  q = q.replace(/\bscience[\s\-]fiction\b/g, 'sci-fi');
  q = q.replace(/\bsuper[\s\-]?heroes?\b/g, 'superhero');
  q = q.replace(/\bcomedies\b/g, 'comedy');
  q = q.replace(/\bcartoons?\b/g, 'animation');
  q = q.replace(/\banimes\b/g, 'anime');
  q = q.replace(/\bdocu(?:mentaries|mentary)?\b/g, 'documentary');
  q = q.replace(/\bdocs?\b/g, 'documentary');
  q = q.replace(/\bwesterns?\b/g, 'western');
  q = q.replace(/\bthrillers?\b/g, 'thriller');
  q = q.replace(/\bromances?\b/g, 'romance');
  q = q.replace(/\bromantic\b/g, 'romance');
  q = q.replace(/\bhistorical\b/g, 'history');
  q = q.replace(/\bscary\b/g, 'horror');
  q = q.replace(/\bsuspense\b/g, 'thriller');
  q = q.replace(/\bdystopian\b/g, 'dystopia');
  q = q.replace(/\b(?:biopics?|biograph(?:y|ies|ical))\b/g, 'biography');
  q = q.replace(/\bsitcoms?\b/g, 'sitcom');
  q = q.replace(/\bsports?\b/g, 'sport');
  q = q.replace(/\bstand[\s\-]?up(?:\s+comedy)?\b/g, 'stand-up');
  q = q.replace(/\baction\s+and\s+adventure\b/g, 'action adventure');
  q = q.replace(/\bwar\s+and\s+politics\b/g, 'war');
  q = q.replace(/\b(?:post[\s\-]?)?apocalyp(?:se|tic)\b/g, 'post-apocalyptic');
  q = q.replace(/\btime[\s\-]travel\b/g, 'time travel');

  // 3. Strip format / media-type fillers and sort/decade/year modifiers while preserving protected "<type> show" phrases
  let cleaned = q
    .replace(/\b(?:films?|movies?|tv\s*series|series|tv\s*shows?|cinema|seasons?)\b/gi, '')
    .replace(/(?<!\bgame\s)(?<!\btalk\s)(?<!\breality\s)(?<!\bcooking\s)(?<!\bdating\s)(?<!\btalent\s)\bshows?\b/gi, '')
    .replace(/\b(?:top[\s\-]+rated|highest[\s\-]+rated|most[\s\-]+voted|most[\s\-]+popular|recently\s+released|all[\s\-]+time)\b/gi, '')
    .replace(/\b(?:19[2-9]0|20[0-2]0)s\b/gi, '')
    .replace(/\b(?:[2-9]0|00|10)s\b/gi, '')
    .replace(/\b(?:19[2-9]\d|20[0-2]\d)\b/g, '')
    .replace(/\btop\b(?!\s+gun\b)/gi, '')
    .replace(/\b(?:best|good|popular|trending|newest|latest|new|recent|oldest|old|classics?|vintage|retro|iconic|acclaimed|watch)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  return { raw, cleaned };
}

// Extract natural-language sort mode ("newest", "top_rated", "oldest", "classic", "popular") & decade/year filters from search query
function extractSearchModifiers(rawQuery) {
  const q = (rawQuery || '').toLowerCase();
  let sortMode = 'popular';
  let isClassicEra = false;
  let dateRange = null;

  if (/\b(?:top[\s\-]+rated|highest[\s\-]+rated|best|acclaimed)\b/.test(q) || /\btop\b(?!\s+gun\b)/.test(q)) {
    sortMode = 'top_rated';
  } else if (/\b(?:newest|latest|new|recent|recently\s+released)\b/.test(q)) {
    sortMode = 'newest';
  } else if (/\boldest\b/.test(q)) {
    sortMode = 'oldest';
  } else if (/\b(?:classics?|old|vintage|retro|most[\s\-]+voted|iconic|all[\s\-]+time)\b/.test(q)) {
    sortMode = 'classic';
    if (/\b(?:classics?|old|vintage|retro)\b/.test(q)) isClassicEra = true;
  }

  const dec4 = q.match(/\b(19[2-9]0|20[0-2]0)s\b/);
  const dec2 = !dec4 ? q.match(/\b([2-9]0|00|10)s\b/) : null;
  const yr4 = (!dec4 && !dec2) ? q.match(/\b(19[2-9]\d|20[0-2]\d)\b/) : null;

  if (dec4) {
    const startYr = Number(dec4[1]);
    dateRange = { gte: `${startYr}-01-01`, lte: `${startYr + 9}-12-31` };
  } else if (dec2) {
    const d = dec2[1];
    const startYr = (d === '00' || d === '10' || d === '20') ? 2000 + Number(d) : 1900 + Number(d);
    dateRange = { gte: `${startYr}-01-01`, lte: `${startYr + 9}-12-31` };
  } else if (yr4) {
    dateRange = { gte: `${yr4[1]}-01-01`, lte: `${yr4[1]}-12-31` };
  }

  const hasCustomModifiers = sortMode !== 'popular' || Boolean(dateRange) || isClassicEra;
  return { sortMode, dateRange, isClassicEra, hasCustomModifiers };
}

// Apply sort order and release-date era bounds onto TMDb /discover params
function applySortAndEraParams(baseParams, isMovie, modifiers = {}, isNiche = false) {
  const params = { ...baseParams };
  const { sortMode = 'popular', dateRange = null, isClassicEra = false } = modifiers;
  const dateField = isMovie ? 'primary_release_date' : 'first_air_date';
  const today = new Date().toISOString().slice(0, 10);

  if (dateRange) {
    params[`${dateField}.gte`] = dateRange.gte;
    params[`${dateField}.lte`] = (sortMode === 'newest' && dateRange.lte > today) ? today : dateRange.lte;
  } else if (isClassicEra) {
    params[`${dateField}.lte`] = '2004-12-31';
  }

  if (sortMode === 'newest') {
    params.sort_by = `${dateField}.desc`;
    if (!params[`${dateField}.lte`] || params[`${dateField}.lte`] > today) {
      params[`${dateField}.lte`] = today;
    }
    params['vote_count.gte'] = Math.max(Number(params['vote_count.gte'] || 0), isNiche ? 2 : 5);
  } else if (sortMode === 'top_rated') {
    params.sort_by = 'vote_average.desc';
    params['vote_count.gte'] = Math.max(Number(params['vote_count.gte'] || 0), isNiche ? 40 : (isMovie ? 450 : 150));
  } else if (sortMode === 'oldest') {
    params.sort_by = `${dateField}.asc`;
    params['vote_count.gte'] = Math.max(Number(params['vote_count.gte'] || 0), isNiche ? 15 : 50);
  } else if (sortMode === 'classic') {
    params.sort_by = 'vote_count.desc';
  } else {
    params.sort_by = (dateRange && dateRange.lte < '2020-01-01') ? 'vote_count.desc' : 'popularity.desc';
  }

  return params;
}

// Execute TMDb /discover with automatic vote_count floor relaxation if a niche era/subgenre returns 0 items
async function fetchSortedDiscover(isMovie, params) {
  let res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, params).catch(() => ({ results: [] }));
  if ((!res.results || res.results.length === 0) && params['vote_count.gte']) {
    const relaxed = { ...params };
    delete relaxed['vote_count.gte'];
    res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, relaxed).catch(() => ({ results: [] }));
  }
  return res;
}

// Detect whether user appended a media/genre trigger suffix ("movies", "films", "shows", "series", "tv series", "anime") onto a query
function hasGenreTriggerSuffix(rawQuery) {
  const trimmed = (rawQuery || '').trim();
  if (/(?:\S+\s+(?:movies?|films?|tv\s*series|series|tv\s*shows?|shows?|cinema|animes?|donghuas?)|\b(?:gameshows?|animes|donghuas?))\s*$/i.test(trimmed)) {
    return true;
  }
  if (/\b(?:animes?|donghuas?)\s+\S+/i.test(trimmed)) {
    return true;
  }
  return /^(?:isekai|isekais|shonen|seinen|shojo|josei|iyashikei|mecha|donghua|aeni|dungeon|dungeon\s*(?:&|and)?\s*rpg|isekai\s*(?:&|and)?\s*reincarnation)$/i.test(trimmed);
}

// Helper: discover Anime filtered by any genre, subgenre, compound genre, or thematic keyword (with sort & decade support)
async function resolveAnimeDiscover(subQuery, isMovie, tmdbPage = 1, modifiers = {}) {
  const sub = (subQuery || '').trim();
  const baseParams = applySortAndEraParams({
    with_genres: '16',
    with_original_language: 'ja',
    include_adult: false,
    page: tmdbPage
  }, isMovie, modifiers, true);

  if (!sub) {
    const res = await fetchSortedDiscover(isMovie, baseParams);
    return res.results || [];
  }

  if (sub === 'donghua' || sub === 'chinese') {
    const res = await fetchSortedDiscover(isMovie, { ...baseParams, with_original_language: 'zh' });
    return res.results || [];
  }
  if (sub === 'aeni' || sub === 'korean') {
    const res = await fetchSortedDiscover(isMovie, { ...baseParams, with_original_language: 'ko' });
    return res.results || [];
  }

  const subSing = singularizeWord(sub);
  const directEntry = SEARCH_GENRE_MAP[sub] || SEARCH_GENRE_MAP[subSing];
  if (directEntry) {
    const gId = isMovie ? directEntry.movie : directEntry.tv;
    const eKw = isMovie ? (directEntry.movieKw || directEntry.keyword) : (directEntry.tvKw || directEntry.keyword);
    const eLang = directEntry.lang === 'zh' || directEntry.lang === 'ko' ? directEntry.lang : 'ja';
    const genreSet = new Set(['16']);
    if (gId) {
      for (const idPart of String(gId).split(',')) {
        if (idPart && idPart !== '16' && !(!isMovie && idPart === '18' && eKw)) {
          genreSet.add(idPart);
        }
      }
    }
    const params = {
      ...baseParams,
      with_genres: Array.from(genreSet).join(','),
      with_original_language: eLang
    };
    if (eKw) params.with_keywords = eKw;
    const res = await fetchSortedDiscover(isMovie, params);
    if (res.results?.length > 0) return res.results;
  }

  // Compound Anime Multi-Genre (e.g. "action and romance anime", "horror comedy anime")
  const hasAnd = sub.includes(' and ');
  const tokens = !hasAnd ? sub.split(/\s+/).filter(Boolean) : [];
  const isTwo = tokens.length === 2 && tokens.every(t => SEARCH_GENRE_MAP[t] || SEARCH_GENRE_MAP[singularizeWord(t)]);
  if (hasAnd || isTwo) {
    const parts = hasAnd ? sub.split(/\s+and\s+/).map(p => p.trim()).filter(Boolean) : tokens;
    const genreSet = new Set(['16']);
    const kwList = [];
    for (const p of parts) {
      const pSing = singularizeWord(p);
      const entry = SEARCH_GENRE_MAP[p] || SEARCH_GENRE_MAP[pSing];
      if (entry) {
        const gId = isMovie ? entry.movie : entry.tv;
        const eKw = isMovie ? (entry.movieKw || entry.keyword) : (entry.tvKw || entry.keyword);
        if (eKw) kwList.push(String(eKw).split('|')[0]);
        else if (gId) {
          for (const idPart of String(gId).split(',')) {
            if (idPart && idPart !== '16') genreSet.add(idPart);
          }
        }
      } else {
        const kwLookup = await fetchTmdb('/search/keyword', { query: pSing }).catch(() => ({ results: [] }));
        if (kwLookup.results?.length > 0) kwList.push(String(kwLookup.results[0].id));
      }
    }
    const params = { ...baseParams, with_genres: Array.from(genreSet).join(',') };
    if (kwList.length > 0) params.with_keywords = [...new Set(kwList)].join('|');
    const res = await fetchSortedDiscover(isMovie, params);
    if (res.results?.length > 0) return res.results;
  }

  // Arbitrary Theme + Anime via TMDb Keyword Lookup (e.g. "zombie anime", "vampire anime", "pirate anime", "cooking anime")
  let kwRes = await fetchTmdb('/search/keyword', { query: sub }).catch(() => ({ results: [] }));
  let keywordId = null;
  if (kwRes.results?.length > 0) {
    const exact = kwRes.results.find(k => k.name.toLowerCase() === sub || k.name.toLowerCase() === subSing);
    keywordId = exact ? exact.id : null;
  }
  if (!keywordId && subSing !== sub) {
    const singRes = await fetchTmdb('/search/keyword', { query: subSing }).catch(() => ({ results: [] }));
    if (singRes.results?.length > 0) {
      const exactSing = singRes.results.find(k => k.name.toLowerCase() === subSing);
      keywordId = exactSing ? exactSing.id : singRes.results[0].id;
    }
  }
  if (!keywordId && kwRes.results?.length > 0) {
    keywordId = kwRes.results[0].id;
  }
  if (keywordId) {
    const res = await fetchSortedDiscover(isMovie, { ...baseParams, with_keywords: keywordId });
    if (res.results?.length > 0) return res.results;
  }

  return [];
}

// Helper: fetch an actor/director's sorted filmography (with optional sort/decade modifiers)
async function fetchPersonFilmography(personId, isMovie, skip = 0, modifiers = {}) {
  const { sortMode = 'popular', dateRange = null, isClassicEra = false } = modifiers;
  const today = new Date().toISOString().slice(0, 10);
  let items = [];

  if (isMovie) {
    const creditsRes = await fetchTmdb(`/person/${personId}/movie_credits`).catch(() => ({}));
    const cast = creditsRes.cast || [];
    const crew = (creditsRes.crew || []).filter(c => c.job === 'Director');
    const movieMap = new Map();
    for (const m of [...cast, ...crew]) {
      if (!movieMap.has(m.id)) movieMap.set(m.id, m);
    }
    items = Array.from(movieMap.values());
  } else {
    const creditsRes = await fetchTmdb(`/person/${personId}/tv_credits`).catch(() => ({}));
    const cast = creditsRes.cast || [];
    let filtered = cast.filter(s => !(s.genre_ids || []).includes(10767));
    if (filtered.length === 0) filtered = cast;
    const showMap = new Map();
    for (const s of filtered) {
      if (!showMap.has(s.id)) showMap.set(s.id, s);
    }
    items = Array.from(showMap.values());
  }

  if (dateRange) {
    items = items.filter(i => {
      const d = i.release_date || i.first_air_date || '';
      return d >= dateRange.gte && d <= dateRange.lte;
    });
  } else if (isClassicEra) {
    items = items.filter(i => {
      const d = i.release_date || i.first_air_date || '';
      return d && d <= '2004-12-31';
    });
  }

  if (sortMode === 'newest') {
    items = items
      .filter(i => {
        const d = i.release_date || i.first_air_date || '';
        return d && d <= today;
      })
      .sort((a, b) => (b.release_date || b.first_air_date || '').localeCompare(a.release_date || a.first_air_date || ''));
  } else if (sortMode === 'oldest') {
    items = items
      .filter(i => Boolean(i.release_date || i.first_air_date))
      .sort((a, b) => (a.release_date || a.first_air_date || '').localeCompare(b.release_date || b.first_air_date || ''));
  } else if (sortMode === 'top_rated') {
    items = items
      .filter(i => (i.vote_count || 0) >= 25)
      .sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0));
  } else {
    items.sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0));
  }

  return items.slice(skip, skip + 20).map(m => formatMetaPreview(m, isMovie ? 'movie' : 'series'));
}

// Catalog Search: Normal Title/Actor search by default; Smart Genre/Theme Discovery when user appends movies/films/shows/tv series
async function handleSearch(type, query, skip = 0) {
  const isMovie = type === 'movie';
  const tmdbPage = Math.floor(skip / 20) + 1;
  const rawQuery = (query || '').trim();

  // MODE A: Normal Search when no "movies / films / shows / series / tv series" suffix is appended
  if (!hasGenreTriggerSuffix(rawQuery)) {
    const personRes = await fetchTmdb('/search/person', { query: rawQuery, include_adult: false }).catch(() => null);
    const person = personRes?.results?.length > 0 ? personRes.results[0] : null;
    if (person && person.popularity > 2.0) {
      return fetchPersonFilmography(person.id, isMovie, skip);
    }
    const res = await fetchTmdb(`/search/${isMovie ? 'movie' : 'tv'}`, { query: rawQuery, page: tmdbPage, include_adult: false }).catch(() => ({ results: [] }));
    return (res.results || []).map(m => formatMetaPreview(m, type));
  }

  // MODE B: Genre / Thematic Discovery triggered by ending with movies, films, shows, series, tv series, or anime
  const { raw, cleaned } = normalizeSearchQuery(rawQuery);
  const modifiers = extractSearchModifiers(raw);
  const { hasCustomModifiers } = modifiers;
  const singularCleaned = singularizeWord(cleaned);

  // 1. Exact Real Title Guard FIRST (protects real titles ending in Movie/Film/Show/Series like "Scary Movie", "The Lego Movie", "The Truman Show", "That '70s Show")
  const rawTitleRes = await fetchTmdb(`/search/${isMovie ? 'movie' : 'tv'}`, { query: raw, page: tmdbPage, include_adult: false }).catch(() => ({ results: [] }));
  const rawResults = rawTitleRes.results || [];
  const topRaw = rawResults[0];
  const normTitle = s => (s || '').toLowerCase().replace(/^(?:the|a|an)\s+/i, '').replace(/[^a-z0-9]/g, '');
  const rawNorm = normTitle(raw);
  const topNorm = normTitle(topRaw?.title || topRaw?.name || '');
  if (topRaw && rawNorm && topNorm === rawNorm && (topRaw.vote_count || 0) >= 250) {
    return rawResults.map(m => formatMetaPreview(m, type));
  }

  // 1.5. Dedicated Anime Genre, Subgenre & Theme Discovery (e.g. "isekai anime", "new isekai anime", "90s anime", "best horror anime movies")
  if (/\banimes?\b/i.test(raw)) {
    const subAnime = cleaned.replace(/\banimes?\b/g, '').replace(/\s+/g, ' ').trim();
    const animeResults = await resolveAnimeDiscover(subAnime, isMovie, tmdbPage, modifiers);
    if (animeResults.length > 0) {
      return animeResults.slice(0, 20).map(m => formatMetaPreview(m, type));
    }
  }

  // 1.8. Pure Sort / Decade / Year Search with no specific genre (e.g. "80s movies", "new movies", "top rated tv series", "2025 films")
  if (!cleaned && hasCustomModifiers) {
    const pureParams = applySortAndEraParams({ include_adult: false, page: tmdbPage }, isMovie, modifiers, false);
    const pureRes = await fetchSortedDiscover(isMovie, pureParams);
    return (pureRes.results || []).map(m => formatMetaPreview(m, type));
  }

  const effectiveCleaned = cleaned || raw.toLowerCase();

  // 2. Curated Genre & Subgenre Recognition (e.g. "horror films", "new horror movies", "80s comedy series", "best dungeon movies")
  const genreEntry = SEARCH_GENRE_MAP[effectiveCleaned] || SEARCH_GENRE_MAP[singularCleaned];
  if (genreEntry) {
    const genreId = isMovie ? genreEntry.movie : genreEntry.tv;
    const kw = isMovie ? (genreEntry.movieKw || genreEntry.keyword) : (genreEntry.tvKw || genreEntry.keyword);
    const lang = isMovie ? (genreEntry.movieLang || genreEntry.lang) : (genreEntry.tvLang || genreEntry.lang);
    const withoutGenres = isMovie ? genreEntry.movieWithoutGenres : genreEntry.tvWithoutGenres;
    const withoutKw = isMovie ? genreEntry.movieWithoutKw : genreEntry.tvWithoutKw;
    const voteCountGte = isMovie ? genreEntry.movieVoteCountGte : genreEntry.tvVoteCountGte;
    const blendTitle = isMovie ? genreEntry.movieBlendTitle : genreEntry.tvBlendTitle;

    let params = {
      include_adult: false,
      page: tmdbPage
    };
    if (genreId) params.with_genres = genreId;
    if (kw) params.with_keywords = kw;
    if (lang) params.with_original_language = lang;
    if (withoutGenres) params.without_genres = withoutGenres;
    if (withoutKw) params.without_keywords = withoutKw;
    if (voteCountGte) params['vote_count.gte'] = voteCountGte;
    params = applySortAndEraParams(params, isMovie, modifiers, Boolean(kw));

    // When custom sort or decade filter is requested, preserve strict TMDb sort order without blending unsorted titles
    if (hasCustomModifiers) {
      const sortedRes = await fetchSortedDiscover(isMovie, params);
      if (sortedRes.results?.length > 0) {
        return sortedRes.results.slice(0, 20).map(m => formatMetaPreview(m, type));
      }
    }

    const [genreDiscover, blendRes] = await Promise.all([
      fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, params).catch(() => ({ results: [] })),
      blendTitle
        ? fetchTmdb(`/search/${isMovie ? 'movie' : 'tv'}`, { query: blendTitle, page: tmdbPage, include_adult: false }).catch(() => ({ results: [] }))
        : Promise.resolve({ results: [] })
    ]);

    const merged = new Map();
    for (const item of (genreDiscover.results || [])) {
      merged.set(item.id, {
        ...item,
        _score: (item.popularity || 0) + Math.min(item.vote_count || 0, 2000) / 10
      });
    }
    for (const item of (blendRes.results || [])) {
      if ((item.vote_count || 0) >= 50 || (item.popularity || 0) >= 15) {
        const existing = merged.get(item.id);
        const boost = 80 + (item.popularity || 0) + Math.min(item.vote_count || 0, 2000) / 10;
        if (existing) existing._score += 80;
        else merged.set(item.id, { ...item, _score: boost });
      }
    }

    if (merged.size > 0) {
      return Array.from(merged.values())
        .sort((a, b) => b._score - a._score)
        .slice(0, 20)
        .map(m => formatMetaPreview(m, type));
    }
  }

  // 3. Compound Multi-Genre / Multi-Theme Queries (e.g. "horror and comedy films", "80s action comedy movies", "best sci-fi horror series")
  const hasExplicitAnd = effectiveCleaned.includes(' and ');
  const spaceTokens = !hasExplicitAnd ? effectiveCleaned.split(/\s+/).filter(Boolean) : [];
  const isTwoKnownGenres = spaceTokens.length === 2 && spaceTokens.every(t => SEARCH_GENRE_MAP[t] || SEARCH_GENRE_MAP[singularizeWord(t)]);
  if (hasExplicitAnd || isTwoKnownGenres) {
    const parts = hasExplicitAnd ? effectiveCleaned.split(/\s+and\s+/).map(p => p.trim()).filter(Boolean) : spaceTokens;
    if (parts.length === 2) {
      const genreIds = [];
      const kwIds = [];
      for (const p of parts) {
        const pSing = singularizeWord(p);
        const entry = SEARCH_GENRE_MAP[p] || SEARCH_GENRE_MAP[pSing];
        if (entry) {
          const gId = isMovie ? entry.movie : entry.tv;
          const eKw = isMovie ? (entry.movieKw || entry.keyword) : (entry.tvKw || entry.keyword);
          if (gId) genreIds.push(String(gId));
          else if (eKw) kwIds.push(String(eKw).split('|')[0]);
        } else {
          const kwLookup = await fetchTmdb('/search/keyword', { query: pSing }).catch(() => ({ results: [] }));
          if (kwLookup.results?.length > 0) {
            const exact = kwLookup.results.find(k => k.name.toLowerCase() === pSing || k.name.toLowerCase() === p);
            kwIds.push(String((exact || kwLookup.results[0]).id));
          }
        }
      }
      if (genreIds.length + kwIds.length >= 2) {
        let compoundParams = { include_adult: false, page: tmdbPage };
        if (genreIds.length > 0) compoundParams.with_genres = [...new Set(genreIds)].join(',');
        if (kwIds.length > 0) compoundParams.with_keywords = [...new Set(kwIds)].join('|');
        compoundParams = applySortAndEraParams(compoundParams, isMovie, modifiers, kwIds.length > 0);
        const compoundRes = await fetchSortedDiscover(isMovie, compoundParams);
        if (compoundRes.results?.length > 0) {
          return compoundRes.results.map(m => formatMetaPreview(m, type));
        }
      }
    }
  }

  // 4. Actor / Director + Suffix (e.g. "Tom Cruise movies", "80s Tom Cruise movies", "newest Christopher Nolan films")
  if (effectiveCleaned) {
    const personRes = await fetchTmdb('/search/person', { query: effectiveCleaned, include_adult: false }).catch(() => null);
    if (personRes?.results?.length > 0 && personRes.results[0].popularity > 2.0) {
      return fetchPersonFilmography(personRes.results[0].id, isMovie, skip, modifiers);
    }
  }

  // 5. Thematic Keyword Discover (e.g. "zommbie films", "new zombie movies", "80s alien movies", "best vampire series")
  let kwRes = await fetchTmdb('/search/keyword', { query: effectiveCleaned }).catch(() => ({ results: [] }));
  let keywordId = null;
  if (kwRes.results && kwRes.results.length > 0) {
    const exactKw = kwRes.results.find(k => k.name.toLowerCase() === effectiveCleaned || k.name.toLowerCase() === singularCleaned);
    keywordId = exactKw ? exactKw.id : null;
  }
  if (!keywordId && singularCleaned !== effectiveCleaned) {
    const singKwRes = await fetchTmdb('/search/keyword', { query: singularCleaned }).catch(() => ({ results: [] }));
    if (singKwRes.results && singKwRes.results.length > 0) {
      const exactSing = singKwRes.results.find(k => k.name.toLowerCase() === singularCleaned);
      keywordId = exactSing ? exactSing.id : singKwRes.results[0].id;
    }
  }
  if (!keywordId && kwRes.results && kwRes.results.length > 0) {
    keywordId = kwRes.results[0].id;
  }

  if (hasCustomModifiers && keywordId) {
    const kwParams = applySortAndEraParams({ with_keywords: keywordId, include_adult: false, page: tmdbPage }, isMovie, modifiers, true);
    const sortedKwRes = await fetchSortedDiscover(isMovie, kwParams);
    if (sortedKwRes.results?.length > 0) {
      return sortedKwRes.results.slice(0, 20).map(m => formatMetaPreview(m, type));
    }
  }

  const [kwDiscover, cleanTitleRes] = await Promise.all([
    keywordId ? fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, { with_keywords: keywordId, sort_by: 'popularity.desc', include_adult: false, page: tmdbPage }).catch(() => ({ results: [] })) : { results: [] },
    fetchTmdb(`/search/${isMovie ? 'movie' : 'tv'}`, { query: effectiveCleaned, page: tmdbPage, include_adult: false }).catch(() => ({ results: [] }))
  ]);

  const candidateMap = new Map();
  // Score keyword discover items
  for (const item of (kwDiscover.results || [])) {
    candidateMap.set(item.id, {
      ...item,
      score: (item.popularity || 0) + Math.min(item.vote_count || 0, 1000) / 10
    });
  }

  // Score title items
  for (const item of (cleanTitleRes.results || [])) {
    const name = (item.title || item.name || '').toLowerCase();
    const isExact = name === cleaned || name === singularCleaned;
    const startsWith = name.startsWith(cleaned) || name.startsWith(singularCleaned);
    const contains = name.includes(cleaned) || name.includes(singularCleaned);
    const boost = (isExact ? 100 : startsWith ? 60 : contains ? 40 : 15) + Math.min(item.vote_count || 0, 1000) / 10 + (item.popularity || 0);

    const existing = candidateMap.get(item.id);
    if (existing) {
      existing.score += boost;
    } else {
      candidateMap.set(item.id, { ...item, score: boost });
    }
  }

  // If raw results existed, add them with base scoring
  for (const item of rawResults) {
    if (!candidateMap.has(item.id)) {
      candidateMap.set(item.id, { ...item, score: (item.popularity || 0) + Math.min(item.vote_count || 0, 500) / 10 });
    }
  }

  if (candidateMap.size > 0) {
    const sorted = Array.from(candidateMap.values()).sort((a, b) => b.score - a.score);
    return sorted.slice(0, 20).map(m => formatMetaPreview(m, type));
  }

  // Fallback to standard movie/tv search on raw query
  return rawResults.map(m => formatMetaPreview(m, type));
}

// Handle Genre and Catalog Browsing
async function handleGenreCatalog(type, genre, skip = 0, userConfig = DEFAULT_USER_CONFIG) {
  const isMovie = type === 'movie';
  const tmdbPage = Math.floor(skip / 20) + 1;

  if (genre === 'Trending on NightKnight') {
    const bucket = isMovie ? (STATS.popularMovies || {}) : (STATS.popularSeries || {});
    const ranked = Object.values(bucket)
      .sort((a, b) => (b.count || 0) - (a.count || 0))
      .slice(skip, skip + 20);
    const items = [];
    const seenIds = new Set();

    for (const entry of ranked) {
      let itemMeta = null;
      if (entry.poster && entry.title) {
        itemMeta = {
          id: entry.id,
          type,
          name: entry.title,
          poster: entry.poster,
          description: `🔥 Trending on NightKnight Cinema (${entry.count || 1} streams)`
        };
      } else if (String(entry.id || '').startsWith('tt')) {
        try {
          const findRes = await fetchTmdb(`/find/${entry.id}`, { external_source: 'imdb_id' });
          const match = isMovie ? findRes?.movie_results?.[0] : findRes?.tv_results?.[0];
          if (match) {
            itemMeta = formatMetaPreview(match, type);
            itemMeta.id = entry.id;
            itemMeta.description = `🔥 Trending on NightKnight Cinema (${entry.count || 1} streams)\n\n${itemMeta.description || ''}`;
          }
        } catch (e) {}
      }
      if (itemMeta) {
        seenIds.add(itemMeta.id);
        items.push(itemMeta);
      }
    }

    if (items.length < 20) {
      const tmdbFallback = await fetchTmdb(`/trending/${isMovie ? 'movie' : 'tv'}/day`, { page: tmdbPage });
      for (const tItem of (tmdbFallback.results || [])) {
        if (items.length >= 20) break;
        const preview = formatMetaPreview(tItem, type);
        if (!seenIds.has(preview.id)) {
          seenIds.add(preview.id);
          items.push(preview);
        }
      }
    }
    return items;
  }

  if (genre === 'Upcoming Releases' && isMovie) {
    const res = await fetchTmdb('/movie/upcoming', { page: tmdbPage });
    return (res.results || []).map(item => formatMetaPreview(item, 'movie'));
  }

  if (genre === 'Now In Theaters' && isMovie) {
    const res = await fetchTmdb('/movie/now_playing', { page: tmdbPage });
    return (res.results || []).map(item => formatMetaPreview(item, 'movie'));
  }

  if (genre === 'Airing Next 7 Days' && !isMovie) {
    const res = await fetchTmdb('/tv/on_the_air', { page: tmdbPage });
    return (res.results || []).map(item => formatMetaPreview(item, 'series'));
  }

  if (genre === 'Airing Today' && !isMovie) {
    const res = await fetchTmdb('/tv/airing_today', { page: tmdbPage });
    return (res.results || []).map(item => formatMetaPreview(item, 'series'));
  }

  if (genre === 'Trending Today') {
    const res = await fetchTmdb(`/trending/${isMovie ? 'movie' : 'tv'}/day`, { page: tmdbPage });
    return (res.results || []).map(item => formatMetaPreview(item, type));
  }

  if (genre === 'Trending This Week') {
    const res = await fetchTmdb(`/trending/${isMovie ? 'movie' : 'tv'}/week`, { page: tmdbPage });
    return (res.results || []).map(item => formatMetaPreview(item, type));
  }

  if (genre === 'Top Rated') {
    const res = await fetchTmdb(`/${isMovie ? 'movie' : 'tv'}/top_rated`, { page: tmdbPage });
    return (res.results || []).map(item => formatMetaPreview(item, type));
  }

  if (genre === 'Anime') {
    const res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, {
      with_genres: 16,
      with_original_language: 'ja',
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    return (res.results || []).map(item => formatMetaPreview(item, type));
  }

  if (genre === 'Bollywood Cinema' && isMovie) {
    const res = await fetchTmdb('/discover/movie', {
      with_original_language: 'hi',
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    return (res.results || []).map(item => formatMetaPreview(item, 'movie'));
  }

  if (genre === 'Indian & Hindi TV' && !isMovie) {
    const res = await fetchTmdb('/discover/tv', {
      with_original_language: 'hi',
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    return (res.results || []).map(item => formatMetaPreview(item, 'series'));
  }

  if (genre === 'Korean Cinema' && isMovie) {
    const res = await fetchTmdb('/discover/movie', {
      with_original_language: 'ko',
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    return (res.results || []).map(item => formatMetaPreview(item, 'movie'));
  }

  if (genre === 'K-Drama' && !isMovie) {
    const res = await fetchTmdb('/discover/tv', {
      with_original_language: 'ko',
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    return (res.results || []).map(item => formatMetaPreview(item, 'series'));
  }

  if (genre === 'Superhero') {
    const res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, {
      with_keywords: '9715|9717|180547',
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    return (res.results || []).map(item => formatMetaPreview(item, type));
  }

  if (genre === 'Martial Arts') {
    const res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, {
      with_keywords: '779|780',
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    return (res.results || []).map(item => formatMetaPreview(item, type));
  }

  if (genre === 'Cyberpunk') {
    const res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, {
      with_keywords: '12190',
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    return (res.results || []).map(item => formatMetaPreview(item, type));
  }

  if (genre === 'Film-Noir') {
    const res = await fetchTmdb('/discover/movie', {
      with_keywords: '9807',
      sort_by: 'vote_count.desc',
      page: tmdbPage
    });
    return (res.results || []).map(item => formatMetaPreview(item, 'movie'));
  }

  if (genre === 'Stand-Up Comedy') {
    const res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, {
      with_keywords: '9716',
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    return (res.results || []).map(item => formatMetaPreview(item, type));
  }

  // 1. Streaming Service Hubs
  const providerMap = {
    'Netflix': '8',
    'Apple TV+': '350',
    'Max (HBO)': '1899|384',
    'Disney+': '337',
    'Amazon Prime': '9|119',
    'Paramount+': '531',
    'Crunchyroll': '283'
  };
  if (providerMap[genre]) {
    const watchRegion = REGIONS[userConfig?.region] ? userConfig.region : 'GB';
    let res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, {
      with_watch_providers: providerMap[genre],
      watch_region: watchRegion,
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    if ((!res.results || res.results.length === 0) && watchRegion !== 'US') {
      res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, {
        with_watch_providers: providerMap[genre],
        watch_region: 'US',
        sort_by: 'popularity.desc',
        page: tmdbPage
      });
    }
    return (res.results || []).map(item => formatMetaPreview(item, type));
  }

  // 2. Curated Franchises & Universes in Chronological Viewing Order
  const today = new Date().toISOString().slice(0, 10);

  if (genre === 'Marvel (MCU)') {
    if (isMovie) {
      const res = await fetchTmdb('/discover/movie', {
        with_keywords: '180547',
        'primary_release_date.lte': today,
        sort_by: 'primary_release_date.asc',
        page: tmdbPage
      });
      return (res.results || []).map(item => formatMetaPreview(item, 'movie'));
    } else {
      const res = await fetchTmdb('/discover/tv', {
        with_keywords: '180547',
        'first_air_date.lte': today,
        sort_by: 'first_air_date.asc',
        page: tmdbPage
      });
      return (res.results || []).map(item => formatMetaPreview(item, 'series'));
    }
  }

  if (genre === 'Star Wars Saga') {
    if (isMovie) {
      const col = await fetchTmdb('/collection/10').catch(() => null);
      const rogue = await fetchTmdb('/movie/330459').catch(() => null);
      const solo = await fetchTmdb('/movie/348350').catch(() => null);
      const allParts = [...(col?.parts || [])];
      if (rogue && rogue.id) allParts.push(rogue);
      if (solo && solo.id) allParts.push(solo);
      allParts.sort((a, b) => (a.release_date || '').localeCompare(b.release_date || ''));
      const slice = allParts.slice(skip, skip + 20);
      return slice.map(item => formatMetaPreview(item, 'movie'));
    } else {
      const swShowIds = [4194, 60554, 82856, 79093, 105971, 114478, 115036, 92830, 83867, 203085, 114461, 251091, 114479, 202879];
      const shows = await Promise.all(swShowIds.map(id => fetchTmdb(`/tv/${id}`).catch(() => null)));
      const validShows = shows.filter(Boolean);
      validShows.sort((a, b) => (a.first_air_date || '').localeCompare(b.first_air_date || ''));
      const slice = validShows.slice(skip, skip + 20);
      return slice.map(item => formatMetaPreview(item, 'series'));
    }
  }

  if (genre === 'Harry Potter' && isMovie) {
    const col = await fetchTmdb('/collection/1241').catch(() => null);
    const fbCol = await fetchTmdb('/collection/435259').catch(() => null);
    const parts = [...(col?.parts || []), ...(fbCol?.parts || [])];
    parts.sort((a, b) => (a.release_date || '').localeCompare(b.release_date || ''));
    const slice = parts.slice(skip, skip + 20);
    return slice.map(item => formatMetaPreview(item, 'movie'));
  }

  if (genre === 'Lord of the Rings' && isMovie) {
    const lotr = await fetchTmdb('/collection/119').catch(() => null);
    const hobbit = await fetchTmdb('/collection/121938').catch(() => null);
    const parts = [...(lotr?.parts || []), ...(hobbit?.parts || [])];
    parts.sort((a, b) => (a.release_date || '').localeCompare(b.release_date || ''));
    const slice = parts.slice(skip, skip + 20);
    return slice.map(item => formatMetaPreview(item, 'movie'));
  }

  if (genre === 'James Bond (007)' && isMovie) {
    const col = await fetchTmdb('/collection/645').catch(() => null);
    const parts = (col?.parts || []).sort((a, b) => (a.release_date || '').localeCompare(b.release_date || ''));
    const slice = parts.slice(skip, skip + 20);
    return slice.map(item => formatMetaPreview(item, 'movie'));
  }

  if (genre === 'Studio Ghibli' && isMovie) {
    const res = await fetchTmdb('/discover/movie', {
      with_companies: '10342',
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    return (res.results || []).map(item => formatMetaPreview(item, 'movie'));
  }

  if (genre === 'Christopher Nolan Universe' && isMovie) {
    const res = await fetchTmdb('/discover/movie', {
      with_crew: '525',
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    return (res.results || []).map(item => formatMetaPreview(item, 'movie'));
  }

  if (genre === 'Quentin Tarantino Universe' && isMovie) {
    const res = await fetchTmdb('/discover/movie', {
      with_crew: '138',
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    return (res.results || []).map(item => formatMetaPreview(item, 'movie'));
  }

  // 3. Decade Time-Machine Filters
  const decadeMap = {
    '2020s Cinema': { gte: '2020-01-01', lte: '2029-12-31' },
    '2010s Hits': { gte: '2010-01-01', lte: '2019-12-31' },
    '2000s Nostalgia': { gte: '2000-01-01', lte: '2009-12-31' },
    '90s Golden Age': { gte: '1990-01-01', lte: '1999-12-31' },
    '80s Retro Classics': { gte: '1980-01-01', lte: '1989-12-31' },
    '70s Vintage Cinema': { gte: '1970-01-01', lte: '1979-12-31' },
    '2020s TV': { gte: '2020-01-01', lte: '2029-12-31' },
    '2010s TV Hits': { gte: '2010-01-01', lte: '2019-12-31' },
    '2000s TV Classics': { gte: '2000-01-01', lte: '2009-12-31' },
    '90s Nostalgia TV': { gte: '1990-01-01', lte: '1999-12-31' }
  };
  if (decadeMap[genre]) {
    const { gte, lte } = decadeMap[genre];
    const params = {
      sort_by: 'vote_count.desc',
      page: tmdbPage
    };
    if (isMovie) {
      params['primary_release_date.gte'] = gte;
      params['primary_release_date.lte'] = lte;
    } else {
      params['first_air_date.gte'] = gte;
      params['first_air_date.lte'] = lte;
    }
    const res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, params);
    return (res.results || []).map(item => formatMetaPreview(item, type));
  }

  const genreMap = isMovie ? MOVIE_GENRES : TV_GENRES;
  const genreId = genreMap[genre];

  const params = {
    sort_by: 'popularity.desc',
    page: tmdbPage
  };
  if (genreId) {
    params.with_genres = genreId;
  }

  const res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, params);
  return (res.results || []).map(item => formatMetaPreview(item, type));
}

// Map Discover dropdown genre labels to SEARCH_GENRE_MAP keys
const SORTABLE_LABEL_TO_KEY = {
  'Action': 'action',
  'Adventure': 'adventure',
  'Action & Adventure': 'action adventure',
  'Animation': 'animation',
  'Anime': 'anime',
  'Isekai Anime': 'isekai',
  'Shonen Anime': 'shonen',
  'Mecha Anime': 'mecha',
  'Slice of Life Anime': 'slice of life',
  'Comedy': 'comedy',
  'Crime': 'crime',
  'Cyberpunk': 'cyberpunk',
  'Dark Fantasy': 'dark fantasy',
  'Documentary': 'documentary',
  'Drama': 'drama',
  'Dungeon & RPG': 'dungeon',
  'Family': 'family',
  'Fantasy': 'fantasy',
  'Film-Noir': 'noir',
  'Game Shows': 'game show',
  'History': 'history',
  'Horror': 'horror',
  'Korean Cinema': 'korean',
  'K-Drama': 'k-drama',
  'Kids': 'kids',
  'Martial Arts': 'martial arts',
  'Monsters': 'monster',
  'Murder Mystery': 'murder mystery',
  'Music': 'music',
  'Mystery': 'mystery',
  'Reality-TV': 'reality show',
  'Romance': 'romance',
  'Rom-Com': 'rom-com',
  'Science Fiction': 'sci-fi',
  'Soap Operas': 'soap opera',
  'Sports': 'sport',
  'Stand-Up Comedy': 'stand-up',
  'Superhero': 'superhero',
  'Thriller': 'thriller',
  'True Crime': 'true crime',
  'War': 'war',
  'War & Politics': 'war',
  'Western': 'western'
};

// Handle Top Rated by Genre, Newest by Genre, Decades Overview, and Decade-by-Genre Discover Catalogs
async function handleSortedOrDecadeCatalog(catalogId, type, selectedOption, skip = 0) {
  const isMovie = type === 'movie';
  const tmdbPage = Math.floor(skip / 20) + 1;

  // 1. Decades Overview Catalogs ("2020s — Most Popular", "1990s — Top Rated", "1980s — All-Time Hits", etc.)
  if (catalogId === 'decades_movies' || catalogId === 'decades_series') {
    const opt = selectedOption || '2020s — Most Popular';
    let dateRange = { gte: '2020-01-01', lte: '2029-12-31' };
    if (opt.startsWith('2010s')) dateRange = { gte: '2010-01-01', lte: '2019-12-31' };
    else if (opt.startsWith('2000s')) dateRange = { gte: '2000-01-01', lte: '2009-12-31' };
    else if (opt.startsWith('1990s')) dateRange = { gte: '1990-01-01', lte: '1999-12-31' };
    else if (opt.startsWith('1980s')) dateRange = { gte: '1980-01-01', lte: '1989-12-31' };
    else if (opt.startsWith('1970s')) dateRange = { gte: '1970-01-01', lte: '1979-12-31' };
    else if (opt.startsWith('1960s & Earlier')) dateRange = { gte: '1940-01-01', lte: '1969-12-31' };
    else if (opt.startsWith('1960s')) dateRange = { gte: '1960-01-01', lte: '1969-12-31' };
    else if (opt.startsWith('1950s')) dateRange = { gte: '1910-01-01', lte: '1959-12-31' };

    let sortMode = 'classic';
    if (opt.includes('Top Rated')) sortMode = 'top_rated';
    else if (opt.includes('Newest')) sortMode = 'newest';
    else if (opt.includes('Most Popular')) sortMode = 'popular';

    const params = applySortAndEraParams({ include_adult: false, page: tmdbPage }, isMovie, { sortMode, dateRange }, false);
    const res = await fetchSortedDiscover(isMovie, params);
    return (res.results || []).map(item => formatMetaPreview(item, type));
  }

  // 2. Determine Sort Mode & Decade Range for Top Rated / Newest / Decade-by-Genre Catalogs
  let sortMode = 'popular';
  let dateRange = DECADE_CATALOG_RANGES[catalogId] || null;

  if (catalogId.startsWith('top_rated_')) {
    sortMode = 'top_rated';
  } else if (catalogId.startsWith('newest_')) {
    sortMode = 'newest';
  } else if (dateRange) {
    if (selectedOption === 'All Genres (Top Rated)') {
      sortMode = 'top_rated';
    } else if (catalogId.includes('2020s')) {
      sortMode = selectedOption === 'All Genres (Most Iconic)' ? 'classic' : 'popular';
    } else {
      sortMode = 'classic';
    }
  }

  const mapKey = SORTABLE_LABEL_TO_KEY[selectedOption];
  const entry = mapKey ? SEARCH_GENRE_MAP[mapKey] : null;
  let params = { include_adult: false, page: tmdbPage };
  let isNiche = false;

  if (entry) {
    const genreId = isMovie ? entry.movie : entry.tv;
    const kw = isMovie ? (entry.movieKw || entry.keyword) : (entry.tvKw || entry.keyword);
    const lang = isMovie ? (entry.movieLang || entry.lang) : (entry.tvLang || entry.lang);
    const withoutGenres = isMovie ? entry.movieWithoutGenres : entry.tvWithoutGenres;
    const withoutKw = isMovie ? entry.movieWithoutKw : entry.tvWithoutKw;
    if (genreId) params.with_genres = genreId;
    if (kw) {
      params.with_keywords = kw;
      isNiche = true;
    }
    if (lang) {
      params.with_original_language = lang;
      if (lang !== 'en') isNiche = true;
    }
    if (withoutGenres) params.without_genres = withoutGenres;
    if (withoutKw) params.without_keywords = withoutKw;
  }

  params = applySortAndEraParams(params, isMovie, { sortMode, dateRange }, isNiche);
  const res = await fetchSortedDiscover(isMovie, params);
  return (res.results || []).map(item => formatMetaPreview(item, type));
}

// Handle Dedicated Anime Series & Anime Movies Genre / Subgenre Filtering
async function handleAnimeCatalog(type, genre = 'Popular Anime', skip = 0, userConfig = DEFAULT_USER_CONFIG) {
  const isMovie = type === 'movie';
  const tmdbPage = Math.floor(skip / 20) + 1;
  const today = new Date().toISOString().slice(0, 10);
  const baseParams = {
    with_genres: '16',
    with_original_language: 'ja',
    sort_by: 'popularity.desc',
    include_adult: false,
    page: tmdbPage
  };

  if (genre === 'Airing Now' && !isMovie) {
    const monthAgo = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
    const nextSixMonths = new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10);
    const res = await fetchTmdb('/discover/tv', {
      ...baseParams,
      'air_date.gte': monthAgo,
      'air_date.lte': nextSixMonths,
      'first_air_date.lte': today
    });
    return (res.results || []).map(item => formatMetaPreview(item, 'series'));
  }

  if (genre === 'New & Upcoming Anime' && isMovie) {
    const sixMonthsAgo = new Date(Date.now() - 180 * 86400000).toISOString().slice(0, 10);
    const res = await fetchTmdb('/discover/movie', {
      ...baseParams,
      'primary_release_date.gte': sixMonthsAgo
    });
    return (res.results || []).map(item => formatMetaPreview(item, 'movie'));
  }

  if (genre === 'Top Rated Anime') {
    const res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, {
      ...baseParams,
      'vote_count.gte': 150,
      sort_by: 'vote_average.desc'
    });
    return (res.results || []).map(item => formatMetaPreview(item, type));
  }

  if (genre === 'Studio Ghibli' && isMovie) {
    const res = await fetchTmdb('/discover/movie', {
      with_companies: '10342',
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    return (res.results || []).map(item => formatMetaPreview(item, 'movie'));
  }

  if (genre === 'Crunchyroll') {
    const watchRegion = REGIONS[userConfig?.region] ? userConfig.region : 'GB';
    let res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, {
      with_genres: '16',
      with_watch_providers: '283',
      watch_region: watchRegion,
      sort_by: 'popularity.desc',
      page: tmdbPage
    });
    if ((!res.results || res.results.length === 0) && watchRegion !== 'US') {
      res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, {
        with_genres: '16',
        with_watch_providers: '283',
        watch_region: 'US',
        sort_by: 'popularity.desc',
        page: tmdbPage
      });
    }
    return (res.results || []).map(item => formatMetaPreview(item, type));
  }

  if (genre === 'Donghua (Chinese Anime)') {
    const res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, {
      ...baseParams,
      with_original_language: 'zh'
    });
    return (res.results || []).map(item => formatMetaPreview(item, type));
  }

  const animeSubgenreFilters = {
    'Shonen': { kw: '207826' },
    'Seinen': { kw: '195668' },
    'Shojo': { kw: '206437' },
    'Josei': { kw: '229074' },
    'Isekai & Reincarnation': { kw: '237451|291482|5484' },
    'Action & Adventure': { genres: isMovie ? '16,28' : '16,10759' },
    'Dark Fantasy': { kw: '177895|15001' },
    'Fantasy & Magic': { genres: isMovie ? '16,14' : '16,10765' },
    'Romance & Rom-Com': isMovie ? { genres: '16,10749' } : { kw: '9840|9799' },
    'Comedy': { genres: '16,35' },
    'Slice of Life': { kw: '9914|291483' },
    'Mecha & Giant Robots': { kw: '10046|10891|207473|291181' },
    'Sci-Fi & Cyberpunk': isMovie ? { genres: '16,878' } : { kw: '12190|4565|9882|10046' },
    'Supernatural & Demons': { kw: '6152|15001|196509|308000' },
    'Horror & Thriller': isMovie ? { genres: '16,27' } : { kw: '315058|12339|162846|12377|3133|12565' },
    'Mystery & Psychological': { genres: '16,9648' },
    'Sports': { kw: '6075|333328' },
    'Music & Idol': { kw: '290799|287664|251523|283297|4344' },
    'School Life': { kw: '190116|6270|317537' },
    'Martial Arts & Samurai': { kw: '779|780|1462|10278' },
    'Dungeon & RPG': { kw: '34137|278238|364081|385589|18360|211227' },
    'Magical Girl': { kw: '292887|382274|358020' },
    'Boys Love (BL)': { kw: '289844|384569|365317|353318' },
    'Girls Love (GL / Yuri)': { kw: '280003|383699|214564|207469' }
  };

  const filterCfg = animeSubgenreFilters[genre];
  const params = { ...baseParams };
  if (filterCfg) {
    if (filterCfg.genres) params.with_genres = filterCfg.genres;
    if (filterCfg.kw) params.with_keywords = filterCfg.kw;
  }

  const res = await fetchTmdb(`/discover/${isMovie ? 'movie' : 'tv'}`, params);
  return (res.results || []).map(item => formatMetaPreview(item, type));
}

// Fetch episodes for a single TV season from TMDb
async function fetchTmdbSeasonVideos(tmdbId, seasonNumber, imdbId) {
  try {
    const sData = await fetchTmdb(`/tv/${tmdbId}/season/${seasonNumber}`);
    if (!sData?.episodes) return [];
    return sData.episodes.map(ep => {
      const airDate = ep.air_date ? new Date(ep.air_date).toISOString() : null;
      const title = ep.name || `Episode ${ep.episode_number}`;
      return {
        id: imdbId ? `${imdbId}:${ep.season_number}:${ep.episode_number}` : `tmdb:${tmdbId}:${ep.season_number}:${ep.episode_number}`,
        title: title,
        season: ep.season_number,
        episode: ep.episode_number,
        released: airDate,
        overview: ep.overview || '',
        thumbnail: ep.still_path ? `https://image.tmdb.org/t/p/w500${ep.still_path}` : null
      };
    });
  } catch (e) {
    return [];
  }
}

// Fetch episodes across recent and upcoming seasons from TMDb
async function fetchTmdbVideos(tmdbId, seasons = [], imdbId) {
  const regularSeasons = (seasons || []).filter(s => s.season_number > 0);
  const targetSeasons = regularSeasons.slice(-4);
  const videos = [];
  for (const s of targetSeasons) {
    const eps = await fetchTmdbSeasonVideos(tmdbId, s.season_number, imdbId);
    videos.push(...eps);
  }
  return videos;
}

// Handle Metadata for clicked item
async function handleMeta(type, id, userConfig = DEFAULT_USER_CONFIG) {
  if (id.startsWith('tv:')) {
    const cleanId = id.split(':').slice(0, 2).join(':');
    let foundChannel = EXT_CHANNEL_BY_ID.get(cleanId) || EXT_CHANNEL_BY_ID.get(id) || null;
    let foundRegion = foundChannel?.country || 'GB';

    if (!foundChannel) {
      for (const [rCode, channels] of Object.entries(REGIONAL_CHANNELS)) {
        const match = channels.find(c => c.id === cleanId || c.id === id);
        if (match) {
          foundChannel = match;
          foundRegion = rCode;
          break;
        }
      }
    }

    if (!foundChannel && cleanId.startsWith('tv:ext_')) {
      const extMatch = cleanId.match(/^tv:ext_([a-z]{2})_/);
      const hintRegion = extMatch ? extMatch[1].toUpperCase() : 'ALL';
      await fetchExternalLiveTvChannels(hintRegion);
      foundChannel = EXT_CHANNEL_BY_ID.get(cleanId) || EXT_CHANNEL_BY_ID.get(id) || null;
      if (!foundChannel && hintRegion !== 'ALL') {
        await fetchExternalLiveTvChannels('ALL');
        foundChannel = EXT_CHANNEL_BY_ID.get(cleanId) || EXT_CHANNEL_BY_ID.get(id) || null;
      }
      if (foundChannel) foundRegion = foundChannel.country || hintRegion;
    }

    if (!foundChannel) return null;

    recordPopularItem('channel', foundChannel.id, foundChannel.name, { logo: foundChannel.logo, region: foundRegion });

    let xmltvByNorm = getCache(`epg:xml:${foundRegion}`);
    if (!xmltvByNorm && EPG_URL_MAP[foundRegion]) {
      xmltvByNorm = await Promise.race([
        getXmltvProgrammesForRegion(foundRegion),
        new Promise(resolve => setTimeout(() => resolve(null), 1500))
      ]);
    }

    const { nowPlaying, upcoming, guideText } = getCurrentAndUpcomingPrograms(foundChannel, foundRegion, 36, xmltvByNorm);

    return {
      id: foundChannel.id,
      type: 'channel',
      name: `${foundChannel.name} (Live)`,
      poster: foundChannel.logo,
      posterShape: 'square',
      background: foundChannel.background || foundChannel.logo,
      logo: foundChannel.logo,
      genres: foundChannel.genres,
      description: `${foundChannel.summary || ''}${guideText}`,
      behaviorHints: {
        defaultVideoId: undefined,
        hasScheduledVideos: true
      },
      videos: (() => {
        const list = [
          {
            id: `${foundChannel.id}:live`,
            title: `🔴 LIVE NOW: ${nowPlaying.title}`,
            season: 1,
            episode: 1,
            released: new Date().toISOString(),
            thumbnail: foundChannel.logo,
            overview: `${nowPlaying.desc}\n\n▶️ Click to play ${foundChannel.name} live right now inside Stremio (Multi-Server DRM-Free).`
          }
        ];
        upcoming.forEach((prog, idx) => {
          list.push({
            id: `${foundChannel.id}:epg_${idx}`,
            title: `⏰ [${prog.timeLabel}] ${prog.title} (${prog.categoryTag})`,
            season: 1,
            episode: idx + 2,
            released: prog.startIso,
            thumbnail: foundChannel.logo,
            overview: `🔔 Click or add this channel to your Library / Calendar to be notified when ${prog.title} begins at ${prog.timeLabel}!\n\n${prog.desc}`
          });
        });
        return list;
      })()
    };
  }

  if (id.startsWith('drmfree:')) {
    const foundMovie = DRM_FREE_MOVIES.find(m => m.id === id);
    if (!foundMovie) return null;

    return {
      id: foundMovie.id,
      type: 'movie',
      name: `${foundMovie.title} (${foundMovie.year})`,
      genres: foundMovie.genres,
      poster: foundMovie.poster,
      background: foundMovie.background,
      logo: foundMovie.poster,
      description: `${foundMovie.synopsis}\n\n⚡ 100% Legal DRM-Free Stream • In-App Stremio Playback\nDirector: ${foundMovie.director}\nCast: ${foundMovie.cast.join(', ')}\nRuntime: ${foundMovie.runtime}\nIMDb Rating: ⭐ ${foundMovie.imdbRating}/10`,
      releaseInfo: String(foundMovie.year),
      director: [foundMovie.director],
      cast: foundMovie.cast,
      imdbRating: foundMovie.imdbRating,
      runtime: foundMovie.runtime,
      behaviorHints: {
        defaultVideoId: foundMovie.id
      }
    };
  }

  if (id.startsWith('twitch:')) {
    STATS.twitchRequests = (STATS.twitchRequests || 0) + 1;
    persistStats();
    const twMeta = await fetchTwitchChannelMeta(id, userConfig);
    if (twMeta) {
      recordPopularItem('channel', twMeta.id, twMeta.name, { logo: twMeta.poster });
      return twMeta;
    }
    return null;
  }

  if (id.startsWith('yt:') || (type === 'channel' && !id.startsWith('tv:') && !id.startsWith('twitch:'))) {
    if (id.startsWith('yt:channel:')) {
      const chMeta = await fetchYouTubeChannelMeta(id, userConfig);
      if (chMeta) {
        recordPopularItem('channel', chMeta.id, chMeta.name, { logo: chMeta.poster });
        return chMeta;
      }
      return null;
    }

    const videoId = id.replace(/^yt:/, '');
    const cachedMeta = getCache(`yt:meta:${videoId}`);
    if (cachedMeta) return cachedMeta;

    let videoTitle = 'YouTube Video';
    let authorName = '';

    try {
      const oembedRes = await fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`, {
        signal: AbortSignal.timeout(4000)
      });
      if (oembedRes.ok) {
        const oembed = await oembedRes.json();
        if (oembed.title) videoTitle = oembed.title;
        if (oembed.author_name) authorName = oembed.author_name;
      }
    } catch (e) {}

    const meta = {
      id: `yt:${videoId}`,
      type: 'channel',
      name: videoTitle,
      poster: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      background: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
      description: authorName ? `Channel: ${authorName}\n\n▶️ Watch ad-free directly inside Stremio player or launch in the YouTube app with your Google account (BYOA).` : '▶️ Watch ad-free directly inside Stremio player or launch in the YouTube app with your Google account (BYOA).',
      behaviorHints: {
        defaultVideoId: `yt:${videoId}`
      }
    };
    setCache(`yt:meta:${videoId}`, meta, 86400);
    return meta;
  }

  const isMovie = type === 'movie';
  const isImdb = id.startsWith('tt');
  let tmdbId = id;

  if (isImdb) {
    const findRes = await fetchTmdb(`/find/${id}`, { external_source: 'imdb_id' });
    const match = isMovie ? findRes?.movie_results?.[0] : findRes?.tv_results?.[0];
    if (match) {
      tmdbId = String(match.id);
    } else {
      return null;
    }
  } else {
    tmdbId = id.replace('tmdb:', '');
  }

  const cacheKey = `meta:${type}:${id}`;
  const cached = getCache(cacheKey);
  if (cached) {
    if (cached.name) {
      recordPopularItem(isMovie ? 'movie' : 'series', cached.imdb_id || cached.id || id, cached.name, { poster: cached.poster });
    }
    return cached;
  }

  if (isMovie) {
    const data = await fetchTmdb(`/movie/${tmdbId}`, {
      append_to_response: 'external_ids,credits,videos'
    });
    const imdbId = data.external_ids?.imdb_id || (isImdb ? id : data.imdb_id);

    // Fetch Cinemeta for IMDb rating & awards
    let cinData = null;
    if (imdbId) {
      try {
        const cinRes = await fetch(`https://v3-cinemeta.strem.io/meta/movie/${imdbId}.json`, {
          signal: AbortSignal.timeout(4000)
        });
        if (cinRes.ok) cinData = await cinRes.json();
      } catch (e) {}
    }

    const imdbScore = cinData?.meta?.imdbRating || null;
    const tmdbScore = data.vote_average ? data.vote_average.toFixed(1) : null;
    const tmdbPercent = data.vote_average ? Math.round(data.vote_average * 10) : null;
    const awardsText = cinData?.meta?.awards;

    const badges = [];
    if (imdbScore) badges.push(`⭐ IMDb: ${imdbScore}/10`);
    if (tmdbScore) badges.push(`🎬 TMDb: ${tmdbScore}/10 (${tmdbPercent}% • ${(data.vote_count || 0).toLocaleString()} votes)`);
    if (awardsText) badges.push(`🏆 ${awardsText}`);

    const badgeHeader = badges.length > 0 ? `${badges.join('   •   ')}\n\n` : '';
    const description = `${badgeHeader}${data.overview || ''}`;

    const meta = {
      id: isImdb ? id : `tmdb:${tmdbId}`,
      imdb_id: imdbId || undefined,
      type: 'movie',
      name: data.title,
      slug: `movie/${(data.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${imdbId || tmdbId}`,
      genres: (data.genres || []).map(g => g.name),
      poster: data.poster_path ? `https://image.tmdb.org/t/p/w500${data.poster_path}` : null,
      background: data.backdrop_path ? `https://image.tmdb.org/t/p/original${data.backdrop_path}` : null,
      description: description,
      releaseInfo: (data.release_date || '').slice(0, 4),
      released: data.release_date ? new Date(data.release_date).toISOString() : undefined,
      runtime: data.runtime ? `${data.runtime} min` : undefined,
      imdbRating: imdbScore || undefined,
      director: (data.credits?.crew || []).filter(c => c.job === 'Director').map(c => c.name),
      cast: (data.credits?.cast || []).slice(0, 10).map(c => c.name),
      trailers: (data.videos?.results || [])
        .filter(v => v.site === 'YouTube' && v.type === 'Trailer')
        .map(v => ({ source: v.key, type: 'Trailer' })),
      behaviorHints: {
        defaultVideoId: isImdb ? id : (imdbId || `tmdb:${tmdbId}`),
        hasScheduledVideos: Boolean(data.release_date && new Date(data.release_date) > new Date())
      }
    };

    const canonMovieId = imdbId || meta.id;
    const movieInfo = { id: canonMovieId, title: data.title, poster: meta.poster, type: 'movie' };
    ID_TITLE_CACHE.set(id, movieInfo);
    if (imdbId) ID_TITLE_CACHE.set(imdbId, movieInfo);
    ID_TITLE_CACHE.set(`tmdb:${tmdbId}`, movieInfo);
    recordPopularItem('movie', canonMovieId, data.title, { poster: meta.poster });

    setCache(cacheKey, meta, 3600);
    return meta;
  } else {
    // TV Series
    const data = await fetchTmdb(`/tv/${tmdbId}`, {
      append_to_response: 'external_ids,credits,videos'
    });
    const imdbId = data.external_ids?.imdb_id;

    let videos = [];
    let cinData = null;
    if (imdbId) {
      try {
        const cinRes = await fetch(`https://v3-cinemeta.strem.io/meta/series/${imdbId}.json`, {
          signal: AbortSignal.timeout(4000)
        });
        if (cinRes.ok) {
          cinData = await cinRes.json();
          if (cinData.meta && cinData.meta.videos && cinData.meta.videos.length > 0) {
            videos = cinData.meta.videos;
          }
        }
      } catch (e) {
        // Fallback silently if Cinemeta is unreachable
      }
    }

    if (videos.length === 0) {
      videos = await fetchTmdbVideos(tmdbId, data.seasons, imdbId);
    } else if (data.next_episode_to_air) {
      const nextEp = data.next_episode_to_air;
      const alreadyHas = videos.some(v => v.season === nextEp.season_number && (v.number === nextEp.episode_number || v.episode === nextEp.episode_number));
      if (!alreadyHas) {
        const upcomingVideos = await fetchTmdbSeasonVideos(tmdbId, nextEp.season_number, imdbId);
        for (const ep of upcomingVideos) {
          if (!videos.some(v => v.season === ep.season && (v.number === ep.number || v.episode === ep.episode))) {
            videos.push(ep);
          }
        }
      }
    }

    const seriesMetaId = isImdb ? id : `tmdb:${tmdbId}`;
    const normalizedVideos = (videos || []).map(v => {
      const epNum = typeof v.episode === 'number' ? v.episode : (typeof v.number === 'number' ? v.number : (parseInt(v.episode || v.number, 10) || 1));
      const sNum = typeof v.season === 'number' ? v.season : (parseInt(v.season, 10) || 1);
      const title = v.title || v.name || `Episode ${epNum}`;
      return {
        id: `${seriesMetaId}:${sNum}:${epNum}`,
        title: title,
        season: sNum,
        episode: epNum,
        released: v.released || v.firstAired || null,
        overview: v.overview || v.description || '',
        thumbnail: v.thumbnail || null
      };
    });

    const imdbScore = cinData?.meta?.imdbRating || null;
    const tmdbScore = data.vote_average ? data.vote_average.toFixed(1) : null;
    const tmdbPercent = data.vote_average ? Math.round(data.vote_average * 10) : null;
    const awardsText = cinData?.meta?.awards;

    const badges = [];
    if (imdbScore) badges.push(`⭐ IMDb: ${imdbScore}/10`);
    if (tmdbScore) badges.push(`🎬 TMDb: ${tmdbScore}/10 (${tmdbPercent}% • ${(data.vote_count || 0).toLocaleString()} votes)`);
    if (awardsText) badges.push(`🏆 ${awardsText}`);

    const badgeHeader = badges.length > 0 ? `${badges.join('   •   ')}\n\n` : '';
    const description = `${badgeHeader}${data.overview || ''}`;

    const meta = {
      id: seriesMetaId,
      imdb_id: imdbId || (isImdb ? id : undefined),
      type: 'series',
      name: data.name,
      slug: `series/${(data.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${imdbId || tmdbId}`,
      genres: (data.genres || []).map(g => g.name),
      poster: data.poster_path ? `https://image.tmdb.org/t/p/w500${data.poster_path}` : null,
      background: data.backdrop_path ? `https://image.tmdb.org/t/p/original${data.backdrop_path}` : null,
      description: description,
      releaseInfo: (data.first_air_date || '').slice(0, 4),
      imdbRating: imdbScore || undefined,
      cast: (data.credits?.cast || []).slice(0, 10).map(c => c.name),
      videos: normalizedVideos,
      trailers: (data.videos?.results || [])
        .filter(v => v.site === 'YouTube' && v.type === 'Trailer')
        .map(v => ({ source: v.key, type: 'Trailer' })),
      behaviorHints: {
        defaultVideoId: null,
        hasScheduledVideos: true
      }
    };

    const canonSeriesId = imdbId || seriesMetaId;
    const seriesInfo = { id: canonSeriesId, title: data.name, poster: meta.poster, type: 'series' };
    ID_TITLE_CACHE.set(id, seriesInfo);
    if (imdbId) ID_TITLE_CACHE.set(imdbId, seriesInfo);
    ID_TITLE_CACHE.set(`tmdb:${tmdbId}`, seriesInfo);
    recordPopularItem('series', canonSeriesId, data.name, { poster: meta.poster });

    setCache(cacheKey, meta, 3600);
    return meta;
  }
}

// -------------------------------------------------------------
// -------------------------------------------------------------
// INTELLIGENT STREAM SPEED RANKING, LANGUAGE/DUBBING & CINEMA BADGES
// -------------------------------------------------------------
const DRM_FREE_IMDB_MAP = {
  'drmfree:night_of_the_living_dead': 'tt0063350',
  'drmfree:nosferatu': 'tt0013442',
  'drmfree:the_general': 'tt0017925',
  'drmfree:his_girl_friday': 'tt0032599',
  'drmfree:house_on_haunted_hill': 'tt0053126',
  'drmfree:the_stranger': 'tt0038991',
  'drmfree:gullivers_travels': 'tt0031397',
  'drmfree:voyage_prehistoric_women': 'tt0063790',
  'drmfree:dressed_to_kill': 'tt0038494',
  'drmfree:suddenly': 'tt0047542',
  'drmfree:charade': 'tt0056923',
  'drmfree:little_shop_of_horrors': 'tt0054033',
  'drmfree:the_brain_that_wouldnt_die': 'tt0052618',
  'drmfree:carnival_of_souls': 'tt0055894',
  'drmfree:plan_9_from_outer_space': 'tt0053137'
};

const LANGUAGE_PROFILES = {
  en: {
    label: 'English',
    short: 'EN',
    subCodes: ['eng', 'en', 'en-gb', 'en-us'],
    flags: ['🇬🇧', '🇺🇸', '🇦🇺', '🇨🇦', '🇮🇪'],
    tokenRe: /\b(eng|english|en-us|en-gb)\b/i
  },
  es: {
    label: 'Spanish',
    short: 'ES',
    subCodes: ['spa', 'es', 'spl'],
    flags: ['🇪🇸', '🇲🇽', '🇦🇷', '🇨🇴'],
    tokenRe: /\b(spa|spanish|esp|castellano|latino)\b/i
  },
  fr: {
    label: 'French',
    short: 'FR',
    subCodes: ['fre', 'fra', 'fr'],
    flags: ['🇫🇷'],
    tokenRe: /\b(fre|fra|french|vff|vfq|truefrench)\b/i
  },
  de: {
    label: 'German',
    short: 'DE',
    subCodes: ['ger', 'deu', 'de'],
    flags: ['🇩🇪', '🇦🇹'],
    tokenRe: /\b(ger|deu|german|deutsch)\b/i
  },
  it: {
    label: 'Italian',
    short: 'IT',
    subCodes: ['ita', 'it'],
    flags: ['🇮🇹'],
    tokenRe: /\b(ita|italian|italiano)\b/i
  },
  pt: {
    label: 'Portuguese',
    short: 'PT',
    subCodes: ['por', 'pob', 'pt', 'pt-br'],
    flags: ['🇵🇹', '🇧🇷'],
    tokenRe: /\b(por|portuguese|pt-br|dublado)\b/i
  },
  hi: {
    label: 'Hindi',
    short: 'HI',
    subCodes: ['hin', 'hi'],
    flags: ['🇮🇳'],
    tokenRe: /\b(hin|hindi)\b/i,
    scriptRe: /[\u0900-\u097F]/
  },
  ta: {
    label: 'Tamil',
    short: 'TA',
    subCodes: ['tam', 'ta'],
    flags: ['🇱🇰'],
    tokenRe: /\b(tam|tamil)\b/i,
    scriptRe: /[\u0B80-\u0BFF]/
  },
  ja: {
    label: 'Japanese',
    short: 'JA',
    subCodes: ['jpn', 'ja'],
    flags: ['🇯🇵'],
    tokenRe: /\b(jpn|japanese|jap)\b/i
  },
  ko: {
    label: 'Korean',
    short: 'KO',
    subCodes: ['kor', 'ko'],
    flags: ['🇰🇷'],
    tokenRe: /\b(kor|korean)\b/i
  },
  ru: {
    label: 'Russian',
    short: 'RU',
    subCodes: ['rus', 'ru'],
    flags: ['🇷🇺'],
    tokenRe: /\b(rus|russian|mvo|dvo|avo|rutracker)\b/i
  },
  nl: {
    label: 'Dutch',
    short: 'NL',
    subCodes: ['dut', 'nld', 'nl'],
    flags: ['🇳🇱'],
    tokenRe: /\b(dut|nld|dutch|nl-sub|flemish)\b/i
  },
  pl: {
    label: 'Polish',
    short: 'PL',
    subCodes: ['pol', 'pl'],
    flags: ['🇵🇱'],
    tokenRe: /\b(pol|polish|lektor)\b/i
  },
  tr: {
    label: 'Turkish',
    short: 'TR',
    subCodes: ['tur', 'tr'],
    flags: ['🇹🇷'],
    tokenRe: /\b(tur|turkish)\b/i
  },
  ar: {
    label: 'Arabic',
    short: 'AR',
    subCodes: ['ara', 'ar'],
    flags: ['🇸🇦', '🇦🇪', '🇪🇬'],
    tokenRe: /\b(ara|arabic)\b/i
  }
};

const LANGUAGE_PROFILES_ENTRIES = Object.entries(LANGUAGE_PROFILES);
const DYNAMIC_LANG_PROFILE_CACHE = new Map();
const DYNAMIC_SUB_RE_CACHE = new Map();
const FLAG_PAIR_RE = /\uD83C[\uDDE6-\uDDFF]/;
const ANY_LANG_HINT_RE = /[\u0400-\u04FF\u0600-\u06FF\u0900-\u0DFF\u4E00-\u9FFF\uAC00-\uD7AF]|\uD83C[\uDDE6-\uDDFF]|💬|🔤|🎙|🌐|\b(?:eng|english|en-us|en-gb|spa|spanish|esp|castellano|latino|fre|fra|french|vff|vfq|truefrench|vostfr|ger|deu|german|deutsch|ita|italian|italiano|por|pob|portuguese|pt-br|dublado|hin|hindi|tam|tamil|tel|telugu|mal|malayalam|kan|kannada|ben|bengali|pan|punjabi|mar|marathi|guj|gujarati|jpn|japanese|jap|kor|korean|rus|russian|mvo|dvo|avo|rutracker|dut|nld|dutch|nl-sub|flemish|pol|polish|lektor|tur|turkish|ara|arabic|chi|zho|zh-cn|zh-tw|mandarin|cantonese|chinese|multi|dual|dub|dubbed|sub|subs|subbed|subtitles|esub|esubs|multisub|orig|original|raw|synchro|lostfilm|hdrezka|red head sound|jaskier|newstudio|kubik|tvshows)\b/i;

function getDynamicSubRegexes(cleanPref, prefProf) {
  let cached = DYNAMIC_SUB_RE_CACHE.get(cleanPref);
  if (!cached) {
    const dynEscLabel = prefProf.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cached = {
      testRe: new RegExp(`\\b(?:${prefProf.subCodes[0]}|${cleanPref}|${dynEscLabel})[\\s._-]*subs?\\b`, 'i'),
      stripRe: new RegExp(`\\b(?:${prefProf.subCodes[0]}|${cleanPref}|${dynEscLabel})[\\s._-]*subs?\\b`, 'gi')
    };
    DYNAMIC_SUB_RE_CACHE.set(cleanPref, cached);
  }
  return cached;
}

function getLanguageProfile(code = '') {
  const c = String(code || '').trim().toLowerCase();
  if (!c || c === 'any') return null;
  if (LANGUAGE_PROFILES[c]) return LANGUAGE_PROFILES[c];
  if (!ISO_639_1_TO_2[c]) return null;
  if (DYNAMIC_LANG_PROFILE_CACHE.has(c)) return DYNAMIC_LANG_PROFILE_CACHE.get(c);

  const iso2 = ISO_639_1_TO_2[c];
  const iso2t = ISO_639_2T_ALIASES[c];
  const label = getIsoLangLabel(c);
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tokens = [iso2];
  if (iso2t && iso2t !== iso2) tokens.push(iso2t);
  if (escapedLabel && escapedLabel.toLowerCase() !== c && escapedLabel.toLowerCase() !== iso2) {
    tokens.push(escapedLabel);
  }
  const subCodes = iso2t && iso2t !== iso2 ? [iso2, iso2t, c] : [iso2, c];
  const prof = {
    label,
    short: c.toUpperCase(),
    subCodes,
    flags: [],
    tokenRe: new RegExp(`\\b(${tokens.join('|')})\\b`, 'i'),
    scriptRe: ISO_639_1_SCRIPTS[c] || null
  };
  DYNAMIC_LANG_PROFILE_CACHE.set(c, prof);
  return prof;
}

function detectLangsInText(str = '', { flagsOnly = false, targetLang = '' } = {}) {
  const found = [];
  const trimmed = String(str || '').trim();
  if (!trimmed) return found;
  const hasFlagEmoji = FLAG_PAIR_RE.test(trimmed);
  if (flagsOnly && !hasFlagEmoji) return found;

  const hasNonHindiIndianLang = !flagsOnly && (
    /\b(tam|tamil|tel|telugu|mal|malayalam|kan|kannada|ben|bengali|pan|punjabi|mar|marathi|guj|gujarati)\b/i.test(trimmed) ||
    /[\u0B80-\u0DFF\u0980-\u0AFF]/.test(trimmed)
  );
  for (const [code, prof] of LANGUAGE_PROFILES_ENTRIES) {
    const hasFlag = hasFlagEmoji && prof.flags.some(f => trimmed.includes(f)) && !(code === 'hi' && hasNonHindiIndianLang);
    const hasToken = !flagsOnly && prof.tokenRe.test(trimmed);
    const hasScript = !flagsOnly && prof.scriptRe && prof.scriptRe.test(trimmed);
    if (hasFlag || hasToken || hasScript) found.push(code);
  }
  if (!flagsOnly && /[А-Яа-яЁё]/.test(trimmed) && !found.includes('ru')) {
    found.push('ru');
  }
  if (
    (hasFlagEmoji && ['🇨🇳', '🇹🇼', '🇭🇰'].some(f => trimmed.includes(f))) ||
    (!flagsOnly && /\b(?:chi|zho|zh-cn|zh-tw|mandarin|cantonese|chinese)\b/i.test(trimmed)) ||
    (!flagsOnly && /[\u4E00-\u9FFF]/.test(trimmed))
  ) {
    if (!found.includes('zh')) found.push('zh');
  }
  if (targetLang && targetLang !== 'any' && !LANGUAGE_PROFILES[targetLang] && !found.includes(targetLang) && !flagsOnly) {
    const dynProf = getLanguageProfile(targetLang);
    if (dynProf && (dynProf.tokenRe.test(trimmed) || (dynProf.scriptRe && dynProf.scriptRe.test(trimmed)))) {
      found.push(targetLang);
    }
  }
  return found;
}

function analyzeStreamLanguageAndDub(fullText = '', prefLang = 'en', dubPref = 'dub_or_orig') {
  const cleanPref = isValidPrefLang(prefLang) ? prefLang : 'en';
  const cleanDubPref = SUPPORTED_DUB_PREFS.includes(dubPref) ? dubPref : 'dub_or_orig';

  // Fast path: English/any neutral releases with zero language, flag, subtitle, or foreign markers
  if ((cleanPref === 'en' || cleanPref === 'any') && !ANY_LANG_HINT_RE.test(fullText)) {
    const langScoreDelta = cleanPref === 'any'
      ? 0
      : (cleanDubPref === 'dub_first' ? 900 : (cleanDubPref === 'sub_orig' ? 1350 : 1200));
    return {
      langScoreDelta,
      langBadge: cleanPref === 'any' ? '🌐 Global Release' : '🗣️ EN / Standard',
      langKey: cleanPref === 'any' ? 'any_std' : 'en_std',
      hasPrefMatch: cleanPref === 'any',
      hasPrefLang: cleanPref === 'any',
      hasPrefSub: false,
      isHeavyRuPack: false,
      isNeutralUnmarked: true
    };
  }

  const prefProf = cleanPref !== 'any' ? getLanguageProfile(cleanPref) : null;

  const lines = String(fullText || '').split(/\r?\n/);
  const hasExplicitSubLine = lines.some(l => l.includes('💬'));
  const micLines = [];
  const subLines = [];
  const otherLines = [];
  for (const l of lines) {
    if (l.includes('💬') || l.includes('🔤') || /\b(?:multi[\s.-]*subs?|multiple\s+subtitles?)\b/i.test(l)) {
      subLines.push(l);
    } else if (
      l.includes('🎙️') ||
      l.includes('🎙') ||
      (hasExplicitSubLine && l.includes('🌐')) ||
      (l.includes('🔊') && detectLangsInText(l, { flagsOnly: true, targetLang: cleanPref }).length > 0)
    ) {
      micLines.push(l);
    } else {
      otherLines.push(l);
    }
  }

  // 1. Subtitle language detection (explicit 💬 lines + inline subtitle clauses like EngSub / TamSub / Sub (Rus Eng))
  const otherText = otherLines.join('\n');
  const subClauses = otherText.match(/\b(?:multi[\s.-]*subs?|multiple\s+subtitles?|subtitles?|subs?)\s*(?:\([^)]*\)|[:\/-][^|\[\]\n]*)?/gi) || [];
  const inlineSubMatches = otherText.match(/\b(?:eng|en|english|spa|fre|ger|ita|por|rus|ara|tur|hin|tam|tamil|tel|telugu|mal|malayalam|ben|bengali|kan|kannada|pan|punjabi|jpn|kor)[\s._-]*subs?\b/gi) || [];
  const combinedSubText = (subLines.length > 0 || subClauses.length > 0 || inlineSubMatches.length > 0)
    ? `${subLines.join('\n')}\n${subClauses.join(' ')}\n${inlineSubMatches.join(' ')}`
    : '';
  const detectedSubLangs = combinedSubText ? detectLangsInText(combinedSubText, { targetLang: cleanPref }) : [];
  if (/\b(eng|en|english)[\s._-]*subs?\b|\besubs?\b/i.test(fullText) && !detectedSubLangs.includes('en')) {
    detectedSubLangs.push('en');
  }
  const dynSubRegexes = (prefProf && cleanPref !== 'any') ? getDynamicSubRegexes(cleanPref, prefProf) : null;
  if (dynSubRegexes && cleanPref !== 'en') {
    if (dynSubRegexes.testRe.test(fullText) && !detectedSubLangs.includes(cleanPref)) {
      detectedSubLangs.push(cleanPref);
    }
  }

  // 2. Audio language detection (strictly prefer 🎙️ line when present; otherwise strip subtitle clauses)
  const micText = micLines.length > 0 ? micLines.join('\n') : '';
  let micLangs = micText ? detectLangsInText(micText, { flagsOnly: true, targetLang: cleanPref }) : [];
  if (micLangs.length === 0 && micText) {
    micLangs = detectLangsInText(micText, { flagsOnly: false, targetLang: cleanPref });
  }
  const hasAuthoritativeMic = micLangs.length > 0;

  let sanitizedAudioText = otherText
    .replace(/\b(?:multi[\s.-]*subs?|multiple\s+subtitles?|subtitles?|subs?)\s*(?:\([^)]*\)|[:\/-][^|\[\]\n]*)?/gi, ' ')
    .replace(/\b(?:eng|en|english|spa|fre|ger|ita|por|rus|ara|tur|hin|tam|tamil|tel|telugu|mal|malayalam|ben|bengali|kan|kannada|pan|punjabi|jpn|kor)[\s._-]*subs?\b/gi, ' ')
    .replace(/\besubs?\b/gi, ' ');

  if (dynSubRegexes && cleanPref !== 'any') {
    sanitizedAudioText = sanitizedAudioText.replace(dynSubRegexes.stripRe, ' ');
  }

  const detectedAudioLangs = hasAuthoritativeMic
    ? micLangs
    : detectLangsInText(sanitizedAudioText, { flagsOnly: false, targetLang: cleanPref });

  const isMultiAudio = hasAuthoritativeMic
    ? detectedAudioLangs.length >= 2
    : (
        detectedAudioLangs.length >= 2 ||
        /\b(multi[\s.-]*audio|dual[\s.-]*audio|multi\+)\b/i.test(sanitizedAudioText) ||
        (/\bmulti\b/i.test(sanitizedAudioText) && !/\bmulti[\s.-]*subs?\b/i.test(fullText))
      );

  const isDubbed = /\b(dubbed|dub\b|eng[\s.-]*dub|english[\s.-]*dub|dublado|synchro|lektor|dvo\b|mvo\b)/i.test(fullText);
  const hasMultiSubs = subLines.length > 0 || detectedSubLangs.length > 0 || /\b(multi[\s.-]*subs?|multiple\s+subtitles?|multisub|subbed|esub|eng[\s.-]*sub)\b/i.test(fullText);
  const isOrigTag = /\b(original|orig\b|subbed|vostfr|raw\b)\b/i.test(fullText);
  const isHeavyRuPack = (/[А-Яа-яЁё]/.test(fullText) || /\b(rutracker|lostfilm|hdrezka|red head sound|jaskier|newstudio|kubik|tvshows|mvo|dvo)\b/i.test(fullText)) && cleanPref !== 'ru';

  const hasPrefSub = cleanPref === 'any' ? hasMultiSubs : detectedSubLangs.includes(cleanPref);
  const nonEnNonJaAudio = detectedAudioLangs.filter(c => c !== 'en' && c !== 'ja');
  const explicitForeignDubHint = /\b(latino|castellano|dublado|vostfr|german|deutsch|french|vff|vfq|truefrench|italian|italiano|russian|hindi|tamil|telugu|malayalam|kannada|bengali|punjabi|turkish|polish|lektor|arabic)\b/i.test(sanitizedAudioText || fullText);

  const hasPrefLang = cleanPref === 'any'
    ? true
    : hasAuthoritativeMic
      ? detectedAudioLangs.includes(cleanPref)
      : Boolean(
          detectedAudioLangs.includes(cleanPref) ||
          (cleanPref === 'en' && /\b(eng[\s.-]*dub|english[\s.-]*dub)\b/i.test(fullText)) ||
          (cleanPref === 'en' && /\bdual[\s.-]*audio\b/i.test(fullText) && nonEnNonJaAudio.length === 0 && !explicitForeignDubHint)
        );

  const nonPrefAudioLangs = detectedAudioLangs.filter(c => c !== cleanPref);
  const hasOtherForeignAudioOnly = cleanPref !== 'any' && nonPrefAudioLangs.length > 0 && !hasPrefLang;
  const isOrigSingleLangWithPrefSub = hasOtherForeignAudioOnly && nonPrefAudioLangs.length === 1 && ['ja', 'ko', 'hi', 'ta', 'te', 'ml', 'kn', 'bn'].includes(nonPrefAudioLangs[0]) && hasPrefSub && !isDubbed && !isHeavyRuPack;

  let langScoreDelta = 0;
  if (cleanPref === 'any') {
    langScoreDelta = isMultiAudio ? 300 : 0;
  } else if (cleanDubPref === 'dub_first') {
    if (hasPrefLang && (isDubbed || isMultiAudio) && !isHeavyRuPack) {
      langScoreDelta = 2200;
    } else if (hasPrefLang && !isHeavyRuPack) {
      langScoreDelta = 1600;
    } else if (detectedAudioLangs.length === 0 && !isHeavyRuPack) {
      langScoreDelta = 900;
    } else if (isOrigSingleLangWithPrefSub) {
      langScoreDelta = 350;
    } else if (hasOtherForeignAudioOnly && hasPrefSub && !isHeavyRuPack) {
      langScoreDelta = -800;
    } else if (!hasPrefLang && hasMultiSubs && !isHeavyRuPack) {
      langScoreDelta = 400;
    } else if (isHeavyRuPack && hasPrefLang) {
      langScoreDelta = -600;
    } else if (hasOtherForeignAudioOnly || isHeavyRuPack) {
      langScoreDelta = -2500;
    } else {
      langScoreDelta = 500;
    }
  } else if (cleanDubPref === 'sub_orig') {
    if (isOrigSingleLangWithPrefSub) {
      langScoreDelta = 2150;
    } else if ((hasMultiSubs || isOrigTag) && !isDubbed && !isHeavyRuPack && !hasOtherForeignAudioOnly) {
      langScoreDelta = 2050;
    } else if (hasPrefLang && isMultiAudio && !isHeavyRuPack) {
      langScoreDelta = 1900;
    } else if (!isHeavyRuPack && !hasOtherForeignAudioOnly && (!isDubbed || !hasPrefLang)) {
      langScoreDelta = 1350;
    } else if (hasOtherForeignAudioOnly && hasPrefSub && !isHeavyRuPack) {
      langScoreDelta = 500;
    } else if (isDubbed && !isMultiAudio && !isOrigTag && !isHeavyRuPack) {
      langScoreDelta = 400;
    } else {
      langScoreDelta = -2200;
    }
  } else {
    // Default: dub_or_orig (Preferred Audio Language, Dubbed/Multi-Audio & Clean Best Stream)
    if (hasPrefLang && (isDubbed || isMultiAudio) && !isHeavyRuPack) {
      langScoreDelta = 1800;
    } else if (hasPrefLang && !isHeavyRuPack) {
      langScoreDelta = 1650;
    } else if (detectedAudioLangs.length === 0 && !isHeavyRuPack) {
      langScoreDelta = 1200;
    } else if (isOrigSingleLangWithPrefSub) {
      langScoreDelta = 900;
    } else if (hasOtherForeignAudioOnly && hasPrefSub && !isHeavyRuPack) {
      langScoreDelta = -400;
    } else if (hasMultiSubs && !isHeavyRuPack) {
      langScoreDelta = 700;
    } else if (isHeavyRuPack && hasPrefLang) {
      langScoreDelta = -700;
    } else if (hasOtherForeignAudioOnly || isHeavyRuPack) {
      langScoreDelta = -2500;
    } else {
      langScoreDelta = 800;
    }
  }

  const prefShort = prefProf ? prefProf.short : 'MULTI';
  const audioShorts = detectedAudioLangs.map(c => getLanguageProfile(c)?.short || c.toUpperCase());
  let langBadge = '';
  let langKey = 'std';
  const hasPrefMatch = Boolean(cleanPref === 'any' || hasPrefLang || hasPrefSub);

  if (isOrigSingleLangWithPrefSub) {
    langBadge = `💬 ${audioShorts[0]} Audio • ${prefShort} Subs`;
    langKey = `${detectedAudioLangs[0]}_sub_${cleanPref}`;
  } else if (hasOtherForeignAudioOnly && hasPrefSub && !isHeavyRuPack) {
    const fLabel = audioShorts.length > 0 ? audioShorts.slice(0, 3).join('/') : 'Foreign';
    langBadge = `🌐 Foreign ${isDubbed ? 'Dub' : 'Audio'} (${fLabel}) • ${prefShort} Subs`;
    langKey = `foreign_${fLabel.toLowerCase().replace(/[^a-z0-9]/g, '')}_sub_${cleanPref}`;
  } else if (hasOtherForeignAudioOnly || (isHeavyRuPack && !hasPrefLang)) {
    const fLabel = audioShorts.length > 0 ? audioShorts.slice(0, 3).join('/') : 'Foreign';
    langBadge = `🌐 Foreign ${isDubbed ? 'Dub' : 'Audio'} (${fLabel})`;
    langKey = `foreign_${fLabel.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  } else if (isHeavyRuPack && hasPrefLang) {
    langBadge = `🌐 Multi-VO / ${prefShort}`;
    langKey = `${cleanPref}_rupack`;
  } else if (hasPrefLang && isDubbed && isMultiAudio) {
    langBadge = `🗣️ ${prefShort} • Dubbed / Multi-Audio`;
    langKey = `${cleanPref}_dub_multi`;
  } else if (hasPrefLang && isDubbed) {
    langBadge = `🗣️ ${prefShort} • Dubbed`;
    langKey = `${cleanPref}_dub`;
  } else if (hasPrefLang && isMultiAudio) {
    langBadge = `🗣️ ${prefShort} • Multi-Audio`;
    langKey = `${cleanPref}_multi`;
  } else if (hasPrefLang) {
    langBadge = `🗣️ ${prefShort} Audio`;
    langKey = `${cleanPref}_audio`;
  } else if (hasMultiSubs) {
    langBadge = hasPrefSub ? `💬 ${prefShort} Subs` : `💬 Multi-Subs`;
    langKey = hasPrefSub ? `${cleanPref}_subs` : 'multisub';
  } else if (isMultiAudio) {
    langBadge = `🗣️ Multi-Audio`;
    langKey = 'multiaudio';
  } else {
    langBadge = cleanPref === 'any' ? '🌐 Global Release' : `🗣️ ${prefShort} / Standard`;
    langKey = `${cleanPref}_std`;
  }

  const isNeutralUnmarked = detectedAudioLangs.length === 0 && !isHeavyRuPack && !hasOtherForeignAudioOnly;
  return { langScoreDelta, langBadge, langKey, hasPrefMatch, hasPrefLang, hasPrefSub, isHeavyRuPack, isNeutralUnmarked };
}

function extractCinemaBadges(text = '') {
  const audio = [];
  const video = [];
  const edition = [];

  // Audio Codecs & Channels
  if (/atmos/i.test(text)) audio.push('🔊 Atmos');
  else if (/truehd/i.test(text)) audio.push('🔊 TrueHD');
  else if (/dts[\s\.\-_]?hd/i.test(text)) audio.push('🔊 DTS-HD');
  else if (/dts[\s\.\-_]?x/i.test(text)) audio.push('🔊 DTS:X');
  else if (/\bdts\b/i.test(text)) audio.push('🔊 DTS');
  else if (/(?:eac3|ddp|dd\+|aac5\.1|ac3|5\.1)/i.test(text)) audio.push('🔊 5.1');
  else if (/7\.1/i.test(text)) audio.push('🔊 7.1');

  // Video & Dynamic Range
  if (/\b(dolby\s*vision|dovi)\b/i.test(text) || (/\bdv\b/i.test(text) && !/dvd/i.test(text))) video.push('✨ DV');
  if (/hdr10\+/i.test(text)) video.push('🌈 HDR10+');
  else if (/\bhdr(10)?\b/i.test(text) && !/hdrip/i.test(text)) video.push('🌈 HDR');
  if (/10bit|10-bit/i.test(text)) video.push('10-bit');
  if (/remux/i.test(text)) video.push('💎 Remux');

  // Editions
  if (/imax/i.test(text)) edition.push('🎞️ IMAX');
  if (/director'?s\s*cut/i.test(text)) edition.push('🎬 Director\'s Cut');
  else if (/extended/i.test(text)) edition.push('🎬 Extended');

  return { audio, video, edition };
}

function optimizeAndRankStreams(rawStreams, userConfig = DEFAULT_USER_CONFIG, type = '', id = '') {
  if (!Array.isArray(rawStreams) || rawStreams.length === 0) return [];

  const prefLang = (userConfig && typeof userConfig === 'object' && userConfig.prefLang) ? userConfig.prefLang : 'en';
  const dubPref = (userConfig && typeof userConfig === 'object' && userConfig.dubPref) ? userConfig.dubPref : 'dub_or_orig';
  const maxQuality = (userConfig && typeof userConfig === 'object' && userConfig.maxQuality) ? userConfig.maxQuality : 'any';

  const parsed = [];
  for (const s of rawStreams) {
    const title = s.title || s.description || '';
    const name = s.name || '';
    const filename = s.behaviorHints?.filename || '';
    const fullStreamText = `${title}\n${name}\n${filename}`;

    // Check for Debrid & Usenet Streams (Instant Cached [RD+] / [RD⚡] / [RD🌩️] / ⚡️ [RD] vs Uncached [RD download] / [RD☁️])
    let debridProvider = '';
    const combinedText = `${name} ${title}`;
    const debridMatch = combinedText.match(/\[(RD|AD|TB|PM|ED|DL|OC|PP|PIO|NZB|USENET)(?:\+|⚡\uFE0F?|🌩\uFE0F?|☁\uFE0F?|⬇\uFE0F?|\s+download)?\]/i)
      || combinedText.match(/⚡\uFE0F?\s*\[(RD|AD|TB|PM|ED|DL|OC|PP|PIO)\]/i);
    if (debridMatch) {
      const code = debridMatch[1].toUpperCase();
      const codeMap = {
        RD: 'Real-Debrid',
        AD: 'AllDebrid',
        TB: 'TorBox',
        PM: 'Premiumize',
        ED: 'EasyDebrid',
        DL: 'Debrid-Link',
        OC: 'Offcloud',
        PP: 'PikPak',
        PIO: 'Put.io',
        NZB: 'Usenet Cloud',
        USENET: 'Usenet Cloud'
      };
      debridProvider = codeMap[code] || code;
    } else if (/\b(Real-Debrid|AllDebrid|TorBox|Premiumize|EasyDebrid|Debrid-Link|Offcloud|Usenet)\b/i.test(combinedText)) {
      const wordMatch = combinedText.match(/\b(Real-Debrid|AllDebrid|TorBox|Premiumize|EasyDebrid|Debrid-Link|Offcloud|Usenet)\b/i);
      debridProvider = wordMatch[1];
    }
    const isDirectHttp = Boolean(s.url && /^https?:\/\//i.test(s.url) && !s.infoHash);
    const isDebrid = Boolean(debridProvider) && isDirectHttp;
    const isDebridCached = isDebrid
      && /\[(RD|AD|TB|PM|ED|DL|OC|PP|PIO)(?:\+|\s*⚡\uFE0F?|\s*🌩\uFE0F?)\]|⚡\uFE0F?\s*\[(RD|AD|TB|PM|ED|DL|OC|PP|PIO)\]/i.test(combinedText)
      && !/download|⬇|⏳|☁/i.test(combinedText);

    // Parse Seeders (supports 👤, 👥 emoji, behaviorHints.seeders, or text Seeds:/Seeders:)
    const seedMatch = title.match(/[👤👥]\s*(\d+)/) || title.match(/\b(?:seeds?|seeders?)\s*[:=]\s*(\d+)/i);
    const hintSeeders = Number(s.behaviorHints?.seeders || 0);
    const hasSeederInfo = Boolean(seedMatch) || hintSeeders > 0;
    const seeders = seedMatch ? parseInt(seedMatch[1], 10) : hintSeeders;

    // Parse File Size in GB (💾, 📦, GiB/MiB, or behaviorHints.videoSize fallback)
    const sizeMatch = title.match(/💾\s*([\d\.]+)\s*(GB|MB|GiB|MiB)/i)
      || title.match(/📦\s*([\d\.]+)\s*(GB|MB|GiB|MiB)/i)
      || title.match(/\b([\d\.]+)\s*(GB|MB|GiB|MiB)\b/i);
    let sizeGB = 0;
    if (sizeMatch) {
      const val = parseFloat(sizeMatch[1]);
      const unit = sizeMatch[2].toUpperCase();
      sizeGB = (unit === 'MB' || unit === 'MIB') ? val / 1024 : val;
    } else if (s.behaviorHints?.videoSize) {
      sizeGB = Number(s.behaviorHints.videoSize) / (1024 ** 3);
    }

    // Quality & Codec Detection
    let quality = '';
    let is4k = false;
    let is1080p = false;
    let is720p = false;
    if (/4k|2160p/i.test(name) || /4k|2160p/i.test(title)) {
      quality = '4K';
      is4k = true;
    } else if (/1080p/i.test(name) || /1080p/i.test(title)) {
      quality = '1080p';
      is1080p = true;
    } else if (/720p/i.test(name) || /720p/i.test(title)) {
      quality = '720p';
      is720p = true;
    } else if (/480p|576p|dvdrip|sd/i.test(name) || /480p|576p|dvdrip|sd/i.test(title)) {
      quality = 'SD';
    }

    const isHdr = /HDR/i.test(name) || /HDR/i.test(title);
    const isDv = /\b(dolby\s*vision|dovi)\b/i.test(name + ' ' + title) || (/\bdv\b/i.test(name + ' ' + title) && !/dvd/i.test(name + ' ' + title));
    const isCamOrScreener = /\b(cam|camrip|cam-rip|hdcam|hd-cam|hdcamrip|hd-camrip|ts|hdts|hd-ts|hdtsrip|tsrip|telesync|telecine|tc|hdtc|predvd|pre-dvd|scr|dvdscr|dvd-scr|hdscr|screener|workprint|wp|webcam|web-cam)\b/i.test(fullStreamText.replace(/_/g, ' '));

    // Resolution priority score based on user preference (any vs 1080p vs 4k_only)
    let qualBonus = is4k ? 1000 : (is1080p ? 600 : (is720p ? 420 : 280));
    if (maxQuality === '1080p') {
      qualBonus = is1080p ? 1450 : (is720p ? 680 : (is4k ? 350 : 260));
    } else if (maxQuality === '4k_only') {
      qualBonus = is4k ? 1750 + ((isDv || isHdr) ? 250 : 0) : (is1080p ? 550 : 250);
    } else if (isDv || isHdr) {
      qualBonus += 100;
    }
    const camPenalty = isCamOrScreener ? -500000 : 0;

    // Extract Home Cinema Badges (Audio/Video/Edition) & Language/Dubbing Priority
    const badgesObj = extractCinemaBadges(fullStreamText);
    const { langScoreDelta, langBadge, langKey, hasPrefMatch, hasPrefLang, hasPrefSub, isHeavyRuPack, isNeutralUnmarked } = analyzeStreamLanguageAndDub(fullStreamText, prefLang, dubPref);
    const cinemaHighlights = [...badgesObj.video, ...badgesObj.audio, ...badgesObj.edition];
    const cinemaTag = cinemaHighlights.length > 0 ? ` • ${cinemaHighlights.slice(0, 3).join(' ')}` : '';
    const prefTierBoost = (prefLang !== 'any' && !isHeavyRuPack)
      ? ((hasPrefLang || (prefLang === 'en' && isNeutralUnmarked)) ? 250000 : (hasPrefSub ? 120000 : 0))
      : 0;

    // Calculate Speed & Buffer-Free Score
    let speedScore = 0;
    let speedBadge = '';
    let recommendation = '';
    let isDead = false;
    let isBufferRisk = false;

    if (isDebrid && isDebridCached) {
      speedScore = 200000 + prefTierBoost + qualBonus - (sizeGB * 0.1) + langScoreDelta + camPenalty;
      speedBadge = isCamOrScreener
        ? '⚠️ [CAM • INSTANT CDN]'
        : (debridProvider === 'Real-Debrid' ? '🚀 [RD+ INSTANT • 0 BUFFER]' : '🚀 [INSTANT CDN • 0 BUFFER]');
      recommendation = isCamOrScreener
        ? 'Theater recording (CAM/TS) — lower visual & audio quality'
        : `⚡ ${debridProvider} Instant Cached Cloud Stream`;
    } else if (isDebrid) {
      speedScore = 95000 + prefTierBoost + qualBonus - (sizeGB * 0.1) + langScoreDelta + camPenalty;
      speedBadge = isCamOrScreener ? '⚠️ [CAM • RD CLOUD]' : '☁️ [RD CLOUD DOWNLOAD]';
      recommendation = isCamOrScreener
        ? 'Theater recording (CAM/TS) — lower visual & audio quality'
        : `⚡ ${debridProvider} Cloud Cache Download`;
    } else if (isDirectHttp) {
      speedScore = 80000 + prefTierBoost + qualBonus - (sizeGB * 0.1) + langScoreDelta + camPenalty;
      speedBadge = isCamOrScreener ? '⚠️ [CAM • DIRECT HTTP]' : '🌐 [DIRECT HTTP • INSTANT]';
      recommendation = isCamOrScreener
        ? 'Theater recording (CAM/TS) — lower visual & audio quality'
        : 'Direct HTTP/HTTPS stream • Zero P2P swarm required';
    } else if (!hasSeederInfo) {
      speedScore = 500 + prefTierBoost + Math.round(qualBonus * 0.25) + langScoreDelta + camPenalty;
      speedBadge = isCamOrScreener ? '⚠️ [CAM / LOW QUALITY]' : '🔗 [STREAM READY]';
      recommendation = isCamOrScreener
        ? 'Theater recording (CAM/TS) — lower visual & audio quality'
        : 'Direct or unindexed P2P stream';
    } else {
      if (seeders === 0) {
        speedScore = -10000;
        speedBadge = '❌ [DEAD • 0 SEEDERS]';
        recommendation = 'Do not stream (No seeders)';
        isDead = true;
      } else if (seeders < 10 && sizeGB > 25) {
        speedScore = -5000 + seeders + (langScoreDelta * 0.25) + camPenalty;
        speedBadge = `⚠️ [HIGH BUFFER RISK • ${seeders} 👤]`;
        recommendation = 'High buffering risk (Huge file, low seeders)';
        isBufferRisk = true;
      } else {
        let qualityWeight = is4k ? 1.2 : (is1080p ? 1.0 : (is720p ? 0.8 : 0.7));
        if (maxQuality === '1080p' && is1080p) qualityWeight = 1.25;
        if (maxQuality === '4k_only' && is4k) qualityWeight = 1.35;
        const seederPoints = seeders * 12;
        const sizePenalty = seeders < 50 ? (sizeGB * 8) : (sizeGB * 2);

        speedScore = ((seederPoints - sizePenalty) * qualityWeight) + prefTierBoost + langScoreDelta + Math.round(qualBonus * 0.2) + camPenalty;

        if (isCamOrScreener) {
          speedBadge = `⚠️ [CAM / THEATER RIP • ${seeders} 👤]`;
          recommendation = 'Theater recording (CAM/TS) — clean HD/WEB streams prioritized above';
        } else if (seeders >= 150) {
          speedBadge = `⚡ [FASTEST • ${seeders} 👤]`;
          recommendation = 'Instant start • Zero buffering recommended';
        } else if (seeders >= 50) {
          speedBadge = `⚡ [HIGH SPEED • ${seeders} 👤]`;
          recommendation = 'Smooth streaming • High seeders';
        } else if (seeders >= 15) {
          speedBadge = `🟡 [MODERATE • ${seeders} 👤]`;
          recommendation = 'Normal speed';
        } else {
          speedBadge = `⚠️ [BUFFER RISK • ${seeders} 👤]`;
          recommendation = 'May buffer occasionally';
        }
      }
    }

    const qualityLabel = [quality, isDv ? 'DV' : '', isHdr && !isDv ? 'HDR' : ''].filter(Boolean).join(' ');
    const sourceTag = s._sourceScraper || '';
    let cleanAddonName = (s.name || '')
      .replace(/(?:⚡️?|⚡|🔑|🌩️?|☁️?|🌊|⭐|🌐)\s*/gu, '')
      .replace(/\[[^\]]+\]\s*/g, '')
      .replace(/\b(?:Torrentio|Comet|StremThru\s*Torz|Torz|TorrentsDB|Jackettio|Peerflix|Meteor|TorrentClaw)\b\s*[\|·]?\s*/gi, '')
      .replace(/^[\s·|•-]+|[\s·|•-]+$/g, '')
      .replace(/\s*\n\s*/g, ' ')
      .trim();
    if (!cleanAddonName || !/[a-z0-9]/i.test(cleanAddonName)) {
      cleanAddonName = qualityLabel || 'Stream';
    }
    const sourceSuffix = (sourceTag && !cleanAddonName.toLowerCase().includes(sourceTag.toLowerCase())) ? ` • ${sourceTag}` : '';

    // BehaviorHints & BingeGroup for seamless Next Episode / Outro transition
    const isSeries = type === 'series' || (typeof id === 'string' && id.split(':').length >= 3);
    const existingHints = s.behaviorHints || {};
    let bingeGroup = existingHints.bingeGroup;

    if (isSeries) {
      const providerKey = debridProvider ? debridProvider.toLowerCase().replace(/[^a-z0-9]/g, '') : 'p2p';
      const qKey = (quality || '1080p').toLowerCase();
      if (s.infoHash) {
        bingeGroup = `nightknight|${providerKey}|${qKey}|${langKey}|${s.infoHash.toLowerCase()}`;
      } else {
        bingeGroup = `nightknight|${providerKey}|${qKey}|${langKey}`;
      }
    }

    const behaviorHints = {
      ...existingHints,
      ...(bingeGroup ? { bingeGroup } : {})
    };

    const { description: _dropDesc, _sourceScraper: _dropScraper, ...restStream } = s;
    const finalSpeedScore = /(?:stremthru|comet|jackettio)\.elfhosted\.com/i.test(String(s.url || ''))
      ? (speedScore - 120)
      : speedScore;

    parsed.push({
      ...restStream,
      behaviorHints,
      _speedScore: finalSpeedScore,
      _seeders: seeders,
      _isDead: isDead,
      _isBufferRisk: isBufferRisk,
      _hasPrefMatch: hasPrefMatch,
      name: `${speedBadge}\n${cleanAddonName}${sourceSuffix} • ${langBadge}${cinemaTag}`,
      title: `${title}${title ? '\n' : ''}🗣️ Audio & Subs: ${langBadge}\n🎬 Cinema Format: ${cinemaHighlights.join(' | ') || 'Standard Digital'}\n🛡️ NightKnight Buffer Shield: ${recommendation}`
    });
  }

  let activeStreams = parsed.filter(s => !s._isDead);

  const shouldHideRisk = typeof userConfig === 'boolean' ? userConfig : Boolean(userConfig && userConfig.hideRisk);
  if (shouldHideRisk) {
    activeStreams = activeStreams.filter(s => !s._isBufferRisk);
  }

  activeStreams.sort((a, b) => b._speedScore - a._speedScore);

  const prefProf = (prefLang && prefLang !== 'any') ? getLanguageProfile(prefLang) : null;
  const anyPrefMatch = !prefProf || activeStreams.some(s => s._hasPrefMatch);

  return activeStreams.map(({ _speedScore, _seeders, _isDead, _isBufferRisk, _hasPrefMatch, ...clean }) => {
    if (!anyPrefMatch && prefProf) {
      return {
        ...clean,
        title: `${clean.title}\n⚠️ Language Note: No ${prefProf.label} audio or embedded subs found for this title — showing available streams instead`
      };
    }
    return clean;
  });
}

function encodeBase64Json(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf-8').toString('base64');
}

function encodeBase64UrlJson(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf-8').toString('base64url');
}

function isPlaceholderStream(s) {
  if (!s || (!s.url && !s.infoHash)) return true;
  const checkStr = `${s.name || ''} ${s.title || ''} ${s.description || ''} ${s.torrentTitle || ''} ${s.url || ''}`;
  if (/public-rate-limit-exceeded|elfhosted\.com\/assets\/|slate\.elfhosted\.com|\/status\/video\/|downloading\.mp4|removed_by_debrid|fnky\.nz\/elf-stremio|rate[- ]?limit\s+exceeded|🐢|⛔|não autenticado|donation needed|donate to|invalid api|invalid.*key|not authenticated/i.test(checkStr)) {
    return true;
  }
  return false;
}

function isJunkOrBonusFile(s, targetTitle = '') {
  const fn = String(s.behaviorHints?.filename || '').trim();
  const folder = String(s.behaviorHints?.folderName || '').trim();
  const firstLine = String(s.title || s.description || '').split(/\r?\n/)[0] || '';
  const target = [fn, folder, firstLine].filter(Boolean).join(' ').trim();
  if (!target) return false;
  if (/\.(?:txt|nfo|jpg|jpeg|png|webp|srt|ass|ssa|sub|idx|zip|rar|7z|exe|url|lnk)$/i.test(fn || firstLine)) {
    return true;
  }
  const baseName = (fn || firstLine).replace(/^📄\s*/, '').replace(/^.*[\\/]/, '').trim();
  if (/^(?:read[\s._-]*me|how[\s._-]*to[\s._-]*(?:play|watch|open|unlock)|password|instructions?|codec(?:[\s._-]*required)?|unlock|notice|important|click[\s._-]*here|download[\s._-]*here)\.(?:mkv|mp4|avi|mov|wmv|flv|webm|m4v|ts)$/i.test(baseName)) {
    return true;
  }
  if (/(?:^|[\s._\-\[\(])(?:sample|ncop\d*|nced\d*|creditless[\s._-]*(?:op|ed)|dvd[\s._-]*menu|bluray[\s._-]*menu)(?:[\s._\-\]\).]|$)/i.test(target)) {
    return true;
  }
  const cleanTitle = String(targetTitle || '').toLowerCase();
  const titleHasPromoWord = /\b(?:trailer|teaser|promo|featurette|making\s+of|behind\s+the\s+scenes|sneak\s+peek)\b/i.test(cleanTitle);
  if (!titleHasPromoWord && /(?:^|[\s._\-\[\(])(?:trailer(?:[\s._-]?\d+)?|tlr(?:[\s._-]?\d+)?|teaser(?:[\s._-]?\d+)?|tv[\s._-]*spot(?:[\s._-]?\d+)?|featurette|behind[\s._-]*the[\s._-]*scenes|making[\s._-]*of|sneak[\s._-]*peek)(?:[\s._\-\]\).]|$)/i.test(target)) {
    return true;
  }
  return false;
}

function isUnreleasedDate(releaseDateStr, nowMs = Date.now(), bufferHours = 48) {
  const raw = String(releaseDateStr || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const releaseMs = Date.parse(`${raw}T00:00:00Z`);
  if (!Number.isFinite(releaseMs)) return false;
  return releaseMs > (nowMs + bufferHours * 60 * 60 * 1000);
}

function isUnreleasedMovieDate(releaseDateStr, nowMs = Date.now()) {
  return isUnreleasedDate(releaseDateStr, nowMs, 48);
}

function doesStreamMatchSeriesEpisode(s, reqSeason, reqEpisode) {
  if (!reqSeason || !reqEpisode) return true;
  const fn = String(s.behaviorHints?.filename || '').trim();
  const titleLines = String(s.title || s.description || '').split(/\r?\n/);
  const fileLine = fn || titleLines.find(l => l.includes('📄') || l.includes('📁')) || titleLines[0] || '';
  if (!fileLine) return true;

  // Allow torrent packs that explicitly carry Stremio fileMustInclude for the requested episode
  if (s.behaviorHints?.fileMustInclude) return true;

  const clean = fileLine
    .replace(/^[📄📁]\s*/, '')
    .replace(/\[[a-f0-9]{6,8}\]/gi, ' ')
    .replace(/\b(?:2160p|1080p|720p|480p|576p|x264|x265|h264|h265|10bit|10-bit|8bit|aac\d*(?:\.\d)?|ddp?\d(?:\.\d)?|ac3|eac3|dts|opus|flac|av1|hevc|avc)\b/gi, ' ');

  // 1. Multi-episode range check (e.g. S01E01-E04 or E01-E04)
  const sxeRangeM = clean.match(/\bS(\d{1,2})\s*[._-]?\s*E(\d{1,3})\s*[-~]\s*(?:S\d{1,2}\s*[._-]?\s*)?E?(\d{1,3})\b/i);
  if (sxeRangeM) {
    const rSeason = parseInt(sxeRangeM[1], 10);
    const rStart = parseInt(sxeRangeM[2], 10);
    const rEnd = parseInt(sxeRangeM[3], 10);
    return rSeason === reqSeason && reqEpisode >= rStart && reqEpisode <= rEnd;
  }
  const rangeM = clean.match(/\bE(\d{1,3})\s*[-~]\s*E?(\d{1,3})\b/i);
  if (rangeM) {
    const rStart = parseInt(rangeM[1], 10);
    const rEnd = parseInt(rangeM[2], 10);
    if (reqEpisode >= rStart && reqEpisode <= rEnd) return true;
  }

  // 2. Explicit SxxExx or SxExx matches
  const sxeMatches = [...clean.matchAll(/\bS(\d{1,2})\s*[._-]?\s*E(\d{1,4})\b/gi), ...clean.matchAll(/\b(\d{1,2})x(\d{1,4})\b/gi)];
  if (sxeMatches.length > 0) {
    const exactHit = sxeMatches.some(m => parseInt(m[1], 10) === reqSeason && parseInt(m[2], 10) === reqEpisode);
    return exactHit;
  }

  // 3. Explicit Season tag without Exx (e.g. "S02 - 02" or "Season 2")
  const seasonOnlyMatches = [...clean.matchAll(/\b(?:S|Season\s*)(\d{1,2})\b(?![\s._-]*E\d)/gi)];
  if (seasonOnlyMatches.length > 0) {
    const hasSeason = seasonOnlyMatches.some(m => parseInt(m[1], 10) === reqSeason);
    if (!hasSeason) return false;
  }

  // 4. Explicit Ep / Episode tag (e.g. "Ep-02", "Episode 05", "E02")
  const epMatches = [...clean.matchAll(/\b(?:Ep(?:isode)?\.?\s*[-:]?\s*|E)(\d{1,4})\b/gi)];
  if (epMatches.length > 0) {
    return epMatches.some(m => parseInt(m[1], 10) === reqEpisode);
  }

  // 5. Anime dash-number convention (e.g. "[Erai-raws] Show - 02 [1080p].mkv")
  if (reqSeason === 1) {
    const dashNums = [...clean.matchAll(/(?:\s-\s|\s)(\d{2,3})(?:\s*[\[\(v.]|\s*$)/g)];
    if (dashNums.length > 0) {
      const nums = dashNums.map(m => parseInt(m[1], 10)).filter(n => n > 0 && n < 1900);
      if (nums.length > 0 && !nums.includes(reqEpisode)) {
        return false;
      }
    }
  }

  return true;
}

function doesStreamMatchMovieYear(s, expectedYear) {
  const y = Number(expectedYear || 0);
  if (!Number.isFinite(y) || y < 1900 || y > 2035) return true;
  const firstLine = String(s.title || s.description || '').split(/\r?\n/)[0] || '';
  const text = `${String(s.behaviorHints?.filename || '')} ${firstLine}`;
  const matches = Array.from(text.matchAll(/(?:^|[\s._\-\[\(])(19\d{2}|20[0-3]\d)(?:[\s._\-\]\).]|$)/g)).map(m => parseInt(m[1], 10));
  if (matches.length === 0) return true;
  return matches.some(found => Math.abs(found - y) <= 1);
}

async function verifyTopRdStreams(streams, maxProbe = 12) {
  if (!Array.isArray(streams) || streams.length === 0) return [];

  let probedCount = 0;
  const probeOne = async (st) => {
    if (!st || !st.url || !/^https?:\/\//i.test(st.url)) return { st, alive: true };
    if (!isSafeUpstream(st.url)) return { st, alive: false };
    // Never probe ElfHosted/Meteor/Comet/StremThru/Peerflix RD unrestrict proxies from Cloudflare Worker IP:
    // hitting /playback/ from Worker IP triggers "Opened on a different connection" IP locks and RD rate limits.
    if (/(?:stremthru|comet|jackettio)\.elfhosted\.com|meteorfortheweebs\.midnightignite\.me|comet\.feels\.legal|stremthru\.13377001\.xyz|addon\.peerflix\.mov/i.test(st.url)) {
      return { st, alive: true };
    }
    if (probedCount >= maxProbe) return { st, alive: true };
    probedCount++;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    try {
      const res = await safeFetchNoPrivateRedirects(st.url, {
        method: 'HEAD',
        headers: { 'User-Agent': 'Stremio/4.4.168' },
        signal: ctrl.signal
      });
      const finalUrl = String(res.url || st.url);
      if (/slate\.elfhosted\.com|\/status\/video\/|downloading\.mp4|removed_by_debrid|public-rate-limit-exceeded/i.test(finalUrl)) {
        return { st, alive: false };
      }
      if (res.status === 403 || res.status === 404 || res.status === 410 || res.status === 451 || res.status >= 500) {
        return { st, alive: false };
      }
      const cl = Number(res.headers.get('content-length') || 0);
      const ct = String(res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && cl > 0 && cl < 10_000_000 && ct.includes('video/')) {
        return { st, alive: false };
      }
      return { st, alive: true };
    } catch (err) {
      if (err && /Blocked unsafe/i.test(String(err.message))) {
        return { st, alive: false };
      }
      return { st, alive: true };
    } finally {
      clearTimeout(timer);
    }
  };

  const safeStreams = streams.filter(st => {
    if (!st || !st.url || !/^https?:\/\//i.test(st.url)) return true;
    return isSafeUpstream(st.url);
  });
  const head = safeStreams.slice(0, maxProbe);
  const tail = safeStreams.slice(maxProbe);
  const results = await Promise.all(head.map(probeOne));
  return [...results.filter(r => r.alive).map(r => r.st), ...tail];
}

// Intentional cap of 100 streams (Stremio receives top 35; keeps ranking <5 ms on Workers' 10 ms CPU cap while preserving all non-English language matches first).
function preFilterStreamsForRanking(streams, prefLang = 'en', limit = 100) {
  if (!Array.isArray(streams) || streams.length <= limit) return streams;
  const cleanPref = isValidPrefLang(prefLang) ? prefLang : 'en';
  const scoreCheap = (s) => ({ s, k: (isCachedRdEntry(s) ? 1_000_000 : 0) + extractSeederCount(s) });

  if (cleanPref === 'any' || cleanPref === 'en') {
    const scored = streams.map(scoreCheap);
    scored.sort((a, b) => b.k - a.k);
    return scored.slice(0, limit).map(x => x.s);
  }

  const prof = getLanguageProfile(cleanPref);
  const matchesPref = (s) => {
    if (!prof) return false;
    const txt = `${s.name || ''} ${s.title || ''} ${s.description || ''} ${s.behaviorHints?.filename || ''}`;
    if (prof.tokenRe && prof.tokenRe.test(txt)) return true;
    if (prof.scriptRe && prof.scriptRe.test(txt)) return true;
    if (prof.flags && prof.flags.some(f => txt.includes(f))) return true;
    return false;
  };

  const prefMatches = [];
  const rest = [];
  for (const s of streams) {
    if (matchesPref(s)) prefMatches.push(s);
    else rest.push(s);
  }

  if (prefMatches.length >= limit) {
    const scoredPref = prefMatches.map(scoreCheap);
    scoredPref.sort((a, b) => b.k - a.k);
    return scoredPref.slice(0, limit).map(x => x.s);
  }
  const remainingSlots = limit - prefMatches.length;
  const scoredRest = rest.map(scoreCheap);
  scoredRest.sort((a, b) => b.k - a.k);
  return [...prefMatches, ...scoredRest.slice(0, remainingSlots).map(x => x.s)];
}

function extractStreamDedupeKey(s) {
  if (s.infoHash && /^[a-f0-9]{40}$/i.test(String(s.infoHash).trim())) {
    return `hash:${String(s.infoHash).trim().toLowerCase()}:${s.fileIdx ?? ''}`;
  }
  const bg = String(s.behaviorHints?.bingeGroup || '');
  const bgHash = bg.match(/\b([a-f0-9]{40})\b/i);
  if (bgHash) return `hash:${bgHash[1].toLowerCase()}:${s.fileIdx ?? ''}`;
  const urlHash = String(s.url || '').match(/([a-f0-9]{40})/i);
  if (urlHash) return `hash:${urlHash[1].toLowerCase()}`;
  const fn = String(s.behaviorHints?.filename || '').trim().toLowerCase();
  if (fn) return `file:${fn}`;
  return `raw:${String(s.url || s.title || s.description || '').trim().toLowerCase()}`;
}

function isCachedRdEntry(s) {
  const txt = `${s.name || ''} ${s.title || ''} ${s.description || ''}`;
  return /\[(RD|AD|TB|PM|ED|DL|OC|PP|PIO)(?:\+|\s*⚡\uFE0F?|\s*🌩\uFE0F?)\]|⚡\uFE0F?\s*\[(RD|AD|TB|PM|ED|DL|OC|PP|PIO)\]/i.test(txt)
    && !/download|⬇|⏳|☁/i.test(txt);
}

function extractSeederCount(s) {
  const txt = `${s.title || ''} ${s.description || ''}`;
  const m = txt.match(/[👤👥]\s*(\d+)/) || txt.match(/\b(?:seeds?|seeders?)\s*[:=]\s*(\d+)/i);
  return m ? parseInt(m[1], 10) : Number(s.behaviorHints?.seeders || 0);
}

function mergeScraperResults(settledList, activeRdToken, dedupedMap) {
  let firstErrorStatus = null;
  let firstErrorMsg = null;

  for (const item of settledList) {
    if (item.status !== 'fulfilled' || !item.value) continue;
    const resObj = item.value;
    if (!resObj.ok) {
      if (firstErrorStatus === null && resObj.status > 0) {
        firstErrorStatus = resObj.status;
        firstErrorMsg = `${resObj.label}: ${resObj.error}`;
      }
      continue;
    }

    for (const st of resObj.streams) {
      if (isPlaceholderStream(st)) continue;

      if (activeRdToken) {
        // Strict Real-Debrid guarantee: only HTTPS resolved debrid URLs, never P2P infoHashes
        if (!st.url || !/^https?:\/\//i.test(st.url) || st.infoHash) continue;
        const dKey = extractStreamDedupeKey(st);
        const existing = dedupedMap.get(dKey);
        if (!existing) {
          dedupedMap.set(dKey, st);
        } else {
          const newCached = isCachedRdEntry(st);
          const oldCached = isCachedRdEntry(existing);
          if ((newCached && !oldCached) || (newCached === oldCached && st.behaviorHints?.filename && !existing.behaviorHints?.filename)) {
            dedupedMap.set(dKey, st);
          }
        }
      } else {
        // Free tokenless mode: accept P2P infoHash or direct free HTTPS streams
        if (!st.infoHash && (!st.url || !/^https?:\/\//i.test(st.url))) continue;
        const dKey = extractStreamDedupeKey(st);
        const existing = dedupedMap.get(dKey);
        if (!existing) {
          dedupedMap.set(dKey, st);
        } else {
          const newSeeds = extractSeederCount(st);
          const oldSeeds = extractSeederCount(existing);
          if (newSeeds > oldSeeds || (newSeeds === oldSeeds && st.behaviorHints?.filename && !existing.behaviorHints?.filename)) {
            dedupedMap.set(dKey, st);
          }
        }
      }
    }
  }
  return { firstErrorStatus, firstErrorMsg };
}

const MAX_SCRAPER_PAYLOAD_BYTES = 2 * 1024 * 1024;
async function readResponseTextWithByteLimit(res, maxBytes = MAX_SCRAPER_PAYLOAD_BYTES) {
  const cl = Number(res.headers?.get?.('content-length') || 0);
  if (cl > maxBytes) {
    try { await res.body?.cancel(); } catch (_) {}
    return null;
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    const parts = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunkLen = value ? value.byteLength : 0;
      totalBytes += chunkLen;
      if (totalBytes > maxBytes) {
        try { await reader.cancel(); } catch (_) {}
        return null;
      }
      if (chunkLen > 0) {
        parts.push(decoder.decode(value, { stream: true }));
      }
    }
    const tail = decoder.decode();
    if (tail) parts.push(tail);
    return parts.join('');
  }
  const txt = await res.text();
  if (Buffer.byteLength(txt, 'utf8') > maxBytes) return null;
  return txt;
}

async function fetchScraperStreams(label, url, timeoutMs = 5200) {
  try {
    const res = await safeFetchNoPrivateRedirects(url, {
      headers: { 'User-Agent': 'Stremio/4.4.168' },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) {
      return { label, status: res.status, ok: false, streams: [], error: `HTTP ${res.status}` };
    }
    const rawText = await readResponseTextWithByteLimit(res, MAX_SCRAPER_PAYLOAD_BYTES);
    if (rawText === null) {
      return { label, status: 413, ok: false, streams: [], error: 'Payload too large' };
    }
    const data = JSON.parse(rawText);
    const list = Array.isArray(data?.streams) ? data.streams : [];
    const tagged = list.map(st => ({ ...st, _sourceScraper: label }));
    return { label, status: res.status, ok: true, streams: tagged, error: null };
  } catch (e) {
    return { label, status: 0, ok: false, streams: [], error: e.message || 'Fetch error' };
  }
}

function shouldFetchInlineSubtitles(subMode = 'all') {
  return subMode === 'signs_only';
}

// Handle Streams Request
async function handleStream(type, id, userConfig = DEFAULT_USER_CONFIG, rootUrl = '', baseUrl = '') {
  if (id.startsWith('tv:')) {
    STATS.tvGuideRequests = (STATS.tvGuideRequests || 0) + 1;
    STATS.drmFreeRequests = (STATS.drmFreeRequests || 0) + 1;
    persistStats();

    const cleanId = id.split(':').slice(0, 2).join(':');
    let foundChannel = EXT_CHANNEL_BY_ID.get(cleanId) || EXT_CHANNEL_BY_ID.get(id) || null;
    let foundRegion = foundChannel?.country || 'GB';

    if (!foundChannel) {
      for (const [rCode, channels] of Object.entries(REGIONAL_CHANNELS)) {
        const match = channels.find(c => c.id === cleanId || c.id === id);
        if (match) {
          foundChannel = match;
          foundRegion = rCode;
          break;
        }
      }
    }

    if (!foundChannel && cleanId.startsWith('tv:ext_')) {
      const extMatch = cleanId.match(/^tv:ext_([a-z]{2})_/);
      const hintRegion = extMatch ? extMatch[1].toUpperCase() : 'ALL';
      await fetchExternalLiveTvChannels(hintRegion);
      foundChannel = EXT_CHANNEL_BY_ID.get(cleanId) || EXT_CHANNEL_BY_ID.get(id) || null;
      if (!foundChannel && hintRegion !== 'ALL') {
        await fetchExternalLiveTvChannels('ALL');
        foundChannel = EXT_CHANNEL_BY_ID.get(cleanId) || EXT_CHANNEL_BY_ID.get(id) || null;
      }
    } else if (foundChannel && !getCache(`tv:merged:${foundRegion}`)) {
      await Promise.race([
        fetchExternalLiveTvChannels(foundRegion),
        new Promise(resolve => setTimeout(resolve, 1200))
      ]);
      foundChannel = EXT_CHANNEL_BY_ID.get(cleanId) || foundChannel;
    }

    if (!foundChannel) return [];

    recordPopularItem('channel', foundChannel.id, foundChannel.name, { logo: foundChannel.logo });

    const candidateUrls = [
      foundChannel.streamUrl,
      foundChannel.backupUrl,
      ...(Array.isArray(foundChannel.backupUrls) ? foundChannel.backupUrls : [])
    ].filter(u => typeof u === 'string' && /^https?:\/\//i.test(u));

    const uniqueUrls = Array.from(new Set(candidateUrls)).slice(0, 5);
    const serverLabels = [
      '🟢 [SERVER 1 • PRIMARY LIVE]',
      '🟡 [SERVER 2 • BACKUP FAILOVER]',
      '🟠 [SERVER 3 • MIRROR FEED]',
      '🔵 [SERVER 4 • ALT NODE]',
      '🟣 [SERVER 5 • ARCHIVE NODE]'
    ];
    const isScheduledSlot = id.includes(':epg_');
    const streams = [];

    for (let idx = 0; idx < uniqueUrls.length; idx++) {
      const u = uniqueUrls[idx];
      const lower = u.toLowerCase();

      if (lower.includes('youtube.com/') || lower.includes('youtu.be/')) {
        let ytVidId = null;
        const vM = u.match(/[?&]v=([a-zA-Z0-9_-]{11})/) || u.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/) || u.match(/youtube\.com\/live\/([a-zA-Z0-9_-]{11})/);
        if (vM) {
          ytVidId = vM[1];
        } else {
          try {
            const ytHtml = await fetch(u, {
              headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
              signal: AbortSignal.timeout(3000)
            }).then(r => r.ok ? r.text() : '');
            const liveM = ytHtml.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
            if (liveM) ytVidId = liveM[1];
          } catch (e) {}
        }
        if (ytVidId) {
          const directYt = await resolveYouTubeDirectStreams(ytVidId);
          for (const ds of directYt) streams.push(ds);
          streams.push({
            name: `🔴 [YOUTUBE LIVE • SERVER ${idx + 1}]\n${foundChannel.name}`,
            title: `Watch YouTube Live broadcast directly in Stremio (DRM-Free)`,
            ytId: ytVidId
          });
          continue;
        }
      }

      if (lower.includes('twitch.tv/')) {
        const twM = u.match(/twitch\.tv\/([a-zA-Z0-9_]+)/i);
        if (twM && twM[1]) {
          const twStreams = await resolveTwitchStreams(`twitch:${twM[1].toLowerCase()}`, userConfig);
          streams.push(...twStreams);
          continue;
        }
      }

      streams.push({
        name: `${serverLabels[idx] || `🔵 [SERVER ${idx + 1}]`}\n${foundChannel.name}`,
        title: isScheduledSlot
          ? `Watch ${foundChannel.name} live stream (DRM-Free • Server ${idx + 1}/${uniqueUrls.length})\n🔔 Program schedule note: if not yet airing, you can watch current live feed.`
          : `Watch live unencrypted broadcast directly in Stremio (DRM-Free • Server ${idx + 1}/${uniqueUrls.length})`,
        url: u,
        behaviorHints: { notWebReady: false }
      });
    }

    return streams;
  }

  if (id.startsWith('drmfree:')) {
    STATS.drmFreeRequests = (STATS.drmFreeRequests || 0) + 1;
    persistStats();

    const foundMovie = DRM_FREE_MOVIES.find(m => m.id === id);
    if (!foundMovie) return [];

    const drmSubs = await Promise.race([
      handleSubtitles('movie', id, '', userConfig, rootUrl, baseUrl).catch(() => []),
      new Promise(resolve => setTimeout(() => resolve([]), 2500))
    ]);
    const drmSubsSlice = Array.isArray(drmSubs) && drmSubs.length > 0 ? drmSubs.slice(0, 30) : null;

    const drmStreams = [
      {
        name: `⚡ [NATIVE DRM-FREE]\n${foundMovie.title} (${foundMovie.year})`,
        title: `100% Legal Public Domain Stream • In-App Playback\nFast CDN • High Quality • No buffering risk`,
        url: foundMovie.streamUrl,
        ...(drmSubsSlice ? { subtitles: drmSubsSlice } : {})
      }
    ];
    if (foundMovie.backupUrl) {
      drmStreams.push({
        name: `📡 [BACKUP MIRROR]\n${foundMovie.title} (${foundMovie.year})`,
        title: `100% Legal Public Domain Secondary CDN • In-App Playback`,
        url: foundMovie.backupUrl,
        ...(drmSubsSlice ? { subtitles: drmSubsSlice } : {})
      });
    }
    drmStreams.push({
      name: `🏛️ [OPEN SOURCE ARCHIVE]\nOfficial Repository`,
      title: `Public Domain repository\n🔗 Opens source portal`,
      externalUrl: foundMovie.sourceUrl
    });
    return drmStreams;
  }

  if (id.startsWith('twitch:')) {
    STATS.twitchRequests = (STATS.twitchRequests || 0) + 1;
    persistStats();
    const twBaseLogin = (!id.startsWith('twitch:vod:') && !id.startsWith('twitch:clip:'))
      ? id.replace(/^twitch:/, '').split(':')[0].toLowerCase()
      : null;
    if (twBaseLogin) {
      recordPopularItem('channel', `twitch:${twBaseLogin}`, `${twBaseLogin} (Twitch)`);
    }
    return await resolveTwitchStreams(id, userConfig);
  }

  if (id.startsWith('yt:') || (type === 'channel' && !id.startsWith('tv:') && !id.startsWith('twitch:'))) {
    const rawYt = id.replace(/^yt:/, '');
    const prefLang = userConfig?.prefLang || 'en';
    if (rawYt.startsWith('channel:')) {
      const chMeta = await fetchYouTubeChannelMeta(id, userConfig);
      const firstVid = chMeta?.videos?.[0]?.id?.replace(/^yt:/, '');
      if (firstVid) {
        const directStreams = await resolveYouTubeDirectStreams(firstVid);
        const ytSubsRaw = getCache(`yt:subs:${firstVid}`) || [];
        const ytSubs = sortSubtitlesByPrefLang(ytSubsRaw, prefLang).slice(0, 20);
        return [
          ...directStreams.map(ds => ytSubs.length > 0 ? { ...ds, subtitles: ytSubs } : ds),
          {
            name: '▶️ [STREMIO PLAYER]\nYouTube Native Stream',
            title: `${chMeta.videos[0].title} — Watch directly inside Stremio`,
            ytId: firstVid,
            ...(ytSubs.length > 0 ? { subtitles: ytSubs } : {})
          },
          {
            name: '🔴 [YOUTUBE • BYOA]\nOpen Creator Channel',
            externalUrl: `https://www.youtube.com/watch?v=${firstVid}`
          }
        ];
      }
      return [];
    }

    const directStreams = await resolveYouTubeDirectStreams(rawYt);
    const ytSubsRaw = getCache(`yt:subs:${rawYt}`) || [];
    const ytSubs = sortSubtitlesByPrefLang(ytSubsRaw, prefLang).slice(0, 20);
    return [
      ...directStreams.map(ds => ytSubs.length > 0 ? { ...ds, subtitles: ytSubs } : ds),
      {
        name: '▶️ [STREMIO PLAYER]\nYouTube Native Stream',
        title: 'Watch directly inside Stremio (DRM-Free)',
        ytId: rawYt,
        ...(ytSubs.length > 0 ? { subtitles: ytSubs } : {})
      },
      {
        name: '🔴 [YOUTUBE • BYOA]\nOfficial YouTube App',
        title: 'Watch on YouTube with your account (likes, comments, subscriptions)\n🔗 Opens YouTube',
        externalUrl: `https://www.youtube.com/watch?v=${rawYt}`
      }
    ];
  }

  const region = userConfig.region || 'GB';
  const prefLang = userConfig.prefLang || 'en';
  const dubPref = userConfig.dubPref || 'dub_or_orig';
  const maxQuality = userConfig.maxQuality || 'any';
  const subMode = userConfig.subMode || 'all';
  const rdKey = userConfig.realDebrid ? crypto.createHash('sha256').update(userConfig.realDebrid).digest('hex').slice(0, 12) : 'none';
  const cacheKey = `stream:v14:${type}:${id}:${region}:${userConfig.upstream}:${userConfig.hideRisk}:${rdKey}:${prefLang}:${dubPref}:${maxQuality}:${subMode}`;
  const baseLookupId = id.startsWith('tt') ? id.split(':')[0] : (id.startsWith('tmdb:') ? `tmdb:${id.replace('tmdb:', '').split(':')[0]}` : id);
  const cachedTitleInfo = ID_TITLE_CACHE.get(baseLookupId);
  const cached = getCache(cacheKey);
  if (cached) {
    if (cachedTitleInfo) {
      recordPopularItem(type === 'movie' ? 'movie' : 'series', cachedTitleInfo.id, cachedTitleInfo.title, { poster: cachedTitleInfo.poster });
    }
    return cached;
  }

  try {
    let imdbTarget = id;
    let tmdbTargetId = null;
    let targetTitle = '';
    let targetYear = 0;
    let targetReleaseDate = '';

    if (id.startsWith('tmdb:')) {
      if (type === 'movie') {
        tmdbTargetId = id.replace('tmdb:', '');
        const movieData = await fetchTmdb(`/movie/${tmdbTargetId}`, { append_to_response: 'external_ids' });
        imdbTarget = movieData.external_ids?.imdb_id || movieData.imdb_id;
        targetTitle = movieData.title || '';
        targetReleaseDate = movieData.release_date || '';
        targetYear = targetReleaseDate ? parseInt(targetReleaseDate.slice(0, 4), 10) : 0;
      } else {
        const parts = id.replace('tmdb:', '').split(':');
        tmdbTargetId = parts[0];
        const season = parts[1];
        const ep = parts[2];
        const tvData = await fetchTmdb(`/tv/${tmdbTargetId}`, { append_to_response: 'external_ids' });
        const showImdb = tvData.external_ids?.imdb_id;
        targetTitle = tvData.name || '';
        targetReleaseDate = tvData.first_air_date || '';
        if (showImdb && season && ep) {
          imdbTarget = `${showImdb}:${season}:${ep}`;
        } else {
          imdbTarget = showImdb;
        }
      }
    } else if (id.startsWith('tt')) {
      const imdbBase = id.split(':')[0];
      const findRes = await fetchTmdb(`/find/${imdbBase}`, { external_source: 'imdb_id' });
      const match = (type === 'movie') ? findRes?.movie_results?.[0] : findRes?.tv_results?.[0];
      if (match) {
        tmdbTargetId = String(match.id);
        targetTitle = match.title || match.name || '';
        if (type === 'movie' && match.release_date) {
          targetReleaseDate = match.release_date;
          targetYear = parseInt(match.release_date.slice(0, 4), 10) || 0;
        } else if (type === 'series' && match.first_air_date) {
          targetReleaseDate = match.first_air_date;
        }
      }
    }

    if (targetTitle) {
      const canonId = id.startsWith('tt')
        ? id.split(':')[0]
        : (imdbTarget ? String(imdbTarget).split(':')[0] : `tmdb:${tmdbTargetId}`);
      const itemInfo = { id: canonId, title: targetTitle, type: type === 'movie' ? 'movie' : 'series' };
      ID_TITLE_CACHE.set(baseLookupId, itemInfo);
      if (canonId) ID_TITLE_CACHE.set(canonId, itemInfo);
      recordPopularItem(type === 'movie' ? 'movie' : 'series', canonId, targetTitle);
    }

    const epNumsMatch = (type === 'series') ? String(imdbTarget || id || '').match(/:(\d+):(\d+)$/) : null;
    const checkSeason = epNumsMatch ? parseInt(epNumsMatch[1], 10) : 0;
    const checkEpisode = epNumsMatch ? parseInt(epNumsMatch[2], 10) : 0;

    // 1. Fetch BYOA Streams & Official Trailer (plus TMDb episode air_date check in parallel for series)
    const shouldCheckEpAirDate = type === 'series' && tmdbTargetId && checkSeason > 0 && checkEpisode > 0 && !isUnreleasedDate(targetReleaseDate, Date.now(), 24);
    const [byoaStreams, epData] = await Promise.all([
      tmdbTargetId ? fetchByoaStreams(type, tmdbTargetId, targetTitle || 'Title', getTmdbRegion(region)) : Promise.resolve([]),
      shouldCheckEpAirDate ? fetchTmdb(`/tv/${tmdbTargetId}/season/${checkSeason}/episode/${checkEpisode}`).catch(() => null) : Promise.resolve(null)
    ]);

    if (!imdbTarget) return byoaStreams;

    if (type === 'movie' && isUnreleasedMovieDate(targetReleaseDate)) {
      const notice = {
        name: `⏳ [NOT YET RELEASED]\nComing ${targetReleaseDate}`,
        title: `${targetTitle || 'This movie'} releases on ${targetReleaseDate}.\nFake pre-release torrents & trailer rips are hidden automatically — real streams will appear once verified releases drop.`,
        behaviorHints: { notWebReady: true }
      };
      if (/^tt\d+$/i.test(String(imdbTarget || ''))) {
        notice.externalUrl = `https://www.imdb.com/title/${imdbTarget}/`;
      }
      return [...byoaStreams, notice];
    }

    if (type === 'series') {
      const epAirDate = epData?.air_date || '';
      const epTitle = epData?.name || '';
      const isEpUnreleased = epAirDate
        ? isUnreleasedDate(epAirDate, Date.now(), 24)
        : isUnreleasedDate(targetReleaseDate, Date.now(), 24);
      if (isEpUnreleased) {
        const scheduledDate = epAirDate || targetReleaseDate;
        const epLabel = (checkSeason > 0 && checkEpisode > 0)
          ? `S${String(checkSeason).padStart(2, '0')}E${String(checkEpisode).padStart(2, '0')}`
          : '';
        const imdbBase = String(imdbTarget || '').split(':')[0];
        const notice = {
          name: `⏳ [NOT YET AIRED]\n${epLabel ? `${epLabel} • ` : ''}Airs ${scheduledDate}`,
          title: `${targetTitle || 'This series'}${epLabel ? ` ${epLabel}` : ''}${epTitle ? ` ("${epTitle}")` : ''} is scheduled to air on ${scheduledDate}.\nFake pre-release torrents & trailer rips are hidden automatically — real streams will appear once it airs.`,
          behaviorHints: { notWebReady: true }
        };
        if (/^tt\d+$/i.test(imdbBase)) {
          notice.externalUrl = `https://www.imdb.com/title/${imdbBase}/`;
        }
        return [...byoaStreams, notice];
      }
    }

    let scraperBase = (userConfig.upstream || APP_CONFIG.upstreamScraper || 'https://torrentio.strem.fun').replace(/\/$/, '');
    const activeRdToken = (userConfig.realDebrid || '').trim();

    if (activeRdToken && !scraperBase.includes('realdebrid=')) {
      if (scraperBase === 'https://torrentio.strem.fun') {
        scraperBase = `https://torrentio.strem.fun/realdebrid=${encodeURIComponent(activeRdToken)}`;
      } else if (scraperBase.startsWith('https://torrentio.strem.fun/')) {
        scraperBase = `${scraperBase}|realdebrid=${encodeURIComponent(activeRdToken)}`;
      } else {
        scraperBase = `${scraperBase}/realdebrid=${encodeURIComponent(activeRdToken)}`;
      }
    }

    const inlineSubPromise = shouldFetchInlineSubtitles(subMode)
      ? Promise.race([
          handleSubtitles(type, imdbTarget, '', userConfig, rootUrl, baseUrl).catch(() => []),
          new Promise(resolve => setTimeout(() => resolve([]), 2800))
        ])
      : Promise.resolve([]);

    const dedupedMap = new Map();
    const wave1Targets = [];
    const activeDubPref = (userConfig && userConfig.dubPref) ? userConfig.dubPref : 'dub_or_orig';
    const cometBasePayload = (debridService, debridApiKey, cachedOnly) => encodeBase64Json({
      maxResultsPerResolution: 5,
      maxSize: 0,
      cachedOnly,
      removeTrash: true,
      resultFormat: ['all'],
      debridService,
      debridApiKey,
      debridStreamProxyPassword: '',
      languages: { required: [], exclude: [], preferred: [prefLang === 'any' ? 'en' : prefLang] },
      resolutions: {},
      options: { remove_ranks_under: -10000000000, allow_english_in_languages: false, remove_unknown_languages: false }
    });
    const stRdB64 = activeRdToken ? encodeBase64Json({ stores: [{ c: 'rd', t: activeRdToken }] }) : '';
    const cometRdB64 = activeRdToken ? cometBasePayload('realdebrid', activeRdToken, true) : '';
    const stP2pB64 = !activeRdToken ? encodeBase64Json({ stores: [{ c: 'p2p', t: '' }] }) : '';
    const cometP2pB64 = !activeRdToken ? cometBasePayload('torrent', '', false) : '';

    if (activeRdToken) {
      // Real-Debrid Mode Wave 1: 6 independent non-ElfHosted scrapers (avoid ElfHosted slate/IP-lock links)
      const meteorRdB64 = encodeBase64UrlJson({
        debridService: 'realdebrid',
        debridApiKey: activeRdToken
      });
      wave1Targets.push(fetchScraperStreams(
        'Meteor RD',
        `https://meteorfortheweebs.midnightignite.me/${meteorRdB64}/stream/${type}/${imdbTarget}.json`,
        5500
      ));

      const primaryUrl = `${scraperBase}/stream/${type}/${imdbTarget}.json`;
      wave1Targets.push(fetchScraperStreams('Torrentio RD', primaryUrl, 4500));

      const tdbRdB64 = encodeBase64Json({ realdebrid: activeRdToken });
      wave1Targets.push(fetchScraperStreams(
        'TorrentsDB RD',
        `https://torrentsdb.com/${tdbRdB64}/stream/${type}/${imdbTarget}.json`,
        5000
      ));

      wave1Targets.push(fetchScraperStreams(
        'Peerflix RD',
        `https://addon.peerflix.mov/realdebrid=${encodeURIComponent(activeRdToken)}/stream/${type}/${imdbTarget}.json`,
        5000
      ));

      wave1Targets.push(fetchScraperStreams(
        'Comet Fast RD',
        `https://comet.feels.legal/${cometRdB64}/stream/${type}/${imdbTarget}.json`,
        5000
      ));

      wave1Targets.push(fetchScraperStreams(
        'StremThru Torz Direct RD',
        `https://stremthru.13377001.xyz/stremio/torz/${stRdB64}/stream/${type}/${imdbTarget}.json`,
        5000
      ));
    } else {
      // Free Tokenless Mode Wave 1: 7 independent non-ElfHosted P2P scrapers
      wave1Targets.push(fetchScraperStreams(
        'Torrentio',
        `${scraperBase}/stream/${type}/${imdbTarget}.json`,
        5000
      ));

      wave1Targets.push(fetchScraperStreams(
        'TorrentClaw',
        `https://torrentclaw.com/api/stremio/stream/${type}/${imdbTarget}.json`,
        5000
      ));

      wave1Targets.push(fetchScraperStreams(
        'TorrentsDB',
        `https://torrentsdb.com/stream/${type}/${imdbTarget}.json`,
        5000
      ));

      wave1Targets.push(fetchScraperStreams(
        'Peerflix',
        `https://addon.peerflix.mov/stream/${type}/${imdbTarget}.json`,
        5000
      ));

      wave1Targets.push(fetchScraperStreams(
        'Meteor P2P',
        `https://meteorfortheweebs.midnightignite.me/stream/${type}/${imdbTarget}.json`,
        5000
      ));

      wave1Targets.push(fetchScraperStreams(
        'StremThru Torz Direct',
        `https://stremthru.13377001.xyz/stremio/torz/${stP2pB64}/stream/${type}/${imdbTarget}.json`,
        5000
      ));

      wave1Targets.push(fetchScraperStreams(
        'Comet Fast',
        `https://comet.feels.legal/${cometP2pB64}/stream/${type}/${imdbTarget}.json`,
        5000
      ));
    }

    const wave1Settled = await Promise.allSettled(wave1Targets);
    let { firstErrorStatus, firstErrorMsg } = mergeScraperResults(wave1Settled, activeRdToken, dedupedMap);

    let wave1PrefMatches = 0;
    if (prefLang !== 'any' && prefLang !== 'en') {
      for (const st of dedupedMap.values()) {
        const txt = `${st.name || ''} ${st.title || ''} ${st.description || ''} ${st.behaviorHints?.filename || ''}`;
        if (analyzeStreamLanguageAndDub(txt, prefLang, activeDubPref).hasPrefMatch) {
          wave1PrefMatches++;
        }
      }
    }

    // Wave 2 Conditional Backup: invoke extra ElfHosted endpoints if Wave 1 returned < 8 unique streams or < 3 preferred non-English matches
    if (dedupedMap.size < 8 || (prefLang !== 'any' && prefLang !== 'en' && wave1PrefMatches < 3)) {
      const wave2Targets = [];
      if (activeRdToken) {
        wave2Targets.push(fetchScraperStreams(
          'StremThru Torz RD',
          `https://stremthru.elfhosted.com/stremio/torz/${stRdB64}/stream/${type}/${imdbTarget}.json`,
          5000
        ));

        wave2Targets.push(fetchScraperStreams(
          'Comet RD',
          `https://comet.elfhosted.com/${cometRdB64}/stream/${type}/${imdbTarget}.json`,
          5000
        ));

        const jackettioRdB64 = encodeBase64Json({
          maxTorrents: 8,
          priotizePackQuality: true,
          excludeKeywords: [],
          debridId: 'realdebrid',
          debridApiKey: activeRdToken,
          hideUncached: true,
          sortCached: [['quality', true], ['size', true]],
          sortUncached: [['seeders', true]],
          forceCacheNextEpisode: false,
          priotizeLanguages: [prefLang === 'any' ? 'english' : (getLanguageProfile(prefLang)?.label?.toLowerCase() || 'english')],
          indexerTimeoutSec: 5,
          metaLanguage: '',
          enableMediaFlow: false,
          qualities: [0, 720, 1080, 2160]
        });
        wave2Targets.push(fetchScraperStreams(
          'Jackettio RD',
          `https://jackettio.elfhosted.com/${jackettioRdB64}/stream/${type}/${imdbTarget}.json`,
          5000
        ));
      } else {
        wave2Targets.push(fetchScraperStreams(
          'StremThru Torz',
          `https://stremthru.elfhosted.com/stremio/torz/${stP2pB64}/stream/${type}/${imdbTarget}.json`,
          5000
        ));
      }

      const wave2Settled = await Promise.allSettled(wave2Targets);
      const w2Err = mergeScraperResults(wave2Settled, activeRdToken, dedupedMap);
      if (firstErrorStatus === null && w2Err.firstErrorStatus !== null) {
        firstErrorStatus = w2Err.firstErrorStatus;
        firstErrorMsg = w2Err.firstErrorMsg;
      }
    }

    let rawStreams = Array.from(dedupedMap.values()).filter(st => !isJunkOrBonusFile(st, targetTitle));

    // When cached RD+ instant streams are available, drop uncached RD cloud-download torrents
    // (uncached links almost always resolve to downloading.mp4, rate_limited.mp4, or dead slates).
    if (activeRdToken) {
      const cachedOnly = rawStreams.filter(st => isCachedRdEntry(st));
      if (cachedOnly.length >= 3) {
        rawStreams = cachedOnly;
      }
    }

    // Fail-closed episode filter on series requests (e.g. drop [7x23] showing up in 1x1)
    const epMatch = String(imdbTarget || id || '').match(/:(\d+):(\d+)$/);
    if (type === 'series' && epMatch) {
      const reqSeason = parseInt(epMatch[1], 10);
      const reqEpisode = parseInt(epMatch[2], 10);
      const epFiltered = rawStreams.filter(st => doesStreamMatchSeriesEpisode(st, reqSeason, reqEpisode));
      if (epFiltered.length < rawStreams.length) {
        console.log(`[StreamFilter] Dropped ${rawStreams.length - epFiltered.length} mismatched episode stream(s) for ${imdbTarget || id}`);
      }
      rawStreams = epFiltered;
    } else if (type === 'movie' && targetYear > 0) {
      const yearFiltered = rawStreams.filter(st => doesStreamMatchMovieYear(st, targetYear));
      if (yearFiltered.length < rawStreams.length) {
        console.log(`[StreamFilter] Dropped ${rawStreams.length - yearFiltered.length} mismatched year stream(s) for ${targetTitle} (${targetYear})`);
      }
      rawStreams = yearFiltered;
    }

    UPSTREAM_HEALTH.at = new Date().toISOString();
    if (rawStreams.length > 0) {
      UPSTREAM_HEALTH.lastStatus = 200;
      UPSTREAM_HEALTH.lastStreams = rawStreams.length;
      UPSTREAM_HEALTH.lastError = null;
    } else if (firstErrorStatus !== null) {
      UPSTREAM_HEALTH.lastStatus = firstErrorStatus;
      UPSTREAM_HEALTH.lastStreams = 0;
      UPSTREAM_HEALTH.lastError = firstErrorMsg;
    }

    // Intentional pre-filter cap of 100 (documented on preFilterStreamsForRanking above)
    rawStreams = preFilterStreamsForRanking(rawStreams, prefLang, 100);
    let rankedStreams = optimizeAndRankStreams(rawStreams, userConfig, type, id);
    if (activeRdToken && rankedStreams.length > 0) {
      // Live-probe top 12 RD links to strip dead/copyright-removed slate.elfhosted.com & downloading.mp4 videos
      rankedStreams = await verifyTopRdStreams(rankedStreams, 12);
    }
    const optimized = rankedStreams.slice(0, 35);
    const resolvedSubs = await inlineSubPromise;
    // Only attach verified Signs & Forced tracks inline so Stremio still uses its hash/filename-matched
    // /subtitles/:type/:id/:extra.json request for synced full-dialogue tracks.
    const signsInlineOnly = Array.isArray(resolvedSubs)
      ? resolvedSubs.filter(s => s && typeof s.id === 'string' && s.id.startsWith('nk_signs_'))
      : [];
    const inlineSubsSlice = signsInlineOnly.length > 0
      ? signsInlineOnly.slice(0, 10)
      : null;

    const optimizedWithSubs = inlineSubsSlice
      ? optimized.map((st, idx) => (idx < 12 && (st.url || st.infoHash || st.ytId) && !st.subtitles)
          ? { ...st, subtitles: inlineSubsSlice }
          : st)
      : optimized;

    const combined = [...byoaStreams, ...optimizedWithSubs];
    if (optimized.length > 0) {
      setCache(cacheKey, combined, 600);
    }
    return combined;
  } catch (e) {
    console.error(`Stream lookup error for ${type}/${id}:`, e.message);
    return [];
  }
}

// -------------------------------------------------------------
// SUBTITLES HANDLER (NightKnight Universal Multi-Language & Signs/Forced Subtitles)
// Resolves clean UTF-8 SRT subtitles across 80+ languages + dedicated Signs & Forced tracks.
// -------------------------------------------------------------
function parseAssTimeToMs(ts) {
  const m = String(ts || '').trim().match(/^(\d+):(\d{1,2}):(\d{1,2})[.:](\d{1,3})$/);
  if (!m) return -1;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const sec = parseInt(m[3], 10);
  const frac = m[4].padEnd(3, '0').slice(0, 3);
  return ((h * 3600) + (min * 60) + sec) * 1000 + parseInt(frac, 10);
}

function formatMsToSrtTime(ms) {
  const safe = Math.max(0, ms);
  const h = Math.floor(safe / 3600000);
  const m = Math.floor((safe % 3600000) / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const rem = safe % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(rem).padStart(3, '0')}`;
}

function extractSignsSrtFromAss(rawText) {
  if (!rawText || typeof rawText !== 'string') return '';
  if (!/\[Events\]/i.test(rawText) || !/^Dialogue:/im.test(rawText)) {
    return '';
  }

  const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  let inEvents = false;
  let startIdx = 1;
  let endIdx = 2;
  let styleIdx = 3;
  let nameIdx = 4;
  let textIdx = 9;
  const rows = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^\[(.+)\]$/.test(trimmed)) {
      inEvents = /^\[Events\]$/i.test(trimmed);
      continue;
    }
    if (!inEvents) continue;

    if (/^Format:/i.test(trimmed)) {
      const cols = trimmed.slice(7).split(',').map(c => c.trim().toLowerCase());
      const findCol = (...names) => {
        for (const n of names) {
          const idx = cols.indexOf(n);
          if (idx !== -1) return idx;
        }
        return -1;
      };
      const sI = findCol('start'); if (sI !== -1) startIdx = sI;
      const eI = findCol('end'); if (eI !== -1) endIdx = eI;
      const stI = findCol('style'); if (stI !== -1) styleIdx = stI;
      const nI = findCol('name', 'actor'); if (nI !== -1) nameIdx = nI;
      const tI = findCol('text'); if (tI !== -1) textIdx = tI;
      continue;
    }

    if (/^Dialogue:/i.test(trimmed)) {
      const body = trimmed.slice(9).trimStart();
      const parts = [];
      let pos = 0;
      let count = 0;
      while (count < textIdx) {
        const comma = body.indexOf(',', pos);
        if (comma === -1) break;
        parts.push(body.slice(pos, comma).trim());
        pos = comma + 1;
        count++;
      }
      parts.push(body.slice(pos));
      if (parts.length > textIdx) {
        rows.push({
          start: parts[startIdx] || '',
          end: parts[endIdx] || '',
          style: (parts[styleIdx] || '').trim(),
          actor: (parts[nameIdx] || '').trim(),
          rawSubText: parts[textIdx] || ''
        });
      }
    }
  }

  if (rows.length === 0) return '';

  const SIGN_OR_SONG_RE = /(?:^|[\s_\-\/])(?:sign|signs|title|ep(?:isode)?[\s_-]*title|next[\s_-]*ep(?:isode)?|preview|caption|captions|note|notes|tl[\s_-]*note|screen|card|eyecatch|insert|insert[\s_-]*song|board|label|letter|paper|news|book|op|ed|opening|ending|song|songs|lyric|lyrics|karaoke|romaji|kanji|kfx|theme|chant|anthem|chorus|verse|forced|foreign|typeset|ts|credits|staff|logo|banner|hud|status|skill|menu|map)(?:$|[\s_\-\/\d])/i;
  const SPOKEN_STYLE_RE = /(?:^|[\s_\-\/])(?:default|dialogue|dialog|main|speech|italics?|overlap|flashback|narrat(?:or|ion)?|thought|thoughts|internal|monologue|whisper|offscreen|os|top|bottom|low|secondary|alt|subtitle|sub|voiceover|vo|crowd|chatter|bg|eng|english)(?:$|[\s_\-\/\d])/i;

  const styleCounts = new Map();
  for (const r of rows) {
    const k = r.style.toLowerCase();
    styleCounts.set(k, (styleCounts.get(k) || 0) + 1);
  }

  const totalRows = rows.length;
  const dominantSpokenStyles = new Set();
  if (totalRows >= 40) {
    for (const [st, cnt] of styleCounts.entries()) {
      if (cnt / totalRows >= 0.25 && !SIGN_OR_SONG_RE.test(st)) {
        dominantSpokenStyles.add(st);
      }
    }
  }

  const isSpoken = (style) => {
    const k = style.toLowerCase();
    if (!k) return true;
    if (SIGN_OR_SONG_RE.test(style)) return false;
    return SPOKEN_STYLE_RE.test(style) || dominantSpokenStyles.has(k);
  };

  const hasSpoken = totalRows >= 80 || rows.some(r => isSpoken(r.style));
  const cues = [];

  for (const r of rows) {
    // Always skip vector drawing geometry cues ({\p1...})
    if (/\{[^}]*\\p[1-9]\d*(?:\\|\}|\s|$)/i.test(r.rawSubText)) continue;

    if (hasSpoken) {
      const explicitSign = SIGN_OR_SONG_RE.test(r.style) || SIGN_OR_SONG_RE.test(r.actor);
      const nonSpokenStyle = Boolean(r.style) && !isSpoken(r.style);
      const hasPosPin = /\{[^}]*(?:\\pos\(|\\move\()/i.test(r.rawSubText);
      if (!explicitSign && !nonSpokenStyle && !hasPosPin) continue;
    }

    const startMs = parseAssTimeToMs(r.start);
    const endMs = parseAssTimeToMs(r.end);
    if (startMs < 0 || endMs <= startMs) continue;

    const cleanText = r.rawSubText
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\\h/g, ' ')
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean)
      .join('\n')
      .trim();

    if (!cleanText) continue;
    cues.push({ startMs, endMs, text: cleanText });
  }

  if (cues.length === 0) return '';

  cues.sort((a, b) => (a.startMs - b.startMs) || (a.endMs - b.endMs));
  const merged = [];
  for (const c of cues) {
    const prev = merged.find(m => m.text === c.text && c.startMs <= m.endMs + 300 && c.startMs >= m.startMs - 50);
    if (prev) {
      prev.endMs = Math.max(prev.endMs, c.endMs);
    } else {
      merged.push({ ...c });
    }
  }

  return merged
    .map((c, i) => `${i + 1}\n${formatMsToSrtTime(c.startMs)} --> ${formatMsToSrtTime(c.endMs)}\n${c.text}\n`)
    .join('\n');
}

async function fetchAndExtractAssSigns(subFileId, timeoutMs = 4500) {
  const cacheKey = `subsigns:v2:${subFileId}`;
  const cached = getCache(cacheKey);
  if (typeof cached === 'string') return cached;

  // Fetch raw file WITHOUT subencoding-stremio-utf8 so subs5 preserves ASS styles/events
  const sourceSubUrl = `https://subs5.strem.io/en/download/src-api/file/${subFileId}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const subRes = await fetch(sourceSubUrl, {
      headers: { 'User-Agent': 'Stremio/4.4.168' },
      signal: ctrl.signal
    });
    if (!subRes.ok) return null;
    const buf = Buffer.from(await subRes.arrayBuffer());
    let rawSubText = '';
    if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
      rawSubText = zlib.gunzipSync(buf).toString('utf-8');
    } else {
      rawSubText = buf.toString('utf-8');
    }
    const signsSrt = extractSignsSrtFromAss(rawSubText);
    setCache(cacheKey, signsSrt, 3600);
    return signsSrt;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseSubtitleExtra(extraStr = '') {
  const out = { videoHash: '', videoSize: '', filename: '', encodedExtra: '' };
  if (!extraStr || typeof extraStr !== 'string') return out;
  const encodedParts = [];
  for (const part of extraStr.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (!k) continue;
    encodedParts.push(`${k}=${encodeURIComponent(v)}`);
    const kl = k.toLowerCase();
    if (kl === 'videohash') out.videoHash = v;
    else if (kl === 'videosize') out.videoSize = v;
    else if (kl === 'filename') out.filename = v;
  }
  out.encodedExtra = encodedParts.join('&');
  return out;
}

function computeSubtitleSyncScore(subFileName = '', streamFilename = '') {
  if (!subFileName || !streamFilename) return 0;
  const sub = String(subFileName).toLowerCase();
  const strm = String(streamFilename).toLowerCase();

  const detectSource = (s) => {
    if (/\b(?:bluray|blu-ray|bdrip|bdremux|remux|bd)\b/i.test(s)) return 'bluray';
    if (/\b(?:web-?dl|webrip|web|amzn|amazon|nf|netflix|atvp|dsnp|hmax|cr|crunchyroll|hidive|funi)\b/i.test(s)) return 'web';
    if (/\bhdtv\b/i.test(s)) return 'hdtv';
    if (/\b(?:dvd|dvdrip)\b/i.test(s)) return 'dvd';
    return '';
  };

  let score = 0;
  const subSrc = detectSource(sub);
  const strmSrc = detectSource(strm);
  if (subSrc && strmSrc) {
    if (subSrc === strmSrc) score += 40;
    else if ((strmSrc === 'bluray' || strmSrc === 'web') && subSrc === 'dvd') score -= 35;
    else if (strmSrc === 'dvd' && (subSrc === 'bluray' || subSrc === 'web')) score -= 20;
  }

  const STOPWORDS = new Set(['mkv', 'mp4', 'avi', 'srt', 'ass', 'ssa', 'sub', 'eng', 'english', 'multi', '1080p', '720p', '2160p', '480p', 'x264', 'x265', 'h264', 'h265', 'hevc', 'avc', 'aac', 'ddp', 'dd5', 'dts', 'flac', '10bit', 'the', 'and', 'for', 'with', 'dual', 'audio', 'subs', 'subtitles']);
  const KNOWN_GROUPS = new Set(['amzn', 'nf', 'cr', 'judas', 'erai', 'subsplease', 'horriblesubs', 'golumpa', 'cleo', 'ntb', 'flux', 'ggez', 'glhf', 'topaz', 'addic7ed', 'nogrp', 'atvp', 'dsnp', 'hmax', 'hidive', 'funi']);
  const extractTokens = (s) => s.replace(/\.[a-z0-9]{2,4}$/i, '').split(/[^a-z0-9]+/i).map(t => t.toLowerCase()).filter(t => t.length >= 3 && !STOPWORDS.has(t));

  const subTokens = new Set(extractTokens(sub));
  const strmTokens = new Set(extractTokens(strm));
  const subGroupMatch = sub.replace(/\.(?:srt|ass|ssa|sub)$/i, '').match(/-([a-z0-9]{2,})$/i);
  const strmGroupMatch = strm.replace(/\.(?:mkv|mp4|avi)$/i, '').match(/-([a-z0-9]{2,})$/i);
  const subFinalGroup = subGroupMatch ? subGroupMatch[1].toLowerCase() : '';
  const strmFinalGroup = strmGroupMatch ? strmGroupMatch[1].toLowerCase() : '';

  let groupMatched = Boolean(subFinalGroup && strmFinalGroup && subFinalGroup === strmFinalGroup);
  if (!groupMatched) {
    for (const g of KNOWN_GROUPS) {
      if (subTokens.has(g) && strmTokens.has(g)) {
        groupMatched = true;
        break;
      }
    }
  }
  if (groupMatched) score += 25;

  const detectRes = (s) => {
    if (/\b(?:2160p|4k)\b/i.test(s)) return '2160p';
    if (/\b1080p\b/i.test(s)) return '1080p';
    if (/\b720p\b/i.test(s)) return '720p';
    return '';
  };
  const subRes = detectRes(sub);
  const strmRes = detectRes(strm);
  if (subRes && strmRes && subRes === strmRes) {
    score += 10;
  }

  return score;
}

function sortSubtitlesByPrefLang(subs = [], prefLang = 'en') {
  if (!Array.isArray(subs) || subs.length === 0) return [];
  const cleanPref = isValidPrefLang(prefLang) ? prefLang : 'en';
  const prefCodes = getLanguageProfile(cleanPref)?.subCodes || [];
  const enCodes = LANGUAGE_PROFILES.en.subCodes;

  const ranked = subs.map((sub, idx) => {
    const lc = String(sub.lang || '').toLowerCase();
    const isPref = cleanPref !== 'any' && prefCodes.includes(lc);
    const isEn = enCodes.includes(lc);
    const tier = isPref ? 3 : (isEn ? 2 : 1);
    const hashBoost = sub._hashMatch ? 1 : 0;
    const syncScore = Number(sub._syncScore || 0);
    const downloads = Number(sub._downloads || 0);
    return { sub, idx, tier, hashBoost, syncScore, downloads };
  });

  ranked.sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier;
    if (b.hashBoost !== a.hashBoost) return b.hashBoost - a.hashBoost;
    if (b.syncScore !== a.syncScore) return b.syncScore - a.syncScore;
    if (b.downloads !== a.downloads) return b.downloads - a.downloads;
    return a.idx - b.idx;
  });

  return ranked.map(({ sub }) => {
    const { _hashMatch, _syncScore, _downloads, _fileId, _foreignOnly, _subFormat, _fileName, _isSignsNamed, _isAssConverted, ...clean } = sub;
    return clean;
  });
}

async function resolveDrmFreeImdb(drmId) {
  if (DRM_FREE_IMDB_MAP[drmId]) return DRM_FREE_IMDB_MAP[drmId];
  const foundMovie = DRM_FREE_MOVIES.find(m => m.id === drmId);
  if (!foundMovie) return null;
  const posterMatch = String(foundMovie.poster || '').match(/\/(tt\d+)\//);
  if (posterMatch) return posterMatch[1];
  try {
    const searchRes = await fetchTmdb('/search/movie', {
      query: foundMovie.title,
      year: foundMovie.year
    });
    const firstHit = searchRes?.results?.[0];
    if (firstHit?.id) {
      const mData = await fetchTmdb(`/movie/${firstHit.id}`, { append_to_response: 'external_ids' });
      return mData.external_ids?.imdb_id || mData.imdb_id || null;
    }
  } catch (e) {}
  return null;
}

async function fetchOpenSubtitlesV3(url, isHashMatch = false, filename = '') {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Stremio/4.4.168' },
      signal: AbortSignal.timeout(4500)
    });
    if (!res.ok) return [];
    const data = await res.json();
    const subs = Array.isArray(data?.subtitles) ? data.subtitles : [];
    return subs
      .filter(s => s && s.url)
      .map(s => {
        const subMetaStr = [s.subtitleFileName, s.movieReleaseName, s.releaseGroup, s.releaseFormat].filter(Boolean).join(' ');
        const exactHash = Boolean(isHashMatch && (!s.m || s.m === 'h'));
        return {
          url: s.url,
          lang: s.lang || 'eng',
          _hashMatch: exactHash,
          _syncScore: filename ? computeSubtitleSyncScore(subMetaStr, filename) : 0,
          _fileName: subMetaStr,
          _downloads: 0
        };
      });
  } catch (e) {
    return [];
  }
}

async function fetchOpenSubtitlesRest(type, cleanId, osLangCode = '', videoHash = '', videoSize = '') {
  try {
    const parts = cleanId.split(':');
    const imdbBase = parts[0];
    const imdbDigits = imdbBase.replace(/^tt/i, '');
    const reqSeason = parts[1] ? parseInt(parts[1], 10) : 0;
    const reqEpisode = parts[2] ? parseInt(parts[2], 10) : 0;
    const hasHash = Boolean(videoHash && /^[a-f0-9]{16}$/i.test(videoHash));
    if (!hasHash && !/^\d+$/.test(imdbDigits)) return [];

    let apiUrl = `https://rest.opensubtitles.org/search`;
    if (hasHash) {
      if (videoSize && /^\d+$/.test(videoSize)) {
        apiUrl += `/moviebytesize-${videoSize}`;
      }
      apiUrl += `/moviehash-${videoHash.toLowerCase()}`;
    } else if (type === 'series' && parts[1] && parts[2]) {
      apiUrl += `/episode-${parts[2]}/imdbid-${imdbDigits}/season-${parts[1]}`;
    } else {
      apiUrl += `/imdbid-${imdbDigits}`;
    }
    if (osLangCode) {
      apiUrl += `/sublanguageid-${encodeURIComponent(osLangCode)}`;
    }

    const res = await fetch(apiUrl, {
      headers: { 'X-User-Agent': 'TemporaryUserAgent' },
      signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];

    return data
      .filter(item => {
        if (!item || !item.IDSubtitleFile) return false;
        if (type === 'series' && reqSeason > 0 && reqEpisode > 0) {
          const sNum = Number(item.SeriesSeason || 0);
          const eNum = Number(item.SeriesEpisode || 0);
          if (sNum > 0 && sNum !== reqSeason) return false;
          if (eNum > 0 && eNum !== reqEpisode) return false;
        }
        return true;
      })
      .map(item => {
        const fileId = String(item.IDSubtitleFile);
        const fileName = String(item.SubFileName || '');
        const subFormat = String(item.SubFormat || 'srt').toLowerCase();
        const foreignOnly = String(item.SubForeignPartsOnly || '0') === '1';
        const isSignsNamed = /\b(forced|forzados?|forc[eé]s?|for[cç]ados?|erzwungen|signs?\s*(?:&|and|n)?\s*songs?|signs?\s*only|signs|non[- ]?english|foreign\s*parts?)\b/i.test(fileName);
        return {
          url: `https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/${fileId}`,
          lang: item.SubLanguageID || item.ISO639 || 'eng',
          _hashMatch: hasHash,
          _syncScore: 0,
          _downloads: Number(item.SubDownloadsCnt || 0),
          _fileId: fileId,
          _fileName: fileName,
          _subFormat: subFormat,
          _foreignOnly: foreignOnly,
          _isSignsNamed: isSignsNamed
        };
      });
  } catch (e) {
    return [];
  }
}

async function fetchSubdlSubtitles(type, cleanId, prefLang = 'en', apiKey = '', filename = '') {
  const key = String(apiKey || '').trim();
  if (!key) return [];
  try {
    const parts = String(cleanId || '').split(':');
    const imdbBase = parts[0];
    if (!/^tt\d+$/.test(imdbBase)) return [];

    const reqSeason = parts[1] ? parseInt(parts[1], 10) : 0;
    const reqEpisode = parts[2] ? parseInt(parts[2], 10) : 0;
    const qp = new URLSearchParams({
      api_key: key,
      imdb_id: imdbBase,
      type: type === 'series' ? 'tv' : 'movie',
      subs_per_page: '20',
      unpack: '1'
    });
    if (type === 'series' && reqSeason > 0) qp.set('season_number', String(reqSeason));
    if (type === 'series' && reqEpisode > 0) qp.set('episode_number', String(reqEpisode));
    if (prefLang && prefLang !== 'any') qp.set('languages', prefLang.toUpperCase());

    const res = await fetch(`https://api.subdl.com/api/v1/subtitles?${qp.toString()}`, {
      signal: AbortSignal.timeout(3000)
    });
    if (!res.ok) return [];
    const data = await res.json();
    const subs = Array.isArray(data?.subtitles) ? data.subtitles : [];
    const out = [];

    for (const item of subs) {
      if (!item) continue;
      const langCode = normalizeSubLangToIso639_2(item.lang || item.language || prefLang || 'eng');
      const releaseName = String(item.name || item.release_name || '');
      const syncScore = filename ? computeSubtitleSyncScore(releaseName, filename) : 0;
      const files = Array.isArray(item.unpack_files) ? item.unpack_files : [];
      const directFile = files.find(f => typeof f === 'string' && /\.(?:srt|vtt)$/i.test(f)) || '';
      let rawUrl = directFile || String(item.url || '');
      if (!rawUrl || /\.zip$/i.test(rawUrl)) continue;
      if (rawUrl.startsWith('/')) rawUrl = `https://dl.subdl.com${rawUrl}`;
      else if (!/^https?:\/\//i.test(rawUrl)) rawUrl = `https://dl.subdl.com/${rawUrl.replace(/^\/+/, '')}`;

      out.push({
        url: rawUrl,
        lang: langCode,
        _hashMatch: false,
        _syncScore: syncScore,
        _fileName: releaseName,
        _downloads: Number(item.downloads || 0),
        _subFormat: rawUrl.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt'
      });
    }
    return out;
  } catch (e) {
    return [];
  }
}

const MAX_SUBSOURCE_SRT_BYTES = 2 * 1024 * 1024;
function extractSrtFromZipBuffer(buf) {
  if (!buf || buf.length < 4) return null;
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) {
    if (buf.length > MAX_SUBSOURCE_SRT_BYTES) return null;
    const rawText = buf.toString('utf8').replace(/^\uFEFF/, '');
    if (rawText.includes('-->') || /^\s*\d+\r?\n\d{2}:\d{2}:\d{2}/m.test(rawText)) {
      return rawText;
    }
    return null;
  }

  const candidates = [];
  let cdOffset = -1;
  let cdTotal = 0;
  const eocdMin = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= eocdMin; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      cdTotal = buf.readUInt16LE(i + 10);
      cdOffset = buf.readUInt32LE(i + 16);
      break;
    }
  }

  if (cdOffset >= 0 && cdOffset + 46 <= buf.length) {
    let pos = cdOffset;
    for (let n = 0; n < cdTotal && pos + 46 <= buf.length; n++) {
      if (buf.readUInt32LE(pos) !== 0x02014b50) break;
      const compMethod = buf.readUInt16LE(pos + 10);
      const compSize = buf.readUInt32LE(pos + 20);
      const uncompSize = buf.readUInt32LE(pos + 24);
      const nameLen = buf.readUInt16LE(pos + 28);
      const extraLen = buf.readUInt16LE(pos + 30);
      const commentLen = buf.readUInt16LE(pos + 32);
      const localOffset = buf.readUInt32LE(pos + 42);
      const nameStart = pos + 46;
      const fileName = nameStart + nameLen <= buf.length ? buf.subarray(nameStart, nameStart + nameLen).toString('utf8') : '';
      pos = nameStart + nameLen + extraLen + commentLen;

      if (!fileName || fileName.endsWith('/')) continue;
      if (compMethod !== 0 && compMethod !== 8) continue;
      if (uncompSize > MAX_SUBSOURCE_SRT_BYTES || compSize > MAX_SUBSOURCE_SRT_BYTES) continue;
      if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) continue;
      const lNameLen = buf.readUInt16LE(localOffset + 26);
      const lExtraLen = buf.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      if (dataStart + compSize > buf.length) continue;
      candidates.push({ fileName, compMethod, compSize, uncompSize, dataStart });
    }
  }

  if (candidates.length === 0) {
    let pos = 0;
    while (pos + 30 <= buf.length) {
      if (buf.readUInt32LE(pos) !== 0x04034b50) break;
      const compMethod = buf.readUInt16LE(pos + 8);
      const compSize = buf.readUInt32LE(pos + 18);
      const uncompSize = buf.readUInt32LE(pos + 22);
      const nameLen = buf.readUInt16LE(pos + 26);
      const extraLen = buf.readUInt16LE(pos + 28);
      const dataStart = pos + 30 + nameLen + extraLen;
      const fileName = pos + 30 + nameLen <= buf.length ? buf.subarray(pos + 30, pos + 30 + nameLen).toString('utf8') : '';
      if (compSize === 0 && (buf.readUInt16LE(pos + 6) & 0x08) !== 0) break;
      if (dataStart + compSize > buf.length) break;
      if (fileName && !fileName.endsWith('/') && (compMethod === 0 || compMethod === 8) && uncompSize <= MAX_SUBSOURCE_SRT_BYTES && compSize <= MAX_SUBSOURCE_SRT_BYTES) {
        candidates.push({ fileName, compMethod, compSize, uncompSize, dataStart });
      }
      pos = dataStart + compSize;
    }
  }

  const ranked = candidates
    .filter(c => /\.(?:srt|vtt)$/i.test(c.fileName))
    .sort((a, b) => (a.fileName.toLowerCase().endsWith('.srt') ? 0 : 1) - (b.fileName.toLowerCase().endsWith('.srt') ? 0 : 1));

  for (const entry of ranked) {
    try {
      const payload = buf.subarray(entry.dataStart, entry.dataStart + entry.compSize);
      const out = entry.compMethod === 0 ? payload : zlib.inflateRawSync(payload, { maxOutputLength: MAX_SUBSOURCE_SRT_BYTES });
      if (!out || out.length === 0 || out.length > MAX_SUBSOURCE_SRT_BYTES) continue;
      return out.toString('utf8').replace(/^\uFEFF/, '');
    } catch (_) {}
  }
  return null;
}

const SUBSOURCE_LANG_MAP = {
  en: 'english', ta: 'tamil', hi: 'hindi', ml: 'malayalam', te: 'telugu', kn: 'kannada', bn: 'bengali',
  fa: 'farsi_persian', pt: 'portuguese', es: 'spanish', fr: 'french', de: 'german', it: 'italian',
  ja: 'japanese', ko: 'korean', ru: 'russian', ar: 'arabic', zh: 'chinese', tr: 'turkish', pl: 'polish',
  nl: 'dutch', el: 'greek', vi: 'vietnamese', th: 'thai', id: 'indonesian', ms: 'malay', uk: 'ukrainian',
  he: 'hebrew', ro: 'romanian', cs: 'czech', sv: 'swedish', no: 'norwegian', da: 'danish', fi: 'finnish',
  hu: 'hungarian', bg: 'bulgarian', hr: 'croatian', sr: 'serbian', sk: 'slovak'
};

function getSubsourceLanguageName(isoCode = 'en') {
  const c = String(isoCode || 'en').trim().toLowerCase();
  if (!c || c === 'any') return '';
  if (SUBSOURCE_LANG_MAP[c]) return SUBSOURCE_LANG_MAP[c];
  const label = getIsoLangLabel(c).toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_+|_+$/g, '');
  return label && label !== c ? label : '';
}

async function fetchSubsourceSubtitles(type, cleanId, prefLang = 'en', apiKey = '', filename = '', baseUrl = '') {
  const key = String(apiKey || '').trim();
  const safeBase = String(baseUrl || '').replace(/\/+$/, '');
  if (!key || !safeBase) return [];
  try {
    const parts = String(cleanId || '').split(':');
    const imdbBase = parts[0];
    if (!/^tt\d+$/.test(imdbBase)) return [];
    const reqSeason = parts[1] ? parseInt(parts[1], 10) : 0;

    const searchRes = await fetch(`https://api.subsource.net/api/v1/movies/search?searchType=imdb&imdb=${encodeURIComponent(imdbBase)}`, {
      headers: { 'X-API-Key': key, Accept: 'application/json' },
      signal: AbortSignal.timeout(3000)
    });
    if (!searchRes.ok) return [];
    const searchData = await searchRes.json();
    const movieList = Array.isArray(searchData?.data) ? searchData.data : (Array.isArray(searchData?.movies) ? searchData.movies : []);
    if (movieList.length === 0) return [];

    let pickedMovie = movieList[0];
    if (type === 'series' && reqSeason > 0) {
      const seasonMatch = movieList.find(m => Number(m?.season) === reqSeason);
      if (seasonMatch) pickedMovie = seasonMatch;
    }
    const movieId = pickedMovie?.movieId ?? pickedMovie?.id;
    if (!movieId) return [];

    const qp = new URLSearchParams({
      movieId: String(movieId),
      limit: '25'
    });
    const subsourceLang = getSubsourceLanguageName(prefLang);
    if (subsourceLang) qp.set('language', subsourceLang);

    const subsRes = await fetch(`https://api.subsource.net/api/v1/subtitles?${qp.toString()}`, {
      headers: { 'X-API-Key': key, Accept: 'application/json' },
      signal: AbortSignal.timeout(3000)
    });
    if (!subsRes.ok) return [];
    const subsData = await subsRes.json();
    const subs = Array.isArray(subsData?.data) ? subsData.data : (Array.isArray(subsData?.subtitles) ? subsData.subtitles : []);
    const out = [];

    for (const item of subs) {
      if (!item) continue;
      const rawSubId = String(item.subtitleId ?? item.id ?? '').trim();
      if (!/^\d{1,12}$/.test(rawSubId)) continue;
      const rawLang = String(item.language || prefLang || 'eng').toLowerCase() === 'farsi_persian' ? 'persian' : (item.language || prefLang || 'eng');
      const langCode = normalizeSubLangToIso639_2(rawLang);
      const releaseName = String(item.releaseInfo || item.releaseName || item.name || (Array.isArray(item.release_info) ? item.release_info.join(' ') : '') || '');
      const syncScore = filename ? computeSubtitleSyncScore(releaseName, filename) : 0;

      out.push({
        url: `${safeBase}/api/subsource-srt/${rawSubId}.srt`,
        lang: langCode,
        _hashMatch: false,
        _syncScore: syncScore,
        _fileName: releaseName,
        _downloads: Number(item.downloads || 0),
        _subFormat: 'srt'
      });
    }
    return out;
  } catch (_) {
    return [];
  }
}

async function handleSubtitles(type, id, extraStr = '', userConfig = DEFAULT_USER_CONFIG, rootUrl = '', baseUrl = '') {
  if (type !== 'movie' && type !== 'series' && type !== 'channel') return [];

  const prefLang = (userConfig && typeof userConfig === 'object' && isValidPrefLang(userConfig.prefLang))
    ? userConfig.prefLang
    : 'en';
  const subMode = (userConfig && typeof userConfig === 'object' && SUPPORTED_SUB_MODES.includes(userConfig.subMode))
    ? userConfig.subMode
    : 'all';
  const subdlApiKey = (userConfig && typeof userConfig === 'object' && typeof userConfig.subdlApiKey === 'string')
    ? userConfig.subdlApiKey.trim()
    : '';
  const subdlKeyHash = subdlApiKey
    ? crypto.createHash('sha256').update(subdlApiKey).digest('hex').slice(0, 12)
    : 'none';
  const subsourceApiKey = (userConfig && typeof userConfig === 'object' && typeof userConfig.subsourceApiKey === 'string')
    ? userConfig.subsourceApiKey.trim()
    : '';
  const subsourceKeyHash = subsourceApiKey
    ? crypto.createHash('sha256').update(subsourceApiKey).digest('hex').slice(0, 12)
    : 'none';
  const cacheKey = `subtitles:v6:${type}:${id}:${extraStr}:${prefLang}:${subMode}:${subdlKeyHash}:${subsourceKeyHash}:${rootUrl ? 'r' : 'n'}:${baseUrl ? 'b' : 'n'}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  // Handle YouTube captions for channels & videos
  if (id.startsWith('yt:') || type === 'channel') {
    if (subMode === 'signs_only') return [];
    const cleanYt = id.replace(/^yt:/, '');
    let targetVid = /^[a-zA-Z0-9_-]{11}$/.test(cleanYt) ? cleanYt : '';
    if (!targetVid && cleanYt.startsWith('channel:')) {
      const chMeta = await fetchYouTubeChannelMeta(id, userConfig);
      targetVid = chMeta?.videos?.[0]?.id?.replace(/^yt:/, '') || '';
    }
    if (targetVid) {
      let ytSubs = getCache(`yt:subs:${targetVid}`);
      if (!ytSubs) {
        await resolveYouTubeDirectStreams(targetVid);
        ytSubs = getCache(`yt:subs:${targetVid}`) || [];
      }
      const sortedYt = sortSubtitlesByPrefLang(ytSubs, prefLang).map((sub, idx) => ({
        id: `nk_yt_sub_${targetVid}_${sub.lang || 'eng'}_${idx}`,
        url: sub.url,
        lang: sub.lang || 'eng'
      }));
      if (sortedYt.length > 0) setCache(cacheKey, sortedYt, 1800);
      return sortedYt;
    }
    return [];
  }

  let effectiveType = type;
  let imdbTarget = id;

  if (id.startsWith('drmfree:')) {
    imdbTarget = await resolveDrmFreeImdb(id);
    effectiveType = 'movie';
  } else if (id.startsWith('tmdb:')) {
    try {
      if (type === 'movie') {
        const tmdbId = id.replace('tmdb:', '');
        const movieData = await fetchTmdb(`/movie/${tmdbId}`, { append_to_response: 'external_ids' });
        imdbTarget = movieData.external_ids?.imdb_id || movieData.imdb_id;
      } else {
        const parts = id.replace('tmdb:', '').split(':');
        const tmdbId = parts[0];
        const season = parts[1];
        const ep = parts[2];
        const tvData = await fetchTmdb(`/tv/${tmdbId}`, { append_to_response: 'external_ids' });
        const showImdb = tvData.external_ids?.imdb_id;
        if (showImdb && season && ep) {
          imdbTarget = `${showImdb}:${season}:${ep}`;
        } else {
          imdbTarget = showImdb;
        }
      }
    } catch (e) {
      console.error(`Subtitles TMDb resolution error for ${id}:`, e.message);
    }
  }

  if (!imdbTarget || !imdbTarget.startsWith('tt')) {
    return [];
  }

  const cleanId = imdbTarget;
  const prefCodes = getLanguageProfile(prefLang)?.subCodes || [];
  const osLangParam = (prefLang !== 'any' && prefCodes[0]) ? prefCodes[0] : 'eng';
  const { videoHash, videoSize, filename, encodedExtra } = parseSubtitleExtra(extraStr);
  const hasVideoHash = Boolean(videoHash && /^[a-f0-9]{16}$/i.test(videoHash));

  // 1. Query OpenSubtitles v3 + REST API + optional SubDL in parallel
  const v3Promises = [];
  if (encodedExtra && subMode !== 'signs_only') {
    v3Promises.push(fetchOpenSubtitlesV3(`https://opensubtitles-v3.strem.io/subtitles/${effectiveType}/${cleanId}/${encodedExtra}.json`, hasVideoHash, filename));
  }
  if (subMode !== 'signs_only') {
    v3Promises.push(fetchOpenSubtitlesV3(`https://opensubtitles-v3.strem.io/subtitles/${effectiveType}/${cleanId}.json`, false, filename));
  }
  const restPromise = fetchOpenSubtitlesRest(effectiveType, cleanId, osLangParam);
  const hashRestPromise = hasVideoHash
    ? fetchOpenSubtitlesRest(effectiveType, cleanId, osLangParam, videoHash, videoSize)
    : Promise.resolve([]);
  const subdlPromise = (subdlApiKey && subMode !== 'signs_only')
    ? fetchSubdlSubtitles(effectiveType, cleanId, prefLang, subdlApiKey, filename)
    : Promise.resolve([]);
  const subsourcePromise = (subsourceApiKey && subMode !== 'signs_only' && baseUrl)
    ? fetchSubsourceSubtitles(effectiveType, cleanId, prefLang, subsourceApiKey, filename, baseUrl)
    : Promise.resolve([]);

  const [v3Results, initialRestSubs, hashRestSubs, subdlSubs, subsourceSubs] = await Promise.all([
    Promise.allSettled(v3Promises),
    restPromise,
    hashRestPromise,
    subdlPromise,
    subsourcePromise
  ]);

  let collectedV3 = [];
  for (const r of v3Results) {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) {
      collectedV3.push(...r.value);
    }
  }

  const restById = new Map();
  for (const item of (Array.isArray(hashRestSubs) ? hashRestSubs : [])) {
    if (item && item._fileId && !restById.has(item._fileId)) {
      restById.set(item._fileId, { ...item, _hashMatch: true });
    }
  }
  for (const item of (Array.isArray(initialRestSubs) ? initialRestSubs : [])) {
    if (item && item._fileId && !restById.has(item._fileId)) {
      restById.set(item._fileId, item);
    }
  }
  let restSubs = Array.from(restById.values());

  // 2. Anime & Multi-Season Absolute Episode Numbering Fallback (e.g., One Piece S21E1000 -> S1E1000)
  let season1Id = '';
  const epParts = cleanId.match(/^(tt\d+):(\d+):(\d+)$/);
  if (effectiveType === 'series' && epParts && Number(epParts[2]) > 1) {
    season1Id = `${epParts[1]}:1:${epParts[3]}`;
    if ((collectedV3.length < 3 && subMode !== 'signs_only') || (restSubs.length === 0)) {
      const [s1V3, s1Rest] = await Promise.all([
        subMode !== 'signs_only'
          ? fetchOpenSubtitlesV3(`https://opensubtitles-v3.strem.io/subtitles/series/${season1Id}.json`, false, filename)
          : Promise.resolve([]),
        restSubs.length === 0
          ? fetchOpenSubtitlesRest(effectiveType, season1Id, osLangParam)
          : Promise.resolve([])
      ]);
      collectedV3.push(...s1V3);
      for (const item of s1Rest) {
        if (item && item._fileId && !restById.has(item._fileId)) {
          restById.set(item._fileId, item);
        }
      }
      restSubs = Array.from(restById.values());
    }
  }

  // 3. Language fallback on REST if preferred language returned zero tracks
  if (collectedV3.length === 0 && restSubs.length === 0 && osLangParam) {
    const restTargetId = season1Id || cleanId;
    const anyRest = await fetchOpenSubtitlesRest(effectiveType, restTargetId, '');
    restSubs.push(...anyRest);
  }

  if (filename) {
    restSubs = restSubs.map(s => ({
      ...s,
      _syncScore: computeSubtitleSyncScore(s._fileName, filename)
    }));
  }

  // 4. Identify & prepare dedicated Signs & Forced tracks (SRT forced OR validated ASS Signs & Songs converted to SRT)
  const langLabel = (prefLang !== 'any' && getLanguageProfile(prefLang)?.short)
    ? getLanguageProfile(prefLang).short
    : 'EN';

  let candidateSigns = restSubs.filter(s => s._foreignOnly || s._isSignsNamed);
  if (candidateSigns.length === 0 && rootUrl) {
    // Anime fansubs often ship full dialogue + Signs/OP/ED together in .ass; validate top 2 candidates
    const assCandidates = restSubs
      .filter(s => (s._subFormat === 'ass' || s._subFormat === 'ssa') && s._fileId && !/\.cc\./i.test(s._fileName || ''))
      .sort((a, b) => {
        const hDiff = (b._hashMatch ? 1 : 0) - (a._hashMatch ? 1 : 0);
        if (hDiff !== 0) return hDiff;
        const sDiff = (b._syncScore || 0) - (a._syncScore || 0);
        if (sDiff !== 0) return sDiff;
        return (b._downloads || 0) - (a._downloads || 0);
      })
      .slice(0, 2);

    if (assCandidates.length > 0) {
      const validated = await Promise.all(assCandidates.map(async (cand) => {
        const extracted = await fetchAndExtractAssSigns(cand._fileId, 2500);
        return (typeof extracted === 'string' && extracted.length > 0) ? cand : null;
      }));
      candidateSigns = validated.filter(Boolean);
    }
  }

  candidateSigns.sort((a, b) => {
    const aScore = (a._hashMatch ? 8 : 0) + (a._foreignOnly ? 4 : 0) + (a._isSignsNamed ? 3 : 0) + (a._subFormat === 'srt' ? 2 : 1);
    const bScore = (b._hashMatch ? 8 : 0) + (b._foreignOnly ? 4 : 0) + (b._isSignsNamed ? 3 : 0) + (b._subFormat === 'srt' ? 2 : 1);
    if (bScore !== aScore) return bScore - aScore;
    if ((b._syncScore || 0) !== (a._syncScore || 0)) return (b._syncScore || 0) - (a._syncScore || 0);
    return (b._downloads || 0) - (a._downloads || 0);
  });

  const signsMap = new Map();
  for (const s of candidateSigns) {
    if (!s._fileId || signsMap.has(s._fileId)) continue;
    const isAss = s._subFormat === 'ass' || s._subFormat === 'ssa';
    const signsUrl = (isAss && rootUrl)
      ? `${rootUrl}/api/sub-signs/v2/${s._fileId}.srt`
      : s.url;
    if (isAss && !rootUrl) continue;
    signsMap.set(s._fileId, {
      url: signsUrl,
      lang: `Signs & Forced (${langLabel})`,
      _downloads: s._downloads || 0
    });
    if (signsMap.size >= 4) break;
  }

  const safeIdPrefix = cleanId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const formattedSigns = Array.from(signsMap.values()).map((sub, idx) => ({
    id: `nk_signs_${safeIdPrefix}_${langLabel.toLowerCase()}_${idx}`,
    url: sub.url,
    lang: sub.lang
  }));

  if (subMode === 'signs_only') {
    if (formattedSigns.length > 0) setCache(cacheKey, formattedSigns, 1800);
    return formattedSigns;
  }

  // 5. Merge regular SRT/V3/SubDL/SubSource subtitles (excluding raw .ass URLs that fail on TV players)
  const regularPool = [
    ...collectedV3,
    ...(Array.isArray(subdlSubs) ? subdlSubs : []),
    ...(Array.isArray(subsourceSubs) ? subsourceSubs : []),
    ...restSubs.filter(s => s._subFormat !== 'ass' && s._subFormat !== 'ssa')
  ];
  const dedupedMap = new Map();
  for (const sub of regularPool) {
    if (!sub || !sub.url) continue;
    const existing = dedupedMap.get(sub.url);
    if (!existing) {
      dedupedMap.set(sub.url, sub);
    } else {
      dedupedMap.set(sub.url, {
        ...existing,
        ...(sub._hashMatch ? { _hashMatch: true } : {}),
        _syncScore: Math.max(existing._syncScore || 0, sub._syncScore || 0),
        _downloads: Math.max(existing._downloads || 0, sub._downloads || 0)
      });
    }
  }

  const sortedSubs = sortSubtitlesByPrefLang(Array.from(dedupedMap.values()), prefLang);
  const formattedNormal = sortedSubs.map((sub, idx) => ({
    id: `nk_sub_${safeIdPrefix}_${sub.lang || 'eng'}_${idx}`,
    url: sub.url,
    lang: sub.lang || 'eng'
  }));

  // Keep top 2 normal dialogue tracks first for auto-select, then place Signs & Forced tracks right below them
  const combined = formattedSigns.length > 0
    ? [...formattedNormal.slice(0, 2), ...formattedSigns, ...formattedNormal.slice(2)]
    : formattedNormal;

  if (combined.length > 0) {
    setCache(cacheKey, combined, 1800);
  }
  return combined;
}

// HTTP Server Request Handler
export async function handleRequest(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(req.url || '/', 'http://localhost');
  } catch (e) {
    parsedUrl = new URL('/', 'http://localhost');
  }

  // Resolve true request path across Vercel, Docker, and Local
  let incomingPath = parsedUrl.pathname || '/';
  const vpathParam = parsedUrl.searchParams.get('__vpath');
  const pathParams = parsedUrl.searchParams.getAll('path');
  if (req.headers['x-matched-path']) {
    incomingPath = req.headers['x-matched-path'];
  } else if (vpathParam) {
    incomingPath = vpathParam.startsWith('/') ? vpathParam : '/' + vpathParam;
  } else if (pathParams.length > 0) {
    const p = pathParams.join('/');
    incomingPath = p.startsWith('/') ? p : '/' + p;
  }

  // Strip Vercel /api/index.js or Netlify /.netlify/functions/addon internal routing prefix if present
  if (incomingPath.startsWith('/.netlify/functions/addon')) {
    incomingPath = incomingPath.slice('/.netlify/functions/addon'.length) || '/';
  } else if (incomingPath.startsWith('/api/index.js')) {
    incomingPath = incomingPath.slice('/api/index.js'.length) || '/';
  } else if (incomingPath.startsWith('/api') && !incomingPath.startsWith('/api/feedback') && !incomingPath.startsWith('/api/stats') && !incomingPath.startsWith('/api/health') && !incomingPath.startsWith('/api/sub-signs/') && !incomingPath.startsWith('/api/subsource-srt/')) {
    incomingPath = incomingPath.slice('/api'.length) || '/';
  }

  let rawPathname = incomingPath;
  try {
    rawPathname = decodeURIComponent(incomingPath);
  } catch (_) {
    rawPathname = incomingPath;
  }

  // Strip optional user config segment from path (Stremio standard: /:config?/...)
  let userConfig = DEFAULT_USER_CONFIG;
  let configSegment = '';
  let pathname = rawPathname;
  let rawRoutePath = incomingPath;

  const rawSegments = incomingPath.split('/').filter(Boolean);
  const segments = rawPathname.split('/').filter(Boolean);
  if (segments.length > 0) {
    const first = segments[0];
    if (!['catalog', 'meta', 'stream', 'subtitles', 'manifest.json', 'icon.png', 'logo.png', 'background.png', 'bg.png', 'configure', 'api', 'config', 'info', 'gradio_api', 'startup-events', '_vercel'].includes(first)) {
      configSegment = first;
      userConfig = decodeUserConfig(configSegment);
      pathname = '/' + segments.slice(1).join('/');
      rawRoutePath = '/' + rawSegments.slice(1).join('/');
    }
  }

  // Compute validated rootUrl & baseUrl (allow PUBLIC_ORIGIN override; reject malformed Host headers)
  const rawProto = String(req.headers['x-forwarded-proto'] || 'http').toLowerCase();
  const proto = rawProto === 'https' ? 'https' : 'http';
  const rawHost = String(req.headers.host || '').trim();
  const safeHost = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(rawHost) ? rawHost : `${HOST}:${PORT}`;
  const publicOrigin = (process.env.PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '');
  const rootUrl = (publicOrigin && /^https?:\/\/[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(publicOrigin))
    ? publicOrigin
    : `${proto}://${safeHost}`;
  const baseUrl = configSegment ? `${rootUrl}/${configSegment}` : rootUrl;

  return await TMDB_KEY_STORE.run(userConfig.tmdbApiKey || '', async () => {
  try {
    recordClient(req, userConfig, pathname);

    // Drop legacy Vercel telemetry paths cleanly
    if (pathname.startsWith('/_vercel')) {
      res.writeHead(204);
      res.end();
      return;
    }

    // Static files: /icon.png & /background.png
    if (pathname === '/icon.png' || pathname === '/logo.png') {
      const iconPath = path.join(__dirname, 'public', 'icon.png');
      if (fs.existsSync(iconPath)) {
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=604800, s-maxage=2592000, immutable');
        fs.createReadStream(iconPath).pipe(res);
        return;
      }
      if (configSegment) {
        res.writeHead(302, { Location: `${rootUrl}/icon.png` });
        res.end();
        return;
      }
    }

    if (pathname === '/background.png' || pathname === '/bg.png') {
      const bgPath = path.join(__dirname, 'public', 'background.png');
      if (fs.existsSync(bgPath)) {
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=604800, s-maxage=2592000, immutable');
        fs.createReadStream(bgPath).pipe(res);
        return;
      }
      if (configSegment) {
        res.writeHead(302, { Location: `${rootUrl}/background.png` });
        res.end();
        return;
      }
    }

    // Health & diagnostic check (read-only, never cached by CDN)
    if (pathname === '/api/health') {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      const isDegraded = Boolean(UPSTREAM_HEALTH.lastStatus && UPSTREAM_HEALTH.lastStatus >= 400);
      res.end(JSON.stringify({
        version: ADDON_VERSION,
        status: isDegraded ? 'degraded' : 'online',
        upstream: {
          lastStatus: UPSTREAM_HEALTH.lastStatus,
          lastStreams: UPSTREAM_HEALTH.lastStreams,
          at: UPSTREAM_HEALTH.at
        }
      }));
      return;
    }

    // Dynamic ASS/SSA -> clean Signs & Forced SRT Extractor
    const signsSubMatch = pathname.match(/^\/api\/sub-signs\/(?:v2\/)?(\d{4,15})\.srt$/);
    if (signsSubMatch) {
      const subFileId = signsSubMatch[1];
      const signsSrt = await fetchAndExtractAssSigns(subFileId, 5000);
      if (signsSrt === null) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('');
        return;
      }
      res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end(signsSrt);
      return;
    }

    // Private SubSource ZIP-to-SRT Extractor Proxy
    const subsourceSrtMatch = pathname.match(/^\/api\/subsource-srt\/(\d{1,12})\.srt$/);
    if (subsourceSrtMatch) {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      const key = String(userConfig?.subsourceApiKey || '').trim();
      if (!key) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'SubSource API key required' }));
        return;
      }
      const subId = subsourceSrtMatch[1];
      try {
        const dlRes = await fetch(`https://api.subsource.net/api/v1/subtitles/${subId}/download`, {
          headers: { 'X-API-Key': key },
          signal: AbortSignal.timeout(5000)
        });
        if (!dlRes.ok) {
          res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('');
          return;
        }
        const buf = Buffer.from(await dlRes.arrayBuffer());
        const srtText = extractSrtFromZipBuffer(buf);
        if (!srtText) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('');
          return;
        }
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(srtText);
        return;
      } catch (_) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('');
        return;
      }
    }

    // Hugging Face Gradio Space readiness & health probes
    if (pathname === '/config' || pathname === '/info' || pathname === '/gradio_api/info' || pathname === '/startup-events') {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({
        version: '5.0.0',
        mode: 'blocks',
        app_id: 'nightknight-cinema',
        dev_mode: false,
        analytics_enabled: false,
        components: [],
        dependencies: [],
        named_endpoints: {}
      }));
      return;
    }

    // Live Stats & Anonymized Install Counter (real-time, never cached by CDN)
    if (pathname === '/api/stats') {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      const requiredStatsToken = (process.env.STATS_API_TOKEN || '').trim();
      if (requiredStatsToken) {
        const authHdr = String(req.headers.authorization || '').trim();
        const xToken = String(req.headers['x-stats-token'] || '').trim();
        const supplied = authHdr.toLowerCase().startsWith('bearer ') ? authHdr.slice(7).trim() : xToken;
        if (supplied !== requiredStatsToken) {
          res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Unauthorized' }));
          return;
        }
      }
      const totalActive = STATS.uniqueClients ? STATS.uniqueClients.size : 0;
      const rdCount = STATS.rdClients ? STATS.rdClients.size : 0;
      const freeCount = STATS.freeClients ? STATS.freeClients.size : 0;

      const countryClientCounts = {};
      for (const cc of Object.values(STATS.clientCountries || {})) {
        countryClientCounts[cc] = (countryClientCounts[cc] || 0) + 1;
      }
      const allCountryCodes = new Set([
        ...Object.keys(STATS.countryCounts || {}),
        ...Object.keys(countryClientCounts)
      ]);
      const trackedClientsTotal = Object.values(countryClientCounts).reduce((a, b) => a + b, 0);
      const topCountries = Array.from(allCountryCodes)
        .map(code => {
          const info = getCountryInfo(code);
          const uniqueClients = countryClientCounts[code] || 0;
          const requests = (STATS.countryCounts && STATS.countryCounts[code]) || 0;
          const sharePct = trackedClientsTotal > 0 ? Math.round((uniqueClients / trackedClientsTotal) * 100) : 0;
          return { code: info.code, name: info.name, flag: info.flag, uniqueClients, requests, sharePct };
        })
        .sort((a, b) => (b.uniqueClients - a.uniqueClients) || (b.requests - a.requests))
        .slice(0, 12);

      const topMovies = Object.values(STATS.popularMovies || {}).sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, 10);
      const topSeries = Object.values(STATS.popularSeries || {}).sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, 10);
      const topChannels = Object.values(STATS.popularChannels || {}).sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, 10);
      const publicRecentActivity = RECENT_ACTIVITY.slice(0, 10).map(({ client: _dropClient, ...ev }) => ev);
      const todayUtc = new Date().toISOString().slice(0, 10);
      const dailyDynamicRequests = STATS.dailyDate === todayUtc ? (STATS.dailyDynamicRequests || 0) : 0;

      res.end(JSON.stringify({
        addon: 'NightKnight Cinema',
        version: ADDON_VERSION,
        status: 'online',
        uptime: formatUptime(Date.now() - getServerBootTime()),
        startedAt: STATS.startedAt,
        estimatedInstalls: Math.max(STATS.estimatedInstalls, totalActive),
        uniqueActiveClients: totalActive,
        userBreakdown: {
          freeTierUsers: freeCount,
          realDebridUsers: rdCount,
          freeTierPercentage: totalActive > 0 ? `${Math.round((freeCount / totalActive) * 100)}%` : '0%',
          realDebridPercentage: totalActive > 0 ? `${Math.round((rdCount / totalActive) * 100)}%` : '0%'
        },
        streamBreakdown: {
          totalStreamRequests: STATS.streamRequests,
          realDebridStreams: STATS.rdStreamRequests || 0,
          freeTorrentioStreams: STATS.freeStreamRequests || 0
        },
        recentActivity: publicRecentActivity,
        topCountries,
        topMovies,
        topSeries,
        topChannels,
        manifestRequests: STATS.manifestRequests,
        totalRequests: STATS.totalRequests,
        catalogRequests: STATS.catalogRequests,
        streamRequests: STATS.streamRequests,
        subtitleRequests: STATS.subtitleRequests || 0,
        metaRequests: STATS.metaRequests,
        youtubeSearches: STATS.youtubeSearches,
        twitchRequests: STATS.twitchRequests || 0,
        tvGuideRequests: STATS.tvGuideRequests || 0,
        drmFreeRequests: STATS.drmFreeRequests || 0,
        lastRequestAt: STATS.lastRequestAt,
        cloudflareEdge: {
          provider: 'Cloudflare Workers Global Edge',
          colo: STATS.lastEdgeColo || req.headers['x-cf-colo'] || 'GLOBAL',
          edgeCacheHits: STATS.edgeCacheHits || 0,
          dynamicRequests: dailyDynamicRequests,
          dailyDate: todayUtc,
          dailyFreeLimit: 100000,
          dailyQuotaUsedPct: Number(((dailyDynamicRequests / 100000) * 100).toFixed(2)),
          cacheHitRatePct: STATS.totalRequests > 0
            ? Math.round(((STATS.edgeCacheHits || 0) / STATS.totalRequests) * 100)
            : 0
        },
        filterEngine: 'Verified Stremio Clients Only (bots, crawlers, and static page hits excluded)',
        privacy: '100% Zero-Knowledge Anonymized (No personal tokens, IPs, or user histories stored)'
      }, null, 2));
      return;
    }

    // Community Feedback & Comments API (real-time, never cached by CDN)
    if (pathname === '/api/feedback') {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      if (req.method === 'GET') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({
          feedback: FEEDBACK_LIST.slice(-50).reverse()
        }));
        return;
      }

      if (req.method === 'POST') {
        try {
          const clientIp = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
          const ua = req.headers['user-agent'] || 'unknown';
          const clientHash = crypto.createHash('sha256').update(clientIp + ua + getStatsSalt()).digest('hex').slice(0, 16);

          // Rate limit: max 5 comments per 10 minutes per client
          const now = Date.now();
          const userHistory = FEEDBACK_RATE_LIMIT.get(clientHash) || [];
          const recentSubmissions = userHistory.filter(t => now - t < 10 * 60 * 1000);
          if (recentSubmissions.length >= 5) {
            res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'Too many submissions. Please wait a few minutes before posting again.' }));
            return;
          }

          const body = await readJsonBody(req);
          const rawMessage = typeof body.message === 'string' ? body.message.trim() : '';
          const rawName = typeof body.name === 'string' ? body.name.trim() : '';
          const rawCategory = typeof body.category === 'string' ? body.category.trim() : 'General Feedback';

          if (!rawMessage || rawMessage.length < 2) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'Message cannot be empty.' }));
            return;
          }
          if (rawMessage.length > 500) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'Message cannot exceed 500 characters.' }));
            return;
          }

          const allowedCategories = ['Feature Request', 'Bug Report', 'Streaming Service', 'General Feedback', 'Review'];
          const category = allowedCategories.includes(rawCategory) ? rawCategory : 'General Feedback';
          const cleanName = escapeHtml(rawName.slice(0, 30)) || 'Anonymous Viewer';
          const cleanMessage = escapeHtml(rawMessage);

          const newEntry = {
            id: 'fb-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            name: cleanName,
            badge: cleanName.toLowerCase() === 'nightknight' ? '👑 Creator' : 'Community',
            category,
            message: cleanMessage,
            createdAt: new Date().toISOString()
          };

          FEEDBACK_LIST.push(newEntry);
          if (FEEDBACK_LIST.length > 200) FEEDBACK_LIST.splice(0, FEEDBACK_LIST.length - 200);
          recentSubmissions.push(now);
          FEEDBACK_RATE_LIMIT.set(clientHash, recentSubmissions);
          if (FEEDBACK_RATE_LIMIT.size > 2000) {
            const cutoff = now - 10 * 60 * 1000;
            for (const [k, times] of FEEDBACK_RATE_LIMIT.entries()) {
              if (!times.some(t => t > cutoff)) FEEDBACK_RATE_LIMIT.delete(k);
            }
          }
          persistFeedback();

          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ success: true, item: newEntry }));
          return;
        } catch (err) {
          console.error('Feedback error:', err?.message || err);
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Invalid feedback submission.' }));
          return;
        }
      }
    }

    // 1. Manifest
    if (pathname === '/manifest.json') {
      STATS.manifestRequests++;
      STATS.estimatedInstalls = Math.max(STATS.estimatedInstalls, STATS.uniqueClients.size);
      persistStats();
      res.setHeader('Cache-Control', 'public, max-age=14400, s-maxage=86400, stale-while-revalidate=604800');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(getManifest(baseUrl, userConfig, rootUrl)));
      return;
    }

    // 2. Streams: /stream/:type/:id.json
    const streamMatch = pathname.match(/^\/stream\/(movie|series|channel)\/([^\/]+)\.json$/);
    if (streamMatch) {
      STATS.streamRequests++;
      if (userConfig && userConfig.realDebrid) {
        STATS.rdStreamRequests = (STATS.rdStreamRequests || 0) + 1;
      } else {
        STATS.freeStreamRequests = (STATS.freeStreamRequests || 0) + 1;
      }
      persistStats();
      const [, type, id] = streamMatch;
      const streams = await handleStream(type, id, userConfig, rootUrl, baseUrl);
      const isMovieOrSeriesStream = id.startsWith('tt') || id.startsWith('tmdb:');
      const hasPlayable = Array.isArray(streams) && streams.some(st => st && (st.url || st.infoHash || (!isMovieOrSeriesStream && st.ytId)));
      if (userConfig && userConfig.realDebrid) {
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
        if (hasPlayable) res.setHeader('X-NightKnight-Rd-Cacheable', '1');
      } else if (hasPlayable) {
        res.setHeader('Cache-Control', 'public, max-age=600, s-maxage=1200, stale-while-revalidate=3600');
      } else {
        res.setHeader('Cache-Control', 'no-store, max-age=0');
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ streams }));
      return;
    }

    // 2.5 Subtitles: /subtitles/:type/:id/:extra?.json
    const subMatch = rawRoutePath.match(/^\/subtitles\/(movie|series|channel)\/([^\/]+)(?:\/(.+))?\.json$/);
    if (subMatch) {
      STATS.subtitleRequests = (STATS.subtitleRequests || 0) + 1;
      persistStats();
      const [, type, rawSubId, rawExtra] = subMatch;
      let id = rawSubId;
      try { id = decodeURIComponent(rawSubId); } catch (_) {}
      let extraStr = rawExtra || '';
      try { extraStr = decodeURIComponent(extraStr); } catch (_) {}
      extraStr = extraStr.replace(/\//g, '&');
      const subtitles = await handleSubtitles(type, id, extraStr, userConfig, rootUrl, baseUrl);
      if (userConfig && (userConfig.subdlApiKey || userConfig.subsourceApiKey)) {
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=43200, s-maxage=604800, stale-while-revalidate=604800');
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ subtitles }));
      return;
    }

    // 3. Catalog: /catalog/:type/:id/:extra?.json
    const catalogMatch = rawRoutePath.match(/^\/catalog\/(movie|series|channel)\/([^\/]+)(?:\/(.+))?\.json$/);
    if (catalogMatch) {
      STATS.catalogRequests++;
      const [, type, rawCatalogId, extraRaw] = catalogMatch;
      const catalogId = decodeURIComponent(rawCatalogId);
      const isStaticCatalog = catalogId.includes('franchises') || catalogId.includes('decades') || catalogId.includes('top_rated') || catalogId.includes('drmfree') || catalogId.includes('streaming_hub');
      let extra = {};
      if (extraRaw) {
        const parts = extraRaw.split(/(?:\/|&)(?=(?:genre|search|skip|calendarVideosIds)=)/);
        for (const part of parts) {
          const eqIdx = part.indexOf('=');
          if (eqIdx > 0) {
            const k = decodeURIComponent(part.slice(0, eqIdx));
            let v = part.slice(eqIdx + 1);
            try {
              v = decodeURIComponent(v);
            } catch (_) {}
            extra[k] = v;
          }
        }
      }

      if (
        catalogId === 'calendar-videos' ||
        catalogId === 'calendar-movies' ||
        extra.genre === 'My Subscriptions (BYOA)' ||
        extra.genre === 'My Followed Streamers (BYOA)'
      ) {
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      } else if (extra.genre === 'Trending on NightKnight') {
        res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');
      } else if (isStaticCatalog) {
        res.setHeader('Cache-Control', 'public, max-age=43200, s-maxage=86400, stale-while-revalidate=604800');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=7200, s-maxage=14400, stale-while-revalidate=86400');
      }

      const skip = parseInt(extra.skip, 10) || 0;

      // Handle Regional Live TV Catalog & Guide (Curated + Free-TV/IPTV + IPTV-Org)
      if (catalogId === 'regional_live_tv') {
        STATS.tvGuideRequests = (STATS.tvGuideRequests || 0) + 1;
        persistStats();
        const region = userConfig.region || 'GB';
        const channels = await fetchExternalLiveTvChannels(region);
        let filtered = channels;

        if (extra.genre && extra.genre !== 'All Channels') {
          filtered = filtered.filter(c => Array.isArray(c.genres) && c.genres.includes(extra.genre));
        }
        if (extra.search) {
          const q = extra.search.toLowerCase();
          filtered = filtered.filter(c =>
            c.name.toLowerCase().includes(q) ||
            (Array.isArray(c.genres) && c.genres.some(g => g.toLowerCase().includes(q)))
          );
        }

        const paged = filtered.slice(skip, skip + 60);
        const metas = paged.map(c => {
          const totalServers = 1 + (Array.isArray(c.backupUrls) ? c.backupUrls.length : 0);
          const serverBadge = totalServers > 1 ? ` • ${totalServers} Failover Servers` : '';
          return {
            id: c.id,
            type: 'channel',
            name: c.name,
            poster: c.logo,
            background: c.background || c.logo,
            genres: c.genres,
            description: `${c.summary}\n\n🔴 LIVE BROADCAST${serverBadge} • Click to open TV Guide & Up Next Schedule`,
            posterShape: 'square'
          };
        });

        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ metas }));
        return;
      }

      // Handle DRM-Free Cinema & Classics Catalog
      if (catalogId === 'drmfree_cinema') {
        STATS.drmFreeRequests = (STATS.drmFreeRequests || 0) + 1;
        persistStats();
        let filtered = DRM_FREE_MOVIES;

        if (extra.genre && extra.genre !== 'All Titles') {
          filtered = filtered.filter(m => m.genres.includes(extra.genre));
        }
        if (extra.search) {
          if (!hasGenreTriggerSuffix(extra.search)) {
            const qNorm = extra.search.toLowerCase().trim();
            filtered = filtered.filter(m =>
              m.title.toLowerCase().includes(qNorm) ||
              m.director.toLowerCase().includes(qNorm) ||
              m.cast.some(c => c.toLowerCase().includes(qNorm))
            );
          } else {
            const { raw, cleaned } = normalizeSearchQuery(extra.search);
            const qRaw = raw.toLowerCase();
            const qClean = cleaned.toLowerCase();
            const words = qClean.split(/\s+/).filter(Boolean);
            filtered = filtered.filter(m => {
              const haystack = `${m.title} ${m.director} ${m.cast.join(' ')} ${m.genres.join(' ')} ${m.synopsis || ''}`.toLowerCase();
              return haystack.includes(qRaw) || haystack.includes(qClean) || (words.length > 0 && words.every(w => haystack.includes(w)));
            });
          }
        }

        const metas = filtered.map(m => ({
          id: m.id,
          type: 'movie',
          name: `${m.title} (${m.year})`,
          poster: m.poster,
          background: m.background,
          genres: m.genres,
          releaseInfo: String(m.year),
          imdbRating: m.imdbRating,
          description: `${m.synopsis}\n\n⚡ 100% Legal DRM-Free • Instant In-App Stremio Playback`,
          posterShape: 'poster'
        }));

        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ metas }));
        return;
      }

      // Handle Twitch Live & Creators Catalog
      if (catalogId === 'twitch_live') {
        STATS.twitchRequests = (STATS.twitchRequests || 0) + 1;
        persistStats();
        const metas = await handleTwitchCatalog(extra.genre || 'Top Live Now', extra.search || '', skip, userConfig);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ metas }));
        return;
      }

      // Handle YouTube Catalog & Search (Videos + Channels)
      if (catalogId === 'youtube_videos' || (type === 'channel' && catalogId !== 'regional_live_tv' && catalogId !== 'twitch_live')) {
        if (extra.search) STATS.youtubeSearches++;
        persistStats();
        const query = extra.search || (extra.genre && extra.genre !== 'Channels & Creators' && extra.genre !== 'My Subscriptions (BYOA)' && extra.genre !== 'Live Now' ? `${extra.genre} videos` : 'Trending');
        const metas = await searchYouTube(query, skip, userConfig, extra.genre || '', Boolean(extra.search));
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ metas }));
        return;
      }
      persistStats();

      // Handle Calendar Videos & Movies: /catalog/(series|movie)/(calendar-videos|calendar-movies)/calendarVideosIds=...
      if (catalogId === 'calendar-videos' || catalogId === 'calendar-movies') {
        const idsStr = extra.calendarVideosIds || '';
        const ids = idsStr.split(',').map(s => s.trim()).filter(Boolean);

        const results = await Promise.all(ids.map(async (rawId) => {
          try {
            if (rawId.startsWith('tv:') || rawId.startsWith('yt:') || rawId.startsWith('twitch:')) {
              const chMeta = await handleMeta('channel', rawId, userConfig);
              if (chMeta) {
                return {
                  ...chMeta,
                  id: rawId
                };
              }
              return null;
            }

            let tmdbId = null;
            let itemType = type || (catalogId === 'calendar-movies' ? 'movie' : 'series');

            if (rawId.startsWith('tmdb:')) {
              tmdbId = rawId.slice(5);
            } else if (rawId.startsWith('tt')) {
              const findRes = await fetchTmdb(`/find/${rawId}`, { external_source: 'imdb_id' });
              if (itemType === 'movie' && findRes?.movie_results?.length > 0) {
                tmdbId = findRes.movie_results[0].id;
              } else if (findRes?.tv_results?.length > 0) {
                tmdbId = findRes.tv_results[0].id;
                itemType = 'series';
              } else if (findRes?.movie_results?.length > 0) {
                tmdbId = findRes.movie_results[0].id;
                itemType = 'movie';
              }
            } else if (/^\d+$/.test(rawId)) {
              tmdbId = rawId;
            }

            if (tmdbId) {
              const meta = await handleMeta(itemType, `tmdb:${tmdbId}`, userConfig);
              if (meta) {
                return {
                  ...meta,
                  id: rawId
                };
              }
            }
          } catch (e) {
            console.error(`Error loading calendar meta for ${rawId}:`, e.message);
          }
          return null;
        }));

        const metasDetailed = results.filter(Boolean);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ metas: metasDetailed, metasDetailed }));
        return;
      }

      // Handle Dedicated Upcoming Movie Releases catalog (Landscape cards)
      if (catalogId === 'upcoming_movies') {
        const tmdbPage = Math.floor(skip / 20) + 1;
        const resData = await fetchTmdb('/movie/upcoming', { page: tmdbPage });
        let metas = (resData.results || []).map(item => formatMetaPreview(item, 'movie', true));
        metas = await enrichMetasWithImdb(metas, 'movie');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ metas }));
        return;
      }

      // Handle Dedicated Upcoming Series catalog (Landscape cards)
      if (catalogId === 'on_the_air_series') {
        const tmdbPage = Math.floor(skip / 20) + 1;
        const resData = await fetchTmdb('/tv/on_the_air', { page: tmdbPage });
        let metas = (resData.results || []).map(item => formatMetaPreview(item, 'series', true));
        metas = await enrichMetasWithImdb(metas, 'series');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ metas }));
        return;
      }

      // Handle Dedicated Streaming Hub Catalogs (Netflix, Apple TV+, Max, Disney+, Prime, Paramount+, Crunchyroll)
      if (catalogId === 'streaming_hub_movies' || catalogId === 'streaming_hub_series') {
        const genre = extra.genre || 'Netflix';
        let metas = await handleGenreCatalog(type, genre, skip, userConfig);
        metas = await enrichMetasWithImdb(metas, type);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ metas }));
        return;
      }

      // Handle Dedicated Anime Series & Anime Movies Catalogs (with full Genre & Subgenre filtering)
      if (catalogId === 'anime_series' || catalogId === 'anime_movies') {
        const genre = extra.genre || 'Popular Anime';
        let metas = await handleAnimeCatalog(type, genre, skip, userConfig);
        metas = await enrichMetasWithImdb(metas, type);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ metas }));
        return;
      }

      // Handle Sort-by-Genre & Decade Sort Catalogs (Top Rated, Newest, Decades Overview, Decade-by-Genre)
      if (
        catalogId.startsWith('top_rated_') ||
        catalogId.startsWith('newest_') ||
        catalogId.startsWith('decades_') ||
        DECADE_CATALOG_RANGES[catalogId]
      ) {
        let metas = await handleSortedOrDecadeCatalog(catalogId, type, extra.genre, skip);
        metas = await enrichMetasWithImdb(metas, type);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ metas }));
        return;
      }

      // Standard Catalog (Search or Genre)
      let metas = [];
      if (extra.search) {
        metas = await handleSearch(type, extra.search, skip);
      } else {
        const genre = extra.genre || 'Popular';
        metas = await handleGenreCatalog(type, genre, skip, userConfig);
      }

      metas = await enrichMetasWithImdb(metas, type);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ metas }));
      return;
    }

    // 4. Meta: /meta/:type/:id.json (supports tmdb:123, tt1234567, yt:VIDEO_ID|channel:..., twitch:LOGIN, tv:CHANNEL, and drmfree:TITLE)
    const metaMatch = pathname.match(/^\/meta\/(movie|series|channel)\/((?:tmdb:[0-9]+)|(?:tt[0-9]+)|(?:yt:[a-zA-Z0-9_\-:@]+)|(?:twitch:[a-zA-Z0-9_\-:]+)|(?:tv:[a-zA-Z0-9_\-:]+)|(?:drmfree:[a-zA-Z0-9_\-]+))\.json$/);
    if (metaMatch) {
      STATS.metaRequests++;
      persistStats();
      const [, type, id] = metaMatch;
      const meta = await handleMeta(type, id, userConfig);
      res.setHeader('Cache-Control', 'public, max-age=43200, s-maxage=604800, stale-while-revalidate=604800');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ meta }));
      return;
    }

function renderPrefLangOptions(selectedCode = 'en') {
  const featured = [
    ['en', '🇬🇧/🇺🇸 English (Default)'],
    ['es', '🇪🇸/🇲🇽 Spanish / Español'],
    ['fr', '🇫🇷 French / Français'],
    ['de', '🇩🇪 German / Deutsch'],
    ['it', '🇮🇹 Italian / Italiano'],
    ['pt', '🇵🇹/🇧🇷 Portuguese / Português'],
    ['hi', '🇮🇳 Hindi / हिन्दी'],
    ['ta', '🇮🇳 Tamil / தமிழ்'],
    ['ja', '🇯🇵 Japanese / 日本語'],
    ['ko', '🇰🇷 Korean / 한국어'],
    ['ru', '🇷🇺 Russian / Русский'],
    ['nl', '🇳🇱 Dutch / Nederlands'],
    ['pl', '🇵🇱 Polish / Polski'],
    ['tr', '🇹🇷 Turkish / Türkçe'],
    ['ar', '🇸🇦 Arabic / العربية']
  ];
  const featuredSet = new Set(featured.map(([c]) => c));
  const allOther = Object.keys(ISO_639_1_TO_2)
    .filter(c => !featuredSet.has(c))
    .map(c => ({ code: c, label: getIsoLangLabel(c) }))
    .sort((a, b) => a.label.localeCompare(b.label));

  const featHtml = featured
    .map(([code, text]) => `<option value="${code}" ${selectedCode === code ? 'selected' : ''}>${text}</option>`)
    .join('\n          ');
  const otherHtml = allOther
    .map(({ code, label }) => {
      const native = ISO_639_1_NATIVE_HINTS[code];
      const text = native ? `${escapeHtml(label)} / ${escapeHtml(native)} (${code.toUpperCase()})` : `${escapeHtml(label)} (${code.toUpperCase()})`;
      return `<option value="${code}" ${selectedCode === code ? 'selected' : ''}>${text}</option>`;
    })
    .join('\n          ');

  return `<optgroup label="⭐ Featured Languages (15)">\n          ${featHtml}\n          </optgroup>\n          <option value="any" ${selectedCode === 'any' ? 'selected' : ''}>🌐 Any Language (Pure Speed &amp; Seeders Only)</option>\n          <optgroup label="🌐 All Languages (ISO 639-1)">\n          ${otherHtml}\n          </optgroup>`;
}

    // 5. Landing / Configuration Web Page (Generates user-specific URL; no server-side mutation)
    if (pathname === '/' || pathname === '/configure') {
      const initialUpstream = escapeHtml(userConfig.upstream || 'https://torrentio.strem.fun');
      const initialRegion = userConfig.region || 'GB';
      const initialPrefLang = userConfig.prefLang || 'en';
      const initialInvalidPrefLang = escapeHtml(userConfig.invalidPrefLang || '');
      const initialDubPref = userConfig.dubPref || 'dub_or_orig';
      const initialMaxQuality = userConfig.maxQuality || 'any';
      const initialSubMode = userConfig.subMode || 'all';
      const initialHideRisk = userConfig.hideRisk;
      const initialRealDebrid = escapeHtml(userConfig.realDebrid || '');
      const initialYoutubeSubs = escapeHtml(userConfig.youtubeSubs || '');
      const initialYoutubeApiKey = escapeHtml(userConfig.youtubeApiKey || '');
      const initialTwitchFollows = escapeHtml(userConfig.twitchFollows || '');
      const initialTwitchClientId = escapeHtml(userConfig.twitchClientId || '');
      const initialSubdlApiKey = escapeHtml(userConfig.subdlApiKey || '');
      const initialSubsourceApiKey = escapeHtml(userConfig.subsourceApiKey || '');
      const initialTmdbApiKey = escapeHtml(userConfig.tmdbApiKey || '');
      const hasUrlConfigSegment = Boolean(configSegment);

      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>NightKnight Cinema — Stremio Addon</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="icon" type="image/png" href="/icon.png">
  <style>
    body {
      background: #090d16 url('/background.png') no-repeat center center fixed;
      background-size: cover;
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      margin: 0;
      padding: 40px 20px;
      box-sizing: border-box;
    }
    .overlay {
      position: fixed;
      inset: 0;
      background: radial-gradient(circle at center, rgba(9, 13, 22, 0.75) 0%, rgba(9, 13, 22, 0.95) 100%);
      z-index: 1;
    }
    .card {
      position: relative;
      z-index: 2;
      background: rgba(18, 24, 38, 0.85);
      backdrop-filter: blur(20px);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 28px;
      padding: 44px;
      max-width: 640px;
      width: 100%;
      text-align: center;
      box-shadow: 0 30px 60px -12px rgba(0, 0, 0, 0.8), 0 0 40px rgba(56, 189, 248, 0.1);
    }
    .logo-img {
      width: 96px;
      height: 96px;
      border-radius: 22px;
      margin-bottom: 16px;
      box-shadow: 0 10px 25px rgba(0, 0, 0, 0.5), 0 0 20px rgba(99, 102, 241, 0.3);
      border: 1px solid rgba(255, 255, 255, 0.2);
    }
    h1 {
      font-size: 32px;
      font-weight: 800;
      margin: 0 0 6px 0;
      letter-spacing: -0.5px;
      background: linear-gradient(135deg, #38bdf8 0%, #818cf8 50%, #c084fc 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .byline {
      font-size: 13px;
      font-weight: 600;
      color: #38bdf8;
      text-transform: uppercase;
      letter-spacing: 1.5px;
      margin-bottom: 16px;
    }
    .subtitle {
      color: #94a3b8;
      font-size: 14.5px;
      line-height: 1.6;
      margin-bottom: 28px;
    }
    .btn {
      display: inline-block;
      background: linear-gradient(135deg, #0ea5e9 0%, #6366f1 50%, #8b5cf6 100%);
      color: #ffffff;
      text-decoration: none;
      font-weight: 700;
      font-size: 16px;
      padding: 15px 36px;
      border-radius: 14px;
      box-shadow: 0 10px 20px -3px rgba(14, 165, 233, 0.4);
      transition: all 0.2s ease;
      cursor: pointer;
      border: none;
    }
    .btn:hover {
      transform: translateY(-2px);
      box-shadow: 0 15px 30px -5px rgba(99, 102, 241, 0.6);
    }
    .features {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 8px 10px;
      text-align: left;
      margin-top: 20px;
      padding-top: 18px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
    }
    @media (max-width: 600px) {
      .features {
        grid-template-columns: 1fr;
        gap: 6px;
      }
    }
    .feature-item {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 11.5px;
      color: #cbd5e1;
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid rgba(255, 255, 255, 0.05);
      padding: 6px 10px;
      border-radius: 8px;
      line-height: 1.3;
    }
    .tag {
      background: rgba(56, 189, 248, 0.15);
      color: #7dd3fc;
      border: 1px solid rgba(56, 189, 248, 0.3);
      padding: 2px 7px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 600;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .config-box {
      margin-top: 28px;
      background: rgba(11, 15, 25, 0.7);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 16px;
      padding: 22px;
      text-align: left;
    }
    .config-box h3 {
      font-size: 15px;
      color: #e2e8f0;
      margin-top: 0;
      margin-bottom: 14px;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .input-group {
      margin-bottom: 16px;
    }
    .input-group label {
      display: block;
      font-size: 12px;
      color: #94a3b8;
      margin-bottom: 6px;
      font-weight: 600;
    }
    .input-group input[type="text"], .input-group select {
      width: 100%;
      background: rgba(26, 34, 52, 0.8);
      border: 1px solid rgba(255, 255, 255, 0.15);
      color: #f8fafc;
      padding: 10px 14px;
      border-radius: 8px;
      font-size: 13px;
      box-sizing: border-box;
    }
    .input-group input[type="text"]:focus, .input-group select:focus {
      outline: none;
      border-color: #38bdf8;
    }
    .checkbox-group {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      color: #cbd5e1;
      margin-bottom: 16px;
    }
    .footer {
      margin-top: 24px;
      font-size: 12px;
      color: #64748b;
    }
    .stats-box {
      margin-top: 24px;
      background: rgba(11, 15, 25, 0.7);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 16px;
      padding: 20px;
      text-align: left;
    }
    .stats-title {
      font-size: 13px;
      font-weight: 700;
      color: #94a3b8;
      text-transform: uppercase;
      letter-spacing: 1.2px;
      margin-bottom: 14px;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
    }
    .stat-card {
      background: rgba(26, 34, 52, 0.6);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 10px;
      padding: 12px 8px;
      text-align: center;
    }
    .stat-val {
      font-size: 18px;
      font-weight: 800;
      color: #38bdf8;
    }
    .stat-lbl {
      font-size: 11px;
      color: #94a3b8;
      margin-top: 4px;
    }
    @media (max-width: 500px) {
      .stats-grid {
        grid-template-columns: repeat(2, 1fr);
      }
      .fb-row {
        flex-direction: column;
      }
    }
    .feedback-box {
      margin-top: 24px;
      background: rgba(11, 15, 25, 0.7);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 16px;
      padding: 20px;
      text-align: left;
    }
    .feedback-title {
      font-size: 13px;
      font-weight: 700;
      color: #94a3b8;
      text-transform: uppercase;
      letter-spacing: 1.2px;
      margin-bottom: 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .fb-form {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin-bottom: 18px;
    }
    .fb-row {
      display: flex;
      gap: 10px;
    }
    .fb-row input, .fb-row select {
      flex: 1;
      padding: 10px 14px;
      background: rgba(15, 23, 42, 0.8);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 8px;
      color: #fff;
      font-size: 13px;
      box-sizing: border-box;
    }
    .fb-row input:focus, .fb-row select:focus, .fb-form textarea:focus {
      outline: none;
      border-color: #38bdf8;
    }
    .fb-form textarea {
      width: 100%;
      padding: 10px 14px;
      background: rgba(15, 23, 42, 0.8);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 8px;
      color: #fff;
      font-size: 13px;
      resize: vertical;
      font-family: inherit;
      box-sizing: border-box;
    }
    .fb-actions {
      display: flex;
      gap: 10px;
      align-items: center;
    }
    .fb-btn {
      padding: 10px 18px;
      background: linear-gradient(135deg, #38bdf8 0%, #6366f1 100%);
      color: #fff;
      border: none;
      border-radius: 8px;
      font-weight: 700;
      font-size: 13px;
      cursor: pointer;
      transition: all 0.2s ease;
    }
    .fb-btn:hover {
      opacity: 0.9;
      transform: translateY(-1px);
    }
    .gh-link-btn {
      padding: 9px 14px;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.15);
      border-radius: 8px;
      color: #e2e8f0;
      text-decoration: none;
      font-weight: 600;
      font-size: 12px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: all 0.2s;
    }
    .gh-link-btn:hover {
      background: rgba(255, 255, 255, 0.12);
      color: #38bdf8;
      border-color: #38bdf8;
    }
    .fb-status {
      font-size: 12px;
      min-height: 16px;
    }
    .fb-status.success { color: #4ade80; }
    .fb-status.error { color: #f87171; }
    .fb-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
      max-height: 280px;
      overflow-y: auto;
      padding-right: 4px;
    }
    .fb-item {
      background: rgba(26, 34, 52, 0.45);
      border: 1px solid rgba(255, 255, 255, 0.05);
      border-radius: 10px;
      padding: 12px 14px;
    }
    .fb-item-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 6px;
    }
    .fb-author {
      font-weight: 700;
      font-size: 13px;
      color: #e2e8f0;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .fb-badge {
      font-size: 10px;
      padding: 2px 7px;
      border-radius: 12px;
      background: rgba(56, 189, 248, 0.15);
      color: #38bdf8;
      font-weight: 600;
    }
    .fb-badge.creator {
      background: rgba(245, 158, 11, 0.2);
      color: #fbbf24;
      border: 1px solid rgba(245, 158, 11, 0.3);
    }
    .fb-category-tag {
      font-size: 11px;
      color: #94a3b8;
    }
    .fb-item-msg {
      font-size: 13px;
      color: #cbd5e1;
      line-height: 1.5;
      word-break: break-word;
    }
    .fb-time {
      font-size: 10px;
      color: #64748b;
      margin-top: 6px;
    }
    .author-link {
      color: #38bdf8;
      text-decoration: none;
      font-weight: 700;
      transition: color 0.2s;
    }
    .author-link:hover {
      color: #818cf8;
      text-decoration: underline;
    }
    .developer-box {
      margin-top: 24px;
      background: linear-gradient(135deg, rgba(30, 41, 59, 0.7) 0%, rgba(15, 23, 42, 0.8) 100%);
      border: 1px solid rgba(56, 189, 248, 0.25);
      border-radius: 16px;
      padding: 20px;
      text-align: left;
    }
    .dev-header {
      display: flex;
      align-items: center;
      gap: 14px;
      margin-bottom: 16px;
    }
    .dev-avatar {
      font-size: 26px;
      background: rgba(56, 189, 248, 0.12);
      border: 1px solid rgba(56, 189, 248, 0.3);
      border-radius: 12px;
      width: 48px;
      height: 48px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .dev-info {
      flex: 1;
    }
    .dev-name {
      font-size: 15px;
      font-weight: 800;
      color: #f8fafc;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .dev-sub {
      font-size: 12px;
      color: #94a3b8;
      margin-top: 3px;
      line-height: 1.4;
    }
    .dev-links {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
    }
    @media (max-width: 600px) {
      .dev-links {
        grid-template-columns: 1fr;
      }
    }
    .dev-btn {
      padding: 11px 14px;
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 10px;
      color: #e2e8f0;
      text-decoration: none;
      font-size: 12px;
      font-weight: 600;
      display: flex;
      align-items: center;
      justify-content: center;
      text-align: center;
      transition: all 0.2s ease;
    }
    .dev-btn:hover {
      background: rgba(56, 189, 248, 0.15);
      border-color: #38bdf8;
      color: #38bdf8;
      transform: translateY(-1px);
    }
    .dev-btn.primary {
      background: linear-gradient(135deg, rgba(56, 189, 248, 0.22) 0%, rgba(99, 102, 241, 0.28) 100%);
      border-color: rgba(56, 189, 248, 0.45);
      color: #fff;
    }
    .dev-btn.primary:hover {
      background: linear-gradient(135deg, rgba(56, 189, 248, 0.35) 0%, rgba(99, 102, 241, 0.45) 100%);
      border-color: #38bdf8;
    }
    .guide-box {
      margin-top: 24px;
      background: rgba(15, 23, 42, 0.7);
      border: 1px solid rgba(56, 189, 248, 0.25);
      border-radius: 16px;
      padding: 20px;
      text-align: left;
    }
    .guide-header {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 16px;
    }
    .guide-icon {
      font-size: 24px;
      background: rgba(56, 189, 248, 0.12);
      border: 1px solid rgba(56, 189, 248, 0.3);
      border-radius: 10px;
      width: 44px;
      height: 44px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .guide-main-title {
      font-size: 15px;
      font-weight: 800;
      color: #f8fafc;
    }
    .guide-main-sub {
      font-size: 12px;
      color: #94a3b8;
      margin-top: 2px;
    }
    .guide-steps {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .guide-item {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      background: rgba(255, 255, 255, 0.02);
      border: 1px solid rgba(255, 255, 255, 0.06);
      border-radius: 10px;
      padding: 10px 12px;
    }
    .guide-num {
      width: 22px;
      height: 22px;
      background: #38bdf8;
      color: #0b0f19;
      font-weight: 800;
      font-size: 12px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      margin-top: 1px;
    }
    .guide-text {
      font-size: 12px;
      color: #cbd5e1;
      line-height: 1.5;
    }
    .guide-text strong {
      color: #38bdf8;
    }
    .guide-text em {
      color: #f1f5f9;
      font-style: normal;
      text-decoration: underline;
    }
  </style>
</head>
<body>
  <div class="overlay"></div>
  <div class="card">
    <img src="/icon.png" alt="NightKnight Logo" class="logo-img">
    <h1>NightKnight Cinema <span style="font-size: 14px; font-weight: 700; vertical-align: middle; background: rgba(56, 189, 248, 0.16); border: 1px solid rgba(56, 189, 248, 0.42); color: #38bdf8; -webkit-text-fill-color: #38bdf8; padding: 3px 10px; border-radius: 999px; letter-spacing: 0.4px;">v2.0</span></h1>
    <div class="byline">Crafted by <a href="https://github.com/NightKnight24" target="_blank" class="author-link">NightKnight (@NightKnight24)</a></div>
    <div class="subtitle">The ultimate all-in-one cinema & media hub: Multi-Indexer Stream Failover &amp; Resolution Priority Sorter, Native Multi-Language Subtitles (80+ languages), Regional Live TV, 24/7 Music TV &amp; Live Radios, DRM-Free Cinema, YouTube in-app playback, BYOA streaming hubs (Netflix, BBC iPlayer, ITVX, Channel 4, Disney+, Prime, Max, Hotstar), Curated Franchises &amp; CAM/Screener Shield.</div>
    
    <div class="features">
      <div class="feature-item">
        <span class="tag">⚡ Real-Debrid</span>
        <span>Instant cached cloud streams & 0-buffer 4K</span>
      </div>
      <div class="feature-item">
        <span class="tag">💬 80+ Subtitles</span>
        <span>Built-in multi-language subtitles for any title</span>
      </div>
      <div class="feature-item">
        <span class="tag">🛡️ Speed Shield</span>
        <span>Smart speed scoring & buffer risk filters</span>
      </div>
      <div class="feature-item">
        <span class="tag">📺 Live TV & Guides</span>
        <span>Regional Free-to-Air TV & 24/7 live music</span>
      </div>
      <div class="feature-item">
        <span class="tag">🍿 Universes</span>
        <span>Marvel, Star Wars & Bond in viewing order</span>
      </div>
      <div class="feature-item">
        <span class="tag">🇬🇧 Streaming Hubs</span>
        <span>Launch BBC iPlayer, Netflix, Disney+ & Prime</span>
      </div>
      <div class="feature-item">
        <span class="tag">🎬 Trailers & DRM-Free</span>
        <span>Official studio trailers & public domain classics</span>
      </div>
      <div class="feature-item">
        <span class="tag">🔊 Cinema Audio</span>
        <span>Dolby Vision, Atmos, HDR10+ & IMAX detection</span>
      </div>
    </div>

    <div class="config-box">
      <h3>⚙️ Personal Addon Configuration</h3>
      <div class="input-group">
        <label>Your Region (for Streaming Services & Live TV Guide):</label>
        <select id="region-select">
          <option value="GB" ${initialRegion === 'GB' ? 'selected' : ''}>🇬🇧 United Kingdom (Free-to-Air, BBC iPlayer, ITVX, Channel 4, My5, Sky Go, NOW)</option>
          <option value="US" ${initialRegion === 'US' ? 'selected' : ''}>🇺🇸 United States (US Networks, Hulu, Peacock, Max, Prime, Disney+)</option>
          <option value="CA" ${initialRegion === 'CA' ? 'selected' : ''}>🇨🇦 Canada (CityNews, Qello Concerts, Stingray, Crave, Prime, Disney+)</option>
          <option value="AU" ${initialRegion === 'AU' ? 'selected' : ''}>🇦🇺 Australia (ABC News, Sky News AU, Qwest TV, SBS PopAsia, Stan, Disney+)</option>
          <option value="IE" ${initialRegion === 'IE' ? 'selected' : ''}>🇮🇪 Ireland (RTÉ 2FM, France 24 / Europe News, GREAT! Movies, Sky Go, NOW)</option>
          <option value="IN" ${initialRegion === 'IN' ? 'selected' : ''}>🇮🇳 India (Bollywood Music, Movies, Live TV & Radios, Hotstar, JioCinema, ZEE5)</option>
          <option value="DE" ${initialRegion === 'DE' ? 'selected' : ''}>🇩🇪 Germany (Das Erste, ZDF, ARTE, Tagesschau, Free-TV & Regional)</option>
          <option value="FR" ${initialRegion === 'FR' ? 'selected' : ''}>🇫🇷 France (France 24, ARTE, TV5Monde, Free-TV & Regional)</option>
          <option value="ES" ${initialRegion === 'ES' ? 'selected' : ''}>🇪🇸 Spain (RTVE, Teledeporte, Free-TV & Regional)</option>
          <option value="IT" ${initialRegion === 'IT' ? 'selected' : ''}>🇮🇹 Italy (RAI, SuperTennis, Free-TV & Regional)</option>
          <option value="NL" ${initialRegion === 'NL' ? 'selected' : ''}>🇳🇱 Netherlands (NPO, NOS, Free-TV & Regional)</option>
          <option value="BR" ${initialRegion === 'BR' ? 'selected' : ''}>🇧🇷 Brazil (TV Brasil, Record, Free-TV & Regional)</option>
          <option value="MX" ${initialRegion === 'MX' ? 'selected' : ''}>🇲🇽 Mexico (Multimedios, Once TV, Free-TV & Regional)</option>
          <option value="ALL" ${initialRegion === 'ALL' ? 'selected' : ''}>🌍 Global — All 2,200+ World Live TV Channels</option>
        </select>
        <div style="font-size: 11px; color: #94a3b8; margin-top: 6px;">
          📍 Automatically configures your local <strong>Live TV & Guide</strong> channel lineup (including 2,200+ Free-TV / IPTV-Org channels with Multi-Server Failover) and regional BYOA streaming hubs.
        </div>
      </div>

      <div class="input-group" style="background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.28); border-radius: 8px; padding: 14px; margin-top: 14px; margin-bottom: 14px;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
          <label style="font-size: 13px; font-weight: 700; color: #6ee7b7; margin-bottom: 0;">🌍 Priority Language, Dubbing &amp; Best Stream Sorter</label>
          <span style="font-size: 11px; color: #94a3b8; background: rgba(255,255,255,0.06); padding: 2px 8px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.1);">180+ Languages</span>
        </div>
        ${initialInvalidPrefLang ? `<div style="background: rgba(234, 179, 8, 0.14); border: 1px solid rgba(234, 179, 8, 0.45); color: #fde68a; border-radius: 6px; padding: 8px 10px; font-size: 12px; margin-bottom: 10px;">⚠️ Unrecognized language code <code>${initialInvalidPrefLang}</code> in your link — please pick a valid language below and click <strong>Install on Stremio</strong>.</div>` : ''}
        <label style="font-size: 12px; color: #cbd5e1; margin-top: 4px;">Preferred Audio &amp; Subtitle Language:</label>
        <input type="text" id="pref-lang-filter" placeholder="Filter 180+ languages (e.g. Tamil, Malayalam, Telugu, Spanish)..." autocomplete="off" style="margin-bottom: 6px; font-size: 12px; padding: 7px 10px;">
        <select id="pref-lang-select" style="margin-bottom: 10px;">
          ${renderPrefLangOptions(initialPrefLang)}
        </select>
        <label style="font-size: 12px; color: #cbd5e1;">Dubbing &amp; Audio Priority Mode:</label>
        <select id="dub-pref-select" style="margin-bottom: 10px;">
          <option value="dub_or_orig" ${initialDubPref === 'dub_or_orig' ? 'selected' : ''}>⚡ Smart Best Match: Preferred Language, Dubbed/Multi-Audio + Best Stream First</option>
          <option value="dub_first" ${initialDubPref === 'dub_first' ? 'selected' : ''}>🎙️ Dubbed Priority: Put Dubbed &amp; Multi-Audio Streams in Preferred Language First</option>
          <option value="sub_orig" ${initialDubPref === 'sub_orig' ? 'selected' : ''}>💬 Subbed / Original Audio Priority: Original Audio + Multi-Subs First</option>
        </select>
        <label style="font-size: 12px; color: #cbd5e1;">Preferred Resolution &amp; Stream Quality Priority:</label>
        <select id="max-quality-select" style="margin-bottom: 10px;">
          <option value="any" ${initialMaxQuality === 'any' ? 'selected' : ''}>🎬 Best Available (4K UHD + 1080p Full HD — Default)</option>
          <option value="1080p" ${initialMaxQuality === '1080p' ? 'selected' : ''}>📺 1080p Full HD Priority (Fastest Load for TV, Firestick &amp; Mobile)</option>
          <option value="4k_only" ${initialMaxQuality === '4k_only' ? 'selected' : ''}>💎 4K Ultra HD / Dolby Vision / HDR Priority (Home Theater)</option>
        </select>
        <label style="font-size: 12px; color: #cbd5e1;">Subtitle Track Mode (Full Dialogue vs. Signs &amp; Forced):</label>
        <select id="sub-mode-select" style="margin-bottom: 10px;">
          <option value="all" ${initialSubMode === 'all' ? 'selected' : ''}>💬 All Subtitles + Signs &amp; Forced Tracks (Default)</option>
          <option value="signs_only" ${initialSubMode === 'signs_only' ? 'selected' : ''}>🪧 Signs &amp; Forced Subtitles Only (Best for Dubs &amp; On-Screen Text)</option>
        </select>
        <label style="font-size: 12px; color: #cbd5e1;">Optional SubDL API Key (Adds 90+ language SubDL catalog alongside OpenSubtitles):</label>
        <input type="password" id="subdl-apikey-input" value="${initialSubdlApiKey}" placeholder="Optional SubDL API Key (from subdl.com account)" autocomplete="off" style="margin-bottom: 10px;">
        <label style="font-size: 12px; color: #cbd5e1;">Optional SubSource API Key (Adds 118-language SubSource / Subscene archive):</label>
        <input type="password" id="subsource-apikey-input" value="${initialSubsourceApiKey}" placeholder="Optional SubSource API Key (from subsource.net account)" autocomplete="off">
        <div style="font-size: 11px; color: #94a3b8; margin-top: 8px; line-height: 1.4;">
          💬 Automatically ranks streams by your language, dubbing, resolution priority &amp; multi-indexer failover, demotes CAM/Screener rips, and puts matching UTF-8 subtitles (plus clean 🪧 Signs &amp; Forced tracks) at the top for every movie, series, anime, DRM-Free classic &amp; YouTube video.
        </div>
      </div>
      <div class="input-group" style="background: rgba(59, 130, 246, 0.08); border: 1px solid rgba(59, 130, 246, 0.3); border-radius: 8px; padding: 14px; margin-top: 14px; margin-bottom: 16px;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
          <label style="font-size: 13px; font-weight: 700; color: #93c5fd; margin-bottom: 0;">⚡ Real-Debrid API Token</label>
          <span style="font-size: 11px; color: #94a3b8; background: rgba(255,255,255,0.06); padding: 2px 8px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.1);">Optional • Off by Default</span>
        </div>
        <div style="position: relative; display: flex; align-items: center;">
          <input type="password" id="rd-input" value="${initialRealDebrid}" placeholder="Leave blank for free P2P, or paste your Real-Debrid token..." autocomplete="off" style="width: 100%; padding-right: 70px;">
          <button type="button" id="toggle-rd-vis" style="position: absolute; right: 8px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15); color: #cbd5e1; border-radius: 6px; padding: 4px 8px; font-size: 11px; cursor: pointer;">Show</button>
        </div>
        <div style="font-size: 11px; color: #94a3b8; margin-top: 8px; line-height: 1.4;">
          🚀 <strong>Off by default</strong>: If left blank, NightKnight Cinema scrapes free tokenless P2P sources (<code>Torrentio + StremThru Torz + TorrentsDB + Peerflix</code>). If you paste your Real-Debrid token, it scrapes RD cloud sources in parallel (<code>Torrentio RD + StremThru Torz RD + Comet RD + TorrentsDB RD + Jackettio RD</code>) for instant zero-P2P HTTPS streaming. Find your token at <a href="https://real-debrid.com/apitoken" target="_blank" style="color: #60a5fa; text-decoration: underline;">real-debrid.com/apitoken</a>.
        </div>
      </div>

      <div class="input-group" style="background: rgba(239, 68, 68, 0.08); border: 1px solid rgba(239, 68, 68, 0.28); border-radius: 8px; padding: 14px; margin-bottom: 14px;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
          <label style="font-size: 13px; font-weight: 700; color: #fca5a5; margin-bottom: 0;">📺 YouTube Hub &amp; Creator Subscriptions (BYOA)</label>
          <span style="font-size: 11px; color: #94a3b8; background: rgba(255,255,255,0.06); padding: 2px 8px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.1);">Optional</span>
        </div>
        <input type="text" id="yt-subs-input" value="${initialYoutubeSubs}" placeholder="@MrBeast, @mkbhd, @SkyNews, @LofiGirl" style="margin-bottom: 8px;">
        <input type="password" id="yt-apikey-input" value="${initialYoutubeApiKey}" placeholder="Optional YouTube Data API v3 Key (AIza...)" autocomplete="off">
        <div style="font-size: 11px; color: #94a3b8; margin-top: 6px;">
          ▶️ Pin favorite YouTube @Handles or Channel IDs into <strong>My Subscriptions (BYOA)</strong>, with ad-free direct Stremio playback &amp; premiere alerts.
        </div>
      </div>

      <div class="input-group" style="background: rgba(168, 85, 247, 0.08); border: 1px solid rgba(168, 85, 247, 0.3); border-radius: 8px; padding: 14px; margin-bottom: 16px;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
          <label style="font-size: 13px; font-weight: 700; color: #d8b4fe; margin-bottom: 0;">🟣 Twitch Followed Streamers (BYOA)</label>
          <span style="font-size: 11px; color: #94a3b8; background: rgba(255,255,255,0.06); padding: 2px 8px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.1);">Optional</span>
        </div>
        <input type="text" id="twitch-follows-input" value="${initialTwitchFollows}" placeholder="blastpremier, shroud, kaicenat, nasa" style="margin-bottom: 8px;">
        <input type="password" id="twitch-clientid-input" value="${initialTwitchClientId}" placeholder="Optional custom Twitch Client-ID" autocomplete="off">
        <div style="font-size: 11px; color: #94a3b8; margin-top: 6px;">
          📡 Track your favorite Twitch creators in <strong>My Followed Streamers (BYOA)</strong> with ad-free 1080p60 HLS live feeds, VODs, Clips &amp; Scheduled stream Calendar alerts.
        </div>
      </div>

      <div class="input-group">
        <label>Upstream Scraper (Default: Torrentio, or paste custom Scraper URL):</label>
        <input type="text" id="upstream-input" value="${initialUpstream}" placeholder="https://torrentio.strem.fun" style="margin-bottom: 10px;">
        <label style="font-size: 12px; color: #cbd5e1;">Optional Personal TMDb API Key (Leave blank to use the rate-limit-shared fallback key):</label>
        <input type="password" id="tmdb-apikey-input" value="${initialTmdbApiKey}" placeholder="Optional TMDb API v3 key or v4 Read Access Token..." autocomplete="off">
      </div>
      <div class="checkbox-group">
        <input type="checkbox" id="filter-buffer-risk" ${initialHideRisk ? 'checked' : ''}>
        <label for="filter-buffer-risk">Auto-hide high buffer risk streams (&lt; 10 seeders on huge files)</label>
      </div>
    </div>

    <div id="reinstall-notice" style="display: none; background: rgba(59, 130, 246, 0.14); border: 1px solid rgba(59, 130, 246, 0.45); color: #bfdbfe; border-radius: 8px; padding: 9px 12px; font-size: 12px; margin-top: 12px;">
      ℹ️ Settings changed — click <strong>🚀 Install on Stremio</strong> (or copy the updated Manifest Link) to apply them in Stremio.
    </div>

    <div style="display: flex; gap: 12px; margin-top: 14px; margin-bottom: 8px; flex-wrap: wrap;">
      <a id="install-btn" href="stremio://${rootUrl.replace(/^https?:\/\//, '')}/manifest.json" class="btn" style="flex: 1.3; min-width: 200px; margin-bottom: 0;">🚀 Install on Stremio</a>
      <button id="copy-manifest-btn" type="button" class="btn" style="flex: 1; min-width: 180px; margin-bottom: 0; background: linear-gradient(135deg, #334155, #1e293b); border: 1px solid rgba(255,255,255,0.15); box-shadow: none;">📋 Copy Manifest Link</button>
    </div>
    <div style="font-size: 11px; color: #94a3b8; margin-bottom: 18px; text-align: center;">
      🔒 Stremio stores your config inside the generated manifest URL itself — keep that link private if you entered any API keys or tokens.
    </div>

    <!-- Stremio Addons Star Callout -->
    <div style="background: linear-gradient(135deg, rgba(234, 179, 8, 0.12), rgba(168, 85, 247, 0.12)); border: 1px solid rgba(234, 179, 8, 0.4); border-radius: 12px; padding: 14px 18px; margin-bottom: 16px; display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;">
      <div style="display: flex; align-items: center; gap: 14px; flex: 1; min-width: 240px;">
        <div style="font-size: 28px; line-height: 1;">⭐</div>
        <div style="flex: 1;">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <span style="font-weight: 700; font-size: 14px; color: #fef08a;">Star us on Stremio-Addons!</span>
            <span style="font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; background: rgba(234, 179, 8, 0.2); border: 1px solid rgba(234, 179, 8, 0.55); color: #fde047; padding: 2px 7px; border-radius: 999px;">Help Us Hit Top 100</span>
          </div>
          <div style="font-size: 12px; color: #cbd5e1; margin-top: 2px;">Leave a quick 1-click star on the Stremio Addons Registry to boost NightKnight Cinema into the global top rankings!</div>
        </div>
      </div>
      <a href="https://stremio-addons.net/addons/nightknight-cinema" target="_blank" rel="noopener" style="background: linear-gradient(135deg, #eab308, #a855f7); color: #0f172a; text-decoration: none; font-weight: 800; font-size: 13px; padding: 10px 18px; border-radius: 8px; display: inline-flex; align-items: center; gap: 8px; box-shadow: 0 4px 14px rgba(234, 179, 8, 0.35); white-space: nowrap; transition: transform 0.15s ease;">
        <span>⭐ Leave a Star (stremio-addons.net) →</span>
      </a>
    </div>

    <div style="background: linear-gradient(135deg, rgba(236, 72, 153, 0.1), rgba(139, 92, 246, 0.1)); border: 1px solid rgba(236, 72, 153, 0.3); border-radius: 12px; padding: 14px 18px; margin-bottom: 24px; display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;">
      <div style="display: flex; align-items: center; gap: 14px; flex: 1; min-width: 240px;">
        <div style="font-size: 28px; line-height: 1;">👑</div>
        <div style="flex: 1;">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <span style="font-weight: 700; font-size: 14px; color: #fdf2f8;">Enjoying NightKnight Cinema v2.0?</span>
            <span style="font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; background: rgba(236, 72, 153, 0.2); border: 1px solid rgba(236, 72, 153, 0.45); color: #f9a8d4; padding: 2px 7px; border-radius: 999px;">Community Goal</span>
          </div>
          <div style="font-size: 12px; color: #cbd5e1; margin-top: 2px;">Support 2.0 server uptime, send a surprise mystery gift 🎁, or contribute toward the next community server upgrade on my privacy-protected Throne wishlist!</div>
        </div>
      </div>
      <a href="https://throne.com/nightknight24" target="_blank" style="background: linear-gradient(135deg, #ec4899, #8b5cf6); color: #fff; text-decoration: none; font-weight: 700; font-size: 13px; padding: 10px 18px; border-radius: 8px; display: inline-flex; align-items: center; gap: 8px; box-shadow: 0 4px 14px rgba(236, 72, 153, 0.35); white-space: nowrap; transition: transform 0.15s ease;">
        <span>🎁 Wishlist &amp; Surprise Gifts →</span>
      </a>
    </div>

    <div class="guide-box">
      <div class="guide-header">
        <div class="guide-icon">📖</div>
        <div>
          <div class="guide-main-title">How to Use NightKnight Cinema</div>
          <div class="guide-main-sub">Step-by-step guide to get the most out of every feature</div>
        </div>
      </div>
      <div class="guide-steps">
        <div class="guide-item">
          <div class="guide-num">1</div>
          <div class="guide-text">
            <strong>Choose Your Region:</strong> Select your country (UK, US, Canada, Australia, Ireland, India) above. This tailors your <em>Live TV & Guide</em> channels and local catch-up hubs (BBC iPlayer, ITVX, Channel 4, CBC, ABC, Hotstar, JioCinema).
          </div>
        </div>
        <div class="guide-item">
          <div class="guide-num">2</div>
          <div class="guide-text">
            <strong>Install on Stremio:</strong> Click <strong>🚀 Install on Stremio</strong>. On Mobile, Fire TV, or Android TV, hold down or copy the button link and paste it into Stremio's Addon search bar.
          </div>
        </div>
        <div class="guide-item">
          <div class="guide-num">3</div>
          <div class="guide-text">
            <strong>Watch Live TV & TV Guide:</strong> In Stremio, open the <strong>Live TV & Guide</strong> catalog. Click any channel to view the real-time TV Guide (Now Airing + Today's Schedule). Hit Play to stream unencrypted HD broadcasts natively!
          </div>
        </div>
        <div class="guide-item">
          <div class="guide-num">4</div>
          <div class="guide-text">
            <strong>Set Broadcast &amp; Release Reminders:</strong> Click <strong>+ (Add to Library)</strong> on any channel, upcoming movie, or series. Stremio will automatically trigger alerts on your desktop or phone when the show goes live or hits theaters!
          </div>
        </div>
        <div class="guide-item">
          <div class="guide-num">5</div>
          <div class="guide-text">
            <strong>Native DRM-Free Cinema:</strong> Browse <strong>DRM-Free Cinema & Classics</strong> for verified public domain horror, sci-fi, and noir that stream instantly inside Stremio's built-in player with zero buffering risk.
          </div>
        </div>
        <div class="guide-item">
          <div class="guide-num">6</div>
          <div class="guide-text">
            <strong>Search Anything:</strong> Use Stremio's global search bar to search for actors, directors (full filmographies), or any YouTube video or creator.
          </div>
        </div>
      </div>
      <div style="margin-top: 14px; text-align: center;">
        <a href="https://github.com/NightKnight24/nightknight-cinema#readme" target="_blank" class="dev-btn" style="display: inline-flex; width: auto; padding: 9px 18px; font-size: 12px; margin: 0 auto;">
          📚 View Full GitHub Documentation & Setup Guide →
        </a>
      </div>
    </div>

    <div class="stats-box">
      <div class="stats-title">📊 Live Addon Statistics</div>
      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-val" id="stat-installs">${Math.max(STATS.estimatedInstalls, STATS.uniqueClients.size)}</div>
          <div class="stat-lbl">Active Users</div>
        </div>
        <div class="stat-card">
          <div class="stat-val" id="stat-manifests">${STATS.manifestRequests.toLocaleString()}</div>
          <div class="stat-lbl">Manifest Hits</div>
        </div>
        <div class="stat-card">
          <div class="stat-val" id="stat-streams">${STATS.streamRequests.toLocaleString()}</div>
          <div class="stat-lbl">Streams Served</div>
        </div>
        <div class="stat-card">
          <div class="stat-val" id="stat-requests">${STATS.totalRequests.toLocaleString()}</div>
          <div class="stat-lbl">Total Requests</div>
        </div>
      </div>

      <div style="margin-top: 14px; background: rgba(249, 115, 22, 0.08); border: 1px solid rgba(249, 115, 22, 0.28); border-radius: 12px; padding: 12px 14px; text-align: left;">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 8px;">
          <span style="font-size: 12px; font-weight: 700; color: #fdba74; text-transform: uppercase; letter-spacing: 0.6px;">☁️ Cloudflare Global Edge &amp; Quota Shield</span>
          <span style="font-size: 11px; color: #cbd5e1; background: rgba(15,23,42,0.7); padding: 2px 8px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.1);">Edge POP: <strong id="cf-colo" style="color: #38bdf8;">GLOBAL</strong></span>
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center; font-size: 12px; color: #cbd5e1; gap: 12px; flex-wrap: wrap; margin-bottom: 8px;">
          <span>⚡ Free Edge Cache Hits: <strong id="cf-cache-hits" style="color: #4ade80;">0</strong> <span style="color: #94a3b8;">(0 quota cost)</span></span>
          <span>📊 Dynamic Quota Used: <strong id="cf-quota-text" style="color: #f8fafc;">0 / 100,000 (0%)</strong></span>
        </div>
        <div style="width: 100%; height: 6px; background: rgba(15, 23, 42, 0.8); border-radius: 999px; overflow: hidden;">
          <div id="cf-quota-bar" style="width: 1%; height: 100%; background: linear-gradient(90deg, #f97316, #38bdf8); border-radius: 999px; transition: width 0.4s ease;"></div>
        </div>
      </div>

      <div style="margin-top: 18px; padding-top: 14px; border-top: 1px solid rgba(255,255,255,0.08);">
        <div class="stats-title" style="margin-bottom: 10px;">🌍 Global Audience by Country</div>
        <div id="country-breakdown-list" style="display: flex; flex-wrap: wrap; gap: 8px; justify-content: center;">
          <span style="font-size: 12px; color: #64748b;">Loading regional telemetry...</span>
        </div>
      </div>

      <div style="margin-top: 18px; padding-top: 14px; border-top: 1px solid rgba(255,255,255,0.08);">
        <div class="stats-title" style="margin-bottom: 10px;">🔥 Trending on NightKnight Leaderboards</div>
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; text-align: left;">
          <div style="background: rgba(15, 23, 42, 0.55); border: 1px solid rgba(255,255,255,0.07); border-radius: 10px; padding: 10px;">
            <div style="font-size: 11px; font-weight: 700; color: #f87171; text-transform: uppercase; letter-spacing: 0.4px; margin-bottom: 6px;">🎬 Top Movies</div>
            <div id="top-movies-list" style="font-size: 12px; color: #cbd5e1; line-height: 1.55;">Loading...</div>
          </div>
          <div style="background: rgba(15, 23, 42, 0.55); border: 1px solid rgba(255,255,255,0.07); border-radius: 10px; padding: 10px;">
            <div style="font-size: 11px; font-weight: 700; color: #60a5fa; text-transform: uppercase; letter-spacing: 0.4px; margin-bottom: 6px;">📺 Top Series</div>
            <div id="top-series-list" style="font-size: 12px; color: #cbd5e1; line-height: 1.55;">Loading...</div>
          </div>
          <div style="background: rgba(15, 23, 42, 0.55); border: 1px solid rgba(255,255,255,0.07); border-radius: 10px; padding: 10px;">
            <div style="font-size: 11px; font-weight: 700; color: #c084fc; text-transform: uppercase; letter-spacing: 0.4px; margin-bottom: 6px;">📡 Top Live Channels</div>
            <div id="top-channels-list" style="font-size: 12px; color: #cbd5e1; line-height: 1.55;">Loading...</div>
          </div>
        </div>
      </div>

      <div style="margin-top: 18px; padding-top: 14px; border-top: 1px solid rgba(255,255,255,0.08); text-align: left;">
        <div class="stats-title" style="margin-bottom: 10px;">⚡ Live Global Stream &amp; Request Feed</div>
        <div id="recent-activity-list" style="display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: #cbd5e1;">
          <div style="color: #64748b; font-size: 12px;">Waiting for live traffic...</div>
        </div>
      </div>
    </div>

    <div class="feedback-box">
      <div class="feedback-title">
        <span>💬 Community Feedback & Comments</span>
        <a href="https://github.com/NightKnight24/nightknight-cinema/issues" target="_blank" class="gh-link-btn" style="padding: 4px 10px; font-size: 11px;">GitHub Community & Issues</a>
      </div>

      <form id="fb-form" class="fb-form" onsubmit="event.preventDefault(); submitFeedback();">
        <div class="fb-row">
          <input type="text" id="fb-name" placeholder="Your Name or Handle (optional)" maxlength="30">
          <select id="fb-category">
            <option value="Feature Request">💡 Feature Request</option>
            <option value="Streaming Service">📺 Streaming Service</option>
            <option value="Bug Report">🐛 Bug Report</option>
            <option value="Review">⭐ Review / Praise</option>
            <option value="General Feedback" selected>💬 General Comment</option>
          </select>
        </div>
        <textarea id="fb-msg" placeholder="Share your feedback, report a bug, or request a feature / streaming service..." rows="3" maxlength="500" required></textarea>
        <div class="fb-actions">
          <button type="submit" id="fb-submit" class="fb-btn">🚀 Post Comment</button>
          <a href="https://github.com/NightKnight24/nightknight-cinema/issues/new/choose" target="_blank" class="gh-link-btn">🐙 GitHub Issue</a>
        </div>
        <div id="fb-status" class="fb-status"></div>
      </form>

      <div class="stats-title" style="margin-bottom: 10px; font-size: 11px;">Recent Community Comments</div>
      <div id="fb-list" class="fb-list">
        <div style="color: #64748b; font-size: 12px; text-align: center; padding: 12px;">Loading community feedback...</div>
      </div>
    </div>

    <div class="developer-box">
      <div class="dev-header">
        <div class="dev-avatar">⚔️</div>
        <div class="dev-info">
          <div class="dev-name">
            <span>NightKnight Developer Hub</span>
            <span class="fb-badge creator">Creator</span>
          </div>
          <div class="dev-sub">Explore all my open-source projects, discuss features, review code, or report issues directly on GitHub.</div>
        </div>
      </div>
      <div class="dev-links">
        <a href="https://throne.com/nightknight24" target="_blank" class="dev-btn" style="background: linear-gradient(135deg, rgba(236,72,153,0.25), rgba(139,92,246,0.25)); border-color: rgba(236,72,153,0.5); color: #f472b6; font-weight: 700;">
          <span>👑 Throne Wishlist</span>
        </a>
        <a href="https://github.com/NightKnight24" target="_blank" class="dev-btn primary">
          <span>🐙 View All Projects</span>
        </a>
        <a href="https://github.com/NightKnight24/nightknight-cinema/discussions" target="_blank" class="dev-btn">
          <span>💬 Join Discussions</span>
        </a>
        <a href="https://github.com/NightKnight24/nightknight-cinema/issues" target="_blank" class="dev-btn">
          <span>🐛 Report / Review Issues</span>
        </a>
      </div>
    </div>

    <div class="footer">NightKnight Cinema • v${ADDON_VERSION} • <a href="https://throne.com/nightknight24" target="_blank" style="color: #f472b6; text-decoration: underline; margin-right: 8px;">👑 Wishlist on Throne</a> • <a href="https://github.com/NightKnight24" target="_blank" class="author-link">Follow @NightKnight24 on GitHub</a></div>
  </div>

  <script>
    const HAS_URL_CONFIG = ${hasUrlConfigSegment};
    const PREFS_STORAGE_KEY = 'nk_cinema_prefs_v1';

    function loadSavedNonSecretPrefs() {
      if (HAS_URL_CONFIG) return;
      try {
        const raw = localStorage.getItem(PREFS_STORAGE_KEY);
        if (!raw) return;
        const p = JSON.parse(raw);
        if (!p || typeof p !== 'object') return;
        if (p.region && document.getElementById('region-select')) document.getElementById('region-select').value = p.region;
        if (p.prefLang && document.getElementById('pref-lang-select')) document.getElementById('pref-lang-select').value = p.prefLang;
        if (p.dubPref && document.getElementById('dub-pref-select')) document.getElementById('dub-pref-select').value = p.dubPref;
        if (p.maxQuality && document.getElementById('max-quality-select')) document.getElementById('max-quality-select').value = p.maxQuality;
        if (p.subMode && document.getElementById('sub-mode-select')) document.getElementById('sub-mode-select').value = p.subMode;
        if (typeof p.hideRisk === 'boolean' && document.getElementById('filter-buffer-risk')) document.getElementById('filter-buffer-risk').checked = p.hideRisk;
        if (p.upstream && document.getElementById('upstream-input')) document.getElementById('upstream-input').value = p.upstream;
        if (p.youtubeSubs && document.getElementById('yt-subs-input')) document.getElementById('yt-subs-input').value = p.youtubeSubs;
        if (p.twitchFollows && document.getElementById('twitch-follows-input')) document.getElementById('twitch-follows-input').value = p.twitchFollows;
      } catch (_) {}
    }

    function updateInstallLink(userChanged = false) {
      const upstream = document.getElementById('upstream-input').value.trim() || 'https://torrentio.strem.fun';
      const region = document.getElementById('region-select').value;
      const prefLang = document.getElementById('pref-lang-select') ? document.getElementById('pref-lang-select').value : 'en';
      const dubPref = document.getElementById('dub-pref-select') ? document.getElementById('dub-pref-select').value : 'dub_or_orig';
      const maxQuality = document.getElementById('max-quality-select') ? document.getElementById('max-quality-select').value : 'any';
      const subMode = document.getElementById('sub-mode-select') ? document.getElementById('sub-mode-select').value : 'all';
      const hideRisk = document.getElementById('filter-buffer-risk').checked;
      const realDebrid = document.getElementById('rd-input') ? document.getElementById('rd-input').value.trim() : '';
      const youtubeSubs = document.getElementById('yt-subs-input') ? document.getElementById('yt-subs-input').value.trim() : '';
      const youtubeApiKey = document.getElementById('yt-apikey-input') ? document.getElementById('yt-apikey-input').value.trim() : '';
      const twitchFollows = document.getElementById('twitch-follows-input') ? document.getElementById('twitch-follows-input').value.trim() : '';
      const twitchClientId = document.getElementById('twitch-clientid-input') ? document.getElementById('twitch-clientid-input').value.trim() : '';
      const subdlApiKey = document.getElementById('subdl-apikey-input') ? document.getElementById('subdl-apikey-input').value.trim() : '';
      const subsourceApiKey = document.getElementById('subsource-apikey-input') ? document.getElementById('subsource-apikey-input').value.trim() : '';
      const tmdbApiKey = document.getElementById('tmdb-apikey-input') ? document.getElementById('tmdb-apikey-input').value.trim() : '';

      try {
        localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({
          region, prefLang, dubPref, maxQuality, subMode, hideRisk, upstream, youtubeSubs, twitchFollows
        }));
      } catch (_) {}

      const isDefault = upstream === 'https://torrentio.strem.fun' && region === 'GB' && prefLang === 'en' && dubPref === 'dub_or_orig' && maxQuality === 'any' && subMode === 'all' && !hideRisk && !realDebrid && !youtubeSubs && !youtubeApiKey && !twitchFollows && !twitchClientId && !subdlApiKey && !subsourceApiKey && !tmdbApiKey;
      const host = window.location.host;

      let href = 'stremio://' + host + '/manifest.json';
      let webHref = window.location.protocol + '//' + host + '/manifest.json';
      if (!isDefault) {
        const configObj = { region, hideRisk, prefLang, dubPref, maxQuality };
        if (subMode !== 'all') configObj.subMode = subMode;
        if (upstream !== 'https://torrentio.strem.fun') configObj.upstream = upstream;
        if (realDebrid) configObj.realDebrid = realDebrid;
        if (youtubeSubs) configObj.youtubeSubs = youtubeSubs;
        if (youtubeApiKey) configObj.youtubeApiKey = youtubeApiKey;
        if (twitchFollows) configObj.twitchFollows = twitchFollows;
        if (twitchClientId) configObj.twitchClientId = twitchClientId;
        if (subdlApiKey) configObj.subdlApiKey = subdlApiKey;
        if (subsourceApiKey) configObj.subsourceApiKey = subsourceApiKey;
        if (tmdbApiKey) configObj.tmdbApiKey = tmdbApiKey;

        const configJson = JSON.stringify(configObj);
        // UTF-8 safe Base64URL encode
        const b64 = btoa(unescape(encodeURIComponent(configJson))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        href = 'stremio://' + host + '/' + b64 + '/manifest.json';
        webHref = window.location.protocol + '//' + host + '/' + b64 + '/manifest.json';
      }

      document.getElementById('install-btn').href = href;
      const copyBtn = document.getElementById('copy-manifest-btn');
      if (copyBtn) copyBtn.setAttribute('data-url', webHref);
      if (userChanged) {
        const notice = document.getElementById('reinstall-notice');
        if (notice) notice.style.display = 'block';
      }
    }

    const onSettingChange = () => updateInstallLink(true);
    document.getElementById('upstream-input').addEventListener('input', onSettingChange);
    document.getElementById('region-select').addEventListener('change', onSettingChange);
    if (document.getElementById('pref-lang-select')) document.getElementById('pref-lang-select').addEventListener('change', onSettingChange);
    if (document.getElementById('pref-lang-filter')) {
      document.getElementById('pref-lang-filter').addEventListener('input', function() {
        const q = this.value.trim().toLowerCase();
        const sel = document.getElementById('pref-lang-select');
        if (!sel) return;
        Array.from(sel.options).forEach(opt => {
          const match = !q || opt.textContent.toLowerCase().includes(q) || opt.value.toLowerCase().includes(q);
          opt.hidden = !match && !opt.selected;
        });
      });
    }
    if (document.getElementById('dub-pref-select')) document.getElementById('dub-pref-select').addEventListener('change', onSettingChange);
    if (document.getElementById('max-quality-select')) document.getElementById('max-quality-select').addEventListener('change', onSettingChange);
    if (document.getElementById('sub-mode-select')) document.getElementById('sub-mode-select').addEventListener('change', onSettingChange);
    document.getElementById('filter-buffer-risk').addEventListener('change', onSettingChange);
    ['yt-subs-input', 'yt-apikey-input', 'twitch-follows-input', 'twitch-clientid-input', 'subdl-apikey-input', 'subsource-apikey-input', 'tmdb-apikey-input'].forEach(function(id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('input', onSettingChange);
    });

    const rdInput = document.getElementById('rd-input');
    const toggleRd = document.getElementById('toggle-rd-vis');

    if (rdInput) {
      rdInput.addEventListener('input', onSettingChange);
      if (toggleRd) {
        toggleRd.addEventListener('click', () => {
          if (rdInput.type === 'password') {
            rdInput.type = 'text';
            toggleRd.textContent = 'Hide';
          } else {
            rdInput.type = 'password';
            toggleRd.textContent = 'Show';
          }
        });
      }
    }

    const copyBtn = document.getElementById('copy-manifest-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        const url = copyBtn.getAttribute('data-url') || (window.location.protocol + '//' + window.location.host + '/manifest.json');
        navigator.clipboard.writeText(url).then(() => {
          copyBtn.textContent = '✅ Copied!';
          setTimeout(() => { copyBtn.textContent = '📋 Copy Manifest Link'; }, 2200);
        });
      });
    }

    loadSavedNonSecretPrefs();
    updateInstallLink(false);

    function escHtml(s) {
      return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function renderLeaderboard(elId, items, emptyMsg) {
      var el = document.getElementById(elId);
      if (!el) return;
      if (!items || items.length === 0) {
        el.innerHTML = '<div style="color: #64748b; font-size: 11px;">' + emptyMsg + '</div>';
        return;
      }
      el.innerHTML = items.slice(0, 5).map(function(item, i) {
        return '<div style="display:flex; justify-content:space-between; gap:6px; padding:2px 0; border-bottom:1px solid rgba(255,255,255,0.04);">' +
          '<span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + (i + 1) + '. ' + escHtml(item.title) + '</span>' +
          '<span style="color:#94a3b8; font-weight:600; flex-shrink:0;">' + (item.count || 1) + '</span>' +
          '</div>';
      }).join('');
    }

    function updateStats() {
      fetch('/api/stats')
        .then(r => {
          if (!r.ok) throw new Error('stats');
          return r.json();
        })
        .then(d => {
          if (d.estimatedInstalls !== undefined) document.getElementById('stat-installs').textContent = d.estimatedInstalls;
          if (d.manifestRequests !== undefined) document.getElementById('stat-manifests').textContent = d.manifestRequests.toLocaleString();
          if (d.streamRequests !== undefined) document.getElementById('stat-streams').textContent = d.streamRequests.toLocaleString();
          if (d.totalRequests !== undefined) document.getElementById('stat-requests').textContent = d.totalRequests.toLocaleString();

          var cList = document.getElementById('country-breakdown-list');
          if (cList) {
            if (!d.topCountries || d.topCountries.length === 0) {
              cList.innerHTML = '<span style="font-size: 12px; color: #64748b;">Waiting for regional Stremio requests...</span>';
            } else {
              cList.innerHTML = d.topCountries.slice(0, 10).map(function(c) {
                return '<div style="background: rgba(15,23,42,0.7); border: 1px solid rgba(255,255,255,0.08); border-radius: 999px; padding: 4px 10px; font-size: 12px; color: #e2e8f0; display: inline-flex; align-items: center; gap: 5px;">' +
                  '<span>' + escHtml(c.flag) + '</span>' +
                  '<span>' + escHtml(c.name) + '</span>' +
                  '<strong style="color:#60a5fa;">' + (c.uniqueClients || c.requests) + (c.sharePct ? ' (' + c.sharePct + '%)' : '') + '</strong>' +
                  '</div>';
              }).join('');
            }
          }

          renderLeaderboard('top-movies-list', d.topMovies, 'No movie streams yet');
          renderLeaderboard('top-series-list', d.topSeries, 'No series streams yet');
          renderLeaderboard('top-channels-list', d.topChannels, 'No channel hits yet');

          if (d.cloudflareEdge) {
            var cf = d.cloudflareEdge;
            var coloEl = document.getElementById('cf-colo');
            var hitsEl = document.getElementById('cf-cache-hits');
            var quotaEl = document.getElementById('cf-quota-text');
            var barEl = document.getElementById('cf-quota-bar');
            if (coloEl) coloEl.textContent = cf.colo || 'GLOBAL';
            if (hitsEl) hitsEl.textContent = (cf.edgeCacheHits || 0).toLocaleString();
            if (quotaEl) quotaEl.textContent = (cf.dynamicRequests || 0).toLocaleString() + ' / ' + (cf.dailyFreeLimit || 100000).toLocaleString() + ' (' + (cf.dailyQuotaUsedPct || 0) + '%)';
            if (barEl) barEl.style.width = Math.min(100, Math.max(1, cf.dailyQuotaUsedPct || 0)) + '%';
          }

          var actEl = document.getElementById('recent-activity-list');
          if (actEl) {
            if (!d.recentActivity || d.recentActivity.length === 0) {
              actEl.innerHTML = '<div style="color: #64748b; font-size: 12px;">Waiting for live traffic...</div>';
            } else {
              actEl.innerHTML = d.recentActivity.slice(0, 6).map(function(ev) {
                return '<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; background:rgba(15,23,42,0.55); border:1px solid rgba(255,255,255,0.06); border-radius:8px; padding:6px 10px;">' +
                  '<span>' + escHtml(ev.flag || '🌐') + ' <strong>' + escHtml(ev.country || 'UNK') + '</strong> • <code style="color:#38bdf8;">/' + escHtml(ev.endpoint || 'root') + '</code></span>' +
                  '<span style="color:#94a3b8; font-size:11px; white-space:nowrap;">' + escHtml(ev.tier || '') + ' • ' + timeAgo(ev.time) + '</span>' +
                  '</div>';
              }).join('');
            }
          }
        })
        .catch(() => {
          var quotaEl = document.getElementById('cf-quota-text');
          if (quotaEl) quotaEl.textContent = 'Stats temporarily unavailable';
          var actEl = document.getElementById('recent-activity-list');
          if (actEl) actEl.innerHTML = '<div style="color: #64748b; font-size: 11px;">Stats temporarily unavailable</div>';
        });
    }
    updateStats();
    let idlePolls = 0;
    setInterval(() => {
      if (document.visibilityState === 'visible' && idlePolls < 5) {
        idlePolls++;
        updateStats();
      }
    }, 60000);

    function timeAgo(dateString) {
      const sec = Math.floor((Date.now() - new Date(dateString).getTime()) / 1000);
      if (sec < 60) return 'Just now';
      const min = Math.floor(sec / 60);
      if (min < 60) return min + 'm ago';
      const hr = Math.floor(min / 60);
      if (hr < 24) return hr + 'h ago';
      const days = Math.floor(hr / 24);
      return days + 'd ago';
    }

    function renderFeedback(items) {
      const container = document.getElementById('fb-list');
      if (!items || items.length === 0) {
        container.innerHTML = '<div style="color: #64748b; font-size: 12px; text-align: center; padding: 12px;">No comments yet. Be the first to share your thoughts!</div>';
        return;
      }
      container.innerHTML = items.map(function(fb) {
        const isCreator = (fb.name || '').toLowerCase() === 'nightknight';
        return '<div class="fb-item">' +
          '<div class="fb-item-header">' +
            '<div class="fb-author">' +
              '<span>' + escHtml(fb.name) + '</span>' +
              '<span class="fb-badge ' + (isCreator ? 'creator' : '') + '">' + escHtml(fb.badge || 'Community') + '</span>' +
            '</div>' +
            '<span class="fb-category-tag">' + escHtml(fb.category) + '</span>' +
          '</div>' +
          '<div class="fb-item-msg">' + escHtml(fb.message) + '</div>' +
          '<div class="fb-time">' + timeAgo(fb.createdAt) + '</div>' +
        '</div>';
      }).join('');
    }

    function loadFeedbackFromApi() {
      fetch('/api/feedback')
        .then(r => r.json())
        .then(d => {
          if (d.feedback) renderFeedback(d.feedback);
        })
        .catch(() => {});
    }
    loadFeedbackFromApi();

    async function submitFeedback() {
      const name = document.getElementById('fb-name').value.trim();
      const category = document.getElementById('fb-category').value;
      const message = document.getElementById('fb-msg').value.trim();
      const statusEl = document.getElementById('fb-status');
      const submitBtn = document.getElementById('fb-submit');

      if (!message) {
        statusEl.className = 'fb-status error';
        statusEl.textContent = 'Please enter a message.';
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Posting...';
      statusEl.className = 'fb-status';
      statusEl.textContent = '';

      try {
        const res = await fetch('/api/feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, category, message })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          statusEl.className = 'fb-status success';
          statusEl.textContent = '✓ Thank you! Your comment has been posted.';
          document.getElementById('fb-msg').value = '';
          loadFeedbackFromApi();
        } else {
          statusEl.className = 'fb-status error';
          statusEl.textContent = data.error || 'Failed to submit feedback.';
        }
      } catch (e) {
        statusEl.className = 'fb-status error';
        statusEl.textContent = 'Network error. Please try again.';
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = '🚀 Post Comment';
      }
    }
  </script>
</body>
</html>
      `);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  } catch (err) {
    console.error('Server error:', err);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Internal server error' }));
  }
  });
}

// Universal Web Fetch adapter for Cloudflare Workers, Netlify Functions v2, etc.
async function handleFetch(webRequest) {
  const reqUrl = new URL(webRequest.url);
  const headers = {};
  webRequest.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  if (!headers.host) headers.host = reqUrl.host;
  if (!headers['x-forwarded-proto']) headers['x-forwarded-proto'] = reqUrl.protocol.replace(':', '');

  let rawBody;
  if (webRequest.method !== 'GET' && webRequest.method !== 'HEAD') {
    try {
      rawBody = await webRequest.text();
    } catch (_) {
      rawBody = '';
    }
  }

  // Handle binary public assets directly in Web Fetch runtimes
  const relPath = reqUrl.pathname.replace(/^\/\.netlify\/functions\/addon/, '') || '/';
  const assetMatch = relPath.match(/(?:^|\/)(icon|logo|background|bg)\.png$/);
  if (assetMatch && webRequest.method === 'GET') {
    const fileName = (assetMatch[1] === 'icon' || assetMatch[1] === 'logo') ? 'icon.png' : 'background.png';
    try {
      const assetPath = path.join(__dirname, 'public', fileName);
      if (fs.existsSync(assetPath)) {
        const bytes = fs.readFileSync(assetPath);
        return new Response(bytes, {
          status: 200,
          headers: {
            'Content-Type': 'image/png',
            'Cache-Control': 'public, max-age=86400',
            'Access-Control-Allow-Origin': '*'
          }
        });
      }
    } catch (_) {}
  }

  return new Promise((resolve) => {
    let statusCode = 200;
    const resHeaders = {};
    const chunks = [];
    let finished = false;

    const req = {
      method: webRequest.method || 'GET',
      url: `${reqUrl.pathname}${reqUrl.search}`,
      headers,
      socket: { remoteAddress: headers['cf-connecting-ip'] || headers['x-nf-client-connection-ip'] || '0.0.0.0' },
      _rawBody: rawBody,
      on() {},
      once() {}
    };

    const finish = (chunk) => {
      if (finished) return;
      finished = true;
      if (chunk !== undefined && chunk !== null) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
      }
      const body = chunks.length === 0 ? null : Buffer.concat(chunks);
      resolve(new Response(body, { status: statusCode, headers: resHeaders }));
    };

    const res = {
      statusCode: 200,
      setHeader(k, v) { resHeaders[String(k).toLowerCase()] = String(v); },
      getHeader(k) { return resHeaders[String(k).toLowerCase()]; },
      writeHead(code, hdrs) {
        statusCode = code || 200;
        if (hdrs && typeof hdrs === 'object') {
          for (const [k, v] of Object.entries(hdrs)) {
            resHeaders[String(k).toLowerCase()] = String(v);
          }
        }
      },
      write(chunk) {
        if (chunk !== undefined && chunk !== null) {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
        }
        return true;
      },
      end(chunk) { finish(chunk); },
      on() {},
      once() {},
      emit() {},
      removeListener() {}
    };

    Promise.resolve(handleRequest(req, res)).catch((err) => {
      console.error('handleFetch error:', err);
      if (!finished) {
        resolve(new Response(JSON.stringify({ error: 'Internal server error' }), {
          status: 500,
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'X-Content-Type-Options': 'nosniff'
          }
        }));
      }
    });
  });
}

const server = http.createServer(handleRequest);

// Bind to port only when executed directly (not when imported by Vercel/Netlify/Workers or tests)
const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (!IS_SERVERLESS && isMainModule) {
  server.listen(PORT, HOST, () => {
    console.log(`🚀 NightKnight Cinema Addon (v${ADDON_VERSION}) running at http://${HOST}:${PORT}`);
    console.log(`👉 Stremio Install URL: stremio://${HOST}:${PORT}/manifest.json`);
  });
}

export {
  REGIONAL_CHANNELS,
  DRM_FREE_MOVIES,
  optimizeAndRankStreams,
  getManifest,
  ADDON_VERSION,
  server,
  handleFetch,
  exportStatsSnapshot,
  importStatsSnapshot,
  decodeUserConfig,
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
  shouldFetchInlineSubtitles
};
export default handleRequest;
