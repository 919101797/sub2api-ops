import { useMemo, useSyncExternalStore } from 'react'

export const MOBILE_BREAKPOINT = '(max-width: 820px)'

export function useMediaQuery(query: string) {
  const media = useMemo(() => {
    const match = window.matchMedia(query)
    return {
      matches: () => match.matches,
      subscribe(update: () => void) {
        match.addEventListener('change', update)
        return () => match.removeEventListener('change', update)
      },
    }
  }, [query])
  return useSyncExternalStore(media.subscribe, media.matches)
}
