export function musicAuxDefault() {
  return {role:'all',minutes:60,levels:{},practice:{},dailyNotes:{},quizAnswers:{},settings:{goal:''}};
}
const allowed = Object.keys(musicAuxDefault());
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const int = (value,min,max) => Number.isInteger(value) && value>=min && value<=max;
const date = value => {
  if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith('0000')) return false;
  const parsed = new Date(value+'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10)===value;
};
const text = value => typeof value==='string' && Array.from(value).length<=20000;
export function validMusicAux(state) {
  if(!object(state) || Object.keys(state).length!==allowed.length || allowed.some(k=>!Object.hasOwn(state,k))) return false;
  if(!['all','P','A','B'].includes(state.role)||!int(state.minutes,1,240)) return false;
  if(!['levels','practice','dailyNotes','quizAnswers','settings'].every(k=>object(state[k]))) return false;
  if(Object.keys(state.settings).length!==1||!Object.hasOwn(state.settings,'goal')||!text(state.settings.goal)) return false;
  const numericKeys=(values,last,max)=>Object.entries(values).every(([k,v])=>/^(0|[1-9][0-9]?)$/.test(k)&&+k<=last&&int(v,0,max));
  return numericKeys(state.levels,40,5)&&numericKeys(state.quizAnswers,19,2)&&
    Object.entries(state.practice).every(([k,v])=>date(k)&&Array.isArray(v)&&v.length===5&&v.every(x=>typeof x==='boolean'))&&
    Object.entries(state.dailyNotes).every(([k,v])=>date(k)&&text(v));
}

export function musicAuxFromJournal(journal) {
  return Object.fromEntries(allowed.map(k => [k, structuredClone(journal[k] ?? musicAuxDefault()[k])]));
}
const errors = {
  '40001':'Дневник изменён на другом устройстве. Ваш вариант не записан. Скопируйте введённый текст и обновите данные.',
  '42501':'Доступ к академии закрыт. Войдите в PLA.',
  'PGRST202':'Модуль облачного дневника ещё не установлен.',
  PLA_MUSIC_ACADEMY_UNAVAILABLE:'Музыкальная академия не импортирована или находится в архиве.',
  PLA_MUSIC_SOURCE_MISSING:'Не найдена запись импорта музыкальной академии.',
  PLA_MUSIC_STATE_INVALID:'Данные дневника не прошли проверку или превышают лимит.',
};
function failure(error) {
  return Object.assign(new Error(errors[error?.message] ?? errors[error?.code] ?? 'Облачное сохранение не подтверждено. Повторите проверку.'),{code:error?.code});
}
function accept(data) {
  if (data?.schemaVersion !== 1 || !/^[0-9a-f]{64}$/.test(data.revision) ||
    !validMusicAux(data.state)) {
    throw new Error('Неизвестный формат облачного дневника.');
  }
  return structuredClone(data);
}
export function createMusicAuxStore(client) {
  const lifetime = new AbortController();
  let snapshot, working=false, reading;
  async function rpc(name,params={}) {
    lifetime.signal.throwIfAborted();
    const {data,error} = await client.rpc(name,params).abortSignal(lifetime.signal);
    lifetime.signal.throwIfAborted();
    if(error) throw failure(error);
    return accept(data);
  }
  return {
    async read() {
      if(working) throw new Error('Дождитесь сохранения дневника.');
      if(!reading) reading=rpc('pla_music_aux_read').then(value=>{snapshot=value;return value;});
      try{return structuredClone(await reading);}finally{reading=undefined;}
    },
    async write(state) {
      if(!snapshot) throw new Error('Сначала загрузите дневник.');
      if(working||reading) throw new Error('Дождитесь завершения предыдущей операции с дневником.');
      working=true;
      try {
        const payload=musicAuxFromJournal(state);
        if(!validMusicAux(payload))throw new Error('Проверьте поля и длину записей дневника.');
        snapshot=await rpc('pla_music_aux_write',{p_expected:snapshot.revision,p_state:payload});
        return structuredClone(snapshot);
      } finally {working=false;}
    },
    close(){lifetime.abort();snapshot=undefined;}
  };
}
