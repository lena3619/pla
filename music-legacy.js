import { MUSIC_LESSONS } from './music-meta.js';
import { musicAuxFromJournal, validMusicAux } from './music-aux-store.js';
import { inspectDocument, MAX_DOCUMENT_BYTES } from './document-format.js';
import { addDays } from './schedule-model.js';
const ids=new Map(Object.entries(MUSIC_LESSONS).map(([id,m])=>[m.originalId,id]));
const intervals=[1,3,7,14,30,60,120];
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const check=(x,msg)=>{if(!x)throw Error(msg);};
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&!x.startsWith('0000')&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const score=x=>Number.isInteger(x)&&x>=0&&x<=100;
const text=x=>typeof x==='string'&&x.length<=20000;
const timestamp=d=>d+'T12:00:00Z';
async function idFor(key){const h=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('PLA/music-legacy-v1/'+key))),x=>x.toString(16).padStart(2,'0')).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-8'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20,32);}
export function isMusicLegacy(x){return x?.format==='ops-music-producer-full-v1'||x?.academy==='ops-music-producer-academy-v1';}
// Deliberately strict: no invented dates, no dropped records, no silent coercion.
// This adapter is for first import only; existing academy must use normal PLA backup/restore.
export async function addMusicLegacy(data,value){
  const full=value?.format==='ops-music-producer-full-v1',journal=full?value.journal:value;
  check(object(journal)&&journal.version===1&&journal.academy==='ops-music-producer-academy-v1'&&object(journal.records)&&(!full||Array.isArray(value.files)),'Неверный формат музыкального журнала.');
  const aux=musicAuxFromJournal(journal);
  check(validMusicAux(aux)&&new TextEncoder().encode(JSON.stringify(aux)).length<=1900000,'Дневник, тесты или компетенции не прошли проверку. Исходная копия не изменена.');
  const source=data.sources.find(s=>s.format==='music-html-v1');check(source,'Не найдена музыкальная программа.');source.original_settings.music_aux=aux;
  let ordinal=0;
  const warnings=[];
  for(const [key,r] of Object.entries(journal.records)){
    const lesson=ids.get(key),row=data.program.find(x=>x.id===lesson);
    check(row&&object(r)&&Array.isArray(r.history)&&r.history.length>0,`Урок ${key}: нет проверяемой истории; импорт остановлен.`);
    const required=row.lesson_type!=='Урок';let step=0,interval=0,active,lastLesson,lastEntry;
    async function queue(base,i){check(step<32767,`Урок ${key}: слишком много повторений.`);step++;interval=i;active={id:await idFor(`review:${key}:${step}`),lesson_id:lesson,step,music_interval:i,cycle_date:base,due_date:addDays(base,intervals[i-1]),completed_at:null,completion_attempt_id:null,legacy_completed:false,retired_at:null};check(date(active.due_date),`Урок ${key}: дата вне диапазона.`);data.reviews.push(active);}
    for(const [index,a] of r.history.entries()){
      check(object(a)&&date(a.date)&&score(a.score)&&text(a.errors)&&text(a.work)&&['Урок','Практикум','Экзамен','Повторение'].includes(a.kind)&&(!lastEntry||a.date>=lastEntry.date),`Урок ${key}: неподдерживаемая запись истории ${index+1}.`);
      check(!required||a.score<80||a.work.trim(),`Урок ${key}: отсутствует работа для зачёта.`);
      const attempt={id:await idFor(`attempt:${key}:${index}:${JSON.stringify([a.date,a.kind,a.score,a.errors,a.work])}`),lesson_id:lesson,kind:a.kind==='Повторение'?'review':'lesson',review_id:null,ordinal:++ordinal,score:a.score,errors:a.errors,work:a.work,local_date:a.date,created_at:timestamp(a.date)};
      if(attempt.kind==='lesson'){
        check(a.kind===({Урок:'Урок',Кейс:'Практикум',Экзамен:'Экзамен'}[row.lesson_type]),`Урок ${key}: вид занятия не совпадает.`);
        if(active){active.retired_at=timestamp(a.date);active=null;}
        lastLesson=a;if(a.score>=80)await queue(a.date,1);
      }else{
        check(active,`Урок ${key}: повторение без зачтённого занятия.`);attempt.review_id=active.id;
        if(a.score>=80){active.completed_at=timestamp(a.date);active.completion_attempt_id=attempt.id;await queue(a.date,Math.min(interval+1,7));}
        else active.due_date=addDays(a.date,1);
      }
      data.attempts.push(attempt);lastEntry=a;
    }
    check(lastLesson&&score(r.score)&&r.score===lastLesson.score&&text(r.errors)&&text(r.work)&&r.errors===lastEntry.errors&&r.work===lastEntry.work,`Урок ${key}: итоговая запись расходится с историей.`);
    check(!required||r.score<80||Boolean(r.work.trim())===Boolean(lastLesson.work.trim()),`Урок ${key}: старый итог зачёта не совпадает с новым правилом.`);
    if(active){check(date(r.due)&&Number.isInteger(r.repeats)&&r.repeats===interval-1,`Урок ${key}: не удалось подтвердить интервал повторения.`);active.due_date=r.due;}
    else check(r.due==null,`Урок ${key}: противоречивая дата повторения.`);
  }
  if(data.attempts.length)warnings.push('История сохранена с исходными календарными датами; точное время отсутствовало и технически обозначено 12:00 UTC. Предыдущие сроки восстановлены по алгоритму исходника; текущий срок взят из копии.');
  const files=new Map();let total=0;
  for(const f of full?value.files:[]){
    check(object(f)&&typeof f.id==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(f.id)&&ids.has(f.lesson)&&typeof f.name==='string'&&typeof f.data==='string'&&f.data.length<=Math.ceil(MAX_DOCUMENT_BYTES/3)*4&&typeof f.created==='string'&&Number.isFinite(Date.parse(f.created)),'Повреждённый или слишком большой файл музыкальной копии. Импорт остановлен.');
    const id=await idFor('file:'+f.id);check(!files.has(id),'Повтор ID файла.');
    const read=()=>new File([Uint8Array.from(atob(f.data),c=>c.charCodeAt(0))],f.name);
    const info=await inspectDocument(read(),{allowMusic:true});total+=info.size;check(total<=900000000,'Музыкальная копия превышает лимит хранения.');
    data.documents.push({id,lesson_id:ids.get(f.lesson),name:info.name,extension:info.extension,size_bytes:info.size,sha256:info.sha256,created_at:new Date(f.created).toISOString()});files.set(id,read);
  }
  return {files,warnings};
}
