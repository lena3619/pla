// Safe, local data extraction. This module never executes or displays imported HTML.
import { MUSIC_HTML_HASH } from './music-meta.js';
const NS = '583c3ed3-8d64-5f42-b724-868781a488be';
const encoder = new TextEncoder();
const GROUPS = ['program','references','links','profile','notes','reviews','attempts','schedules','exceptions','documents','sources'];
const roles = {P:'Музыкальное продюсирование и студия',A:'Развитие артиста и A&R',B:'Бизнес и продюсерское агентство'};
const theme = {background:'#f4f6f7',paper:'#ffffff',text:'#17292e',deep:'#10282d',accent:'#176c69',accent_secondary:'#248e82',highlight:'#d8f57e'};
const element = (t,...c) => ({t,c});
const p = t => element('p',t);
const heading = t => element('h3',t);
const labeled = (label,t) => element('p',element('strong',label+' '),t);
const a = r => ({t:'a',c:[r.title],href:r.url});
function node(id,kind,parent_id,title,position,fields={}) {return {id,kind,parent_id,title,position,archived_at:null,minutes:null,lesson_type:null,goal:null,sources:null,prompt:null,...fields};}
async function uuidFor(key) {
  const prefix=Uint8Array.from(NS.replaceAll('-','').match(/../g),s=>parseInt(s,16));
  const suffix=encoder.encode(key); const bytes=new Uint8Array(prefix.length+suffix.length);bytes.set(prefix);bytes.set(suffix,prefix.length);
  const d=new Uint8Array(await crypto.subtle.digest('SHA-1',bytes)).slice(0,16); d[6]=(d[6]&15)|80;d[8]=(d[8]&63)|128;
  const h=Array.from(d,x=>x.toString(16).padStart(2,'0')).join('');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
function promptFor(D,m,mi,l,kind,minutes,RES,word=false) {
  const typ={exam:'МОДУЛЬНЫЙ ЭКЗАМЕН',lab:'ПРАКТИЧЕСКАЯ МАСТЕРСКАЯ',lesson:'САМОСТОЯТЕЛЬНЫЙ УРОК'}[kind];
  const srcs=m.refs.map(k=>RES[k].title+' — '+RES[k].url).join(' | ');
  const laws=m.laws||'применимое гражданское, трудовое, рекламное и авторское право по фактам проекта; при отсутствии правового вопроса не подменяй музыкальные навыки юридической лекцией.';
  const head=INTRO+`Фаза: ${D.phases[m.phase].name}. Модуль ${mi+1}: ${m.title}. Занятие ${l.id}: ${l.title}. Формат: ${typ}. Продолжительность: ${minutes} минут занятия + индивидуальная практика.\n\nЦель модуля: ${m.goal}.\nКонтрольный результат: ${m.output}.\nПрактический кейс: ${m.case}.\nТема этого занятия: ${l.title}.\nПриоритетные источники: ${srcs}.\nПравовые ориентиры: ${laws}.\n\n`;
  const task={exam:EXAM_TASK,lab:LAB_TASK,lesson:LESSON_TASK}[kind];
  return word ? head+DOC_TAIL.replace('{id}',l.id).replace('{title}',()=>l.title) : head+'\n\n'+task+TAIL;
}
export async function programFromMusicHtml(html) {
  const text=await html.text();const marker='window.ACADEMY_DATA=';const start=text.indexOf(marker);const end=text.indexOf(';</script>',start);
  if(start<0||end<0)throw new Error('В музыкальном HTML не найден проверенный блок данных.');
  const D=JSON.parse(text.slice(start+marker.length,end));
  if(D.modules.length!==41||D.phases.length!==7||D.resources.length!==39)throw new Error('Неожиданный состав музыкальной программы.');
  const keys=['academy','source:html',...['overview','laws','books','templates','practice','quiz','calculators','portfolio',...D.resources.map(r=>r.id),...D.modules.map((_,i)=>'module:'+(i+1))].map(k=>'ref:'+k),...D.modules.flatMap((_,i)=>['music-producer-v1:module:'+(i+1),...Array.from({length:7},(_,j)=>'music-producer-v1:lesson:'+(i+1)+'.'+(j+1))])];
  const ids=new Map(await Promise.all(keys.map(async k=>[k,await uuidFor(k)])));const uid=k=>ids.get(k);
  const data=Object.fromEntries(GROUPS.map(g=>[g,[]]));const academy=uid('academy');
  const addRef=(key,title,blocks)=>{const id=uid('ref:'+key);data.references.push({id,academy_id:academy,title,position:data.references.length,blocks});return id;};
  const link=(lesson_id,reference_id)=>data.links.push({academy_id:academy,lesson_id,reference_id});
  data.program.push(node(academy,'academy',null,'Академия музыкального продюсера',0));
  addRef('overview','Музыкальная академия — учебный маршрут и правила',[
    p('Карманная академия музыкального продюсера и владельца продюсерского агентства'),p('41 модуль, 287 занятий: 205 уроков, 41 практикум и 41 экзамен. Россия и международная практика.'),
    heading('Семь этапов'),...D.phases.map((ph,i)=>element('details',element('summary',ph.name),p(ph.desc),element('ol',...D.modules.filter(m=>m.phase===i).map(m=>element('li',m.title))))),
    heading('Три профессиональных трека'),...Object.entries(roles).map(([k,v])=>labeled(k,v)),
    heading('Учебный цикл'),p('Изучить занятие, выполнить практическую работу, получить внешнюю оценку, записать ошибки и результат в карточку урока PLA. Для зачёта практикума и экзамена исходная академия требовала описание выполненной работы; внесите его в заметки урока.'),
    p('Критерии: профессиональные знания 25, глубина метода 25, применение и результат 30, аргументация / правовая и коммерческая аккуратность 20. Проходной балл 80. График повторения в PLA соответствует единому ТЗ, а не исходной локальной схеме.'),
    p('Справочная программа не заменяет проверку актуального законодательства, требований платформ и технических стандартов. Не является государственной аккредитацией.')]);
  const RES=Object.fromEntries(D.resources.map(r=>[r.id,r])),refs={};
  for(const r of D.resources) refs[r.id]=addRef(r.id,r.title,[labeled('Категория:',r.group),element('p',a(r)),p(r.note)]);
  const laws=addRef('laws','Музыкальная академия — нормативная база',[p('Правовые режимы и применимость необходимо проверять на дату решения.'),...D.laws.map(r=>element('div',heading(r.jur+' — '+r.title),p(r.comment),element('p',a(RES[r.resource]))))]);
  addRef('books','Музыкальная академия — книги и литература',[p('Библиографию, редакции и доступность изданий уточнять. Зарубежная литература не заменяет российское право.'),...D.books.map(b=>element('div',heading(b.author+' — '+b.title),p(b.note)))]);
  addRef('templates','Музыкальная академия — 16 рабочих шаблонов',[p('Структуры для самостоятельной подготовки, не универсальные юридические формы.'),...D.templates.map(t=>element('details',element('summary',t.title),p(t.body)))]);
  addRef('practice','Музыкальная академия — ежедневная практика',[p('Рекомендуемая ежедневная практика. Результаты и ошибки можно записывать в заметки соответствующего урока PLA.'),element('ol',...D.practices.map(t=>element('li',element('strong',t.title+': '),t.desc))),p('Дневник: какая техника сработала, какая гипотеза не подтвердилась, что повторить?')]);
  addRef('quiz','Музыкальная академия — самопроверка (20 вопросов)',[p('Дополнение, а не замена практической аттестации. Цель: не менее 80% правильных ответов. Ответьте самостоятельно, затем откройте разбор.'),...D.questions.map((q,i)=>element('div',heading((i+1)+'. '+q.q),element('ol',...q.options.map(v=>element('li',v))),element('details',element('summary','Проверить ответ'),p('Правильный вариант: '+(q.answer+1)+'. '+q.options[q.answer]),p(q.why))))]);
  addRef('calculators','Музыкальная академия — рабочие калькуляторы',[p('Иллюстративные вычисления, не данные о фактических выплатах сервисов или стандартные условия контрактов.'),heading('Экономика музыкального проекта'),p('Расходы = производство + маркетинг + прочие расходы. Денежный результат = поступления − расходы. ROI = результат / расходы × 100% (при ненулевых расходах). Не учитывает налоги, дисконтирование, сроки и доли сторон автоматически.'),heading('Условный waterfall по роялти'),p('Поступления после комиссии = gross × (1 − комиссия/100). Возмещение = минимум остатка затрат и поступлений после комиссии. База = поступления после комиссии − возмещение. Доля артиста = база × процент артиста/100. Остаток = база − доля артиста. Реальный договор может предусматривать другую очередность.'),heading('Проверка split sheet'),p('Сумма долей должна равняться 100%. Проверка арифметики не устанавливает авторство или юридическую действительность распределения.')]);
  const portfolio=addRef('portfolio','Музыкальная академия — портфолио и компетенции',[p('Оценка подтверждается реальной самостоятельностью, а не чтением. 0 — не оценено; 1 — термины; 2 — объясняет метод; 3 — самостоятельно выполняет; 4 — уверенно решает сложные задачи; 5 — обучает и системно руководит, подтверждено внешними результатами.'),p('Оригинальные записи с подтверждёнными правами и кредитами; релизный и маркетинговый пакеты; отчёты по фактическим результатам; коммерческие договоры и royalty accounting; защита дипломного проекта перед независимыми специалистами.'),p('В PLA портфолио фиксируется через заметки и материалы уроков. Исходные аудио, MIDI и другие форматы храните в отдельном защищённом архиве; PLA по ТЗ принимает Word и PDF.')]);
  for(const [mi,m] of D.modules.entries()) {
    const mid=uid('music-producer-v1:module:'+(mi+1));const phase=D.phases[m.phase];data.program.push(node(mid,'module',academy,m.title,mi));
    const ls=Array.from({length:7},(_,j)=>{const kind=j===6?'exam':j===5?'lab':'lesson';return {id:(mi+1)+'.'+(j+1),title:j===6?(mi===40?'Экзамен: защита полного дипломного проекта':'Экзамен: защита проекта по модулю'):m.topics[j],kind,minutes:j===6?90:j===5?120:60};});
    const blocks=[labeled('Этап:',phase.name),labeled('Профессиональные треки:',m.roles.map(r=>roles[r]).join(', ')),labeled('Цель:',m.goal),labeled('Контрольный результат:',m.output),labeled('Кейс:',m.case)];
    if(m.laws)blocks.push(labeled('Правовые ориентиры:',m.laws));if(m.metrics)blocks.push(labeled('Метрики:',m.metrics));
    blocks.push(heading('Программа модуля'),element('ol',...ls.map(l=>element('li',l.id+' — '+l.title))),heading('Запросы на подготовку Word'),p('Раскройте нужное занятие и скопируйте запрос.'));
    for(const l of ls) blocks.push(element('details',element('summary',l.id+' — '+l.title),element('code',promptFor(D,m,mi,l,l.kind,l.minutes,RES,true))));
    const mr=addRef('module:'+(mi+1),'Модуль '+(mi+1)+' — '+m.title,blocks);
    for(const [j,l] of ls.entries()) {
      const lid=uid('music-producer-v1:lesson:'+l.id),kind={lesson:'Урок',lab:'Кейс',exam:'Экзамен'}[l.kind];
      data.program.push(node(lid,'lesson',mid,l.title,j,{minutes:l.minutes,lesson_type:kind,goal:m.goal,sources:m.refs.map(k=>({label:RES[k].title,url:RES[k].url})),prompt:promptFor(D,m,mi,l,l.kind,l.minutes,RES)}));
      for(const rid of [mr,...m.refs.map(k=>refs[k])])link(lid,rid);if(m.laws)link(lid,laws);if(kind!=='Урок')link(lid,portfolio);
    }
  }
  data.sources.push({id:uid('source:html'),label:'Музыкальный продюсер — программа и справочник',format:'music-html-v1',fingerprint:MUSIC_HTML_HASH,original_settings:{source:'ops-music-producer-academy-v1',phase_count:7,theme,original_review_intervals:[1,3,7,14,30,60,120]}});
  return data;
}
const INTRO = "Проект ОПСДиСД. Карманная академия музыкального продюсера и владельца агентства. Я изучаю профессию музыкального продюсера в России и на международном рынке до экспертного уровня.\n\n";
const LESSON_TASK = "Подготовь развёрнутую самодостаточную лекцию уровня профессиональной музыкальной академии. Структура: результат, словарь терминов, система знаний, причинно-следственная логика, техники, пошаговый workflow, конкретные рабочие примеры, типовые ошибки, альтернативные стратегии, отраслевые метрики, связь с деньгами/правами/командой там, где релевантно; разбор кейса с обеих сторон; 5 контрольных вопросов и 2 самостоятельных задания без готового решения. Для практических тем давай технические параметры как проверяемые ориентиры, не выдумывай единые стандарты площадок.";
const LAB_TASK = "Проведи подробную творческую мастерскую: постановка задачи и ограничения, рекомендуемый профессиональный workflow, критерии качества, контрольные точки, формат сдачи. Дай творческую задачу по кейсу и дождись готовой работы; не представляй абстрактный перечень вместо практики.";
const EXAM_TASK = "Проведи строгий практический экзамен без готовых ответов: 5–7 ситуационных заданий по всему модулю, устная защита решения, негативный сценарий, финансовый/правовой/творческий контраргумент по теме. Сначала только условия задач и критерии, затем проверяй мои ответы по одному.";
const TAIL = "\n\nОпирайся на проверенные первичные и профессиональные источники, указывай конкретные разделы для чтения и работающие ссылки. Для любых законов и платформенных правил проверяй юрисдикцию, действующую редакцию, дату, территорию, участников и условия; отделяй российский, американский, европейский режимы и условия договоров. Не выдумывай судебные дела, тарифы, стриминговые ставки, гарантии продвижения, музыкальные права и технические стандарты. Предлагай этичную и законную практику; указывай пределы знаний. Поясняй отличие музыкального произведения, исполнения и фонограммы, когда это имеет значение.\n\nДавай проверочные задания ПО ОДНОМУ и ожидай моего ответа. После завершения оцени по 100-балльной шкале: профессиональные знания 25, глубина метода 25, применение и результат 30, аргументация/правовая и коммерческая аккуратность 20. Проходной балл 80. Отдельно укажи ошибки, как их исправить, что положить в портфолио и что повторить. Не ставь оценку до моей работы.";
const DOC_TAIL = "\n\nПодготовь именно самостоятельный развёрнутый учебный материал в Word (.docx) с названием «Урок {id} — {title}». Он должен быть пригоден для изучения без устного преподавателя. Включи цель, результаты, развёрнутую систему теории и методов, точные определения, профессиональный workflow, оригинальные примеры, таблицы и схемы, отраслевые метрики, типичные ошибки, проверенные ссылки на первоисточники и конкретное самостоятельное чтение. В практических вопросах добавь рабочие чек-листы, мини-кейсы, критерии приёмки, контрольные вопросы и практические задания без готовых ответов. Правовые режимы РФ, США и ЕС не смешивай; проверяй действующие нормы и территориальную применимость. Не выдумывай источники, технические регламенты, выплаты и результаты музыкального продвижения. Оформи структурированный Word, проверь его читаемость и предоставь готовый .docx. Не проводи интерактивный экзамен и не выставляй оценку до выполнения мной заданий.";
