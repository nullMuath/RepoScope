import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useRateLimit } from '../hooks/useRateLimit';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { GitHubMark } from '../components/auth/GitHubButton';
import { passwordScore } from './Login';
import {
  clearSavedRepos,
  getAccountStats,
  listAiUsage,
  listComparisonRows,
  listSavedRepos,
  updateProfile,
  uploadAvatar,
} from '../services/db';
import { friendly } from '../services/errors';
import { ago, num } from '../lib/format';
import { DEFAULT_PREFS, loadPreferences, savePreferences } from '../lib/preferences';
import { getLocalAiStatus, pingLocalAi } from '../services/ai';

const TABS = [
  { id: 'general', label: 'General', note: 'profile & avatar' },
  { id: 'security', label: 'Security', note: 'email, password & logins' },
  { id: 'preferences', label: 'Preferences', note: 'workspace & usage' },
  { id: 'data', label: 'Data & Danger', note: 'export or delete' },
];

const DAILY_AI_LIMIT = 20;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GH_USER_RE = /^[a-z\d](?:[a-z\d-]{0,38})$/i;

function formatDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' });
}

function isValidUrl(val) {
  if (!val) return true;
  try {
    const u = new URL(val);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export default function Profile() {
  const {
    user,
    profile,
    displayName,
    avatarUrl,
    githubLogin,
    email,
    providers,
    identities,
    hasGitHubToken,
    isRecovery,
    updateEmail,
    updatePassword,
    linkGitHub,
    unlinkIdentity,
    signOut,
    signOutAll,
    deleteAccount,
    refreshProfile,
  } = useAuth();

  const rate = useRateLimit();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const rawTab = params.get('tab');
  const activeTab = TABS.some((t) => t.id === rawTab) ? rawTab : (isRecovery ? 'security' : 'general');
  const recoveryFlag = isRecovery || params.get('recovery') === '1';

  useDocumentTitle('Profile & Settings');

  const setTab = (id) => {
    const next = new URLSearchParams(params);
    next.set('tab', id);
    if (id !== 'security') next.delete('recovery');
    setParams(next, { replace: true });
  };

  /* ---------- Account stats & local AI status ---------- */
  const [stats, setStats] = useState(null);
  const [localAi, setLocalAi] = useState({ configured: false, model: 'gemini-3.5-flash-lite' });
  const [aiPing, setAiPing] = useState({ busy: false, ok: null, msg: '' });

  useEffect(() => {
    getAccountStats().then(setStats).catch(() => setStats(null));
    getLocalAiStatus(true).then(setLocalAi).catch(() => {});
  }, []);

  async function handleTestAi() {
    setAiPing({ busy: true, ok: null, msg: '' });
    try {
      const res = await pingLocalAi();
      setAiPing({ busy: false, ok: true, msg: `Connected to ${res.model} ✓` });
    } catch (ex) {
      setAiPing({ busy: false, ok: false, msg: friendly(ex) });
    }
  }

  /* ---------- Tab 1: General Profile ---------- */
  const initialForm = useMemo(() => ({
    display_name: profile?.display_name || displayName || '',
    bio: profile?.bio || '',
    location: profile?.location || '',
    company: profile?.company || '',
    website: profile?.website || '',
    github_login: profile?.github_login || githubLogin || '',
    avatar_url: profile?.avatar_url || avatarUrl || '',
  }), [profile, displayName, githubLogin, avatarUrl]);

  const [form, setForm] = useState(initialForm);
  const [showAvatarUrl, setShowAvatarUrl] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarErr, setAvatarErr] = useState('');
  const [profileStatus, setProfileStatus] = useState('');
  const [profileErr, setProfileErr] = useState('');
  const fileRef = useRef(null);

  useEffect(() => { setForm(initialForm); }, [initialForm]);

  const isDirty = useMemo(
    () => Object.keys(initialForm).some((k) => (form[k] || '') !== (initialForm[k] || '')),
    [form, initialForm],
  );

  // Warn before closing/reloading tab with unsaved profile edits
  useEffect(() => {
    if (!isDirty) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  const profileCompletion = useMemo(() => {
    const fields = ['display_name', 'bio', 'location', 'company', 'website', 'avatar_url'];
    const filled = fields.filter((k) => Boolean(form[k]?.trim())).length;
    return Math.round((filled / fields.length) * 100);
  }, [form]);

  const nameErr = !form.display_name.trim()
    ? 'Display name can’t be empty.'
    : form.display_name.trim().length > 60
      ? 'Keep it under 60 characters.'
      : '';
  const bioErr = form.bio.length > 200 ? `Bio is ${form.bio.length}/200 characters.` : '';
  const websiteErr = form.website.trim() && !isValidUrl(form.website.trim())
    ? 'Use a full URL starting with https://'
    : form.website.length > 200
      ? 'Keep it under 200 characters.'
      : '';
  const ghErr = form.github_login.trim() && !GH_USER_RE.test(form.github_login.trim())
    ? 'Invalid GitHub username.'
    : '';
  const avatarUrlErr = form.avatar_url.trim() && !form.avatar_url.startsWith('data:image/') && !(isValidUrl(form.avatar_url.trim()) && form.avatar_url.trim().startsWith('https://'))
    ? 'Enter a valid image URL (https://…).'
    : '';
  const hasProfileErrors = Boolean(nameErr || bioErr || websiteErr || ghErr || avatarUrlErr);

  async function handleAvatarFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAvatarErr('');
    if (!file.type.startsWith('image/')) {
      setAvatarErr('Please pick an image file (PNG, JPG, WebP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setAvatarErr('Image must be smaller than 5 MB.');
      return;
    }
    setAvatarBusy(true);
    try {
      const url = await uploadAvatar(user.id, file);
      setForm((f) => ({ ...f, avatar_url: url }));
      await updateProfile(user.id, { avatar_url: url });
      await refreshProfile();
      setProfileStatus('Avatar updated ✓');
    } catch (ex) {
      setAvatarErr(friendly(ex));
    } finally {
      setAvatarBusy(false);
    }
  }

  async function saveGeneral(e) {
    e.preventDefault();
    if (hasProfileErrors) return;
    setProfileStatus('saving');
    setProfileErr('');
    try {
      await updateProfile(user.id, {
        display_name: form.display_name.trim(),
        bio: form.bio.trim(),
        location: form.location.trim() || null,
        company: form.company.trim() || null,
        website: form.website.trim() || null,
        github_login: form.github_login.trim() || null,
        avatar_url: form.avatar_url.trim() || null,
      });
      await refreshProfile();
      setProfileStatus('Saved ✓');
    } catch (ex) {
      setProfileStatus('');
      setProfileErr(friendly(ex));
    }
  }

  /* ---------- Tab 2: Security & Sign-in ---------- */
  const [newEmail, setNewEmail] = useState(email || '');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMsg, setEmailMsg] = useState('');
  const [emailErr, setEmailErr] = useState('');

  useEffect(() => { setNewEmail(email || ''); }, [email]);

  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwMsg, setPwMsg] = useState('');
  const [pwErr, setPwErr] = useState('');
  const pwStrength = passwordScore(newPw);

  const [linkBusy, setLinkBusy] = useState('');
  const [linkMsg, setLinkMsg] = useState('');
  const [linkErr, setLinkErr] = useState('');
  const [sessionBusy, setSessionBusy] = useState(false);

  const hasGitHubIdentity = providers.includes('github');
  const hasEmailIdentity = providers.includes('email');
  const ghMetaAvatar = user?.user_metadata?.avatar_url || null;

  async function handleEmailChange(e) {
    e.preventDefault();
    setEmailMsg('');
    setEmailErr('');
    const clean = newEmail.trim();
    if (!EMAIL_RE.test(clean)) {
      setEmailErr('Enter a valid email address.');
      return;
    }
    if (clean.toLowerCase() === (email || '').toLowerCase()) {
      setEmailErr('That is already your current email.');
      return;
    }
    setEmailBusy(true);
    try {
      await updateEmail(clean);
      setEmailMsg(`Confirmation link sent to ${clean}. Open it to finish changing your email.`);
    } catch (ex) {
      setEmailErr(friendly(ex));
    } finally {
      setEmailBusy(false);
    }
  }

  async function handlePasswordChange(e) {
    e.preventDefault();
    setPwMsg('');
    setPwErr('');
    if (newPw.length < 8) {
      setPwErr('Password must be at least 8 characters.');
      return;
    }
    if (newPw !== confirmPw) {
      setPwErr('Passwords do not match.');
      return;
    }
    setPwBusy(true);
    try {
      await updatePassword(newPw);
      setNewPw('');
      setConfirmPw('');
      setPwMsg('Password updated ✓');
    } catch (ex) {
      setPwErr(friendly(ex));
    } finally {
      setPwBusy(false);
    }
  }

  async function handleLinkGitHub() {
    setLinkErr('');
    setLinkMsg('');
    setLinkBusy('github');
    try {
      await linkGitHub();
    } catch (ex) {
      setLinkErr(friendly(ex));
      setLinkBusy('');
    }
  }

  async function handleUnlink(identity) {
    setLinkErr('');
    setLinkMsg('');
    setLinkBusy(identity.id);
    try {
      await unlinkIdentity(identity);
      setLinkMsg(`Disconnected ${identity.provider}.`);
    } catch (ex) {
      setLinkErr(friendly(ex));
    } finally {
      setLinkBusy('');
    }
  }

  /* ---------- Tab 3: Preferences ---------- */
  const [prefs, setPrefs] = useState(loadPreferences);
  const [prefSaved, setPrefSaved] = useState('');

  function updatePref(patch) {
    const next = savePreferences({ ...prefs, ...patch });
    setPrefs(next);
    setPrefSaved('Preferences saved ✓');
  }

  /* ---------- Tab 4: Data & Danger Zone ---------- */
  const [exportBusy, setExportBusy] = useState(false);
  const [exportMsg, setExportMsg] = useState('');
  const [clearStep, setClearStep] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [clearMsg, setClearMsg] = useState('');

  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteErr, setDeleteErr] = useState('');

  async function handleExport() {
    setExportBusy(true);
    setExportMsg('');
    try {
      const [savedRepos, aiUsage, comparisons] = await Promise.all([
        listSavedRepos().catch(() => []),
        listAiUsage(500).catch(() => []),
        listComparisonRows(500).catch(() => []),
      ]);
      const payload = {
        exported_at: new Date().toISOString(),
        account: {
          id: user.id,
          email: user.email,
          providers,
          created_at: user.created_at,
          last_sign_in_at: user.last_sign_in_at,
        },
        profile: profile || null,
        saved_repos: savedRepos,
        comparisons,
        ai_usage: aiUsage,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `reposcope-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportMsg('Downloaded JSON archive ✓');
    } catch (ex) {
      setExportMsg(friendly(ex));
    } finally {
      setExportBusy(false);
    }
  }

  async function handleClearLibrary() {
    setClearBusy(true);
    setClearMsg('');
    try {
      await clearSavedRepos(user.id);
      setClearStep(false);
      setClearMsg('Saved library cleared ✓');
      setStats((s) => (s ? { ...s, savedCount: 0, favoriteCount: 0 } : s));
    } catch (ex) {
      setClearMsg(friendly(ex));
    } finally {
      setClearBusy(false);
    }
  }

  async function handleDeleteAccount(e) {
    e.preventDefault();
    if (deleteConfirm.trim() !== 'DELETE') return;
    setDeleteBusy(true);
    setDeleteErr('');
    try {
      await deleteAccount();
      navigate('/', { replace: true });
    } catch (ex) {
      setDeleteErr(friendly(ex));
      setDeleteBusy(false);
    }
  }

  const aiPct = Math.min(100, Math.round(((stats?.aiToday ?? 0) / DAILY_AI_LIMIT) * 100));

  return (
    <div className="page pf-page">
      {/* Top Profile Hero */}
      <section className="pf-hero grain">
        <span className="stamp">{profile?.role === 'admin' ? 'admin' : 'member'}</span>
        <div className="pf-hero-id">
          <div className="pf-avatar-wrap">
            {form.avatar_url ? (
              <img className="avatar-xl" src={form.avatar_url} alt="" />
            ) : (
              <div className="avatar-xl avatar-fallback" aria-hidden="true">
                {(displayName[0] || '?').toUpperCase()}
              </div>
            )}
            <button
              type="button"
              className="pf-avatar-edit mono"
              onClick={() => { setTab('general'); fileRef.current?.click(); }}
              title="Change avatar"
            >
              Edit
            </button>
          </div>
          <div className="pf-hero-meta">
            <h1 className="pf-name">{form.display_name.trim() || displayName}</h1>
            <div className="pf-sub mono">
              {(form.github_login.trim() || githubLogin) && (
                <a href={`https://github.com/${form.github_login.trim() || githubLogin}`} target="_blank" rel="noreferrer">
                  @{form.github_login.trim() || githubLogin}
                </a>
              )}
              {(form.github_login.trim() || githubLogin) && email && <span className="muted">·</span>}
              {email && <span className="muted">{email}</span>}
            </div>
            {form.bio.trim() && <p className="pf-hero-bio">{form.bio.trim()}</p>}
            {(form.location.trim() || form.company.trim() || (form.website.trim() && !websiteErr)) && (
              <div className="pf-hero-details mono muted">
                {form.company.trim() && <span>{form.company.trim()}</span>}
                {form.location.trim() && <span>{form.location.trim()}</span>}
                {form.website.trim() && !websiteErr && (
                  <a href={form.website.trim()} target="_blank" rel="noreferrer">
                    {form.website.trim().replace(/^https?:\/\//, '')}
                  </a>
                )}
              </div>
            )}
            <div className="pf-badges mono">
              {hasGitHubIdentity && <span className="pf-pill gh"><GitHubMark size={12} /> GitHub</span>}
              {hasEmailIdentity && <span className="pf-pill">Email &amp; Password</span>}
              <span className="pf-pill muted">Joined {formatDate(profile?.created_at || user?.created_at)}</span>
              <span className={`pf-pill ${profileCompletion === 100 ? 'ok' : ''}`}>
                Profile {profileCompletion}%
              </span>
            </div>
          </div>
        </div>

        <aside className="pf-stats mono">
          <div className="pf-stat">
            <span>Saved repos</span>
            <b>{stats ? num(stats.savedCount) : '—'}</b>
          </div>
          <div className="pf-stat">
            <span>Favorites</span>
            <b>{stats ? num(stats.favoriteCount) : '—'}</b>
          </div>
          <div className="pf-stat">
            <span>AI today</span>
            <b>{stats ? `${stats.aiToday}/${DAILY_AI_LIMIT}` : '—'}</b>
          </div>
          <div className="pf-stat">
            <span>GitHub API</span>
            <b>{rate?.remaining != null ? num(rate.remaining) : (hasGitHubToken ? '5,000' : '60')}</b>
          </div>
        </aside>
      </section>

      {recoveryFlag && (
        <div className="flag o pf-banner" role="status">
          You followed a password reset link. Set your new password below in <b>Security</b>.
        </div>
      )}

      {/* Main 2-column Settings Layout */}
      <div className="pf-layout">
        <aside className="pf-nav" aria-label="Profile sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`pf-tab ${activeTab === t.id ? 'act' : ''} ${t.id === 'data' ? 'pf-tab-danger' : ''}`}
              aria-current={activeTab === t.id ? 'page' : undefined}
              onClick={() => setTab(t.id)}
            >
              <strong>{t.label}</strong>
              <span className="mono">{t.note}</span>
            </button>
          ))}
        </aside>

        <div className="pf-content">
          {/* ============ TAB 1: GENERAL ============ */}
          {activeTab === 'general' && (
            <div className="pf-stack">
              <section className="pf-card">
                <div className="pf-card-head">
                  <div>
                    <span className="mono ai-kicker">AVATAR</span>
                    <h2>Profile photo</h2>
                  </div>
                </div>
                <div className="pf-avatar-row">
                  {form.avatar_url ? (
                    <img className="avatar-lg" src={form.avatar_url} alt="" />
                  ) : (
                    <div className="avatar-lg avatar-fallback" aria-hidden="true">
                      {(form.display_name?.[0] || displayName[0] || '?').toUpperCase()}
                    </div>
                  )}
                  <div className="pf-avatar-acts">
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="sr-only"
                      onChange={handleAvatarFile}
                    />
                    <div className="form-row wrap">
                      <button
                        type="button"
                        className="btn sm"
                        disabled={avatarBusy}
                        onClick={() => fileRef.current?.click()}
                      >
                        {avatarBusy ? 'Uploading…' : 'Upload photo'}
                      </button>
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => setShowAvatarUrl((v) => !v)}
                      >
                        {showAvatarUrl ? 'Hide URL' : 'Use image URL'}
                      </button>
                      {ghMetaAvatar && form.avatar_url !== ghMetaAvatar && (
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => setForm((f) => ({ ...f, avatar_url: ghMetaAvatar }))}
                        >
                          Use GitHub avatar
                        </button>
                      )}
                      {form.avatar_url && (
                        <button
                          type="button"
                          className="btn sm danger"
                          onClick={() => setForm((f) => ({ ...f, avatar_url: '' }))}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <p className="mono muted">PNG, JPG or WebP up to 5 MB. Cropped to 256×256 automatically.</p>
                    {avatarErr && <p className="mono form-err" role="alert">{avatarErr}</p>}
                  </div>
                </div>

                {showAvatarUrl && (
                  <label className="pf-field-top">
                    <span className="mono">Avatar URL</span>
                    <input
                      className="field mono"
                      type="url"
                      placeholder="https://avatars.githubusercontent.com/…"
                      value={form.avatar_url.startsWith('data:') ? '' : form.avatar_url}
                      onChange={(e) => { setForm({ ...form, avatar_url: e.target.value }); setProfileStatus(''); }}
                    />
                    {avatarUrlErr && <span className="mono form-err">{avatarUrlErr}</span>}
                  </label>
                )}
              </section>

              <section className="pf-card">
                <div className="pf-card-head">
                  <div>
                    <span className="mono ai-kicker">PUBLIC PROFILE</span>
                    <h2>Personal details</h2>
                  </div>
                  {isDirty && <span className="mono pf-unsaved">Unsaved changes</span>}
                </div>

                <form className="form" onSubmit={saveGeneral} noValidate>
                  <div className="pf-grid-2">
                    <label>
                      <span className="mono">Display name <span className="muted">({form.display_name.length}/60)</span></span>
                      <input
                        className="field"
                        value={form.display_name}
                        maxLength={60}
                        aria-invalid={Boolean(nameErr)}
                        onChange={(e) => { setForm({ ...form, display_name: e.target.value }); setProfileStatus(''); }}
                      />
                      {nameErr && <span className="mono form-err">{nameErr}</span>}
                    </label>

                    <label>
                      <span className="mono">GitHub username</span>
                      <input
                        className="field mono"
                        placeholder="octocat"
                        maxLength={39}
                        value={form.github_login}
                        aria-invalid={Boolean(ghErr)}
                        onChange={(e) => { setForm({ ...form, github_login: e.target.value }); setProfileStatus(''); }}
                      />
                      {ghErr && <span className="mono form-err">{ghErr}</span>}
                    </label>
                  </div>

                  <label>
                    <span className="mono">Bio <span className="muted">({form.bio.length}/200)</span></span>
                    <textarea
                      className="field"
                      rows={3}
                      placeholder="What are you building or studying?"
                      value={form.bio}
                      aria-invalid={Boolean(bioErr)}
                      onChange={(e) => { setForm({ ...form, bio: e.target.value }); setProfileStatus(''); }}
                    />
                    {bioErr && <span className="mono form-err">{bioErr}</span>}
                  </label>

                  <div className="pf-grid-2">
                    <label>
                      <span className="mono">Location</span>
                      <input
                        className="field"
                        placeholder="City, country"
                        maxLength={80}
                        value={form.location}
                        onChange={(e) => { setForm({ ...form, location: e.target.value }); setProfileStatus(''); }}
                      />
                    </label>

                    <label>
                      <span className="mono">Company / University</span>
                      <input
                        className="field"
                        placeholder="Where you work or study"
                        maxLength={80}
                        value={form.company}
                        onChange={(e) => { setForm({ ...form, company: e.target.value }); setProfileStatus(''); }}
                      />
                    </label>
                  </div>

                  <label>
                    <span className="mono">Website / Portfolio</span>
                    <input
                      className="field mono"
                      type="url"
                      placeholder="https://yoursite.dev"
                      maxLength={200}
                      value={form.website}
                      aria-invalid={Boolean(websiteErr)}
                      onChange={(e) => { setForm({ ...form, website: e.target.value }); setProfileStatus(''); }}
                    />
                    {websiteErr && <span className="mono form-err">{websiteErr}</span>}
                  </label>

                  {profileErr && <p className="flag r" role="alert">{profileErr}</p>}

                  <div className="form-row wrap">
                    <button
                      className="btn main"
                      type="submit"
                      disabled={profileStatus === 'saving' || hasProfileErrors || !isDirty}
                    >
                      {profileStatus === 'saving' ? 'Saving…' : 'Save changes'}
                    </button>
                    {isDirty && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => { setForm(initialForm); setProfileStatus(''); setProfileErr(''); }}
                      >
                        Reset
                      </button>
                    )}
                    {profileStatus && profileStatus !== 'saving' && (
                      <span className="mono pf-ok" role="status">{profileStatus}</span>
                    )}
                  </div>
                </form>
              </section>
            </div>
          )}

          {/* ============ TAB 2: SECURITY ============ */}
          {activeTab === 'security' && (
            <div className="pf-stack">
              {/* Email */}
              <section className="pf-card">
                <div className="pf-card-head">
                  <div>
                    <span className="mono ai-kicker">EMAIL ADDRESS</span>
                    <h2>Primary email</h2>
                  </div>
                  {user?.email_confirmed_at ? (
                    <span className="pf-pill ok mono">Verified</span>
                  ) : (
                    <span className="pf-pill warn mono">Unverified</span>
                  )}
                </div>
                <p className="muted pf-desc">
                  Used for email sign-in, password recovery, and account notifications.
                </p>
                <form className="form" onSubmit={handleEmailChange} noValidate>
                  <label>
                    <span className="mono">Email</span>
                    <input
                      className="field mono"
                      type="email"
                      value={newEmail}
                      onChange={(e) => { setNewEmail(e.target.value); setEmailErr(''); setEmailMsg(''); }}
                      disabled={emailBusy}
                    />
                  </label>
                  {emailErr && <p className="flag r" role="alert">{emailErr}</p>}
                  {emailMsg && <p className="flag o" role="status">{emailMsg}</p>}
                  <div className="form-row">
                    <button
                      className="btn"
                      type="submit"
                      disabled={emailBusy || !newEmail.trim() || newEmail.trim().toLowerCase() === (email || '').toLowerCase()}
                    >
                      {emailBusy ? 'Sending…' : 'Update email'}
                    </button>
                  </div>
                </form>
              </section>

              {/* Password */}
              <section className="pf-card">
                <div className="pf-card-head">
                  <div>
                    <span className="mono ai-kicker">PASSWORD</span>
                    <h2>{hasEmailIdentity ? 'Change password' : 'Set a password'}</h2>
                  </div>
                </div>
                <p className="muted pf-desc">
                  {hasEmailIdentity
                    ? 'Choose a strong password with at least 8 characters.'
                    : 'You signed in with GitHub. Add a password if you also want to sign in with your email.'}
                </p>
                <form className="form" onSubmit={handlePasswordChange} noValidate>
                  <label>
                    <span className="mono">New password</span>
                    <div className="pw-wrap">
                      <input
                        className="field"
                        type={showPw ? 'text' : 'password'}
                        autoComplete="new-password"
                        placeholder="At least 8 characters"
                        value={newPw}
                        onChange={(e) => { setNewPw(e.target.value); setPwErr(''); setPwMsg(''); }}
                        disabled={pwBusy}
                      />
                      <button
                        type="button"
                        className="pw-toggle mono"
                        onClick={() => setShowPw((s) => !s)}
                      >
                        {showPw ? 'Hide' : 'Show'}
                      </button>
                    </div>
                    {newPw && (
                      <div className="pw-meter" aria-live="polite">
                        <div className="pw-bars">
                          {[1, 2, 3, 4].map((n) => (
                            <i key={n} className={n <= pwStrength.score ? `on s-${pwStrength.score}` : ''} />
                          ))}
                        </div>
                        <span className="mono muted">{pwStrength.label}</span>
                      </div>
                    )}
                  </label>

                  <label>
                    <span className="mono">Confirm new password</span>
                    <input
                      className="field"
                      type={showPw ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="Repeat new password"
                      value={confirmPw}
                      onChange={(e) => { setConfirmPw(e.target.value); setPwErr(''); setPwMsg(''); }}
                      disabled={pwBusy}
                    />
                  </label>

                  {pwErr && <p className="flag r" role="alert">{pwErr}</p>}
                  {pwMsg && <p className="flag o" role="status">{pwMsg}</p>}

                  <div className="form-row">
                    <button className="btn main" type="submit" disabled={pwBusy || !newPw || !confirmPw}>
                      {pwBusy ? 'Updating…' : (hasEmailIdentity ? 'Update password' : 'Set password')}
                    </button>
                  </div>
                </form>
              </section>

              {/* Connected Accounts */}
              <section className="pf-card">
                <div className="pf-card-head">
                  <div>
                    <span className="mono ai-kicker">CONNECTED ACCOUNTS</span>
                    <h2>Sign-in methods</h2>
                  </div>
                </div>
                <p className="muted pf-desc">
                  Connect GitHub to unlock 5,000 req/hr GitHub API limits and see your own repositories in Explore.
                </p>

                {linkErr && <p className="flag r" role="alert">{linkErr}</p>}
                {linkMsg && <p className="flag o" role="status">{linkMsg}</p>}

                <div className="pf-ident-list">
                  <div className="pf-ident">
                    <div className="pf-ident-info">
                      <GitHubMark size={20} />
                      <div>
                        <strong>GitHub</strong>
                        <p className="mono muted">
                          {hasGitHubIdentity
                            ? `Connected${githubLogin ? ` as @${githubLogin}` : ''} · ${hasGitHubToken ? 'API token active' : 're-sign in to refresh API token'}`
                            : 'Not connected'}
                        </p>
                      </div>
                    </div>
                    {hasGitHubIdentity ? (
                      identities.length > 1 ? (
                        <button
                          type="button"
                          className="btn sm danger"
                          disabled={Boolean(linkBusy)}
                          onClick={() => {
                            const gh = identities.find((i) => i.provider === 'github');
                            if (gh) handleUnlink(gh);
                          }}
                        >
                          Disconnect
                        </button>
                      ) : (
                        <span className="pf-pill ok mono">Primary</span>
                      )
                    ) : (
                      <button
                        type="button"
                        className="btn sm"
                        disabled={Boolean(linkBusy)}
                        onClick={handleLinkGitHub}
                      >
                        {linkBusy === 'github' ? 'Redirecting…' : 'Connect GitHub'}
                      </button>
                    )}
                  </div>

                  <div className="pf-ident">
                    <div className="pf-ident-info">
                      <span className="pf-ident-icon mono" aria-hidden="true">@</span>
                      <div>
                        <strong>Email &amp; Password</strong>
                        <p className="mono muted">
                          {hasEmailIdentity ? (email || 'Connected') : 'Set a password above to enable'}
                        </p>
                      </div>
                    </div>
                    <span className={`pf-pill mono ${hasEmailIdentity ? 'ok' : ''}`}>
                      {hasEmailIdentity ? 'Enabled' : 'Not set'}
                    </span>
                  </div>
                </div>
              </section>

              {/* Sessions */}
              <section className="pf-card">
                <div className="pf-card-head">
                  <div>
                    <span className="mono ai-kicker">SESSIONS</span>
                    <h2>Active devices</h2>
                  </div>
                </div>
                <p className="muted pf-desc">
                  Last signed in {ago(user?.last_sign_in_at) || 'recently'}. Sign out here or revoke every active session across all browsers.
                </p>
                <div className="form-row wrap">
                  <button
                    type="button"
                    className="btn"
                    disabled={sessionBusy}
                    onClick={async () => { setSessionBusy(true); await signOut(); navigate('/'); }}
                  >
                    Sign out on this device
                  </button>
                  <button
                    type="button"
                    className="btn danger"
                    disabled={sessionBusy}
                    onClick={async () => { setSessionBusy(true); await signOutAll(); navigate('/'); }}
                  >
                    Sign out of all devices
                  </button>
                </div>
              </section>
            </div>
          )}

          {/* ============ TAB 3: PREFERENCES & USAGE ============ */}
          {activeTab === 'preferences' && (
            <div className="pf-stack">
              <section className="pf-card">
                <div className="pf-card-head">
                  <div>
                    <span className="mono ai-kicker">WORKSPACE</span>
                    <h2>Explorer preferences</h2>
                  </div>
                  {prefSaved && <span className="mono pf-ok" role="status">{prefSaved}</span>}
                </div>
                <p className="muted pf-desc">
                  Stored locally in your browser so your workspace feels right every time you open a repo.
                </p>

                <div className="pf-pref-list">
                  <div className="pf-pref">
                    <div>
                      <strong>Default repo view</strong>
                      <p className="muted">Which tab opens first when you scan a repository.</p>
                    </div>
                    <div className="pf-seg" role="group" aria-label="Default repo view">
                      {[
                        { id: 'overview', label: 'Overview' },
                        { id: 'graph', label: 'Graph' },
                        { id: 'code', label: 'Code' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={prefs.defaultView === opt.id ? 'act' : ''}
                          onClick={() => updatePref({ defaultView: opt.id })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pf-pref">
                    <div>
                      <strong>Code font size</strong>
                      <p className="muted">Adjust code readability in the file viewer.</p>
                    </div>
                    <div className="pf-seg" role="group" aria-label="Code font size">
                      {[
                        { id: '12', label: '12px' },
                        { id: '13', label: '13px' },
                        { id: '15', label: '15px' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={prefs.codeFontSize === opt.id ? 'act' : ''}
                          onClick={() => updatePref({ codeFontSize: opt.id })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pf-pref">
                    <div>
                      <strong>Wrap long code lines</strong>
                      <p className="muted">Wrap lines instead of scrolling horizontally in the code viewer.</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={prefs.codeWrap}
                      className={`pf-switch ${prefs.codeWrap ? 'on' : ''}`}
                      onClick={() => updatePref({ codeWrap: !prefs.codeWrap })}
                    >
                      <span className="sr-only">Toggle line wrap</span>
                    </button>
                  </div>

                  <div className="pf-pref">
                    <div>
                      <strong>Reduce motion</strong>
                      <p className="muted">Minimize card tilts, transitions, and ambient animations.</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={prefs.reduceMotion}
                      className={`pf-switch ${prefs.reduceMotion ? 'on' : ''}`}
                      onClick={() => updatePref({ reduceMotion: !prefs.reduceMotion })}
                    >
                      <span className="sr-only">Toggle reduce motion</span>
                    </button>
                  </div>
                </div>

                {/* Live Code Viewer Preview */}
                <div className="pf-code-preview">
                  <div className="pf-code-head mono">
                    <span>Live code preview · {prefs.codeFontSize}px · {prefs.codeWrap ? 'wrap on' : 'scroll'}</span>
                    <span className="muted">src/services/ai.js</span>
                  </div>
                  <div className="code">
                    <pre><code>{`export async function summarizeRepo({ owner, name, commitSha, context }) {
  return invokeAI({ mode: 'summary', owner, name, commitSha, context }); // live preview of a longer comment line so you can test horizontal scroll vs line wrapping immediately
}`}</code></pre>
                  </div>
                </div>

                <div className="form-row pf-field-top">
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => updatePref(DEFAULT_PREFS)}
                  >
                    Reset to defaults
                  </button>
                </div>
              </section>

              {/* AI Engine & Activity */}
              <section className="pf-card">
                <div className="pf-card-head">
                  <div>
                    <span className="mono ai-kicker">USAGE &amp; QUOTA</span>
                    <h2>AI activity &amp; engine</h2>
                  </div>
                  <span className={`pf-pill mono ${localAi.configured ? 'ok' : ''}`}>
                    {localAi.configured ? `Local Gemini · ${localAi.model}` : 'Gemini'}
                  </span>
                </div>
                <div className="pf-bar-track" role="progressbar" aria-valuenow={stats?.aiToday ?? 0} aria-valuemin={0} aria-valuemax={DAILY_AI_LIMIT}>
                  <div className="pf-bar-fill" style={{ width: `${aiPct}%` }} />
                </div>
                <p className="muted pf-desc">
                  {stats ? `${stats.aiToday} / ${DAILY_AI_LIMIT} requests today.` : 'Resets on a rolling 24-hour window.'}{' '}
                  Cached repo summaries do not count against your limit.
                  Total lifetime AI requests: <b>{stats ? num(stats.aiTotal) : '—'}</b>.
                </p>
                {stats && Object.keys(stats.aiByKind).length > 0 && (
                  <div className="pf-badges mono">
                    {Object.entries(stats.aiByKind).map(([kind, count]) => (
                      <span key={kind} className="pf-pill">{kind}: {count}</span>
                    ))}
                  </div>
                )}
                {import.meta.env.DEV && (
                  <div className="pf-ai-box">
                    <div className="form-row wrap">
                      <button
                        type="button"
                        className="btn sm"
                        disabled={aiPing.busy || !localAi.configured}
                        onClick={handleTestAi}
                      >
                        {aiPing.busy ? 'Testing Gemini…' : 'Test .env AI key'}
                      </button>
                      {!localAi.configured && (
                        <span className="mono muted">Add <code>GEMINI_API_KEY</code> to <code>.env</code> to test live AI locally.</span>
                      )}
                      {aiPing.msg && (
                        <span className={`mono ${aiPing.ok ? 'pf-ok' : 'form-err'}`} role="status">{aiPing.msg}</span>
                      )}
                    </div>
                  </div>
                )}
                <div className="form-row wrap pf-field-top">
                  <Link className="btn sm" to="/library">View saved library ({stats ? num(stats.savedCount) : 0})</Link>
                  <Link className="btn sm" to="/dashboard">Back to Explore</Link>
                </div>
              </section>
            </div>
          )}

          {/* ============ TAB 4: DATA & DANGER ZONE ============ */}
          {activeTab === 'data' && (
            <div className="pf-stack">
              <section className="pf-card">
                <div className="pf-card-head">
                  <div>
                    <span className="mono ai-kicker">YOUR DATA</span>
                    <h2>Export account data</h2>
                  </div>
                </div>
                <p className="muted pf-desc">
                  Download a portable JSON copy of your profile, saved repositories, favorites, comparisons, and AI usage history.
                </p>
                <div className="form-row wrap">
                  <button type="button" className="btn" disabled={exportBusy} onClick={handleExport}>
                    {exportBusy ? 'Preparing…' : 'Download JSON export'}
                  </button>
                  {exportMsg && <span className="mono pf-ok" role="status">{exportMsg}</span>}
                </div>
              </section>

              <section className="pf-card">
                <div className="pf-card-head">
                  <div>
                    <span className="mono ai-kicker">LIBRARY</span>
                    <h2>Clear saved repositories</h2>
                  </div>
                </div>
                <p className="muted pf-desc">
                  Remove all {stats ? num(stats.savedCount) : ''} saved repos and favorites from your library. Your account stays active.
                </p>
                {clearMsg && <p className="flag o" role="status">{clearMsg}</p>}
                {!clearStep ? (
                  <div className="form-row">
                    <button
                      type="button"
                      className="btn danger"
                      disabled={clearBusy || (stats && stats.savedCount === 0)}
                      onClick={() => setClearStep(true)}
                    >
                      Clear library
                    </button>
                  </div>
                ) : (
                  <div className="pf-confirm-box">
                    <p className="mono">Are you sure? This removes every repo from your library.</p>
                    <div className="form-row wrap">
                      <button type="button" className="btn danger" disabled={clearBusy} onClick={handleClearLibrary}>
                        {clearBusy ? 'Clearing…' : 'Yes, clear everything'}
                      </button>
                      <button type="button" className="btn sm" onClick={() => setClearStep(false)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </section>

              <section className="pf-card pf-danger-card">
                <div className="pf-card-head">
                  <div>
                    <span className="mono pf-danger-kicker">DANGER ZONE</span>
                    <h2>Delete account</h2>
                  </div>
                </div>
                <p className="muted pf-desc">
                  Permanently delete your RepoScope account. This action cannot be undone and immediately removes:
                </p>
                <ul className="pf-danger-list muted">
                  <li>Your profile details, avatar, and authentication credentials</li>
                  <li>All saved repositories and favorites in your library</li>
                  <li>Your saved comparisons and AI request history</li>
                </ul>
                <p className="mono muted pf-desc">
                  If you signed in with GitHub, you can also revoke OAuth access in GitHub Settings → Applications.
                </p>

                <form className="form" onSubmit={handleDeleteAccount}>
                  <label>
                    <span className="mono">Type <code>DELETE</code> to confirm</span>
                    <input
                      className="field mono"
                      placeholder="DELETE"
                      value={deleteConfirm}
                      onChange={(e) => { setDeleteConfirm(e.target.value); setDeleteErr(''); }}
                      disabled={deleteBusy}
                    />
                  </label>
                  {deleteErr && <p className="flag r" role="alert">{deleteErr}</p>}
                  <div className="form-row">
                    <button
                      type="submit"
                      className="btn pf-btn-delete"
                      disabled={deleteBusy || deleteConfirm.trim() !== 'DELETE'}
                    >
                      {deleteBusy ? 'Deleting account…' : 'Permanently delete account'}
                    </button>
                  </div>
                </form>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
