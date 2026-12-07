// A closed grammar for the original, trusted UI. Never evaluates markup as code.
const tabs = new Set(['home','program','lesson','review','practice','progress','quiz','tools','resources','law','templates','documents','portfolio','settings']);
const simple = new Set(['exportCSV','saveDailyNote','resetQuiz','calcProject','calcRoyalty','calcSplits','exportFull','saveGoal','exportProgress']);
const idPattern = /^(?:[1-9]|[1-3][0-9]|4[01])\.[1-7]$/;
const fileIdPattern = /^[a-zA-Z0-9-]{1,80}$/;
export function dispatchMusicAction(raw, type, el, event, a) {
  let m;
  if(type==='click') {
    if((m=/^go\('([a-z]+)'\)$/.exec(raw))&&tabs.has(m[1])) return a.go(m[1]);
    if((m=/^openLesson\('([^']+)'(?:,(true|false))?\)$/.exec(raw))&&idPattern.test(m[1])) return a.openLesson(m[1],m[2]==='true');
    if((m=/^copyPrompt\((true|false)\)$/.exec(raw))) return a.copyPrompt(m[1]==='true');
    if((m=/^([A-Za-z]+)\(\)$/.exec(raw))&&simple.has(m[1])) return a[m[1]]();
    if(raw==='window.print()') return a.print();
    if((m=/^copyTemplate\((\d{1,2})\)$/.exec(raw))&&Number(m[1])<16) return a.copyTemplate(Number(m[1]));
    if((m=/^chooseQuiz\((\d{1,2}),(\d)\)$/.exec(raw))&&Number(m[1])<20&&Number(m[2])<3) return a.chooseQuiz(Number(m[1]),Number(m[2]));
    if((m=/^getAttachment\('([^']+)',(true|false)\)$/.exec(raw))&&fileIdPattern.test(m[1])) return a.getAttachment(m[1],m[2]==='true');
    if((m=/^removeAttachment\('([^']+)'\)$/.exec(raw))&&fileIdPattern.test(m[1])) return a.removeAttachment(m[1]);
  } else if(type==='change') {
    if(raw==='setRole(this.value)'&&['all','P','A','B'].includes(el.value)) return a.setRole(el.value);
    if(raw==='programPhase=this.value;render()'&&/^(all|[0-6])$/.test(el.value)) return a.setProgramPhase(el.value);
    if(raw==='libraryCategory=this.value;render()') return a.setLibraryCategory(el.value);
    if(raw==='attachFiles(this)'&&el.type==='file') return a.attachFiles(el);
    if(raw==="importProgress(this.files[0]);this.value=''"&&el.type==='file') {const result=a.importProgress(el.files[0]);el.value='';return result;}
    if(raw==='importFull(this);'&&el.type==='file') return a.importFull(el);
    if((m=/^togglePractice\((\d),this.checked\)$/.exec(raw))&&Number(m[1])<5) return a.togglePractice(Number(m[1]),el.checked);
    if((m=/^levelChange\((\d{1,2}),this.value\)$/.exec(raw))&&Number(m[1])<41&&/^[0-5]$/.test(el.value)) return a.levelChange(Number(m[1]),el.value);
  } else if(type==='input') {
    if(raw==='updateProgramSearch(this.value,this.selectionStart)') return a.updateProgramSearch(el.value,el.selectionStart);
    if(raw==='updateLibrarySearch(this.value,this.selectionStart)') return a.updateLibrarySearch(el.value,el.selectionStart);
  } else if(type==='submit'&&raw==='saveGrade(event)') return a.saveGrade(event);
  throw new Error('Unsupported music action: '+type);
}
export function installMusicActions(root, actions) {
  for(const type of ['click','change','input','submit']) {
    root.addEventListener(type,event=>{
      const target=event.target.closest?.('[data-music-'+type+']');
      if(!target) return;
      if(type==='submit') event.preventDefault();
      try {
        Promise.resolve(dispatchMusicAction(target.getAttribute('data-music-'+type),type,target,event,actions)).catch(error=>console.error(error));
      } catch(error) {console.error(error);}
    });
  }
}
export function applyMusicFills(root) {
  for(const el of root.querySelectorAll('[data-music-fill]')) {
    const n=Number(el.getAttribute('data-music-fill'));
    if(Number.isFinite(n)) el.style.width=Math.max(0,Math.min(100,n))+'%';
  }
}
