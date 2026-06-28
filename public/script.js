document.addEventListener('DOMContentLoaded', function() {
    console.log('✅ DOM загружен, инициализация...');

    const teamAInputsContainer = document.getElementById('teamAInputs');
    const teamBInputsContainer = document.getElementById('teamBInputs');
    const calculateBtn = document.getElementById('calculateBtn');
    const resultsDiv = document.getElementById('results');
    const dateFromInput = document.getElementById('dateFrom');
    const minRankTierSelect = document.getElementById('minRankTier');
    const maxMatchesSelect = document.getElementById('maxMatches');
    const dbStatusDiv = document.getElementById('dbStatus');

    if (!teamAInputsContainer || !teamBInputsContainer) { console.error('❌ Контейнеры не найдены'); return; }

    let heroesList = {};
    let heroRoles = {};
    let currentPredictionData = null;

    const POSITION_PRIORITY = {
        'carry': [1, 2, 3, 4, 5], 'mid-carry': [1, 2, 3, 4, 5],
        'mid': [2, 1, 3, 4, 5], 'offlane': [3, 4, 5, 2, 1],
        'pos4': [4, 5, 2, 3, 1], 'pos5': [5, 4, 2, 3, 1], 'unknown': [3, 4, 5, 2, 1]
    };

    const today = new Date();
    dateFromInput.valueAsDate = new Date(today.setDate(today.getDate() - 30));

    fetch('/api/dbStatus').then(r => r.json()).then(data => {
        dbStatusDiv.innerHTML = `📊 Публичные: <b>${data.public.toLocaleString()}</b> | 🎭 Героев: <b>${data.heroesLoaded}</b>`;
    }).catch(() => {});

    fetch('/api/heroes').then(r => r.json()).then(data => {
        heroesList = data;
        return fetch('/api/heroesWithRoles');
    }).then(r => r.json()).then(rolesData => {
        heroRoles = rolesData;
        console.log(`✅ Загружено ${Object.keys(heroesList).length} героев`);
        initializeInputFields();
        loadHistory();
    }).catch(error => {
        console.error('❌ Ошибка загрузки:', error);
        document.querySelector('.teams-wrapper').innerHTML = `<div style="text-align:center; color:red;">Ошибка загрузки данных. Обновите страницу.</div>`;
    });

    function getPositionPriority(heroId) {
        const role = heroRoles[heroId];
        if (!role) return POSITION_PRIORITY['unknown'];
        return POSITION_PRIORITY[role.role] || POSITION_PRIORITY['unknown'];
    }

    function getAvailablePositions(container) {
        const usedPositions = new Set();
        container.querySelectorAll('.position-select').forEach(select => { if (select.value !== '') usedPositions.add(parseInt(select.value)); });
        const available = [];
        for (let i = 1; i <= 5; i++) { if (!usedPositions.has(i)) available.push(i); }
        return available;
    }

    function getBestAvailablePosition(heroId, container) {
        const priority = getPositionPriority(heroId);
        const available = getAvailablePositions(container);
        for (const pos of priority) { if (available.includes(pos)) return pos; }
        return null;
    }

    function autoFillPositions(container) {
        const rows = container.querySelectorAll('.hero-row');
        const emptyRows = [];
        const usedPositions = new Set();
        rows.forEach(row => {
            const select = row.querySelector('.position-select');
            const input = row.querySelector('.autocomplete');
            if (select.value !== '') usedPositions.add(parseInt(select.value));
            else if (input.value.trim() !== '') emptyRows.push(row);
        });
        for (const row of emptyRows) {
            const select = row.querySelector('.position-select');
            const input = row.querySelector('.autocomplete');
            const hero = Object.values(heroesList).find(h => h.localized_name.toLowerCase() === input.value.trim().toLowerCase());
            if (hero) {
                const bestPos = getBestAvailablePosition(hero.id, container);
                if (bestPos) { select.value = bestPos; select.setAttribute('data-position', bestPos); usedPositions.add(bestPos); }
            }
        }
    }

    function initializeInputFields() {
        for (let i = 0; i < 5; i++) {
            const rowA = createHeroRow(`hero-team-a-${i}`, `pos-team-a-${i}`, `Герой ${i+1}`, teamAInputsContainer);
            const rowB = createHeroRow(`hero-team-b-${i}`, `pos-team-b-${i}`, `Герой ${i+1}`, teamBInputsContainer);
            const heroNames = Object.values(heroesList).map(h => h.localized_name);
            autocomplete(rowA.querySelector('.autocomplete'), heroNames);
            autocomplete(rowB.querySelector('.autocomplete'), heroNames);
            teamAInputsContainer.appendChild(rowA);
            teamBInputsContainer.appendChild(rowB);
        }
    }

    function createHeroRow(heroInputId, positionSelectId, placeholder, container) {
        const row = document.createElement('div'); row.className = 'hero-row';
        const input = document.createElement('input'); input.type = 'text'; input.id = heroInputId; input.placeholder = placeholder; input.className = 'autocomplete';
        const select = document.createElement('select'); select.id = positionSelectId; select.className = 'position-select';
        select.innerHTML = `<option value="" selected>Выберите роль</option><option value="1">Pos 1 (Керри)</option><option value="2">Pos 2 (Мидер)</option><option value="3">Pos 3 (Оффлейн)</option><option value="4">Pos 4 (Саппорт 4)</option><option value="5">Pos 5 (Саппорт 5)</option>`;
        select.setAttribute('data-position', '0');
        select.addEventListener('change', function() { this.setAttribute('data-position', this.value || '0'); });
        input.addEventListener('input', function() {
            setTimeout(() => {
                const hero = Object.values(heroesList).find(h => h.localized_name.toLowerCase() === this.value.trim().toLowerCase());
                if (hero && select.value === '') {
                    const bestPos = getBestAvailablePosition(hero.id, container);
                    if (bestPos) { select.value = bestPos; select.setAttribute('data-position', bestPos); }
                }
            }, 100);
        });
        row.appendChild(input); row.appendChild(select); return row;
    }

    function autocomplete(inp, arr) {
        var currentFocus;
        inp.addEventListener("input", function(e) {
            var a, b, i, val = this.value; closeAllLists(); if (!val) return false; currentFocus = -1;
            a = document.createElement("DIV"); a.setAttribute("id", this.id + "autocomplete-list"); a.setAttribute("class", "autocomplete-items"); this.parentNode.appendChild(a);
            for (i = 0; i < arr.length; i++) {
                if (arr[i].substr(0, val.length).toUpperCase() == val.toUpperCase()) {
                    b = document.createElement("DIV"); b.innerHTML = "<strong>" + arr[i].substr(0, val.length) + "</strong>"; b.innerHTML += arr[i].substr(val.length); b.innerHTML += "<input type='hidden' value='" + arr[i] + "'>";
                    b.addEventListener("click", function(e) { inp.value = this.getElementsByTagName("input")[0].value; closeAllLists(); }); a.appendChild(b);
                }
            }
        });
        inp.addEventListener("keydown", function(e) {
            var x = document.getElementById(this.id + "autocomplete-list"); if (x) x = x.getElementsByTagName("div");
            if (e.keyCode == 40) { currentFocus++; addActive(x); } else if (e.keyCode == 38) { currentFocus--; addActive(x); } else if (e.keyCode == 13) { e.preventDefault(); if (currentFocus > -1 && x) x[currentFocus].click(); }
        });
        function addActive(x) { if (!x) return false; removeActive(x); if (currentFocus >= x.length) currentFocus = 0; if (currentFocus < 0) currentFocus = (x.length - 1); x[currentFocus].classList.add("autocomplete-active"); }
        function removeActive(x) { for (var i = 0; i < x.length; i++) x[i].classList.remove("autocomplete-active"); }
        function closeAllLists(elmnt) { var x = document.getElementsByClassName("autocomplete-items"); for (var i = 0; i < x.length; i++) { if (elmnt != x[i] && elmnt != inp) x[i].parentNode.removeChild(x[i]); } }
        document.addEventListener("click", function (e) { closeAllLists(e.target); });
    }

    function getHeroName(heroId) { const hero = Object.values(heroesList).find(h => h.id === heroId); return hero ? hero.localized_name : `Герой #${heroId}`; }
    function getPositionName(position) { const names = { 1: 'Pos 1 (Керри)', 2: 'Pos 2 (Мидер)', 3: 'Pos 3 (Оффлейн)', 4: 'Pos 4 (Саппорт 4)', 5: 'Pos 5 (Саппорт 5)' }; return names[position] || 'Неизвестно'; }
    function getWinColorClass(winRateA) { const rate = parseFloat(winRateA); if (rate >= 55) return 'win-green'; if (rate <= 45) return 'win-red'; return 'win-neutral'; }

    calculateBtn.addEventListener('click', async function() {
        const teamA = []; const teamB = [];
        autoFillPositions(teamAInputsContainer); autoFillPositions(teamBInputsContainer);

        for (let i = 0; i < 5; i++) {
            const nameA = document.getElementById(`hero-team-a-${i}`).value.trim();
            const nameB = document.getElementById(`hero-team-b-${i}`).value.trim();
            const posA = document.getElementById(`pos-team-a-${i}`).value;
            const posB = document.getElementById(`pos-team-b-${i}`).value;
            if (!nameA || !nameB) { alert(`Выберите всех героев.`); return; }
            if (!posA || !posB) { alert(`Выберите позиции для всех героев.`); return; }
        }

        const positionsA = new Set(); const positionsB = new Set();
        for (let i = 0; i < 5; i++) {
            const posA = parseInt(document.getElementById(`pos-team-a-${i}`).value);
            const posB = parseInt(document.getElementById(`pos-team-b-${i}`).value);
            if (positionsA.has(posA)) { alert(`В Radiant повторяется роль ${getPositionName(posA)}.`); return; }
            if (positionsB.has(posB)) { alert(`В Dire повторяется роль ${getPositionName(posB)}.`); return; }
            positionsA.add(posA); positionsB.add(posB);
        }

        for (let i = 0; i < 5; i++) {
            const nameA = document.getElementById(`hero-team-a-${i}`).value.trim();
            const nameB = document.getElementById(`hero-team-b-${i}`).value.trim();
            const posA = parseInt(document.getElementById(`pos-team-a-${i}`).value);
            const posB = parseInt(document.getElementById(`pos-team-b-${i}`).value);
            const heroA = Object.values(heroesList).find(h => h.localized_name.toLowerCase() === nameA.toLowerCase());
            const heroB = Object.values(heroesList).find(h => h.localized_name.toLowerCase() === nameB.toLowerCase());
            teamA.push({ heroId: heroA.id, position: posA }); teamB.push({ heroId: heroB.id, position: posB });
        }

        const dateFrom = dateFromInput.value || null;
        const minRankTier = parseInt(minRankTierSelect.value) || 0;
        const maxMatches = parseInt(maxMatchesSelect.value);
        const enableCore = document.getElementById('enableCore').value === 'true';

        calculateBtn.disabled = true;
        calculateBtn.textContent = 'Анализируем...';
        resultsDiv.innerHTML = '<div style="text-align:center; padding: 20px;">⏳ Загрузка данных...</div>';

        try {
            const response = await fetch('/api/getStats', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ teamA, teamB, dateFrom, minRankTier, maxMatches, enableCore })
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            renderResults(data, enableCore);
        } catch (error) {
            resultsDiv.innerHTML = `<p style="color: red; text-align: center;">❌ Ошибка: ${error.message}</p>`;
        } finally {
            calculateBtn.disabled = false; calculateBtn.textContent = 'Рассчитать победу';
        }
    });

    function renderResults(data, enableCore) {
        currentPredictionData = data;
        if (data.totalMatches === 0) {
            resultsDiv.innerHTML = `<div class="result-card" style="text-align: center;"><h3>Матчей не найдено</h3></div>`; return;
        }

        let html = `
            <div class="result-card">
                <div class="stat-header">
                    <h2>Прогноз победы</h2>
                    <div style="display: flex; justify-content: center; gap: 40px; margin-top: 20px;">
                        <div><div class="win-rate-big" style="color: var(--green)">${data.teamA.winProbability}%</div><div style="color: #666">Radiant</div></div>
                        <div><div class="win-rate-big" style="color: var(--red)">${data.teamB.winProbability}%</div><div style="color: #666">Dire</div></div>
                    </div>
                    <p style="margin-top: 15px; color: #999; font-size: 0.9em;">На основе ${data.matchesAfterFilter.toLocaleString()} матчей</p>
                </div>
                <h3>📊 Детализация метрик</h3>
                <table>
                    <thead><tr><th>Метрика</th><th>Вес</th><th>Radiant</th><th>Dire</th></tr></thead>
                    <tbody>
                        <tr><td>Базовый winrate</td><td>15%</td><td>${data.teamA.winrate}%</td><td>${data.teamB.winrate}%</td></tr>
                        <tr><td>Синергия команды</td><td>15%</td><td>${data.teamA.synergy}%</td><td>${data.teamB.synergy}%</td></tr>
                        <tr><td>Контрпик-скор</td><td>15%</td><td>${data.teamA.counter}%</td><td>${data.teamB.counter}%</td></tr>
                        <tr><td><strong>Детальный анализ 1v1</strong></td><td>45%</td><td><strong>${data.teamA.detailed}%</strong></td><td><strong>${data.teamB.detailed}%</strong></td></tr>
                        <tr><td>Бонус за связки</td><td>10%</td><td style="color: ${parseFloat(data.teamA.synergyBonus) > 0 ? 'var(--green)' : 'var(--red)'}">${parseFloat(data.teamA.synergyBonus) > 0 ? '+' : ''}${data.teamA.synergyBonus}%</td><td style="color: ${parseFloat(data.teamB.synergyBonus) > 0 ? 'var(--green)' : 'var(--red)'}">${parseFloat(data.teamB.synergyBonus) > 0 ? '+' : ''}${data.teamB.synergyBonus}%</td></tr>
                        <tr style="border-top: 2px solid #333; font-weight: bold;"><td>Итоговый счёт</td><td>100%</td><td>${data.teamA.finalScore}</td><td>${data.teamB.finalScore}</td></tr>
                    </tbody>
                </table>
        `;

        if (enableCore && data.coreAnalysis && data.coreAnalysis.combinations && data.coreAnalysis.combinations.length > 0) {
            const corePred = calculateCorePrediction(data.coreAnalysis.combinations);
            html += `
                <h3 style="margin-top: 30px;">🎯 Анализ керна команды (Pos 1-2-3)</h3>
                <p style="color: #666; font-size: 0.9em; margin-bottom: 15px;">
                    Дополнительная информация. <em style="color: #e74c3c;">⚠️ Не влияет на основной прогноз.</em>
                </p>
                <div style="background: #f9f9f9; padding: 20px; border-radius: 8px; margin-bottom: 20px; border-left: 4px solid var(--primary-color);">
                    <h4 style="margin: 0 0 10px 0;">🎯 Керн-прогноз</h4>
                    <div style="display: flex; justify-content: space-around; margin-top: 15px;">
                        <div style="text-align: center;"><div style="font-size: 2rem; font-weight: 700; color: ${corePred.winRateA >= 55 ? 'var(--green)' : corePred.winRateA <= 45 ? 'var(--red)' : 'var(--neutral)'}">${corePred.winRateA}%</div><div style="color: #666; font-size: 0.9em;">Radiant Core</div></div>
                        <div style="text-align: center; color: #999; font-size: 1.5rem; align-self: center;">vs</div>
                        <div style="text-align: center;"><div style="font-size: 2rem; font-weight: 700; color: ${corePred.winRateB >= 55 ? 'var(--green)' : corePred.winRateB <= 45 ? 'var(--red)' : 'var(--neutral)'}">${corePred.winRateB}%</div><div style="color: #666; font-size: 0.9em;">Dire Core</div></div>
                    </div>
                    <p style="margin: 15px 0 0 0; font-size: 0.85em; color: #999; text-align: center;">На основе ${corePred.totalMatches} комбинаций (3v3: ${corePred.count3v3}, 2v2: ${corePred.count2v2})</p>
                </div>
                <p style="color: #666; font-size: 0.9em; margin-bottom: 10px;">🟢 ≥55% = доминирование Radiant | ⚪ 45-55% = равный матч | 🔴 ≤45% = доминирование Dire</p>
            `;
            const grouped = { '3v3': [], '2v3': [], '3v2': [], '2v2': [] };
            for (const combo of data.coreAnalysis.combinations) {
                const key = `${combo.teamA.length}v${combo.teamB.length}`;
                if (grouped[key]) grouped[key].push(combo);
            }
            for (const [type, combos] of Object.entries(grouped)) {
                if (combos.length === 0) continue;
                html += `<h4 style="margin-top: 20px; color: var(--primary-color);">${type} комбинации (${combos.length})</h4><table><thead><tr><th>Radiant Core</th><th>Dire Core</th><th>Матчей</th><th>Win Rate</th></tr></thead><tbody>`;
                combos.sort((a, b) => b.matches - a.matches);
                for (const combo of combos) {
                    const colorClass = getWinColorClass(combo.winRateA);
                    html += `<tr><td><strong>${combo.teamA.map(h => getHeroName(h)).join(', ')}</strong></td><td><strong>${combo.teamB.map(h => getHeroName(h)).join(', ')}</strong></td><td>${combo.matches}</td><td class="${colorClass}">${combo.winRateA}% vs ${combo.winRateB}%</td></tr>`;
                }
                html += `</tbody></table>`;
            }
        } else if (enableCore) {
            html += `<h3 style="margin-top: 30px;">🎯 Анализ керна команды</h3><div style="background: #fff3cd; padding: 20px; border-radius: 8px;"><p style="margin: 0; color: #856404;">⚠️ Недостаточно данных для анализа керна.</p></div>`;
        }

        if ((data.teamA.foundSynergies && data.teamA.foundSynergies.length > 0) || (data.teamB.foundSynergies && data.teamB.foundSynergies.length > 0)) {
            html += `<h3 style="margin-top: 30px;">🔗 Найденные связки героев</h3>`;
            if (data.teamA.foundSynergies.length > 0) {
                html += `<h4 style="color: var(--green);">Radiant:</h4><ul class="synergy-list">`;
                for (const s of data.teamA.foundSynergies) {
                    const lift = parseFloat(s.lift); const cls = lift > 0 ? 'positive' : 'negative';
                    html += `<li class="${cls}">${lift > 0 ? '✅' : '⚠️'} <strong>${getHeroName(s.heroes[0])} + ${getHeroName(s.heroes[1])}</strong>: ${lift > 0 ? '+' : ''}${s.lift}% lift (${s.matches} матчей)</li>`;
                }
                html += `</ul>`;
            }
            if (data.teamB.foundSynergies.length > 0) {
                html += `<h4 style="color: var(--red);">Dire:</h4><ul class="synergy-list">`;
                for (const s of data.teamB.foundSynergies) {
                    const lift = parseFloat(s.lift); const cls = lift > 0 ? 'positive' : 'negative';
                    html += `<li class="${cls}">${lift > 0 ? '✅' : '⚠️'} <strong>${getHeroName(s.heroes[0])} + ${getHeroName(s.heroes[1])}</strong>: ${lift > 0 ? '+' : ''}${s.lift}% lift (${s.matches} матчей)</li>`;
                }
                html += `</ul>`;
            }
        }

        if (data.matchups && data.matchups.length > 0) {
            html += `<h3 style="margin-top: 30px;">⚔️ Детальный анализ матч-апов</h3><p style="color: #999; font-size: 0.85em; margin-bottom: 10px;">🟢 ≥55% = доминирование Radiant | ⚪ 45-55% = равный матч | 🔴 ≤45% = доминирование Dire</p><table><thead><tr><th>Radiant Hero</th><th>Dire Hero</th><th>Позиции</th><th>Вес</th><th>Матчей</th><th>Win Rate</th></tr></thead><tbody>`;
            const sortedMatchups = data.matchups.sort((a, b) => parseFloat(b.weight) - parseFloat(a.weight));
            for (const m of sortedMatchups) {
                const colorClass = getWinColorClass(m.winRateA);
                html += `<tr><td><strong>${getHeroName(m.heroA)}</strong></td><td><strong>${getHeroName(m.heroB)}</strong></td><td style="font-size: 0.85em; color: #666;">${getPositionName(m.posA)} vs ${getPositionName(m.posB)}</td><td>×${m.weight}</td><td>${m.matches}</td><td class="${colorClass}">${m.winRateA}% vs ${m.winRateB}%</td></tr>`;
            }
            html += `</tbody></table>`;
        }

        html += `
            <div style="margin-top: 30px; text-align: center;">
                <button id="saveToHistoryBtn" class="cta-button" style="background-color: #3498db; max-width: 250px;">💾 Сохранить в историю</button>
            </div>
        </div>`;
        resultsDiv.innerHTML = html;
        document.getElementById('saveToHistoryBtn').addEventListener('click', saveCurrentPrediction);
    }

    function calculateCorePrediction(combinations) {
        let totalWeightedA = 0; let totalWeight = 0; let totalMatches = 0; let count3v3 = 0, count2v2 = 0;
        for (const combo of combinations) {
            const sizeA = combo.teamA.length; const sizeB = combo.teamB.length;
            let weight = 0;
            if (sizeA === 3 && sizeB === 3) { weight = 3.0; count3v3++; }
            else if (sizeA === 2 && sizeB === 2) { weight = 2.0; count2v2++; }
            else { weight = 1.0; }
            const reliabilityWeight = Math.min(combo.matches / 20, 2.0);
            const finalWeight = weight * reliabilityWeight;
            totalWeightedA += parseFloat(combo.winRateA) * finalWeight;
            totalWeight += finalWeight; totalMatches += combo.matches;
        }
        const winRateA = totalWeight > 0 ? (totalWeightedA / totalWeight).toFixed(2) : '50.00';
        const winRateB = (100 - parseFloat(winRateA)).toFixed(2);
        return { winRateA, winRateB, totalMatches, count3v3, count2v2 };
    }

    async function saveCurrentPrediction() {
        const teamAName = document.getElementById('teamAName').value || 'Team A';
        const teamBName = document.getElementById('teamBName').value || 'Team B';
        const tournament = document.getElementById('tournamentName').value || 'Unknown Tournament';
        const stage = document.getElementById('tournamentStage').value;
        if (!currentPredictionData) return;
        try {
            const response = await fetch('/api/history/save', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ teamAName, teamBName, tournament, stage, predictionData: currentPredictionData })
            });
            if (response.ok) { alert('✅ Прогноз сохранен!'); loadHistory(); }
        } catch (e) { console.error(e); alert('❌ Ошибка сохранения'); }
    }

    async function loadHistory() {
        try {
            const response = await fetch('/api/history');
            const history = await response.json();
            const tbody = document.getElementById('historyBody');
            tbody.innerHTML = '';
            history.forEach(entry => {
                const tr = document.createElement('tr'); tr.style.borderBottom = '1px solid #eee';
                const date = new Date(entry.timestamp).toLocaleDateString('ru-RU');
                const matchName = `${entry.teamAName} vs ${entry.teamBName}`;
                const prob = entry.prediction.teamA.winProbability;
                const predictedWinner = parseFloat(prob) > 50 ? entry.teamAName : entry.teamBName;
                let resultCell = '';
                if (entry.actualResult) {
                    const winnerName = entry.actualResult === 'A' ? entry.teamAName : entry.teamBName;
                    const isCorrect = entry.isCorrect ? '✅' : '❌';
                    resultCell = `<span style="font-weight:bold;">${winnerName} won ${isCorrect}</span>`;
                } else {
                    resultCell = `<button onclick="window.updateResult(${entry.id}, 'A')" style="font-size:0.8em; padding:2px 5px; cursor:pointer;">A Won</button>  <button onclick="window.updateResult(${entry.id}, 'B')" style="font-size:0.8em; padding:2px 5px; cursor:pointer;">B Won</button>`;
                }
                tr.innerHTML = `<td style="padding: 10px;">${date}<br><small>${entry.tournament} (${entry.stage})</small></td><td style="padding: 10px;">${matchName}</td><td style="padding: 10px;">${predictedWinner} (${prob}%)</td><td style="padding: 10px;">${resultCell}</td><td style="padding: 10px;"><button onclick="window.deleteEntry(${entry.id})" style="color:red; border:none; background:none; cursor:pointer;">🗑️</button></td>`;
                tbody.appendChild(tr);
            });
        } catch (e) { console.error(e); }
    }

    window.updateResult = async function(id, winner) {
        try {
            const response = await fetch('/api/history/update', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id, actualWinner: winner })
            });
            if (response.ok) { loadHistory(); }
            else { alert('❌ Ошибка обновления результата'); }
        } catch (e) { console.error(e); alert('❌ Ошибка сети'); }
    };

    window.deleteEntry = async function(id) {
        if (!confirm('Удалить эту запись?')) return;
        try {
            const response = await fetch('/api/history/delete', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id })
            });
            if (response.ok) { loadHistory(); }
            else { alert('❌ Ошибка удаления'); }
        } catch (e) { console.error(e); alert('❌ Ошибка сети'); }
    };

    window.loadOldAnalytics = async function() {
        const block = document.getElementById('analyticsBlock');
        block.style.display = 'block'; block.innerHTML = 'Загрузка аналитики...';
        try {
            const response = await fetch('/api/analytics');
            const data = await response.json();
            if (data.totalMatches === 0) { block.innerHTML = '<p>Нет данных с результатами.</p>'; return; }
            let html = `<h3>📊 Точность прогнозов (обычная история)</h3><p><b>Общая точность:</b> ${data.overallAccuracy}% (${data.totalMatches} матчей)</p><h4>Точность по метрикам:</h4><ul>`;
            const names = { winrate: 'Базовый Winrate', synergy: 'Синергия', counter: 'Контрпик', detailed: 'Детальный 1v1', synergiesBonus: 'Бонус связок' };
            for (const [metric, acc] of Object.entries(data.metricAccuracy)) {
                html += `<li><b>${names[metric] || metric}:</b> ${acc}%</li>`;
            }
            html += '</ul>'; block.innerHTML = html;
        } catch (e) { block.innerHTML = 'Ошибка загрузки аналитики'; }
    };

    loadHistory();

    // ============================================================
    // 🎯 4-STAGE PREDICTIONS + DEEP ANALYSIS
    // ============================================================

    async function loadLiveMatchesForPrediction() {
        const container = document.getElementById('liveMatchesForPrediction');
        container.innerHTML = '<p style="color: #999;">⏳ Загрузка live-матчей...</p>';

        try {
            const response = await fetch('/api/live');
            const data = await response.json();

            if (data.count === 0) {
                container.innerHTML = '<p style="color: #999;">Нет живых матчей</p>';
                return;
            }

            let html = '<div style="display: grid; gap: 10px;">';
            data.matches.slice(0, 10).forEach(match => {
                const gameTime = Math.floor(match.gameTime / 60);
                const badge = match.isPro ? '🏆 PRO' : '⭐ HIGH';
                html += `
                    <div style="background: rgba(255,255,255,0.05); padding: 12px; border-radius: 8px; display: flex; justify-content: space-between; align-items: center;">
                        <div>
                            <strong>${badge} ${match.radiantTeam} vs ${match.direTeam}</strong>
                            <div style="color: #999; font-size: 0.85em;">🕐 ${gameTime} мин | Score: ${match.radiantScore} - ${match.direScore} | ${match.league}</div>
                        </div>
                        <button onclick="autoPredictMatch('${match.id}')" style="padding: 6px 12px; background: #00d9ff; color: #1a1a2e; border: none; border-radius: 4px; cursor: pointer; font-size: 0.85em;">🎯 Сделать прогноз</button>
                    </div>
                `;
            });
            html += '</div>';
            container.innerHTML = html;
        } catch (error) {
            container.innerHTML = `<p style="color: #ff4757;">❌ Ошибка: ${error.message}</p>`;
        }
    }

    async function autoPredictMatch(matchId) {
        if (!confirm('Сделать 6 прогнозов для этого матча?\n\nБудет использовано до 100 кредитов Stratz.')) return;

        const container = document.getElementById('liveMatchesForPrediction');
        const btn = event.target;
        btn.disabled = true;
        btn.textContent = '⏳ Анализ...';

        try {
            const response = await fetch(`/api/live/auto-predict/${matchId}`, { method: 'POST' });
            const data = await response.json();

            alert(`✅ Готово!\nСделано прогнозов: ${data.predictionsCount}\nВремя матча: ${Math.floor(data.gameTime / 60)} мин`);

            loadPredictionsHistory();
            btn.disabled = false;
            btn.textContent = '🎯 Сделать прогноз';
        } catch (error) {
            alert('❌ Ошибка: ' + error.message);
            btn.disabled = false;
            btn.textContent = '🎯 Сделать прогноз';
        }
    }

    async function loadPredictionsHistory() {
        const container = document.getElementById('predictionsHistoryContainer');
        container.innerHTML = '<p style="color: #999;">⏳ Загрузка истории прогнозов...</p>';

        try {
            const response = await fetch('/api/predictions/history');
            const allMatches = await response.json();

            if (allMatches.length === 0) {
                container.innerHTML = '<p style="color: #999;">Нет сохраненных прогнозов. Сделайте прогноз для live-матча!</p>';
                return;
            }

            let html = '';
            allMatches.forEach(match => {
                html += renderMatchCard(match);
            });
            container.innerHTML = html;

            allMatches.forEach(match => {
                if (match.predictions && match.predictions.length > 0) {
                    setTimeout(() => {
                        renderPredictionChart(match.matchId, match.predictions);
                    }, 100);
                }
            });

            await loadAccuracyDashboard();

        } catch (error) {
            console.error('Ошибка загрузки истории:', error);
            container.innerHTML = `<p style="color: #ff4757;">❌ Ошибка: ${error.message}</p>`;
        }
    }

    function renderMatchCard(match) {
        const lastPred = match.predictions[match.predictions.length - 1];
        const lastProb = lastPred ? parseFloat(lastPred.probabilityRadiant) : 50;
        const lastColor = lastProb > 55 ? '#2ed573' : (lastProb < 45 ? '#ff4757' : '#ffa502');

        let resultBadge = '';
        if (match.actualWinner) {
            const isCorrect = match.isCorrect ? '✅' : '❌';
            resultBadge = `<span style="background: ${match.isCorrect ? '#2ed573' : '#ff4757'}; color: black; padding: 4px 8px; border-radius: 4px; margin-left: 10px;">${isCorrect} Winner: ${match.actualWinner}</span>`;
        }

        const predWithLanes = match.predictions.find(p => p.laneAnalysis);
        const lastWithMetrics = [...match.predictions].reverse().find(p => p.liveMetrics);

        return `
            <div style="background: rgba(255,255,255,0.05); padding: 20px; border-radius: 10px; margin-bottom: 20px; border-left: 4px solid ${lastColor};">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px;">
                    <div>
                        <h4 style="margin: 0;">${match.radiantTeam} vs ${match.direTeam}</h4>
                        <div style="color: #999; font-size: 0.85em;">
                            🆔 ${match.matchId} | 📅 ${new Date(match.createdAt).toLocaleString('ru-RU')}
                            ${match.tournament && match.tournament !== 'Unknown Tournament' ? `<br>🏆 ${match.tournament} (${match.stage || 'Regular'})` : ''}
                            ${resultBadge}
                        </div>
                    </div>
                    <div style="text-align: right;">
                        <div style="font-size: 2em; font-weight: bold; color: ${lastColor};">${lastProb.toFixed(1)}%</div>
                        <div style="color: #999; font-size: 0.85em;">Radiant win</div>
                    </div>
                </div>

                <div style="display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; margin-bottom: 15px;">
                    ${renderStageBadges(match.predictions)}
                </div>

                <div style="background: rgba(0,0,0,0.3); padding: 15px; border-radius: 8px; margin-bottom: 15px; height: 250px; position: relative;">
                    <canvas id="chart-${match.matchId}"></canvas>
                </div>

                ${lastPred ? renderPredictionDetails(lastPred) : ''}
                ${predWithLanes ? renderLaneAnalysis(predWithLanes.laneAnalysis) : ''}
                ${lastWithMetrics ? renderPlayersAnalysis(lastWithMetrics.liveMetrics) : ''}
                ${match.accuracyAnalysis ? renderAccuracyAnalysis(match.accuracyAnalysis) : ''}

                <div style="display: flex; gap: 10px; margin-top: 15px; flex-wrap: wrap;">
                    ${!match.actualWinner ? `
                        <button onclick="manualMarkWinner('${match.matchId}', 'radiant')" style="padding: 6px 12px; background: #2ed573; color: black; border: none; border-radius: 4px; cursor: pointer; font-size: 0.85em;">✅ Radiant Won</button>
                        <button onclick="manualMarkWinner('${match.matchId}', 'dire')" style="padding: 6px 12px; background: #ff4757; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 0.85em;">✅ Dire Won</button>
                    ` : ''}
                    <button onclick="forceCheckMatch('${match.matchId}')" style="padding: 6px 12px; background: transparent; color: #00d9ff; border: 1px solid #00d9ff; border-radius: 4px; cursor: pointer; font-size: 0.85em;">🔄 Проверить результат</button>
                    <button onclick="deleteMatchPrediction('${match.matchId}')" style="padding: 6px 12px; background: transparent; color: #ff4757; border: 1px solid #ff4757; border-radius: 4px; cursor: pointer; font-size: 0.85em; margin-left: auto;">🗑️ Удалить</button>
                </div>
            </div>
        `;
    }

    function renderStageBadges(predictions) {
        const stages = ['draft', 'early', 'mid', 'late', 'mid_late', 'late_game'];
        const stageEmojis = { draft: '🎭', early: '⚡', mid: '⚔️', late: '🔥', mid_late: '🏆', late_game: '👑' };
        const stageNames = { draft: 'Draft', early: '5 мин', mid: '10 мин', late: '15 мин', mid_late: '20 мин', late_game: '25 мин' };

        return stages.map(stage => {
            const pred = predictions.find(p => p.stage === stage);
            if (!pred) {
                return `
                    <div style="background: rgba(255,255,255,0.05); padding: 8px; border-radius: 6px; text-align: center; opacity: 0.4;">
                        <div style="font-size: 1.3em;">${stageEmojis[stage]}</div>
                        <div style="font-size: 0.75em; color: #999;">${stageNames[stage]}</div>
                        <div style="font-size: 0.65em; color: #666;">—</div>
                    </div>
                `;
            }
            const prob = parseFloat(pred.probabilityRadiant);
            const color = prob > 55 ? '#2ed573' : (prob < 45 ? '#ff4757' : '#ffa502');
            return `
                <div style="background: rgba(255,255,255,0.1); padding: 8px; border-radius: 6px; text-align: center; border: 1px solid ${color};">
                    <div style="font-size: 1.3em;">${stageEmojis[stage]}</div>
                    <div style="font-size: 0.75em; color: #999;">${stageNames[stage]}</div>
                    <div style="font-size: 1.1em; font-weight: bold; color: ${color};">${prob.toFixed(1)}%</div>
                </div>
            `;
        }).join('');
    }

    function renderPredictionDetails(pred) {
        return `
            <div style="background: rgba(0,0,0,0.2); padding: 12px; border-radius: 6px; font-size: 0.85em;">
                <strong>📊 Детали (${pred.stage.toUpperCase()}):</strong>
                <div style="margin-top: 8px; display: grid; grid-template-columns: repeat(2, 1fr); gap: 5px; color: #ccc;">
                    ${pred.liveMetrics && pred.liveMetrics.networthRadiant !== undefined ? `
                        <div>💰 Networth R: <b style="color: #00d9ff;">${(pred.liveMetrics.networthRadiant/1000).toFixed(1)}k</b></div>
                        <div>💰 Networth D: <b style="color: #ff4757;">${(pred.liveMetrics.networthDire/1000).toFixed(1)}k</b></div>
                    ` : ''}
                    ${pred.liveMetrics && pred.liveMetrics.killDiff !== undefined ? `<div>⚔️ Kill diff: <b>${pred.liveMetrics.killDiff > 0 ? '+' : ''}${pred.liveMetrics.killDiff}</b></div>` : ''}
                    ${pred.liveMetrics && pred.liveMetrics.firstBlood ? `<div>🩸 First Blood: <b>${pred.liveMetrics.firstBlood}</b></div>` : ''}
                    ${pred.liveMetrics && pred.liveMetrics.keyItemsAdvantage !== undefined ? `<div>🎒 Key items diff: <b>${pred.liveMetrics.keyItemsAdvantage > 0 ? '+' : ''}${pred.liveMetrics.keyItemsAdvantage}</b></div>` : ''}
                </div>
                <div style="margin-top: 8px; color: #999;">Confidence: <b>${pred.confidence}</b></div>
            </div>
        `;
    }

    function renderPredictionChart(matchId, predictions) {
        const canvas = document.getElementById(`chart-${matchId}`);
        if (!canvas || typeof Chart === 'undefined') return;

        const existingChart = Chart.getChart(canvas);
        if (existingChart) existingChart.destroy();

        const stages = ['draft', 'early', 'mid', 'late', 'mid_late', 'late_game'];
        const data = stages.map(stage => {
            const pred = predictions.find(p => p.stage === stage);
            return pred ? parseFloat(pred.probabilityRadiant) : null;
        });

        new Chart(canvas, {
            type: 'line',
            data: {
                labels: ['🎭 Draft', '⚡ 5 мин', '⚔️ 10 мин', '🔥 15 мин', '🏆 20 мин', '👑 25 мин'],
                datasets: [{
                    label: 'Radiant Win %',
                    data: data,
                    borderColor: '#00d9ff',
                    backgroundColor: 'rgba(0, 217, 255, 0.1)',
                    tension: 0.3,
                    fill: true,
                    pointRadius: 6,
                    pointBackgroundColor: '#00d9ff'
                }, {
                    label: 'Dire Win %',
                    data: data.map(v => v !== null ? 100 - v : null),
                    borderColor: '#ff4757',
                    backgroundColor: 'rgba(255, 71, 87, 0.1)',
                    tension: 0.3,
                    fill: true,
                    pointRadius: 6,
                    pointBackgroundColor: '#ff4757'
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { labels: { color: 'white' } },
                    tooltip: { mode: 'index', intersect: false }
                },
                scales: {
                    y: {
                        min: 0, max: 100,
                        grid: { color: 'rgba(255,255,255,0.1)' },
                        ticks: { color: 'white', callback: v => v + '%' }
                    },
                    x: {
                        grid: { color: 'rgba(255,255,255,0.1)' },
                        ticks: { color: 'white', font: { size: 10 } }
                    }
                }
            }
        });
    }

    function renderLaneAnalysis(laneAnalysis) {
        if (!laneAnalysis) return '';

        const lanes = laneAnalysis;
        const summary = { radiantWon: 0, direWon: 0, ties: 0 };
        Object.values(lanes).forEach(l => {
            if (l.winner === 'radiant') summary.radiantWon++;
            else if (l.winner === 'dire') summary.direWon++;
            else if (l.winner === 'tie') summary.ties++;
        });

        let html = `
            <div style="background: rgba(0,0,0,0.3); padding: 15px; border-radius: 8px; margin-top: 15px;">
                <h4 style="margin: 0 0 12px 0; color: #00d9ff;">🗺️ Победители линий</h4>
                <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 10px;">
        `;

        for (const [key, lane] of Object.entries(lanes)) {
            if (lane.winner === 'unknown') continue;

            const winnerColor = lane.winner === 'radiant' ? '#2ed573' : lane.winner === 'dire' ? '#ff4757' : '#ffa502';
            const winnerText = lane.winner === 'radiant' ? '🟢 Radiant' : lane.winner === 'dire' ? '🔴 Dire' : '⚖️ Ничья';

            html += `
                <div style="background: rgba(255,255,255,0.05); padding: 10px; border-radius: 6px; border-left: 3px solid ${winnerColor};">
                    <div style="font-weight: bold; margin-bottom: 8px;">${lane.laneName}</div>
                    <div style="font-size: 0.85em; color: ${winnerColor}; font-weight: bold;">${winnerText}</div>
                </div>
            `;
        }

        html += `
                </div>
                <div style="text-align: center; padding: 8px; background: rgba(255,255,255,0.05); border-radius: 6px;">
                    <strong>Итог:</strong>
                    <span style="color: #2ed573;">Radiant ${summary.radiantWon}</span> :
                    <span style="color: #ff4757;">${summary.direWon} Dire</span>
                    ${summary.ties > 0 ? ` | Ничьих: ${summary.ties}` : ''}
                </div>
            </div>
        `;

        return html;
    }

    function renderPlayersAnalysis(liveMetrics) {
        if (!liveMetrics) return '';

        return `
            <div style="background: rgba(0,0,0,0.3); padding: 15px; border-radius: 8px; margin-top: 15px;">
                <h4 style="margin: 0 0 12px 0; color: #00d9ff;">🎖️ MVP и слабые звенья</h4>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 15px;">
                    ${liveMetrics.radiantMVP ? `
                        <div style="background: rgba(46,213,115,0.1); padding: 10px; border-radius: 6px;">
                            <div style="font-size: 0.85em; color: #2ed573; margin-bottom: 5px;">🏆 Radiant MVP</div>
                            <div style="font-weight: bold;">${liveMetrics.radiantMVP.playerName}</div>
                            <div style="font-size: 0.85em; color: #999;">
                                💰 ${(liveMetrics.radiantMVP.networth/1000).toFixed(1)}k |
                                ⚔️ ${liveMetrics.radiantMVP.kills}/${liveMetrics.radiantMVP.deaths}/${liveMetrics.radiantMVP.assists}
                            </div>
                        </div>
                    ` : ''}
                    ${liveMetrics.direMVP ? `
                        <div style="background: rgba(255,71,87,0.1); padding: 10px; border-radius: 6px;">
                            <div style="font-size: 0.85em; color: #ff4757; margin-bottom: 5px;">🏆 Dire MVP</div>
                            <div style="font-weight: bold;">${liveMetrics.direMVP.playerName}</div>
                            <div style="font-size: 0.85em; color: #999;">
                                💰 ${(liveMetrics.direMVP.networth/1000).toFixed(1)}k |
                                ⚔️ ${liveMetrics.direMVP.kills}/${liveMetrics.direMVP.deaths}/${liveMetrics.direMVP.assists}
                            </div>
                        </div>
                    ` : ''}
                </div>
            </div>
        `;
    }

    function renderAccuracyAnalysis(analysis) {
        if (!analysis || !analysis.byStage) return '';

        const stageNames = {
            draft: 'Draft', early: 'Early (5м)', mid: 'Mid (10м)',
            late: 'Late (15м)', mid_late: 'Mid-Late (20м)', late_game: 'Late-Game (25м)'
        };

        const factorNames = {
            networthLead: 'Нетворт', killLead: 'Киллы', firstBlood: 'First Blood',
            keyItemsLead: 'Предметы', levelLead: 'Уровни'
        };

        return `<div style="background: rgba(255,215,0,0.1); padding: 15px; border-radius: 8px; margin-top: 15px; border-left: 3px solid #ffd700;">
                <h4 style="margin: 0 0 12px 0; color: #ffd700;">📊 Анализ точности этого матча</h4>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 15px; margin-bottom: 10px;">
                    <div>
                        <strong style="color: #00d9ff;">По стадиям:</strong>
                        <div style="margin-top: 5px; font-size: 0.85em;">
                            ${Object.entries(analysis.byStage).map(([stage, data]) => `
                                <div style="display: flex; justify-content: space-between; padding: 2px 0;">
                                    <span>${stageNames[stage] || stage}:</span>
                                    <span>${data.correct ? '✅' : '❌'} ${data.probability}%</span>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                    <div>
                        <strong style="color: #00d9ff;">По факторам:</strong>
                        <div style="margin-top: 5px; font-size: 0.85em;">
                            ${Object.entries(analysis.byFactor || {}).map(([factor, data]) => `
                                <div style="display: flex; justify-content: space-between; padding: 2px 0;">
                                    <span>${factorNames[factor] || factor}:</span>
                                    <span>${data.correct ? '✅' : '❌'}</span>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                </div>
                ${analysis.insights && analysis.insights.length > 0 ? `
                    <div style="padding: 10px; background: rgba(0,0,0,0.2); border-radius: 6px; font-size: 0.85em;">
                        <strong>💡 Инсайты:</strong>
                        ${analysis.insights.map(i => `<div style="margin-top: 4px;">• ${i}</div>`).join('')}
                    </div>
                ` : ''}
                ${analysis.predictionStability ? `
                    <div style="margin-top: 8px; font-size: 0.8em; color: #999;">
                        Стабильность прогноза: <b>${analysis.predictionStability}</b>
                    </div>
                ` : ''}
            </div>
        `;
    }

    async function forceCheckMatch(matchId) {
        try {
            const response = await fetch(`/api/predict/${matchId}/check`, { method: 'POST' });
            const result = await response.json();
            if (result.error) {
                alert('ℹ️ ' + result.error);
            } else {
                alert(`✅ Результат: ${result.actualWinner}`);
                loadPredictionsHistory();
                loadAccuracyDashboard();
            }
        } catch (error) {
            alert('❌ Ошибка: ' + error.message);
        }
    }

    async function manualMarkWinner(matchId, winner) {
        try {
            const response = await fetch(`/api/predict/${matchId}/result`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ winner })
            });
            if (response.ok) {
                loadPredictionsHistory();
                loadAccuracyDashboard();
            }
        } catch (error) {
            alert('❌ Ошибка: ' + error.message);
        }
    }

    async function deleteMatchPrediction(matchId) {
        if (!confirm('Удалить все прогнозы этого матча?')) return;
        try {
            await fetch(`/api/predict/${matchId}`, { method: 'DELETE' });
            loadPredictionsHistory();
        } catch (error) {
            alert('❌ Ошибка: ' + error.message);
        }
    }

    // ============================================================
    // 📊 ACCURACY DASHBOARD + VISUALIZATION
    // ============================================================

    async function loadAccuracyDashboard() {
        try {
            const [analyticsRes, activeRes] = await Promise.all([
                fetch('/api/predictions/analytics'),
                fetch('/api/predictions/active')
            ]);

            const analytics = await analyticsRes.json();
            const active = await activeRes.json();

            document.getElementById('totalMatches').textContent = analytics.totalMatches || 0;

            const accValue = analytics.overallAccuracy || 0;
            const accEl = document.getElementById('overallAccuracy');
            accEl.textContent = `${accValue}%`;
            accEl.style.color = accValue >= 65 ? '#2ed573' : accValue >= 55 ? '#ffa502' : '#ff4757';

            document.getElementById('activeMatches').textContent = active.count || 0;
            document.getElementById('lastUpdate').textContent = new Date().toLocaleTimeString('ru-RU');

            renderStageChart(analytics.byStage);
            renderFactorChart(analytics.byFactor);

            const insightsEl = document.getElementById('topInsights');
            if (analytics.topInsights && analytics.topInsights.length > 0) {
                insightsEl.innerHTML = analytics.topInsights
                    .map(i => `<div style="padding: 6px 0; border-bottom: 1px solid rgba(255,255,255,0.1);">${i}</div>`)
                    .join('');
            } else {
                insightsEl.innerHTML = '<p style="opacity: 0.7;">Нужно минимум 5 завершённых матчей для генерации инсайтов</p>';
            }

            await loadTournamentFilters();
            renderTournamentTable(analytics.byTournament);

        } catch (error) {
            console.error('Ошибка загрузки дашборда:', error);
        }
    }

    function renderStageChart(byStage) {
        const canvas = document.getElementById('stageAccuracyChart');
        if (!canvas || typeof Chart === 'undefined') return;

        const existingChart = Chart.getChart(canvas);
        if (existingChart) existingChart.destroy();

        const stages = ['draft', 'early', 'mid', 'late', 'mid_late', 'late_game'];
        const labels = ['🎭 Draft', '⚡ 5м', '⚔️ 10м', '🔥 15м', '🏆 20м', '👑 25м'];
        const data = stages.map(s => byStage?.[s]?.accuracy || 0);
        const counts = stages.map(s => byStage?.[s]?.total || 0);
        const colors = data.map(v => v >= 65 ? '#2ed573' : v >= 55 ? '#ffa502' : '#ff4757');

        new Chart(canvas, {
            type: 'bar',
            data: {
                labels,
                datasets: [{
                    label: 'Точность (%)',
                    data,
                    backgroundColor: colors,
                    borderRadius: 6
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: (ctx) => `Точность: ${ctx.parsed.y}% (${counts[ctx.dataIndex]} матчей)`
                        }
                    }
                },
                scales: {
                    y: {
                        min: 0, max: 100,
                        grid: { color: 'rgba(255,255,255,0.1)' },
                        ticks: { color: 'white', callback: v => v + '%' }
                    },
                    x: {
                        grid: { display: false },
                        ticks: { color: 'white', font: { size: 10 } }
                    }
                }
            }
        });
    }

    function renderFactorChart(byFactor) {
        const canvas = document.getElementById('factorAccuracyChart');
        if (!canvas || typeof Chart === 'undefined') return;

        const existingChart = Chart.getChart(canvas);
        if (existingChart) existingChart.destroy();

        const factorData = Object.values(byFactor || {}).filter(f => f.total > 0);
        factorData.sort((a, b) => b.accuracy - a.accuracy);

        const labels = factorData.map(f => f.name);
        const data = factorData.map(f => f.accuracy);
        const counts = factorData.map(f => f.total);
        const colors = data.map(v => v >= 65 ? '#2ed573' : v >= 55 ? '#ffa502' : '#ff4757');

        new Chart(canvas, {
            type: 'bar',
            data: {
                labels,
                datasets: [{
                    label: 'Точность (%)',
                    data,
                    backgroundColor: colors,
                    borderRadius: 6
                }]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: (ctx) => `Точность: ${ctx.parsed.x}% (${counts[ctx.dataIndex]} матчей)`
                        }
                    }
                },
                scales: {
                    x: {
                        min: 0, max: 100,
                        grid: { color: 'rgba(255,255,255,0.1)' },
                        ticks: { color: 'white', callback: v => v + '%' }
                    },
                    y: {
                        grid: { display: false },
                        ticks: { color: 'white', font: { size: 11 } }
                    }
                }
            }
        });
    }

    // ============================================================
    // ⭐ ИНДИКАТОР АВТО-СБОРА
    // ============================================================

    async function updateCollectorIndicator() {
        try {
            const response = await fetch('/api/collector/status');
            const status = await response.json();

            const dot = document.getElementById('collectorDot');
            const text = document.getElementById('collectorStatusText');
            const count = document.getElementById('collectorActiveCount');
            const credits = document.getElementById('collectorCredits');
            const lastCheck = document.getElementById('collectorLastCheck');

            if (status.active) {
                dot.style.background = '#2ed573';
                dot.style.boxShadow = '0 0 8px #2ed573';
                text.textContent = '🟢 Мониторинг активен';
                text.style.color = '#2ed573';
            } else {
                dot.style.background = '#ffa502';
                dot.style.boxShadow = 'none';
                text.textContent = '⏸️ Ожидание матчей';
                text.style.color = '#ffa502';
            }

            count.textContent = status.activeMatchCount;
            count.style.color = status.activeMatchCount > 0 ? '#2ed573' : '#999';

            const pct = parseFloat(status.stratzCredits.percentage);
            let creditColor = '#2ed573';
            if (pct > 80) creditColor = '#ff4757';
            else if (pct > 60) creditColor = '#ffa502';

            credits.textContent = `${status.stratzCredits.used.toLocaleString()} / ${status.stratzCredits.limit.toLocaleString()} (${status.stratzCredits.percentage}%)`;
            credits.style.color = creditColor;

            if (status.lastCheckAt) {
                const time = new Date(status.lastCheckAt).toLocaleTimeString('ru-RU');
                lastCheck.textContent = `Последняя проверка: ${time}`;
            }

        } catch (error) {
            const dot = document.getElementById('collectorDot');
            const text = document.getElementById('collectorStatusText');
            if (dot && text) {
                dot.style.background = '#ff4757';
                dot.style.boxShadow = '0 0 8px #ff4757';
                text.textContent = '🔴 Ошибка подключения';
                text.style.color = '#ff4757';
            }
        }
    }

    setInterval(updateCollectorIndicator, 10000);
    setTimeout(updateCollectorIndicator, 500);

    // ============================================================
    // ⭐ ТУРНИРНАЯ АНАЛИТИКА И ФИЛЬТРЫ
    // ============================================================

    async function loadTournamentFilters() {
        try {
            const response = await fetch('/api/predictions/tournaments');
            const tournaments = await response.json();

            const select = document.getElementById('filterTournament');
            if (!select) return;

            const currentValue = select.value;

            select.innerHTML = '<option value="">Все турниры</option>';
            tournaments.forEach(t => {
                const option = document.createElement('option');
                option.value = t.name;
                option.textContent = `${t.name} (${t.total} матчей, ${t.accuracy}%)`;
                select.appendChild(option);
            });

            if (currentValue) select.value = currentValue;
        } catch (e) {
            console.error('Ошибка загрузки фильтров:', e);
        }
    }

    async function applyDashboardFilter() {
        const tournament = document.getElementById('filterTournament')?.value || '';
        const tier = document.getElementById('filterTier')?.value || '';

        const params = new URLSearchParams();
        if (tournament) params.set('tournament', tournament);
        if (tier) params.set('tier', tier);

        try {
            const response = await fetch(`/api/predictions/analytics?${params.toString()}`);
            const analytics = await response.json();

            document.getElementById('totalMatches').textContent = analytics.totalMatches || 0;
            const accEl = document.getElementById('overallAccuracy');
            accEl.textContent = `${analytics.overallAccuracy}%`;
            const accValue = parseFloat(analytics.overallAccuracy);
            accEl.style.color = accValue >= 65 ? '#2ed573' : accValue >= 55 ? '#ffa502' : '#ff4757';

            renderStageChart(analytics.byStage);
            renderFactorChart(analytics.byFactor);
            renderTournamentTable(analytics.byTournament);

            const insightsEl = document.getElementById('topInsights');
            if (insightsEl && analytics.topInsights?.length > 0) {
                insightsEl.innerHTML = analytics.topInsights
                    .map(i => `<div style="padding: 6px 0; border-bottom: 1px solid rgba(255,255,255,0.1);">${i}</div>`)
                    .join('');
            }
        } catch (e) {
            console.error('Ошибка применения фильтра:', e);
        }
    }

    function resetDashboardFilter() {
        const tournSelect = document.getElementById('filterTournament');
        const tierSelect = document.getElementById('filterTier');
        if (tournSelect) tournSelect.value = '';
        if (tierSelect) tierSelect.value = '';
        loadAccuracyDashboard();
    }

    function renderTournamentTable(byTournament) {
        const tbody = document.getElementById('tournamentTableBody');
        if (!tbody) return;

        const entries = Object.entries(byTournament || {})
            .sort((a, b) => b[1].total - a[1].total);

        if (entries.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="padding: 15px; text-align: center; opacity: 0.6;">Нет данных по турнирам</td></tr>';
            return;
        }

        const tierColors = { S: '#ffd700', A: '#00d9ff', B: '#2ed573', C: '#ffa502', D: '#999' };

        tbody.innerHTML = entries.map(([name, data]) => {
            const acc = parseFloat(data.accuracy);
            const barColor = acc >= 65 ? '#2ed573' : acc >= 55 ? '#ffa502' : '#ff4757';
            const tierColor = tierColors[data.tier] || '#999';

            return `
                <tr style="border-bottom: 1px solid rgba(255,255,255,0.1); cursor: pointer;"
                    onclick="document.getElementById('filterTournament').value='${name.replace(/'/g, "\\'")}'; applyDashboardFilter();">
                    <td style="padding: 8px;"><strong>${name}</strong></td>
                    <td style="padding: 8px; text-align: center;">
                        <span style="color: ${tierColor}; font-weight: bold;">${data.tier || '?'}</span>
                    </td>
                    <td style="padding: 8px; text-align: center;">${data.total}</td>
                    <td style="padding: 8px; text-align: center; color: ${barColor}; font-weight: bold;">${data.accuracy}%</td>
                    <td style="padding: 8px;">
                        <div style="background: rgba(255,255,255,0.1); height: 8px; border-radius: 4px; overflow: hidden; width: 120px;">
                            <div style="background: ${barColor}; height: 100%; width: ${acc}%; border-radius: 4px;"></div>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');
    }

    // ============================================================
    // STRATZ LIVE & ANALYTICS
    // ============================================================

    async function loadStratzStatus() {
        const statusDiv = document.getElementById('stratzStatus');
        statusDiv.style.display = 'block';
        statusDiv.innerHTML = 'Загрузка...';

        try {
            const response = await fetch('/api/stratz/status');
            const status = await response.json();

            const percentage = parseFloat(status.percentage);
            let barColor = '#00d9ff';
            if (percentage > 80) barColor = '#ff4757';
            else if (percentage > 60) barColor = '#ffa502';

            statusDiv.innerHTML = `
                <h4 style="margin: 0 0 10px 0; color: #00d9ff;">📊 Статус лимитов Stratz</h4>
                <div style="background: rgba(0,0,0,0.3); height: 20px; border-radius: 10px; overflow: hidden; margin-bottom: 10px;">
                    <div style="background: ${barColor}; height: 100%; width: ${percentage}%; transition: width 0.5s;"></div>
                </div>
                <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; font-size: 0.9em;">
                    <div>💳 Использовано: <b>${status.creditsUsed.toLocaleString()}</b> / ${status.dailyLimit.toLocaleString()}</div>
                    <div>📊 Процент: <b>${status.percentage}%</b></div>
                    <div>🔴 CRITICAL резерв: <b>${status.criticalReserve}</b></div>
                    <div>🟡 HIGH резерв: <b>${status.highReserve}</b></div>
                    <div>✅ Доступно для Live: <b style="color: #2ed573;">${status.availableFor.critical.toLocaleString()}</b></div>
                    <div>✅ Доступно для анализа: <b style="color: #ffa502;">${status.availableFor.high.toLocaleString()}</b></div>
                    <div>⚠️ Доступно для меты: <b>${status.availableFor.medium.toLocaleString()}</b></div>
                    <div>📦 В очереди: <b>${status.queueSize}</b></div>
                </div>
            `;
        } catch (error) {
            statusDiv.innerHTML = `<span style="color: #ff4757;">❌ Ошибка: ${error.message}</span>`;
        }
    }

    async function loadLiveMatches() {
        const container = document.getElementById('liveMatchesContainer');
        container.innerHTML = '<p style="color: #999;">⏳ Загрузка живых матчей...</p>';

        try {
            const response = await fetch('/api/live');
            const data = await response.json();

            if (data.count === 0) {
                container.innerHTML = '<p style="color: #999;">В данный момент нет живых матчей высокого ранга</p>';
                return;
            }

            let html = '<div style="display: grid; gap: 15px;">';

            data.matches.slice(0, 20).forEach(match => {
                const gameTime = Math.floor(match.gameTime / 60);
                const badge = match.isPro ? '🏆 PRO' : '⭐ HIGH';
                html += `
                    <div style="background: rgba(255,255,255,0.05); padding: 15px; border-radius: 8px; border-left: 3px solid #00d9ff;">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                            <div style="font-size: 0.85em; color: #999;">
                                ${badge} 🕐 ${gameTime}:${String(match.gameTime % 60).padStart(2, '0')} |
                                Ранг: ${match.averageRank || 'N/A'} |
                                Match ID: ${match.id} | ${match.league}
                            </div>
                            <div style="font-size: 1.2em; font-weight: bold;">
                                <span style="color: #2ed573;">${match.radiantScore}</span>
                                <span style="color: #999; margin: 0 8px;">vs</span>
                                <span style="color: #ff4757;">${match.direScore}</span>
                            </div>
                        </div>
                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; font-size: 0.85em;">
                            <div>
                                <strong style="color: #2ed573;">${match.radiantTeam}</strong>
                                <div style="color: #999; font-size: 0.8em;">
                                    ${match.players.filter(p => p.isRadiant).map(p => `${p.kills}/${p.deaths}/${p.assists}`).join(' | ')}
                                </div>
                            </div>
                            <div style="text-align: right;">
                                <strong style="color: #ff4757;">${match.direTeam}</strong>
                                <div style="color: #999; font-size: 0.8em;">
                                    ${match.players.filter(p => !p.isRadiant).map(p => `${p.kills}/${p.deaths}/${p.assists}`).join(' | ')}
                                </div>
                            </div>
                        </div>
                    </div>
                `;
            });

            html += '</div>';
            html += `<p style="color: #999; margin-top: 10px; font-size: 0.85em;">Показано ${Math.min(data.count, 20)} из ${data.count} живых матчей</p>`;

            container.innerHTML = html;
        } catch (error) {
            container.innerHTML = `<p style="color: #ff4757;">❌ Ошибка: ${error.message}</p>`;
        }
    }

    async function loadBestPicks() {
        const container = document.getElementById('bestPicksContainer');
        container.innerHTML = '<p style="color: #999;">⏳ Загрузка мета-данных...</p>';

        try {
            const response = await fetch('/api/stratz/best-picks');
            const picks = await response.json();

            if (!Array.isArray(picks) || picks.length === 0) {
                container.innerHTML = '<p style="color: #999;">Нет данных о мете</p>';
                return;
            }

            let html = '';
            picks.slice(0, 12).forEach(pick => {
                const winRate = parseFloat(pick.winRate).toFixed(1);
                const heroId = pick.heroId;
                const hero = Object.values(heroesList).find(h => h.id === heroId);
                const heroName = hero ? hero.localized_name : `Hero #${heroId}`;

                let badge = '';
                if (winRate > 55) badge = '<span style="background: #2ed573; color: black; padding: 2px 6px; border-radius: 4px; font-size: 0.7em; margin-left: 5px;">META</span>';
                else if (winRate > 52) badge = '<span style="background: #ffa502; color: black; padding: 2px 6px; border-radius: 4px; font-size: 0.7em; margin-left: 5px;">STRONG</span>';

                html += `
                    <div style="background: rgba(255,255,255,0.05); padding: 12px; border-radius: 8px;">
                        <div style="font-weight: bold; margin-bottom: 5px;">${heroName}${badge}</div>
                        <div style="font-size: 0.85em; color: #00d9ff;">Win: ${winRate}%</div>
                        <div style="font-size: 0.75em; color: #666; margin-top: 5px;">${pick.matchCount?.toLocaleString() || 0} матчей</div>
                    </div>
                `;
            });

            container.innerHTML = html;
        } catch (error) {
            container.innerHTML = `<p style="color: #ff4757;">❌ Ошибка: ${error.message}</p>`;
        }
    }

    // Глобальные функции
    window.loadLiveMatchesForPrediction = loadLiveMatchesForPrediction;
    window.autoPredictMatch = autoPredictMatch;
    window.loadPredictionsHistory = loadPredictionsHistory;
    window.manualMarkWinner = manualMarkWinner;
    window.deleteMatchPrediction = deleteMatchPrediction;
    window.forceCheckMatch = forceCheckMatch;
    window.loadAccuracyDashboard = loadAccuracyDashboard;
    window.applyDashboardFilter = applyDashboardFilter;
    window.resetDashboardFilter = resetDashboardFilter;
    window.loadStratzStatus = loadStratzStatus;
    window.loadLiveMatches = loadLiveMatches;
    window.loadBestPicks = loadBestPicks;

    setTimeout(loadAccuracyDashboard, 1000);
});