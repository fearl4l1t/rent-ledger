import { initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";
import { getStorage, type FirebaseStorage } from "firebase/storage";

// Firebase web config. These values are public identifiers (not secrets);
// they are registered to the "rent-ledger" web app in project
// rent-ledger-8d01a. Override via VITE_FIREBASE_* env vars.
const env = import.meta.env as Record<string, string | undefined>;

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || "AIzaSyA4xH_wGAhD4Oy2wl1y8htSWjFBi_ZWJz4",
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || "rent-ledger-8d01a.firebaseapp.com",
  projectId: env.VITE_FIREBASE_PROJECT_ID || "rent-ledger-8d01a",
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || "rent-ledger-8d01a.firebasestorage.app",
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || "82368611528",
  appId: env.VITE_FIREBASE_APP_ID || "1:82368611528:web:fc5912c8a22ab9d6c811fd",
};

const app: FirebaseApp = initializeApp(firebaseConfig);
export const auth: Auth = getAuth(app);
export const db: Firestore = getFirestore(app);
export const storage: FirebaseStorage = getStorage(app);
export { app };
