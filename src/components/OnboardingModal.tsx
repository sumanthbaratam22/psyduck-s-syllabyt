import React, { useState } from 'react';
import { Check, GraduationCap, Loader2, X } from 'lucide-react';
import {
  AVAILABLE_BRANCHES,
  AVAILABLE_LANGUAGES,
  AVAILABLE_SEMESTERS,
  AVAILABLE_YEARS,
  type UserProfile,
} from '../types';
import { validateProfileForm } from '../utils/studyLogic';

interface OnboardingModalProps {
  mode: 'onboarding' | 'settings';
  initialProfile?: Partial<UserProfile>;
  onSave: (data: {
    displayName: string;
    branch: string;
    customBranch?: string;
    year: string;
    semester: string;
    languages: string[];
  }) => Promise<void>;
  onClose?: () => void;
}

export function OnboardingModal({ mode, initialProfile, onSave, onClose }: OnboardingModalProps) {
  const [displayName, setDisplayName] = useState(initialProfile?.displayName || '');
  const [branch, setBranch] = useState(initialProfile?.branch || 'CSE');
  const [customBranch, setCustomBranch] = useState(initialProfile?.customBranch || '');
  const [year, setYear] = useState(initialProfile?.year || '2nd Year');
  const [semester, setSemester] = useState(initialProfile?.semester || 'Semester 1');
  const [languages, setLanguages] = useState<string[]>(
    initialProfile?.languages?.length ? initialProfile.languages : ['English']
  );
  const [errorMsg, setErrorMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const toggleLanguage = (lang: string) => {
    setErrorMsg('');
    setLanguages((prev) => {
      if (prev.includes(lang)) {
        if (prev.length === 1) return prev;
        return prev.filter((item) => item !== lang);
      }
      if (prev.length >= 6) return prev;
      return [...prev, lang];
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateProfileForm({ branch, customBranch, year, semester, languages });
    if (validationErr) {
      setErrorMsg(validationErr);
      return;
    }
    setSaving(true);
    setErrorMsg('');
    try {
      await onSave({
        displayName: displayName.trim() || 'Student',
        branch,
        customBranch: branch === 'Custom' ? customBranch.trim() : undefined,
        year,
        semester,
        languages,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save your preferences.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
    >
      <div className="w-full max-w-lg bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden shadow-lg">
        <div className="px-6 py-5 border-b border-[#E2E8F0] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-[#4338CA] flex items-center justify-center">
              <GraduationCap className="w-5 h-5" />
            </div>
            <div>
              <h2 id="profile-modal-title" className="font-heading text-lg font-bold text-[#0F172A]">
                {mode === 'onboarding' ? 'Personalize your study feed' : 'Profile Settings'}
              </h2>
              <p className="text-xs text-[#475569]">
                Used to curate relevant YouTube lectures in your preferred languages.
              </p>
            </div>
          </div>
          {mode === 'settings' && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close profile settings"
              className="p-2 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[80vh] overflow-y-auto study-scroll">
          <div>
            <label htmlFor="profile-display-name" className="block text-sm font-medium text-[#0F172A] mb-1.5">
              Display Name
            </label>
            <input
              id="profile-display-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Your name"
              className="w-full px-3.5 py-2.5 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="profile-branch" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                Branch / Major
              </label>
              <select
                id="profile-branch"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-[#E2E8F0] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA]"
              >
                {AVAILABLE_BRANCHES.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>

            {branch === 'Custom' ? (
              <div>
                <label htmlFor="profile-custom-branch" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                  Custom Branch Name
                </label>
                <input
                  id="profile-custom-branch"
                  type="text"
                  value={customBranch}
                  onChange={(e) => setCustomBranch(e.target.value)}
                  placeholder="e.g., Aerospace Engineering"
                  className="w-full px-3.5 py-2.5 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA]"
                />
              </div>
            ) : (
              <div>
                <label htmlFor="profile-year" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                  Academic Year
                </label>
                <select
                  id="profile-year"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-[#E2E8F0] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA]"
                >
                  {AVAILABLE_YEARS.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {branch === 'Custom' && (
              <div>
                <label htmlFor="profile-year-alt" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                  Academic Year
                </label>
                <select
                  id="profile-year-alt"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-[#E2E8F0] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA]"
                >
                  {AVAILABLE_YEARS.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className={branch === 'Custom' ? '' : 'sm:col-span-2'}>
              <label htmlFor="profile-semester" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                Current Semester
              </label>
              <select
                id="profile-semester"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-[#E2E8F0] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA]"
              >
                {AVAILABLE_SEMESTERS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <span className="block text-sm font-medium text-[#0F172A] mb-1">
              Preferred YouTube Learning Languages
            </span>
            <p className="text-xs text-[#475569] mb-3">
              Select one or more languages (first selected is used as the default).
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {AVAILABLE_LANGUAGES.map((lang) => {
                const selected = languages.includes(lang);
                return (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => toggleLanguage(lang)}
                    aria-pressed={selected}
                    className={`flex items-center justify-between px-3 py-2 text-sm rounded-lg border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-indigo-50 border-[#4338CA] text-[#3730A3] font-medium'
                        : 'bg-white border-[#E2E8F0] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]'
                    }`}
                  >
                    <span className="truncate">{lang}</span>
                    {selected && <Check className="w-3.5 h-3.5 shrink-0 ml-1" />}
                  </button>
                );
              })}
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700" role="alert">
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#E2E8F0]">
            {mode === 'settings' && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg transition-colors cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#4338CA] hover:bg-[#3730A3] text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {mode === 'onboarding' ? 'Save & Enter Workspace' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
