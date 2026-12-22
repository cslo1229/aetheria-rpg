import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { Auth, getAuth } from 'firebase/auth';
import { Database, getDatabase } from 'firebase/database';
import { Firestore, getFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY as string | undefined)?.trim() || '',
  authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined)?.trim() || '',
  projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim() || '',
  storageBucket: (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined)?.trim() || '',
  messagingSenderId:
    (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined)?.trim() || '',
  appId: (import.meta.env.VITE_FIREBASE_APP_ID as string | undefined)?.trim() || '',
  databaseURL: (import.meta.env.VITE_FIREBASE_DATABASE_URL as string | undefined)?.trim() || '',
};

export const isFirebaseConfigured = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId);

let firebaseApp: FirebaseApp | null = null;
let auth: Auth | null = null;
let firestoreDb: Firestore | null = null;
let rtdb: Database | null = null;

if (isFirebaseConfigured) {
  try {
    firebaseApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
    auth = getAuth(firebaseApp);
    try {
      firestoreDb = getFirestore(firebaseApp);
    } catch {
      firestoreDb = null;
    }
    if (firebaseConfig.databaseURL && /^https?:\/\//.test(firebaseConfig.databaseURL)) {
      try {
        rtdb = getDatabase(firebaseApp, firebaseConfig.databaseURL);
      } catch {
        rtdb = null;
      }
    }
  } catch {
    firebaseApp = null;
    auth = null;
    firestoreDb = null;
    rtdb = null;
  }
}

export const isRealtimeDbAvailable = Boolean(firebaseApp && auth && rtdb);

export { auth, firebaseApp, firestoreDb, rtdb };
