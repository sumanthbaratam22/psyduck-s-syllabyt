import dotenv from 'dotenv';
dotenv.config();

import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import multer from 'multer';
import mammoth from 'mammoth';
import { GoogleGenAI } from '@google/genai';
import {
  buildLanguageSearchQuery,
  buildTopicCacheKey,
  calculatePopularityScore,
  extractChaptersFromDescription,
  formatDuration,
  formatTimestamp,
  getLanguageIsoCode,
  hasConflictingSubjectKeyword,
  isIndianRegionalLanguage,
  normalizeFlowchartDiagram,
  normalizeLanguageCode,
  normalizeMindMapDiagram,
  normalizePreferredLanguages,
  normalizeText,
  parseIsoDuration,
  passesTier1ShortQualityFloor,
  passesTier2QuickQualityFloor,
  sanitizeYoutubeVideoId,
  shouldHardRejectByAudioLanguage,
} from '../src/utils/studyLogic.ts';
import type {
  CheatCard,
  FlashcardItem,
  LanguageMatchStatus,
  StudyMode,
  SummaryContent,
  SyllabusStructure,
  VideoCandidate,
  VideoTimestampInfo,
} from '../src/types.ts';

const MODEL_NAME = 'gemini-3.5-flash-lite';
// Keep uploads safely below Vercel's 4.5 MB serverless request body limit
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

// Strictly in-memory upload handling (never writes temp files to disk)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const validExt = ['.pdf', '.docx', '.doc', '.jpg', '.jpeg', '.png', '.webp'].includes(ext);
    if (ALLOWED_UPLOAD_MIMES.has(file.mimetype) || validExt) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file type. Please upload PDF, DOCX, JPG, or PNG.'));
    }
  },
});

function resolveAllowedOrigin(req: Request): string | null {
  const origin = req.headers.origin;
  if (!origin || typeof origin !== 'string') return null;

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return null;
  }

  const hostHeader = (req.headers['x-forwarded-host'] || req.headers.host || '')
    .toString()
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (hostHeader && parsedOrigin.host.toLowerCase() === hostHeader) {
    return origin;
  }

  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      if (parsedOrigin.origin === new URL(appUrl).origin) return origin;
    } catch {
      // Ignore malformed APP_URL
    }
  }

  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (vercelUrl && parsedOrigin.host.toLowerCase() === vercelUrl.toLowerCase()) {
    return origin;
  }

  if (parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1') {
    return origin;
  }

  return null;
}

function getGeminiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getYoutubeKey(): string {
  return process.env.YOUTUBE_API_KEY?.trim() || '';
}

function formatUpstreamError(
  error: unknown,
  serviceName: 'Gemini' | 'YouTube'
): { ok: false; status: number; message: string; code: string } {
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();
  if (lower.includes('quota') || lower.includes('resource_exhausted') || lower.includes('429')) {
    return {
      ok: false,
      status: 429,
      code: 'QUOTA_EXCEEDED',
      message: `${serviceName} API quota has been exceeded. Cached playlists remain available with zero API calls.`,
    };
  }
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      ok: false,
      status: 403,
      code: 'KEY_INVALID',
      message: `${serviceName} API key could not be verified. Check your server environment variables.`,
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      ok: false,
      status: 404,
      code: 'MODEL_NOT_FOUND',
      message: `${serviceName} requested resource or model (${MODEL_NAME}) was not found.`,
    };
  }
  return {
    ok: false,
    status: 500,
    code: 'UPSTREAM_ERROR',
    message: `${serviceName} request failed: ${raw.slice(0, 220)}`,
  };
}

/**
 * Safely parse JSON returned by Gemini (strips markdown fences if present).
 */
function parseModelJson<T>(rawText: string | undefined, fallback: T): T {
  if (!rawText) return fallback;
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    return fallback;
  }
}

/**
 * Verify whether a YouTube video ID actually exists as a Short via HEAD check.
 * Strictly constructs an allowlisted YouTube URL from a sanitized video ID.
 */
async function verifyYoutubeShortHead(videoId: string): Promise<boolean> {
  const safeId = sanitizeYoutubeVideoId(videoId);
  if (!safeId) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
  try {
    const targetUrl = `https://www.youtube.com/shorts/${encodeURIComponent(safeId)}`;
    const res = await fetch(targetUrl, {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; SyllabiStreamVerifier/1.0)',
      },
    });
    return res.status === 200;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function isAllowedCaptionHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'www.youtube.com' || host === 'youtube.com' || host === 'video.google.com';
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code < 1114111 ? String.fromCharCode(code) : '';
    });
}

/**
 * Attempt to retrieve timed captions for a sanitized YouTube video ID strictly from allowlisted YouTube hosts.
 * Returns compact `[MM:SS] text` lines, or empty string when captions are unavailable.
 */
async function fetchYoutubeTimedTranscript(videoId: string): Promise<string> {
  const safeId = sanitizeYoutubeVideoId(videoId);
  if (!safeId) return '';

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);

  try {
    const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(safeId)}&hl=en`;
    const watchRes = await fetch(watchUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!watchRes.ok) return '';
    const html = await watchRes.text();

    // Extract captionTracks JSON snippet safely
    const tracksMatch = html.match(/"captionTracks"\s*:\s*(\[\{[\s\S]*?\}\])/);
    if (!tracksMatch) return '';

    let tracks: Array<{ baseUrl?: string; languageCode?: string; kind?: string }> = [];
    try {
      tracks = JSON.parse(tracksMatch[1]) as Array<{ baseUrl?: string; languageCode?: string; kind?: string }>;
    } catch {
      return '';
    }
    if (!Array.isArray(tracks) || tracks.length === 0) return '';

    const preferred =
      tracks.find((t) => t.languageCode?.startsWith('en') && t.kind !== 'asr') ||
      tracks.find((t) => t.languageCode?.startsWith('en')) ||
      tracks[0];
    if (!preferred?.baseUrl || typeof preferred.baseUrl !== 'string') return '';

    let captionUrl: URL;
    try {
      captionUrl = new URL(preferred.baseUrl);
    } catch {
      return '';
    }
    if (captionUrl.protocol !== 'https:' || !isAllowedCaptionHost(captionUrl.hostname)) {
      return '';
    }

    captionUrl.searchParams.set('fmt', 'json3');
    const capRes = await fetch(captionUrl.toString(), {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; SyllabiStreamCaptions/1.0)',
      },
    });
    if (!capRes.ok) return '';

    const rawBody = await capRes.text();
    const lines: string[] = [];

    if (rawBody.trim().startsWith('{')) {
      try {
        const json3 = JSON.parse(rawBody) as {
          events?: Array<{ tStartMs?: number; segs?: Array<{ utf8?: string }> }>;
        };
        let lastBucket = -1;
        for (const ev of json3.events || []) {
          const text = (ev.segs || [])
            .map((s) => s.utf8 || '')
            .join('')
            .replace(/\s+/g, ' ')
            .trim();
          if (!text || typeof ev.tStartMs !== 'number') continue;
          const secs = Math.floor(ev.tStartMs / 1000);
          // Group into ~10-second windows to keep prompt compact & accurate
          const bucket = Math.floor(secs / 10);
          if (bucket !== lastBucket) {
            lines.push(`[${formatTimestamp(secs)}] ${text}`);
            lastBucket = bucket;
          } else if (lines.length > 0 && lines[lines.length - 1].length < 220) {
            lines[lines.length - 1] += ` ${text}`;
          }
          if (lines.length >= 160) break;
        }
      } catch {
        return '';
      }
    } else {
      // Fallback XML <text start="12.3" dur="4.0">...</text>
      const textRegex = /<text[^>]*start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g;
      let match: RegExpExecArray | null;
      let lastBucket = -1;
      while ((match = textRegex.exec(rawBody)) !== null) {
        const secs = Math.floor(Number(match[1]) || 0);
        const content = decodeXmlEntities(match[2].replace(/<[^>]+>/g, ' '))
          .replace(/\s+/g, ' ')
          .trim();
        if (!content) continue;
        const bucket = Math.floor(secs / 10);
        if (bucket !== lastBucket) {
          lines.push(`[${formatTimestamp(secs)}] ${content}`);
          lastBucket = bucket;
        } else if (lines.length > 0 && lines[lines.length - 1].length < 220) {
          lines[lines.length - 1] += ` ${content}`;
        }
        if (lines.length >= 160) break;
      }
    }

    return lines.join('\n').slice(0, 12000);
  } catch {
    return '';
  } finally {
    clearTimeout(timeout);
  }
}

function sanitizeTimestampRange(
  rawStart: unknown,
  rawEnd: unknown,
  durationSeconds: number
): { startSeconds: number; endSeconds: number | null } {
  const maxDur = durationSeconds > 0 ? Math.min(durationSeconds, 86400) : 86400;
  let start = Math.floor(Number(rawStart));
  if (!Number.isFinite(start) || start < 0 || start >= maxDur - 10) {
    start = 0;
  }
  let end: number | null = null;
  if (rawEnd !== null && rawEnd !== undefined && rawEnd !== '') {
    const parsedEnd = Math.floor(Number(rawEnd));
    if (Number.isFinite(parsedEnd) && parsedEnd > start + 15 && parsedEnd <= maxDur) {
      end = parsedEnd;
    }
  }
  return { startSeconds: start, endSeconds: end };
}

/**
 * 3-Tier Precision Timestamp Waterfall:
 * Tier 1: Parse MM:SS / HH:MM:SS chapter timestamps from snippet.description + match via gemini-3.5-flash-lite.
 * Tier 2: Pass the YouTube URL directly to gemini-3.5-flash-lite (resilient on Vercel/datacenter IPs where scrapers are blocked),
 *         with optional timed-transcript backup only if direct video analysis throws.
 * Tier 3: Safe fallback to { startSeconds: 0, endSeconds: null, timestampSource: 'full' } with debugReason.
 */
async function resolveTopicTimestamps(
  ai: GoogleGenAI | null,
  videoId: string,
  fullDescription: string,
  durationSeconds: number,
  topicTitle: string,
  subjectTitle: string,
  initialNotes: string[] = []
): Promise<VideoTimestampInfo> {
  const safeId = sanitizeYoutubeVideoId(videoId);
  const reasons: string[] = [...initialNotes];

  const logAndReturn = (info: VideoTimestampInfo): VideoTimestampInfo => {
    console.log('[timestamps]', {
      videoId: safeId || videoId,
      topicTitle,
      timestampSource: info.timestampSource,
      startSeconds: info.startSeconds,
      endSeconds: info.endSeconds,
      debugReason: info.debugReason || 'ok',
    });
    return info;
  };

  if (!ai) {
    return logAndReturn({
      startSeconds: 0,
      endSeconds: null,
      timestampSource: 'full',
      debugReason: [...reasons, 'gemini_api_key_missing'].join(' | '),
    });
  }

  if (!safeId) {
    return logAndReturn({
      startSeconds: 0,
      endSeconds: null,
      timestampSource: 'full',
      debugReason: [...reasons, 'invalid_video_id'].join(' | '),
    });
  }

  const timestampSchema = {
    type: 'object',
    properties: {
      startSeconds: { type: 'integer' },
      endSeconds: { type: ['integer', 'null'] },
      summary: { type: 'string' },
    },
    required: ['startSeconds', 'endSeconds', 'summary'],
  };

  const durationHint =
    durationSeconds > 0
      ? `${durationSeconds} seconds (${formatTimestamp(durationSeconds)})`
      : 'unknown';

  // Tier 1: Description Chapters (MM:SS / HH:MM:SS)
  const chapters = extractChaptersFromDescription(fullDescription);
  if (chapters.length >= 1) {
    try {
      const prompt = `You are selecting the exact video segment for the college syllabus topic "${topicTitle}"${subjectTitle ? ` in "${subjectTitle}"` : ''}.
Video total duration: ${durationHint}.
Available description chapters:
${chapters.map((c) => `- ${c.timeFormatted} (${c.timeSeconds}s): ${c.title}`).join('\n')}

Rules:
- Skip channel intros, greetings, sponsor reads, exam pep talks, and unrelated topics.
- Set startSeconds to the exact chapter start (integer seconds) where "${topicTitle}" begins explaining.
- Set endSeconds to the start of the next unrelated chapter (or null if it runs until the end of the video).
- If the whole video covers "${topicTitle}" starting right after an intro, start right after the intro.
- summary: concise 1-sentence note (max 140 chars) describing what plays in this segment.`;

      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        input: prompt,
        generation_config: { thinking_level: 'minimal' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: timestampSchema,
        },
      });

      const parsed = parseModelJson<{
        startSeconds?: number;
        endSeconds?: number | null;
        summary?: string;
      }>(interaction.output_text, {});

      const range = sanitizeTimestampRange(parsed.startSeconds, parsed.endSeconds, durationSeconds);
      if (range.startSeconds > 0 || range.endSeconds !== null) {
        return logAndReturn({
          startSeconds: range.startSeconds,
          endSeconds: range.endSeconds,
          timestampSource: 'chapters',
          timestampSummary: parsed.summary ? String(parsed.summary).trim().slice(0, 180) : undefined,
          debugReason: `tier1_chapters_matched(${chapters.length})`,
        });
      }
      reasons.push(`tier1_chapters_returned_full_range(parsed=${JSON.stringify({ s: parsed.startSeconds, e: parsed.endSeconds })})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      reasons.push(`tier1_chapters_error:${msg.slice(0, 140)}`);
    }
  } else {
    reasons.push(fullDescription ? 'tier1_no_chapters_in_description' : 'tier1_empty_description');
  }

  // Tier 2: Direct YouTube URL analysis via gemini-3.5-flash-lite (avoids scraper IP blocks on Vercel)
  let tier2DirectFailed = false;
  try {
    const youtubeUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(safeId)}`;
    const prompt = `Watch this YouTube video and find the exact integer timestamps where the college syllabus topic "${topicTitle}"${subjectTitle ? ` in "${subjectTitle}"` : ''} is actually taught.
Video total duration: ${durationHint}.

Return strict JSON matching the schema with:
- startSeconds: integer seconds where the actual explanation begins (explicitly skip channel intros, greetings, logo stings, subscribe reminders, sponsor reads, and unrelated prior topics). If the topic truly begins within the first 10 seconds with zero intro/fluff, return 0.
- endSeconds: integer seconds where this topic finishes before unrelated wrap-up/outro/next topic, or null if it runs to the end of the video.
- summary: concise 1-sentence note (max 140 chars) describing what plays in this segment.`;

    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      input: [
        { type: 'video', uri: youtubeUrl },
        { type: 'text', text: prompt },
      ],
      generation_config: { thinking_level: 'minimal' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: timestampSchema,
      },
    });

    const parsed = parseModelJson<{
      startSeconds?: number;
      endSeconds?: number | null;
      summary?: string;
    }>(interaction.output_text, {});

    const range = sanitizeTimestampRange(parsed.startSeconds, parsed.endSeconds, durationSeconds);
    if (range.startSeconds > 0 || range.endSeconds !== null) {
      return logAndReturn({
        startSeconds: range.startSeconds,
        endSeconds: range.endSeconds,
        timestampSource: 'transcript',
        timestampSummary: parsed.summary ? String(parsed.summary).trim().slice(0, 180) : undefined,
        debugReason: 'tier2_gemini_youtube_url_matched',
      });
    }
    reasons.push(`tier2_gemini_youtube_returned_full_range(parsed=${JSON.stringify({ s: parsed.startSeconds, e: parsed.endSeconds })})`);
  } catch (err) {
    tier2DirectFailed = true;
    const msg = err instanceof Error ? err.message : String(err);
    reasons.push(`tier2_gemini_youtube_error:${msg.slice(0, 160)}`);
  }

  // Tier 2b: Timed Transcript backup only if direct YouTube URL analysis threw an error
  if (tier2DirectFailed) {
    try {
      const transcript = await fetchYoutubeTimedTranscript(safeId);
      if (transcript.length > 80) {
        const prompt = `You are finding the exact start and end timestamps where the college syllabus topic "${topicTitle}"${subjectTitle ? ` in "${subjectTitle}"` : ''} is explained.
Video total duration: ${durationHint}.
Timed transcript lines ([MM:SS] text):
${transcript}

Rules:
- Explicitly skip channel intros, greetings, subscribe reminders, sponsor reads, and unrelated topics.
- Return startSeconds (integer seconds) where the actual concept explanation starts.
- Return endSeconds (integer seconds) where this topic finishes before unrelated wrap-up/outro, or null if it runs to the end.
- If the video genuinely begins explaining the concept within the first 10 seconds, return startSeconds: 0.
- summary: concise 1-sentence note (max 140 chars).`;

        const interaction = await ai.interactions.create({
          model: MODEL_NAME,
          input: prompt,
          generation_config: { thinking_level: 'minimal' },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: timestampSchema,
          },
        });

        const parsed = parseModelJson<{
          startSeconds?: number;
          endSeconds?: number | null;
          summary?: string;
        }>(interaction.output_text, {});

        const range = sanitizeTimestampRange(parsed.startSeconds, parsed.endSeconds, durationSeconds);
        if (range.startSeconds > 0 || range.endSeconds !== null) {
          return logAndReturn({
            startSeconds: range.startSeconds,
            endSeconds: range.endSeconds,
            timestampSource: 'transcript',
            timestampSummary: parsed.summary ? String(parsed.summary).trim().slice(0, 180) : undefined,
            debugReason: 'tier2b_timed_transcript_matched',
          });
        }
        reasons.push('tier2b_transcript_returned_full_range');
      } else {
        reasons.push('tier2b_transcript_unavailable');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      reasons.push(`tier2b_transcript_error:${msg.slice(0, 140)}`);
    }
  }

  // Tier 3: Safe full-lecture fallback
  return logAndReturn({
    startSeconds: 0,
    endSeconds: null,
    timestampSource: 'full',
    debugReason: reasons.join(' | ') || 'no_skip_range_found',
  });
}

interface YoutubeRawSearchItem {
  id?: { videoId?: string };
  snippet?: {
    title?: string;
    channelTitle?: string;
    description?: string;
    publishedAt?: string;
    thumbnails?: {
      high?: { url?: string };
      medium?: { url?: string };
      default?: { url?: string };
    };
  };
}

interface YoutubeRawVideoItem {
  id?: string;
  contentDetails?: { duration?: string };
  statistics?: { viewCount?: string; likeCount?: string };
  snippet?: {
    title?: string;
    channelTitle?: string;
    description?: string;
    publishedAt?: string;
    defaultAudioLanguage?: string;
    defaultLanguage?: string;
    tags?: string[];
    thumbnails?: {
      high?: { url?: string };
      medium?: { url?: string };
      default?: { url?: string };
    };
  };
}

interface VideoCandidateWithDescription extends VideoCandidate {
  fullDescription: string;
  tags: string[];
}

interface YoutubeLanguageFetchResult {
  candidates: VideoCandidateWithDescription[];
  englishFallbackCandidates: VideoCandidateWithDescription[];
  hardRejectedCount: number;
  conflictRejectedCount: number;
}

async function fetchYoutubeCandidates(
  topic: string,
  subjectTitle: string,
  preferredLanguages: string[],
  studyMode: StudyMode,
  youtubeKey: string
): Promise<YoutubeLanguageFetchResult> {
  const normalizedLangs = normalizePreferredLanguages(preferredLanguages);
  const primaryLanguage = normalizedLangs[0] || 'English';
  const primaryCode = getLanguageIsoCode(primaryLanguage);
  const allowedCodes = new Set(normalizedLangs.map(getLanguageIsoCode));
  const query = buildLanguageSearchQuery(topic, primaryLanguage, studyMode);

  const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
  searchUrl.searchParams.set('part', 'snippet');
  searchUrl.searchParams.set('type', 'video');
  searchUrl.searchParams.set('maxResults', '25');
  searchUrl.searchParams.set('safeSearch', 'strict');
  searchUrl.searchParams.set('relevanceLanguage', primaryCode);
  if (isIndianRegionalLanguage(primaryCode) || normalizedLangs.some((l) => isIndianRegionalLanguage(l))) {
    searchUrl.searchParams.set('regionCode', 'IN');
  }
  searchUrl.searchParams.set('q', query);
  searchUrl.searchParams.set('key', youtubeKey);

  const searchRes = await fetch(searchUrl.toString());
  if (!searchRes.ok) {
    const errText = await searchRes.text();
    throw new Error(`YouTube search.list failed (${searchRes.status}): ${errText.slice(0, 200)}`);
  }
  const searchData = (await searchRes.json()) as { items?: YoutubeRawSearchItem[] };
  const videoIds = (searchData.items || [])
    .map((item) => sanitizeYoutubeVideoId(item.id?.videoId || ''))
    .filter(Boolean);

  if (videoIds.length === 0) {
    return { candidates: [], englishFallbackCandidates: [], hardRejectedCount: 0, conflictRejectedCount: 0 };
  }

  // Batched videos.list call (0 extra quota) inspecting snippet.defaultAudioLanguage & defaultLanguage
  const videosUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
  videosUrl.searchParams.set('part', 'snippet,contentDetails,statistics');
  videosUrl.searchParams.set('id', videoIds.join(','));
  videosUrl.searchParams.set('key', youtubeKey);

  const videosRes = await fetch(videosUrl.toString());
  if (!videosRes.ok) {
    const errText = await videosRes.text();
    throw new Error(`YouTube videos.list failed (${videosRes.status}): ${errText.slice(0, 200)}`);
  }
  const videosData = (await videosRes.json()) as { items?: YoutubeRawVideoItem[] };

  const candidates: VideoCandidateWithDescription[] = [];
  const englishFallbackCandidates: VideoCandidateWithDescription[] = [];
  let hardRejectedCount = 0;
  let conflictRejectedCount = 0;

  for (const item of videosData.items || []) {
    const videoId = sanitizeYoutubeVideoId(item.id || '');
    if (!videoId) continue;
    const durationSeconds = parseIsoDuration(item.contentDetails?.duration || '');
    if (durationSeconds < 30) continue;

    const title = (item.snippet?.title || 'Untitled Lecture').slice(0, 180);
    // Reject videos teaching a conflicting programming language/subject (e.g., C++/Java/Python when subject is C Programming)
    if (hasConflictingSubjectKeyword(title, subjectTitle, topic)) {
      conflictRejectedCount += 1;
      continue;
    }

    const fullDescription = String(item.snippet?.description || '');
    const defaultAudioLanguage = normalizeLanguageCode(item.snippet?.defaultAudioLanguage) || undefined;
    const defaultLanguage = normalizeLanguageCode(item.snippet?.defaultLanguage) || undefined;
    const tags = Array.isArray(item.snippet?.tags)
      ? item.snippet!.tags!.map((t) => String(t).slice(0, 40)).slice(0, 12)
      : [];
    const thumbnailUrl =
      item.snippet?.thumbnails?.high?.url ||
      item.snippet?.thumbnails?.medium?.url ||
      item.snippet?.thumbnails?.default?.url ||
      `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    const viewCount = Number(item.statistics?.viewCount || 0) || 0;
    const likeCount = Number(item.statistics?.likeCount || 0) || 0;
    const popularityScore = calculatePopularityScore(viewCount, likeCount);

    const candidate: VideoCandidateWithDescription = {
      videoId,
      title,
      channelTitle: (item.snippet?.channelTitle || 'YouTube Educator').slice(0, 100),
      thumbnailUrl,
      durationSeconds,
      durationFormatted: formatDuration(durationSeconds),
      viewCount,
      likeCount,
      popularityScore,
      descriptionSnippet: fullDescription.slice(0, 300),
      publishedAt: item.snippet?.publishedAt,
      ...(defaultAudioLanguage ? { defaultAudioLanguage } : {}),
      ...(defaultLanguage ? { defaultLanguage } : {}),
      fullDescription,
      tags,
    };

    // Layer 2: Hard metadata rejection on explicit defaultAudioLanguage mismatch
    if (shouldHardRejectByAudioLanguage(item.snippet?.defaultAudioLanguage, normalizedLangs)) {
      hardRejectedCount += 1;
      // Preserve verified English videos strictly in a separate fallback pool for Layer 4
      if (defaultAudioLanguage === 'en' && !allowedCodes.has('en')) {
        englishFallbackCandidates.push(candidate);
      }
      continue;
    }

    candidates.push(candidate);
  }

  // Sort by confidence-weighted popularityScore descending so Gemini and fallbacks prioritize high-quality lectures
  candidates.sort((a, b) => (b.popularityScore || 0) - (a.popularityScore || 0));
  englishFallbackCandidates.sort((a, b) => (b.popularityScore || 0) - (a.popularityScore || 0));

  console.log('[language-filter]', {
    topic,
    subjectTitle,
    preferredLanguages: normalizedLangs,
    query,
    totalFetched: (videosData.items || []).length,
    afterHardFilter: candidates.length,
    hardRejectedCount,
    conflictRejectedCount,
    englishFallbackPool: englishFallbackCandidates.length,
  });

  return { candidates, englishFallbackCandidates, hardRejectedCount, conflictRejectedCount };
}

function stripFullDescription(
  candidate: VideoCandidateWithDescription | null,
  languageMeta?: { detectedLanguage?: string; languageMatch?: LanguageMatchStatus }
): VideoCandidate | null {
  if (!candidate) return null;
  const { fullDescription: _omitDesc, tags: _omitTags, ...rest } = candidate;
  return {
    ...rest,
    ...(languageMeta?.detectedLanguage ? { detectedLanguage: languageMeta.detectedLanguage } : {}),
    ...(languageMeta?.languageMatch ? { languageMatch: languageMeta.languageMatch } : {}),
  };
}

const app = express();
app.disable('x-powered-by');

// CORS & OPTIONS preflight handling strictly for /api routes
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  const allowedOrigin = resolveAllowedOrigin(req);
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.use(express.json({ limit: '4mb' }));

// Lightweight health & configuration check (never exposes key values)
app.get('/api/health', (_req: Request, res: Response) => {
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasYoutubeKey = Boolean(process.env.YOUTUBE_API_KEY?.trim());
  res.json({
    ok: true,
    hasGeminiKey,
    hasYoutubeKey,
    geminiConfigured: hasGeminiKey,
    youtubeConfigured: hasYoutubeKey,
    modelName: MODEL_NAME,
  });
});

// Extract structured JSON syllabus from PDF, DOCX, or Image uploaded in memory
app.post('/api/syllabus/extract', upload.single('file'), async (req: Request, res: Response) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      ok: false,
      code: 'GEMINI_NOT_CONFIGURED',
      message: 'GEMINI_API_KEY is not configured on the server yet. You can still paste topics manually.',
    });
    return;
  }

  const file = req.file;
  const fallbackTitle = typeof req.body?.subjectTitle === 'string' ? req.body.subjectTitle.trim() : '';

  if (!file) {
    res.status(400).json({
      ok: false,
      code: 'MISSING_FILE',
      message: 'Please attach a PDF, DOCX, JPG, or PNG syllabus file.',
    });
    return;
  }

  try {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const extractionPrompt = `Extract the complete academic syllabus into structured JSON with subjectTitle and units.
Preserve syllabus order strictly.
Each unit must have unitNumber (integer starting at 1), unitTitle (concise string), and topics (array of concise study topic strings suitable for YouTube lecture search).
Exclude exam grading policies, attendance rules, textbooks list, and faculty contact details.
If a subject title is not visible, infer a clear academic title or use "${fallbackTitle || 'Extracted Subject'}".`;

    const schema = {
      type: 'object',
      properties: {
        subjectTitle: { type: 'string' },
        units: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              unitNumber: { type: 'integer' },
              unitTitle: { type: 'string' },
              topics: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['unitNumber', 'unitTitle', 'topics'],
          },
        },
      },
      required: ['subjectTitle', 'units'],
    };

    let input: unknown;
    if (ext === '.docx' || ext === '.doc' || file.mimetype.includes('wordprocessingml')) {
      const docxResult = await mammoth.extractRawText({ buffer: file.buffer });
      const textContent = (docxResult.value || '').trim().slice(0, 45000);
      if (!textContent) {
        res.status(400).json({
          ok: false,
          code: 'EMPTY_DOCUMENT',
          message: 'Could not extract readable text from this Word document.',
        });
        return;
      }
      input = `${extractionPrompt}\n\nSYLLABUS DOCUMENT TEXT:\n${textContent}`;
    } else if (ext === '.pdf' || file.mimetype === 'application/pdf') {
      input = [
        {
          type: 'document',
          mime_type: 'application/pdf',
          data: file.buffer.toString('base64'),
        },
        {
          type: 'text',
          text: extractionPrompt,
        },
      ];
    } else {
      const imgMime = file.mimetype.startsWith('image/') ? file.mimetype : 'image/png';
      input = [
        {
          type: 'image',
          mime_type: imgMime,
          data: file.buffer.toString('base64'),
        },
        {
          type: 'text',
          text: extractionPrompt,
        },
      ];
    }

    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      input: input as string,
      generation_config: { thinking_level: 'minimal' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
    });

    const parsed = parseModelJson<SyllabusStructure>(interaction.output_text, {
      subjectTitle: fallbackTitle || 'Extracted Subject',
      units: [],
    });

    const sanitized: SyllabusStructure = {
      subjectTitle: (parsed.subjectTitle || fallbackTitle || 'Extracted Subject').trim().slice(0, 160),
      units: (Array.isArray(parsed.units) ? parsed.units : [])
        .slice(0, 15)
        .map((unit, idx) => ({
          unitNumber: Number(unit.unitNumber) || idx + 1,
          unitTitle: String(unit.unitTitle || `Unit ${idx + 1}`).trim().slice(0, 180),
          topics: (Array.isArray(unit.topics) ? unit.topics : [])
            .map((t) => String(t || '').trim().slice(0, 240))
            .filter(Boolean)
            .slice(0, 30),
        }))
        .filter((u) => u.topics.length > 0),
    };

    if (sanitized.units.length === 0) {
      res.status(422).json({
        ok: false,
        code: 'NO_TOPICS_FOUND',
        message: 'No syllabus units or topics could be identified. Try a clearer image/PDF or paste topics manually.',
      });
      return;
    }

    res.json({ ok: true, syllabus: sanitized });
  } catch (error) {
    const formatted = formatUpstreamError(error, 'Gemini');
    res.status(formatted.status).json(formatted);
  }
});

// Curate a single topic using 4-layer strict language filter + Gemini verification + Short HEAD check + 3-Tier Timestamps
app.post('/api/youtube/curate-topic', async (req: Request, res: Response) => {
  const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim().slice(0, 240) : '';
  const rawPreferred = Array.isArray(req.body?.preferredLanguages)
    ? req.body.preferredLanguages.map((l: unknown) => String(l || '').trim()).filter(Boolean)
    : [];
  const rawLanguage = typeof req.body?.language === 'string' ? req.body.language.trim().slice(0, 60) : 'English';
  const preferredLanguages = normalizePreferredLanguages(
    rawPreferred.length > 0 ? rawPreferred : [rawLanguage]
  );
  const primaryLanguage = preferredLanguages[0] || 'English';
  const preferredCodes = new Set(preferredLanguages.map(getLanguageIsoCode));
  const englishOnlyRequested = preferredCodes.size === 1 && preferredCodes.has('en');
  const studyMode: StudyMode = req.body?.studyMode === 'exam' ? 'exam' : 'long-form';
  const subjectTitle = typeof req.body?.subjectTitle === 'string' ? req.body.subjectTitle.trim().slice(0, 160) : '';

  if (!topic) {
    res.status(400).json({ ok: false, code: 'MISSING_TOPIC', message: 'Topic title is required.' });
    return;
  }

  const youtubeKey = getYoutubeKey();
  if (!youtubeKey) {
    res.status(503).json({
      ok: false,
      code: 'YOUTUBE_NOT_CONFIGURED',
      message: 'YOUTUBE_API_KEY is not configured on the server yet. Add your key to curate live YouTube videos.',
    });
    return;
  }

  try {
    const { candidates, englishFallbackCandidates, hardRejectedCount, conflictRejectedCount } =
      await fetchYoutubeCandidates(topic, subjectTitle, preferredLanguages, studyMode, youtubeKey);

    if (candidates.length === 0 && englishFallbackCandidates.length === 0) {
      res.status(404).json({
        ok: false,
        code: 'NO_RESULTS',
        message: `No matching YouTube lectures found for "${topic}" (${preferredLanguages.join(', ')}).`,
      });
      return;
    }

    const ai = getGeminiClient();
    let shortVideoId = '';
    let under5VideoId = '';
    let longFormVideoId = '';
    let backupIds: string[] = [];
    let rejectedIds = new Set<string>();
    let detectedLanguage = '';
    let languageMatch: LanguageMatchStatus = 'none';
    let isDerivationHeavy = false;
    let cheatCard: CheatCard = {
      keyFormula: `Core rule for ${topic}`,
      intuitionPoints: [
        `Focus on the definition and problem statement of ${topic}.`,
        'Map inputs, constraints, and step-by-step reasoning.',
        'Review one worked numerical or diagram before the exam.',
      ],
    };

    const runGeminiLanguageGate = async (
      pool: VideoCandidateWithDescription[],
      allowEnglishFallback: boolean
    ) => {
      const compactCandidates = pool.map((c) => ({
        videoId: c.videoId,
        title: c.title,
        channelTitle: c.channelTitle,
        durationSeconds: c.durationSeconds,
        viewCount: c.viewCount,
        likeCount: c.likeCount ?? 0,
        popularityScore: c.popularityScore ?? 0,
        defaultAudioLanguage: c.defaultAudioLanguage || null,
        defaultLanguage: c.defaultLanguage || null,
        tags: c.tags,
        description: c.fullDescription.slice(0, 300),
      }));

      const filterPrompt = `You are a strict university lecture curator for the topic "${topic}" in subject "${subjectTitle}".
User's preferred spoken language(s): ${JSON.stringify(preferredLanguages)} (ISO codes: ${Array.from(preferredCodes).join(', ')}).
${englishOnlyRequested ? 'IMPORTANT: The user requested ENGLISH ONLY.' : ''}

STRICT LANGUAGE & QUALITY VERIFICATION RULES (DO NOT VIOLATE):
1. Determine the ACTUAL SPOKEN LANGUAGE of EVERY candidate video using:
   - title cues (e.g., "in Telugu", "in Hindi", "Tamil", "Kannada", "Malayalam", "Marathi", "Bengali")
   - native scripts (Devanagari, Telugu, Tamil, Kannada, Malayalam, Bengali)
   - transliterated regional words (Hinglish: "kaise/kya/samjhe/bhai/hai/mein/aur", Tenglish: "ela/enti/telugu lo/ante/chesi/chudandi", Tanglish: "eppadi/enna/tamil la")
   - channel names, description text, tags, and defaultAudioLanguage.
2. Remember: Indian educational videos often have English titles even when taught in Hindi, Telugu, or Tamil!${englishOnlyRequested ? ' Since the user requested English ONLY, REJECT any video with Hinglish/Tenglish/Tanglish cues, native scripts, or regional-language channel names.' : ''}
3. STRICTLY REJECT any video whose detected spoken language is NOT in ${JSON.stringify(preferredLanguages)} — even if it has much higher views or likes. Add rejected video IDs to rejectedVideoIds.
4. STRICTLY REJECT off-subject videos or conflicting programming languages (e.g., reject C++/Java/Python lectures when the subject is "C Programming"), clickbait, memes, music videos, unrelated vlogs, and spam.
5. Prefer videos with higher confidence-weighted popularityScore and meaningful viewCount/likeCount over obscure low-view uploads.
   - For shortVideoId: MUST have viewCount >= 3000 AND likeCount >= 50. Otherwise return "".
   - For under5VideoId: MUST have durationSeconds between 60 and 300 AND viewCount >= 5000. Otherwise return "".
6. ${
        allowEnglishFallback
          ? `Only if ZERO candidates strictly match ${JSON.stringify(preferredLanguages)}, you may choose a verified English educational lecture and set languageMatch to "english_fallback" and detectedLanguage to "English".`
          : `If ZERO candidates strictly match ${JSON.stringify(preferredLanguages)}, return empty strings for shortVideoId, under5VideoId, longFormVideoId, empty backupVideoIds, and set languageMatch to "none".`
      }
7. Return:
   - shortVideoId: best verified matching educational Short (<= 180s, viewCount >= 3000, likeCount >= 50) or "".
   - under5VideoId: best verified matching explainer (60–300s, viewCount >= 5000) or "".
   - longFormVideoId: best verified matching in-depth lecture > 300s (or best matching overall, or "").
   - backupVideoIds: up to 5 OTHER verified matching high-quality lecture IDs ranked best-first strictly in ${JSON.stringify(preferredLanguages)}.
   - rejectedVideoIds: all video IDs rejected for wrong spoken language, conflicting subject/language, or non-educational content.
   - detectedLanguage: actual spoken language name of the chosen primary video (e.g., "Telugu", "English", "Hindi", or "Unknown").
   - languageMatch: "exact" if spoken language is in ${JSON.stringify(preferredLanguages)}, "english_fallback" if falling back to verified English, else "none".
   - isDerivationHeavy: true if topic relies heavily on multi-step mathematical derivations/proofs/numericals.
   - cheatCard: { keyFormula, intuitionPoints (exactly 3 crisp exam bullet points) }.

CANDIDATES:
${JSON.stringify(compactCandidates)}`;

      const filterSchema = {
        type: 'object',
        properties: {
          shortVideoId: { type: 'string' },
          under5VideoId: { type: 'string' },
          longFormVideoId: { type: 'string' },
          backupVideoIds: { type: 'array', items: { type: 'string' } },
          rejectedVideoIds: { type: 'array', items: { type: 'string' } },
          detectedLanguage: { type: 'string' },
          languageMatch: { type: 'string', enum: ['exact', 'english_fallback', 'none'] },
          isDerivationHeavy: { type: 'boolean' },
          cheatCard: {
            type: 'object',
            properties: {
              keyFormula: { type: 'string' },
              intuitionPoints: { type: 'array', items: { type: 'string' } },
            },
            required: ['keyFormula', 'intuitionPoints'],
          },
        },
        required: [
          'shortVideoId',
          'under5VideoId',
          'longFormVideoId',
          'backupVideoIds',
          'rejectedVideoIds',
          'detectedLanguage',
          'languageMatch',
          'isDerivationHeavy',
          'cheatCard',
        ],
      };

      const interaction = await ai!.interactions.create({
        model: MODEL_NAME,
        input: filterPrompt,
        generation_config: { thinking_level: 'minimal' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: filterSchema,
        },
      });

      return parseModelJson<{
        shortVideoId?: string;
        under5VideoId?: string;
        longFormVideoId?: string;
        backupVideoIds?: string[];
        rejectedVideoIds?: string[];
        detectedLanguage?: string;
        languageMatch?: LanguageMatchStatus;
        isDerivationHeavy?: boolean;
        cheatCard?: CheatCard;
      }>(interaction.output_text, {});
    };

    let activePool = candidates;

    if (ai && candidates.length > 0) {
      const decision = await runGeminiLanguageGate(candidates, !englishOnlyRequested);
      shortVideoId = decision.shortVideoId || '';
      under5VideoId = decision.under5VideoId || '';
      longFormVideoId = decision.longFormVideoId || '';
      backupIds = Array.isArray(decision.backupVideoIds) ? decision.backupVideoIds.slice(0, 5) : [];
      rejectedIds = new Set(Array.isArray(decision.rejectedVideoIds) ? decision.rejectedVideoIds : []);
      detectedLanguage = typeof decision.detectedLanguage === 'string' ? decision.detectedLanguage.trim().slice(0, 60) : '';
      languageMatch =
        decision.languageMatch === 'exact' ||
        decision.languageMatch === 'english_fallback' ||
        decision.languageMatch === 'none'
          ? decision.languageMatch
          : 'none';
      isDerivationHeavy = Boolean(decision.isDerivationHeavy);
      if (decision.cheatCard?.keyFormula && Array.isArray(decision.cheatCard.intuitionPoints)) {
        cheatCard = {
          keyFormula: decision.cheatCard.keyFormula.slice(0, 180),
          intuitionPoints: decision.cheatCard.intuitionPoints.slice(0, 3).map((p) => String(p).slice(0, 220)),
        };
      }
    }

    // Layer 4: If zero regional candidates matched strictly, try the verified English fallback pool (0 extra quota)
    if (
      languageMatch === 'none' &&
      !englishOnlyRequested &&
      englishFallbackCandidates.length > 0
    ) {
      activePool = englishFallbackCandidates;
      rejectedIds = new Set();
      if (ai) {
        const fbDecision = await runGeminiLanguageGate(englishFallbackCandidates, true);
        shortVideoId = fbDecision.shortVideoId || '';
        under5VideoId = fbDecision.under5VideoId || '';
        longFormVideoId = fbDecision.longFormVideoId || '';
        backupIds = Array.isArray(fbDecision.backupVideoIds) ? fbDecision.backupVideoIds.slice(0, 5) : [];
        rejectedIds = new Set(Array.isArray(fbDecision.rejectedVideoIds) ? fbDecision.rejectedVideoIds : []);
        detectedLanguage = 'English';
        languageMatch = longFormVideoId || under5VideoId || shortVideoId ? 'english_fallback' : 'none';
        if (fbDecision.cheatCard?.keyFormula && Array.isArray(fbDecision.cheatCard.intuitionPoints)) {
          cheatCard = {
            keyFormula: fbDecision.cheatCard.keyFormula.slice(0, 180),
            intuitionPoints: fbDecision.cheatCard.intuitionPoints.slice(0, 3).map((p) => String(p).slice(0, 220)),
          };
        }
      } else {
        const bestEn = [...englishFallbackCandidates].sort((a, b) => b.durationSeconds - a.durationSeconds)[0];
        longFormVideoId = bestEn?.videoId || '';
        detectedLanguage = 'English';
        languageMatch = bestEn ? 'english_fallback' : 'none';
      }
    } else if (!ai && candidates.length > 0) {
      // No Gemini key available: only trust candidates whose defaultAudioLanguage matches explicitly
      const strictOnly = candidates.filter((c) => !c.defaultAudioLanguage || preferredCodes.has(c.defaultAudioLanguage));
      activePool = strictOnly;
      languageMatch = strictOnly.length > 0 ? 'exact' : 'none';
      detectedLanguage = primaryLanguage;
    }

    const byId = new Map(activePool.map((c) => [c.videoId, c]));
    const allowedPool = activePool.filter((c) => !rejectedIds.has(c.videoId));

    const effectiveLangMeta: { detectedLanguage?: string; languageMatch?: LanguageMatchStatus } = {
      ...(detectedLanguage ? { detectedLanguage } : {}),
      languageMatch,
    };

    let shortVideoWithDesc: VideoCandidateWithDescription | null = null;
    let under5WithDesc: VideoCandidateWithDescription | null = null;
    let longFormWithDesc: VideoCandidateWithDescription | null = null;
    let backupWithDesc: VideoCandidateWithDescription[] = [];

    if (languageMatch !== 'none') {
      // Rank allowed pool by confidence-weighted popularityScore descending
      const rankedAllowed = [...allowedPool].sort(
        (a, b) => (b.popularityScore || 0) - (a.popularityScore || 0)
      );

      // Tier 1 Hard Quality Floor: Shorts MUST have viewCount >= 3000 AND likeCount >= 50
      const shortCandidate =
        (shortVideoId && !rejectedIds.has(shortVideoId) ? byId.get(shortVideoId) : undefined) ||
        rankedAllowed.find(
          (c) =>
            c.durationSeconds >= 45 &&
            c.durationSeconds <= 180 &&
            passesTier1ShortQualityFloor(c)
        ) ||
        null;

      if (
        shortCandidate &&
        shortCandidate.durationSeconds >= 45 &&
        shortCandidate.durationSeconds <= 180 &&
        passesTier1ShortQualityFloor(shortCandidate)
      ) {
        const verified = await verifyYoutubeShortHead(shortCandidate.videoId);
        shortVideoWithDesc = verified ? { ...shortCandidate, isVerifiedShort: true } : null;
      } else {
        shortVideoWithDesc = null;
      }

      // Tier 2 Hard Quality Floor: 1-5 min quick explainers MUST have viewCount >= 5000
      const under5Candidate =
        (under5VideoId && !rejectedIds.has(under5VideoId) ? byId.get(under5VideoId) : undefined) ||
        rankedAllowed.find(
          (c) =>
            c.durationSeconds >= 60 &&
            c.durationSeconds <= 300 &&
            passesTier2QuickQualityFloor(c)
        ) ||
        null;
      under5WithDesc =
        under5Candidate &&
        under5Candidate.durationSeconds >= 60 &&
        under5Candidate.durationSeconds <= 300 &&
        passesTier2QuickQualityFloor(under5Candidate)
          ? under5Candidate
          : null;

      // Tier 3 / Self-Study: Best ranked long-form lecture (> 300s), falling back to highest-scored allowed video
      const geminiLong =
        longFormVideoId && !rejectedIds.has(longFormVideoId) ? byId.get(longFormVideoId) : undefined;
      longFormWithDesc =
        (geminiLong && geminiLong.viewCount >= 1000 ? geminiLong : undefined) ||
        rankedAllowed.find((c) => c.durationSeconds > 300) ||
        geminiLong ||
        rankedAllowed[0] ||
        null;

      // Cache Top 5 ranked unique videos in backupVideos for instant zero-quota "Swap Video (Top 5)" drawer
      const seenSwapIds = new Set<string>();
      const pushBackup = (cand: VideoCandidateWithDescription | undefined | null) => {
        if (!cand || rejectedIds.has(cand.videoId) || seenSwapIds.has(cand.videoId)) return;
        if (cand.durationSeconds < 180 && !passesTier1ShortQualityFloor(cand)) return;
        seenSwapIds.add(cand.videoId);
        backupWithDesc.push(cand);
      };

      pushBackup(longFormWithDesc);
      for (const id of backupIds) {
        if (backupWithDesc.length >= 5) break;
        pushBackup(byId.get(id));
      }
      pushBackup(under5WithDesc);
      pushBackup(shortVideoWithDesc);
      for (const c of rankedAllowed) {
        if (backupWithDesc.length >= 5) break;
        if (c.defaultAudioLanguage && !preferredCodes.has(c.defaultAudioLanguage) && languageMatch === 'exact') {
          continue;
        }
        if (c.viewCount < 1000 && rankedAllowed.some((alt) => alt.viewCount >= 1000)) continue;
        pushBackup(c);
      }
      backupWithDesc = backupWithDesc.slice(0, 5);
    }

    // Run 3-tier timestamp waterfall on the primary long-form lecture (never throws)
    const timestampTarget = longFormWithDesc || under5WithDesc;
    const timestampInfo = timestampTarget
      ? await resolveTopicTimestamps(
          ai,
          timestampTarget.videoId,
          timestampTarget.fullDescription,
          timestampTarget.durationSeconds,
          topic,
          subjectTitle
        )
      : { startSeconds: 0, endSeconds: null, timestampSource: 'full' as const, debugReason: 'no_matching_language_video' };

    const cacheKey = buildTopicCacheKey(topic, preferredLanguages);

    console.log('[language-gate-result]', {
      topic,
      subjectTitle,
      cacheKey,
      preferredLanguages,
      languageMatch,
      detectedLanguage,
      hardRejectedCount,
      conflictRejectedCount,
      geminiRejectedCount: rejectedIds.size,
      selectedShort: shortVideoWithDesc
        ? { id: shortVideoWithDesc.videoId, views: shortVideoWithDesc.viewCount, likes: shortVideoWithDesc.likeCount }
        : null,
      selectedUnder5: under5WithDesc
        ? { id: under5WithDesc.videoId, views: under5WithDesc.viewCount, likes: under5WithDesc.likeCount }
        : null,
      selectedLongForm: longFormWithDesc
        ? {
            id: longFormWithDesc.videoId,
            views: longFormWithDesc.viewCount,
            likes: longFormWithDesc.likeCount,
            score: longFormWithDesc.popularityScore,
          }
        : null,
      backupCount: backupWithDesc.length,
    });

    res.json({
      ok: true,
      entry: {
        cacheKey,
        normalizedTopic: normalizeText(topic),
        language: primaryLanguage,
        preferredLanguages,
        detectedLanguage: detectedLanguage || primaryLanguage,
        languageMatch,
        displayTopic: topic,
        isDerivationHeavy,
        shortVideo: stripFullDescription(shortVideoWithDesc, effectiveLangMeta),
        under5MinVideo:
          under5WithDesc && under5WithDesc.durationSeconds <= 300
            ? stripFullDescription(under5WithDesc, effectiveLangMeta)
            : null,
        longFormVideo: stripFullDescription(longFormWithDesc, effectiveLangMeta),
        backupVideos: backupWithDesc.map((v) => stripFullDescription(v, effectiveLangMeta)!).filter(Boolean),
        cheatCard,
        startSeconds: timestampInfo.startSeconds,
        endSeconds: timestampInfo.endSeconds,
        timestampSource: timestampInfo.timestampSource,
        ...(timestampInfo.timestampSummary ? { timestampSummary: timestampInfo.timestampSummary } : {}),
        source: 'youtube',
        updatedAtMs: Date.now(),
      },
      debugReason: timestampInfo.debugReason,
    });
  } catch (error) {
    const formatted = formatUpstreamError(error, 'YouTube');
    res.status(formatted.status).json(formatted);
  }
});

// On-demand timestamp resolution for previously cached topics without timestamp metadata
app.post('/api/youtube/timestamps', async (req: Request, res: Response) => {
  const videoId = sanitizeYoutubeVideoId(typeof req.body?.videoId === 'string' ? req.body.videoId : '');
  const topicTitle = typeof req.body?.topicTitle === 'string' ? req.body.topicTitle.trim().slice(0, 240) : '';
  const subjectTitle = typeof req.body?.subjectTitle === 'string' ? req.body.subjectTitle.trim().slice(0, 160) : '';
  const fallbackDuration = Math.max(0, Math.floor(Number(req.body?.durationSeconds) || 0));
  const cachedTimestampSource =
    typeof req.body?.cachedTimestampSource === 'string' ? req.body.cachedTimestampSource.trim() : '';

  if (!videoId || !topicTitle) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_REQUEST',
      message: 'Valid videoId and topicTitle are required.',
      debugReason: 'invalid_video_id_or_topic_title',
    });
    return;
  }

  const initialNotes: string[] = [];
  if (!cachedTimestampSource) {
    initialNotes.push('cache_missing_timestamp_source');
  }

  let fullDescription = '';
  let durationSeconds = fallbackDuration;
  const youtubeKey = getYoutubeKey();

  if (youtubeKey) {
    try {
      const videosUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
      videosUrl.searchParams.set('part', 'snippet,contentDetails');
      videosUrl.searchParams.set('id', videoId);
      videosUrl.searchParams.set('key', youtubeKey);
      const vidRes = await fetch(videosUrl.toString());
      if (vidRes.ok) {
        const vidData = (await vidRes.json()) as { items?: YoutubeRawVideoItem[] };
        const first = vidData.items?.[0];
        if (first) {
          fullDescription = String(first.snippet?.description || '');
          const parsedDur = parseIsoDuration(first.contentDetails?.duration || '');
          if (parsedDur > 0) durationSeconds = parsedDur;
        } else {
          initialNotes.push('youtube_videos_list_empty');
        }
      } else {
        initialNotes.push(`youtube_videos_list_http_${vidRes.status}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      initialNotes.push(`youtube_videos_list_error:${msg.slice(0, 120)}`);
    }
  } else {
    initialNotes.push('youtube_api_key_missing');
  }

  const ai = getGeminiClient();
  const timestamps = await resolveTopicTimestamps(
    ai,
    videoId,
    fullDescription,
    durationSeconds,
    topicTitle,
    subjectTitle,
    initialNotes
  );
  res.json({
    ok: true,
    timestampSource: timestamps.timestampSource,
    debugReason: timestamps.debugReason,
    timestamps,
  });
});

// Generate on-demand AI revision aids (flashcards, summary, mindmap, flowchart)
app.post('/api/revision/generate', async (req: Request, res: Response) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      ok: false,
      code: 'GEMINI_NOT_CONFIGURED',
      message: 'GEMINI_API_KEY is not configured on the server.',
    });
    return;
  }

  const rawType = String(req.body?.type || '');
  const diagramType = req.body?.diagramType === 'flowchart' || rawType === 'flowchart' ? 'flowchart' : 'mindmap';
  const effectiveType = rawType === 'flowchart' ? 'flowchart' : rawType === 'mindmap' ? diagramType : rawType;

  const topicTitle = typeof req.body?.topicTitle === 'string' ? req.body.topicTitle.trim().slice(0, 240) : '';
  const videoTitle = typeof req.body?.videoTitle === 'string' ? req.body.videoTitle.trim().slice(0, 240) : '';
  const subjectTitle = typeof req.body?.subjectTitle === 'string' ? req.body.subjectTitle.trim().slice(0, 160) : '';
  const language = typeof req.body?.language === 'string' ? req.body.language.trim().slice(0, 60) : 'English';

  if (!['flashcards', 'summary', 'mindmap', 'flowchart'].includes(effectiveType) || !topicTitle) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_REQUEST',
      message: 'Valid revision type and topicTitle are required.',
    });
    return;
  }

  try {
    if (effectiveType === 'flashcards') {
      const schema = {
        type: 'object',
        properties: {
          flashcards: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                front: { type: 'string' },
                back: { type: 'string' },
              },
              required: ['id', 'front', 'back'],
            },
          },
        },
        required: ['flashcards'],
      };

      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        input: `Generate 6 crisp exam-focused flashcards for college students studying "${topicTitle}" in "${subjectTitle}" (video context: "${videoTitle}", language preference: ${language}). Front = concise concept/question, Back = high-yield exam-ready answer (under 55 words).`,
        generation_config: { thinking_level: 'minimal' },
        store: false,
        response_format: { type: 'text', mime_type: 'application/json', schema },
      });

      const data = parseModelJson<{ flashcards: FlashcardItem[] }>(interaction.output_text, { flashcards: [] });
      res.json({
        ok: true,
        flashcards: (data.flashcards || []).slice(0, 10).map((f, i) => ({
          id: f.id || `card-${i + 1}`,
          front: String(f.front || '').slice(0, 260),
          back: String(f.back || '').slice(0, 420),
          status: 'unseen',
        })),
      });
      return;
    }

    if (effectiveType === 'summary') {
      const schema = {
        type: 'object',
        properties: {
          headline: { type: 'string' },
          bulletPoints: { type: 'array', items: { type: 'string' } },
          keyDefinitions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                term: { type: 'string' },
                definition: { type: 'string' },
              },
              required: ['term', 'definition'],
            },
          },
          formulas: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string' },
                expression: { type: 'string' },
              },
              required: ['label', 'expression'],
            },
          },
        },
        required: ['headline', 'bulletPoints', 'keyDefinitions', 'formulas'],
      };

      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        input: `Create a last-minute revision sheet for "${topicTitle}" in "${subjectTitle}" (video: "${videoTitle}"). Return headline, 5 high-yield bulletPoints, 3 keyDefinitions, and up to 4 formulas/rules (if qualitative topic, provide core decision rules).`,
        generation_config: { thinking_level: 'minimal' },
        store: false,
        response_format: { type: 'text', mime_type: 'application/json', schema },
      });

      const data = parseModelJson<SummaryContent>(interaction.output_text, {
        headline: topicTitle,
        bulletPoints: [],
        keyDefinitions: [],
        formulas: [],
      });
      res.json({ ok: true, summary: data });
      return;
    }

    if (effectiveType === 'flowchart') {
      const schema = {
        type: 'object',
        properties: {
          title: { type: 'string' },
          nodes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                label: { type: 'string' },
                type: { type: 'string', enum: ['start', 'process', 'decision', 'end'] },
              },
              required: ['id', 'label', 'type'],
            },
          },
          edges: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                from: { type: 'string' },
                to: { type: 'string' },
                label: { type: 'string' },
              },
              required: ['from', 'to'],
            },
          },
        },
        required: ['title', 'nodes', 'edges'],
      };

      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        input: `Create a crisp exam-revision flowchart JSON for "${topicTitle}" in "${subjectTitle}" (video: "${videoTitle}").
Rules:
- Max 10 clear nodes (ids like n1, n2, n3).
- Exactly 1 "start" node and at least 1 "end" node; include 1-2 "decision" nodes if the topic has branching logic/conditions.
- Every label must be plain 2-5 word academic text without quotes, brackets, or Mermaid syntax.
- Edges connect node ids sequentially in logical/algorithmic order with optional short branch labels (e.g., Yes, No, Safe).`,
        generation_config: { thinking_level: 'minimal' },
        store: false,
        response_format: { type: 'text', mime_type: 'application/json', schema },
      });

      const parsed = parseModelJson<unknown>(interaction.output_text, null);
      const flowchart = normalizeFlowchartDiagram(parsed, topicTitle);
      res.json({ ok: true, diagramType: 'flowchart', flowchart });
      return;
    }

    // Structured Mind Map JSON ({ title, branches: [{ label, subtopics[] }] })
    const schema = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        branches: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              subtopics: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['label', 'subtopics'],
          },
        },
      },
      required: ['title', 'branches'],
    };

    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      input: `Create a crisp concept mind map JSON for "${topicTitle}" in "${subjectTitle}" (video: "${videoTitle}").
Rules:
- Return title (2-5 words) and up to 5 main branches.
- Each branch has up to 4 concise subtopics.
- Keep every node strictly 2-5 words in plain English without quotes, parentheses, or Mermaid syntax.`,
      generation_config: { thinking_level: 'minimal' },
      store: false,
      response_format: { type: 'text', mime_type: 'application/json', schema },
    });

    const parsed = parseModelJson<unknown>(interaction.output_text, null);
    const mindMap = normalizeMindMapDiagram(parsed, topicTitle);
    res.json({ ok: true, diagramType: 'mindmap', mindMap });
  } catch (error) {
    const formatted = formatUpstreamError(error, 'Gemini');
    res.status(formatted.status).json(formatted);
  }
});

// Grounded doubt-clearing AI chatbot
app.post('/api/chat/doubt', async (req: Request, res: Response) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      ok: false,
      code: 'GEMINI_NOT_CONFIGURED',
      message: 'GEMINI_API_KEY is not configured on the server.',
    });
    return;
  }

  const question = typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 1200) : '';
  const topicTitle = typeof req.body?.topicTitle === 'string' ? req.body.topicTitle.trim().slice(0, 240) : '';
  const videoTitle = typeof req.body?.videoTitle === 'string' ? req.body.videoTitle.trim().slice(0, 240) : '';
  const subjectTitle = typeof req.body?.subjectTitle === 'string' ? req.body.subjectTitle.trim().slice(0, 160) : '';
  const cheatCardFormula = typeof req.body?.cheatCardFormula === 'string' ? req.body.cheatCardFormula.trim().slice(0, 200) : '';
  const history = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];

  if (!question) {
    res.status(400).json({ ok: false, code: 'MISSING_QUESTION', message: 'Please enter a doubt or question.' });
    return;
  }

  try {
    const transcriptContext = history
      .map((m: { role?: string; text?: string }) => `${m.role === 'assistant' ? 'Tutor' : 'Student'}: ${String(m.text || '').slice(0, 500)}`)
      .join('\n');

    const systemInstruction = `You are a calm, clear university teaching assistant helping a student study "${topicTitle}" in "${subjectTitle}".
Currently watched lecture: "${videoTitle}".
${cheatCardFormula ? `Key formula / rule: ${cheatCardFormula}.` : ''}
Answer concisely and step-by-step for exam readiness. Use clean plain text with short numbered steps or bullets when solving problems. Avoid excessive markdown decoration.`;

    const prompt = transcriptContext
      ? `Recent conversation:\n${transcriptContext}\n\nStudent's new doubt: ${question}`
      : question;

    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      input: prompt,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });

    const answer = interaction.output_text?.trim();
    if (!answer) {
      res.status(500).json({
        ok: false,
        code: 'EMPTY_ANSWER',
        message: 'Could not generate an explanation. Please try rephrasing your question.',
      });
      return;
    }

    res.json({ ok: true, answer });
  } catch (error) {
    const formatted = formatUpstreamError(error, 'Gemini');
    res.status(formatted.status).json(formatted);
  }
});

// Always return JSON for unmatched /api routes
app.use('/api', (req: Request, res: Response) => {
  res.status(404).json({
    ok: false,
    code: 'NOT_FOUND',
    message: `API endpoint not found: ${req.method} ${req.originalUrl}`,
  });
});

// Always return valid JSON for upload, JSON syntax, and server errors
app.use((err: Error & { status?: number; type?: string; code?: string }, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'File exceeds 4 MB limit for serverless uploads. Please upload a smaller PDF, DOCX, or image.'
        : err.message;
    res.status(status).json({ ok: false, code: err.code || 'UPLOAD_ERROR', message });
    return;
  }
  if (err?.message?.includes('Unsupported file type')) {
    res.status(400).json({ ok: false, code: 'UNSUPPORTED_FILE', message: err.message });
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ ok: false, code: 'INVALID_JSON', message: 'Invalid JSON request body.' });
    return;
  }
  if (err?.type === 'entity.too.large') {
    res.status(413).json({
      ok: false,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Request payload is too large (max 4 MB).',
    });
    return;
  }
  res.status(err?.status && err.status >= 400 && err.status < 600 ? err.status : 500).json({
    ok: false,
    code: err?.code || 'INTERNAL_ERROR',
    message: err?.message ? err.message.slice(0, 220) : 'Unexpected server error.',
  });
});

export default app;
