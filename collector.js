// collector.js - Сборщик ТОЛЬКО публичных матчей (бесконечно)
const axios = require('axios');
const fs = require('fs');
const path = require('path');

const PUBLIC_DB_FILE = path.join(__dirname, 'dota_matches.json');
const PUBLIC_TEMP_FILE = path.join(__dirname, 'dota_matches.json.tmp');
const STATE_FILE = path.join(__dirname, 'collector_state.json');
const LOG_FILE = path.join(__dirname, 'collector.log');

function log(message) {
    const timestamp = new Date().toISOString();
    const line = `[${timestamp}] ${message}`;
    console.log(line);
    try { fs.appendFileSync(LOG_FILE, line + '\n', 'utf8'); } catch (e) {}
}

function atomicWrite(filePath, tempPath, data) {
    try {
        fs.writeFileSync(tempPath, data, 'utf8');
        const fd = fs.openSync(tempPath, 'r+');
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fs.renameSync(tempPath, filePath);
        return true;
    } catch (e) {
        log(`❌ Ошибка записи: ${e.message}`);
        return false;
    }
}

let state = {
    lastPublicMatchId: null,
    totalRequests: 0,
    startedAt: Date.now(),
    lastStartedAt: Date.now()
};

if (fs.existsSync(STATE_FILE)) {
    try {
        const loaded = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
        state = { ...state, ...loaded };
        log(`📂 Загружено состояние: lastMatchId = ${state.lastPublicMatchId || 'начало'}`);
    } catch (e) { log('⚠️ Файл состояния повреждён'); }
}

let publicMatches = [];
if (fs.existsSync(PUBLIC_DB_FILE)) {
    try {
        publicMatches = JSON.parse(fs.readFileSync(PUBLIC_DB_FILE, 'utf8'));
        log(`📂 Публичных матчей: ${publicMatches.length}`);
    } catch (e) { publicMatches = []; }
}

let publicMatchIds = new Set(publicMatches.map(m => m.match_id));
let totalRequests = state.totalRequests || 0;
let lastPublicMatchId = state.lastPublicMatchId;
const startTime = Date.now();

function savePublicMatches() {
    const data = JSON.stringify(publicMatches);
    if (atomicWrite(PUBLIC_DB_FILE, PUBLIC_TEMP_FILE, data)) {
        log(`💾 Публичные сохранены (${publicMatches.length})`);
    }
}

function saveState() {
    state.lastPublicMatchId = lastPublicMatchId;
    state.totalRequests = totalRequests;
    state.lastStartedAt = Date.now();
    const data = JSON.stringify(state, null, 2);
    atomicWrite(STATE_FILE, `${STATE_FILE}.tmp`, data);
}

function saveAll() {
    savePublicMatches();
    saveState();
}

function handleShutdown(signal) {
    log(`\n=== Сигнал: ${signal} ===`);
    log('Сохраняем данные...');
    saveAll();
    log('✅ Данные сохранены');
    process.exit(0);
}

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));
process.on('uncaughtException', (err) => {
    log(`!!! ОШИБКА: ${err.message}`);
    try { saveAll(); } catch (e) {}
    process.exit(1);
});

async function collectPublicMatches() {
    log('\n========================================');
    log('🌍 Сбор публичных матчей (бесконечно)');
    log('========================================\n');

    while (true) {
        totalRequests++;
        const params = { limit: 100 };
        if (lastPublicMatchId) params.less_than_match_id = lastPublicMatchId;

        try {
            log(`[${totalRequests}] Запрос... (в базе: ${publicMatches.length})`);
            const response = await axios.get('https://api.opendota.com/api/publicMatches', { params, timeout: 30000 });

            if (!response.data || response.data.length === 0) {
                log('⚠️ Пустой ответ. Пауза 10 сек...');
                await new Promise(resolve => setTimeout(resolve, 10000));
                continue;
            }

            let newMatches = 0;
            let duplicates = 0;

            for (const match of response.data) {
                if (publicMatchIds.has(match.match_id)) { duplicates++; continue; }
                if (!match.radiant_team || !match.dire_team || match.radiant_team.length !== 5 || match.dire_team.length !== 5) continue;

                publicMatches.push({
                    match_id: match.match_id,
                    radiant_win: match.radiant_win,
                    start_time: match.start_time,
                    teama: match.radiant_team,
                    teamb: match.dire_team,
                    teamawin: match.radiant_win,
                    avg_rank_tier: match.avg_rank_tier || 0,
                    source: 'public'
                });
                publicMatchIds.add(match.match_id);
                newMatches++;
            }

            lastPublicMatchId = response.data[response.data.length - 1].match_id;
            const elapsedMinutes = (Date.now() - startTime) / 1000 / 60;
            const matchesPerMinute = elapsedMinutes > 0 ? (publicMatches.length / elapsedMinutes).toFixed(0) : 0;
            const oldestMatchTime = response.data[response.data.length - 1].start_time;
            const oldestMatchDate = oldestMatchTime ? new Date(oldestMatchTime * 1000).toLocaleDateString('ru-RU') : '?';

            log(`  ✓ Новых: ${newMatches} | Дубл: ${duplicates}`);
            log(`  📊 Всего: ${publicMatches.length} | ⚡ ${matchesPerMinute}/мин | 📅 До: ${oldestMatchDate}`);
            saveAll();
            await new Promise(resolve => setTimeout(resolve, 1000));

        } catch (error) {
            if (error.response && error.response.status === 429) {
                log('⚠️ Лимит API. Пауза 60 сек...');
                saveAll();
                await new Promise(resolve => setTimeout(resolve, 60000));
                continue;
            } else {
                log(`❌ Ошибка: ${error.message}`);
                saveAll();
                await new Promise(resolve => setTimeout(resolve, 10000));
            }
        }
    }
}

async function main() {
    log('\n========================================');
    log('🚀 СБОРЩИК ПУБЛИЧНЫХ МАТЧЕЙ ЗАПУЩЕН');
    log('========================================');
    log(`📊 Публичных матчей: ${publicMatches.length}`);
    log(`⏰ Режим: бесконечный\n`);
    await collectPublicMatches();
}

main().catch(err => {
    log(`!!! КРИТИЧЕСКАЯ ОШИБКА: ${err.message}`);
    saveAll();
    process.exit(1);
});