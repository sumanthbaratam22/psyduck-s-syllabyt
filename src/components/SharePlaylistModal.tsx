import React, { useState } from 'react';
import { Check, Copy, Share2, X } from 'lucide-react';
import type { PlaylistRecord } from '../types';

interface SharePlaylistModalProps {
  playlist: PlaylistRecord;
  isNewlyCreated?: boolean;
  onClose: () => void;
}

export function SharePlaylistModal({ playlist, isNewlyCreated = false, onClose }: SharePlaylistModalProps) {
  const [copied, setCopied] = useState(false);
  const shareUrl = `${window.location.origin}/share/${playlist.id}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Fallback selection
      setCopied(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
    >
      <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-lg">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="w-11 h-11 rounded-xl bg-emerald-50 text-[#059669] flex items-center justify-center shrink-0">
            <Share2 className="w-5 h-5" />
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="p-2 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <h2 id="share-modal-title" className="font-heading text-xl font-bold text-[#0F172A] mb-1.5">
          {isNewlyCreated ? 'Playlist Ready! Share with your friends' : 'Share this study playlist'}
        </h2>
        <p className="text-sm text-[#475569] leading-relaxed mb-5">
          Anyone with this link can preview and clone <span className="font-medium text-[#0F172A]">{playlist.subjectTitle}</span> ({playlist.totalTopics} topics · {playlist.language}) to their dashboard using zero YouTube API calls.
        </p>

        <div className="flex items-center gap-2 p-1.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl mb-5">
          <input
            type="text"
            readOnly
            value={shareUrl}
            aria-label="Shareable playlist link"
            className="flex-1 bg-transparent px-2.5 py-1.5 text-xs text-[#0F172A] focus:outline-none truncate"
          />
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#4338CA] hover:bg-[#3730A3] text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy Link'}
          </button>
        </div>

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg transition-colors cursor-pointer"
          >
            Start Studying
          </button>
        </div>
      </div>
    </div>
  );
}
