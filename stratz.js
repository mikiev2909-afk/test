// stratz.js - ЧИСТЫЙ Steam Web API (без OpenDota)
require('dotenv').config();
const axios = require('axios');
const fs = require('fs');
const path = require('path');

const STEAM_KEY = process.env.STEAM_API_KEY;
if (!STEAM_KEY) { console.error('❌ STEAM_API_KEY не найден в .env!'); process.exit(1); }

const STEAM_BASE = 'https://api.steampowered.com';
const CACHE_DIR = path.join(__dirname, 'steam_cache');
const STATS_FILE = path.join(__dirname, 'steam_stats.json');

if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });

// ============================================================
// СОСТОЯНИЕ И КЭШ
// ============================================================
let state = { requestsToday: 0, lastResetDate: new Date().toDateString() };
if (fs.existsSync(STATS_FILE)) {
    try {
        const loaded = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'));
        if (loaded.lastResetDate === new Date().toDateString()) state.requestsToday = loaded.requestsToday || 0;
    } catch (e) {}
}
const memoryCache = new Map();

function saveStats() { try { fs.writeFileSync(STATS_FILE, JSON.stringify(state, null, 2)); } catch (e) {} }
function checkDailyReset() {
    const today = new Date().toDateString();
    if (state.lastResetDate !== today) { state.requestsToday = 0; state.lastResetDate = today; saveStats(); }
}

function getFromCache(type, params, ttl = 3600000) {
    const key = `${type}_${JSON.stringify(params).replace(/[^a-zA-Z0-9]/g, '_').slice(0, 100)}`;
    if (memoryCache.has(key)) {
        const c = memoryCache.get(key);
        if (Date.now() - c.timestamp < ttl) return c.data;
        memoryCache.delete(key);
    }
    const fp = path.join(CACHE_DIR, `${key}.json`);
    if (fs.existsSync(fp)) {
        try {
            const c = JSON.parse(fs.readFileSync(fp, 'utf8'));
            if (Date.now() - c.timestamp < ttl) { memoryCache.set(key, c); return c.data; }
        } catch (e) {}
    }
    return null;
}

function saveToCache(type, params, data) {
    const key = `${type}_${JSON.stringify(params).replace(/[^a-zA-Z0-9]/g, '_').slice(0, 100)}`;
    const entry = { data, timestamp: Date.now() };
    memoryCache.set(key, entry);
    try { fs.writeFileSync(path.join(CACHE_DIR, `${key}.json`), JSON.stringify(entry)); } catch (e) {}
}

// ============================================================
// БАЗОВЫЙ ЗАПРОС К STEAM WEB API
// ============================================================
async function steamRequest(endpoint, params = {}, retries = 3) {
    checkDailyReset();
    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            await new Promise(r => setTimeout(r, 300)); // Задержка между запросами
            const res = await axios.get(`${STEAM_BASE}${endpoint}`, {
                params: { key: STEAM_KEY, ...params }, timeout: 30000
            });
            state.requestsToday++; saveStats();
            if (!res.data?.result) throw new Error('Нет result в ответе');
            return res.data.result;
        } catch (error) {
            const status = error.response?.status;
            if ((status === 429 || status === 500) && attempt < retries) {
                await new Promise(r => setTimeout(r, attempt * 5000));
                continue;
            }
            if (attempt === retries) throw error;
            await new Promise(r => setTimeout(r, 2000));
        }
    }
}

// ============================================================
// НОРМАЛИЗАЦИЯ ДАННЫХ STEAM → НАШ ФОРМАТ
// ============================================================
function normalizeSteamMatch(m) {
    if (!m || !m.players) return null;
    const radiantPlayers = m.players.filter(p => p.player_slot < 128);
    const direPlayers = m.players.filter(p => p.player_slot >= 128);
    return {
        id: m.match_id, matchId: m.match_id,
        didRadiantWin: m.radiant_win, durationSeconds: m.duration, gameTime: m.duration,
        radiantScore: m.radiant_score || radiantPlayers.reduce((s, p) => s + (p.kills || 0), 0),
        direScore: m.dire_score || direPlayers.reduce((s, p) => s + (p.kills || 0), 0),
        averageRank: 80, leagueId: m.leagueid || 0,
        league: { id: m.leagueid || 0, name: '' },
        startDateTime: m.start_time, isPro: (m.leagueid || 0) > 0,
        isCompleted: m.radiant_win !== null && m.radiant_win !== undefined,
        state: (m.radiant_win !== null && m.radiant_win !== undefined) ? 'COMPLETED' : 'IN_PROGRESS',
        radiantTeam: { name: 'Radiant' }, direTeam: { name: 'Dire' },
        draft: {
            radiantPicks: radiantPlayers.map(p => p.hero_id),
            direPicks: direPlayers.map(p => p.hero_id),
            radiantBans: (m.picks_bans || []).filter(pb => !pb.is_pick && pb.team === 0).map(pb => pb.hero_id),
            direBans: (m.picks_bans || []).filter(pb => !pb.is_pick && pb.team === 1).map(pb => pb.hero_id)
        },
        players: m.players.map(p => ({
            steamAccountId: p.account_id, heroId: p.hero_id, isRadiant: p.player_slot < 128,
            position: null, steamAccount: { name: 'Anonymous' },
            kills: p.kills || 0, deaths: p.deaths || 0, assists: p.assists || 0,
            goldPerMinute: p.gold_per_min || 0, experiencePerMinute: p.xp_per_min || 0,
            networth: p.net_worth || ((p.gold_per_min || 0) * (m.duration || 30) / 60),
            heroDamage: p.hero_damage || 0, towerDamage: p.tower_damage || 0,
            lastHits: p.last_hits || 0, denies: p.denies || 0, level: p.level || 1,
            lane: p.lane, laneRole: p.lane_role,
            lanes: p.lane !== undefined ? [{ lane: p.lane, laneRole: p.lane_role }] : [],
            itemFullPurchases: (p.purchase_log || []).map(pur => ({ itemId: getItemIdByName(pur.key), time: pur.time })),
            liveStats: { gold: 0, networth: p.net_worth || 0, kills: p.kills || 0, deaths: p.deaths || 0, assists: p.assists || 0, level: p.level || 1, lastHits: p.last_hits || 0, denies: p.denies || 0 },
            items0Id: p.item_0 || null, items1Id: p.item_1 || null, items2Id: p.item_2 || null,
            items3Id: p.item_3 || null, items4Id: p.item_4 || null, items5Id: p.item_5 || null
        }))
    };
}

function getItemIdByName(name) {
    const m = { 'black_king_bar': 201, 'blink': 1, 'aghanims_scepter': 108, 'refresher': 209, 'divine_rapier': 200, 'heart': 114, 'butterfly': 139, 'daedalus': 81, 'assault': 112, 'shivas_guard': 119, 'eye_of_skadi': 160, 'bloodstone': 121, 'monkey_king_bar': 135, 'satanic': 154, 'mjollnir': 153 };
    return m[name] || 0;
}

// ============================================================
// ⭐ LIVE МАТЧИ (Steam GetLiveLeagueGames + scoreboard)
// ============================================================
async function getLiveMatches() {
    const cached = getFromCache('liveMatches', {}, 30000);
    if (cached && cached.length > 0) return cached;

    console.log(`🔍 [Steam Live] Получение live-матчей...`);
    try {
        const result = await steamRequest('/IDOTA2Match_570/GetLiveLeagueGames/V1/');
        const games = result.games || [];
        console.log(`   📥 Получено ${games.length} live-матчей от Steam`);

        const liveMatches = [];
        for (const game of games.slice(0, 25)) {
            if (!game.match_id || !game.scoreboard) continue;
            const sb = game.scoreboard;
            const rPlayers = sb.radiant?.players || [];
            const dPlayers = sb.dire?.players || [];
            if (rPlayers.length === 0 && dPlayers.length === 0) continue;

            const gameTime = sb.duration || 0;
            liveMatches.push({
                id: game.match_id, state: 'IN_PROGRESS', averageRank: 80,
                gameTime, durationSeconds: gameTime, didRadiantWin: null,
                radiantScore: sb.radiant?.score || 0, direScore: sb.dire?.score || 0,
                radiantTeam: { name: game.radiant_team?.team_name || 'Radiant' },
                direTeam: { name: game.dire_team?.team_name || 'Dire' },
                league: { id: game.league_id || 0, name: game.league_name || 'Unknown League' },
                startDateTime: Math.floor(Date.now() / 1000) - gameTime,
                isPro: (game.league_id || 0) > 0, isCompleted: false,
                draft: {
                    radiantPicks: rPlayers.map(p => p.hero_id), direPicks: dPlayers.map(p => p.hero_id),
                    radiantBans: [], direBans: []
                },
                players: [
                    ...rPlayers.map(p => ({ steamAccountId: p.accountid, heroId: p.hero_id, isRadiant: true, position: null, steamAccount: { name: p.name || 'Anonymous' }, kills: p.kills || 0, deaths: p.death || 0, assists: p.assists || 0, goldPerMinute: 0, experiencePerMinute: 0, networth: p.gold || 0, heroDamage: 0, towerDamage: 0, lastHits: p.last_hits || 0, denies: p.denies || 0, level: p.level || 1, lane: null, laneRole: null, lanes: [], itemFullPurchases: [], liveStats: { gold: p.gold || 0, networth: p.gold || 0, kills: p.kills || 0, deaths: p.death || 0, assists: p.assists || 0, level: p.level || 1, lastHits: p.last_hits || 0, denies: p.denies || 0 }, items0Id: p.item_0 || null, items1Id: p.item_1 || null, items2Id: p.item_2 || null, items3Id: p.item_3 || null, items4Id: p.item_4 || null, items5Id: p.item_5 || null })),
                    ...dPlayers.map(p => ({ steamAccountId: p.accountid, heroId: p.hero_id, isRadiant: false, position: null, steamAccount: { name: p.name || 'Anonymous' }, kills: p.kills || 0, deaths: p.death || 0, assists: p.assists || 0, goldPerMinute: 0, experiencePerMinute: 0, networth: p.gold || 0, heroDamage: 0, towerDamage: 0, lastHits: p.last_hits || 0, denies: p.denies || 0, level: p.level || 1, lane: null, laneRole: null, lanes: [], itemFullPurchases: [], liveStats: { gold: p.gold || 0, networth: p.gold || 0, kills: p.kills || 0, deaths: p.death || 0, assists: p.assists || 0, level: p.level || 1, lastHits: p.last_hits || 0, denies: p.denies || 0 }, items0Id: p.item_0 || null, items1Id: p.item_1 || null, items2Id: p.item_2 || null, items3Id: p.item_3 || null, items4Id: p.item_4 || null, items5Id: p.item_5 || null }))
                ]
            });
        }

        saveToCache('liveMatches', {}, liveMatches);
        console.log(`🔴 LIVE-МАТЧЕЙ ДОСТУПНО: ${liveMatches.length} (Про: ${liveMatches.filter(m => m.isPro).length})`);
        return liveMatches;
    } catch (error) {
        console.error(`❌ [Steam Live] ${error.message}`);
        return [];
    }
}

// ============================================================
// ⭐ ИСТОРИЧЕСКИЕ ПРО-МАТЧИ (Steam GetMatchHistory + GetMatchDetails)
// ============================================================
async function getHistoricalProMatches(count = 30) {
    const cached = getFromCache('historicalProMatches', { count }, 300000);
    if (cached && cached.length > 0) return cached;

    console.log(`🔍 [Steam Historical] Получение про-матчей...`);
    try {
        // Шаг 1: Список ID через GetMatchHistory
        const historyResult = await steamRequest('/IDOTA2Match_570/GetMatchHistory/V1/', {
            matches_requested: count, tournament_games_only: 1
        });
        const matchIds = (historyResult.matches || []).map(m => m.match_id).slice(0, count);
        console.log(`   ✅ Получено ${matchIds.length} ID про-матчей`);

        if (matchIds.length === 0) return [];

        // Шаг 2: Детали каждого матча (последовательно с задержками)
        const proMatches = [];
        for (let i = 0; i < matchIds.length; i++) {
            try {
                const detailResult = await steamRequest('/IDOTA2Match_570/GetMatchDetails/V1/', { match_id: matchIds[i] });
                const normalized = normalizeSteamMatch(detailResult);
                if (normalized) proMatches.push(normalized);
                if ((i + 1) % 5 === 0) console.log(`   📊 Прогресс: ${i + 1}/${matchIds.length}`);
            } catch (e) {
                console.warn(`   ⚠️ Матч ${matchIds[i]}: ${e.message}`);
            }
        }

        saveToCache('historicalProMatches', { count }, proMatches);
        console.log(`✅ [Steam Historical] Загружено ${proMatches.length} про-матчей`);
        return proMatches;
    } catch (error) {
        console.error(`❌ [Steam Historical] ${error.message}`);
        return [];
    }
}

// ============================================================
// ПУБЛИЧНЫЕ МЕТОДЫ
// ============================================================
async function getMatchDetails(matchId) {
    const cached = getFromCache('matchDetails', { matchId }, 86400000);
    if (cached) return cached;
    try {
        const result = await steamRequest('/IDOTA2Match_570/GetMatchDetails/V1/', { match_id: matchId });
        const normalized = normalizeSteamMatch(result);
        if (normalized) saveToCache('matchDetails', { matchId }, normalized);
        return normalized;
    } catch (e) { console.error(`❌ getMatchDetails(${matchId}): ${e.message}`); return null; }
}

async function getMatchResult(matchId) {
    const cached = getFromCache('matchResult', { matchId });
    if (cached) return cached;
    const m = await getMatchDetails(matchId);
    if (!m || !m.isCompleted) return null;
    const result = { matchId: m.id, didRadiantWin: m.didRadiantWin, durationSeconds: m.durationSeconds, winner: m.didRadiantWin ? 'radiant' : 'dire', endDateTime: (m.startDateTime || 0) + (m.durationSeconds || 0) };
    saveToCache('matchResult', { matchId }, result);
    return result;
}

async function analyzeLaneWinners(matchId) {
    const match = await getMatchDetails(matchId);
    if (!match || !match.players) return null;
    const lanes = { safe: { r: null, d: null }, mid: { r: null, d: null }, off: { r: null, d: null } };
    match.players.forEach(p => {
        const lane = p.lanes?.[0]?.lane || p.lane;
        const key = lane === 1 ? 'safe' : lane === 2 ? 'mid' : lane === 3 ? 'off' : null;
        if (key) { if (p.isRadiant) lanes[key].r = p; else lanes[key].d = p; }
    });
    const result = {};
    for (const [key, data] of Object.entries(lanes)) {
        const R = data.r, D = data.d;
        if (!R || !D) { result[key] = { winner: 'unknown' }; continue; }
        const rS = (R.networth || 0) + (R.kills || 0) * 100, dS = (D.networth || 0) + (D.kills || 0) * 100;
        result[key] = { winner: rS > dS ? 'radiant' : rS < dS ? 'dire' : 'tie', radiantHero: R.heroId, direHero: D.heroId, radiantNW: R.networth || 0, direNW: D.networth || 0, diff: rS - dS, laneName: key === 'safe' ? 'Safe Lane' : key === 'mid' ? 'Mid' : 'Offlane' };
    }
    return result;
}

async function analyzeLiveLanes(matchId) { return analyzeLaneWinners(matchId); }

async function analyzeDraftMatchups(teamA, teamB) {
    const mu = [];
    for (const a of teamA) for (const b of teamB) mu.push({ heroId1: a, heroId2: b, wins: 0, matches: 0, winRate: 50 });
    return mu;
}

async function getMetaTrends() {
    const cached = getFromCache('metaTrends', {});
    if (cached) return cached;
    // Считаем из исторических матчей
    const matches = await getHistoricalProMatches(100);
    const hs = {};
    for (const m of matches) { if (!m.players) continue; for (const p of m.players) { if (!hs[p.heroId]) hs[p.heroId] = { heroId: p.heroId, wins: 0, total: 0 }; hs[p.heroId].total++; if ((p.isRadiant && m.didRadiantWin) || (!p.isRadiant && !m.didRadiantWin)) hs[p.heroId].wins++; } }
    const heroes = Object.values(hs).filter(h => h.total >= 3).map(h => ({ heroId: h.heroId, matchCount: h.total, winCount: h.wins, winRate: h.total > 0 ? (h.wins / h.total * 100).toFixed(2) : '50.00' })).sort((a, b) => parseFloat(b.winRate) - parseFloat(a.winRate));
    saveToCache('metaTrends', {}, heroes);
    return heroes;
}

async function getMatchup(h1, h2) { return { heroId1: h1, heroId2: h2, wins: 0, matches: 0, winRate: 50 }; }
async function getRecentProMatches() { return getLiveMatches(); }

function getStatus() {
    checkDailyReset();
    const remaining = 200000 - state.requestsToday;
    return { creditsUsed: state.requestsToday, creditsRemaining: remaining, dailyLimit: 200000, percentage: ((state.requestsToday / 200000) * 100).toFixed(2), criticalReserve: 0, highReserve: 0, queueSize: 0, cacheSize: memoryCache.size, availableFor: { critical: remaining, high: remaining, medium: remaining, low: remaining }, source: 'Steam Web API' };
}

module.exports = { TOKEN: STEAM_KEY, getLiveMatches, getHistoricalProMatches, getMatchDetails, getMatchResult, getMetaTrends, getMatchup, analyzeDraftMatchups, analyzeLaneWinners, analyzeLiveLanes, getRecentProMatches, getStatus, PRIORITY: { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 } };