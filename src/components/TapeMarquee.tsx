import { Scissors } from "lucide-react";

// Надпечатка на краю плёнки — как код партии на настоящей киноплёнке: бренд, формат, частота кадров
const EDGE = "CLIPZY ▸ 9:16 ▸ 24FPS";

/**
 * Две перекрещённые ленты с фактами о продукте, бегут навстречу друг другу. Декор: всё это есть и в тексте страницы.
 * Жёлтая — монтажный скотч с рваными концами, он лежит сверху и «держит» плёнку.
 * Чёрная — 35-мм плёнка: перфорация сквозная (через дырочки виден стол), каждый факт — отдельный кадр.
 */
export default function TapeMarquee({ a, b }: { a: string[]; b: string[] }) {
  // Половина дорожки должна быть шире ленты даже на 4K, иначе справа пустота и рывок на стыке
  const tape = [...a, ...a, ...a];
  const film = [...b, ...b, ...b];
  return (
    <div className="tapes" aria-hidden="true" data-loop>
      <div className="gaffer">
        <div className="gaffer-body">
          <div className="tape-track">
            {[...tape, ...tape].map((x, i) => (
              <span key={i}>
                {x}
                <Scissors />
              </span>
            ))}
          </div>
        </div>
      </div>
      <div className="film">
        <div className="tape-track film-track">
          {[...film, ...film].map((x, i) => (
            <span key={i} className="film-frame">
              {/* номер кадра считаем внутри половины: половины одинаковые — и стык при перемотке не виден */}
              <i className="film-code">{EDGE}</i>
              <i className="film-no">{String((i % film.length) + 1).padStart(2, "0")}A</i>
              {x}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
