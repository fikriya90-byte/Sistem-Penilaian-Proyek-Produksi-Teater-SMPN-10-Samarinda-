import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  getFirestore,
  doc,
  getDocFromServer,
  Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

let dbInstance: Firestore;
try {
  // Multi-tab IndexedDB persistent cache drastically reduces Firestore read quota for ~400 active users
  dbInstance = initializeFirestore(
    app,
    {
      ignoreUndefinedProperties: true,
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = dbInstance;
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const CONN_CHECK_KEY = 'spppt_conn_ok_ts_v1';
const CONN_CHECK_TTL_MS = 30 * 60 * 1000;

export let lastConnectionStatus: 'checking' | 'connected' | 'offline' | 'error' = 'checking';

export async function testConnection(force = false): Promise<boolean> {
  if (!force && typeof window !== 'undefined') {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      lastConnectionStatus = 'offline';
      return false;
    }
    try {
      const checkedTs = Number(sessionStorage.getItem(CONN_CHECK_KEY) || '0');
      if (checkedTs > 0 && Date.now() - checkedTs < CONN_CHECK_TTL_MS) {
        lastConnectionStatus = 'connected';
        return true;
      }
    } catch {
      // ignore storage errors
    }
  }

  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    lastConnectionStatus = 'connected';
    try {
      sessionStorage.setItem(CONN_CHECK_KEY, String(Date.now()));
    } catch {
      // ignore
    }
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      lastConnectionStatus = 'offline';
      try {
        sessionStorage.removeItem(CONN_CHECK_KEY);
      } catch {
        // ignore
      }
      console.error('Firebase client is offline. Periksa konfigurasi Firebase Anda.');
      return false;
    }
    // Permission error on test/connection still means server is reachable
    lastConnectionStatus = 'connected';
    try {
      sessionStorage.setItem(CONN_CHECK_KEY, String(Date.now()));
    } catch {
      // ignore
    }
    return true;
  }
}

if (typeof window !== 'undefined') {
  testConnection();
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
