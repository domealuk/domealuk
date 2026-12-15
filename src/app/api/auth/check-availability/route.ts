import { NextRequest, NextResponse } from 'next/server';
import { authAdmin, dbAdmin } from '@/lib/firebase-admin';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const phone = typeof body.phone === 'string' ? body.phone.replace(/\s+/g, '') : '';
    const studentEmail =
      typeof body.studentEmail === 'string' ? body.studentEmail.trim().toLowerCase() : '';

    // 1. Check Email uniqueness (case-insensitive)
    if (email) {
      if (authAdmin) {
        try {
          await authAdmin.getUserByEmail(email);
          return NextResponse.json({
            available: false,
            field: 'email',
            message: 'An account with this email already exists. Please sign in instead.',
          });
        } catch (err: any) {
          if (err?.code !== 'auth/user-not-found') {
            console.warn('check-availability authAdmin error:', err?.message);
          }
        }
      }

      if (dbAdmin) {
        const snap = await dbAdmin
          .collection('users')
          .where('email', '==', email)
          .limit(1)
          .get();
        if (!snap.empty) {
          return NextResponse.json({
            available: false,
            field: 'email',
            message: 'An account with this email already exists. Please sign in instead.',
          });
        }
      }
    }

    // 2. Check Mobile Number uniqueness
    if (phone && dbAdmin) {
      const normalizedUk = phone.startsWith('+44')
        ? phone
        : phone.startsWith('0')
          ? `+44${phone.substring(1)}`
          : `+44${phone}`;
      const withoutPrefix = normalizedUk.replace(/^\+44/, '');
      const withLeadingZero = `0${withoutPrefix}`;
      const variants = Array.from(new Set([normalizedUk, withLeadingZero, withoutPrefix]));

      const phoneSnap = await dbAdmin
        .collection('users')
        .where('phone', 'in', variants)
        .limit(1)
        .get();

      if (!phoneSnap.empty) {
        return NextResponse.json({
          available: false,
          field: 'phone',
          message: 'This mobile number is already registered with another account.',
        });
      }
    }

    // 3. Check Student Official Email uniqueness (case-insensitive, including legacy mixed-case docs)
    if (studentEmail && dbAdmin) {
      const exactSnap = await dbAdmin
        .collection('users')
        .where('studentOfficialEmail', '==', studentEmail)
        .limit(1)
        .get();

      if (!exactSnap.empty) {
        return NextResponse.json({
          available: false,
          field: 'studentEmail',
          message: 'This university email is already registered for a student discount.',
        });
      }

      const studentUsersSnap = await dbAdmin
        .collection('users')
        .where('isStudent', '==', true)
        .get();

      const duplicateMixedCase = studentUsersSnap.docs.some((d: any) => {
        const existing = d.data()?.studentOfficialEmail;
        return typeof existing === 'string' && existing.trim().toLowerCase() === studentEmail;
      });

      if (duplicateMixedCase) {
        return NextResponse.json({
          available: false,
          field: 'studentEmail',
          message: 'This university email is already registered for a student discount.',
        });
      }
    }

    return NextResponse.json({ available: true });
  } catch (err: any) {
    console.error('Error in /api/auth/check-availability:', err);
    return NextResponse.json({ available: true });
  }
}
