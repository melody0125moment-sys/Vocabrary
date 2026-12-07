const LANG_CONFIG = {
  en: {
    lang: 'en',
    title: 'My Vocab - 英語',
    heading: 'My Vocab（英語）',
    gasUrl: 'https://script.google.com/macros/s/AKfycbziL1H_LNwvjlfWDexQbsaTqFr9kYuo0tPJA7FGfJaG3Fvan3TkXWWaiLwBN8_nzofi3Q/exec',
    sheets: ['一般', '金フレ', 'TOEIC問題より'],
    defaultTab: 'random',
    ttsLang: 'en-US',
    ttsPrefix: 'en',
  },
  kr: {
    lang: 'kr',
    title: 'My Vocab - 韓国語',
    heading: 'My Vocab（韓国語）',
    gasUrl: 'https://script.google.com/macros/s/AKfycbwcyiHMksy6bO69wlQDoSXXXV7Mm1jvoejpkjtPJ4rEdl18Gek53JHPfNQt915zI0Mv9Q/exec',
    // 今は「一般」のみ。今後シートが増えたら ['一般', '追加シート'] のように足す
    sheets: ['一般'],
    defaultTab: '一般',
    ttsLang: 'ko-KR',
    ttsPrefix: 'ko',
  },
};

const currentLang = document.body.dataset.lang === 'kr' ? 'kr' : 'en';
const activeConfig = LANG_CONFIG[currentLang];

const GAS_WEB_APP_URL = activeConfig.gasUrl;
const SHEET_TABS = activeConfig.sheets;

let vocabData = {
    sheets: {}
};
let activeTab = activeConfig.defaultTab || 'random'; // 'random' またはシート名

document.addEventListener('DOMContentLoaded', () => {
    if (activeConfig.title) {
        document.title = activeConfig.title;
    }

    initTabs();
    initRandomTab();
    initSheetTab();
    initMp3Player();

    document.getElementById('refresh-btn').addEventListener('click', () => {
        fetchVocabData();
    });

    fetchVocabData();
    bindSpeakEvents(document.getElementById('random-word-list'));
    bindSpeakEvents(document.getElementById('sheet-word-list'));
});

function bindSpeakEvents(container) {
    if (!container) return;
    container.addEventListener('click', (e) => {
        const btn = e.target.closest('.speak-btn');
        if (!btn) return;
        speakWord(btn.dataset.speak || '');
    });
}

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
        updateSelectedRangeLabel();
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

    if (activeTab && activeTab !== 'random') {
        const matchedBtn = [...tabButtons].find(b => b.dataset.tab === activeTab);
        if (matchedBtn) {
            applyTabState(activeTab);
        }
    }
}

/* ランダム表示タブ */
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
        document.getElementById('random-chunk-select').value = '';
        document.getElementById('random-result-meta').classList.add('hidden');
        document.getElementById('random-word-list').innerHTML = '';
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

    metaEl.classList.remove('hidden');
    metaEl.innerHTML = `
    <span class="result-badge">${escapeHtml(picked.chunk.label)}</span>
    <span>${picked.chunk.count}件表示中（対象: ${escapeHtml(selectedSheets.join(' / '))}）</span>
  `;

    renderWordCards(listEl, picked.chunk.items);
    updateSelectedRangeLabel();
}

/* 各シート一覧タブ */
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
                item.exampleJa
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

/* mp3 ブロック連続再生プレイヤー */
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
    const btn = document.getElementById('mp3-play-selected-btn');
    if (!btn) return;

    if (activeTab === 'random') {
        btn.textContent = '▶ 選択範囲を再生';
    } else {
        const chunkVal = document.getElementById('sheet-chunk-select')?.value || 'ALL';
        const chunks = vocabData.sheets?.[activeTab]?.chunks || [];
        if (chunkVal === 'ALL') {
            btn.textContent = `▶ ${activeTab} を再生`;
        } else {
            const target = chunks.find(c => String(c.index) === chunkVal);
            const label = target ? `${target.startRow}〜${target.endRow}` : chunkVal;
            btn.textContent = `▶ ${label} を再生`;
        }
    }
}
function buildCurrentPlaylist() {
    if (activeTab === 'random') {
        const selectedSheets = getSelectedRandomSheets();
        const all = getAvailableChunksForSheets(selectedSheets).filter(e => e.chunk.audioId || e.chunk.audioUrl);
        const chosenKey = document.getElementById('random-chunk-select')?.value || '';
        if (chosenKey) {
            const startIdx = all.findIndex(e => e.key === chosenKey);
            return startIdx >= 0 ? all.slice(startIdx) : all;
        }
        return all;
    } else {
        const chunks = vocabData.sheets?.[activeTab]?.chunks || [];
        const all = chunks
            .filter(c => c.audioId || c.audioUrl)
            .map(c => ({ sheet: activeTab, chunk: c, key: `${activeTab}::${c.index}` }));
        const chunkVal = document.getElementById('sheet-chunk-select').value;
        if (chunkVal !== 'ALL') {
            const startIdx = all.findIndex(e => String(e.chunk.index) === chunkVal);
            return startIdx >= 0 ? all.slice(startIdx) : all;
        }
        return all;
    }
}
function startPlaylistFromCurrentContext(startIndex = 0) {
    audioPlaylist = buildCurrentPlaylist();
    if (audioPlaylist.length === 0) {
        updateNowPlayingText('再生できるmp3が見つかりません');
        return;
    }
    playTrackAt(startIndex);
}

const audioBlobUrlCache = new Map();

async function playTrackAt(index) {
    const audio = document.getElementById('chunk-audio');
    const playBtn = document.getElementById('mp3-play-btn');
    const speedSelect = document.getElementById('mp3-speed-select');
    const track = audioPlaylist[index];
    if (!track || (!track.chunk.audioId && !track.chunk.audioUrl)) return;

    currentAudioIndex = index;

    // audioId を取得（GASから直接渡されたID、なければURLから抽出）
    let audioId = track.chunk.audioId || '';
    if (!audioId && track.chunk.audioUrl) {
        const m = track.chunk.audioUrl.match(/[?&]id=([^&]+)/);
        if (m) audioId = m[1];
    }

    try {
        let playableUrl = audioBlobUrlCache.get(audioId);

        if (!playableUrl) {
            updateNowPlayingText(`音声読み込み中...: ${track.chunk.label}`);
            playBtn.disabled = true;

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
            playableUrl = URL.createObjectURL(blob);
            audioBlobUrlCache.set(audioId, playableUrl);
        }

        audio.src = playableUrl;
        audio.playbackRate = Number(speedSelect?.value) || 1;
        await audio.play();

        playBtn.textContent = '⏸ 一時停止';
        updateNowPlayingText(`再生中: ${track.chunk.label}`);
    } catch (err) {
        playBtn.textContent = '▶ 連続再生';
        updateNowPlayingText('再生に失敗しました');
        showError(`音声再生エラー: ${err.message}`);
    } finally {
        playBtn.disabled = false;
    }
}

function updateNowPlayingText(text) {
    const el = document.getElementById('mp3-now-playing');
    if (el) el.textContent = text;
}