import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  BookOpen,
  LogOut,
  Menu,
  PanelLeftOpen,
  Plus,
  Settings,
  X,
} from 'lucide-react';
import { auth, testConnection } from './lib/firebase';
import {
  cloneSharedPlaylistToUser,
  createPlaylistWithShare,
  deleteUserPlaylist,
  fetchUserPlaylists,
  fetchUserProfile,
  fetchVideoStatsWithUserVote,
  lookupSyllabusCache,
  lookupTopicCache,
  reportWrongLanguageFlag,
  saveSyllabusCache,
  saveTopicCacheEntry,
  saveUserProfile,
  submitCommunityVote,
  updatePlaylistMode,
  updatePlaylistProgress,
  updateTopicCacheTimestamps,
} from './lib/firestoreService';
import {
  buildSyllabusCacheKey,
  buildTopicCacheKey,
  makeTopicId,
  normalizeText,
  resolveTopicPlayback,
} from './utils/studyLogic';
import type {
  ApiHealthStatus,
  PlaylistRecord,
  PlaylistTopicItem,
  StudyMode,
  SyllabusStructure,
  ToastMessage,
  TopicCacheEntry,
  UserProfile,
  VideoTimestampInfo,
  VideoVoteAggregate,
} from './types';
import { AuthView } from './components/AuthView';
import { OnboardingModal } from './components/OnboardingModal';
import { CreatePlaylistModal } from './components/CreatePlaylistModal';
import { SharePlaylistModal } from './components/SharePlaylistModal';
import { SharePreviewPage } from './components/SharePreviewPage';
import { SyllabusSidebar } from './components/SyllabusSidebar';
import { VideoPlayerStage } from './components/VideoPlayerStage';
import { AiRevisionPanel } from './components/AiRevisionPanel';
import { ToastStack } from './components/ToastStack';

function getShareIdFromPath(): string | null {
  const match = window.location.pathname.match(/^\/share\/([a-zA-Z0-9_-]+)$/);
  return match ? match[1] : null;
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [showProfileSettings, setShowProfileSettings] = useState(false);

  const [shareRouteId, setShareRouteId] = useState<string | null>(() => getShareIdFromPath());
  const [apiHealth, setApiHealth] = useState<ApiHealthStatus>({
    geminiConfigured: true,
    youtubeConfigured: true,
    modelName: 'gemini-3.5-flash-lite',
  });

  const [playlists, setPlaylists] = useState<PlaylistRecord[]>([]);
  const [activePlaylistId, setActivePlaylistId] = useState<string>('');
  const [activeTopicId, setActiveTopicId] = useState<string>('');
  const [studyMode, setStudyMode] = useState<StudyMode>('long-form');
  const [forceLongForm, setForceLongForm] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [shareModalTarget, setShareModalTarget] = useState<{
    playlist: PlaylistRecord;
    isNew: boolean;
  } | null>(null);
  const [votesByVideoId, setVotesByVideoId] = useState<Record<string, VideoVoteAggregate>>({});
  const [flaggedVideoIdsByTopic, setFlaggedVideoIdsByTopic] = useState<Record<string, string[]>>({});
  const [selectedVideoIdByTopic, setSelectedVideoIdByTopic] = useState<Record<string, string>>({});
  const [resolvingTimestamps, setResolvingTimestamps] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback((type: ToastMessage['type'], text: string) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Boot connection check & API key health check
  useEffect(() => {
    void testConnection();
    void fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) setApiHealth(data);
      })
      .catch(() => {});

    const onPopState = () => setShareRouteId(getShareIdFromPath());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!showCreateModal) return;
    void fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) setApiHealth(data);
      })
      .catch(() => {});
  }, [showCreateModal]);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        setProfile(null);
        setShowOnboarding(false);
        setPlaylists([]);
        setAuthReady(true);
        return;
      }

      setLoadingWorkspace(true);
      try {
        const existingProfile = await fetchUserProfile(nextUser.uid);
        if (!existingProfile || !existingProfile.onboardingComplete) {
          setProfile(existingProfile);
          setShowOnboarding(true);
        } else {
          setProfile(existingProfile);
          setShowOnboarding(false);
        }

        const userLists = await fetchUserPlaylists(nextUser.uid);
        setPlaylists(userLists);
        if (userLists.length > 0) {
          setActivePlaylistId(userLists[0].id);
          setStudyMode(userLists[0].defaultMode);
          setActiveTopicId(userLists[0].topics[0]?.topicId || '');
        }
      } catch (err) {
        console.warn('Workspace load warning:', err);
      } finally {
        setLoadingWorkspace(false);
        setAuthReady(true);
      }
    });
    return unsub;
  }, []);

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === activePlaylistId) || playlists[0] || null,
    [playlists, activePlaylistId]
  );

  const activeTopic = useMemo(() => {
    if (!activePlaylist) return null;
    return activePlaylist.topics.find((t) => t.topicId === activeTopicId) || activePlaylist.topics[0] || null;
  }, [activePlaylist, activeTopicId]);

  const activeTopicIndex = activePlaylist && activeTopic
    ? activePlaylist.topics.findIndex((t) => t.topicId === activeTopic.topicId)
    : -1;

  // Fetch community vote aggregate when active topic changes
  useEffect(() => {
    if (!activeTopic) return;
    const candidateIds = Array.from(
      new Set(
        [
          activeTopic.shortVideo?.videoId,
          activeTopic.under5MinVideo?.videoId,
          activeTopic.longFormVideo?.videoId,
          ...activeTopic.backupVideos.map((b) => b.videoId),
        ].filter((id): id is string => Boolean(id))
      )
    );

    let alive = true;
    void Promise.all(candidateIds.map((id) => fetchVideoStatsWithUserVote(id, user?.uid))).then((results) => {
      if (!alive) return;
      setVotesByVideoId((prev) => {
        const next = { ...prev };
        for (const item of results) {
          next[item.videoId] = item;
        }
        return next;
      });
    });
    return () => {
      alive = false;
    };
  }, [activeTopic?.topicId, user?.uid]);

  // Lazy-resolve precision timestamps for long-form lectures lacking cached timestampSource
  useEffect(() => {
    if (!activeTopic) {
      setResolvingTimestamps(false);
      return;
    }

    const excluded = flaggedVideoIdsByTopic[activeTopic.topicId] || [];
    const selectedVid = selectedVideoIdByTopic[activeTopic.topicId] || null;
    const playback = resolveTopicPlayback(
      activeTopic,
      studyMode,
      votesByVideoId,
      forceLongForm,
      excluded,
      selectedVid
    );
    const shouldResolve =
      playback.activeTier === 'long-form' &&
      Boolean(activeTopic.longFormVideo) &&
      !activeTopic.timestampSource;

    if (!shouldResolve || !activeTopic.longFormVideo) {
      setResolvingTimestamps(false);
      return;
    }

    let cancelled = false;
    const targetCacheKey = activeTopic.cacheKey;
    const targetTopicId = activeTopic.topicId;
    const targetVideo = activeTopic.longFormVideo;
    const targetTitle = activeTopic.title;
    const targetSubject = activePlaylist?.subjectTitle || '';

    const applyTimestampsLocally = (info: VideoTimestampInfo) => {
      setPlaylists((prev) =>
        prev.map((pl) => ({
          ...pl,
          topics: pl.topics.map((t) =>
            t.cacheKey === targetCacheKey || t.topicId === targetTopicId
              ? {
                  ...t,
                  startSeconds: info.startSeconds,
                  endSeconds: info.endSeconds,
                  timestampSource: info.timestampSource,
                  ...(info.timestampSummary ? { timestampSummary: info.timestampSummary } : {}),
                }
              : t
          ),
        }))
      );
    };

    setResolvingTimestamps(true);

    void (async () => {
      try {
        if (user) {
          const cached = await lookupTopicCache(targetCacheKey);
          if (cancelled) return;
          if (cached?.timestampSource) {
            applyTimestampsLocally({
              startSeconds: cached.startSeconds ?? 0,
              endSeconds: cached.endSeconds ?? null,
              timestampSource: cached.timestampSource,
              timestampSummary: cached.timestampSummary,
            });
            return;
          }
        }

        const res = await fetch('/api/youtube/timestamps', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            videoId: targetVideo.videoId,
            topicTitle: targetTitle,
            subjectTitle: targetSubject,
            durationSeconds: targetVideo.durationSeconds,
            cachedTimestampSource: activeTopic.timestampSource || '',
          }),
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (cancelled || !data?.timestamps) return;

        const info: VideoTimestampInfo = {
          startSeconds: Number(data.timestamps.startSeconds || 0),
          endSeconds:
            typeof data.timestamps.endSeconds === 'number' ? data.timestamps.endSeconds : null,
          timestampSource: data.timestamps.timestampSource || 'full',
          ...(data.timestamps.timestampSummary
            ? { timestampSummary: String(data.timestamps.timestampSummary) }
            : {}),
        };

        console.info('[timestamps]', {
          videoId: targetVideo.videoId,
          topicTitle: targetTitle,
          timestampSource: info.timestampSource,
          startSeconds: info.startSeconds,
          endSeconds: info.endSeconds,
          debugReason: data.debugReason || data.timestamps?.debugReason,
        });

        applyTimestampsLocally(info);
        if (user) {
          await updateTopicCacheTimestamps(targetCacheKey, info);
        }
      } catch {
        // Non-blocking fallback: video continues playing from 0:00
      } finally {
        if (!cancelled) setResolvingTimestamps(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    activeTopic?.topicId,
    activeTopic?.cacheKey,
    activeTopic?.timestampSource,
    activeTopic?.longFormVideo?.videoId,
    studyMode,
    forceLongForm,
    activePlaylist?.subjectTitle,
    user?.uid,
  ]);

  const handleSaveProfile = async (data: {
    displayName: string;
    branch: string;
    customBranch?: string;
    year: string;
    semester: string;
    languages: string[];
  }) => {
    if (!user) return;
    const isNew = !profile;
    const saved = await saveUserProfile(
      user.uid,
      {
        displayName: data.displayName,
        email: user.email || '',
        branch: data.branch,
        customBranch: data.customBranch,
        year: data.year,
        semester: data.semester,
        languages: data.languages,
        onboardingComplete: true,
      },
      isNew
    );
    setProfile(saved);
    setShowOnboarding(false);
    setShowProfileSettings(false);
    notify('success', isNew ? 'Study profile saved!' : 'Profile preferences updated.');
  };

  const handleGeneratePlaylist = async (
    syllabus: SyllabusStructure,
    language: string,
    mode: StudyMode,
    onProgress: (label: string, current: number, total: number) => void
  ) => {
    const flatItems: Array<{ unitNumber: number; unitTitle: string; title: string; idx: number }> = [];
    syllabus.units.forEach((unit) => {
      unit.topics.forEach((t, idx) => {
        flatItems.push({ unitNumber: unit.unitNumber, unitTitle: unit.unitTitle, title: t, idx });
      });
    });

    if (flatItems.length === 0) {
      throw new Error('Add at least one study topic.');
    }

    const total = flatItems.length;
    const preferredLanguages = [language];
    const syllabusHash = buildSyllabusCacheKey(syllabus, preferredLanguages);
    let cacheHitCount = 0;

    if (user) {
      onProgress('Checking shared syllabus cache...', 0, total);
      await lookupSyllabusCache(syllabusHash);
    }

    const curatedTopics: PlaylistTopicItem[] = [];
    const topicCacheKeys: string[] = [];

    for (let i = 0; i < flatItems.length; i += 1) {
      const item = flatItems[i];
      const cacheKey = buildTopicCacheKey(item.title, preferredLanguages);
      topicCacheKeys.push(cacheKey);
      onProgress(`Checking cache for "${item.title}"...`, i, total);

      let entry: TopicCacheEntry | null = null;

      if (user) {
        entry = await lookupTopicCache(cacheKey);
        if (entry) {
          cacheHitCount += 1;
          // Re-run timestamp extraction if cached entry is stale / missing timestampSource
          if (!entry.timestampSource && entry.longFormVideo) {
            try {
              onProgress(`Finding concept timestamp for "${item.title}"...`, i, total);
              const tsRes = await fetch('/api/youtube/timestamps', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  videoId: entry.longFormVideo.videoId,
                  topicTitle: item.title,
                  subjectTitle: syllabus.subjectTitle,
                  durationSeconds: entry.longFormVideo.durationSeconds,
                  cachedTimestampSource: '',
                }),
              });
              if (tsRes.ok) {
                const tsData = await tsRes.json();
                if (tsData?.timestamps) {
                  const info: VideoTimestampInfo = {
                    startSeconds: Number(tsData.timestamps.startSeconds || 0),
                    endSeconds:
                      typeof tsData.timestamps.endSeconds === 'number'
                        ? tsData.timestamps.endSeconds
                        : null,
                    timestampSource: tsData.timestamps.timestampSource || 'full',
                    ...(tsData.timestamps.timestampSummary
                      ? { timestampSummary: String(tsData.timestamps.timestampSummary) }
                      : {}),
                  };
                  entry = {
                    ...entry,
                    startSeconds: info.startSeconds,
                    endSeconds: info.endSeconds,
                    timestampSource: info.timestampSource,
                    ...(info.timestampSummary ? { timestampSummary: info.timestampSummary } : {}),
                  };
                  await updateTopicCacheTimestamps(entry.cacheKey, info);
                }
              }
            } catch {
              // Non-blocking fallback: continue with cached video
            }
          }
        }
      }

      if (!entry) {
        onProgress(`Curating lectures for "${item.title}"...`, i, total);
        if (!apiHealth.youtubeConfigured) {
          // Graceful fallback so users can still build their structured syllabus playlist
          entry = {
            cacheKey,
            normalizedTopic: normalizeText(item.title),
            language,
            displayTopic: item.title,
            isDerivationHeavy: false,
            shortVideo: null,
            under5MinVideo: null,
            longFormVideo: null,
            backupVideos: [],
            cheatCard: {
              keyFormula: `Core principles of ${item.title}`,
              intuitionPoints: [
                'Configure YOUTUBE_API_KEY in Settings > Secrets to attach live lectures automatically.',
                'Use the AI Study Tools tab to generate flashcards, summaries, and mind maps.',
                'Review solved university questions for this syllabus unit.',
              ],
            },
            source: 'curated-fallback',
            updatedAtMs: Date.now(),
          };
        } else {
          const res = await fetch('/api/youtube/curate-topic', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              topic: item.title,
              language,
              preferredLanguages,
              studyMode: mode,
              subjectTitle: syllabus.subjectTitle,
            }),
          });
          const data = await res.json();
          if (!res.ok) {
            if (res.status === 429) {
              throw new Error(data.message || 'YouTube API daily quota exceeded. Try again later or clone a shared playlist.');
            }
            entry = {
              cacheKey,
              normalizedTopic: normalizeText(item.title),
              language,
              displayTopic: item.title,
              isDerivationHeavy: false,
              shortVideo: null,
              under5MinVideo: null,
              longFormVideo: null,
              backupVideos: [],
              cheatCard: {
                keyFormula: `Core principles of ${item.title}`,
                intuitionPoints: [
                  'Break down definitions and key constraints.',
                  'Trace one worked example step by step.',
                  'Summarize common exam mistakes to avoid.',
                ],
              },
              source: 'curated-fallback',
              updatedAtMs: Date.now(),
            };
          } else {
            entry = data.entry as TopicCacheEntry;
            if (user && entry) {
              await saveTopicCacheEntry(entry, user.uid);
            }
          }
        }
      }

      curatedTopics.push({
        topicId: makeTopicId(item.unitNumber, item.idx, item.title),
        unitNumber: item.unitNumber,
        unitTitle: item.unitTitle,
        title: item.title,
        cacheKey: entry.cacheKey,
        language,
        preferredLanguages: entry.preferredLanguages || preferredLanguages,
        ...(entry.detectedLanguage ? { detectedLanguage: entry.detectedLanguage } : {}),
        ...(entry.languageMatch ? { languageMatch: entry.languageMatch } : {}),
        isDerivationHeavy: entry.isDerivationHeavy,
        shortVideo: entry.shortVideo,
        under5MinVideo: entry.under5MinVideo,
        longFormVideo: entry.longFormVideo,
        backupVideos: entry.backupVideos || [],
        cheatCard: entry.cheatCard,
        ...(typeof entry.startSeconds === 'number' ? { startSeconds: entry.startSeconds } : {}),
        ...(entry.endSeconds === null || typeof entry.endSeconds === 'number'
          ? { endSeconds: entry.endSeconds }
          : {}),
        ...(entry.timestampSource ? { timestampSource: entry.timestampSource } : {}),
        ...(entry.timestampSummary ? { timestampSummary: entry.timestampSummary } : {}),
        completed: false,
      });

      onProgress(`Prepared ${i + 1} of ${total} topics`, i + 1, total);
    }

    if (!user) {
      throw new Error('Please sign in to create and save playlists.');
    }

    await saveSyllabusCache(syllabus, language, topicCacheKeys, user.uid);
    const created = await createPlaylistWithShare(
      user.uid,
      profile?.displayName || user.displayName || 'Student',
      syllabus,
      language,
      mode,
      curatedTopics
    );

    setPlaylists((prev) => [created, ...prev]);
    setActivePlaylistId(created.id);
    setActiveTopicId(created.topics[0]?.topicId || '');
    setStudyMode(mode);
    setForceLongForm(false);
    setShowCreateModal(false);
    setShareModalTarget({ playlist: created, isNew: true });

    if (cacheHitCount > 0) {
      notify('success', `Playlist created! ${cacheHitCount} topic${cacheHitCount > 1 ? 's' : ''} loaded instantaneously from cache.`);
    } else {
      notify('success', 'Playlist created and ready to share!');
    }
  };

  const handleToggleComplete = async (topicId: string) => {
    if (!activePlaylist) return;
    const isCurrentlyDone = activePlaylist.completedTopicIds.includes(topicId);
    const nextIds = isCurrentlyDone
      ? activePlaylist.completedTopicIds.filter((id) => id !== topicId)
      : [...activePlaylist.completedTopicIds, topicId];

    setPlaylists((prev) =>
      prev.map((pl) =>
        pl.id === activePlaylist.id
          ? { ...pl, completedTopicIds: nextIds, completedCount: nextIds.length }
          : pl
      )
    );

    if (user) {
      try {
        await updatePlaylistProgress(activePlaylist.id, nextIds);
      } catch {
        notify('error', 'Could not save topic progress. Please check your connection.');
      }
    }
  };

  const handleChangeMode = async (mode: StudyMode) => {
    setStudyMode(mode);
    setForceLongForm(false);
    if (!activePlaylist) return;
    setPlaylists((prev) =>
      prev.map((pl) => (pl.id === activePlaylist.id ? { ...pl, defaultMode: mode } : pl))
    );
    if (user) {
      try {
        await updatePlaylistMode(activePlaylist.id, mode);
      } catch {
        // Non-blocking preference sync
      }
    }
  };

  const handleVote = async (videoId: string, vote: 'like' | 'dislike') => {
    const existingStats = votesByVideoId[videoId] || {
      videoId,
      likes: 0,
      dislikes: 0,
      userVote: null,
    };

    if (!user) {
      notify('info', 'Please sign in to rate lectures.');
      return;
    }

    try {
      const updated = await submitCommunityVote(videoId, user.uid, vote, existingStats.userVote, {
        likes: existingStats.likes,
        dislikes: existingStats.dislikes,
      });
      setVotesByVideoId((prev) => ({ ...prev, [videoId]: updated }));
      notify('success', updated.userVote ? 'Thanks for rating this lecture!' : 'Vote removed.');
    } catch {
      notify('error', 'Could not record your vote right now.');
    }
  };

  const handleReportWrongLanguage = async (videoId: string, detectedLanguage?: string) => {
    if (!activeTopic) return;
    const prevExcluded = flaggedVideoIdsByTopic[activeTopic.topicId] || [];
    const nextExcluded = prevExcluded.includes(videoId) ? prevExcluded : [...prevExcluded, videoId];
    setFlaggedVideoIdsByTopic((prev) => ({
      ...prev,
      [activeTopic.topicId]: nextExcluded,
    }));
    if (selectedVideoIdByTopic[activeTopic.topicId] === videoId) {
      setSelectedVideoIdByTopic((prev) => {
        const next = { ...prev };
        delete next[activeTopic.topicId];
        return next;
      });
    }

    const nextPlayback = resolveTopicPlayback(
      activeTopic,
      studyMode,
      votesByVideoId,
      forceLongForm,
      nextExcluded
    );

    if (nextPlayback.video) {
      notify('info', 'Flagged wrong language. Switched to the next backup video.');
    } else {
      notify('info', 'Flagged wrong language. No more cached backup videos for this topic.');
    }

    if (user) {
      try {
        await reportWrongLanguageFlag(
          activeTopic.cacheKey,
          videoId,
          user.uid,
          activeTopic.preferredLanguages || [activeTopic.language],
          detectedLanguage
        );
      } catch {
        notify('error', 'Switched backup locally, but could not save the language report.');
      }
    }
  };

  const handlePinTopicStart = async (startSeconds: number) => {
    if (!activeTopic) return;
    if (!user) {
      notify('info', 'Please sign in to pin a topic start time.');
      throw new Error('Authentication required');
    }
    const info: VideoTimestampInfo = {
      startSeconds,
      endSeconds: null,
      timestampSource: 'community',
    };
    await updateTopicCacheTimestamps(activeTopic.cacheKey, info);
    setPlaylists((prev) =>
      prev.map((pl) => ({
        ...pl,
        topics: pl.topics.map((t) =>
          t.cacheKey === activeTopic.cacheKey || t.topicId === activeTopic.topicId
            ? {
                ...t,
                startSeconds: info.startSeconds,
                endSeconds: null,
                timestampSource: 'community',
              }
            : t
        ),
      }))
    );
    notify('success', 'Topic start time pinned for future students.');
  };

  const handleDeleteActivePlaylist = async () => {
    if (!activePlaylist || !user) return;
    const toDelete = activePlaylist.id;
    try {
      await deleteUserPlaylist(toDelete);
      const remaining = playlists.filter((p) => p.id !== toDelete);
      setPlaylists(remaining);
      setActivePlaylistId(remaining[0]?.id || '');
      setActiveTopicId(remaining[0]?.topics[0]?.topicId || '');
      notify('info', `Removed "${activePlaylist.subjectTitle}".`);
    } catch {
      notify('error', 'Could not delete playlist.');
    }
  };

  const handleCloneShared = async (shared: PlaylistRecord) => {
    if (!user) return;
    const cloned = await cloneSharedPlaylistToUser(
      shared,
      user.uid,
      profile?.displayName || user.displayName || 'Student'
    );
    setPlaylists((prev) => [cloned, ...prev]);
    setActivePlaylistId(cloned.id);
    setActiveTopicId(cloned.topics[0]?.topicId || '');
    setStudyMode(cloned.defaultMode);
    window.history.pushState({}, '', '/');
    setShareRouteId(null);
    notify('success', `Cloned "${cloned.subjectTitle}" to your dashboard with 0 YouTube API calls.`);
  };

  const handleSignOut = async () => {
    try {
      await signOut(auth);
      notify('info', 'Signed out cleanly.');
    } catch {
      notify('error', 'Could not sign out.');
    }
  };

  // Dedicated /share/{playlistId} view
  if (shareRouteId) {
    return (
      <>
        <SharePreviewPage
          playlistId={shareRouteId}
          isSignedIn={Boolean(user)}
          onClone={handleCloneShared}
          onSignInPrompt={() => {
            window.history.pushState({}, '', '/');
            setShareRouteId(null);
          }}
          onBackHome={() => {
            window.history.pushState({}, '', '/');
            setShareRouteId(null);
          }}
        />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (!authReady || loadingWorkspace) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
        <div className="text-center space-y-3">
          <BookOpen className="w-7 h-7 text-[#4338CA] mx-auto animate-pulse" />
          <p className="text-sm font-medium text-[#475569]">Preparing your study workspace...</p>
        </div>
      </div>
    );
  }

  // Auth Entry Screen when signed out
  if (!user) {
    return (
      <>
        <AuthView onNotify={notify} />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const activeExcludedVideoIds = activeTopic ? flaggedVideoIdsByTopic[activeTopic.topicId] || [] : [];
  const activeSelectedVideoId = activeTopic ? selectedVideoIdByTopic[activeTopic.topicId] || null : null;
  const activePlayback = activeTopic
    ? resolveTopicPlayback(
        activeTopic,
        studyMode,
        votesByVideoId,
        forceLongForm,
        activeExcludedVideoIds,
        activeSelectedVideoId
      )
    : null;

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      {/* Clean 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 w-full h-15 bg-white border-b border-[#E2E8F0]">
        <div className="h-full px-4 sm:px-6 flex items-center justify-between gap-4">
          {/* Zone 1: Brand Wordmark (+ mobile syllabus toggle) */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open syllabus navigation"
              className="lg:hidden p-2 -ml-2 text-[#475569] hover:text-[#0F172A] rounded-lg cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <a
              href="/"
              className="font-heading text-lg font-bold text-[#0F172A] whitespace-nowrap shrink-0 flex items-center gap-2"
            >
              <BookOpen className="w-5 h-5 text-[#4338CA]" />
              SyllabiStream
            </a>
          </div>

          {/* Zone 2: Minimal Single-Line Navigation Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#475569]">
            {activePlaylist && (
              <button
                type="button"
                onClick={() => setShareModalTarget({ playlist: activePlaylist, isNew: false })}
                className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Share Playlist
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowProfileSettings(true)}
              className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
            >
              <Settings className="w-3.5 h-3.5" />
              Profile
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#4338CA] hover:bg-[#3730A3] text-white text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add Syllabus
            </button>
          </div>
        </div>
      </header>

      {/* Main 3-Column Academic Workspace */}
      <div className="flex-1 flex min-h-0">
        {/* Desktop Collapsible Left Syllabus Sidebar */}
        {sidebarOpen ? (
          <div className="hidden lg:block w-80 shrink-0 h-[calc(100vh-3.75rem)] sticky top-15">
            <SyllabusSidebar
              playlists={playlists}
              activePlaylist={activePlaylist}
              activeTopicId={activeTopic?.topicId || ''}
              studyMode={studyMode}
              votesByVideoId={votesByVideoId}
              onSelectPlaylist={(id) => {
                setActivePlaylistId(id);
                const found = playlists.find((p) => p.id === id);
                if (found) {
                  setActiveTopicId(found.topics[0]?.topicId || '');
                  setStudyMode(found.defaultMode);
                  setForceLongForm(false);
                }
              }}
              onSelectTopic={(t) => {
                setActiveTopicId(t.topicId);
                setForceLongForm(false);
              }}
              onToggleComplete={(id) => void handleToggleComplete(id)}
              onOpenCreate={() => setShowCreateModal(true)}
              onShareActive={() => {
                if (activePlaylist) setShareModalTarget({ playlist: activePlaylist, isNew: false });
              }}
              onDeleteActive={() => void handleDeleteActivePlaylist()}
              onCollapse={() => setSidebarOpen(false)}
            />
          </div>
        ) : (
          <div className="hidden lg:flex flex-col items-center py-4 px-2 bg-white border-r border-[#E2E8F0] sticky top-15 h-[calc(100vh-3.75rem)]">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Expand syllabus sidebar"
              title="Expand syllabus"
              className="p-2 text-[#475569] hover:text-[#4338CA] hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="w-5 h-5" />
            </button>
          </div>
        )}

        {/* Mobile Syllabus Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div
              className="fixed inset-0 bg-[#0F172A]/40"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <div className="relative w-80 max-w-[85vw] h-full bg-white shadow-xl flex flex-col">
              <div className="flex items-center justify-between px-4 py-3 border-b border-[#E2E8F0]">
                <span className="font-heading text-sm font-bold text-[#0F172A]">Syllabus & Account</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close syllabus drawer"
                  className="p-1.5 text-[#475569] rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0">
                <SyllabusSidebar
                  playlists={playlists}
                  activePlaylist={activePlaylist}
                  activeTopicId={activeTopic?.topicId || ''}
                  studyMode={studyMode}
                  votesByVideoId={votesByVideoId}
                  onSelectPlaylist={(id) => {
                    setActivePlaylistId(id);
                    const found = playlists.find((p) => p.id === id);
                    if (found) {
                      setActiveTopicId(found.topics[0]?.topicId || '');
                      setStudyMode(found.defaultMode);
                      setForceLongForm(false);
                    }
                    setMobileMenuOpen(false);
                  }}
                  onSelectTopic={(t) => {
                    setActiveTopicId(t.topicId);
                    setForceLongForm(false);
                    setMobileMenuOpen(false);
                  }}
                  onToggleComplete={(id) => void handleToggleComplete(id)}
                  onOpenCreate={() => {
                    setMobileMenuOpen(false);
                    setShowCreateModal(true);
                  }}
                  onShareActive={() => {
                    setMobileMenuOpen(false);
                    if (activePlaylist) setShareModalTarget({ playlist: activePlaylist, isNew: false });
                  }}
                  onDeleteActive={() => void handleDeleteActivePlaylist()}
                  onCollapse={() => setMobileMenuOpen(false)}
                />
              </div>
            </div>
          </div>
        )}

        {/* Center Video Stage + Right AI Study Tools */}
        <main className="flex-1 min-w-0 p-4 sm:p-6">
          <div className="max-w-[1440px] mx-auto grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            <div className="xl:col-span-8 min-w-0">
              <VideoPlayerStage
                subjectTitle={activePlaylist?.subjectTitle || 'Study Workspace'}
                topic={activeTopic}
                studyMode={studyMode}
                forceLongForm={forceLongForm}
                isCompleted={Boolean(activeTopic && activePlaylist?.completedTopicIds.includes(activeTopic.topicId))}
                hasNextTopic={Boolean(activePlaylist && activeTopicIndex >= 0 && activeTopicIndex < activePlaylist.topics.length - 1)}
                resolvingTimestamps={resolvingTimestamps}
                votesByVideoId={votesByVideoId}
                excludedVideoIds={activeExcludedVideoIds}
                selectedVideoId={activeSelectedVideoId}
                onChangeMode={(m) => void handleChangeMode(m)}
                onForceLongForm={setForceLongForm}
                onToggleComplete={() => {
                  if (activeTopic) void handleToggleComplete(activeTopic.topicId);
                }}
                onNextTopic={() => {
                  if (activePlaylist && activeTopicIndex >= 0 && activeTopicIndex < activePlaylist.topics.length - 1) {
                    setActiveTopicId(activePlaylist.topics[activeTopicIndex + 1].topicId);
                    setForceLongForm(false);
                  }
                }}
                onVote={(vid, v) => void handleVote(vid, v)}
                onReportWrongLanguage={(vid, lang) => void handleReportWrongLanguage(vid, lang)}
                onSelectSwapVideo={(vid) => {
                  if (!activeTopic) return;
                  setSelectedVideoIdByTopic((prev) => ({ ...prev, [activeTopic.topicId]: vid }));
                  notify('info', 'Switched video instantly from Top 5 cache.');
                }}
                onPinTopicStart={handlePinTopicStart}
                onOpenCreate={() => setShowCreateModal(true)}
              />
            </div>

            <div className="xl:col-span-4 xl:sticky xl:top-[5.25rem] xl:h-[calc(100vh-6.75rem)] min-h-[460px]">
              <AiRevisionPanel
                subjectTitle={activePlaylist?.subjectTitle || ''}
                topic={activeTopic}
                activeVideoId={activePlayback?.video?.videoId || ''}
                activeVideoTitle={activePlayback?.video?.title || activeTopic?.title || ''}
                language={activePlaylist?.language || profile?.languages?.[0] || 'English'}
                uid={user.uid}
                apiHealth={apiHealth}
                onNotify={notify}
              />
            </div>
          </div>
        </main>
      </div>

      {/* Onboarding Modal (First-Time Users) */}
      {user && showOnboarding && (
        <OnboardingModal
          mode="onboarding"
          initialProfile={{
            displayName: user.displayName || '',
            email: user.email || '',
          }}
          onSave={handleSaveProfile}
        />
      )}

      {/* Profile Settings Modal */}
      {user && showProfileSettings && profile && (
        <OnboardingModal
          mode="settings"
          initialProfile={profile}
          onSave={handleSaveProfile}
          onClose={() => setShowProfileSettings(false)}
        />
      )}

      {/* Create Subject Playlist Modal */}
      {showCreateModal && (
        <CreatePlaylistModal
          defaultLanguages={profile?.languages?.length ? profile.languages : ['English']}
          apiHealth={apiHealth}
          onClose={() => setShowCreateModal(false)}
          onGenerate={handleGeneratePlaylist}
        />
      )}

      {/* Share With Your Friends Modal */}
      {shareModalTarget && (
        <SharePlaylistModal
          playlist={shareModalTarget.playlist}
          isNewlyCreated={shareModalTarget.isNew}
          onClose={() => setShareModalTarget(null)}
        />
      )}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
