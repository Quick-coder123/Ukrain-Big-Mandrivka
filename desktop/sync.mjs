// Копіює зібраний клієнт у застосунок.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const at = p => fileURLToPath(new URL(p, import.meta.url));
if (!existsSync(at('../dist/client/index.html'))) { console.error('Спершу зберіть гру в корені проєкту: npm run build'); process.exit(1); }
rmSync(at('./app'), { recursive: true, force: true });
cpSync(at('../dist/client'), at('./app'), { recursive: true });
mkdirSync(at('./build'), { recursive: true });
cpSync(at('../assets/icons/icon-1024.png'), at('./build/icon.png'));
