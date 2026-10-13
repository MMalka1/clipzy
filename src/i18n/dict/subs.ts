import type { Dict } from "../config";

/** 1 совпадение, 2 совпадения, 5 совпадений, 21 совпадение */
const matchesWord = (n: number) =>
  n % 10 === 1 && n % 100 !== 11
    ? "совпадение"
    : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)
      ? "совпадения"
      : "совпадений";

/** Вкладка «Текст» редактора: правка, добавление и удаление субтитров. */
const ru = {
  add: "Добавить субтитр",
  addHint: "Новый субтитр там, где стоит плейхед, — и сразу впишите текст",
  addAfter: "Добавить субтитр после этого",
  newText: "Новый субтитр",
  noRoom: "Рядом нет места для нового субтитра — сдвиньте или удалите соседний",
  undo: "Отменить",
  undoHint: "Отменить последнее изменение субтитров · Ctrl+Z",
  reset: "Вернуть как было",
  resetHint: "Вернуть субтитры, как их распознал Clipzy (можно отменить)",
  edited: "Сохранено в браузере",
  find: "Найти и заменить",
  findLabel: "Найти в субтитрах",
  findPlaceholder: "Найти…",
  replaceLabel: "Заменить на",
  replacePlaceholder: "Заменить на…",
  wholeWord: "Слово целиком",
  replaceAll: "Заменить везде",
  matches: (n: number) => (n ? `${n} ${matchesWord(n)} во всём видео` : "Ничего не нашлось"),
  replaced: (n: number) => `Заменено: ${n}`,
  closeFind: "Закрыть поиск",
  empty: "В этом фрагменте пока нет субтитров.",
  emptyHint: "Распознавание что-то пропустило? Добавьте субтитр и впишите текст сами.",
  noFound: "В этом фрагменте ничего не нашлось.",
  start: "Начало субтитра",
  end: "Конец субтитра",
  earlier: (edge: string) => `${edge}: раньше на 0,1 с`,
  later: (edge: string) => `${edge}: позже на 0,1 с`,
  timeHint: "Клик — перейти. Стрелки — сдвиг на 0,1 с, с Shift — на 0,5 с",
  split: "Разделить по курсору · Ctrl+Enter",
  merge: "Склеить со следующим",
  remove: "Удалить субтитр",
  selectWord: (w: string) => `Выделить «${w}» в тексте`,
  wordsOk: "Всё верно",
  wordsOkHint: "Слова распознаны верно — убрать подсказку",
  keys: "Enter — к следующему · Ctrl+Enter — разделить · Esc — отменить правку",
};

const en: typeof ru = {
  add: "Add subtitle",
  addHint: "A new subtitle at the playhead — type the text right away",
  addAfter: "Add a subtitle after this one",
  newText: "New subtitle",
  noRoom: "No room for a new subtitle here — move or delete a neighbouring one",
  undo: "Undo",
  undoHint: "Undo the last subtitle change · Ctrl+Z",
  reset: "Restore original",
  resetHint: "Bring back the subtitles as Clipzy transcribed them (can be undone)",
  edited: "Saved in this browser",
  find: "Find and replace",
  findLabel: "Find in subtitles",
  findPlaceholder: "Find…",
  replaceLabel: "Replace with",
  replacePlaceholder: "Replace with…",
  wholeWord: "Whole word",
  replaceAll: "Replace all",
  matches: (n: number) => (n ? `${n} ${n === 1 ? "match" : "matches"} in the whole video` : "No matches"),
  replaced: (n: number) => `Replaced: ${n}`,
  closeFind: "Close search",
  empty: "No subtitles in this part yet.",
  emptyHint: "Transcription missed something? Add a subtitle and type the text yourself.",
  noFound: "Nothing found in this part.",
  start: "Subtitle start",
  end: "Subtitle end",
  earlier: (edge: string) => `${edge}: 0.1 s earlier`,
  later: (edge: string) => `${edge}: 0.1 s later`,
  timeHint: "Click to jump. Arrow keys shift by 0.1 s, with Shift by 0.5 s",
  split: "Split at cursor · Ctrl+Enter",
  merge: "Merge with next",
  remove: "Delete subtitle",
  selectWord: (w: string) => `Select “${w}” in the text`,
  wordsOk: "Looks right",
  wordsOkHint: "The words are correct — hide this hint",
  keys: "Enter — next · Ctrl+Enter — split · Esc — undo edit",
};

const subs: Dict<typeof ru> = { ru, en };
export default subs;
