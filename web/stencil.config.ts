import { Config } from '@stencil/core';

export const config: Config = {
  namespace: 'ascViewer',
  outputTargets: [
    {
      type: 'www',
      serviceWorker: null,
      // Copy the committed WASM package web/wasm/ to www/wasm/
      // (loaded at runtime via document.baseURI);
      // Splash hero image web/splash/ to www/splash/ (Task 25).
      // `src` is resolved relative to web/src/, `dest` relative to web/www/.
      copy: [{ src: '../wasm', dest: 'wasm' }, { src: '../splash', dest: 'splash' }],
    },
  ],
  testing: {
    browserArgs: ['--no-sandbox'],
  },
};
