const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId && firebaseConfig.appId
);

let firebaseClientPromise;

export function getFirebaseClient() {
  if (!isFirebaseConfigured) return Promise.resolve(null);
  if (!firebaseClientPromise) {
    firebaseClientPromise = Promise.all([import('@firebase/app'), import('@firebase/auth')]).then(([appSdk, authSdk]) => {
      const app = appSdk.getApps().length ? appSdk.getApp() : appSdk.initializeApp(firebaseConfig);
      return {
        auth: authSdk.getAuth(app),
        provider: new authSdk.GoogleAuthProvider(),
        signInWithPopup: authSdk.signInWithPopup,
        signOut: authSdk.signOut,
      };
    });
  }
  return firebaseClientPromise;
}
