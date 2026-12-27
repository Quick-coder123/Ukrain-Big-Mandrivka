import { useEffect, useRef } from 'react';
import { worthOf } from '@server/economy/worth';
import { ownedBy } from '@server/rules/queries';
import { useGame } from '@client/game/store';
import { Icon } from '@client/components/Icon';
import { Money, TokenImg } from '@client/components/ui';
import { levelName, useTable } from './table';

export function Players() {
  const { v, board, actor, sees, viewer } = useTable(), popups = useGame(s => s.popups), room = useGame(s => s.room), open = useGame(s => s.open);
  const list = useRef<HTMLOListElement>(null);
  // Того, хто вирішує, завжди видно — навіть у стрічці на телефоні.
  useEffect(() => {
    const li = list.current?.querySelector<HTMLElement>('.deciding'), box = list.current?.parentElement;
    if (li && box) box.scrollTo({ left: li.parentElement!.offsetLeft - (box.clientWidth - li.offsetWidth) / 2, top: li.parentElement!.offsetTop - (box.clientHeight - li.offsetHeight) / 2, behavior: 'smooth' });
  }, [actor]);
  return (
    <ol ref={list} className={`players${v.players.length > 6 ? ' many' : ''}`} aria-label="Гравці">
      {v.players.map(p => {
        const seat = room?.seats.find(s => s.id === p.id), turn = v.phase !== 'over' && v.current === p.id && v.phase !== 'order', deciding = actor === p.id, w = worthOf(v, board, p.id);
        const status = p.bankrupt ? 'Банкрут' : p.inJail ? 'У в\'язниці' : seat && !seat.online && !seat.replaced ? 'Не в мережі' : seat?.replaced ? 'Грає бот' : deciding && !turn ? 'Вирішує' : turn ? 'Ходить' : p.bot ? levelName(p.bot.difficulty) : 'Очікує';
        return (
          <li key={p.id}>
            <button type="button" className={`player${turn ? ' turn' : ''}${deciding ? ' deciding' : ''}${p.bankrupt ? ' out' : ''}`} style={{ '--c': p.color } as React.CSSProperties} onClick={() => open({ type: 'player', id: p.id })} aria-current={turn || undefined}>
              <TokenImg id={p.token} color={p.color} size={46} />
              <span className="player-name">{p.bot && <Icon name="bot" size={16} />} {p.name}{p.id === viewer && <em> ви</em>}</span>
              <span className="player-cash">{sees(p.id) ? <Money n={p.cash} /> : <span title="Приховано"><Icon name="lock" size={16} /> Приховано</span>}</span>
              <span className="player-meta"><span title="Кількість об'єктів"><Icon name="home" size={14} />{ownedBy(v, p.id).length}</span>{sees(p.id) && <span title="Загальна вартість майна"><Icon name="chart" size={14} /><Money n={w.total} /></span>}</span>
              <span className={`player-status${turn || deciding ? ' live' : ''}${p.bankrupt || p.inJail ? ' warn' : ''}${!p.bankrupt && !p.inJail && !turn && !deciding && (!seat || seat.online)  ? ' idle' : ''}`}>{status}</span>
              {popups.filter(x => x.player === p.id && sees(p.id)).map(x => <span key={x.id} className={`popup ${x.amount < 0 ? 'neg' : 'pos'}`} aria-hidden><Money n={x.amount} sign /></span>)}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
