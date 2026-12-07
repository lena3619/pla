// Spreadsheet formula injection is prevented for user-controlled text fields.
const cell=v=>{let s=String(v??'');if(/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
export function musicReportCSV(rows){const header=['ID','Модуль','Тема','Вид','Оценка','Статус','Повторить','Артефакт','Ошибки','Уровень компетенции'];return '\uFEFF'+[header,...rows].map(row=>row.map(cell).join(';')).join('\r\n');}
