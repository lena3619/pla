import { createMusicAuxStore } from './music-aux-store.js';

// One session, one confirmed snapshot. An unconfirmed write is never silently
// applied to the displayed journal or replaced by another write.
export function createMusicSession(client, hooks = {}) {
  const store = createMusicAuxStore(client);
  let confirmed, pending, busy = false, closed = false, message = '';
  const emit = () => {
    if (!closed) hooks.changed?.({ state: confirmed ? structuredClone(confirmed.state) : undefined,
      pending: !!pending, busy, message });
  };
  const usable = () => { if (closed) throw new Error('Сеанс закрыт.'); };
  const issue = error => error?.message || 'Ответ сервера не получен.';
  async function load({ discard = false } = {}) {
    usable();
    if (busy) throw new Error('Дождитесь окончания операции.');
    if (pending && !discard) throw new Error('Сначала подтвердите или отмените несохранённое изменение.');
    busy = true; message = 'Загрузка облачного журнала…'; emit();
    try {
      const next = await store.read(); usable();
      confirmed = next; pending = undefined;
      message = 'Данные получены из облака.';
      return structuredClone(next.state);
    } catch (error) {
      message = 'Обновление не подтверждено. ' + issue(error); throw error;
    } finally { busy = false; emit(); }
  }
  async function retry() {
    usable();
    if (busy || !pending) throw new Error('Нет доступной операции сохранения.');
    busy = true; message = 'Сохраняется в облаке…'; emit();
    try {
      const next = await store.write(pending); usable();
      confirmed = next; pending = undefined; message = 'Сохранено в облаке.';
      return structuredClone(next.state);
    } catch (error) {
      message = 'Не сохранено или ответ не подтверждён. ' + issue(error); throw error;
    } finally { busy = false; emit(); }
  }
  async function change(mutator) {
    usable();
    if (!confirmed || busy || pending) throw new Error('Сначала завершите предыдущую операцию.');
    const draft = structuredClone(confirmed.state);
    mutator(draft);
    pending = draft;
    return retry();
  }
  return { load, change, retry,
    close() { closed = true; store.close(); confirmed = pending = undefined; },
    state() { return confirmed ? structuredClone(confirmed.state) : undefined; },
    draft() { return pending ? structuredClone(pending) : undefined; } };
}
