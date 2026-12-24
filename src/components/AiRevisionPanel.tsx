import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  Layers,
  Loader2,
  MessageSquare,
  Network,
  RotateCcw,
  Send,
  Sparkles,
} from 'lucide-react';
import type {
  ApiHealthStatus,
  ChatMessage,
  FlashcardItem,
  MindMapNode,
  PlaylistTopicItem,
  RevisionTab,
  SummaryContent,
} from '../types';
import { buildMermaidMindMapSyntax } from '../utils/studyLogic';
import {
  fetchRevisionCache,
  makeRevisionCacheKey,
  saveRevisionCacheField,
} from '../lib/firestoreService';

interface AiRevisionPanelProps {
  subjectTitle: string;
  topic: PlaylistTopicItem | null;
  activeVideoId: string;
  activeVideoTitle: string;
  language: string;
  uid: string | null;
  apiHealth: ApiHealthStatus;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', text: string) => void;
}

export function AiRevisionPanel({
  subjectTitle,
  topic,
  activeVideoId,
  activeVideoTitle,
  language,
  uid,
  apiHealth,
  onNotify,
}: AiRevisionPanelProps) {
  const [activeTab, setActiveTab] = useState<RevisionTab>('flashcards');
  const [flashcards, setFlashcards] = useState<FlashcardItem[]>([]);
  const [cardIndex, setCardIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [summary, setSummary] = useState<SummaryContent | null>(null);
  const [mindMap, setMindMap] = useState<MindMapNode | null>(null);
  const [showMermaidCode, setShowMermaidCode] = useState(false);
  const [copiedMermaid, setCopiedMermaid] = useState(false);
  const [loadingTab, setLoadingTab] = useState<RevisionTab | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);

  const cacheKey = topic ? makeRevisionCacheKey(topic.title, activeVideoId) : '';

  // Load cached revision items when switching topic
  useEffect(() => {
    setErrorMsg('');
    setCardIndex(0);
    setIsFlipped(false);
    setShowMermaidCode(false);
    setMessages([]);

    if (!topic) {
      setFlashcards([]);
      setSummary(null);
      setMindMap(null);
      return;
    }

    setFlashcards([]);
    setSummary(null);
    setMindMap(null);

    if (!uid) return;
    let active = true;
    void fetchRevisionCache(cacheKey).then((cached) => {
      if (!active || !cached) return;
      if (cached.flashcards?.length) setFlashcards(cached.flashcards);
      if (cached.summary) setSummary(cached.summary);
      if (cached.mindMap) setMindMap(cached.mindMap);
    });
    return () => {
      active = false;
    };
  }, [topic?.topicId, cacheKey, uid]);

  const generateAid = async (kind: 'flashcards' | 'summary' | 'mindmap') => {
    if (!topic) return;
    setErrorMsg('');
    if (!apiHealth.geminiConfigured) {
      setErrorMsg('GEMINI_API_KEY is not yet configured in Settings > Secrets. Add your key to generate custom AI revision aids.');
      return;
    }

    setLoadingTab(kind);
    try {
      const res = await fetch('/api/revision/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: kind,
          topicTitle: topic.title,
          videoTitle: activeVideoTitle,
          subjectTitle,
          language,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.message || `Could not generate ${kind}.`);
        return;
      }

      if (kind === 'flashcards' && Array.isArray(data.flashcards)) {
        setFlashcards(data.flashcards);
        setCardIndex(0);
        setIsFlipped(false);
        if (uid) {
          void saveRevisionCacheField(cacheKey, activeVideoId, topic.title, uid, {
            flashcards: data.flashcards,
          });
        }
        onNotify('success', 'Exam flashcards generated and cached.');
      } else if (kind === 'summary' && data.summary) {
        setSummary(data.summary);
        if (uid) {
          void saveRevisionCacheField(cacheKey, activeVideoId, topic.title, uid, {
            summary: data.summary,
          });
        }
        onNotify('success', 'Last-minute revision sheet ready.');
      } else if (kind === 'mindmap' && data.mindMap) {
        setMindMap(data.mindMap);
        if (uid) {
          void saveRevisionCacheField(cacheKey, activeVideoId, topic.title, uid, {
            mindMap: data.mindMap,
          });
        }
        onNotify('success', 'Concept mind map generated.');
      }
    } catch {
      setErrorMsg('Network error while generating revision material.');
    } finally {
      setLoadingTab(null);
    }
  };

  const markFlashcardStatus = (status: 'got-it' | 'review-again') => {
    setFlashcards((prev) =>
      prev.map((card, idx) => (idx === cardIndex ? { ...card, status } : card))
    );
    setIsFlipped(false);
    if (cardIndex < flashcards.length - 1) {
      window.setTimeout(() => setCardIndex((i) => i + 1), 160);
    }
  };

  const handleSendDoubt = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed || !topic) return;

    const userMsg: ChatMessage = {
      id: `m-${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestampMs: Date.now(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setChatInput('');
    setErrorMsg('');

    if (!apiHealth.geminiConfigured) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: `Configure GEMINI_API_KEY in Settings > Secrets to ask live doubts about "${topic.title}". In the meantime, check your quick rule: ${topic.cheatCard.keyFormula}`,
          timestampMs: Date.now(),
        },
      ]);
      return;
    }

    setChatLoading(true);
    try {
      const res = await fetch('/api/chat/doubt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: trimmed,
          topicTitle: topic.title,
          videoTitle: activeVideoTitle,
          subjectTitle,
          cheatCardFormula: topic.cheatCard.keyFormula,
          history: messages.slice(-6).map((m) => ({ role: m.role, text: m.text })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.message || 'Could not answer your question right now.');
        return;
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.answer,
          timestampMs: Date.now(),
        },
      ]);
    } catch {
      setErrorMsg('Network error reaching the doubt-clearing assistant.');
    } finally {
      setChatLoading(false);
    }
  };

  const mermaidSyntax = mindMap
    ? buildMermaidMindMapSyntax(subjectTitle, mindMap.label, mindMap.children || [])
    : '';

  const copyMermaid = async () => {
    try {
      await navigator.clipboard.writeText(mermaidSyntax);
      setCopiedMermaid(true);
      window.setTimeout(() => setCopiedMermaid(false), 2000);
    } catch {
      setCopiedMermaid(false);
    }
  };

  const currentCard = flashcards[cardIndex] || null;
  const gotItCount = flashcards.filter((c) => c.status === 'got-it').length;

  return (
    <section className="bg-white border border-[#E2E8F0] rounded-2xl flex flex-col h-full overflow-hidden">
      {/* Panel Header */}
      <div className="px-4 pt-4 pb-3 border-b border-[#E2E8F0] space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-heading text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-[#4338CA]" />
            AI Study Tools
          </h2>
          {topic && (
            <span className="text-[11px] text-[#64748B] truncate max-w-[140px]" title={topic.title}>
              {topic.title}
            </span>
          )}
        </div>

        {/* Tab Bar */}
        <div className="grid grid-cols-4 gap-1 p-1 bg-[#F1F5F9] rounded-lg" role="tablist" aria-label="AI revision tools">
          {[
            { id: 'flashcards', label: 'Cards', icon: Layers },
            { id: 'summary', label: 'Summary', icon: FileText },
            { id: 'mindmap', label: 'Mind Map', icon: Network },
            { id: 'chat', label: 'Doubts', icon: MessageSquare },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setActiveTab(tab.id as RevisionTab);
                  setErrorMsg('');
                }}
                className={`flex flex-col items-center justify-center gap-1 py-2 px-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer min-w-0 ${
                  active ? 'bg-white text-[#4338CA] shadow-xs' : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto study-scroll p-4">
        {!topic ? (
          <div className="text-center py-12 text-sm text-[#475569]">
            Pick any syllabus topic to generate flashcards, summaries, mind maps, or ask doubts.
          </div>
        ) : (
          <>
            {errorMsg && (
              <div className="mb-3 p-3 rounded-lg bg-[#FEF3C7] border border-amber-200 text-xs text-[#0F172A] leading-relaxed" role="alert">
                {errorMsg}
              </div>
            )}

            {/* 1. 3D-Flip Flashcards */}
            {activeTab === 'flashcards' && (
              <div className="space-y-4">
                {flashcards.length === 0 ? (
                  <EmptyAidState
                    title="Exam Flashcards"
                    description="Create active-recall 3D flip cards tailored to this lecture and syllabus topic."
                    loading={loadingTab === 'flashcards'}
                    buttonLabel="Generate Flashcards"
                    onAction={() => void generateAid('flashcards')}
                  />
                ) : (
                  <>
                    <div className="flex items-center justify-between text-xs text-[#475569] tabular-nums">
                      <span>
                        Card {cardIndex + 1} of {flashcards.length}
                      </span>
                      <span className="text-[#059669] font-medium">{gotItCount} Got It</span>
                    </div>

                    {currentCard && (
                      <button
                        type="button"
                        onClick={() => setIsFlipped((prev) => !prev)}
                        aria-label={isFlipped ? 'Show flashcard question' : 'Flip flashcard to reveal answer'}
                        className="flashcard-scene w-full h-56 block text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4338CA] rounded-xl"
                      >
                        <div className={`flashcard-inner ${isFlipped ? 'is-flipped' : ''}`}>
                          <div className="flashcard-face bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-5 flex flex-col justify-between">
                            <span className="text-[11px] font-semibold text-[#4338CA]">Question</span>
                            <p className="font-heading text-sm sm:text-base font-semibold text-[#0F172A] leading-snug">
                              {currentCard.front}
                            </p>
                            <span className="text-[11px] text-[#64748B]">Click card to flip</span>
                          </div>
                          <div className="flashcard-face flashcard-back bg-indigo-50/70 border border-indigo-200 rounded-xl p-5 flex flex-col justify-between">
                            <span className="text-[11px] font-semibold text-[#3730A3]">Exam-Ready Answer</span>
                            <p className="text-sm text-[#0F172A] leading-relaxed">{currentCard.back}</p>
                            <span className="text-[11px] text-[#4338CA]">Click to return to question</span>
                          </div>
                        </div>
                      </button>
                    )}

                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => markFlashcardStatus('review-again')}
                        className="py-2 px-3 text-xs font-semibold rounded-lg border border-amber-300 bg-[#FEF3C7]/70 text-[#B45309] hover:bg-[#FEF3C7] transition-colors cursor-pointer"
                      >
                        Review Again
                      </button>
                      <button
                        type="button"
                        onClick={() => markFlashcardStatus('got-it')}
                        className="py-2 px-3 text-xs font-semibold rounded-lg bg-[#059669] hover:bg-[#047857] text-white transition-colors cursor-pointer"
                      >
                        Got It
                      </button>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-[#E2E8F0]">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setIsFlipped(false);
                            setCardIndex((i) => Math.max(0, i - 1));
                          }}
                          disabled={cardIndex === 0}
                          aria-label="Previous flashcard"
                          className="p-1.5 rounded-lg border border-[#E2E8F0] text-[#475569] disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsFlipped(false);
                            setCardIndex((i) => Math.min(flashcards.length - 1, i + 1));
                          }}
                          disabled={cardIndex >= flashcards.length - 1}
                          aria-label="Next flashcard"
                          className="p-1.5 rounded-lg border border-[#E2E8F0] text-[#475569] disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => void generateAid('flashcards')}
                        disabled={loadingTab === 'flashcards'}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#475569] hover:text-[#4338CA] cursor-pointer"
                      >
                        {loadingTab === 'flashcards' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3.5 h-3.5" />
                        )}
                        Regenerate
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* 2. Last-Minute Revision Summary */}
            {activeTab === 'summary' && (
              <div className="space-y-4">
                {!summary ? (
                  <EmptyAidState
                    title="Last-Minute Revision Summary"
                    description="Distill key exam points, crisp definitions, and formulas onto one calm sheet."
                    loading={loadingTab === 'summary'}
                    buttonLabel="Generate Summary"
                    onAction={() => void generateAid('summary')}
                  />
                ) : (
                  <div className="space-y-5">
                    <div>
                      <h3 className="font-heading text-sm font-bold text-[#0F172A] mb-2">
                        {summary.headline}
                      </h3>
                      <ul className="space-y-2">
                        {summary.bulletPoints.map((pt, i) => (
                          <li key={i} className="text-xs sm:text-[13px] text-[#334155] leading-relaxed flex gap-2">
                            <span className="text-[#4338CA] font-bold shrink-0">•</span>
                            <span>{pt}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {summary.formulas?.length > 0 && (
                      <div className="space-y-2">
                        <h4 className="text-xs font-semibold text-[#0F172A]">Key Formulas & Rules</h4>
                        <div className="space-y-2">
                          {summary.formulas.map((f, i) => (
                            <div key={i} className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                              <span className="block text-[11px] text-[#475569]">{f.label}</span>
                              <span className="font-mono text-xs font-semibold text-[#0F172A]">{f.expression}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {summary.keyDefinitions?.length > 0 && (
                      <div className="space-y-2">
                        <h4 className="text-xs font-semibold text-[#0F172A]">Key Definitions</h4>
                        <dl className="space-y-2.5">
                          {summary.keyDefinitions.map((def, i) => (
                            <div key={i} className="border-t border-[#E2E8F0] pt-2">
                              <dt className="text-xs font-semibold text-[#0F172A]">{def.term}</dt>
                              <dd className="text-xs text-[#475569] leading-relaxed mt-0.5">{def.definition}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => void generateAid('summary')}
                      disabled={loadingTab === 'summary'}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#4338CA] cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Refresh Summary
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* 3. Mind Map (Clean Interactive SVG Tree + Mermaid Syntax) */}
            {activeTab === 'mindmap' && (
              <div className="space-y-4">
                {!mindMap ? (
                  <EmptyAidState
                    title="Concept Mind Map"
                    description="Visualize how definitions, formulas, and subtopics connect in one scannable tree."
                    loading={loadingTab === 'mindmap'}
                    buttonLabel="Generate Mind Map"
                    onAction={() => void generateAid('mindmap')}
                  />
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#475569]">Concept Hierarchy</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowMermaidCode((prev) => !prev)}
                          className="text-xs font-medium text-[#4338CA] hover:underline cursor-pointer"
                        >
                          {showMermaidCode ? 'Visual Tree' : 'Mermaid Syntax'}
                        </button>
                        {showMermaidCode && (
                          <button
                            type="button"
                            onClick={copyMermaid}
                            className="inline-flex items-center gap-1 text-xs text-[#475569] hover:text-[#0F172A] cursor-pointer"
                          >
                            {copiedMermaid ? <Check className="w-3.5 h-3.5 text-[#059669]" /> : <Copy className="w-3.5 h-3.5" />}
                            {copiedMermaid ? 'Copied' : 'Copy'}
                          </button>
                        )}
                      </div>
                    </div>

                    {showMermaidCode ? (
                      <pre className="p-3.5 rounded-xl bg-[#0F172A] text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed">
                        {mermaidSyntax}
                      </pre>
                    ) : (
                      <MindMapTreeSvg root={mindMap} />
                    )}

                    <button
                      type="button"
                      onClick={() => void generateAid('mindmap')}
                      disabled={loadingTab === 'mindmap'}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#4338CA] cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Regenerate Mind Map
                    </button>
                  </>
                )}
              </div>
            )}

            {/* 4. Grounded Doubt-Clearing AI Chatbot */}
            {activeTab === 'chat' && (
              <div className="flex flex-col h-full min-h-[320px]">
                <div className="flex-1 space-y-3 pb-4">
                  {messages.length === 0 ? (
                    <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
                      <p className="font-heading text-xs font-semibold text-[#0F172A]">
                        Ask doubts about this lecture
                      </p>
                      <p className="text-xs text-[#475569] leading-relaxed">
                        Grounded in <span className="font-medium text-[#0F172A]">{topic.title}</span>. Try asking for a worked numerical, difference comparison, or quick exam hint.
                      </p>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {['Give a quick exam example', 'Explain in 3 simple steps'].map((prompt) => (
                          <button
                            key={prompt}
                            type="button"
                            onClick={() => setChatInput(prompt)}
                            className="px-2.5 py-1 text-[11px] font-medium bg-white border border-[#E2E8F0] hover:border-[#4338CA] text-[#475569] hover:text-[#4338CA] rounded-md transition-colors cursor-pointer"
                          >
                            {prompt}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    messages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`p-3 rounded-xl text-xs leading-relaxed whitespace-pre-wrap ${
                          msg.role === 'user'
                            ? 'bg-[#4338CA] text-white ml-6'
                            : 'bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A] mr-4'
                        }`}
                      >
                        {msg.text}
                      </div>
                    ))
                  )}
                  {chatLoading && (
                    <div className="flex items-center gap-2 text-xs text-[#475569] px-1">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#4338CA]" />
                      Working through your doubt...
                    </div>
                  )}
                </div>

                <form onSubmit={handleSendDoubt} className="pt-3 border-t border-[#E2E8F0] flex items-center gap-2">
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Ask a doubt or paste a problem..."
                    aria-label="Ask a study doubt"
                    className="flex-1 min-w-0 px-3 py-2 text-xs border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA]"
                  />
                  <button
                    type="submit"
                    disabled={chatLoading || !chatInput.trim()}
                    aria-label="Send question"
                    className="p-2 bg-[#4338CA] hover:bg-[#3730A3] text-white rounded-lg transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function EmptyAidState({
  title,
  description,
  loading,
  buttonLabel,
  onAction,
}: {
  title: string;
  description: string;
  loading: boolean;
  buttonLabel: string;
  onAction: () => void;
}) {
  return (
    <div className="py-10 px-4 text-center space-y-3 border border-dashed border-[#CBD5E1] rounded-xl bg-[#F8FAFC]">
      <h3 className="font-heading text-sm font-semibold text-[#0F172A]">{title}</h3>
      <p className="text-xs text-[#475569] leading-relaxed">{description}</p>
      <button
        type="button"
        onClick={onAction}
        disabled={loading}
        className="inline-flex items-center gap-2 px-4 py-2 bg-[#4338CA] hover:bg-[#3730A3] text-white text-xs font-semibold rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
      >
        {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
        {buttonLabel}
      </button>
    </div>
  );
}

function MindMapTreeSvg({ root }: { root: MindMapNode }) {
  const branches = root.children || [];
  return (
    <div className="space-y-3">
      {/* Root Node */}
      <div className="px-4 py-2.5 rounded-xl bg-[#4338CA] text-white text-xs font-heading font-semibold text-center">
        {root.label}
      </div>

      {/* Connecting Branch Cards */}
      <div className="relative pl-5 space-y-3">
        <div className="absolute left-2 top-0 bottom-3 w-px bg-[#CBD5E1]" aria-hidden="true" />
        {branches.map((branch) => (
          <div key={branch.id} className="relative">
            <div className="absolute -left-3 top-4 w-3 h-px bg-[#CBD5E1]" aria-hidden="true" />
            <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
              <div className="flex items-center gap-2">
                <svg className="w-2.5 h-2.5 shrink-0" viewBox="0 0 10 10" aria-hidden="true">
                  <circle cx="5" cy="5" r="4" fill="#059669" />
                </svg>
                <span className="font-heading text-xs font-semibold text-[#0F172A]">
                  {branch.label}
                </span>
              </div>
              {branch.children && branch.children.length > 0 && (
                <ul className="pl-4 space-y-1">
                  {branch.children.map((leaf) => (
                    <li key={leaf.id} className="text-[11px] text-[#475569] flex items-start gap-1.5">
                      <span className="text-[#94A3B8] select-none">—</span>
                      <span>{leaf.label}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
