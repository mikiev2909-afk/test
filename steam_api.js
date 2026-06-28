// steam_api.js - Steam Web API для live + OpenDota для истории
require('dotenv').config();
const axios = require('axios');
const fs = require('fs');
const path = require('path');

// ============================================================
// КОНФИГУРАЦИЯ
// ============================================================
const STEAM_KEY = process.env.STEAM_API_KEY;
const OPENDOTA_BASE = 'https://api.opendota.com/api';
const CACHE_DIR = path.join(__dirname, 'steam_cache');
const STATS_FILE = path.join(__dirname, 'steam_stats.json');
const PRO_IDS_CACHE_FILE = path.join(__dirname, 'pro_ids_cache.json');

const DAILY_CREDIT_LIMIT = 200000; // Steam Web API limit
const PARALLEL_REQUESTS = 3; // Для OpenDota исторических запросов

if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });

// ============================================================
// СОСТОЯНИЕ И КЭШ
// ============================================================
let state = {
    requestsToday: 0,
    lastResetDate: new Date().toDateString()
};

if (fs.existsSync(STATS_FILE)) {
    try {
        const loaded = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'));
        if (loaded.lastResetDate === new Date().toDateString()) {
            state.requestsToday = loaded.requestsToday || 0;
        }
    } catch (e) {}
}

const memoryCache = new Map();

function saveStats() {
    try {
        fs.writeFileSync(STATS_FILE, JSON.stringify(state, null, 2));
    } catch (e) {}
}

function checkDailyReset() {
    const today = new Date().toDateString();
    if (state.lastResetDate !== today) {
        console.log(`🔄 [Steam] Сброс дневного счётчика (было: ${state.requestsToday})`);
        state.requestsToday = 0;
        state.lastResetDate = today;
        saveStats();
    }
}

function getCacheKey(type, params) {
    return `${type}_${JSON.stringify(params).replace(/[^a-zA-Z0-9]/g, '_').slice(0, 100)}`;
}

function getFromCache(type, params, ttl = 60000) {
    const key = getCacheKey(type, params);
    if (memoryCache.has(key)) {
        const cached = memoryCache.get(key);
        if (Date.now() - cached.timestamp < ttl) return cached.data;
        memoryCache.delete(key);
    }
    return null;
}

function saveToCache(type, params, data) {
    const key = getCacheKey(type, params);
    const cacheData = { data, timestamp: Date.now() };
    memoryCache.set(key, cacheData);
    if (memoryCache.size > 2000) {
        const oldest = [...memoryCache.entries()]
            .sort((a, b) => a[1].timestamp - b[1].timestamp)
            .slice(0, 200).map(([k]) => k);
        oldest.forEach(k => memoryCache.delete(k));
    }
}

// ============================================================
// STEAM WEB API REQUEST
// ============================================================
async function steamRequest(endpoint, params = {}) {
    checkDailyReset();
    try {
        const response = await axios.get(`https://api.steampowered.com${endpoint}`, {
            params: { key: STEAM_KEY, ...params },
            timeout: 30000
        });
        state.requestsToday++;
        saveStats();
        return response.data;
    } catch (error) {
        console.warn(`⚠️ [Steam] ${endpoint}: ${error.message}`);
        return null;
    }
}

// ============================================================
// ⭐ LIVE МАТЧИ: Используем scoreboard из Steam напрямую!
// БЕЗ запросов к OpenDota (он отдаёт 404 для свежих матчей)
// ============================================================
async function getLiveMatches() {
    const cached = getFromCache('liveMatches', {}, 30000); // 30 сек кэш
    if (cached && cached.length > 0) {
        console.log(`📦 [Live] Из кэша: ${cached.length} live-матчей`);
        return cached;
    }

    console.log(`🔍 [Live] Получение списка live-матчей через GetLiveLeagueGames...`);

    try {
        const data = await steamRequest('/IDOTA2Match_570/GetLiveLeagueGames/V1/');
        if (!data || !data.result || !data.result.games) {
            console.log(`⏸️  [Live] Нет данных от Steam`);
            return [];
        }

        const games = data.result.games || [];
        console.log(`   📥 Получено ${games.length} live-матчей от Steam`);

        const liveMatches = [];

        // ⭐ Используем scoreboard данные напрямую!
        for (const game of games.slice(0, 25)) {
            if (!game.match_id || !game.scoreboard) continue;

            const scoreboard = game.scoreboard;
            const radiantScoreboard = scoreboard.radiant || {};
            const direScoreboard = scoreboard.dire || {};
            const radiantPlayers = radiantScoreboard.players || [];
            const direPlayers = direScoreboard.players || [];

            // Пропускаем если нет данных игроков
            if (radiantPlayers.length === 0 && direPlayers.length === 0) continue;

            const gameTime = scoreboard.duration || 0;
            const leagueName = game.league_name || 'Unknown League';
            const radiantTeamName = game.radiant_team?.team_name || 'Radiant';
            const direTeamName = game.dire_team?.team_name || 'Dire';

            // Преобразуем в наш формат
            const liveMatch = {
                id: game.match_id,
                state: 'IN_PROGRESS',
                averageRank: 80,
                gameTime: gameTime,
                durationSeconds: gameTime,
                didRadiantWin: null,
                radiantScore: radiantScoreboard.score || 0,
                direScore: direScoreboard.score || 0,
                radiantTeam: { name: radiantTeamName },
                direTeam: { name: direTeamName },
                league: { id: game.league_id || 0, name: leagueName },
                startDateTime: Math.floor(Date.now() / 1000) - gameTime,
                isPro: (game.league_id || 0) > 0,
                isCompleted: false,
                draft: {
                    radiantPicks: radiantPlayers.map(p => p.hero_id),
                    direPicks: direPlayers.map(p => p.hero_id),
                    radiantBans: [],
                    direBans: []
                },
                players: [
                    ...radiantPlayers.map(p => normalizeScoreboardPlayer(p, true)),
                    ...direPlayers.map(p => normalizeScoreboardPlayer(p, false))
                ]
            };

            liveMatches.push(liveMatch);
        }

        saveToCache('liveMatches', {}, liveMatches);

        console.log(`\n╔═══════════════════════════════════════════════════════╗`);
        console.log(`║  🔴 LIVE-МАТЧЕЙ ДОСТУПНО: ${liveMatches.length}`);
        console.log(`╠═══════════════════════════════════════════════════════╣`);
        const proCount = liveMatches.filter(m => m.isPro).length;
        const pubCount = liveMatches.length - proCount;
        console.log(`║  🏆 Про-матчей: ${proCount}`);
        console.log(`║  ⭐ Паблик: ${pubCount}`);
        console.log(`╚═══════════════════════════════════════════════════════╝`);

        liveMatches.slice(0, 5).forEach(m => {
            const badge = m.isPro ? '🏆' : '⭐';
            console.log(`   ${badge} ${m.radiantTeam?.name} vs ${m.direTeam?.name} ⏱️ ${Math.floor(m.gameTime / 60)} мин [${m.league?.name || 'Pub'}]`);
        });

        return liveMatches;

    } catch (error) {
        console.error(`❌ [Live] getLiveMatches: ${error.message}`);
        return [];
    }
}

// ============================================================
// ⭐ Нормализация игрока из Steam scoreboard
// ============================================================
function normalizeScoreboardPlayer(p, isRadiant) {
    return {
        steamAccountId: p.accountid || 0,
        heroId: p.hero_id,
        isRadiant: isRadiant,
        position: null,
        steamAccount: { name: p.name || p.personaname || 'Anonymous' },
        kills: p.kills || 0,
        deaths: p.death || 0, // В Steam это 'death', не 'deaths'
        assists: p.assists || 0,
        goldPerMinute: 0,
        experiencePerMinute: 0,
        networth: p.gold || 0,
        heroDamage: 0,
        towerDamage: 0,
        lastHits: p.last_hits || 0,
        denies: p.denies || 0,
        level: p.level || 1,
        lane: null,
        laneRole: null,
        lanes: [],
        itemFullPurchases: [],
        liveStats: {
            gold: p.gold || 0,
            networth: p.gold || 0,
            kills: p.kills || 0,
            deaths: p.death || 0,
            assists: p.assists || 0,
            level: p.level || 1,
            lastHits: p.last_hits || 0,
            denies: p.denies || 0
        },
        items0Id: p.item_0 || null,
        items1Id: p.item_1 || null,
        items2Id: p.item_2 || null,
        items3Id: p.item_3 || null,
        items4Id: p.item_4 || null,
        items5Id: p.item_5 || null
    };
}

// ============================================================
// ⭐ ИСТОРИЧЕСКИЕ ПРО-МАТЧИ (OpenDota работает для завершённых!)
// ============================================================
async function getHistoricalProMatches() {
    const cached = getFromCache('historicalProMatches', {}, 300000); // 5 мин кэш
    if (cached && cached.length > 0) return cached;

    console.log(`🔍 [Historical] Получение последних про-матчей через OpenDota...`);

    let proMatchList = [];
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const response = await axios.get(`${OPENDOTA_BASE}/proMatches`, {
                timeout: 90000,
                maxContentLength: 5 * 1024 * 1024
            });
            proMatchList = response.data || [];
            console.log(`   ✅ Получено ${proMatchList.length} про-матчей от OpenDota`);
            break;
        } catch (error) {
            console.warn(`   ⚠️  Попытка ${attempt} не удалась: ${error.message}`);
            if (attempt < maxAttempts) await new Promise(r => setTimeout(r, attempt * 5000));
        }
    }

    if (proMatchList.length === 0) {
        const proCache = loadProIdsCache();
        if (proCache.ids && proCache.ids.length > 0) {
            proMatchList = proCache.ids.map(id => ({
                match_id: id,
                ...proCache.metadata[id]
            }));
        } else {
            return [];
        }
    }

    // Берём только завершённые матчи
    const selectedMatches = proMatchList
        .filter(m => m.duration && m.duration > 0)
        .sort((a, b) => (b.match_id || 0) - (a.match_id || 0))
        .slice(0, 30);

    console.log(`🔍 [Historical] Запрос деталей ${selectedMatches.length} завершённых матчей...`);

    const allDetails = [];
    for (let i = 0; i < selectedMatches.length; i += PARALLEL_REQUESTS) {
        const batch = selectedMatches.slice(i, i + PARALLEL_REQUESTS);
        const promises = batch.map(m => fetchMatchDetailsOpenDota(m.match_id));
        const results = await Promise.all(promises);

        results.forEach((detail, idx) => {
            if (detail) {
                allDetails.push({ detail, meta: batch[idx] });
            }
        });

        console.log(`   ✅ Батч ${Math.floor(i / PARALLEL_REQUESTS) + 1}: ${results.filter(Boolean).length}/${batch.length}`);
        await new Promise(r => setTimeout(r, 500));
    }

    const proMatches = allDetails.map(({ detail: m, meta }) => {
        const isCompleted = m.radiant_win !== null && m.radiant_win !== undefined;
        const radiantPlayers = m.players.filter(p => p.player_slot < 128);
        const direPlayers = m.players.filter(p => p.player_slot >= 128);

        return {
            id: m.match_id,
            state: isCompleted ? 'COMPLETED' : 'IN_PROGRESS',
            averageRank: m.avg_rank_tier || 80,
            gameTime: m.duration || 0,
            durationSeconds: m.duration,
            didRadiantWin: m.radiant_win,
            radiantScore: m.radiant_score || 0,
            direScore: m.dire_score || 0,
            radiantTeam: { name: meta.radiant_name || meta.radiant_team_name || 'Radiant' },
            direTeam: { name: meta.dire_name || meta.dire_team_name || 'Dire' },
            league: { id: meta.league_id || meta.leagueid, name: meta.league_name || m.league_name },
            startDateTime: meta.start_time || m.start_time,
            isPro: true,
            isCompleted: isCompleted,
            draft: {
                radiantPicks: radiantPlayers.map(p => p.hero_id),
                direPicks: direPlayers.map(p => p.hero_id),
                radiantBans: (m.picks_bans || []).filter(pb => !pb.is_pick && pb.team === 0).map(pb => pb.hero_id),
                direBans: (m.picks_bans || []).filter(pb => !pb.is_pick && pb.team === 1).map(pb => pb.hero_id)
            },
            players: m.players.map(p => ({
                steamAccountId: p.account_id,
                heroId: p.hero_id,
                isRadiant: p.player_slot < 128,
                position: p.position || null,
                steamAccount: { name: p.name || 'Anonymous' },
                kills: p.kills || 0,
                deaths: p.deaths || 0,
                assists: p.assists || 0,
                goldPerMinute: p.gold_per_min || 0,
                experiencePerMinute: p.xp_per_min || 0,
                networth: p.net_worth || 0,
                heroDamage: p.hero_damage || 0,
                towerDamage: p.tower_damage || 0,
                lastHits: p.last_hits || 0,
                denies: p.denies || 0,
                lanes: p.lane !== undefined ? [{ lane: p.lane, laneRole: p.lane_role }] : [],
                itemFullPurchases: (p.purchase_log || []).map(pur => ({
                    itemId: getItemIdByName(pur.key),
                    time: pur.time
                })),
                liveStats: {
                    gold: 0,
                    networth: p.net_worth || 0,
                    kills: p.kills || 0,
                    deaths: p.deaths || 0,
                    assists: p.assists || 0,
                    level: p.level || 1,
                    lastHits: p.last_hits || 0,
                    denies: p.denies || 0
                },
                items0Id: p.item_0 || null,
                items1Id: p.item_1 || null,
                items2Id: p.item_2 || null,
                items3Id: p.item_3 || null,
                items4Id: p.item_4 || null,
                items5Id: p.item_5 || null
            }))
        };
    });

    saveToCache('historicalProMatches', {}, proMatches);
    console.log(`✅ [Historical] Загружено ${proMatches.length} завершённых про-матчей`);
    return proMatches;
}

// ============================================================
// OpenDota для деталей исторических матчей
// ============================================================
async function fetchMatchDetailsOpenDota(matchId) {
    try {
        const response = await axios.get(`${OPENDOTA_BASE}/matches/${matchId}`, {
            timeout: 30000
        });
        return response.data;
    } catch (error) {
        console.warn(`⚠️ OpenDota match ${matchId}: ${error.message}`);
        return null;
    }
}

// ============================================================
// УТИЛИТЫ
// ============================================================
function loadProIdsCache() {
    try {
        if (fs.existsSync(PRO_IDS_CACHE_FILE)) {
            return JSON.parse(fs.readFileSync(PRO_IDS_CACHE_FILE, 'utf8'));
        }
    } catch (e) {}
    return { ids: [], metadata: {}, timestamp: 0 };
}

function saveProIdsCache(ids, metadata) {
    try {
        fs.writeFileSync(PRO_IDS_CACHE_FILE, JSON.stringify({
            ids, metadata, timestamp: Date.now()
        }, null, 2), 'utf8');
    } catch (e) {}
}

function getItemIdByName(name) {
    const itemMap = {
        'black_king_bar': 201, 'blink': 1, 'aghanims_scepter': 108,
        'refresher': 209, 'divine_rapier': 200, 'heart': 114,
        'butterfly': 139, 'daedalus': 81, 'assault': 112,
        'shivas_guard': 119, 'eye_of_skadi': 160, 'bloodstone': 121,
        'monkey_king_bar': 135, 'satanic': 154, 'mjollnir': 153
    };
    return itemMap[name] || 0;
}

// ============================================================
// ПУБЛИЧНЫЕ МЕТОДЫ
// ============================================================
async function getMatchDetails(matchId) {
    const cached = getFromCache('matchDetails', { matchId }, 86400000); // 24ч кэш
    if (cached) return cached;

    // Для live-матчей используем Steam scoreboard
    const liveMatches = await getLiveMatches();
    const liveMatch = liveMatches.find(m => m.id.toString() === matchId.toString());
    if (liveMatch) {
        saveToCache('matchDetails', { matchId }, liveMatch);
        return liveMatch;
    }

    // Для исторических — OpenDota
    console.log(`🔍 [OpenDota] Запрос деталей матча ${matchId}...`);
    try {
        const m = await fetchMatchDetailsOpenDota(matchId);
        if (!m || !m.players) return null;

        const radiantPlayers = m.players.filter(p => p.player_slot < 128);
        const direPlayers = m.players.filter(p => p.player_slot >= 128);

        const normalized = {
            id: m.match_id,
            didRadiantWin: m.radiant_win,
            durationSeconds: m.duration,
            radiantKills: m.radiant_score || 0,
            direKills: m.dire_score || 0,
            radiantScore: m.radiant_score || 0,
            direScore: m.dire_score || 0,
            radiantTeam: { name: m.radiant_name || m.radiant_team?.name || 'Radiant' },
            direTeam: { name: m.dire_name || m.dire_team?.name || 'Dire' },
            league: { id: m.leagueid, name: m.league_name },
            startDateTime: m.start_time,
            players: m.players.map(p => ({
                steamAccountId: p.account_id,
                heroId: p.hero_id,
                isRadiant: p.player_slot < 128,
                position: p.position || null,
                kills: p.kills || 0,
                deaths: p.deaths || 0,
                assists: p.assists || 0,
                goldPerMinute: p.gold_per_min || 0,
                experiencePerMinute: p.xp_per_min || 0,
                networth: p.net_worth || 0,
                heroDamage: p.hero_damage || 0,
                towerDamage: p.tower_damage || 0,
                lastHits: p.last_hits || 0,
                denies: p.denies || 0,
                steamAccount: { name: p.name || 'Anonymous' },
                lanes: p.lane !== undefined ? [{ lane: p.lane, laneRole: p.lane_role }] : [],
                itemFullPurchases: (p.purchase_log || []).map(pur => ({
                    itemId: getItemIdByName(pur.key),
                    time: pur.time
                })),
                liveStats: {
                    gold: 0,
                    networth: p.net_worth || 0,
                    kills: p.kills || 0,
                    deaths: p.deaths || 0,
                    assists: p.assists || 0,
                    level: p.level || 1,
                    lastHits: p.last_hits || 0,
                    denies: p.denies || 0
                },
                items0Id: p.item_0 || null,
                items1Id: p.item_1 || null,
                items2Id: p.item_2 || null,
                items3Id: p.item_3 || null,
                items4Id: p.item_4 || null,
                items5Id: p.item_5 || null
            })),
            draft: {
                radiantPicks: radiantPlayers.map(p => p.hero_id),
                direPicks: direPlayers.map(p => p.hero_id),
                radiantBans: (m.picks_bans || []).filter(pb => pb.is_pick === false && pb.team === 0).map(pb => pb.hero_id),
                direBans: (m.picks_bans || []).filter(pb => pb.is_pick === false && pb.team === 1).map(pb => pb.hero_id)
            }
        };

        saveToCache('matchDetails', { matchId }, normalized);
        console.log(`✅ [OpenDota] Матч ${matchId}: ${normalized.radiantTeam.name} vs ${normalized.direTeam.name}`);
        return normalized;
    } catch (error) {
        console.error(`❌ [OpenDota] getMatchDetails(${matchId}): ${error.message}`);
        return null;
    }
}

async function getMatchResult(matchId) {
    const cached = getFromCache('matchResult', { matchId }, 3600000);
    if (cached) return cached;

    const match = await getMatchDetails(matchId);
    if (!match || match.isCompleted === false) return null;

    const result = {
        matchId: match.id,
        didRadiantWin: match.didRadiantWin,
        durationSeconds: match.durationSeconds,
        winner: match.didRadiantWin ? 'radiant' : 'dire',
        endDateTime: (match.startDateTime || 0) + (match.durationSeconds || 0)
    };

    saveToCache('matchResult', { matchId }, result);
    return result;
}

async function analyzeLaneWinners(matchId) {
    const match = await getMatchDetails(matchId);
    if (!match || !match.players) return null;

    const lanes = { safe: { r: null, d: null }, mid: { r: null, d: null }, off: { r: null, d: null } };

    match.players.forEach(p => {
        const laneData = p.lanes?.[0];
        const lane = laneData?.lane;
        let key = null;
        if (lane === 1) key = 'safe';
        else if (lane === 2) key = 'mid';
        else if (lane === 3) key = 'off';
        if (key) {
            if (p.isRadiant) lanes[key].r = p;
            else lanes[key].d = p;
        }
    });

    const result = {};
    for (const [key, data] of Object.entries(lanes)) {
        const R = data.r, D = data.d;
        if (!R || !D) {
            result[key] = { winner: 'unknown' };
            continue;
        }
        const rScore = (R.networth || 0) + (R.kills || 0) * 100;
        const dScore = (D.networth || 0) + (D.kills || 0) * 100;
        result[key] = {
            winner: rScore > dScore ? 'radiant' : rScore < dScore ? 'dire' : 'tie',
            radiantHero: R.heroId,
            direHero: D.heroId,
            radiantNW: R.networth || 0,
            direNW: D.networth || 0,
            radiantKills: R.kills || 0,
            direKills: D.kills || 0,
            diff: rScore - dScore,
            laneName: key === 'safe' ? 'Safe Lane' : key === 'mid' ? 'Mid' : 'Offlane'
        };
    }
    return result;
}

async function analyzeLiveLanes(matchId) {
    return analyzeLaneWinners(matchId);
}

async function getMetaTrends() {
    const cached = getFromCache('metaTrends', {}, 3600000);
    if (cached) return cached;

    const matches = await getHistoricalProMatches();
    const heroStats = {};

    for (const m of matches) {
        if (!m.players) continue;
        for (const p of m.players) {
            if (!heroStats[p.heroId]) heroStats[p.heroId] = { heroId: p.heroId, wins: 0, total: 0 };
            heroStats[p.heroId].total++;
            if ((p.isRadiant && m.didRadiantWin) || (!p.isRadiant && !m.didRadiantWin)) {
                heroStats[p.heroId].wins++;
            }
        }
    }

    const heroes = Object.values(heroStats)
        .filter(h => h.total >= 3)
        .map(h => ({
            heroId: h.heroId,
            matchCount: h.total,
            winCount: h.wins,
            winRate: h.total > 0 ? (h.wins / h.total * 100).toFixed(2) : '50.00'
        }))
        .sort((a, b) => parseFloat(b.winRate) - parseFloat(a.winRate));

    saveToCache('metaTrends', {}, heroes);
    console.log(`✅ Мета-тренды: ${heroes.length} героев`);
    return heroes;
}

async function getMatchup(heroId1, heroId2) {
    return { heroId1, heroId2, wins: 0, matches: 0, winRate: 50 };
}

async function analyzeDraftMatchups(teamA, teamB) {
    const matchups = [];
    for (const heroA of teamA) {
        for (const heroB of teamB) {
            matchups.push({ heroId1: heroA, heroId2: heroB, wins: 0, matches: 0, winRate: 50 });
        }
    }
    return matchups;
}

function getStatus() {
    checkDailyReset();
    const remaining = DAILY_CREDIT_LIMIT - state.requestsToday;
    return {
        creditsUsed: state.requestsToday,
        creditsRemaining: remaining,
        dailyLimit: DAILY_CREDIT_LIMIT,
        percentage: ((state.requestsToday / DAILY_CREDIT_LIMIT) * 100).toFixed(2),
        criticalReserve: 0,
        highReserve: 0,
        queueSize: 0,
        cacheSize: memoryCache.size,
        availableFor: {
            critical: remaining,
            high: remaining,
            medium: remaining,
            low: remaining
        },
        source: 'Steam Web API'
    };
}

// ============================================================
// ЭКСПОРТ
// ============================================================
module.exports = {
    TOKEN: STEAM_KEY,
    getLiveMatches,
    getHistoricalProMatches,
    getMatchDetails,
    getMatchResult,
    getMetaTrends,
    getMatchup,
    analyzeDraftMatchups,
    analyzeLaneWinners,
    analyzeLiveLanes,
    getRecentProMatches: getLiveMatches,
    getStatus,
    PRIORITY: { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 }
};