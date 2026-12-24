import type {
  ExamTier,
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

export function buildTopicCacheKey(topic: string, language: string): string {
  const normTopic = normalizeText(topic) || 'topic';
  const normLang = normalizeText(language) || 'english';
  const digest = stableHash(`${normTopic}|${normLang}`);
  const prefix = normTopic.slice(0, 48);
  return `${prefix}_${normLang}_${digest}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
}

export function buildSyllabusCacheKey(syllabus: SyllabusStructure, language: string): string {
  const canonicalTopics = syllabus.units
    .map((u) => `${u.unitNumber}:${u.topics.map(normalizeText).filter(Boolean).sort().join(',')}`)
    .sort()
    .join('|');
  const normLang = normalizeText(language) || 'english';
  const digest = stableHash(`${normalizeText(syllabus.subjectTitle)}|${canonicalTopics}|${normLang}`);
  return `syl_${normLang}_${digest}`.slice(0, 120);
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
  votesByVideoId: Record<string, Pick<VideoVoteAggregate, 'likes' | 'dislikes'>>
): { video: VideoCandidate | null; promotedFromBackup: boolean } {
  if (!primary && backups.length === 0) {
    return { video: null, promotedFromBackup: false };
  }

  const orderedPool: VideoCandidate[] = [];
  if (primary) orderedPool.push(primary);
  for (const b of backups) {
    if (!orderedPool.some((item) => item.videoId === b.videoId)) {
      orderedPool.push(b);
    }
  }

  const viable = orderedPool.filter((c) => !shouldDemoteVideo(votesByVideoId[c.videoId]));
  const poolToRank = viable.length > 0 ? viable : orderedPool;

  // Sort by community score descending, preserving original curated order on ties
  const ranked = [...poolToRank].sort((a, b) => {
    const scoreDiff = computeVoteScore(votesByVideoId[b.videoId]) - computeVoteScore(votesByVideoId[a.videoId]);
    if (scoreDiff !== 0) return scoreDiff;
    return orderedPool.indexOf(a) - orderedPool.indexOf(b);
  });

  const chosen = ranked[0] || null;
  const promotedFromBackup = Boolean(primary && chosen && chosen.videoId !== primary.videoId);
  return { video: chosen, promotedFromBackup };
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
  forceLongForm = false
): ResolvedTopicPlayback {
  if (mode === 'long-form' || forceLongForm) {
    const { video, promotedFromBackup } = selectBestRankedVideo(
      topic.longFormVideo || topic.under5MinVideo || topic.shortVideo,
      topic.backupVideos,
      votesByVideoId
    );
    return {
      activeTier: 'long-form',
      video,
      fallbackToLongFormCard: false,
      promotedFromBackup,
      reason: forceLongForm
        ? 'Switched to full-length lecture for deeper explanation'
        : 'Regular self-study full-length lecture',
    };
  }

  // One-Day Batting Exam Mode: 3-Tier Waterfall
  // Derivation/math-heavy topics go directly to Tier 3 Recommendation + Cheat Card
  if (topic.isDerivationHeavy) {
    return {
      activeTier: 'long-fallback',
      video: topic.longFormVideo,
      fallbackToLongFormCard: true,
      promotedFromBackup: false,
      reason: 'This topic involves derivations or multi-step math where a full lecture is clearer.',
    };
  }

  // Tier 1: Verified Educational Short (45s–180s)
  if (
    topic.shortVideo &&
    topic.shortVideo.isVerifiedShort !== false &&
    topic.shortVideo.durationSeconds >= 45 &&
    topic.shortVideo.durationSeconds <= 180 &&
    !shouldDemoteVideo(votesByVideoId[topic.shortVideo.videoId])
  ) {
    return {
      activeTier: 'short',
      video: topic.shortVideo,
      fallbackToLongFormCard: false,
      promotedFromBackup: false,
      reason: 'Verified quick explainer Short (45s–3m)',
    };
  }

  // Tier 2: Standard YouTube video under 5 minutes (<= 300s)
  if (
    topic.under5MinVideo &&
    topic.under5MinVideo.durationSeconds > 0 &&
    topic.under5MinVideo.durationSeconds <= 300 &&
    !shouldDemoteVideo(votesByVideoId[topic.under5MinVideo.videoId])
  ) {
    return {
      activeTier: 'under5',
      video: topic.under5MinVideo,
      fallbackToLongFormCard: false,
      promotedFromBackup: false,
      reason: 'Quick explainer video under 5 minutes',
    };
  }

  // Tier 3: Long-Form Recommendation Card + 60-Second AI Cheat Card
  return {
    activeTier: 'long-fallback',
    video: topic.longFormVideo,
    fallbackToLongFormCard: true,
    promotedFromBackup: false,
    reason: 'No concise Short or under-5-minute lecture matched this concept accurately.',
  };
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

export function buildYoutubeEmbedUrl(videoId: string, isShort = false): string {
  const id = sanitizeYoutubeVideoId(videoId);
  if (!id) return '';
  const params = new URLSearchParams({
    rel: '0',
    modestbranding: '1',
    playsinline: '1',
    enablejsapi: '1',
  });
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

export function buildMermaidMindMapSyntax(
  subjectTitle: string,
  rootLabel: string,
  children: Array<{ label: string; children?: Array<{ label: string }> }>
): string {
  const clean = (s: string) => s.replace(/[\(\)\[\]\{\}"'`<>]/g, '').trim().slice(0, 46);
  const lines = ['mindmap', `  root((${clean(rootLabel || subjectTitle)}))`];
  for (const child of children.slice(0, 8)) {
    lines.push(`    ${clean(child.label)}`);
    for (const leaf of (child.children || []).slice(0, 5)) {
      lines.push(`      ${clean(leaf.label)}`);
    }
  }
  return lines.join('\n');
}
