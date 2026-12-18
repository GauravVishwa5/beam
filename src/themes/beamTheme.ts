import { defineTheme } from '@astryxdesign/core/theme'
import { themePalette } from '@astryxdesign/core/palette'

const artwork: Record<string, [string, string]> = {
    '--flight-ink': ['#332481','#403193'],
    '--flight-line': ['#9586ed','#9586ed'],
    '--flight-lilac': ['#c1b7ff','#c1b7ff'],
    '--flight-paper': ['#ffffff','#ffffff'],
    '--flight-purple': ['#583be4','#7156fa'],
    '--flight-light': ['#846bff','#9c8aff'],
    '--flight-mint': ['#8ceac5','#8ceac5'],
    '--flight-teal': ['#187659','#187659'],
    '--flight-sun': ['#fff3b5','#fff3b5'],
    '--flight-peach': ['#ffc498','#ffc498'],
    '--flight-coral': ['#f47d58','#f47d58'],
    '--flight-shadow': ['#ebe9fa','#303048'],
}

export const beamTheme = defineTheme({
  name: 'beam',
  palette: themePalette({
    accent: '#593de4',
    neutral: '#64657d',
    recipe: 'astryx-oklch-v2',
    vibrancy: 55
  }),
  typography: {
    body: {
      family: 'system-ui',
      fallbacks: '-apple-system, "Segoe UI", sans-serif'
    },
    heading: {
      family: 'system-ui',
      fallbacks: '-apple-system, "Segoe UI", sans-serif'
    }
  },
  radius: {
    base: 6,
    multiplier: 1.5
  },
  tokens: {
    '--color-background-body': ['#f7f7fd', '#12121f'],
    ...artwork,
    '--color-background-surface': ['#fcfcff', '#1d1d2f'],
    '--color-background-card': ['#fcfcff', '#1d1d2f'],
    '--color-background-popover': ['#fcfcff', '#1d1d2f'],
    '--color-background-muted': ['#eeecf8', '#25253a'],
    '--color-text-primary': ['#161628', '#f4f4fc'],
    '--color-icon-primary': ['#161628', '#f4f4fc'],
    '--color-on-accent': ['#fcfcff', '#121222']
  }
})
