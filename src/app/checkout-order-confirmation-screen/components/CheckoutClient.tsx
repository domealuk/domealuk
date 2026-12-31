'use client';
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import {
  MapPin,
  Clock,
  CreditCard,
  Smartphone,
  CheckCircle,
  Package,
  ChevronRight,
  ChevronLeft,
  Leaf,
  CalendarDays,
  Home,
  FileText,
  Mail,
  ShoppingBag,
  RefreshCw,
  Plus,
} from 'lucide-react';
import { toast } from 'sonner';
import { getZoneFromPostcode } from '@/app/components/PostcodeSearch';

import { useCart } from '@/context/CartContext';
import { useAuth } from '@/context/AuthContext';
import {
  doc,
  getDoc,
  updateDoc,
  arrayUnion,
  setDoc,
  serverTimestamp,
  addDoc,
  collection,
  getDocs,
  query,
  where,
} from 'firebase/firestore';
import { useRouter, useSearchParams } from 'next/navigation';
import { getApiUrl } from '@/lib/api';
import { db } from '@/lib/firebase';
import {
  computeDabbaDepositFee,
  isTestOrderItems,
  shouldWaiveDabbaDeposit,
  STANDARD_DABBA_DEPOSIT,
} from '@/lib/orderHelpers';

type AddressForm = {
  fullName: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  landmark?: string;
  city: string;
  postcode: string;
};

type SavedAddress = AddressForm & { id: string };

const deliverySlots = [
  { id: 'slot-1', label: 'Morning', time: '7:30 AM – 8:30 AM', icon: '🌅' },
  { id: 'slot-2', label: 'Afternoon', time: '12:00 PM – 1:00 PM', icon: '☀️' },
  { id: 'slot-3', label: 'Evening', time: '7:30 PM – 8:30 PM', icon: '🌙' },
];

const paymentMethods = [
  { id: 'pay-online', label: 'Online Payment', icon: CreditCard, desc: 'Visa, Mastercard, Amex' },
];

function CustomDatePicker({
  values,
  onChange,
  deliveryDays = [1, 4],
}: {
  values: string[];
  onChange: (dates: string[]) => void;
  deliveryDays?: number[];
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [currentDate, setCurrentDate] = useState(new Date());

  const daysInMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
  const firstDayOfMonth = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1).getDay();

  const days = [];
  for (let i = 0; i < firstDayOfMonth; i++) days.push(null);
  for (let i = 1; i <= daysInMonth; i++)
    days.push(new Date(currentDate.getFullYear(), currentDate.getMonth(), i));

  const handlePrevMonth = () =>
    setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1));
  const handleNextMonth = () =>
    setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1));

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  return (
    <div className="relative w-full sm:w-1/2">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center justify-between px-4 py-3 border-2 border-border rounded-xl text-sm bg-background text-foreground font-600 focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
      >
        {values.length > 0
          ? values
              .map((d) =>
                new Date(d).toLocaleDateString('en-GB', {
                  weekday: 'short',
                  day: 'numeric',
                  month: 'short',
                })
              )
              .join(', ')
          : 'Select dates'}
        <CalendarDays size={18} className="text-muted-foreground" />
      </button>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />
          <div className="absolute top-full left-0 mt-2 p-5 bg-white border border-border shadow-2xl rounded-3xl z-50 w-[300px]">
            <div className="flex justify-between items-center mb-6">
              <button
                type="button"
                onClick={handlePrevMonth}
                className="p-1.5 hover:bg-muted rounded-full text-muted-foreground transition-colors"
              >
                <ChevronLeft size={18} />
              </button>
              <div className="font-800 text-sm text-foreground bg-muted/60 px-4 py-1.5 rounded-full">
                {currentDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
              </div>
              <button
                type="button"
                onClick={handleNextMonth}
                className="p-1.5 bg-rose-500 text-white hover:bg-rose-600 rounded-full shadow-md shadow-rose-200 transition-colors"
              >
                <ChevronRight size={18} />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center mb-4">
              {['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'].map((d) => (
                <div key={d} className="text-[10px] font-800 text-muted-foreground tracking-wider">
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-y-2 gap-x-1">
              {days.map((date, idx) => {
                if (!date) return <div key={idx} />;
                const isPast = date < today;
                const dayOfWeek = date.getDay();
                const isValid = !isPast && deliveryDays.includes(dayOfWeek);

                // create local iso string without timezone shifting
                const dateStr = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
                  .toISOString()
                  .split('T')[0];
                const isSelected = values.includes(dateStr);

                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={!isValid}
                    onClick={() => {
                      if (isSelected) {
                        onChange([]);
                      } else {
                        onChange([dateStr]);
                        setIsOpen(false);
                      }
                    }}
                    className={`h-9 w-9 rounded-full flex items-center justify-center text-sm transition-all mx-auto
                      ${!isValid ? 'text-gray-200 font-700 cursor-not-allowed pointer-events-none' : ''}
                      ${isValid && !isSelected ? 'text-gray-800 hover:bg-gray-100 font-800' : ''}
                      ${isSelected ? 'bg-rose-100 text-rose-600 font-800' : ''}
                    `}
                  >
                    {date.getDate()}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function CheckoutClientContent({
  globalSettings,
}: {
  globalSettings: {
    discount: number;
    count: number;
    deliveryFee?: number;
    deliveryDays?: number[];
    deliverySlots?: any[];
    studentDiscount?: number;
    studentDiscountEnabled?: boolean;
  };
}) {
  const {
    cart,
    cartTotal,
    completedOrdersCount,
    hasPaidDabbaDeposit,
    ordersLoaded,
    clearCart,
    checkoutData,
  } = useCart();
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const router = useRouter();

  const dbSlots = globalSettings.deliverySlots || [
    { id: 'slot-1', label: 'Morning', time: '7:30 AM – 8:30 AM', icon: '🌅', enabled: true },
    { id: 'slot-2', label: 'Afternoon', time: '12:00 PM – 1:00 PM', icon: '☀️', enabled: true },
    { id: 'slot-3', label: 'Evening', time: '7:30 PM – 8:30 PM', icon: '🌙', enabled: true },
  ];
  const activeSlots = dbSlots.filter((s) => s.enabled !== false);

  const urlStatus = searchParams.get('status');
  const sessionId = searchParams.get('session_id');
  const urlOrderId = searchParams.get('order_id');

  const [step, setStep] = useState<'checkout' | 'confirmed'>('checkout');
  const [selectedSlot, setSelectedSlot] = useState('');
  const [selectedPayment, setSelectedPayment] = useState('pay-online');
  const [isLoading, setIsLoading] = useState(false);
  const [orderId] = useState(`VSL-${Math.floor(10000 + Math.random() * 90000)}`);
  const [isCardComplete, setIsCardComplete] = useState(false);

  const [deliveryDates, setDeliveryDates] = useState<string[]>(checkoutData?.deliveryDates || []);
  const [isEditingDate, setIsEditingDate] = useState(false);
  const [notes, setNotes] = useState(checkoutData?.notes || '');
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>('new');

  const [discountCode, setDiscountCode] = useState('');
  const [discountApplied, setDiscountApplied] = useState(false);
  const discountAmount = 7.5; // Mock discount amount
  const [finalOrderSummary, setFinalOrderSummary] = useState<any>(null);

  const [walletBalance, setWalletBalance] = useState(0);
  const [useWallet, setUseWallet] = useState(false);
  const [stripeCustomerId, setStripeCustomerId] = useState('');

  const [isStudentVerified, setIsStudentVerified] = useState(false);
  const [studentDiscountPercentage, setStudentDiscountPercentage] = useState(0);

  const {
    register,
    handleSubmit,
    formState: { errors },
    setValue,
  } = useForm<AddressForm>({
    defaultValues: { city: 'London', postcode: checkoutData?.postcode || '' },
  });

  useEffect(() => {
    if (activeSlots.length > 0 && !activeSlots.some((s) => s.id === selectedSlot)) {
      setSelectedSlot(activeSlots[0].id);
    }
  }, [activeSlots, selectedSlot]);

  useEffect(() => {
    if (urlStatus === 'success' && urlOrderId) {
      const verifyOrderPayment = async () => {
        setIsLoading(true);
        try {
          const res = await fetch(getApiUrl('/api/verify-checkout-session'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: sessionId || urlOrderId, orderId: urlOrderId }),
          });
          const data = await res.json();
          if (data.success && data.order) {
            const orderData = data.order;
            setFinalOrderSummary({
              total: orderData.total,
              items: orderData.items || [],
              subtotal: orderData.subtotal,
              studentDiscountApplied: orderData.studentDiscountApplied,
              studentDiscountPercent: orderData.studentDiscountPercent,
              discountApplied: orderData.discountApplied,
              walletApplied: orderData.walletApplied,
              deliveryFee: orderData.deliveryFee !== undefined ? orderData.deliveryFee : 5.0,
              dabbaFee:
                orderData.dabbaFee !== undefined
                  ? orderData.dabbaFee
                  : orderData.dabbaFeeApplied
                    ? STANDARD_DABBA_DEPOSIT
                    : 0,
              subscriptionFrequency: orderData.subscriptionFrequency || checkoutData?.subscriptionFrequency || 'Delivery every 1 Week',
              deliveryDates: orderData.deliveryDates || deliveryDates,
              deliverySlot: orderData.deliverySlot || selectedSlot,
              address: orderData.address || null,
              customerEmail: orderData.customerEmail || orderData.email || user?.email,
              notes: orderData.notes || notes,
              orderId: orderData.orderId || urlOrderId,
            });
            clearCart();
            setStep('confirmed');
            toast.success('Subscription order placed successfully! 🎉');
          } else {
            toast.error(data.error || 'Failed to verify payment');
          }
        } catch (err) {
          console.error('Failed to verify payment:', err);
          toast.error('Connection error while verifying payment.');
        } finally {
          setIsLoading(false);
        }
      };
      verifyOrderPayment();
    } else if (urlStatus === 'failure' || urlStatus === 'cancel') {
      if (urlOrderId) {
        updateDoc(doc(db, 'orders', urlOrderId), {
          status: urlStatus === 'failure' ? 'Payment Failed' : 'Cancelled',
          paymentStatus: 'failed',
          subscriptionStatus: 'payment_failed',
        }).catch((err) => console.warn('Could not mark order status:', err));
      }
      if (urlStatus === 'failure') {
        toast.error('Transaction was declined by Worldpay or your bank. No money has been debited. Please try again with a valid card.');
      } else {
        toast.warning('Payment was cancelled. You can try checking out again.');
      }
      router.replace('/checkout-order-confirmation-screen');
    }
  }, [urlStatus, sessionId, urlOrderId]);

  // Handle late incoming checkoutData
  useEffect(() => {
    setDeliveryDates((d) =>
      d.length === 0 && checkoutData?.deliveryDates ? checkoutData.deliveryDates : d
    );
    setNotes((n) => (n === '' && checkoutData?.notes ? checkoutData.notes : n));
    if (checkoutData?.postcode) setValue('postcode', checkoutData.postcode);
  }, [checkoutData?.deliveryDates, checkoutData?.notes, checkoutData?.postcode, setValue]);

  useEffect(() => {
    if (!user) return;
    const fetchUserData = async () => {
      try {
        const docSnap = await getDoc(doc(db, 'users', user.uid));
        if (docSnap.exists()) {
          const data = docSnap.data();
          setWalletBalance(data.walletBalance || 0);
          setStripeCustomerId(data.stripeCustomerId || '');
          setValue('fullName', data.name || user.displayName || '');
          setValue('phone', data.phone || '');
          if (data.addresses) {
            const addrs = data.addresses as SavedAddress[];
            setSavedAddresses(addrs);
            if (addrs.length > 0) setSelectedAddressId(addrs[0].id);
          }
          const isStudentToggleOn = globalSettings.studentDiscountEnabled !== false;
          if (data.studentStatus === 'Approved' && isStudentToggleOn) {
            const livePct = Number(
              globalSettings.studentDiscount ?? data.studentDiscount ?? 30
            );
            setIsStudentVerified(livePct > 0);
            setStudentDiscountPercentage(livePct);
          } else {
            setIsStudentVerified(false);
            setStudentDiscountPercentage(0);
          }
        } else {
          setValue('fullName', user.displayName || '');
        }
      } catch (err) {
        console.error('Error fetching addresses', err);
      }
    };
    fetchUserData();
  }, [user, setValue]);

  const today = new Date().toISOString().split('T')[0];

  const onSubmit = async (data: AddressForm) => {
    if (deliveryDates.length === 0) {
      toast.error('Please select at least one delivery date.');
      return;
    }
    if (cart.length === 0) {
      toast.error('Your cart is empty');
      return;
    }

    let finalAddress: AddressForm = data;
    if (selectedAddressId !== 'new') {
      const existing = savedAddresses.find((a) => a.id === selectedAddressId);
      if (existing) {
        finalAddress = existing;
      }
    }

    // Validate postcode
    const zone = getZoneFromPostcode(finalAddress.postcode);
    if (!zone || !zone.available) {
      toast.error(`Currently not deliverable to ${finalAddress.postcode}.`);
      return;
    }

    setIsLoading(true);

    try {
      const checkoutItems = cart.map((item) => ({
        ...item,
        price:
          (completedOrdersCount >= 4 || isStudentVerified) &&
          item.originalPrice &&
          item.originalPrice > 0
            ? item.originalPrice
            : item.price,
      }));

      const subtotal = Math.round(cartTotal * (deliveryDates.length || 1) * 100) / 100;
      const studentDiscountAmt =
        isStudentVerified && studentDiscountPercentage > 0
          ? Math.round(subtotal * (studentDiscountPercentage / 100) * 100) / 100
          : 0;
      let finalTotal = discountApplied ? Math.max(0, subtotal - discountAmount) : subtotal;
      finalTotal = Math.max(0, Math.round((finalTotal - studentDiscountAmt) * 100) / 100);

      const isTestOrder = isTestOrderItems(checkoutItems);

      let effectiveHasPaidDabbaDeposit = hasPaidDabbaDeposit;
      if (user && !ordersLoaded && !effectiveHasPaidDabbaDeposit) {
        try {
          const ordersSnap = await getDocs(
            query(collection(db, 'orders'), where('userId', '==', user.uid))
          );
          effectiveHasPaidDabbaDeposit = shouldWaiveDabbaDeposit(
            ordersSnap.docs.map((d) => d.data())
          );
        } catch (orderCheckErr) {
          console.warn('Could not check prior dabba deposit before checkout:', orderCheckErr);
        }
      }

      const deliveryFee = isTestOrder ? 0 : (globalSettings.deliveryFee ?? 5.0);
      finalTotal = Math.round((finalTotal + deliveryFee) * 100) / 100;

      // Reusable Dabba Deposit Fee (£12.00 one-off on first real order)
      const dabbaFee = computeDabbaDepositFee({
        items: checkoutItems,
        hasPaidDabbaDeposit: effectiveHasPaidDabbaDeposit,
      });
      finalTotal = Math.round((finalTotal + dabbaFee) * 100) / 100;

      const appliedWalletAmount = useWallet ? Math.min(walletBalance, finalTotal) : 0;
      finalTotal = Math.round((finalTotal - appliedWalletAmount) * 100) / 100;

      if (user) {
        if (selectedAddressId === 'new') {
          const newAddress: SavedAddress = { ...data, id: `addr-${Date.now()}` };
          finalAddress = newAddress;
          await setDoc(
            doc(db, 'users', user.uid),
            { addresses: arrayUnion(newAddress) },
            { merge: true }
          );
        }
      }

      const selectedSlotObj =
        activeSlots.find((s) => s.id === selectedSlot) ||
        dbSlots.find((s) => s.id === selectedSlot);
      const formattedSlot = selectedSlotObj
        ? selectedSlotObj.time
          ? `${selectedSlotObj.label} (${selectedSlotObj.time})`
          : selectedSlotObj.label
        : selectedSlot;

      // 1. If finalTotal is 0, process the order immediately without Stripe redirect
      if (finalTotal <= 0) {
        const orderRef = doc(db, 'orders', orderId);
        const resolvedCustomerEmail =
          user?.email ||
          (finalAddress.phone ? finalAddress.phone.replace(/\s+/g, '') + '@domeal.co.uk' : '');

        await setDoc(orderRef, {
          userId: user?.uid || 'guest-user',
          customerEmail: resolvedCustomerEmail,
          email: resolvedCustomerEmail,
          items: checkoutItems,
          total: 0,
          subtotal: subtotal,
          walletApplied: appliedWalletAmount,
          discountApplied: discountApplied ? discountAmount : 0,
          studentDiscountApplied: studentDiscountAmt,
          studentDiscountPercent: isStudentVerified ? studentDiscountPercentage : 0,
          address: finalAddress,
          deliveryDates,
          deliverySlot: formattedSlot || selectedSlot,
          deliverySlotId: selectedSlot,
          notes,
          paymentMethod: 'pay-online',
          subscriptionFrequency: checkoutData?.subscriptionFrequency || 'Delivery every 1 Week',
          stripeSubscriptionId: null,
          subscriptionStatus: 'active',
          allergiesInfo: checkoutData?.allergiesInfo || '',
          createdAt: serverTimestamp(),
          status: 'Order Received',
          deliveryFee: deliveryFee,
          dabbaFeeApplied: dabbaFee > 0,
          dabbaFee,
          confirmationEmailSent: false,
        });

        if (appliedWalletAmount > 0 && user) {
          await updateDoc(doc(db, 'users', user.uid), {
            walletBalance: walletBalance - appliedWalletAmount,
          });
          await addDoc(collection(db, 'wallet_transactions'), {
            userId: user.uid,
            amount: appliedWalletAmount,
            type: 'debit',
            status: 'completed',
            description: `Payment for Order #${orderId}`,
            createdAt: serverTimestamp(),
          });
        }

        setFinalOrderSummary({
          total: 0,
          items: checkoutItems,
          subtotal: subtotal,
          studentDiscountApplied: studentDiscountAmt,
          studentDiscountPercent: isStudentVerified ? studentDiscountPercentage : 0,
          discountApplied: discountApplied ? discountAmount : 0,
          walletApplied: appliedWalletAmount,
          deliveryFee: deliveryFee,
          dabbaFee,
          subscriptionFrequency: checkoutData?.subscriptionFrequency || 'Delivery every 1 Week',
          deliveryDates,
          deliverySlot: formattedSlot || selectedSlot,
          deliverySlotId: selectedSlot,
          address: finalAddress,
          customerEmail: user?.email || resolvedCustomerEmail,
          notes,
          orderId,
        });

        // Trigger order placed confirmation email for wallet-paid orders
        try {
          fetch(getApiUrl('/api/send-order-email'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId }),
          }).catch((mailErr) => console.error('Failed to trigger wallet order email:', mailErr));
        } catch (e) {
          console.error('Wallet order email trigger error:', e);
        }

        clearCart();
        setStep('confirmed');
        toast.success('Order placed successfully! 🎉');
      } else {
        // 2. Redirect to Worldpay Checkout Session
        const res = await fetch(getApiUrl('/api/create-worldpay-checkout'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: user?.email || finalAddress.phone.replace(/\s+/g, '') + '@domeal.co.uk',
            name: finalAddress.fullName,
            phone: finalAddress.phone,
            amount: finalTotal,
            frequency: checkoutData?.subscriptionFrequency || 'Delivery every 1 Week',
            userId: user?.uid || 'guest-user',
            orderId: orderId,
            address: finalAddress,
            deliveryDates,
            deliverySlot: formattedSlot || selectedSlot,
            deliverySlotId: selectedSlot,
            notes,
            subtotal,
            deliveryFee,
            walletApplied: appliedWalletAmount,
            discountApplied: discountApplied ? discountAmount : 0,
            studentDiscountApplied: studentDiscountAmt,
            studentDiscountPercent: isStudentVerified ? studentDiscountPercentage : 0,
            allergiesInfo: checkoutData?.allergiesInfo || '',
            items: checkoutItems,
            dabbaFeeApplied: dabbaFee > 0,
          }),
        });

        const resText = await res.text();
        let sessionData: any;
        try {
          sessionData = JSON.parse(resText);
        } catch (e) {
          console.error('Non-JSON response from server:', resText);
          throw new Error(
            `Server returned status ${res.status}: ${resText.slice(0, 150) || 'Unknown error (blank response)'}`
          );
        }

        if (res.ok && sessionData.url) {
          window.location.href = sessionData.url;
        } else {
          toast.error(sessionData.error || 'Failed to initialize subscription checkout.');
          setIsLoading(false);
        }
      }
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Failed to process order. Please try again.');
      setIsLoading(false);
    }
  };

  if (step === 'confirmed') {
    const displayOrderId = finalOrderSummary?.orderId || urlOrderId || orderId;
    const displayEmail =
      finalOrderSummary?.customerEmail ||
      user?.email ||
      finalOrderSummary?.address?.email ||
      '';
    const displayFrequency =
      finalOrderSummary?.subscriptionFrequency ||
      checkoutData?.subscriptionFrequency ||
      'Delivery every 1 Week';
    const displayDates: string[] =
      finalOrderSummary?.deliveryDates && finalOrderSummary.deliveryDates.length > 0
        ? finalOrderSummary.deliveryDates
        : deliveryDates;
    const displaySlotId = finalOrderSummary?.deliverySlotId || finalOrderSummary?.deliverySlot || selectedSlot;
    const displaySlotObj = dbSlots.find((s) => s.id === displaySlotId);
    const displayAddress = finalOrderSummary?.address || null;

    return (
      <div className="min-h-screen bg-slate-50/60 py-10 sm:py-16 px-4 sm:px-6 lg:px-8">
        <div className="max-w-4xl mx-auto space-y-6 animate-in fade-in duration-300">
          
          {/* 1. HERO SUCCESS BANNER */}
          <div className="bg-[#1E3B2B] text-white rounded-3xl p-8 sm:p-10 shadow-xl shadow-emerald-950/10 text-center relative overflow-hidden border border-[#2d523d]">
            <div className="absolute top-0 right-0 -mt-8 -mr-8 w-44 h-44 bg-[#C39B54]/10 rounded-full blur-2xl pointer-events-none" />
            <div className="absolute bottom-0 left-0 -mb-8 -ml-8 w-44 h-44 bg-white/5 rounded-full blur-2xl pointer-events-none" />

            <div className="relative z-10 flex flex-col items-center">
              <div className="w-16 h-16 rounded-full bg-emerald-500/20 border-2 border-emerald-400/40 flex items-center justify-center mb-4 shadow-inner">
                <CheckCircle size={36} className="text-[#C39B54]" />
              </div>
              <span className="text-xs font-bold tracking-widest uppercase text-[#C39B54] mb-1">
                Order Received &amp; Confirmed
              </span>
              <h1 className="text-3xl sm:text-4xl font-black text-white tracking-tight">
                Thank You for Your Order! 🎉
              </h1>
              <p className="text-emerald-100/90 text-sm sm:text-base max-w-lg mt-2 font-normal leading-relaxed">
                Your authentic tiffin subscription has been confirmed and forwarded to our kitchen team.
              </p>

              {/* Badges Bar: Order ID & Subscription Plan */}
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-xl px-4 py-2 flex items-center gap-2">
                  <span className="text-xs text-emerald-200">Order Reference:</span>
                  <span className="font-mono font-bold text-sm text-white tracking-wider">
                    #{displayOrderId}
                  </span>
                </div>
                <div className="bg-[#C39B54]/20 border border-[#C39B54]/40 rounded-xl px-4 py-2 flex items-center gap-2">
                  <RefreshCw size={14} className="text-[#C39B54]" />
                  <span className="text-xs font-semibold text-white">
                    {displayFrequency}
                  </span>
                </div>
              </div>

              {displayEmail && (
                <div className="mt-4 flex items-center gap-2 text-xs text-emerald-200/90 bg-emerald-900/40 px-3.5 py-1.5 rounded-lg border border-emerald-700/40">
                  <Mail size={13} className="text-[#C39B54]" />
                  <span>Confirmation receipt sent to: <strong className="text-white">{displayEmail}</strong></span>
                </div>
              )}
            </div>
          </div>

          {/* 2. ORDER PROGRESS TIMELINE */}
          <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-4">
              Order Status &amp; Progress
            </h3>
            <div className="grid grid-cols-3 gap-2 relative">
              {[
                { step: '1', title: 'Order Placed', desc: 'Logged & Confirmed', active: true, done: true },
                { step: '2', title: 'Preparing Fresh', desc: 'Handcrafted in Kitchen', active: true, done: false },
                { step: '3', title: 'Out for Delivery', desc: 'Delivered to Doorstep', active: false, done: false },
              ].map((item, idx) => (
                <div key={idx} className="flex flex-col items-center text-center">
                  <div
                    className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold transition-colors ${
                      item.done
                        ? 'bg-[#1E3B2B] text-white shadow-sm'
                        : item.active
                          ? 'bg-[#C39B54] text-white shadow-sm'
                          : 'bg-gray-100 text-gray-400'
                    }`}
                  >
                    {item.done ? <CheckCircle size={16} /> : item.step}
                  </div>
                  <p className="text-xs font-bold text-foreground mt-2">{item.title}</p>
                  <p className="text-[11px] text-muted-foreground hidden sm:block">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>

          {/* 3. TWO-COLUMN DETAILS GRID */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            
            {/* LEFT COLUMN: Items & Price Breakdown (7 Cols) */}
            <div className="lg:col-span-7 space-y-6">
              
              {/* Ordered Packages & Items */}
              <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm">
                <div className="flex items-center justify-between pb-4 border-b border-gray-100">
                  <div className="flex items-center gap-2">
                    <Package size={18} className="text-[#1E3B2B]" />
                    <h2 className="font-bold text-base text-foreground">Package &amp; Ordered Items</h2>
                  </div>
                  <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                    {finalOrderSummary?.items?.length || 1} {finalOrderSummary?.items?.length === 1 ? 'item' : 'items'}
                  </span>
                </div>

                <div className="divide-y divide-gray-100">
                  {finalOrderSummary?.items?.map((item: any, idx: number) => (
                    <div key={`item-${idx}`} className="py-4 first:pt-4 last:pb-0">
                      <div className="flex justify-between items-start gap-4">
                        <div className="flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold bg-primary/10 text-primary px-2 py-0.5 rounded-md">
                              {item.qty || 1}x
                            </span>
                            <span className="font-bold text-sm text-foreground">{item.name}</span>
                          </div>
                          {item.subItems && item.subItems.length > 0 && (
                            <div className="mt-2 pl-4 space-y-1 border-l-2 border-[#C39B54]/40">
                              <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                                Package Customizations
                              </p>
                              {item.subItems.map((sub: any, sIdx: number) => (
                                <p key={sIdx} className="text-xs text-muted-foreground flex items-center gap-1.5">
                                  <span className="w-1 h-1 rounded-full bg-[#C39B54]" />
                                  <span>{sub.name}</span>
                                  {sub.price > 0 && (
                                    <span className="text-[11px] text-gray-500 font-medium">
                                      (+£{(sub.price * (item.qty || 1)).toFixed(2)})
                                    </span>
                                  )}
                                </p>
                              ))}
                            </div>
                          )}
                        </div>
                        <span className="font-bold text-sm text-foreground tabular-nums shrink-0">
                          £{((item.price || 0) * (item.qty || 1)).toFixed(2)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Financial Summary */}
                <div className="mt-6 pt-5 border-t border-gray-100 space-y-2.5 text-xs text-muted-foreground">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span className="font-medium text-foreground tabular-nums">
                      £{(finalOrderSummary?.subtotal || 0).toFixed(2)}
                    </span>
                  </div>

                  {finalOrderSummary?.studentDiscountApplied > 0 && (
                    <div className="flex justify-between text-[#C39B54] font-semibold">
                      <span>🎓 Student Discount ({finalOrderSummary.studentDiscountPercent}%)</span>
                      <span className="tabular-nums">
                        -£{finalOrderSummary.studentDiscountApplied.toFixed(2)}
                      </span>
                    </div>
                  )}

                  {finalOrderSummary?.discountApplied > 0 && (
                    <div className="flex justify-between text-orange-600 font-semibold">
                      <span>🏷️ Promo Discount</span>
                      <span className="tabular-nums">
                        -£{finalOrderSummary.discountApplied.toFixed(2)}
                      </span>
                    </div>
                  )}

                  {finalOrderSummary?.walletApplied > 0 && (
                    <div className="flex justify-between text-emerald-700 font-semibold">
                      <span>💰 Wallet Credit Applied</span>
                      <span className="tabular-nums">
                        -£{finalOrderSummary.walletApplied.toFixed(2)}
                      </span>
                    </div>
                  )}

                  <div className="flex justify-between">
                    <span>Delivery Fee</span>
                    <span className="font-medium text-foreground tabular-nums">
                      £{(finalOrderSummary?.deliveryFee !== undefined ? finalOrderSummary.deliveryFee : 5.0).toFixed(2)}
                    </span>
                  </div>

                  {(finalOrderSummary?.dabbaFee > 0 || finalOrderSummary?.dabbaFeeApplied) && (
                    <div className="flex justify-between">
                      <span className="flex items-center gap-1">
                        <span>🌱 Reusable Eco Dabba Deposit</span>
                        <span className="text-[10px] text-emerald-700 bg-emerald-50 px-1 rounded">(Refundable)</span>
                      </span>
                      <span className="font-medium text-foreground tabular-nums">
                        £{(finalOrderSummary?.dabbaFee || 12.0).toFixed(2)}
                      </span>
                    </div>
                  )}

                  <div className="pt-3 border-t border-gray-100 flex justify-between items-baseline">
                    <span className="font-bold text-sm text-foreground">Total Paid</span>
                    <span className="font-extrabold text-xl text-[#1E3B2B] tabular-nums">
                      £{(finalOrderSummary?.total || 0).toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* RIGHT COLUMN: Schedule, Logistics & Address (5 Cols) */}
            <div className="lg:col-span-5 space-y-6">
              
              {/* Delivery Schedule & Frequency */}
              <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm space-y-4">
                <div className="flex items-center gap-2 pb-3 border-b border-gray-100">
                  <Clock size={18} className="text-[#1E3B2B]" />
                  <h3 className="font-bold text-sm text-foreground">Delivery Schedule &amp; Plan</h3>
                </div>

                <div className="space-y-3 text-xs">
                  <div>
                    <span className="text-muted-foreground font-semibold block mb-1">
                      Subscription Plan:
                    </span>
                    <div className="inline-flex items-center gap-1.5 font-bold text-xs bg-emerald-50 text-emerald-900 border border-emerald-200 px-3 py-1.5 rounded-lg">
                      <RefreshCw size={13} className="text-[#C39B54]" />
                      <span>{displayFrequency}</span>
                    </div>
                  </div>

                  <div>
                    <span className="text-muted-foreground font-semibold block mb-1">
                      Scheduled Delivery Dates:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {displayDates.map((dStr: string, idx: number) => {
                        const parsed = new Date(dStr);
                        const formatted = !isNaN(parsed.getTime())
                          ? parsed.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
                          : dStr;
                        return (
                          <span key={idx} className="bg-gray-50 border border-gray-200 text-foreground font-bold px-2.5 py-1 rounded-md text-[11px]">
                            📅 {formatted}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <span className="text-muted-foreground font-semibold block mb-1">
                      Delivery Time Slot:
                    </span>
                    <span className="font-bold text-foreground">
                      {displaySlotObj
                        ? `${displaySlotObj.icon || '⏰'} ${displaySlotObj.label} (${displaySlotObj.time})`
                        : (finalOrderSummary?.deliverySlot || selectedSlot || 'Standard Delivery')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Delivery Address */}
              <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm space-y-3">
                <div className="flex items-center gap-2 pb-3 border-b border-gray-100">
                  <MapPin size={18} className="text-[#1E3B2B]" />
                  <h3 className="font-bold text-sm text-foreground">Delivery Address</h3>
                </div>

                <div className="text-xs space-y-1 text-muted-foreground">
                  <p className="font-bold text-sm text-foreground">
                    {displayAddress?.fullName || 'Valued Customer'}
                  </p>
                  <p>{displayAddress?.addressLine1}</p>
                  {displayAddress?.addressLine2 && <p>{displayAddress.addressLine2}</p>}
                  <p className="font-semibold text-foreground">
                    {displayAddress?.city} {displayAddress?.postcode}
                  </p>
                  {displayAddress?.phone && (
                    <p className="pt-1 text-foreground font-medium">
                      Phone: <span className="font-mono">{displayAddress.phone}</span>
                    </p>
                  )}
                </div>

                {finalOrderSummary?.notes && (
                  <div className="mt-3 pt-3 border-t border-gray-100">
                    <span className="text-[11px] font-bold text-amber-900 block mb-0.5">
                      Special Delivery Instructions:
                    </span>
                    <p className="text-xs text-amber-800 bg-amber-50/70 p-2.5 rounded-lg border border-amber-200/50">
                      {finalOrderSummary.notes}
                    </p>
                  </div>
                )}
              </div>

              {/* Actions Box */}
              <div className="flex flex-col gap-2.5 pt-2">
                <Link
                  href="/order-history"
                  className="w-full text-center bg-[#1E3B2B] text-white font-bold py-3.5 px-4 rounded-xl hover:bg-[#162d21] transition-all shadow-md shadow-emerald-950/10 active:scale-[0.99] flex items-center justify-center gap-2 text-sm"
                >
                  <FileText size={16} />
                  <span>View Order in History</span>
                </Link>
                <Link
                  href="/menu"
                  className="w-full text-center bg-white border border-gray-200 text-foreground font-bold py-3.5 px-4 rounded-xl hover:bg-gray-50 transition-all text-sm flex items-center justify-center gap-2"
                >
                  <ShoppingBag size={16} className="text-[#C39B54]" />
                  <span>Order Again / Browse Menu</span>
                </Link>
              </div>

              <div className="text-center pt-2">
                <p className="text-xs text-muted-foreground">
                  Need help with your order? Reach us at{' '}
                  <a
                    href="mailto:admin@vegchennaisrilalitha.co.uk"
                    className="font-semibold text-[#1E3B2B] underline"
                  >
                    admin@vegchennaisrilalitha.co.uk
                  </a>
                </p>
              </div>

            </div>

          </div>

        </div>
      </div>
    );
  }

  const currentSubtotal = Math.round(cartTotal * (deliveryDates.length || 1) * 100) / 100;
  const studentDiscountAmtDisplay =
    isStudentVerified && studentDiscountPercentage > 0
      ? Math.round(currentSubtotal * (studentDiscountPercentage / 100) * 100) / 100
      : 0;
  let finalDisplayTotal = discountApplied
    ? Math.max(0, currentSubtotal - discountAmount)
    : currentSubtotal;
  finalDisplayTotal = Math.max(0, Math.round((finalDisplayTotal - studentDiscountAmtDisplay) * 100) / 100);

  const isTestCart = isTestOrderItems(cart);
  const deliveryFee = isTestCart ? 0 : (globalSettings.deliveryFee ?? 5.0);
  finalDisplayTotal = Math.round((finalDisplayTotal + deliveryFee) * 100) / 100;

  // Reusable Dabba Fee (£12.00 one-off on first real order)
  const dabbaFee = computeDabbaDepositFee({
    isCartEmpty: cart.length === 0,
    items: cart,
    hasPaidDabbaDeposit,
  });
  finalDisplayTotal = Math.round((finalDisplayTotal + dabbaFee) * 100) / 100;

  const appliedWalletDisplay = useWallet ? Math.min(walletBalance, finalDisplayTotal) : 0;
  finalDisplayTotal = Math.round((finalDisplayTotal - appliedWalletDisplay) * 100) / 100;

  const recurringNetPrice =
    isStudentVerified && studentDiscountPercentage > 0
      ? Math.max(0, Math.round((cartTotal - cartTotal * (studentDiscountPercentage / 100)) * 100) / 100)
      : Math.round(cartTotal * 100) / 100;

  return (
    <div className="max-w-screen-2xl mx-auto px-4 lg:px-8 xl:px-10 py-8">
      <h1 className="text-2xl font-extrabold text-foreground mb-2">Checkout</h1>
      <p className="text-sm text-muted-foreground mb-8">Review your order and complete payment</p>

      <form onSubmit={handleSubmit(onSubmit)}>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Left: address + slot + payment */}
          <div className="lg:col-span-2 space-y-6">
            {/* Delivery Address */}
            <div className="bg-white rounded-2xl border border-border p-6">
              <h2 className="font-700 text-base text-foreground flex items-center gap-2 mb-5">
                <MapPin size={18} className="text-primary" />
                Delivery Address
              </h2>

              {savedAddresses.length > 0 && (
                <div className="mb-6 space-y-3">
                  <p className="text-sm font-600 text-muted-foreground">Saved Addresses</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {savedAddresses.map((addr) => (
                      <button
                        key={addr.id}
                        type="button"
                        onClick={() => setSelectedAddressId(addr.id)}
                        className={`text-left p-4 rounded-xl border-2 transition-all ${selectedAddressId === addr.id ? 'border-primary bg-orange-50' : 'border-border hover:border-orange-200'}`}
                      >
                        <div className="flex items-center gap-2 mb-2">
                          <Home
                            size={16}
                            className={
                              selectedAddressId === addr.id
                                ? 'text-primary'
                                : 'text-muted-foreground'
                            }
                          />
                          <p className="font-700 text-sm text-foreground">{addr.fullName}</p>
                        </div>
                        <p className="text-xs text-muted-foreground line-clamp-2">
                          {addr.addressLine1}, {addr.addressLine2 ? `${addr.addressLine2}, ` : ''}
                          {addr.city}, {addr.postcode}
                        </p>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setSelectedAddressId('new')}
                      className={`text-left p-4 rounded-xl border-2 transition-all flex flex-col items-center justify-center gap-2 ${selectedAddressId === 'new' ? 'border-primary bg-orange-50' : 'border-border border-dashed hover:border-orange-200 bg-muted/30'}`}
                    >
                      <div className="w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center">
                        <Plus size={16} />
                      </div>
                      <p className="font-600 text-sm text-primary">Add New Address</p>
                    </button>
                  </div>
                </div>
              )}

              {selectedAddressId === 'new' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 animate-in fade-in zoom-in-95 duration-200">
                  <div>
                    <label className="block text-sm font-600 text-foreground mb-1.5">
                      Full Name
                    </label>
                    <input
                      {...register('fullName', { required: 'Required' })}
                      className="w-full px-3 py-2.5 border border-border rounded-xl text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                    />
                    {errors.fullName && (
                      <p className="text-red-500 text-xs mt-1">{errors.fullName.message}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-sm font-600 text-foreground mb-1.5">
                      Mobile Number
                    </label>
                    <input
                      {...register('phone', { required: 'Required' })}
                      className="w-full px-3 py-2.5 border border-border rounded-xl text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                    />
                    {errors.phone && (
                      <p className="text-red-500 text-xs mt-1">{errors.phone.message}</p>
                    )}
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-sm font-600 text-foreground mb-1.5">
                      Address Line 1
                    </label>
                    <input
                      {...register('addressLine1', { required: 'Required' })}
                      className="w-full px-3 py-2.5 border border-border rounded-xl text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                    />
                    {errors.addressLine1 && (
                      <p className="text-red-500 text-xs mt-1">{errors.addressLine1.message}</p>
                    )}
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-sm font-600 text-foreground mb-1.5">
                      Address Line 2 / Area
                    </label>
                    <input
                      {...register('addressLine2')}
                      className="w-full px-3 py-2.5 border border-border rounded-xl text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-600 text-foreground mb-1.5">
                      Landmark
                    </label>
                    <input
                      {...register('landmark')}
                      placeholder="Near tube station / landmark"
                      className="w-full px-3 py-2.5 border border-border rounded-xl text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-600 text-foreground mb-1.5">
                      Postcode
                    </label>
                    <input
                      {...register('postcode', {
                        required: 'Required',
                        pattern: {
                          value: /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i,
                          message: 'Valid UK postcode required',
                        },
                      })}
                      placeholder="e.g. E1 6RF"
                      className="w-full px-3 py-2.5 border border-border rounded-xl text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary uppercase"
                    />
                    {errors.postcode && (
                      <p className="text-red-500 text-xs mt-1">{errors.postcode.message}</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Selected Preferences Summary */}
            <div className="bg-white rounded-2xl border border-border p-5 relative">
              <div className="flex items-center gap-2 mb-4">
                <CheckCircle size={18} className="text-primary" />
                <h2 className="font-700 text-base text-foreground">Your Selected Preferences</h2>
              </div>

              <Link
                href="/basket"
                className="absolute top-5 right-5 text-primary text-xs font-700 hover:underline"
              >
                Edit Preferences
              </Link>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-muted/30 border border-border rounded-xl p-3">
                  <p className="text-[11px] text-muted-foreground uppercase tracking-wider font-700 mb-1">
                    Delivery Date
                  </p>
                  <p className="font-600 text-sm text-foreground">
                    {deliveryDates.length > 0
                      ? deliveryDates
                          .map((d) =>
                            new Date(d).toLocaleDateString('en-GB', {
                              weekday: 'short',
                              day: 'numeric',
                              month: 'short',
                            })
                          )
                          .join(', ')
                      : 'Not selected'}
                  </p>
                </div>
                <div className="bg-muted/30 border border-border rounded-xl p-3">
                  <p className="text-[11px] text-muted-foreground uppercase tracking-wider font-700 mb-1">
                    Frequency
                  </p>
                  <p className="font-600 text-sm text-foreground">
                    {checkoutData?.subscriptionFrequency || 'Weekly Delivery'}
                  </p>
                </div>
                <div className="bg-muted/30 border border-border rounded-xl p-3">
                  <p className="text-[11px] text-muted-foreground uppercase tracking-wider font-700 mb-1">
                    Postcode
                  </p>
                  <p className="font-600 text-sm text-foreground">
                    {checkoutData?.postcode || 'Not entered'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 mb-3 mt-4 border-t border-border pt-5">
                <Clock size={18} className="text-primary" />
                <h2 className="font-700 text-base text-foreground">Choose Delivery Slot</h2>
              </div>
              <div className={`grid gap-2 mb-4 ${activeSlots.length === 1 ? 'grid-cols-1' : activeSlots.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
                {activeSlots.map((slot) => (
                  <button
                    key={slot.id}
                    type="button"
                    onClick={() => setSelectedSlot(slot.id)}
                    className={`py-3 px-3 rounded-xl border-2 text-center transition-all duration-150 flex flex-col items-center justify-center gap-1 ${selectedSlot === slot.id ? 'border-primary bg-orange-50' : 'border-border hover:border-orange-200'}`}
                  >
                    <span className="text-xl">{slot.icon}</span>
                    <p className="font-700 text-xs text-foreground">{slot.label}</p>
                    <p className="text-[11px] text-muted-foreground">{slot.time}</p>
                  </button>
                ))}
              </div>

              {/* Notes Section */}
              <div className="mt-4 border-t border-border pt-4">
                <div className="flex items-center gap-2 mb-2">
                  <FileText size={16} className="text-primary" />
                  <h2 className="font-700 text-sm text-foreground">Add Special Instructions</h2>
                </div>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="E.g. Ring the bell twice, leave at the door..."
                  className="w-full px-3 py-2 border border-border rounded-xl text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary resize-none h-16"
                />
              </div>
            </div>

            {/* Payment */}
            <div className="bg-white rounded-2xl border border-border p-6">
              <h2 className="font-700 text-base text-foreground flex items-center gap-2 mb-4">
                <CreditCard size={18} className="text-primary" />
                Payment Method
              </h2>
              <div className="w-full rounded-xl border-2 border-primary bg-orange-50/40 p-4">
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-primary text-white">
                    <CreditCard size={18} />
                  </div>
                  <div>
                    <p className="font-700 text-sm text-foreground">Online Payment</p>
                    <p className="text-xs text-muted-foreground">
                      Visa, Mastercard, Amex, Apple Pay, Google Pay
                    </p>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground mt-3 pt-3 border-t border-border/80">
                  Clicking &quot;Place Order&quot; will redirect you to Worldpay to complete your transaction
                  securely.
                </p>
              </div>
            </div>
          </div>

          {/* Right: order summary */}
          <div className="lg:col-span-1">
            <div className="bg-white rounded-2xl border border-border p-6 sticky top-20">
              <h2 className="font-700 text-base text-foreground mb-5">Order Summary</h2>

              <div className="space-y-3 mb-5">
                {cart.map((item) => {
                  const isOriginalPriceApplied = !!(
                    (completedOrdersCount >= 4 || isStudentVerified) &&
                    item.originalPrice &&
                    item.originalPrice > 0
                  );
                  const itemDisplayPrice = isOriginalPriceApplied
                    ? (item.originalPrice ?? item.price)
                    : item.price;

                  return (
                    <div
                      key={`sum-${item.cartItemId || item.id}`}
                      className="flex items-start gap-3"
                    >
                      <div className="w-5 h-5 bg-green-100 rounded flex items-center justify-center shrink-0 mt-0.5">
                        <Leaf size={10} className="text-secondary" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-600 text-foreground truncate">
                          {item.name}
                          {isOriginalPriceApplied && (
                            <span className="text-[9px] text-amber-700 font-700 bg-amber-100/80 px-1 py-0.5 rounded ml-1.5 border border-amber-200">
                              Original
                            </span>
                          )}
                        </p>
                        {item.subItems && item.subItems.length > 0 && (
                          <div className="mt-0.5 flex flex-col gap-0.5">
                            {item.subItems.map((sub, i) => (
                              <span key={i} className="text-[10px] text-muted-foreground">
                                + {sub.name}
                              </span>
                            ))}
                          </div>
                        )}
                        <p className="text-xs text-muted-foreground mt-0.5">Qty: {item.qty}</p>
                      </div>
                      <span className="text-sm font-700 tabular-nums shrink-0">
                        £{(itemDisplayPrice * item.qty).toFixed(2)}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="border-t border-border pt-5 mb-5 space-y-4">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={discountCode}
                    onChange={(e) => setDiscountCode(e.target.value)}
                    placeholder="Discount code or gift card"
                    className="flex-1 px-4 py-2.5 border border-[#e1d5c9] bg-[#faefe4]/30 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (discountCode.trim() !== '') setDiscountApplied(true);
                    }}
                    className="px-5 py-2.5 bg-[#f3e5d8] text-gray-700 font-700 text-sm rounded-lg hover:bg-[#ebd5c1] transition-colors"
                  >
                    Apply
                  </button>
                </div>

                <div className="pt-2">
                  {walletBalance > 0 && (
                    <label className="flex items-center gap-2 mb-4 p-3 border border-[#C39B54]/30 rounded-xl bg-[#C39B54]/5 cursor-pointer hover:bg-[#C39B54]/10 transition-colors">
                      <input
                        type="checkbox"
                        checked={useWallet}
                        onChange={(e) => setUseWallet(e.target.checked)}
                        className="w-4 h-4 accent-[#b58b42]"
                      />
                      <span className="text-sm font-700 text-foreground flex-1">
                        Use Wallet Balance (£{walletBalance.toFixed(2)})
                      </span>
                      <span className="text-sm font-900 text-[#b58b42]">
                        {useWallet ? `-£${appliedWalletDisplay.toFixed(2)}` : 'Apply'}
                      </span>
                    </label>
                  )}

                  {isStudentVerified && studentDiscountPercentage > 0 ? (
                    <div className="bg-[#C39B54]/10 text-[#8C6B28] text-[11px] font-800 px-3 py-2.5 rounded-lg flex items-start gap-1.5 shadow-sm border border-[#C39B54]/30 mb-4">
                      <span className="text-sm">🎓</span>
                      <span>
                        Student Plan Active: {studentDiscountPercentage}% Student Discount applies
                        to standard menu prices (no 25% intro promo stacking).
                      </span>
                    </div>
                  ) : completedOrdersCount >= 4 &&
                  cart.some((item) => item.originalPrice && item.originalPrice > 0) ? (
                    <div className="bg-amber-50 text-amber-800 text-[11px] font-800 px-3 py-2.5 rounded-lg flex items-start gap-1.5 shadow-sm border border-amber-100 mb-4">
                      <span className="text-sm">⚠️</span>
                      <span>
                        Original prices apply because you have completed {completedOrdersCount}{' '}
                        orders.
                      </span>
                    </div>
                  ) : (
                    <div className="bg-green-50 text-green-700 text-[11px] font-800 px-3 py-2 rounded-lg flex items-center gap-1.5 shadow-sm border border-green-100 mb-4">
                      <span className="text-sm">🎉</span> {globalSettings.discount}% off your first{' '}
                      {globalSettings.count} deliveries, applied automatically. Pause or cancel
                      anytime.
                    </div>
                  )}

                  <div className="flex justify-between text-[15px] font-500 mb-3">
                    <span className="text-gray-800">Subtotal · {cart.length} items</span>
                    <span className="tabular-nums">£{currentSubtotal.toFixed(2)}</span>
                  </div>
                  {isStudentVerified && studentDiscountAmtDisplay > 0 && (
                    <div className="flex justify-between text-[15px] font-700 text-[#C39B54] mb-3">
                      <span className="flex items-center gap-1">
                        🎓 Student Discount ({studentDiscountPercentage}%)
                      </span>
                      <span className="tabular-nums">-£{studentDiscountAmtDisplay.toFixed(2)}</span>
                    </div>
                  )}
                  {/* Reusable Dabba Deposit Fee (£12 one-off on first real order) */}
                  <div className="flex justify-between text-[15px] font-500 mb-3 text-gray-800">
                    <span>Reusable Dabba Deposit</span>
                    <span className="tabular-nums">
                      {isTestCart ? (
                        <span className="text-emerald-600 font-700">£0.00 (Test Waived)</span>
                      ) : hasPaidDabbaDeposit ? (
                        <span className="text-emerald-600 font-700">£0.00 (Already Paid)</span>
                      ) : (
                        `£${STANDARD_DABBA_DEPOSIT.toFixed(2)}`
                      )}
                    </span>
                  </div>
                  {useWallet && appliedWalletDisplay > 0 && (
                    <div className="flex justify-between text-[15px] font-700 text-green-700 mb-3">
                      <span>Wallet Balance Applied</span>
                      <span className="tabular-nums">-£{appliedWalletDisplay.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-[15px] font-500 mb-4">
                    <span className="text-gray-800 flex items-center gap-1.5">
                      Delivery Charge{' '}
                      <span className="text-gray-400 border border-gray-300 rounded-full w-4 h-4 flex items-center justify-center text-[10px] font-800">
                        ?
                      </span>
                    </span>
                    <span className="text-gray-900 font-600 text-sm tabular-nums">
                      {isTestCart ? (
                        <span className="text-emerald-600 font-700">£0.00 (Test Waived)</span>
                      ) : (
                        `£${deliveryFee.toFixed(2)}`
                      )}
                    </span>
                  </div>

                  <div className="flex justify-between items-end border-t border-border/60 pt-4">
                    <span className="font-800 text-lg text-gray-900">Total</span>
                    <span className="font-800 text-xl text-gray-900 tabular-nums">
                      <span className="text-xs text-gray-500 font-600 mr-2 uppercase">GBP</span>£
                      {finalDisplayTotal.toFixed(2)}
                    </span>
                  </div>

                  {discountApplied && (
                    <div className="flex items-center gap-2 mt-3 text-sm font-800 text-[#11261a]">
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path>
                        <line x1="7" y1="7" x2="7.01" y2="7"></line>
                      </svg>
                      TOTAL SAVINGS £{discountAmount.toFixed(2)}
                    </div>
                  )}

                  <div className="flex justify-between items-center text-[15px] font-800 mt-5 border-t border-border/60 pt-4 text-gray-900">
                    <span className="flex items-center gap-1.5 font-700">
                      Recurring subtotal
                      <div className="relative group/tooltip">
                        <span className="text-gray-400 border border-gray-300 rounded-full w-4 h-4 flex items-center justify-center text-[10px] font-800 cursor-help">
                          ?
                        </span>
                        <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-52 bg-gray-900 text-white text-[10px] p-2.5 rounded-lg shadow-xl opacity-0 pointer-events-none group-hover/tooltip:opacity-100 transition-opacity z-50 text-center font-500 normal-case leading-relaxed">
                          This is the recurring price for your tiffin plan charged on subsequent
                          renewals. It excludes one-time fees (like the Reusable Dabba deposit).
                        </div>
                      </div>
                    </span>
                    <span className="tabular-nums">
                      £{recurringNetPrice.toFixed(2)}{' '}
                      {checkoutData?.subscriptionFrequency
                        ?.toLowerCase()
                        .replace('delivery ', '') || 'every 1 week'}
                      {isStudentVerified && studentDiscountPercentage > 0 && (
                        <span className="block text-[10px] font-700 text-[#C39B54] text-right">
                          Includes {studentDiscountPercentage}% Student Discount
                        </span>
                      )}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-primary text-white font-700 py-3.5 rounded-xl hover:bg-orange-700 transition-all active:scale-95 disabled:opacity-60 flex items-center justify-center gap-2 shadow-md shadow-orange-200"
              >
                {isLoading ? (
                  <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <>
                    Place Order <ChevronRight size={16} />
                  </>
                )}
              </button>

              <p className="text-center text-xs text-muted-foreground mt-3">
                By placing order you agree to our terms of service
              </p>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}

export default function CheckoutClient() {
  const [globalSettings, setGlobalSettings] = useState({
    discount: 25,
    count: 4,
    deliveryFee: 5,
    deliveryDays: [1, 4],
    studentDiscount: 30,
    studentDiscountEnabled: true,
    deliverySlots: [
      { id: 'slot-1', label: 'Morning', time: '7:30 AM – 8:30 AM', icon: '🌅', enabled: true },
      { id: 'slot-2', label: 'Afternoon', time: '12:00 PM – 1:00 PM', icon: '☀️', enabled: true },
      { id: 'slot-3', label: 'Evening', time: '7:30 PM – 8:30 PM', icon: '🌙', enabled: true },
    ],
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const res = await fetch(getApiUrl('/api/public-settings'), { method: 'POST' });
        const data = await res.json();

        setGlobalSettings({
          discount: data.popupDiscountPercentage || 25,
          count: data.popupOrdersCount || 4,
          deliveryFee: data.deliveryFee ?? 5,
          deliveryDays: data.deliveryDays || [1, 4],
          studentDiscount: data.studentDiscount !== undefined ? Number(data.studentDiscount) : 30,
          studentDiscountEnabled: data.studentDiscountEnabled !== false,
          deliverySlots: data.deliverySlots || [
            {
              id: 'slot-1',
              label: 'Morning',
              time: '7:30 AM – 8:30 AM',
              icon: '🌅',
              enabled: true,
            },
            {
              id: 'slot-2',
              label: 'Afternoon',
              time: '12:00 PM – 1:00 PM',
              icon: '☀️',
              enabled: true,
            },
            {
              id: 'slot-3',
              label: 'Evening',
              time: '7:30 PM – 8:30 PM',
              icon: '🌙',
              enabled: true,
            },
          ],
        });
      } catch (error) {
        console.error('Failed to load settings:', error);
      } finally {
        setLoading(false);
      }
    };
    loadSettings();
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-muted-foreground font-600">Loading checkout...</p>
        </div>
      </div>
    );
  }

  return <CheckoutClientContent globalSettings={globalSettings} />;
}
