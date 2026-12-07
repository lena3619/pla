const reasons = {
  PLA_MUSIC_WORK_REQUIRED: 'Для зачёта практикума или экзамена укажите выполненную работу.',
  PLA_ACCESS_DENIED: 'У этого аккаунта нет доступа к оценкам и повторениям.',
  PLA_STUDY_LESSON_UNAVAILABLE: 'Урок недоступен для изменений. Проверьте архив и обновите программу.',
  PLA_STUDY_REVIEW_PAUSED: 'Повторение приостановлено до новой проходной оценки за урок.',
  PLA_STUDY_PAST_DATE: 'Выберите сегодняшнюю или будущую дату.',
  '40001': 'Данные изменились на другом устройстве. Сравните их со своим вариантом.',
  '22023': 'Сервер отклонил данные. Проверьте балл и дату.',
  '22007': 'Проверьте дату повторения.',
  '22008': 'Проверьте дату повторения.',
  PGRST202: 'Оценки ещё не подключены. Примените миграцию этапа 07.',
  PGRST301: 'Сеанс истёк. Войдите заново.',
};

function studyError(error, fallback) {
  return Object.assign(new Error(reasons[error?.message] ?? reasons[error?.code] ?? fallback), { code: error?.code });
}

function checkSnapshot(data) {
  if (data?.schemaVersion !== 1 || !Number.isSafeInteger(data.revision) || !Number.isInteger(data.passingScore) ||
      typeof data.today !== 'string' || !data.results || !Array.isArray(data.reviews)) {
    throw new Error('Сервер вернул неизвестный формат оценок и повторений.');
  }
  return data;
}

export function createCloudStudyStore(client) {
  const lifetime = new AbortController();
  const reads = new Map();
  let pending;

  async function read(lessonId) {
    const key = lessonId || '';
    if (reads.has(key)) return reads.get(key);
    const request = (async () => {
      const { data, error } = await client.rpc('pla_study_read', { p_lesson: lessonId || null }).abortSignal(lifetime.signal);
      if (error) throw studyError(error, 'Не удалось обновить оценки. Проверьте соединение.');
      return checkSnapshot(data);
    })();
    reads.set(key, request);
    try {
      return await request;
    } finally {
      reads.delete(key);
    }
  }

  async function write(command, revision) {
    const serialized = JSON.stringify(command);
    if (pending && pending.serialized !== serialized) {
      throw new Error('Предыдущее сохранение не подтверждено. Повторите его с теми же полями или заново войдите и проверьте результат.');
    }
    const operation = pending ?? { id: crypto.randomUUID(), serialized, revision };
    pending = operation;
    let response;
    try {
      response = await client.rpc('pla_study_write', {
        p_command: command, p_revision: operation.revision, p_request: operation.id,
      }).abortSignal(lifetime.signal);
    } catch (error) {
      throw studyError(error, 'Ответ сервера не получен. Повторите сохранение с теми же полями.');
    }
    const { data, error, status } = response;
    if (error) {
      if (['40001','22023','22007','22008','42501','PGRST301','PGRST202'].includes(error.code) || (status >= 400 && status < 500 && status !== 408 && status !== 429)) pending = undefined;
      throw studyError(error, 'Сохранение не подтверждено. Проверьте сеть и повторите с теми же полями.');
    }
    const snapshot = checkSnapshot(data);
    pending = undefined;
    return snapshot;
  }

  return { read, write, hasPending: () => Boolean(pending), close: () => lifetime.abort() };
}
