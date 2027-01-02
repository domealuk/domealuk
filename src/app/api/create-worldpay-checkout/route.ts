import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/firebase';
import { dbAdmin } from '@/lib/firebase-admin';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { FieldValue as AdminFieldValue } from 'firebase-admin/firestore';
import { buildWorldpayTokenNamespace, createWorldpayPaymentPage } from '@/lib/worldpay';
import { resolveServerDabbaDeposit } from '@/lib/dabbaDepositServer';

export async function POST(req: NextRequest) {
  try {
    const {
      email,
      name,
      phone,
      amount,
      frequency,
      userId,
      orderId,
      address,
      deliveryDates,
      deliverySlot,
      deliverySlotId,
      notes,
      subtotal,
      deliveryFee,
      walletApplied,
      discountApplied,
      studentDiscountApplied,
      studentDiscountPercent,
      allergiesInfo,
      items,
      dabbaFeeApplied,
    } = await req.json();

    if (!orderId || amount === undefined || amount === null || !Number.isFinite(Number(amount)) || Number(amount) <= 0) {
      return NextResponse.json({ error: 'Missing required parameters (orderId, amount)' }, { status: 400 });
    }

    const customerEmail = email || 'customer@domeal.co.uk';

    // Server-side guard: ensure the £12 Reusable Dabba Deposit is only charged once per customer
    const resolvedDabba = await resolveServerDabbaDeposit({
      userId,
      email: customerEmail,
      items,
      dabbaFeeApplied,
      amount: Number(amount),
      walletApplied,
    });

    // Ensure deliveryDates never contain stale/past dates
    const todayStr = new Date().toISOString().split('T')[0];
    let validDeliveryDates: string[] = Array.isArray(deliveryDates)
      ? deliveryDates.filter((d: string) => d >= todayStr)
      : [];

    if (validDeliveryDates.length === 0) {
      // Default to next upcoming Monday or Thursday
      const d = new Date();
      d.setDate(d.getDate() + 1);
      while (d.getDay() !== 1 && d.getDay() !== 4) {
        d.setDate(d.getDate() + 1);
      }
      validDeliveryDates = [d.toISOString().split('T')[0]];
    }

    const worldpayTokenNamespace = buildWorldpayTokenNamespace(orderId);

    // 1. Create order in Firestore as 'Pending Payment'
    const orderPayload = {
      userId: userId || 'guest-user',
      customerEmail,
      email: customerEmail,
      items: items || [],
      total: resolvedDabba.amount,
      subtotal: subtotal || resolvedDabba.amount,
      walletApplied: resolvedDabba.walletApplied,
      discountApplied: discountApplied || 0,
      studentDiscountApplied: studentDiscountApplied || 0,
      studentDiscountPercent: studentDiscountPercent || 0,
      address: address || null,
      deliveryDates: validDeliveryDates,
      deliverySlot: deliverySlot || 'Standard Delivery',
      deliverySlotId: deliverySlotId || null,
      notes: notes || '',
      paymentMethod: 'worldpay',
      worldpayTokenNamespace,
      subscriptionFrequency: frequency || 'Delivery every 1 Week',
      subscriptionStatus: 'pending_payment',
      allergiesInfo: allergiesInfo || '',
      createdAt: dbAdmin ? AdminFieldValue.serverTimestamp() : serverTimestamp(),
      status: 'Pending Payment',
      dabbaFeeApplied: resolvedDabba.dabbaFeeApplied,
      dabbaFee: resolvedDabba.dabbaFee,
      deliveryFee: deliveryFee !== undefined ? deliveryFee : 5.0,
      confirmationEmailSent: false,
    };

    if (dbAdmin) {
      await dbAdmin.collection('orders').doc(orderId).set(orderPayload);
    } else {
      await setDoc(doc(db, 'orders', orderId), orderPayload);
    }

    // 2. Determine redirect URLs
    const origin = req.headers.get('origin') || 'https://domeal.co.uk';
    const successUrl = `${origin}/checkout-order-confirmation-screen?status=success&order_id=${orderId}`;
    const failureUrl = `${origin}/checkout-order-confirmation-screen?status=failure&order_id=${orderId}`;
    const cancelUrl = `${origin}/checkout-order-confirmation-screen?status=cancel&order_id=${orderId}`;

    // If waiving the one-off dabba deposit drops the remaining card total to £0,
    // complete via successUrl where verify-checkout-session finalizes wallet & emails.
    if (resolvedDabba.amount <= 0) {
      return NextResponse.json({ url: successUrl });
    }

    // 3. Request Hosted Payment Page from Worldpay
    const { redirectUrl } = await createWorldpayPaymentPage({
      transactionReference: orderId,
      amount: resolvedDabba.amount,
      currencyCode: 'GBP',
      customerEmail,
      customerName: name,
      description: `DoMeal ${orderId}`,
      isSubscription: true,
      tokenNamespace: worldpayTokenNamespace,
      successUrl,
      failureUrl,
      cancelUrl,
    });

    return NextResponse.json({ url: redirectUrl });
  } catch (err: any) {
    console.error('Error creating Worldpay checkout:', err);
    return NextResponse.json({ error: err.message || 'Internal Server Error' }, { status: 500 });
  }
}
