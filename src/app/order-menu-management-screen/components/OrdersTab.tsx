'use client';
import React, { useState, useEffect } from 'react';
import { Search, Filter, ChevronDown, Eye, X, Wallet, FileText, Download, RefreshCw, Sun, Zap, Bell, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { getApiUrl } from '@/lib/api';
import {
  exportDeliveriesToPdf,
  exportDeliveriesToExcel,
  formatOrderDeliveryDateTime,
  DeliveryExportItem,
} from '@/lib/exportUtils';
import {
  collection,
  query,
  orderBy,
  onSnapshot,
  doc,
  getDoc,
  getDocs,
  where,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import {
  adminGetCollection,
  adminUpdateDoc,
  adminDeleteDoc,
  adminAddDoc,
  adminIncrement,
  ADMIN_SERVER_TIMESTAMP,
} from '@/lib/adminFirestore';
import { useAuth } from '@/context/AuthContext';
import { isAdminEmail, isSuperAdminEmail } from '@/lib/adminAuth';
import SuperAdminDeleteModal from '@/components/admin/SuperAdminDeleteModal';
import {
  isOrderPaid,
  isOrderCountableInRevenue,
  isRenewalOrder,
  isSubscriptionOrder,
  isActiveSubscriptionPlan,
  getSubscriptionScheduleSummary,
} from '@/lib/orderHelpers';

const statusOptions = [
  'All',
  'Order Received',
  'Confirmed',
  'Preparing',
  'Out for Delivery',
  'Delivered',
  'Cancelled',
  'Payment Failed',
  'Pending Payment',
];

const statusColors: Record<string, string> = {
  'Order Received': 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100',
  Delivered: 'bg-green-50 text-green-700 border-green-200 hover:bg-green-100',
  'Out for Delivery': 'bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100',
  Preparing: 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100',
  Confirmed: 'bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100',
  Pending: 'bg-yellow-50 text-yellow-700 border-yellow-200 hover:bg-yellow-100',
  'Pending Payment': 'bg-yellow-50 text-yellow-700 border-yellow-200 hover:bg-yellow-100',
  Cancelled: 'bg-red-50 text-red-600 border-red-200 hover:bg-red-100',
  'Payment Failed': 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100',
};

const defaultSlotNames: Record<string, string> = {
  'slot-1': 'Morning',
  'slot-2': 'Afternoon',
  'slot-3': 'Evening',
};

export default function OrdersTab() {
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [typeFilter, setTypeFilter] = useState<'all' | 'subscription' | 'renewal' | 'cancelled' | 'onetime'>('all');
  const [selectedOrder, setSelectedOrder] = useState<any | null>(null);
  const [slotNames, setSlotNames] = useState<Record<string, string>>(defaultSlotNames);
  const [page, setPage] = useState(1);
  const perPage = 8;
  const { user } = useAuth();
  const isSuperAdmin = isSuperAdminEmail(user?.email);
  const [cancellingSubId, setCancellingSubId] = useState<string | null>(null);
  const [deletingOrder, setDeletingOrder] = useState<any | null>(null);
  const [isDeletingOrder, setIsDeletingOrder] = useState(false);

  const handleAdminCancelSubscription = async (order: any) => {
    if (!order) return;
    const confirmCancel = window.confirm(
      `Are you sure you want to cancel the subscription for Order #${order.id} (${order.address?.fullName || order.customerEmail || 'Customer'})? This will stop future recurring debits and automatically notify the customer via email.`
    );
    if (!confirmCancel) return;

    setCancellingSubId(order.id);
    try {
      const res = await fetch(getApiUrl('/api/cancel-subscription'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: order.id,
          subscriptionId: order.stripeSubscriptionId || '',
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(`Subscription for Order #${order.id} cancelled. Customer and admin notified via email.`);
        setSelectedOrder((prev: any) =>
          prev && prev.id === order.id
            ? { ...prev, subscriptionStatus: 'cancelled' }
            : prev
        );
      } else {
        toast.error(data.error || 'Failed to cancel subscription');
      }
    } catch (err: any) {
      console.error('Error cancelling subscription:', err);
      toast.error(err.message || 'Error connecting to server.');
    } finally {
      setCancellingSubId(null);
    }
  };

  useEffect(() => {
    if (!user || !isAdminEmail(user.email)) return;

    // Fetch dynamic slot names from settings/global
    const fetchSlots = async () => {
      try {
        const snap = await getDoc(doc(db, 'settings', 'global'));
        if (snap.exists() && Array.isArray(snap.data()?.deliverySlots)) {
          const map: Record<string, string> = {};
          snap.data().deliverySlots.forEach((s: any) => {
            map[s.id] = s.time ? `${s.label} (${s.time})` : s.label;
          });
          setSlotNames((prev) => ({ ...prev, ...map }));
        }
      } catch (err) {
        console.error('Error fetching delivery slots in OrdersTab:', err);
      }
    };
    fetchSlots();

    let isMounted = true;
    const toMillis = (val: any) => {
      if (!val) return 0;
      if (typeof val?.toMillis === 'function') return val.toMillis();
      const parsed = Date.parse(val);
      return Number.isNaN(parsed) ? 0 : parsed;
    };

    const loadOrdersFromServer = async () => {
      try {
        const serverOrders = await adminGetCollection('orders');
        if (!isMounted || !serverOrders) return;
        serverOrders.sort((a: any, b: any) => toMillis(b.createdAt) - toMillis(a.createdAt));
        setOrders(serverOrders);
      } catch (serverErr) {
        console.warn('OrdersTab server fallback failed:', serverErr);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    // Always fetch authoritative list from server API (bypasses client rules/cache)
    loadOrdersFromServer();

    const q = query(collection(db, 'orders'), orderBy('createdAt', 'desc'));
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (!isMounted) return;
        const fetched = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (fetched.length > 0) {
          setOrders((prev) => (fetched.length >= prev.length ? fetched : prev));
        }
        setLoading(false);
      },
      (err) => {
        console.warn('OrdersTab orders snapshot handled:', err.message);
        loadOrdersFromServer();
      }
    );
    return () => {
      isMounted = false;
      unsub();
    };
  }, [user]);

  const handleConfirmDeleteOrder = async () => {
    if (!deletingOrder) return;
    setIsDeletingOrder(true);
    try {
      await adminDeleteDoc('orders', deletingOrder.id);
      setOrders((prev) => prev.filter((o) => o.id !== deletingOrder.id));
      if (selectedOrder?.id === deletingOrder.id) setSelectedOrder(null);
      toast.success(`Order ${deletingOrder.id} deleted.`);
      setDeletingOrder(null);
    } catch (err: any) {
      toast.error(`Failed to delete order: ${err?.message || 'Error'}`);
    } finally {
      setIsDeletingOrder(false);
    }
  };

  const updateStatus = async (orderId: string, newStatus: string) => {
    try {
      await adminUpdateDoc('orders', orderId, { status: newStatus });

      if (newStatus === 'Delivered') {
        const orderDoc = await getDoc(doc(db, 'orders', orderId));
        if (orderDoc.exists()) {
          const orderData = orderDoc.data();
          if (orderData.userId && !orderData.referralRewarded) {
            const userDoc = await getDoc(doc(db, 'users', orderData.userId));
            if (userDoc.exists()) {
              const userData = userDoc.data();
              if (userData.referredBy && !userData.referralRewardClaimed) {
                // Fetch the global referral amount
                let referralAmount = 10;
                const settingsDoc = await getDoc(doc(db, 'settings', 'global'));
                if (settingsDoc.exists() && settingsDoc.data().referralAmount !== undefined) {
                  referralAmount = settingsDoc.data().referralAmount;
                } else {
                  const oldRef = await getDoc(doc(db, 'settings', 'referral'));
                  if (oldRef.exists() && oldRef.data().amount !== undefined) {
                    referralAmount = oldRef.data().amount;
                  }
                }

                // Reward the referred user
                await adminUpdateDoc('users', orderData.userId, {
                  walletBalance: adminIncrement(referralAmount),
                  referralRewardClaimed: true,
                });
                await adminAddDoc('wallet_transactions', {
                  userId: orderData.userId,
                  amount: referralAmount,
                  type: 'credit',
                  status: 'completed',
                  description: `Referral signup reward`,
                  createdAt: ADMIN_SERVER_TIMESTAMP,
                });

                // Reward the referrer
                const qReferrer = query(
                  collection(db, 'users'),
                  where('referralCode', '==', userData.referredBy)
                );
                const referrerSnaps = await getDocs(qReferrer);
                if (!referrerSnaps.empty) {
                  const referrerDoc = referrerSnaps.docs[0];
                  await adminUpdateDoc('users', referrerDoc.id, {
                    walletBalance: adminIncrement(referralAmount),
                  });
                  await adminAddDoc('wallet_transactions', {
                    userId: referrerDoc.id,
                    amount: referralAmount,
                    type: 'credit',
                    status: 'completed',
                    description: `Referral reward for inviting ${userData.name || 'a friend'}`,
                    createdAt: ADMIN_SERVER_TIMESTAMP,
                  });
                }

                // Mark order as rewarded
                await adminUpdateDoc('orders', orderId, {
                  referralRewarded: true,
                });

                toast.success(`Referral reward of £${referralAmount} added to both wallets!`);
              }
            }
          }
        }
      }

      // Trigger delivery notification email if status is Out for Delivery or Delivered
      if (newStatus === 'Out for Delivery' || newStatus === 'Delivered') {
        fetch(getApiUrl('/api/send-delivery-status-email'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId, status: newStatus }),
        }).catch((e) => console.error('Failed to trigger delivery status email:', e));
      }

      toast.success(`Order ${orderId} → ${newStatus}`);
    } catch (err) {
      console.error(err);
      toast.error('Failed to update status');
    }
  };

  const filtered = orders.filter((o) => {
    const name = o.address?.fullName || '';
    const matchSearch =
      name.toLowerCase().includes(search.toLowerCase()) ||
      o.id.toLowerCase().includes(search.toLowerCase());
    const matchStatus = statusFilter === 'All' || o.status === statusFilter;

    const isRenewal = isRenewalOrder(o);
    const isSub = isSubscriptionOrder(o);
    const isCancelled = o.subscriptionStatus === 'cancelled' || o.status === 'Cancelled';

    let matchType = true;
    if (typeFilter === 'subscription') matchType = isSub;
    else if (typeFilter === 'renewal') matchType = isRenewal;
    else if (typeFilter === 'cancelled') matchType = isCancelled;
    else if (typeFilter === 'onetime') matchType = !isSub && !isRenewal;

    return matchSearch && matchStatus && matchType;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const paginated = filtered.slice((page - 1) * perPage, page * perPage);

  const formatDate = (ts: any) => {
    const date = ts?.toDate ? ts.toDate() : typeof ts === 'string' ? new Date(ts) : null;
    if (!date || Number.isNaN(date.getTime())) return 'N/A';
    return date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  };

  const formatDeliveryDateTime = (order: any) => {
    let datePart = '';
    if (Array.isArray(order.deliveryDates) && order.deliveryDates.length > 0) {
      datePart = order.deliveryDates.join(', ');
    } else if (order.deliveryDate) {
      datePart = order.deliveryDate;
    } else if (order.createdAt?.toDate) {
      datePart = order.createdAt.toDate().toLocaleDateString('en-GB');
    } else {
      datePart = 'Date N/A';
    }

    const slotPart = slotNames[order.deliverySlot] || order.deliverySlot || '';
    return slotPart ? `${datePart} (${slotPart})` : datePart;
  };

  const formatFullAddress = (addr: any) => {
    if (!addr) return 'Not provided';
    const parts = [
      addr.addressLine1,
      addr.addressLine2,
      addr.landmark,
      addr.city,
      addr.postcode,
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(', ') : 'Not provided';
  };

  const formatSpecialNotes = (order: any) => {
    const notes = order.notes || order.deliveryInstructions || '';
    const allergies = order.allergiesInfo ? `Allergies: ${order.allergiesInfo}` : '';
    const combined = [notes, allergies].filter(Boolean).join(' | ');
    return combined || 'None';
  };

  const mapOrdersToDeliveryExport = (items: any[]): DeliveryExportItem[] => {
    return items.map((o) => ({
      fullName: o.address?.fullName || o.userName || 'Customer',
      deliveryDateTime: formatOrderDeliveryDateTime(o),
      deliveryFullAddress: formatFullAddress(o.address),
      specialNotes: formatSpecialNotes(o),
    }));
  };

  const handleDownloadPdf = async () => {
    const dataToExport = filtered.length > 0 ? filtered : orders;
    const exportItems = mapOrdersToDeliveryExport(dataToExport);

    await exportDeliveriesToPdf({
      title: 'Orders Delivery Schedule',
      subtitle:
        statusFilter === 'All'
          ? `All Orders (${exportItems.length} records)`
          : `Status Filter: ${statusFilter} (${exportItems.length} records)`,
      filename: `DoMeal_Orders_${new Date().toISOString().slice(0, 10)}`,
      items: exportItems,
    });

    toast.success(`Downloaded PDF (${exportItems.length} order records)`);
  };

  const handleDownloadExcel = () => {
    const dataToExport = filtered.length > 0 ? filtered : orders;
    const exportItems = mapOrdersToDeliveryExport(dataToExport);

    exportDeliveriesToExcel({
      filename: `DoMeal_Orders_${new Date().toISOString().slice(0, 10)}`,
      sheetName: 'Orders Manifest',
      items: exportItems,
    });

    toast.success(`Downloaded Excel (.xlsx) (${exportItems.length} order records)`);
  };

  const [isSyncingSubs, setIsSyncingSubs] = useState(false);

  const handleSyncSubscriptions = async () => {
    setIsSyncingSubs(true);
    try {
      const res = await fetch(getApiUrl('/api/sync-stripe-subscriptions'), {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok) {
        const createdCount = data.results?.ordersCreated?.length || 0;
        if (createdCount > 0) {
          toast.success(`Synced! Generated ${createdCount} new renewal order(s). 🎉`);
        } else {
          toast.success('All subscription orders are up to date! ✅');
        }
      } else {
        toast.error(data.error || 'Failed to sync subscriptions.');
      }
    } catch (e: any) {
      toast.error(e.message || 'Error syncing subscriptions');
    } finally {
      setIsSyncingSubs(false);
    }
  };

  const [isSendingMorningEmails, setIsSendingMorningEmails] = useState(false);

  const handleSendMorningEmails = async () => {
    setIsSendingMorningEmails(true);
    try {
      const res = await fetch(getApiUrl('/api/cron/delivery-morning-email'), {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (data.sentCount > 0) {
          toast.success(`Sent morning delivery emails to ${data.sentCount} customer(s) for today! ☀️`);
        } else if (data.alreadySentCount > 0) {
          toast.info(`Morning delivery emails were already sent for all ${data.alreadySentCount} order(s) today.`);
        } else {
          toast.info('No scheduled deliveries found for today.');
        }
      } else {
        toast.error(data.error || 'Failed to dispatch morning delivery emails.');
      }
    } catch (e: any) {
      toast.error(e.message || 'Error triggering morning delivery emails.');
    } finally {
      setIsSendingMorningEmails(false);
    }
  };

  const [isProcessingDebits, setIsProcessingDebits] = useState(false);
  const handleProcessAutoDebits = async () => {
    setIsProcessingDebits(true);
    try {
      const res = await fetch(getApiUrl('/api/cron/process-recurring-subscriptions'), {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const count = data.results?.processed?.length || 0;
        if (count > 0) {
          toast.success(`Processed weekly subscriptions! Generated ${count} renewal order(s). 🎉`);
        } else {
          toast.info('No active subscriptions due for auto-debit right now. Everything is up to date! ✅');
        }
      } else {
        toast.error(data.error || 'Failed to process recurring auto-debits.');
      }
    } catch (e: any) {
      toast.error(e.message || 'Error processing recurring auto-debits.');
    } finally {
      setIsProcessingDebits(false);
    }
  };

  const [isSendingReminders, setIsSendingReminders] = useState(false);
  const handleSendPreDebitReminders = async () => {
    setIsSendingReminders(true);
    try {
      const res = await fetch(getApiUrl('/api/cron/send-pre-debit-reminders'), {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const count = data.results?.remindersSent?.length || 0;
        if (count > 0) {
          toast.success(`Sent pre-debit reminder emails to ${count} active subscriber(s)! ⏰`);
        } else {
          toast.info('No subscriptions currently in the 48-hour reminder window or reminders already sent.');
        }
      } else {
        toast.error(data.error || 'Failed to dispatch pre-debit reminders.');
      }
    } catch (e: any) {
      toast.error(e.message || 'Error dispatching pre-debit reminders.');
    } finally {
      setIsSendingReminders(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Filters & Export Actions */}
      <div className="bg-white p-4 rounded-2xl border border-border shadow-xs space-y-3">
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <div className="flex flex-wrap gap-2.5 items-center">
            <div className="relative">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search orders or customers..."
                className="pl-9 pr-4 py-2 border border-border rounded-xl text-sm bg-gray-50/60 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3B2B]/20 focus:border-[#1E3B2B] w-64 transition-colors"
              />
            </div>
            <div className="flex items-center gap-1.5 bg-gray-50/60 border border-border rounded-xl px-3 py-2 text-sm">
              <Filter size={14} className="text-muted-foreground" />
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="bg-transparent text-sm font-600 text-foreground focus:outline-none pr-1 cursor-pointer"
              >
                {statusOptions.map((s) => (
                  <option key={`filter-${s}`} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <p className="text-xs font-semibold text-muted-foreground bg-gray-50 border border-border px-3 py-1.5 rounded-lg">
            {filtered.length} {filtered.length === 1 ? 'order' : 'orders'} found
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-border/60">
          {/* Run Auto-Debits Button */}
          <button
            onClick={handleProcessAutoDebits}
            disabled={isProcessingDebits}
            className="px-3 py-1.5 rounded-xl bg-white hover:bg-emerald-50 text-emerald-800 font-700 text-xs border border-emerald-200 shadow-2xs hover:shadow-xs transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 disabled:opacity-50"
            title="Process weekly recurring auto-debits for due subscriptions"
          >
            <Zap className={`w-3.5 h-3.5 text-emerald-600 ${isProcessingDebits ? 'animate-bounce' : ''}`} />
            <span>{isProcessingDebits ? 'Processing...' : 'Run Auto-Debits'}</span>
          </button>

          {/* Send Pre-Debit Reminders Button */}
          <button
            onClick={handleSendPreDebitReminders}
            disabled={isSendingReminders}
            className="px-3 py-1.5 rounded-xl bg-white hover:bg-amber-50 text-amber-800 font-700 text-xs border border-amber-200 shadow-2xs hover:shadow-xs transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 disabled:opacity-50"
            title="Send pre-debit reminder emails to customers renewing in the next 48 hours"
          >
            <Bell className={`w-3.5 h-3.5 text-amber-600 ${isSendingReminders ? 'animate-spin' : ''}`} />
            <span>{isSendingReminders ? 'Sending...' : 'Pre-Debit Reminders'}</span>
          </button>

          {/* Send Morning Delivery Emails Button */}
          <button
            onClick={handleSendMorningEmails}
            disabled={isSendingMorningEmails}
            className="px-3 py-1.5 rounded-xl bg-white hover:bg-amber-50 text-amber-700 font-700 text-xs border border-amber-200 shadow-2xs hover:shadow-xs transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 disabled:opacity-50"
            title="Dispatch morning delivery email alerts for today's deliveries"
          >
            <Sun className={`w-3.5 h-3.5 text-amber-600 ${isSendingMorningEmails ? 'animate-spin' : ''}`} />
            <span>{isSendingMorningEmails ? 'Sending...' : 'Morning Alerts'}</span>
          </button>

          {/* Sync Subscriptions Button */}
          <button
            onClick={handleSyncSubscriptions}
            disabled={isSyncingSubs}
            className="px-3 py-1.5 rounded-xl bg-white hover:bg-indigo-50 text-indigo-700 font-700 text-xs border border-indigo-200 shadow-2xs hover:shadow-xs transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 disabled:opacity-50"
            title="Sync Subscriptions and generate missing renewal orders"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-indigo-600 ${isSyncingSubs ? 'animate-spin' : ''}`} />
            <span>{isSyncingSubs ? 'Syncing...' : 'Sync Subscriptions'}</span>
          </button>

          <div className="flex items-center gap-2 ml-auto">
            {/* Download PDF Button */}
            <button
              onClick={handleDownloadPdf}
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-rose-50 text-rose-700 font-700 text-xs border border-rose-200 shadow-2xs hover:shadow-xs transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
              title="Download Minimal Delivery PDF"
            >
              <FileText className="w-3.5 h-3.5 text-rose-600" />
              <span>Download PDF</span>
            </button>

            {/* Download Excel Button */}
            <button
              onClick={handleDownloadExcel}
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-emerald-50 text-emerald-700 font-700 text-xs border border-emerald-200 shadow-2xs hover:shadow-xs transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
              title="Download Minimal Delivery Excel (.xlsx)"
            >
              <Download className="w-3.5 h-3.5 text-emerald-600" />
              <span>Download Excel</span>
            </button>
          </div>
        </div>
      </div>

      {/* Order Type Filter Pills */}
      <div className="flex items-center gap-2 overflow-x-auto text-xs font-bold py-0.5 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
        <button
          onClick={() => {
            setTypeFilter('all');
            setPage(1);
          }}
          className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer whitespace-nowrap ${typeFilter === 'all'
              ? 'bg-[#1E3B2B] text-white shadow-xs'
              : 'bg-white text-muted-foreground border border-border hover:text-foreground'
            }`}
        >
          All Orders ({orders.length})
        </button>
        <button
          onClick={() => {
            setTypeFilter('subscription');
            setPage(1);
          }}
          className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer whitespace-nowrap ${typeFilter === 'subscription'
              ? 'bg-emerald-700 text-white shadow-xs'
              : 'bg-white text-emerald-800 border border-emerald-200 hover:bg-emerald-50'
            }`}
        >
          <span>🔁 Subscriptions ({orders.filter((o) => isSubscriptionOrder(o)).length})</span>
        </button>
        <button
          onClick={() => {
            setTypeFilter('renewal');
            setPage(1);
          }}
          className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer whitespace-nowrap ${typeFilter === 'renewal'
              ? 'bg-purple-700 text-white shadow-xs'
              : 'bg-white text-purple-800 border border-purple-200 hover:bg-purple-50'
            }`}
        >
          <span>🔁 Auto-Renewals ({orders.filter((o) => isRenewalOrder(o)).length})</span>
        </button>
        <button
          onClick={() => {
            setTypeFilter('cancelled');
            setPage(1);
          }}
          className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer whitespace-nowrap ${typeFilter === 'cancelled'
              ? 'bg-rose-700 text-white shadow-xs'
              : 'bg-white text-rose-800 border border-rose-200 hover:bg-rose-50'
            }`}
        >
          Cancelled Plans ({orders.filter((o) => o.subscriptionStatus === 'cancelled').length})
        </button>
        <button
          onClick={() => {
            setTypeFilter('onetime');
            setPage(1);
          }}
          className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer whitespace-nowrap ${typeFilter === 'onetime'
              ? 'bg-amber-700 text-white shadow-xs'
              : 'bg-white text-amber-800 border border-amber-200 hover:bg-amber-50'
            }`}
        >
          <span>📦 One-Time ({orders.filter((o) => !isSubscriptionOrder(o)).length})</span>
        </button>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-border shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-gray-50/90 border-b border-border">
              <tr>
                {[
                  'Order ID',
                  'Customer',
                  'Subscription & Package',
                  'Slot',
                  'Delivery Date',
                  'Total',
                  'Status',
                  'Actions',
                ].map((h) => (
                  <th
                    key={`orders-th-${h}`}
                    className={`text-left px-3 py-3 text-[11px] font-bold text-gray-500 uppercase tracking-wider whitespace-nowrap ${h === 'Actions' ? 'text-right' : ''
                      }`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-muted-foreground text-sm">
                    Loading orders...
                  </td>
                </tr>
              ) : paginated.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-muted-foreground text-sm">
                    {orders.length === 0
                      ? 'No orders yet. Orders will appear here once placed.'
                      : 'No orders match your search or filter.'}
                  </td>
                </tr>
              ) : (
                paginated.map((order) => {
                  const rawSlot = slotNames[order.deliverySlot] || order.deliverySlot || 'N/A';
                  const slotMatch = rawSlot.match(/^([^(]+)\(([^)]+)\)$/);
                  const slotTitle = slotMatch ? slotMatch[1].trim() : rawSlot;
                  const slotTime = slotMatch ? slotMatch[2].trim() : '';

                  return (
                    <tr key={order.id} className="hover:bg-gray-50/80 transition-colors">
                      <td className="px-3 py-3 font-mono font-bold text-primary text-xs whitespace-nowrap">
                        {order.id}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <p className="font-semibold text-foreground text-xs sm:text-sm leading-tight">
                          {order.address?.fullName || 'Unknown'}
                        </p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">{order.address?.phone || ''}</p>
                      </td>
                      <td className="px-3 py-3 min-w-[190px] max-w-[260px]">
                        <div className="flex flex-col gap-1.5">
                          <div className="text-xs font-semibold text-foreground space-y-0.5">
                            {order.items && order.items.length > 0 ? (
                              order.items.map((i: any, idx: number) => (
                                <div key={idx} className="block">
                                  <div className="truncate" title={i.name}>
                                    <strong className="text-primary font-bold">{i.qty || 1}x</strong> {i.name}
                                  </div>
                                  {i.subItems && i.subItems.length > 0 && (
                                    <div
                                      className="text-[11px] text-muted-foreground font-normal pl-2 truncate"
                                      title={i.subItems.map((s: any) => s.name).join(', ')}
                                    >
                                      ↳ {i.subItems.map((s: any) => s.name).join(', ')}
                                    </div>
                                  )}
                                </div>
                              ))
                            ) : (
                              <span className="text-muted-foreground">N/A</span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            {isRenewalOrder(order) && (
                              <span className="inline-flex items-center text-[10px] font-bold bg-purple-50 text-purple-800 border border-purple-200 px-2 py-0.5 rounded-full">
                                Auto-Renewal
                              </span>
                            )}
                            {order.subscriptionFrequency ? (
                              <span className="inline-flex items-center text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full">
                                {order.subscriptionFrequency}
                              </span>
                            ) : !isRenewalOrder(order) ? (
                              <span className="inline-flex items-center text-[10px] font-medium bg-gray-50 text-gray-600 border border-gray-200 px-2 py-0.5 rounded-full">
                                One-Time
                              </span>
                            ) : null}
                            {order.subscriptionStatus === 'cancelled' && (
                              <span className="inline-flex items-center text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 px-2 py-0.5 rounded-full">
                                Cancelled
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="text-xs font-semibold text-foreground">{slotTitle}</div>
                        {slotTime && <div className="text-[11px] text-muted-foreground">{slotTime}</div>}
                      </td>
                      <td className="px-3 py-3 text-xs text-muted-foreground whitespace-nowrap">
                        <div>
                          {order.deliveryDates
                            ? order.deliveryDates
                              .map((d: string) =>
                                new Date(d).toLocaleDateString('en-GB', {
                                  day: 'numeric',
                                  month: 'short',
                                })
                              )
                              .join(', ')
                            : order.deliveryDate || formatDate(order.createdAt)}
                        </div>
                        {!order.isRenewal && order.subscriptionStatus === 'active' && order.nextBillingDate && (
                          <div className="text-[10px] font-semibold text-emerald-700 mt-0.5">
                            Next debit: {getSubscriptionScheduleSummary(order).nextBillingDateFormatted}
                          </div>
                        )}
                        {order.subscriptionStatus === 'past_due' && (
                          <div className="text-[10px] font-bold text-red-700 mt-0.5">
                            Auto-debit failed
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 font-bold text-xs sm:text-sm tabular-nums whitespace-nowrap">
                        <div>£{(order.total || 0).toFixed(2)}</div>
                        {!isOrderPaid(order) && order.paymentMethod !== 'pay-cod' && (
                          <span className="inline-block text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded mt-0.5">
                            Unpaid
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="relative inline-flex items-center">
                          <select
                            value={order.status || 'Order Received'}
                            onChange={(e) => updateStatus(order.id, e.target.value)}
                            className={`appearance-none text-[11px] font-bold pl-2.5 pr-6 py-1.5 rounded-full cursor-pointer focus:outline-none focus:ring-2 focus:ring-primary/20 transition-all border shadow-2xs ${statusColors[order.status] || 'bg-gray-100 text-gray-700 border-gray-200'
                              }`}
                          >
                            {statusOptions
                              .filter((s) => s !== 'All')
                              .map((s) => (
                                <option
                                  key={`status-opt-${order.id}-${s}`}
                                  value={s}
                                  className="bg-white text-slate-800 font-600 py-1"
                                >
                                  {s}
                                </option>
                              ))}
                          </select>
                          <ChevronDown
                            size={12}
                            className="absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none opacity-60"
                          />
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setSelectedOrder(order)}
                            className="p-1.5 text-primary bg-gray-50 hover:bg-[#1E3B2B] hover:text-white rounded-lg transition-colors border border-border cursor-pointer"
                            title="View Order Details"
                          >
                            <Eye size={15} />
                          </button>
                          {isSuperAdmin && (
                            <button
                              onClick={() => setDeletingOrder(order)}
                              className="p-1.5 text-red-600 bg-red-50 hover:bg-red-600 hover:text-white rounded-lg transition-colors border border-red-200 cursor-pointer"
                              title="Delete Order"
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-border bg-muted/30">
          <p className="text-xs text-muted-foreground">
            Showing{' '}
            {filtered.length === 0 ? 0 : Math.min((page - 1) * perPage + 1, filtered.length)}–
            {Math.min(page * perPage, filtered.length)} of {filtered.length} orders
          </p>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1}
              className="px-3 py-1.5 text-xs font-600 border border-border rounded-lg bg-white hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              Previous
            </button>
            {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
              <button
                key={`page-${p}`}
                onClick={() => setPage(p)}
                className={`w-8 h-8 text-xs font-700 rounded-lg border transition-colors ${page === p ? 'bg-primary text-white border-primary' : 'bg-white border-border hover:bg-muted'}`}
              >
                {p}
              </button>
            ))}
            <button
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page === totalPages}
              className="px-3 py-1.5 text-xs font-600 border border-border rounded-lg bg-white hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Order Details Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setSelectedOrder(null)}
          />
          <div className="relative bg-white w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95">
            <div className="p-5 border-b border-border bg-gray-50 flex items-center justify-between shrink-0">
              <div>
                <h2 className="font-800 text-lg text-[#1E3B2B]">
                  Order Summary: {selectedOrder.id}
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Placed on{' '}
                  {selectedOrder.createdAt?.toDate
                    ? selectedOrder.createdAt
                      .toDate()
                      .toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
                    : typeof selectedOrder.createdAt === 'string'
                      ? new Date(selectedOrder.createdAt).toLocaleString('en-GB', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })
                      : 'N/A'}
                </p>
              </div>
              <button
                onClick={() => setSelectedOrder(null)}
                className="p-2 bg-white rounded-full text-muted-foreground hover:text-foreground shadow-sm border border-border transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <div className="overflow-y-auto p-6 space-y-6 flex-1">
              {/* Package & Subscription Plan Highlight */}
              <div className="bg-emerald-50/70 p-4 rounded-xl border border-emerald-200/90 shadow-xs">
                <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
                  <h3 className="font-800 text-xs text-emerald-900 uppercase tracking-wider flex items-center gap-1.5">
                    <span>📦</span> Package & Subscription Plan Chosen
                  </h3>
                  <div className="flex items-center gap-2">
                    {isRenewalOrder(selectedOrder) && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-800 bg-purple-100 text-purple-800 border border-purple-300 px-2.5 py-0.5 rounded-full">
                        <span>🔁</span> Auto-Renewal Cycle
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 text-xs font-800 bg-emerald-100 text-emerald-800 border border-emerald-300 px-2.5 py-0.5 rounded-full">
                      <span>🔁</span> {selectedOrder.subscriptionFrequency || 'Standard One-Time Order'}
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-700 mt-2">
                  <div>
                    <span className="text-muted-foreground font-semibold">Plan Frequency:</span>{' '}
                    <strong className="text-foreground">{selectedOrder.subscriptionFrequency || 'Delivery every 1 Week'}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground font-semibold">Subscription Status:</span>{' '}
                    <span className={`font-bold px-2 py-0.5 rounded text-[11px] ${selectedOrder.subscriptionStatus === 'active'
                        ? 'bg-green-100 text-green-800'
                        : selectedOrder.subscriptionStatus === 'past_due'
                          ? 'bg-red-100 text-red-800'
                          : selectedOrder.subscriptionStatus === 'cancelled'
                            ? 'bg-rose-100 text-rose-800'
                            : selectedOrder.subscriptionStatus === 'payment_failed' || selectedOrder.status === 'Payment Failed'
                              ? 'bg-red-100 text-red-800'
                              : selectedOrder.subscriptionStatus === 'pending_payment'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-gray-100 text-gray-700'
                      }`}>
                      {selectedOrder.subscriptionStatus
                        ? selectedOrder.subscriptionStatus === 'active'
                          ? 'Active'
                          : selectedOrder.subscriptionStatus === 'past_due'
                            ? 'Past Due (Debit Failed)'
                            : selectedOrder.subscriptionStatus === 'cancelled'
                              ? 'Cancelled'
                              : selectedOrder.subscriptionStatus === 'payment_failed'
                                ? 'Payment Failed'
                                : selectedOrder.subscriptionStatus === 'pending_payment'
                                  ? 'Pending Payment'
                                  : selectedOrder.subscriptionStatus
                        : selectedOrder.subscriptionFrequency
                          ? 'Active'
                          : 'One-time Order'}
                    </span>
                  </div>
                </div>
                {(() => {
                  const sched = getSubscriptionScheduleSummary(selectedOrder);
                  if (selectedOrder.subscriptionStatus === 'active' && !selectedOrder.isRenewal && (sched.nextBillingDateFormatted || sched.nextDeliveryDateFormatted)) {
                    return (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-700 mt-2 pt-2 border-t border-emerald-200/70">
                        {sched.nextBillingDateFormatted && (
                          <div>
                            <span className="text-muted-foreground font-semibold">Next Auto-Debit:</span>{' '}
                            <strong className="text-emerald-900">{sched.nextBillingDateFormatted} (11:59 PM)</strong>
                          </div>
                        )}
                        {sched.nextDeliveryDateFormatted && (
                          <div>
                            <span className="text-muted-foreground font-semibold">Next Order Delivery:</span>{' '}
                            <strong className="text-foreground">{sched.nextDeliveryDateFormatted}</strong>
                          </div>
                        )}
                      </div>
                    );
                  }
                  if (selectedOrder.subscriptionStatus === 'past_due' && sched.failureReason) {
                    return (
                      <div className="mt-2 pt-2 border-t border-red-200 text-xs font-semibold text-red-700">
                        Auto-Renewal Blocked: {sched.failureReason}
                      </div>
                    );
                  }
                  return null;
                })()}

                {/* Customer Lifetime Orders Summary */}
                {(() => {
                  const customerOrders = orders.filter(
                    (o) =>
                      (selectedOrder.userId && o.userId === selectedOrder.userId) ||
                      (selectedOrder.address?.phone && o.address?.phone === selectedOrder.address.phone) ||
                      (selectedOrder.customerEmail && (o.customerEmail === selectedOrder.customerEmail || o.email === selectedOrder.customerEmail))
                  );
                  const validCustomerOrders = customerOrders.filter((o) => isOrderCountableInRevenue(o));
                  const unpaidCount = customerOrders.filter((o) => !isOrderPaid(o) && o.status !== 'Cancelled' && o.paymentMethod !== 'pay-cod').length;
                  const subCount = validCustomerOrders.filter((o) => isSubscriptionOrder(o)).length;
                  const renewalCount = validCustomerOrders.filter((o) => isRenewalOrder(o)).length;

                  return (
                    <div className="mt-3 pt-3 border-t border-emerald-200/80 flex items-center justify-between text-xs gap-2 flex-wrap">
                      <span className="text-emerald-900 font-bold">Customer Order History:</span>
                      <span className="text-emerald-800 font-extrabold bg-emerald-100/90 px-2.5 py-0.5 rounded-md">
                        {validCustomerOrders.length} confirmed ({subCount} plan, {renewalCount} renewals){unpaidCount > 0 ? ` · ${unpaidCount} unpaid` : ''}
                      </span>
                    </div>
                  );
                })()}
              </div>

              {/* Customer Details */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-blue-50/50 p-4 rounded-xl border border-blue-100 shadow-sm flex flex-col items-start">
                  <h3 className="font-800 text-xs text-blue-800 uppercase tracking-wider mb-2">
                    Customer Info
                  </h3>
                  <p className="font-700 text-sm text-foreground">
                    {selectedOrder.address?.fullName || 'Unknown'}
                  </p>
                  <p className="text-sm text-muted-foreground mt-1">
                    {selectedOrder.address?.email}
                  </p>
                  <p className="text-sm text-muted-foreground">{selectedOrder.address?.phone}</p>
                  {selectedOrder.subscriptionFrequency && (
                    <div className="mt-3 inline-block bg-blue-100 text-blue-800 px-3 py-1.5 rounded-lg text-xs font-800 border border-blue-200 shadow-sm">
                      {selectedOrder.subscriptionFrequency}
                    </div>
                  )}
                </div>
                <div className="bg-orange-50/50 p-4 rounded-xl border border-orange-100 shadow-sm">
                  <h3 className="font-800 text-xs text-orange-800 uppercase tracking-wider mb-2">
                    Delivery Details
                  </h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    {selectedOrder.address?.addressLine1}
                    {selectedOrder.address?.addressLine2
                      ? `, ${selectedOrder.address.addressLine2}`
                      : ''}
                    <br />
                    {selectedOrder.address?.city}, {selectedOrder.address?.postcode}
                  </p>
                  {selectedOrder.deliveryDates && selectedOrder.deliveryDates.length > 0 ? (
                    <p className="text-sm font-600 text-foreground mt-3">
                      Delivery Dates:{' '}
                      {selectedOrder.deliveryDates
                        .map((d: string) =>
                          new Date(d).toLocaleDateString('en-GB', {
                            day: 'numeric',
                            month: 'short',
                          })
                        )
                        .join(', ')}
                    </p>
                  ) : (
                    <p className="text-sm font-600 text-foreground mt-3">
                      Delivery Date: {selectedOrder.deliveryDate || 'N/A'}
                    </p>
                  )}
                  {selectedOrder.deliverySlot && (
                    <p className="text-xs font-700 text-orange-800 mt-1 bg-orange-100 inline-block px-2 py-0.5 rounded">
                      Slot: {slotNames[selectedOrder.deliverySlot] || selectedOrder.deliverySlot}
                    </p>
                  )}
                </div>
              </div>

              {/* Payment & Subscription Details */}
              <div className="bg-gray-50/50 p-4 rounded-xl border border-border shadow-sm">
                <h3 className="font-800 text-xs text-primary uppercase tracking-wider mb-3">
                  Billing & Payment Info
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                  <div>
                    <p className="text-xs text-muted-foreground font-600">Payment Method</p>
                    <p className="font-700 text-foreground mt-0.5">
                      {selectedOrder.paymentMethod === 'pay-cod'
                        ? '💵 Cash on Delivery (COD)'
                        : '💳 Online Payment (Worldpay Card)'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground font-600">Payment Status</p>
                    <p className="mt-1">
                      {selectedOrder.status === 'Payment Failed' || selectedOrder.paymentStatus === 'failed' || selectedOrder.subscriptionStatus === 'payment_failed' ? (
                        <span className="inline-flex items-center text-[10px] font-800 bg-red-50 text-red-700 px-2.5 py-0.5 rounded border border-red-200">
                          Payment Declined / Failed (No money debited)
                        </span>
                      ) : selectedOrder.status === 'Pending Payment' || selectedOrder.subscriptionStatus === 'pending_payment' ? (
                        <span className="inline-flex items-center text-[10px] font-800 bg-amber-50 text-amber-700 px-2.5 py-0.5 rounded border border-amber-200">
                          Awaiting Payment Confirmation
                        </span>
                      ) : selectedOrder.status === 'Cancelled' && !isOrderPaid(selectedOrder) ? (
                        <span className="inline-flex items-center text-[10px] font-800 bg-gray-100 text-gray-600 px-2.5 py-0.5 rounded border border-gray-200">
                          Cancelled (Unpaid)
                        </span>
                      ) : selectedOrder.paymentMethod === 'pay-cod' ? (
                        <span className="inline-flex items-center text-[10px] font-800 bg-amber-50 text-amber-700 px-2.5 py-0.5 rounded border border-amber-200">
                          Pending Cash Delivery
                        </span>
                      ) : (
                        <span className="inline-flex items-center text-[10px] font-800 bg-green-50 text-green-700 px-2.5 py-0.5 rounded border border-green-200">
                          Paid Successfully
                        </span>
                      )}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground font-600">Subscription Status</p>
                    <p className="mt-1">
                      {selectedOrder.subscriptionStatus === 'active' ? (
                        <span className="inline-flex items-center text-[10px] font-800 bg-green-50 text-green-700 px-2.5 py-0.5 rounded border border-green-200">
                          Active Plan
                        </span>
                      ) : selectedOrder.subscriptionStatus === 'cancelled' ? (
                        <span className="inline-flex items-center text-[10px] font-800 bg-gray-100 text-gray-500 px-2.5 py-0.5 rounded border border-gray-200">
                          Cancelled
                        </span>
                      ) : selectedOrder.subscriptionStatus === 'payment_failed' || selectedOrder.status === 'Payment Failed' ? (
                        <span className="inline-flex items-center text-[10px] font-800 bg-red-100 text-red-700 px-2.5 py-0.5 rounded border border-red-200">
                          Payment Failed
                        </span>
                      ) : selectedOrder.subscriptionStatus === 'pending_payment' || selectedOrder.status === 'Pending Payment' ? (
                        <span className="inline-flex items-center text-[10px] font-800 bg-amber-50 text-amber-700 px-2.5 py-0.5 rounded border border-amber-200">
                          Pending Payment
                        </span>
                      ) : selectedOrder.subscriptionStatus === 'cod' ? (
                        <span className="inline-flex items-center text-[10px] font-800 bg-blue-50 text-blue-700 px-2.5 py-0.5 rounded border border-blue-200">
                          Cash on Delivery
                        </span>
                      ) : (
                        <span className="inline-flex items-center text-[10px] font-800 bg-gray-50 text-gray-500 px-2.5 py-0.5 rounded border border-gray-200">
                          {selectedOrder.subscriptionFrequency ? 'Active Plan' : 'None (One-time)'}
                        </span>
                      )}
                    </p>
                  </div>
                </div>
                {selectedOrder.stripeSubscriptionId && (
                  <div className="mt-3 pt-3 border-t border-border/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground font-600">
                      Subscription ID:
                    </span>
                    <span className="font-mono text-xs bg-white px-2.5 py-1 rounded border border-border/40 text-foreground select-all">
                      {selectedOrder.stripeSubscriptionId}
                    </span>
                  </div>
                )}
              </div>

              {selectedOrder.allergiesInfo && (
                <div className="bg-red-50 p-4 rounded-xl border border-red-200 shadow-sm">
                  <h3 className="font-800 text-xs text-red-800 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <span className="text-base">⚠️</span> Allergy Information
                  </h3>
                  <p className="text-sm font-600 text-red-900">{selectedOrder.allergiesInfo}</p>
                </div>
              )}

              {/* Order Items */}
              <div>
                <h3 className="font-800 text-sm text-[#1E3B2B] mb-3 border-b border-border pb-2">
                  Order Items
                </h3>
                <div className="space-y-3">
                  {selectedOrder.items?.map((item: any, idx: number) => {
                    const extraPriceTotal =
                      item.subItems?.reduce((sum: number, sub: any) => sum + (sub.price || 0), 0) ||
                      0;
                    const basePrice = item.price - extraPriceTotal;

                    return (
                      <div
                        key={idx}
                        className="bg-muted/20 p-4 rounded-xl border border-border shadow-sm"
                      >
                        <div className="flex justify-between items-start mb-2">
                          <span className="font-700 text-foreground">
                            <span className="text-primary mr-1">{item.qty}x</span> {item.name}
                          </span>
                          <span className="font-800 tabular-nums">
                            £{(basePrice * item.qty).toFixed(2)}
                          </span>
                        </div>
                        {item.subItems && item.subItems.length > 0 && (
                          <div className="pl-6 space-y-1.5 mt-2">
                            <p className="text-[10px] font-800 text-muted-foreground uppercase tracking-widest mb-1 border-b border-border/50 pb-1 inline-block">
                              Package Contents
                            </p>
                            {item.subItems.map((sub: any, sIdx: number) => (
                              <div
                                key={sIdx}
                                className="flex justify-between text-xs text-muted-foreground"
                              >
                                <span className="flex items-center gap-2">
                                  <div className="w-1.5 h-1.5 rounded-full bg-primary/40" />
                                  {sub.name}
                                </span>
                                {sub.price > 0 && (
                                  <span className="font-600">
                                    +£{(sub.price * item.qty).toFixed(2)}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Summary */}
              <div className="bg-gray-50 p-5 rounded-xl border border-border shadow-sm space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground font-500">Subtotal</span>
                  <span className="font-600 tabular-nums">
                    £
                    {(
                      selectedOrder.subtotal ||
                      selectedOrder.total +
                      (selectedOrder.discountApplied || 0) +
                      (selectedOrder.studentDiscountApplied || 0) +
                      (selectedOrder.walletApplied || 0) -
                      (selectedOrder.dabbaFeeApplied ? selectedOrder.dabbaFee || 12.0 : 0)
                    ).toFixed(2)}
                  </span>
                </div>
                {selectedOrder.studentDiscountApplied > 0 && (
                  <div className="flex justify-between text-sm font-700 text-[#C39B54]">
                    <span>🎓 Student Discount ({selectedOrder.studentDiscountPercent || 0}%)</span>
                    <span className="tabular-nums">
                      -£{selectedOrder.studentDiscountApplied.toFixed(2)}
                    </span>
                  </div>
                )}
                {selectedOrder.discountApplied > 0 && (
                  <div className="flex justify-between text-sm font-700 text-orange-600">
                    <span>🏷️ Promo Discount</span>
                    <span className="tabular-nums">
                      -£{selectedOrder.discountApplied.toFixed(2)}
                    </span>
                  </div>
                )}
                {selectedOrder.walletApplied > 0 && (
                  <div className="flex justify-between text-sm font-700 text-green-700">
                    <span className="flex items-center gap-1.5">
                      <Wallet size={16} /> Wallet Applied
                    </span>
                    <span className="tabular-nums">-£{selectedOrder.walletApplied.toFixed(2)}</span>
                  </div>
                )}
                {selectedOrder.deliveryFee !== undefined && selectedOrder.deliveryFee > 0 && (
                  <div className="flex justify-between text-sm text-muted-foreground">
                    <span>Delivery Charge</span>
                    <span className="tabular-nums">
                      £{selectedOrder.deliveryFee.toFixed(2)}
                    </span>
                  </div>
                )}
                {selectedOrder.dabbaFeeApplied && (
                  <div className="flex justify-between text-sm text-muted-foreground">
                    <span>Reusable Dabba Deposit</span>
                    <span className="tabular-nums">
                      £{(selectedOrder.dabbaFee || 12.0).toFixed(2)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-base font-800 border-t border-border/50 pt-3">
                  <span className="text-[#1E3B2B]">
                    {isOrderPaid(selectedOrder) ? 'Total Amount Paid' : 'Total Amount'}
                  </span>
                  <span className="text-primary tabular-nums text-lg">
                    £{(selectedOrder.total || 0).toFixed(2)}
                  </span>
                </div>
              </div>

              {/* Instructions */}
              {selectedOrder.notes && (
                <div className="bg-yellow-50 p-4 rounded-xl border border-yellow-200 shadow-sm">
                  <h3 className="font-800 text-xs text-yellow-800 uppercase tracking-wider mb-1">
                    Special Instructions
                  </h3>
                  <p className="text-sm text-yellow-900 italic">"{selectedOrder.notes}"</p>
                </div>
              )}
            </div>

            <div className="p-5 border-t border-border bg-gray-50 flex flex-col sm:flex-row gap-3 shrink-0">
              {isActiveSubscriptionPlan(selectedOrder) && (
                <button
                  type="button"
                  disabled={cancellingSubId === selectedOrder.id}
                  onClick={() => handleAdminCancelSubscription(selectedOrder)}
                  className="flex-1 bg-red-600 hover:bg-red-700 text-white font-700 py-3 rounded-xl transition-all active:scale-95 shadow-sm disabled:opacity-50 flex items-center justify-center gap-2 text-sm"
                >
                  {cancellingSubId === selectedOrder.id ? (
                    <>
                      <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      Cancelling Subscription...
                    </>
                  ) : (
                    'Admin: Cancel Customer Subscription'
                  )}
                </button>
              )}
              <button
                onClick={() => setSelectedOrder(null)}
                className="flex-1 bg-white border border-border text-foreground font-700 py-3 rounded-xl hover:bg-muted transition-colors active:scale-95 shadow-sm"
              >
                Close Summary
              </button>
            </div>
          </div>
        </div>
      )}
      <SuperAdminDeleteModal
        isOpen={Boolean(deletingOrder)}
        itemLabel={deletingOrder ? `Order ${deletingOrder.id}` : undefined}
        isDeleting={isDeletingOrder}
        onCancel={() => setDeletingOrder(null)}
        onConfirm={handleConfirmDeleteOrder}
      />
    </div>
  );
}
