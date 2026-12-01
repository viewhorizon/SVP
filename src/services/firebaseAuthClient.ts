import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app';
import { getAuth } from 'firebase/auth';

function readClientConfig(): FirebaseOptions | null {
  const { VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_APP_ID } =
    import.meta.env;

  if (!VITE_FIREBASE_API_KEY || !VITE_FIREBASE_AUTH_DOMAIN || !VITE_FIREBASE_PROJECT_ID || !VITE_FIREBASE_APP_ID) {
    return null;
  }

  return {
    apiKey: VITE_FIREBASE_API_KEY,
    authDomain: VITE_FIREBASE_AUTH_DOMAIN,
    projectId: VITE_FIREBASE_PROJECT_ID,
    appId: VITE_FIREBASE_APP_ID,
  };
}

export function isFirebaseClientConfigured() {
  return readClientConfig() !== null;
}

export function getFirebaseClientAuth() {
  const config = readClientConfig();
  if (!config) throw new Error('Falta configurar Firebase Authentication en las variables VITE_FIREBASE_*');

  const app = getApps().length ? getApp() : initializeApp(config);
  return getAuth(app);
}
