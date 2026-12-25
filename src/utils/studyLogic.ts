import type {
  ExamTier,
  FlowchartDiagram,
  FlowchartEdge,
  FlowchartNode,
  FlowchartNodeType,
  MindMapDiagram,
  MindMapNode,
  PlaylistTopicItem,
  StudyMode,
  SyllabusStructure,
  SyllabusUnitInput,
  VideoCandidate,
  VideoVoteAggregate,
} from '../types';

/**
 * Normalize topic or syllabus text for deterministic cache keys.
 */
export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
}

/**
 * Produce a stable FNV-1a hex digest that works identically in Node and browser.
 */
export function stableHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export const LANGUAGE_ISO_MAP: Record<string, string> = {
  English: 'en',
  Hindi: 'hi',
  Telugu: 'te',
  Tamil: 'ta',
  Kannada: 'kn',
  Malayalam: 'ml',
  Marathi: 'mr',
  Bengali: 'bn',
};

export const INDIAN_REGIONAL_ISO_CODES = new Set(['hi', 'te', 'ta', 'kn', 'ml', 'mr', 'bn']);

/**
 * Normalize a BCP-47/ISO language tag to its base 2-letter lowercase prefix (e.g., "en-IN" -> "en").
 */
export function normalizeLanguageCode(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === 'und' || trimmed === 'zxx' || trimmed === 'unknown') return null;
  const base = trimmed.split(/[-_\s]/)[0];
  return /^[a-z]{2,3}$/.test(base) ? base : null;
}

/**
 * Map a human-readable language name (or existing ISO tag) to its ISO 639-1 code.
 */
export function getLanguageIsoCode(language: string): string {
  if (!language || typeof language !== 'string') return 'en';
  const trimmed = language.trim();
  const exactEntry = Object.entries(LANGUAGE_ISO_MAP).find(
    ([name]) => name.toLowerCase() === trimmed.toLowerCase()
  );
  if (exactEntry) return exactEntry[1];
  return normalizeLanguageCode(trimmed) || 'en';
}

export function isIndianRegionalLanguage(languageOrCode: string): boolean {
  return INDIAN_REGIONAL_ISO_CODES.has(getLanguageIsoCode(languageOrCode));
}

export function normalizePreferredLanguages(languages: string[] | string | undefined): string[] {
  const rawList = Array.isArray(languages)
    ? languages
    : typeof languages === 'string' && languages.trim()
    ? [languages]
    : ['English'];
  const seenCodes = new Set<string>();
  const normalized: string[] = [];
  for (const item of rawList) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    const code = getLanguageIsoCode(clean);
    if (!seenCodes.has(code)) {
      seenCodes.add(code);
      const canonical = Object.keys(LANGUAGE_ISO_MAP).find(
        (name) => LANGUAGE_ISO_MAP[name] === code
      );
      normalized.push(canonical || clean);
    }
  }
  return normalized.length > 0 ? normalized : ['English'];
}

/**
 * Build a strict YouTube search query enforcing the user's preferred language.
 */
export function buildLanguageSearchQuery(
  topic: string,
  primaryLanguage: string,
  studyMode: StudyMode = 'long-form'
): string {
  const cleanTopic = topic.trim();
  const code = getLanguageIsoCode(primaryLanguage);
  if (code !== 'en') {
    if (studyMode === 'exam') {
      return `${cleanTopic} ${primaryLanguage.trim()} #shorts`;
    }
    return `${cleanTopic} in ${primaryLanguage.trim()} explanation`;
  }
  if (studyMode === 'exam') {
    return `${cleanTopic} explained in English #shorts`;
  }
  return `${cleanTopic} explained in English lecture`;
}

/**
 * Return true if defaultAudioLanguage is explicitly set to a language NOT in preferredLanguages.
 * Missing/undefined/undetermined audio language returns false so Gemini Layer 3 inspects it.
 */
export function shouldHardRejectByAudioLanguage(
  defaultAudioLanguage: string | null | undefined,
  preferredLanguages: string[]
): boolean {
  const baseCode = normalizeLanguageCode(defaultAudioLanguage);
  if (!baseCode) return false;
  const allowed = new Set(normalizePreferredLanguages(preferredLanguages).map(getLanguageIsoCode));
  return !allowed.has(baseCode);
}

/**
 * Build a deterministic sorted ISO code key segment (e.g., ["Telugu", "English"] -> "en-te").
 */
export function buildSortedLangCodesKey(languages: string[] | string): string {
  const list = normalizePreferredLanguages(languages);
  return Array.from(new Set(list.map(getLanguageIsoCode))).sort().join('-') || 'en';
}

export function buildTopicCacheKey(topic: string, languages: string | string[]): string {
  const normTopic = normalizeText(topic) || 'topic';
  const sortedLangCodes = buildSortedLangCodesKey(languages);
  const digest = stableHash(`${normTopic}|${sortedLangCodes}`);
  const prefix = normTopic.slice(0, 48);
  return `${prefix}_${sortedLangCodes}_${digest}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
}

export function buildSyllabusCacheKey(syllabus: SyllabusStructure, languages: string | string[]): string {
  const canonicalTopics = syllabus.units
    .map((u) => `${u.unitNumber}:${u.topics.map(normalizeText).filter(Boolean).sort().join(',')}`)
    .sort()
    .join('|');
  const sortedLangCodes = buildSortedLangCodesKey(languages);
  const digest = stableHash(`${normalizeText(syllabus.subjectTitle)}|${canonicalTopics}|${sortedLangCodes}`);
  return `syl_${sortedLangCodes}_${digest}`.slice(0, 120);
}

export function makeTopicId(unitNumber: number, topicIndex: number, title: string): string {
  return `u${unitNumber}-t${topicIndex}-${stableHash(`${unitNumber}:${topicIndex}:${normalizeText(title)}`).slice(0, 6)}`;
}

/**
 * Parse YouTube ISO 8601 duration strings (e.g. PT1H2M30S, PT4M5S, PT58S) into seconds.
 */
export function parseIsoDuration(iso: string): number {
  if (!iso || typeof iso !== 'string') return 0;
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return 0;
  const hours = Number(match[1] || 0);
  const minutes = Number(match[2] || 0);
  const seconds = Number(match[3] || 0);
  return hours * 3600 + minutes * 60 + seconds;
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatViewCount(views: number): string {
  if (!Number.isFinite(views) || views <= 0) return 'New';
  if (views >= 1_000_000) return `${(views / 1_000_000).toFixed(1).replace(/\.0$/, '')}M views`;
  if (views >= 1_000) return `${(views / 1_000).toFixed(1).replace(/\.0$/, '')}K views`;
  return `${views} views`;
}

export const TIER1_SHORT_MIN_VIEWS = 3000;
export const TIER1_SHORT_MIN_LIKES = 50;
export const TIER2_QUICK_MIN_VIEWS = 5000;

/**
 * Confidence-weighted popularity score that avoids the small-sample like-ratio trap.
 * Formula: log10(viewCount + 1) * 0.6 + ((likeCount + 10) / (viewCount + 500)) * 40
 */
export function calculatePopularityScore(viewCount: number, likeCount = 0): number {
  const safeViews = Math.max(0, Number.isFinite(viewCount) ? viewCount : 0);
  const safeLikes = Math.max(0, Number.isFinite(likeCount) ? likeCount : 0);
  const score = Math.log10(safeViews + 1) * 0.6 + ((safeLikes + 10) / (safeViews + 500)) * 40;
  return Number(score.toFixed(4));
}

function getEffectivePopularityScore(video: VideoCandidate): number {
  if (typeof video.popularityScore === 'number' && Number.isFinite(video.popularityScore)) {
    return video.popularityScore;
  }
  return calculatePopularityScore(video.viewCount, video.likeCount ?? 0);
}

/**
 * Tier 1 (Shorts) quality floor: viewCount >= 3000 AND likeCount >= 50 (when likeCount is known).
 * Never allows sub-1,000-view (or sub-3,000-view) videos as Tier 1 Verified Educational Shorts.
 */
export function passesTier1ShortQualityFloor(video: VideoCandidate | null | undefined): boolean {
  if (!video) return false;
  if (!Number.isFinite(video.viewCount) || video.viewCount < TIER1_SHORT_MIN_VIEWS) return false;
  if (typeof video.likeCount === 'number' && Number.isFinite(video.likeCount)) {
    return video.likeCount >= TIER1_SHORT_MIN_LIKES;
  }
  return true;
}

/**
 * Tier 2 (1-5 min quick explainers) quality floor: viewCount >= 5000.
 */
export function passesTier2QuickQualityFloor(video: VideoCandidate | null | undefined): boolean {
  if (!video) return false;
  return Number.isFinite(video.viewCount) && video.viewCount >= TIER2_QUICK_MIN_VIEWS;
}

const CONFLICT_LANGUAGE_PATTERNS: Array<{
  key: string;
  targetRegex: RegExp;
  conflictTokens: string[];
}> = [
  {
    key: 'c',
    targetRegex: /(?:^|[^a-zA-Z0-9])c\s+(?:programming|language|lang)(?:$|[^a-zA-Z0-9])|(?:^|[^a-zA-Z0-9])ansi\s+c(?:$|[^a-zA-Z0-9])|^c$/i,
    conflictTokens: ['c++', 'cpp', 'c#', 'csharp', 'c sharp', 'java', 'javascript', 'python', 'rust', 'golang', 'php', 'ruby', 'swift', 'kotlin'],
  },
  {
    key: 'cpp',
    targetRegex: /(?:^|[^a-zA-Z0-9])(?:c\+\+|cpp)(?:$|[^a-zA-Z0-9])/i,
    conflictTokens: ['c#', 'csharp', 'c sharp', 'java', 'javascript', 'python', 'php', 'ruby', 'swift', 'kotlin'],
  },
  {
    key: 'java',
    targetRegex: /(?:^|[^a-zA-Z0-9])java(?:$|[^a-zA-Z0-9])/i,
    conflictTokens: ['javascript', 'python', 'c++', 'cpp', 'c#', 'csharp', 'c sharp', 'php', 'ruby', 'kotlin'],
  },
  {
    key: 'javascript',
    targetRegex: /(?:^|[^a-zA-Z0-9])(?:javascript|js)(?:$|[^a-zA-Z0-9])/i,
    conflictTokens: ['python', 'c++', 'cpp', 'c#', 'csharp', 'php', 'ruby', 'java'],
  },
  {
    key: 'python',
    targetRegex: /(?:^|[^a-zA-Z0-9])python(?:$|[^a-zA-Z0-9])/i,
    conflictTokens: ['javascript', 'c++', 'cpp', 'c#', 'csharp', 'php', 'ruby', 'java'],
  },
];

function containsToken(haystack: string, token: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-zA-Z0-9])${escaped}(?:$|[^a-zA-Z0-9])`, 'i').test(haystack);
}

/**
 * Detect when a video title explicitly teaches a conflicting programming language/subject
 * (e.g., rejects "C++", "Java", or "Python" when the subject is "C Programming").
 */
export function hasConflictingSubjectKeyword(
  videoTitle: string,
  subjectTitle = '',
  topicTitle = ''
): boolean {
  const cleanTitle = (videoTitle || '').trim();
  if (!cleanTitle) return false;
  const targetContext = `${subjectTitle} ${topicTitle}`.trim();
  if (!targetContext) return false;

  for (const rule of CONFLICT_LANGUAGE_PATTERNS) {
    if (!rule.targetRegex.test(targetContext)) continue;
    for (const token of rule.conflictTokens) {
      if (containsToken(cleanTitle, token) && !containsToken(targetContext, token)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Compute community score and decide whether a video should be demoted
 * in favor of the next backup candidate.
 * Threshold: at least 5 total votes and dislike ratio >= 60%.
 */
export function computeVoteScore(aggregate?: Pick<VideoVoteAggregate, 'likes' | 'dislikes'> | null): number {
  if (!aggregate) return 0;
  return aggregate.likes - aggregate.dislikes;
}

export function shouldDemoteVideo(aggregate?: Pick<VideoVoteAggregate, 'likes' | 'dislikes'> | null): boolean {
  if (!aggregate) return false;
  const total = aggregate.likes + aggregate.dislikes;
  if (total < 5) return false;
  return aggregate.dislikes / total >= 0.6;
}

export function selectBestRankedVideo(
  primary: VideoCandidate | null,
  backups: VideoCandidate[],
  votesByVideoId: Record<string, Pick<VideoVoteAggregate, 'likes' | 'dislikes'>>,
  excludedVideoIds: string[] = []
): { video: VideoCandidate | null; promotedFromBackup: boolean } {
  const excludedSet = new Set(excludedVideoIds);
  const orderedPool: VideoCandidate[] = [];
  if (primary && !excludedSet.has(primary.videoId)) orderedPool.push(primary);
  for (const b of backups) {
    if (!excludedSet.has(b.videoId) && !orderedPool.some((item) => item.videoId === b.videoId)) {
      orderedPool.push(b);
    }
  }

  if (orderedPool.length === 0) {
    return { video: null, promotedFromBackup: false };
  }

  const viable = orderedPool.filter((c) => !shouldDemoteVideo(votesByVideoId[c.videoId]));
  const poolToRank = viable.length > 0 ? viable : orderedPool;

  // Sort by community score descending, then confidence-weighted popularityScore, preserving curated order on ties
  const ranked = [...poolToRank].sort((a, b) => {
    const scoreDiff = computeVoteScore(votesByVideoId[b.videoId]) - computeVoteScore(votesByVideoId[a.videoId]);
    if (scoreDiff !== 0) return scoreDiff;
    const popDiff = getEffectivePopularityScore(b) - getEffectivePopularityScore(a);
    if (Math.abs(popDiff) > 0.0001) return popDiff;
    return orderedPool.indexOf(a) - orderedPool.indexOf(b);
  });

  const chosen = ranked[0] || null;
  const promotedFromBackup = Boolean(primary && chosen && chosen.videoId !== primary.videoId);
  return { video: chosen, promotedFromBackup };
}

/**
 * Build up to 5 unique cached swap candidates for the "Swap Video (Top 5)" drawer.
 * Excludes flagged video IDs and orders by community votes + confidence-weighted popularityScore.
 */
export function buildTopSwapCandidates(
  topic: PlaylistTopicItem,
  votesByVideoId: Record<string, Pick<VideoVoteAggregate, 'likes' | 'dislikes'>> = {},
  excludedVideoIds: string[] = []
): VideoCandidate[] {
  const excludedSet = new Set(excludedVideoIds);
  const seen = new Set<string>();
  const unique: VideoCandidate[] = [];
  const rawPool = [
    topic.longFormVideo,
    ...topic.backupVideos,
    topic.under5MinVideo,
    topic.shortVideo,
  ];
  for (const item of rawPool) {
    if (!item || excludedSet.has(item.videoId) || seen.has(item.videoId)) continue;
    seen.add(item.videoId);
    unique.push(item);
  }
  return unique
    .sort((a, b) => {
      const aDemoted = shouldDemoteVideo(votesByVideoId[a.videoId]) ? 1 : 0;
      const bDemoted = shouldDemoteVideo(votesByVideoId[b.videoId]) ? 1 : 0;
      if (aDemoted !== bDemoted) return aDemoted - bDemoted;
      const voteDiff = computeVoteScore(votesByVideoId[b.videoId]) - computeVoteScore(votesByVideoId[a.videoId]);
      if (voteDiff !== 0) return voteDiff;
      return getEffectivePopularityScore(b) - getEffectivePopularityScore(a);
    })
    .slice(0, 5);
}

export interface ResolvedTopicPlayback {
  activeTier: ExamTier | 'long-form';
  video: VideoCandidate | null;
  fallbackToLongFormCard: boolean;
  promotedFromBackup: boolean;
  reason: string;
}

/**
 * Resolve which video (or Tier 3 fallback card) to display for a topic
 * based on the active StudyMode and 3-Tier Exam Waterfall rules.
 */
export function resolveTopicPlayback(
  topic: PlaylistTopicItem,
  mode: StudyMode,
  votesByVideoId: Record<string, Pick<VideoVoteAggregate, 'likes' | 'dislikes'>> = {},
  forceLongForm = false,
  excludedVideoIds: string[] = [],
  preferredVideoId: string | null = null
): ResolvedTopicPlayback {
  const excludedSet = new Set(excludedVideoIds);

  // Instant Swap Video override (0 API calls) when the student picks a specific cached candidate
  if (preferredVideoId && !excludedSet.has(preferredVideoId)) {
    const swapPool = [
      topic.longFormVideo,
      ...topic.backupVideos,
      topic.under5MinVideo,
      topic.shortVideo,
    ];
    const manualPick = swapPool.find((v) => v && v.videoId === preferredVideoId) || null;
    if (manualPick) {
      const manualTier: ExamTier | 'long-form' =
        mode === 'exam' && !forceLongForm
          ? manualPick.isVerifiedShort &&
            manualPick.durationSeconds <= 180 &&
            passesTier1ShortQualityFloor(manualPick)
            ? 'short'
            : manualPick.durationSeconds <= 300 && passesTier2QuickQualityFloor(manualPick)
            ? 'under5'
            : 'long-form'
          : 'long-form';
      return {
        activeTier: manualTier,
        video: manualPick,
        fallbackToLongFormCard: false,
        promotedFromBackup: true,
        reason: 'Swapped from Top 5 cached videos',
      };
    }
  }

  const validShort =
    topic.shortVideo && !excludedSet.has(topic.shortVideo.videoId) ? topic.shortVideo : null;
  const validUnder5 =
    topic.under5MinVideo && !excludedSet.has(topic.under5MinVideo.videoId) ? topic.under5MinVideo : null;
  const validLong =
    topic.longFormVideo && !excludedSet.has(topic.longFormVideo.videoId) ? topic.longFormVideo : null;

  if (mode === 'long-form' || forceLongForm) {
    const fallbackTail = [validUnder5, validShort].filter((v): v is VideoCandidate => Boolean(v));
    const { video, promotedFromBackup } = selectBestRankedVideo(
      validLong,
      [...topic.backupVideos, ...fallbackTail],
      votesByVideoId,
      excludedVideoIds
    );
    const replacedExcludedPrimary = Boolean(
      topic.longFormVideo && excludedSet.has(topic.longFormVideo.videoId) && video
    );
    return {
      activeTier: 'long-form',
      video,
      fallbackToLongFormCard: false,
      promotedFromBackup: promotedFromBackup || replacedExcludedPrimary,
      reason: forceLongForm
        ? 'Switched to full-length lecture for deeper explanation'
        : 'Regular self-study full-length lecture',
    };
  }

  // One-Day Batting Exam Mode: 3-Tier Waterfall with Hard Quality Floors
  // Derivation/math-heavy topics go directly to Tier 3 Recommendation + Cheat Card
  if (topic.isDerivationHeavy) {
    return {
      activeTier: 'long-fallback',
      video: validLong,
      fallbackToLongFormCard: true,
      promotedFromBackup: false,
      reason: 'This topic involves derivations or multi-step math where a full lecture is clearer.',
    };
  }

  // Tier 1: Verified Educational Short (45s–180s) meeting hard quality floor (views >= 3000 & likes >= 50)
  if (
    validShort &&
    validShort.isVerifiedShort !== false &&
    validShort.durationSeconds >= 45 &&
    validShort.durationSeconds <= 180 &&
    passesTier1ShortQualityFloor(validShort) &&
    !shouldDemoteVideo(votesByVideoId[validShort.videoId])
  ) {
    return {
      activeTier: 'short',
      video: validShort,
      fallbackToLongFormCard: false,
      promotedFromBackup: false,
      reason: 'Verified quick explainer Short (45s–3m)',
    };
  }

  // Tier 2: Standard YouTube video 1–5 minutes (<= 300s) meeting hard quality floor (views >= 5000)
  if (
    validUnder5 &&
    validUnder5.durationSeconds >= 60 &&
    validUnder5.durationSeconds <= 300 &&
    passesTier2QuickQualityFloor(validUnder5) &&
    !shouldDemoteVideo(votesByVideoId[validUnder5.videoId])
  ) {
    return {
      activeTier: 'under5',
      video: validUnder5,
      fallbackToLongFormCard: false,
      promotedFromBackup: false,
      reason: 'Quick explainer video (1–5 minutes)',
    };
  }

  // Tier 3: Long-Form Recommendation Card + 60-Second AI Cheat Card
  return {
    activeTier: 'long-fallback',
    video: validLong,
    fallbackToLongFormCard: true,
    promotedFromBackup: false,
    reason: 'No high-quality Short or 1–5 minute lecture met the view/like threshold for this concept.',
  };
}

export interface TopicTimelineMeta {
  label: string;
  durationSeconds: number;
  tier: ExamTier | 'long-form';
}

/**
 * Compute the display timeline label and effective duration for a topic row
 * so the syllabus timeline always matches the active study mode.
 */
export function getTopicTimelineMeta(
  topic: PlaylistTopicItem,
  mode: StudyMode,
  votesByVideoId: Record<string, Pick<VideoVoteAggregate, 'likes' | 'dislikes'>> = {}
): TopicTimelineMeta {
  const resolved = resolveTopicPlayback(topic, mode, votesByVideoId, false);

  if (mode === 'exam') {
    if (resolved.activeTier === 'short' && resolved.video) {
      return {
        label: `Short · ${resolved.video.durationFormatted}`,
        durationSeconds: resolved.video.durationSeconds,
        tier: 'short',
      };
    }
    if (resolved.activeTier === 'under5' && resolved.video) {
      return {
        label: `Quick · ${resolved.video.durationFormatted}`,
        durationSeconds: resolved.video.durationSeconds,
        tier: 'under5',
      };
    }
    return {
      label: topic.isDerivationHeavy ? '60s Card · Deep concept' : '60s Cheat Card',
      durationSeconds: 60,
      tier: 'long-fallback',
    };
  }

  // Self-Study (long-form) mode
  if (resolved.video) {
    const start =
      typeof topic.startSeconds === 'number' && topic.startSeconds > 0
        ? Math.floor(topic.startSeconds)
        : 0;
    const hasEnd =
      typeof topic.endSeconds === 'number' &&
      topic.endSeconds > start &&
      topic.endSeconds <= resolved.video.durationSeconds;
    if (start > 0 || hasEnd) {
      const end = hasEnd ? Math.floor(topic.endSeconds as number) : resolved.video.durationSeconds;
      const clippedSeconds = Math.max(0, end - start);
      if (clippedSeconds > 0) {
        return {
          label: formatDuration(clippedSeconds),
          durationSeconds: clippedSeconds,
          tier: 'long-form',
        };
      }
    }
    return {
      label: resolved.video.durationFormatted || (topic.isDerivationHeavy ? 'Deep concept' : 'Curated'),
      durationSeconds: resolved.video.durationSeconds || 0,
      tier: 'long-form',
    };
  }

  return {
    label: topic.isDerivationHeavy ? 'Deep concept' : 'Curated',
    durationSeconds: 0,
    tier: 'long-form',
  };
}

export function calculateModeTimelineSeconds(
  topics: PlaylistTopicItem[],
  mode: StudyMode,
  votesByVideoId: Record<string, Pick<VideoVoteAggregate, 'likes' | 'dislikes'>> = {}
): number {
  return topics.reduce(
    (sum, topic) => sum + getTopicTimelineMeta(topic, mode, votesByVideoId).durationSeconds,
    0
  );
}

export function formatTotalStudyTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  if (safe === 0) return '';
  if (safe < 60) return '<1m';
  const totalMinutes = Math.round(safe / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${totalMinutes}m`;
}

/**
 * Parse manual syllabus text into structured units and topics.
 * Supports lines like "Unit 1: Title" headers or simple bullet/newline topics.
 */
export function parseManualTopicsInput(subjectTitle: string, rawText: string): SyllabusStructure {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s•\-*–—]+/, '').trim())
    .filter(Boolean);

  const units: SyllabusUnitInput[] = [];
  let currentUnit: SyllabusUnitInput | null = null;

  const unitHeaderRegex = /^(?:unit|module|chapter|part)\s*(\d+)\s*[:\-–—.]?\s*(.*)$/i;

  for (const line of lines) {
    const headerMatch = line.match(unitHeaderRegex);
    if (headerMatch) {
      const unitNum = Number(headerMatch[1]) || units.length + 1;
      const unitTitle = (headerMatch[2] || `Unit ${unitNum}`).trim().slice(0, 180);
      currentUnit = { unitNumber: unitNum, unitTitle, topics: [] };
      units.push(currentUnit);
      continue;
    }

    if (!currentUnit) {
      currentUnit = {
        unitNumber: 1,
        unitTitle: 'Core Topics',
        topics: [],
      };
      units.push(currentUnit);
    }

    if (currentUnit.topics.length < 30) {
      currentUnit.topics.push(line.slice(0, 240));
    }
  }

  const nonEmptyUnits = units
    .filter((u) => u.topics.length > 0)
    .map((u, idx) => ({ ...u, unitNumber: idx + 1 }));

  return {
    subjectTitle: subjectTitle.trim().slice(0, 160) || 'Custom Study Playlist',
    units: nonEmptyUnits,
  };
}

export interface ProgressStats {
  total: number;
  completed: number;
  percent: number;
  upNextTopic: PlaylistTopicItem | null;
}

export function calculateProgressStats(
  topics: PlaylistTopicItem[],
  completedTopicIds: string[]
): ProgressStats {
  const completedSet = new Set(completedTopicIds);
  const total = topics.length;
  const completed = topics.filter((t) => completedSet.has(t.topicId)).length;
  const percent = total === 0 ? 0 : Math.round((completed / total) * 100);
  const upNextTopic = topics.find((t) => !completedSet.has(t.topicId)) || null;
  return { total, completed, percent, upNextTopic };
}

export function sanitizeYoutubeVideoId(videoId: string): string {
  if (!videoId || typeof videoId !== 'string') return '';
  const cleaned = videoId.trim();
  return /^[a-zA-Z0-9_-]{6,20}$/.test(cleaned) ? cleaned : '';
}

export interface VideoChapter {
  timeSeconds: number;
  timeFormatted: string;
  title: string;
}

/**
 * Parse a timestamp string like "2:15", "02:15", or "1:04:30" into seconds.
 * Returns null for invalid or malformed values.
 */
export function parseTimestampToSeconds(raw: string): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim();
  const match = cleaned.match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = match[1] !== undefined ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) return null;
  if (seconds >= 60 || (match[1] !== undefined && minutes >= 60)) return null;
  const total = hours * 3600 + minutes * 60 + seconds;
  return total >= 0 && total <= 86400 ? total : null;
}

/**
 * Format seconds into zero-padded MM:SS (or H:MM:SS when >= 1 hour).
 */
export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Format skipped intro seconds into human-friendly phrasing like "2m 15s" or "45s".
 */
export function formatSkippedDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const parts: string[] = [];
  if (hrs > 0) parts.push(`${hrs}h`);
  if (mins > 0) parts.push(`${mins}m`);
  if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);
  return parts.join(' ');
}

/**
 * Extract structured chapter markers from a YouTube video description.
 */
export function extractChaptersFromDescription(description: string): VideoChapter[] {
  if (!description || typeof description !== 'string') return [];
  const lines = description.split(/\r?\n/);
  const chapters: VideoChapter[] = [];
  const seenTimes = new Set<number>();

  const lineRegex = /^\s*(?:\[|\()?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:\]|\))?\s*[-–—:|•]?\s*(.+?)\s*$/;
  const trailingRegex = /^\s*(.+?)\s+[-–—:|•]\s*(?:\[|\()?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:\]|\))?\s*$/;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.length > 180) continue;

    let timeStr = '';
    let title = '';
    const leading = line.match(lineRegex);
    if (leading) {
      timeStr = `${leading[1] ? `${leading[1]}:` : ''}${leading[2]}:${leading[3]}`;
      title = leading[4].trim();
    } else {
      const trailing = line.match(trailingRegex);
      if (trailing) {
        title = trailing[1].trim();
        timeStr = `${trailing[2] ? `${trailing[2]}:` : ''}${trailing[3]}:${trailing[4]}`;
      }
    }

    if (!timeStr || !title || title.length < 2) continue;
    const secs = parseTimestampToSeconds(timeStr);
    if (secs === null || seenTimes.has(secs)) continue;
    seenTimes.add(secs);
    chapters.push({
      timeSeconds: secs,
      timeFormatted: formatTimestamp(secs),
      title: title.slice(0, 120),
    });
  }

  return chapters.sort((a, b) => a.timeSeconds - b.timeSeconds).slice(0, 40);
}

export function buildYoutubeEmbedUrl(
  videoId: string,
  isShort = false,
  startSeconds?: number | null,
  endSeconds?: number | null
): string {
  const id = sanitizeYoutubeVideoId(videoId);
  if (!id) return '';
  const params = new URLSearchParams({
    rel: '0',
    modestbranding: '1',
    playsinline: '1',
    enablejsapi: '1',
  });
  const safeStart =
    typeof startSeconds === 'number' && Number.isFinite(startSeconds) && startSeconds > 0
      ? Math.floor(startSeconds)
      : 0;
  if (safeStart > 0) {
    params.set('start', String(safeStart));
  }
  if (
    typeof endSeconds === 'number' &&
    Number.isFinite(endSeconds) &&
    endSeconds > safeStart
  ) {
    params.set('end', String(Math.floor(endSeconds)));
  }
  if (isShort) {
    params.set('loop', '0');
  }
  return `https://www.youtube-nocookie.com/embed/${id}?${params.toString()}`;
}

export function isValidSafeUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function validateProfileForm(input: {
  branch: string;
  customBranch?: string;
  year: string;
  semester: string;
  languages: string[];
}): string | null {
  if (!input.branch.trim()) return 'Please select your branch or major.';
  if (input.branch === 'Custom' && !(input.customBranch || '').trim()) {
    return 'Please enter your custom branch or major name.';
  }
  if (!input.year.trim()) return 'Please select your academic year.';
  if (!input.semester.trim()) return 'Please select your semester.';
  if (!input.languages || input.languages.length === 0) {
    return 'Select at least one preferred YouTube learning language.';
  }
  if (input.languages.length > 6) {
    return 'You can select up to 6 preferred languages.';
  }
  return null;
}

/**
 * Deterministically sanitize arbitrary text for safe inclusion inside Mermaid diagrams.
 * Strips/normalizes characters that frequently break Mermaid parsers (parentheses, brackets,
 * braces, quotes, semicolons, arrows, pipes, ampersands, angle brackets, backticks).
 */
export function sanitizeMermaidText(raw: string, maxLen = 44): string {
  if (!raw || typeof raw !== 'string') return 'Concept';
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\[\]{}()"`'<>]/g, ' ')
    .replace(/;/g, ',')
    .replace(/\|/g, '/')
    .replace(/&/g, 'and')
    .replace(/->|=>/g, ' to ')
    .replace(/#/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen)
    .trim();
  return cleaned || 'Concept';
}

export function sanitizeMermaidNodeId(rawId: string, fallback: string): string {
  const cleaned = (rawId || '').replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_+/, '');
  if (!cleaned) return fallback;
  return /^[a-zA-Z]/.test(cleaned) ? cleaned.slice(0, 24) : `n_${cleaned.slice(0, 20)}`;
}

/**
 * Normalize either the new { title, branches } shape or legacy { label, children } MindMapNode shape
 * into a bounded MindMapDiagram (max 5 branches, max 4 subtopics each).
 */
export function normalizeMindMapDiagram(raw: unknown, fallbackTitle: string): MindMapDiagram {
  const titleFallback = String(fallbackTitle || 'Concept Overview').trim().slice(0, 60) || 'Concept Overview';
  if (!raw || typeof raw !== 'object') {
    return { title: titleFallback, branches: [] };
  }
  const obj = raw as Partial<MindMapDiagram & MindMapNode>;
  const title =
    (typeof obj.title === 'string' && obj.title.trim()) ||
    (typeof obj.label === 'string' && obj.label.trim()) ||
    titleFallback;

  if (Array.isArray(obj.branches)) {
    const branches = obj.branches
      .slice(0, 5)
      .map((b) => ({
        label: String(b?.label || '').trim().slice(0, 60),
        subtopics: Array.isArray(b?.subtopics)
          ? b.subtopics.map((s) => String(s || '').trim().slice(0, 60)).filter(Boolean).slice(0, 4)
          : [],
      }))
      .filter((b) => Boolean(b.label));
    return { title: title.slice(0, 60), branches };
  }

  // Backward compatibility with previously cached MindMapNode documents
  if (Array.isArray(obj.children)) {
    const branches = obj.children
      .slice(0, 5)
      .map((child) => ({
        label: String(child?.label || '').trim().slice(0, 60),
        subtopics: Array.isArray(child?.children)
          ? child.children.map((leaf) => String(leaf?.label || '').trim().slice(0, 60)).filter(Boolean).slice(0, 4)
          : [],
      }))
      .filter((b) => Boolean(b.label));
    return { title: title.slice(0, 60), branches };
  }

  return { title: title.slice(0, 60), branches: [] };
}

/**
 * Normalize raw AI JSON into a bounded FlowchartDiagram (max 10 nodes, validated edges).
 */
export function normalizeFlowchartDiagram(raw: unknown, fallbackTitle: string): FlowchartDiagram {
  const titleFallback = String(fallbackTitle || 'Concept Flow').trim().slice(0, 60) || 'Concept Flow';
  if (!raw || typeof raw !== 'object') {
    return { title: titleFallback, nodes: [], edges: [] };
  }
  const obj = raw as Partial<FlowchartDiagram>;
  const title = (typeof obj.title === 'string' && obj.title.trim()) || titleFallback;
  const allowedTypes = new Set<FlowchartNodeType>(['start', 'process', 'decision', 'end']);

  const idMap = new Map<string, string>();
  const usedIds = new Set<string>();
  const nodes: FlowchartNode[] = [];

  for (const rawNode of (Array.isArray(obj.nodes) ? obj.nodes : []).slice(0, 10)) {
    const label = String(rawNode?.label || '').trim().slice(0, 60);
    if (!label) continue;
    const origId = String(rawNode?.id || `step_${nodes.length + 1}`);
    let safeId = sanitizeMermaidNodeId(origId, `step_${nodes.length + 1}`);
    let suffix = 1;
    while (usedIds.has(safeId)) {
      safeId = `${sanitizeMermaidNodeId(origId, 'step')}_${suffix++}`;
    }
    usedIds.add(safeId);
    idMap.set(origId, safeId);
    const rawType = String(rawNode?.type || 'process') as FlowchartNodeType;
    nodes.push({
      id: safeId,
      label,
      type: allowedTypes.has(rawType) ? rawType : 'process',
    });
  }

  const edges: FlowchartEdge[] = [];
  for (const rawEdge of (Array.isArray(obj.edges) ? obj.edges : []).slice(0, 16)) {
    const fromId = idMap.get(String(rawEdge?.from || ''));
    const toId = idMap.get(String(rawEdge?.to || ''));
    if (!fromId || !toId || fromId === toId) continue;
    const label = typeof rawEdge?.label === 'string' ? rawEdge.label.trim().slice(0, 28) : undefined;
    edges.push(label ? { from: fromId, to: toId, label } : { from: fromId, to: toId });
  }

  return { title: title.slice(0, 60), nodes, edges };
}

/**
 * Build strictly escaped Mermaid `mindmap` syntax from a normalized MindMapDiagram.
 */
export function buildMermaidMindMapFromDiagram(diagram: MindMapDiagram): string {
  const lines = ['mindmap', `  root((${sanitizeMermaidText(diagram.title, 40)}))`];
  for (const branch of diagram.branches.slice(0, 5)) {
    lines.push(`    ${sanitizeMermaidText(branch.label, 38)}`);
    for (const subtopic of branch.subtopics.slice(0, 4)) {
      lines.push(`      ${sanitizeMermaidText(subtopic, 38)}`);
    }
  }
  return lines.join('\n');
}

/**
 * Build strictly escaped Mermaid `flowchart TD` syntax with soft academic styling.
 */
export function buildMermaidFlowchartFromDiagram(diagram: FlowchartDiagram): string {
  const lines: string[] = [
    'flowchart TD',
    '  classDef startNode fill:#DCFCE7,stroke:#059669,color:#0F172A,stroke-width:1.5px',
    '  classDef processNode fill:#EEF2FF,stroke:#4338CA,color:#0F172A,stroke-width:1.5px',
    '  classDef decisionNode fill:#FEF3C7,stroke:#D97706,color:#0F172A,stroke-width:1.5px',
    '  classDef endNode fill:#E0F2FE,stroke:#0284C7,color:#0F172A,stroke-width:1.5px',
  ];

  for (const node of diagram.nodes.slice(0, 10)) {
    const label = sanitizeMermaidText(node.label, 42);
    if (node.type === 'start' || node.type === 'end') {
      lines.push(`  ${node.id}(["${label}"])`);
    } else if (node.type === 'decision') {
      lines.push(`  ${node.id}{"${label}"}`);
    } else {
      lines.push(`  ${node.id}["${label}"]`);
    }
    const cls =
      node.type === 'start'
        ? 'startNode'
        : node.type === 'decision'
        ? 'decisionNode'
        : node.type === 'end'
        ? 'endNode'
        : 'processNode';
    lines.push(`  class ${node.id} ${cls}`);
  }

  for (const edge of diagram.edges.slice(0, 16)) {
    if (edge.label) {
      lines.push(`  ${edge.from} -->|"${sanitizeMermaidText(edge.label, 22)}"| ${edge.to}`);
    } else {
      lines.push(`  ${edge.from} --> ${edge.to}`);
    }
  }

  return lines.join('\n');
}

export function buildMermaidMindMapSyntax(
  subjectTitle: string,
  rootLabel: string,
  children: Array<{ label: string; children?: Array<{ label: string }> }>
): string {
  const diagram = normalizeMindMapDiagram({ label: rootLabel || subjectTitle, children }, subjectTitle);
  return buildMermaidMindMapFromDiagram(diagram);
}
