import { NextRequest, NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebase-admin';
import { db } from '@/lib/firebase';
import { doc, getDoc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { FieldValue as AdminFieldValue } from 'firebase-admin/firestore';
import { sendOrderConfirmationEmails } from '@/lib/emailService';
import { getInitialNextBillingDate } from '@/lib/subscriptionScheduler';
import { extractWorldpayTokenHref } from '@/lib/worldpay';

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    let body: any = {};
    try {
      body = JSON.parse(rawBody);
    } catch {
      // Could be form-urlencoded from classic Worldpay callback
      const params = new URLSearchParams(rawBody);
      body = Object.fromEntries(params.entries());
    }

    // Worldpay event format
    // In Worldpay Access: transactionReference, eventType or eventDetails
    const rawNamespace = body.eventDetails?.namespace || body.namespace || '';
    const orderIdFromNamespace =
      typeof rawNamespace === 'string' && rawNamespace.startsWith('domeal-')
        ? rawNamespace.slice('domeal-'.length)
        : '';

    const orderId =
      body.transactionReference ||
      body.eventDetails?.transactionReference ||
      body.cartId ||
      body.orderCode ||
      body.customOrderId ||
      orderIdFromNamespace;
    const paymentStatus = body.status || body.eventType || body.eventDetails?.type || body.transStatus;
    const tokenHref = extractWorldpayTokenHref(body);
    const schemeReference =
      body.eventDetails?.schemeReference ||
      body.schemeReference ||
      body.eventDetails?.customerAgreement?.schemeReference ||
      null;

    if (!orderId) {
      return NextResponse.json({ received: true, note: 'No transactionReference found' });
    }

    // If Worldpay sent a token creation event, tokenPaymentInstrument, or schemeReference, save it on the order
    if (tokenHref || schemeReference) {
      const tokenUpdates: Record<string, any> = {};
      if (tokenHref) tokenUpdates.worldpayTokenHref = tokenHref;
      if (schemeReference) tokenUpdates.worldpaySchemeReference = schemeReference;

      if (dbAdmin) {
        await dbAdmin
          .collection('orders')
          .doc(orderId)
          .set(tokenUpdates, { merge: true })
          .catch(() => {});
      } else {
        await setDoc(doc(db, 'orders', orderId), tokenUpdates, { merge: true }).catch(() => {});
      }
    }

    const isSuccess =
      paymentStatus === 'payment.authorized' ||
      paymentStatus === 'payment.captured' ||
      paymentStatus === 'SETTLED' ||
      paymentStatus === 'AUTHORISED' ||
      paymentStatus === 'SUCCESS' ||
      paymentStatus === 'Y';

    const isFailure =
      paymentStatus === 'payment.refused' ||
      paymentStatus === 'payment.failed' ||
      paymentStatus === 'payment.cancelled' ||
      paymentStatus === 'REFUSED' ||
      paymentStatus === 'FAILED' ||
      paymentStatus === 'DECLINED' ||
      paymentStatus === 'C';

    if (isFailure) {
      if (dbAdmin) {
        await dbAdmin.collection('orders').doc(orderId).update({
          status: 'Payment Failed',
          paymentStatus: 'failed',
          subscriptionStatus: 'payment_failed',
          updatedAt: AdminFieldValue.serverTimestamp(),
        }).catch(() => {});
      } else {
        await updateDoc(doc(db, 'orders', orderId), {
          status: 'Payment Failed',
          paymentStatus: 'failed',
          subscriptionStatus: 'payment_failed',
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
      return NextResponse.json({ received: true, status: 'marked_failed' });
    }

    if (isSuccess) {
      let orderData: any = null;
      if (dbAdmin) {
        const orderRef = dbAdmin.collection('orders').doc(orderId);
        const snap = await orderRef.get();
        if (snap.exists) {
          orderData = snap.data();
          if (orderData.status === 'Pending Payment') {
            const nextBillingDateIso = getInitialNextBillingDate(
              orderData.subscriptionFrequency
            ).toISOString();
            await orderRef.update({
              status: 'Order Received',
              subscriptionStatus: 'active',
              paymentStatus: 'paid',
              paymentMethod: 'worldpay',
              billingCycle: 1,
              nextBillingDate: nextBillingDateIso,
              ...(tokenHref ? { worldpayTokenHref: tokenHref } : {}),
              ...(schemeReference ? { worldpaySchemeReference: schemeReference } : {}),
              lastBilledAt: AdminFieldValue.serverTimestamp(),
              updatedAt: AdminFieldValue.serverTimestamp(),
            });
          }
        }
      } else {
        const orderRef = doc(db, 'orders', orderId);
        const snap = await getDoc(orderRef);
        if (snap.exists()) {
          orderData = snap.data();
          if (orderData.status === 'Pending Payment') {
            const nextBillingDateIso = getInitialNextBillingDate(
              orderData.subscriptionFrequency
            ).toISOString();
            await updateDoc(orderRef, {
              status: 'Order Received',
              subscriptionStatus: 'active',
              paymentStatus: 'paid',
              paymentMethod: 'worldpay',
              billingCycle: 1,
              nextBillingDate: nextBillingDateIso,
              ...(tokenHref ? { worldpayTokenHref: tokenHref } : {}),
              ...(schemeReference ? { worldpaySchemeReference: schemeReference } : {}),
              lastBilledAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
      }

      if (orderData && !orderData.confirmationEmailSent) {
        try {
          await sendOrderConfirmationEmails(orderId, orderData);
          if (dbAdmin) {
            await dbAdmin.collection('orders').doc(orderId).update({ confirmationEmailSent: true });
          } else {
            await updateDoc(doc(db, 'orders', orderId), { confirmationEmailSent: true });
          }
        } catch (mErr) {
          console.error('Worldpay webhook email error:', mErr);
        }
      }
    }

    return NextResponse.json({ received: true });
  } catch (err: any) {
    console.error('Worldpay webhook error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
