'use client';
import React, { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  LayoutDashboard,
  ClipboardList,
  UtensilsCrossed,
  Users,
  TrendingUp,
  Settings,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Bell,
  Menu,
  History,
  Loader2,
  CreditCard,
  GraduationCap,
  Building,
  X,
  Globe,
  MapPin,
} from 'lucide-react';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { isAdminEmail, isSuperAdminEmail, getTimeGreeting } from '@/lib/adminAuth';
import { adminGetCollection } from '@/lib/adminFirestore';
import { useAuth } from '@/context/AuthContext';
import { useRouter } from 'next/navigation';
import SuperAdminLayout from '@/app/super-admin/components/SuperAdminLayout';

const ROUTE_TO_SUPER_TAB: Record<string, string> = {
  '/order-menu-management-screen': 'orders',
  '/admin-history': 'history',
  '/admin-customers': 'customers',
  '/admin-corporate': 'corporate',
  '/admin-payments': 'payments',
  '/admin-student-approvals': 'students',
  '/admin-analytics': 'analytics',
  '/admin-menu': 'menu',
  '/admin-cms': 'cms',
  '/admin-settings': 'settings',
  '/admin-seo': 'seo',
};

const baseNavItems = [
  { id: 'nav-dashboard', label: 'Dashboard', href: '/admin-dashboard', icon: LayoutDashboard },
  {
    id: 'nav-orders',
    label: 'Orders & Menu',
    href: '/order-menu-management-screen',
    icon: ClipboardList,
  },
  { id: 'nav-history', label: 'Order History', href: '/admin-history', icon: History },
  { id: 'nav-customers', label: 'Customers', href: '/admin-customers', icon: Users },
  { id: 'nav-corporate', label: 'Corporate', href: '/admin-corporate', icon: Building },
  { id: 'nav-payments', label: 'Transactions', href: '/admin-payments', icon: CreditCard },
  {
    id: 'nav-student-approvals',
    label: 'Student Approvals',
    href: '/admin-student-approvals',
    icon: GraduationCap,
  },
  { id: 'nav-analytics', label: 'Analytics', href: '/admin-analytics', icon: TrendingUp },
  { id: 'nav-menu', label: 'Menu Management', href: '/admin-menu', icon: UtensilsCrossed },
  { id: 'nav-settings', label: 'Settings', href: '/admin-settings', icon: Settings },
];

interface AdminLayoutProps {
  children: React.ReactNode;
  activeRoute?: string;
}

export default function AdminLayout({ children, activeRoute }: AdminLayoutProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pendingOrders, setPendingOrders] = useState(0);
  const [pendingStudents, setPendingStudents] = useState(0);
  const [pendingCorporate, setPendingCorporate] = useState(0);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [greeting, setGreeting] = useState<string>('Good day');
  const [forceStandardView, setForceStandardView] = useState(false);
  const { user, loading, logout } = useAuth();
  const router = useRouter();

  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      setForceStandardView(sessionStorage.getItem('domeal_standard_admin_view') === '1');
    }
  }, []);

  React.useEffect(() => {
    setGreeting(getTimeGreeting());
    const timer = setInterval(() => {
      setGreeting(getTimeGreeting());
    }, 60000);
    return () => clearInterval(timer);
  }, []);

  React.useEffect(() => {
    if (!loading && (!user || !isAdminEmail(user.email))) {
      router.push('/admin-login');
    }
  }, [user, loading, router]);

  React.useEffect(() => {
    if (!user || !isAdminEmail(user.email)) return;

    // Background check for due recurring subscriptions & pre-debit reminders once per session
    if (typeof window !== 'undefined' && !sessionStorage.getItem('sub_cron_checked')) {
      sessionStorage.setItem('sub_cron_checked', '1');
      fetch('/api/cron/process-recurring-subscriptions', { method: 'POST' }).catch(() => { });
      fetch('/api/cron/send-pre-debit-reminders', { method: 'POST' }).catch(() => { });
    }

    let cancelled = false;
    let unsub: (() => void) | undefined;

    const loadOrdersCount = async () => {
      try {
        const docs = await adminGetCollection<any>('orders');
        if (!cancelled && Array.isArray(docs)) {
          const count = docs.filter(
            (data) => data.status !== 'Delivered' && data.status !== 'Cancelled'
          ).length;
          setPendingOrders(count);
          return;
        }
      } catch (err) {
        console.warn('AdminLayout orders adminGetCollection fallback:', err);
      }

      if (cancelled) return;
      // Only count orders that are explicitly 'Order Received' or 'Pending' or 'Preparing' or 'Confirmed'
      // Alternatively, just count everything that isn't 'Delivered' or 'Cancelled'
      const q = query(collection(db, 'orders'));
      unsub = onSnapshot(
        q,
        (snap) => {
          if (cancelled) return;
          let count = 0;
          snap.docs.forEach((doc) => {
            const data = doc.data();
            if (data.status !== 'Delivered' && data.status !== 'Cancelled') {
              count++;
            }
          });
          setPendingOrders(count);
        },
        (err) => {
          console.warn('AdminLayout orders snapshot handled:', err.message);
        }
      );
    };

    loadOrdersCount();
    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [user]);

  React.useEffect(() => {
    if (!user || !isAdminEmail(user.email)) return;

    let cancelled = false;
    let unsub: (() => void) | undefined;

    const loadStudentsCount = async () => {
      try {
        const docs = await adminGetCollection<any>('users');
        if (!cancelled && Array.isArray(docs)) {
          setPendingStudents(docs.filter((u) => u.studentStatus === 'Pending').length);
          return;
        }
      } catch (err) {
        console.warn('AdminLayout students adminGetCollection fallback:', err);
      }

      if (cancelled) return;
      const q = query(collection(db, 'users'), where('studentStatus', '==', 'Pending'));
      unsub = onSnapshot(
        q,
        (snap) => {
          if (!cancelled) setPendingStudents(snap.size);
        },
        (err) => {
          console.warn('AdminLayout student approvals snapshot handled:', err.message);
        }
      );
    };

    loadStudentsCount();
    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [user]);

  React.useEffect(() => {
    if (!user || !isAdminEmail(user.email)) return;

    const updateBadgeCount = () => {
      try {
        const { getLocalCorporateInquiries } = require('@/lib/corporateInquiriesStorage');
        const items = getLocalCorporateInquiries();
        const newCount = items.filter((i: any) => i.status === 'New').length;
        setPendingCorporate(newCount);
      } catch (_e) { }
    };

    updateBadgeCount();

    window.addEventListener('domeal-corporate-updated', updateBadgeCount);
    window.addEventListener('storage', updateBadgeCount);

    let cancelled = false;
    let unsub = () => { };

    const loadCorpCount = async () => {
      try {
        const docs = await adminGetCollection<any>('corporateInquiries');
        if (!cancelled && Array.isArray(docs)) {
          const newCount = docs.filter((i) => i.status === 'New').length;
          if (newCount > 0) setPendingCorporate(newCount);
          return;
        }
      } catch (_err) {
        // Fallback to snapshot/local storage
      }

      if (cancelled) return;
      try {
        const q = query(collection(db, 'corporateInquiries'), where('status', '==', 'New'));
        unsub = onSnapshot(
          q,
          (snap) => {
            if (!cancelled && !snap.empty) {
              setPendingCorporate(snap.size);
            }
          },
          (_err) => {
            // Graceful fallback to local storage
          }
        );
      } catch (_err) { }
    };

    loadCorpCount();

    return () => {
      cancelled = true;
      window.removeEventListener('domeal-corporate-updated', updateBadgeCount);
      window.removeEventListener('storage', updateBadgeCount);
      unsub();
    };
  }, [user]);

  const navItems = baseNavItems.map((item) => {
    if (item.id === 'nav-orders') {
      const isActive = activeRoute === item.href;
      return {
        ...item,
        badge: pendingOrders > 0 ? pendingOrders.toString() : null,
        badgeColor: isActive ? 'bg-white text-[#1E3B2B]' : 'bg-[#C39B54] text-white',
      };
    }
    if (item.id === 'nav-student-approvals') {
      return {
        ...item,
        badge: pendingStudents > 0 ? pendingStudents.toString() : null,
        badgeColor: 'bg-red-500 text-white',
      };
    }
    if (item.id === 'nav-corporate') {
      return {
        ...item,
        badge: pendingCorporate > 0 ? pendingCorporate.toString() : null,
        badgeColor: 'bg-[#C39B54] text-white',
      };
    }
    return { ...item, badge: null, badgeColor: null };
  });

  const handleLogout = async () => {
    try {
      await logout();
      router.push('/admin-login');
    } catch (err) {
      console.error('Failed to log out:', err);
    }
  };

  if (loading || !user || !isAdminEmail(user.email)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <Loader2 className="animate-spin text-primary w-10 h-10" />
      </div>
    );
  }

  // Keep Super Admins inside SuperAdminLayout across all operational & platform modules
  if (
    isSuperAdminEmail(user.email) &&
    !forceStandardView &&
    activeRoute !== '/admin-dashboard'
  ) {
    const mappedTab = (activeRoute && ROUTE_TO_SUPER_TAB[activeRoute]) || 'overview';
    return <SuperAdminLayout activeTab={mappedTab}>{children}</SuperAdminLayout>;
  }

  return (
    <div className="min-h-screen flex bg-gray-50">
      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:sticky lg:top-0 h-screen z-40 bg-[#1E3B2B] text-white flex flex-col shrink-0 transition-all duration-300 ${collapsed ? 'w-20' : 'w-[268px]'
          } ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* Header */}
        <div className={`relative h-16 flex items-center border-b border-white/10 shrink-0 ${collapsed ? 'justify-center px-2' : 'justify-between px-4'}`}>
          {!collapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-white p-1 flex items-center justify-center shrink-0 shadow-xs">
                <Image
                  src="/DOMEAL_Logo.jpg"
                  alt="DoMeal Logo"
                  width={32}
                  height={32}
                  className="w-full h-full object-contain"
                />
              </div>
              <span className="font-700 text-white text-base tracking-tight">DoMeal</span>
            </div>
          )}
          {collapsed && (
            <div
              onClick={() => setCollapsed(false)}
              className="w-9 h-9 rounded-xl bg-white p-1 flex items-center justify-center shrink-0 shadow-xs cursor-pointer"
              title="Expand sidebar"
            >
              <Image
                src="/DOMEAL_Logo.jpg"
                alt="DoMeal Logo"
                width={32}
                height={32}
                className="w-full h-full object-contain"
              />
            </div>
          )}
          <button
            onClick={() => setCollapsed(!collapsed)}
            className={`hidden lg:flex p-1 rounded-lg hover:bg-white/10 text-white/70 hover:text-white transition-colors shrink-0 cursor-pointer ${collapsed ? 'absolute right-1 top-1/2 -translate-y-1/2' : 'p-1.5'
              }`}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <ChevronLeft
              size={collapsed ? 15 : 17}
              className={`transition-transform duration-300 ${collapsed ? 'rotate-180' : ''}`}
            />
          </button>
          <button
            onClick={() => setMobileOpen(false)}
            className="lg:hidden p-1.5 rounded-lg hover:bg-white/10 text-white/70 hover:text-white shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
          <p className={`text-[10px] font-700 text-[#C39B54] uppercase tracking-wider px-3 mb-2 ${collapsed ? 'hidden' : 'block'}`}>
            Navigation
          </p>
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeRoute === item.href;
            return (
              <Link
                key={item.id}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all duration-150 ${isActive
                  ? 'bg-[#C39B54] text-white font-600 shadow-md'
                  : 'text-white/70 hover:bg-white/10 hover:text-white font-500'
                  } ${collapsed ? 'justify-center' : ''}`}
                title={collapsed ? item.label : undefined}
              >
                <Icon size={18} className="shrink-0" />
                {!collapsed && (
                  <>
                    <span className="flex-1 text-sm whitespace-nowrap">{item.label}</span>
                    {item.badge && (
                      <span
                        className={`text-xs px-2 py-0.5 rounded-full font-700 ${item.badgeColor || 'bg-[#C39B54] text-white'}`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </>
                )}
              </Link>
            );
          })}


        </nav>
      </aside>

      {/* Main content */}
      <div
        className={`flex-1 flex flex-col transition-all duration-300 min-w-0`}
      >
        {/* Topbar */}
        <header className="h-16 bg-white border-b border-border flex items-center justify-between px-4 lg:px-6 sticky top-0 z-30 shadow-sm">
          <button
            onClick={() => setMobileOpen(true)}
            className="lg:hidden p-2 rounded-lg hover:bg-muted transition-colors"
          >
            <Menu size={20} />
          </button>
          <div className="hidden lg:block">
            <p className="text-sm font-600 text-foreground" suppressHydrationWarning>{greeting}, Admin 👋</p>
            <p className="text-xs text-muted-foreground">DoMeal · domeal.co.uk · London</p>
          </div>
          <div className="flex items-center gap-3 ml-auto">
            <button className="relative p-2 rounded-lg hover:bg-muted transition-colors">
              <Bell size={18} className="text-foreground" />
              <span className="absolute top-1 right-1 w-2 h-2 bg-[#C39B54] rounded-full" />
            </button>
            <Link
              href="/"
              target="_blank"
              className="text-xs font-600 text-gray-700 bg-gray-100 border border-border px-3 py-1.5 rounded-lg hover:bg-gray-200 transition-colors"
            >
              View Site
            </Link>
            <button
              onClick={() => setShowLogoutConfirm(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 text-xs font-700 transition-colors cursor-pointer"
            >
              <LogOut size={14} />
              <span>Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 xl:p-8 overflow-auto">
          <div className="max-w-[1600px] mx-auto w-full">{children}</div>
        </main>
      </div>

      {/* Logout Confirmation Modal */}
      {showLogoutConfirm && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full space-y-4 shadow-2xl text-center">
            <div className="w-12 h-12 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto">
              <LogOut className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">Sign Out of Admin Panel?</h3>
            <p className="text-xs text-slate-500">You will be logged out of your session and returned to the admin login screen.</p>
            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setShowLogoutConfirm(false)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-600 text-xs hover:bg-slate-50 transition-all"
              >
                Cancel
              </button>
              <button
                onClick={handleLogout}
                className="flex-1 py-2.5 rounded-xl bg-red-600 text-white font-600 text-xs hover:bg-red-700 transition-all shadow-md"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
