/*
 * これはメモ用のコピーです。実際のGASはApps Script側にあります。
 * DriveフォルダIDは公開リポジトリに置かないため伏せてあります。
 * Apps Scriptへ貼り替えるときは、VOCAB_AUDIO_FOLDERS の値を
 * Apps Script側に今入っている実際のフォルダIDに戻してください。
 */

const VOCAB_TARGET_SHEETS = ['一般']; // 今後シートが増えたらここに追加
const VOCAB_DATA_START_ROW = 3;                 // 最初は3行目から開始
const VOCAB_ROW_STEP = 50;                       // 51〜100, 101〜150... と50行刻み
const VOCAB_FLAG_HEADER = '修正要否'; // 印を入れる列の見出し（2行目）。無ければ一番右に自動で作る
const VOCAB_FLAG_HEADER_OLD = '要修正'; // 旧見出し。見つけたら新しい見出しに書き換えて使う
const VOCAB_FLAG_MARK = '要修正';   // 印としてセルに入れる文字（シート内で検索しやすいように文字にする）

// シートごとのmp3フォルダIDを設定（該当なしの場合は空文字 '' でOK）
const VOCAB_AUDIO_FOLDERS = {
  '一般': '（実際のフォルダID）',
};

// シートごとのmp3ファイル名プレフィックス
const VOCAB_AUDIO_PREFIXES = {
  '一般': 'KR_',
};

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};

    // ★ 要修正の印を付ける／外すリクエスト
    if (String(params.action || '') === 'setFlag') {
      return handleSetFlag_(params);
    }

    // ★ 音声取得リクエストの場合は Base64 で返す
    const audioId = params.audioId ? String(params.audioId).trim() : '';
    if (audioId) {
      const file = DriveApp.getFileById(audioId);
      const blob = file.getBlob();
      const base64 = Utilities.base64Encode(blob.getBytes());
      const mimeType = blob.getContentType() || 'audio/mpeg';
      return ContentService
        .createTextOutput(JSON.stringify({
          ok: true,
          mimeType: mimeType,
          base64: base64
        }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // ★ v=2（軽量形式）: 単語データの重複（rawコピーとブロック内一覧）を省いて返す
    const slim = String(params.v || '') === '2';
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheetsData = {};

    VOCAB_TARGET_SHEETS.forEach(function(sheetName) {
      const sheet = ss.getSheetByName(sheetName);
      if (!sheet) {
        sheetsData[sheetName] = { words: [], chunks: [] };
        return;
      }

      const lastRow = sheet.getLastRow();
      const lastCol = sheet.getLastColumn();
      if (lastRow < VOCAB_DATA_START_ROW || lastCol < 1) {
        sheetsData[sheetName] = { words: [], chunks: [] };
        return;
      }

      const headers = sheet.getRange(2, 1, 1, lastCol).getValues()[0].map(function(h) {
        return String(h).trim();
      });

      const dataRange = sheet.getRange(
        VOCAB_DATA_START_ROW,
        1,
        lastRow - VOCAB_DATA_START_ROW + 1,
        lastCol
      );
      const rows = dataRange.getValues();

      // ★ 結合セルの情報を取得し、「結合セルの2行目以降（子セル）」をマップ化
      const mergedMap = {}; // キー: "行番号_列番号(1始まり)", 値: 結合開始行(親行)の行番号
      dataRange.getMergedRanges().forEach(function(mr) {
        const startR = mr.getRow();
        const endR = mr.getLastRow();
        const startC = mr.getColumn();
        const endC = mr.getLastColumn();
        if (endR > startR) {
          for (let r = startR + 1; r <= endR; r++) {
            for (let c = startC; c <= endC; c++) {
              mergedMap[r + '_' + c] = startR;
            }
          }
        }
      });

      // 列名から列番号(1始まり)を引けるようにする
      const wordColIdx = headers.findIndex(function(h) {
        return h === '단어' || h === 'Word' || h === 'word';
      }) + 1;
      const posColIdx = headers.findIndex(function(h) {
        return h === '품사' || h === 'part of speech' || h === 'POS';
      }) + 1;
      const meaningColIdx = headers.findIndex(function(h) {
        return h === '日本語訳' || h === 'meaning';
      }) + 1;

      const words = [];
      const rowValuesByNum = {}; // 行番号ごとの { word, pos, meaning } を保持

      rows.forEach(function(row, idx) {
        const sheetRowNumber = VOCAB_DATA_START_ROW + idx;
        const record = {};
        headers.forEach(function(header, colIdx) {
          if (header) {
            record[header] = row[colIdx] !== undefined && row[colIdx] !== null
              ? String(row[colIdx]).trim()
              : '';
          }
        });

        let word = record['단어'] || record['Word'] || record['word'] || '';
        let pos = record['품사'] || record['part of speech'] || record['POS'] || '';
        let meaning = record['日本語訳'] || record['meaning'] || '';
        const example = record['예문'] || record['example'] || record['Example'] || '';
        const exampleJa = record['和文'] || record['例文'] || record['example_ja'] || '';

        const hasAnyValue = [word, pos, meaning, example, exampleJa].some(function(v) {
          return v !== '';
        });
        if (!hasAnyValue) return;

        // ★ 実際にセル結合されている場合のみ、結合元の値を補完（敢えて空欄の行は空欄のまま）
        if (!word && wordColIdx > 0 && mergedMap[sheetRowNumber + '_' + wordColIdx]) {
          const parentRow = mergedMap[sheetRowNumber + '_' + wordColIdx];
          if (rowValuesByNum[parentRow]) word = rowValuesByNum[parentRow].word;
        }
        if (!pos && posColIdx > 0 && mergedMap[sheetRowNumber + '_' + posColIdx]) {
          const parentRow = mergedMap[sheetRowNumber + '_' + posColIdx];
          if (rowValuesByNum[parentRow]) pos = rowValuesByNum[parentRow].pos;
        }
        if (!meaning && meaningColIdx > 0 && mergedMap[sheetRowNumber + '_' + meaningColIdx]) {
          const parentRow = mergedMap[sheetRowNumber + '_' + meaningColIdx];
          if (rowValuesByNum[parentRow]) meaning = rowValuesByNum[parentRow].meaning;
        }

        rowValuesByNum[sheetRowNumber] = { word: word, pos: pos, meaning: meaning };

        words.push({
          row: sheetRowNumber,
          sheet: sheetName,
          word: word,
          pos: pos,
          meaning: meaning,
          example: example,
          exampleJa: exampleJa,
          flagged: isFlaggedValue_(record[VOCAB_FLAG_HEADER] || record[VOCAB_FLAG_HEADER_OLD]),
          ...(slim ? {} : { raw: record })
        });
      });

      const chunks = [];
      if (lastRow >= VOCAB_DATA_START_ROW && words.length > 0) {
        // 最初のブロック (3 ～ 50、ただしlastRowが50未満ならlastRowまで)
        const firstStart = 3;
        const firstEnd = Math.min(50, lastRow);
        const firstItems = words.filter(function(w) {
          return w.row >= firstStart && w.row <= firstEnd;
        });
        if (firstItems.length > 0) {
          chunks.push({
            index: chunks.length,
            label: sheetName + ' (' + firstStart + '〜' + firstEnd + ')',
            startRow: firstStart,
            endRow: firstEnd,
            count: firstItems.length,
            ...(slim ? {} : { items: firstItems })
          });
        }

        // 2番目以降のブロック (51以降、50行刻みで最後の端数まで)
        let start = 51;
        while (start <= lastRow) {
          const end = Math.min(start + 49, lastRow);
          const slice = words.filter(function(w) {
            return w.row >= start && w.row <= end;
          });
          if (slice.length > 0) {
            chunks.push({
              index: chunks.length,
              label: sheetName + ' (' + start + '〜' + end + ')',
              startRow: start,
              endRow: end,
              count: slice.length,
              ...(slim ? {} : { items: slice })
            });
          }
          start += 50;
        }

        attachChunkAudioUrls(sheetName, chunks);
      }

      sheetsData[sheetName] = {
        words: words,
        chunks: chunks
      };
    });

    const payload = {
      ok: true,
      updatedAt: new Date().toISOString(),
      sheets: sheetsData
    };

    return ContentService
      .createTextOutput(JSON.stringify(payload))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    const errorPayload = {
      ok: false,
      error: err.message
    };
    return ContentService
      .createTextOutput(JSON.stringify(errorPayload))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

// ★ 「修正要否」列の値が印ありかどうか（空欄・FALSE・0 は印なし）
function isFlaggedValue_(value) {
  const s = String(value === undefined || value === null ? '' : value).trim();
  return s !== '' && s.toLowerCase() !== 'false' && s !== '0';
}

// ★ アプリから「このシートのこの行に印を付けて／外して」と言われたときの処理
//    パラメータ: action=setFlag&sheet=シート名&row=行番号&flagged=1(付ける) or 0(外す)&word=単語&example=例文
function handleSetFlag_(params) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheetName = String(params.sheet || '').trim();
    const row = Number(params.row);
    const flagged = String(params.flagged || '') === '1' || String(params.flagged || '').toLowerCase() === 'true';

    if (VOCAB_TARGET_SHEETS.indexOf(sheetName) === -1) {
      return jsonOutput_({ ok: false, error: '対象外のシートです: ' + sheetName });
    }
    if (!Number.isInteger(row) || row < VOCAB_DATA_START_ROW) {
      return jsonOutput_({ ok: false, error: '行番号が不正です: ' + params.row });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      return jsonOutput_({ ok: false, error: 'シートが見つかりません: ' + sheetName });
    }
    if (row > sheet.getLastRow()) {
      return jsonOutput_({ ok: false, error: '行が範囲外です: ' + row });
    }

    const lastCol = Math.max(sheet.getLastColumn(), 1);
    const headers = sheet.getRange(2, 1, 1, lastCol).getValues()[0].map(function(h) {
      return String(h).trim();
    });

    // 行がずれていないか、単語（結合セルの子行なら例文）で確認する
    const expectedWord = String(params.word || '').trim();
    const wordColIdx = headers.findIndex(function(h) {
      return h === '단어' || h === 'Word' || h === 'word';
    }) + 1;
    let actualWord = '';
    if (wordColIdx > 0) {
      actualWord = String(sheet.getRange(row, wordColIdx).getValue() || '').trim();
    }
    if (expectedWord && actualWord && actualWord !== expectedWord) {
      return jsonOutput_({ ok: false, error: '単語が一致しません。シートの行がずれている可能性があるので、アプリを更新してからもう一度試してください。' });
    }
    if (!actualWord) {
      // 単語セルが空（結合セルの2行目以降など）のときは例文で確認する
      const expectedExample = String(params.example || '').trim();
      const exampleColIdx = headers.findIndex(function(h) {
        return h === '예문' || h === 'example' || h === 'Example';
      }) + 1;
      if (expectedExample && exampleColIdx > 0) {
        const actualExample = String(sheet.getRange(row, exampleColIdx).getValue() || '').trim();
        if (actualExample && actualExample !== expectedExample) {
          return jsonOutput_({ ok: false, error: '例文が一致しません。シートの行がずれている可能性があるので、アプリを更新してからもう一度試してください。' });
        }
      }
    }

    // 「修正要否」列が無ければ、旧見出し「要修正」の列を見出しだけ書き換えて使う。
    // どちらも無ければ一番右に作る（既存の列は動かさない）
    let flagColIdx = headers.indexOf(VOCAB_FLAG_HEADER) + 1;
    if (flagColIdx === 0) {
      const oldFlagColIdx = headers.indexOf(VOCAB_FLAG_HEADER_OLD) + 1;
      if (oldFlagColIdx > 0) {
        flagColIdx = oldFlagColIdx;
        sheet.getRange(2, flagColIdx).setValue(VOCAB_FLAG_HEADER);
      } else {
        flagColIdx = lastCol + 1;
        sheet.getRange(2, flagColIdx).setValue(VOCAB_FLAG_HEADER);
      }
    }

    sheet.getRange(row, flagColIdx).setValue(flagged ? VOCAB_FLAG_MARK : '');
    SpreadsheetApp.flush();

    return jsonOutput_({ ok: true, sheet: sheetName, row: row, flagged: flagged });
  } catch (err) {
    return jsonOutput_({ ok: false, error: err.message });
  } finally {
    lock.releaseLock();
  }
}

function jsonOutput_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function attachChunkAudioUrls(sheetName, chunks) {
  const folderId = VOCAB_AUDIO_FOLDERS && VOCAB_AUDIO_FOLDERS[sheetName];
  if (!folderId || !chunks || chunks.length === 0) return;

  const expectedPrefix =
    (VOCAB_AUDIO_PREFIXES && VOCAB_AUDIO_PREFIXES[sheetName]) || 'KR_';

  // ★ mp3ファイル一覧は毎回Driveを見に行かず、30分キャッシュする
  let files = null;
  const audioCache = CacheService.getScriptCache();
  const audioCacheKey = 'audioFiles_' + sheetName;
  try {
    const cached = audioCache.get(audioCacheKey);
    if (cached) files = JSON.parse(cached);
  } catch (err) {
    files = null;
  }
  if (!files) {
  files = [];
  try {
    const folder = DriveApp.getFolderById(String(folderId).trim());
    const iter = folder.getFiles();
    while (iter.hasNext()) {
      const file = iter.next();
      const name = file.getName();
      if (/\.mp3$/i.test(name)) {
        files.push({
          id: file.getId(),
          name: name
        });
      }
    }
    try {
      audioCache.put(audioCacheKey, JSON.stringify(files), 1800);
    } catch (err) {
      // キャッシュできなくても処理は続ける
    }
  } catch (err) {
    Logger.log('Audio folder error (' + sheetName + '): ' + err.message);
    return;
  }
  }

  chunks.forEach(function(chunk) {
    const matched = files.find(function(f) {
      if (!f.name.startsWith(expectedPrefix)) return false;
      const rangeMatch = f.name.match(/(\d+)\s*[〜～~-]\s*(\d+)/);
      if (!rangeMatch) return false;
      const fStart = Number(rangeMatch[1]);
      const fEnd = Number(rangeMatch[2]);
      return Math.abs(fStart - chunk.startRow) <= 2 && Math.abs(fEnd - chunk.endRow) <= 2;
    });

    if (matched) {
      chunk.audioId = matched.id;
      chunk.audioUrl = 'https://drive.google.com/uc?export=download&id=' + matched.id;
      chunk.audioFileName = matched.name;
    } else {
      chunk.audioId = '';
      chunk.audioUrl = '';
      chunk.audioFileName = '';
    }
  });
}
