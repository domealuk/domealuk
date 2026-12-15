import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/firebase';
import { dbAdmin } from '@/lib/firebase-admin';
import { verifyAdminRequest } from '@/lib/serverAdminAuth';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { FieldValue as AdminFieldValue } from 'firebase-admin/firestore';

export async function GET() {
  try {
    let data: any = {};
    if (dbAdmin) {
      const snap = await dbAdmin.collection('settings').doc('global').get();
      if (snap.exists) data = snap.data() || {};
    } else {
      const snap = await getDoc(doc(db, 'settings', 'global'));
      if (snap.exists()) data = snap.data() || {};
    }

    return NextResponse.json({
      enabled: data.studentDiscountEnabled !== false,
      percentage: data.studentDiscount !== undefined ? Number(data.studentDiscount) : 30,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const authResult = await verifyAdminRequest(req, false);
    if (!authResult.ok) {
      return authResult.response;
    }

    const body = await req.json().catch(() => ({}));
    const requestedEnabled: boolean | undefined = body.enabled;
    const requestedPercentage: number | undefined =
      body.percentage !== undefined ? Number(body.percentage) : undefined;

    let current: any = {};
    if (dbAdmin) {
      const snap = await dbAdmin.collection('settings').doc('global').get();
      if (snap.exists) current = snap.data() || {};
    } else {
      const snap = await getDoc(doc(db, 'settings', 'global'));
      if (snap.exists()) current = snap.data() || {};
    }

    const currentEnabled = current.studentDiscountEnabled !== false;
    const newEnabled = requestedEnabled !== undefined ? Boolean(requestedEnabled) : !currentEnabled;

    const currentPct = current.studentDiscount !== undefined ? Number(current.studentDiscount) : 30;
    const newPct =
      requestedPercentage !== undefined && !isNaN(requestedPercentage)
        ? Math.min(100, Math.max(0, requestedPercentage))
        : currentPct;

    const payload: any = {
      studentDiscountEnabled: newEnabled,
      studentDiscount: newPct,
      updatedAt: dbAdmin ? AdminFieldValue.serverTimestamp() : serverTimestamp(),
    };

    if (dbAdmin) {
      await dbAdmin.collection('settings').doc('global').set(payload, { merge: true });
    } else {
      await setDoc(doc(db, 'settings', 'global'), payload, { merge: true });
    }

    return NextResponse.json({
      success: true,
      enabled: newEnabled,
      percentage: newPct,
      message: newEnabled
        ? `Student discount (${newPct}%) is now ON for all orders.`
        : 'Student discount is now OFF.',
    });
  } catch (err: any) {
    console.error('[toggle-student-discount] Error:', err);
    return NextResponse.json({ error: err.message || 'Internal Server Error' }, { status: 500 });
  }
}
