import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'ke.skulks.toolbox',
  appName: 'Skulks Tool Box',
  webDir: 'dist',
  backgroundColor: '#0d1013',
  loggingBehavior: 'debug',
  android: {
    allowMixedContent: false,
    loggingBehavior: 'debug',
  },
  plugins: {
    SystemBars: {
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
      style: 'DARK',
    },
    SplashScreen: {
      launchAutoHide: true,
      launchFadeOutDuration: 200,
      backgroundColor: '#0d1013',
      androidSplashResourceName: 'splash',
      showSpinner: false,
    },
    App: {
      disableBackButtonHandler: true,
    },
  },
};

export default config;
