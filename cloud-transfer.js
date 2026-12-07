import { DOCUMENT_BUCKET, createDocumentUploader } from './document-upload.js';
import { inspectDocument } from './document-format.js';
import { musicPayloadLesson } from './music-file-scope.js';

const hints = {
  PLA_MUSIC_QUOTA: 'Для импорта достигнут защитный предел 900 МБ. Сохраните большие файлы локально или освободите место.',
  PLA_MUSIC_QUOTA_UNKNOWN: 'Не удалось оценить фактическое использование хранилища. Проверьте квоту в Supabase.',
  PLA_MUSIC_FILE_SCOPE: 'Дополнительные форматы доступны только музыкальной академии.',
  PLA_MUSIC_STUDY_SCOPE: 'Музыкальные правила оценок и повторений не соответствуют уроку.',
  PLA_MUSIC_REVIEW_QUEUE: 'В копии несколько активных музыкальных повторений одного урока.',
  PLA_TRANSFER_CONFLICT: 'Данные изменились. Повторите предпросмотр, чтобы сверить новую версию.',
  PLA_TRANSFER_FILE_PENDING: 'Часть файлов не подтверждена. Повторите импорт с теми же файлами.',
  PLA_TRANSFER_DELETING: 'Сначала завершите удаление в библиотеке.',
  PLA_TRANSFER_DUPLICATE: 'В копии есть повторяющиеся записи.',
  PLA_TRANSFER_LINK: 'Связь с академией или уроком не прошла проверку.',
  PLA_TRANSFER_CLEANING: 'Черновик очищается или срок для очистки ещё не наступил.',
  PLA_TRANSFER_ZONE: 'В копии указан неизвестный часовой пояс.',
  '23503': 'Некоторые связанные записи отсутствуют. Проверьте исходные материалы.',
  '23505': 'Есть незавершённая или конфликтующая загрузка файла. Проверьте список черновиков.',
  '40001': 'Данные изменились. Повторите предпросмотр, чтобы сверить новую версию.',
  PGRST202: 'Импорт ещё не подключён. Примените миграцию этапа 10.',
};

export function createTransferStore(client, projectUrl) {
  const controller = new AbortController();
  const { signal } = controller;
  const bucket = client.storage.from(DOCUMENT_BUCKET);
  const upload = createDocumentUploader(client, projectUrl, signal);

  async function rpc(name, args) {
    signal.throwIfAborted();
    const { data, error } = await client.rpc(name, args).abortSignal(signal);
    if (error) throw new Error(hints[error.message] ?? hints[error.code] ?? 'Операция не подтверждена. Проверьте файл и соединение.');
    signal.throwIfAborted();
    return data;
  }
  const read = (mode, payload = null) => rpc('pla_transfer_read', { p_mode: mode, p_payload: payload });
  const write = (mode, args) => rpc('pla_transfer_write', { p_mode: mode, ...args });

  async function apply(bundle, version, replacements, progress) {
    const args = { p_payload: bundle.data, p_version: version, p_replace: replacements };
    const job = await write('begin', args);
    if (job.finished) return job.report;
    const metadata = new Map(bundle.data.documents.map(item => [item.id, item]));
    for (const [index, item] of job.files.entries()) {
      if (item.uploaded) continue;
      const document = metadata.get(item.id);
      const source = bundle.files.get(item.id);
      if (!document || !source) throw new Error('Не найдены байты документа для импорта.');
      const file = await inspectDocument(await source(),{allowMusic:musicPayloadLesson(bundle.data,document.lesson_id)});
      if (file.sha256 !== document.sha256 || file.size !== document.size_bytes) throw new Error('Файл изменился после предпросмотра: ' + document.name);
      const prefix = 'Загрузка ' + (index + 1) + ' из ' + job.files.length + ' · ' + document.name;
      progress(prefix);
      try {
        await upload(file, item.path, percent => progress(prefix + ' · ' + percent + '%'));
      } catch (error) {
        const state = await write('begin', args);
        if (!state.files?.some(file => file.id === item.id && file.uploaded)) {
          const status = Number(error?.statusCode ?? error?.status ?? error?.originalResponse?.getStatus());
          const quota = status === 413 || /quota|entity too large/i.test(error?.message ?? '');
          throw new Error(quota ? 'Для импорта не хватает места в хранилище.'
            : 'Загрузка не подтверждена: ' + document.name + '. Повторите импорт с теми же файлами.');
        }
      }
    }
    return write('finish', { p_job: job.id });
  }

  return {
    preview: data => read('preview', data),
    references: () => read('references'),
    pending: () => read('pending'),
    export: () => read('export'),
    async verifyVersion(version) {
      if ((await read('version')).version !== version) throw new Error('Данные изменились во время экспорта. Создайте копию ещё раз.');
    },
    async download(path) {
      signal.throwIfAborted();
      const { data, error } = await bucket.download(path);
      if (error || !data) throw new Error('Файл в облаке не удалось скачать. Полная копия не создана.');
      signal.throwIfAborted();
      return data;
    },
    apply,
    async cleanup(job) {
      const paths = await write('cleanup_start', { p_job: job });
      for (let index = 0; index < paths.length; index += 100) await bucket.remove(paths.slice(index, index + 100));
      return write('cleanup_finish', { p_job: job });
    },
    close: () => controller.abort(),
  };
}
