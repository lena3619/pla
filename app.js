import { startCloud } from './auth.js';
import { createDigestView } from './digest-view.js';
import { createCloudProgramStore } from './cloud-program.js';
import { createDocumentStore } from './cloud-documents.js';
import { createDocumentsView } from './documents-view.js';
import { createCloudStudyStore } from './cloud-study.js';
import { createStudyView } from './study-view.js';
import { createCloudScheduleStore } from './cloud-schedule.js';
import { createScheduleView } from './schedule-view.js';
import { createTransferStore } from './cloud-transfer.js';
import { createTransferView } from './transfer-view.js';
import { projectUrl } from './config.js';
import { MUSIC_ACADEMY_ID, MUSIC_MODULES, MUSIC_LESSONS } from './music-meta.js';
import { LESSON_TYPES, lessonPrompt, lessonSourcesText, programArchived, programRow, programRows } from './program.js';

const main = document.querySelector('#content');
const navigation = document.querySelector('#navigation');
const menu = document.querySelector('.menu-toggle');
const locationLabel = document.querySelector('#location-label');

const sections = {
  home: { label: 'Главная', icon: '⌂', render: home },
  academies: { label: 'Мои академии', icon: '▤', render: academies },
  schedule: { label: 'Расписание', icon: '▦', render: timetable },
  library: { label: 'Библиотека', icon: '▥', render: library },
  progress: { label: 'Прогресс', icon: '◔', render: progress },
  reviews: { label: 'Повторение', icon: '↻', render: repetition },
  settings: { label: 'Настройки', icon: '⚙', render: settings },
};

const lessonUrl = id => `#lesson/${id}`;
const refreshButton = document.querySelector('#refresh');
const cloudStatus = document.querySelector('#cloud-status');
let programStore;
let documentsView;
let studyView;
let scheduleView;
let transferView;
let digestView;
let cloudWrite = false;
const kindLabels = { academy: 'Академия', module: 'Модуль', lesson: 'Урок' };
const parentKinds = { module: 'academy', lesson: 'module' };
const htmlSymbols = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => htmlSymbols[char]);
let programData;
let programMessage = '';
let programSearch = '';
let openProgramBranches = new Set();

navigation.innerHTML = Object.entries(sections).map(([id, section]) => `
  <a class="nav-link" href="#${id}"><span class="nav-icon" aria-hidden="true">${section.icon}</span>${section.label}</a>
`).join('');

function heading(title, description) {
  return `<div class="page-head"><h1>${title}</h1><p>${description}</p></div>`;
}

function card(title, body, link = '') {
  return `<section class="card"><div class="card-head"><h2>${title}</h2>${link}</div>${body}</section>`;
}

function linkTo(id, label) {
  return `<a class="text-link" href="#${id}">${label} <span aria-hidden="true">→</span></a>`;
}

function entries(items, emptyText = 'Записей пока нет.') {
  return items.length ? `<ul class="entries">${items.join('')}</ul>` : `<p class="muted small">${emptyText}</p>`;
}

function home() {
  const academies = programRows(programData, 'academy');
  const ownedLessons = academies.flatMap(item => programRows(programData, 'module', item.id))
    .flatMap(item => programRows(programData, 'lesson', item.id));
  return `
    ${heading('Обзор обучения', 'Личная программа владельца.')}
    <div class="stack">
      <div class="grid dashboard-top">
        <section class="card hero" data-study="next"></section>
        ${card('Сегодня', '<div data-schedule="today"></div>', linkTo('schedule', 'Расписание'))}
      </div>
      <section class="card" data-digest-overview></section>
      <div class="metrics">
        <div class="metric"><strong>${academies.length}</strong><span>Активных академий</span></div>
        <div class="metric"><strong>${ownedLessons.length}</strong><span>Активных занятий</span></div>
      </div>
      <div class="grid">
        ${card('Очередь повторений', '<div data-study="review-summary"></div>', linkTo('reviews', 'Повторение'))}
        ${card('Учебные материалы', '<p class="muted">Документы всех уроков.</p>', linkTo('library', 'Библиотека'))}
      </div>
    </div>`;
}

function academies() {
  const active = programRows(programData, 'academy');
  return `${heading('Мои академии', 'Активных академий: ' + active.length)}
    ${programFeedback()}
    <div class="controls">
      <a class="button" href="#edit/academy/new">Создать академию</a>
      <a class="button button-secondary" href="#transfer">Импортировать программу</a>
    </div>
    ${active.length ? `<div class="field program-search">
      <label for="program-search">Поиск по названиям модулей и уроков</label>
      <input id="program-search" type="search" value="${escapeHtml(programSearch)}" placeholder="Например, договор перевозки">
    </div>
    <p data-program-search-status class="muted small" role="status" hidden></p>
    <section data-program-search-results aria-label="Результаты поиска" hidden></section>` : ''}
    <div data-program-tree><div class="stack">
      ${active.length ? active.map(ownAcademyCard).join('') : '<p class="muted">Активных академий пока нет.</p>'}
      ${archivePanel()}
    </div></div>`;
}

function updateProgramSearch() {
  const results = main.querySelector('[data-program-search-results]');
  if (!results) return;
  const status = main.querySelector('[data-program-search-status]');
  const normalize = value => value.toLocaleLowerCase('ru').replaceAll('ё', 'е');
  const terms = normalize(programSearch.trim()).split(/\s+/).filter(Boolean);
  main.querySelector('[data-program-tree]').hidden = terms.length > 0;
  status.hidden = results.hidden = !terms.length;
  if (!terms.length) {
    status.textContent = '';
    results.replaceChildren();
    return;
  }
  const matches = title => terms.every(term => normalize(title).includes(term));
  const found = [];
  for (const academy of programRows(programData, 'academy')) {
    for (const module of programRows(programData, 'module', academy.id)) {
      if (matches(module.title)) {
        found.push(`<li><div><button class="row-link program-module-link" type="button" data-show-module="${module.id}">${escapeHtml(module.title)}</button>
          <p>Модуль · ${escapeHtml(academy.title)}</p></div></li>`);
      }
      for (const lesson of programRows(programData, 'lesson', module.id)) {
        if (matches(lesson.title)) {
          found.push(`<li><div><a class="row-link" href="${lessonUrl(lesson.id)}">${escapeHtml(lesson.title)}</a>
            <p>${escapeHtml(academy.title)} · ${escapeHtml(module.title)}</p></div></li>`);
        }
      }
    }
  }
  status.textContent = found.length ? 'Найдено: ' + found.length : 'Совпадений нет. Попробуйте другое название.';
  results.innerHTML = found.length ? '<div class="card">' + entries(found) + '</div>' : '';
}

function showProgramModule(id) {
  const branch = main.querySelector(`details[data-program-branch="${CSS.escape(id)}"]`);
  if (!branch) return;
  programSearch = '';
  main.querySelector('#program-search').value = '';
  updateProgramSearch();
  branch.closest('details.program-academy').open = true;
  branch.open = true;
  const summary = branch.querySelector('summary');
  summary.focus({ preventScroll: true });
  summary.scrollIntoView({ block: 'nearest' });
}

function programFeedback() {
  const text = programMessage;
  return `<p id="program-feedback" class="program-feedback" role="status" tabindex="-1">${escapeHtml(text)}</p>`;
}

function newProgramLink(kind, parentId, label) {
  return `<a class="button button-secondary" href="#edit/${kind}/new/${parentId}">${label}</a>`;
}

function programButton(action, kind, row, label, disabled = false) {
  return `<button class="button button-secondary" type="button" data-program-action="${action}"
    data-kind="${kind}" data-id="${row.id}" aria-label="${escapeHtml(label + ': ' + row.title)}"${disabled ? ' disabled' : ''}>${label}</button>`;
}

function programActions(kind, row, index, total) {
  return `<div class="program-actions">
    <a class="text-link" href="#edit/${kind}/${row.id}" aria-label="${escapeHtml('Изменить: ' + row.title)}">Изменить</a>
    ${programButton('up', kind, row, 'Выше', index === 0)}
    ${programButton('down', kind, row, 'Ниже', index === total - 1)}
    ${programButton('archive', kind, row, 'В архив')}
  </div>`;
}

function ownAcademyCard(record, index, list) {
  const ownModules = programRows(programData, 'module', record.id);
  return `<details class="card module program-academy${record.id === MUSIC_ACADEMY_ID ? ' music-academy' : ''}" data-program-branch="${record.id}"${openProgramBranches.has(record.id) ? ' open' : ''}>
    <summary><h2>${escapeHtml(record.title)}</h2><span class="muted small">Модулей: ${ownModules.length}</span></summary>
    ${programActions('academy', record, index, list.length)}
    ${record.id === MUSIC_ACADEMY_ID ? '<div class="controls"><a class="button" href="./music.html">Открыть музыкальный кабинет</a></div>' : ''}
    <div class="stack section-gap">
      ${ownModules.map((module, moduleIndex) => {
        const ownLessons = programRows(programData, 'lesson', module.id);
        return `<details class="module program-module" data-program-branch="${module.id}"${openProgramBranches.has(module.id) ? ' open' : ''}>
          <summary><span>${record.id === MUSIC_ACADEMY_ID && Object.hasOwn(MUSIC_MODULES, module.id) ? `<span class="music-phase-label">${escapeHtml(MUSIC_MODULES[module.id].phase)}</span>` : ''}${escapeHtml(module.title)}</span><span class="muted small">Занятий: ${ownLessons.length}</span></summary>
          ${programActions('module', module, moduleIndex, ownModules.length)}
          ${entries(ownLessons.map((lesson, lessonIndex) => `<li>
            <div><a class="row-link" href="${lessonUrl(lesson.id)}">${escapeHtml(lesson.title)}</a>
            <p>${escapeHtml(lesson.type)} · ${lesson.minutes} мин</p>
            <p data-study="lesson-status" data-study-lesson="${escapeHtml(lesson.id)}"></p></div>
            ${programActions('lesson', lesson, lessonIndex, ownLessons.length)}
          </li>`), 'В модуле пока нет уроков.')}
          ${newProgramLink('lesson', module.id, 'Добавить урок')}
        </details>`;
      }).join('')}
    </div>
    <div class="controls">${newProgramLink('module', record.id, 'Добавить модуль')}</div>
  </details>`;
}

function archivePanel() {
  const rows = Object.entries({ academy: programData.academies, module: programData.modules, lesson: programData.lessons })
    .flatMap(([kind, items]) => items.filter(row => row.archivedAt).map(row => {
      const parent = parentKinds[kind];
      const parentRow = parent ? programRow(programData, parent, row.parentId) : null;
      const blocked = parent && programArchived(programData, parent, parentRow);
      return `<li><div>
        ${kind === 'lesson' ? `<a class="row-link" href="${lessonUrl(row.id)}">${escapeHtml(row.title)}</a>` : `<strong>${escapeHtml(row.title)}</strong>`}
        <p>${kindLabels[kind]}${parentRow ? ' · ' + escapeHtml(parentRow.title) : ''}</p>
        ${blocked ? '<p>Сначала восстановите родительскую запись.</p>' : ''}
      </div>${programButton('restore', kind, row, 'Восстановить', blocked)}</li>`;
    }));
  return rows.length ? `<details class="card module" data-program-branch="archive"${openProgramBranches.has('archive') ? ' open' : ''}>
    <summary>Архив программы <span class="muted small">Записей: ${rows.length}</span></summary>${entries(rows)}</details>` : '';
}

function findEditor(hash) {
  if (!programData) return null;
  const match = /^edit\/(academy|module|lesson)\/(new|[a-f0-9-]+)(?:\/([a-f0-9-]+))?$/.exec(hash);
  if (!match) return null;
  const [, kind, id, requestedParent] = match;
  const row = id === 'new' ? null : programRow(programData, kind, id);
  if (id !== 'new' && programArchived(programData, kind, row)) return null;
  const kindOfParent = parentKinds[kind];
  const parent = kindOfParent ? programRow(programData, kindOfParent, row?.parentId ?? requestedParent) : null;
  if (kindOfParent && programArchived(programData, kindOfParent, parent)) return null;
  return { kind, row, parent };
}

function programEditor({ kind, row, parent }) {
  const title = row ? 'Изменить запись' : 'Новая запись';
  return `
    <a class="breadcrumb" href="#academies">← К программе академии</a>
    ${heading(title, escapeHtml(kindLabels[kind] + (parent ? ' · ' + parent.title : '')))}
    ${programFeedback()}
    ${card(kindLabels[kind], `<form data-program-form="${kind}" data-id="${row?.id ?? ''}"
      data-parent="${parent?.id ?? ''}" data-version="${row?.version ?? ''}" data-revision="${programData.revision}" class="stack">
      <div class="field"><label for="program-title">Название</label>
        <input id="program-title" name="title" value="${escapeHtml(row?.title)}" required></div>
      ${kind === 'lesson' ? `<div class="controls">
        <div class="field"><label for="program-minutes">Длительность, мин</label>
          <input id="program-minutes" name="minutes" type="number" min="1" step="1" value="${row?.minutes ?? 60}" required></div>
        <div class="field"><label for="program-type">Вид занятия</label><select id="program-type" name="type">
          ${LESSON_TYPES.map(type => `<option${type === row?.type ? ' selected' : ''}>${type}</option>`).join('')}
        </select></div>
      </div>
      <div class="field"><label for="program-goal">Цель</label>
        <textarea id="program-goal" name="goal" rows="3">${escapeHtml(row?.goal)}</textarea></div>
      <div class="field"><label for="program-sources">Источники</label>
        <small id="source-format">Каждый источник с новой строки. Можно написать название, вставить ссылку или указать название и ссылку через |.</small>
        <textarea id="program-sources" name="sources" rows="4" aria-describedby="source-format">${escapeHtml(row && lessonSourcesText(row.sources))}</textarea></div>` : ''}
      <div class="program-actions"><button class="button" type="submit">Сохранить</button>
        <a class="text-link" href="#academies">Отмена</a></div>
      ${conflictPanel()}
    </form>`)}`;
}

function timetable() {
  return `${heading('Расписание', 'Разовые и еженедельные занятия.')}
    <p class="program-feedback study-status" data-schedule="feedback" role="status"></p>
    <div data-schedule="calendar"></div>`;
}

function library(referenceId = '') {
  if (referenceId) return `${heading('Справочник', 'Разделы учебной программы.')}
    <section class="card" data-reference="${escapeHtml(referenceId)}"></section>`;
  return `${heading('Библиотека', 'Учебные документы и справочник.')}
    <div class="stack">
      ${card('Документы', '<div data-documents></div>')}
      ${card('Справочник', '<div data-reference></div>')}
    </div>`;
}

function progress() {
  return `${heading('Прогресс', 'Пройденные занятия и результаты.')}
    ${card('Завершённость и результаты', '<div data-study="progress"></div>')}`;
}

function repetition() {
  return `${heading('Повторение', 'Очередь закрепления тем.')}
    <p class="program-feedback study-status" data-study="feedback" role="status"></p>
    <div class="stack" data-study="reviews"></div>`;
}

function settings() {
  return `${heading('Настройки', 'Учётная запись, часовой пояс и напоминания.')}
    <div class="grid">
      ${card('Аккаунт', '<p class="muted">Сеанс владельца активен.</p><button class="button" type="button" data-sign-out>Выйти</button>')}
      ${card('Часовой пояс и напоминания', '<p class="program-feedback study-status" data-schedule="feedback" role="status"></p><div data-schedule="settings"></div>')}
      ${card('Резервные копии', '<a class="button" href="#transfer">Импорт и резервные копии</a>')}
    </div>`;
}

function sourceList(lesson) {
  return entries(lesson.sources.map(({ label, url }) => `<li>${/^https?:\/\//i.test(url)
    ? `<a class="row-link" href="${escapeHtml(url)}" rel="noopener noreferrer">${escapeHtml(label)}</a>`
    : `<p>${escapeHtml(label)}</p>`}</li>`), 'Источники пока не добавлены.');
}

function lessonPromptText(lesson, errors = studyView?.latestErrors(lesson.id)) {
  const module = programRow(programData, 'module', lesson.parentId);
  const opsModule = module?.parentId === '37b4e14f-c687-8938-9845-b2e6e99c49f6' ? module.title : '';
  return lessonPrompt(lesson, errors, opsModule);
}

function promptEditor(lesson, locked) {
  return `<form${locked ? '' : ` data-prompt-form data-id="${lesson.id}" data-version="${lesson.version}" data-revision="${programData.revision}"`}>
    <div class="field"><label for="lesson-prompt">Текст запроса</label>
      <textarea id="lesson-prompt" name="prompt" rows="7"${locked ? ' readonly' : ''}>
${escapeHtml(lessonPromptText(lesson))}</textarea></div>
    ${locked ? '' : '<p class="muted small">Чтобы восстановить шаблон для текущей темы, очистите поле и сохраните.</p>'}
    <div class="program-actions section-gap">
      ${locked ? '' : '<button type="submit" class="button">Сохранить промпт</button>'}
      <button type="button" class="button button-secondary" data-copy-prompt>Копировать промпт</button>
    </div>
    <p id="prompt-status" class="program-feedback" role="status"></p>
    ${locked ? '' : conflictPanel()}
  </form>`;
}

function lessonPage(lesson) {
  const module = programRow(programData, 'module', lesson.parentId);
  const academy = programRow(programData, 'academy', module.parentId);
  const locked = programArchived(programData, 'lesson', lesson);
  const studyPanel = name => `<div data-study="${name}" data-study-lesson="${escapeHtml(lesson.id)}" data-locked="${locked}"></div>`;
  return `
    <a class="breadcrumb" href="#academies">← К программе академии</a>
    ${heading(escapeHtml(lesson.title), escapeHtml(`${academy.title} · ${module.title}${academy.id === MUSIC_ACADEMY_ID && Object.hasOwn(MUSIC_LESSONS, lesson.id) ? ' · ' + MUSIC_LESSONS[lesson.id].originalId : ''}`))}
    ${locked ? '<div class="notice">Урок или его программа в архиве. Для изменения восстановите запись из архива.</div>' : ''}
    <p class="program-feedback study-status" data-study="feedback" role="status"></p>
    <div class="grid lesson-columns">
      <div class="stack">
        ${card('О занятии', `<p>${escapeHtml(lesson.goal || 'Цель пока не указана.')}</p><div class="lesson-tags"><span class="tag">${escapeHtml(lesson.type)}</span><span class="tag">${lesson.minutes} мин</span></div>`,
          locked ? '' : linkTo('edit/lesson/' + lesson.id, 'Изменить урок'))}
        ${card('Промпт урока', promptEditor(lesson, locked) + (academy.id === MUSIC_ACADEMY_ID && Object.hasOwn(MUSIC_LESSONS, lesson.id) ? `<p class="section-gap"><a class="text-link" href="#reference/${MUSIC_LESSONS[lesson.id].moduleRef}">Запрос на Word и материалы модуля</a></p>` : ''))}
        ${card('Оценка занятия', studyPanel('evaluation'))}
        ${card('Заметки', studyPanel('notes'))}
      </div>
      <div class="stack">
        ${card('Источники', sourceList(lesson) + `<div data-reference-lesson="${escapeHtml(lesson.id)}"></div>`)}
        ${card('Материалы', `<div data-documents data-lesson="${escapeHtml(lesson.id)}" data-upload="${!locked}"></div>`)}
        ${card('История попыток', studyPanel('history'))}
      </div>
    </div>`;
}

function setMenu(open) {
  menu.setAttribute('aria-expanded', String(open));
  navigation.classList.toggle('is-open', open);
}

function renderRoute(moveFocus = false) {
  if (!programData) return;
  if (main.querySelector('[data-program-tree]')) {
    openProgramBranches = new Set(Array.from(main.querySelectorAll('details[data-program-branch][open]'),
      branch => branch.dataset.programBranch));
  }
  const search = main.querySelector('#program-search');
  const searchSelection = search && document.activeElement === search ? [search.selectionStart, search.selectionEnd] : null;
  const hash = window.location.hash.slice(1);
  const lesson = hash.startsWith('lesson/') ? programRow(programData, 'lesson', hash.slice('lesson/'.length)) : null;
  const editor = findEditor(hash);
  const transfer = hash === 'transfer';
  const digest = hash === 'digest' || hash === 'digest/cases';
  const referenceId = /^reference\/([0-9a-f-]{36})$/i.exec(hash)?.[1];
  const sectionId = transfer ? 'settings' : referenceId ? 'library' : Object.hasOwn(sections, hash) ? hash : editor ? 'academies' : 'home';
  const section = sections[sectionId];
  const active = lesson || editor ? 'academies' : sectionId;
  for (const link of navigation.querySelectorAll('a')) {
    if (link.getAttribute('href') === `#${active}`) {
      link.setAttribute('aria-current', lesson || editor ? 'location' : 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  }
  locationLabel.textContent = digest ? 'Дайджест академий' : lesson ? 'Мои академии / Урок' : section.label;
  document.title = `${digest ? 'Дайджест академий' : lesson ? lesson.title : section.label} | Личная юридическая академия`;
  main.innerHTML = lesson ? lessonPage(lesson) : editor ? programEditor(editor) : referenceId ? library(referenceId) : transfer
    ? '<a class="breadcrumb" href="#settings">← К настройкам</a>' + heading('Импорт и резервные копии', 'Перенос программы и сохранение данных PLA.') + '<div data-transfer></div>'
    : digest ? heading('Дайджест академий', 'Новости и кейсы для самостоятельной практики.') + '<div data-digest-page></div>'
    : section.render();
  const themedAcademy = lesson ? programRow(programData, 'module', lesson.parentId)?.parentId
    : editor?.kind === 'academy' ? editor.row?.id
    : editor?.kind === 'module' ? editor.parent?.id
    : editor?.kind === 'lesson' ? editor.parent?.parentId : null;
  main.classList.toggle('music-academy', themedAcademy === MUSIC_ACADEMY_ID);
  updateProgramSearch();
  if (searchSelection && !moveFocus) {
    const restored = main.querySelector('#program-search');
    restored?.focus({ preventScroll: true });
    restored?.setSelectionRange(...searchSelection);
  }
  documentsView?.mount(main.querySelector('[data-documents]'), programData);
  studyView?.mount(programData);
  scheduleView?.mount(programData);
  transferView?.mount();
  setMenu(false);
  if (moveFocus) {
    window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  }
  digestView?.mount();
}

menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') === 'false'));

document.querySelector('.skip-link').addEventListener('click', event => {
  event.preventDefault();
  main.focus();
});

navigation.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (link && link.hash === window.location.hash) {
    setMenu(false);
    main.focus();
  }
});

main.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || !programStore) return;
  if (button.dataset.showModule) showProgramModule(button.dataset.showModule);
  if (button.dataset.programAction) editProgramAction(button);
  if (button.hasAttribute('data-copy-prompt')) copyLessonPrompt();
  if (button.hasAttribute('data-sign-out')) auth.signOut();
  if (button.hasAttribute('data-use-latest')) useLatestVersion(button.closest('form'));
});

function programStatus(text) {
  programMessage = text;
  const status = document.querySelector('#program-feedback');
  if (status) status.textContent = text;
}

async function editProgramAction(button) {
  if (cloudWrite) return;
  const { programAction: action, kind, id } = button.dataset;
  const row = programRow(programData, kind, id);
  if (!row) return;
  if (action === 'archive' && !window.confirm(`Переместить «${row.title}» в архив? Связи сохранятся.`)) return;
  const store = programStore;
  setWriting(true);
  button.disabled = true;
  try {
    const revision = programData.revision;
    const snapshot = ['up', 'down'].includes(action)
      ? await store.move(kind, id, action === 'up' ? -1 : 1, revision)
      : await store.setArchived(kind, id, action === 'archive', revision);
    if (programStore !== store) return;
    programData = snapshot;
    cloudStatus.textContent = 'Сохранено в облаке';
    programStatus({ archive: 'Запись перемещена в архив.', restore: 'Запись восстановлена.' }[action] ?? 'Порядок сохранён.');
    renderRoute();
    const replacement = Array.from(main.querySelectorAll('[data-program-action]')).find(control =>
      control.dataset.id === id && control.dataset.programAction === action && !control.disabled);
    (replacement ?? document.querySelector('#program-feedback'))?.focus({ preventScroll: true });
  } catch (error) {
    if (programStore !== store) return;
    cloudStatus.textContent = 'Сохранение не подтверждено';
    if (error.code === '40001') {
      await updateProgram({ render: true, duringWrite: true });
      programStatus('Программа изменилась на другом устройстве. Проверьте новый порядок или архив и повторите действие.');
    } else programStatus(error.message);
  } finally {
    if (programStore === store) setWriting(false);
    button.disabled = false;
  }
}

async function copyLessonPrompt() {
  const field = document.querySelector('#lesson-prompt');
  const status = document.querySelector('#prompt-status');
  if (!field.value.trim()) {
    status.textContent = 'Введите текст промпта.';
    return;
  }
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(field.value);
      status.textContent = 'Промпт скопирован.';
      return;
    } catch {
      // Local HTML and some browsers require a selection for copying.
    }
  }
  field.focus();
  field.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    // Keep the selection for manual copying.
  }
  status.textContent = copied ? 'Промпт скопирован.' : 'Текст выделен. Скопируйте его командой браузера или Ctrl+C (на Mac — ⌘C).';
}

function setWriting(active) {
  cloudWrite = active;
  refreshButton.disabled = active;
  if (active) cloudStatus.textContent = 'Сохранение…';
}

function conflictPanel() {
  return `<div class="notice" data-conflict hidden>
    <p class="conflict" data-conflict-detail></p>
    <button class="button button-secondary" type="button" data-use-latest>Оставить мой вариант</button>
  </div>`;
}

function currentFormRow(form) {
  const kind = form.dataset.programForm ?? 'lesson';
  const row = form.dataset.id ? programRow(programData, kind, form.dataset.id) : null;
  return { kind, row, archived: form.dataset.id && programArchived(programData, kind, row) };
}

function describeConflict(form) {
  const { kind, row, archived } = currentFormRow(form);
  const panel = form.querySelector('[data-conflict]');
  panel.hidden = false;
  const lines = ['Открыта более свежая версия программы. Ваш текст остался в форме.'];
  if (archived) lines.push('Запись недоступна для изменения. Проверьте архив.');
  else if (row && form.hasAttribute('data-prompt-form')) lines.push('Текущий промпт в облаке:', lessonPromptText(row));
  else if (row) {
    lines.push('Текущее название в облаке: ' + row.title);
    if (kind === 'lesson') lines.push(`${row.type} · ${row.minutes} мин`, 'Цель: ' + row.goal, 'Источники:', lessonSourcesText(row.sources));
  }
  lines.push('Чтобы продолжить с вашими полями, нажмите «Оставить мой вариант», затем сохраните.');
  panel.querySelector('[data-conflict-detail]').textContent = lines.join('\n');
  panel.querySelector('[data-use-latest]').disabled = Boolean(archived);
}

function useLatestVersion(form) {
  const { row, archived } = currentFormRow(form);
  if (archived) return;
  form.dataset.revision = programData.revision;
  if (row) form.dataset.version = row.version;
  form.querySelector('[data-conflict]').hidden = true;
}

async function updateProgram({ render = false, quiet = false, duringWrite = false } = {}) {
  const store = programStore;
  if (!store || (cloudWrite && !duringWrite)) return false;
  documentsView?.refresh();
  studyView?.refresh();
  scheduleView?.refresh();
  transferView?.refresh();
  digestView?.refresh();
  if (!quiet && !studyView?.isWriting() && !scheduleView?.isWriting()) cloudStatus.textContent = 'Загрузка…';
  try {
    const snapshot = await store.refresh();
    if (programStore !== store) return false;
    const changed = snapshot.revision !== programData?.revision;
    programData = snapshot;
    const draft = main.querySelector('form[data-dirty="true"]');
    const programDraft = main.querySelector(':is(form[data-program-form], form[data-prompt-form])[data-dirty="true"]');
    const pickedFiles = main.querySelector('[data-document-upload] input[type="file"]')?.files.length;
    if ((render || changed) && !draft && !pickedFiles) renderRoute();
    else if (changed) {
      studyView?.syncProgram(snapshot);
      scheduleView?.syncProgram(snapshot);
    }
    if (!studyView?.isWriting() && !scheduleView?.isWriting()) {
      cloudStatus.textContent = programDraft && Number(programDraft.dataset.revision) !== snapshot.revision
        ? 'В облаке есть изменения. Черновик сохранён в форме.'
        : 'Данные из облака';
    }
    return true;
  } catch (error) {
    if (programStore !== store) return false;
    cloudStatus.textContent = error.message;
    return false;
  }
}

main.addEventListener('submit', async event => {
  const form = event.target;
  const isPrompt = form.hasAttribute('data-prompt-form');
  if (!isPrompt && !form.hasAttribute('data-program-form')) return;
  event.preventDefault();
  if (!programStore || cloudWrite) return;
  const store = programStore;
  const field = isPrompt ? document.querySelector('#lesson-prompt') : null;
  const status = isPrompt ? document.querySelector('#prompt-status') : document.querySelector('#program-feedback');
  const submit = form.querySelector('button[type="submit"]');
  const { programForm: kind, id, parent, version, revision } = form.dataset;
  const values = Object.fromEntries(new FormData(form));
  form.dataset.dirty = 'true';
  form.querySelector('[data-conflict]').hidden = true;
  setWriting(true);
  submit.disabled = true;
  try {
    const snapshot = isPrompt
      ? await store.savePrompt(id, field.value, Number(version), Number(revision))
      : await store.save(kind, { ...values, id: id || null, parentId: parent || null, version: Number(version) }, Number(revision));
    if (programStore !== store) return;
    programData = snapshot;
    cloudStatus.textContent = 'Сохранено в облаке';
    form.dataset.dirty = 'false';
    if (isPrompt) {
      const updated = programRow(programData, 'lesson', id);
      form.dataset.version = updated.version;
      form.dataset.revision = programData.revision;
      field.value = lessonPromptText(updated);
      status.textContent = 'Промпт сохранён в облаке.';
    } else if (form.isConnected) {
      programStatus('Программа сохранена в облаке.');
      window.location.hash = 'academies';
    }
  } catch (error) {
    if (programStore !== store) return;
    cloudStatus.textContent = 'Сохранение не подтверждено';
    status.textContent = error.message;
    if (error.code === '40001' && await updateProgram({ duringWrite: true })) describeConflict(form);
  } finally {
    if (programStore === store) setWriting(false);
    submit.disabled = false;
  }
});

main.addEventListener('input', event => {
  if (event.target.id === 'program-search') {
    programSearch = event.target.value;
    updateProgramSearch();
  }
  const form = event.target.closest('form[data-program-form], form[data-prompt-form]');
  if (form) form.dataset.dirty = 'true';
});

refreshButton.addEventListener('click', () => updateProgram({ render: true }));
window.addEventListener('hashchange', () => renderRoute(true));
window.addEventListener('online', () => updateProgram());
window.addEventListener('focus', () => updateProgram({ quiet: true }));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) updateProgram({ quiet: true });
});

const auth = startCloud({
  async open(client) {
    const store = createCloudProgramStore(client);
    programStore = store;
    programData = await store.refresh();
    digestView?.close();
    digestView = createDigestView(main, client, escapeHtml);
    documentsView?.close();
    documentsView = createDocumentsView(createDocumentStore(client, projectUrl), escapeHtml);
    studyView?.close();
    studyView = createStudyView(main, createCloudStudyStore(client), {
      escapeHtml, entries,
      reportCloud: text => { cloudStatus.textContent = text; },
      updatePrompt(id, errors) {
        const lesson = programRow(programData, 'lesson', id);
        const field = main.querySelector('#lesson-prompt');
        if (!lesson || !field || field.closest('form[data-dirty="true"]')) return;
        const prompt = lessonPromptText(lesson, errors);
        if (field.value !== prompt) field.value = prompt;
      },
    });
    scheduleView?.close();
    scheduleView = createScheduleView(main, document.querySelector('#schedule-banner'), createCloudScheduleStore(client), {
      escapeHtml, entries,
      reportCloud: text => { cloudStatus.textContent = text; },
    });
    transferView?.close();
    transferView = createTransferView(main, createTransferStore(client, projectUrl), {
      escapeHtml, program: () => programData,
      onChange: () => updateProgram({ render: true }),
    });
    cloudStatus.textContent = 'Данные из облака';
    renderRoute();
  },
  close() {
    digestView?.close();
    digestView = undefined;
    transferView?.close();
    transferView = undefined;
    scheduleView?.close();
    scheduleView = undefined;
    studyView?.close();
    studyView = undefined;
    documentsView?.close();
    documentsView = undefined;
    programStore = undefined;
    programData = undefined;
    programMessage = '';
    programSearch = '';
    openProgramBranches.clear();
    main.replaceChildren();
    document.title = 'Личная юридическая академия';
    locationLabel.textContent = 'Учебный кабинет';
    cloudStatus.textContent = '';
    setWriting(false);
  },
});
