/**
 * Subscription Scheduling & Recurring Billing Utilities for DoMeal
 */

/**
 * Returns the billing/delivery cycle length in days for a subscription frequency string.
 */
export function getBillingCycleDays(frequency: string = 'Delivery every 1 Week'): number {
  const lower = (frequency || '').toLowerCase();
  if (lower.includes('4 week') || lower.includes('month')) return 28;
  if (lower.includes('2 week')) return 14;
  return 7;
}

/**
 * Returns the upcoming Saturday at 23:59:59.999 (UK billing cut-off).
 * If today is Saturday, moves to next week's Saturday unless specified otherwise.
 */
export function getNextSaturdayMidnight(fromDate: Date = new Date()): Date {
  const d = new Date(fromDate);
  const currentDay = d.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  let daysUntilSaturday = (6 - currentDay + 7) % 7;
  if (daysUntilSaturday === 0) {
    daysUntilSaturday = 7;
  }
  d.setDate(d.getDate() + daysUntilSaturday);
  d.setHours(23, 59, 59, 999);
  return d;
}

/**
 * Computes the first auto-renewal billing date (Saturday 23:59:59.999) based on
 * the subscription frequency so bi-weekly (2 weeks) and 4-weekly plans wait
 * their full cycle instead of renewing on the very next Saturday.
 */
export function getInitialNextBillingDate(
  frequency: string = 'Delivery every 1 Week',
  fromDate: Date = new Date()
): Date {
  const d = getNextSaturdayMidnight(fromDate);
  const extraDays = getBillingCycleDays(frequency) - 7;
  if (extraDays > 0) {
    d.setDate(d.getDate() + extraDays);
  }
  return d;
}

/**
 * Formats a Date object to a readable date string: e.g. "Saturday, 21 Nov at 11:59 PM"
 */
export function formatRenewalDateString(date: Date): string {
  const options: Intl.DateTimeFormatOptions = {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  };
  return date.toLocaleDateString('en-GB', options);
}

/**
 * Calculates upcoming delivery dates for a renewed cycle based on plan frequency.
 */
export function calculateNextDeliveryDates(baseDates: string[] = [], frequency: string = 'Delivery every 1 Week'): string[] {
  const daysToAdd = getBillingCycleDays(frequency);

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  if (baseDates.length > 0) {
    return baseDates.map((dStr: string) => {
      const d = new Date(dStr);
      if (isNaN(d.getTime())) {
        const fallback = new Date();
        fallback.setDate(fallback.getDate() + daysToAdd);
        return fallback.toISOString().split('T')[0];
      }
      d.setDate(d.getDate() + daysToAdd);
      // Ensure the renewed delivery date is strictly in the future
      while (d <= today) {
        d.setDate(d.getDate() + 7);
      }
      return d.toISOString().split('T')[0];
    });
  }

  // Fallback: Default to Monday & Thursday of next week
  const nextMonday = new Date();
  const day = nextMonday.getDay();
  const daysToMon = (1 - day + 7) % 7 || 7;
  nextMonday.setDate(nextMonday.getDate() + daysToMon);
  
  const nextThursday = new Date(nextMonday);
  nextThursday.setDate(nextMonday.getDate() + 3);

  return [nextMonday.toISOString().split('T')[0], nextThursday.toISOString().split('T')[0]];
}

/**
 * Determines whether an order is an active recurring subscription.
 */
export function isSubscriptionOrder(order: any): boolean {
  if (!order) return false;
  if (order.subscriptionStatus === 'cancelled' || order.status === 'Cancelled') return false;
  
  const hasFrequency = Boolean(order.subscriptionFrequency && order.subscriptionFrequency !== 'none');
  const isActiveStatus = order.subscriptionStatus === 'active';
  const isSubscriptionFlag = order.isSubscription === true;
  const hasStripeSub = Boolean(order.stripeSubscriptionId);

  return hasFrequency && (isActiveStatus || isSubscriptionFlag || hasStripeSub);
}

/**
 * Computes dynamic recurring renewal pricing taking into account the live
 * admin Student Discount percentage and ON/OFF toggle (`settings/global`),
 * verified against the customer's `users/{userId}.studentStatus`.
 */
export function computeDynamicRenewalPricing(params: {
  baseOrder: any;
  globalSettings: any;
  userRecord?: any;
}): {
  baseSubtotal: number;
  studentDiscountApplied: number;
  studentDiscountPercent: number;
  renewalAmount: number;
} {
  const { baseOrder, globalSettings, userRecord } = params;
  const studentDiscountEnabled = globalSettings?.studentDiscountEnabled !== false;
  const dynamicPercent = Math.min(100, Math.max(0, Number(globalSettings?.studentDiscount ?? 30)));
  const isApprovedStudent = userRecord?.studentStatus === 'Approved';

  let baseSubtotal = Number(baseOrder?.subtotal || 0);
  if (!baseSubtotal && baseOrder?.total) {
    const dabbaToExclude = baseOrder.dabbaFeeApplied ? Number(baseOrder.dabbaFee ?? 12.0) : 0;
    baseSubtotal = Math.max(0, Math.round((Number(baseOrder.total) - dabbaToExclude) * 100) / 100);
  }

  // For verified students, always calculate the discount off standard (originalPrice) rates
  // so the 25% introductory price and the dynamic student discount never stack.
  if (studentDiscountEnabled && isApprovedStudent && dynamicPercent > 0 && Array.isArray(baseOrder?.items) && baseOrder.items.length > 0) {
    const standardTotal = baseOrder.items.reduce((sum: number, item: any) => {
      const unitPrice =
        item.originalPrice && Number(item.originalPrice) > 0
          ? Number(item.originalPrice)
          : Number(item.price || 0);
      return sum + unitPrice * (Number(item.qty) || 1);
    }, 0);
    if (standardTotal > baseSubtotal) {
      baseSubtotal = Math.round(standardTotal * 100) / 100;
    }
  }

  if (studentDiscountEnabled && isApprovedStudent && dynamicPercent > 0 && baseSubtotal > 0) {
    const studentDiscountApplied = Math.round(baseSubtotal * (dynamicPercent / 100) * 100) / 100;
    const renewalAmount = Math.max(0, Math.round((baseSubtotal - studentDiscountApplied) * 100) / 100);
    return {
      baseSubtotal,
      studentDiscountApplied,
      studentDiscountPercent: dynamicPercent,
      renewalAmount,
    };
  }

  return {
    baseSubtotal,
    studentDiscountApplied: 0,
    studentDiscountPercent: 0,
    renewalAmount: Math.round(baseSubtotal * 100) / 100,
  };
}

