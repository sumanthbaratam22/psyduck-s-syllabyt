import dotenv from 'dotenv';
dotenv.config();

import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import mammoth from 'mammoth';
import { GoogleGenAI } from '@google/genai';
import {
  buildTopicCacheKey,
  formatDuration,
  normalizeText,
  parseIsoDuration,
  sanitizeYoutubeVideoId,
} from './src/utils/studyLogic.ts';
import type { CheatCard, FlashcardItem, MindMapNode, SummaryContent, SyllabusStructure, VideoCandidate } from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MODEL_NAME = 'gemini-3.5-flash-lite';
const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

// Strictly in-memory upload handling (no Cloud Storage or disk writes needed)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB max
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

function formatUpstreamError(error: unknown, serviceName: 'Gemini' | 'YouTube'): { status: number; message: string; code: string } {
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();
  if (lower.includes('quota') || lower.includes('resource_exhausted') || lower.includes('429')) {
    return {
      status: 429,
      code: 'QUOTA_EXCEEDED',
      message: `${serviceName} API quota has been exceeded. Cached playlists remain available with zero API calls.`,
    };
  }
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      code: 'KEY_INVALID',
      message: `${serviceName} API key could not be verified. Check Settings > Secrets in AI Studio.`,
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 404,
      code: 'MODEL_NOT_FOUND',
      message: `${serviceName} requested resource or model (${MODEL_NAME}) was not found.`,
    };
  }
  return {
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
  statistics?: { viewCount?: string };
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

async function fetchYoutubeCandidates(topic: string, language: string, youtubeKey: string): Promise<VideoCandidate[]> {
  const query = `${topic} lecture tutorial ${language}`.trim();
  const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
  searchUrl.searchParams.set('part', 'snippet');
  searchUrl.searchParams.set('type', 'video');
  searchUrl.searchParams.set('maxResults', '12');
  searchUrl.searchParams.set('safeSearch', 'strict');
  searchUrl.searchParams.set('relevanceLanguage', language.toLowerCase().slice(0, 2) || 'en');
  searchUrl.searchParams.set('q', query);
  searchUrl.searchParams.set('key', youtubeKey);

  // Single search.list call per topic
  const searchRes = await fetch(searchUrl.toString());
  if (!searchRes.ok) {
    const errText = await searchRes.text();
    throw new Error(`YouTube search.list failed (${searchRes.status}): ${errText.slice(0, 200)}`);
  }
  const searchData = (await searchRes.json()) as { items?: YoutubeRawSearchItem[] };
  const videoIds = (searchData.items || [])
    .map((item) => sanitizeYoutubeVideoId(item.id?.videoId || ''))
    .filter(Boolean);

  if (videoIds.length === 0) return [];

  // Single batched videos.list call to read duration & statistics
  const videosUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
  videosUrl.searchParams.set('part', 'contentDetails,statistics,snippet');
  videosUrl.searchParams.set('id', videoIds.join(','));
  videosUrl.searchParams.set('key', youtubeKey);

  const videosRes = await fetch(videosUrl.toString());
  if (!videosRes.ok) {
    const errText = await videosRes.text();
    throw new Error(`YouTube videos.list failed (${videosRes.status}): ${errText.slice(0, 200)}`);
  }
  const videosData = (await videosRes.json()) as { items?: YoutubeRawVideoItem[] };

  return (videosData.items || [])
    .map((item): VideoCandidate | null => {
      const videoId = sanitizeYoutubeVideoId(item.id || '');
      if (!videoId) return null;
      const durationSeconds = parseIsoDuration(item.contentDetails?.duration || '');
      const thumbnailUrl =
        item.snippet?.thumbnails?.high?.url ||
        item.snippet?.thumbnails?.medium?.url ||
        item.snippet?.thumbnails?.default?.url ||
        `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      return {
        videoId,
        title: (item.snippet?.title || 'Untitled Lecture').slice(0, 180),
        channelTitle: (item.snippet?.channelTitle || 'YouTube Educator').slice(0, 100),
        thumbnailUrl,
        durationSeconds,
        durationFormatted: formatDuration(durationSeconds),
        viewCount: Number(item.statistics?.viewCount || 0) || 0,
        descriptionSnippet: (item.snippet?.description || '').slice(0, 280),
        publishedAt: item.snippet?.publishedAt,
      };
    })
    .filter((item): item is VideoCandidate => item !== null && item.durationSeconds >= 30);
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

// Health / configuration status (never exposes key values)
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    youtubeConfigured: Boolean(process.env.YOUTUBE_API_KEY?.trim()),
    modelName: MODEL_NAME,
  });
});

// Extract structured JSON syllabus from PDF, DOCX, or Image uploaded in memory
app.post('/api/syllabus/extract', upload.single('file'), async (req: Request, res: Response) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      code: 'GEMINI_NOT_CONFIGURED',
      message: 'GEMINI_API_KEY is not configured yet in Settings > Secrets. You can still paste topics manually.',
    });
    return;
  }

  const file = req.file;
  const fallbackTitle = typeof req.body?.subjectTitle === 'string' ? req.body.subjectTitle.trim() : '';

  if (!file) {
    res.status(400).json({ message: 'Please attach a PDF, DOCX, JPG, or PNG syllabus file.' });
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
        res.status(400).json({ message: 'Could not extract readable text from this Word document.' });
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
        message: 'No syllabus units or topics could be identified. Try a clearer image/PDF or paste topics manually.',
      });
      return;
    }

    res.json({ syllabus: sanitized });
  } catch (error) {
    const formatted = formatUpstreamError(error, 'Gemini');
    res.status(formatted.status).json(formatted);
  }
});

// Curate a single topic using YouTube Data API v3 + Gemini clickbait filter + Short HEAD check
app.post('/api/youtube/curate-topic', async (req: Request, res: Response) => {
  const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim().slice(0, 240) : '';
  const language = typeof req.body?.language === 'string' ? req.body.language.trim().slice(0, 60) : 'English';
  const subjectTitle = typeof req.body?.subjectTitle === 'string' ? req.body.subjectTitle.trim().slice(0, 160) : '';

  if (!topic) {
    res.status(400).json({ message: 'Topic title is required.' });
    return;
  }

  const youtubeKey = getYoutubeKey();
  if (!youtubeKey) {
    res.status(503).json({
      code: 'YOUTUBE_NOT_CONFIGURED',
      message: 'YOUTUBE_API_KEY is not configured yet in Settings > Secrets. Add your key to curate live YouTube videos.',
    });
    return;
  }

  try {
    const candidates = await fetchYoutubeCandidates(topic, language, youtubeKey);
    if (candidates.length === 0) {
      res.status(404).json({
        code: 'NO_RESULTS',
        message: `No matching YouTube lectures found for "${topic}" (${language}).`,
      });
      return;
    }

    const ai = getGeminiClient();
    let shortVideoId = '';
    let under5VideoId = '';
    let longFormVideoId = '';
    let backupIds: string[] = [];
    let isDerivationHeavy = false;
    let cheatCard: CheatCard = {
      keyFormula: `Core rule for ${topic}`,
      intuitionPoints: [
        `Focus on the definition and problem statement of ${topic}.`,
        'Map inputs, constraints, and step-by-step reasoning.',
        'Review one worked numerical or diagram before the exam.',
      ],
    };

    if (ai) {
      const compactCandidates = candidates.map((c) => ({
        videoId: c.videoId,
        title: c.title,
        channelTitle: c.channelTitle,
        durationSeconds: c.durationSeconds,
        viewCount: c.viewCount,
        descriptionSnippet: c.descriptionSnippet.slice(0, 140),
      }));

      const filterPrompt = `You are curating university-level study videos for the topic "${topic}" in subject "${subjectTitle}" (preferred language: ${language}).
Filter OUT clickbait, memes, music videos, unrelated vlogs, and spam.
Pick the best candidate IDs from the provided list ONLY:
- shortVideoId: best genuine educational explainer between 45 and 180 seconds (or empty string if none).
- under5VideoId: best standard explainer <= 300 seconds (or empty string if none).
- longFormVideoId: best in-depth conceptual lecture > 300 seconds (or best overall if none > 300s).
- backupVideoIds: up to 2 alternate quality lecture IDs different from longFormVideoId.
- isDerivationHeavy: true if this topic relies heavily on multi-step mathematical derivations, proofs, or matrix numericals where a short video would be misleading.
- cheatCard: concise 60-second revision card with keyFormula (1 short formula/rule string) and intuitionPoints (array of exactly 3 crisp exam bullet points).

CANDIDATES:
${JSON.stringify(compactCandidates)}`;

      const filterSchema = {
        type: 'object',
        properties: {
          shortVideoId: { type: 'string' },
          under5VideoId: { type: 'string' },
          longFormVideoId: { type: 'string' },
          backupVideoIds: { type: 'array', items: { type: 'string' } },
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
        required: ['shortVideoId', 'under5VideoId', 'longFormVideoId', 'backupVideoIds', 'isDerivationHeavy', 'cheatCard'],
      };

      const interaction = await ai.interactions.create({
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

      const decision = parseModelJson<{
        shortVideoId: string;
        under5VideoId: string;
        longFormVideoId: string;
        backupVideoIds: string[];
        isDerivationHeavy: boolean;
        cheatCard: CheatCard;
      }>(interaction.output_text, {
        shortVideoId: '',
        under5VideoId: '',
        longFormVideoId: '',
        backupVideoIds: [],
        isDerivationHeavy: false,
        cheatCard,
      });

      shortVideoId = decision.shortVideoId || '';
      under5VideoId = decision.under5VideoId || '';
      longFormVideoId = decision.longFormVideoId || '';
      backupIds = Array.isArray(decision.backupVideoIds) ? decision.backupVideoIds.slice(0, 2) : [];
      isDerivationHeavy = Boolean(decision.isDerivationHeavy);
      if (decision.cheatCard?.keyFormula && Array.isArray(decision.cheatCard.intuitionPoints)) {
        cheatCard = {
          keyFormula: decision.cheatCard.keyFormula.slice(0, 180),
          intuitionPoints: decision.cheatCard.intuitionPoints.slice(0, 3).map((p) => String(p).slice(0, 220)),
        };
      }
    }

    const byId = new Map(candidates.map((c) => [c.videoId, c]));

    // Deterministic fallback selection if AI skipped any tier
    let shortVideo = byId.get(shortVideoId) || candidates.find((c) => c.durationSeconds >= 45 && c.durationSeconds <= 180) || null;
    if (shortVideo && shortVideo.durationSeconds >= 45 && shortVideo.durationSeconds <= 180) {
      const verified = await verifyYoutubeShortHead(shortVideo.videoId);
      if (verified) {
        shortVideo = { ...shortVideo, isVerifiedShort: true };
      } else {
        shortVideo = null;
      }
    } else {
      shortVideo = null;
    }

    const under5MinVideo =
      byId.get(under5VideoId) ||
      candidates.find((c) => c.durationSeconds > 0 && c.durationSeconds <= 300) ||
      null;

    const longFormVideo =
      byId.get(longFormVideoId) ||
      [...candidates].sort((a, b) => b.durationSeconds - a.durationSeconds)[0] ||
      candidates[0] ||
      null;

    const backupVideos = backupIds
      .map((id) => byId.get(id))
      .filter((v): v is VideoCandidate => Boolean(v) && v?.videoId !== longFormVideo?.videoId)
      .slice(0, 2);

    if (backupVideos.length < 2) {
      for (const c of candidates) {
        if (c.videoId !== longFormVideo?.videoId && !backupVideos.some((b) => b.videoId === c.videoId)) {
          backupVideos.push(c);
          if (backupVideos.length >= 2) break;
        }
      }
    }

    const cacheKey = buildTopicCacheKey(topic, language);

    res.json({
      entry: {
        cacheKey,
        normalizedTopic: normalizeText(topic),
        language,
        displayTopic: topic,
        isDerivationHeavy,
        shortVideo,
        under5MinVideo: under5MinVideo && under5MinVideo.durationSeconds <= 300 ? under5MinVideo : null,
        longFormVideo,
        backupVideos,
        cheatCard,
        source: 'youtube',
        updatedAtMs: Date.now(),
      },
    });
  } catch (error) {
    const formatted = formatUpstreamError(error, 'YouTube');
    res.status(formatted.status).json(formatted);
  }
});

// Generate on-demand AI revision aids (flashcards, summary, mindmap)
app.post('/api/revision/generate', async (req: Request, res: Response) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      code: 'GEMINI_NOT_CONFIGURED',
      message: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
    });
    return;
  }

  const type = req.body?.type;
  const topicTitle = typeof req.body?.topicTitle === 'string' ? req.body.topicTitle.trim().slice(0, 240) : '';
  const videoTitle = typeof req.body?.videoTitle === 'string' ? req.body.videoTitle.trim().slice(0, 240) : '';
  const subjectTitle = typeof req.body?.subjectTitle === 'string' ? req.body.subjectTitle.trim().slice(0, 160) : '';
  const language = typeof req.body?.language === 'string' ? req.body.language.trim().slice(0, 60) : 'English';

  if (!['flashcards', 'summary', 'mindmap'].includes(type) || !topicTitle) {
    res.status(400).json({ message: 'Valid revision type and topicTitle are required.' });
    return;
  }

  try {
    if (type === 'flashcards') {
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
        flashcards: (data.flashcards || []).slice(0, 10).map((f, i) => ({
          id: f.id || `card-${i + 1}`,
          front: String(f.front || '').slice(0, 260),
          back: String(f.back || '').slice(0, 420),
          status: 'unseen',
        })),
      });
      return;
    }

    if (type === 'summary') {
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
      res.json({ summary: data });
      return;
    }

    // mindmap
    const schema = {
      type: 'object',
      properties: {
        id: { type: 'string' },
        label: { type: 'string' },
        children: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              label: { type: 'string' },
              note: { type: 'string' },
              children: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    label: { type: 'string' },
                  },
                  required: ['id', 'label'],
                },
              },
            },
            required: ['id', 'label', 'children'],
          },
        },
      },
      required: ['id', 'label', 'children'],
    };

    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      input: `Create a structured hierarchical mind map for "${topicTitle}" in "${subjectTitle}" (video: "${videoTitle}"). Return 1 concise root label, 3-4 primary concept branches, and 2-3 crisp leaf concepts per branch.`,
      generation_config: { thinking_level: 'minimal' },
      store: false,
      response_format: { type: 'text', mime_type: 'application/json', schema },
    });

    const data = parseModelJson<MindMapNode>(interaction.output_text, {
      id: 'root',
      label: topicTitle,
      children: [],
    });
    res.json({ mindMap: data });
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
      code: 'GEMINI_NOT_CONFIGURED',
      message: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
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
    res.status(400).json({ message: 'Please enter a doubt or question.' });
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
      res.status(500).json({ message: 'Could not generate an explanation. Please try rephrasing your question.' });
      return;
    }

    res.json({ answer });
  } catch (error) {
    const formatted = formatUpstreamError(error, 'Gemini');
    res.status(formatted.status).json(formatted);
  }
});

// Handle multer upload errors cleanly
app.use((err: Error, _req: Request, res: Response, next: express.NextFunction) => {
  if (err && (err instanceof multer.MulterError || err.message.includes('Unsupported file type'))) {
    res.status(400).json({ message: err.message });
    return;
  }
  next(err);
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SyllabiStream server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
