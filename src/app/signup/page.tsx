import type { Metadata } from 'next'
import { PersonalAuthPage } from '@/components/shell/personal-auth-page'

export const metadata: Metadata = {
  title: 'Create an account — UCXP Messenger',
  description: 'Create a personal UCXP Messenger account. End-to-end encrypted from the first message.',
}

export default function SignUpPage() {
  return <PersonalAuthPage mode="register" />
}
