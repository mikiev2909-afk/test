// live_collector.js - Авто-сбор через steam_api
const fs = require('fs');
const path = require('path');
const stratz = require('./steam_api');
const livePredictions = require('./live_predictions');

const CONFIG = { pollInterval: 3 * 60 * 1000, catchUpInterval: 2 * 60 * 60 * 1000, minMatchDuration: 300, stateFile: path.join(__dirname, 'live_collector_state.json'), maxCatchUpMatches: 20 };
let state = { lastSyncTimestamp: Date.now(), activeMatches: new Set(), processedMatches: new Set(), totalProcessed: 0, totalCatchUp: 0, isRunning: false };

function loadState() { if (fs.existsSync(CONFIG.stateFile)) { try { const s = JSON.parse(fs.readFileSync(CONFIG.stateFile, 'utf8')); state.lastSyncTimestamp = s.lastSyncTimestamp || Date.now(); state.activeMatches = new Set(s.activeMatches || []); state.processedMatches = new Set(s.processedMatches || []); state.totalProcessed = s.totalProcessed || 0; state.totalCatchUp = s.totalCatchUp || 0; log(`📂 Состояние: ${state.activeMatches.size} активных, ${state.processedMatches.size} обработанных`); } catch (e) {} } }
function saveState() { try { fs.writeFileSync(CONFIG.stateFile, JSON.stringify({ lastSyncTimestamp: state.lastSyncTimestamp, activeMatches: [...state.activeMatches], processedMatches: [...state.processedMatches], totalProcessed: state.totalProcessed, totalCatchUp: state.totalCatchUp }, null, 2), 'utf8'); } catch (e) {} }
function log(msg) { console.log(`[${new Date().toISOString()}] [LIVE-COLLECTOR] ${msg}`); }

function getAllStagesUpTo(gt) { const s = ['draft']; if (gt >= 300) s.push('early'); if (gt >= 600) s.push('mid'); if (gt >= 900) s.push('late'); if (gt >= 1200) s.push('mid_late'); if (gt >= 1500) s.push('late_game'); return s; }

async function processNewMatch(match) {
    const id = match.id.toString();
    if (state.processedMatches.has(id) || state.activeMatches.has(id)) return;
    if (!match.players || match.players.length !== 10) return;
    const gt = match.gameTime || 0;
    if (gt < CONFIG.minMatchDuration) return;
    log(`🆕 ${id} (${Math.floor(gt/60)} мин) | ${match.radiantTeam?.name} vs ${match.direTeam?.name}`);
    state.activeMatches.add(id); saveState();
    try {
        const stages = getAllStagesUpTo(gt);
        for (const stage of stages) { try { await livePredictions.makeLivePrediction(match, stage); } catch (e) {} await new Promise(r => setTimeout(r, 300)); }
        state.totalProcessed++;
        if (gt >= 1500) { state.activeMatches.delete(id); state.processedMatches.add(id); }
        saveState();
    } catch (e) { state.activeMatches.delete(id); saveState(); }
}

async function evolveActiveMatches(liveMatches) {
    if (state.activeMatches.size === 0) return;
    const map = new Map(liveMatches.map(m => [m.id.toString(), m]));
    for (const id of [...state.activeMatches]) {
        const m = map.get(id);
        if (!m) { try { await livePredictions.checkMatchResult(id); } catch (e) {} state.activeMatches.delete(id); state.processedMatches.add(id); saveState(); continue; }
        const gt = m.gameTime || 0;
        const preds = livePredictions.getMatchPredictions(id);
        if (!preds) continue;
        const existing = new Set(preds.predictions.map(p => p.stage));
        const newStages = getAllStagesUpTo(gt).filter(s => !existing.has(s));
        for (const stage of newStages) { try { await livePredictions.makeLivePrediction(m, stage); } catch (e) {} await new Promise(r => setTimeout(r, 300)); }
        if (gt >= 1500) { state.activeMatches.delete(id); state.processedMatches.add(id); saveState(); }
    }
}

let collectionInterval = null;
async function collectionCycle() {
    if (!state.isRunning) return;
    try {
        const live = await stratz.getLiveMatches();
        if (live.length === 0) { log(`⏸️ Нет live-матчей`); }
        else { log(`📡 Live: ${live.length}, активные: ${state.activeMatches.size}`); for (const m of live) { await processNewMatch(m); await new Promise(r => setTimeout(r, 200)); } await evolveActiveMatches(live); }
        state.lastSyncTimestamp = Date.now(); saveState();
    } catch (e) { log(`❌ Ошибка: ${e.message}`); }
}

async function start() {
    if (state.isRunning) return;
    log('╔═══════════════════════════════════════╗'); log('║   🤖 LIVE COLLECTOR ЗАПУЩЕН           ║'); log('╚═══════════════════════════════════════╝');
    loadState(); state.isRunning = true;
    await collectionCycle();
    collectionInterval = setInterval(collectionCycle, CONFIG.pollInterval);
    log(`✅ Интервал: ${CONFIG.pollInterval / 1000}с | Активных: ${state.activeMatches.size}`);
}
function stop() { if (!state.isRunning) return; state.isRunning = false; if (collectionInterval) clearInterval(collectionInterval); saveState(); log('⏸️ Остановлен'); }
function getStatus() { return { isRunning: state.isRunning, activeMatches: state.activeMatches.size, processedMatches: state.processedMatches.size, totalProcessed: state.totalProcessed, totalCatchUp: state.totalCatchUp, lastSync: new Date(state.lastSyncTimestamp).toISOString(), pollInterval: CONFIG.pollInterval / 1000, nextPollIn: collectionInterval ? Math.max(0, CONFIG.pollInterval - (Date.now() - state.lastSyncTimestamp)) : 0 }; }

module.exports = { start, stop, getStatus, CONFIG };