export const LEAD_MINUTES = [5, 15, 30, 60];
export const MAX_DURATION = 10080;
export const SCHEDULE_KINDS = ['Урок', 'Кейс', 'Экзамен', 'Повторение'];

const dateTimeFormatters = new Map();

export function localParts(instant, zone) {
  if (!dateTimeFormatters.has(zone)) {
    dateTimeFormatters.set(zone, new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }));
  }
  const parts = Object.fromEntries(dateTimeFormatters.get(zone).formatToParts(new Date(instant))
    .map(({ type, value }) => [type, value]));
  return {
    date: parts.year.padStart(4, '0') + '-' + parts.month + '-' + parts.day,
    time: parts.hour + ':' + parts.minute,
  };
}

export function addDays(date, days) {
  const value = new Date(date + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().split('T')[0];
}

export function weekStart(date) {
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

export function eventsOnDay(events, day, zone) {
  return events.filter(event => {
    const start = localParts(event.starts_at, zone);
    const end = localParts(event.ends_at, zone);
    return start.date <= day && (end.date > day || (end.date === day && end.time !== '00:00'));
  });
}

export function overlappingEvents(events) {
  const active = events.filter(event => !event.cancelled).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const overlap = new Set();
  let farthest;
  for (const event of active) {
    if (farthest && Date.parse(event.starts_at) < Date.parse(farthest.ends_at)) {
      overlap.add(farthest.occurrence_key);
      overlap.add(event.occurrence_key);
    }
    if (!farthest || Date.parse(event.ends_at) > Date.parse(farthest.ends_at)) farthest = event;
  }
  return overlap;
}

export function remindersAt(snapshot, now) {
  const lead = snapshot.reminderMinutes * 60000;
  const localToday = localParts(now, snapshot.timeZone).date;
  const approaching = snapshot.agenda.filter(event => Date.parse(event.starts_at) - lead <= now && now < Date.parse(event.ends_at))
    .map(event => ({ key: event.occurrence_key, lessonId: event.lesson_id, at: event.starts_at,
      label: now < Date.parse(event.starts_at) ? 'Скоро занятие' : 'Занятие идёт', event }));
  const reviews = snapshot.reviewReminders.filter(item => Date.parse(item.starts_at) - lead <= now)
    .map(item => ({ key: item.item_key, lessonId: item.lesson_id, at: item.starts_at,
      label: localParts(item.starts_at, snapshot.timeZone).date < localToday ? 'Просрочено повторение' : 'Пора повторить' }));
  return [...approaching, ...reviews].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
