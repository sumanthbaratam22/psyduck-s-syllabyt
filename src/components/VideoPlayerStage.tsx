import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Circle,
  Clock,
  ExternalLink,
  Flag,
  Lightbulb,
  Loader2,
  MapPin,
  PlayCircle,
  RotateCcw,
  ThumbsDown,
  ThumbsUp,
  X,
  Zap,
} from 'lucide-react';
import type {
  PlaylistTopicItem,
  StudyMode,
  VideoVoteAggregate,
} from '../types';
import {
  buildTopSwapCandidates,
  buildYoutubeEmbedUrl,
  formatSkippedDuration,
  formatTimestamp,
  formatViewCount,
  parseTimestampToSeconds,
  resolveTopicPlayback,
} from '../utils/studyLogic';

interface VideoPlayerStageProps {
  subjectTitle: string;
  topic: PlaylistTopicItem | null;
  studyMode: StudyMode;
  forceLongForm: boolean;
  isCompleted: boolean;
  hasNextTopic: boolean;
  resolvingTimestamps?: boolean;
  votesByVideoId: Record<string, VideoVoteAggregate>;
  excludedVideoIds?: string[];
  selectedVideoId?: string | null;
  onChangeMode: (mode: StudyMode) => void;
  onForceLongForm: (forced: boolean) => void;
  onToggleComplete: () => void;
  onNextTopic: () => void;
  onVote: (videoId: string, vote: 'like' | 'dislike') => void;
  onReportWrongLanguage?: (videoId: string, detectedLanguage?: string) => void;
  onSelectSwapVideo?: (videoId: string) => void;
  onPinTopicStart: (startSeconds: number) => Promise<void>;
  onOpenCreate: () => void;
}

export function VideoPlayerStage({
  subjectTitle,
  topic,
  studyMode,
  forceLongForm,
  isCompleted,
  hasNextTopic,
  resolvingTimestamps = false,
  votesByVideoId,
  excludedVideoIds = [],
  selectedVideoId = null,
  onChangeMode,
  onForceLongForm,
  onToggleComplete,
  onNextTopic,
  onVote,
  onReportWrongLanguage,
  onSelectSwapVideo,
  onPinTopicStart,
  onOpenCreate,
}: VideoPlayerStageProps) {
  const [watchFullOverride, setWatchFullOverride] = useState(false);
  const [showPinForm, setShowPinForm] = useState(false);
  const [showSwapDrawer, setShowSwapDrawer] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [savingPin, setSavingPin] = useState(false);

  // Reset overrides when switching topic or mode
  useEffect(() => {
    setWatchFullOverride(false);
    setShowPinForm(false);
    setShowSwapDrawer(false);
    setPinInput(topic?.startSeconds && topic.startSeconds > 0 ? formatTimestamp(topic.startSeconds) : '');
    setPinError('');
  }, [topic?.topicId, studyMode, forceLongForm]);

  if (!topic) {
    return (
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-10 text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-indigo-50 text-[#4338CA] flex items-center justify-center mx-auto">
          <BookOpen className="w-6 h-6" />
        </div>
        <h2 className="font-heading text-xl font-bold text-[#0F172A]">Select a topic or upload a syllabus</h2>
        <p className="text-sm text-[#475569] max-w-md mx-auto">
          Your curated YouTube lectures, One-Day Batting exam recaps, and AI revision tools appear right here.
        </p>
        <button
          type="button"
          onClick={onOpenCreate}
          className="px-5 py-2.5 bg-[#4338CA] hover:bg-[#3730A3] text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
        >
          Create Subject Playlist
        </button>
      </div>
    );
  }

  const resolved = resolveTopicPlayback(
    topic,
    studyMode,
    votesByVideoId,
    forceLongForm,
    excludedVideoIds,
    selectedVideoId
  );
  const swapCandidates = buildTopSwapCandidates(topic, votesByVideoId, excludedVideoIds);
  const canSwap = swapCandidates.length > 1 && Boolean(onSelectSwapVideo);
  const video = resolved.video;
  const isEnglishFallback =
    video?.languageMatch === 'english_fallback' || topic.languageMatch === 'english_fallback';
  const voteStats: VideoVoteAggregate = video
    ? votesByVideoId[video.videoId] || { videoId: video.videoId, likes: 0, dislikes: 0, userVote: null }
    : { videoId: '', likes: 0, dislikes: 0, userVote: null };

  // Precision timestamps apply to standard/long-form lectures (skip intros)
  const isTimestampApplicable = resolved.activeTier === 'long-form';
  const rawStart =
    isTimestampApplicable && typeof topic.startSeconds === 'number' && topic.startSeconds > 0
      ? Math.floor(topic.startSeconds)
      : 0;
  const rawEnd =
    isTimestampApplicable &&
    typeof topic.endSeconds === 'number' &&
    topic.endSeconds > rawStart
      ? Math.floor(topic.endSeconds)
      : null;

  const activeStart = watchFullOverride ? 0 : rawStart;
  const activeEnd = watchFullOverride ? null : rawEnd;
  const embedUrl = video
    ? buildYoutubeEmbedUrl(video.videoId, resolved.activeTier === 'short', activeStart, activeEnd)
    : '';

  const timestampSource = topic.timestampSource || 'full';
  const hasPrecisionClip = rawStart > 0 || (rawEnd !== null && isTimestampApplicable);

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    const parsed = parseTimestampToSeconds(pinInput);
    if (parsed === null) {
      setPinError('Enter time as MM:SS (e.g., 02:15) or H:MM:SS.');
      return;
    }
    if (video && video.durationSeconds > 0 && parsed >= video.durationSeconds - 5) {
      setPinError(`Start time must be before ${formatTimestamp(video.durationSeconds)}.`);
      return;
    }
    setSavingPin(true);
    try {
      await onPinTopicStart(parsed);
      setWatchFullOverride(false);
      setShowPinForm(false);
    } catch {
      setPinError('Could not save pinned timestamp right now.');
    } finally {
      setSavingPin(false);
    }
  };

  const tierLabel =
    resolved.activeTier === 'short'
      ? 'Tier 1 · Verified Educational Short'
      : resolved.activeTier === 'under5'
      ? 'Tier 2 · Quick Explainer (Under 5 min)'
      : resolved.activeTier === 'long-fallback'
      ? 'Tier 3 · Long-Form Recommended'
      : 'Full-Length Conceptual Lecture';

  return (
    <div className="space-y-5">
      {/* Header Row: Topic Context + Study Mode Switch */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#475569] mb-1">
            <span>{subjectTitle}</span>
            <span aria-hidden="true">·</span>
            <span>Unit {topic.unitNumber}: {topic.unitTitle}</span>
          </div>
          <h1 className="font-heading text-xl sm:text-2xl font-bold text-[#0F172A] leading-tight">
            {topic.title}
          </h1>
        </div>

        {/* Mode Switch Segmented Control */}
        <div
          className="inline-flex items-center p-1 bg-[#E2E8F0]/70 rounded-xl shrink-0 self-start sm:self-center"
          role="group"
          aria-label="Study mode"
        >
          <button
            type="button"
            onClick={() => {
              onForceLongForm(false);
              onChangeMode('long-form');
            }}
            aria-pressed={studyMode === 'long-form'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              studyMode === 'long-form'
                ? 'bg-white text-[#4338CA] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Self-Study
          </button>
          <button
            type="button"
            onClick={() => {
              onForceLongForm(false);
              onChangeMode('exam');
            }}
            aria-pressed={studyMode === 'exam'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              studyMode === 'exam'
                ? 'bg-[#FEF3C7] text-[#B45309] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            One-Day Batting
          </button>
        </div>
      </div>

      {/* Main Stage: Either Tier 3 Recommendation Card + 60s Cheat Card OR YouTube IFrame Player */}
      {resolved.fallbackToLongFormCard ? (
        <div className="bg-white border border-amber-200 rounded-2xl overflow-hidden">
          <div className="bg-[#FEF3C7]/70 px-6 py-5 border-b border-amber-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-[#B45309] inline-flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5" />
                One-Day Batting · Tier 3 Fallback
              </p>
              <h2 className="font-heading text-lg font-bold text-[#0F172A]">
                Recommended: Watch a Long-Form Video for a better explanation
              </h2>
              <p className="text-sm text-[#475569]">{resolved.reason}</p>
            </div>
            {topic.longFormVideo && (
              <button
                type="button"
                onClick={() => onForceLongForm(true)}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#D97706] hover:bg-[#B45309] text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <PlayCircle className="w-4 h-4" />
                Switch to Long-Form Video
              </button>
            )}
          </div>

          {/* 60-Second AI Cheat Card */}
          <div className="p-6 space-y-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
              <Lightbulb className="w-4 h-4 text-[#D97706]" />
              60-Second AI Cheat Card
            </div>

            <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
              <span className="block text-xs text-[#475569] mb-1">Key Formula / Core Rule</span>
              <p className="font-mono text-sm sm:text-base font-semibold text-[#0F172A] break-words">
                {topic.cheatCard.keyFormula}
              </p>
            </div>

            <div>
              <span className="block text-xs font-medium text-[#475569] mb-2.5">3-Point Exam Intuition</span>
              <ul className="space-y-2.5">
                {topic.cheatCard.intuitionPoints.slice(0, 3).map((point, idx) => (
                  <li key={idx} className="flex items-start gap-2.5 text-sm text-[#0F172A] leading-relaxed">
                    <span className="w-5 h-5 rounded-full bg-indigo-50 text-[#4338CA] text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                      {idx + 1}
                    </span>
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>

            {topic.longFormVideo && (
              <div className="pt-4 border-t border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span className="text-xs text-[#475569] truncate">
                  Ready lecture: <span className="font-medium text-[#0F172A]">{topic.longFormVideo.title}</span>{' '}
                  <span className="tabular-nums text-[#64748B]">({topic.longFormVideo.durationFormatted})</span>
                </span>
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  {canSwap && (
                    <button
                      type="button"
                      onClick={() => setShowSwapDrawer((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#E2E8F0] bg-white text-[#475569] hover:border-[#4338CA] hover:text-[#4338CA] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      Try another video
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onToggleComplete}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                      isCompleted
                        ? 'bg-emerald-50 border-emerald-300 text-[#059669]'
                        : 'bg-white border-[#E2E8F0] text-[#0F172A] hover:border-[#059669] hover:text-[#059669]'
                    }`}
                  >
                    {isCompleted ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Circle className="w-3.5 h-3.5" />}
                    {isCompleted ? 'Completed' : 'Mark Complete'}
                  </button>
                  {hasNextTopic && (
                    <button
                      type="button"
                      onClick={onNextTopic}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#4338CA] hover:bg-[#3730A3] text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                    >
                      Next Topic
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : video && embedUrl ? (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
          {/* Compact Precision Timestamp Strip above video player */}
          {isTimestampApplicable && (
            <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#475569] min-w-0">
                  {resolvingTimestamps ? (
                    <span className="inline-flex items-center gap-1.5 text-[#4338CA] font-medium">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Finding exact concept start…
                    </span>
                  ) : hasPrecisionClip && !watchFullOverride ? (
                    <>
                      <span className="inline-flex items-center gap-1 font-semibold text-[#B45309]">
                        <Zap className="w-3.5 h-3.5" />
                        {rawStart > 0
                          ? `Skipped ${formatSkippedDuration(rawStart)} intro`
                          : 'Focused topic segment'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums text-[#0F172A] font-medium">
                        Playing {formatTimestamp(rawStart)} – {rawEnd !== null ? formatTimestamp(rawEnd) : formatTimestamp(video.durationSeconds)}
                      </span>
                      {timestampSource === 'community' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#059669] font-medium">Community pin</span>
                        </>
                      )}
                      {timestampSource === 'chapters' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>From chapters</span>
                        </>
                      )}
                      {timestampSource === 'transcript' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>From transcript</span>
                        </>
                      )}
                    </>
                  ) : hasPrecisionClip && watchFullOverride ? (
                    <span className="inline-flex items-center gap-1.5 text-[#475569]">
                      <Clock className="w-3.5 h-3.5" />
                      Playing full video from <span className="tabular-nums font-medium text-[#0F172A]">00:00</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-[#475569] font-medium">
                      <Clock className="w-3.5 h-3.5" />
                      Full Lecture
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {hasPrecisionClip && (
                    <button
                      type="button"
                      onClick={() => setWatchFullOverride((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:border-[#4338CA] hover:text-[#4338CA] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      {watchFullOverride ? 'Back to Topic Clip' : 'Watch Full Video'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPinError('');
                      setPinInput(rawStart > 0 ? formatTimestamp(rawStart) : '');
                      setShowPinForm((prev) => !prev);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#4338CA] bg-indigo-50/70 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <MapPin className="w-3 h-3" />
                    {hasPrecisionClip ? 'Edit Start' : 'Pin Topic Start'}
                  </button>
                </div>
              </div>

              {showPinForm && (
                <form
                  onSubmit={(e) => void handleSavePin(e)}
                  className="pt-2 border-t border-[#E2E8F0] flex flex-wrap items-center gap-2"
                >
                  <label htmlFor="pin-start-input" className="text-xs text-[#475569]">
                    Concept starts at
                  </label>
                  <input
                    id="pin-start-input"
                    type="text"
                    value={pinInput}
                    onChange={(e) => {
                      setPinInput(e.target.value);
                      setPinError('');
                    }}
                    placeholder="02:15"
                    className="w-24 px-2.5 py-1 text-xs font-mono tabular-nums bg-white border border-[#E2E8F0] rounded-md focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA]"
                  />
                  <button
                    type="submit"
                    disabled={savingPin}
                    className="inline-flex items-center gap-1 px-3 py-1 bg-[#4338CA] hover:bg-[#3730A3] text-white text-xs font-semibold rounded-md transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
                  >
                    {savingPin && <Loader2 className="w-3 h-3 animate-spin" />}
                    Save Pin
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowPinForm(false);
                      setPinError('');
                    }}
                    className="px-2 py-1 text-xs font-medium text-[#475569] hover:text-[#0F172A] cursor-pointer"
                  >
                    Cancel
                  </button>
                  {pinError && <span className="text-xs text-rose-600">{pinError}</span>}
                </form>
              )}
            </div>
          )}

          <div className="relative w-full aspect-video bg-[#0F172A]">
            <iframe
              key={`${video.videoId}-${resolved.activeTier}-${activeStart}-${activeEnd ?? 'end'}`}
              src={embedUrl}
              title={video.title}
              className="w-full h-full border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>

          <div className="p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#475569]">
                  <span className={resolved.activeTier === 'short' || resolved.activeTier === 'under5' ? 'font-semibold text-[#B45309]' : 'font-semibold text-[#4338CA]'}>
                    {tierLabel}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{video.channelTitle}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{video.durationFormatted}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatViewCount(video.viewCount)}</span>
                  {resolved.promotedFromBackup && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#059669] font-medium">Top community-ranked backup</span>
                    </>
                  )}
                </div>
                <h2 className="font-heading text-base sm:text-lg font-semibold text-[#0F172A] leading-snug">
                  {video.title}
                </h2>
                {isEnglishFallback && (
                  <p className="inline-flex items-center gap-1.5 px-2.5 py-1 mt-1 rounded-md bg-[#FEF3C7] border border-amber-200 text-xs font-medium text-[#B45309]">
                    English fallback — no {topic.language} video found
                  </p>
                )}
                {topic.timestampSummary && hasPrecisionClip && !watchFullOverride && (
                  <p className="text-xs text-[#475569] leading-relaxed">{topic.timestampSummary}</p>
                )}
              </div>

              <a
                href={`https://www.youtube.com/watch?v=${encodeURIComponent(video.videoId)}${activeStart > 0 ? `&t=${activeStart}s` : ''}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#4338CA] whitespace-nowrap shrink-0"
              >
                Open on YouTube
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            {/* Action Bar: Voting + Complete + Next */}
            <div className="pt-4 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
              {/* Community Like / Dislike */}
              <div className="flex items-center gap-2" role="group" aria-label="Rate this video">
                <button
                  type="button"
                  onClick={() => onVote(video.videoId, 'like')}
                  aria-pressed={voteStats.userVote === 'like'}
                  aria-label="Thumbs up helpful video"
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    voteStats.userVote === 'like'
                      ? 'bg-emerald-50 border-emerald-300 text-[#059669]'
                      : 'bg-white border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                  }`}
                >
                  <ThumbsUp className="w-3.5 h-3.5" />
                  <span className="tabular-nums">{voteStats.likes}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onVote(video.videoId, 'dislike')}
                  aria-pressed={voteStats.userVote === 'dislike'}
                  aria-label="Thumbs down unhelpful video"
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    voteStats.userVote === 'dislike'
                      ? 'bg-rose-50 border-rose-300 text-rose-700'
                      : 'bg-white border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                  }`}
                >
                  <ThumbsDown className="w-3.5 h-3.5" />
                  <span className="tabular-nums">{voteStats.dislikes}</span>
                </button>
                {onReportWrongLanguage && (
                  <button
                    type="button"
                    onClick={() => onReportWrongLanguage(video.videoId, video.detectedLanguage || topic.detectedLanguage)}
                    aria-label="Report wrong language and switch to next backup video"
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#E2E8F0] bg-white text-[#475569] hover:border-amber-300 hover:bg-[#FEF3C7]/60 hover:text-[#B45309] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    Wrong Language?
                  </button>
                )}
                {canSwap && (
                  <button
                    type="button"
                    onClick={() => setShowSwapDrawer((prev) => !prev)}
                    aria-expanded={showSwapDrawer}
                    aria-label="Open swap video drawer with top ranked cached alternatives"
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      showSwapDrawer
                        ? 'bg-indigo-50 border-indigo-300 text-[#4338CA]'
                        : 'bg-white border-[#E2E8F0] text-[#475569] hover:border-[#4338CA] hover:text-[#4338CA]'
                    }`}
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    Try another video ({swapCandidates.length})
                  </button>
                )}
                {forceLongForm && studyMode === 'exam' && (
                  <button
                    type="button"
                    onClick={() => onForceLongForm(false)}
                    className="ml-1 text-xs font-medium text-[#B45309] hover:underline cursor-pointer"
                  >
                    Return to Exam Card
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onToggleComplete}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    isCompleted
                      ? 'bg-emerald-50 border-emerald-300 text-[#059669]'
                      : 'bg-white border-[#E2E8F0] text-[#0F172A] hover:border-[#059669] hover:text-[#059669]'
                  }`}
                >
                  {isCompleted ? <CheckCircle2 className="w-4 h-4" /> : <Circle className="w-4 h-4" />}
                  {isCompleted ? 'Completed' : 'Mark Complete'}
                </button>

                {hasNextTopic && (
                  <button
                    type="button"
                    onClick={onNextTopic}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#4338CA] hover:bg-[#3730A3] text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                  >
                    Next Topic
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-10 text-center space-y-3">
          <p className="font-heading text-base font-semibold text-[#0F172A]">No video found for this topic yet</p>
          <p className="text-sm text-[#475569]">
            Use the 60-Second Cheat Card or AI Study Tools on the right to revise this concept.
          </p>
        </div>
      )}

      {/* Expandable Swap Video (Top 5) Drawer — 0 API calls */}
      {showSwapDrawer && canSwap && onSelectSwapVideo && (
        <div
          className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden shadow-xs"
          role="region"
          aria-label="Swap video top ranked alternatives"
        >
          <div className="px-5 py-3.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-heading text-sm font-semibold text-[#0F172A]">
                Swap Video (Top {swapCandidates.length})
              </h3>
              <p className="text-xs text-[#475569]">
                Cached high-quality alternatives ranked by views and confidence-weighted likes. Switches instantly.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowSwapDrawer(false)}
              aria-label="Close swap video drawer"
              className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-[#E2E8F0]/60 rounded-lg cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="divide-y divide-[#E2E8F0]">
            {swapCandidates.map((cand, idx) => {
              const isActive = video?.videoId === cand.videoId && !resolved.fallbackToLongFormCard;
              return (
                <button
                  key={cand.videoId}
                  type="button"
                  onClick={() => {
                    onSelectSwapVideo(cand.videoId);
                    setShowSwapDrawer(false);
                  }}
                  className={`w-full px-4 py-3 text-left flex items-center gap-3.5 transition-colors cursor-pointer ${
                    isActive ? 'bg-indigo-50/70' : 'hover:bg-[#F8FAFC]'
                  }`}
                >
                  <div className="relative w-28 aspect-video rounded-lg overflow-hidden bg-[#0F172A] shrink-0">
                    <img
                      src={cand.thumbnailUrl}
                      alt={cand.title}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                    <span className="absolute bottom-1 right-1 px-1.5 py-0.5 bg-[#0F172A]/85 text-white text-[10px] font-mono tabular-nums rounded">
                      {cand.durationFormatted}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-[#475569] tabular-nums">#{idx + 1}</span>
                      {isActive && (
                        <span className="text-[#4338CA] font-semibold">Playing now</span>
                      )}
                      {cand.isVerifiedShort && (
                        <span className="text-[#B45309] font-medium">Short</span>
                      )}
                      {!cand.isVerifiedShort && cand.durationSeconds <= 300 && (
                        <span className="text-[#B45309] font-medium">Quick</span>
                      )}
                    </div>
                    <p className="text-sm font-medium text-[#0F172A] line-clamp-1">{cand.title}</p>
                    <p className="text-xs text-[#475569] truncate tabular-nums">
                      {cand.channelTitle} · {formatViewCount(cand.viewCount)}
                      {typeof cand.likeCount === 'number' && cand.likeCount > 0
                        ? ` · ${cand.likeCount.toLocaleString()} likes`
                        : ''}
                    </p>
                  </div>

                  <span
                    className={`text-xs font-semibold shrink-0 whitespace-nowrap ${
                      isActive ? 'text-[#4338CA]' : 'text-[#475569]'
                    }`}
                  >
                    {isActive ? 'Active' : 'Play'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Always-accessible Quick Formula Strip underneath regular player */}
      {!resolved.fallbackToLongFormCard && topic.cheatCard && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-xs font-medium text-[#475569] block mb-0.5">Quick Exam Formula</span>
            <p className="font-mono text-xs sm:text-sm font-semibold text-[#0F172A] truncate">
              {topic.cheatCard.keyFormula}
            </p>
          </div>
          {studyMode === 'long-form' && (
            <button
              type="button"
              onClick={() => onChangeMode('exam')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D97706] hover:text-[#B45309] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" />
              Try Quick Exam Recap
            </button>
          )}
        </div>
      )}
    </div>
  );
}
