'use client';
import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Package,
  PoundSterling,
  Users,
  Truck,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  Eye,
  X,
  Wallet,
  Repeat,
} from 'lucide-react';
import { collection, query, orderBy, limit, onSnapshot, getDoc, doc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/context/AuthContext';
import { isAdminEmail } from '@/lib/adminAuth';
import { isOrderPaid, isOrderCountableInRevenue, parseFirestoreDate, getTimestampMillis, getSubscriptionScheduleSummary } from '@/lib/orderHelpers';
import { adminGetCollection } from '@/lib/adminFirestore';
import TestMenuToggleCard from '@/components/admin/TestMenuToggleCard';

const OrderVolumeChart = dynamic(() => import('./OrderVolumeChart'), { ssr: false });
const RevenueChart = dynamic(() => import('./RevenueChart'), { ssr: false });

const statusColors: Record<string, string> = {
  'Order Received': 'bg-blue-100 text-blue-700',
  Delivered: 'bg-green-100 text-green-700',
  'Out for Delivery': 'bg-blue-100 text-blue-700',
  Preparing: 'bg-amber-100 text-amber-700',
  Confirmed: 'bg-purple-100 text-purple-700',
  Pending: 'bg-yellow-100 text-yellow-700',
  'Pending Payment': 'bg-amber-100 text-amber-800',
  'Payment Failed': 'bg-red-100 text-red-700',
  Cancelled: 'bg-red-100 text-red-600',
};

const defaultSlotNames: Record<string, string> = {
  'slot-1': 'Morning',
  'slot-2': 'Afternoon',
  'slot-3': 'Evening',
};

export default function AdminDashboardClient() {
  const [liveOrders, setLiveOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedOrder, setSelectedOrder] = useState<any | null>(null);
  const [slotNames, setSlotNames] = useState<Record<string, string>>(defaultSlotNames);
  const { user } = useAuth();

  useEffect(() => {
    if (!user || !isAdminEmail(user.email)) return;

    // Fetch dynamic slot configuration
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
        console.error('Error fetching delivery slots in AdminDashboardClient:', err);
      }
    };
    fetchSlots();

    let cancelled = false;
    let unsub: (() => void) | undefined;

    const loadOrders = async () => {
      try {
        const adminOrders = await adminGetCollection<any>('orders');
        if (!cancelled && Array.isArray(adminOrders)) {
          adminOrders.sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
          setLiveOrders(adminOrders.slice(0, 100));
          setLoading(false);
          return;
        }
      } catch (err) {
        console.warn('AdminDashboardClient adminGetCollection fallback:', err);
      }

      if (cancelled) return;
      const q = query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(100));
      unsub = onSnapshot(
        q,
        (snap) => {
          if (!cancelled) {
            const fetched = snap.docs.map((doc) => ({
              id: doc.id,
              ...doc.data(),
            }));
            setLiveOrders(fetched);
            setLoading(false);
          }
        },
        (err) => {
          console.warn('AdminDashboardClient orders snapshot handled:', err.message);
          if (!cancelled) setLoading(false);
        }
      );
    };

    loadOrders();
    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [user]);

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const validOrders = liveOrders.filter((o) => isOrderCountableInRevenue(o));
  const ordersToday = validOrders.filter((o) => {
    const d = parseFirestoreDate(o.createdAt);
    return d !== null && d >= todayStart;
  });
  const revenueToday = ordersToday.reduce((sum, o) => sum + (o.total || 0), 0);
  const pendingOrders = validOrders.filter((o) =>
    ['Order Received', 'Preparing', 'Pending'].includes(o.status || 'Order Received')
  );
  const uniqueCustomers = new Set(validOrders.map((o) => o.userId)).size;

  const activeSubsCount = new Set(
    validOrders
      .filter((o) => (o.stripeSubscriptionId || o.subscriptionFrequency) && o.subscriptionStatus === 'active')
      .map((o) => o.userId || o.customerEmail || o.email)
  ).size;
  const cancelledSubsCount = new Set(
    liveOrders
      .filter((o) => o.subscriptionStatus === 'cancelled' || (o.status === 'Cancelled' && o.subscriptionFrequency))
      .map((o) => o.userId || o.customerEmail || o.email)
  ).size;

  const kpiCards = [
    {
      id: 'kpi-orders-today',
      label: 'Orders Today',
      value: ordersToday.length.toString(),
      change: 'Live',
      trend: 'up',
      icon: Package,
      color: 'bg-red-50 text-primary',
      borderColor: 'border-red-200',
    },
    {
      id: 'kpi-revenue',
      label: 'Revenue Today',
      value: `£${revenueToday.toFixed(2)}`,
      change: 'Live',
      trend: 'up',
      icon: PoundSterling,
      color: 'bg-amber-50 text-secondary',
      borderColor: 'border-amber-200',
    },
    {
      id: 'kpi-subscriptions',
      label: 'Active Plans',
      value: activeSubsCount.toString(),
      change: `${cancelledSubsCount} Cancelled`,
      trend: cancelledSubsCount > 0 ? 'warn' : 'up',
      icon: Repeat,
      color: 'bg-emerald-50 text-emerald-700',
      borderColor: 'border-emerald-200',
    },
    {
      id: 'kpi-customers',
      label: 'Total Customers',
      value: uniqueCustomers.toString(),
      change: 'Recent unique',
      trend: 'up',
      icon: Users,
      color: 'bg-blue-50 text-blue-600',
      borderColor: 'border-blue-200',
    },
    {
      id: 'kpi-pending',
      label: 'Pending Deliveries',
      value: pendingOrders.length.toString(),
      change: 'Needs attention',
      trend: pendingOrders.length > 0 ? 'alert' : 'up',
      icon: Truck,
      color: 'bg-red-50 text-red-600',
      borderColor: 'border-red-200',
    },
  ];

  // ── Loading skeleton ────────────────────────────────────────────
  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        {/* Header skeleton */}
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <div className="h-7 w-32 bg-muted rounded-xl" />
            <div className="h-4 w-56 bg-muted rounded-lg" />
          </div>
          <div className="h-8 w-24 bg-muted rounded-lg" />
        </div>

        {/* KPI cards skeleton */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-3 2xl:grid-cols-5 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="bg-white rounded-2xl border-2 border-border p-5 space-y-3">
              <div className="flex items-start justify-between">
                <div className="w-10 h-10 rounded-xl bg-muted" />
                <div className="w-4 h-4 rounded bg-muted" />
              </div>
              <div className="h-3 w-24 bg-muted rounded" />
              <div className="h-8 w-16 bg-muted rounded" />
              <div className="h-3 w-12 bg-muted rounded" />
            </div>
          ))}
        </div>

        {/* Charts skeleton */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {[0, 1].map((i) => (
            <div key={i} className="bg-white rounded-2xl border border-border p-6 space-y-4">
              <div className="h-5 w-40 bg-muted rounded" />
              <div className="h-4 w-52 bg-muted rounded" />
              <div className="h-40 bg-muted rounded-xl" />
            </div>
          ))}
        </div>

        {/* Table skeleton */}
        <div className="bg-white rounded-2xl border border-border overflow-hidden">
          <div className="p-5 border-b border-border flex items-center justify-between">
            <div className="space-y-1.5">
              <div className="h-5 w-36 bg-muted rounded" />
              <div className="h-3 w-24 bg-muted rounded" />
            </div>
          </div>
          <div className="divide-y divide-border">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3">
                <div className="h-4 w-24 bg-muted rounded" />
                <div className="h-4 w-28 bg-muted rounded" />
                <div className="flex-1 h-4 bg-muted rounded" />
                <div className="h-4 w-16 bg-muted rounded" />
                <div className="h-4 w-16 bg-muted rounded" />
                <div className="h-6 w-20 bg-muted rounded-full" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-extrabold text-foreground">Dashboard</h1>
          <p className="text-sm text-muted-foreground">
            Overview for today — DoMeal · domeal.co.uk
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground bg-white border border-border rounded-lg px-3 py-2">
          <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
          Live data
        </div>
      </div>

      {/* £1 Test Subscription Menu Toggle Banner */}
      <TestMenuToggleCard />

      {/* KPI Bento Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-3 2xl:grid-cols-5 gap-4">
        {kpiCards.map((card) => (
          <div
            key={card.id}
            className={`bg-white rounded-2xl border-2 ${card.borderColor} p-5 hover:shadow-md transition-all duration-200 ${card.trend === 'alert' ? 'ring-1 ring-red-300' : ''}`}
          >
            <div className="flex items-start justify-between mb-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${card.color}`}
              >
                <card.icon size={20} />
              </div>
              {card.trend === 'up' && <TrendingUp size={14} className="text-green-600" />}
              {card.trend === 'alert' && <AlertTriangle size={14} className="text-red-500" />}
              {card.trend === 'warn' && <TrendingDown size={14} className="text-yellow-600" />}
            </div>
            <p className="text-xs font-600 text-muted-foreground uppercase tracking-wide mb-1">
              {card.label}
            </p>
            <p className="text-2xl font-extrabold text-foreground tabular-nums mb-1">
              {card.value}
            </p>
            <p
              className={`text-xs font-500 ${card.trend === 'alert' ? 'text-red-500' : card.trend === 'warn' ? 'text-yellow-600' : 'text-green-600'}`}
            >
              {card.change}
            </p>
          </div>
        ))}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl border border-border p-6">
          <h2 className="font-700 text-base text-foreground mb-1">Weekly Order Volume</h2>
          <p className="text-xs text-muted-foreground mb-4">Orders per day — last 7 days</p>
          <OrderVolumeChart orders={liveOrders} />
        </div>
        <div className="bg-white rounded-2xl border border-border p-6">
          <h2 className="font-700 text-base text-foreground mb-1">Revenue Trend</h2>
          <p className="text-xs text-muted-foreground mb-4">Daily revenue (£) — last 7 days</p>
          <RevenueChart orders={liveOrders} />
        </div>
      </div>

      {/* Today's Orders */}
      <div className="bg-white rounded-2xl border border-border overflow-hidden">
        <div className="flex items-center justify-between p-5 border-b border-border">
          <div>
            <h2 className="font-700 text-base text-foreground">Recent Orders</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              {liveOrders.length} recent orders found
            </p>
          </div>
          <a
            href="/order-menu-management-screen"
            className="text-xs font-600 text-primary hover:underline"
          >
            View All →
          </a>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted">
              <tr>
                {[
                  'Order ID',
                  'Customer',
                  'Items',
                  'Slot',
                  'Total',
                  'Status',
                  'Time',
                  'Actions',
                ].map((h) => (
                  <th
                    key={`th-${h}`}
                    className="text-left px-4 py-3 text-xs font-700 text-muted-foreground uppercase tracking-wide whitespace-nowrap"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {liveOrders.slice(0, 15).map((order) => (
                <tr key={order.id} className="hover:bg-muted/50 transition-colors">
                  <td className="px-4 py-3 font-700 text-primary text-xs">{order.id}</td>
                  <td className="px-4 py-3 font-600 text-foreground whitespace-nowrap">
                    {order.address?.fullName || 'Unknown'}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground max-w-[180px] truncate">
                    {order.items?.map((i: any) => `${i.name} × ${i.qty}`).join(', ') || 'No items'}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                    {slotNames[order.deliverySlot] || order.deliverySlot || 'N/A'}
                  </td>
                  <td className="px-4 py-3 font-700 tabular-nums whitespace-nowrap">
                    £{(order.total || 0).toFixed(2)}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center text-xs font-700 px-2.5 py-1 rounded-full ${statusColors[order.status] || 'bg-gray-100 text-gray-700'}`}
                    >
                      {order.status || 'Received'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground text-xs tabular-nums whitespace-nowrap">
                    {parseFirestoreDate(order.createdAt)?.toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    }) || 'N/A'}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => setSelectedOrder(order)}
                      className="p-1.5 text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors border border-blue-200"
                    >
                      <Eye size={16} />
                    </button>
                  </td>
                </tr>
              ))}
              {liveOrders.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                    No recent orders found. Place a new order to see it here!
                  </td>
                </tr>
              )}
            </tbody>
          </table>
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
                  {parseFirestoreDate(selectedOrder.createdAt)?.toLocaleString('en-GB', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }) || 'N/A'}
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
                    {selectedOrder.address?.addressLine1 || selectedOrder.address?.streetAddress}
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
                          Active
                        </span>
                      ) : selectedOrder.subscriptionStatus === 'past_due' ? (
                        <span className="inline-flex items-center text-[10px] font-800 bg-red-50 text-red-700 px-2.5 py-0.5 rounded border border-red-200">
                          Past Due (Auto-Debit Failed)
                        </span>
                      ) : selectedOrder.subscriptionStatus === 'cancelled' ? (
                        <span className="inline-flex items-center text-[10px] font-800 bg-gray-100 text-gray-500 px-2.5 py-0.5 rounded border border-gray-200">
                          Cancelled
                        </span>
                      ) : selectedOrder.subscriptionStatus === 'payment_failed' || selectedOrder.status === 'Payment Failed' ? (
                        <span className="inline-flex items-center text-[10px] font-800 bg-red-50 text-red-700 px-2.5 py-0.5 rounded border border-red-200">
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
                          None (One-time)
                        </span>
                      )}
                    </p>
                  </div>
                </div>
                {(() => {
                  const sched = getSubscriptionScheduleSummary(selectedOrder);
                  if (selectedOrder.subscriptionStatus === 'active' && !selectedOrder.isRenewal && (sched.nextBillingDateFormatted || sched.nextDeliveryDateFormatted)) {
                    return (
                      <div className="mt-3 pt-3 border-t border-border/50 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        {sched.nextBillingDateFormatted && (
                          <div>
                            <span className="text-muted-foreground font-600">Next Auto-Debit Date:</span>{' '}
                            <span className="font-800 text-emerald-700">{sched.nextBillingDateFormatted} (11:59 PM)</span>
                          </div>
                        )}
                        {sched.nextDeliveryDateFormatted && (
                          <div>
                            <span className="text-muted-foreground font-600">Next Order Delivery:</span>{' '}
                            <span className="font-700 text-foreground">{sched.nextDeliveryDateFormatted}</span>
                          </div>
                        )}
                      </div>
                    );
                  }
                  if (selectedOrder.subscriptionStatus === 'past_due' && sched.failureReason) {
                    return (
                      <div className="mt-3 pt-3 border-t border-red-200 text-xs font-700 text-red-700">
                        Auto-Renewal Blocked: {sched.failureReason}
                      </div>
                    );
                  }
                  return null;
                })()}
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

              {/* Order Items */}
              {selectedOrder.allergiesInfo && (
                <div className="bg-red-50 p-4 rounded-xl border border-red-200 shadow-sm">
                  <h3 className="font-800 text-xs text-red-800 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <span className="text-base">⚠️</span> Allergy Information
                  </h3>
                  <p className="text-sm font-600 text-red-900">{selectedOrder.allergiesInfo}</p>
                </div>
              )}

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
                      (selectedOrder.total || 0) +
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

            <div className="p-5 border-t border-border bg-gray-50 flex gap-3 shrink-0">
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
    </div>
  );
}
