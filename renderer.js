import * as pdfjsLib from 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.3.136/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.3.136/pdf.worker.min.mjs';

const DB_NAME = 'pdfQuoteFinderDB';
const DB_VERSION = 2;
const DOC_STORE = 'documents';
const FAV_STORE = 'favorites';

const state = {
  db: null,
  docs: [],
  favorites: [],
  selectedDocId: null,
  lastMode: 'global',
  lastQuery: '',
  results: [],
  manageMode: false,
  enabledDocIds: []
};

const pdfInput = document.getElementById('pdfInput');
const docList = document.getElementById('docList');
const globalSearchInput = document.getElementById('globalSearchInput');
const globalSearchBtn = document.getElementById('globalSearchBtn');
const docSearchInput = document.getElementById('docSearchInput');
const docSearchBtn = document.getElementById('docSearchBtn');
const refreshBtn = document.getElementById('refreshBtn');
const reindexBtn = document.getElementById('reindexBtn');
const showAllBtn = document.getElementById('showAllBtn');
const manageDocsBtn = document.getElementById('manageDocsBtn');
const clearDbBtn = document.getElementById('clearDbBtn');
const resultsContainer = document.getElementById('resultsContainer');
const resultsSummary = document.getElementById('resultsSummary');
const statusBar = document.getElementById('statusBar');
const docScopePill = document.getElementById('docScopePill');
const favoritesContainer = document.getElementById('favoritesContainer');

const contextModal = document.getElementById('contextModal');
const contextModalTitle = document.getElementById('contextModalTitle');
const contextModalMeta = document.getElementById('contextModalMeta');
const contextModalBody = document.getElementById('contextModalBody');
const closeContextModalBtn = document.getElementById('closeContextModalBtn');

function setStatus(message) {
  statusBar.textContent = message;
}

function escapeHtml(str = '') {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeRegExp(str = '') {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightText(text, query) {
  if (!query) return escapeHtml(text);
  const pattern = new RegExp(`(${escapeRegExp(query)})`, 'ig');
  return escapeHtml(text).replace(pattern, '<mark>$1</mark>');
}

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(DOC_STORE)) {
        db.createObjectStore(DOC_STORE, { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains(FAV_STORE)) {
        db.createObjectStore(FAV_STORE, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function tx(storeName, mode = 'readonly') {
  return state.db.transaction(storeName, mode).objectStore(storeName);
}

function getAllDocs() {
  return new Promise((resolve, reject) => {
    const request = tx(DOC_STORE).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

function putDoc(doc) {
  return new Promise((resolve, reject) => {
    const request = tx(DOC_STORE, 'readwrite').put(doc);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function clearDocs() {
  return new Promise((resolve, reject) => {
    const request = tx(DOC_STORE, 'readwrite').clear();
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function getAllFavorites() {
  return new Promise((resolve, reject) => {
    const request = tx(FAV_STORE).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

function putFavorite(item) {
  return new Promise((resolve, reject) => {
    const request = tx(FAV_STORE, 'readwrite').put(item);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function deleteFavorite(id) {
  return new Promise((resolve, reject) => {
    const request = tx(FAV_STORE, 'readwrite').delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function favoriteIdFor(result) {
  return `${result.docId}-${result.pageNum}-${result.sentence}`;
}

function isFavorited(result) {
  return state.favorites.some((item) => item.id === favoriteIdFor(result));
}

async function toggleFavorite(result) {
  const favId = favoriteIdFor(result);

  if (isFavorited(result)) {
    await deleteFavorite(favId);
    state.favorites = await getAllFavorites();
    setStatus('已取消收藏。');
  } else {
    await putFavorite({
      id: favId,
      docId: result.docId,
      docTitle: result.docTitle,
      pageNum: result.pageNum,
      sentence: result.sentence,
      paragraph: result.paragraph,
      savedAt: Date.now()
    });
    state.favorites = await getAllFavorites();
    setStatus('已收藏句子。');
  }

  renderFavorites();
  renderResults(state.results, state.lastQuery);
}

function renderFavorites() {
  if (!favoritesContainer) return;

  if (!state.favorites.length) {
    favoritesContainer.innerHTML = `
      <div class="empty-state">
        当前还没有收藏的句子。
      </div>
    `;
    return;
  }

  const sorted = [...state.favorites].sort((a, b) => b.savedAt - a.savedAt);

  favoritesContainer.innerHTML = sorted.map((item) => `
    <div class="favorite-card">
      <div class="result-topline">
        <div class="result-book">${escapeHtml(item.docTitle)}</div>
        <div class="page-tag">p. ${item.pageNum}</div>
      </div>
      <div class="sentence-text">${escapeHtml(item.sentence)}</div>
      <div class="favorite-actions">
        <button class="favorite-btn" data-fav-remove="${escapeHtml(item.id)}">取消收藏</button>
      </div>
    </div>
  `).join('');

  favoritesContainer.querySelectorAll('[data-fav-remove]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-fav-remove');
      await deleteFavorite(id);
      state.favorites = await getAllFavorites();
      renderFavorites();
      renderResults(state.results, state.lastQuery);
      setStatus('已取消收藏。');
    });
  });
}

function normalizeWhitespace(text = '') {
  return text
    .replace(/-\s*\n\s*/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[\u0000-\u001F]+/g, ' ')
    .trim();
}

function splitParagraphs(text = '') {
  const rough = text
    .replace(/\r/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .split(/\n\s*\n/)
    .map((p) => normalizeWhitespace(p))
    .filter(Boolean);

  if (rough.length > 0) return rough;

  return text
    .split(/(?<=[。！？.!?])\s{2,}|(?<=[;；])\s{2,}/)
    .map((p) => normalizeWhitespace(p))
    .filter(Boolean);
}

function splitSentences(paragraph = '') {
  const cleaned = normalizeWhitespace(paragraph);
  if (!cleaned) return [];

  const parts = cleaned.match(/[^。！？!?\.]+[。！？!?\.]?|[^。！？!?\.]+$/g) || [];
  return parts
    .map((s) => normalizeWhitespace(s))
    .filter((s) => s.length >= 8);
}

function getBestTitle(metadataTitle, filename) {
  const title = normalizeWhitespace(metadataTitle || '');
  if (title && title.toLowerCase() !== 'untitled') return title;
  return filename.replace(/\.pdf$/i, '');
}

async function extractPageText(pdf, pageNum) {
  const page = await pdf.getPage(pageNum);
  const textContent = await page.getTextContent();
  const lines = [];
  let currentLine = '';
  let lastY = null;

  for (const item of textContent.items) {
    const str = item.str || '';
    const y = item.transform ? item.transform[5] : null;

    if (lastY !== null && y !== null && Math.abs(y - lastY) > 4.5) {
      lines.push(currentLine);
      currentLine = '';
    }

    currentLine += (currentLine ? ' ' : '') + str;
    lastY = y;
  }

  if (currentLine) lines.push(currentLine);

  return lines.join('\n');
}

async function parsePdfFile(file) {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;
  const meta = await pdf.getMetadata().catch(() => ({ info: {} }));
  const title = getBestTitle(meta?.info?.Title, file.name);

  const pages = [];
  const sentenceIndex = [];

  for (let i = 1; i <= pdf.numPages; i++) {
    setStatus(`正在处理 ${title}，第 ${i} / ${pdf.numPages} 页`);
    const pageText = await extractPageText(pdf, i);
    const paragraphs = splitParagraphs(pageText);
    const pageRecord = { pageNum: i, text: pageText, paragraphs };
    pages.push(pageRecord);

    paragraphs.forEach((paragraph, pIndex) => {
      const sentences = splitSentences(paragraph);
      sentences.forEach((sentence, sIndex) => {
        sentenceIndex.push({
          id: `${i}-${pIndex}-${sIndex}-${Math.random().toString(36).slice(2, 8)}`,
          pageNum: i,
          paragraphIndex: pIndex,
          sentenceIndex: sIndex,
          sentence,
          paragraph
        });
      });
    });
  }

  return {
    id: crypto.randomUUID(),
    filename: file.name,
    title,
    pageCount: pdf.numPages,
    uploadedAt: Date.now(),
    pages,
    sentenceIndex
  };
}

function ensureEnabledDocsInitialized() {
  if (!state.enabledDocIds.length && state.docs.length) {
    state.enabledDocIds = state.docs.map((doc) => doc.id);
  }
}

function getEnabledDocs() {
  ensureEnabledDocsInitialized();
  return state.docs.filter((doc) => state.enabledDocIds.includes(doc.id));
}

function renderDocList() {
  docList.innerHTML = '';

  if (!state.docs.length) {
    docList.innerHTML =
      '<div class="empty-state" style="padding:20px; font-size:13px;">还没有已保存文档。</div>';
    return;
  }

  ensureEnabledDocsInitialized();

  const sorted = [...state.docs].sort((a, b) => b.uploadedAt - a.uploadedAt);

  sorted.forEach((doc) => {
    const enabled = state.enabledDocIds.includes(doc.id);

    const item = document.createElement('div');
    item.className = `doc-item ${state.selectedDocId === doc.id ? 'active' : ''} ${state.manageMode ? 'manage-active' : ''}`;

    item.innerHTML = `
      <div class="doc-item-row">
        ${state.manageMode ? `<input class="doc-check" type="checkbox" ${enabled ? 'checked' : ''} />` : ''}
        <div class="doc-main">
          <div class="doc-title">${escapeHtml(doc.title)}</div>
          <div class="doc-meta">
            <span>${doc.pageCount} 页</span>
            <span>${doc.sentenceIndex?.length || 0} 句</span>
            <span>${enabled ? '已启用' : '已停用'}</span>
          </div>
        </div>
      </div>
    `;

    if (state.manageMode) {
      const checkbox = item.querySelector('.doc-check');
      checkbox.addEventListener('click', async (e) => {
        e.stopPropagation();

        if (checkbox.checked) {
          if (!state.enabledDocIds.includes(doc.id)) {
            state.enabledDocIds.push(doc.id);
          }
        } else {
          state.enabledDocIds = state.enabledDocIds.filter((id) => id !== doc.id);

          if (state.selectedDocId === doc.id) {
            state.selectedDocId = null;
          }
        }

        renderDocList();
        updateScopePill();

        if (state.lastQuery) {
          if (state.lastMode === 'doc') {
            const selectedStillEnabled =
              state.selectedDocId && state.enabledDocIds.includes(state.selectedDocId);

            if (selectedStillEnabled) {
              searchWithinDoc(state.lastQuery);
            } else {
              renderResults([], state.lastQuery);
              setStatus('当前单文档范围已被取消勾选，请重新选择文档或使用全文搜索。');
            }
          } else {
            globalSearch(state.lastQuery);
          }
        } else {
          setStatus('文档启用状态已更新。');
        }
      });
    }

    item.addEventListener('click', () => {
      if (!state.enabledDocIds.includes(doc.id)) {
        setStatus('该文档当前未启用，请先在批量管理中勾选。');
        return;
      }

      state.selectedDocId = doc.id;
      renderDocList();
      updateScopePill();
      setStatus(`已选中文档：${doc.title}`);

      if (docSearchInput.value.trim()) {
        searchWithinDoc(docSearchInput.value.trim());
      }
    });

    docList.appendChild(item);
  });
}

function updateScopePill() {
  const doc = state.docs.find((d) => d.id === state.selectedDocId);
  const enabledCount = getEnabledDocs().length;

  if (doc && state.enabledDocIds.includes(doc.id)) {
    docScopePill.textContent = `当前范围：${doc.title} · 已启用 ${enabledCount} 篇`;
  } else {
    docScopePill.textContent = `当前范围：全部已启用文档 · ${enabledCount} 篇`;
  }
}

function rankSentence(sentence, query) {
  const text = sentence.toLowerCase();
  const q = query.toLowerCase();
  const matches = (text.match(new RegExp(escapeRegExp(q), 'ig')) || []).length;

  let score = matches * 20;
  if (text.startsWith(q)) score += 8;
  if (sentence.length <= 220) score += 4;
  if (/[;:：]/.test(sentence)) score += 1;

  return score;
}

function searchDocs(query, docs) {
  const results = [];

  docs.forEach((doc) => {
    (doc.sentenceIndex || []).forEach((item) => {
      if (item.sentence.toLowerCase().includes(query.toLowerCase())) {
        results.push({
          docId: doc.id,
          docTitle: doc.title,
          pageNum: item.pageNum,
          sentence: item.sentence,
          paragraph: item.paragraph,
          score: rankSentence(item.sentence, query)
        });
      }
    });
  });

  return results.sort((a, b) => b.score - a.score);
}

function buildParagraphWithFocus(paragraph, sentence) {
  const safeParagraph = escapeHtml(paragraph);
  const safeSentence = escapeHtml(sentence);

  if (!paragraph || !sentence) return safeParagraph;

  return safeParagraph.replaceAll(
    safeSentence,
    `<span class="focus-sentence">${safeSentence}</span>`
  );
}

function openContextModal(result) {
  if (!contextModal) return;

  contextModalTitle.textContent = '上下文段落';
  contextModalMeta.textContent = `${result.docTitle} · 第 ${result.pageNum} 页`;
  contextModalBody.innerHTML = buildParagraphWithFocus(result.paragraph, result.sentence);
  contextModal.classList.remove('hidden');
}

function closeContextModal() {
  if (!contextModal) return;
  contextModal.classList.add('hidden');
}

function renderResults(results, query) {
  state.results = results;

  if (resultsSummary) {
    if (query) {
      resultsSummary.textContent = `关键词 ${query} 共命中 ${results.length} 条句子。默认显示顶部结果，可在结果框内滚动查看更多。`;
    } else {
      resultsSummary.textContent = '当前还没有检索结果。';
    }
  }

  if (!results.length) {
    resultsContainer.innerHTML = `
      <div class="empty-state">
        没有找到结果。<br />
        你可以换一个词，或者确认 PDF 是否为可复制文字版。
      </div>
    `;
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'results-grid';

  results.forEach((result) => {
    const saved = isFavorited(result);

    const card = document.createElement('div');
    card.className = 'result-card';
    card.innerHTML = `
      <div class="result-topline">
        <div class="result-book">${escapeHtml(result.docTitle)}</div>
        <div class="page-tag">p. ${result.pageNum}</div>
      </div>
      <div class="sentence-text">${highlightText(result.sentence, query)}</div>
      <div class="result-actions">
        <button class="favorite-btn ${saved ? 'saved' : ''}">
          ${saved ? '已收藏' : '收藏'}
        </button>
      </div>
    `;

    const favoriteBtn = card.querySelector('.favorite-btn');

    favoriteBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await toggleFavorite(result);
    });

    card.addEventListener('click', () => {
      document.querySelectorAll('.result-card').forEach((el) => {
        el.classList.remove('selected');
      });
      card.classList.add('selected');
      openContextModal(result);
    });

    grid.appendChild(card);
  });

  resultsContainer.innerHTML = '';
  resultsContainer.appendChild(grid);

  const scrollWrap = document.getElementById('resultsScrollWrap');
  if (scrollWrap) {
    scrollWrap.scrollTop = 0;
  }
}

async function globalSearch(query) {
  if (!query) {
    setStatus('请输入要搜索的词语。');
    return;
  }

  const enabledDocs = getEnabledDocs();

  if (!enabledDocs.length) {
    setStatus('当前没有启用的文档，请先在批量管理中勾选至少一篇文档。');
    renderResults([], query);
    return;
  }

  setStatus(`正在全文检索：${query}`);
  state.lastMode = 'global';
  state.lastQuery = query;

  const results = searchDocs(query, enabledDocs);
  renderResults(results, query);

  setStatus(`全文检索完成，共找到 ${results.length} 条结果。`);
}

async function searchWithinDoc(query) {
  if (!query) {
    setStatus('请输入要搜索的词语。');
    return;
  }

  const doc = state.docs.find((d) => d.id === state.selectedDocId);

  if (!doc) {
    setStatus('请先在左侧选择一本文档。');
    return;
  }

  if (!state.enabledDocIds.includes(doc.id)) {
    setStatus('当前选中文档未启用，请先在批量管理中勾选。');
    return;
  }

  setStatus(`正在检索《${doc.title}》：${query}`);
  state.lastMode = 'doc';
  state.lastQuery = query;

  const results = searchDocs(query, [doc]);
  renderResults(results, query);

  setStatus(`《${doc.title}》检索完成，共找到 ${results.length} 条结果。`);
}

async function handleUpload(files) {
  const fileArray = [...files].slice(0, 18);
  if (!fileArray.length) return;

  setStatus(`开始上传并索引 ${fileArray.length} 个 PDF 文件。`);

  for (const file of fileArray) {
    try {
      const doc = await parsePdfFile(file);
      await putDoc(doc);
      state.docs = await getAllDocs();
      ensureEnabledDocsInitialized();

      if (!state.enabledDocIds.includes(doc.id)) {
        state.enabledDocIds.push(doc.id);
      }

      renderDocList();
      updateScopePill();
    } catch (error) {
      console.error(error);
      setStatus(`处理 ${file.name} 时发生错误，请确认它是可读取的 PDF。`);
    }
  }

  setStatus('上传和索引完成。你现在可以开始搜索。');
}

async function rebuildSelectedDoc() {
  const doc = state.docs.find((d) => d.id === state.selectedDocId);
  if (!doc) {
    setStatus('请先选择需要重建索引的文档。');
    return;
  }

  setStatus('这个版本中的重建索引按钮主要用于重新刷新界面。若要真正重建，请重新上传该 PDF。');
}

async function init() {
  state.db = await openDB();
  state.docs = await getAllDocs();
  state.favorites = await getAllFavorites();
  state.enabledDocIds = state.docs.map((doc) => doc.id);

  renderDocList();
  updateScopePill();
  renderFavorites();

  if (state.docs.length) {
    setStatus(`已载入 ${state.docs.length} 个已保存文档，并恢复收藏内容。`);
  } else {
    setStatus('准备就绪。请先上传 PDF 文档。');
  }
}

pdfInput.addEventListener('change', async (e) => {
  await handleUpload(e.target.files);
  pdfInput.value = '';
});

globalSearchBtn.addEventListener('click', () => {
  globalSearch(globalSearchInput.value.trim());
});

docSearchBtn.addEventListener('click', () => {
  searchWithinDoc(docSearchInput.value.trim());
});

refreshBtn.addEventListener('click', () => {
  if (!state.lastQuery) {
    setStatus('当前没有可刷新的搜索记录。');
    return;
  }

  if (state.lastMode === 'doc') {
    searchWithinDoc(state.lastQuery);
  } else {
    globalSearch(state.lastQuery);
  }
});

reindexBtn.addEventListener('click', rebuildSelectedDoc);

showAllBtn.addEventListener('click', () => {
  state.selectedDocId = null;
  renderDocList();
  updateScopePill();
  setStatus('已切换到全部已启用文档范围。');
});

manageDocsBtn.addEventListener('click', () => {
  state.manageMode = !state.manageMode;
  manageDocsBtn.textContent = state.manageMode ? '完成管理' : '批量管理';
  renderDocList();
  setStatus(state.manageMode ? '已进入批量管理模式。' : '已退出批量管理模式。');
});

clearDbBtn.addEventListener('click', async () => {
  const ok = confirm('确定要清空全部已保存的 PDF 索引数据吗？');
  if (!ok) return;

  await clearDocs();
  state.docs = [];
  state.selectedDocId = null;
  state.enabledDocIds = [];
  renderDocList();
  updateScopePill();

  resultsContainer.innerHTML = `
    <div class="empty-state">
      数据已清空。<br />
      请重新上传文档。
    </div>
  `;

  if (resultsSummary) {
    resultsSummary.textContent = '当前还没有检索结果。';
  }

  setStatus('全部数据已清空。');
});

globalSearchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    globalSearch(globalSearchInput.value.trim());
  }
});

docSearchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    searchWithinDoc(docSearchInput.value.trim());
  }
});

closeContextModalBtn?.addEventListener('click', closeContextModal);

contextModal?.addEventListener('click', (e) => {
  if (e.target === contextModal) {
    closeContextModal();
  }
});

init().catch((err) => {
  console.error(err);
  setStatus('初始化失败。请尝试使用最新版 Chrome 打开。');
});