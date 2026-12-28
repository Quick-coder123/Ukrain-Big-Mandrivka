import { type ButtonHTMLAttributes, type ReactNode, useEffect, useId, useRef } from 'react';
import type { TokenId } from '@shared/types';
import { ART, TOKENS } from '@shared/constants';
import { money } from '@shared/config';
import { audio } from '@client/audio/audio';
import { Icon, type IconName } from './Icon';

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'main' | 'gold' | 'plain' | 'danger' | 'ghost'; icon?: IconName; big?: boolean };
export function Btn({ kind = 'plain', icon, big, className = '', children, onClick, ...rest }: BtnProps) {
  return <button type="button" className={`btn btn-${kind}${big ? ' btn-big' : ''} ${className}`} onClick={e => { audio.play('click'); onClick?.(e); }} {...rest}>{icon && <Icon name={icon} />}<span>{children}</span></button>;
}
export function IconBtn({ icon, label, badge, className = '', onClick, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; badge?: number }) {
  return <button type="button" className={`icon-btn ${className}`} aria-label={badge ? `${label}, нових: ${badge}` : label} title={label} onClick={e => { audio.play('click'); onClick?.(e); }} {...rest}><Icon name={icon} />{!!badge && <b className="badge">{badge > 9 ? '9+' : badge}</b>}</button>;
}

/** Вікно на великому екрані, нижня панель на телефоні. */
export function Sheet({ title, onClose, children, size = 'm', bare }: { title: string; onClose?: () => void; children: ReactNode; size?: 's' | 'm' | 'l'; bare?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return (
    <dialog ref={ref} className={`sheet sheet-${size}${bare ? ' sheet-bare' : ''}`} aria-labelledby={id}
      onCancel={e => { e.preventDefault(); onClose?.(); }} onClick={e => { if (e.target === ref.current) onClose?.(); }}>
      <div className="sheet-in">
        <header className={bare ? 'sr' : 'sheet-head'}><h2 id={id}>{title}</h2>{onClose && !bare && <IconBtn icon="close" label="Закрити" onClick={onClose} />}</header>
        <div className="sheet-body">{children}</div>
      </div>
    </dialog>
  );
}
export function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: { id: T; name: string; disabled?: boolean }[]; onChange: (v: T) => void; label: string }) {
  const n = useId();
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map(o => <label key={o.id} className={value === o.id ? 'on' : ''}><input type="radio" name={n} checked={value === o.id} disabled={o.disabled} onChange={() => { audio.play('click'); onChange(o.id); }} />{o.name}</label>)}</div>;
}
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <div className="field"><div className="field-label">{label}</div>{children}{hint && <p className="hint">{hint}</p>}</div>;
export function Range({ label, value, min = 0, max, step = 1, onChange, format }: { label: string; value: number; min?: number; max: number; step?: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  return <div className="range"><span aria-hidden>{label}</span><output>{format ? format(value) : value}</output><input type="range" aria-label={label} aria-valuetext={format?.(value)} min={min} max={max} step={step} value={value} style={{ '--p': `${max > min ? ((value - min) / (max - min)) * 100 : 0}%` } as React.CSSProperties} onChange={e => onChange(+e.target.value)} /></div>;
}
export function Switch({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (v: boolean) => void }) {
  return <label className="switch"><input type="checkbox" role="switch" checked={on} onChange={e => { audio.play('click'); onChange(e.target.checked); }} /><i aria-hidden /><span>{label}{hint && <small>{hint}</small>}</span></label>;
}
export const tokenName = (t: TokenId): string => TOKENS.find(x => x.id === t)!.name;
export const TokenImg = ({ id, color, size = 44 }: { id: TokenId; color: string; size?: number }) => <span className="token-img" style={{ width: size, height: size, '--c': color } as React.CSSProperties}><img src={`./icons/tokens/${id}.png?v=${ART}`} alt="" width={size} height={size} draggable={false} /></span>;
export function TokenPicker({ value, taken, color, onPick }: { value: TokenId; taken: TokenId[]; color: string; onPick: (t: TokenId) => void }) {
  return <div className="token-grid" role="radiogroup" aria-label="Фішка">{TOKENS.map(t => {
    const busy = taken.includes(t.id) && t.id !== value;
    return <button key={t.id} type="button" role="radio" aria-checked={t.id === value} disabled={busy} className={`token-pick${t.id === value ? ' on' : ''}`} onClick={() => { audio.play('click'); onPick(t.id); }}><TokenImg id={t.id} color={color} size={62} /><span>{t.name}</span>{busy && <small>зайнята</small>}</button>;
  })}</div>;
}
export const Money = ({ n, sign }: { n: number; sign?: boolean }) => <span className={`money${sign ? (n < 0 ? ' neg' : ' pos') : ''}`}>{sign && n > 0 ? '+' : ''}{n < 0 ? `−${money(-n)}` : money(n)}</span>;
export const clock = (ms: number): string => { const s = Math.ceil(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`; };
