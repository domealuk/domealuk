import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/firebase';
import { dbAdmin } from '@/lib/firebase-admin';
import { verifyAdminRequest } from '@/lib/serverAdminAuth';
import { doc, getDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { FieldValue as AdminFieldValue } from 'firebase-admin/firestore';
import { sendStudentStatusEmail } from '@/lib/emailService';

export async function POST(req: NextRequest) {
  try {
    const authResult = await verifyAdminRequest(req, false);
    if (!authResult.ok) {
      return authResult.response;
    }

    const { studentId, action, reason } = await req.json();

    if (!studentId || (action !== 'approve' && action !== 'decline')) {
      return NextResponse.json(
        { error: 'Invalid request. studentId and action (approve | decline) are required.' },
        { status: 400 }
      );
    }

    // 1. Fetch global student discount configuration
    let discountPercent = 30;
    let discountEnabled = true;

    if (dbAdmin) {
      const settingsSnap = await dbAdmin.collection('settings').doc('global').get();
      if (settingsSnap.exists) {
        const s = settingsSnap.data() || {};
        if (s.studentDiscount !== undefined) discountPercent = Number(s.studentDiscount);
        if (s.studentDiscountEnabled !== undefined) discountEnabled = s.studentDiscountEnabled !== false;
      }
    } else {
      const settingsSnap = await getDoc(doc(db, 'settings', 'global'));
      if (settingsSnap.exists()) {
        const s = settingsSnap.data() || {};
        if (s.studentDiscount !== undefined) discountPercent = Number(s.studentDiscount);
        if (s.studentDiscountEnabled !== undefined) discountEnabled = s.studentDiscountEnabled !== false;
      }
    }

    // 2. Fetch student user record
    let studentData: any = null;
    if (dbAdmin) {
      const userSnap = await dbAdmin.collection('users').doc(studentId).get();
      if (!userSnap.exists) {
        return NextResponse.json({ error: 'Student account not found' }, { status: 404 });
      }
      studentData = userSnap.data();
    } else {
      const userSnap = await getDoc(doc(db, 'users', studentId));
      if (!userSnap.exists()) {
        return NextResponse.json({ error: 'Student account not found' }, { status: 404 });
      }
      studentData = userSnap.data();
    }

    const newStatus: 'Approved' | 'Declined' = action === 'approve' ? 'Approved' : 'Declined';
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';

    // 3. Update Firestore user document
    const updatePayload: any =
      newStatus === 'Approved'
        ? {
            studentStatus: 'Approved',
            studentDiscount: discountPercent,
            studentDeclineReason: null,
            studentVerifiedAt: dbAdmin ? AdminFieldValue.serverTimestamp() : serverTimestamp(),
          }
        : {
            studentStatus: 'Declined',
            studentDiscount: 0,
            studentDeclineReason: cleanReason || null,
            studentVerifiedAt: dbAdmin ? AdminFieldValue.serverTimestamp() : serverTimestamp(),
          };

    if (dbAdmin) {
      await dbAdmin.collection('users').doc(studentId).update(updatePayload);
    } else {
      await updateDoc(doc(db, 'users', studentId), updatePayload);
    }

    // 4. Send professional confirmation / rejection email to student
    const emailResult = await sendStudentStatusEmail({
      name: studentData.name || 'Student',
      email: studentData.email || '',
      studentOfficialEmail: studentData.studentOfficialEmail || '',
      status: newStatus,
      discountPercent,
      discountEnabled,
      reason: cleanReason || undefined,
    });

    return NextResponse.json({
      success: true,
      status: newStatus,
      discountPercent: newStatus === 'Approved' ? discountPercent : 0,
      emailSent: emailResult.success,
      recipients: emailResult.recipients || [],
      emailError: emailResult.success ? undefined : emailResult.error,
    });
  } catch (err: any) {
    console.error('[student-verification] Error:', err);
    return NextResponse.json(
      { error: err.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}
