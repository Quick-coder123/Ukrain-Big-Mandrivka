/** Схеми мережевих повідомлень. Сервер відкидає все, що їм не відповідає. */
import { z } from 'zod';

const ref = z.string().min(1).max(24);
const amount = z.number().int().min(0).max(10_000_000);
const side = z.strictObject({ cash: amount, assets: z.array(ref).max(40), jailCards: z.number().int().min(0).max(2) });
const bare = <T extends string>(t: T) => z.strictObject({ type: z.literal(t) });

export const actionSchema = z.discriminatedUnion('type', [
  bare('rollOrder'), bare('roll'), bare('payJail'), bare('useJailCard'), bare('buy'), bare('decline'), bare('pass'), bare('acceptTrade'),
  bare('declineTrade'), bare('cancelTrade'), bare('declareBankruptcy'), bare('endTurn'),
  z.strictObject({ type: z.literal('bid'), amount }),
  z.strictObject({ type: z.literal('build'), asset: ref }), z.strictObject({ type: z.literal('sellBuilding'), asset: ref }), z.strictObject({ type: z.literal('sellGroup'), asset: ref }),
  z.strictObject({ type: z.literal('mortgage'), asset: ref }), z.strictObject({ type: z.literal('unmortgage'), asset: ref }),
  z.strictObject({ type: z.literal('offerTrade'), to: z.string().max(8), give: side, get: side }), z.strictObject({ type: z.literal('counterTrade'), give: side, get: side }),
]);

const token = z.enum(['tryzub', 'kalyna', 'pysanka', 'kozak', 'litak', 'kavun', 'lihtar', 'glechyk']);
const difficulty = z.enum(['easy', 'normal', 'hard', 'expert']);
const style = z.enum(['aggressive', 'cautious', 'trader', 'builder']);
export const playerName = z.string().trim().min(1).max(18).regex(/^[^\p{C}<>]+$/u);
export const roomCode = z.string().trim().toUpperCase().regex(/^[A-HJ-NP-Z2-9]{6}$/);

export const roomSettings = z.strictObject({
  seats: z.number().int().min(2).max(8),
  /** auto — поле за кількістю гравців. */
  board: z.enum(['auto', 'b32', 'b36', 'b40', 'b44']),
  /** 0 — рекомендований капітал поля. */
  startingCash: z.number().int().min(0).max(50000).refine(x => x === 0 || x >= 5000),
  timeLimitMin: z.union([z.literal(0), z.literal(60), z.literal(90), z.literal(120)]),
  /** Секунди на рішення; 0 — без ліміту. */
  turnSeconds: z.union([z.literal(0), z.literal(45), z.literal(90), z.literal(180)]),
  /** Що робити з місцем гравця, який зник: бот після паузи, голосування або чекати. */
  onDisconnect: z.enum(['bot', 'vote', 'wait']),
});
export type RoomSettings = z.infer<typeof roomSettings>;

/** Таємний ключ пристрою: дає доступ до партій і місць гравця. */
export const deviceKey = z.string().regex(/^[A-Za-z0-9_-]{32,80}$/);
export const saveId = z.string().regex(/^[A-Za-z0-9-]{8,64}$/);
/** Налаштування гравця, що зберігаються на сервері. */
export const playerSettings = z.strictObject({
  at: z.number().int().min(0),
  settings: z.object({
    music: z.number().min(0).max(1), effects: z.number().min(0).max(1), muted: z.boolean(), quality: z.enum(['auto', 'low', 'medium', 'high']), shadows: z.boolean(),
    speed: z.union([z.literal(1), z.literal(1.75), z.literal(3)]), autoCamera: z.boolean(), reducedMotion: z.boolean(), name: z.string().max(18), rules: roomSettings.nullable(),
  }).partial(),
});
export type SyncedSettings = z.infer<typeof playerSettings>['settings'];
/** Збережена партія. Перевіряємо лише потрібне для опису: повертається вона тільки власникові. */
export const saveFile = z.object({
  v: z.literal(1), id: saveId,
  state: z.object({ version: z.number().int().min(0), turn: z.number().int().min(0), players: z.array(z.object({ name: z.string().max(18), bot: z.unknown() })).min(2).max(8) }),
});

const id = z.string().min(8).max(64);
export const clientMessage = z.discriminatedUnion('t', [
  z.strictObject({ t: z.literal('create'), name: playerName, settings: roomSettings, key: deviceKey.optional() }),
  z.strictObject({ t: z.literal('join'), code: roomCode, name: playerName, key: deviceKey.optional() }),
  z.strictObject({ t: z.literal('resume'), code: roomCode, secret: z.string().min(20).max(80), ledgerFrom: z.number().int().min(0).optional() }),
  z.strictObject({ t: z.literal('settings'), settings: roomSettings }),
  z.strictObject({ t: z.literal('token'), token }),
  z.strictObject({ t: z.literal('ready'), ready: z.boolean() }),
  z.strictObject({ t: z.literal('addBot'), difficulty, style: style.optional() }),
  z.strictObject({ t: z.literal('kick'), seat: z.string().max(8) }),
  z.strictObject({ t: z.literal('start') }),
  z.strictObject({ t: z.literal('action'), id, version: z.number().int().min(0), action: actionSchema }),
  z.strictObject({ t: z.literal('chat'), text: z.string().trim().min(1).max(240) }),
  z.strictObject({ t: z.literal('voteBot'), seat: z.string().max(8) }),
  z.strictObject({ t: z.literal('leave') }),
  z.strictObject({ t: z.literal('ping') }),
]);
export type ClientMessage = z.infer<typeof clientMessage>;
