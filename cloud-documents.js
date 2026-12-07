import { inspectDocument } from './document-format.js';

import { createDocumentUploader, DOCUMENT_BUCKET } from './document-upload.js';

const pageSize = 250;
const columns = 'id,lesson_id,name,extension,mime_type,size_bytes,sha256,object_name,status,created_at,ready_at';

const messages = {
  PLA_MUSIC_FILE_SCOPE: 'Дополнительные форматы доступны только в Академии музыкального продюсера.',
  PLA_MUSIC_QUOTA: 'Достигнут защитный предел 900 МБ. Освободите место или сохраните большой файл локально.',
  PLA_MUSIC_QUOTA_UNKNOWN: 'Не удалось надёжно оценить занятое место. Проверьте квоту в Supabase.',
  PLA_ACCESS_DENIED: 'У этого аккаунта нет доступа к документам.',
  PLA_DOCUMENT_LESSON_UNAVAILABLE: 'Урок в архиве или недоступен. Обновите программу.',
  PLA_DOCUMENT_MISSING: 'Документ больше недоступен. Обновите библиотеку.',
  PLA_DOCUMENT_OBJECT_MISSING: 'Файл ещё не появился в облаке. Повторите выбор того же файла.',
  PLA_DOCUMENT_OBJECT_MISMATCH: 'Размер или тип файла в облаке не совпал. Запись не опубликована.',
  PLA_DOCUMENT_DELETING: 'Этот документ уже удаляется.',
  PLA_DOCUMENT_PENDING: 'Загрузку можно очистить после истечения срока возобновления.',
  PLA_DOCUMENT_DELETE_UNCONFIRMED: 'Удаление не подтверждено. Нажмите «Повторить удаление».',
};

function cloudFailure(error, fallback) {
  const code = error?.message;
  const status = Number(error?.statusCode ?? error?.status ?? error?.originalResponse?.getStatus());
  const message = messages[code] ??
    (['PGRST202', 'PGRST205', '42P01'].includes(error?.code) ? 'Документы ещё не подключены. Примените миграцию этапа 06.' :
    status === 413 || /quota|entity too large|maximum allowed size/i.test(code ?? '') ? 'Превышен лимит размера файла или исчерпана квота хранилища.' :
    status === 401 ? 'Сеанс истёк. Войдите заново.' : fallback);
  return Object.assign(new Error(message), { cloudCode: code });
}

export function createDocumentStore(client, projectUrl) {
  const bucket = client.storage.from(DOCUMENT_BUCKET);
  const project = new URL(projectUrl);
  const localAttempts = new Map();
  const lifetime = new AbortController();
  const uploadObject = createDocumentUploader(client, projectUrl, lifetime.signal);
  let documents = [];

  async function rpc(name, values) {
    lifetime.signal.throwIfAborted();
    const { data, error } = await client.rpc(name, values);
    if (error) throw cloudFailure(error, 'Операция с документом не подтверждена. Проверьте соединение и повторите.');
    lifetime.signal.throwIfAborted();
    return data;
  }

  function transition(id, action) {
    return rpc('pla_document_transition', { p_id: id, p_action: action });
  }

  async function refresh() {
    const all = [];
    let cursor;
    while (true) {
      lifetime.signal.throwIfAborted();
      let query = client.from('pla_document').select(columns).order('id').limit(pageSize);
      if (cursor) query = query.gt('id', cursor);
      const { data, error } = await query.abortSignal(lifetime.signal);
      if (error) throw cloudFailure(error, 'Библиотека не обновилась. Проверьте соединение.');
      if (!data.length) break;
      all.push(...data);
      cursor = data.at(-1).id;
    }
    documents = all;
    return all;
  }

  async function upload(lessonId, original, report, {allowMusic=false}={}) {
    const file = await inspectDocument(original,{allowMusic});
    lifetime.signal.throwIfAborted();
    const fingerprint = JSON.stringify([lessonId, file.name, file.sha256]);
    const pending = documents.find(row => row.lesson_id === lessonId && row.status === 'pending' &&
      row.name === file.name && row.sha256 === file.sha256 && Date.now() - Date.parse(row.created_at) < 24 * 3600000);
    const previousId = pending?.id ?? localAttempts.get(fingerprint);
    const id = previousId ?? crypto.randomUUID();
    localAttempts.set(fingerprint, id);
    let document = await rpc('pla_document_reserve', {
      p_id: id, p_lesson: lessonId, p_name: file.name, p_extension: file.extension,
      p_size: file.size, p_sha256: file.sha256,
    });
    if (document.status === 'deleting') {
      localAttempts.delete(fingerprint);
      throw new Error(messages.PLA_DOCUMENT_DELETING);
    }
    if (document.status === 'pending' && previousId) {
      try {
        document = await transition(id, 'ready');
      } catch (error) {
        if (error.cloudCode !== 'PLA_DOCUMENT_OBJECT_MISSING') throw error;
        if (Date.now() - Date.parse(document.created_at) >= 24 * 3600000) {
          localAttempts.delete(fingerprint);
          throw new Error('Срок возобновления загрузки истёк. Выберите файл ещё раз для новой загрузки.');
        }
      }
    }
    if (document.status === 'pending') {
      let uploadError;
      try {
        await uploadObject(file, document.object_name, report);
      } catch (error) {
        uploadError = error;
      }
      try {
        document = await transition(id, 'ready');
      } catch (error) {
        if (!uploadError || error.cloudCode !== 'PLA_DOCUMENT_OBJECT_MISSING') throw error;
        throw cloudFailure(uploadError, 'Загрузка не подтверждена. Чтобы продолжить, выберите тот же файл ещё раз.');
      }
    }
    localAttempts.delete(fingerprint);
    return document;
  }

  async function remove(id) {
    const document = await transition(id, 'begin_delete');
    if (!document) return;
    try {
      await bucket.remove([document.object_name]);
    } catch {
      // A lost response can mean the object is already gone. The database checks it below.
    }
    await transition(id, 'finish_delete');
  }

  async function signedUrl(document, download) {
    lifetime.signal.throwIfAborted();
    const { data, error } = await bucket.createSignedUrl(document.object_name, 90);
    if (error) throw cloudFailure(error, 'Не удалось открыть файл. Обновите библиотеку и повторите.');
    lifetime.signal.throwIfAborted();
    const url = new URL(data.signedUrl);
    if (url.origin !== project.origin || !url.pathname.startsWith('/storage/v1/object/sign/')) {
      throw new Error('Ссылка на файл не прошла проверку.');
    }
    if (download) url.searchParams.set('download', document.name);
    return url.href;
  }

  async function musicUsage(){
    const value=await rpc('pla_music_storage_usage',{});
    if(!Number.isSafeInteger(value?.usedBytes)||value.usedBytes<0||value.limitBytes!==900000000||value.warningBytes!==750000000)throw Error('Не удалось оценить квоту.');
    return value;
  }
  return { refresh, upload, remove, signedUrl, musicUsage, finalize: id => transition(id, 'ready'), close: () => lifetime.abort() };
}
