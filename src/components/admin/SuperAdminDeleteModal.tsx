'use client';

import React from 'react';
import { Trash2 } from 'lucide-react';

interface SuperAdminDeleteModalProps {
  isOpen: boolean;
  title?: string;
  itemLabel?: string;
  description?: string;
  isDeleting?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Reusable "Are you sure?" confirmation dialog for Super Admin record deletions.
 */
export default function SuperAdminDeleteModal({
  isOpen,
  title = 'Are you sure you want to delete?',
  itemLabel,
  description = 'This action is permanent and cannot be undone.',
  isDeleting = false,
  onCancel,
  onConfirm,
}: SuperAdminDeleteModalProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/60 z-[120] flex items-center justify-center p-4 backdrop-blur-xs">
      <div className="bg-white rounded-2xl p-6 max-w-sm w-full space-y-4 shadow-2xl border border-border text-center">
        <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
          <Trash2 className="w-6 h-6" />
        </div>
        <h3 className="text-lg font-bold text-gray-900">{title}</h3>
        <p className="text-xs text-muted-foreground leading-relaxed">
          {itemLabel ? (
            <>
              Are you sure you want to permanently delete{' '}
              <span className="font-bold text-gray-900 break-all">{itemLabel}</span>?{' '}
              {description}
            </>
          ) : (
            description
          )}
        </p>
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={isDeleting}
            className="flex-1 py-2.5 rounded-xl border border-border text-gray-700 font-semibold text-xs hover:bg-gray-50 transition-all cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isDeleting}
            className="flex-1 py-2.5 rounded-xl bg-red-600 text-white font-semibold text-xs hover:bg-red-700 transition-all shadow-sm cursor-pointer disabled:opacity-50"
          >
            {isDeleting ? 'Deleting...' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}
