const BASE = 'https://ucxpmessenger-67kj.zai-ai.site'
const out = {}
async function j(path, opts = {}) {
  const res = await fetch(BASE + path, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) } })
  let body = null
  try { body = await res.json() } catch { body = null }
  return { status: res.status, body }
}
out.health = await j('/api/health')
// 1) normal sign-in still works after the lock-order change
const login = await j('/api/auth/login', {
  method: 'POST',
  body: JSON.stringify({ username: 'visA8k9f6v', password: 'VisA-8k9f6v-pass!', rememberMe: true }),
})
out.loginStatus = login.status
out.loginKeys = login.body ? Object.keys(login.body) : []
const token = login.body?.sessionToken
if (token) {
  const auth = { authorization: `Bearer ${token}` }
  const convs = await j('/api/conversations', { headers: auth })
  out.convsStatus = convs.status
  out.convCount = Array.isArray(convs.body?.conversations) ? convs.body.conversations.length : (Array.isArray(convs.body) ? convs.body.length : -1)
  const cid = convs.body?.conversations?.[0]?.id
  if (cid) {
    const msgs = await j(`/api/conversations/${cid}/messages`, { headers: auth })
    out.msgStatus = msgs.status
    out.msgCount = Array.isArray(msgs.body?.messages) ? msgs.body.messages.length : -1
  }
}
// 2) XFF spoof must NOT bypass per-IP limits anymore
let ok = 0, limited = 0
for (let i = 0; i < 14; i++) {
  const r = await fetch(BASE + '/api/internal/persistence-status', { headers: { 'x-forwarded-for': `203.0.113.${i}, 10.0.0.${i}` } })
  if (r.status === 200) ok++
  else if (r.status === 429) limited++
  await new Promise((r2) => setTimeout(r2, 120))
}
out.xffSpoof = { ok, limited }
console.log(JSON.stringify(out, null, 1))
