const BASE = 'https://ucxpmessenger-67kj.zai-ai.site'
const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'visA8k9f6v', password: 'VisA-8k9f6v-pass!', rememberMe: true }) })
const auth = await login.json()
const token = auth.sessionToken
const list = await fetch(BASE + '/api/conversations', { headers: { authorization: `Bearer ${token}` } })
const body = await list.json()
const arr = Array.isArray(body) ? body : body.conversations
const cid = arr?.[0]?.id
const msgs = await fetch(`${BASE}/api/conversations/${cid}/messages`, { headers: { authorization: `Bearer ${token}` } })
const mbody = await msgs.json()
console.log(JSON.stringify({ listStatus: list.status, convCount: arr?.length, cid: !!cid, msgStatus: msgs.status, msgCount: mbody.messages?.length, firstKind: mbody.messages?.[0]?.kind }))
