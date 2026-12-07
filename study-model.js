import { programRows } from './program.js';

export function activeLessons(program, academyId = '') {
  return programRows(program, 'academy').filter(academy => !academyId || academy.id === academyId)
    .flatMap(academy => programRows(program, 'module', academy.id).flatMap(module =>
      programRows(program, 'lesson', module.id).map(lesson => ({ lesson, module, academy }))));
}

export function isPassed(result, passingScore) {
  return result?.passed ?? (result?.score >= passingScore);
}

export function lessonResult(result, passingScore) {
  if (!result) return 'Не начат';
  return (isPassed(result, passingScore) ? 'Пройден' : 'На доработку') + ' · ' + result.score + '/100';
}

export function progressCounts(rows, { results, passingScore }) {
  const exams = rows.filter(row => row.lesson.type === 'Экзамен');
  const passed = row => isPassed(results[row.lesson.id], passingScore);
  return { lessons: rows.length, passed: rows.filter(passed).length,
    exams: exams.length, passedExams: exams.filter(passed).length };
}

export function currentReviews(rows, { reviews, results, passingScore, today }) {
  const lessonById = new Map(rows.map(row => [row.lesson.id, row]));
  return reviews.filter(review => lessonById.has(review.lesson_id) && isPassed(results[review.lesson_id], passingScore))
    .map(review => ({ ...review, ...lessonById.get(review.lesson_id),
      group: review.due_date < today ? 'overdue' : review.due_date === today ? 'today' : 'future' }));
}

export function displayDate(value) {
  return value.split('-').reverse().join('.');
}
