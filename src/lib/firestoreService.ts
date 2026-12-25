import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  FlashcardItem,
  FlowchartDiagram,
  LanguageMatchStatus,
  MindMapDiagram,
  MindMapNode,
  PlaylistRecord,
  PlaylistTopicItem,
  RevisionCacheRecord,
  StudyMode,
  SummaryContent,
  SyllabusStructure,
  TimestampSource,
  TopicCacheEntry,
  UserProfile,
  VideoTimestampInfo,
  VideoVoteAggregate,
} from '../types';
import {
  buildSyllabusCacheKey,
  buildTopicCacheKey,
  makeTopicId,
  normalizePreferredLanguages,
  normalizeText,
} from '../utils/studyLogic';

export async function fetchUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return snap.data() as UserProfile;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveUserProfile(
  uid: string,
  profile: Omit<UserProfile, 'uid' | 'createdAt' | 'updatedAt'>,
  isNew: boolean
): Promise<UserProfile> {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    if (isNew) {
      await setDoc(ref, {
        uid,
        displayName: profile.displayName.slice(0, 120),
        email: profile.email.slice(0, 200),
        branch: profile.branch.slice(0, 80),
        ...(profile.customBranch ? { customBranch: profile.customBranch.slice(0, 100) } : {}),
        year: profile.year.slice(0, 40),
        semester: profile.semester.slice(0, 40),
        languages: profile.languages.slice(0, 6),
        onboardingComplete: profile.onboardingComplete,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName: profile.displayName.slice(0, 120),
        branch: profile.branch.slice(0, 80),
        ...(profile.customBranch ? { customBranch: profile.customBranch.slice(0, 100) } : { customBranch: '' }),
        year: profile.year.slice(0, 40),
        semester: profile.semester.slice(0, 40),
        languages: profile.languages.slice(0, 6),
        onboardingComplete: profile.onboardingComplete,
        updatedAt: serverTimestamp(),
      });
    }
    return { uid, ...profile };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchUserPlaylists(uid: string): Promise<PlaylistRecord[]> {
  const path = 'playlists';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(30));
    const snap = await getDocs(q);
    const results: PlaylistRecord[] = [];
    snap.forEach((d) => {
      const data = d.data();
      results.push({
        id: d.id,
        ownerId: data.ownerId,
        ownerName: data.ownerName,
        subjectTitle: data.subjectTitle,
        syllabusHash: data.syllabusHash,
        language: data.language,
        defaultMode: data.defaultMode as StudyMode,
        totalTopics: Number(data.totalTopics || 0),
        completedCount: Number(data.completedCount || 0),
        completedTopicIds: Array.isArray(data.completedTopicIds) ? data.completedTopicIds : [],
        units: Array.isArray(data.units) ? data.units : [],
        topics: Array.isArray(data.topics) ? data.topics : [],
        isPublicShare: Boolean(data.isPublicShare),
        clonedFromPlaylistId: data.clonedFromPlaylistId,
        createdAtMs: data.createdAt?.toMillis?.() ?? Date.now(),
        updatedAtMs: data.updatedAt?.toMillis?.() ?? Date.now(),
      });
    });
    return results.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function lookupTopicCache(cacheKey: string): Promise<TopicCacheEntry | null> {
  try {
    const snap = await getDoc(doc(db, 'topicCache', cacheKey));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      cacheKey: data.cacheKey,
      normalizedTopic: data.normalizedTopic,
      language: data.language,
      displayTopic: data.displayTopic,
      isDerivationHeavy: Boolean(data.isDerivationHeavy),
      shortVideo: data.shortVideo || null,
      under5MinVideo: data.under5MinVideo || null,
      longFormVideo: data.longFormVideo || null,
      backupVideos: Array.isArray(data.backupVideos) ? data.backupVideos : [],
      cheatCard: data.cheatCard,
      ...(typeof data.startSeconds === 'number' ? { startSeconds: data.startSeconds } : {}),
      ...(data.endSeconds === null || typeof data.endSeconds === 'number' ? { endSeconds: data.endSeconds } : {}),
      ...(typeof data.timestampSource === 'string'
        ? { timestampSource: data.timestampSource as TimestampSource }
        : {}),
      ...(typeof data.timestampSummary === 'string' ? { timestampSummary: data.timestampSummary } : {}),
      ...(Array.isArray(data.preferredLanguages) ? { preferredLanguages: data.preferredLanguages } : {}),
      ...(typeof data.detectedLanguage === 'string' ? { detectedLanguage: data.detectedLanguage } : {}),
      ...(typeof data.languageMatch === 'string'
        ? { languageMatch: data.languageMatch as LanguageMatchStatus }
        : {}),
      source: 'cache',
      updatedAtMs: data.updatedAt?.toMillis?.() ?? Date.now(),
    };
  } catch {
    return null;
  }
}

export async function saveTopicCacheEntry(entry: TopicCacheEntry, uid: string): Promise<void> {
  const path = `topicCache/${entry.cacheKey}`;
  try {
    const startSecs =
      typeof entry.startSeconds === 'number' && Number.isFinite(entry.startSeconds) && entry.startSeconds >= 0
        ? Math.min(86400, Math.floor(entry.startSeconds))
        : 0;
    const endSecs =
      typeof entry.endSeconds === 'number' && Number.isFinite(entry.endSeconds) && entry.endSeconds > startSecs
        ? Math.min(86400, Math.floor(entry.endSeconds))
        : null;
    await setDoc(doc(db, 'topicCache', entry.cacheKey), {
      cacheKey: entry.cacheKey,
      normalizedTopic: entry.normalizedTopic.slice(0, 120),
      language: entry.language.slice(0, 60),
      displayTopic: entry.displayTopic.slice(0, 240),
      isDerivationHeavy: entry.isDerivationHeavy,
      ...(entry.shortVideo ? { shortVideo: entry.shortVideo } : {}),
      ...(entry.under5MinVideo ? { under5MinVideo: entry.under5MinVideo } : {}),
      ...(entry.longFormVideo ? { longFormVideo: entry.longFormVideo } : {}),
      backupVideos: entry.backupVideos.slice(0, 5),
      cheatCard: entry.cheatCard,
      startSeconds: startSecs,
      endSeconds: endSecs,
      timestampSource: entry.timestampSource || 'full',
      ...(entry.timestampSummary ? { timestampSummary: entry.timestampSummary.slice(0, 200) } : {}),
      ...(entry.preferredLanguages?.length
        ? { preferredLanguages: normalizePreferredLanguages(entry.preferredLanguages).slice(0, 6) }
        : {}),
      ...(entry.detectedLanguage ? { detectedLanguage: entry.detectedLanguage.slice(0, 60) } : {}),
      ...(entry.languageMatch ? { languageMatch: entry.languageMatch } : {}),
      source: entry.source,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    // Non-fatal if cache entry already exists concurrently
    console.warn('Topic cache write skipped:', path, err instanceof Error ? err.message : err);
  }
}

export async function updateTopicCacheTimestamps(
  cacheKey: string,
  info: VideoTimestampInfo
): Promise<void> {
  const path = `topicCache/${cacheKey}`;
  try {
    const startSeconds = Math.max(0, Math.min(86400, Math.floor(info.startSeconds || 0)));
    const endSeconds =
      info.endSeconds !== null &&
      typeof info.endSeconds === 'number' &&
      Number.isFinite(info.endSeconds) &&
      info.endSeconds > startSeconds
        ? Math.min(86400, Math.floor(info.endSeconds))
        : null;
    await updateDoc(doc(db, 'topicCache', cacheKey), {
      startSeconds,
      endSeconds,
      timestampSource: info.timestampSource,
      ...(info.timestampSummary ? { timestampSummary: info.timestampSummary.slice(0, 200) } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Timestamp cache update skipped:', path, err instanceof Error ? err.message : err);
  }
}

export async function lookupSyllabusCache(syllabusHash: string): Promise<string[] | null> {
  try {
    const snap = await getDoc(doc(db, 'syllabusCache', syllabusHash));
    if (!snap.exists()) return null;
    const keys = snap.data().topicCacheKeys;
    return Array.isArray(keys) ? keys : null;
  } catch {
    return null;
  }
}

export async function saveSyllabusCache(
  syllabus: SyllabusStructure,
  language: string,
  topicCacheKeys: string[],
  uid: string
): Promise<string> {
  const syllabusHash = buildSyllabusCacheKey(syllabus, language);
  try {
    await setDoc(doc(db, 'syllabusCache', syllabusHash), {
      syllabusHash,
      subjectTitle: syllabus.subjectTitle.slice(0, 160),
      language: language.slice(0, 60),
      units: syllabus.units.slice(0, 15),
      topicCacheKeys: topicCacheKeys.slice(0, 150),
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Ignore duplicate syllabus cache writes
  }
  return syllabusHash;
}

export async function createPlaylistWithShare(
  uid: string,
  ownerName: string,
  syllabus: SyllabusStructure,
  language: string,
  defaultMode: StudyMode,
  topics: PlaylistTopicItem[],
  clonedFromPlaylistId?: string
): Promise<PlaylistRecord> {
  const syllabusHash = buildSyllabusCacheKey(syllabus, language);
  const playlistId = `pl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  const batch = writeBatch(db);
  const playlistRef = doc(db, 'playlists', playlistId);
  const shareRef = doc(db, 'sharedPlaylists', playlistId);

  const sanitizedTopics = topics.slice(0, 200).map((t) => ({
    ...t,
    completed: false,
    title: t.title.slice(0, 240),
    unitTitle: t.unitTitle.slice(0, 180),
  }));

  const playlistPayload = {
    ownerId: uid,
    ownerName: ownerName.slice(0, 120) || 'Student',
    subjectTitle: syllabus.subjectTitle.slice(0, 160),
    syllabusHash,
    language: language.slice(0, 60),
    defaultMode,
    totalTopics: sanitizedTopics.length,
    completedCount: 0,
    completedTopicIds: [],
    units: syllabus.units.slice(0, 15),
    topics: sanitizedTopics,
    isPublicShare: true,
    ...(clonedFromPlaylistId ? { clonedFromPlaylistId } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  batch.set(playlistRef, playlistPayload);
  batch.set(shareRef, {
    ownerId: uid,
    ownerName: ownerName.slice(0, 120) || 'Student',
    subjectTitle: syllabus.subjectTitle.slice(0, 160),
    syllabusHash,
    language: language.slice(0, 60),
    defaultMode,
    totalTopics: sanitizedTopics.length,
    units: syllabus.units.slice(0, 15),
    topics: sanitizedTopics,
    cloneCount: 0,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `playlists/${playlistId}`);
  }

  return {
    id: playlistId,
    ownerId: uid,
    ownerName: ownerName || 'Student',
    subjectTitle: syllabus.subjectTitle,
    syllabusHash,
    language,
    defaultMode,
    totalTopics: sanitizedTopics.length,
    completedCount: 0,
    completedTopicIds: [],
    units: syllabus.units,
    topics: sanitizedTopics,
    isPublicShare: true,
    clonedFromPlaylistId,
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
  };
}

export async function updatePlaylistProgress(
  playlistId: string,
  completedTopicIds: string[]
): Promise<void> {
  const path = `playlists/${playlistId}`;
  try {
    const cleanIds = Array.from(new Set(completedTopicIds)).slice(0, 200);
    await updateDoc(doc(db, 'playlists', playlistId), {
      completedTopicIds: cleanIds,
      completedCount: cleanIds.length,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updatePlaylistMode(playlistId: string, mode: StudyMode): Promise<void> {
  const path = `playlists/${playlistId}`;
  try {
    await updateDoc(doc(db, 'playlists', playlistId), {
      defaultMode: mode,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteUserPlaylist(playlistId: string): Promise<void> {
  const path = `playlists/${playlistId}`;
  try {
    await deleteDoc(doc(db, 'playlists', playlistId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fetchSharedPlaylist(playlistId: string): Promise<PlaylistRecord | null> {
  const path = `sharedPlaylists/${playlistId}`;
  try {
    const snap = await getDoc(doc(db, 'sharedPlaylists', playlistId));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      id: snap.id,
      ownerId: data.ownerId,
      ownerName: data.ownerName,
      subjectTitle: data.subjectTitle,
      syllabusHash: data.syllabusHash,
      language: data.language,
      defaultMode: data.defaultMode as StudyMode,
      totalTopics: Number(data.totalTopics || 0),
      completedCount: 0,
      completedTopicIds: [],
      units: Array.isArray(data.units) ? data.units : [],
      topics: Array.isArray(data.topics) ? data.topics : [],
      isPublicShare: true,
      createdAtMs: data.createdAt?.toMillis?.() ?? Date.now(),
      updatedAtMs: data.createdAt?.toMillis?.() ?? Date.now(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function cloneSharedPlaylistToUser(
  shared: PlaylistRecord,
  uid: string,
  ownerName: string
): Promise<PlaylistRecord> {
  const cloned = await createPlaylistWithShare(
    uid,
    ownerName,
    { subjectTitle: shared.subjectTitle, units: shared.units },
    shared.language,
    shared.defaultMode,
    shared.topics.map((t, i) => ({
      ...t,
      topicId: t.topicId || makeTopicId(t.unitNumber, i, t.title),
      completed: false,
    })),
    shared.id
  );
  try {
    await updateDoc(doc(db, 'sharedPlaylists', shared.id), {
      cloneCount: increment(1),
    });
  } catch {
    // Non-blocking clone count increment
  }
  return cloned;
}

export async function fetchVideoStatsWithUserVote(
  videoId: string,
  uid?: string | null
): Promise<VideoVoteAggregate> {
  try {
    const statsSnap = await getDoc(doc(db, 'videoStats', videoId));
    const likes = statsSnap.exists() ? Number(statsSnap.data().likes || 0) : 0;
    const dislikes = statsSnap.exists() ? Number(statsSnap.data().dislikes || 0) : 0;
    let userVote: 'like' | 'dislike' | null = null;
    if (uid) {
      const voteSnap = await getDoc(doc(db, 'videoStats', videoId, 'votes', uid));
      if (voteSnap.exists()) {
        const v = voteSnap.data().vote;
        if (v === 'like' || v === 'dislike') userVote = v;
      }
    }
    return { videoId, likes, dislikes, userVote };
  } catch {
    return { videoId, likes: 0, dislikes: 0, userVote: null };
  }
}

export async function submitCommunityVote(
  videoId: string,
  uid: string,
  nextVote: 'like' | 'dislike',
  prevVote: 'like' | 'dislike' | null,
  currentStats: { likes: number; dislikes: number }
): Promise<VideoVoteAggregate> {
  const statsRef = doc(db, 'videoStats', videoId);
  const voteRef = doc(db, 'videoStats', videoId, 'votes', uid);

  let nextLikes = currentStats.likes;
  let nextDislikes = currentStats.dislikes;

  if (prevVote === 'like') nextLikes = Math.max(0, nextLikes - 1);
  if (prevVote === 'dislike') nextDislikes = Math.max(0, nextDislikes - 1);

  if (prevVote !== nextVote) {
    if (nextVote === 'like') nextLikes += 1;
    if (nextVote === 'dislike') nextDislikes += 1;
  }

  const batch = writeBatch(db);
  batch.set(statsRef, {
    videoId,
    likes: nextLikes,
    dislikes: nextDislikes,
    updatedAt: serverTimestamp(),
  });

  if (prevVote === nextVote) {
    batch.delete(voteRef);
  } else {
    batch.set(voteRef, {
      userId: uid,
      videoId,
      vote: nextVote,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `videoStats/${videoId}`);
  }

  return {
    videoId,
    likes: nextLikes,
    dislikes: nextDislikes,
    userVote: prevVote === nextVote ? null : nextVote,
  };
}

export function makeRevisionCacheKey(topicTitle: string, videoId: string): string {
  const base = buildTopicCacheKey(topicTitle, videoId || 'general');
  return `rev_${base}`.slice(0, 120);
}

export async function fetchRevisionCache(cacheKey: string): Promise<RevisionCacheRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'revisionCache', cacheKey));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      cacheKey: data.cacheKey,
      videoId: data.videoId,
      topicTitle: data.topicTitle,
      flashcards: data.flashcards,
      summary: data.summary,
      mindMap: data.mindMap,
      flowchart: data.flowchart,
      updatedAtMs: data.updatedAt?.toMillis?.() ?? Date.now(),
    };
  } catch {
    return null;
  }
}

export async function saveRevisionCacheField(
  cacheKey: string,
  videoId: string,
  topicTitle: string,
  uid: string,
  patch: {
    flashcards?: FlashcardItem[];
    summary?: SummaryContent;
    mindMap?: MindMapDiagram | MindMapNode;
    flowchart?: FlowchartDiagram;
  }
): Promise<void> {
  const ref = doc(db, 'revisionCache', cacheKey);
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        cacheKey,
        videoId: (videoId || 'general').slice(0, 40),
        topicTitle: topicTitle.slice(0, 240),
        ...(patch.flashcards ? { flashcards: patch.flashcards } : {}),
        ...(patch.summary ? { summary: patch.summary } : {}),
        ...(patch.mindMap ? { mindMap: patch.mindMap } : {}),
        ...(patch.flowchart ? { flowchart: patch.flowchart } : {}),
        createdBy: uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...patch,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn('Revision cache write skipped:', normalizeText(cacheKey), err instanceof Error ? err.message : err);
  }
}

export async function reportWrongLanguageFlag(
  cacheKey: string,
  videoId: string,
  uid: string,
  preferredLanguages: string[],
  detectedLanguage?: string
): Promise<void> {
  const safeCache = cacheKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const safeVideo = videoId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 28);
  const flagId = `${safeCache}_${safeVideo}_${safeUid}`.slice(0, 128);
  const path = `languageFlags/${flagId}`;
  try {
    await setDoc(doc(db, 'languageFlags', flagId), {
      cacheKey: cacheKey.slice(0, 128),
      videoId: videoId.slice(0, 40),
      reportedBy: uid,
      preferredLanguages: normalizePreferredLanguages(preferredLanguages).slice(0, 6),
      ...(detectedLanguage ? { detectedLanguage: detectedLanguage.slice(0, 60) } : {}),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
