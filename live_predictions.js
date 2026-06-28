// live_predictions.js - Прогнозы с метаданными турниров (ИСПРАВЛЕННЫЙ)
const fs = require('fs');
const path = require('path');
const stratz = require('./steam_api');

const PREDICTIONS_FILE = path.join(__dirname, 'live_predictions.json');
const ANALYTICS_FILE = path.join(__dirname, 'predictions_analytics.json');

let activeMatches = new Set();
let monitorInterval = null;

// ============================================================
// ЗАГРУЗКА / СОХРАНЕНИЕ
// ============================================================
function loadPredictions() {
    if (fs.existsSync(PREDICTIONS_FILE)) {
        try { return JSON.parse(fs.readFileSync(PREDICTIONS_FILE, 'utf8')); }
        catch (e) { return {}; }
    }
    return {};
}

function savePredictions(p) {
    try { fs.writeFileSync(PREDICTIONS_FILE, JSON.stringify(p, null, 2), 'utf8'); }
    catch (e) { console.error('❌ Не удалось сохранить прогнозы:', e.message); }
}

function loadAnalytics() {
    if (fs.existsSync(ANALYTICS_FILE)) {
        try { return JSON.parse(fs.readFileSync(ANALYTICS_FILE, 'utf8')); }
        catch (e) { return {}; }
    }
    return {};
}

function saveAnalytics(a) {
    try { fs.writeFileSync(ANALYTICS_FILE, JSON.stringify(a, null, 2), 'utf8'); }
    catch (e) {}
}

// ============================================================
// СТАДИИ И ВЕСА
// ============================================================
const STAGE_CONFIG = {
    draft:     { minTime: 0,    draftWeight: 1.00, confidence: 'low' },
    early:     { minTime: 300,  draftWeight: 0.20, confidence: 'medium' },
    mid:       { minTime: 600,  draftWeight: 0.10, confidence: 'high' },
    late:      { minTime: 900,  draftWeight: 0.05, confidence: 'very_high' },
    mid_late:  { minTime: 1200, draftWeight: 0.03, confidence: 'very_high' },
    late_game: { minTime: 1500, draftWeight: 0.02, confidence: 'maximum' }
};

// ============================================================
// РАСЧЁТ МЕТРИК
// ============================================================
async function calculateDraftMetrics(radiantHeroes, direHeroes) {
    const matchups = await stratz.analyzeDraftMatchups(radiantHeroes, direHeroes);
    let rScore = 0, dScore = 0, tw = 0;
    for (const m of matchups) {
        const rWR = radiantHeroes.includes(m.heroId1) ? m.winRate : (100 - m.winRate);
        rScore += rWR;
        dScore += (100 - rWR);
        tw += 1;
    }
    return {
        draftScoreRadiant: tw > 0 ? (rScore / tw).toFixed(2) : '50.00',
        draftScoreDire: tw > 0 ? (dScore / tw).toFixed(2) : '50.00',
        matchups
    };
}

function calculateLiveMetrics(match) {
    const rp = match.players.filter(p => p.isRadiant);
    const dp = match.players.filter(p => !p.isRadiant);

    const rNW = rp.reduce((s, p) => s + (p.liveStats?.networth || p.networth || 0), 0);
    const dNW = dp.reduce((s, p) => s + (p.liveStats?.networth || p.networth || 0), 0);
    const rK = rp.reduce((s, p) => s + (p.kills || 0), 0);
    const dK = dp.reduce((s, p) => s + (p.kills || 0), 0);

    const nwDiffPct = dNW > 0 ? ((rNW / dNW - 1) * 100) : 0;

    const KEY_ITEMS = { 201: 'BKB', 1: 'Blink', 108: 'Aghs', 209: 'Refresher' };
    const rItems = rp.flatMap(p => [p.items0Id, p.items1Id, p.items2Id, p.items3Id, p.items4Id, p.items5Id].filter(Boolean)).filter(id => KEY_ITEMS[id]);
    const dItems = dp.flatMap(p => [p.items0Id, p.items1Id, p.items2Id, p.items3Id, p.items4Id, p.items5Id].filter(Boolean)).filter(id => KEY_ITEMS[id]);

    return {
        networthRadiant: rNW,
        networthDire: dNW,
        networthAdvantage: nwDiffPct.toFixed(2),
        killDiff: rK - dK,
        firstBlood: rK > 0 && dK === 0 ? 'radiant' : dK > 0 && rK === 0 ? 'dire' : 'none',
        keyItemsAdvantage: rItems.length - dItems.length,
        factors: {
            networthLead: nwDiffPct > 5 ? 'radiant' : nwDiffPct < -5 ? 'dire' : 'tie',
            killLead: (rK - dK) > 2 ? 'radiant' : (rK - dK) < -2 ? 'dire' : 'tie',
            firstBlood: rK > 0 && dK === 0 ? 'radiant' : dK > 0 && rK === 0 ? 'dire' : 'tie',
            keyItemsLead: rItems.length > dItems.length ? 'radiant' : rItems.length < dItems.length ? 'dire' : 'tie',
            levelLead: 'tie'
        }
    };
}

// ============================================================
// АГРЕГАЦИЯ ПРОГНОЗА
// ============================================================
function aggregatePrediction(draftMetrics, liveMetrics, stage) {
    const config = STAGE_CONFIG[stage];
    const draftScore = parseFloat(draftMetrics?.draftScoreRadiant) || 50;
    let liveScore = 50;

    if (liveMetrics) {
        const nw = parseFloat(liveMetrics.networthAdvantage) || 0;
        const k = (liveMetrics.killDiff || 0) * 3;
        const it = (liveMetrics.keyItemsAdvantage || 0) * 5;
        liveScore = 50 + Math.min(Math.max(nw * 0.5 + k * 0.2 + it * 0.15, -45), 45);
    }

    const probA = stage === 'draft' ? draftScore : draftScore * config.draftWeight + liveScore * (1 - config.draftWeight);
    const clamped = Math.max(5, Math.min(95, probA));
    return { probA: clamped.toFixed(2), probB: (100 - clamped).toFixed(2), confidence: config.confidence };
}

// ============================================================
// СОЗДАНИЕ ПРОГНОЗА НА СТАДИИ
// ============================================================
async function predictMatchAtStage(match, stage) {
    const rH = match.players.filter(p => p.isRadiant).map(p => p.heroId);
    const dH = match.players.filter(p => !p.isRadiant).map(p => p.heroId);
    const dm = await calculateDraftMetrics(rH, dH);
    const lm = stage !== 'draft' ? calculateLiveMetrics(match) : null;

    let la = null;
    if (stage === 'mid' || stage === 'late') {
        try { la = await stratz.analyzeLiveLanes(match.id); } catch (e) {}
    }

    const pred = aggregatePrediction(dm, lm, stage);
    return {
        stage,
        gameTime: match.gameTime || 0,
        timestamp: new Date().toISOString(),
        probabilityRadiant: pred.probA,
        probabilityDire: pred.probB,
        draftMetrics: dm,
        liveMetrics: lm,
        laneAnalysis: la,
        confidence: pred.confidence
    };
}

// ============================================================
// ⭐ ИЗВЛЕЧЕНИЕ МЕТАДАННЫХ ТУРНИРА
// ============================================================
function extractMatchMetadata(match) {
    const ln = match.league?.name || match.leagueName || '';

    const PATTERNS = [
        { p: /The International|TI\s*\d+/i, n: 'The International', t: 'S' },
        { p: /DreamLeague/i, n: 'DreamLeague', t: 'A' },
        { p: /ESL One/i, n: 'ESL One', t: 'A' },
        { p: /PGL/i, n: 'PGL', t: 'A' },
        { p: /BLAST/i, n: 'BLAST', t: 'A' },
        { p: /BetBoom/i, n: 'BetBoom Cup', t: 'B' },
        { p: /CCT/i, n: 'CCT', t: 'B' },
        { p: /Riyadh Masters/i, n: 'Riyadh Masters', t: 'S' },
        { p: /Elite League/i, n: 'Elite League', t: 'B' },
        { p: /Qualifier/i, n: 'Qualifier', t: 'C' }
    ];

    let tournament = 'Unknown Tournament', tier = 'D';
    for (const tp of PATTERNS) {
        if (tp.p.test(ln)) { tournament = tp.n; tier = tp.t; break; }
    }
    if (tournament === 'Unknown Tournament' && ln) tournament = ln;

    const SP = [
        { p: /Grand Final|Finals?$/i, s: 'Final' },
        { p: /Semi[- ]?Final/i, s: 'Semi-Final' },
        { p: /Quarter[- ]?Final/i, s: 'Quarter-Final' },
        { p: /Upper Bracket/i, s: 'Upper Bracket' },
        { p: /Lower Bracket/i, s: 'Lower Bracket' },
        { p: /Playoff/i, s: 'Playoffs' },
        { p: /Group Stage|Groups?/i, s: 'Group Stage' }
    ];

    let stageName = 'Regular';
    for (const sp of SP) {
        if (sp.p.test(ln)) { stageName = sp.s; break; }
    }

    return {
        tournament,
        stage: stageName,
        leagueId: match.league?.id || match.leagueId || null,
        seriesType: 'BO1',
        gameNumber: 1,
        bracket: 'unknown',
        tier
    };
}

// ============================================================
// ПУБЛИЧНЫЕ МЕТОДЫ
// ============================================================
async function makePrediction(matchId, stage) {
    const predictions = loadPredictions();
    let match = await stratz.getMatchDetails(matchId);
    if (!match) throw new Error('Матч не найден');

    const prediction = await predictMatchAtStage(match, stage);
    const metadata = extractMatchMetadata(match);

    if (!predictions[matchId]) {
        predictions[matchId] = {
            matchId, createdAt: new Date().toISOString(),
            radiantTeam: match.radiantTeam?.name || 'Radiant',
            direTeam: match.direTeam?.name || 'Dire',
            radiantHeroes: match.players.filter(p => p.isRadiant).map(p => p.heroId),
            direHeroes: match.players.filter(p => !p.isRadiant).map(p => p.heroId),
            tournament: metadata.tournament,
            tournamentStage: metadata.stage,
            leagueId: metadata.leagueId,
            seriesType: metadata.seriesType,
            gameNumber: metadata.gameNumber,
            bracket: metadata.bracket,
            tier: metadata.tier,
            predictions: [], actualWinner: null, isCorrect: null,
            laneAnalysis: null, accuracyAnalysis: null, monitored: true
        };
        activeMatches.add(matchId.toString());
    }

    const idx = predictions[matchId].predictions.findIndex(p => p.stage === stage);
    if (idx >= 0) predictions[matchId].predictions[idx] = prediction;
    else predictions[matchId].predictions.push(prediction);

    predictions[matchId].predictions.sort((a, b) => a.gameTime - b.gameTime);
    savePredictions(predictions);
    return prediction;
}

// ⭐ ИСПРАВЛЕНО: теперь сохраняет метаданные турнира
async function makeLivePrediction(liveMatch, stage) {
    const prediction = await predictMatchAtStage(liveMatch, stage);
    const predictions = loadPredictions();
    const matchId = liveMatch.id.toString();
    const metadata = extractMatchMetadata(liveMatch);

    if (!predictions[matchId]) {
        predictions[matchId] = {
            matchId, createdAt: new Date().toISOString(),
            radiantTeam: liveMatch.radiantTeam?.name || 'Radiant',
            direTeam: liveMatch.direTeam?.name || 'Dire',
            radiantHeroes: liveMatch.players.filter(p => p.isRadiant).map(p => p.heroId),
            direHeroes: liveMatch.players.filter(p => !p.isRadiant).map(p => p.heroId),
            tournament: metadata.tournament,
            tournamentStage: metadata.stage,
            leagueId: metadata.leagueId,
            seriesType: metadata.seriesType,
            gameNumber: metadata.gameNumber,
            bracket: metadata.bracket,
            tier: metadata.tier,
            predictions: [], actualWinner: null, isCorrect: null,
            laneAnalysis: null, accuracyAnalysis: null, monitored: true
        };
        activeMatches.add(matchId);
    }

    const existingIdx = predictions[matchId].predictions.findIndex(p => p.stage === stage);
    if (existingIdx >= 0) predictions[matchId].predictions[existingIdx] = prediction;
    else predictions[matchId].predictions.push(prediction);

    predictions[matchId].predictions.sort((a, b) => a.gameTime - b.gameTime);
    savePredictions(predictions);
    return prediction;
}

async function checkMatchResult(matchId) {
    const predictions = loadPredictions();
    if (!predictions[matchId] || predictions[matchId].actualWinner) return predictions[matchId];

    const result = await stratz.getMatchResult(matchId);
    if (!result) return null;

    predictions[matchId].actualWinner = result.winner;
    predictions[matchId].durationSeconds = result.durationSeconds;
    predictions[matchId].endedAt = new Date(result.endDateTime * 1000).toISOString();
    predictions[matchId].monitored = false;

    const last = predictions[matchId].predictions[predictions[matchId].predictions.length - 1];
    if (last) {
        predictions[matchId].isCorrect = (parseFloat(last.probabilityRadiant) > 50 ? 'radiant' : 'dire') === result.winner;
        predictions[matchId].accuracyAnalysis = analyzeAccuracy(predictions[matchId], result.winner);
    }

    try { predictions[matchId].laneAnalysis = await stratz.analyzeLaneWinners(matchId); } catch (e) {}

    activeMatches.delete(matchId.toString());
    updateGlobalAnalytics(predictions[matchId]);
    savePredictions(predictions);
    return predictions[matchId];
}

// ============================================================
// АНАЛИЗ ТОЧНОСТИ
// ============================================================
function analyzeAccuracy(md, aw) {
    const a = { byStage: {}, byFactor: {}, insights: [], bestStage: null, bestFactor: null };

    for (const p of md.predictions) {
        const pr = parseFloat(p.probabilityRadiant) > 50 ? 'radiant' : 'dire';
        a.byStage[p.stage] = { predicted: pr, actual: aw, correct: pr === aw, probability: p.probabilityRadiant, confidence: p.confidence };
    }

    const sp = { draft: 1, early: 2, mid: 3, late: 4, mid_late: 5, late_game: 6 };
    const cs = Object.entries(a.byStage).filter(([, d]) => d.correct).sort((a, b) => (sp[b[0]] || 0) - (sp[a[0]] || 0));
    a.bestStage = cs[0]?.[0];

    const lp = md.predictions[md.predictions.length - 1];
    if (lp?.liveMetrics?.factors) {
        for (const [f, l] of Object.entries(lp.liveMetrics.factors)) {
            if (l !== 'tie') a.byFactor[f] = { leader: l, actual: aw, correct: l === aw };
        }
    }

    const sn = { draft: 'Draft', early: 'Early (5м)', mid: 'Mid (10м)', late: 'Late (15м)', mid_late: 'Mid-Late (20м)', late_game: 'Late-Game (25м)' };
    if (a.bestStage) a.insights.push(`Лучшая стадия: "${sn[a.bestStage]}"`);

    const probs = md.predictions.map(p => parseFloat(p.probabilityRadiant));
    const avg = probs.reduce((a, b) => a + b, 0) / probs.length;
    const v = probs.reduce((s, p) => s + Math.pow(p - avg, 2), 0) / probs.length;
    a.predictionStability = v < 50 ? 'high' : v < 200 ? 'medium' : 'low';

    return a;
}

// ============================================================
// ОБНОВЛЕНИЕ ГЛОБАЛЬНОЙ АНАЛИТИКИ
// ============================================================
function updateGlobalAnalytics(md) {
    const a = loadAnalytics();
    if (!a.total) {
        a.total = 0; a.correct = 0;
        a.byStage = {}; a.byFactor = {};
        a.byTournament = {}; a.byTournamentStage = {}; a.byTier = {};
        a.matches = [];
    }
    if (!md.actualWinner) return;

    a.total++;
    if (md.isCorrect) a.correct++;

    // По стадиям прогноза
    for (const p of md.predictions) {
        if (!a.byStage[p.stage]) a.byStage[p.stage] = { total: 0, correct: 0 };
        a.byStage[p.stage].total++;
        if ((parseFloat(p.probabilityRadiant) > 50 ? 'radiant' : 'dire') === md.actualWinner) a.byStage[p.stage].correct++;
    }

    // По факторам
    const lp = md.predictions[md.predictions.length - 1];
    if (lp?.liveMetrics?.factors) {
        for (const [f, l] of Object.entries(lp.liveMetrics.factors)) {
            if (l === 'tie') continue;
            if (!a.byFactor[f]) a.byFactor[f] = { total: 0, correct: 0 };
            a.byFactor[f].total++;
            if (l === md.actualWinner) a.byFactor[f].correct++;
        }
    }

    // ⭐ ПО ТУРНИРАМ
    const tn = md.tournament || 'Unknown';
    if (!a.byTournament[tn]) a.byTournament[tn] = { total: 0, correct: 0, tier: md.tier || 'D' };
    a.byTournament[tn].total++;
    if (md.isCorrect) a.byTournament[tn].correct++;

    // ⭐ ПО СТАДИЯМ ТУРНИРА (используем tournamentStage!)
    const ts = md.tournamentStage || 'Regular';
    const tk = `${tn} | ${ts}`;
    if (!a.byTournamentStage[tk]) a.byTournamentStage[tk] = { total: 0, correct: 0, tournament: tn, stage: ts };
    a.byTournamentStage[tk].total++;
    if (md.isCorrect) a.byTournamentStage[tk].correct++;

    // ⭐ ПО ТИРУ ТУРНИРА
    const ti = md.tier || 'D';
    if (!a.byTier[ti]) a.byTier[ti] = { total: 0, correct: 0 };
    a.byTier[ti].total++;
    if (md.isCorrect) a.byTier[ti].correct++;

    // Сохраняем данные матча
    a.matches.push({
        matchId: md.matchId,
        radiantTeam: md.radiantTeam,
        direTeam: md.direTeam,
        tournament: md.tournament,
        stage: md.tournamentStage,
        tier: md.tier,
        seriesType: md.seriesType,
        actualWinner: md.actualWinner,
        predictions: md.predictions.map(p => ({ stage: p.stage, prob: p.probabilityRadiant })),
        factors: lp?.liveMetrics?.factors || {},
        isCorrect: md.isCorrect,
        timestamp: new Date().toISOString()
    });

    if (a.matches.length > 1000) a.matches = a.matches.slice(-1000);
    saveAnalytics(a);
}

// ============================================================
// МОНИТОРИНГ
// ============================================================
function startMonitor() {
    if (monitorInterval) return;
    console.log('🔍 Запуск мониторинга про-матчей...');

    monitorInterval = setInterval(async () => {
        if (activeMatches.size === 0) return;

        let proMatches = [];
        try { proMatches = await stratz.getHistoricalProMatches(); } catch (e) { return; }

        let processed = 0;
        for (const matchId of [...activeMatches]) {
            try {
                const match = proMatches.find(m => m.id.toString() === matchId.toString());
                if (!match) {
                    await checkMatchResult(matchId);
                } else if (match.isCompleted) {
                    const preds = loadPredictions();
                    if (preds[matchId]) {
                        preds[matchId].actualWinner = match.didRadiantWin ? 'radiant' : 'dire';
                        preds[matchId].durationSeconds = match.durationSeconds;
                        preds[matchId].endedAt = new Date().toISOString();
                        preds[matchId].monitored = false;

                        const last = preds[matchId].predictions[preds[matchId].predictions.length - 1];
                        if (last) {
                            preds[matchId].isCorrect = (parseFloat(last.probabilityRadiant) > 50 ? 'radiant' : 'dire') === preds[matchId].actualWinner;
                            preds[matchId].accuracyAnalysis = analyzeAccuracy(preds[matchId], preds[matchId].actualWinner);
                        }

                        try { preds[matchId].laneAnalysis = await stratz.analyzeLaneWinners(matchId); } catch (e) {}

                        activeMatches.delete(matchId.toString());
                        updateGlobalAnalytics(preds[matchId]);
                        savePredictions(preds);
                        processed++;
                    }
                } else {
                    if ((match.gameTime || 0) >= 1200) await checkMatchResult(matchId);
                }
                await new Promise(r => setTimeout(r, 500));
            } catch (e) {}
        }
        if (processed > 0) console.log(`✅ Обработано завершённых: ${processed}`);
    }, 60000);
}

function stopMonitor() {
    if (monitorInterval) { clearInterval(monitorInterval); monitorInterval = null; }
}

function getActiveMatches() { return [...activeMatches]; }
function getMatchPredictions(id) { return loadPredictions()[id.toString()] || null; }
function getAllPredictions() { return Object.values(loadPredictions()).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)); }

function updateActualResult(matchId, winner) {
    const p = loadPredictions();
    if (!p[matchId]) return null;
    p[matchId].actualWinner = winner;
    const last = p[matchId].predictions[p[matchId].predictions.length - 1];
    if (last) {
        p[matchId].isCorrect = (parseFloat(last.probabilityRadiant) > 50 ? 'radiant' : 'dire') === winner;
        p[matchId].accuracyAnalysis = analyzeAccuracy(p[matchId], winner);
    }
    updateGlobalAnalytics(p[matchId]);
    savePredictions(p);
    return p[matchId];
}

function deleteMatchPredictions(id) {
    const p = loadPredictions();
    if (!p[id]) return false;
    activeMatches.delete(id.toString());
    delete p[id];
    savePredictions(p);
    return true;
}

function getAnalytics(filters = {}) {
    const a = loadAnalytics();
    const r = {
        totalMatches: a.total || 0,
        overallAccuracy: a.total > 0 ? ((a.correct / a.total) * 100).toFixed(2) : 0,
        byStage: {}, byFactor: {}, byTournament: {}, byTournamentStage: {}, byTier: {},
        topInsights: []
    };

    let fm = a.matches || [];
    if (filters.tournament) fm = fm.filter(m => m.tournament === filters.tournament);
    if (filters.stage) fm = fm.filter(m => m.stage === filters.stage);
    if (filters.tier) fm = fm.filter(m => m.tier === filters.tier);

    if (fm.length !== (a.matches || []).length) {
        r.totalMatches = fm.length;
        const cc = fm.filter(m => m.isCorrect).length;
        r.overallAccuracy = r.totalMatches > 0 ? ((cc / r.totalMatches) * 100).toFixed(2) : 0;
        for (const m of fm) {
            for (const p of (m.predictions || [])) {
                if (!r.byStage[p.stage]) r.byStage[p.stage] = { total: 0, correct: 0 };
                r.byStage[p.stage].total++;
                if ((parseFloat(p.prob) > 50 ? 'radiant' : 'dire') === m.actualWinner) r.byStage[p.stage].correct++;
            }
        }
        for (const [s, d] of Object.entries(r.byStage)) r.byStage[s].accuracy = d.total > 0 ? ((d.correct / d.total) * 100).toFixed(2) : 0;
    } else {
        for (const [s, d] of Object.entries(a.byStage || {})) r.byStage[s] = { total: d.total, correct: d.correct, accuracy: d.total > 0 ? ((d.correct / d.total) * 100).toFixed(2) : 0 };
    }

    const fn = { networthLead: 'Нетворт', killLead: 'Киллы', firstBlood: 'First Blood', keyItemsLead: 'Предметы', levelLead: 'Уровни' };
    for (const [f, d] of Object.entries(a.byFactor || {})) r.byFactor[f] = { name: fn[f] || f, total: d.total, correct: d.correct, accuracy: d.total > 0 ? ((d.correct / d.total) * 100).toFixed(2) : 0 };

    for (const [t, d] of Object.entries(a.byTournament || {})) {
        if (filters.tournament && t !== filters.tournament) continue;
        r.byTournament[t] = { total: d.total, correct: d.correct, accuracy: d.total > 0 ? ((d.correct / d.total) * 100).toFixed(2) : 0, tier: d.tier };
    }

    for (const [k, d] of Object.entries(a.byTournamentStage || {})) {
        if (filters.tournament && d.tournament !== filters.tournament) continue;
        r.byTournamentStage[k] = { tournament: d.tournament, stage: d.stage, total: d.total, correct: d.correct, accuracy: d.total > 0 ? ((d.correct / d.total) * 100).toFixed(2) : 0 };
    }

    const tn = { S: 'S-Tier', A: 'A-Tier', B: 'B-Tier', C: 'Qualifier', D: 'Other' };
    for (const [t, d] of Object.entries(a.byTier || {})) r.byTier[t] = { name: tn[t] || t, total: d.total, correct: d.correct, accuracy: d.total > 0 ? ((d.correct / d.total) * 100).toFixed(2) : 0 };

    if (r.totalMatches >= 5) {
        const bt = Object.entries(r.byTournament).filter(([, d]) => d.total >= 3).sort((a, b) => parseFloat(b[1].accuracy) - parseFloat(a[1].accuracy))[0];
        if (bt) r.topInsights.push(`🏆 Лучший турнир: ${bt[0]} (${bt[1].accuracy}% из ${bt[1].total})`);
        const bs = Object.entries(r.byStage).filter(([, d]) => d.total >= 3).sort((a, b) => parseFloat(b[1].accuracy) - parseFloat(a[1].accuracy))[0];
        if (bs) r.topInsights.push(`📈 Лучшая стадия: ${bs[0]} (${bs[1].accuracy}%)`);
    }

    return r;
}

module.exports = {
    makePrediction, makeLivePrediction,
    getMatchPredictions, getAllPredictions,
    updateActualResult, deleteMatchPredictions,
    checkMatchResult, startMonitor, stopMonitor,
    getActiveMatches, getAnalytics
};