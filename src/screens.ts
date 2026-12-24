/** On its own, so that ./native also works without Expo Router (tests, background tasks). */
import { useSegments } from 'expo-router'
import { useEffect, useRef } from 'react'
import type { AnalyticsProps } from './analytics.ts'

/** Tracks every screen by its route pattern ("/recipe/[id]"), so no ids are sent. */
export function useScreenViews(track: (name: string, properties?: AnalyticsProps) => void) {
  const segments = useSegments() as string[]
  const path = `/${segments.filter((s) => !s.startsWith('(')).join('/')}`
  const latest = useRef(track)
  latest.current = track
  useEffect(() => latest.current('screen_view', { __path: path }), [path])
}
