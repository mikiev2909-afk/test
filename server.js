// server.js - Полный сервер (Steam Web API + Исправленный)
require('dotenv').config();
const express = require('express');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

// ⭐ ВАЖНО: Подключаем steam_api как stratz для совместимости
const stratz = require('./steam_api'); 
const liveCollector = require('./live_collector');
const livePredictions = require('./live_predictions');

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DB_FILE = path.join(__dirname, 'dota_matches.json');
const HISTORY_FILE = path.join(__dirname, 'prediction_history.json');

app.use(express.json());
app.use(express.static('public'));

// ============================================================
// РОЛИ ГЕРОЕВ (OpenDota Constants - работает стабильно)
// ============================================================
let HERO_ROLES = {};
let HERO_NAMES = {};
let HERO_LIST = null;
let lastRolesUpdate = 0;
const ROLES_UPDATE_INTERVAL = 24 * 60 * 60 * 1000;

const FALLBACK_ROLES = {
    1: { role: 'carry', weight: 2.0 }, 2: { role: 'offlane', weight: 1.5 },
    3: { role: 'mid', weight: 1.8 }, 4: { role: 'pos5', weight: 1.0 },
    5: { role: 'carry', weight: 2.0 }, 6: { role: 'carry', weight: 2.0 },
    7: { role: 'pos4', weight: 1.2 }, 8: { role: 'pos4', weight: 1.2 }
};

function determineRoleFromApi(roles) {
    if (!Array.isArray(roles)) return { role: 'unknown', weight: 1.0 };
    const has = (r) => roles.includes(r);
    if (has('Carry')) return has('Escape') || has('Nuker') ? { role: 'mid-carry', weight: 2.0 } : { role: 'carry', weight: 2.0 };
    if (has('Nuker') && has('Escape')) return { role: 'mid', weight: 1.8 };
    if (has('Nuker') && has('Initiator')) return { role: 'mid', weight: 1.8 };
    if (has('Durable') && has('Initiator')) return { role: 'offlane', weight: 1.5 };
    if (has('Support') && has('Disabler')) return { role: 'pos5', weight: 1.0 };
    if (has('Support')) return { role: 'pos4', weight: 1.2 };
    return { role: 'unknown', weight: 1.2 };
}

async function loadHeroRoles() {
    const now = Date.now();
    if (Object.keys(HERO_ROLES).length > 0 && now - lastRolesUpdate < ROLES_UPDATE_INTERVAL && HERO_LIST) return;
    
    try {
        console.log('🔄 Загрузка ролей героев из OpenDota API...');
        const response = await axios.get('https://api.opendota.com/api/constants/heroes', { timeout: 15000 });
        if (!response.data) throw new Error('Пустой ответ');
        
        HERO_LIST = response.data;
        for (const hero of Object.values(response.data)) {
            HERO_ROLES[hero.id] = determineRoleFromApi(hero.roles);
            HERO_NAMES[hero.id] = hero.localized_name;
        }
        lastRolesUpdate = now;
        console.log(`✅ Загружено ${Object.keys(HERO_ROLES).length} героев`);
        fs.writeFileSync(path.join(__dirname, 'hero_roles_cache.json'), JSON.stringify({ roles: HERO_ROLES, names: HERO_NAMES, list: HERO_LIST, timestamp: now }, null, 2));
    } catch (error) {
        console.error('❌ Ошибка загрузки ролей:', error.message);
        try {
            const cached = JSON.parse(fs.readFileSync(path.join(__dirname, 'hero_roles_cache.json'), 'utf8'));
            HERO_ROLES = cached.roles; HERO_NAMES = cached.names; HERO_LIST = cached.list;
            console.log(`✅ Загружено из кэша: ${Object.keys(HERO_ROLES).length} героев`);
        } catch (e) { HERO_ROLES = FALLBACK_ROLES; }
    }
}

// ============================================================
// БАЗА МАТЧЕЙ И МЕТРИКИ (Без изменений)
// ============================================================
function loadMatches() {
    if (fs.existsSync(PUBLIC_DB_FILE)) {
        try { return JSON.parse(fs.readFileSync(PUBLIC_DB_FILE, 'utf8')); } catch (e) {}
    }
    return [];
}

const POSITION_WEIGHTS = { 1: 2.5, 2: 2.0, 3: 1.5, 4: 1.2, 5: 1.0 };
const LINE_BONUSES = { 1: 1.5, 2: 1.3, 3: 1.2, 4: 1.0, 5: 1.0 };
function getPositionWeight(pos) { return POSITION_WEIGHTS[pos] || 1.0; }
function getLineBonus(a, b) { return a === b ? (LINE_BONUSES[a] || 1.0) : 1.0; }

function calculateTeamWinrate(team, matches) {
    let w = 0, t = 0;
    for (const p of team) {
        const hid = p.heroId || p;
        for (const m of matches) {
            const ir = m.teama.includes(hid), id = m.teamb.includes(hid);
            if (!ir && !id) continue; t++;
            if ((ir && m.radiant_win) || (!ir && !m.radiant_win)) w++;
        }
    }
    return t > 0 ? (w / t) * 100 : 50;
}

function calculateSynergy(team, matches) {
    let ts = 0, pc = 0;
    for (let i = 0; i < team.length; i++) {
        const h1 = team[i].heroId || team[i];
        for (let j = i + 1; j < team.length; j++) {
            const h2 = team[j].heroId || team[j];
            const tg = matches.filter(m => (m.teama.includes(h1) && m.teama.includes(h2)) || (m.teamb.includes(h1) && m.teamb.includes(h2)));
            if (tg.length > 0) {
                let w = 0;
                for (const m of tg) { const ir = m.teama.includes(h1); if ((ir && m.radiant_win) || (!ir && !m.radiant_win)) w++; }
                ts += (w / tg.length) * 100; pc++;
            }
        }
    }
    return pc > 0 ? ts / pc : 50;
}

function calculateCounterScore(tA, tB, matches) {
    let aw = 0, tm = 0;
    for (const pA of tA) {
        const hA = pA.heroId || pA;
        for (const pB of tB) {
            const hB = pB.heroId || pB;
            const rel = matches.filter(m => (m.teama.includes(hA) && m.teamb.includes(hB)) || (m.teamb.includes(hA) && m.teama.includes(hB)));
            if (rel.length > 0) {
                let hw = 0;
                for (const m of rel) { const ir = m.teama.includes(hA); if ((ir && m.radiant_win) || (!ir && !m.radiant_win)) hw++; }
                if (hw / rel.length > 0.5) aw++; tm++;
            }
        }
    }
    return tm > 0 ? (aw / tm) * 100 : 50;
}

function calculateDetailedMatchups(tA, tB, matches) {
    let wsA = 0, wsB = 0, tw = 0; const mu = [];
    for (const pA of tA) {
        const hA = pA.heroId || pA, posA = pA.position || 3;
        for (const pB of tB) {
            const hB = pB.heroId || pB, posB = pB.position || 3;
            const mw = ((getPositionWeight(posA) + getPositionWeight(posB)) / 2) * getLineBonus(posA, posB);
            const rel = matches.filter(m => (m.teama.includes(hA) && m.teamb.includes(hB)) || (m.teamb.includes(hA) && m.teama.includes(hB)));
            if (rel.length > 0) {
                let hw = 0;
                for (const m of rel) { const ir = m.teama.includes(hA); if ((ir && m.radiant_win) || (!ir && !m.radiant_win)) hw++; }
                const wrA = (hw / rel.length) * 100;
                wsA += wrA * mw; wsB += (100 - wrA) * mw; tw += mw;
                mu.push({ heroA: hA, heroB: hB, posA, posB, matches: rel.length, winRateA: wrA.toFixed(2), winRateB: (100-wrA).toFixed(2), weight: mw.toFixed(1) });
            }
        }
    }
    return { scoreA: tw > 0 ? wsA / tw : 50, scoreB: tw > 0 ? wsB / tw : 50, matchups: mu };
}

function findSynergies(matches) {
    const sample = matches.slice(0, 20000);
    const hs = {};
    for (const m of sample) {
        for (const h of m.teama) { if (!hs[h]) hs[h] = { w: 0, t: 0 }; hs[h].t++; if (m.radiant_win) hs[h].w++; }
        for (const h of m.teamb) { if (!hs[h]) hs[h] = { w: 0, t: 0 }; hs[h].t++; if (!m.radiant_win) hs[h].w++; }
    }
    const hr = {}; for (const [h, s] of Object.entries(hs)) { if (s.t >= 100) hr[h] = (s.w / s.t) * 100; }
    
    const ps = {};
    for (const m of sample) {
        const proc = (team, isR) => {
            for (let i = 0; i < team.length; i++) for (let j = i+1; j < team.length; j++) {
                const k = [team[i], team[j]].sort((a,b)=>a-b).join('-');
                if (!ps[k]) ps[k] = { w: 0, t: 0, h: [team[i], team[j]] }; ps[k].t++;
                if ((isR && m.radiant_win) || (!isR && !m.radiant_win)) ps[k].w++;
            }
        };
        proc(m.teama, true); proc(m.teamb, false);
    }
    
    const syn = [];
    for (const [k, s] of Object.entries(ps)) {
        if (s.t < 30) continue; const [h1, h2] = s.h;
        if (!hr[h1] || !hr[h2]) continue;
        const aw = (s.w/s.t)*100, ew = (hr[h1]+hr[h2])/2, lift = aw - ew;
        if (Math.abs(lift) >= 5) syn.push({ heroes: [parseInt(h1), parseInt(h2)], key: k, matches: s.t, actualWinrate: aw.toFixed(2), expectedWinrate: ew.toFixed(2), lift: lift.toFixed(2), type: lift > 0 ? 'synergy' : 'anti-synergy' });
    }
    return syn.sort((a,b) => Math.abs(parseFloat(b.lift)) - Math.abs(parseFloat(a.lift)));
}

function calculateSynergyBonus(team, synergies) {
    let tb = 0; const fd = [];
    for (let i = 0; i < team.length; i++) {
        const h1 = team[i].heroId || team[i];
        for (let j = i+1; j < team.length; j++) {
            const h2 = team[j].heroId || team[j];
            const k = [h1, h2].sort((a,b)=>a-b).join('-');
            const s = synergies.find(x => x.key === k);
            if (s) { tb += parseFloat(s.lift); fd.push({ heroes: s.heroes, lift: s.lift, matches: s.matches, type: s.type }); }
        }
    }
    return { bonus: tb, details: fd };
}

function analyzeCoreCombinations(tA, tB, matches) {
    const cA = tA.filter(p => [1,2,3].includes(p.position)).map(p => p.heroId);
    const cB = tB.filter(p => [1,2,3].includes(p.position)).map(p => p.heroId);
    if (!cA.length || !cB.length) return { combinations: [] };
    
    const getCombos = (arr, size) => {
        const res = [];
        const combine = (start, combo) => { if (combo.length === size) { res.push([...combo]); return; } for (let i=start; i<arr.length; i++) { combo.push(arr[i]); combine(i+1, combo); combo.pop(); } };
        combine(0, []); return res;
    };
    
    const subsA = [...getCombos(cA, 2), ...getCombos(cA, 3)];
    const subsB = [...getCombos(cB, 2), ...getCombos(cB, 3)];
    const combos = [];
    
    for (const sA of subsA) for (const sB of subsB) {
        const rel = matches.filter(m => {
            const aR = sA.every(h => m.teama.includes(h)), aD = sA.every(h => m.teamb.includes(h));
            const bD = sB.every(h => m.teamb.includes(h)), bR = sB.every(h => m.teama.includes(h));
            return (aR && bD) || (aD && bR);
        });
        if (rel.length >= 5) {
            let w = 0; for (const m of rel) { if ((sA.every(h=>m.teama.includes(h)) && m.radiant_win) || (sA.every(h=>m.teamb.includes(h)) && !m.radiant_win)) w++; }
            const wr = (w/rel.length)*100;
            combos.push({ teamA: sA, teamB: sB, matches: rel.length, winRateA: wr.toFixed(2), winRateB: (100-wr).toFixed(2) });
        }
    }
    return { combinations: combos.sort((a,b) => b.matches - a.matches) };
}

function calculateFinalPrediction(tA, tB, matches, enableCore) {
    const syn = findSynergies(matches);
    const wrA = calculateTeamWinrate(tA, matches), wrB = calculateTeamWinrate(tB, matches);
    const syA = calculateSynergy(tA, matches), syB = calculateSynergy(tB, matches);
    const ctA = calculateCounterScore(tA, tB, matches), ctB = calculateCounterScore(tB, tA, matches);
    const det = calculateDetailedMatchups(tA, tB, matches);
    const sbA = calculateSynergyBonus(tA, syn), sbB = calculateSynergyBonus(tB, syn);
    
    const bsA = 0.15*wrA + 0.15*syA + 0.15*ctA + 0.45*det.scoreA;
    const bsB = 0.15*wrB + 0.15*syB + 0.15*ctB + 0.45*det.scoreB;
    const sA = bsA + sbA.bonus*0.10, sB = bsB + sbB.bonus*0.10;
    const ts = sA + sB;
    
    return {
        teamA: { winrate: wrA.toFixed(2), synergy: syA.toFixed(2), counter: ctA.toFixed(2), detailed: det.scoreA.toFixed(2), synergyBonus: sbA.bonus.toFixed(2), finalScore: sA.toFixed(2), winProbability: ts>0?(sA/ts*100).toFixed(2):'50.00', foundSynergies: sbA.details },
        teamB: { winrate: wrB.toFixed(2), synergy: syB.toFixed(2), counter: ctB.toFixed(2), detailed: det.scoreB.toFixed(2), synergyBonus: sbB.bonus.toFixed(2), finalScore: sB.toFixed(2), winProbability: ts>0?(sB/ts*100).toFixed(2):'50.00', foundSynergies: sbB.details },
        matchups: det.matchups,
        coreAnalysis: enableCore ? analyzeCoreCombinations(tA, tB, matches) : { combinations: [] }
    };
}

// ============================================================
// ИСТОРИЯ ПРОГНОЗОВ
// ============================================================
function loadHistory() { if (fs.existsSync(HISTORY_FILE)) { try { return JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8')); } catch(e){} } return []; }
function saveHistory(h) { fs.writeFileSync(HISTORY_FILE, JSON.stringify(h, null, 2), 'utf8'); }

app.get('/api/history', (req, res) => { const h = loadHistory(); h.sort((a,b) => new Date(b.timestamp) - new Date(a.timestamp)); res.json(h); });
app.post('/api/history/save', (req, res) => {
    const { teamAName, teamBName, tournament, stage, predictionData } = req.body;
    const h = loadHistory();
    const e = { id: Date.now(), timestamp: new Date().toISOString(), teamAName, teamBName, tournament, stage, prediction: predictionData, actualResult: null, isCorrect: null };
    h.unshift(e); saveHistory(h); res.json({ success: true, id: e.id });
});
app.post('/api/history/update', (req, res) => {
    const { id, actualWinner } = req.body; const h = loadHistory(); const e = h.find(x => x.id === id);
    if (e) { e.actualResult = actualWinner; e.isCorrect = (parseFloat(e.prediction.teamA.winProbability) > 50 ? 'A' : 'B') === actualWinner; saveHistory(h); res.json({ success: true, isCorrect: e.isCorrect }); }
    else res.status(404).json({ error: 'Не найдено' });
});
app.post('/api/history/delete', (req, res) => { const h = loadHistory().filter(x => x.id !== req.body.id); saveHistory(h); res.json({ success: true }); });

app.get('/api/analytics', (req, res) => {
    const history = loadHistory().filter(h => h.actualResult !== null);
    if (!history.length) return res.json({ total: 0, message: 'Нет данных' });
    let tc = 0;
    const ms = { winrate:{c:0,t:0}, synergy:{c:0,t:0}, counter:{c:0,t:0}, detailed:{c:0,t:0}, synergiesBonus:{c:0,t:0} };
    for (const e of history) {
        const p = e.prediction, aw = e.actualResult, pw = parseFloat(p.teamA.winProbability) > 50 ? 'A' : 'B';
        if (pw === aw) tc++;
        for (const [k, v] of Object.entries(ms)) { v.t++; if ((parseFloat(p.teamA[k]) > parseFloat(p.teamB[k]) && aw==='A') || (parseFloat(p.teamA[k]) < parseFloat(p.teamB[k]) && aw==='B')) v.c++; }
    }
    const ma = {}; for (const [k, v] of Object.entries(ms)) ma[k] = v.t > 0 ? ((v.c/v.t)*100).toFixed(2) : 0;
    res.json({ totalMatches: history.length, overallAccuracy: ((tc/history.length)*100).toFixed(2), metricAccuracy: ma });
});

// ============================================================
// ОСНОВНЫЕ ЭНДПОИНТЫ
// ============================================================
app.get('/api/heroes', (req, res) => { if (!HERO_LIST) return res.status(503).json({ error: 'Не загружено' }); res.json(HERO_LIST); });
app.get('/api/heroesWithRoles', (req, res) => res.json(HERO_ROLES));
app.get('/api/dbStatus', (req, res) => {
    let pc = 0; if (fs.existsSync(PUBLIC_DB_FILE)) { try { pc = JSON.parse(fs.readFileSync(PUBLIC_DB_FILE, 'utf8')).length; } catch(e){} }
    res.json({ public: pc, pro: 0, total: pc, heroesLoaded: Object.keys(HERO_ROLES).length });
});

app.post('/api/getStats', async (req, res) => {
    const { teamA, teamB, dateFrom, minRankTier, maxMatches, enableCore } = req.body;
    if (!Array.isArray(teamA) || !Array.isArray(teamB) || teamA.length !== 5 || teamB.length !== 5) return res.status(400).json({ error: 'Неверный формат' });
    try {
        let fm = loadMatches();
        if (dateFrom) { const ts = Math.floor(new Date(dateFrom).getTime()/1000); fm = fm.filter(m => m.start_time >= ts); }
        if (minRankTier > 0) fm = fm.filter(m => (m.avg_rank_tier||0) >= minRankTier);
        fm.sort((a,b) => b.start_time - a.start_time);
        const em = (maxMatches == null) ? 100000 : maxMatches;
        if (em > 0) fm = fm.slice(0, em);
        if (!fm.length) return res.json({ totalMatches: 0, winRateTeamA: '0.00', winRateTeamB: '0.00', matchups: [], matchesInDb: 0, matchesAfterFilter: 0, teamA: null, teamB: null, coreAnalysis: { combinations: [] } });
        
        const pred = calculateFinalPrediction(teamA, teamB, fm, enableCore === true);
        res.json({ ...pred, totalMatches: pred.matchups.reduce((s,m)=>s+m.matches,0), winRateTeamA: pred.teamA.winProbability, winRateTeamB: pred.teamB.winProbability, matchesInDb: loadMatches().length, matchesAfterFilter: fm.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// LIVE PREDICTIONS & STEAM API INTEGRATION
// ============================================================

// Прогноз по стадиям
app.post('/api/predict/:matchId/:stage', async (req, res) => {
    try {
        if (!['draft','early','mid','late','mid_late','late_game'].includes(req.params.stage)) return res.status(400).json({ error: 'Неверная стадия' });
        res.json(await livePredictions.makePrediction(req.params.matchId, req.params.stage));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/predict/:matchId', (req, res) => { const d = livePredictions.getMatchPredictions(req.params.matchId); if (!d) return res.status(404).json({ error: 'Не найден' }); res.json(d); });
app.get('/api/predictions/history', (req, res) => res.json(livePredictions.getAllPredictions()));
app.post('/api/predict/:matchId/result', (req, res) => { const u = livePredictions.updateActualResult(req.params.matchId, req.body.winner); if (!u) return res.status(404).json({ error: 'Не найден' }); res.json(u); });
app.delete('/api/predict/:matchId', (req, res) => res.json({ success: livePredictions.deleteMatchPredictions(req.params.matchId) }));
app.post('/api/predict/:matchId/check', async (req, res) => { try { res.json(await livePredictions.checkMatchResult(req.params.matchId) || { error: 'Не завершён' }); } catch(e) { res.status(500).json({ error: e.message }); } });

// Live матчи (Steam Web API)
app.get('/api/live', async (req, res) => {
    try {
        const lm = await stratz.getLiveMatches();
        res.json({ count: lm.length, matches: lm.map(m => ({ id: m.id, gameTime: m.gameTime, radiantScore: m.radiantScore, direScore: m.direScore, radiantTeam: m.radiantTeam?.name||'Radiant', direTeam: m.direTeam?.name||'Dire', averageRank: m.averageRank, isPro: m.isPro, league: m.league?.name||'Public', players: m.players?.map(p => ({ heroId: p.heroId, isRadiant: p.isRadiant, playerName: p.steamAccount?.name||'Anonymous', kills: p.kills||0, deaths: p.deaths||0, assists: p.assists||0, level: p.liveStats?.level||1, networth: p.liveStats?.networth||0, lastHits: p.liveStats?.lastHits||0, denies: p.liveStats?.denies||0 }))||[] })) });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Исторические про-матчи
app.get('/api/pro-matches', async (req, res) => {
    try {
        const m = await stratz.getHistoricalProMatches();
        res.json({ count: m.length, completed: m.filter(x=>x.isCompleted).length, inProgress: m.filter(x=>!x.isCompleted).length, matches: m });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Авто-прогноз для live
app.post('/api/live/auto-predict/:matchId', async (req, res) => {
    try {
        const lm = await stratz.getLiveMatches();
        const match = lm.find(m => m.id.toString() === req.params.matchId);
        if (!match) return res.status(404).json({ error: 'Не найден в live' });
        const gt = match.gameTime || 0;
        const results = [];
        results.push(await livePredictions.makeLivePrediction(match, 'draft'));
        if (gt >= 300) results.push(await livePredictions.makeLivePrediction(match, 'early'));
        if (gt >= 600) results.push(await livePredictions.makeLivePrediction(match, 'mid'));
        if (gt >= 900) results.push(await livePredictions.makeLivePrediction(match, 'late'));
        if (gt >= 1200) results.push(await livePredictions.makeLivePrediction(match, 'mid_late'));
        if (gt >= 1500) results.push(await livePredictions.makeLivePrediction(match, 'late_game'));
        res.json({ matchId: match.id, gameTime: gt, predictionsCount: results.length, predictions: results });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Matchup анализ
app.post('/api/matchup-analysis', async (req, res) => {
    const { teamA, teamB } = req.body;
    try {
        const hA = teamA.map(p => p.heroId || p), hB = teamB.map(p => p.heroId || p);
        const mu = await stratz.analyzeDraftMatchups(hA, hB);
        let tw = 0, c = 0;
        for (const m of mu) { tw += hA.includes(m.heroId1) ? m.winRate : (100 - m.winRate); c++; }
        res.json({ matchups: mu, summary: { averageRadiantWR: c>0?(tw/c).toFixed(2):'50.00', totalMatchups: c, dataFrom: 'Steam Web API' } });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Stratz/Steam Status & Meta
app.get('/api/stratz/status', (req, res) => res.json(stratz.getStatus()));
app.get('/api/stratz/meta-trends', async (req, res) => { try { res.json(await stratz.getMetaTrends()); } catch(e) { res.status(500).json({ error: e.message }); } });
// ⭐ ИСПРАВЛЕНО: best-picks теперь использует getMetaTrends (так как getBestPicks нет в Steam API)
app.get('/api/stratz/best-picks', async (req, res) => { try { res.json(await stratz.getMetaTrends()); } catch(e) { res.status(500).json({ error: e.message }); } });
app.get('/api/stratz/match/:id', async (req, res) => { try { const m = await stratz.getMatchDetails(req.params.id); if (!m) return res.status(404).json({ error: 'Не найден' }); res.json(m); } catch(e) { res.status(500).json({ error: e.message }); } });
app.get('/api/stratz/lanes/:matchId', async (req, res) => { try { res.json(await stratz.analyzeLiveLanes(req.params.matchId) || { error: 'Не удалось' }); } catch(e) { res.status(500).json({ error: e.message }); } });
app.get('/api/predict/:matchId/lanes', async (req, res) => { try { res.json(await stratz.analyzeLaneWinners(req.params.matchId) || { error: 'Не удалось' }); } catch(e) { res.status(500).json({ error: e.message }); } });

// ⭐ НОВОЕ: Эндпоинт для фильтров турниров (раньше отсутствовал)
app.get('/api/predictions/tournaments', (req, res) => {
    const analytics = livePredictions.getAnalytics();
    const tournaments = Object.entries(analytics.byTournament || {})
        .map(([name, data]) => ({ name, total: data.total, accuracy: data.accuracy, tier: data.tier }))
        .sort((a, b) => b.total - a.total);
    res.json(tournaments);
});

app.get('/api/predictions/tournament-stages', (req, res) => {
    const analytics = livePredictions.getAnalytics();
    res.json(Object.values(analytics.byTournamentStage || {}).sort((a,b) => b.total - a.total));
});

// Аналитика точности
app.get('/api/predictions/analytics', (req, res) => {
    res.json(livePredictions.getAnalytics({ tournament: req.query.tournament, stage: req.query.stage, tier: req.query.tier }));
});
app.get('/api/predictions/active', (req, res) => res.json({ count: livePredictions.getActiveMatches().length, matches: livePredictions.getActiveMatches() }));

// Live Collector API
app.get('/api/live-collector/status', (req, res) => res.json(liveCollector.getStatus()));
app.post('/api/live-collector/start', async (req, res) => { try { await liveCollector.start(); res.json({ success: true }); } catch(e) { res.status(500).json({ error: e.message }); } });
app.post('/api/live-collector/stop', (req, res) => { liveCollector.stop(); res.json({ success: true }); });
app.post('/api/live-collector/trigger', (req, res) => res.json({ success: true, message: 'Цикл выполнен' }));

app.get('/api/collector/status', (req, res) => {
    const am = livePredictions.getActiveMatches();
    const ss = stratz.getStatus();
    res.json({ active: am.length > 0, activeMatchCount: am.length, activeMatchIds: am, monitorRunning: true, nextCheckIn: 60, stratzCredits: { used: ss.creditsUsed, remaining: ss.creditsRemaining, limit: ss.dailyLimit, percentage: ss.percentage }, lastCheckAt: new Date().toISOString() });
});

// Очистка кэша
app.post('/api/stratz/clear-cache', (req, res) => {
    try {
        const cd = path.join(__dirname, 'steam_cache');
        if (fs.existsSync(cd)) { const files = fs.readdirSync(cd); files.forEach(f => { if (f.endsWith('.json')) fs.unlinkSync(path.join(cd, f)); }); res.json({ success: true, cleared: files.length }); }
        else res.json({ success: true, cleared: 0 });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Graceful shutdown
process.on('SIGINT', async () => { console.log('\n🛑 Остановка...'); liveCollector.stop(); livePredictions.stopMonitor(); process.exit(0); });
process.on('SIGTERM', async () => { console.log('\n🛑 Остановка...'); liveCollector.stop(); livePredictions.stopMonitor(); process.exit(0); });

// ============================================================
// ЗАПУСК СЕРВЕРА
// ============================================================
async function startServer() {
    await loadHeroRoles();
    app.listen(PORT, '0.0.0.0', async () => {
        console.log(`\n✅ Сервер запущен на http://localhost:${PORT}`);
        let pc = 0; if (fs.existsSync(PUBLIC_DB_FILE)) { try { pc = JSON.parse(fs.readFileSync(PUBLIC_DB_FILE, 'utf8')).length; } catch(e){} }
        console.log(`📊 Публичных: ${pc} | Героев: ${Object.keys(HERO_ROLES).length}`);
        try { await liveCollector.start(); } catch (e) { console.error('❌ Ошибка запуска collector:', e.message); }
    });
}

startServer();