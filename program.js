export const LESSON_TYPES = ['Урок', 'Кейс', 'Экзамен'];

const programCollections = { academy: 'academies', module: 'modules', lesson: 'lessons' };
const parentKind = { module: 'academy', lesson: 'module' };

export function programRows(data, kind, parentId = null) {
  return data[programCollections[kind]]
    .filter(row => row.parentId === parentId && !row.archivedAt)
    .sort((left, right) => left.position - right.position);
}

export function programRow(data, kind, id) {
  return data[programCollections[kind]].find(row => row.id === id);
}

export function programArchived(data, kind, row) {
  if (!row || row.archivedAt) return true;
  const parent = parentKind[kind];
  return parent ? programArchived(data, parent, programRow(data, parent, row.parentId)) : false;
}

export function parseLessonSources(raw) {
  return raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const separator = line.lastIndexOf('|');
    const label = separator < 0 ? line : line.slice(0, separator).trim();
    if (separator < 0 && !/^https?:/i.test(line)) return { label, url: '' };
    const candidate = separator < 0 ? line : line.slice(separator + 1).trim();
    let url;
    try {
      url = new URL(candidate);
    } catch {
      throw new Error('Укажите полный адрес ссылки, начиная с https:// или http://.');
    }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('Для источников доступны обычные ссылки HTTP и HTTPS без логина и пароля.');
    }
    return { label: separator < 0 ? url.href : label || url.href, url: url.href };
  });
}

export function lessonSourcesText(sources) {
  return sources.map(source => source.url ? `${source.label} | ${source.url}` : source.label).join('\n');
}

export function lessonPrompt(lesson, previousErrors = '', opsModule = '') {
  if (lesson.prompt !== undefined && lesson.prompt !== null) return lesson.prompt;
  const instruction = {
    Урок: 'Объясни основные правила и предложи практическое задание.',
    Кейс: 'Дай факты практического кейса и попроси меня предложить решение.',
    Экзамен: 'Проведи экзамен и дождись моего ответа, прежде чем давать подсказки.',
  }[lesson.type];
  const sources = lesson.sources.map(({ label, url }) => `• ${label}${url && label !== url ? ` — ${url}` : ''}`).join('\n');
  if (opsModule) {
    const task = lesson.type === 'Экзамен' ? 'Проведи экзамен по всему модулю, без подсказок до моего ответа.' :
      'Проведи занятие: цель и объяснение, точные действующие нормы со ссылками на проверенные источники, конкретное чтение из законодательства и литературы, релевантная судебная практика, практический кейс.';
    return [
      `ОПСДиСД. Модуль «${opsModule}». Занятие «${lesson.title}». Я практикующий юрист на стороне российского девелопера или застройщика. Время: ${lesson.minutes} минут.`,
      task,
      sources ? `Разделы справочника:\n${sources}` : '',
      'Не выдумывай источники, проверяй редакции и применимость. Давай задания по одному и жди моего ответа. Проверяй аргументацию и контраргументы.',
      'В конце оцени по 100-балльной шкале: правовая точность 30, источники 20, применение к фактам 30, практическое решение 20. Укажи ошибки, что повторить, и практический результат для портфолио. Проходной балл 80.',
      `Предыдущие ошибки: ${previousErrors || 'нет записей'}.`,
    ].filter(Boolean).join('\n\n');
  }
  return [
    `Тема «${lesson.title}». Время: ${lesson.minutes} мин.`,
    lesson.goal ? `Цель: ${lesson.goal}` : '',
    sources ? `Источники:\n${sources}` : '',
    previousErrors ? `Ошибки из предыдущей оценки:\n${previousErrors}` : '',
    instruction,
    'После моего ответа оцени аргументацию по шкале от 0 до 100 и укажи, что повторить.',
  ].filter(Boolean).join('\n\n');
}

