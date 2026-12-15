import {
  doc,
  collection,
  setDoc,
  updateDoc,
  addDoc,
  deleteDoc,
  serverTimestamp,
  increment,
} from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';

export const ADMIN_SERVER_TIMESTAMP = { __serverTimestamp: true } as const;
export const adminIncrement = (value: number) => ({ __increment: value } as const);

export async function getAdminAuthHeaders(): Promise<Record<string, string>> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('You must be signed in as an administrator.');
  }
  const token = await currentUser.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function callAdminFirestoreApi(payload: {
  op: 'set' | 'update' | 'add' | 'delete';
  collection: string;
  docId?: string;
  data?: Record<string, any>;
  merge?: boolean;
}): Promise<{ id: string } | null> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/admin/firestore', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  if (res.status === 503) {
    // Admin SDK not configured on server; caller can fall back to client SDK
    return null;
  }

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || `Request failed with status ${res.status}`);
  }

  return { id: json.id };
}

function replaceSentinelsForClient(value: any): any {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(replaceSentinelsForClient);
  if (typeof value === 'object') {
    if (value.__serverTimestamp === true) return serverTimestamp();
    if (typeof value.__increment === 'number') return increment(value.__increment);
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = replaceSentinelsForClient(v);
    }
    return out;
  }
  return value;
}

export async function adminGetCollection<T = Record<string, any>>(
  collectionName: string
): Promise<(T & { id: string })[] | null> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch(`/api/admin/firestore?collection=${encodeURIComponent(collectionName)}`, {
    method: 'GET',
    headers,
    cache: 'no-store',
  });

  if (res.status === 503) {
    return null;
  }

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || `Request failed with status ${res.status}`);
  }

  return Array.isArray(json.docs) ? json.docs : [];
}

export async function adminSetDoc(
  collectionName: string,
  docId: string,
  data: Record<string, any>,
  options: { merge?: boolean } = { merge: true }
) {
  const apiResult = await callAdminFirestoreApi({
    op: 'set',
    collection: collectionName,
    docId,
    data,
    merge: options.merge !== false,
  });
  if (apiResult) return apiResult;
  await setDoc(doc(db, collectionName, docId), replaceSentinelsForClient(data), options);
  return { id: docId };
}

export async function adminUpdateDoc(
  collectionName: string,
  docId: string,
  data: Record<string, any>
) {
  const apiResult = await callAdminFirestoreApi({
    op: 'update',
    collection: collectionName,
    docId,
    data,
  });
  if (apiResult) return apiResult;
  await updateDoc(doc(db, collectionName, docId), replaceSentinelsForClient(data));
  return { id: docId };
}

export async function adminAddDoc(collectionName: string, data: Record<string, any>) {
  const apiResult = await callAdminFirestoreApi({
    op: 'add',
    collection: collectionName,
    data,
  });
  if (apiResult) return apiResult;
  const ref = await addDoc(collection(db, collectionName), replaceSentinelsForClient(data));
  return { id: ref.id };
}

export async function adminDeleteDoc(collectionName: string, docId: string) {
  const apiResult = await callAdminFirestoreApi({
    op: 'delete',
    collection: collectionName,
    docId,
  });
  if (apiResult) return apiResult;
  await deleteDoc(doc(db, collectionName, docId));
  return { id: docId };
}
