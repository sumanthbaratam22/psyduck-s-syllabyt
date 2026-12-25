import React, { useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, CopyPlus, Loader2, PlayCircle, Zap } from 'lucide-react';
import { fetchSharedPlaylist } from '../lib/firestoreService';
import type { PlaylistRecord } from '../types';
import { getTopicTimelineMeta } from '../utils/studyLogic';

interface SharePreviewPageProps {
  playlistId: string;
  isSignedIn: boolean;
  onClone: (playlist: PlaylistRecord) => Promise<void>;
  onSignInPrompt: () => void;
  onBackHome: () => void;
}

export function SharePreviewPage({
  playlistId,
  isSignedIn,
  onClone,
  onSignInPrompt,
  onBackHome,
}: SharePreviewPageProps) {
  const [playlist, setPlaylist] = useState<PlaylistRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [cloning, setCloning] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setErrorMsg('');
      try {
        const doc = await fetchSharedPlaylist(playlistId);
        if (active) {
          setPlaylist(doc);
          if (!doc) setErrorMsg('This shared playlist link could not be found or was removed.');
        }
      } catch {
        if (active) setErrorMsg('Could not load this shared playlist.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [playlistId]);

  const handleCloneClick = async () => {
    if (!playlist) return;
    if (!isSignedIn) {
      onSignInPrompt();
      return;
    }
    setCloning(true);
    try {
      await onClone(playlist);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to clone playlist.');
    } finally {
      setCloning(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <header className="w-full border-b border-[#E2E8F0] bg-white">
        <div className="max-w-5xl mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={onBackHome}
            className="font-heading text-lg font-bold text-[#0F172A] flex items-center gap-2 cursor-pointer"
          >
            <BookOpen className="w-5 h-5 text-[#4338CA]" />
            SyllabiStream
          </button>
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#475569] hover:text-[#0F172A] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Workspace
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-6 py-10">
        {loading ? (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-14 text-center">
            <Loader2 className="w-7 h-7 animate-spin text-[#4338CA] mx-auto mb-3" />
            <p className="text-sm text-[#475569]">Loading shared playlist preview...</p>
          </div>
        ) : errorMsg || !playlist ? (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-12 text-center space-y-4">
            <h1 className="font-heading text-2xl font-bold text-[#0F172A]">Playlist unavailable</h1>
            <p className="text-sm text-[#475569] max-w-md mx-auto">{errorMsg}</p>
            <button
              type="button"
              onClick={onBackHome}
              className="px-5 py-2.5 bg-[#4338CA] hover:bg-[#3730A3] text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
            >
              Return Home
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#475569] mb-2">
                  <span>Shared by {playlist.ownerName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{playlist.language}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{playlist.totalTopics} topics</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    {playlist.defaultMode === 'exam' ? (
                      <>
                        <Zap className="w-3.5 h-3.5 text-[#D97706]" />
                        One-Day Batting ready
                      </>
                    ) : (
                      <>
                        <PlayCircle className="w-3.5 h-3.5 text-[#4338CA]" />
                        Long-form lectures
                      </>
                    )}
                  </span>
                </div>
                <h1 className="font-heading text-2xl sm:text-3xl font-bold text-[#0F172A] mb-2">
                  {playlist.subjectTitle}
                </h1>
                <p className="text-sm text-[#475569]">
                  Clone this cached syllabus straight to your dashboard with zero YouTube API calls.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCloneClick}
                disabled={cloning}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-[#4338CA] hover:bg-[#3730A3] text-white text-sm font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                {cloning ? <Loader2 className="w-4 h-4 animate-spin" /> : <CopyPlus className="w-4 h-4" />}
                {isSignedIn ? 'Clone to My Dashboard' : 'Sign In & Clone'}
              </button>
            </div>

            <div className="bg-white border border-[#E2E8F0] rounded-2xl divide-y divide-[#E2E8F0]">
              {playlist.units.map((unit) => {
                const unitTopics = playlist.topics.filter((t) => t.unitNumber === unit.unitNumber);
                return (
                  <section key={unit.unitNumber} className="p-6">
                    <h2 className="font-heading text-base font-semibold text-[#0F172A] mb-3">
                      Unit {unit.unitNumber}. {unit.unitTitle}
                    </h2>
                    <ul className="space-y-2.5">
                      {unitTopics.map((topic, idx) => (
                        <li
                          key={topic.topicId}
                          className="flex items-center justify-between gap-4 text-sm text-[#475569]"
                        >
                          <span className="truncate">
                            <span className="tabular-nums text-[#94A3B8] mr-2">{idx + 1}.</span>
                            <span className="text-[#0F172A]">{topic.title}</span>
                          </span>
                          <span className="text-xs text-[#64748B] whitespace-nowrap shrink-0 tabular-nums">
                            {getTopicTimelineMeta(topic, playlist.defaultMode).label}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
