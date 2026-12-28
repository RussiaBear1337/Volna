import type { CapacitorConfig } from '@capacitor/cli'

export default {
  appId: 'com.volna.music',
  appName: 'Volna',
  webDir: 'dist',
  plugins: { App: { disableBackButtonHandler: true }, SystemBars: { style: 'DARK', initialViewportFitValueHint: 'cover' } },
  android: { allowMixedContent: true },
  server: { cleartext: true },
} satisfies CapacitorConfig
