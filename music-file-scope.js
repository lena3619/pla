import { MUSIC_ACADEMY_ID } from './music-meta.js';
export function musicLesson(program,id){
  const lesson=program?.lessons?.find(row=>row.id===id);
  return !!lesson&&program.modules.some(row=>row.id===lesson.parentId&&row.parentId===MUSIC_ACADEMY_ID);
}
export function musicPayloadLesson(data,id){
  const lesson=data?.program?.find(row=>row.kind==='lesson'&&row.id===id);
  return !!lesson&&data.program.some(row=>row.kind==='module'&&row.id===lesson.parent_id&&row.parent_id===MUSIC_ACADEMY_ID);
}
