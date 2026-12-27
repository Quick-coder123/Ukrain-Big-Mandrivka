import { CARDS } from '@shared/config';
import type { CardEffect } from '@shared/types';
import { Btn, Sheet } from '@client/components/ui';

const ACTION: Record<CardEffect['type'], string> = { gain: 'Отримання', pay: 'Сплата', collectFromEach: 'Від кожного гравця', payEach: 'Кожному гравцеві', moveBy: 'Переміщення', moveTo: 'Подорож', moveToNearest: 'Подорож', goToStart: 'На Старт', goToJail: 'До в\'язниці', jailFree: 'Зберегти', payPerBuilding: 'Ремонт' };
export function EventCard({ id, who, onDone, auto }: { id: string; who: string; onDone: () => void; auto: boolean }) {
  const c = CARDS[id], chance = c.deck === 'chance';
  return (
    <Sheet title={`${chance ? 'Шанс' : 'Громадська скарбниця'}: ${c.title}`} bare size="s" onClose={onDone}>
      <article className={`ecard ecard-${c.deck}`} onClick={onDone}>
        <div className="ecard-flip">
          <div className="ecard-back" aria-hidden><span>{chance ? 'Шанс' : 'Громадська скарбниця'}</span></div>
          <div className="ecard-face">
            <header><span>{chance ? 'Шанс' : 'Громадська скарбниця'}</span><small>{ACTION[c.effects[0].type]}</small></header>
            <img src={`./cards/events/${id}.svg`} alt="" />
            <h3>{c.title}</h3><p>{c.text}</p><strong>{c.effectLabel}</strong><footer>{who} · {c.id}</footer>
          </div>
        </div>
      </article>
      {!auto && <Btn kind="gold" big autoFocus onClick={onDone}>Гаразд</Btn>}
    </Sheet>
  );
}
