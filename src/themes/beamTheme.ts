import { defineTheme } from '@astryxdesign/core/theme'
import { themePalette } from '@astryxdesign/core/palette'

export const beamTheme = defineTheme({
  name: 'beam',
  palette: themePalette({
    accent: '#604cec',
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
    base: 4,
    multiplier: 1.5
  },
  tokens: {
    '--color-background-body': ['#f5f4fb', '#141422'],
    '--color-background-surface': ['#fcfcff', '#1d1d2f'],
    '--color-background-card': ['#fcfcff', '#1d1d2f'],
    '--color-background-popover': ['#fcfcff', '#1d1d2f'],
    '--color-background-muted': ['#eeecf8', '#25253a'],
    '--color-text-primary': ['#161628', '#f4f4fc'],
    '--color-icon-primary': ['#161628', '#f4f4fc'],
    '--color-on-accent': ['#fcfcff', '#121222']
  }
})
