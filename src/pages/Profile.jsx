import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { updateProfile } from '../services/db';
import { friendly } from '../services/errors';

export default function Profile() {
  const { user, profile, displayName, avatarUrl, githubLogin, signOut, refreshProfile } = useAuth();
  const [form, setForm] = useState({ display_name: '', bio: '' });
  const [status, setStatus] = useState('');
  const navigate = useNavigate();
  useDocumentTitle('Profile');

  useEffect(() => {
    setForm({ display_name: profile?.display_name || displayName, bio: profile?.bio || '' });
  }, [profile, displayName]);

  const nameErr = !form.display_name.trim() ? 'Name can’t be empty.' : form.display_name.length > 50 ? 'Keep it under 50 characters.' : '';
  const bioErr = form.bio.length > 200 ? `Bio is ${form.bio.length}/200 characters.` : '';

  async function save(e) {
    e.preventDefault();
    if (nameErr || bioErr) return;
    setStatus('saving');
    try {
      await updateProfile(user.id, { display_name: form.display_name.trim(), bio: form.bio.trim() });
      await refreshProfile();
      setStatus('saved');
    } catch (err) {
      setStatus(friendly(err));
    }
  }

  return (
    <div className="page narrow">
      <h1 className="page-title">Profile</h1>
      <div className="profile-head">
        {avatarUrl && <img className="avatar-lg" src={avatarUrl} alt="" />}
        <div>
          <p className="mono muted">Signed in with GitHub</p>
          <p className="profile-login">@{githubLogin || user.email}</p>
        </div>
      </div>

      <form className="form" onSubmit={save} noValidate>
        <label>
          <span className="mono">Display name</span>
          <input className="field" value={form.display_name} maxLength={60} aria-invalid={Boolean(nameErr)} onChange={(e) => { setForm({ ...form, display_name: e.target.value }); setStatus(''); }} />
          {nameErr && <span className="mono form-err">{nameErr}</span>}
        </label>
        <label>
          <span className="mono">Bio <span className="muted">({form.bio.length}/200)</span></span>
          <textarea className="field" rows={3} value={form.bio} aria-invalid={Boolean(bioErr)} onChange={(e) => { setForm({ ...form, bio: e.target.value }); setStatus(''); }} />
          {bioErr && <span className="mono form-err">{bioErr}</span>}
        </label>
        <div className="form-row">
          <button className="btn main" type="submit" disabled={status === 'saving' || Boolean(nameErr || bioErr)}>Save</button>
          <span className="mono muted" role="status">{status === 'saved' ? 'Saved ✓' : status === 'saving' ? 'Saving…' : status}</span>
        </div>
      </form>

      <section className="block danger-zone">
        <h2>Account</h2>
        <p className="muted">Sign out on this device. To delete your account and everything saved with it, see the <a href="/privacy#delete">privacy policy</a>.</p>
        <button className="btn danger" onClick={async () => { await signOut(); navigate('/'); }}>Sign out</button>
      </section>
    </div>
  );
}
