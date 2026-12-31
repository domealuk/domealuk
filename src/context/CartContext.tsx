'use client';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { useAuth } from './AuthContext';
import { doc, onSnapshot, setDoc, collection, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import { isOrderCountableInRevenue, shouldWaiveDabbaDeposit } from '@/lib/orderHelpers';

export interface CartItem {
  id: string;
  cartItemId?: string;
  name: string;
  price: number;
  originalPrice?: number;
  qty: number;
  subItems?: { name: string; price: number }[];
}

export interface CheckoutData {
  postcode?: string;
  deliveryDates?: string[];
  subscriptionFrequency?: string;
  allergiesInfo?: string;
  notes?: string;
}

interface CartContextType {
  cart: CartItem[];
  addToCart: (item: {
    id: string;
    cartItemId?: string;
    name: string;
    price: number;
    originalPrice?: number;
    subItems?: { name: string; price: number }[];
  }) => boolean;
  updateQty: (idOrCartItemId: string, delta: number) => void;
  clearCart: () => void;
  cartCount: number;
  cartTotal: number;
  completedOrdersCount: number;
  hasPaidDabbaDeposit: boolean;
  ordersLoaded: boolean;
  isStudentDiscountActive: boolean;
  studentDiscountPercent: number;
  isCartOpen: boolean;
  setIsCartOpen: React.Dispatch<React.SetStateAction<boolean>>;
  checkoutData: CheckoutData;
  setCheckoutData: React.Dispatch<React.SetStateAction<CheckoutData>>;
}

const CartContext = createContext<CartContextType>({
  cart: [],
  addToCart: () => false,
  updateQty: () => {},
  clearCart: () => {},
  cartCount: 0,
  cartTotal: 0,
  completedOrdersCount: 0,
  hasPaidDabbaDeposit: false,
  ordersLoaded: false,
  isStudentDiscountActive: false,
  studentDiscountPercent: 30,
  isCartOpen: false,
  setIsCartOpen: () => {},
  checkoutData: {},
  setCheckoutData: () => {},
});

export const useCart = () => useContext(CartContext);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [checkoutData, setCheckoutData] = useState<CheckoutData>({});
  const [completedOrdersCount, setCompletedOrdersCount] = useState<number>(0);
  const [hasPaidDabbaDeposit, setHasPaidDabbaDeposit] = useState<boolean>(false);
  const [ordersLoaded, setOrdersLoaded] = useState<boolean>(false);
  const [studentStatus, setStudentStatus] = useState<string>('');
  const [studentDiscountEnabled, setStudentDiscountEnabled] = useState<boolean>(true);
  const [studentDiscountPercent, setStudentDiscountPercent] = useState<number>(30);
  const { user } = useAuth();
  const router = useRouter();

  // Listen to global student discount settings
  useEffect(() => {
    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'global'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() || {};
          setStudentDiscountEnabled(data.studentDiscountEnabled !== false);
          if (data.studentDiscount !== undefined) {
            setStudentDiscountPercent(Number(data.studentDiscount));
          }
        }
      },
      (err) => {
        console.warn('CartContext settings snapshot listener handled:', err.message);
      }
    );
    return () => unsubSettings();
  }, []);

  // Listen to Firestore cart when logged in
  useEffect(() => {
    if (!user) {
      setStudentStatus('');
      setCompletedOrdersCount(0);
      setHasPaidDabbaDeposit(false);
      setOrdersLoaded(true);
      return;
    }
    setOrdersLoaded(false);

    let guestCart: any = null;
    try {
      const saved = localStorage.getItem('guestCart');
      if (saved) {
        guestCart = JSON.parse(saved);
        localStorage.removeItem('guestCart');
      }
    } catch(e) {}

    const unsub = onSnapshot(
      doc(db, 'users', user.uid),
      (docSnap) => {
        if (docSnap.exists()) {
          const userData = docSnap.data();
          setStudentStatus(userData.studentStatus || '');
          if (guestCart && guestCart.length > 0) {
            // Found a guest cart after login! Merge/overwrite to Firestore
            setDoc(doc(db, 'users', user.uid), { cart: guestCart }, { merge: true }).catch(console.error);
            setCart(guestCart);
            guestCart = null; // Only merge once
          } else if (userData.cart) {
            setCart(userData.cart);
          }
          
          if (userData.checkoutData) {
            const todayStr = new Date().toISOString().split('T')[0];
            const validDates = Array.isArray(userData.checkoutData.deliveryDates)
              ? userData.checkoutData.deliveryDates.filter((d: string) => d >= todayStr)
              : [];
            setCheckoutData({
              ...userData.checkoutData,
              deliveryDates: validDates,
            });
          }
        }
      },
      (err) => {
        console.warn('CartContext user snapshot listener handled:', err.message);
      }
    );

    // Listen to successful/placed orders to compute completedOrdersCount & dabba deposit status
    const q = query(collection(db, 'orders'), where('userId', '==', user.uid));
    const unsubOrders = onSnapshot(
      q,
      (snap) => {
        const ordersData = snap.docs.map((doc) => doc.data());
        const successfulOrders = ordersData.filter((o) => isOrderCountableInRevenue(o));
        setCompletedOrdersCount(successfulOrders.length);
        setHasPaidDabbaDeposit(shouldWaiveDabbaDeposit(ordersData));
        setOrdersLoaded(true);
      },
      (err) => {
        console.warn('CartContext orders snapshot listener handled:', err.message);
        setOrdersLoaded(true);
      }
    );

    return () => {
      unsub();
      unsubOrders();
    };
  }, [user]);

  // Sync cart to Firestore
  const syncToFirestore = async (newCart: CartItem[]) => {
    if (!user) return;
    try {
      await setDoc(doc(db, 'users', user.uid), { cart: newCart }, { merge: true });
    } catch (error) {
      console.error('Failed to sync cart:', error);
    }
  };

  const updateCheckoutData = async (
    newData: CheckoutData | ((prev: CheckoutData) => CheckoutData)
  ) => {
    setCheckoutData((prev) => {
      const resolved = typeof newData === 'function' ? newData(prev) : newData;
      if (user) {
        setDoc(doc(db, 'users', user.uid), { checkoutData: resolved }, { merge: true }).catch(
          console.error
        );
      }
      return resolved;
    });
  };

  const addToCart = (item: {
    id: string;
    cartItemId?: string;
    name: string;
    price: number;
    originalPrice?: number;
    subItems?: { name: string; price: number }[];
  }) => {


    setCart((prev) => {
      const matchId = item.cartItemId || item.id;
      const existing = prev.find((c) => (c.cartItemId || c.id) === matchId);
      let newCart;
      if (existing) {
        newCart = prev.map((c) =>
          (c.cartItemId || c.id) === matchId ? { ...c, qty: c.qty + 1 } : c
        );
      } else {
        const newItem: CartItem = {
          id: item.id,
          name: item.name,
          price: item.price,
          qty: 1,
        };
        if (item.cartItemId !== undefined) newItem.cartItemId = item.cartItemId;
        if (item.originalPrice !== undefined) newItem.originalPrice = item.originalPrice;
        if (item.subItems !== undefined) newItem.subItems = item.subItems;

        newCart = [...prev, newItem];
      }
      syncToFirestore(newCart);
      return newCart;
    });

    return true;
  };

  const updateQty = (idOrCartItemId: string, delta: number) => {
    setCart((prev) => {
      const newCart = prev
        .map((c) =>
          (c.cartItemId || c.id) === idOrCartItemId ? { ...c, qty: Math.max(0, c.qty + delta) } : c
        )
        .filter((c) => c.qty > 0);
      syncToFirestore(newCart);
      return newCart;
    });
  };

  const clearCart = () => {
    setCart([]);
    syncToFirestore([]);
    updateCheckoutData((prev) => ({ ...prev, deliveryDates: [] }));
  };

  const isStudentDiscountActive =
    studentStatus === 'Approved' && studentDiscountEnabled && studentDiscountPercent > 0;

  const cartCount = cart.reduce((sum, item) => sum + item.qty, 0);
  const cartTotal = cart.reduce((sum, item) => {
    const activePrice =
      (completedOrdersCount >= 4 || isStudentDiscountActive) &&
      item.originalPrice &&
      item.originalPrice > 0
        ? item.originalPrice
        : item.price;
    return sum + activePrice * item.qty;
  }, 0);

  return (
    <CartContext.Provider
      value={{
        cart,
        addToCart,
        updateQty,
        clearCart,
        cartCount,
        cartTotal,
        completedOrdersCount,
        hasPaidDabbaDeposit,
        ordersLoaded,
        isStudentDiscountActive,
        studentDiscountPercent,
        isCartOpen,
        setIsCartOpen,
        checkoutData,
        setCheckoutData: updateCheckoutData as any,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}
