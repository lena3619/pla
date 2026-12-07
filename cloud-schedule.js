const errorText = {
  PLA_ACCESS_DENIED: 'У этого аккаунта нет доступа к расписанию.',
  PLA_SCHEDULE_ZONE: 'Выберите поддерживаемый часовой пояс.',
  PLA_SCHEDULE_UNAVAILABLE: 'Занятие или связанная запись программы недоступны.',
  '40001': 'Расписание изменилось на другом устройстве.',
  '22023': 'Сервер отклонил данные. Проверьте дату, время и длительность.',
  '22007': 'Проверьте дату и время.',
  '22008': 'Проверьте дату и время.',
  PGRST202: 'Расписание ещё не подключено. Примените миграцию этапа 08.',
  PGRST301: 'Сеанс истёк. Войдите заново.',
};

function checked(data) {
  if (data?.schemaVersion !== 1 || !Number.isSafeInteger(data.revision) ||
      typeof data.today !== 'string' || typeof data.timeZone !== 'string' ||
      !['events', 'agenda', 'reviewReminders'].every(key => Array.isArray(data[key]))) {
    throw new Error('Сервер вернул неизвестный формат расписания.');
  }
  return data;
}

function failure(error, fallback) {
  return Object.assign(new Error(errorText[error?.message] ?? errorText[error?.code] ?? fallback), { code: error?.code });
}

export function createCloudScheduleStore(client) {
  const controller = new AbortController();
  const reads = new Map();
  let pending;

  async function read(scope) {
    const key = JSON.stringify(scope);
    if (reads.has(key)) return reads.get(key);
    const request = (async () => {
      const { data, error } = await client.rpc('pla_schedule_read', scope).abortSignal(controller.signal);
      if (error) throw failure(error, 'Не удалось обновить расписание. Проверьте соединение.');
      return checked(data);
    })();
    reads.set(key, request);
    try {
      return await request;
    } finally {
      reads.delete(key);
    }
  }

  async function write(command, revision, scope) {
    const signature = JSON.stringify(command);
    if (pending && pending.signature !== signature) {
      throw new Error('Предыдущее сохранение не подтверждено. Повторите его с теми же полями или заново войдите и проверьте расписание.');
    }
    const operation = pending ?? { id: crypto.randomUUID(), revision, signature };
    pending = operation;
    const { data, error, status } = await client.rpc('pla_schedule_write', {
      ...scope, p_revision: operation.revision, p_request: operation.id, p_command: command,
    }).abortSignal(controller.signal);
    if (error) {
      if (error.code === '40001' || (status >= 400 && status < 500 && status !== 408 && status !== 429)) pending = undefined;
      throw failure(error, 'Сохранение не подтверждено. Проверьте сеть и повторите с теми же полями.');
    }
    const snapshot = checked(data);
    pending = undefined;
    return snapshot;
  }

  return { read, write, close: () => controller.abort() };
}
