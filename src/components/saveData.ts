/**
 * Посетитель включил экономию трафика (Data Saver в Chrome, «Экономия трафика» в Яндекс Браузере):
 * ролики на страницах сами не запускаем — остаются обложки. Только в браузере (вызывать из эффектов).
 */
export function saveData(): boolean {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return Boolean(c?.saveData);
}
