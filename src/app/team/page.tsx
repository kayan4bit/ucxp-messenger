import { redirect } from 'next/navigation'

// `/team` itself is not a page — send visitors straight to the sign-in.
// Without this the bare path answered 404 and looked like a broken link
// (the landing page and README point people at the team routes).
export default function TeamIndexPage() {
  redirect('/team/signin')
}
