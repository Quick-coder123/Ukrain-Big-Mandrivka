import { returnLink, useCloud } from '@client/game/cloud';
import { useState } from 'react';
import { GROUPS, money, BOARDS } from '@shared/config';
import { audio } from '@client/audio/audio';
import { type Quality, useSettings } from '@client/game/settings';
import { game, useGame } from '@client/game/store';
import { online } from '@client/game/online';
import { Btn, Field, Range, Segmented, Sheet, Switch } from '@client/components/ui';

type Tab = 'sound' | 'graphics' | 'network';
export function SettingsDialog({ tab: first, onClose }: { tab: Tab; onClose: () => void }) {
  const s = useSettings(), [tab, set] = useState<Tab>(first), pct = (v: number) => `${Math.round(v * 100)} %`;
  return (
    <Sheet title="Налаштування" onClose={onClose}>
      <Segmented label="Розділ" value={tab} onChange={set} options={[{ id: 'sound', name: 'Звук' }, { id: 'graphics', name: 'Графіка' }, { id: 'network', name: 'Мережа' }]} />
      {tab === 'sound' && <><Switch label="Увімкнути звук" on={!s.muted} onChange={on => s.set({ muted: !on })} />
        <Range label="Музика" value={s.music} max={1} step={0.05} format={pct} onChange={music => s.set({ music })} />
        <Range label="Ефекти" value={s.effects} max={1} step={0.05} format={pct} onChange={effects => s.set({ effects })} />
        <Btn icon="sound" disabled={s.muted} onClick={() => audio.play('gain')}>Перевірити ефекти</Btn></>}
      {tab === 'graphics' && <><Field label="Якість" hint="Автоматична підбирає деталізацію до пристрою й знижує роздільність, якщо кадрів бракує."><Segmented<Quality> label="Якість" value={s.quality} onChange={quality => s.set({ quality })} options={[{ id: 'auto', name: 'Авто' }, { id: 'low', name: 'Низька' }, { id: 'medium', name: 'Середня' }, { id: 'high', name: 'Висока' }]} /></Field>
        <Field label="Швидкість анімацій"><Segmented<1 | 1.75 | 3> label="Швидкість" value={s.speed} onChange={speed => s.set({ speed })} options={[{ id: 1, name: 'Звичайна' }, { id: 1.75, name: 'Швидка' }, { id: 3, name: 'Дуже швидка' }]} /></Field>
        <Switch label="Тіні" hint="На низькій якості вимкнені завжди" on={s.shadows} onChange={shadows => s.set({ shadows })} />
        <Switch label="Камера показує мій хід" hint="Спершу кубики, потім фішка. Під час чужих ходів видно все поле." on={s.autoCamera} onChange={autoCamera => s.set({ autoCamera })} />
        <Switch label="Менше руху" hint="Короткі анімації без похитувань" on={s.reducedMotion} onChange={reducedMotion => s.set({ reducedMotion })} /></>}
      {tab === 'network' && <><CloudInfo /><Field label="Адреса ігрового сервера" hint="Залиште порожнім, щоб грати на тому сервері, з якого відкрито гру. У застосунках для телефона й комп'ютера вкажіть адресу, наприклад wss://gra.example.ua"><input className="input" value={s.server} placeholder="wss://…" inputMode="url" autoCapitalize="none" spellCheck={false} aria-label="Адреса ігрового сервера" onChange={e => s.set({ server: e.target.value })} /></Field></>}
    </Sheet>
  );
}
export function RulesDialog({ onClose }: { onClose: () => void }) {
  const b = BOARDS.b40;
  return (
    <Sheet title="Правила гри" size="l" onClose={onClose}><div className="prose">
      <h3>Мета</h3><p>Мандруйте Україною, купуйте міста, вокзали та інфраструктуру, збирайте кольорові набори й будуйте. Перемагає останній гравець, який не збанкрутував. У партії з таймером — найбагатший після завершення часу.</p>
      <h3>Хід</h3><p>Перший гравець визначається найбільшою сумою двох кубиків. Далі ходи йдуть за годинниковою стрілкою. Фішка проходить стільки клітинок, скільки випало. Дубль дає ще один кидок, а третій дубль поспіль відправляє до в'язниці без руху.</p>
      <h3>Старт</h3><p>За проходження або зупинку банк платить {money(b.startBonus)}.</p>
      <h3>Купівля та аукціон</h3><p>Вільний об'єкт можна придбати за ціною на картці. Якщо гравець відмовляється, банк проводить аукціон для всіх, разом із тим, хто відмовився. Крок ставки — від {money(b.auctionMinStep)}. Якщо ставок немає, об'єкт лишається в банку.</p>
      <h3>Оренда</h3><p>Зупинка на чужій власності коштує оренди, гра списує її сама. Повний кольоровий набір збільшує оренду ділянок без будівель. Транспорт: {b.transportRent.map(money).join(', ')} за 1, 2, 3 та 4 об'єкти. Інфраструктура: сума кубиків × {b.utilityMultiplier.join(' або × ')}. Заставлена власність оренди не приносить.</p>
      <h3>Будівництво</h3><p>Потрібен повний кольоровий набір без застав. Будуйте рівномірно: до чотирьох будинків, далі готель. У банку {b.bank.houses} будинки й {b.bank.hotels} готелів; коли вони закінчуються, доведеться чекати. Продаж повертає половину вартості.</p>
      <h3>Застава</h3><p>Спершу продайте всі будівлі набору. Погашення коштує суму застави плюс {b.unmortgageFeePercent} %, з округленням угору.</p>
      <h3>Торгівля</h3><p>У свій хід пропонуйте обмін об'єктами, грошима та картками «Квиток на волю». Угода чинна лише за згодою обох. Будівлі не передаються: спершу продайте їх у всьому наборі.</p>
      <h3>В'язниця</h3><p>Вийти можна за {money(b.jailFine)}, з карткою «Квиток на волю» або дублем. Після третього невдалого кидка штраф обов'язковий, і фішка рухається за цим кидком. В'язень отримує оренду, торгує й керує майном.</p>
      <h3>Податки й стоянка</h3><p>Міський збір — {money(b.taxes.city)}, податок на розкіш — {money(b.taxes.luxury)}. На безкоштовній стоянці нічого не відбувається.</p>
      <h3>Банкрутство</h3><p>Якщо коштів на борг бракує, продайте будівлі, заставте майно або домовтеся про угоду. Коли й цього не досить, майно переходить кредиторові; якщо борг перед банком — повертається банку й іде на аукціон.</p>
      <h3>Поля</h3><p>2–3 гравці — 32 клітинки, 4–5 — 36, 6 — 40, 7–8 — 44. Що більше гравців, то більше ділянок. На полях є групи: {Object.values(GROUPS).map(g => g.name.toLowerCase()).join(', ')}; на менших частина груп відсутня.</p>
    </div></Sheet>
  );
}
function CloudInfo() {
  const st = useCloud(s => s.state);
  const copy = async () => { try { await navigator.clipboard.writeText(returnLink()); game().say('Посилання скопійовано'); } catch { prompt('Скопіюйте посилання', returnLink()); } };
  return <Field label="Ваші партії" hint="Відкрийте це посилання на іншому пристрої, щоб продовжити там свої партії. Нікому його не передавайте: воно дає доступ до ваших партій."><p>{st === 'ok' ? 'Партії та налаштування зберігаються на сервері.' : st === 'offline' ? 'Зараз сервер недоступний. Партії проти комп\'ютера зберігаються на пристрої й скопіюються, щойно з\'явиться зв\'язок.' : 'Партії зберігаються на цьому пристрої.'}</p><Btn icon="copy" onClick={() => void copy()}>Скопіювати посилання для повернення</Btn></Field>;
}
export function ExitDialog({ onClose }: { onClose: () => void }) {
  const ses = useGame(s => s.session), over = useGame(s => s.view?.phase === 'over');
  return <Sheet title="Вийти з партії?" size="s" onClose={onClose}>
    <p>{over ? 'Партію завершено.' : ses?.kind === 'online' ? 'Можна повернутися в меню й зайти пізніше: місце залишиться за вами. Кімната, у якій 30 хвилин нікого немає, видаляється. Якщо залишити партію назовсім, за вас догравати буде бот.' : 'Партію збережено. Її можна продовжити з головного меню протягом 30 хвилин, потім вона видалиться.'}</p>
    <div className="col">{ses?.kind === 'online' && !over ? <><Btn kind="main" big onClick={() => online()?.detach()}>У меню, місце зберегти</Btn><Btn kind="danger" big onClick={() => ses.leave()}>Залишити партію назовсім</Btn></> : <Btn kind="main" big onClick={() => ses?.leave()}>До головного меню</Btn>}<Btn big onClick={onClose}>Грати далі</Btn></div>
  </Sheet>;
}
export const openSettings = (tab: Tab): void => game().open({ type: 'settings', tab });
