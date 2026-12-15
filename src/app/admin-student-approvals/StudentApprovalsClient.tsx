'use client';
import React, { useState, useEffect } from 'react';
import {
  Search,
  Check,
  X,
  ShieldAlert,
  GraduationCap,
  Calendar,
  Eye,
  Mail,
  Phone,
  User,
  Clock,
  CheckCircle2,
  XCircle,
  Trash2,
} from 'lucide-react';
import SuperAdminDeleteModal from '@/components/admin/SuperAdminDeleteModal';
import {
  collection,
  query,
  where,
  onSnapshot,
  doc,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { getApiUrl } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { isAdminEmail, isSuperAdminEmail } from '@/lib/adminAuth';
import {
  adminGetCollection,
  adminUpdateDoc,
  getAdminAuthHeaders,
} from '@/lib/adminFirestore';
import { toast } from 'sonner';

type StudentUser = {
  id: string;
  name: string;
  email: string;
  phone: string;
  isStudent: boolean;
  studentStatus: 'Pending' | 'Approved' | 'Declined';
  studentOfficialEmail: string;
  studentIdCardUrl: string;
  studentVerifiedAt?: any;
  studentDiscount?: number;
};

export default function StudentApprovalsClient() {
  const { user } = useAuth();
  const isSuperAdmin = isSuperAdminEmail(user?.email);
  const [deletingStudent, setDeletingStudent] = useState<StudentUser | null>(null);
  const [isDeletingStudent, setIsDeletingStudent] = useState(false);

  const handleConfirmDeleteStudent = async () => {
    if (!deletingStudent) return;
    setIsDeletingStudent(true);
    try {
      await adminUpdateDoc('users', deletingStudent.id, {
        isStudent: false,
        studentStatus: null,
        studentOfficialEmail: null,
        studentIdCardUrl: null,
      });
      setStudents((prev) => prev.filter((s) => s.id !== deletingStudent.id));
      toast.success(`Student application for ${deletingStudent.name} deleted.`);
      setDeletingStudent(null);
    } catch (err: any) {
      toast.error(`Failed to delete record: ${err?.message || 'Error'}`);
    } finally {
      setIsDeletingStudent(false);
    }
  };
  const [students, setStudents] = useState<StudentUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'Pending' | 'Approved' | 'Declined'>('Pending');
  const [selectedImageUrl, setSelectedImageUrl] = useState<string | null>(null);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [globalStudentDiscount, setGlobalStudentDiscount] = useState<number>(30);
  const [studentDiscountEnabled, setStudentDiscountEnabled] = useState<boolean>(true);
  const [togglingDiscount, setTogglingDiscount] = useState<boolean>(false);
  const [editingPct, setEditingPct] = useState<string>('30');
  const [pendingDecision, setPendingDecision] = useState<{
    student: StudentUser;
    action: 'approve' | 'decline';
  } | null>(null);
  const [declineReason, setDeclineReason] = useState<string>('');

  // Listen to real-time student discount % and ON/OFF toggle from settings/global
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'global'),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data() || {};
          if (data.studentDiscount !== undefined) {
            const pct = Number(data.studentDiscount);
            setGlobalStudentDiscount(pct);
            setEditingPct(String(pct));
          }
          setStudentDiscountEnabled(data.studentDiscountEnabled !== false);
        }
      },
      (err) => {
        console.warn('Error listening to global student discount settings:', err.message);
      }
    );
    return () => unsub();
  }, []);

  const handleToggleStudentDiscount = async () => {
    setTogglingDiscount(true);
    const nextState = !studentDiscountEnabled;
    try {
      const headers = await getAdminAuthHeaders();
      const res = await fetch(getApiUrl('/api/admin/toggle-student-discount'), {
        method: 'POST',
        headers,
        body: JSON.stringify({ enabled: nextState }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setStudentDiscountEnabled(data.enabled);
        toast.success(
          data.enabled
            ? `Student discount (${data.percentage}%) turned ON for single & weekly orders.`
            : 'Student discount turned OFF. 0% will apply until re-enabled.'
        );
      } else {
        toast.error(data.error || 'Failed to toggle student discount.');
      }
    } catch (err: any) {
      toast.error(err.message || 'Connection error.');
    } finally {
      setTogglingDiscount(false);
    }
  };

  const handleSaveDiscountPercentage = async () => {
    const num = Number(editingPct);
    if (isNaN(num) || num < 0 || num > 100) {
      toast.error('Please enter a valid percentage between 0 and 100.');
      return;
    }
    setTogglingDiscount(true);
    try {
      const headers = await getAdminAuthHeaders();
      const res = await fetch(getApiUrl('/api/admin/toggle-student-discount'), {
        method: 'POST',
        headers,
        body: JSON.stringify({ percentage: num }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setGlobalStudentDiscount(data.percentage);
        toast.success(`Student discount updated dynamically to ${data.percentage}%.`);
      } else {
        toast.error(data.error || 'Failed to update percentage.');
      }
    } catch (err: any) {
      toast.error(err.message || 'Connection error.');
    } finally {
      setTogglingDiscount(false);
    }
  };

  // Subscribe to students list once admin user is authenticated
  useEffect(() => {
    if (!user || !isAdminEmail(user.email)) return;

    setLoading(true);
    let fallbackInterval: ReturnType<typeof setInterval> | null = null;
    let isFallbackActive = false;

    const mapStudentDoc = (id: string, data: Record<string, any>): StudentUser => ({
      id,
      name: data.name || 'Unknown',
      email: data.email || 'N/A',
      phone: data.phone || 'N/A',
      isStudent: Boolean(data.isStudent),
      studentStatus: data.studentStatus || 'Pending',
      studentOfficialEmail: data.studentOfficialEmail || 'N/A',
      studentIdCardUrl: data.studentIdCardUrl || '',
      studentVerifiedAt: data.studentVerifiedAt,
      studentDiscount: data.studentDiscount,
    });

    const loadFallbackStudents = async () => {
      try {
        const allUsers = await adminGetCollection<Record<string, any>>('users');
        if (allUsers) {
          setStudents(
            allUsers
              .filter((u) => u.isStudent === true)
              .map((u) => mapStudentDoc(u.id, u))
          );
        }
      } catch (fallbackErr: any) {
        console.warn('StudentApprovalsClient fallback failed:', fallbackErr?.message);
      } finally {
        setLoading(false);
      }
    };

    const handleVisibilityOrFocus = () => {
      if (isFallbackActive && document.visibilityState === 'visible') {
        loadFallbackStudents();
      }
    };

    const q = query(collection(db, 'users'), where('isStudent', '==', true));
    const unsub = onSnapshot(
      q,
      (snap) => {
        isFallbackActive = false;
        setStudents(snap.docs.map((d) => mapStudentDoc(d.id, d.data())));
        setLoading(false);
      },
      async (err) => {
        console.warn('StudentApprovalsClient snapshot handled:', err.message);
        isFallbackActive = true;
        await loadFallbackStudents();
        if (!fallbackInterval) {
          fallbackInterval = setInterval(loadFallbackStudents, 8000);
        }
      }
    );

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      unsub();
      if (fallbackInterval) clearInterval(fallbackInterval);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [user]);

  const confirmStudentDecision = async () => {
    if (!pendingDecision) return;
    const { student, action } = pendingDecision;
    setActionLoadingId(student.id);
    try {
      const headers = await getAdminAuthHeaders();
      const res = await fetch(getApiUrl('/api/admin/student-verification'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          studentId: student.id,
          action,
          reason: action === 'decline' ? declineReason.trim() : undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const nextStatus: 'Approved' | 'Declined' = action === 'approve' ? 'Approved' : 'Declined';
        setStudents((prev) =>
          prev.map((s) =>
            s.id === student.id
              ? {
                  ...s,
                  studentStatus: nextStatus,
                  studentDiscount: action === 'approve' ? data.discountPercent : 0,
                  studentVerifiedAt: { toDate: () => new Date() },
                }
              : s
          )
        );
        if (action === 'approve') {
          if (data.emailSent) {
            toast.success(`Student approved (${data.discountPercent}% off) & confirmation email delivered! 🎓`);
          } else {
            toast.warning(`Student approved, but email failed to send: ${data.emailError || 'Check SMTP config'}`);
          }
        } else {
          if (data.emailSent) {
            toast.success('Student application declined & notification email sent.');
          } else {
            toast.warning(`Application declined, but email failed to send: ${data.emailError || 'Check SMTP config'}`);
          }
        }
        setPendingDecision(null);
        setDeclineReason('');
      } else {
        toast.error(data.error || 'Failed to process student verification.');
      }
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Network error while updating verification.');
    } finally {
      setActionLoadingId(null);
    }
  };

  const filteredStudents = students
    .filter((s) => s.studentStatus === activeTab)
    .filter((s) => {
      const queryStr = search.toLowerCase();
      return (
        s.name.toLowerCase().includes(queryStr) ||
        s.email.toLowerCase().includes(queryStr) ||
        s.studentOfficialEmail.toLowerCase().includes(queryStr)
      );
    });

  const tabCounts = {
    Pending: students.filter((s) => s.studentStatus === 'Pending').length,
    Approved: students.filter((s) => s.studentStatus === 'Approved').length,
    Declined: students.filter((s) => s.studentStatus === 'Declined').length,
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#1E3B2B]">Student Discount Approvals</h1>
          <p className="text-sm text-muted-foreground">
            Manage and verify student status submissions with automated email notifications
          </p>
        </div>

        {/* Dynamic Student Discount & ON/OFF Toggle Control */}
        <div
          className={`border-2 px-4 py-3 rounded-2xl flex flex-wrap items-center gap-4 shadow-xs transition-colors ${
            studentDiscountEnabled
              ? 'bg-[#C39B54]/10 border-[#C39B54]/40'
              : 'bg-gray-100 border-gray-300'
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                studentDiscountEnabled
                  ? 'bg-[#C39B54]/20 text-[#C39B54]'
                  : 'bg-gray-200 text-gray-500'
              }`}
            >
              <GraduationCap size={22} />
            </div>
            <div>
              <p
                className={`text-[10px] font-800 uppercase tracking-wider ${
                  studentDiscountEnabled ? 'text-[#C39B54]' : 'text-gray-500'
                }`}
              >
                {studentDiscountEnabled ? 'Student Discount ON' : 'Student Discount OFF'}
              </p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={editingPct}
                  onChange={(e) => setEditingPct(e.target.value)}
                  className="w-14 px-2 py-0.5 text-sm font-800 bg-white border border-border rounded-lg text-foreground tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1E3B2B]/20"
                  title="Dynamic Student Discount %"
                />
                <span className="text-sm font-800 text-foreground">% Off Orders</span>
                {Number(editingPct) !== globalStudentDiscount && (
                  <button
                    type="button"
                    disabled={togglingDiscount}
                    onClick={handleSaveDiscountPercentage}
                    className="ml-1 text-[11px] font-800 bg-[#1E3B2B] text-white px-2.5 py-1 rounded-lg hover:bg-[#14261A] transition-colors disabled:opacity-50"
                  >
                    Apply
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 pl-3 border-l border-border/70">
            <span className="text-xs font-700 text-muted-foreground">
              {studentDiscountEnabled ? 'Enabled' : 'Paused'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={studentDiscountEnabled}
              disabled={togglingDiscount}
              onClick={handleToggleStudentDiscount}
              className={`relative inline-flex h-7 w-13 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-50 ${
                studentDiscountEnabled ? 'bg-[#1E3B2B]' : 'bg-gray-400'
              }`}
              title={
                studentDiscountEnabled
                  ? 'Click to turn OFF student discount across all orders'
                  : 'Click to turn ON student discount across all orders'
              }
            >
              <span
                className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                  studentDiscountEnabled ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Tabs and Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        {/* Tabs */}
        <div className="flex bg-gray-100 p-1.5 rounded-xl border border-border self-start">
          {(['Pending', 'Approved', 'Declined'] as const).map((tab) => {
            const count = tabCounts[tab];
            const isActive = activeTab === tab;
            return (
              <button
                key={tab}
                onClick={() => {
                  setActiveTab(tab);
                  setSearch('');
                }}
                className={`flex items-center gap-2 px-4 py-2 text-xs font-700 rounded-lg transition-all ${
                  isActive
                    ? 'bg-white text-[#1E3B2B] shadow-sm border border-border/50'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {tab}
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] ${
                    isActive ? 'bg-[#1E3B2B] text-white' : 'bg-gray-200 text-muted-foreground'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search */}
        <div className="relative w-full sm:max-w-xs">
          <Search
            size={14}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or email..."
            className="w-full pl-9 pr-4 py-2.5 border border-border rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3B2B]/20 focus:border-[#1E3B2B] shadow-sm transition-all"
          />
        </div>
      </div>

      {/* Main content grid */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-border p-24 text-center shadow-sm">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#1E3B2B] mx-auto mb-3"></div>
          <p className="text-sm text-muted-foreground">Loading applications...</p>
        </div>
      ) : filteredStudents.length === 0 ? (
        <div className="bg-white rounded-2xl border border-border p-20 text-center shadow-sm">
          <GraduationCap size={48} className="text-muted-foreground mx-auto mb-4 opacity-30" />
          <h3 className="font-800 text-lg text-foreground mb-1">No Applications Found</h3>
          <p className="text-sm text-muted-foreground max-w-sm mx-auto">
            {search
              ? 'No student accounts match your current search query.'
              : `There are currently no users in the ${activeTab.toLowerCase()} list.`}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {filteredStudents.map((student) => (
            <div
              key={student.id}
              className="bg-white rounded-2xl border border-border p-5 shadow-sm hover:border-[#1E3B2B]/30 transition-all flex flex-col md:flex-row gap-5"
            >
              {/* ID Card Image Card */}
              <div className="w-full md:w-48 shrink-0">
                <div className="relative w-full aspect-[4/3] rounded-xl overflow-hidden border border-border bg-gray-50 group">
                  {student.studentIdCardUrl ? (
                    <>
                      <img
                        src={student.studentIdCardUrl}
                        alt={`${student.name}'s ID Card`}
                        className="w-full h-full object-cover"
                      />
                      <button
                        onClick={() => setSelectedImageUrl(student.studentIdCardUrl)}
                        className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <div className="bg-white/90 text-foreground px-3 py-1.5 rounded-lg text-xs font-800 flex items-center gap-1.5 shadow-md">
                          <Eye size={12} /> View Card
                        </div>
                      </button>
                    </>
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center text-muted-foreground/60 p-4">
                      <ShieldAlert size={28} className="mb-2" />
                      <p className="text-[10px] font-800 text-center">No Image Uploaded</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Details & Action side */}
              <div className="flex-1 flex flex-col justify-between min-w-0">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-800 px-2.5 py-0.5 rounded-full border mb-2 ${
                          student.studentStatus === 'Approved'
                            ? 'bg-green-50 text-green-700 border-green-200'
                            : student.studentStatus === 'Declined'
                              ? 'bg-red-50 text-red-600 border-red-200'
                              : 'bg-blue-50 text-blue-700 border-blue-200'
                        }`}
                      >
                        {student.studentStatus === 'Pending' && <Clock size={10} />}
                        {student.studentStatus === 'Approved' && <CheckCircle2 size={10} />}
                        {student.studentStatus === 'Declined' && <XCircle size={10} />}
                        {student.studentStatus} Review
                      </span>
                      <h3 className="font-800 text-base text-foreground truncate">{student.name}</h3>
                    </div>
                    {isSuperAdmin && (
                      <button
                        type="button"
                        onClick={() => setDeletingStudent(student)}
                        className="p-1.5 rounded-lg text-red-600 bg-red-50 hover:bg-red-600 hover:text-white border border-red-200 transition-colors cursor-pointer shrink-0"
                        title="Delete Student Application"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>

                  <div className="space-y-1.5 text-xs text-muted-foreground">
                    <div className="flex items-center gap-2">
                      <User size={13} className="shrink-0" />
                      <span className="truncate">Sign Up: {student.email}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Mail size={13} className="shrink-0 text-primary" />
                      <span className="font-700 text-foreground truncate">
                        Official: {student.studentOfficialEmail}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Phone size={13} className="shrink-0" />
                      <span>Phone: {student.phone}</span>
                    </div>
                    {student.studentVerifiedAt && (
                      <div className="flex items-center gap-2 pt-1 border-t border-border/50">
                        <Calendar size={13} className="shrink-0" />
                        <span>
                          Actioned:{' '}
                          {student.studentVerifiedAt.toDate
                            ? student.studentVerifiedAt.toDate().toLocaleDateString('en-GB')
                            : 'Recently'}
                        </span>
                      </div>
                    )}
                    {student.studentDiscount !== undefined &&
                      student.studentStatus === 'Approved' && (
                        <div className="mt-1 font-800 text-[#C39B54] bg-[#C39B54]/10 inline-block px-2 py-0.5 rounded">
                          Applied Offer: {student.studentDiscount}% Discount
                        </div>
                      )}
                  </div>
                </div>

                {/* Actions */}
                {student.studentStatus === 'Pending' && (
                  <div className="flex gap-2.5 mt-5">
                    <button
                      type="button"
                      disabled={actionLoadingId !== null}
                      onClick={() => {
                        setDeclineReason('');
                        setPendingDecision({ student, action: 'approve' });
                      }}
                      className="flex-1 bg-[#1E3B2B] hover:bg-[#14261A] text-white text-xs font-700 py-2.5 rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-95 disabled:opacity-50"
                    >
                      <Check size={14} /> Approve
                    </button>
                    <button
                      type="button"
                      disabled={actionLoadingId !== null}
                      onClick={() => {
                        setDeclineReason('');
                        setPendingDecision({ student, action: 'decline' });
                      }}
                      className="flex-1 bg-white hover:bg-red-50 text-red-600 border border-red-200 text-xs font-700 py-2.5 rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-95 disabled:opacity-50"
                    >
                      <X size={14} /> Decline
                    </button>
                  </div>
                )}

                {/* Re-action options for past states */}
                {student.studentStatus !== 'Pending' && (
                  <div className="flex justify-end mt-4">
                    <button
                      onClick={async () => {
                        try {
                          await adminUpdateDoc('users', student.id, {
                            studentStatus: 'Pending',
                          });
                          setStudents((prev) =>
                            prev.map((s) =>
                              s.id === student.id ? { ...s, studentStatus: 'Pending' } : s
                            )
                          );
                          toast.info('Returned to Pending status for re-review.');
                        } catch (e) {
                          toast.error('Failed to change status.');
                        }
                      }}
                      className="text-[11px] font-700 text-[#C39B54] hover:underline"
                    >
                      Reset to Review Status
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Confirmation Popup Modal for Approve / Decline + Email */}
      {pendingDecision && (
        <div
          className="fixed inset-0 z-[210] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
          onClick={() => {
            if (!actionLoadingId) {
              setPendingDecision(null);
              setDeclineReason('');
            }
          }}
        >
          <div
            className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-border animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 mb-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                    pendingDecision.action === 'approve'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-red-50 text-red-600 border border-red-200'
                  }`}
                >
                  {pendingDecision.action === 'approve' ? (
                    <CheckCircle2 size={22} />
                  ) : (
                    <XCircle size={22} />
                  )}
                </div>
                <div>
                  <h3 className="text-lg font-800 text-foreground">
                    {pendingDecision.action === 'approve'
                      ? 'Confirm Student Approval'
                      : 'Confirm Application Decline'}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    An official email notification will be sent automatically
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={actionLoadingId !== null}
                onClick={() => {
                  setPendingDecision(null);
                  setDeclineReason('');
                }}
                className="p-1.5 rounded-full text-muted-foreground hover:bg-gray-100 transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            <div className="bg-gray-50 border border-border rounded-xl p-3.5 text-xs space-y-1.5 mb-4">
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground font-600">Student Name:</span>
                <span className="font-800 text-foreground">{pendingDecision.student.name}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground font-600">Account Email:</span>
                <span className="font-600 text-foreground truncate">
                  {pendingDecision.student.email}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground font-600">University Email:</span>
                <span className="font-700 text-primary truncate">
                  {pendingDecision.student.studentOfficialEmail}
                </span>
              </div>
              {pendingDecision.action === 'approve' && (
                <div className="flex justify-between gap-2 pt-1 border-t border-border/60">
                  <span className="text-muted-foreground font-600">Dynamic Discount:</span>
                  <span className="font-800 text-emerald-700">
                    {globalStudentDiscount}% Off ({studentDiscountEnabled ? 'Active' : 'Currently Paused'})
                  </span>
                </div>
              )}
            </div>

            {pendingDecision.action === 'approve' ? (
              <p className="text-xs text-muted-foreground leading-relaxed mb-5">
                Approving this student unlocks their <strong>{globalStudentDiscount}%</strong>{' '}
                student discount across single-time and weekly recurring orders, and delivers a
                branded approval email to both their sign-up and official university email.
              </p>
            ) : (
              <div className="space-y-2.5 mb-5">
                <label className="block text-xs font-700 text-foreground">
                  Reason for Decline (Optional — included in rejection email)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'ID card photo is blurry or unreadable',
                    'Student ID appears expired',
                    'University email could not be verified',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDeclineReason(preset)}
                      className={`text-[11px] font-600 px-2.5 py-1 rounded-lg border transition-colors ${
                        declineReason === preset
                          ? 'bg-red-50 text-red-700 border-red-300'
                          : 'bg-white text-muted-foreground border-border hover:bg-gray-50'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  value={declineReason}
                  onChange={(e) => setDeclineReason(e.target.value)}
                  placeholder="Enter a brief reason or leave blank for standard polite message..."
                  className="w-full border border-border rounded-xl px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-red-200 resize-none"
                />
              </div>
            )}

            <div className="flex gap-3">
              <button
                type="button"
                disabled={actionLoadingId !== null}
                onClick={() => {
                  setPendingDecision(null);
                  setDeclineReason('');
                }}
                className="flex-1 bg-white border border-border text-foreground text-xs font-700 py-3 rounded-xl hover:bg-gray-50 transition-all disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionLoadingId !== null}
                onClick={confirmStudentDecision}
                className={`flex-1 text-white text-xs font-800 py-3 rounded-xl transition-all flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 ${
                  pendingDecision.action === 'approve'
                    ? 'bg-[#1E3B2B] hover:bg-[#14261A]'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {actionLoadingId === pendingDecision.student.id ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    Sending Email...
                  </>
                ) : pendingDecision.action === 'approve' ? (
                  'Approve & Send Email'
                ) : (
                  'Decline & Send Email'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox Modal */}
      {selectedImageUrl && (
        <div className="fixed inset-0 z-[200] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <button
            onClick={() => setSelectedImageUrl(null)}
            className="absolute top-6 right-6 p-2.5 bg-white/10 hover:bg-white/20 text-white rounded-full transition-colors border border-white/20"
          >
            <X size={20} />
          </button>
          <div className="relative max-w-4xl w-full max-h-[85vh] flex items-center justify-center overflow-hidden animate-in zoom-in-95 duration-200">
            <img
              src={selectedImageUrl}
              alt="Student ID Card Full Screen"
              className="max-w-full max-h-[85vh] rounded-2xl shadow-2xl object-contain border border-white/10"
            />
          </div>
        </div>
      )}
      <SuperAdminDeleteModal
        isOpen={Boolean(deletingStudent)}
        itemLabel={deletingStudent ? `${deletingStudent.name} (${deletingStudent.studentOfficialEmail})` : undefined}
        isDeleting={isDeletingStudent}
        onCancel={() => setDeletingStudent(null)}
        onConfirm={handleConfirmDeleteStudent}
      />
    </div>
  );
}
