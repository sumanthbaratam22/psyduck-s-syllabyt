import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { BookOpen, CheckCircle2, Eye, EyeOff, Loader2, PlayCircle, Zap } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import heroImage from '../assets/images/study_workspace_hero_1798131599754.jpg';

interface AuthViewProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', text: string) => void;
}

export function AuthView({ onNotify }: AuthViewProps) {
  const [authTab, setAuthTab] = useState<'signin' | 'signup'>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleGoogleSignIn = async () => {
    setErrorMsg('');
    setGoogleLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
      onNotify('success', 'Signed in with Google.');
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setErrorMsg('Sign-in popup was closed before completing.');
      } else if (code === 'auth/unauthorized-domain') {
        setErrorMsg('This preview domain is not yet authorized in Firebase Auth.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to sign in with Google.');
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setErrorMsg('Please enter a valid college or personal email address.');
      return;
    }
    if (password.length < 6) {
      setErrorMsg('Password must be at least 6 characters.');
      return;
    }
    if (authTab === 'signup' && fullName.trim().length < 2) {
      setErrorMsg('Please enter your name so we can personalize your playlists.');
      return;
    }

    setSubmitting(true);
    try {
      if (authTab === 'signup') {
        const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
        await updateProfile(cred.user, { displayName: fullName.trim() });
        onNotify('success', 'Account created. Complete your study preferences next.');
      } else {
        await signInWithEmailAndPassword(auth, trimmedEmail, password);
        onNotify('success', 'Welcome back to SyllabiStream.');
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed') {
        setErrorMsg(
          'Email/Password sign-in is not turned on yet for this Firebase project. Click Continue with Google above, or enable Email/Password in Firebase Console under Authentication > Sign-in method.'
        );
      } else if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        setErrorMsg('Incorrect email or password. Double-check your credentials and try again.');
      } else if (code === 'auth/email-already-in-use') {
        setErrorMsg('An account with this email already exists. Switch to Sign In.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Authentication failed. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      {/* Clean 3-zone top bar */}
      <header className="w-full border-b border-[#E2E8F0] bg-white/90 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a href="/" className="font-heading text-lg font-bold text-[#0F172A] whitespace-nowrap shrink-0 flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[#4338CA]" />
            SyllabiStream
          </a>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#475569]">
            <a href="#features" className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0">Syllabus Upload</a>
            <a href="#features" className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0">Exam Mode</a>
            <a href="#features" className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0">AI Revision</a>
            <a href="#features" className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0">Shared Cache</a>
          </nav>
          <button
            type="button"
            onClick={() => {
              setAuthTab('signup');
              setErrorMsg('');
              document.getElementById('auth-name')?.focus();
            }}
            className="px-4 py-2 text-sm font-semibold text-white bg-[#4338CA] hover:bg-[#3730A3] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Get Started
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-6 lg:py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
        {/* Left: Calm Editorial Value Showcase */}
        <section className="lg:col-span-7 flex flex-col justify-between gap-6">
          <div>
            <p className="text-sm font-medium text-[#4338CA] mb-2">Built for focused semester study</p>
            <h1 className="font-heading text-3xl sm:text-4xl lg:text-[2.75rem] font-bold text-[#0F172A] leading-[1.1] tracking-tight mb-3.5 text-balance">
              Turn any college syllabus into a calm, curated YouTube playlist.
            </h1>
            <p className="text-sm sm:text-base text-[#475569] leading-relaxed max-w-2xl">
              Upload a PDF, Word file, or photo of your syllabus. SyllabiStream maps every unit in exact order, switches between deep lectures and One-Day Batting exam recaps, and builds flashcards, summaries, and mind maps on demand.
            </p>
          </div>

          <div className="relative rounded-2xl overflow-hidden border border-[#E2E8F0] bg-white aspect-[16/8.6]">
            <img
              src={heroImage}
              alt="Sunlit university study desk with open notebook and organized lecture timeline"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0F172A]/75 via-[#0F172A]/15 to-transparent flex items-end p-5">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:text-sm text-white/95">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <PlayCircle className="w-4 h-4 text-emerald-300" />
                  Syllabus-order lectures
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Zap className="w-4 h-4 text-amber-300" />
                  3-tier exam mode
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="w-4 h-4 text-indigo-200" />
                  Shared playlist cache
                </span>
              </div>
            </div>
          </div>

          <div id="features" className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-4 border-t border-[#E2E8F0]">
            <div>
              <h2 className="font-heading text-sm font-semibold text-[#0F172A] mb-1">Regular & Exam Modes</h2>
              <p className="text-xs sm:text-[13px] text-[#475569] leading-relaxed">Full conceptual lectures or verified Shorts under 3 minutes plus 60-second cheat cards.</p>
            </div>
            <div>
              <h2 className="font-heading text-sm font-semibold text-[#0F172A] mb-1">Zero Wasted Searches</h2>
              <p className="text-xs sm:text-[13px] text-[#475569] leading-relaxed">Identical syllabi and topics load instantly from shared cache and clone cleanly for friends.</p>
            </div>
            <div>
              <h2 className="font-heading text-sm font-semibold text-[#0F172A] mb-1">AI Revision Suite</h2>
              <p className="text-xs sm:text-[13px] text-[#475569] leading-relaxed">Interactive 3D flashcards, concise revision sheets, mind maps, and grounded doubt chat.</p>
            </div>
          </div>
        </section>

        {/* Right: Clean Auth Card */}
        <section className="lg:col-span-5 flex items-center">
          <div className="w-full bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8">
            <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg mb-6" role="tablist" aria-label="Authentication mode">
              <button
                type="button"
                role="tab"
                aria-selected={authTab === 'signin'}
                onClick={() => {
                  setAuthTab('signin');
                  setErrorMsg('');
                }}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                  authTab === 'signin' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={authTab === 'signup'}
                onClick={() => {
                  setAuthTab('signup');
                  setErrorMsg('');
                }}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                  authTab === 'signup' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Create Account
              </button>
            </div>

            <h2 className="font-heading text-2xl font-bold text-[#0F172A] mb-1">
              {authTab === 'signin' ? 'Resume your study queue' : 'Start your study workspace'}
            </h2>
            <p className="text-sm text-[#475569] mb-6">
              Save progress across devices, vote on top lectures, and share curated subjects.
            </p>

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={googleLoading || submitting}
              className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg text-sm font-medium text-[#0F172A] transition-colors disabled:opacity-60 cursor-pointer"
            >
              {googleLoading ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#4338CA]" />
              ) : (
                <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1Z" />
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z" />
                  <path fill="#FBBC05" d="M5.84 14.09a6.97 6.97 0 0 1 0-4.18V7.07H2.18a11 11 0 0 0 0 9.86l3.66-2.84Z" />
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z" />
                </svg>
              )}
              Continue with Google
            </button>

            <div className="relative my-5 flex items-center">
              <div className="flex-1 border-t border-[#E2E8F0]" />
              <span className="px-3 text-xs text-[#64748B]">or continue with email</span>
              <div className="flex-1 border-t border-[#E2E8F0]" />
            </div>

            <form onSubmit={handleEmailAuth} className="space-y-4">
              {authTab === 'signup' && (
                <div>
                  <label htmlFor="auth-name" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Full Name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g., Ananya Rao"
                    className="w-full px-3.5 py-2.5 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA] text-[#0F172A] bg-white"
                    autoComplete="name"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                  Email Address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="student@college.edu"
                  className="w-full px-3.5 py-2.5 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA] text-[#0F172A] bg-white"
                  autoComplete="email"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4338CA]/25 focus:border-[#4338CA] text-[#0F172A] bg-white"
                    autoComplete={authTab === 'signin' ? 'current-password' : 'new-password'}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 leading-relaxed" role="alert">
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || googleLoading}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-[#4338CA] hover:bg-[#3730A3] text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                {authTab === 'signin' ? 'Sign In' : 'Create Account'}
              </button>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}
