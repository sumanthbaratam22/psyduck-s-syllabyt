import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  FileUp,
  ListPlus,
  Loader2,
  Plus,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  AVAILABLE_LANGUAGES,
  type ApiHealthStatus,
  type StudyMode,
  type SyllabusStructure,
} from '../types';
import { parseManualTopicsInput } from '../utils/studyLogic';

interface CreatePlaylistModalProps {
  defaultLanguages: string[];
  apiHealth: ApiHealthStatus;
  onClose: () => void;
  onGenerate: (
    syllabus: SyllabusStructure,
    language: string,
    mode: StudyMode,
    onProgress: (label: string, current: number, total: number) => void
  ) => Promise<void>;
}

export function CreatePlaylistModal({
  defaultLanguages,
  apiHealth,
  onClose,
  onGenerate,
}: CreatePlaylistModalProps) {
  const [entryTab, setEntryTab] = useState<'upload' | 'manual'>('upload');
  const [step, setStep] = useState<'input' | 'review' | 'generating'>('input');
  const [subjectTitle, setSubjectTitle] = useState('');
  const [manualText, setManualText] = useState('');
  const [language, setLanguage] = useState(defaultLanguages[0] || 'English');
  const [studyMode, setStudyMode] = useState<StudyMode>('long-form');
  const [dragActive, setDragActive] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [reviewedSyllabus, setReviewedSyllabus] = useState<SyllabusStructure | null>(null);
  const [progress, setProgress] = useState({ label: 'Checking shared cache...', current: 0, total: 1 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const languageOptions = Array.from(new Set([...defaultLanguages, ...AVAILABLE_LANGUAGES]));

  const handleFileSelected = async (file: File | null) => {
    if (!file) return;
    setErrorMsg('');
    if (file.size > 4 * 1024 * 1024) {
      setErrorMsg('File exceeds 4 MB limit for uploads. Please upload a smaller PDF, DOCX, or image.');
      return;
    }

    setSelectedFileName(file.name);
    setExtracting(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (subjectTitle.trim()) {
        formData.append('subjectTitle', subjectTitle.trim());
      }

      const res = await fetch('/api/syllabus/extract', {
        method: 'POST',
        body: formData,
      });
      const rawText = await res.text();
      let data: { syllabus?: SyllabusStructure; message?: string } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as { syllabus?: SyllabusStructure; message?: string }) : {};
      } catch {
        setErrorMsg(
          `Upload request returned an unexpected response (HTTP ${res.status}). Please retry or paste your topics in the Manual Topics tab.`
        );
        return;
      }
      if (!res.ok || !data.syllabus) {
        setErrorMsg(data.message || `Could not extract syllabus from this file (HTTP ${res.status}).`);
        return;
      }
      setReviewedSyllabus(data.syllabus);
      setSubjectTitle(data.syllabus.subjectTitle);
      setStep('review');
    } catch (err) {
      const detail = err instanceof Error ? err.message : '';
      setErrorMsg(
        detail
          ? `Upload failed: ${detail}. Please try again or use Manual Topics.`
          : 'Network error while uploading syllabus. Please try again.'
      );
    } finally {
      setExtracting(false);
    }
  };

  const handleProceedManual = () => {
    setErrorMsg('');
    const parsed = parseManualTopicsInput(subjectTitle, manualText);
    if (parsed.units.length === 0) {
      setErrorMsg('Paste or type at least one topic (one per line) to continue.');
      return;
    }
    setReviewedSyllabus(parsed);
    setSubjectTitle(parsed.subjectTitle);
    setStep('review');
  };

  const updateUnitTitle = (unitIndex: number, value: string) => {
    setReviewedSyllabus((prev) => {
      if (!prev) return prev;
      const units = prev.units.map((u, idx) => (idx === unitIndex ? { ...u, unitTitle: value } : u));
      return { ...prev, units };
    });
  };

  const updateTopic = (unitIndex: number, topicIndex: number, value: string) => {
    setReviewedSyllabus((prev) => {
      if (!prev) return prev;
      const units = prev.units.map((u, idx) => {
        if (idx !== unitIndex) return u;
        const topics = u.topics.map((t, tIdx) => (tIdx === topicIndex ? value : t));
        return { ...u, topics };
      });
      return { ...prev, units };
    });
  };

  const removeTopic = (unitIndex: number, topicIndex: number) => {
    setReviewedSyllabus((prev) => {
      if (!prev) return prev;
      const units = prev.units
        .map((u, idx) => {
          if (idx !== unitIndex) return u;
          return { ...u, topics: u.topics.filter((_, tIdx) => tIdx !== topicIndex) };
        })
        .filter((u) => u.topics.length > 0);
      return { ...prev, units };
    });
  };

  const addTopic = (unitIndex: number) => {
    setReviewedSyllabus((prev) => {
      if (!prev) return prev;
      const units = prev.units.map((u, idx) =>
        idx === unitIndex ? { ...u, topics: [...u.topics, 'New Topic'] } : u
      );
      return { ...prev, units };
    });
  };

  const addUnit = () => {
    setReviewedSyllabus((prev) => {
      if (!prev) return prev;
      const nextNum = prev.units.length + 1;
      return {
        ...prev,
        units: [
          ...prev.units,
          { unitNumber: nextNum, unitTitle: `Unit ${nextNum}`, topics: ['New Topic'] },
        ],
      };
    });
  };

  const handleConfirmGenerate = async () => {
    if (!reviewedSyllabus) return;
    const cleanUnits = reviewedSyllabus.units
      .map((u, idx) => ({
        unitNumber: idx + 1,
        unitTitle: u.unitTitle.trim() || `Unit ${idx + 1}`,
        topics: u.topics.map((t) => t.trim()).filter(Boolean),
      }))
      .filter((u) => u.topics.length > 0);

    if (cleanUnits.length === 0) {
      setErrorMsg('Keep at least one topic before generating your playlist.');
      return;
    }

    const finalSyllabus: SyllabusStructure = {
      subjectTitle: subjectTitle.trim() || reviewedSyllabus.subjectTitle || 'Untitled Subject',
      units: cleanUnits,
    };

    setErrorMsg('');
    setStep('generating');
    try {
      await onGenerate(finalSyllabus, language, studyMode, (label, current, total) => {
        setProgress({ label, current, total });
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Playlist generation encountered an error.');
      setStep('review');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-playlist-title"
    >
      <div className="w-full max-w-2xl bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden shadow-lg flex flex-col max-h-[90vh]">
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-4">
          <div>
            <h2 id="create-playlist-title" className="font-heading text-lg font-bold text-[#0F172A]">
              {step === 'input'
                ? 'Create Subject Playlist'
                : step === 'review'
                ? 'Review & Edit Extracted Topics'
                : 'Curating Your Study Playlist'}
            </h2>
            <p className="text-xs text-[#475569]">
              {step === 'input'
                ? 'Upload a syllabus file or paste topics, then choose your study mode.'
                : step === 'review'
                ? 'Adjust unit titles or topic names before checking cache and curating videos.'
                : 'Matching cached syllabi first to minimize YouTube API usage.'}
            </p>
          </div>
          {step !== 'generating' && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-2 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="p-6 overflow-y-auto study-scroll flex-1 space-y-5">
          {step === 'input' && (
            <>
              {(!apiHealth.geminiConfigured || !apiHealth.youtubeConfigured) && (
                <div className="p-3.5 rounded-xl bg-[#FEF3C7] border border-amber-200 flex items-start gap-2.5 text-xs text-[#0F172A]">
                  <AlertCircle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                  <div className="leading-relaxed">
                    {!apiHealth.geminiConfigured && !apiHealth.youtubeConfigured
                      ? 'GEMINI_API_KEY and YOUTUBE_API_KEY are not yet set in Settings > Secrets. Manual topic entry and previously cached topics still work.'
                      : !apiHealth.geminiConfigured
                      ? 'GEMINI_API_KEY is not configured in Settings > Secrets. Syllabus file extraction requires it; manual topic entry works right away.'
                      : 'YOUTUBE_API_KEY is not configured in Settings > Secrets. Live YouTube lookup requires it; previously cached topics still load immediately.'}
                  </div>
                </div>
              )}

              {/* Entry Tabs */}
              <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg" role="tablist" aria-label="Syllabus input method">
                <button
                  type="button"
                  role="tab"
                  aria-selected={entryTab === 'upload'}
                  onClick={() => {
                    setEntryTab('upload');
                    setErrorMsg('');
                  }}
                  className={`flex-1 inline-flex items-center justify-center gap-2 py-2 px-3 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                    entryTab === 'upload' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  <FileUp className="w-4 h-4" />
                  Upload Syllabus
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={entryTab === 'manual'}
                  onClick={() => {
                    setEntryTab('manual');
                    setErrorMsg('');
                  }}
                  className={`flex-1 inline-flex items-center justify-center gap-2 py-2 px-3 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                    entryTab === 'manual' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  <ListPlus className="w-4 h-4" />
                  Manual Topics
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label htmlFor="subject-title-input" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Subject Title
                  </label>
                  <input
                    id="subject-title-input"
                    type="text"
                    value={subjectTitle}
                    onChange={(e) => setSubjectTitle(e.target.value)}
                    placeholder="e.g., Database Management Systems"
                    className="w-full px-3.5 py-2.5 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA]"
                  />
                </div>
                <div>
                  <label htmlFor="playlist-language-select" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Language
                  </label>
                  <select
                    id="playlist-language-select"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-[#E2E8F0] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA]"
                  >
                    {languageOptions.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {entryTab === 'upload' ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    const file = e.dataTransfer.files?.[0] || null;
                    void handleFileSelected(file);
                  }}
                  className={`border-2 border-dashed rounded-xl p-8 text-center transition-colors ${
                    dragActive ? 'border-[#4338CA] bg-indigo-50/60' : 'border-[#CBD5E1] bg-[#F8FAFC]'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.docx,.doc,.jpg,.jpeg,.png,.webp"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0] || null;
                      void handleFileSelected(file);
                    }}
                  />
                  {extracting ? (
                    <div className="space-y-2 py-2">
                      <Loader2 className="w-8 h-8 animate-spin text-[#4338CA] mx-auto" />
                      <p className="text-sm font-medium text-[#0F172A]">Extracting units from {selectedFileName}...</p>
                      <p className="text-xs text-[#475569]">Processed strictly in memory — nothing is saved to storage.</p>
                    </div>
                  ) : (
                    <>
                      <FileUp className="w-8 h-8 text-[#4338CA] mx-auto mb-3" />
                      <p className="text-sm font-semibold text-[#0F172A] mb-1">
                        Drag and drop your syllabus here
                      </p>
                      <p className="text-xs text-[#475569] mb-4">
                        Supports PDF, DOCX, JPG, or PNG up to 4 MB.
                      </p>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-4 py-2 bg-white border border-[#E2E8F0] hover:border-[#4338CA] text-[#0F172A] text-sm font-medium rounded-lg transition-colors cursor-pointer"
                      >
                        Choose File
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div>
                  <label htmlFor="manual-topics-area" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Paste Topics or Unit Outline
                  </label>
                  <textarea
                    id="manual-topics-area"
                    rows={7}
                    value={manualText}
                    onChange={(e) => setManualText(e.target.value)}
                    placeholder={`Unit 1: ER Modeling & Relational Algebra
- Entity Relationship Diagrams
- Relational Algebra Operations

Unit 2: Normalization & SQL
- 1NF, 2NF, 3NF and BCNF
- Joins, Subqueries and Indexing`}
                    className="w-full px-3.5 py-3 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA] font-sans leading-relaxed"
                  />
                  <p className="text-xs text-[#475569] mt-1.5">
                    Lines starting with &ldquo;Unit 1:&rdquo; create new sections. Simple one-topic-per-line lists work too.
                  </p>
                </div>
              )}

              {/* Study Mode Selection */}
              <div>
                <span className="block text-sm font-medium text-[#0F172A] mb-2">Default Study Mode</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setStudyMode('long-form')}
                    aria-pressed={studyMode === 'long-form'}
                    className={`p-4 rounded-xl border text-left transition-colors cursor-pointer ${
                      studyMode === 'long-form'
                        ? 'border-[#4338CA] bg-indigo-50/50'
                        : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-heading text-sm font-semibold text-[#0F172A] mb-1">
                      <BookOpen className="w-4 h-4 text-[#4338CA]" />
                      Regular Self-Study
                    </div>
                    <p className="text-xs text-[#475569] leading-relaxed">
                      In-depth full-length conceptual lectures sorted strictly in syllabus order.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setStudyMode('exam')}
                    aria-pressed={studyMode === 'exam'}
                    className={`p-4 rounded-xl border text-left transition-colors cursor-pointer ${
                      studyMode === 'exam'
                        ? 'border-[#D97706] bg-[#FEF3C7]/60'
                        : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-heading text-sm font-semibold text-[#0F172A] mb-1">
                      <Zap className="w-4 h-4 text-[#D97706]" />
                      One-Day Batting Mode
                    </div>
                    <p className="text-xs text-[#475569] leading-relaxed">
                      3-tier waterfall: verified Shorts, under-5-min explainers, or long-form card + cheat sheet.
                    </p>
                  </button>
                </div>
              </div>
            </>
          )}

          {step === 'review' && reviewedSyllabus && (
            <div className="space-y-4">
              <div>
                <label htmlFor="review-subject-title" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                  Subject Title
                </label>
                <input
                  id="review-subject-title"
                  type="text"
                  value={subjectTitle}
                  onChange={(e) => setSubjectTitle(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA]"
                />
              </div>

              <div className="space-y-4">
                {reviewedSyllabus.units.map((unit, uIdx) => (
                  <div key={`${unit.unitNumber}-${uIdx}`} className="p-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] space-y-3">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#4338CA] whitespace-nowrap tabular-nums">
                        Unit {uIdx + 1}
                      </span>
                      <input
                        type="text"
                        value={unit.unitTitle}
                        aria-label={`Unit ${uIdx + 1} title`}
                        onChange={(e) => updateUnitTitle(uIdx, e.target.value)}
                        className="flex-1 px-2.5 py-1.5 text-sm font-medium bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25"
                      />
                    </div>
                    <div className="space-y-2">
                      {unit.topics.map((topic, tIdx) => (
                        <div key={tIdx} className="flex items-center gap-2">
                          <input
                            type="text"
                            value={topic}
                            aria-label={`Topic ${tIdx + 1} in Unit ${uIdx + 1}`}
                            onChange={(e) => updateTopic(uIdx, tIdx, e.target.value)}
                            className="flex-1 px-3 py-1.5 text-sm bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25"
                          />
                          <button
                            type="button"
                            onClick={() => removeTopic(uIdx, tIdx)}
                            aria-label={`Remove topic ${topic}`}
                            className="p-1.5 text-[#64748B] hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => addTopic(uIdx)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4338CA] hover:text-[#3730A3] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add topic
                    </button>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={addUnit}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F172A] border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Unit
              </button>
            </div>
          )}

          {step === 'generating' && (
            <div className="py-10 text-center space-y-4">
              <Loader2 className="w-9 h-9 animate-spin text-[#4338CA] mx-auto" />
              <div>
                <p className="font-heading text-base font-semibold text-[#0F172A] mb-1">{progress.label}</p>
                <p className="text-xs text-[#475569] tabular-nums">
                  {progress.current} of {progress.total} topics prepared
                </p>
              </div>
              <div className="max-w-sm mx-auto h-2 bg-[#E2E8F0] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#059669] transition-all duration-300"
                  style={{
                    width: `${progress.total > 0 ? Math.min(100, Math.round((progress.current / progress.total) * 100)) : 20}%`,
                  }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 leading-relaxed" role="alert">
              {errorMsg}
            </div>
          )}
        </div>

        {step !== 'generating' && (
          <div className="px-6 py-4 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3">
            {step === 'review' ? (
              <button
                type="button"
                onClick={() => setStep('input')}
                className="px-4 py-2 text-sm font-medium text-[#475569] hover:text-[#0F172A] rounded-lg transition-colors cursor-pointer"
              >
                Back
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-[#475569] hover:text-[#0F172A] rounded-lg transition-colors cursor-pointer"
              >
                Cancel
              </button>
            )}

            {step === 'input' && entryTab === 'manual' && (
              <button
                type="button"
                onClick={handleProceedManual}
                className="px-5 py-2.5 bg-[#4338CA] hover:bg-[#3730A3] text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                Review Topics
              </button>
            )}

            {step === 'review' && (
              <button
                type="button"
                onClick={handleConfirmGenerate}
                className="px-5 py-2.5 bg-[#4338CA] hover:bg-[#3730A3] text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                Generate Playlist
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
