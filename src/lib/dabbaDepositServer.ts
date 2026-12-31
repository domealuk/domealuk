import { dbAdmin } from '@/lib/firebase-admin';
import {
  STANDARD_DABBA_DEPOSIT,
  isTestOrderItems,
  shouldWaiveDabbaDeposit,
} from '@/lib/orderHelpers';

export interface ResolvedDabbaDeposit {
  dabbaFeeApplied: boolean;
  dabbaFee: number;
  amount: number;
  walletApplied: number;
  waivedByPriorOrder: boolean;
}

/**
 * Verifies server-side whether a customer has already paid/covered the one-off
 * £12 Reusable Dabba Deposit on an earlier valid order, waiving it if present
 * and adjusting the payable total / wallet debit proportionally.
 */
export async function resolveServerDabbaDeposit(params: {
  userId?: string | null;
  email?: string | null;
  items?: any[];
  dabbaFeeApplied?: boolean;
  amount: number;
  walletApplied?: number;
}): Promise<ResolvedDabbaDeposit> {
  const numericAmount = Math.max(0, Math.round((Number(params.amount) || 0) * 100) / 100);
  const numericWallet = Math.max(0, Math.round((Number(params.walletApplied) || 0) * 100) / 100);

  if (!params.dabbaFeeApplied || isTestOrderItems(params.items)) {
    return {
      dabbaFeeApplied: false,
      dabbaFee: 0,
      amount: numericAmount,
      walletApplied: numericWallet,
      waivedByPriorOrder: false,
    };
  }

  let hasPriorDeposit = false;

  if (dbAdmin) {
    try {
      const matchedOrders: any[] = [];
      const seenIds = new Set<string>();

      if (params.userId && params.userId !== 'guest-user') {
        const userOrdersSnap = await dbAdmin
          .collection('orders')
          .where('userId', '==', params.userId)
          .get();
        userOrdersSnap.forEach((docSnap: any) => {
          if (!seenIds.has(docSnap.id)) {
            seenIds.add(docSnap.id);
            matchedOrders.push({ id: docSnap.id, ...docSnap.data() });
          }
        });
      }

      const rawEmail = (params.email || '').trim();
      const lowerEmail = rawEmail.toLowerCase();
      const isRealEmail =
        rawEmail.includes('@') && !(lowerEmail.includes('@domeal.co.uk') && !lowerEmail.startsWith('admin'));

      if (isRealEmail) {
        const emailVariants = rawEmail === lowerEmail ? [rawEmail] : [rawEmail, lowerEmail];
        for (const emailVal of emailVariants) {
          const emailOrdersSnap = await dbAdmin
            .collection('orders')
            .where('customerEmail', '==', emailVal)
            .get();
          emailOrdersSnap.forEach((docSnap: any) => {
            if (!seenIds.has(docSnap.id)) {
              seenIds.add(docSnap.id);
              matchedOrders.push({ id: docSnap.id, ...docSnap.data() });
            }
          });
        }
      }

      hasPriorDeposit = shouldWaiveDabbaDeposit(matchedOrders);
    } catch (err) {
      console.warn('[resolveServerDabbaDeposit] Failed to inspect prior orders:', err);
    }
  }

  if (!hasPriorDeposit) {
    return {
      dabbaFeeApplied: true,
      dabbaFee: STANDARD_DABBA_DEPOSIT,
      amount: numericAmount,
      walletApplied: numericWallet,
      waivedByPriorOrder: false,
    };
  }

  // Deduct the one-off £12 deposit from amount due first, then wallet if amount was < £12
  let adjustedAmount = numericAmount;
  let adjustedWallet = numericWallet;
  if (adjustedAmount >= STANDARD_DABBA_DEPOSIT) {
    adjustedAmount = Math.round((adjustedAmount - STANDARD_DABBA_DEPOSIT) * 100) / 100;
  } else {
    const remainder = Math.round((STANDARD_DABBA_DEPOSIT - adjustedAmount) * 100) / 100;
    adjustedAmount = 0;
    adjustedWallet = Math.max(0, Math.round((adjustedWallet - remainder) * 100) / 100);
  }

  return {
    dabbaFeeApplied: false,
    dabbaFee: 0,
    amount: adjustedAmount,
    walletApplied: adjustedWallet,
    waivedByPriorOrder: true,
  };
}
