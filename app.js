// ★ ここに WebApi.gs をデプロイして取得したウェブアプリURLを貼り付ける
const GAS_WEB_APP_URL = 'https://script.google.com/macros/s/AKfycbwAmZtOe5TQnOtsAhYq-xBgJYDN8UGbEj9cpYFnKLgSRQYtPOFcAvm0nueZGOXI3Tl_nw/exec';

const SHEET_TABS = ['一般', '金フレ', 'TOEIC問題より'];

let vocabData = {
    sheets: {}
};
let activeTab = 'random'; // 'random' またはシート名

document.addEventListener('DOMContentLoaded', () => {
    initTabs();
    initRandomTab();
    initSheetTab();

    document.getElementById('refresh-btn').addEventListener('click', () => {
        fetchVocabData();
    });

    fetchVocabData();
    bindSpeakEvents(document.getElementById('random-word-list'));
    bindSpeakEvents(document.getElementById('sheet-word-list'));
});

async function fetchVocabData() {
    const loadingBox = document.getElementById('loading-box');
    const appContent = document.getElementById('app-content');
    const errorBox = document.getElementById('error-box');

    errorBox.classList.add('hidden');
    errorBox.textContent = '';

    if (!GAS_WEB_APP_URL || GAS_WEB_APP_URL.includes('YOUR_DEPLOYMENT_ID')) {
        loadingBox.classList.add('hidden');
        appContent.classList.remove('hidden');
        showError('app.js の GAS_WEB_APP_URL に、デプロイしたウェブアプリのURLを設定してください。');
        return;
    }

    loadingBox.classList.remove('hidden');
    appContent.classList.add('hidden');

    try {
        const res = await fetch(GAS_WEB_APP_URL);
        if (!res.ok) {
            throw new Error(`HTTPエラー: ${res.status}`);
        }
        const json = await res.json();
        if (!json.ok) {
            throw new Error(json.error || 'データ取得に失敗しました');
        }

        vocabData = json;
        rebuildRandomChunkOptions();

        if (activeTab !== 'random') {
            rebuildSheetChunkOptions(activeTab);
            renderSheetWords();
        }

        loadingBox.classList.add('hidden');
        appContent.classList.remove('hidden');
    } catch (err) {
        loadingBox.classList.add('hidden');
        appContent.classList.remove('hidden');
        showError(`データの読み込みに失敗しました: ${err.message}`);
    }
}

function showError(message) {
    const errorBox = document.getElementById('error-box');
    errorBox.textContent = message;
    errorBox.classList.remove('hidden');
}

/* タブ切り替え */
function initTabs() {
    const tabButtons = document.querySelectorAll('.tab-btn');
    const randomSection = document.getElementById('tab-random');
    const sheetSection = document.getElementById('tab-sheet');

    tabButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const target = btn.dataset.tab;
            activeTab = target;

            tabButtons.forEach(b => b.classList.toggle('active', b === btn));

            if (target === 'random') {
                randomSection.classList.add('active');
                sheetSection.classList.remove('active');
            } else {
                randomSection.classList.remove('active');
                sheetSection.classList.add('active');
                document.getElementById('sheet-search-input').value = '';
                rebuildSheetChunkOptions(target);
                renderSheetWords();
            }
        });
    });
}

/* ランダム表示タブ */
function initRandomTab() {
    const chipsContainer = document.getElementById('random-sheet-chips');
    const drawBtn = document.getElementById('random-draw-btn');
    const clearBtn = document.getElementById('random-clear-btn');

    chipsContainer.addEventListener('change', () => {
        rebuildRandomChunkOptions();
    });

    drawBtn.addEventListener('click', () => {
        drawRandomChunk();
    });

    clearBtn.addEventListener('click', () => {
        document.getElementById('random-chunk-select').value = '';
        document.getElementById('random-result-meta').classList.add('hidden');
        document.getElementById('random-word-list').innerHTML = '';
    });
}

function getSelectedRandomSheets() {
    return [...document.querySelectorAll('#random-sheet-chips input:checked')].map(el => el.value);
}

function getAvailableChunksForSheets(sheetNames) {
    const list = [];
    sheetNames.forEach(sheetName => {
        const sheetObj = vocabData.sheets?.[sheetName];
        if (sheetObj && Array.isArray(sheetObj.chunks)) {
            sheetObj.chunks.forEach(chunk => {
                list.push({
                    sheet: sheetName,
                    chunk: chunk,
                    key: `${sheetName}::${chunk.index}`
                });
            });
        }
    });
    return list;
}

function rebuildRandomChunkOptions() {
    const select = document.getElementById('random-chunk-select');
    const selectedSheets = getSelectedRandomSheets();
    const candidates = getAvailableChunksForSheets(selectedSheets);

    select.innerHTML = '<option value="">ランダムに1ブロック選ぶ</option>';
    candidates.forEach(entry => {
        const opt = document.createElement('option');
        opt.value = entry.key;
        opt.textContent = `${entry.chunk.label}（${entry.chunk.count}件）`;
        select.appendChild(opt);
    });
}

function drawRandomChunk() {
    const selectedSheets = getSelectedRandomSheets();
    const metaEl = document.getElementById('random-result-meta');
    const listEl = document.getElementById('random-word-list');

    if (selectedSheets.length === 0) {
        metaEl.classList.remove('hidden');
        metaEl.innerHTML = '<span class="result-badge">注意</span> 対象シートを1つ以上選択してください。';
        listEl.innerHTML = '';
        return;
    }

    const candidates = getAvailableChunksForSheets(selectedSheets);
    if (candidates.length === 0) {
        metaEl.classList.remove('hidden');
        metaEl.innerHTML = '<span class="result-badge">0件</span> 選択されたシートに単語データがありません。';
        listEl.innerHTML = '';
        return;
    }

    const chosenKey = document.getElementById('random-chunk-select').value;
    let picked = null;

    if (chosenKey) {
        picked = candidates.find(c => c.key === chosenKey) || null;
    }

    if (!picked) {
        const randomIndex = Math.floor(Math.random() * candidates.length);
        picked = candidates[randomIndex];
    }

    metaEl.classList.remove('hidden');
    metaEl.innerHTML = `
    <span class="result-badge">${escapeHtml(picked.chunk.label)}</span>
    <span>${picked.chunk.count}件表示中（対象: ${escapeHtml(selectedSheets.join(' / '))}）</span>
  `;

    renderWordCards(listEl, picked.chunk.items);
}

/* 各シート一覧タブ */
function initSheetTab() {
    const searchInput = document.getElementById('sheet-search-input');
    const chunkSelect = document.getElementById('sheet-chunk-select');
    const resetBtn = document.getElementById('sheet-reset-btn');

    searchInput.addEventListener('input', () => {
        renderSheetWords();
    });

    chunkSelect.addEventListener('change', () => {
        renderSheetWords();
    });

    resetBtn.addEventListener('click', () => {
        searchInput.value = '';
        chunkSelect.value = 'ALL';
        renderSheetWords();
    });
}

function rebuildSheetChunkOptions(sheetName) {
    const select = document.getElementById('sheet-chunk-select');
    const sheetObj = vocabData.sheets?.[sheetName];
    const chunks = sheetObj?.chunks || [];

    select.innerHTML = '<option value="ALL">すべて表示</option>';
    chunks.forEach(chunk => {
        const opt = document.createElement('option');
        opt.value = String(chunk.index);
        opt.textContent = `${chunk.startRow}〜${chunk.endRow}（${chunk.count}件）`;
        select.appendChild(opt);
    });
}

function renderSheetWords() {
    if (activeTab === 'random') return;

    const sheetObj = vocabData.sheets?.[activeTab];
    const allWords = sheetObj?.words || [];
    const chunks = sheetObj?.chunks || [];

    const keyword = document.getElementById('sheet-search-input').value.trim().toLowerCase();
    const chunkVal = document.getElementById('sheet-chunk-select').value;

    let baseWords = allWords;
    if (chunkVal !== 'ALL') {
        const targetChunk = chunks.find(c => String(c.index) === chunkVal);
        baseWords = targetChunk ? targetChunk.items : [];
    }

    const filtered = keyword
        ? baseWords.filter(item => {
            const haystack = [
                item.word,
                item.pos,
                item.meaning,
                item.example,
                item.exampleJa
            ].join(' ').toLowerCase();
            return haystack.includes(keyword);
        })
        : baseWords;

    const metaEl = document.getElementById('sheet-result-meta');
    const listEl = document.getElementById('sheet-word-list');

    metaEl.innerHTML = `
    <span class="result-badge">${escapeHtml(activeTab)}</span>
    <span>${filtered.length}件表示（全${allWords.length}件）</span>
  `;

    renderWordCards(listEl, filtered);
}

/* 単語カード描画 */
function renderWordCards(container, items) {
    if (!items || items.length === 0) {
        container.innerHTML = '<div class="empty-box">該当する単語がありません。</div>';
        return;
    }

    container.innerHTML = items.map(item => {
        const posHtml = item.pos
            ? `<span class="pos-badge">${escapeHtml(item.pos)}</span>`
            : '';

        const speakBtnHtml = item.word
            ? `<button type="button" class="speak-btn" data-speak="${escapeHtml(item.word)}" title="単語を読み上げ">🔊 発音</button>`
            : '';

        const hasExample = Boolean(item.example || item.exampleJa);
        const exampleHtml = hasExample
            ? `
        <div class="word-examples">
          <div class="example-en">${escapeHtml(item.example)}</div>
          <div class="example-ja">${escapeHtml(item.exampleJa)}</div>
        </div>
      `
            : '';

        return `
      <article class="word-card">
        <div class="word-header">
          <span class="word-text">${escapeHtml(item.word)}</span>
          ${posHtml}
          ${speakBtnHtml}
          <span class="row-meta">${escapeHtml(item.sheet)} / ${item.row}行目</span>
        </div>
        <div class="word-meaning">${escapeHtml(item.meaning)}</div>
        ${exampleHtml}
      </article>
    `;
    }).join('');
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function speakWord(text) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return;

  if (!('speechSynthesis' in window)) {
    showError('このブラウザは音声読み上げに対応していません。');
    return;
  }

  window.speechSynthesis.cancel();

  const utter = new SpeechSynthesisUtterance(cleanText);
  utter.lang = 'en-US';
  utter.rate = 0.95;

  const voices = window.speechSynthesis.getVoices();
  const enVoice = voices.find(v => v.lang && v.lang.toLowerCase().startsWith('en'));
  if (enVoice) {
    utter.voice = enVoice;
  }

  window.speechSynthesis.speak(utter);
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('.speak-btn');
  if (!btn) return;
  speakWord(btn.dataset.speak || '');
});