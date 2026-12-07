import { LESSON_TYPES, parseLessonSources } from './program.js';

const uuid = () => crypto.randomUUID();

export function createCloudProgramStore(client, requestId = uuid) {
  let snapshot;
  let pending;
  let reading;
  let writing;

  async function refresh() {
    if (writing) return writing;
    if (reading) return reading;
    reading = (async () => {
      const { data, error } = await client.rpc('pla_program_read');
      if (error) throw cloudError(error);
      return accept(data);
    })();
    try {
      return await reading;
    } finally {
      reading = undefined;
    }
  }

  function accept(data) {
    if (data?.schemaVersion !== 1 || !Number.isSafeInteger(data.revision)
      || !['academies', 'modules', 'lessons'].every(key => Array.isArray(data[key]))) {
      throw new Error('Сервер вернул неизвестный формат программы.');
    }
    if (!snapshot || data.revision >= snapshot.revision) snapshot = data;
    return snapshot;
  }

  async function mutate(command, revision) {
    if (!snapshot) throw new Error('Сначала загрузите данные из облака.');
    if (writing) throw new Error('Дождитесь завершения предыдущего сохранения.');
    const signature = JSON.stringify(command);
    if (pending && pending.signature !== signature) {
      throw new Error('Предыдущее сохранение не подтверждено. Повторите его с теми же данными или заново войдите и проверьте результат.');
    }
    const operation = pending ?? {
      signature, command, revision: revision ?? snapshot.revision, id: requestId(),
    };
    pending = operation;
    writing = (async () => {
      let result;
      try {
        result = await client.rpc('pla_program_write', {
          p_command: command, p_revision: operation.revision, p_request: operation.id,
        });
      } catch {
        throw new Error('Ответ сервера не получен. Проверьте сеть и повторите сохранение с теми же данными.');
      }
      const { data, error, status } = result;
      if (error) {
        if (status >= 400 && status < 500 && status !== 408 && status !== 429) pending = undefined;
        if (error.code === '40001') pending = undefined;
        throw cloudError(error);
      }
      const accepted = accept(data);
      pending = undefined;
      return accepted;
    })();
    try {
      return await writing;
    } finally {
      writing = undefined;
    }
  }

  function save(kind, input, revision) {
    const title = input.title.trim();
    if (!title) throw new Error('Введите название.');
    const command = { action: 'save', kind, title, id: input.id, parentId: input.parentId, version: input.version };
    if (kind === 'lesson') {
      const minutes = Number(input.minutes);
      if (!Number.isSafeInteger(minutes) || minutes < 1 || !LESSON_TYPES.includes(input.type)) {
        throw new Error('Укажите вид занятия и длительность целым числом минут.');
      }
      Object.assign(command, { minutes, type: input.type, goal: input.goal.trim(), sources: parseLessonSources(input.sources) });
    }
    return mutate(command, revision);
  }

  return {
    refresh, read: () => snapshot, save,
    setArchived: (kind, id, archived, revision) => mutate({ action: archived ? 'archive' : 'restore', kind, id }, revision),
    move: (kind, id, offset, revision) => mutate({ action: 'move', kind, id, offset }, revision),
    savePrompt: (id, text, version, revision) => mutate({ action: 'prompt', kind: 'lesson', id, text, version }, revision),
  };
}

function cloudError(error) {
  const messages = {
    '40001': 'Данные изменились на другом устройстве. Сравните облачную запись с вашим вариантом.',
    '42501': 'У этого аккаунта нет доступа к программе.',
    '22023': 'Сервер отклонил данные. Проверьте поля и связи записи.',
    '22P02': 'Сервер отклонил формат записи.',
    PGRST301: 'Сессия истекла. Войдите заново.',
    PGRST202: 'Облачная база ещё не настроена. Примените миграцию из архива.',
  };
  const failure = new Error(messages[error.code] ?? 'Облачное сохранение или чтение не подтверждено. Проверьте соединение и повторите действие.');
  failure.code = error.code;
  return failure;
}
