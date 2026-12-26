'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — full emoji picker panel (replaces the old
// 18-glyph quick grid). ~350 emoji across 9 categories, plus a
// "Recent" tab persisted to localStorage ('ucxp.emoji.recents',
// max 24, try/catch guarded). No backdrop is rendered here — the
// PARENT positions this panel (absolute) and handles outside
// clicks; the panel is a fixed 320×320 (max 80vw) so the parent
// can anchor it deterministically. Escape closes via onClose().
// ─────────────────────────────────────────────────────────────

import * as React from 'react'

type EmojiEntry = [emoji: string, name: string]

export interface EmojiCategory {
  id: string
  tab: string
  label: string
  items: EmojiEntry[]
}

const RECENTS_KEY = 'ucxp.emoji.recents'
const RECENTS_MAX = 24
const RECENT_ID = 'recent'

// Data format: "emoji name-keywords" entries, comma separated.
function parseBlock(block: string): EmojiEntry[] {
  return block
    .replace(/\s*\n\s*/g, ' ')
    .split(',')
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((raw): EmojiEntry => {
      const sp = raw.indexOf(' ')
      return sp > 0 ? [raw.slice(0, sp), raw.slice(sp + 1)] : [raw, raw]
    })
}

export const EMOJI_CATEGORIES: EmojiCategory[] = [
  { id: 'smileys', tab: '😀', label: 'Smileys & people', items: parseBlock(`
    😀 grinning, 😃 smiley happy, 😄 smile happy, 😁 grin beam, 😆 squint laugh, 😅 sweat smile, 🤣 rofl rolling, 😂 tears joy, 🙂 slight smile, 🙃 upside down, 😉 wink, 😊 blush, 😇 halo angel, 🥰 hearts face love, 😍 heart eyes,
    🤩 star struck, 😗 kissing, 😚 kiss eyes closed, 😋 yum tasty, 😛 tongue, 😜 wink tongue, 🤪 zany crazy, 🤨 eyebrow suspicious, 🧐 monocle, 😐 neutral, 😶 no mouth, 😏 smirk, 😪 sleepy, 😫 tired, 🥱 yawn bored,
    😴 sleeping zzz, 😷 mask sick, 🤒 thermometer, 🤢 nauseated, 🤮 vomiting, 🥶 freezing cold, 🥵 hot, 🤯 mind blown, 😵 dizzy, 🤠 cowboy, 🥳 party celebrate, 😎 sunglasses cool, 🤓 nerd glasses`) },
  { id: 'gestures', tab: '✋', label: 'Gestures & hands', items: parseBlock(`
    👍 thumbs up yes, 👎 thumbs down no, 👌 ok perfect, 🤌 pinched fingers, ✌️ victory peace, 🤞 crossed fingers luck, 🤟 love you, 🤘 rock on horns, 🤙 call me shaka, 👈 point left, 👉 point right, 👆 point up, 👇 point down, ☝️ index point up,
    ✋ raised hand stop, 🖐️ spread fingers, 🖖 vulcan spock, 👋 wave hello bye, 🤝 handshake deal, 🙏 pray thanks please, ✍️ writing hand, 💅 nail polish, 🤳 selfie, 💪 flex muscle strong, 🫶 heart hands love, 🤲 palms up,
    🫰 finger snap money, 🫢 hand over mouth, 🫡 salute, 👀 eyes looking, 👂 ear, 👃 nose, 👄 mouth lips`) },
  { id: 'hearts', tab: '❤️', label: 'Hearts & symbols', items: parseBlock(`
    ❤️ red heart love, 🧡 orange heart, 💛 yellow heart, 💚 green heart, 💙 blue heart, 💜 purple heart, 🖤 black heart, 🤍 white heart, 💔 broken heart, ❣️ heart exclamation, 💕 two hearts, 💞 revolving hearts, 💓 beating heart, 💗 growing heart,
    💖 sparkling heart, 💘 heart arrow cupid, 💝 heart ribbon gift, ☮️ peace symbol, ✨ sparkles shine magic, 🌟 glowing star, ⭐ star, 💫 dizzy star, 🔥 fire hot lit, 💥 boom explosion, 💯 hundred points perfect, ✅ check mark done,
    ❌ cross wrong no, ❓ question mark, ❗ exclamation mark, ⚡ lightning bolt zap, ♾️ infinity, ♻️ recycle, 🆕 new symbol, 🆒 cool symbol, 🚫 prohibited no entry`) },
  { id: 'animals', tab: '🐶', label: 'Animals & nature', items: parseBlock(`
    🐶 dog, 🐱 cat, 🐰 rabbit bunny, 🦊 fox, 🐻 bear, 🐼 panda, 🐨 koala, 🐯 tiger, 🦁 lion, 🐮 cow, 🐷 pig, 🐵 monkey, 🐔 chicken, 🐧 penguin, 🐴 horse, 🦄 unicorn, 🐝 bee, 🦋 butterfly, 🐌 snail, 🐞 ladybug, 🐜 ant, 🐢 turtle, 🐍 snake,
    🐙 octopus, 🦈 shark, 🐬 dolphin, 🐘 elephant, 🦒 giraffe, 🦘 kangaroo, 🌲 evergreen tree, 🌳 tree, 🌱 seedling, 🌿 herb leaf, ☘️ shamrock, 🍀 clover luck, 🍁 maple leaf, 🌷 tulip, 🌹 rose, 🌸 cherry blossom, 🌻 sunflower,
    🌞 sun face, 🌙 crescent moon, 🌈 rainbow, ❄️ snowflake, ⛄ snowman`) },
  { id: 'food', tab: '🍕', label: 'Food & drink', items: parseBlock(`
    🍎 apple, 🍏 green apple, 🍊 tangerine orange, 🍋 lemon, 🍌 banana, 🍉 watermelon, 🍇 grapes, 🍓 strawberry, 🍒 cherries, 🍍 pineapple, 🥭 mango, 🥝 kiwi, 🥑 avocado, 🌶️ hot pepper spicy, 🍞 bread, 🧀 cheese, 🥞 pancakes,
    🍔 burger, 🍟 fries, 🍕 pizza, 🌭 hot dog, 🌮 taco, 🥗 salad, 🍜 ramen noodles, 🍝 spaghetti pasta, 🍣 sushi, 🍛 curry rice, 🍚 cooked rice, 🍦 ice cream, 🍩 donut, 🎂 birthday cake, 🍰 cake slice, 🧁 cupcake,
    🍫 chocolate bar, 🍪 cookie, 🍭 lollipop, 🍯 honey, 🥛 milk, ☕ coffee, 🍵 tea, 🧋 bubble tea, 🍺 beer, 🍷 wine glass, 🥂 champagne toast`) },
  { id: 'activities', tab: '⚽', label: 'Activities & sports', items: parseBlock(`
    ⚽ soccer football, 🏀 basketball, 🏈 american football, ⚾ baseball, 🎾 tennis, 🏐 volleyball, 🏓 ping pong, 🏸 badminton, 🥊 boxing glove, 🥋 martial arts, 🏆 trophy win, 🥇 gold medal first, 🥈 silver medal second,
    🥉 bronze medal third, 🏅 sports medal, 🎯 dart bullseye target, 🪁 kite, 🎣 fishing rod, 🎿 ski boot, ⛷️ skier, 🏂 snowboarder, 🏹 bow arrow archery, 🏒 hockey, 🏏 cricket bat, 🎮 video game controller, 🕹️ joystick arcade,
    🎲 dice game, ♟️ chess pawn, 🧩 puzzle piece, 🎪 circus tent, 🎭 theater masks, 🎨 art palette paint, 🎬 movie clapper, 🎤 microphone karaoke, 🎧 headphones music, 🎸 guitar, 🎹 piano keyboard, 🎺 trumpet, 🥁 drum`) },
  { id: 'travel', tab: '🚗', label: 'Travel & places', items: parseBlock(`
    🚗 car, 🚕 taxi, 🚌 bus, 🚓 police car, 🚑 ambulance, 🚒 fire engine, 🚚 truck delivery, 🚜 tractor, 🛴 kick scooter, 🏍️ motorcycle, 🚲 bicycle bike, 🚦 traffic light, 🚨 siren light, 🚂 locomotive train, 🚆 train, 🚊 tram,
    🚢 ship, ⛵ sailboat, 🛶 canoe, 🚤 speedboat, ⚓ anchor, ✈️ airplane flight, 🛫 takeoff, 🛬 landing, 🚁 helicopter, 🚀 rocket launch, 🛸 flying saucer ufo, 🌃 night city stars, 🏙️ cityscape, 🌄 sunrise mountains, 🌅 sunrise,
    🌇 sunset, 🏖️ beach umbrella, 🏝️ desert island, 🏔️ snowy mountain, ⛰️ mountain, 🌋 volcano, 🏕️ camping, 🏜️ desert, 🏰 castle, 🏯 japanese castle, 🎡 ferris wheel, 🎢 roller coaster, 🗽 statue liberty`) },
  { id: 'objects', tab: '💡', label: 'Objects', items: parseBlock(`
    ⌚ watch, ⏰ alarm clock, ⏳ hourglass time, 📱 phone mobile, 💻 laptop, 🖥️ desktop computer, ⌨️ keyboard, 🖱️ computer mouse, 🔋 battery, 🔌 plug, 💡 bulb idea, 🔦 flashlight, 📷 camera, 📺 television, 📻 radio, 🔑 key,
    🔒 lock locked, 🔓 unlock open, 🔔 bell notification, 🔕 bell off, 🧰 toolbox, 🔨 hammer, 🗑️ trash bin, 💰 money bag, 💸 money wings, 💳 credit card, 💵 dollar, ✉️ envelope mail, 📧 email, 📮 postbox, 📦 package parcel,
    📝 memo note, 📚 books stack, 📖 open book, 📓 notebook, 📄 file page, 🗂️ folders, 🗓️ calendar, 💬 speech bubble, 💭 thought bubble, ☎️ telephone, 📞 phone receiver, 🖨️ printer`) },
  { id: 'flags', tab: '🏁', label: 'Flags', items: parseBlock(`
    🏁 checkered flag finish, 🚩 triangular flag, 🎌 crossed flags, 🏳️‍🌈 rainbow flag pride, 🇺🇸 united states, 🇬🇧 united kingdom, 🇪🇺 european union, 🇩🇪 germany, 🇫🇷 france, 🇮🇹 italy, 🇪🇸 spain, 🇳🇱 netherlands,
    🇵🇱 poland, 🇺🇦 ukraine, 🇹🇷 turkey, 🇧🇷 brazil, 🇯🇵 japan, 🇰🇷 korea, 🇨🇳 china, 🇮🇳 india, 🇦🇺 australia, 🇨🇦 canada, 🇲🇽 mexico, 🇦🇷 argentina`) },
]

const ALL_ENTRIES: EmojiEntry[] = EMOJI_CATEGORIES.flatMap((c) => c.items)
const NAME_OF: Map<string, string> = new Map(ALL_ENTRIES.map(([em, name]) => [em, name]))

function loadRecents(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(RECENTS_KEY)
    const arr: unknown = raw ? JSON.parse(raw) : null
    if (!Array.isArray(arr)) return []
    return arr.filter((e): e is string => typeof e === 'string').slice(0, RECENTS_MAX)
  } catch {
    return []
  }
}

function saveRecents(list: string[]): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(RECENTS_KEY, JSON.stringify(list.slice(0, RECENTS_MAX)))
  } catch {
    /* private mode / quota */
  }
}

// Hover/focus chrome for the grid cells — inline styles cannot
// express pseudo-classes; this scoped rule is static, safe CSS.
const HOVER_CSS =
  '.ucxp-emoji-btn:hover{background:var(--field)}' +
  '.ucxp-emoji-btn:active{transform:scale(0.92)}' +
  '.ucxp-emoji-btn:focus-visible{outline:2px solid var(--blue);outline-offset:-2px}'

const PANEL: React.CSSProperties = {
  width: 320, maxWidth: '80vw', height: 320, display: 'flex', flexDirection: 'column',
  background: 'var(--card)', border: '1px solid var(--edge)', borderRadius: 14, overflow: 'hidden',
  boxShadow: 'var(--shadow-card, 0 10px 30px rgba(0, 0, 0, 0.18))',
}
const SEARCH: React.CSSProperties = {
  width: '100%', height: 34, padding: '0 10px', fontSize: 13, fontFamily: 'inherit',
  background: 'var(--field)', color: 'var(--ink)', border: '1px solid var(--edge)',
  borderRadius: 10, outline: 'none',
}
const TAB: React.CSSProperties = {
  flex: '0 0 auto', width: 30, height: 26, padding: 0, fontSize: 15, lineHeight: 1,
  display: 'grid', placeItems: 'center', background: 'none', border: 0,
  borderRadius: '6px 6px 0 0', cursor: 'pointer',
}
const GRID: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(8, 34px)', justifyContent: 'start', gap: 2,
}
const CELL: React.CSSProperties = {
  width: 34, height: 34, padding: 0, fontSize: 20, lineHeight: 1, display: 'grid',
  placeItems: 'center', background: 'none', border: 0, borderRadius: 8, cursor: 'pointer',
}
const CAPTION: React.CSSProperties = {
  fontSize: 10.5, color: 'var(--faint)', textTransform: 'uppercase',
  letterSpacing: '0.5px', padding: '2px 2px 6px',
}

export function EmojiPicker({
  onPick,
  onClose,
}: {
  onPick: (emoji: string) => void
  onClose: () => void
}) {
  const [recents, setRecents] = React.useState<string[]>(loadRecents)
  const [active, setActive] = React.useState<string>(
    recents.length > 0 ? RECENT_ID : EMOJI_CATEGORIES[0].id,
  )
  const [query, setQuery] = React.useState('')
  const searchRef = React.useRef<HTMLInputElement | null>(null)

  React.useEffect(() => {
    searchRef.current?.focus()
  }, [])

  // Escape → close (works even when focus sits outside the panel).
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // The picker itself owns the recents list — write, then notify.
  const pick = (emoji: string): void => {
    const next = [emoji, ...recents.filter((e) => e !== emoji)].slice(0, RECENTS_MAX)
    setRecents(next)
    saveRecents(next)
    onPick(emoji)
  }

  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const searching = tokens.length > 0
  const list: EmojiEntry[] = searching
    ? ALL_ENTRIES.filter(([em, name]) => tokens.every((t) => name.includes(t) || em.includes(t)))
    : active === RECENT_ID
      ? recents.map((em): EmojiEntry => [em, NAME_OF.get(em) ?? 'recent emoji'])
      : (EMOJI_CATEGORIES.find((c) => c.id === active)?.items ?? [])

  const tabs: { id: string; tab: string; label: string }[] = [
    ...(recents.length > 0 ? [{ id: RECENT_ID, tab: '🕘', label: 'Recent' }] : []),
    ...EMOJI_CATEGORIES,
  ]
  const caption = searching ? `${list.length} found` : (tabs.find((t) => t.id === active)?.label ?? '')

  return (
    <div role="dialog" aria-label="Emoji picker" style={PANEL}>
      <style>{HOVER_CSS}</style>
      <div style={{ padding: '10px 10px 6px', display: 'flex', flexDirection: 'column', gap: 6, borderBottom: '1px solid var(--edge)' }}>
        <input
          ref={searchRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search…"
          aria-label="Search emoji"
          autoComplete="off"
          spellCheck={false}
          style={SEARCH}
        />
        <div role="tablist" aria-label="Emoji categories" className="erk-scroll" style={{ display: 'flex', gap: 2, overflowX: 'auto' }}>
          {tabs.map((cat) => {
            const on = active === cat.id && !searching
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={on}
                title={cat.label}
                aria-label={cat.label}
                onClick={() => {
                  setActive(cat.id)
                  setQuery('')
                }}
                style={{ ...TAB, borderBottom: `2px solid ${on ? 'var(--blue)' : 'transparent'}`, opacity: on ? 1 : 0.72 }}
              >
                {cat.tab}
              </button>
            )
          })}
        </div>
      </div>
      <div className="erk-scroll" style={{ flex: 1, overflowY: 'auto', padding: 8 }}>
        <div style={CAPTION}>{caption}</div>
        {list.length === 0 ? (
          <div style={{ padding: '24px 10px', textAlign: 'center', color: 'var(--muted)', fontSize: 12.5 }}>
            {searching ? 'No emoji found' : 'Pick an emoji to fill your recents'}
          </div>
        ) : (
          <div style={GRID}>
            {list.map(([em, name]) => (
              <button
                key={`${em}·${name}`}
                type="button"
                className="ucxp-emoji-btn"
                aria-label={name}
                title={name}
                onClick={() => pick(em)}
                style={CELL}
              >
                {em}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export default EmojiPicker
