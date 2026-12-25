import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLanguageSearchQuery,
  buildMermaidFlowchartFromDiagram,
  buildMermaidMindMapFromDiagram,
  buildSortedLangCodesKey,
  buildSyllabusCacheKey,
  buildTopSwapCandidates,
  buildTopicCacheKey,
  buildYoutubeEmbedUrl,
  calculateModeTimelineSeconds,
  calculatePopularityScore,
  calculateProgressStats,
  extractChaptersFromDescription,
  formatDuration,
  formatSkippedDuration,
  formatTimestamp,
  formatTotalStudyTime,
  formatViewCount,
  getLanguageIsoCode,
  getTopicTimelineMeta,
  hasConflictingSubjectKeyword,
  isIndianRegionalLanguage,
  normalizeFlowchartDiagram,
  normalizeLanguageCode,
  normalizeMindMapDiagram,
  normalizeText,
  parseIsoDuration,
  parseManualTopicsInput,
  parseTimestampToSeconds,
  passesTier1ShortQualityFloor,
  passesTier2QuickQualityFloor,
  resolveTopicPlayback,
  sanitizeMermaidText,
  sanitizeYoutubeVideoId,
  selectBestRankedVideo,
  shouldDemoteVideo,
  shouldHardRejectByAudioLanguage,
  validateProfileForm,
} from './studyLogic';
import type { PlaylistTopicItem, VideoCandidate } from '../types';

const makeVideo = (id: string, durationSeconds: number, isVerifiedShort = false): VideoCandidate => ({
  videoId: id,
  title: `Video ${id}`,
  channelTitle: 'Academic Channel',
  thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  durationSeconds,
  durationFormatted: formatDuration(durationSeconds),
  viewCount: 15000,
  descriptionSnippet: 'Clear explanation',
  isVerifiedShort,
});

const baseTopic: PlaylistTopicItem = {
  topicId: 'u1-t0-abc123',
  unitNumber: 1,
  unitTitle: 'Operating Systems Basics',
  title: 'Deadlock Detection & Banker Algorithm',
  cacheKey: 'deadlock_english_1234',
  language: 'English',
  isDerivationHeavy: false,
  shortVideo: makeVideo('shortVid01', 90, true),
  under5MinVideo: makeVideo('quickVid02', 240, false),
  longFormVideo: makeVideo('longVid03', 1420, false),
  backupVideos: [makeVideo('backupVid4', 1200, false)],
  cheatCard: {
    keyFormula: 'Need[i] = Max[i] - Allocation[i]',
    intuitionPoints: ['Check safe sequence', 'Release resources', 'Avoid circular wait'],
  },
  completed: false,
};

test('normalizeText and cache key builders are deterministic', () => {
  assert.equal(normalizeText('  Deadlock & Semaphores (OS)! '), 'deadlock-semaphores-os');
  const k1 = buildTopicCacheKey('Binary Search Trees', 'English');
  const k2 = buildTopicCacheKey('binary  search   trees!!', 'english');
  assert.equal(k1, k2);
  const kHindi = buildTopicCacheKey('Binary Search Trees', 'Hindi');
  assert.notEqual(k1, kHindi);

  const s1 = buildSyllabusCacheKey(
    { subjectTitle: 'DBMS', units: [{ unitNumber: 1, unitTitle: 'Intro', topics: ['ER Model', 'SQL'] }] },
    'English'
  );
  const s2 = buildSyllabusCacheKey(
    { subjectTitle: 'DBMS', units: [{ unitNumber: 1, unitTitle: 'Intro', topics: ['SQL', 'ER Model'] }] },
    'English'
  );
  assert.equal(s1, s2);
});

test('parseIsoDuration and formatDuration handle hours, minutes, seconds', () => {
  assert.equal(parseIsoDuration('PT58S'), 58);
  assert.equal(parseIsoDuration('PT4M5S'), 245);
  assert.equal(parseIsoDuration('PT1H12M3S'), 4323);
  assert.equal(parseIsoDuration('invalid'), 0);
  assert.equal(formatDuration(245), '4:05');
  assert.equal(formatDuration(4323), '1:12:03');
  assert.equal(formatViewCount(1250000), '1.3M views');
  assert.equal(formatViewCount(4200), '4.2K views');
});

test('3-tier exam waterfall selects Tier 1 Short, Tier 2 Under-5, and Tier 3 Fallback properly', () => {
  // Tier 1 Short
  const tier1 = resolveTopicPlayback(baseTopic, 'exam');
  assert.equal(tier1.activeTier, 'short');
  assert.equal(tier1.video?.videoId, 'shortVid01');
  assert.equal(tier1.fallbackToLongFormCard, false);

  // Tier 2 Under 5 min when Short is absent
  const noShortTopic = { ...baseTopic, shortVideo: null };
  const tier2 = resolveTopicPlayback(noShortTopic, 'exam');
  assert.equal(tier2.activeTier, 'under5');
  assert.equal(tier2.video?.videoId, 'quickVid02');

  // Tier 3 Fallback when both Short and Under-5 are missing
  const longOnlyTopic = { ...baseTopic, shortVideo: null, under5MinVideo: null };
  const tier3 = resolveTopicPlayback(longOnlyTopic, 'exam');
  assert.equal(tier3.activeTier, 'long-fallback');
  assert.equal(tier3.fallbackToLongFormCard, true);

  // Tier 3 Fallback when Gemini flags derivation-heavy
  const heavyTopic = { ...baseTopic, isDerivationHeavy: true };
  const heavyResult = resolveTopicPlayback(heavyTopic, 'exam');
  assert.equal(heavyResult.activeTier, 'long-fallback');
  assert.equal(heavyResult.fallbackToLongFormCard, true);

  // 1-click Switch to Long-Form overrides Tier 3 card
  const forcedLong = resolveTopicPlayback(heavyTopic, 'exam', {}, true);
  assert.equal(forcedLong.activeTier, 'long-form');
  assert.equal(forcedLong.video?.videoId, 'longVid03');
  assert.equal(forcedLong.fallbackToLongFormCard, false);
});

test('community voting demotes heavily disliked videos and promotes backup candidates', () => {
  assert.equal(shouldDemoteVideo({ likes: 1, dislikes: 3 }), false); // fewer than 5 total votes
  assert.equal(shouldDemoteVideo({ likes: 2, dislikes: 4 }), true); // 67% dislike ratio

  const ranked = selectBestRankedVideo(baseTopic.longFormVideo, baseTopic.backupVideos, {
    longVid03: { likes: 1, dislikes: 5 },
    backupVid4: { likes: 6, dislikes: 1 },
  });
  assert.equal(ranked.video?.videoId, 'backupVid4');
  assert.equal(ranked.promotedFromBackup, true);

  // Exam mode skips demoted Tier 1 Short and uses Tier 2 Under-5
  const examFallback = resolveTopicPlayback(baseTopic, 'exam', {
    shortVid01: { likes: 1, dislikes: 6 },
  });
  assert.equal(examFallback.activeTier, 'under5');
  assert.equal(examFallback.video?.videoId, 'quickVid02');
});

test('parseManualTopicsInput groups unit headers and plain topics cleanly', () => {
  const parsed = parseManualTopicsInput(
    'Operating Systems',
    `Unit 1: Process Management
- Process Scheduling Algorithms
- CPU Scheduling Gantt Charts
Unit 2: Memory
• Paging and Segmentation`
  );
  assert.equal(parsed.subjectTitle, 'Operating Systems');
  assert.equal(parsed.units.length, 2);
  assert.equal(parsed.units[0].topics.length, 2);
  assert.equal(parsed.units[1].unitTitle, 'Memory');
  assert.equal(parsed.units[1].topics[0], 'Paging and Segmentation');
});

test('calculateProgressStats tracks completion percentage and Up Next accurately', () => {
  const topics = [
    { ...baseTopic, topicId: 't1', title: 'Topic 1' },
    { ...baseTopic, topicId: 't2', title: 'Topic 2' },
    { ...baseTopic, topicId: 't3', title: 'Topic 3' },
  ];
  const stats = calculateProgressStats(topics, ['t1']);
  assert.equal(stats.total, 3);
  assert.equal(stats.completed, 1);
  assert.equal(stats.percent, 33);
  assert.equal(stats.upNextTopic?.topicId, 't2');

  const doneStats = calculateProgressStats(topics, ['t1', 't2', 't3']);
  assert.equal(doneStats.percent, 100);
  assert.equal(doneStats.upNextTopic, null);
});

test('sanitizeYoutubeVideoId and validateProfileForm block invalid inputs', () => {
  assert.equal(sanitizeYoutubeVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(sanitizeYoutubeVideoId('javascript:alert(1)'), '');
  assert.ok(validateProfileForm({ branch: '', year: '2nd Year', semester: 'Semester 1', languages: ['English'] }));
  assert.ok(validateProfileForm({ branch: 'Custom', customBranch: '', year: '2nd Year', semester: 'Semester 1', languages: ['English'] }));
  assert.ok(validateProfileForm({ branch: 'CSE', year: '2nd Year', semester: 'Semester 1', languages: [] }));
  assert.equal(validateProfileForm({ branch: 'CSE', year: '2nd Year', semester: 'Semester 1', languages: ['English', 'Telugu'] }), null);
});

test('timestamp parsing, formatting, chapter extraction, and embed start/end params work accurately', () => {
  assert.equal(parseTimestampToSeconds('02:15'), 135);
  assert.equal(parseTimestampToSeconds('1:04:30'), 3870);
  assert.equal(parseTimestampToSeconds('2:75'), null);
  assert.equal(parseTimestampToSeconds('abc'), null);
  assert.equal(formatTimestamp(135), '02:15');
  assert.equal(formatTimestamp(3870), '1:04:30');
  assert.equal(formatSkippedDuration(135), '2m 15s');
  assert.equal(formatSkippedDuration(45), '45s');
  assert.equal(formatSkippedDuration(120), '2m');

  const chapters = extractChaptersFromDescription(`Welcome back!
00:00 - Intro & Sponsor
02:15 Deadlock Conditions
[14:40] Banker Algorithm Example
Invalid line here`);
  assert.equal(chapters.length, 3);
  assert.equal(chapters[0].timeSeconds, 0);
  assert.equal(chapters[1].timeSeconds, 135);
  assert.equal(chapters[1].title, 'Deadlock Conditions');
  assert.equal(chapters[2].timeSeconds, 880);

  const trimmedEmbed = buildYoutubeEmbedUrl('dQw4w9WgXcQ', false, 135, 880);
  assert.ok(trimmedEmbed.includes('start=135'));
  assert.ok(trimmedEmbed.includes('end=880'));
  assert.ok(trimmedEmbed.includes('rel=0'));
  assert.ok(trimmedEmbed.includes('modestbranding=1'));

  const fullEmbed = buildYoutubeEmbedUrl('dQw4w9WgXcQ', false, 0, null);
  assert.ok(!fullEmbed.includes('start='));
  assert.ok(!fullEmbed.includes('end='));
});

test('Mermaid diagram normalizers and escapers neutralize breaking syntax characters', () => {
  const cleaned = sanitizeMermaidText('O(n log n) & arr[i] = "val" -> C++ {fast};');
  assert.ok(!/[()[\]{}"'<>`;|&]/.test(cleaned));

  const mm = normalizeMindMapDiagram(
    {
      title: 'Binary Trees (O(log n))',
      branches: [
        { label: 'Traversal [DFS]', subtopics: ['Inorder -> sorted', 'Preorder "root"'] },
      ],
    },
    'Fallback'
  );
  const mmSyntax = buildMermaidMindMapFromDiagram(mm);
  assert.ok(mmSyntax.startsWith('mindmap\n'));
  assert.ok(!mmSyntax.includes('[DFS]'));
  assert.ok(!mmSyntax.includes('"root"'));

  const legacyMm = normalizeMindMapDiagram(
    { id: 'r', label: 'Legacy', children: [{ id: 'c1', label: 'Branch A', children: [{ id: 'l1', label: 'Leaf 1' }] }] },
    'Fallback'
  );
  assert.equal(legacyMm.branches.length, 1);
  assert.equal(legacyMm.branches[0].subtopics[0], 'Leaf 1');

  const fc = normalizeFlowchartDiagram(
    {
      title: 'QuickSort (Steps)',
      nodes: [
        { id: '1', label: 'Start [arr]', type: 'start' },
        { id: '2', label: 'len(arr) <= 1?', type: 'decision' },
        { id: '3', label: 'Return arr', type: 'end' },
      ],
      edges: [
        { from: '1', to: '2' },
        { from: '2', to: '3', label: 'Yes (base)' },
      ],
    },
    'QuickSort'
  );
  const fcSyntax = buildMermaidFlowchartFromDiagram(fc);
  assert.ok(fcSyntax.startsWith('flowchart TD\n'));
  assert.ok(fcSyntax.includes('n_1(["Start arr"])'));
  assert.ok(fcSyntax.includes('n_2{"len arr = 1?"}'));
  assert.ok(!fcSyntax.includes('<='));
  assert.ok(fcSyntax.includes('-->|"Yes base"| n_3'));
});

test('getTopicTimelineMeta and mode totals switch accurately between Self-Study and One-Day Batting', () => {
  const shortTopic: PlaylistTopicItem = {
    ...baseTopic,
    topicId: 't1',
    shortVideo: makeVideo('vid_s1', 90, true),
    under5MinVideo: makeVideo('vid_u1', 210, false),
    longFormVideo: makeVideo('vid_l1', 1200, false),
    startSeconds: 120,
    endSeconds: 900,
  };
  const under5Only: PlaylistTopicItem = {
    ...baseTopic,
    topicId: 't2',
    shortVideo: null,
    under5MinVideo: makeVideo('vid_u2', 240, false),
    longFormVideo: makeVideo('vid_l2', 1800, false),
  };
  const heavyTopic: PlaylistTopicItem = {
    ...baseTopic,
    topicId: 't3',
    isDerivationHeavy: true,
    shortVideo: makeVideo('vid_s3', 90, true),
    under5MinVideo: makeVideo('vid_u3', 180, false),
    longFormVideo: makeVideo('vid_l3', 2400, false),
  };

  assert.deepEqual(getTopicTimelineMeta(shortTopic, 'long-form'), {
    label: '13:00',
    durationSeconds: 780,
    tier: 'long-form',
  });
  assert.deepEqual(getTopicTimelineMeta(shortTopic, 'exam'), {
    label: 'Short · 1:30',
    durationSeconds: 90,
    tier: 'short',
  });
  assert.deepEqual(getTopicTimelineMeta(under5Only, 'exam'), {
    label: 'Quick · 4:00',
    durationSeconds: 240,
    tier: 'under5',
  });
  assert.deepEqual(getTopicTimelineMeta(heavyTopic, 'exam'), {
    label: '60s Card · Deep concept',
    durationSeconds: 60,
    tier: 'long-fallback',
  });
  assert.equal(getTopicTimelineMeta(heavyTopic, 'long-form').label, '40:00');

  const selfTotal = calculateModeTimelineSeconds([shortTopic, under5Only, heavyTopic], 'long-form');
  const examTotal = calculateModeTimelineSeconds([shortTopic, under5Only, heavyTopic], 'exam');
  assert.equal(selfTotal, 780 + 1800 + 2400);
  assert.equal(examTotal, 90 + 240 + 60);
  assert.equal(formatTotalStudyTime(selfTotal), '1h 23m');
  assert.equal(formatTotalStudyTime(examTotal), '7m');
});

test('4-layer language filter helpers enforce ISO codes, strict queries, metadata rejection, and backup swap', () => {
  // Accurate ISO 639-1 mapping (specifically Marathi=mr, Bengali=bn)
  assert.equal(getLanguageIsoCode('English'), 'en');
  assert.equal(getLanguageIsoCode('Hindi'), 'hi');
  assert.equal(getLanguageIsoCode('Telugu'), 'te');
  assert.equal(getLanguageIsoCode('Tamil'), 'ta');
  assert.equal(getLanguageIsoCode('Kannada'), 'kn');
  assert.equal(getLanguageIsoCode('Malayalam'), 'ml');
  assert.equal(getLanguageIsoCode('Marathi'), 'mr');
  assert.equal(getLanguageIsoCode('Bengali'), 'bn');

  assert.equal(isIndianRegionalLanguage('Telugu'), true);
  assert.equal(isIndianRegionalLanguage('English'), false);

  // Normalization extracts base prefix and ignores undetermined tags
  assert.equal(normalizeLanguageCode('en-IN'), 'en');
  assert.equal(normalizeLanguageCode('hi-IN'), 'hi');
  assert.equal(normalizeLanguageCode('te_IN'), 'te');
  assert.equal(normalizeLanguageCode('und'), null);
  assert.equal(normalizeLanguageCode(undefined), null);

  // Strict query construction
  assert.equal(
    buildLanguageSearchQuery('Binary Search Trees', 'Telugu', 'long-form'),
    'Binary Search Trees in Telugu explanation'
  );
  assert.equal(
    buildLanguageSearchQuery('Binary Search Trees', 'Telugu', 'exam'),
    'Binary Search Trees Telugu #shorts'
  );
  assert.equal(
    buildLanguageSearchQuery('Deadlock Detection', 'English', 'long-form'),
    'Deadlock Detection explained in English lecture'
  );
  assert.equal(
    buildLanguageSearchQuery('Deadlock Detection', 'English', 'exam'),
    'Deadlock Detection explained in English #shorts'
  );

  // Layer 2 hard metadata rejection
  assert.equal(shouldHardRejectByAudioLanguage('hi-IN', ['Telugu', 'English']), true);
  assert.equal(shouldHardRejectByAudioLanguage('te-IN', ['Telugu', 'English']), false);
  assert.equal(shouldHardRejectByAudioLanguage('en-US', ['Telugu', 'English']), false);
  assert.equal(shouldHardRejectByAudioLanguage('ta', ['English']), true);
  assert.equal(shouldHardRejectByAudioLanguage(undefined, ['Telugu']), false);
  assert.equal(shouldHardRejectByAudioLanguage('', ['Telugu']), false);

  // Cache key isolation via sorted ISO codes
  assert.equal(buildSortedLangCodesKey(['Telugu', 'English']), 'en-te');
  assert.equal(buildSortedLangCodesKey(['English', 'Telugu']), 'en-te');
  const teEn = buildTopicCacheKey('Binary Search Trees', ['Telugu', 'English']);
  const enTe = buildTopicCacheKey('Binary Search Trees', ['English', 'Telugu']);
  const teOnly = buildTopicCacheKey('Binary Search Trees', ['Telugu']);
  assert.equal(teEn, enTe);
  assert.ok(teEn.includes('_en-te_'));
  assert.ok(teOnly.includes('_te_'));
  assert.notEqual(teEn, teOnly);

  // Wrong Language? button skips flagged videoId and promotes backup immediately
  const swapped = resolveTopicPlayback(baseTopic, 'long-form', {}, false, ['longVid03']);
  assert.equal(swapped.video?.videoId, 'backupVid4');
  assert.equal(swapped.promotedFromBackup, true);

  const exhausted = resolveTopicPlayback(
    baseTopic,
    'long-form',
    {},
    false,
    ['longVid03', 'backupVid4', 'quickVid02', 'shortVid01']
  );
  assert.equal(exhausted.video, null);
});

test('quality floors, confidence-weighted popularity formula, conflict filter, and Top 5 swap work accurately', () => {
  // Tier 1 Short quality floor: >= 3000 views AND >= 50 likes
  assert.equal(passesTier1ShortQualityFloor({ ...makeVideo('s_low_views', 55, true), viewCount: 850, likeCount: 80 }), false);
  assert.equal(passesTier1ShortQualityFloor({ ...makeVideo('s_low_likes', 55, true), viewCount: 4000, likeCount: 40 }), false);
  assert.equal(passesTier1ShortQualityFloor({ ...makeVideo('s_good', 55, true), viewCount: 3000, likeCount: 50 }), true);

  // Tier 2 Quick explainer floor: >= 5000 views
  assert.equal(passesTier2QuickQualityFloor({ ...makeVideo('q_low', 180, false), viewCount: 4999 }), false);
  assert.equal(passesTier2QuickQualityFloor({ ...makeVideo('q_good', 180, false), viewCount: 5000 }), true);

  // Fallback chain in One-Day Batting: low-view Short -> Tier 2 (>= 5000 views) -> Tier 3 long-form card
  const lowShortTopic: PlaylistTopicItem = {
    ...baseTopic,
    shortVideo: { ...makeVideo('sub1kShort', 55, true), viewCount: 420, likeCount: 12 },
    under5MinVideo: { ...makeVideo('goodQuick2', 180, false), viewCount: 12000, likeCount: 300 },
  };
  const fellToTier2 = resolveTopicPlayback(lowShortTopic, 'exam');
  assert.equal(fellToTier2.activeTier, 'under5');
  assert.equal(fellToTier2.video?.videoId, 'goodQuick2');

  const lowBothTopic: PlaylistTopicItem = {
    ...lowShortTopic,
    under5MinVideo: { ...makeVideo('weakQuick3', 180, false), viewCount: 1800, likeCount: 40 },
  };
  const fellToTier3 = resolveTopicPlayback(lowBothTopic, 'exam');
  assert.equal(fellToTier3.activeTier, 'long-fallback');
  assert.equal(fellToTier3.fallbackToLongFormCard, true);

  // Confidence-weighted popularityScore formula matches exact specification
  const expected = Number((Math.log10(100001) * 0.6 + ((3000 + 10) / (100000 + 500)) * 40).toFixed(4));
  assert.equal(calculatePopularityScore(100000, 3000), expected);
  // Higher established video beats mediocre barely-threshold video
  assert.ok(calculatePopularityScore(100000, 3000) > calculatePopularityScore(3000, 50));

  // Conflicting programming language / subject rejection
  assert.equal(hasConflictingSubjectKeyword('Pointers Explained in C++ Full Tutorial', 'C Programming', 'Pointers'), true);
  assert.equal(hasConflictingSubjectKeyword('Loops in Java for Beginners', 'C Programming', 'Loops'), true);
  assert.equal(hasConflictingSubjectKeyword('Arrays in Python One Shot', 'C Programming', 'Arrays'), true);
  assert.equal(hasConflictingSubjectKeyword('Pointers in C Programming Full Lecture', 'C Programming', 'Pointers'), false);
  assert.equal(hasConflictingSubjectKeyword('C vs C++ Key Differences', 'C Programming', 'C vs C++'), false);
  assert.equal(hasConflictingSubjectKeyword('Inheritance in JavaScript', 'Java Programming', 'Inheritance'), true);

  // Top 5 swap drawer helper deduplicates, ranks by popularityScore, and caps at 5
  const swapTopic: PlaylistTopicItem = {
    ...baseTopic,
    backupVideos: [
      { ...makeVideo('cand1', 900), viewCount: 20000, likeCount: 400 },
      { ...makeVideo('cand2', 900), viewCount: 250000, likeCount: 8000 },
      { ...makeVideo('cand3', 900), viewCount: 80000, likeCount: 2100 },
      { ...makeVideo('cand4', 900), viewCount: 50000, likeCount: 900 },
      { ...makeVideo('cand5', 900), viewCount: 15000, likeCount: 200 },
      { ...makeVideo('cand6', 900), viewCount: 9000, likeCount: 120 },
    ],
  };
  const top5 = buildTopSwapCandidates(swapTopic);
  assert.equal(top5.length, 5);
  assert.equal(top5[0].videoId, 'cand2');

  // Manual swap override plays chosen cached video immediately
  const manual = resolveTopicPlayback(swapTopic, 'long-form', {}, false, [], 'cand3');
  assert.equal(manual.video?.videoId, 'cand3');
  assert.equal(manual.promotedFromBackup, true);
});


