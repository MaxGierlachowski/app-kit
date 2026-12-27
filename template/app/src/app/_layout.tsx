import { useUpdatePrompt, watchVisits } from '@mxgi/app-kit/native'
import { useScreenViews } from '@mxgi/app-kit/screens'
import { Stack } from 'expo-router'
import { useEffect } from 'react'
import { Question } from '@/components/Question'
import { UpdateBanner } from '@/components/UpdateBanner'
import { analytics, useAnalytics } from '@/lib/analytics'
import { updater } from '@/lib/updates'

export default function Layout() {
  useScreenViews(analytics.track)
  useEffect(() => watchVisits({ opened: () => analytics.track('app_opened'), returned: () => void analytics.flush() }), [])
  const { consent, loaded } = useAnalytics()
  const askConsent = analytics.available && loaded && consent === null
  const update = useUpdatePrompt(updater, { enabled: loaded, calm: !askConsent })

  return (
    <>
      <Stack />
      <UpdateBanner />
      {askConsent && (
        <Question
          title="Hilfst du uns, die App zu verbessern?"
          text="Dürfen wir sehen, welche Seiten und Funktionen du nutzt? Du kannst das jederzeit ändern."
          no="Nein, danke"
          yes="Ja, gern"
          onNo={() => void analytics.setConsent(false)}
          onYes={() => void analytics.setConsent(true)}
        />
      )}
      {update.asking && (
        <Question
          title="Update verfügbar"
          text="Eine neue Version wartet auf dich."
          no="Später"
          yes="Aktualisieren"
          onNo={update.dismiss}
          onYes={() => void update.accept()}
        />
      )}
    </>
  )
}
