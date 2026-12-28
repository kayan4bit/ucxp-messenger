const fs = require('fs');
let s = fs.readFileSync('.staging/page.orig.tsx', 'utf8');
const edits = [];
function must(repl, replacement, name) {
  if (!s.includes(repl)) { throw new Error('ANCHOR MISSING: ' + name); }
  s = s.replace(repl, replacement);
  edits.push(name);
}

// 1) imports
must(
  "import { KeyShield } from '@/components/erkarma/key-shield'\n\nconst BETA_KEY = 'ucxp.beta-accepted'",
  "import { KeyShield } from '@/components/erkama/key-shield'\nimport BannedScreen from '@/components/erkama/banned-screen'\nimport { ScreenShield } from '@/components/erkarma/screen-shield'\nimport { I18nProvider, useI18n } from '@/lib/i18n'\nimport { registerSW } from '@/lib/pwa'\n\nconst BETA_KEY = 'ucxp.beta-accepted'",
  'imports');

// 2) BootSplash hooks
must(
  'function BootSplash() {\n  return (',
  "function BootSplash() {\n  const { t } = useI18n()\n  const bootError = useErkama((s) => s.bootError)\n  const boot = useErkama((s) => s.boot)\n  return (",
  'splash-hooks');

// 3) BootSplash body — localized + retry surface
must(
  "        <NDotText className=\"text-[10px] tracking-[0.3em] text-white/40\" weight={600}>\n          ESTABLISHING SECURE SESSION\n        </NDotText>\n      </div>\n    </div>\n  )\n}",
  "        <NDotText className=\"text-[10px] tracking-[0.3em] text-white/40\" weight={600}>\n          {t('boot.establishing')}\n        </NDotText>\n      </div>\n      {bootError ? (\n        <div className=\"erk-fade-up flex flex-col items-center gap-3 border border-erk-red/40 bg-[#140708] px-5 py-3\">\n          <NDotText className=\"text-[10px] tracking-[0.2em] text-erk-red\" weight={600}>\n            {bootError}\n          </NDotText>\n          <button\n            type=\"button\"\n            onClick={() => {\n              useErkama.setState({ bootError: null, phase: 'boot' })\n              void boot()\n            }}\n            className=\"font-ndot border border-white/30 px-4 py-2 text-[9px] tracking-[0.25em] text-white/80 transition-colors hover:border-white/60 hover:text-white\"\n          >\n            RETRY CONNECTION\n          </button>\n        </div>\n      ) : null}\n    </div>\n  )\n}",
  'splash-retry');

// 4) ScreenShield in ChatApp
must(
  "      <StatusFooter onOpenMonitor={openMonitor} onOpenLegal={() => setTermsOpen(true)} />\n",
  "      <StatusFooter onOpenMonitor={openMonitor} onOpenLegal={() => setTermsOpen(true)} />\n\n      {/* Privacy curtain + screenshot deterrence (toggle: settings.privacyCurtain) */}\n      <ScreenShield />\n",
  'shield');

// 5) Home wrapper + App
must(
  "export default function Home() {\n  const phase = useErkama((s) => s.phase)\n  const boot = useErkama((s) => s.boot)\n  const me = useErkama((s) => s.me)\n  const themeId = useErkama((s) => s.me?.settings.themeId)\n  const [betaAccepted, setBetaAccepted] = useState<boolean | null>(null)",
  "export default function Home() {\n  // PWA / APK readiness: register the safe service worker (static-only\n  // cache; /api and /socket.io are never intercepted) + persistent storage.\n  useEffect(() => {\n    registerSW()\n  }, [])\n  return (\n    <I18nProvider>\n      <App />\n    </I18nProvider>\n  )\n}\n\nfunction App() {\n  const phase = useErkama((s) => s.phase)\n  const boot = useErkama((s) => s.boot)\n  const me = useErkama((s) => s.me)\n  const themeId = useErkama((s) => s.me?.settings.themeId)\n  const [betaAccepted, setBetaAccepted] = useState<boolean | null>(null)",
  'wrapper');

// 6) banned gate
must(
  "  if (phase === 'auth') return <SignIn />\n  if (phase === 'unlock') return <VaultUnlock />\n  return <ChatApp />",
  "  if (phase === 'auth') return <SignIn />\n  if (phase === 'unlock') return <VaultUnlock />\n  if (phase === 'banned') return <BannedScreen />\n  return <ChatApp />",
  'banned-gate');

fs.writeFileSync('.staging/page.new.tsx', s);
console.log('PATCHED:', edits.join(', '));
