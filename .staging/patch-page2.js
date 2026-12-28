const fs = require('fs');
let s = fs.readFileSync('.staging/page.orig.tsx', 'utf8');
const L = s.split('\n');
const log = [];
function findLine(substr, from = 0) {
  for (let i = from; i < L.length; i++) if (L[i].includes(substr)) return i;
  return -1;
}

// ── 1) imports: insert after the KeyShield import line ──
{
  const i = findLine("import { KeyShield }");
  if (i < 0) throw new Error('imports anchor missing');
  L.splice(i + 1, 0,
    "import BannedScreen from '@/components/erkarma/banned-screen'",
    "import { ScreenShield } from '@/components/erkarma/screen-shield'",
    "import { I18nProvider, useI18n } from '@/lib/i18n'",
    "import { registerSW } from '@/lib/pwa'");
  log.push('imports');
}

// ── 2) BootSplash hooks: after 'function BootSplash() {' ──
{
  const i = findLine('function BootSplash() {');
  if (i < 0) throw new Error('splash fn missing');
  L.splice(i + 1, 0,
    "  const { t } = useI18n()",
    "  const bootError = useErkama((s) => s.bootError)",
    "  const boot = useErkama((s) => s.boot)");
  log.push('splash-hooks');
}

// ── 3) BootSplash body: replace the ESTABLISHING line; insert retry block
//        before the closing '</div>\n  )\n}' of BootSplash ──
{
  const i = findLine('ESTABLISHING SECURE SESSION');
  if (i < 0) throw new Error('splash text missing');
  L[i] = "          {t('boot.establishing')}";
  // closing part: the next line with '      </div>' after i, then '    </div>' etc.
  let close = -1;
  for (let j = i; j < L.length; j++) {
    if (L[j].includes('</div>') && L[j].trim() === '</div>' && L[j].startsWith('      </div>')) { close = j; break; }
  }
  if (close < 0) throw new Error('splash close missing');
  const block = [
    "      {bootError ? (",
    "        <div className=\"erk-fade-up flex flex-col items-center gap-3 border border-erk-red/40 bg-[#140708] px-5 py-3\">",
    "          <NDotText className=\"text-[10px] tracking-[0.2em] text-erk-red\" weight={600}>",
    "            {bootError}",
    "          </NDotText>",
    "          <button",
    "            type=\"button\"",
    "            onClick={() => {",
    "              useErkama.setState({ bootError: null, phase: 'boot' })",
    "              void boot()",
    "            }}",
    "            className=\"font-ndot border border-white/30 px-4 py-2 text-[9px] tracking-[0.25em] text-white/80 transition-colors hover:border-white/60 hover:text-white\"",
    "          >",
    "            RETRY CONNECTION",
    "          </button>",
    "        </div>",
    "      ) : null}",
  ];
  L.splice(close, 0, ...block);
  log.push('splash-retry');
}

// ── 4) ScreenShield after StatusFooter inside ChatApp ──
{
  const i = findLine('<StatusFooter onOpenMonitor={openMonitor}');
  if (i < 0) throw new Error('footer anchor missing');
  L.splice(i + 1, 0,
    "",
    "      {/* Privacy curtain + screenshot deterrence (toggle: settings.privacyCurtain) */}",
    "      <ScreenShield />");
  log.push('shield');
}

// ── 5) Home wrapper: rename current Home body to App + add new Home ──
{
  const i = findLine('export default function Home() {');
  if (i < 0) throw new Error('Home fn missing');
  L[i] = 'function App() {';
  const wrapper = [
    'export default function Home() {',
    '  // PWA / APK readiness: register the safe service worker (static-only',
    '  // cache; /api and /socket.io are never intercepted) + persistent storage.',
    '  useEffect(() => {',
    '    registerSW()',
    '  }, [])',
    '  return (',
    '    <I18nProvider>',
    '      <App />',
    '    </I18nProvider>',
    '  )',
    '}',
    '',
  ];
  L.splice(i, 0, ...wrapper);
  log.push('wrapper');
}

// ── 6) banned phase gate ──
{
  const i = findLine("if (phase === 'unlock') return <VaultUnlock />");
  if (i < 0) throw new Error('phase gate missing');
  L.splice(i + 1, 0, "  if (phase === 'banned') return <BannedScreen />");
  log.push('banned-gate');
}

fs.writeFileSync('.staging/page.new.tsx', L.join('\n'));
console.log('PATCHED:', log.join(', '));
