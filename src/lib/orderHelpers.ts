/**
 * Shared helpers for consistently determining order payment state, revenue
 * eligibility, and subscription classification across customer and admin views.
 */

export function isOrderUnpaid(order: any): boolean {
  if (!order) return true;
  if (
    order.status === 'Pending Payment' ||
    order.status === 'Payment Failed' ||
    order.paymentStatus === 'failed' ||
    order.paymentStatus === 'pending' ||
    order.paymentStatus === 'unpaid' ||
    order.subscriptionStatus === 'pending_payment' ||
    order.subscriptionStatus === 'payment_failed'
  ) {
    return true;
  }
  if (order.status === 'Cancelled' && order.paymentStatus !== 'paid') {
    return true;
  }
  if (order.paymentMethod === 'pay-cod' && order.status !== 'Delivered') {
    return order.paymentStatus !== 'paid';
  }
  if (order.paymentStatus === 'paid') {
    return false;
  }
  const activePaidStatuses = [
    'Order Received',
    'Confirmed',
    'Preparing',
    'Out for Delivery',
    'Delivered',
  ];
  return !activePaidStatuses.includes(order.status);
}

export function isOrderPaid(order: any): boolean {
  return !isOrderUnpaid(order);
}

/**
 * Returns true if the order represents confirmed/accepted business revenue
 * (excludes Pending Payment, Payment Failed, and Cancelled orders).
 */
export function isOrderCountableInRevenue(order: any): boolean {
  if (!order) return false;
  if (
    order.status === 'Cancelled' ||
    order.status === 'Pending Payment' ||
    order.status === 'Payment Failed' ||
    order.paymentStatus === 'failed' ||
    order.paymentStatus === 'pending' ||
    order.paymentStatus === 'unpaid' ||
    order.subscriptionStatus === 'pending_payment' ||
    order.subscriptionStatus === 'payment_failed'
  ) {
    return false;
  }
  return true;
}

/**
 * Returns true if an order represents actual money paid by the customer
 * (online paid orders or delivered/paid COD orders, excluding cancelled/unpaid).
 */
export function isOrderSpentByCustomer(order: any): boolean {
  if (!order) return false;
  if (order.status === 'Cancelled') return false;
  return isOrderPaid(order);
}

export function isRenewalOrder(order: any): boolean {
  return Boolean(order?.stripeInvoiceId || order?.isRenewal);
}

export function isSubscriptionOrder(order: any): boolean {
  if (!order) return false;
  return Boolean(
    order.stripeSubscriptionId ||
      order.stripeInvoiceId ||
      order.isRenewal ||
      order.isSubscription ||
      (order.subscriptionFrequency && order.subscriptionFrequency !== 'none')
  );
}

export function isActiveSubscriptionPlan(order: any): boolean {
  if (!order) return false;
  if (
    order.status === 'Pending Payment' ||
    order.status === 'Payment Failed' ||
    order.status === 'Cancelled' ||
    order.subscriptionStatus === 'pending_payment' ||
    order.subscriptionStatus === 'payment_failed' ||
    order.subscriptionStatus === 'cancelled'
  ) {
    return false;
  }
  return Boolean(
    order.subscriptionStatus === 'active' ||
      (order.stripeSubscriptionId && order.subscriptionStatus !== 'cancelled')
  );
}

/**
 * Parses a Firestore Timestamp, ISO string, number, or Date into a Date instance.
 */
export function parseFirestoreDate(ts: any): Date | null {
  if (!ts) return null;
  if (typeof ts?.toDate === 'function') return ts.toDate();
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? null : ts;
  if (typeof ts === 'object' && typeof ts.seconds === 'number') {
    return new Date(ts.seconds * 1000);
  }
  const parsed = new Date(ts);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Returns epoch milliseconds for sorting Firestore Timestamps or serialized ISO dates.
 */
export function getTimestampMillis(ts: any): number {
  const date = parseFirestoreDate(ts);
  return date ? date.getTime() : 0;
}

export const STANDARD_DABBA_DEPOSIT = 12.0;

/**
 * Returns true if any item in the cart/order is the £1 live test menu item.
 */
export function isTestOrderItems(items: any): boolean {
  if (!Array.isArray(items)) return false;
  return items.some(
    (item: any) =>
      item?.id === 'test-menu-1pound' ||
      item?.tag === 'TEST_MENU' ||
      Boolean(item?.name?.includes('£1 Test'))
  );
}

/**
 * Returns true if an existing order is a confirmed/valid non-test order or
 * already paid the one-off Reusable Dabba Deposit.
 */
export function hasOrderCoveredDabbaDeposit(order: any): boolean {
  if (!order || !isOrderCountableInRevenue(order)) return false;
  if (order.dabbaFeeApplied === true || Number(order.dabbaFee || 0) > 0) {
    return true;
  }
  if (order.isRenewal === true) {
    return true;
  }
  // Legacy real orders created before dabbaFeeApplied was stored
  if (!isTestOrderItems(order.items) && order.dabbaFeeApplied === undefined) {
    return true;
  }
  return false;
}

/**
 * Returns true if the customer has at least one prior valid order covering the
 * one-off Reusable Dabba Deposit, meaning future orders must waive the fee.
 */
export function shouldWaiveDabbaDeposit(orders: any[]): boolean {
  return Array.isArray(orders) && orders.some(hasOrderCoveredDabbaDeposit);
}

/**
 * Computes the Reusable Dabba Deposit (£12.00 one-off for first real order,
 * waived for empty carts, £1 test orders, and returning customers).
 */
export function computeDabbaDepositFee(params: {
  isCartEmpty?: boolean;
  items?: any[];
  hasPaidDabbaDeposit?: boolean;
}): number {
  const { isCartEmpty = false, items, hasPaidDabbaDeposit = false } = params;
  if (isCartEmpty || hasPaidDabbaDeposit || isTestOrderItems(items)) {
    return 0;
  }
  return STANDARD_DABBA_DEPOSIT;
}

export interface SubscriptionScheduleSummary {
  nextBillingDate: Date | null;
  nextBillingDateFormatted: string | null;
  nextDeliveryDateFormatted: string | null;
  failureReason: string | null;
}

/**
 * Computes formatted next auto-debit date and projected next renewal delivery date
 * for display across admin dashboards and customer order history.
 */
export function getSubscriptionScheduleSummary(order: any): SubscriptionScheduleSummary {
  if (!order) {
    return {
      nextBillingDate: null,
      nextBillingDateFormatted: null,
      nextDeliveryDateFormatted: null,
      failureReason: null,
    };
  }

  const nextBillingDate = parseFirestoreDate(order.nextBillingDate);
  const nextBillingDateFormatted = nextBillingDate
    ? nextBillingDate.toLocaleDateString('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Europe/London',
      })
    : null;

  let nextDeliveryDateFormatted: string | null = null;
  const freq = String(order.subscriptionFrequency || '').toLowerCase();
  const daysToAdd =
    freq.includes('4 week') || freq.includes('month') ? 28 : freq.includes('2 week') ? 14 : 7;

  if (Array.isArray(order.deliveryDates) && order.deliveryDates.length > 0 && freq && freq !== 'none') {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const projected = order.deliveryDates
      .map((dStr: string) => {
        const d = new Date(dStr);
        if (Number.isNaN(d.getTime())) return null;
        d.setDate(d.getDate() + daysToAdd);
        while (d <= today) {
          d.setDate(d.getDate() + 7);
        }
        return d.toLocaleDateString('en-GB', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });
      })
      .filter(Boolean);
    if (projected.length > 0) {
      nextDeliveryDateFormatted = projected.join(', ');
    }
  }

  const failureReason =
    order.lastPaymentFailureReason || order.lastFailedBillingReason || null;

  return {
    nextBillingDate,
    nextBillingDateFormatted,
    nextDeliveryDateFormatted,
    failureReason,
  };
}
