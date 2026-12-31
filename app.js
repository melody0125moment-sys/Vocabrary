/* ==========================================================================
 * 1. 言語別設定（英語 / 韓国語）
 * ========================================================================== */
const LANG_CONFIG = {
  en: {
    lang: 'en',
    title: 'My Vocab - 英語',
    heading: 'My Vocab（英語）',
    gasUrl: 'https://script.google.com/macros/s/AKfycbxMsRY52FFi8reetR8pzTerdWQxlfT-Xvec4_p7Gy0vBKjU4BnvvhEdxQXjhSUPB4HTYQ/exec',
    sheets: ['一般', '金フレ', 'TOEIC問題より'],
    // 「要修正」の印ボタン（GAS側が setFlag に対応している言語だけ true）
    flagEnabled: true,
    defaultTab: 'random',
    ttsLang: 'en-US',
    ttsPrefix: 'en',
  },
  kr: {
    lang: 'kr',
    title: 'My Vocab - 韓国語',
    heading: 'My Vocab（韓国語）',
    gasUrl: 'https://script.google.com/macros/s/AKfycbxlY-XewRAfiNLIKlhZCUXeKak1NZRVLoclqgnBmmDGIngDFvn3D3QQK_LW4NJ6o7AbEA/exec',
    // 今は「一般」のみ。今後シートが増えたら ['一般', '追加シート'] のように足す
    sheets: ['一般'],
    flagEnabled: true,
    // 修正: 最初は「一般」ではなく「ランダム表示」タブを選択状態にする
    defaultTab: 'random',
    ttsLang: 'ko-KR',
    ttsPrefix: 'ko',
  },
};

// HTML側の <body data-lang="kr"> を見て現在の言語設定を決定
const currentLang = document.body.dataset.lang === 'kr' ? 'kr' : 'en';
const activeConfig = LANG_CONFIG[currentLang];

const GAS_WEB_APP_URL = activeConfig.gasUrl;
const SHEET_TABS = activeConfig.sheets;

/* ==========================================================================
 * 2. アプリ全体の状態管理・初期化
 * ========================================================================== */
let vocabData = {
    sheets: {}
};
let activeTab = activeConfig.defaultTab || 'random'; // 'random' またはシート名

let lastDrawnRandomEntry = null;

document.addEventListener('DOMContentLoaded', () => {
    if (activeConfig.title) {
        document.title = activeConfig.title;
    }
    showDevBadgeIfLocal();

    initTabs();
    initRandomTab();
    initSheetTab();
    initMp3Player();
    initNavigationButtons({
        onNextRandom: () => {
            drawRandomChunk();
        },
        onNextBlock: () => {
            const chunkSelect = document.getElementById('sheet-chunk-select');
            if (!chunkSelect) return;
            const currentIdx = chunkSelect.selectedIndex;
            if (currentIdx >= 0 && currentIdx + 1 < chunkSelect.options.length) {
                chunkSelect.selectedIndex = currentIdx + 1;
                renderSheetWords();
                updateSelectedRangeLabel();
            }
        }
    });

    // 手動更新ボタンでGASから最新データを再取得
    document.getElementById('refresh-btn').addEventListener('click', () => {
        fetchVocabData();
    });

    fetchVocabData();
    bindCardEvents(document.getElementById('random-word-list'));
    bindCardEvents(document.getElementById('sheet-word-list'));
});

/* 発音ボタン・要修正ボタンのイベント委譲（単語カード共通） */
function bindCardEvents(container) {
    if (!container) return;
    container.addEventListener('click', (e) => {
        const speakBtn = e.target.closest('.speak-btn');
        if (speakBtn) {
            speakWord(speakBtn.dataset.speak || '');
            return;
        }
        const flagBtn = e.target.closest('.flag-btn');
        if (flagBtn) {
            toggleWordFlag(flagBtn);
        }
    });
}

/* 「要修正」の印を付け外しして、スプレッドシート側にも反映する */
async function toggleWordFlag(btn) {
    if (btn.disabled) return;

    const sheet = btn.dataset.sheet || '';
    const row = Number(btn.dataset.row);
    const nextFlagged = !btn.classList.contains('active');
    const originalText = btn.textContent;

    btn.disabled = true;
    btn.textContent = '送信中…';

    try {
        const params = new URLSearchParams({
            action: 'setFlag',
            sheet: sheet,
            row: String(row),
            flagged: nextFlagged ? '1' : '0',
            word: btn.dataset.word || '',
            example: btn.dataset.example || ''
        });
        const res = await fetch(`${GAS_WEB_APP_URL}?${params.toString()}`);
        if (!res.ok) {
            throw new Error(`HTTPエラー: ${res.status}`);
        }
        const data = await res.json();
        if (!data.ok || typeof data.flagged !== 'boolean') {
            throw new Error(data.error || 'GAS側がまだ要修正の印に対応していない可能性があります');
        }

        updateFlagState(sheet, row, data.flagged);
        saveVocabCache(vocabData);
        btn.classList.toggle('active', data.flagged);
        btn.setAttribute('aria-pressed', String(data.flagged));
        btn.textContent = data.flagged ? '⚑ 印あり' : '⚑ 要修正';
        btn.closest('.word-card')?.classList.toggle('flagged', data.flagged);
    } catch (err) {
        btn.textContent = originalText;
        showError(`印の更新に失敗しました: ${err.message}`);
    } finally {
        btn.disabled = false;
    }
}

/* 手元のデータにも印の状態を反映して、再描画しても消えないようにする */
function updateFlagState(sheet, row, flagged) {
    const sheetObj = vocabData.sheets?.[sheet];
    if (!sheetObj) return;
    (sheetObj.words || []).forEach(item => {
        if (item.row === row) item.flagged = flagged;
    });
    (sheetObj.chunks || []).forEach(chunk => {
        (chunk.items || []).forEach(item => {
            if (item.row === row) item.flagged = flagged;
        });
    });
}

/* ==========================================================================
 * 3. GASからのデータ取得・エラー表示
 * ========================================================================== */
async function fetchVocabData() {
    const loadingBox = document.getElementById('loading-box');
    const appContent = document.getElementById('app-content');
    const errorBox = document.getElementById('error-box');

    errorBox.classList.add('hidden');
    errorBox.textContent = '';

    if (!GAS_WEB_APP_URL || GAS_WEB_APP_URL.includes('YOUR_DEPLOYMENT_ID')) {
        loadingBox.classList.add('hidden');
        appContent.classList.remove('hidden');
        showError('app.js の LANG_CONFIG に、デプロイしたウェブアプリのURLを設定してください。');
        return;
    }

    // 前回のデータがあれば、まずそれをすぐ表示して、最新は裏で取り直す
    const cached = loadVocabCache();
    if (cached) {
        vocabData = normalizeVocabData(cached);
        rebuildRandomChunkOptions();
        if (activeTab !== 'random') {
            rebuildSheetChunkOptions(activeTab);
            renderSheetWords();
        }
        loadingBox.classList.add('hidden');
        appContent.classList.remove('hidden');
        updateSelectedRangeLabel();
    } else {
        loadingBox.classList.remove('hidden');
        appContent.classList.add('hidden');
    }

    try {
        const res = await fetch(`${GAS_WEB_APP_URL}?v=2`);
        if (!res.ok) {
            throw new Error(`HTTPエラー: ${res.status}`);
        }
        const json = await res.json();
        if (!json.ok) {
            throw new Error(json.error || 'データ取得に失敗しました');
        }

        vocabData = normalizeVocabData(json);
        saveVocabCache(json);
        rebuildRandomChunkOptions();

        if (activeTab !== 'random') {
            rebuildSheetChunkOptions(activeTab);
            renderSheetWords();
        }

        loadingBox.classList.add('hidden');
        appContent.classList.remove('hidden');
        updateSelectedRangeLabel();
    } catch (err) {
        loadingBox.classList.add('hidden');
        appContent.classList.remove('hidden');
        if (cached) {
            showError(`最新データの取得に失敗したので、前回のデータを表示しています: ${err.message}`);
        } else {
            showError(`データの読み込みに失敗しました: ${err.message}`);
        }
    }
}

/* 前回のデータをブラウザに保存して、次回開いたときにすぐ表示できるようにする。
   保存するときは raw コピーとブロック内一覧を落として軽くする（表示時に組み立て直す）。 */
const VOCAB_CACHE_KEY = `vocabCache_v1_${currentLang}`;

function saveVocabCache(json) {
    try {
        const slimSheets = {};
        Object.entries(json.sheets || {}).forEach(([name, sheetObj]) => {
            slimSheets[name] = {
                words: (sheetObj.words || []).map(item => {
                    const { raw, ...rest } = item;
                    return rest;
                }),
                chunks: (sheetObj.chunks || []).map(chunk => {
                    const { items, ...rest } = chunk;
                    return rest;
                })
            };
        });
        localStorage.setItem(VOCAB_CACHE_KEY, JSON.stringify({
            ok: true,
            updatedAt: json.updatedAt || '',
            sheets: slimSheets
        }));
    } catch (err) {
        // 保存できなくても表示には影響しない
    }
}

function loadVocabCache() {
    try {
        const text = localStorage.getItem(VOCAB_CACHE_KEY);
        if (!text) return null;
        const json = JSON.parse(text);
        return json && json.sheets ? json : null;
    } catch (err) {
        return null;
    }
}

/* 軽量形式（v=2）ではブロック内の単語一覧が省略されるので、
   単語一覧から行番号の範囲で組み立て直す。旧形式はそのまま使える。 */
function normalizeVocabData(json) {
    Object.values(json.sheets || {}).forEach(sheetObj => {
        const words = sheetObj.words || [];
        (sheetObj.chunks || []).forEach(chunk => {
            if (!Array.isArray(chunk.items)) {
                chunk.items = words.filter(w => w.row >= chunk.startRow && w.row <= chunk.endRow);
            }
        });
    });
    return json;
}

/* ローカルで開いたときだけ、大きく「開発」と表示する（本番サイトでは出ない） */
function showDevBadgeIfLocal() {
    const host = location.hostname;
    const isLocal = location.protocol === 'file:'
        || host === 'localhost' || host === '127.0.0.1' || host === '::1'
        || host.endsWith('.local')
        || /^192\.168\./.test(host)
        || /^10\./.test(host)
        || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
    if (!isLocal) return;
    const badge = document.createElement('div');
    badge.className = 'dev-badge';
    badge.textContent = '開発';
    document.body.appendChild(badge);
    document.title = `【開発】${document.title}`;
}

function showError(message) {
    const errorBox = document.getElementById('error-box');
    errorBox.textContent = message;
    errorBox.classList.remove('hidden');
}

/* ==========================================================================
 * 4. タブ切り替え
 * ========================================================================== */
function initTabs() {
    const tabButtons = document.querySelectorAll('.tab-btn');
    const randomSection = document.getElementById('tab-random');
    const sheetSection = document.getElementById('tab-sheet');

    const applyTabState = (target) => {
        activeTab = target;
        tabButtons.forEach(b => b.classList.toggle('active', b.dataset.tab === target));

        if (target === 'random') {
            randomSection?.classList.add('active');
            sheetSection?.classList.remove('active');
        } else {
            randomSection?.classList.remove('active');
            sheetSection?.classList.add('active');
            const searchInput = document.getElementById('sheet-search-input');
            if (searchInput) searchInput.value = '';
            rebuildSheetChunkOptions(target);
            renderSheetWords();
        }
    };

    tabButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            applyTabState(btn.dataset.tab);
        });
    });

    // activeTab が 'random' 以外の場合のみ、対応するシートタブへ切り替える
    if (activeTab && activeTab !== 'random') {
        const matchedBtn = [...tabButtons].find(b => b.dataset.tab === activeTab);
        if (matchedBtn) {
            applyTabState(activeTab);
        }
    }
}

/* ==========================================================================
 * 5. ランダム表示タブ
 * ========================================================================== */
function initRandomTab() {
    const chipsContainer = document.getElementById('random-sheet-chips');
    const drawBtn = document.getElementById('random-draw-btn');
    const clearBtn = document.getElementById('random-clear-btn');

    chipsContainer?.addEventListener('change', () => {
        rebuildRandomChunkOptions();
    });

    drawBtn?.addEventListener('click', () => {
        drawRandomChunk();
    });

    clearBtn?.addEventListener('click', () => {
        const chunkSelect = document.getElementById('random-chunk-select');
        if (chunkSelect) chunkSelect.value = '';
        lastDrawnRandomEntry = null;
        document.getElementById('random-result-meta').classList.add('hidden');
        document.getElementById('random-word-list').innerHTML = '';
        updateSelectedRangeLabel();
    });
}

function getSelectedRandomSheets() {
    const checked = [...document.querySelectorAll('#random-sheet-chips input:checked')].map(el => el.value);
    return checked.length > 0 ? checked : SHEET_TABS;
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
    if (!select) return;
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

    const randomIndex = Math.floor(Math.random() * candidates.length);
    const picked = candidates[randomIndex];
    lastDrawnRandomEntry = picked;

    metaEl.classList.remove('hidden');
    metaEl.innerHTML = `
    <span class="result-badge">${escapeHtml(picked.chunk.label)}</span>
    <span>${picked.chunk.count}件表示中（対象: ${escapeHtml(selectedSheets.join(' / '))}）</span>
  `;

    renderWordCards(listEl, picked.chunk.items);
    updateSelectedRangeLabel();
    updateBottomNextButton({ isRandom: true, hasNextBlock: false });
}

/* ==========================================================================
 * 6. 各シート一覧タブ・カード描画・音声読み上げ
 * ========================================================================== */
function initSheetTab() {
    const searchInput = document.getElementById('sheet-search-input');
    const chunkSelect = document.getElementById('sheet-chunk-select');
    const resetBtn = document.getElementById('sheet-reset-btn');

    searchInput?.addEventListener('input', () => {
        renderSheetWords();
    });

    chunkSelect?.addEventListener('change', () => {
        renderSheetWords();
    });

    resetBtn?.addEventListener('click', () => {
        if (searchInput) searchInput.value = '';
        if (chunkSelect) chunkSelect.value = 'ALL';
        renderSheetWords();
    });
}

function rebuildSheetChunkOptions(sheetName) {
    const select = document.getElementById('sheet-chunk-select');
    if (!select) return;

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

    const keyword = (document.getElementById('sheet-search-input')?.value || '').trim().toLowerCase();
    const chunkVal = document.getElementById('sheet-chunk-select')?.value || 'ALL';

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
                item.exampleJa,
                // 検索欄に「要修正」と入れると印を付けた単語だけに絞れる
                item.flagged ? '要修正 修正要否 ⚑' : ''
            ].join(' ').toLowerCase();
            return haystack.includes(keyword);
        })
        : baseWords;

    const metaEl = document.getElementById('sheet-result-meta');
    const listEl = document.getElementById('sheet-word-list');

    if (metaEl) {
        metaEl.innerHTML = `
    <span class="result-badge">${escapeHtml(activeTab)}</span>
    <span>${filtered.length}件表示（全${allWords.length}件）</span>
  `;
    }

    if (listEl) {
        renderWordCards(listEl, filtered);
    }
    refreshSheetBottomButton();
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

        const flagged = Boolean(item.flagged);
        const flagBtnHtml = activeConfig.flagEnabled
            ? `<button type="button" class="flag-btn${flagged ? ' active' : ''}" data-sheet="${escapeHtml(item.sheet)}" data-row="${item.row}" data-word="${escapeHtml(item.word)}" data-example="${escapeHtml(item.example)}" aria-pressed="${flagged}" title="間違い・スペルミスなどの印を付けて、スプレッドシートにも反映する">${flagged ? '⚑ 印あり' : '⚑ 要修正'}</button>`
            : '';

        const exampleSpeakBtnHtml = item.example
            ? `<button type="button" class="speak-btn example-speak-btn" data-speak="${escapeHtml(item.example)}" title="例文を読み上げ">🔊</button>`
            : '';

        const hasExample = Boolean(item.example || item.exampleJa);
        const exampleHtml = hasExample
            ? `
        <div class="word-examples">
          <div class="example-en-row">
            <span class="example-en">${escapeHtml(item.example)}</span>
            ${exampleSpeakBtnHtml}
          </div>
          <div class="example-ja">${escapeHtml(item.exampleJa)}</div>
        </div>
      `
            : '';

        return `
      <article class="word-card${flagged ? ' flagged' : ''}">
        <div class="word-header">
          <span class="word-text">${escapeHtml(item.word)}</span>
          ${posHtml}
          ${speakBtnHtml}
          ${flagBtnHtml}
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

/* ブラウザの Web Speech API による読み上げ */
function speakWord(text) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return;

  if (!('speechSynthesis' in window)) {
    showError('このブラウザは音声読み上げに対応していません。');
    return;
  }

  window.speechSynthesis.cancel();

  const targetLang = activeConfig.ttsLang || 'en-US';
  const targetPrefix = activeConfig.ttsPrefix || 'en';

  const utter = new SpeechSynthesisUtterance(cleanText);
  utter.lang = targetLang;
  utter.rate = 0.95;

  const voices = window.speechSynthesis.getVoices();
  const matchedVoice = voices.find(v => v.lang && v.lang.toLowerCase().startsWith(targetPrefix));
  if (matchedVoice) {
    utter.voice = matchedVoice;
  }

  window.speechSynthesis.speak(utter);
}

/* ==========================================================================
 * 7. MP3 ブロック連続再生プレイヤー
 * ========================================================================== */
let audioPlaylist = [];
let currentAudioIndex = -1;

function initMp3Player() {
    const audio = document.getElementById('chunk-audio');
    const playSelectedBtn = document.getElementById('mp3-play-selected-btn');
    const playBtn = document.getElementById('mp3-play-btn');
    const stopBtn = document.getElementById('mp3-stop-btn');
    const prevBtn = document.getElementById('mp3-prev-btn');
    const nextBtn = document.getElementById('mp3-next-btn');
    const speedSelect = document.getElementById('mp3-speed-select');
    const sheetChunkSelect = document.getElementById('sheet-chunk-select');
    const randomChunkSelect = document.getElementById('random-chunk-select');
    const randomPlayChosenBtn = document.getElementById('random-play-chosen-btn');
    const sheetPlayChosenBtn = document.getElementById('sheet-play-chosen-btn');

    randomPlayChosenBtn?.addEventListener('click', () => {
        startPlaylistFromCurrentContext(0);
    });

    sheetPlayChosenBtn?.addEventListener('click', () => {
        startPlaylistFromCurrentContext(0);
    });

    if (!audio) return;

    const refreshTargetLabel = () => {
        updateSelectedRangeLabel();
    };

    sheetChunkSelect?.addEventListener('change', refreshTargetLabel);
    randomChunkSelect?.addEventListener('change', refreshTargetLabel);
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => setTimeout(refreshTargetLabel, 0));
    });

    // 「選択範囲を再生」：今ドロップダウンや抽選で選ばれているチャンクからスタート
    playSelectedBtn?.addEventListener('click', () => {
        startPlaylistFromCurrentContext(0);
    });

    // 一時停止 / 再開（再生中なら一時停止、止まっていれば現在位置または先頭から）
    playBtn?.addEventListener('click', () => {
        if (!audio.paused) {
            audio.pause();
            playBtn.textContent = '▶ 再開';
            return;
        }
        if (audio.src && currentAudioIndex >= 0) {
            audio.play().catch(err => showError(`音声再生エラー: ${err.message}`));
            playBtn.textContent = '⏸ 一時停止';
            return;
        }
        startPlaylistFromCurrentContext(0);
    });

    stopBtn?.addEventListener('click', () => {
        audio.pause();
        audio.currentTime = 0;
        playBtn.textContent = '▶ 一時停止/再開';
    });

    prevBtn?.addEventListener('click', () => {
        if (audioPlaylist.length === 0) {
            startPlaylistFromCurrentContext(0);
            return;
        }
        const prevIdx = Math.max(0, currentAudioIndex - 1);
        playTrackAt(prevIdx);
    });

    nextBtn?.addEventListener('click', () => {
        if (audioPlaylist.length === 0) {
            startPlaylistFromCurrentContext(0);
            return;
        }
        if (currentAudioIndex + 1 < audioPlaylist.length) {
            playTrackAt(currentAudioIndex + 1);
        }
    });

    speedSelect?.addEventListener('change', () => {
        audio.playbackRate = Number(speedSelect.value) || 1;
    });

    audio.addEventListener('ended', () => {
        const autoNext = document.getElementById('mp3-auto-next')?.checked;
        if (autoNext && currentAudioIndex + 1 < audioPlaylist.length) {
            playTrackAt(currentAudioIndex + 1);
        } else {
            playBtn.textContent = '▶ 一時停止/再開';
            updateNowPlayingText('再生完了');
        }
    });

    refreshTargetLabel();
}

function updateSelectedRangeLabel() {
    const randomBtn = document.getElementById('random-play-chosen-btn');
    const sheetBtn = document.getElementById('sheet-play-chosen-btn');

    if (randomBtn) {
        if (lastDrawnRandomEntry?.chunk) {
            const c = lastDrawnRandomEntry.chunk;
            const label = c.label || `${lastDrawnRandomEntry.sheet}（${c.startRow}〜${c.endRow}）`;
            randomBtn.textContent = `▶ ${label} を再生`;
            randomBtn.classList.remove('hidden');
        } else {
            randomBtn.classList.add('hidden');
        }
    }

    if (sheetBtn) {
        const chunkVal = document.getElementById('sheet-chunk-select')?.value || 'ALL';
        const chunks = vocabData.sheets?.[activeTab]?.chunks || [];
        if (chunkVal === 'ALL') {
            sheetBtn.textContent = `▶ ${activeTab} を再生`;
        } else {
            const target = chunks.find(c => String(c.index) === chunkVal);
            const label = target ? `${activeTab}（${target.startRow}〜${target.endRow}）` : `${activeTab}（${chunkVal}）`;
            sheetBtn.textContent = `▶ ${label} を再生`;
        }
    }
}

function buildCurrentPlaylist() {
    if (activeTab === 'random') {
        if (lastDrawnRandomEntry?.chunk) {
            const c = lastDrawnRandomEntry.chunk;
            if (!c.audioId && !c.audioUrl) return [];
            return [{
                sheet: lastDrawnRandomEntry.sheet,
                chunk: c,
                key: lastDrawnRandomEntry.key || `${lastDrawnRandomEntry.sheet}::${c.index}`
            }];
        }
        const selectedSheets = getSelectedRandomSheets();
        return getAvailableChunksForSheets(selectedSheets).filter(e => e.chunk.audioId || e.chunk.audioUrl);
    } else {
        const chunks = vocabData.sheets?.[activeTab]?.chunks || [];
        const chunkVal = document.getElementById('sheet-chunk-select')?.value || 'ALL';
        const targetChunks = chunkVal !== 'ALL'
            ? chunks.filter(c => String(c.index) === chunkVal)
            : chunks;

        return targetChunks
            .filter(c => c.audioId || c.audioUrl)
            .map(c => ({ sheet: activeTab, chunk: c, key: `${activeTab}::${c.index}` }));
    }
}

function startPlaylistFromCurrentContext(startIndex = 0) {
    const audio = document.getElementById('chunk-audio');
    audioPlaylist = buildCurrentPlaylist();
    if (audioPlaylist.length === 0) {
        currentAudioIndex = -1;
        if (audio) {
            audio.pause();
            audio.removeAttribute('src');
            audio.load();
        }
        updateNowPlayingText('再生できるファイルがありません');
        return;
    }
    playTrackAt(startIndex);
}

// 同じMP3を何度もGASから取得しないように Blob URL をキャッシュ
const audioBlobUrlCache = new Map();

async function playTrackAt(index) {
    const audio = document.getElementById('chunk-audio');
    const playBtn = document.getElementById('mp3-play-btn');
    const speedSelect = document.getElementById('mp3-speed-select');
    const track = audioPlaylist[index];
    if (!track || (!track.chunk.audioId && !track.chunk.audioUrl)) {
        updateNowPlayingText('再生できるファイルがありません');
        return;
    }

    currentAudioIndex = index;
    const audioId = getTrackAudioId(track);

    if (!audioId) {
        updateNowPlayingText('再生できるファイルがありません');
        return;
    }

    try {
        if (!audioBlobUrlCache.has(audioId)) {
            updateNowPlayingText(`音声読み込み中...: ${track.chunk.label}`);
            playBtn.disabled = true;
        }
        const playableUrl = await fetchAudioBlobUrl(audioId);

        audio.src = playableUrl;
        audio.playbackRate = Number(speedSelect?.value) || 1;
        await audio.play();

        playBtn.textContent = '⏸ 一時停止';
        updateNowPlayingText(`再生中: ${track.chunk.label}`);

        // 次の曲を先に読み込んでおいて、連続再生の待ち時間をなくす
        const nextTrack = audioPlaylist[index + 1];
        const nextAudioId = nextTrack ? getTrackAudioId(nextTrack) : '';
        if (nextAudioId) {
            fetchAudioBlobUrl(nextAudioId).catch(() => {});
        }
    } catch (err) {
        if (err?.name === 'AbortError' || String(err?.message || '').includes('interrupted by a new load request')) {
            return;
        }
        playBtn.textContent = '▶ 連続再生';
        updateNowPlayingText('再生できるファイルがありません');
        showError(`音声再生エラー: ${err.message}`);
    } finally {
        if (playBtn) playBtn.disabled = false;
    }
}

function getTrackAudioId(track) {
    if (track.chunk.audioId) return track.chunk.audioId;
    if (track.chunk.audioUrl) {
        const m = track.chunk.audioUrl.match(/[?&]id=([^&]+)/);
        if (m) return m[1];
    }
    return '';
}

/* 音声ファイルを取得して再生できるURLにする。
   一度取得したものはブラウザに保存して、次回からはすぐ再生できるようにする。 */
const audioFetchPromises = new Map();

function fetchAudioBlobUrl(audioId) {
    const cached = audioBlobUrlCache.get(audioId);
    if (cached) return Promise.resolve(cached);
    if (audioFetchPromises.has(audioId)) return audioFetchPromises.get(audioId);

    const promise = (async () => {
        const cacheKey = `${location.origin}/vocab-audio-cache/${encodeURIComponent(audioId)}`;
        let cache = null;
        try {
            cache = await caches.open('vocab-audio-v1');
            const hit = await cache.match(cacheKey);
            if (hit) {
                const blob = await hit.blob();
                const url = URL.createObjectURL(blob);
                audioBlobUrlCache.set(audioId, url);
                return url;
            }
        } catch (err) {
            cache = null;
        }

        const res = await fetch(`${GAS_WEB_APP_URL}?audioId=${encodeURIComponent(audioId)}`);
        if (!res.ok) throw new Error(`HTTPエラー: ${res.status}`);
        const data = await res.json();
        if (!data.ok || !data.base64) {
            throw new Error(data.error || '音声データの取得に失敗しました');
        }

        const binaryStr = atob(data.base64);
        const len = binaryStr.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = binaryStr.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: data.mimeType || 'audio/mpeg' });

        if (cache) {
            try {
                await cache.put(cacheKey, new Response(blob, {
                    headers: { 'Content-Type': data.mimeType || 'audio/mpeg' }
                }));
            } catch (err) {
                // 保存できなくても再生はできる
            }
        }

        const url = URL.createObjectURL(blob);
        audioBlobUrlCache.set(audioId, url);
        return url;
    })();

    audioFetchPromises.set(audioId, promise);
    promise.finally(() => audioFetchPromises.delete(audioId));
    return promise;
}

function updateNowPlayingText(text) {
    const el = document.getElementById('mp3-now-playing');
    if (el) el.textContent = text;
}

/* ==========================================================================
 * 8. シークバー・5秒戻し/5秒送り・ダブルタップ拡大防止
 * ========================================================================== */
(() => {
  const audio = document.getElementById('chunk-audio');
  const seekBar = document.getElementById('mp3-seek-bar');
  const timeDisplay = document.getElementById('mp3-time-display');
  const rewindBtn = document.getElementById('mp3-rewind-btn');
  const forwardBtn = document.getElementById('mp3-forward-btn');

  if (!audio || !seekBar || !timeDisplay || !rewindBtn || !forwardBtn) return;

  let isSeeking = false;

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const totalSec = Math.floor(sec);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  function syncSeekUi() {
    const duration = audio.duration;
    if (Number.isFinite(duration) && duration > 0) {
      seekBar.max = String(duration);
      if (!isSeeking) {
        seekBar.value = String(audio.currentTime || 0);
      }
      timeDisplay.textContent = `${formatTime(audio.currentTime)} / ${formatTime(duration)}`;
    } else {
      seekBar.max = '100';
      if (!isSeeking) {
        seekBar.value = '0';
      }
      timeDisplay.textContent = `${formatTime(audio.currentTime)} / 0:00`;
    }
  }

  audio.addEventListener('loadedmetadata', syncSeekUi);
  audio.addEventListener('durationchange', syncSeekUi);
  audio.addEventListener('timeupdate', syncSeekUi);
  audio.addEventListener('ended', () => {
    isSeeking = false;
    seekBar.value = '0';
    timeDisplay.textContent = `0:00 / ${formatTime(audio.duration)}`;
  });

  seekBar.addEventListener('pointerdown', () => {
    isSeeking = true;
  });

  seekBar.addEventListener('input', () => {
    isSeeking = true;
    const targetTime = Number(seekBar.value);
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    timeDisplay.textContent = `${formatTime(targetTime)} / ${formatTime(duration)}`;
  });

  const commitSeek = () => {
    if (!isSeeking) return;
    const targetTime = Number(seekBar.value);
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = Math.min(Math.max(targetTime, 0), audio.duration);
    }
    isSeeking = false;
    syncSeekUi();
  };

  seekBar.addEventListener('change', commitSeek);
  seekBar.addEventListener('pointerup', commitSeek);

  rewindBtn.addEventListener('click', () => {
    if (!Number.isFinite(audio.currentTime)) return;
    audio.currentTime = Math.max(0, audio.currentTime - 5);
    syncSeekUi();
  });

  forwardBtn.addEventListener('click', () => {
    if (!Number.isFinite(audio.currentTime)) return;
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = Math.min(audio.duration, audio.currentTime + 5);
    } else {
      audio.currentTime += 5;
    }
    syncSeekUi();
  });

  // 修正: 5秒戻し・5秒送りを連続タップ（ダブルタップ）したときの画面ズームを防止
  [rewindBtn, forwardBtn].forEach((btn) => {
    btn.style.touchAction = 'manipulation';
    let lastTouchEnd = 0;

    btn.addEventListener('touchend', (e) => {
      const now = Date.now();
      if (now - lastTouchEnd <= 350) {
        e.preventDefault();
        btn.click();
      }
      lastTouchEnd = now;
    }, { passive: false });

    btn.addEventListener('dblclick', (e) => {
      e.preventDefault();
    });
  });
})();

/* ==========================================================================
 * 9. メイン再生ボタンのラベル同期・一時停止/再開制御
 * ========================================================================== */
(() => {
  const audio = document.getElementById('chunk-audio');
  const mainPlayBtn = document.getElementById('mp3-play-selected-btn');
  const stopBtn = document.getElementById('mp3-stop-btn');

  if (!audio || !mainPlayBtn) return;

  function setButtonText(text) {
    const labelEl = mainPlayBtn.querySelector('#mp3-play-toggle-label');
    if (labelEl) {
      if (labelEl.textContent !== text) labelEl.textContent = text;
    } else if (mainPlayBtn.textContent.trim() !== text) {
      mainPlayBtn.textContent = text;
    }
  }

  function syncPlayState() {
    const isPlaying = !audio.paused && !audio.ended;
    setButtonText(isPlaying ? '⏸ 一時停止' : '▶ 再生');
  }

  audio.addEventListener('play', syncPlayState);
  audio.addEventListener('playing', syncPlayState);
  audio.addEventListener('pause', syncPlayState);
  audio.addEventListener('ended', syncPlayState);

  stopBtn?.addEventListener('click', () => {
    setButtonText('▶ 再生');
  });

  // 再生中は一時停止、一時停止中（途中位置）ならその位置から再開
  mainPlayBtn.addEventListener(
    'click',
    (e) => {
      if (!audio.paused && !audio.ended) {
        e.preventDefault();
        e.stopImmediatePropagation();
        audio.pause();
        setButtonText('▶ 再生');
        return;
      }
      if (audio.src && !audio.ended && audio.currentTime > 0 && currentAudioIndex >= 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
        audio.play().catch((err) => showError(`音声再生エラー: ${err.message}`));
        setButtonText('⏸ 一時停止');
      }
    },
    true
  );

  // 既存JSが後から文言を上書きする場合に備えて軽く同期
  const observer = new MutationObserver(() => {
    syncPlayState();
  });
  observer.observe(mainPlayBtn, { childList: true, characterData: true, subtree: true });

  syncPlayState();
})();

/* ==========================================================================
 * 10. スクロール・下部「次のブロック/ランダム」ボタン制御
 * ========================================================================== */
// 画面一番上へ移動
function scrollToTop() {
  window.scrollTo({
    top: 0,
    behavior: "smooth" // すぐ飛ばしたい場合は "auto" に変更
  });
}

// 単語描画後に下部ボタンの表示・ラベルを更新
// isRandom: ランダム表示中なら true、通常/ブロック表示なら false
// hasNextBlock: 次のブロックが存在するなら true
function updateBottomNextButton({ isRandom, hasNextBlock }) {
  const btn = document.getElementById("next-batch-btn");
  if (!btn) return;

  if (isRandom) {
    btn.textContent = "同じ条件で次のランダム表示";
    btn.style.display = "block";
    btn.dataset.mode = "random";
  } else if (hasNextBlock) {
    btn.textContent = "次のブロックを表示";
    btn.style.display = "block";
    btn.dataset.mode = "block";
  } else {
    btn.textContent = "";
    btn.style.display = "none";
    btn.dataset.mode = "";
  }
}

// ボタンのクリックイベント登録
function initNavigationButtons({ onNextRandom, onNextBlock }) {
  const nextBtn = document.getElementById("next-batch-btn");
  const topBtn = document.getElementById("scroll-top-btn");

  if (nextBtn) {
    nextBtn.addEventListener("click", () => {
      if (nextBtn.dataset.mode === "random" && typeof onNextRandom === "function") {
        onNextRandom();
      } else if (nextBtn.dataset.mode === "block" && typeof onNextBlock === "function") {
        onNextBlock();
      }
      scrollToTop();
    });
  }

  if (topBtn) {
    topBtn.addEventListener("click", scrollToTop);

    window.addEventListener("scroll", () => {
      // 少しスクロールしたら右下に表示
      topBtn.style.display = window.scrollY > 240 ? "block" : "none";
    }, { passive: true });
  }
}

function refreshSheetBottomButton() {
  if (activeTab === 'random') return;
  const chunkSelect = document.getElementById('sheet-chunk-select');
  const keyword = (document.getElementById('sheet-search-input')?.value || '').trim();
  // 「すべて表示」(ALL) やキーワード検索中ではなく、次の範囲選択肢があるときだけ出す
  const hasNextBlock = Boolean(
    chunkSelect &&
    !keyword &&
    chunkSelect.value !== 'ALL' &&
    chunkSelect.selectedIndex >= 0 &&
    chunkSelect.selectedIndex + 1 < chunkSelect.options.length
  );
  updateBottomNextButton({ isRandom: false, hasNextBlock });
}