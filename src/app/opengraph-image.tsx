import { ImageResponse } from 'next/og'

export const alt = 'UCXP Messenger — private by architecture, teams by design'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: 72,
          background: 'linear-gradient(135deg, #f7f9fc 0%, #eef3fb 55%, #e9e6ff 100%)',
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
          <div
            style={{
              width: 84,
              height: 84,
              borderRadius: 22,
              background: 'linear-gradient(135deg, #0078fc, #8b6cff)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'white',
              fontSize: 40,
              fontWeight: 800,
            }}
          >
            U
          </div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div style={{ fontSize: 40, fontWeight: 800, color: '#18232f' }}>UCXP Messenger</div>
            <div style={{ fontSize: 20, letterSpacing: 6, color: '#94a0b2' }}>MESSENGER · TEAMS</div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ fontSize: 64, fontWeight: 800, color: '#18232f', lineHeight: 1.1, maxWidth: 980 }}>
            Private by architecture. Teams by design.
          </div>
          <div style={{ fontSize: 28, color: '#3c445e', maxWidth: 900 }}>
            Client-side encrypted DMs, isolated username@team workspaces with one manager, PostgreSQL
            persistence that survives every redeploy.
          </div>
        </div>

        <div style={{ display: 'flex', gap: 16, fontSize: 22, color: '#3c445e' }}>
          {['Two doors', 'Row-level security', 'One-command deploy'].map((label) => (
            <div
              key={label}
              style={{
                padding: '10px 22px',
                borderRadius: 999,
                background: 'white',
                border: '1px solid rgba(24,35,47,0.08)',
                display: 'flex',
              }}
            >
              {label}
            </div>
          ))}
        </div>
      </div>
    ),
    size,
  )
}
