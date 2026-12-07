import { programRow, programRows } from './program.js';
import { activeLessons, displayDate } from './study-model.js';
import { addDays, eventsOnDay, LEAD_MINUTES, localParts, MAX_DURATION, overlappingEvents, remindersAt, SCHEDULE_KINDS, weekStart } from './schedule-model.js';

const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const zones = Array.from(new Set(['Europe/Moscow', 'UTC', 'Europe/Berlin',
  Intl.DateTimeFormat().resolvedOptions().timeZone, ...(Intl.supportedValuesOf?.('timeZone') ?? [])].filter(Boolean)));
const zoneNames = { 'Europe/Moscow': 'Москва', 'Europe/Berlin': 'Берлин', UTC: 'UTC' };
const zoneName = zone => zoneNames[zone] ?? zone;
const statusText = {
  create: 'Занятие добавлено.', move: 'Занятие перенесено.', cancel: 'Занятие отменено.', settings: 'Настройки сохранены.',
};

export function createScheduleView(main, banner, store, { escapeHtml: html, entries, reportCloud }) {
  const handlers = new AbortController();
  const markup = new WeakMap();
  let program;
  let snapshot;
  let covered = '';
  let viewDate = '';
  let mode = 'list';
  let editor;
  let route;
  let message = '';
  let readError = '';
  let bannerBody = '';
  let writing = false;

  function scope() {
    const calendar = Boolean(main.querySelector('[data-schedule="calendar"]'));
    return { p_date: calendar ? viewDate || null : null, p_calendar: calendar };
  }

  function option(value, label, selected) {
    return '<option value="' + html(value) + '"' + (value === selected ? ' selected' : '') + '>' + html(label) + '</option>';
  }

  function field(id, label, control) {
    return '<div class="field"><label for="' + id + '">' + label + '</label>' + control + '</div>';
  }

  function zoneSelect(id, selected) {
    return '<select id="' + id + '" name="zone" required>' + Array.from(new Set([...zones, selected]))
      .map(zone => option(zone, zoneName(zone), selected)).join('') + '</select>';
  }

  function lessonOptions(academy) {
    return '<option value="">Без привязки к уроку</option>' +
      activeLessons(program, academy).map(({ lesson, module }) => option(lesson.id, module.title + ' · ' + lesson.title, '')).join('');
  }

  function eventTitle(event) {
    return programRow(program, 'lesson', event.lesson_id)?.title ?? event.kind;
  }

  function lessonLink(id, title) {
    return id ? '<a class="text-link" href="#lesson/' + html(id) + '">' + html(title) + '</a>' : html(title);
  }

  function timing(event, showDate = true) {
    const { timeZone } = snapshot;
    const start = localParts(event.starts_at, timeZone);
    const end = localParts(event.ends_at, timeZone);
    return (showDate || start.date !== end.date ? displayDate(start.date) + ' ' : '') + start.time + ' — ' +
      (start.date === end.date ? '' : displayDate(end.date) + ' ') + end.time;
  }

  function detailText(event, overlap) {
    return (event.cancelled ? ' · Отменено' : '') + (overlap ? ' · Пересечение по времени' : '') +
      (event.adjusted ? ' · Время сдвинуто из-за перевода часов' : '');
  }

  function eventRow(event, overlap) {
    const academy = programRow(program, 'academy', event.academy_id)?.title ?? '';
    const key = html(event.occurrence_key);
    const duration = (Date.parse(event.ends_at) - Date.parse(event.starts_at)) / 60000;
    return '<li><div><strong>' + lessonLink(event.lesson_id, eventTitle(event)) + '</strong><p>' +
      html(timing(event)) + detailText(event, overlap) + '</p><p>' + html(academy) +
      (event.lesson_id ? ' · ' + html(event.kind) : '') + ' · ' + duration + ' мин' + (event.cadence === 'weekly' ? ' · Каждую неделю' : '') +
      (event.event_zone === snapshot.timeZone ? '' : ' · Зона занятия: ' + html(zoneName(event.event_zone))) + '</p></div>' +
      (event.cancelled ? '' : '<div class="program-actions"><button type="button" class="button button-secondary" data-schedule-action="move" data-key="' +
        key + '">Перенести</button><button type="button" class="button button-secondary" data-schedule-action="cancel" data-key="' +
        key + '">Отменить занятие</button></div>') + '</li>';
  }

  function calendarWeek(events, overlap) {
    return '<div class="week schedule-week">' + weekdays.map((weekday, index) => {
      const day = addDays(snapshot.weekStart, index);
      const items = eventsOnDay(events, day, snapshot.timeZone);
      return '<section class="week-day' + (day === snapshot.today ? ' schedule-today' : '') + '"><h3>' +
        weekday + ' ' + displayDate(day).slice(0, 5) + '</h3>' +
        (items.length ? '<ul class="schedule-week-items">' + items.map(event => '<li><span>' +
          html(timing(event, false)) + '</span><button type="button" class="schedule-event-button" data-schedule-action="detail" data-key="' +
          html(event.occurrence_key) + '">' + html(eventTitle(event)) + '</button><small>' +
          html(detailText(event, overlap.has(event.occurrence_key)).replace(/^ · /, '')) + '</small></li>').join('') + '</ul>'
          : '<p class="muted">Свободно</p>') + '</section>';
    }).join('') + '</div>';
  }

  function formStart(action, event) {
    return '<form class="stack" data-schedule-form="' + action + '" data-revision="' + snapshot.revision +
      '" data-version="' + (event?.version ?? snapshot.profileVersion) + '" data-key="' +
      html(event?.occurrence_key ?? '') + '" data-schedule-id="' + html(event?.schedule_id ?? '') +
      '" data-original-date="' + html(event?.original_date ?? '') + '">';
  }

  function formEnd(button, closeEditor) {
    return '<div class="program-actions"><button class="button" type="submit">' + button + '</button>' +
      (closeEditor ? '<button class="button button-secondary" type="button" data-schedule-action="close">Закрыть</button>' : '') +
      '</div><p class="program-feedback study-status" data-schedule-status role="status"></p>' +
      '<div class="notice" data-schedule-conflict hidden><p data-schedule-conflict-text></p>' +
      '<button class="button button-secondary" type="button" data-schedule-action="latest"></button></div></form>';
  }

  function timeInputs(prefix, date, time, zone) {
    return '<div class="controls">' +
      field(prefix + '-date', 'Дата занятия', '<input id="' + prefix + '-date" name="date" type="date" min="0001-02-01" max="9999-11-30" required value="' + html(date) + '">') +
      field(prefix + '-time', 'Время занятия', '<input id="' + prefix + '-time" name="time" type="time" required value="' + html(time) + '">') +
      field(prefix + '-zone', 'Часовой пояс занятия', zoneSelect(prefix + '-zone', zone)) + '</div>';
  }

  function editorMarkup(events) {
    if (!editor) return '';
    if (editor.action === 'move') {
      const event = events.find(item => item.occurrence_key === editor.key && !item.cancelled);
      if (!event) return '';
      const current = localParts(event.starts_at, event.event_zone);
      return '<section class="card section-gap"><h2>Перенос занятия</h2><p>' + html(eventTitle(event)) + '</p>' +
        formStart('move', event) + timeInputs('schedule-move', current.date, current.time, event.event_zone) +
        formEnd('Сохранить перенос', true) + '</section>';
    }
    const academies = programRows(program, 'academy');
    if (!academies.length) return '';
    const firstAcademy = academies[0].id;
    const day = viewDate || snapshot.today;
    return '<section class="card section-gap"><h2>Новое занятие</h2>' + formStart('create') +
      '<div class="controls">' +
      field('schedule-academy', 'Академия', '<select id="schedule-academy" name="academyId" required>' +
        academies.map(academy => option(academy.id, academy.title, firstAcademy)).join('') + '</select>') +
      field('schedule-lesson', 'Урок', '<select id="schedule-lesson" name="lessonId">' + lessonOptions(firstAcademy) + '</select>') +
      field('schedule-kind', 'Вид занятия', '<select id="schedule-kind" name="kind">' +
        SCHEDULE_KINDS.map(kind => option(kind, kind, 'Урок')).join('') + '</select>') + '</div>' +
      timeInputs('schedule-new', day, '09:00', snapshot.timeZone) + '<div class="controls">' +
      field('schedule-duration', 'Длительность, мин', '<input id="schedule-duration" name="duration" type="number" required min="1" max="' +
        MAX_DURATION + '" step="1" value="60">') +
      field('schedule-cadence', 'Повтор', '<select id="schedule-cadence" name="cadence">' +
        option('once', 'Разовое', 'once') + option('weekly', 'Каждую неделю', 'once') + '</select>') +
      '</div>' + formEnd('Сохранить занятие', true) + '</section>';
  }

  function calendar() {
    const ready = covered === JSON.stringify(scope());
    const events = ready ? snapshot.events : [];
    const start = ready ? snapshot.weekStart : weekStart(viewDate || snapshot.today);
    const overlap = overlappingEvents(events);
    const hasAcademies = programRows(program, 'academy').length > 0;
    return '<section class="card"><div class="card-head"><h2>Занятия</h2>' +
      (hasAcademies ? '<button type="button" class="button" data-schedule-action="create">Добавить занятие</button>'
        : '<a class="text-link" href="#academies">Сначала создайте академию</a>') + '</div>' +
      '<div class="program-actions"><button type="button" class="button button-secondary" data-schedule-action="prev">Предыдущая неделя</button>' +
      '<button type="button" class="button button-secondary" data-schedule-action="today">Текущая неделя</button>' +
      '<button type="button" class="button button-secondary" data-schedule-action="next">Следующая неделя</button></div>' +
      '<div class="controls">' + field('schedule-week-date', 'Дата недели', '<input id="schedule-week-date" type="date" data-schedule-date min="0001-02-01" max="9999-11-30" value="' +
        html(viewDate || snapshot.today) + '">') +
      field('schedule-mode', 'Вид расписания', '<select id="schedule-mode" data-schedule-mode>' +
        option('list', 'Список', mode) + option('week', 'Неделя', mode) + '</select>') + '</div>' +
      '<p class="muted">' + displayDate(start) + ' — ' + displayDate(addDays(start, 6)) + ' · ' + html(zoneName(snapshot.timeZone)) + '</p>' +
      (ready ? mode === 'list' ? entries(events.map(event => eventRow(event, overlap.has(event.occurrence_key))), 'На этой неделе занятий нет.')
        : calendarWeek(events, overlap) : '<p class="muted">Загрузка недели…</p>') + '</section>' + editorMarkup(events);
  }

  function today() {
    const planned = eventsOnDay(snapshot.agenda, snapshot.today, snapshot.timeZone).map(event => ({
      at: event.starts_at, title: lessonLink(event.lesson_id, eventTitle(event)), time: timing(event, false),
    }));
    const reviews = snapshot.reviewReminders.flatMap(item => {
      const at = localParts(item.starts_at, snapshot.timeZone);
      const lesson = programRow(program, 'lesson', item.lesson_id);
      return at.date === snapshot.today && lesson ? [{ at: item.starts_at,
        title: 'Повторение · ' + lessonLink(lesson.id, lesson.title), time: at.time }] : [];
    });
    return entries([...planned, ...reviews].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
      .map(item => '<li><div><strong>' + item.title + '</strong><p>' + html(item.time) + '</p></div></li>'),
    'Сегодня занятий и повторений нет.');
  }

  function preferences() {
    return formStart('settings') + field('calendar-profile-zone', 'Часовой пояс', zoneSelect('calendar-profile-zone', snapshot.timeZone)) +
      field('calendar-lead', 'Напоминать заранее', '<select id="calendar-lead" name="lead">' +
        LEAD_MINUTES.map(value => option(value, value + ' мин', snapshot.reminderMinutes)).join('') + '</select>') +
      '<p class="muted small">Напоминания видны внутри открытого PLA.</p>' + formEnd('Сохранить настройки', false);
  }

  function updateBanner() {
    const items = snapshot ? remindersAt(snapshot, Date.now()) : [];
    const body = items.length ? '<details open><summary>Напоминания (' + items.length + ')</summary>' +
      entries(items.map(item => {
        const title = item.event ? eventTitle(item.event) : programRow(program, 'lesson', item.lessonId)?.title ?? 'Повторение';
        const at = localParts(item.at, snapshot.timeZone);
        return '<li><div><strong>' + html(item.label) + ' · ' + lessonLink(item.lessonId, title) + '</strong><p>' +
          html(displayDate(at.date) + ' ' + at.time) + '</p></div></li>';
      })) + '</details>' : '';
    if (body !== bannerBody) {
      const expanded = banner.querySelector('details')?.open ?? true;
      banner.innerHTML = body;
      if (body) banner.querySelector('details').open = expanded;
      bannerBody = body;
    }
    banner.hidden = !body;
  }

  function render() {
    for (const panel of main.querySelectorAll('[data-schedule]')) {
      const type = panel.dataset.schedule;
      if (type === 'feedback') {
        panel.textContent = message;
        continue;
      }
      if (panel.querySelector('form[data-dirty="true"]')) continue;
      const error = readError ? '<p class="notice">' + html(readError) + '</p>' : '';
      let content = error;
      if (!snapshot && !error) content = '<p class="muted">Загрузка расписания…</p>';
      if (snapshot) {
        if (type === 'calendar') content += calendar();
        if (type === 'today') content += today();
        if (type === 'settings') content += preferences();
      }
      if (markup.get(panel) !== content) {
        panel.innerHTML = content;
        markup.set(panel, content);
      }
    }
    updateBanner();
  }

  function accept(data, key) {
    if (snapshot && data.revision < snapshot.revision) return;
    snapshot = data;
    covered = key;
    readError = '';
  }

  async function refresh() {
    if (!program || handlers.signal.aborted) return;
    const range = scope();
    const key = JSON.stringify(range);
    try {
      const data = await store.read(range);
      if (handlers.signal.aborted || key !== JSON.stringify(scope())) return;
      accept(data, key);
    } catch (error) {
      if (handlers.signal.aborted || key !== JSON.stringify(scope())) return;
      readError = error.message;
    }
    render();
  }

  function allowEditorChange() {
    const draft = main.querySelector('form[data-schedule-form][data-dirty="true"]');
    if (draft && !window.confirm('Закрыть форму с несохранёнными изменениями?')) return false;
    if (draft) draft.dataset.dirty = 'false';
    return true;
  }

  function changeWeek(date) {
    if (!allowEditorChange()) return;
    viewDate = date;
    editor = undefined;
    render();
    refresh();
  }

  function currentEvent(key) {
    return snapshot?.events.find(event => event.occurrence_key === key && !event.cancelled);
  }

  function conflict(form) {
    if (!form?.isConnected) return;
    const action = form.dataset.scheduleForm;
    const event = currentEvent(form.dataset.key);
    const panel = form.querySelector('[data-schedule-conflict]');
    const text = panel.querySelector('[data-schedule-conflict-text]');
    let current = 'Введённые данные остались в форме.';
    if (action === 'settings') current += ' Сейчас в облаке: ' + zoneName(snapshot.timeZone) + ', напоминание за ' + snapshot.reminderMinutes + ' мин.';
    if (action === 'move') current += event ? ' Текущее время: ' + timing(event) + '.' : ' Занятие отменено или перемещено в другую неделю.';
    text.textContent = current;
    panel.querySelector('button').textContent = action === 'move' && !event ? 'Закрыть форму и обновить' : 'Оставить мой вариант';
    panel.hidden = false;
  }

  async function commit(command, revision, form) {
    if (writing) return;
    const formStatus = form?.querySelector('[data-schedule-status]');
    const submit = form?.querySelector('[type="submit"]');
    if (form) {
      form.dataset.dirty = 'true';
      form.querySelector('[data-schedule-conflict]').hidden = true;
      submit.disabled = true;
      formStatus.textContent = 'Сохранение…';
    }
    writing = true;
    reportCloud('Сохранение…');
    const range = scope();
    try {
      const result = await store.write(command, revision, range);
      if (handlers.signal.aborted) return;
      if (form) {
        form.dataset.dirty = 'false';
        markup.delete(form.closest('[data-schedule]'));
      }
      const stillHere = JSON.stringify(range) === JSON.stringify(scope());
      if (stillHere && result.changedDate) viewDate = result.changedDate;
      if (stillHere) {
        editor = undefined;
        message = statusText[command.action];
        accept(result, JSON.stringify(scope()));
      } else refresh();
      reportCloud('Сохранено в облаке');
      render();
      if (command.action === 'settings') reportCloud('Настройки сохранены');
    } catch (error) {
      if (handlers.signal.aborted) return;
      if (formStatus) formStatus.textContent = error.message;
      else message = error.message;
      reportCloud('Сохранение не подтверждено');
      if (error.code === '40001') {
        await refresh();
        if (!readError && snapshot?.revision === revision) await refresh();
        if (snapshot && !readError) conflict(form);
      }
      render();
    } finally {
      writing = false;
      if (submit) submit.disabled = false;
    }
  }

  main.addEventListener('input', event => {
    const form = event.target.closest('[data-schedule-form]');
    if (form) form.dataset.dirty = 'true';
  }, { signal: handlers.signal });

  main.addEventListener('change', event => {
    const target = event.target;
    if (target.id === 'schedule-academy') target.form.elements.lessonId.innerHTML = lessonOptions(target.value);
    if (target.hasAttribute('data-schedule-mode')) {
      if (!allowEditorChange()) {
        target.value = mode;
        return;
      }
      mode = target.value;
      editor = undefined;
      render();
      main.querySelector('#schedule-mode')?.focus();
    }
    if (target.hasAttribute('data-schedule-date') && target.value && target.validity.valid) {
      changeWeek(target.value);
      if (target.isConnected) target.value = viewDate || snapshot.today;
    }
  }, { signal: handlers.signal });

  main.addEventListener('click', event => {
    const button = event.target.closest('[data-schedule-action]');
    if (!button || !snapshot || writing) return;
    const action = button.dataset.scheduleAction;
    const item = snapshot.events.find(row => row.occurrence_key === button.dataset.key);
    if (action === 'latest') {
      const form = button.closest('form');
      const type = form.dataset.scheduleForm;
      const current = currentEvent(form.dataset.key);
      if (type === 'move' && !current) {
        form.dataset.dirty = 'false';
        editor = undefined;
        render();
        return;
      }
      form.dataset.revision = snapshot.revision;
      form.dataset.version = type === 'settings' ? snapshot.profileVersion : current?.version ?? 0;
      form.querySelector('[data-schedule-conflict]').hidden = true;
      form.querySelector('[data-schedule-status]').textContent = 'Нажмите кнопку сохранения, чтобы применить свой вариант.';
      return;
    }
    if (action === 'cancel') {
      if (item && !item.cancelled && window.confirm('Отменить это занятие?') && allowEditorChange()) {
        commit({ action, scheduleId: item.schedule_id, originalDate: item.original_date, version: item.version }, snapshot.revision);
      }
      return;
    }
    if (action === 'prev' || action === 'next' || action === 'today') {
      changeWeek(action === 'today' ? '' : addDays(weekStart(viewDate || snapshot.today), action === 'prev' ? -7 : 7));
      return;
    }
    if (!allowEditorChange()) return;
    if (action === 'detail') {
      mode = 'list';
      editor = undefined;
      render();
      Array.from(main.querySelectorAll('[data-schedule-action="move"]'))
        .find(control => control.dataset.key === button.dataset.key)?.focus();
    } else {
      editor = action === 'close' ? undefined : { action, key: item?.occurrence_key };
      render();
      main.querySelector('[data-schedule-form] input')?.focus();
    }
  }, { signal: handlers.signal });

  main.addEventListener('submit', event => {
    const form = event.target.closest('[data-schedule-form]');
    if (!form) return;
    event.preventDefault();
    const action = form.dataset.scheduleForm;
    const inputs = Object.fromEntries(new FormData(form));
    const command = { action, zone: inputs.zone };
    if (action === 'settings') Object.assign(command, { version: Number(form.dataset.version), lead: Number(inputs.lead) });
    else {
      Object.assign(command, { date: inputs.date, time: inputs.time });
      if (action === 'create') Object.assign(command, { academyId: inputs.academyId, lessonId: inputs.lessonId || null,
        duration: Number(inputs.duration), kind: inputs.kind, cadence: inputs.cadence });
      else Object.assign(command, { scheduleId: form.dataset.scheduleId, originalDate: form.dataset.originalDate,
        version: Number(form.dataset.version) });
    }
    commit(command, Number(form.dataset.revision), form);
  }, { signal: handlers.signal });

  window.addEventListener('beforeunload', event => {
    if (main.querySelector('form[data-schedule-form][data-dirty="true"]')) {
      event.preventDefault();
      event.returnValue = true;
    }
  }, { signal: handlers.signal });

  const timer = window.setInterval(() => {
    if (!document.hidden) {
      if (snapshot) updateBanner();
      refresh();
    }
  }, 60000);

  return {
    mount(nextProgram) {
      program = nextProgram;
      if (route !== window.location.hash) {
        route = window.location.hash;
        editor = undefined;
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
    isWriting: () => writing,
    close() {
      window.clearInterval(timer);
      handlers.abort();
      store.close();
      banner.replaceChildren();
      banner.hidden = true;
      snapshot = undefined;
    },
  };
}
