import { programRow } from './program.js';
import { musicLesson } from './music-file-scope.js';
import { DOCUMENT_MIME_TYPES } from './document-format.js';

const numberFormat = new Intl.NumberFormat('ru', { maximumFractionDigits: 1 });
const fileTypes = '.pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const cleanupAge = 25 * 3600000;

function sizeLabel(bytes) {
  return bytes >= 1_000_000 ? numberFormat.format(bytes / 1_000_000) + ' МБ'
    : bytes >= 1000 ? numberFormat.format(bytes / 1000) + ' КБ' : bytes + ' Б';
}

export function createDocumentsView(store, escapeHtml, {academyId='',lessonHref=id=>'#lesson/'+id,onWorking=()=>{}}={}) {
  let root;
  let context;
  let documents = [];
  let working = false;
  let loaded = false;
  let loadError = '';
  let message = '';
  let usage, usageError='';
  let outstanding;
  let closed = false;
  const filter = { academy: academyId, lesson: '', name: '' };
  const musicContext=()=>Boolean(context&&(context.lesson?musicLesson(context.program,context.lesson):academyId));

  function showStatus(text) {
    message = text;
    const status = root?.querySelector('[data-document-status]');
    if (status) status.textContent = text;
  }

  function option(row, selected) {
    return '<option value="' + escapeHtml(row.id) + '"' + (row.id === selected ? ' selected' : '') +
      '>' + escapeHtml(row.title) + '</option>';
  }

  function renderLessonOptions() {
    const lessons = context.program.lessons.filter(row => {
      const module = programRow(context.program, 'module', row.parentId);
      return !filter.academy || module?.parentId === filter.academy;
    });
    if (!lessons.some(row => row.id === filter.lesson)) filter.lesson = '';
    const select = root.querySelector('[name="document-lesson"]');
    select.innerHTML = '<option value="">Все уроки</option>' + lessons.map(row => option(row, filter.lesson)).join('');
  }

  function documentButton(document, action, label) {
    return '<button class="button button-secondary" type="button" data-document-action="' + action + '" data-id="' +
      escapeHtml(document.id) + '" aria-label="' + escapeHtml(label + ': ' + document.name) + '"' +
      (working ? ' disabled' : '') + '>' + label + '</button>';
  }

  function listRow(document) {
    const lesson = programRow(context.program, 'lesson', document.lesson_id);
    const module = lesson && programRow(context.program, 'module', lesson.parentId);
    const academy = module && programRow(context.program, 'academy', module.parentId);
    const path = !context.lesson && lesson
      ? '<p>' + (academy ? escapeHtml(academy.title) + ' · ' : '') +
        '<a class="text-link" href="' + escapeHtml(lessonHref(lesson.id)) + '">' + escapeHtml(lesson.title) + '</a></p>'
      : '';
    let explanation = '';
    let actions = '';
    if (document.status === 'ready') {
      if (document.extension === 'pdf') actions += documentButton(document, 'view', 'Открыть PDF');
      else if (musicLesson(context.program,document.lesson_id) && ['mp3','wav','flac','png','jpg','jpeg'].includes(document.extension)) actions += documentButton(document, 'view', 'Открыть');
      actions += documentButton(document, 'download', 'Скачать');
      actions += documentButton(document, 'remove', 'Удалить');
    } else if (document.status === 'deleting') {
      explanation = '<p>Удаление не завершено.</p>';
      actions = documentButton(document, 'retry-remove', 'Повторить удаление');
    } else {
      const expired = Date.now() - Date.parse(document.created_at) >= cleanupAge;
      explanation = expired ? '<p>Срок возобновления истёк. Можно проверить запись или удалить её.</p>'
        : '<p>Загрузка не подтверждена. Чтобы продолжить, выберите на уроке тот же файл.</p>';
      actions = documentButton(document, 'verify', 'Проверить загрузку');
      if (expired) actions += documentButton(document, 'remove', 'Очистить');
    }
    return '<li><div><strong>' + escapeHtml(document.name) + '</strong><p>' +
      escapeHtml(document.extension.toUpperCase()) + ' · ' + sizeLabel(document.size_bytes) +
      '</p>' + path + explanation + '</div><div class="program-actions">' + actions + '</div></li>';
  }

  function renderList() {
    if (!root) return;
    const query = filter.name.trim().normalize('NFC').toLocaleLowerCase('ru');
    const rows = documents.filter(document => {
      if (context.lesson) return document.lesson_id === context.lesson;
      const lesson = programRow(context.program, 'lesson', document.lesson_id);
      const module = lesson && programRow(context.program, 'module', lesson.parentId);
      return (!filter.academy || module?.parentId === filter.academy) &&
        (!filter.lesson || document.lesson_id === filter.lesson) &&
        document.name.toLocaleLowerCase('ru').includes(query);
    }).sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at));
    const ready = rows.filter(document => document.status === 'ready');
    const pending = rows.filter(document => document.status !== 'ready');
    const list = root.querySelector('[data-document-list]');
    const error = loadError ? '<p class="notice">' + escapeHtml(loadError) + '</p>' : '';
    const empty = context.lesson ? 'К этому уроку ещё не прикреплены файлы.'
      : filter.academy || filter.lesson || query ? 'По заданным условиям документов нет.' : 'В библиотеке пока нет документов.';
    list.innerHTML = error + (ready.length ? '<ul class="entries document-items">' + ready.map(listRow).join('') + '</ul>' :
      '<p class="muted small">' + (loaded ? empty : loadError ? '' : 'Загрузка списка…') + '</p>') +
      (pending.length ? '<section class="section-gap"><h3>Незавершённые операции</h3><ul class="entries document-items">' +
        pending.map(listRow).join('') + '</ul></section>' : '');

    const quota=root.querySelector('[data-music-quota]');
    if(quota)quota.textContent=usageError||(!usage?'Оцениваем занятое место…':
      'Учтено '+sizeLabel(usage.usedBytes)+' из '+sizeLabel(usage.limitBytes)+' защитного предела.'+
      (usage.usedBytes>=usage.warningBytes?' Место заканчивается. Храните большие исходники локально.':'')+
      ' Это оценка приложения; фактическая квота — в Supabase.');
    const upload = root.querySelector('[data-document-upload]');
    if (upload) {
      for (const field of upload.elements) field.disabled = working || !loaded;
    }
  }

  async function refresh(afterChange = false) {
    if (closed || !root) return;
    if (outstanding) {
      await outstanding;
      if (!afterChange || closed || !root) return;
    }
    outstanding = (async () => {
      try {
        documents = await store.refresh();
        loaded = true;
        loadError = '';
        if(musicContext()){try{usage=await store.musicUsage();usageError='';}catch(error){usageError=error.message;}}
      } catch (error) {
        if (!closed) loadError = error.message;
      }
      if (!closed) renderList();
    })();
    try {
      await outstanding;
    } finally {
      outstanding = undefined;
    }
  }

  async function upload(event) {
    event.preventDefault();
    if (working) return;
    const form = event.target;
    const lesson = context.lesson;
    const files = Array.from(form.elements.file.files);
    if (!files.length) return;
    working = true;onWorking(true);
    renderList();
    const failures = [];
    let saved = 0;
    try {
      for (const file of files) {
        showStatus('Проверяем и загружаем: ' + file.name);
        try {
          await store.upload(lesson, file, percent => showStatus('Загрузка: ' + file.name + ' — ' + percent + '%'),{allowMusic:musicLesson(context.program,lesson)});
          saved++;
        } catch (error) {
          if (closed) return;
          failures.push(file.name + ' — ' + error.message);
        }
      }
      form.reset();
      showStatus((saved ? 'Сохранено в облаке: ' + saved + ' из ' + files.length + '. ' : '') + failures.join(' '));
      await refresh(true);
    } finally {
      working = false;onWorking(false);
      renderList();
    }
  }

  async function act(event) {
    const button = event.target.closest('[data-document-action]');
    if (!button || working) return;
    const document = documents.find(row => row.id === button.dataset.id);
    if (!document) return;
    const { documentAction: action } = button.dataset;
    if (action === 'remove' && !window.confirm('Удалить файл «' + document.name + '» из PLA?')) return;
    const popup = action === 'view' ? window.open('about:blank', '_blank') : null;
    if (action === 'view' && !popup) {
      showStatus('Браузер заблокировал вкладку с файлом. Разрешите всплывающие окна или нажмите «Скачать».');
      return;
    }
    if (popup) popup.opener = null;
    working = true;onWorking(true);
    renderList();
    try {
      if (action === 'view' || action === 'download') {
        showStatus('Получаем ссылку на файл…');
        const url = await store.signedUrl(document, action === 'download');
        if (popup) popup.location.replace(url);
        else {
          const link = window.document.createElement('a');
          link.href = url;
          link.rel = 'noreferrer';
          window.document.body.append(link);
          link.click();
          link.remove();
        }
        showStatus('');
      } else {
        if (action === 'verify') {
          await store.finalize(document.id);
          showStatus('Загрузка подтверждена. Документ доступен.');
        } else {
          await store.remove(document.id);
          showStatus('Документ удалён.');
        }
      }
    } catch (error) {
      if (popup) popup.close();
      if (!closed) showStatus(error.message);
    } finally {
      working = false;onWorking(false);
      if (action === 'verify' || action === 'remove' || action === 'retry-remove') await refresh(true);
      renderList();
    }
  }

  function mount(panel, program) {
    root = panel;
    if (!panel) return;
    context = { program, lesson: panel.dataset.lesson };
    if(academyId)filter.academy=academyId;
    else if (!context.lesson && !program.academies.some(row => row.id === filter.academy)) filter.academy = '';
    const allowMusic=musicContext();
    const types=allowMusic?Object.keys(DOCUMENT_MIME_TYPES).map(x=>'.'+x).join(','):fileTypes;
    const controls = context.lesson
      ? panel.dataset.upload === 'true' ? '<form class="controls" data-document-upload>' +
        '<div class="field"><label for="document-file">Прикрепить файлы</label>' +
        '<input id="document-file" name="file" type="file" required multiple accept="' + types + '" aria-describedby="document-formats">' +
        '<small id="document-formats">'+(allowMusic?'Word, PDF, MIDI, аудио, видео, изображения, таблицы и ZIP; до 50 МБ. Большие исходники храните отдельно.':'Word или PDF, до 50 МБ на файл.')+'</small></div>' +
        '<button class="button" type="submit">Загрузить</button></form>' : ''
      : '<div class="controls" aria-label="Фильтры библиотеки">' +
        (academyId?'':'<div class="field"><label for="document-academy">Академия</label><select id="document-academy" name="document-academy"><option value="">Все академии</option>' +
        program.academies.map(row => option(row, filter.academy)).join('') + '</select></div>') +
        '<div class="field"><label for="document-lesson">Урок</label><select id="document-lesson" name="document-lesson"></select></div>' +
        '<div class="field"><label for="document-name">Название файла</label><input id="document-name" name="document-name" type="search" value="' +
        escapeHtml(filter.name) + '"></div></div>';
    panel.innerHTML = controls + (allowMusic?'<p class="muted small" data-music-quota role="status"></p>':'') + '<p class="program-feedback document-status" data-document-status role="status"></p>' +
      '<div data-document-list></div>';
    if (!context.lesson) {
      renderLessonOptions();
      panel.addEventListener('input', event => {
        const name = event.target.name;
        if (name === 'document-name') filter.name = event.target.value;
        else if (name === 'document-lesson') filter.lesson = event.target.value;
        else if (name === 'document-academy') {
          filter.academy = event.target.value;
          filter.lesson = '';
          renderLessonOptions();
        }
        renderList();
      });
    }
    showStatus(message);
    panel.addEventListener('submit', upload);
    panel.addEventListener('click', act);
    renderList();
    refresh();
  }

  return {
    mount, refresh,
    isWriting:()=>working,
    hasPickedFiles:()=>Boolean(root?.querySelector('[data-document-upload] input[type=file]')?.files.length),
    close() {
      closed = true;
      root = undefined;
      documents = [];
      store.close();
    },
  };
}
