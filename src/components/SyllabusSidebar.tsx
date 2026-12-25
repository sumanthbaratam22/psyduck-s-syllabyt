import React, { useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  Plus,
  Share2,
  Square,
  Trash2,
} from 'lucide-react';
import type { PlaylistRecord, PlaylistTopicItem, StudyMode, VideoVoteAggregate } from '../types';
import {
  calculateModeTimelineSeconds,
  calculateProgressStats,
  formatTotalStudyTime,
  getTopicTimelineMeta,
} from '../utils/studyLogic';

interface SyllabusSidebarProps {
  playlists: PlaylistRecord[];
  activePlaylist: PlaylistRecord | null;
  activeTopicId: string;
  studyMode: StudyMode;
  votesByVideoId?: Record<string, VideoVoteAggregate>;
  onSelectPlaylist: (playlistId: string) => void;
  onSelectTopic: (topic: PlaylistTopicItem) => void;
  onToggleComplete: (topicId: string) => void;
  onOpenCreate: () => void;
  onShareActive: () => void;
  onDeleteActive: () => void;
  onCollapse: () => void;
}

export function SyllabusSidebar({
  playlists,
  activePlaylist,
  activeTopicId,
  studyMode,
  votesByVideoId = {},
  onSelectPlaylist,
  onSelectTopic,
  onToggleComplete,
  onOpenCreate,
  onShareActive,
  onDeleteActive,
  onCollapse,
}: SyllabusSidebarProps) {
  const [collapsedUnits, setCollapsedUnits] = useState<Record<number, boolean>>({});

  const stats = activePlaylist
    ? calculateProgressStats(activePlaylist.topics, activePlaylist.completedTopicIds)
    : { total: 0, completed: 0, percent: 0, upNextTopic: null };

  const totalModeSeconds = activePlaylist
    ? calculateModeTimelineSeconds(activePlaylist.topics, studyMode, votesByVideoId)
    : 0;
  const totalModeLabel = formatTotalStudyTime(totalModeSeconds);

  const completedSet = new Set(activePlaylist?.completedTopicIds || []);

  const toggleUnit = (unitNum: number) => {
    setCollapsedUnits((prev) => ({ ...prev, [unitNum]: !prev[unitNum] }));
  };

  return (
    <aside className="w-full h-full bg-white border-r border-[#E2E8F0] flex flex-col">
      {/* Subject Selector Header */}
      <div className="p-4 border-b border-[#E2E8F0] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#475569]">Subject Playlist</span>
          <div className="flex items-center gap-1">
            {activePlaylist && (
              <button
                type="button"
                onClick={onShareActive}
                aria-label="Share playlist"
                title="Share playlist"
                className="p-1.5 text-[#475569] hover:text-[#4338CA] hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
              >
                <Share2 className="w-4 h-4" />
              </button>
            )}
            {activePlaylist && (
              <button
                type="button"
                onClick={onDeleteActive}
                aria-label="Delete playlist"
                title="Delete playlist"
                className="p-1.5 text-[#475569] hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Collapse syllabus sidebar"
              title="Collapse sidebar"
              className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg transition-colors cursor-pointer"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Select subject playlist"
            value={activePlaylist?.id || ''}
            onChange={(e) => onSelectPlaylist(e.target.value)}
            className="flex-1 min-w-0 px-3 py-2 text-sm font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 truncate"
          >
            {playlists.length === 0 ? (
              <option value="">No subjects yet</option>
            ) : (
              playlists.map((pl) => (
                <option key={pl.id} value={pl.id}>
                  {pl.subjectTitle}
                </option>
              ))
            )}
          </select>
          <button
            type="button"
            onClick={onOpenCreate}
            aria-label="Create new subject playlist"
            title="New Subject"
            className="p-2 bg-[#4338CA] hover:bg-[#3730A3] text-white rounded-lg transition-colors shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        {/* Calm Emerald Progress Bar */}
        {activePlaylist && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#059669] tabular-nums">
                {stats.percent}% completed
              </span>
              <span className="text-[#475569] tabular-nums">
                {stats.completed} / {stats.total} topics
              </span>
            </div>
            <div
              className="w-full h-2 bg-[#E2E8F0] rounded-full overflow-hidden"
              role="progressbar"
              aria-valuenow={stats.percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Syllabus completion progress"
            >
              <div
                className="h-full bg-[#059669] rounded-full transition-all duration-300"
                style={{ width: `${stats.percent}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#475569] pt-0.5">
              <span>{activePlaylist.language}</span>
              <span aria-hidden="true">·</span>
              <span>{activePlaylist.units.length} units</span>
              {totalModeLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`font-medium tabular-nums ${
                      studyMode === 'exam' ? 'text-[#B45309]' : 'text-[#4338CA]'
                    }`}
                  >
                    {studyMode === 'exam' ? 'Exam' : 'Self-Study'} ~{totalModeLabel}
                  </span>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Syllabus Units & Topics Tree */}
      <div className="flex-1 overflow-y-auto study-scroll p-3 space-y-2">
        {!activePlaylist ? (
          <div className="text-center py-10 px-4">
            <p className="text-sm font-medium text-[#0F172A] mb-1">No syllabus loaded</p>
            <p className="text-xs text-[#475569] mb-4">
              Upload a PDF, DOCX, or image to build your first playlist.
            </p>
            <button
              type="button"
              onClick={onOpenCreate}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#4338CA] hover:bg-[#3730A3] text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Subject
            </button>
          </div>
        ) : (
          activePlaylist.units.map((unit) => {
            const unitTopics = activePlaylist.topics.filter((t) => t.unitNumber === unit.unitNumber);
            const isCollapsed = Boolean(collapsedUnits[unit.unitNumber]);
            const unitDoneCount = unitTopics.filter((t) => completedSet.has(t.topicId)).length;

            return (
              <div key={unit.unitNumber} className="rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleUnit(unit.unitNumber)}
                  aria-expanded={!isCollapsed}
                  className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[#F8FAFC] rounded-lg transition-colors cursor-pointer"
                >
                  <div className="min-w-0 flex items-center gap-1.5">
                    {isCollapsed ? (
                      <ChevronRight className="w-4 h-4 text-[#64748B] shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#64748B] shrink-0" />
                    )}
                    <span className="font-heading text-xs font-semibold text-[#0F172A] truncate">
                      Unit {unit.unitNumber}: {unit.unitTitle}
                    </span>
                  </div>
                  <span className="text-xs text-[#64748B] tabular-nums shrink-0">
                    {unitDoneCount}/{unitTopics.length}
                  </span>
                </button>

                {!isCollapsed && (
                  <ul className="mt-1 space-y-1 pl-2">
                    {unitTopics.map((topic) => {
                      const isDone = completedSet.has(topic.topicId);
                      const isActive = topic.topicId === activeTopicId;
                      const isUpNext = stats.upNextTopic?.topicId === topic.topicId;
                      const timelineMeta = getTopicTimelineMeta(topic, studyMode, votesByVideoId);

                      return (
                        <li
                          key={topic.topicId}
                          className={`flex items-start gap-2 px-2.5 py-2 rounded-lg transition-colors ${
                            isActive ? 'bg-indigo-50/80' : 'hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onToggleComplete(topic.topicId)}
                            aria-label={isDone ? `Mark "${topic.title}" incomplete` : `Mark "${topic.title}" complete`}
                            className="mt-0.5 shrink-0 cursor-pointer"
                          >
                            {isDone ? (
                              <CheckSquare className="w-4 h-4 text-[#059669]" />
                            ) : (
                              <Square className="w-4 h-4 text-[#94A3B8] hover:text-[#4338CA]" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => onSelectTopic(topic)}
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <span
                              className={`block text-[13px] leading-snug ${
                                isActive
                                  ? 'font-semibold text-[#3730A3]'
                                  : isDone
                                  ? 'text-[#64748B] line-through decoration-[#CBD5E1]'
                                  : 'text-[#0F172A]'
                              }`}
                            >
                              {topic.title}
                            </span>
                            <span className="flex items-center gap-1.5 text-[11px] text-[#64748B] mt-0.5 tabular-nums">
                              {isUpNext && !isDone && (
                                <>
                                  <span className="font-semibold text-[#4338CA]">Up Next</span>
                                  <span aria-hidden="true">·</span>
                                </>
                              )}
                              <span
                                className={
                                  studyMode === 'exam'
                                    ? timelineMeta.tier === 'long-fallback'
                                      ? 'text-[#B45309] font-medium'
                                      : 'text-[#D97706] font-medium'
                                    : undefined
                                }
                              >
                                {timelineMeta.label}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
