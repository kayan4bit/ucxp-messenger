import { redirect } from 'next/navigation'

// `/app` is the legacy alias for the messenger; `/chat` is canonical.
export default function AppAlias() {
  redirect('/chat')
}
