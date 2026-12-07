import { programArchived, programRow, programRows } from './program.js';
import { activeLessons, currentReviews, displayDate, lessonResult, progressCounts, isPassed } from './study-model.js';

import { MUSIC_ACADEMY_ID } from './music-meta.js';

export function createStudyView(main, store, { escapeHtml: html, entries, reportCloud, updatePrompt, reviewAcademyId = '', lessonHref = id => '#lesson/' + id, onSnapshot = () => {}, onWorking = () => {} }) {
  const handlers = new AbortController();
  const markup = new WeakMap();
  let program;
  let snapshot;
  let readError = '';
  let working = false;
  let message = '';
  let route = '';
  let homeAcademy = '';
  let progressAcademy = '';

  const lessonOnPage = () => main.querySelector('[data-study="evaluation"]')?.dataset.studyLesson;
  const resultFor = lessonId => snapshot?.results[lessonId];
  const detailFor = lessonId => lessonId && snapshot?.lesson?.id === lessonId ? snapshot.lesson : null;
  const isMusic = lessonId => { const l=programRow(program,'lesson',lessonId); return l && programRow(program,'module',l.parentId)?.parentId===MUSIC_ACADEMY_ID; };
  const lessonLink = lesson => '<a class="row-link" href="' + html(lessonHref(lesson.id)) + '">' + html(lesson.title) + '</a>';
  const statusText = lessonId => lessonResult(resultFor(lessonId), snapshot.passingScore);

  function chooseAcademy(id, selected, includeAll) {
    const academies = programRows(program, 'academy');
    if (!academies.length || (!includeAll && academies.length === 1)) return '';
    return '<div class="field study-academy"><label for="' + id + '">Академия</label><select id="' + id +
      '" data-study-academy>' + (includeAll ? '<option value="">Все академии</option>' : '') +
      academies.map(academy => '<option value="' + html(academy.id) + '"' + (academy.id === selected ? ' selected' : '') +
        '>' + html(academy.title) + '</option>').join('') + '</select></div>';
  }

  function nextLesson() {
    const academies = programRows(program, 'academy');
    if (!academies.some(academy => academy.id === homeAcademy)) homeAcademy = academies[0]?.id ?? '';
    const rows = activeLessons(program, homeAcademy);
    const next = rows.find(row => !(isPassed(resultFor(row.lesson.id),snapshot.passingScore)));
    const text = next ? html(next.lesson.title) : rows.length ? 'Все занятия пройдены' : 'Добавьте первое занятие';
    return '<p class="overline">Следующее занятие</p>' + chooseAcademy('study-next-academy', homeAcademy, false) +
      '<h2>' + text + '</h2>' + (next
        ? '<p>' + html(next.module.title) + ' · ' + next.lesson.minutes + ' мин · ' + html(statusText(next.lesson.id)) +
          '</p><a class="button button-light" href="#lesson/' + html(next.lesson.id) + '">Открыть урок</a>'
        : '<a class="button button-light section-gap" href="#academies">Открыть программу</a>');
  }

  function reviewSummary() {
    const queue = currentReviews(activeLessons(program), snapshot);
    const overdue = queue.filter(row => row.group === 'overdue').length;
    const today = queue.filter(row => row.group === 'today').length;
    return queue.length ? '<p>Просрочено: <strong>' + overdue + '</strong> · Сегодня: <strong>' + today +
      '</strong> · Предстоит: <strong>' + (queue.length - overdue - today) + '</strong></p>'
      : '<p class="muted">В очереди нет активных повторений.</p>';
  }

  function progress() {
    const academies = programRows(program, 'academy');
    if (!academies.some(academy => academy.id === progressAcademy)) progressAcademy = '';
    const rows = activeLessons(program, progressAcademy);
    const counts = progressCounts(rows, snapshot);
    const percent = counts.lessons ? Math.round(100 * counts.passed / counts.lessons) : 0;
    const examPercent = counts.exams ? Math.round(100 * counts.passedExams / counts.exams) : 0;
    return chooseAcademy('study-progress-academy', progressAcademy, true) +
      '<div class="grid study-metrics">' +
      '<div class="metric"><strong>' + counts.passed + ' / ' + counts.lessons + '</strong><span>Занятия пройдены · ' + percent + '%</span></div>' +
      '<div class="metric"><strong>' + counts.passedExams + ' / ' + counts.exams + '</strong><span>Экзамены пройдены · ' + examPercent + '%</span></div>' +
      '</div><p class="muted section-gap">Проходной балл — ' + snapshot.passingScore + ' из 100.</p>' +
      entries(rows.map(({ lesson, academy, module }) => '<li><div>' + lessonLink(lesson) +
        '<p>' + html(academy.title) + ' · ' + html(module.title) + ' · ' + html(lesson.type) + '</p>' +
        '<p>' + html(statusText(lesson.id)) + '</p>' +
        (resultFor(lesson.id)?.errors ? '<p class="study-note">Ошибки: ' + html(resultFor(lesson.id).errors) + '</p>' : '') +
        '</div></li>'), 'В активной программе пока нет занятий.');
  }

  function formStart(action, lessonId, version = 0, reviewId = '') {
    return '<form class="stack study-form" data-study-form="' + action + '" data-lesson="' + html(lessonId) +
      '" data-version="' + version + '" data-study-revision="' + snapshot.revision + '" data-review="' + html(reviewId) + '">';
  }

  function formEnd(submitText) {
    return '<div class="program-actions"><button class="button" type="submit">' + submitText + '</button></div>' +
      '<p class="program-feedback study-status" data-study-status role="status"></p>' +
      '<div class="notice" data-study-conflict hidden><p data-study-conflict-text class="study-note"></p>' +
      '<button type="button" class="button button-secondary" data-study-latest></button></div></form>';
  }

  function scoreFields(id, lessonId) {
    return '<div class="field"><label for="study-score-' + id + '">Балл от 0 до 100</label>' +
      '<input id="study-score-' + id + '" name="score" type="number" min="0" max="100" step="1" required></div>' +
      '<div class="field"><label for="study-errors-' + id + '">Ошибки в попытке</label>' +
      '<textarea id="study-errors-' + id + '" name="errors" rows="2"></textarea></div>' +
      (isMusic(lessonId) ? '<div class="field"><label for="study-work-' + id + '">Практическая работа / ссылка / описание результата</label>' +
        '<textarea id="study-work-' + id + '" name="work" rows="3" maxlength="20000"></textarea></div>' +
        '<p class="muted small">Порог 80. Для зачёта практикума и экзамена обязательно описание выполненной работы.</p>' : '');
  }

  function evaluation(lessonId, locked) {
    return '<p><strong>' + html(statusText(lessonId)) + '</strong></p>' +
      (locked ? '' : formStart('attempt', lessonId) + scoreFields('lesson',lessonId) + formEnd('Сохранить оценку'));
  }

  function notes(lessonId, locked, record) {
    const text = record.note?.content ?? '';
    return locked ? '<p class="study-note">' + html(text || 'Заметок пока нет.') + '</p>'
      : formStart('note', lessonId, record.note?.version ?? 0) +
        '<div class="field"><label for="study-lesson-note">Заметки к уроку</label>' +
        '<textarea id="study-lesson-note" name="content" rows="4">\n' + html(text) + '</textarea></div>' +
        formEnd('Сохранить заметку');
  }

  function history(lessonId, record) {
    const attempts = entries(record.attempts.map(attempt => '<li><div><strong>' +
      (attempt.kind === 'review' ? (attempt.reviewStep ? 'Повторение ' + attempt.reviewStep + (isMusic(lessonId) ? '/7' : '/5') : 'Повторение из старого журнала') : 'Оценка занятия') +
      ' · ' + attempt.score + '/100</strong><p>' + (attempt.localDate === '0001-01-01' ? 'Дата в старом журнале отсутствует' : displayDate(attempt.localDate)) + '</p>' +
      (attempt.errors ? '<p class="study-note">Ошибки: ' + html(attempt.errors) + '</p>' : '') +
      (attempt.work ? '<p class="study-note">Работа: ' + html(attempt.work) + '</p>' : '') + '</div></li>'), 'Попыток пока нет.');
    if (!record.reviewPlan.length) return attempts;
    const paused = !(isPassed(resultFor(lessonId),snapshot.passingScore));
    const schedule = entries(record.reviewPlan.map(step => '<li><div><strong>Шаг ' + (step.musicInterval ?? step.step) + (step.musicInterval ? '/7' : '/5') + '</strong><p>' +
      displayDate(step.dueDate) + (step.retiredAt ? ' · Закрыт новым циклом' : step.completedAt ? ' · Завершён' : ' · Предстоит') +
      (step.dueDate !== step.initialDate ? ' · Первая дата ' + displayDate(step.initialDate) : '') +
      '</p></div></li>'));
    return attempts + '<details class="module section-gap"><summary>График повторений</summary>' +
      (paused ? '<p class="muted">Повторения приостановлены до проходной оценки.</p>' : '') + schedule + '</details>';
  }

  function reviewRow(review) {
    const id = html(review.id);
    const due = review.due_date < snapshot.today ? snapshot.today : review.due_date;
    const grade = formStart('review', review.lesson_id, review.version, review.id) +
      scoreFields(id,review.lesson_id) + formEnd('Сохранить результат');
    const move = formStart('move_review', review.lesson_id, review.version, review.id) +
      '<div class="field"><label for="study-date-' + id + '">Новая дата</label><input id="study-date-' + id + '" name="dueDate" type="date" min="' +
      html(snapshot.today) + '" value="' + html(due) + '" required></div>' + formEnd('Сохранить дату');
    return '<li><div class="study-review-row">' + lessonLink(review.lesson) + '<p>' + html(review.academy.title) +
      ' · Шаг ' + (review.music_interval ?? review.step) + (review.music_interval ? '/7' : '/5') + ' · ' + displayDate(review.due_date) + '</p>' +
      '<details class="module"><summary>Отметить результат</summary>' + grade + '</details>' +
      '<details class="module"><summary>Перенести</summary>' + move + '</details></div></li>';
  }

  function reviewGroups() {
    const queue = currentReviews(activeLessons(program,reviewAcademyId), snapshot);
    return [['overdue', 'Просрочено', 'Просроченных повторений нет.'],
      ['today', 'Сегодня', 'На сегодня повторений нет.'],
      ['future', 'Предстоит', 'Запланированных повторений нет.']]
      .map(([group, title, empty]) => '<section class="card"><div class="card-head"><h2>' + title + '</h2></div>' +
        entries(queue.filter(row => row.group === group).map(reviewRow), empty) + '</section>').join('');
  }

  function renderPanel(panel) {
    const type = panel.dataset.study;
    if (type === 'feedback') {
      panel.textContent = message;
      return;
    }
    if (panel.querySelector('form[data-dirty="true"]')) return;
    const { studyLesson: lessonId, locked } = panel.dataset;
    const detail = detailFor(lessonId);
    const needsDetail = type === 'notes' || type === 'history';
    let content = '';
    if (!snapshot || (needsDetail && !detail)) {
      const hint = readError || 'Загрузка оценок и повторений…';
      content = type === 'lesson-status' ? '' : '<p class="muted">' + html(hint) + '</p>';
    } else {
      switch (type) {
        case 'next': content = nextLesson(); break;
        case 'review-summary': content = reviewSummary(); break;
        case 'progress': content = progress(); break;
        case 'reviews': content = reviewGroups(); break;
        case 'lesson-status': content = html(statusText(lessonId)); break;
        case 'evaluation': content = evaluation(lessonId, locked === 'true'); break;
        case 'notes': content = notes(lessonId, locked === 'true', detail); break;
        case 'history': content = history(lessonId, detail); break;
      }
      if (readError && !['lesson-status', 'review-summary', 'history'].includes(type)) {
        content += '<p class="muted small">' + html(readError) + '</p>';
      }
    }
    if (markup.get(panel) !== content) {
      panel.innerHTML = content;
      markup.set(panel, content);
    }
  }

  function render() {
    for (const panel of main.querySelectorAll('[data-study]')) renderPanel(panel);
    const lessonId = lessonOnPage();
    if (snapshot && lessonId) updatePrompt(lessonId, resultFor(lessonId)?.errors ?? '');
  }

  function accept(data) {
    if (snapshot && data.revision < snapshot.revision) return;
    if (snapshot?.revision === data.revision && !data.lesson) data = { ...data, lesson: snapshot.lesson };
    snapshot = data;
    readError = '';
    onSnapshot(snapshot);
  }

  async function refresh() {
    if (!program || handlers.signal.aborted || !main.querySelector('[data-study]')) return;
    const lessonId = lessonOnPage();
    try {
      const data = await store.read(lessonId);
      if (handlers.signal.aborted || lessonId !== lessonOnPage()) return;
      accept(data);
    } catch (error) {
      if (handlers.signal.aborted || lessonId !== lessonOnPage()) return;
      readError = error.message;
    }
    render();
  }

  function formVersion(form) {
    const { studyForm: action, lesson, review } = form.dataset;
    if (programArchived(program, 'lesson', programRow(program, 'lesson', lesson))) return null;
    if (action === 'attempt') return 0;
    if (action === 'note') return detailFor(lesson)?.note?.version ?? 0;
    const queued = currentReviews(activeLessons(program), snapshot).find(row => row.id === review);
    return queued?.version ?? null;
  }

  function showConflict(form) {
    if (!form.isConnected) return;
    const version = formVersion(form);
    const { studyForm: action, lesson, review } = form.dataset;
    let detail = 'Введённый текст сохранён в форме.';
    if (version === null) detail += '\nЗапись сейчас недоступна для этого действия.';
    else if (action === 'note') detail += '\nЗаметка в облаке:\n' + (detailFor(lesson)?.note?.content || 'Заметки нет.');
    else if (action === 'attempt') detail += '\nТекущий результат: ' + statusText(lesson) + '.';
    else {
      const current = snapshot.reviews.find(row => row.id === review);
      detail += '\nТекущая дата: ' + displayDate(current.due_date) + '.';
    }
    const panel = form.querySelector('[data-study-conflict]');
    panel.hidden = false;
    panel.querySelector('[data-study-conflict-text]').textContent = detail;
    panel.querySelector('[data-study-latest]').textContent = version === null ? 'Показать актуальные данные' : 'Оставить мой вариант';
  }

  main.addEventListener('input', event => {
    const form = event.target.closest('[data-study-form]');
    if (form) form.dataset.dirty = 'true';
  }, { signal: handlers.signal });

  window.addEventListener('beforeunload', event => {
    if (main.querySelector('form[data-study-form][data-dirty="true"]')) {
      event.preventDefault();
      event.returnValue = true;
    }
  }, { signal: handlers.signal });

  main.addEventListener('change', event => {
    const select = event.target.closest('[data-study-academy]');
    if (!select) return;
    if (select.id === 'study-next-academy') homeAcademy = select.value;
    else progressAcademy = select.value;
    renderPanel(select.closest('[data-study]'));
    main.querySelector('#' + select.id)?.focus({ preventScroll: true });
  }, { signal: handlers.signal });

  main.addEventListener('click', event => {
    const button = event.target.closest('[data-study-latest]');
    if (!button || working || !snapshot) return;
    const form = button.closest('form');
    const version = formVersion(form);
    if (version === null) {
      form.dataset.dirty = 'false';
      markup.delete(form.closest('[data-study]'));
      render();
      return;
    }
    form.dataset.version = version;
    form.dataset.studyRevision = snapshot.revision;
    form.querySelector('[data-study-conflict]').hidden = true;
    form.querySelector('[data-study-status]').textContent = 'Нажмите кнопку сохранения, чтобы применить свой вариант.';
  }, { signal: handlers.signal });

  main.addEventListener('submit', async event => {
    const form = event.target.closest('[data-study-form]');
    if (!form) return;
    event.preventDefault();
    if (working || !snapshot) return;
    const { studyForm: action, lesson, version, studyRevision, review } = form.dataset;
    const fields = new FormData(form);
    const command = { action, lessonId: lesson };
    if (review) command.reviewId = review;
    if (action !== 'attempt') command.version = Number(version);
    if (action === 'attempt' || action === 'review') {
      command.score = Number(fields.get('score'));
      command.errors = fields.get('errors');
      if (isMusic(lesson)) command.work = String(fields.get('work') ?? '').trim();
      if (!fields.get('score') || !Number.isInteger(command.score) || command.score < 0 || command.score > 100) return;
    }
    if (action === 'note') command.content = fields.get('content');
    if (action === 'move_review') command.dueDate = fields.get('dueDate');

    const submit = form.querySelector('button[type="submit"]');
    const status = form.querySelector('[data-study-status]');
    form.dataset.dirty = 'true';
    form.querySelector('[data-study-conflict]').hidden = true;
    working = true;
    onWorking(true);
    submit.disabled = true;
    status.textContent = 'Сохранение…';
    reportCloud('Сохранение…');
    try {
      const data = await store.write(command, Number(studyRevision));
      if (handlers.signal.aborted) return;
      accept(data);
      form.reset();
      form.dataset.dirty = 'false';
      markup.delete(form.closest('[data-study]'));
      const savedMessage = { attempt: 'Оценка сохранена.', note: 'Заметка сохранена.', review: 'Результат повторения сохранён.',
        move_review: 'Дата повторения сохранена.' }[action];
      if (form.isConnected) message = savedMessage;
      status.textContent = savedMessage;
      reportCloud('Сохранено в облаке');
      render();
      if (lessonOnPage() && !detailFor(lessonOnPage())) refresh();
    } catch (error) {
      if (handlers.signal.aborted) return;
      status.textContent = error.message;
      reportCloud('Сохранение не подтверждено');
      if (error.code === '40001') {
        await refresh();
        if (!readError && snapshot?.revision === Number(studyRevision)) await refresh();
        if (snapshot && !readError) showConflict(form);
      }
    } finally {
      working = false;
      submit.disabled = false;
      onWorking(false);
    }
  }, { signal: handlers.signal });

  return {
    mount(nextProgram) {
      program = nextProgram;
      if (route !== window.location.hash) {
        route = window.location.hash;
        message = '';
      }
      render();
      refresh();
    },
    syncProgram(nextProgram) {
      program = nextProgram;
      render();
    },
    refresh,
    acceptSnapshot(data) { accept(data); },
    hasPending: () => Boolean(store.hasPending?.()),
    hasDraft: () => Boolean(main.querySelector('form[data-study-form][data-dirty="true"]')),
    isWriting: () => working,
    latestErrors(lessonId) { return resultFor(lessonId)?.errors ?? ''; },
    close() {
      handlers.abort();
      store.close();
      snapshot = undefined;
    },
  };
}
