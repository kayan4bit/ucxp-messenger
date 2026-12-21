import type { Metadata } from 'next'
import { PersonalAuthPage } from '@/components/shell/personal-auth-page'

export const metadata: Metadata = {
  title: 'Sign in — UCXP Messenger',
  description: 'Sign in to your personal UCXP Messenger account. Keys never leave your device.',
}

export default function SignInPage() {
  return <PersonalAuthPage mode="signin" />
}
