/** Заголовок, в котором одно слово наклеено вырезанным куском жёлтой бумаги (при появлении — прихлопывается).
 *  data-cut — одна из трёх форм среза, чтобы ярлыки не выглядели одинаково */
export default function Marked({ text, mark }: { text: string; mark: string }) {
  const i = text.indexOf(mark);
  if (!mark || i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <span className="marker marker-cut" data-cut={mark.length % 3}>
        {mark}
      </span>
      {text.slice(i + mark.length)}
    </>
  );
}
