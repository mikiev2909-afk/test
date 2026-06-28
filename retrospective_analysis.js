// retrospective_analysis.js - Ретроспективный анализ через OpenDota
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const stratz = require('./stratz');
const livePredictions = require('./live_predictions');

const CONFIG = {
    targetMatches: 50,
    matchesPerSession: 10,
    minMatchDuration: 1500,
    dateFrom: new Date('2026-06-05'),
    dateTo: new Date('2026-06-30'),
    progressFile: path.join(__dirname, 'retrospective_progress.json')
};

function log(msg) {
    const ts = new Date().toISOString();
    console.log(`[${ts}] ${msg}`);
}

function loadProgress() {
    if (fs.existsSync(CONFIG.progressFile)) {
        try { return JSON.parse(fs.readFileSync(CONFIG.progressFile, 'utf8')); }
        catch (e) { return { processedIds: [], session: 0 }; }
    }
    return { processedIds: [], session: 0 };
}

function saveProgress(progress) {
    fs.writeFileSync(CONFIG.progressFile, JSON.stringify(progress, null, 2), 'utf8');
}

async function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

async function getMatchList() {
    log('📋 Получение списка про-матчей через OpenDota...');

    let allMatches = [];
    let cursor = null;
    const startTs = Math.floor(CONFIG.dateFrom.getTime() / 1000);
    const endTs = Math.floor(CONFIG.dateTo.getTime() / 1000);

    for (let page = 0; page < 10; page++) {
        try {
            const params = { limit: 100 };
            if (cursor) params.less_than_match_id = cursor;

            const response = await axios.get('https://api.opendota.com/api/proMatches', {
                params, timeout: 30000
            });

            const matches = response.data || [];
            if (matches.length === 0) break;

            for (const m of matches) {
                if (m.start_time >= startTs && m.start_time <= endTs) {
                    allMatches.push(m);
                }
                if (m.start_time < startTs) break;
            }

            if (matches[matches.length - 1].start_time < startTs) break;
            cursor = matches[matches.length - 1].match_id;

            log(`   📄 Страница ${page + 1}: найдено ${allMatches.length} матчей`);
            await sleep(1000);
        } catch (e) {
            log(`   ⚠️ Ошибка: ${e.message}`);
            break;
        }
    }

    const filtered = allMatches.filter(m => m.duration >= CONFIG.minMatchDuration);
    log(`✅ Получено ${allMatches.length} матчей, после фильтрации: ${filtered.length}`);
    return filtered;
}

async function processMatch(match) {
    const matchId = match.match_id.toString();
    log(`\n🎮 Обработка матча ${matchId}`);
    log(`   ${match.radiant_name || match.radiant_team_name || '?'} vs ${match.dire_name || match.dire_team_name || '?'}`);
    log(`   Лига: ${match.league_name || '?'}`);
    log(`   Длительность: ${Math.floor(match.duration / 60)} мин`);

    try {
        const details = await stratz.getMatchDetails(matchId);
        if (!details || !details.players) {
            log(`    ⚠️ Не удалось получить детали`);
            return false;
        }

        const fakeLiveMatch = {
            id: match.match_id,
            gameTime: match.duration,
            radiantTeam: { name: match.radiant_name || match.radiant_team_name || 'Radiant' },
            direTeam: { name: match.dire_name || match.dire_team_name || 'Dire' },
            league: { id: match.leagueid, name: match.league_name },
            players: details.players.map(p => ({
                heroId: p.heroId,
                isRadiant: p.isRadiant,
                position: p.position,
                steamAccount: p.steamAccount,
                liveStats: {
                    networth: p.networth || 0,
                    kills: p.kills || 0,
                    deaths: p.deaths || 0,
                    assists: p.assists || 0,
                    level: 15,
                    lastHits: p.lastHits || 0
                },
                items0Id: null, items1Id: null, items2Id: null,
                items3Id: null, items4Id: null, items5Id: null
            }))
        };

        log(`   🧮 Расчёт прогнозов...`);

        const stages = ['draft', 'early', 'mid', 'late', 'mid_late', 'late_game'];
        for (const stage of stages) {
            try {
                await livePredictions.makeLivePrediction(fakeLiveMatch, stage);
            } catch (e) {
                log(`   ⚠️ Ошибка ${stage}: ${e.message}`);
            }
        }

        const actualWinner = match.radiant_win ? 'radiant' : 'dire';
        livePredictions.updateActualResult(matchId, actualWinner);

        log(`   ✅ Сохранено в историю с результатом: ${actualWinner}`);
        return true;

    } catch (error) {
        log(`   ❌ Ошибка: ${error.message}`);
        return false;
    }
}

async function main() {
    console.log('\n');
    console.log('╔════════════════════════════════════════════════════════════╗');
    console.log('║   🎯 РЕТРОСПЕКТИВНЫЙ АНАЛИЗ (OpenDota)                    ║');
    console.log('╚════════════════════════════════════════════════════════════╝');
    console.log('\n');

    const progress = loadProgress();
    log(`📂 Сессия #${progress.session + 1}, обработано матчей: ${progress.processedIds.length}`);

    if (progress.processedIds.length >= CONFIG.targetMatches) {
        log(`✅ Цель достигнута (${CONFIG.targetMatches} матчей)!`);
        return;
    }

    const matches = await getMatchList();
    if (matches.length === 0) {
        log('❌ Нет матчей для анализа');
        return;
    }

    const toProcess = matches
        .filter(m => !progress.processedIds.includes(m.match_id.toString()))
        .slice(0, CONFIG.matchesPerSession);

    log(`\n🎮 К обработке в этой сессии: ${toProcess.length} матчей`);

    if (toProcess.length === 0) {
        log('ℹ️  Все доступные матчи уже обработаны');
        return;
    }

    let processed = 0;
    let failed = 0;

    for (const match of toProcess) {
        const success = await processMatch(match);

        if (success) {
            progress.processedIds.push(match.match_id.toString());
            processed++;
        } else {
            failed++;
        }

        progress.session++;
        saveProgress(progress);

        log(`   📊 Прогресс: ${progress.processedIds.length}/${CONFIG.targetMatches}`);
        await sleep(2000);
    }

    console.log('\n' + '='.repeat(60));
    log(`📊 ИТОГИ СЕССИИ:`);
    log(`   ✅ Успешно: ${processed}`);
    log(`   ❌ Неудач: ${failed}`);
    log(`   📈 Всего в истории: ${progress.processedIds.length}/${CONFIG.targetMatches}`);

    if (progress.processedIds.length < CONFIG.targetMatches) {
        log(`\n🔄 Запустите скрипт снова для продолжения`);
    } else {
        log(`\n🎉 Цель достигнута! Откройте сайт для просмотра результатов`);
    }

    console.log('='.repeat(60) + '\n');
}

main().catch(error => {
    log(`❌ Критическая ошибка: ${error.message}`);
    console.error(error.stack);
});