import { inspectDocument, DOCUMENT_MIME_TYPES, MAX_DOCUMENT_BYTES, isMusicOnlyExtension } from './document-format.js';
import { addDays } from './schedule-model.js';
import { MUSIC_HTML_HASH, MUSIC_CATALOG_HASH, MUSIC_ACADEMY_ID } from './music-meta.js';
import { programFromMusicHtml } from './music-import.js';
import { addMusicLegacy, isMusicLegacy } from './music-legacy.js';
import { musicPayloadLesson } from './music-file-scope.js';

export const GROUPS = ['program','references','links','profile','notes','reviews','attempts','schedules','exceptions','documents','sources'];
export const OPS_HASH = '44cb350f2911bba8dbc5d97c286f37a9d6e227efd9a33c8236f78c876944fe46';
const OLD_JSON_LIMIT = 180_000_000;
const METADATA_LIMIT = 30_000_000;
const ARCHIVE_LIMIT = 1_150_000_000;
const MEMORY_LIMIT = 140_000_000;
const encoder = new TextEncoder();
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const hashPattern = /^[0-9a-f]{64}$/;
const oldLesson = /^\d{1,2}\.\d{1,2}$/;
const reviewOffsets = [1, 7, 14, 30, 90];

export const emptyPayload = () => Object.fromEntries(GROUPS.map(group => [group, []]));
const isObject = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const check = (condition, message) => { if (!condition) throw new Error(message); };
const isDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000') &&
  Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
const isScore = value => Number.isInteger(value) && value >= 0 && value <= 100;
const timeOf = date => date + 'T12:00:00+00:00';

async function digest(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
}
export async function sha256(blob) { return digest(await blob.arrayBuffer()); }

export async function opsId(key) {
  const hash = await digest(encoder.encode('PLA/ops-academy-v1/' + key));
  const variant = ((parseInt(hash[16], 16) & 3) | 8).toString(16);
  return hash.slice(0, 8) + '-' + hash.slice(8, 12) + '-8' + hash.slice(13, 16) + '-' +
    variant + hash.slice(17, 20) + '-' + hash.slice(20, 32);
}
function node(id, kind, parent_id, title, position, fields = {}) {
  return { id, kind, parent_id, title, position, archived_at: null, minutes: null, lesson_type: null,
    goal: null, sources: null, prompt: null, ...fields };
}

export async function programFromCatalog(catalog, minutes = 60) {
  check(catalog.sha256 === OPS_HASH && catalog.curriculum.length === 12 && catalog.references.length === 18, 'Справочник не прошёл проверку версии.');
  const data = emptyPayload();
  const lessons = new Map();
  const academy = await opsId('academy');
  data.program.push(node(academy, 'academy', null, 'Академия ОПСДиСД', 0));
  await Promise.all(catalog.references.map(async ({ title, blocks }, index) => {
    data.references[index] = { id: await opsId('reference:' + (index + 1)), academy_id: academy, title, position: index, blocks };
  }));
  for (const [index, module] of catalog.curriculum.entries()) {
    const moduleId = await opsId('module:' + (index + 1));
    data.program.push(node(moduleId, 'module', academy, module.name, index));
    const rows = await Promise.all(module.topics.map(async (title, number) => {
      const key = (index + 1) + '.' + (number + 1);
      const id = await opsId('lesson:' + key);
      const exam = number === module.topics.length - 1;
      const kind = exam ? 'Экзамен' : /(^|[^\p{L}])кейс\s*[:«—-]/iu.test(title) ? 'Кейс' : 'Урок';
      lessons.set(key, id);
      return node(id, 'lesson', moduleId, title, number, {
        minutes, lesson_type: kind,
        goal: exam ? 'Проверить освоение всего модуля «' + module.name + '».' : 'Освоить тему и применить правила к практической задаче.',
        sources: module.refs.map(ref => ({ label: data.references[Number(ref) - 1].title, url: '' })),
      });
    }));
    for (const row of rows) {
      data.program.push(row);
      data.links.push(...module.refs.map(ref => ({ academy_id: academy, lesson_id: row.id, reference_id: data.references[Number(ref) - 1].id })));
    }
  }
  data.sources.push({ id: await opsId('source:html'), label: 'ОПСДиСД — программа и справочник',
    format: 'ops-html-v1', fingerprint: OPS_HASH, original_settings: {} });
  check(lessons.size === 158 && data.links.length === 471, 'Состав программы не совпал с проверенным исходником.');
  return { data, lessons };
}

function parseJson(blob) {
  return blob.text().then(text => {
    try { return JSON.parse(text.replace(/^\uFEFF/, '')); }
    catch { throw new Error('В файле не удалось прочитать JSON.'); }
  });
}

function journalFile(value) {
  const full = value?.format === 'ops-full-v1';
  const journal = full ? value.journal : value;
  check(isObject(journal) && (full || journal.version === 1) && isObject(journal.records) &&
    [30,45,60,90,120].includes(journal.minutes) && (!full || Array.isArray(value.files)), 'Поддерживается журнал version:1 или полная копия ops-full-v1.');
  return { journal, files: full ? value.files : [] };
}

async function addJournal(data, journal, lessons, warnings) {
  let ordinal = 0;
  for (const [key, record] of Object.entries(journal.records)) {
    const lesson = lessons.get(key);
    if (!lesson || !oldLesson.test(key) || !isObject(record) ||
      (record.score != null && !isScore(record.score)) || !Array.isArray(record.history ?? [])) {
      warnings.push('Журнал ' + key + ': запись повреждена или урок не найден.');
      continue;
    }
    const occurrences = new Map();
    const history = [];
    for (const attempt of record.history ?? []) {
      if (!isObject(attempt) || !isDate(attempt.date) || !isScore(attempt.score)) {
        warnings.push('Урок ' + key + ': одна попытка пропущена из-за даты или балла.');
        continue;
      }
      const kind = attempt.kind === 'Повторение' ? 'review' : 'lesson';
      const errors = typeof attempt.errors === 'string' ? attempt.errors : '';
      const signature = JSON.stringify([key, attempt.date, attempt.score, kind, errors]);
      const count = (occurrences.get(signature) ?? 0) + 1;
      occurrences.set(signature, count);
      history.push({ id: await opsId('attempt:' + signature + ':' + count), lesson_id: lesson, kind, review_id: null,
        score: attempt.score, errors, ordinal: ++ordinal, local_date: attempt.date, created_at: timeOf(attempt.date) });
    }
    const lastLesson = history.findLast(attempt => attempt.kind === 'lesson');
    if (isScore(record.score) && lastLesson?.score !== record.score) {
      const date = history.at(-1)?.local_date ?? (isDate(record.due) ? addDays(record.due, -1) : '0001-01-01');
      history.push({ id: await opsId('summary:' + key + ':' + record.score), lesson_id: lesson,
        kind: 'lesson', review_id: null, score: record.score, ordinal: ++ordinal, local_date: date,
        errors: ['Оценка из текущей записи старого журнала.', typeof record.errors === 'string' ? record.errors : ''].filter(Boolean).join(' ') });
    }
    data.attempts.push(...history);
    if (typeof record.work === 'string' && record.work) {
      data.notes.push({ id: await opsId('note:' + key), lesson_id: lesson, content: record.work });
    }
    const step = Number.isInteger(record.step) && record.step >= 0 && record.step <= 5 ? record.step : 0;
    const hasDue = isDate(record.due);
    if (record.due != null && !hasDue) warnings.push('Урок ' + key + ': не удалось перенести дату повторения.');
    if ((!hasDue && step !== 5) || !(record.score >= 80)) continue;
    const passedReviews = history.filter(item => item.kind === 'review' && item.score >= 80).slice(-step);
    const base = hasDue ? addDays(record.due, -reviewOffsets[Math.min(step, 4)])
      : lastLesson?.local_date ?? passedReviews[0]?.local_date ?? '2000-01-01';
    for (const [index, offset] of reviewOffsets.entries()) {
      const complete = index < step;
      const earned = complete ? passedReviews[index] : null;
      const due = index === step && hasDue ? record.due : addDays(base, offset);
      const id = await opsId('review:' + key + ':' + (index + 1));
      if (earned) earned.review_id = id;
      data.reviews.push({ id, lesson_id: lesson, cycle_date: base, step: index + 1, due_date: due,
        completed_at: complete ? timeOf(earned?.local_date ?? base) : null,
        completion_attempt_id: earned?.id ?? null, legacy_completed: complete && !earned });
    }
  }
  data.sources.push({ id: await opsId('source:journal'), label: 'ОПСДиСД — старый журнал',
    format: 'ops-journal-v1', fingerprint: await digest(encoder.encode(JSON.stringify(journal))),
    original_settings: { minutes: journal.minutes, levels: isObject(journal.levels) ? journal.levels : {} } });
}

async function addOldFiles(data, files, lessons, warnings) {
  const readFiles = new Map();
  for (const item of files) {
    try {
      check(isObject(item) && typeof item.id === 'string' && /^[a-z0-9-]+$/i.test(item.id) &&
        typeof item.name === 'string' && typeof item.data === 'string' && lessons.has(item.lesson), 'Повреждено описание документа.');
      const id = await opsId('document:' + item.id);
      check(!readFiles.has(id), 'Повтор ID документа.');
      check(item.data.length <= Math.ceil(MAX_DOCUMENT_BYTES / 3) * 4, 'Размер файла превышает 50 МБ.');
      const encoded = item.data;
      const read = () => new File([Uint8Array.from(atob(encoded), char => char.charCodeAt(0))], item.name);
      const checked = await inspectDocument(read());
      const { name, extension, size, sha256: hash } = checked;
      const created = typeof item.created === 'string' && Number.isFinite(Date.parse(item.created))
        ? { created_at: new Date(item.created).toISOString() } : {};
      data.documents.push({ id, lesson_id: lessons.get(item.lesson), name, extension, size_bytes: size, sha256: hash, ...created });
      readFiles.set(id, read);
    } catch (e) {
      warnings.push((typeof item?.name === 'string' ? item.name : 'Документ из копии') + ': ' + e.message);
    }
  }
  return readFiles;
}

async function readLegacy(input, loadCatalog, currentProgram) {
  const html = input.find(file => /\.html?$/i.test(file.name));
  const json = input.find(file => /\.json$/i.test(file.name));
  check((html || json) && input.length === Number(Boolean(html)) + Number(Boolean(json)),
    'Выберите один HTML и при необходимости один JSON старой академии.');
  if (html) {
    check(html.size < 1_000_000, 'HTML превышает допустимый размер.');
    const fingerprint = await sha256(html);
    if (fingerprint === MUSIC_HTML_HASH) {
      const data = await programFromMusicHtml(html);
      check(await digest(encoder.encode(JSON.stringify(data))) === MUSIC_CATALOG_HASH, 'Контрольная сумма музыкальной программы не совпала.');
      let files=new Map(),warnings=[];
      if(json){
        check(json.size<=OLD_JSON_LIMIT,'Старый JSON превышает 180 МБ.');
        check(Array.isArray(currentProgram?.academies)&&!currentProgram.academies.some(a=>a.id===MUSIC_ACADEMY_ID),'Старый музыкальный журнал можно перенести только при первом импорте академии. Для существующей программы требуется отдельное безопасное слияние.');
        ({files,warnings}=await addMusicLegacy(data,await parseJson(json)));
      }
      validatePayload(data);
      check(data.program.length === 329 && data.program.some(row => row.kind === 'academy' && row.id === MUSIC_ACADEMY_ID), 'Состав музыкальной программы не совпал.');
      return {data, files, warnings, source: 'Академия музыкального продюсера', close() {}};
    }
    check(fingerprint === OPS_HASH, 'Неизвестная версия HTML. Выберите проверенный исходник ОПСДиСД или музыкальной академии.');
  }
  if (json) check(json.size <= OLD_JSON_LIMIT, 'Старый JSON превышает 180 МБ. Используйте более компактную копию старой академии.');
  const parsed=json?await parseJson(json):null;
  check(!isMusicLegacy(parsed),'Для первого импорта старого музыкального журнала выберите одновременно исходный HTML и JSON.');
  const old = json ? journalFile(parsed) : null;
  const program = await programFromCatalog(await loadCatalog(), old?.journal.minutes ?? 60);
  const data = html ? program.data : emptyPayload();
  const warnings = [];
  let files = new Map();
  if (old) {
    if (!html) {
      const ids = new Set(currentProgram.lessons.map(row => row.id));
      const known = [...Object.keys(old.journal.records), ...old.files.map(file => file?.lesson)]
        .filter(key => program.lessons.has(key));
      check(known.every(key => ids.has(program.lessons.get(key))), 'Сначала импортируйте HTML ОПСДиСД или выберите его вместе с JSON.');
    }
    await addJournal(data, old.journal, program.lessons, warnings);
    files = await addOldFiles(data, old.files, program.lessons, warnings);
  }
  return { data, files, warnings, source: old ? 'Копия ОПСДиСД' : 'Программа ОПСДиСД', close() {} };
}

function validDocument(document) {
  return isObject(document) && uuidPattern.test(document.id) && uuidPattern.test(document.lesson_id) &&
    typeof document.name === 'string' && Object.hasOwn(DOCUMENT_MIME_TYPES, document.extension) &&
    Number.isSafeInteger(document.size_bytes) && document.size_bytes > 0 && document.size_bytes <= MAX_DOCUMENT_BYTES &&
    hashPattern.test(document.sha256);
}

function archiveName(document) { return 'documents/' + document.id + '.' + document.extension; }

export function validatePayload(data) {
  check(isObject(data) && Object.keys(data).length === GROUPS.length && GROUPS.every(group => Array.isArray(data[group]) &&
    data[group].every(row => isObject(row) && !Object.hasOwn(row,'owner_id'))), 'Неверная структура учебных данных.');
  check(data.documents.every(validDocument), 'Неверные метаданные документа.');
  const program = new Map(data.program.map(row => [row.id, row]));
  const refs = new Map(data.references.map(row => [row.id, row]));
  const reviews = new Map(data.reviews.map(row => [row.id, row]));
  const attempts = new Map(data.attempts.map(row => [row.id, row]));
  const schedules = new Map(data.schedules.map(row => [row.id, row]));
  const lesson = id => program.get(id)?.kind === 'lesson';
  const academy = id => program.get(id)?.kind === 'academy';
  const parentKind = { lesson: 'module', module: 'academy' };
  const belongs = (id, from) => lesson(id) && program.get(program.get(id).parent_id)?.parent_id === from;
  check(program.size === data.program.length && data.program.every(row => uuidPattern.test(row.id) &&
    (row.kind === 'academy' ? row.parent_id === null : Object.hasOwn(parentKind,row.kind) &&
      program.get(row.parent_id)?.kind === parentKind[row.kind])), 'В архиве нарушены связи программы.');
  check(refs.size === data.references.length && data.references.every(row => uuidPattern.test(row.id) && academy(row.academy_id) && Array.isArray(row.blocks)) &&
    data.links.every(row => belongs(row.lesson_id,row.academy_id) && refs.get(row.reference_id)?.academy_id === row.academy_id), 'В архиве нарушены связи справочника.');
  check(reviews.size === data.reviews.length && attempts.size === data.attempts.length &&
    data.attempts.every(row => uuidPattern.test(row.id) && lesson(row.lesson_id) && isScore(row.score) &&
      isDate(row.local_date) && ['lesson','review'].includes(row.kind) &&
      (row.review_id == null || (row.kind === 'review' && reviews.get(row.review_id)?.lesson_id === row.lesson_id))) &&
    data.reviews.every(row => uuidPattern.test(row.id) && lesson(row.lesson_id) && isDate(row.due_date) &&
      (row.completion_attempt_id == null || attempts.get(row.completion_attempt_id)?.review_id === row.id)) &&
    data.notes.every(row => lesson(row.lesson_id)), 'В архиве нарушены связи оценок, заметок или повторений.');
  const activeMusicReviews=new Set();
  for(const row of data.attempts) check(row.work==null||(musicPayloadLesson(data,row.lesson_id)&&typeof row.work==='string'&&row.work.length<=20000),'Неверное описание практической работы.');
  for(const row of data.reviews){
    const music=musicPayloadLesson(data,row.lesson_id);
    check(Number.isInteger(row.step)&&row.step>=1&&row.step<=32767&&(music?Number.isInteger(row.music_interval)&&row.music_interval>=1&&row.music_interval<=7:row.step<=5&&row.music_interval==null&&row.retired_at==null),'Неверный интервал повторения.');
    check(row.retired_at==null||row.completed_at==null,'Противоречивое состояние повторения.');
    if(music&&row.completed_at==null&&row.retired_at==null){check(!activeMusicReviews.has(row.lesson_id),'Дублирующее активное музыкальное повторение.');activeMusicReviews.add(row.lesson_id);}
  }
  check(data.documents.every(row => lesson(row.lesson_id) && (!isMusicOnlyExtension(row.extension)||musicPayloadLesson(data,row.lesson_id))) && schedules.size === data.schedules.length &&
    data.schedules.every(row => uuidPattern.test(row.id) && academy(row.academy_id) && (row.lesson_id == null || belongs(row.lesson_id,row.academy_id))) &&
    data.exceptions.every(row => schedules.has(row.schedule_id)), 'В архиве нарушены связи документов или расписания.');
}

async function readArchive(blob, progress) {
  check(blob.size <= ARCHIVE_LIMIT, 'Архив превышает 1,15 ГБ.');
  const { ZipReader, BlobReader, BlobWriter } = globalThis.zip;
  const reader = new ZipReader(new BlobReader(blob));
  try {
    const entries = new Map();
    let total = 0;
    for await (const entry of reader.getEntriesGenerator()) {
      check(!entry.directory && !entry.encrypted && entry.compressionMethod === 0 && entry.compressedSize === entry.uncompressedSize && !entries.has(entry.filename) &&
        (/^(manifest\.json|data\.json)$/.test(entry.filename)||new RegExp('^documents/[0-9a-f-]{36}\\.('+Object.keys(DOCUMENT_MIME_TYPES).join('|')+')$').test(entry.filename)),
      'В архиве есть повторяющиеся или неподдерживаемые имена.');
      total += entry.uncompressedSize;
      check(total <= ARCHIVE_LIMIT && entries.size < 50000, 'Объём распакованного архива превышает предел проверки.');
      entries.set(entry.filename, entry);
    }
    const raw = async (path, limit, contentType) => {
      const entry = entries.get(path);
      check(entry && entry.uncompressedSize <= limit, 'Не найден или превышает размер файл ' + path + '.');
      const output = await entry.getData(new BlobWriter(contentType), { checkSignature: true, useWebWorkers: false });
      check(output.size === entry.uncompressedSize, 'Размер файла не совпал: ' + path);
      return output;
    };
    const manifest = await parseJson(await raw('manifest.json', METADATA_LIMIT, 'application/json'));
    check(isObject(manifest) && manifest.format === 'pla-backup' && [1,2].includes(manifest.version) &&
      Array.isArray(manifest.documents) && isObject(manifest.counts) && hashPattern.test(manifest.metadataSha256), 'Неизвестная версия архива PLA.');
    const metadata = await raw('data.json', METADATA_LIMIT, 'application/json');
    check(await sha256(metadata) === manifest.metadataSha256, 'Контрольная сумма учебных данных не совпала.');
    const data = await parseJson(metadata);
    validatePayload(data);
    check(GROUPS.every(group => manifest.counts[group] === data[group].length) &&
      entries.size === data.documents.length + 2 && manifest.documents.length === data.documents.length, 'Количество записей в архиве не совпало.');
    const byId = new Map(manifest.documents.filter(isObject).map(item => [item.id, item]));
    const files = new Map();
    for (const [index, document] of data.documents.entries()) {
      const path = archiveName(document);
      const declared = byId.get(document.id);
      check(declared?.path === path && declared.sha256 === document.sha256 && declared.size === document.size_bytes && !files.has(document.id),
        'Описание документа не совпало: ' + document.name);
      const read = async () => new File([await raw(path, MAX_DOCUMENT_BYTES, DOCUMENT_MIME_TYPES[document.extension])], document.name);
      const checked = await inspectDocument(await read(),{allowMusic:musicPayloadLesson(data,document.lesson_id)});
      check(checked.sha256 === document.sha256 && checked.size === document.size_bytes, 'Контрольная сумма документа не совпала: ' + document.name);
      files.set(document.id, read);
      progress('Проверено документов: ' + (index + 1) + ' из ' + data.documents.length + '.');
    }
    return { data, files, warnings: [], source: 'Резервная копия PLA', close: () => reader.close() };
  } catch (error) {
    await reader.close();
    throw error;
  }
}

export async function loadTransfer(files, loadCatalog, currentProgram, progress = () => {}) {
  const items = Array.from(files);
  check(items.length > 0 && items.length <= 2, 'Выберите один ZIP, либо один HTML и один JSON.');
  if (items.length === 1 && /\.zip$/i.test(items[0].name)) return readArchive(items[0], progress);
  return readLegacy(items, loadCatalog, currentProgram);
}

export async function writeBackup(bundle, downloadDocument, verifyVersion, writable, onProgress = () => {}) {
  const { ZipWriter, BlobWriter, BlobReader } = globalThis.zip;
  const { data, paths } = bundle;
  validatePayload(data);
  const metadata = new Blob([JSON.stringify(data)], { type: 'application/json' });
  check(metadata.size <= METADATA_LIMIT, 'Объём учебных данных превышает предел этого формата копии.');
  const size = data.documents.reduce((sum, row) => sum + row.size_bytes, metadata.size);
  check(size <= ARCHIVE_LIMIT - 5_000_000, 'Архив превышает поддерживаемый размер.');
  check(writable || size <= MEMORY_LIMIT, 'Для этой копии откройте PLA на компьютере в Chrome или Edge и разрешите сохранение сразу на диск.');
  const destination = writable?.getWriter();
  try {
    const out = destination ? new WritableStream({ write: chunk => destination.write(chunk), close: () => destination.close() })
      : new BlobWriter('application/zip');
    const writer = new ZipWriter(out, { level: 0, useWebWorkers: false });
    const manifest = {
      format: 'pla-backup', version: data.program.some(row=>row.kind==='academy'&&row.id===MUSIC_ACADEMY_ID)?2:1, createdAt: new Date().toISOString(),
      metadataSha256: await sha256(metadata),
      counts: Object.fromEntries(GROUPS.map(group => [group, data[group].length])),
      documents: data.documents.map(item => ({ id: item.id, path: archiveName(item), size: item.size_bytes, sha256: item.sha256 })),
    };
    for (const [index, document] of data.documents.entries()) {
      check(typeof paths[document.id] === 'string', 'Документ в базе не связан с хранилищем.');
      const blob = await downloadDocument(paths[document.id]);
      check(blob.size === document.size_bytes && await sha256(blob) === document.sha256, 'Файл не совпал с записью: ' + document.name);
      await writer.add(archiveName(document), new BlobReader(blob));
      onProgress('Скопировано документов: ' + (index + 1) + ' из ' + data.documents.length + '.');
    }
    await writer.add('data.json', new BlobReader(metadata));
    await writer.add('manifest.json', new BlobReader(new Blob([JSON.stringify(manifest)], { type: 'application/json' })));
    await verifyVersion(bundle.version);
    return await writer.close();
  } catch (error) {
    await destination?.abort(error).catch(() => {});
    throw error;
  } finally {
    destination?.releaseLock();
  }
}
