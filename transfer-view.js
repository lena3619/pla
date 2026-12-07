import { GROUPS, loadTransfer, writeBackup } from './transfer-format.js';
import { MUSIC_ACADEMY_ID, MUSIC_CALCULATORS } from './music-meta.js';
import { mountMusicCalculators } from './music-tools.js';

const labels = {
  program: 'Записи программы', references: 'Разделы справочника', links: 'Связи со справочником', profile: 'Настройки',
  notes: 'Заметки', reviews: 'Повторения', attempts: 'Попытки', schedules: 'Занятия по расписанию', exceptions: 'Переносы и отмены',
  documents: 'Документы', sources: 'Источники импорта',
};
const referenceTags = new Set(['p','h3','h4','ul','ol','li','div','table','thead','tbody','tfoot','tr','th','td','a',
  'b','strong','em','i','br','details','summary','blockquote','span','code']);

function safeReference(nodes, html, depth = 0) {
  if (!Array.isArray(nodes) || depth > 25) return '';
  return nodes.map(node => {
    if (typeof node === 'string') return html(node);
    if (!node || typeof node !== 'object' || !referenceTags.has(node.t)) return '';
    const body = safeReference(node.c, html, depth + 1);
    if (node.t === 'a') {
      try {
        const url = new URL(node.href);
        if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
          return '<a href="' + html(url.href) + '" target="_blank" rel="noopener noreferrer">' + body + '</a>';
        }
      } catch {
        // Labels remain readable even when a restored link is invalid.
      }
      return body;
    }
    if (node.t === 'br') return '<br>';
    if (node.t === 'table') return '<div class="reference-table"><table>' + body + '</table></div>';
    return '<' + node.t + '>' + body + '</' + node.t + '>';
  }).join('');
}

export function createTransferView(main, store, { escapeHtml: html, program, onChange }) {
  const handlers = new AbortController();
  let selected;
  let preview;
  let backupVersion;
  let pending = [];
  let references;
  let referenceError = '';
  let busy = false;
  let message = '';
  let route = '';
  let request;
  let catalog;
  let fileInput;

  async function loadCatalog() {
    if (!catalog) {
      const response = await fetch(new URL('../data/ops-catalog.json', import.meta.url), { signal: handlers.signal });
      if (!response.ok) throw new Error('Проверенный справочник ОПСДиСД не загрузился.');
      catalog = await response.json();
    }
    return catalog;
  }

  function status(text) {
    message = text;
    const output = main.querySelector('[data-transfer-status]');
    if (output) output.textContent = text;
  }

  function counts(report) {
    const rows = GROUPS.filter(group => Object.values(report.counts[group] ?? {}).some(Boolean)).map(group => {
      const item = report.counts[group];
      return '<tr><th scope="row">' + labels[group] + '</th><td>' + item.new + '</td><td>' + item.same + '</td><td>' + item.conflicts + '</td></tr>';
    });
    return rows.length ? '<div class="reference-table"><table><thead><tr><th>Данные</th><th>Новые</th><th>Совпали</th>' +
      '<th>Конфликты</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>' : '<p>В файле нет записей для переноса.</p>';
  }

  function previewMarkup() {
    if (!selected || !preview) return '';
    const newCount = GROUPS.reduce((sum, group) => sum + (preview.counts[group]?.new ?? 0), 0);
    const storage = selected.data.documents.filter(row => preview.states['documents:' + row.id] === 'new')
      .reduce((sum, row) => sum + row.size_bytes, 0);
    const conflicts = preview.conflicts.map(item => '<li>' + html(labels[item.entity] + ' · ' + item.label) +
      (item.replaceable && selected.source === 'Резервная копия PLA'
        ? '<label><input type="checkbox" name="replacement" value="' + html(item.key) + '"' +
          (preview.version === backupVersion ? '' : ' disabled') + '> Применить версию из копии</label>'
        : '<span class="small muted"> · Сохранится текущая запись</span>') + '</li>');
    return '<section class="card section-gap"><h2>Предпросмотр: ' + html(selected.source) + '</h2>' + counts(preview) +
      (selected.data.program.length ? '<p>Состав программы — академии: ' + selected.data.program.filter(row => row.kind === 'academy').length +
        ', модули: ' + selected.data.program.filter(row => row.kind === 'module').length +
        ', занятия: ' + selected.data.program.filter(row => row.kind === 'lesson').length + ', экзамены: ' +
        selected.data.program.filter(row => row.lesson_type === 'Экзамен').length + '.</p>' : '') +
      '<p>Для новых документов потребуется ' + Intl.NumberFormat('ru', { maximumFractionDigits: 2 }).format(storage / 1000000) + ' МБ.</p>' +
      (selected.warnings.length ? '<details open><summary>Замечания (' + selected.warnings.length + ')</summary><ul>' +
        selected.warnings.map(warning => '<li>' + html(warning) + '</li>').join('') + '</ul></details>' : '') +
      (conflicts.length ? '<details open><summary>Конфликты (' + conflicts.length + ')</summary><p>PLA по умолчанию сохраняет текущие записи. ' +
        (selected.source === 'Резервная копия PLA' && preview.version !== backupVersion
          ? 'Чтобы выбрать замену, сначала скачайте полную копию текущих данных.' : '') +
        '</p><ul class="transfer-conflicts">' + conflicts.join('') + '</ul></details>' : '') +
      (newCount || (backupVersion === preview.version && preview.conflicts.some(item => item.replaceable))
        ? '<button type="button" class="button section-gap" data-transfer-action="apply">Подтвердить импорт</button>'
        : '<p class="muted">Новых записей для импорта нет.</p>') +
      '<button type="button" class="button button-secondary section-gap" data-transfer-action="recheck">Повторить предпросмотр</button></section>';
  }

  function renderTransfer() {
    const panel = main.querySelector('[data-transfer]');
    if (!panel) return;
    panel.innerHTML = '<section class="card stack"><div><h2>Импорт</h2>' +
      '<p>Выберите проверенный HTML ОПСДиСД или музыкальной академии, JSON ОПСДиСД либо ZIP-копию PLA. При первом переносе музыкальной академии можно выбрать одновременно её исходный HTML и JSON-журнал или полную JSON-копию. Для уже существующей музыкальной академии слияние старого журнала не поддерживается.</p></div>' +
      '<div class="field"><label for="transfer-files">Файлы для импорта</label><input id="transfer-files" type="file" accept=".html,.htm,.json,.zip" multiple></div>' +
      '<div class="program-actions"><button type="button" class="button" data-transfer-action="preview">Показать предпросмотр</button></div></section>' +
      '<section class="card section-gap"><h2>Резервная копия</h2><p>Копия включает программу, историю, расписание, справочник, настройки и файлы.</p>' +
      '<button type="button" class="button" data-transfer-action="backup">Скачать полную копию</button></section>' +
      '<p class="program-feedback" data-transfer-status role="status"></p>' + previewMarkup() +
      (pending.length ? '<section class="card section-gap"><h2>Незавершённый импорт</h2><p>Для продолжения снова выберите те же файлы.</p><ul>' +
        pending.map(job => '<li>' + html(new Date(job.updated_at).toLocaleString('ru')) + (job.can_clean
          ? ' <button class="button button-secondary" type="button" data-transfer-action="cleanup" data-id="' + html(job.id) + '">Очистить черновик</button>'
          : ' · Очистка доступна через 25 часов после последней попытки') + '</li>').join('') + '</ul></section>' : '');
    status(message);
    const renderedInput = panel.querySelector('#transfer-files');
    if (fileInput) renderedInput.replaceWith(fileInput);
    else fileInput = renderedInput;
    setBusy(busy);
  }

  function setBusy(value) {
    busy = value;
    for (const control of main.querySelectorAll('[data-transfer] [data-transfer-action]')) control.disabled = value;
  }

  function referenceLink(row) { return '<a class="row-link" href="#reference/' + html(row.id) + '">' + html(row.title) + '</a>'; }

  function renderReferences() {
    const panel = main.querySelector('[data-reference]');
    const lessonPanel = main.querySelector('[data-reference-lesson]');
    if (!references) {
      if (panel) panel.textContent = referenceError || 'Загрузка справочника…';
      return;
    }
    const active = references.references.filter(row => program().academies.some(academy => academy.id === row.academy_id && !academy.archivedAt));
    if (lessonPanel) {
      const ids = new Set(references.links.filter(row => row.lesson_id === lessonPanel.dataset.referenceLesson).map(row => row.reference_id));
      const linked = references.references.filter(row => ids.has(row.id));
      lessonPanel.innerHTML = linked.length ? '<ul class="entries">' + linked.map(row => '<li>' + referenceLink(row) + '</li>').join('') + '</ul>' : '';
    }
    if (!panel) return;
    const id = panel.dataset.reference;
    const selectedRef = references.references.find(row => row.id === id);
    const music = active.filter(row => row.academy_id === MUSIC_ACADEMY_ID);
    const other = active.filter(row => row.academy_id !== MUSIC_ACADEMY_ID);
    panel.classList.toggle('music-academy', selectedRef?.academy_id === MUSIC_ACADEMY_ID);
    panel.innerHTML = id ? '<a class="breadcrumb" href="#library">← К справочнику</a>' + (selectedRef
      ? '<h2>' + html(selectedRef.title) + '</h2><div class="reference-content">' + safeReference(selectedRef.blocks, html) + '</div>'
      : '<p>Раздел не найден.</p>') : active.length ?
      (other.length ? '<ul class="entries">' + other.map(row => '<li>' + referenceLink(row) + '</li>').join('') + '</ul>' : '') +
      (music.length ? '<details class="module music-academy music-reference-list"><summary>Музыкальная академия (' + music.length + ')</summary><ul class="entries">' +
        music.map(row => '<li>' + referenceLink(row) + '</li>').join('') + '</ul></details>' : '') : '<p class="muted">Разделы появятся после импорта программы.</p>';
    if (selectedRef?.academy_id === MUSIC_ACADEMY_ID && selectedRef.id === MUSIC_CALCULATORS) mountMusicCalculators(panel);
    if (selectedRef?.academy_id === MUSIC_ACADEMY_ID) {
      for (const code of panel.querySelectorAll('details > code')) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'button button-secondary music-copy'; button.textContent = 'Копировать запрос на Word';
        const status = document.createElement('p'); status.className = 'small muted'; status.setAttribute('role','status');
        button.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(code.textContent); status.textContent = 'Запрос скопирован.'; }
          catch { const range = document.createRange(); range.selectNodeContents(code); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); status.textContent = 'Текст выделен. Скопируйте вручную.'; }
        });
        code.after(button, status);
      }
    }
  }

  async function refresh() {
    if (main.querySelector('[data-reference], [data-reference-lesson]')) {
      request ??= store.references().finally(() => { request = undefined; });
      try {
        references = await request;
        referenceError = '';
      } catch (e) {
        referenceError = e.message;
      }
      if (!handlers.signal.aborted) renderReferences();
    }
  }

  async function createBackup() {
    let writable;
    let handle;
    try {
      if (typeof window.showSaveFilePicker === 'function') {
        try {
          handle = await window.showSaveFilePicker({ suggestedName: 'PLA-backup-' + new Date().toISOString().slice(0, 10) + '.zip',
            types: [{ description: 'Резервная копия PLA', accept: { 'application/zip': ['.zip'] } }], excludeAcceptAllOption: true });
        } catch (error) {
          if (error.name === 'AbortError') { status('Сохранение файла отменено.'); return; }
          if (!['SecurityError','NotAllowedError'].includes(error.name)) throw error;
        }
      }
      if (handle) writable = await handle.createWritable();
      status('Читаем данные для резервной копии…');
      const bundle = await store.export();
      const archive = await writeBackup(bundle, store.download, store.verifyVersion, writable, status);
      if (archive instanceof Blob) {
        const url = URL.createObjectURL(archive);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'PLA-backup-' + new Date().toISOString().slice(0, 10) + '.zip';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      backupVersion = bundle.version;
      status('Полная копия создана.');
    } catch (error) {
      await writable?.abort().catch(() => {});
      throw error;
    }
  }

  main.addEventListener('click', async event => {
    const button = event.target.closest('[data-transfer-action]');
    if (!button || busy) return;
    const action = button.dataset.transferAction;
    const files = Array.from(main.querySelector('#transfer-files')?.files ?? []);
    const replacements = Array.from(main.querySelectorAll('input[name="replacement"]:checked')).map(control => control.value).sort();
    if (action === 'cleanup' && !window.confirm('Очистить файлы незавершённого импорта?')) return;
    if (action === 'apply' && !window.confirm(replacements.length
      ? 'Импортировать новые данные и применить выбранные версии из копии?'
      : 'Импортировать проверенные записи? Текущие записи при конфликтах будут сохранены.')) return;
    setBusy(true);
    try {
      if (action === 'preview') {
        status('Проверяем файлы…');
        await selected?.close();
        selected = undefined;
        preview = undefined;
        selected = await loadTransfer(files, loadCatalog, program(), status);
        preview = await store.preview(selected.data);
        status('Предпросмотр готов.');
      } else if (action === 'recheck' && selected) {
        preview = await store.preview(selected.data);
        status('Предпросмотр обновлён.');
      } else if (action === 'backup') await createBackup();
      else if (action === 'cleanup') {
        await store.cleanup(button.dataset.id);
        status('Черновик очищен.');
      } else if (action === 'apply' && preview && selected) {
        const report = await store.apply(selected, preview.version, replacements, status);
        const added = GROUPS.reduce((sum, name) => sum + (report.counts[name]?.new ?? 0), 0);
        const conflicts = report.conflicts.length - report.replaced;
        status('Импорт завершён. Добавлено: ' + added + ', обновлено: ' + report.replaced +
          ', конфликтов сохранено без изменений: ' + conflicts + ', замечаний при проверке: ' + selected.warnings.length + '.');
        preview = await store.preview(selected.data);
        await onChange();
      }
    } catch (error) {
      if (!handlers.signal.aborted) status(error.message);
    } finally {
      if (!handlers.signal.aborted) {
        pending = await store.pending().catch(() => pending);
        setBusy(false);
        renderTransfer();
      }
    }
  }, { signal: handlers.signal });

  window.addEventListener('beforeunload', event => {
    if (!busy) return;
    event.preventDefault();
    event.returnValue = true;
  }, { signal: handlers.signal });

  return {
    mount() {
      if (route !== window.location.hash) {
        route = window.location.hash;
        if (!busy) status('');
      }
      renderTransfer();
      renderReferences();
      refresh();
      if (main.querySelector('[data-transfer]')) store.pending().then(value => {
        if (handlers.signal.aborted) return;
        pending = value;
        if (!busy && !main.querySelector('#transfer-files')?.files.length &&
            !main.querySelector('input[name="replacement"]:checked')) renderTransfer();
      }).catch(() => {});
    },
    refresh,
    close() {
      handlers.abort();
      store.close();
      selected?.close();
      selected = undefined;
      references = undefined;
    },
  };
}
