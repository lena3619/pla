// Reimplemented from the producer academy's three arithmetic models. No imported scripts run.
const amount = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const money = n => amount.format(n) + ' ₽';
function nonnegative(...values) {
  if (!values.every(x => Number.isFinite(x) && x >= 0)) throw new Error('Введите неотрицательные конечные числа.');
}
function finiteResult(...values) {
  if (!values.every(Number.isFinite)) throw new Error('Результат слишком велик для расчёта.');
}
export function projectEconomics(production, marketing, other, revenue) {
  nonnegative(production, marketing, other, revenue);
  const costs = production + marketing + other, net = revenue - costs, roi = costs ? net / costs * 100 : null;
  finiteResult(costs, net, ...(roi === null ? [] : [roi]));
  return { costs, revenue, net, roi };
}
export function royaltyWaterfall(gross, feePercent, remainingCosts, artistPercent) {
  nonnegative(gross, feePercent, remainingCosts, artistPercent);
  if (feePercent > 100 || artistPercent > 100) throw new Error('Проценты должны быть от 0 до 100.');
  const after = gross * (1 - feePercent / 100), fee = gross - after;
  const recoup = Math.min(remainingCosts, after), pool = after - recoup, artist = pool * (artistPercent / 100);
  return { gross, fee, after, recoup, pool, artist, owner: pool - artist, unrecouped: remainingCosts - recoup };
}
export function splitSheet(raw) {
  const lines = raw.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  if (!lines.length) throw new Error('Введите хотя бы одного участника.');
  let total = 0;
  const rows = lines.map((line, index) => {
    const parts = line.split(';');
    const name = parts[0]?.trim(), value = parts[1]?.trim();
    const share = Number(value?.replace(',', '.'));
    if (parts.length !== 2 || !name || !value || !Number.isFinite(share) || share < 0 || share > 100) {
      throw new Error('Строка ' + (index + 1) + ': введите имя; процент от 0 до 100.');
    }
    total += share;
    return { name, share };
  });
  return { rows, total, correct: Math.abs(total - 100) < 0.00001 };
}
function numberField(name, label, value, max = '') {
  return `<label class="field"><span>${label}</span><input name="${name}" type="number" min="0" ${max ? 'max="' + max + '"' : ''} step="any" required value="${value}"></label>`;
}
const submit = '<button type="submit" class="button">Рассчитать</button><p class="notice music-result" role="status" hidden></p>';
export function mountMusicCalculators(panel) {
  const section = document.createElement('div');
  section.className = 'stack section-gap';
  section.innerHTML = `<form class="music-tool" data-music-tool="project"><h3>1. Экономика музыкального проекта</h3><div class="controls">${numberField('production','Производство, ₽',250000)}${numberField('marketing','Маркетинг, ₽',180000)}${numberField('other','Иные расходы, ₽',70000)}${numberField('revenue','Поступления, ₽',620000)}</div>${submit}</form>
  <form class="music-tool" data-music-tool="royalty"><h3>2. Условный waterfall по роялти</h3><div class="controls">${numberField('gross','Валовые поступления, ₽',1000000)}${numberField('fee','Комиссия, %',15,'100')}${numberField('costs','Невозмещённые затраты, ₽',200000)}${numberField('artist','Доля артиста, %',40,'100')}</div>${submit}</form>
  <form class="music-tool" data-music-tool="splits"><h3>3. Проверка split sheet</h3><label class="field"><span>Участники и доли — имя; процент</span><textarea name="splits" rows="5" required>Автор музыки; 50\nАвтор текста; 30\nСоавтор; 20</textarea></label>${submit}</form>
  <p class="muted small">Расчёты выполняются в открытой вкладке, результаты автоматически не сохраняются. При необходимости внесите их в заметки урока.</p>`;
  panel.append(section);
  for (const form of section.querySelectorAll('form')) form.addEventListener('submit', event => {
    event.preventDefault();
    const f = new FormData(form), result = form.querySelector('[role="status"]');
    const num = name => { const raw = String(f.get(name) ?? '').trim(); return raw ? Number(raw) : NaN; };
    result.hidden = false;
    try {
      if (form.dataset.musicTool === 'project') {
        const x = projectEconomics(num('production'),num('marketing'),num('other'),num('revenue'));
        result.textContent = `Расходы: ${money(x.costs)}\nПоступления: ${money(x.revenue)}\nДенежный результат: ${money(x.net)}\nROI: ${x.roi === null ? 'не определён (нулевые расходы)' : amount.format(x.roi) + '%'}`;
      } else if (form.dataset.musicTool === 'royalty') {
        const x = royaltyWaterfall(num('gross'),num('fee'),num('costs'),num('artist'));
        result.textContent = `Валовые поступления: ${money(x.gross)}\nКомиссия: ${money(x.fee)}\nПосле комиссии: ${money(x.after)}\nВозмещение: ${money(x.recoup)}\nБаза распределения: ${money(x.pool)}\nАртист: ${money(x.artist)}\nОставшаяся доля: ${money(x.owner)}\nНевозмещённый остаток: ${money(x.unrecouped)}`;
      } else {
        const x = splitSheet(String(f.get('splits') ?? ''));
        result.textContent = `Итого: ${amount.format(x.total)}% — ${x.correct ? 'арифметически корректно' : (x.total > 100 ? 'превышение' : 'недостаток') + ' на ' + amount.format(Math.abs(x.total-100)) + ' п.п.'}\n` + x.rows.map(r => `${r.name}: ${amount.format(r.share)}%`).join(' · ');
      }
    } catch (error) { result.textContent = error.message; }
  });
}
