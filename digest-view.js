const topicMusic = 'Музыкальное продюсирование';
const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const timeFormat = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });

function safeUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    // Invalid source links are rendered as text.
  }
  return '';
}

export function createDigestView(main, client, html) {
  const handlers = new AbortController();
  const { signal } = handlers;
  let request;
  let snapshot;
  let error = '';
  let filter = '';
  let requestedDay = null;
  let loadedAt = 0;

  function sourceLink(url, label, style = 'text-link') {
    const safe = safeUrl(url);
    return safe ? '<a class="' + style + '" href="' + html(safe) + '" target="_blank" rel="noopener noreferrer">' +
      html(label) + '</a>' : html(label);
  }

  function headlines(news) {
    return '<ul class="entries digest-headlines">' + news.map(item => '<li><div>' +
      sourceLink(item.url, item.title, 'row-link') + '<p>' + html(item.topic) + ' · ' + html(item.source) +
      (item.published_at ? ' · ' + html(timeFormat.format(new Date(item.published_at))) : '') + '</p></div></li>').join('') + '</ul>';
  }

  function videoCard(video, compact = false) {
    if (!video) return '';
    const href = safeUrl(video.url);
    if (!href) return '';
    const host = new URL(href).hostname;
    if (!['www.youtube.com', 'youtube.com', 'youtu.be', 'vk.com', 'vkvideo.ru', 'yandex.ru', 'yandex.com'].includes(host)) return '';
    return '<section class="digest-video section-gap' + (compact ? ' digest-video--compact' : ' card') + '">' +
      '<h3>Видео дня</h3>' + sourceLink(href, video.title, 'row-link') +
      '<p class="muted small">' + html(video.topic) + ' · ' + html(video.platform) + '</p>' +
      (!compact && video.exercise ? '<p><strong>После просмотра.</strong> ' + html(video.exercise) + '</p>' : '') + '</section>';
  }

  function empty() {
    return '<p class="muted small" role="status">' + html(error || 'Загружаем дайджест…') + '</p>';
  }

  function render() {
    const overview = main.querySelector('[data-digest-overview]');
    const page = main.querySelector('[data-digest-page]');
    if (!overview && !page) return;
    if (overview) {
      const current = snapshot?.date === snapshot?.today ? snapshot : null;
      overview.innerHTML = '<div class="card-head"><h2>Дайджест академий</h2>' +
        '<a class="text-link" href="#digest">' + (current ? 'Все новости за день · ' + current.news.length : 'Открыть выпуск') + '</a></div>' +
        (current ? (current.news.length ? headlines(current.news.slice(0, 3)) :
          '<p class="muted small">Свежих новостей пока нет.</p>') +
          '<p><a class="text-link" href="#digest/cases">Кейсы на сегодня · ' + current.cases.length + '</a></p>' + videoCard(current.video, true) : empty());
    }
    if (!page) return;
    if (!snapshot) {
      page.innerHTML = empty();
      return;
    }
    const label = dateFormat.format(new Date(snapshot.date + 'T12:00:00Z'));
    const previous = new Date(Date.parse(snapshot.today + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
    const topics = [...new Set([...snapshot.news, ...snapshot.cases].map(item => item.topic))].sort((a, b) => a.localeCompare(b, 'ru'));
    const selected = topics.includes(filter) ? filter : '';
    const option = (value, text, current) => '<option value="' + html(value) + '"' +
      (value === current ? ' selected' : '') + '>' + html(text) + '</option>';
    page.innerHTML = '<div class="controls"><div class="field"><label for="digest-day">Выпуск</label>' +
      '<select id="digest-day">' + option(snapshot.today, 'Сегодня', snapshot.date) +
      option(previous, 'Вчера', snapshot.date) + '</select></div>' +
      '<div class="field"><label for="digest-filter">Направление</label><select id="digest-filter">' +
      option('', 'Все направления', selected) + topics.map(topic => option(topic, topic, selected)).join('') + '</select></div></div>' +
      '<p class="muted small">' + html(label) + ' · время публикаций по Москве</p>' +
      videoCard(snapshot.video) + '<div data-digest-results class="section-gap"></div>';
    renderResults(selected);
  }

  function renderResults(selected) {
    const panel = main.querySelector('[data-digest-results]');
    if (!panel) return;
    const matches = item => !selected || item.topic === selected;
    const news = snapshot.news.filter(matches);
    const cases = snapshot.cases.filter(matches);
    const failures = snapshot.feeds.filter(item => !item.ok).map(item => item.source);
    const caseMarkup = cases.map(item => '<article class="card digest-case' + (item.topic === topicMusic ? ' digest-case--music' : '') + '">' +
      '<p class="small digest-topic">' + html(item.topic) + '</p><h3>' + html(item.title) + '</h3>' +
      '<p>' + html(item.facts) + '</p><p><strong>Задание.</strong> ' + html(item.task) + '</p>' +
      '<details><summary>Открыть разбор</summary><p>' + html(item.review) + '</p><p>' +
      sourceLink(item.source_url, item.source_label) + '</p></details></article>').join('');
    panel.innerHTML =
      '<section class="card"><h2>Новости · ' + news.length + '</h2>' +
      (news.length ? headlines(news) : '<p class="muted">Подходящих публикаций пока нет.</p>') +
      (failures.length ? '<p class="muted small">Последняя проверка не получила ленты: ' + html(failures.join(', ')) + '.</p>' : '') +
      '</section><section id="digest-cases" class="section-gap"><h2>Кейсы · ' + cases.length + '</h2>' +
      (cases.length ? '<div class="stack section-gap">' + caseMarkup + '</div>' :
        '<p class="muted">В этом выпуске пока нет кейсов по выбранному направлению.</p>') + '</section>';
  }

  function mount() {
    if (!main.querySelector('[data-digest-overview], [data-digest-page]')) return;
    if (main.querySelector('[data-digest-overview]') && requestedDay !== null) {
      requestedDay = null;
      loadedAt = 0;
    }
    render();
    if (window.location.hash === '#digest/cases') main.querySelector('#digest-cases')?.scrollIntoView();
    if (snapshot && Date.now() - loadedAt < 60000) return;
    refresh();
  }

  async function refresh() {
    if (!main.querySelector('[data-digest-overview], [data-digest-page]')) return;
    if (request) return request;
    request = (async () => {
      const day = requestedDay;
      try {
        const { data, error: failure } = await client.rpc('pla_digest_read', { p_day: day }).abortSignal(signal);
        if (failure) throw failure;
        if (signal.aborted) return;
        if (day !== requestedDay) return;
        snapshot = data;
        loadedAt = Date.now();
        error = '';
      } catch {
        if (signal.aborted) return;
        error = 'Дайджест пока недоступен. Попробуйте обновить страницу.';
      }
      const activeRead = main.querySelector('[data-digest-page] details[open]');
      if (!activeRead) render();
      if (window.location.hash === '#digest/cases') main.querySelector('#digest-cases')?.scrollIntoView();
    })();
    const day = requestedDay;
    try { await request; }
    finally { request = null; }
    if (day !== requestedDay && !signal.aborted) await refresh();
  }

  main.addEventListener('change', async event => {
    if (event.target.id === 'digest-filter') {
      filter = event.target.value;
      renderResults(filter);
    } else if (event.target.id === 'digest-day') {
      requestedDay = event.target.value === snapshot.today ? null : event.target.value;
      await refresh();
    }
  }, { signal });

  return { mount, refresh, close: () => handlers.abort() };
}
