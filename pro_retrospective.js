// pro_retrospective.js - Ретроспективный анализ через Steam Web API
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const steamApi = require('./steam_api');
const livePredictions = require('./live_predictions');

const CONFIG = { startDate: new Date('2026-06-05T00:00:00Z'), endDate: new Date('2026-06-28T23:59:59Z'), batchSize: 3, delayBetweenBatches: 500, progressFile: path.join(__dirname, 'retro_progress.json'), minMatchDuration: 900 };

function log(msg) { console.log(`[${new Date().toISOString()}] [RETRO] ${msg}`); }
function loadProgress() { if (fs.existsSync(CONFIG.progressFile)) { try { return JSON.parse(fs.readFileSync(CONFIG.progressFile, 'utf8')); } catch (e) {} } return { processedIds: [], totalProcessed: 0 }; }
function saveProgress(p) { fs.writeFileSync(CONFIG.progressFile, JSON.stringify(p, null, 2), 'utf8'); }
async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
    console.log('\n╔══════════════════════════════════════════════════════╗');
    console.log('║  🎯 РЕТРОСПЕКТИВНЫЙ АНАЛИЗ (Steam Web API)           ║');
    console.log('╚══════════════════════════════════════════════════════╝\n');

    const progress = loadProgress();
    log(`📂 Прогресс: ${progress.processedIds.length} матчей обработано`);

    log('📋 Получение списка про-матчей...');
    const allMatches = await steamApi.getHistoricalProMatches(100);
    if (allMatches.length === 0) { log('❌ Нет матчей'); return; }

    const toProcess = allMatches
        .filter(m => m.isCompleted && m.durationSeconds >= CONFIG.minMatchDuration)
        .filter(m => !progress.processedIds.includes(m.id.toString()))
        .sort((a, b) => b.startDateTime - a.startDateTime);

    log(`🎯 К обработке: ${toProcess.length} матчей`);
    if (toProcess.length === 0) { log('✅ Все матчи обработаны!'); return; }

    let processed = 0, failed = 0;
    for (let i = 0; i < toProcess.length; i += CONFIG.batchSize) {
        const batch = toProcess.slice(i, i + CONFIG.batchSize);
        const results = await Promise.all(batch.map(async (m) => {
            try {
                const id = m.id.toString();
                const stages = ['draft', 'early', 'mid', 'late', 'mid_late', 'late_game'];
                for (const stage of stages) { try { await livePredictions.makeLivePrediction(m, stage); } catch (e) {} await sleep(100); }
                livePredictions.updateActualResult(id, m.didRadiantWin ? 'radiant' : 'dire');
                log(`   ✅ ${id}: ${m.radiantTeam?.name} vs ${m.direTeam?.name}`);
                return true;
            } catch (e) { log(`   ❌ ${m.id}: ${e.message}`); return false; }
        }));
        for (let j = 0; j < results.length; j++) { if (results[j]) { progress.processedIds.push(batch[j].id.toString()); progress.totalProcessed++; processed++; } else failed++; }
        saveProgress(progress);
        log(`   📊 Прогресс: ${progress.totalProcessed} (успех: ${processed}, неудач: ${failed})`);
        if (i + CONFIG.batchSize < toProcess.length) await sleep(CONFIG.delayBetweenBatches);
    }

    console.log('\n' + '='.repeat(60));
    log(`📊 ИТОГИ: ✅ ${processed} | ❌ ${failed} | 📈 Всего: ${progress.totalProcessed}`);
    log(`💳 Запросов к Steam API: ${steamApi.getStatus().requestsToday}`);
    console.log('='.repeat(60) + '\n');
}

main().catch(e => { log(`❌ Критическая ошибка: ${e.message}`); console.error(e.stack); });