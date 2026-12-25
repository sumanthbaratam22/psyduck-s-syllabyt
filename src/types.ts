export type StudyMode = 'long-form' | 'exam';

export type ExamTier = 'short' | 'under5' | 'long-fallback';

export type RevisionTab = 'flashcards' | 'summary' | 'mindmap' | 'chat';

export const MAX_TEXT_LEN = 200;
export const MAX_SUBJECT_LEN = 160;
export const MAX_UNIT_TITLE_LEN = 180;
export const MAX_TOPIC_LEN = 240;
export const MAX_LANGUAGES = 6;
export const MAX_UNITS = 15;
export const MAX_TOPICS_PER_UNIT = 30;
export const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export const AVAILABLE_BRANCHES = [
  'CSE',
  'IT',
  'ECE',
  'EEE',
  'Mechanical',
  'Civil',
  'Data Science',
  'AI & ML',
  'Biotechnology',
  'Custom',
] as const;

export const AVAILABLE_YEARS = ['1st Year', '2nd Year', '3rd Year', '4th Year', 'PG / Masters'] as const;

export const AVAILABLE_SEMESTERS = ['Semester 1', 'Semester 2'] as const;

export const AVAILABLE_LANGUAGES = [
  'English',
  'Hindi',
  'Telugu',
  'Tamil',
  'Kannada',
  'Malayalam',
  'Marathi',
  'Bengali',
] as const;

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  branch: string;
  customBranch?: string;
  year: string;
  semester: string;
  languages: string[];
  onboardingComplete: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SyllabusUnitInput {
  unitNumber: number;
  unitTitle: string;
  topics: string[];
}

export interface SyllabusStructure {
  subjectTitle: string;
  units: SyllabusUnitInput[];
}

export type TimestampSource = 'chapters' | 'transcript' | 'community' | 'full';

export interface VideoTimestampInfo {
  startSeconds: number;
  endSeconds: number | null;
  timestampSource: TimestampSource;
  timestampSummary?: string;
  debugReason?: string;
}

export type LanguageMatchStatus = 'exact' | 'english_fallback' | 'none';

export interface VideoCandidate {
  videoId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
  durationSeconds: number;
  durationFormatted: string;
  viewCount: number;
  likeCount?: number;
  popularityScore?: number;
  descriptionSnippet: string;
  isVerifiedShort?: boolean;
  publishedAt?: string;
  defaultAudioLanguage?: string;
  defaultLanguage?: string;
  detectedLanguage?: string;
  languageMatch?: LanguageMatchStatus;
}

export interface CheatCard {
  keyFormula: string;
  intuitionPoints: string[];
}

export interface TopicCacheEntry {
  cacheKey: string;
  normalizedTopic: string;
  language: string;
  displayTopic: string;
  isDerivationHeavy: boolean;
  shortVideo: VideoCandidate | null;
  under5MinVideo: VideoCandidate | null;
  longFormVideo: VideoCandidate | null;
  backupVideos: VideoCandidate[];
  cheatCard: CheatCard;
  startSeconds?: number;
  endSeconds?: number | null;
  timestampSource?: TimestampSource;
  timestampSummary?: string;
  preferredLanguages?: string[];
  detectedLanguage?: string;
  languageMatch?: LanguageMatchStatus;
  source: 'youtube' | 'cache' | 'curated-fallback';
  updatedAtMs: number;
}

export interface PlaylistTopicItem {
  topicId: string;
  unitNumber: number;
  unitTitle: string;
  title: string;
  cacheKey: string;
  language: string;
  preferredLanguages?: string[];
  detectedLanguage?: string;
  languageMatch?: LanguageMatchStatus;
  isDerivationHeavy: boolean;
  shortVideo: VideoCandidate | null;
  under5MinVideo: VideoCandidate | null;
  longFormVideo: VideoCandidate | null;
  backupVideos: VideoCandidate[];
  cheatCard: CheatCard;
  startSeconds?: number;
  endSeconds?: number | null;
  timestampSource?: TimestampSource;
  timestampSummary?: string;
  completed: boolean;
}

export interface PlaylistRecord {
  id: string;
  ownerId: string;
  ownerName: string;
  subjectTitle: string;
  syllabusHash: string;
  language: string;
  defaultMode: StudyMode;
  totalTopics: number;
  completedCount: number;
  completedTopicIds: string[];
  units: SyllabusUnitInput[];
  topics: PlaylistTopicItem[];
  isPublicShare: boolean;
  clonedFromPlaylistId?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface VideoVoteAggregate {
  videoId: string;
  likes: number;
  dislikes: number;
  userVote: 'like' | 'dislike' | null;
}

export interface FlashcardItem {
  id: string;
  front: string;
  back: string;
  status?: 'unseen' | 'got-it' | 'review-again';
}

export interface MindMapNode {
  id: string;
  label: string;
  note?: string;
  children?: MindMapNode[];
}

export type DiagramType = 'mindmap' | 'flowchart';

export interface MindMapBranch {
  label: string;
  subtopics: string[];
}

export interface MindMapDiagram {
  title: string;
  branches: MindMapBranch[];
}

export type FlowchartNodeType = 'start' | 'process' | 'decision' | 'end';

export interface FlowchartNode {
  id: string;
  label: string;
  type: FlowchartNodeType;
}

export interface FlowchartEdge {
  from: string;
  to: string;
  label?: string;
}

export interface FlowchartDiagram {
  title: string;
  nodes: FlowchartNode[];
  edges: FlowchartEdge[];
}

export interface SummaryContent {
  headline: string;
  bulletPoints: string[];
  keyDefinitions: Array<{ term: string; definition: string }>;
  formulas: Array<{ label: string; expression: string }>;
}

export interface RevisionCacheRecord {
  cacheKey: string;
  videoId: string;
  topicTitle: string;
  flashcards?: FlashcardItem[];
  summary?: SummaryContent;
  mindMap?: MindMapDiagram | MindMapNode;
  flowchart?: FlowchartDiagram;
  updatedAtMs: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestampMs: number;
}

export interface ApiHealthStatus {
  ok?: boolean;
  hasGeminiKey?: boolean;
  hasYoutubeKey?: boolean;
  geminiConfigured: boolean;
  youtubeConfigured: boolean;
  modelName: string;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  text: string;
}
