import { NextRequest, NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebase-admin';

export async function GET(req: NextRequest) {
  return handlePublicSettings();
}

export async function POST(req: NextRequest) {
  return handlePublicSettings();
}

async function handlePublicSettings() {
  try {
    let data: any = null;
    if (dbAdmin) {
      const snap = await dbAdmin.collection('settings').doc('global').get();
      if (snap.exists) {
        data = snap.data();
      }
    } else {
      const { getDoc, doc } = await import('firebase/firestore');
      const { db } = await import('@/lib/firebase');
      const snap = await getDoc(doc(db, 'settings', 'global'));
      if (snap.exists()) {
        data = snap.data();
      }
    }

    if (data) {
      // Exclude sensitive credentials before serving to the client
      const { stripeSecretKey, worldpayPassword, ...publicSettings } = data;

      // Set a fallback for publishable key if not in firestore
      publicSettings.stripePublishableKey =
        publicSettings.stripePublishableKey || process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || '';
      publicSettings.deliveryFee = publicSettings.deliveryFee ?? 5;
      publicSettings.studentDiscount =
        publicSettings.studentDiscount !== undefined ? Number(publicSettings.studentDiscount) : 30;
      publicSettings.studentDiscountEnabled = publicSettings.studentDiscountEnabled !== false;

      return NextResponse.json(publicSettings);
    }
  } catch (err: any) {
    console.error('Failed to fetch public settings:', err);
  }

  return NextResponse.json({
    stripePublishableKey: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || '',
    popupDiscountPercentage: 25,
    popupOrdersCount: 4,
    deliveryFee: 5,
    studentDiscount: 30,
    studentDiscountEnabled: true,
    deliveryDays: [1, 4],
    deliverySlots: [
      { id: 'slot-1', label: 'Morning', time: '7:30 AM – 8:30 AM', icon: '🌅', enabled: true },
      { id: 'slot-2', label: 'Afternoon', time: '12:00 PM – 1:00 PM', icon: '☀️', enabled: true },
      { id: 'slot-3', label: 'Evening', time: '7:30 PM – 8:30 PM', icon: '🌙', enabled: true },
    ],
  });
}
