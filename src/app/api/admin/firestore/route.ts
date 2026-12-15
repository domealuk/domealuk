import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebase-admin';
import { verifyAdminRequest } from '@/lib/serverAdminAuth';

const ALLOWED_COLLECTIONS = new Set([
  'settings',
  'menuItems',
  'orders',
  'users',
  'corporateInquiries',
  'wallet_transactions',
]);

function hydrateSentinels(value: any): any {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(hydrateSentinels);
  if (typeof value === 'object') {
    if (value.__serverTimestamp === true) {
      return FieldValue.serverTimestamp();
    }
    if (typeof value.__increment === 'number') {
      return FieldValue.increment(value.__increment);
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = hydrateSentinels(v);
      }
    }
    return out;
  }
  return value;
}

function serializeTimestamps(value: any): any {
  if (value === null || value === undefined) return value;
  if (typeof value?.toDate === 'function') {
    return value.toDate().toISOString();
  }
  if (Array.isArray(value)) return value.map(serializeTimestamps);
  if (typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = serializeTimestamps(v);
    }
    return out;
  }
  return value;
}

export async function GET(req: NextRequest) {
  try {
    if (!dbAdmin) {
      return NextResponse.json(
        { error: 'Firebase Admin SDK not initialized on server' },
        { status: 503 }
      );
    }

    const authResult = await verifyAdminRequest(req, false);
    if (!authResult.ok) {
      return authResult.response;
    }

    const collection = req.nextUrl.searchParams.get('collection') || '';
    if (!collection || !ALLOWED_COLLECTIONS.has(collection)) {
      return NextResponse.json({ error: `Collection "${collection}" is not permitted` }, { status: 403 });
    }

    const snap = await dbAdmin.collection(collection).get();
    const docs = snap.docs.map((d: any) => ({
      id: d.id,
      ...serializeTimestamps(d.data()),
    }));

    return NextResponse.json({ success: true, docs });
  } catch (err: any) {
    console.error('Admin Firestore GET proxy error:', err);
    return NextResponse.json({ error: err.message || 'Server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!dbAdmin) {
      return NextResponse.json(
        { error: 'Firebase Admin SDK not initialized on server' },
        { status: 503 }
      );
    }

    const authResult = await verifyAdminRequest(req, false);
    if (!authResult.ok) {
      return authResult.response;
    }

    const body = await req.json();
    const { op, collection, docId, data, merge } = body as {
      op: 'set' | 'update' | 'add' | 'delete';
      collection: string;
      docId?: string;
      data?: Record<string, any>;
      merge?: boolean;
    };

    if (!collection || !ALLOWED_COLLECTIONS.has(collection)) {
      return NextResponse.json({ error: `Collection "${collection}" is not permitted` }, { status: 403 });
    }

    const colRef = dbAdmin.collection(collection);

    if (op === 'add') {
      if (!data || typeof data !== 'object') {
        return NextResponse.json({ error: 'data is required for add' }, { status: 400 });
      }
      const ref = await colRef.add(hydrateSentinels(data));
      return NextResponse.json({ success: true, id: ref.id });
    }

    if (!docId) {
      return NextResponse.json({ error: 'docId is required' }, { status: 400 });
    }

    const docRef = colRef.doc(docId);

    if (op === 'set') {
      if (!data || typeof data !== 'object') {
        return NextResponse.json({ error: 'data is required for set' }, { status: 400 });
      }
      await docRef.set(hydrateSentinels(data), { merge: merge !== false });
      return NextResponse.json({ success: true, id: docId });
    }

    if (op === 'update') {
      if (!data || typeof data !== 'object') {
        return NextResponse.json({ error: 'data is required for update' }, { status: 400 });
      }
      await docRef.update(hydrateSentinels(data));
      return NextResponse.json({ success: true, id: docId });
    }

    if (op === 'delete') {
      await docRef.delete();
      return NextResponse.json({ success: true, id: docId });
    }

    return NextResponse.json({ error: `Unsupported op "${op}"` }, { status: 400 });
  } catch (err: any) {
    console.error('Error in /api/admin/firestore:', err);
    return NextResponse.json(
      { error: err?.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
